// Tasks View: every stored mail becomes a task (or joins the task of its conversation).
// Tables of their own (tasks, task_mails, task_people, task_remarks); no existing ERP
// table is written. Off unless MAIL_TASKS=on.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAIL_TASKS_ENABLED } from "./config.js";
import { ensureMailIntakeSchema, mailFilesDir, setMailSavedHook } from "./mailIntake.js";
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
 * - A user who sent the mail tracks it, unless they are also an assignee.
 */
export function decideTaskPeople(mail, userIdByEmail) {
    const ids = (emails) => [...new Set(emails.map((email) => userIdByEmail.get(email)).filter(Boolean))];
    const toUsers = ids(extractEmails(mail.toList));
    const ccUsers = ids(extractEmails(mail.ccList));
    const receivedUsers = ids(mailboxList(mail.seenInMailboxes));
    const others = [...new Set([...ccUsers, ...receivedUsers])].filter((id) => !toUsers.includes(id));
    const assignees = toUsers.length ? toUsers : others;
    const trackers = toUsers.length ? others : [];
    for (const id of ids(extractEmails(mail.sender))) {
        if (!assignees.includes(id) && !trackers.includes(id))
            trackers.push(id);
    }
    return { assignees, trackers };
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
    schemaReady = true;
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
        if (parent) {
            taskId = String(parent.id);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            await addPeople(db, taskId, decided, users, Number(parent.reassigned || 0) === 1);
            const reopened = String(parent.status) === "Done";
            await db.query("UPDATE `tasks` SET `status` = ?, `statusByName` = IF(?, 'System', `statusByName`), `lastMailAt` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = 'System' WHERE `id` = ?", [reopened ? "Assigned" : String(parent.status), reopened ? 1 : 0, mail.receivedAt || now, now, taskId]);
            await addSystemRemark(db, taskId, `New mail in this conversation from ${String(mail.sender || "unknown sender")}${reopened ? ". Task reopened." : "."}`);
        }
        else {
            taskId = crypto.randomUUID();
            await db.query("INSERT INTO `tasks` (`id`, `title`, `status`, `statusByName`, `reassigned`, `firstMailId`, `sender`, `lastMailAt`, `createdAt`, `lastUpdateAt`, `lastUpdateBy`) VALUES (?, ?, 'Assigned', 'System', 0, ?, ?, ?, ?, ?, 'System')", [taskId, String(mail.subject || "").trim().slice(0, 1000) || "(no subject)", mailId, String(mail.sender || "").slice(0, 500), mail.receivedAt || now, now, now]);
            await db.query("INSERT IGNORE INTO `task_mails` (`mailId`, `taskId`) VALUES (?, ?)", [mailId, taskId]);
            await addPeople(db, taskId, decided, users, false);
        }
    }
    await db.query("UPDATE `mail_messages` SET `processStatus` = 'Tasked' WHERE `id` = ?", [mailId]);
    return taskId;
}
let processing = false;
let processAgain = false;
/** Makes tasks for mails still marked New. Safe to call often; runs one at a time. */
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
            const [rows] = await db.query("SELECT `id`, `inReplyTo`, `referencesIds`, `sender`, `toList`, `ccList`, `subject`, `receivedAt`, `seenInMailboxes` FROM `mail_messages` WHERE `processStatus` = 'New' ORDER BY `receivedAt`, `collectedAt` LIMIT ?", [limit]);
            const mails = rows;
            if (!mails.length)
                break;
            const users = await loadTaskUsers(db);
            for (const mail of mails) {
                try {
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
        if (!deps.hasPermission(user, TASKS_MENU) && !deps.hasPermission(user, TASKS_TRACKING_MENU)) {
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
            const where = [];
            const params = [];
            let join = "";
            if (view === "all") {
                if (!isSuper(user))
                    return res.status(403).json({ error: "Only the System Admin can see all tasks." });
            }
            else if (view === "unmatched") {
                if (user.role !== "Admin")
                    return res.status(403).json({ error: "Forbidden" });
                where.push("NOT EXISTS (SELECT 1 FROM `task_people` p WHERE p.`taskId` = t.`id`)");
            }
            else {
                join = "JOIN `task_people` me ON me.`taskId` = t.`id` AND me.`userId` = ? AND me.`role` = ?";
                params.push(user.id, view === "tracking" ? "tracker" : "assignee");
            }
            if (status === "open")
                where.push("t.`status` <> 'Done'");
            else if (status === "done")
                where.push("t.`status` = 'Done'");
            if (search) {
                where.push("(t.`title` LIKE ? OR t.`sender` LIKE ?)");
                params.push(`%${search}%`, `%${search}%`);
            }
            const [rows] = await db.query(`SELECT t.\`id\`, t.\`title\`, t.\`status\`, t.\`statusByName\`, t.\`sender\`, t.\`lastMailAt\`, t.\`createdAt\`, t.\`lastUpdateAt\`, t.\`lastUpdateBy\`, m.\`attachmentCount\`
         FROM \`tasks\` t ${join} LEFT JOIN \`mail_messages\` m ON m.\`id\` = t.\`firstMailId\`
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY (t.\`status\` = 'Done'), t.\`lastUpdateAt\` DESC LIMIT 300`, params);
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
            return res.json(tasks.map((task) => ({ ...task, attachmentCount: Number(task.attachmentCount || 0), ...(people.get(String(task.id)) || { assignees: [], trackers: [] }) })));
        }
        catch (error) {
            return fail(res, "Loading tasks", error);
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
            if (!isSuper(user) && !(await myRole(db, String(file.taskId), user.id)))
                return res.status(403).json({ error: "Forbidden" });
            const root = mailFilesDir();
            const full = file.localPath ? path.resolve(root, String(file.localPath)) : "";
            if (!full || !full.startsWith(root + path.sep) || !fs.existsSync(full)) {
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
            if (!role && !isSuper(user) && !(user.role === "Admin" && !people.length))
                return res.status(403).json({ error: "Forbidden" });
            const [remarks] = await db.query("SELECT `id`, `userName`, `kind`, `remark`, `createdAt` FROM `task_remarks` WHERE `taskId` = ? ORDER BY `createdAt`", [taskId]);
            const [mails] = await db.query("SELECT m.`id`, m.`sender`, m.`toList`, m.`ccList`, m.`subject`, m.`bodyText`, m.`receivedAt` FROM `task_mails` tm JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE tm.`taskId` = ? ORDER BY m.`receivedAt`, m.`collectedAt`", [taskId]);
            const mailIds = mails.map((mail) => mail.id);
            let attachments = [];
            if (mailIds.length) {
                const [files] = await db.query("SELECT `id`, `mailId`, `filename`, `sizeBytes`, `localPath` FROM `mail_attachments` WHERE `mailId` IN (?) ORDER BY `filename`", [mailIds]);
                attachments = files.map((file) => ({ id: file.id, mailId: file.mailId, filename: file.filename, sizeBytes: Number(file.sizeBytes || 0), onServer: Boolean(file.localPath) }));
            }
            return res.json({ task, myRole: role, canManage: isSuper(user), people, remarks, mails, attachments });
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
            if (!isSuper(user) && (await myRole(db, taskId, user.id)) !== "assignee")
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
            if (!isSuper(user) && (await myRole(db, taskId, user.id)) !== "assignee")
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
            await addSystemRemark(db, taskId, `Reassigned to ${String(target.name || "")}.${remark ? " " + remark : ""}`, user);
            return res.json({ ok: true });
        }
        catch (error) {
            return fail(res, "Reassigning", error);
        }
    });
    if (!MAIL_TASKS_ENABLED)
        return;
    const run = () => {
        void (async () => {
            const db = await deps.getPool();
            if (!db)
                return;
            const made = await processPendingMails(db);
            if (made)
                console.log(`${LOG} Mails turned into tasks: ${made}`);
        })().catch((error) => console.warn(`${LOG} Task run failed:`, error.message));
    };
    // Right after mails arrive, once shortly after start-up (backlog), and as a slow safety net.
    setMailSavedHook(run);
    setTimeout(run, 90_000).unref();
    setInterval(run, 10 * 60_000).unref();
}
