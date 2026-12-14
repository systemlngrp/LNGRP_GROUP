// Tasks View: every stored mail becomes a task (or joins the task of its conversation).
// Tables of their own (tasks, task_mails, task_people, task_remarks); no existing ERP
// table is written. Off unless MAIL_TASKS=on.
import crypto from "node:crypto";
import fs from "node:fs";
import { AI_ORDERS_ENABLED, MAIL_AI_BATCH, MAIL_AI_ENABLED, MAIL_AI_FROM, MAIL_AI_MODEL, MAIL_SKIP_SENDERS, MAIL_TAG_ROUTING, MAIL_TASKS_ENABLED, WA_ACCESS_TOKEN, WA_APP_SECRET, WA_PHONE_NUMBER_ID, WA_VERIFY_TOKEN, WHATSAPP_TASKS_ENABLED } from "./config.js";
import { waSeen } from "./waStatus.js";
import { MAX_TAGS_PER_TASK, aiLoopState, aiStoppedReason, aiUsage, cleanTagName, findMasterTag, loadMasterTags, parseAiMeta, parseOtherNames, startMailAi, tagKey } from "./mailAi.js";
import { canApproveAiOrders, orderQueueSummary } from "./aiOrders.js";
import { archiveOldTasksOnce } from "./taskArchive.js";
import { AI_FINISHED, DASHBOARD_MENU, TAGS_MASTER_MENU, TAG_MAPPING_MENU, UNTAGGED_MENU, ensureRoutingSchema, forgetTagPeople, holdTask, loadTagPeople, markRouted, rerouteOpenTasksOnce, routeHeldTasksOfTag, routeTaskByTags, routingState, runRoutingAlert, setTagPeople, tagRoutingApplies, unmappedSummary } from "./mailRouting.js";
import { ensureMailIntakeSchema, storedFilePath, mailIntakeSecretError, setMailSavedHook } from "./mailIntake.js";
import { mergeTasks, splitTask } from "./taskMerge.js";
const LOG = "[MAIL_TASKS]";
export const TASK_STATUSES = ["Assigned", "In Progress", "Done"];
export const TASKS_MENU = "/tasks/my";
export const TASKS_TRACKING_MENU = "/tasks/tracking";
export function extractEmails(value) {
    const found = String(value ?? "").toLowerCase().match(/[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || [];
    return [...new Set(found)];
}
function mailboxList(value) {
    let parsed = value;
    if (typeof value === "string") {
        try {
            parsed = JSON.parse(value);
        }
        catch {
            parsed = value;
        }
    }
    return extractEmails(Array.isArray(parsed) ? parsed.join(",") : parsed);
}
/**
 * Who gets a mail as a task.
 * - Users in "To" are assignees.
 * - Users in CC, and users who received it without being named (BCC), are trackers.
 * - If none of our users is in "To", every user who received it is an assignee.
 * - A user who sent the mail tracks it; sending a mail never makes you its assignee.
 * - sentOnly: one of our users wrote to outsiders (colleagues at most in CC). Nobody is
 *   assigned; the mail is kept for its conversation and CC'd colleagues only track.
 */
export function decideTaskPeople(mail, userIdByEmail) {
    const ids = (emails) => [...new Set(emails.map((email) => userIdByEmail.get(email)).filter(Boolean))];
    const toUsers = ids(extractEmails(mail.toList));
    const ccUsers = ids(extractEmails(mail.ccList));
    const receivedUsers = ids(mailboxList(mail.seenInMailboxes));
    const others = [...new Set([...ccUsers, ...receivedUsers])].filter((id) => !toUsers.includes(id));
    const senders = ids(extractEmails(mail.sender));
    // Users who got it without being named (BCC or a group address) and did not send it.
    const unnamed = receivedUsers.filter((id) => !toUsers.includes(id) && !ccUsers.includes(id) && !senders.includes(id));
    const sentOnly = senders.length > 0 && !toUsers.length && !unnamed.length;
    const assignees = toUsers.length ? toUsers : sentOnly ? [] : others.filter((id) => !senders.includes(id));
    const trackers = toUsers.length ? others : sentOnly ? others.filter((id) => !senders.includes(id)) : [];
    for (const id of senders) {
        if (!assignees.includes(id) && !trackers.includes(id))
            trackers.push(id);
    }
    return { assignees, trackers, sentOnly };
}
/** Message ids this mail answers: In-Reply-To first, then References from newest to oldest. */
export function referencedMessageIds(inReplyTo, references) {
    const pick = (value) => String(value ?? "").match(/<[^<>\s]+>/g) || [];
    return [...new Set([...pick(inReplyTo), ...pick(references).reverse()])].slice(0, 30);
}
/** Reassigning: the chosen user becomes the only assignee; every earlier assignee tracks. */
export function rolesAfterReassign(people, toUserId) {
    const next = people.filter((person) => person.userId !== toUserId).map((person) => ({ userId: person.userId, role: "tracker" }));
    next.push({ userId: toUserId, role: "assignee" });
    return next;
}
let schemaReady = false;
export function resetMailTaskSchemaForTests() { schemaReady = false; }
export async function ensureMailTaskSchema(db) {
    if (schemaReady)
        return;
    await ensureMailIntakeSchema(db);
    await db.query(`CREATE TABLE IF NOT EXISTS \`tasks\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`title\` VARCHAR(1000) NOT NULL,
    \`status\` VARCHAR(20) NOT NULL DEFAULT 'Assigned',
    \`statusByName\` VARCHAR(255),
    \`reassigned\` TINYINT NOT NULL DEFAULT 0,
    \`firstMailId\` VARCHAR(36),
    \`sender\` VARCHAR(500),
    \`lastMailAt\` VARCHAR(30),
    \`createdAt\` VARCHAR(30) NOT NULL,
    \`lastUpdateAt\` VARCHAR(30) NOT NULL,
    \`lastUpdateBy\` VARCHAR(255),
    KEY \`idx_tasks_status\` (\`status\`),
    KEY \`idx_tasks_lastUpdateAt\` (\`lastUpdateAt\`)
  ) DEFAULT CHARSET=utf8mb4`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_mails\` (
    \`mailId\` VARCHAR(36) PRIMARY KEY,
    \`taskId\` VARCHAR(36) NOT NULL,
    KEY \`idx_task_mails_taskId\` (\`taskId\`)
  ) DEFAULT CHARSET=utf8mb4`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_people\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`taskId\` VARCHAR(36) NOT NULL,
    \`userId\` VARCHAR(36) NOT NULL,
    \`userName\` VARCHAR(255),
    \`role\` VARCHAR(20) NOT NULL,
    \`addedAt\` VARCHAR(30) NOT NULL,
    UNIQUE KEY \`uq_task_people_task_user\` (\`taskId\`, \`userId\`),
    KEY \`idx_task_people_user_role\` (\`userId\`, \`role\`)
  ) DEFAULT CHARSET=utf8mb4`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_remarks\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`taskId\` VARCHAR(36) NOT NULL,
    \`userId\` VARCHAR(36),
    \`userName\` VARCHAR(255),
    \`kind\` VARCHAR(20) NOT NULL DEFAULT 'remark',
    \`remark\` TEXT NOT NULL,
    \`createdAt\` VARCHAR(30) NOT NULL,
    KEY \`idx_task_remarks_taskId\` (\`taskId\`)
  ) DEFAULT CHARSET=utf8mb4`);
    // AI engine: what the AI read on each task, the Task Tags Master and the tags on each task.
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_ai\` (
    \`taskId\` VARCHAR(36) PRIMARY KEY,
    \`summary\` VARCHAR(500),
    \`noAction\` TINYINT NOT NULL DEFAULT 0,
    \`refsJson\` TEXT,
    \`aiStatus\` VARCHAR(20) NOT NULL DEFAULT 'Done',
    \`attempts\` INT NOT NULL DEFAULT 0,
    \`model\` VARCHAR(60),
    \`updatedAt\` VARCHAR(30)
  ) DEFAULT CHARSET=utf8mb4`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_tags\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`name\` VARCHAR(100) NOT NULL,
    \`description\` VARCHAR(500),
    \`otherNames\` TEXT,
    \`createdBy\` VARCHAR(100),
    \`createdReason\` VARCHAR(500),
    \`isNew\` TINYINT NOT NULL DEFAULT 0,
    \`status\` VARCHAR(20) NOT NULL DEFAULT 'Active',
    \`createdAt\` VARCHAR(30),
    UNIQUE KEY \`uq_task_tags_name\` (\`name\`)
  ) DEFAULT CHARSET=utf8mb4`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`task_tag_links\` (
    \`taskId\` VARCHAR(36) NOT NULL,
    \`tagId\` VARCHAR(36) NOT NULL,
    PRIMARY KEY (\`taskId\`, \`tagId\`),
    KEY \`idx_task_tag_links_tagId\` (\`tagId\`)
  ) DEFAULT CHARSET=utf8mb4`);
    // Which Google Drive copies have been shared with which user (done by the Google script).
    await db.query(`CREATE TABLE IF NOT EXISTS \`mail_file_shares\` (
    \`driveFileId\` VARCHAR(100) NOT NULL,
    \`email\` VARCHAR(191) NOT NULL,
    \`status\` VARCHAR(20) NOT NULL DEFAULT 'Done',
    \`note\` VARCHAR(300),
    \`updatedAt\` VARCHAR(30),
    PRIMARY KEY (\`driveFileId\`, \`email\`)
  ) DEFAULT CHARSET=utf8mb4`);
    await ensureRoutingSchema(db);
    schemaReady = true;
}
/**
 * Drive copies that should be viewable by a task's assignees and trackers but are not
 * shared with them yet. The Google script reads this list, shares each file silently
 * and reports back.
 */
export async function pendingDriveShares(db, limit = 50) {
    // The users table can have a different text collation from the task tables on the live
    // database, and MySQL refuses to compare such columns. Both sides are therefore brought
    // to one collation explicitly.
    const same = (column) => `CONVERT(${column} USING utf8mb4) COLLATE utf8mb4_unicode_ci`;
    const [rows] = await db.query(`SELECT DISTINCT a.\`driveFileId\`, LOWER(u.\`email\`) AS email
     FROM \`mail_attachments\` a
     JOIN \`task_mails\` tm ON tm.\`mailId\` = a.\`mailId\`
     JOIN \`task_people\` p ON p.\`taskId\` = tm.\`taskId\`
     JOIN \`users\` u ON ${same("u.\`id\`")} = ${same("p.\`userId\`")}
     LEFT JOIN \`mail_file_shares\` s ON s.\`driveFileId\` = a.\`driveFileId\` AND ${same("s.\`email\`")} = ${same("LOWER(u.\`email\`)")}
     WHERE a.\`driveFileId\` IS NOT NULL AND a.\`driveFileId\` <> '' AND u.\`status\` = 'Active'
       AND u.\`email\` IS NOT NULL AND u.\`email\` LIKE '%@%' AND s.\`driveFileId\` IS NULL
     LIMIT ?`, [limit]);
    return rows.map((row) => ({ driveFileId: String(row.driveFileId), email: String(row.email) }));
}
const nowIso = () => new Date().toISOString();
async function loadTaskUsers(db) {
    const [rows] = await db.query("SELECT `id`, `name`, `email` FROM `users` WHERE `status` = 'Active' AND `email` IS NOT NULL AND `email` <> ''");
    return rows.map((row) => ({ id: String(row.id), name: String(row.name || ""), email: String(row.email || "").trim().toLowerCase() })).filter((user) => user.email);
}
async function addSystemRemark(db, taskId, remark, user) {
    await db.query("INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, ?, ?, 'system', ?, ?)", [crypto.randomUUID(), taskId, user?.id || null, user?.name || "System", remark.slice(0, 2000), nowIso()]);
}
/** Adds people who are not on the task yet. Nobody already on it is moved up or down. */
async function addPeople(db, taskId, decided, users, reassigned) {
    // A task routed by tags takes its people from the Task Tags Master, never from recipients.
    if (await routingState(db, taskId))
        return;
    const [rows] = await db.query("SELECT `userId` FROM `task_people` WHERE `taskId` = ?", [taskId]);
    const present = new Set(rows.map((row) => String(row.userId)));
    const nameById = new Map(users.map((user) => [user.id, user.name]));
    const wanted = [
        // After a reassignment the task has one owner; later recipients only track.
        ...decided.assignees.map((userId) => ({ userId, role: (reassigned ? "tracker" : "assignee") })),
        ...decided.trackers.map((userId) => ({ userId, role: "tracker" })),
    ];
    for (const person of wanted) {
        if (present.has(person.userId))
            continue;
        present.add(person.userId);
        await db.query("INSERT IGNORE INTO `task_people` (`id`, `taskId`, `userId`, `userName`, `role`, `addedAt`) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), taskId, person.userId, nameById.get(person.userId) || "", person.role, nowIso()]);
    }
}
/** A new mail joined the task: ask the AI to read the conversation again (after a short pause). */
async function markAiStale(db, taskId) {
    await db.query("UPDATE `task_ai` SET `aiStatus` = 'Stale', `updatedAt` = ? WHERE `taskId` = ? AND `aiStatus` IN ('Done', 'Stale', 'Manual')", [nowIso(), taskId]);
}
/** Mails this one answers that are stored without a task (our own sent mails) join the task too. */
async function attachReferencedMails(db, taskId, referenced) {
    if (!referenced.length)
        return;
    const [rows] = await db.query("SELECT m.`id` FROM `mail_messages` m LEFT JOIN `task_mails` tm ON tm.`mailId` = m.`id` WHERE m.`internetMessageId` IN (?) AND tm.`mailId` IS NULL", [referenced]);
    for (const row of rows) {
        await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [String(row.id), taskId]);
        await db.query("UPDATE `mail_messages` SET `processStatus` = 'Tasked' WHERE `id` = ?", [String(row.id)]);
    }
}
// ---------- Forwards (owner, 10-Dec-2026) ----------
// A forward is a new conversation in Gmail, so it used to make a second task for the same
// mail. A forwarded mail now joins the open task (last 7 days) that already has the original:
// same original sender and the same subject, leaving out Re: / Fwd: in front.
const FORWARD_DAYS = 7;
export function plainSubject(value) {
    let text = String(value || "").trim();
    for (let round = 0; round < 6; round += 1) {
        const next = text.replace(/^\s*(re|fw|fwd|aw|wg|tr)\s*(\[\d+\])?\s*:\s*/i, "").replace(/^\s*\[external\]\s*/i, "").trim();
        if (next === text)
            break;
        text = next;
    }
    return text.replace(/\s+/g, " ").toLowerCase();
}
/** The original sender and subject inside a forwarded mail, or null when it is not a forward. */
export function forwardedOriginal(mail) {
    const subject = String(mail.subject || "");
    const body = String(mail.bodyText || "");
    const marker = body.search(/-{2,}\s*Forwarded message\s*-{2,}|-{2,}\s*Original Message\s*-{2,}|^\s*Begin forwarded message:/im);
    const forwardSubject = /^\s*(\[external\]\s*)?(fw|fwd)\s*:/i.test(subject);
    if (!forwardSubject && marker < 0)
        return null;
    const header = marker >= 0 ? body.slice(marker, marker + 2000) : body.slice(0, 4000);
    const from = header.match(/^\s*\*?From:\*?\s*(.+)$/im)?.[1] || "";
    const original = header.match(/^\s*\*?Subject:\*?\s*(.+)$/im)?.[1] || subject;
    return { sender: extractEmails(from)[0] || "", subject: plainSubject(original) };
}
/** The one open task (last 7 days) that holds the mail this forward carries, if any. */
async function taskOfForwardedMail(db, mail) {
    const original = forwardedOriginal(mail);
    if (!original || original.subject.length < 6)
        return "";
    const since = new Date(Date.parse(String(mail.receivedAt || nowIso())) - FORWARD_DAYS * 86_400_000).toISOString();
    const [rows] = await db.query("SELECT t.`id` AS taskId, m.`sender`, m.`subject` FROM `tasks` t JOIN `task_mails` tm ON tm.`taskId` = t.`id` JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE t.`status` <> 'Done' AND t.`lastMailAt` >= ? AND m.`id` <> ?", [since, String(mail.id)]);
    const matches = new Set();
    for (const row of rows) {
        if (plainSubject(row.subject) !== original.subject)
            continue;
        // With the original sender known, it must be the same; without it, the subject alone.
        if (original.sender && !extractEmails(row.sender).includes(original.sender))
            continue;
        matches.add(String(row.taskId));
    }
    return matches.size === 1 ? [...matches][0] : "";
}
// ---------- The same mail sent separately to two of our addresses (owner, 10-Dec-2026) ----------
// Some senders (ITC's portal) send one copy to each address, each with its own message id, so
// each made a task. A copy joins the open task that already has a mail with the same sender,
// subject, text and attached files (names and sizes). Links and mail addresses are left out of
// the comparison, since each copy can carry its own; alerts that differ only in amounts or
// dates, and mails with other files, stay separate.
const SAME_MAIL_DAYS = 30;
export function mailFingerprint(mail) {
    const sender = extractEmails(mail.sender)[0] || "";
    const body = String(mail.bodyText || "")
        .replace(/https?:\/\/\S+/gi, " ")
        .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, " ")
        .replace(/\s+/g, " ").trim().toLowerCase().slice(0, 4000);
    if (!sender || body.length < 20)
        return "";
    return `${sender}|${plainSubject(mail.subject)}|${body}`;
}
/** The attachments of mails, as "name|size" lists: copies of one mail carry the same files. */
async function attachmentPrints(db, mailIds) {
    const prints = new Map();
    if (!mailIds.length)
        return prints;
    const [rows] = await db.query("SELECT `mailId`, `filename`, `sizeBytes` FROM `mail_attachments` WHERE `mailId` IN (?)", [mailIds]);
    const lists = new Map();
    for (const row of rows) {
        const list = lists.get(String(row.mailId)) || [];
        list.push(`${String(row.filename || "").trim().toLowerCase()}|${Number(row.sizeBytes || 0)}`);
        lists.set(String(row.mailId), list);
    }
    for (const id of mailIds)
        prints.set(id, (lists.get(id) || []).sort().join(";"));
    return prints;
}
async function taskOfSameMail(db, mail) {
    const print = mailFingerprint(mail);
    if (!print)
        return "";
    const sender = print.split("|")[0];
    const since = new Date(Date.parse(String(mail.receivedAt || nowIso())) - SAME_MAIL_DAYS * 86_400_000).toISOString();
    const [rows] = await db.query("SELECT t.`id` AS taskId, m.`id` AS mailId, m.`sender`, m.`subject`, m.`bodyText` FROM `tasks` t JOIN `task_mails` tm ON tm.`taskId` = t.`id` JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE t.`status` <> 'Done' AND t.`lastMailAt` >= ? AND m.`id` <> ? AND LOWER(m.`sender`) LIKE ?", [since, String(mail.id), `%${sender}%`]);
    const sameText = rows.filter((row) => mailFingerprint(row) === print);
    if (!sameText.length)
        return "";
    // Same text but other files (another PO attached) is another mail: the files must match too.
    const files = await attachmentPrints(db, [String(mail.id), ...sameText.map((row) => String(row.mailId))]);
    const mine = files.get(String(mail.id)) || "";
    const matches = new Set();
    for (const row of sameText)
        if ((files.get(String(row.mailId)) || "") === mine)
            matches.add(String(row.taskId));
    return matches.size === 1 ? [...matches][0] : "";
}
/**
 * Tasks the AI split off an order mail (artwork, sample, ...) are told when a later mail of the
 * conversation arrives; the mail itself stays with the order task.
 */
async function tellSplitTasks(db, taskId, mail) {
    const [rows] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` LIKE ?", [`split-of:${taskId}:%`]);
    const ids = rows.map((row) => String(row.alertKey).split(":")[2]).filter(Boolean);
    if (!ids.length)
        return;
    const [titleRows] = await db.query("SELECT `title` FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
    const title = String(titleRows[0]?.title || "");
    const [open] = await db.query("SELECT `id` FROM `tasks` WHERE `id` IN (?)", [ids]);
    for (const row of open) {
        await addSystemRemark(db, String(row.id), `New mail in the conversation from ${String(mail.sender || "unknown sender")} (subject "${String(mail.subject || "").slice(0, 150)}"); it is on the order task "${title.slice(0, 150)}".`);
    }
}
/** Turns one stored mail into a task, or adds it to the task of its conversation. */
export async function processMailIntoTask(db, mail, users) {
    const userIdByEmail = new Map(users.map((user) => [user.email, user.id]));
    const decided = decideTaskPeople(mail, userIdByEmail);
    const mailId = String(mail.id);
    const now = nowIso();
    const [linked] = await db.query("SELECT `taskId` FROM `task_mails` WHERE `mailId` = ? LIMIT 1", [mailId]);
    let taskId = String(linked[0]?.taskId || "");
    if (taskId) {
        // Same mail, now seen in another mailbox: only add the people who are new.
        const [taskRows] = await db.query("SELECT `reassigned` FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
        await addPeople(db, taskId, decided, users, Number(taskRows[0]?.reassigned || 0) === 1);
    }
    else {
        const referenced = referencedMessageIds(mail.inReplyTo, mail.referencesIds);
        let parent = null;
        if (referenced.length) {
            const [parents] = await db.query("SELECT t.`id`, t.`status`, t.`reassigned` FROM `mail_messages` m JOIN `task_mails` tm ON tm.`mailId` = m.`id` JOIN `tasks` t ON t.`id` = tm.`taskId` WHERE m.`internetMessageId` IN (?) LIMIT 1", [referenced]);
            parent = parents[0] || null;
        }
        // An older mail of a conversation that arrives after its reply (for example through a
        // backfill) joins the reply's task, without reopening it.
        let child = null;
        const ownId = String(mail.internetMessageId || "").trim();
        if (!parent && ownId) {
            const [children] = await db.query("SELECT t.`id`, t.`reassigned` FROM `mail_messages` m JOIN `task_mails` tm ON tm.`mailId` = m.`id` JOIN `tasks` t ON t.`id` = tm.`taskId` WHERE m.`inReplyTo` = ? LIMIT 1", [ownId]);
            child = children[0] || null;
        }
        // A forward of a mail that already has an open task, or another copy of the same mail sent
        // to a second address, joins that task.
        const sameTask = !parent && !child && !decided.sentOnly ? await taskOfSameMail(db, mail) : "";
        const forwardTask = sameTask || (!parent && !child && !decided.sentOnly ? await taskOfForwardedMail(db, mail) : "");
        if (forwardTask) {
            taskId = forwardTask;
            const [taskRows] = await db.query("SELECT `reassigned` FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            await addPeople(db, taskId, decided, users, Number(taskRows[0]?.reassigned || 0) === 1);
            await db.query("UPDATE `tasks` SET `lastMailAt` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = 'System' WHERE `id` = ?", [mail.receivedAt || now, now, taskId]);
            await addSystemRemark(db, taskId, sameTask
                ? `The same mail, sent separately to another of our addresses, added to this task instead of a new task.`
                : `Forward of the same mail added to this task (from ${String(mail.sender || "unknown sender")}), instead of a new task.`);
            await markAiStale(db, taskId);
        }
        else if (!parent && child) {
            taskId = String(child.id);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            await addPeople(db, taskId, decided, users, Number(child.reassigned || 0) === 1);
            await addSystemRemark(db, taskId, `An earlier mail of this conversation was added, from ${String(mail.sender || "unknown sender")}.`);
            await markAiStale(db, taskId);
        }
        else if (!parent && decided.sentOnly) {
            // One of our users wrote to outsiders: kept for the conversation, but it is not a task
            // by itself. It joins the task when the reply comes.
            await db.query("UPDATE `mail_messages` SET `processStatus` = 'SentOnly' WHERE `id` = ?", [mailId]);
            return "";
        }
        else if (parent) {
            taskId = String(parent.id);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            await addPeople(db, taskId, decided, users, Number(parent.reassigned || 0) === 1);
            await markAiStale(db, taskId);
            // Our own reply to the customer never reopens a finished task; a mail coming in does.
            const reopened = String(parent.status) === "Done" && !decided.sentOnly;
            // A reply sent by an assignee shows the task has been taken up: Assigned -> In Progress.
            let takenUpBy = "";
            if (!reopened && String(parent.status) === "Assigned") {
                const senderIds = extractEmails(mail.sender).map((email) => userIdByEmail.get(email)).filter(Boolean);
                if (senderIds.length) {
                    const [assigned] = await db.query("SELECT `userName` FROM `task_people` WHERE `taskId` = ? AND `role` = 'assignee' AND `userId` IN (?) LIMIT 1", [taskId, senderIds]);
                    const row = assigned[0];
                    if (row)
                        takenUpBy = String(row.userName || "") || "the assignee";
                }
            }
            const nextStatus = reopened ? "Assigned" : takenUpBy ? "In Progress" : String(parent.status);
            await db.query("UPDATE `tasks` SET `status` = ?, `statusByName` = IF(?, ?, `statusByName`), `lastMailAt` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = 'System' WHERE `id` = ?", [nextStatus, reopened || takenUpBy ? 1 : 0, takenUpBy || "System", mail.receivedAt || now, now, taskId]);
            await addSystemRemark(db, taskId, takenUpBy
                ? `Moved to In Progress: reply sent by ${takenUpBy}.`
                : `New mail in this conversation from ${String(mail.sender || "unknown sender")}${reopened ? ". Task reopened." : "."}`);
            await tellSplitTasks(db, taskId, mail);
        }
        else {
            taskId = crypto.randomUUID();
            await db.query("INSERT INTO `tasks` (`id`, `title`, `status`, `statusByName`, `reassigned`, `firstMailId`, `sender`, `lastMailAt`, `createdAt`, `lastUpdateAt`, `lastUpdateBy`) VALUES (?, ?, 'Assigned', 'System', 0, ?, ?, ?, ?, ?, 'System')", [taskId, String(mail.subject || "").trim().slice(0, 1000) || "(no subject)", mailId, String(mail.sender || "").slice(0, 500), mail.receivedAt || now, now, now]);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            // Routed by tags: held back until the AI has tagged it and the tag has people.
            if (tagRoutingApplies(mail.receivedAt || now))
                await holdTask(db, taskId);
            await addPeople(db, taskId, decided, users, false);
        }
        await attachReferencedMails(db, taskId, referenced);
    }
    await db.query("UPDATE `mail_messages` SET `processStatus` = 'Tasked' WHERE `id` = ?", [mailId]);
    return taskId;
}
let processing = false;
let processAgain = false;
/** Makes tasks for mails still marked New. Safe to call often; runs one at a time. */
/** Is this an automatic notice from a sender on the skip list? Such mails never become tasks. */
export function isNoiseSender(sender, list = MAIL_SKIP_SENDERS) {
    const addresses = extractEmails(sender);
    return addresses.some((address) => list.some((entry) => (entry.startsWith("@") ? address.endsWith(entry) : address === entry)));
}
/**
 * Removes the tasks that were made from skip-list senders before they were on the list
 * (the holiday-calendar notices). Only tasks whose every mail is such a notice are removed.
 * Runs once for each version of the list.
 */
export async function purgeNoiseTasks(db, list = MAIL_SKIP_SENDERS) {
    if (!list.length)
        return 0;
    const key = `purge-noise:${crypto.createHash("sha1").update([...list].sort().join(",")).digest("hex").slice(0, 16)}`;
    const [done] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` = ? LIMIT 1", [key]);
    if (done.length)
        return 0;
    const [found] = await db.query(`SELECT DISTINCT tm.\`taskId\` FROM \`task_mails\` tm JOIN \`mail_messages\` m ON m.\`id\` = tm.\`mailId\` WHERE ${list.map(() => "m.`sender` LIKE ?").join(" OR ")} LIMIT 5000`, list.map((entry) => `%${entry}%`));
    const remove = [];
    const mailIds = [];
    for (const row of found) {
        const taskId = String(row.taskId);
        const [mails] = await db.query("SELECT m.`id`, m.`sender` FROM `task_mails` tm JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE tm.`taskId` = ?", [taskId]);
        if (!mails.every((mail) => isNoiseSender(mail.sender, list)))
            continue;
        remove.push(taskId);
        mailIds.push(...mails.map((mail) => String(mail.id)));
    }
    for (let index = 0; index < remove.length; index += 300) {
        const ids = remove.slice(index, index + 300);
        for (const table of ["task_mails", "task_people", "task_remarks", "task_ai", "task_tag_links", "task_routing"]) {
            await db.query(`DELETE FROM \`${table}\` WHERE \`taskId\` IN (?)`, [ids]);
        }
        await db.query("DELETE FROM `tasks` WHERE `id` IN (?)", [ids]);
    }
    // The mails stay stored, marked as skipped, so they are not made into tasks again.
    for (let index = 0; index < mailIds.length; index += 300) {
        await db.query("UPDATE `mail_messages` SET `processStatus` = 'Skipped' WHERE `id` IN (?)", [mailIds.slice(index, index + 300)]);
    }
    await db.query("INSERT IGNORE INTO `task_alerts` (`alertKey`, `sentAt`) VALUES (?, ?)", [key, nowIso()]);
    if (remove.length)
        console.log(`${LOG} Removed ${remove.length} tasks made from automatic notices.`);
    return remove.length;
}
export async function processPendingMails(db, limit = 100) {
    if (processing) {
        processAgain = true;
        return 0;
    }
    processing = true;
    let done = 0;
    try {
        await ensureMailTaskSchema(db);
        do {
            processAgain = false;
            const [rows] = await db.query("SELECT `id`, `internetMessageId`, `inReplyTo`, `referencesIds`, `sender`, `toList`, `ccList`, `subject`, `bodyText`, `receivedAt`, `seenInMailboxes` FROM `mail_messages` WHERE `processStatus` = 'New' ORDER BY `receivedAt`, `collectedAt` LIMIT ?", [limit]);
            const mails = rows;
            if (!mails.length)
                break;
            const users = await loadTaskUsers(db);
            for (const mail of mails) {
                try {
                    if (isNoiseSender(mail.sender)) {
                        // An automatic notice: kept on record, never a task.
                        await db.query("UPDATE `mail_messages` SET `processStatus` = 'Skipped' WHERE `id` = ?", [mail.id]);
                        continue;
                    }
                    await processMailIntoTask(db, mail, users);
                    done += 1;
                }
                catch (error) {
                    console.error(`${LOG} Could not make a task for mail ${mail.id}:`, error);
                    // Do not retry a failing mail every minute; it stays stored and can be looked at.
                    await db.query("UPDATE `mail_messages` SET `processStatus` = 'TaskError' WHERE `id` = ?", [mail.id]).catch(() => undefined);
                }
            }
        } while (processAgain);
    }
    finally {
        processing = false;
    }
    return done;
}
async function myRole(db, taskId, userId) {
    const [rows] = await db.query("SELECT `role` FROM `task_people` WHERE `taskId` = ? AND `userId` = ? LIMIT 1", [taskId, userId]);
    const role = String(rows[0]?.role || "");
    return role === "assignee" || role === "tracker" ? role : null;
}
async function touchTask(db, taskId, userName) {
    await db.query("UPDATE `tasks` SET `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [nowIso(), userName, taskId]);
}
/**
 * Task search (owner, 14-Dec-2026): the subject and sender, and from 3 letters also the AI summary,
 * the text, To / CC and attachment names of every mail (or WhatsApp message) of the task, and the
 * task remarks (e.g. the order number of an order punched by AI).
 */
function taskSearchClause(search) {
    const like = `%${search}%`;
    if (search.length < 3)
        return { sql: "(t.`title` LIKE ? OR t.`sender` LIKE ?)", params: [like, like] };
    return {
        sql: `(t.\`title\` LIKE ? OR t.\`sender\` LIKE ?
      OR EXISTS (SELECT 1 FROM \`task_ai\` sa WHERE sa.\`taskId\` = t.\`id\` AND sa.\`summary\` LIKE ?)
      OR EXISTS (SELECT 1 FROM \`task_mails\` sm JOIN \`mail_messages\` mm ON mm.\`id\` = sm.\`mailId\` WHERE sm.\`taskId\` = t.\`id\` AND (mm.\`subject\` LIKE ? OR mm.\`bodyText\` LIKE ? OR mm.\`sender\` LIKE ? OR mm.\`toList\` LIKE ? OR mm.\`ccList\` LIKE ?))
      OR EXISTS (SELECT 1 FROM \`task_mails\` sf JOIN \`mail_attachments\` ma ON ma.\`mailId\` = sf.\`mailId\` WHERE sf.\`taskId\` = t.\`id\` AND ma.\`filename\` LIKE ?)
      OR EXISTS (SELECT 1 FROM \`task_remarks\` sr WHERE sr.\`taskId\` = t.\`id\` AND sr.\`remark\` LIKE ?))`,
        params: [like, like, like, like, like, like, like, like, like, like],
    };
}
export function registerMailTasks(app, deps) {
    const guard = async (req, res) => {
        if (!MAIL_TASKS_ENABLED) {
            res.status(503).json({ error: "Tasks View is switched off." });
            return null;
        }
        const user = await deps.getRequestUser(req);
        if (!user) {
            res.status(401).json({ error: "Unauthorized" });
            return null;
        }
        if (![TASKS_MENU, TASKS_TRACKING_MENU, TAG_MAPPING_MENU, UNTAGGED_MENU, TAGS_MASTER_MENU, DASHBOARD_MENU].some((menu) => deps.hasPermission(user, menu))) {
            res.status(403).json({ error: "Forbidden" });
            return null;
        }
        const db = await deps.getPool();
        if (!db) {
            res.status(503).json({ error: "Database unavailable" });
            return null;
        }
        await ensureMailTaskSchema(db);
        return { db, user };
    };
    const isSuper = (user) => Boolean(deps.isSuperAdmin?.(user));
    // People who map tags to assignees and clear untagged tasks: the System Admin and users
    // given the "Task Tags Master", "Unmapped Tags" or "Untagged Tasks" menu.
    const canMap = (user) => isSuper(user) || [TAGS_MASTER_MENU, TAG_MAPPING_MENU, UNTAGGED_MENU].some((menu) => deps.hasPermission(user, menu));
    // The Dashboard counts every task; people given that menu may also open (not change) any task.
    const canDash = (user) => isSuper(user) || deps.hasPermission(user, DASHBOARD_MENU);
    // They may act on a task while it is still held back; the System Admin on any task.
    const manages = async (db, user, taskId) => isSuper(user) || (canMap(user) && (await routingState(db, taskId)) === "Held");
    const fail = (res, label, error) => {
        console.error(`${LOG} ${label} failed:`, error);
        return res.status(500).json({ error: `${label} failed.` });
    };
    // view=my (I am an assignee), tracking (I am a tracker), unmatched (Admin: nobody could be
    // matched), all (System Admin: every task).
    app.get("/api/tasks", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const view = String(req.query.view || "my");
            const status = String(req.query.status || "open");
            const search = String(req.query.search || "").trim().slice(0, 100);
            // Paged lists: page=1.. with pageSize (at most 200). Without page, the newest 300.
            const paged = req.query.page !== undefined;
            const pageSize = paged ? Math.min(200, Math.max(1, Math.floor(Number(req.query.pageSize) || 25))) : 300;
            const page = paged ? Math.max(1, Math.floor(Number(req.query.page) || 1)) : 1;
            const where = [];
            const params = [];
            let join = "";
            if (view === "all") {
                if (!isSuper(user))
                    return res.status(403).json({ error: "Only the System Admin can see all tasks." });
            }
            else if (view === "dashboard") {
                // The list behind a Dashboard number: every task, narrowed by tag, assignee and status.
                if (!canDash(user))
                    return res.status(403).json({ error: "Forbidden" });
                const taskStatus = String(req.query.taskStatus || "").trim();
                if (TASK_STATUSES.includes(taskStatus)) {
                    where.push("t.`status` = ?");
                    params.push(taskStatus);
                }
            }
            else if (view === "untagged" || view === "held") {
                // Held back: "untagged" = the AI could not tag it; "held" = everything still waiting.
                if (!canMap(user))
                    return res.status(403).json({ error: "Forbidden" });
                join = "JOIN `task_routing` r ON r.`taskId` = t.`id` AND r.`state` = 'Held'";
                if (view === "untagged")
                    where.push(`${AI_FINISHED} AND NOT EXISTS (SELECT 1 FROM \`task_tag_links\` l WHERE l.\`taskId\` = t.\`id\`)`);
            }
            else if (view === "unmatched") {
                if (user.role !== "Admin")
                    return res.status(403).json({ error: "Forbidden" });
                where.push("NOT EXISTS (SELECT 1 FROM `task_people` p WHERE p.`taskId` = t.`id`)");
                where.push("NOT EXISTS (SELECT 1 FROM `task_routing` r WHERE r.`taskId` = t.`id`)");
            }
            else {
                if (view !== "tracking" && String(req.query.any || "") === "1") {
                    // My Tasks tiles: every task I am on, as assignee or tracker (the same people as in Tracking, plus me).
                    join = "JOIN `task_people` me ON me.`taskId` = t.`id` AND me.`userId` = ?";
                    params.push(user.id);
                }
                else {
                    join = "JOIN `task_people` me ON me.`taskId` = t.`id` AND me.`userId` = ? AND me.`role` = ?";
                    params.push(user.id, view === "tracking" ? "tracker" : "assignee");
                }
            }
            // Mails the AI (or a person) marked as needing no action stay out of Open and have a list of their own.
            if (status === "open")
                where.push("t.`status` <> 'Done' AND (ai.`noAction` IS NULL OR ai.`noAction` = 0)");
            else if (status === "done")
                where.push("t.`status` = 'Done'");
            else if (status === "noaction")
                where.push("ai.`noAction` = 1");
            const tagId = String(req.query.tag || "").trim();
            if (tagId) {
                where.push("EXISTS (SELECT 1 FROM `task_tag_links` l WHERE l.`taskId` = t.`id` AND l.`tagId` = ?)");
                params.push(tagId);
            }
            if (search) {
                const clause = taskSearchClause(search);
                where.push(clause.sql);
                params.push(...clause.params);
            }
            // The small tiles above a list: how many of these tasks are with each assignee. The
            // assignee filter itself is left out, so every tile keeps its number while one is chosen.
            if (String(req.query.counts || "") === "assignees") {
                const [countRows] = await db.query(`SELECT p.\`userId\` AS userId, MAX(p.\`userName\`) AS name, COUNT(*) AS n
           FROM \`tasks\` t ${join} LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
           JOIN \`task_people\` p ON p.\`taskId\` = t.\`id\` AND p.\`role\` = 'assignee'
           ${where.length ? "WHERE " + where.join(" AND ") : ""}
           GROUP BY p.\`userId\` ORDER BY n DESC, name LIMIT 300`, params);
                return res.json(countRows.map((row) => ({ userId: String(row.userId), name: String(row.name || ""), count: Number(row.n || 0) })));
            }
            const assignee = String(req.query.assignee || "").trim().slice(0, 64);
            if (assignee) {
                where.push("EXISTS (SELECT 1 FROM `task_people` da WHERE da.`taskId` = t.`id` AND da.`role` = 'assignee' AND da.`userId` = ?)");
                params.push(assignee);
            }
            const [rows] = await db.query(`SELECT t.\`id\`, t.\`title\`, t.\`status\`, t.\`statusByName\`, t.\`sender\`, t.\`lastMailAt\`, t.\`createdAt\`, t.\`lastUpdateAt\`, t.\`lastUpdateBy\`, m.\`attachmentCount\`, m.\`primaryMailbox\`, ai.\`summary\`, ai.\`noAction\`,
           (SELECT COUNT(*) FROM \`task_mails\` c WHERE c.\`taskId\` = t.\`id\`) AS mailCount
         FROM \`tasks\` t ${join} LEFT JOIN \`mail_messages\` m ON m.\`id\` = t.\`firstMailId\` LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY (t.\`status\` = 'Done'), t.\`lastMailAt\` DESC, t.\`id\` LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
            // The true number of tasks in this list, whatever page is shown.
            const [countRows] = await db.query(`SELECT COUNT(*) AS n FROM \`tasks\` t ${join} LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\` ${where.length ? "WHERE " + where.join(" AND ") : ""}`, params);
            if (typeof res.setHeader === "function")
                res.setHeader("X-Total-Count", String(Number(countRows[0]?.n || 0)));
            const tasks = rows;
            const people = new Map();
            if (tasks.length) {
                const [peopleRows] = await db.query("SELECT `taskId`, `userName`, `role` FROM `task_people` WHERE `taskId` IN (?) ORDER BY `userName`", [tasks.map((task) => task.id)]);
                for (const row of peopleRows) {
                    const entry = people.get(String(row.taskId)) || { assignees: [], trackers: [] };
                    (row.role === "assignee" ? entry.assignees : entry.trackers).push(String(row.userName || ""));
                    people.set(String(row.taskId), entry);
                }
            }
            const tags = new Map();
            if (tasks.length) {
                const [tagRows] = await db.query("SELECT l.`taskId`, g.`id`, g.`name` FROM `task_tag_links` l JOIN `task_tags` g ON g.`id` = l.`tagId` WHERE l.`taskId` IN (?) ORDER BY g.`name`", [tasks.map((task) => task.id)]);
                for (const row of tagRows) {
                    const list = tags.get(String(row.taskId)) || [];
                    list.push({ id: String(row.id), name: String(row.name) });
                    tags.set(String(row.taskId), list);
                }
            }
            return res.json(tasks.map((task) => ({
                ...task,
                attachmentCount: Number(task.attachmentCount || 0),
                mailCount: Number(task.mailCount || 0),
                // Where the task came from: a mail, or a message to the official WhatsApp number.
                channel: String(task.primaryMailbox || "") === "whatsapp" ? "whatsapp" : "mail",
                summary: String(task.summary || ""),
                noAction: Number(task.noAction || 0) === 1,
                tags: tags.get(String(task.id)) || [],
                ...(people.get(String(task.id)) || { assignees: [], trackers: [] }),
            })));
        }
        catch (error) {
            return fail(res, "Loading tasks", error);
        }
    });
    // Dashboard: open tasks by tag and by assignee, with Done counted for the current month.
    app.get("/api/tasks/dashboard", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            if (!canDash(user))
                return res.status(403).json({ error: "Forbidden" });
            // The month starts at midnight in India.
            const india = new Date(Date.now() + 5.5 * 3600_000);
            const doneFrom = new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), 1) - 5.5 * 3600_000).toISOString();
            const counted = "(ai.`noAction` IS NULL OR ai.`noAction` = 0) AND (t.`status` <> 'Done' OR t.`lastUpdateAt` >= ?)";
            const [tagRows] = await db.query(`SELECT g.\`id\`, g.\`name\`, t.\`status\`, COUNT(*) AS n
         FROM \`task_tag_links\` l JOIN \`task_tags\` g ON g.\`id\` = l.\`tagId\` JOIN \`tasks\` t ON t.\`id\` = l.\`taskId\` LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
         WHERE ${counted} GROUP BY g.\`id\`, g.\`name\`, t.\`status\``, [doneFrom]);
            const [peopleRows] = await db.query(`SELECT p.\`userId\` AS id, MAX(p.\`userName\`) AS name, t.\`status\`, COUNT(*) AS n
         FROM \`task_people\` p JOIN \`tasks\` t ON t.\`id\` = p.\`taskId\` LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
         WHERE p.\`role\` = 'assignee' AND ${counted} GROUP BY p.\`userId\`, t.\`status\``, [doneFrom]);
            const fold = (rows) => {
                const byId = new Map();
                for (const row of rows) {
                    const entry = byId.get(String(row.id)) || { id: String(row.id), name: String(row.name || ""), assigned: 0, inProgress: 0, done: 0 };
                    if (row.status === "Done")
                        entry.done += Number(row.n || 0);
                    else if (row.status === "In Progress")
                        entry.inProgress += Number(row.n || 0);
                    else
                        entry.assigned += Number(row.n || 0);
                    byId.set(entry.id, entry);
                }
                // Most open work first.
                return [...byId.values()].sort((a, b) => b.assigned + b.inProgress - (a.assigned + a.inProgress) || a.name.localeCompare(b.name));
            };
            // Is the AI keeping up? Shown on the Dashboard only when tasks wait or reading has stopped.
            let ai = null;
            if (MAIL_AI_ENABLED) {
                const aiParams = [];
                let since = "";
                if (MAIL_AI_FROM) {
                    since = "WHERE t.`lastMailAt` >= ?";
                    aiParams.push(MAIL_AI_FROM);
                }
                const [waitRows] = await db.query(`SELECT SUM(CASE WHEN ai.\`taskId\` IS NULL OR ai.\`aiStatus\` = 'Stale' OR (ai.\`aiStatus\` = 'Error' AND ai.\`attempts\` < 3) THEN 1 ELSE 0 END) AS waiting
           FROM \`tasks\` t LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\` ${since}`, aiParams);
                ai = { waiting: Number(waitRows[0]?.waiting || 0), stopped: aiStoppedReason() };
                // How much the AI used on the last days: only the System Admin needs it.
                if (isSuper(user)) {
                    ai.usage = await aiUsage(db).catch(() => []);
                    ai.loop = { ...aiLoopState };
                    ai.orders = await orderQueueSummary(db);
                }
            }
            // WhatsApp intake: what has reached the app, for the System Admin to see at a glance.
            let whatsapp = null;
            if (WHATSAPP_TASKS_ENABLED && isSuper(user)) {
                let states = {};
                let lastMessageAt = "";
                try {
                    const [stateRows] = await db.query("SELECT `state`, COUNT(*) AS n, MAX(`arrivedAt`) AS lastAt FROM `wa_messages` GROUP BY `state`");
                    for (const row of stateRows) {
                        states[String(row.state)] = Number(row.n || 0);
                        if (String(row.lastAt || "") > lastMessageAt)
                            lastMessageAt = String(row.lastAt || "");
                    }
                }
                catch {
                    states = {};
                }
                const missing = [["WA_VERIFY_TOKEN", WA_VERIFY_TOKEN], ["WA_APP_SECRET", WA_APP_SECRET], ["WA_ACCESS_TOKEN", WA_ACCESS_TOKEN]].filter((entry) => !entry[1]).map((entry) => entry[0]);
                whatsapp = { ...waSeen, missing, phoneNumberId: WA_PHONE_NUMBER_ID, waiting: states.New || 0, made: states.Sorted || 0, duplicates: states.Duplicate || 0, lastMessageAt };
            }
            return res.json({ doneFrom, tags: fold(tagRows), assignees: fold(peopleRows), ai, whatsapp });
        }
        catch (error) {
            return fail(res, "Loading the dashboard", error);
        }
    });
    app.get("/api/tasks/users", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const [rows] = await ctx.db.query("SELECT `id`, `name`, `designation` FROM `users` WHERE `status` = 'Active' AND `role` <> 'TruckDriver' ORDER BY `name`");
            return res.json(rows);
        }
        catch (error) {
            return fail(res, "Loading users", error);
        }
    });
    app.get("/api/tasks/attachments/:id", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const [rows] = await db.query("SELECT a.`filename`, a.`mimeType`, a.`localPath`, a.`driveUrl`, tm.`taskId` FROM `mail_attachments` a JOIN `task_mails` tm ON tm.`mailId` = a.`mailId` WHERE a.`id` = ? LIMIT 1", [String(req.params.id)]);
            const file = rows[0];
            if (!file)
                return res.status(404).json({ error: "File not found." });
            if (!canDash(user) && !(await manages(db, user, String(file.taskId))) && !(await myRole(db, String(file.taskId), user.id)))
                return res.status(403).json({ error: "Forbidden" });
            const full = storedFilePath(file.localPath);
            if (!full || !fs.existsSync(full)) {
                return res.status(410).json({ error: "The working copy of this file is no longer on the server. The permanent copy is in Google Drive." });
            }
            res.setHeader("Content-Type", String(file.mimeType || "application/octet-stream"));
            res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(String(file.filename || "file"))}`);
            res.setHeader("Cache-Control", "private, no-store");
            return fs.createReadStream(full).on("error", () => res.end()).pipe(res);
        }
        catch (error) {
            return fail(res, "Opening the file", error);
        }
    });
    app.get("/api/tasks/:id", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            const [taskRows] = await db.query("SELECT * FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
            const task = taskRows[0];
            if (!task)
                return res.status(404).json({ error: "Task not found." });
            const [peopleRows] = await db.query("SELECT `userId`, `userName`, `role` FROM `task_people` WHERE `taskId` = ? ORDER BY `role`, `userName`", [taskId]);
            const people = peopleRows;
            const role = people.find((person) => String(person.userId) === user.id)?.role || null;
            // Only people on the task may open it. A task nobody could be matched to is open to
            // Admins, and the System Admin may open any task.
            const routing = await routingState(db, taskId);
            const managing = isSuper(user) || (canMap(user) && routing === "Held");
            if (!role && !managing && !canDash(user) && !(user.role === "Admin" && !people.length && !routing))
                return res.status(403).json({ error: "Forbidden" });
            const [remarks] = await db.query("SELECT `id`, `userName`, `kind`, `remark`, `createdAt` FROM `task_remarks` WHERE `taskId` = ? ORDER BY `createdAt`", [taskId]);
            const [mails] = await db.query("SELECT m.`id`, m.`sender`, m.`toList`, m.`ccList`, m.`subject`, m.`bodyText`, m.`receivedAt` FROM `task_mails` tm JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE tm.`taskId` = ? ORDER BY m.`receivedAt`, m.`collectedAt`", [taskId]);
            const mailIds = mails.map((mail) => mail.id);
            let attachments = [];
            if (mailIds.length) {
                const [files] = await db.query("SELECT `id`, `mailId`, `filename`, `mimeType`, `sizeBytes`, `localPath`, `driveUrl` FROM `mail_attachments` WHERE `mailId` IN (?) ORDER BY `filename`", [mailIds]);
                attachments = files.map((file) => ({
                    id: file.id, mailId: file.mailId, filename: file.filename, mimeType: String(file.mimeType || ""), sizeBytes: Number(file.sizeBytes || 0), onServer: Boolean(file.localPath) && fs.existsSync(storedFilePath(file.localPath)),
                    // The permanent copy in Google Drive; it opens only for people who have access to that Drive folder.
                    driveUrl: /^https:\/\/(drive|docs)\.google\.com\//.test(String(file.driveUrl || "")) ? String(file.driveUrl) : "",
                }));
            }
            const [tagRows] = await db.query("SELECT g.`id`, g.`name` FROM `task_tag_links` l JOIN `task_tags` g ON g.`id` = l.`tagId` WHERE l.`taskId` = ? ORDER BY g.`name`", [taskId]);
            const [aiRows] = await db.query("SELECT `summary`, `noAction`, `refsJson`, `aiStatus` FROM `task_ai` WHERE `taskId` = ? LIMIT 1", [taskId]);
            const aiRow = aiRows[0];
            const meta = parseAiMeta(aiRow?.refsJson);
            const wasRead = aiRow?.aiStatus === "Done" || aiRow?.aiStatus === "Stale";
            const ai = aiRow ? { summary: String(aiRow.summary || ""), noAction: Number(aiRow.noAction || 0) === 1, references: wasRead ? meta.references : {}, read: wasRead, suggestDone: wasRead && meta.suggestDone && String(task.status) !== "Done" } : null;
            return res.json({ task, myRole: role, canManage: managing, held: routing === "Held", people, remarks, mails, attachments, tags: tagRows, ai, canAiPunch: AI_ORDERS_ENABLED && canApproveAiOrders(user) });
        }
        catch (error) {
            return fail(res, "Loading the task", error);
        }
    });
    app.post("/api/tasks/:id/status", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            const status = String(req.body?.status || "");
            if (!TASK_STATUSES.includes(status))
                return res.status(400).json({ error: "Status must be Assigned, In Progress or Done." });
            if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee")
                return res.status(403).json({ error: "Only an assignee can change the status." });
            const now = nowIso();
            await db.query("UPDATE `tasks` SET `status` = ?, `statusByName` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [status, user.name, now, user.name, taskId]);
            await addSystemRemark(db, taskId, `Status changed to ${status}.`, user);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Changing the status", error);
        }
    });
    // Several tasks at once to In Progress or Done. The same rule as one task: only an assignee
    // (or the System Admin) may change a status; tasks the user may not change are skipped.
    app.post("/api/tasks/bulk-status", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const status = String(req.body?.status || "");
            if (status !== "In Progress" && status !== "Done")
                return res.status(400).json({ error: "Status must be In Progress or Done." });
            const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 200);
            if (!ids.length)
                return res.status(400).json({ error: "Tick at least one task." });
            const remark = String(req.body?.remark || "").trim().slice(0, 1000);
            const [taskRows] = await db.query("SELECT `id`, `status` FROM `tasks` WHERE `id` IN (?)", [ids]);
            const current = new Map(taskRows.map((row) => [String(row.id), String(row.status)]));
            let changed = 0;
            let skipped = 0;
            for (const taskId of ids) {
                if (!current.has(taskId)) {
                    skipped += 1;
                    continue;
                }
                if (current.get(taskId) === status)
                    continue;
                if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee") {
                    skipped += 1;
                    continue;
                }
                const now = nowIso();
                await db.query("UPDATE `tasks` SET `status` = ?, `statusByName` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [status, user.name, now, user.name, taskId]);
                await addSystemRemark(db, taskId, `Status changed to ${status}.${remark ? " " + remark : ""}`, user);
                changed += 1;
            }
            return res.json({ ok: true, changed, skipped });
        }
        catch (error) {
            return fail(res, "Changing the status", error);
        }
    });
    app.post("/api/tasks/:id/remarks", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            const remark = String(req.body?.remark || "").trim().slice(0, 4000);
            if (!remark)
                return res.status(400).json({ error: "Write a remark first." });
            if (!isSuper(user) && !(await myRole(db, taskId, user.id)))
                return res.status(403).json({ error: "Only assignees and trackers can add remarks." });
            await db.query("INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, ?, ?, 'remark', ?, ?)", [crypto.randomUUID(), taskId, user.id, user.name, remark, nowIso()]);
            await touchTask(db, taskId, user.name);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Saving the remark", error);
        }
    });
    app.post("/api/tasks/:id/reassign", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            const toUserId = String(req.body?.userId || "").trim();
            const remark = String(req.body?.remark || "").trim().slice(0, 1000);
            if (!toUserId)
                return res.status(400).json({ error: "Choose a user." });
            if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee")
                return res.status(403).json({ error: "Only an assignee can reassign." });
            const [taskRows] = await db.query("SELECT `status` FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
            if (String(taskRows[0]?.status) === "Done")
                return res.status(400).json({ error: "A Done task cannot be reassigned." });
            const [userRows] = await db.query("SELECT `id`, `name` FROM `users` WHERE `id` = ? AND `status` = 'Active' LIMIT 1", [toUserId]);
            const target = userRows[0];
            if (!target)
                return res.status(400).json({ error: "That user is not active." });
            const [peopleRows] = await db.query("SELECT `userId`, `role` FROM `task_people` WHERE `taskId` = ?", [taskId]);
            const current = peopleRows.map((row) => ({ userId: String(row.userId), role: row.role }));
            if (current.some((person) => person.userId === toUserId && person.role === "assignee") && current.filter((person) => person.role === "assignee").length === 1) {
                return res.status(400).json({ error: "This user is already the only assignee." });
            }
            const now = nowIso();
            await db.query("UPDATE `task_people` SET `role` = 'tracker' WHERE `taskId` = ? AND `userId` <> ?", [taskId, toUserId]);
            if (current.some((person) => person.userId === toUserId)) {
                await db.query("UPDATE `task_people` SET `role` = 'assignee' WHERE `taskId` = ? AND `userId` = ?", [taskId, toUserId]);
            }
            else {
                await db.query("INSERT INTO `task_people` (`id`, `taskId`, `userId`, `userName`, `role`, `addedAt`) VALUES (?, ?, ?, ?, 'assignee', ?)", [crypto.randomUUID(), taskId, toUserId, String(target.name || ""), now]);
            }
            await db.query("UPDATE `tasks` SET `status` = 'Assigned', `statusByName` = ?, `reassigned` = 1, `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [user.name, now, user.name, taskId]);
            // Given to a person by hand: no longer waiting for a tag.
            await markRouted(db, taskId);
            await addSystemRemark(db, taskId, `Reassigned to ${String(target.name || "")}.${remark ? " " + remark : ""}`, user);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Reassigning", error);
        }
    });
    // An assignee (or the System Admin) corrects the tags on a task, choosing from the master.
    app.post("/api/tasks/:id/tags", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee")
                return res.status(403).json({ error: "Only an assignee can change the tags." });
            const wanted = [...new Set((Array.isArray(req.body?.tagIds) ? req.body.tagIds : []).map((id) => String(id || "").trim()).filter(Boolean))];
            if (wanted.length > MAX_TAGS_PER_TASK)
                return res.status(400).json({ error: `At most ${MAX_TAGS_PER_TASK} tags per task.` });
            let valid = [];
            if (wanted.length) {
                const [rows] = await db.query("SELECT `id` FROM `task_tags` WHERE `id` IN (?) AND `status` = 'Active'", [wanted]);
                valid = rows.map((row) => String(row.id));
                if (valid.length !== wanted.length)
                    return res.status(400).json({ error: "One of the tags is not in the Task Tags Master." });
            }
            await db.query("DELETE FROM `task_tag_links` WHERE `taskId` = ?", [taskId]);
            for (const tagId of valid)
                await db.query("INSERT IGNORE INTO `task_tag_links` (`taskId`, `tagId`) VALUES (?, ?)", [taskId, tagId]);
            // Tags set by a person are never changed by the AI afterwards.
            const [aiRows] = await db.query("SELECT `refsJson` FROM `task_ai` WHERE `taskId` = ? LIMIT 1", [taskId]);
            const aiRow = aiRows[0];
            const meta = { ...parseAiMeta(aiRow?.refsJson), tagsManual: true };
            if (aiRow)
                await db.query("UPDATE `task_ai` SET `refsJson` = ? WHERE `taskId` = ?", [JSON.stringify(meta), taskId]);
            else
                await db.query("INSERT INTO `task_ai` (`taskId`, `summary`, `noAction`, `refsJson`, `aiStatus`, `attempts`, `model`, `updatedAt`) VALUES (?, '', 0, ?, 'Manual', 0, '', ?)", [taskId, JSON.stringify(meta), nowIso()]);
            await addSystemRemark(db, taskId, "Tags changed.", user);
            await touchTask(db, taskId, user.name);
            // The people of the new tags come onto the task (and a held task is released).
            await routeTaskByTags(db, taskId);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Changing the tags", error);
        }
    });
    // Mark a task as needing no action, or bring it back.
    app.post("/api/tasks/:id/no-action", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee")
                return res.status(403).json({ error: "Only an assignee can change this." });
            const noAction = req.body?.noAction === true ? 1 : 0;
            const [rows] = await db.query("SELECT `taskId` FROM `task_ai` WHERE `taskId` = ? LIMIT 1", [taskId]);
            if (rows.length) {
                await db.query("UPDATE `task_ai` SET `noAction` = ?, `updatedAt` = ? WHERE `taskId` = ?", [noAction, nowIso(), taskId]);
            }
            else {
                await db.query("INSERT INTO `task_ai` (`taskId`, `summary`, `noAction`, `refsJson`, `aiStatus`, `attempts`, `model`, `updatedAt`) VALUES (?, '', ?, '{}', 'Manual', 0, '', ?)", [taskId, noAction, nowIso()]);
            }
            await addSystemRemark(db, taskId, noAction ? "Marked as no action needed." : "Marked as needing action.", user);
            await touchTask(db, taskId, user.name);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Changing no-action", error);
        }
    });
    // Task Tags Master.
    app.get("/api/task-tags", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const [rows] = await ctx.db.query("SELECT g.`id`, g.`name`, g.`description`, g.`otherNames`, g.`createdBy`, g.`createdReason`, g.`isNew`, g.`createdAt`, (SELECT COUNT(*) FROM `task_tag_links` l WHERE l.`tagId` = g.`id`) AS usedIn FROM `task_tags` g WHERE g.`status` = 'Active' ORDER BY g.`name`");
            // How far the AI has got, for the System Admin.
            let aiStatus = null;
            if (isSuper(ctx.user)) {
                const since = MAIL_AI_FROM ? "AND t.`lastMailAt` >= ?" : "";
                const sinceParams = MAIL_AI_FROM ? [MAIL_AI_FROM] : [];
                const [countRows] = await ctx.db.query(`SELECT COUNT(*) AS total,
             SUM(CASE WHEN ai.\`aiStatus\` IN ('Done', 'Stale') THEN 1 ELSE 0 END) AS readCount,
             SUM(CASE WHEN ai.\`aiStatus\` = 'Error' AND ai.\`attempts\` >= 3 THEN 1 ELSE 0 END) AS failed,
             SUM(CASE WHEN ai.\`taskId\` IS NULL OR (ai.\`aiStatus\` = 'Error' AND ai.\`attempts\` < 3) THEN 1 ELSE 0 END) AS waiting
           FROM \`tasks\` t LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\` WHERE 1 = 1 ${since}`, sinceParams);
                const [lastRows] = await ctx.db.query("SELECT MAX(`updatedAt`) AS lastReadAt FROM `task_ai` WHERE `aiStatus` = 'Done'");
                const [errorRows] = await ctx.db.query("SELECT `refsJson`, `updatedAt` FROM `task_ai` WHERE `aiStatus` = 'Error' ORDER BY `updatedAt` DESC LIMIT 1");
                let lastError = "";
                try {
                    lastError = String(JSON.parse(String(errorRows[0]?.refsJson || "{}")).error || "");
                }
                catch {
                    lastError = "";
                }
                const counts = countRows[0] || {};
                aiStatus = {
                    total: Number(counts.total || 0), read: Number(counts.readCount || 0), failed: Number(counts.failed || 0), waiting: Number(counts.waiting || 0),
                    lastReadAt: lastRows[0]?.lastReadAt || null, lastError, lastErrorAt: errorRows[0]?.updatedAt || null,
                    from: MAIL_AI_FROM || null, perMinute: MAIL_AI_BATCH,
                };
            }
            // The tag list itself must always load; a problem in the people part is shown, not fatal.
            let tagPeople = new Map();
            let waiting = { tags: [], untagged: 0 };
            let mappingError = "";
            try {
                tagPeople = await loadTagPeople(ctx.db);
                waiting = await unmappedSummary(ctx.db);
            }
            catch (error) {
                console.error(`${LOG} Loading tag people failed:`, error);
                mappingError = String(error?.message || error).slice(0, 300);
            }
            const waitingByTag = new Map(waiting.tags.map((tag) => [tag.id, tag]));
            return res.json({
                canManage: isSuper(ctx.user),
                canMap: canMap(ctx.user),
                mappingError: canMap(ctx.user) ? mappingError : "",
                tagRouting: MAIL_TAG_ROUTING,
                untagged: waiting.untagged,
                aiOn: MAIL_AI_ENABLED,
                aiStatus,
                tags: rows.map((row) => {
                    const people = tagPeople.get(String(row.id));
                    return {
                        ...row, otherNames: parseOtherNames(row.otherNames), isNew: Number(row.isNew || 0) === 1, usedIn: Number(row.usedIn || 0),
                        assignees: people?.assignees || [], trackers: people?.trackers || [], mappedBy: people?.mappedBy || "",
                        // Tasks held back because this tag has no assignee yet.
                        waiting: waitingByTag.get(String(row.id))?.waiting || 0, oldestWaiting: waitingByTag.get(String(row.id))?.oldest || "",
                    };
                }),
            });
        }
        catch (error) {
            return fail(res, "Loading the tags", error);
        }
    });
    // System Admin: rename a tag, edit its description and other names, or mark it as reviewed.
    // System Admin: add a tag to the Task Tags Master by hand (owner, 11-Dec-2026).
    app.post("/api/task-tags", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            if (!isSuper(user))
                return res.status(403).json({ error: "Only the System Admin can change the Task Tags Master." });
            const name = cleanTagName(req.body?.name);
            if (!name)
                return res.status(400).json({ error: "A tag name is 1 to 4 words, without numbers." });
            const master = await loadMasterTags(db);
            const clash = master.find((entry) => findMasterTag([entry], name));
            if (clash)
                return res.status(400).json({ error: `"${clash.name}" already means this.` });
            const description = String(req.body?.description || "").trim().slice(0, 500);
            const id = crypto.randomUUID();
            await db.query("INSERT INTO `task_tags` (`id`, `name`, `description`, `otherNames`, `createdBy`, `createdReason`, `isNew`, `status`, `createdAt`) VALUES (?, ?, ?, '[]', ?, 'Added by hand', 0, 'Active', ?)", [id, name, description, String(user.name || "System Admin").slice(0, 100), new Date().toISOString()]);
            return res.json({ ok: true, id, name });
        }
        catch (error) {
            return fail(res, "Adding the tag", error);
        }
    });
    app.post("/api/task-tags/:id", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            if (!isSuper(user))
                return res.status(403).json({ error: "Only the System Admin can change the Task Tags Master." });
            const id = String(req.params.id);
            const master = await loadMasterTags(db);
            const tag = master.find((entry) => entry.id === id);
            if (!tag)
                return res.status(404).json({ error: "Tag not found." });
            const name = req.body?.name === undefined ? tag.name : cleanTagName(req.body.name);
            if (!name)
                return res.status(400).json({ error: "A tag name is 1 to 4 words, without numbers." });
            const clash = master.find((entry) => entry.id !== id && findMasterTag([entry], name));
            if (clash)
                return res.status(400).json({ error: `"${clash.name}" already means this. Use Merge instead.` });
            const otherNames = req.body?.otherNames === undefined ? tag.otherNames : parseOtherNames(req.body.otherNames).map((other) => other.slice(0, 60)).slice(0, 20);
            // The old name stays as an other name, so the AI keeps recognising it.
            if (tagKey(name) !== tagKey(tag.name) && !otherNames.some((other) => tagKey(other) === tagKey(tag.name)))
                otherNames.push(tag.name);
            const description = req.body?.description === undefined ? tag.description : String(req.body.description || "").trim().slice(0, 500);
            await db.query("UPDATE `task_tags` SET `name` = ?, `description` = ?, `otherNames` = ?, `isNew` = 0 WHERE `id` = ?", [name, description, JSON.stringify(otherNames), id]);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Saving the tag", error);
        }
    });
    // Tasks this one could be joined into: open tasks the user may act on.
    app.get("/api/tasks/:id/merge-candidates", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            const search = String(req.query.search || "").trim().slice(0, 100);
            const where = ["t.`id` <> ?", "t.`status` <> 'Done'"];
            const params = [taskId];
            if (!isSuper(user)) {
                where.push("EXISTS (SELECT 1 FROM `task_people` p WHERE p.`taskId` = t.`id` AND p.`userId` = ? AND p.`role` = 'assignee')");
                params.push(user.id);
            }
            if (search) {
                const clause = taskSearchClause(search);
                where.push(clause.sql);
                params.push(...clause.params);
            }
            const [rows] = await db.query(`SELECT t.\`id\`, t.\`title\`, t.\`sender\`, t.\`lastMailAt\` FROM \`tasks\` t WHERE ${where.join(" AND ")} ORDER BY t.\`lastMailAt\` DESC LIMIT 30`, params);
            return res.json(rows);
        }
        catch (error) {
            return fail(res, "Loading tasks to join", error);
        }
    });
    // Move chosen mails of this task into a new task (two matters that landed in one).
    app.post("/api/tasks/:id/split", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const taskId = String(req.params.id);
            if (!(await manages(db, user, taskId)) && (await myRole(db, taskId, user.id)) !== "assignee")
                return res.status(403).json({ error: "Only an assignee can separate a task." });
            const mailIds = (Array.isArray(req.body?.mailIds) ? req.body.mailIds : []).map((id) => String(id || "").trim()).filter(Boolean).slice(0, 200);
            const newId = await splitTask(db, taskId, mailIds, user.name);
            if (!newId)
                return res.status(400).json({ error: "Choose at least one mail to move, and leave at least one." });
            return res.json({ ok: true, id: newId });
        }
        catch (error) {
            return fail(res, "Separating the task", error);
        }
    });
    // Join this task into another one (two tasks that are really one matter).
    app.post("/api/tasks/:id/merge", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            const fromId = String(req.params.id);
            const intoId = String(req.body?.intoId || "").trim();
            if (!intoId || intoId === fromId)
                return res.status(400).json({ error: "Choose the task to join into." });
            // Only someone who may act on both tasks.
            const mayAct = async (taskId) => (await manages(db, user, taskId)) || (await myRole(db, taskId, user.id)) === "assignee";
            if (!(await mayAct(fromId)) || !(await mayAct(intoId)))
                return res.status(403).json({ error: "Only an assignee of both tasks can join them." });
            const joined = await mergeTasks(db, fromId, intoId, `Task joined into this one by ${user.name}.`, user.name);
            if (!joined)
                return res.status(404).json({ error: "Task not found." });
            return res.json({ ok: true, id: intoId });
        }
        catch (error) {
            return fail(res, "Joining the tasks", error);
        }
    });
    // Who gets the tasks of this tag. Saving it releases every task that was waiting on the tag.
    app.post("/api/task-tags/:id/people", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            if (!canMap(user))
                return res.status(403).json({ error: "You are not allowed to map tags." });
            const id = String(req.params.id);
            const [tagRows] = await db.query("SELECT `id` FROM `task_tags` WHERE `id` = ? AND `status` = 'Active' LIMIT 1", [id]);
            if (!tagRows.length)
                return res.status(404).json({ error: "Tag not found." });
            const clean = (value) => [...new Set((Array.isArray(value) ? value : []).map((entry) => String(entry || "").trim()).filter(Boolean))].slice(0, 30);
            const assigneeIds = clean(req.body?.assigneeIds);
            const trackerIds = clean(req.body?.trackerIds);
            const all = [...new Set([...assigneeIds, ...trackerIds])];
            if (all.length) {
                const [userRows] = await db.query("SELECT `id` FROM `users` WHERE `id` IN (?) AND `status` = 'Active'", [all]);
                if (userRows.length !== all.length)
                    return res.status(400).json({ error: "One of the chosen users is not active." });
            }
            await setTagPeople(db, id, assigneeIds, trackerIds, user.name);
            // Every open task of this tag follows the new mapping.
            const released = await routeHeldTasksOfTag(db, id);
            return res.json({ ok: true, released });
        }
        catch (error) {
            return fail(res, "Saving the tag's people", error);
        }
    });
    // System Admin: merge one tag into another. Every task carrying the old tag gets the other one.
    app.post("/api/task-tags/:id/merge", async (req, res) => {
        try {
            const ctx = await guard(req, res);
            if (!ctx)
                return;
            const { db, user } = ctx;
            if (!isSuper(user))
                return res.status(403).json({ error: "Only the System Admin can merge tags." });
            const fromId = String(req.params.id);
            const intoId = String(req.body?.intoId || "").trim();
            if (!intoId || intoId === fromId)
                return res.status(400).json({ error: "Choose a different tag to merge into." });
            const master = await loadMasterTags(db);
            const from = master.find((entry) => entry.id === fromId);
            const into = master.find((entry) => entry.id === intoId);
            if (!from || !into)
                return res.status(404).json({ error: "Tag not found." });
            await db.query("INSERT IGNORE INTO `task_tag_links` (`taskId`, `tagId`) SELECT `taskId`, ? FROM `task_tag_links` WHERE `tagId` = ?", [intoId, fromId]);
            await db.query("DELETE FROM `task_tag_links` WHERE `tagId` = ?", [fromId]);
            const otherNames = [...into.otherNames];
            for (const other of [from.name, ...from.otherNames]) {
                if (otherNames.length < 20 && tagKey(other) !== tagKey(into.name) && !otherNames.some((existing) => tagKey(existing) === tagKey(other)))
                    otherNames.push(other);
            }
            await db.query("UPDATE `task_tags` SET `otherNames` = ? WHERE `id` = ?", [JSON.stringify(otherNames), intoId]);
            await db.query("DELETE FROM `task_tags` WHERE `id` = ?", [fromId]);
            await forgetTagPeople(db, fromId);
            await routeHeldTasksOfTag(db, intoId);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Merging the tags", error);
        }
    });
    // Google script: which Drive copies to share with which task people, and its report back.
    app.get("/api/mail-intake/shares", async (req, res) => {
        if (mailIntakeSecretError(req, res))
            return;
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            await ensureMailTaskSchema(db);
            return res.json({ ok: true, shares: await pendingDriveShares(db) });
        }
        catch (error) {
            return fail(res, "Listing Drive shares", error);
        }
    });
    app.post("/api/mail-intake/shares", async (req, res) => {
        if (mailIntakeSecretError(req, res))
            return;
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            await ensureMailTaskSchema(db);
            const results = Array.isArray(req.body?.results) ? req.body.results.slice(0, 200) : [];
            let saved = 0;
            for (const result of results) {
                const driveFileId = String(result?.driveFileId || "").trim().slice(0, 100);
                const email = String(result?.email || "").trim().toLowerCase().slice(0, 191);
                if (!driveFileId || !email)
                    continue;
                // A refused share is recorded too, so the same pair is not tried every minute.
                await db.query("DELETE FROM `mail_file_shares` WHERE `driveFileId` = ? AND `email` = ?", [driveFileId, email]);
                await db.query("INSERT INTO `mail_file_shares` (`driveFileId`, `email`, `status`, `note`, `updatedAt`) VALUES (?, ?, ?, ?, ?)", [driveFileId, email, result?.ok === true ? "Done" : "Refused", String(result?.note || "").slice(0, 300), nowIso()]);
                saved += 1;
            }
            return res.json({ ok: true, saved });
        }
        catch (error) {
            return fail(res, "Saving Drive shares", error);
        }
    });
    if (!MAIL_TASKS_ENABLED)
        return;
    startMailAi(deps.getPool, () => MAIL_AI_MODEL || deps.geminiModel?.() || "gemini-flash-latest");
    const run = () => {
        void (async () => {
            const db = await deps.getPool();
            if (!db)
                return;
            const made = await processPendingMails(db);
            if (made)
                console.log(`${LOG} Mails turned into tasks: ${made}`);
            await purgeNoiseTasks(db);
            // Owner, 10-Dec-2026: tasks and mails from before 8 Dec out of the app (kept in archive_ tables).
            await archiveOldTasksOnce(db).catch((error) => console.warn(`${LOG} Old tasks could not be archived:`, error.message));
            await rerouteOpenTasksOnce(db);
        })().catch((error) => console.warn(`${LOG} Task run failed:`, error.message));
    };
    // Right after mails arrive, once shortly after start-up (backlog), and as a slow safety net.
    setMailSavedHook(run);
    setTimeout(run, 90_000).unref();
    setInterval(run, 10 * 60_000).unref();
    // WhatsApp to the people who map tags, while tasks are waiting on unmapped tags.
    const alert = () => {
        void (async () => {
            const db = await deps.getPool();
            if (!db)
                return;
            await ensureMailTaskSchema(db);
            const outcome = await runRoutingAlert(db);
            if (outcome === "sent")
                console.log(`${LOG} Unmapped tags alert sent on WhatsApp.`);
        })().catch((error) => console.warn(`${LOG} Unmapped tags alert failed:`, error.message));
    };
    setTimeout(alert, 5 * 60_000).unref();
    setInterval(alert, 10 * 60_000).unref();
}
