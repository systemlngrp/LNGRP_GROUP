// Tasks View: who gets a task is decided by its tags, not by who received the mail.
// Each tag in the Task Tags Master carries Assignees and Trackers. A task is held back
// (in nobody's list) until it has a tag with at least one assignee; then those people are
// put on it. Tags without people are listed as "Unmapped Tags", and the people who map
// them are reminded on WhatsApp.
import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { MAIL_AI_FROM, MAIL_TAG_ROUTING } from "./config.js";
import { sendWhatsappTextMessage, type WhatsappSenderConfig } from "./whatsappSender.js";

const LOG = "[MAIL_ROUTING]";
type Db = Pick<mysql.Pool, "query">;
export const TAG_MAPPING_MENU = "/tasks/unmapped-tags";
export const UNTAGGED_MENU = "/tasks/untagged";
export const TAGS_MASTER_MENU = "/tasks/tags";
export const DASHBOARD_MENU = "/tasks/dashboard";
export type TagPeople = { assignees: { id: string; name: string }[]; trackers: { id: string; name: string }[]; mappedBy: string; mappedAt: string };

const nowIso = () => new Date().toISOString();

/** Is a mail received at this time routed by tags? Only mails the AI will read are. */
export function tagRoutingApplies(receivedAt: unknown): boolean {
  if (!MAIL_TAG_ROUTING) return false;
  return !MAIL_AI_FROM || String(receivedAt || "") >= MAIL_AI_FROM;
}

export async function ensureRoutingSchema(db: Db) {
  await db.query(`CREATE TABLE IF NOT EXISTS \`task_tag_people\` (
    \`tagId\` VARCHAR(36) NOT NULL,
    \`userId\` VARCHAR(36) NOT NULL,
    \`role\` VARCHAR(20) NOT NULL,
    PRIMARY KEY (\`tagId\`, \`userId\`)
  ) DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`task_tag_mapping\` (
    \`tagId\` VARCHAR(36) PRIMARY KEY,
    \`mappedBy\` VARCHAR(255),
    \`mappedAt\` VARCHAR(30)
  ) DEFAULT CHARSET=utf8mb4`);
  // One row per task that is routed by tags. Held = waiting for a tag with people.
  await db.query(`CREATE TABLE IF NOT EXISTS \`task_routing\` (
    \`taskId\` VARCHAR(36) PRIMARY KEY,
    \`state\` VARCHAR(20) NOT NULL DEFAULT 'Held',
    \`updatedAt\` VARCHAR(30),
    KEY \`idx_task_routing_state\` (\`state\`)
  ) DEFAULT CHARSET=utf8mb4`);
  // What the mail AI used each day (India date), to compare with the Gemini bill.
  await db.query(`CREATE TABLE IF NOT EXISTS \`task_ai_usage\` (
    \`day\` VARCHAR(10) PRIMARY KEY,
    \`calls\` INT NOT NULL DEFAULT 0,
    \`promptTokens\` BIGINT NOT NULL DEFAULT 0,
    \`outputTokens\` BIGINT NOT NULL DEFAULT 0,
    \`thoughtTokens\` BIGINT NOT NULL DEFAULT 0
  ) DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`task_alerts\` (
    \`alertKey\` VARCHAR(100) PRIMARY KEY,
    \`sentAt\` VARCHAR(30)
  ) DEFAULT CHARSET=utf8mb4`);
}

/** A new task waits here until its tags say who gets it. */
export async function holdTask(db: Db, taskId: string) {
  await db.query("INSERT IGNORE INTO `task_routing` (`taskId`, `state`, `updatedAt`) VALUES (?, 'Held', ?)", [taskId, nowIso()]);
}

/** null = an older task (people came from the mail's recipients). */
export async function routingState(db: Db, taskId: string): Promise<"Held" | "Routed" | null> {
  const [rows] = await db.query("SELECT `state` FROM `task_routing` WHERE `taskId` = ? LIMIT 1", [taskId]);
  const state = String((rows as any[])[0]?.state || "");
  return state === "Held" || state === "Routed" ? state : null;
}

export async function markRouted(db: Db, taskId: string) {
  await db.query("UPDATE `task_routing` SET `state` = 'Routed', `updatedAt` = ? WHERE `taskId` = ?", [nowIso(), taskId]);
}

// The users table and the task tables can have different text collations on the live
// database, and MySQL refuses to join such columns. So users are read on their own and
// matched here, never joined in SQL.
async function activeUserNames(db: Db): Promise<Map<string, string>> {
  const [rows] = await db.query("SELECT `id`, `name` FROM `users` WHERE `status` = 'Active'");
  return new Map((rows as any[]).map((row) => [String(row.id), String(row.name || "")]));
}

/** Assignees and trackers of every tag that has any. */
export async function loadTagPeople(db: Db): Promise<Map<string, TagPeople>> {
  const names = await activeUserNames(db);
  const [peopleRows] = await db.query("SELECT `tagId`, `userId`, `role` FROM `task_tag_people`");
  const rows = (peopleRows as any[])
    .filter((row) => names.has(String(row.userId)))
    .map((row) => ({ ...row, name: names.get(String(row.userId)) || "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const [metaRows] = await db.query("SELECT `tagId`, `mappedBy`, `mappedAt` FROM `task_tag_mapping`");
  const meta = new Map((metaRows as any[]).map((row) => [String(row.tagId), row]));
  const map = new Map<string, TagPeople>();
  for (const row of rows) {
    const tagId = String(row.tagId);
    const entry = map.get(tagId) || { assignees: [], trackers: [], mappedBy: String(meta.get(tagId)?.mappedBy || ""), mappedAt: String(meta.get(tagId)?.mappedAt || "") };
    (row.role === "assignee" ? entry.assignees : entry.trackers).push({ id: String(row.userId), name: String(row.name || "") });
    map.set(tagId, entry);
  }
  return map;
}

/** Tags that have at least one assignee. */
export async function mappedTagIds(db: Db): Promise<Set<string>> {
  const names = await activeUserNames(db);
  const [rows] = await db.query("SELECT `tagId`, `userId` FROM `task_tag_people` WHERE `role` = 'assignee'");
  return new Set((rows as any[]).filter((row) => names.has(String(row.userId))).map((row) => String(row.tagId)));
}

/** Replaces a tag's assignees and trackers. A person named in both is an assignee. */
export async function setTagPeople(db: Db, tagId: string, assigneeIds: string[], trackerIds: string[], mappedBy: string) {
  const assignees = [...new Set(assigneeIds)];
  const trackers = [...new Set(trackerIds)].filter((id) => !assignees.includes(id));
  await db.query("DELETE FROM `task_tag_people` WHERE `tagId` = ?", [tagId]);
  for (const userId of assignees) await db.query("INSERT IGNORE INTO `task_tag_people` (`tagId`, `userId`, `role`) VALUES (?, ?, 'assignee')", [tagId, userId]);
  for (const userId of trackers) await db.query("INSERT IGNORE INTO `task_tag_people` (`tagId`, `userId`, `role`) VALUES (?, ?, 'tracker')", [tagId, userId]);
  await db.query("DELETE FROM `task_tag_mapping` WHERE `tagId` = ?", [tagId]);
  await db.query("INSERT INTO `task_tag_mapping` (`tagId`, `mappedBy`, `mappedAt`) VALUES (?, ?, ?)", [tagId, mappedBy.slice(0, 255), nowIso()]);
}

/** The AI's own mapping: a new tag takes the people of the existing tag it belongs with. */
export async function copyTagPeople(db: Db, fromTagId: string, toTagId: string): Promise<boolean> {
  const [rows] = await db.query("SELECT `userId`, `role` FROM `task_tag_people` WHERE `tagId` = ?", [fromTagId]);
  const people = rows as any[];
  if (!people.some((row) => row.role === "assignee")) return false;
  await setTagPeople(
    db, toTagId,
    people.filter((row) => row.role === "assignee").map((row) => String(row.userId)),
    people.filter((row) => row.role !== "assignee").map((row) => String(row.userId)),
    "AI",
  );
  return true;
}

export async function forgetTagPeople(db: Db, tagId: string) {
  await db.query("DELETE FROM `task_tag_people` WHERE `tagId` = ?", [tagId]);
  await db.query("DELETE FROM `task_tag_mapping` WHERE `tagId` = ?", [tagId]);
}

export type RouteOutcome = "routed" | "held" | "skipped";
const CHUNK = 200;

/**
 * Sets the people of tasks exactly as their tags say: the tags' assignees and trackers go
 * on, everybody else comes off. The Task Tags Master is the one rule.
 *  - A task a person reassigned by hand is left alone.
 *  - A Done task is left alone (a held one still gets its people, nobody is removed).
 *  - A task whose tags have no assignee is held back (Untagged Tasks / Unmapped Tags).
 *  - An older task, whose people came from the mail's recipients, is taken over only when
 *    `adopt` is set.
 * `released` counts the tasks that were waiting and now have their people.
 */
/**
 * Fuel Drain Alerts (owner, 30-Dec-2026): every such alert is a task for both the LNKI plant head
 * and the dispatch desk, whichever mailbox it came to, and always needs action.
 */
export const FUEL_ALERT_EMAILS = ["lnki.planthead@lngrp.in", "dispatchdesk@lngrp.in"];
export const isFuelAlert = (title: unknown) => /fuel\s*(drain|theft)/i.test(String(title || ""));
async function fuelAlertUserIds(db: Db): Promise<string[]> {
  const [rows] = await db.query("SELECT `id` FROM `users` WHERE `status` = 'Active' AND LOWER(TRIM(`email`)) IN (?)", [FUEL_ALERT_EMAILS]);
  return (rows as any[]).map((row) => String(row.id));
}

/** Open fuel alerts: marked as needing action and given both people (runs with the task loop). */
export async function fixFuelAlertTasks(db: Db): Promise<number> {
  const [rows] = await db.query("SELECT `id` FROM `tasks` WHERE `status` <> 'Done' AND (`title` LIKE '%fuel%drain%' OR `title` LIKE '%fuel%theft%')");
  const ids = (rows as any[]).map((row) => String(row.id));
  if (!ids.length) return 0;
  await db.query("UPDATE `task_ai` SET `noAction` = 0 WHERE `taskId` IN (?) AND `noAction` = 1", [ids]);
  const { changed } = await syncTasksByTags(db, ids, { adopt: true });
  return changed;
}

export async function syncTasksByTags(db: Db, taskIds: string[], opts: { adopt?: boolean } = {}): Promise<{ outcomes: Map<string, RouteOutcome>; released: number; changed: number }> {
  const outcomes = new Map<string, RouteOutcome>();
  let released = 0;
  let changed = 0;
  const ids = [...new Set(taskIds.map((id) => String(id || "")).filter(Boolean))];
  if (!ids.length) return { outcomes, released, changed };
  const names = await activeUserNames(db);
  const fuelUsers = (await fuelAlertUserIds(db)).filter((userId) => names.has(userId));
  const [tagPeopleRows] = await db.query("SELECT `tagId`, `userId`, `role` FROM `task_tag_people`");
  const peopleOfTag = new Map<string, { userId: string; role: "assignee" | "tracker" }[]>();
  for (const row of tagPeopleRows as any[]) {
    const userId = String(row.userId);
    if (!names.has(userId)) continue;
    const list = peopleOfTag.get(String(row.tagId)) || [];
    list.push({ userId, role: row.role === "assignee" ? "assignee" : "tracker" });
    peopleOfTag.set(String(row.tagId), list);
  }
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK);
    const [taskRows] = await db.query("SELECT `id`, `title`, `status`, `reassigned` FROM `tasks` WHERE `id` IN (?)", [chunk]);
    const taskById = new Map((taskRows as any[]).map((row) => [String(row.id), row]));
    const [routingRows] = await db.query("SELECT `taskId`, `state` FROM `task_routing` WHERE `taskId` IN (?)", [chunk]);
    const stateById = new Map((routingRows as any[]).map((row) => [String(row.taskId), String(row.state)]));
    const [linkRows] = await db.query("SELECT l.`taskId`, l.`tagId`, g.`name` FROM `task_tag_links` l JOIN `task_tags` g ON g.`id` = l.`tagId` WHERE l.`taskId` IN (?)", [chunk]);
    const linksById = new Map<string, { tagId: string; name: string }[]>();
    for (const row of linkRows as any[]) {
      const list = linksById.get(String(row.taskId)) || [];
      list.push({ tagId: String(row.tagId), name: String(row.name || "") });
      linksById.set(String(row.taskId), list);
    }
    const [presentRows] = await db.query("SELECT `taskId`, `userId`, `role` FROM `task_people` WHERE `taskId` IN (?)", [chunk]);
    const presentById = new Map<string, Map<string, string>>();
    for (const row of presentRows as any[]) {
      const map = presentById.get(String(row.taskId)) || new Map<string, string>();
      map.set(String(row.userId), String(row.role));
      presentById.set(String(row.taskId), map);
    }
    const [aiRows] = await db.query("SELECT `taskId`, `noAction` FROM `task_ai` WHERE `taskId` IN (?)", [chunk]);
    const noActionById = new Map((aiRows as any[]).map((row) => [String(row.taskId), Number(row.noAction || 0) === 1]));

    for (const taskId of chunk) {
      const task = taskById.get(taskId);
      const fuel = Boolean(task) && isFuelAlert(task.title) && fuelUsers.length > 0;
      if (!task || Number(task.reassigned || 0) === 1) { outcomes.set(taskId, "skipped"); continue; }
      const rawState = stateById.get(taskId) || "";
      const state: "Held" | "Routed" | null = rawState === "Held" || rawState === "Routed" ? rawState : null;
      const done = String(task.status) === "Done";
      if (!state && (!(opts.adopt || fuel) || done)) { outcomes.set(taskId, "skipped"); continue; }

      const wanted = new Map<string, "assignee" | "tracker">();
      const tagNames: string[] = [];
      for (const link of linksById.get(taskId) || []) {
        const people = peopleOfTag.get(link.tagId) || [];
        if (people.some((person) => person.role === "assignee") && !tagNames.includes(link.name)) tagNames.push(link.name);
        // A person who is an assignee on one tag and a tracker on another is an assignee.
        for (const person of people) if (person.role === "assignee" || !wanted.has(person.userId)) wanted.set(person.userId, person.role);
      }
      if (fuel) for (const userId of fuelUsers) wanted.set(userId, "assignee");
      const byName = (a: string, b: string) => (names.get(a) || "").localeCompare(names.get(b) || "");
      const assigneeIds = [...wanted].filter(([, role]) => role === "assignee").map(([userId]) => userId).sort(byName);
      const present = presentById.get(taskId) || new Map<string, string>();
      const now = nowIso();

      if (!assigneeIds.length) {
        if (state === "Held") { outcomes.set(taskId, "held"); continue; }
        // Nothing to do for a task that is finished or needs no action.
        if (done || noActionById.get(taskId)) { outcomes.set(taskId, "skipped"); continue; }
        // It had people, but no tag of it has an assignee: back to waiting.
        await db.query("DELETE FROM `task_people` WHERE `taskId` = ?", [taskId]);
        await db.query("INSERT IGNORE INTO `task_routing` (`taskId`, `state`, `updatedAt`) VALUES (?, 'Held', ?)", [taskId, now]);
        await db.query("UPDATE `task_routing` SET `state` = 'Held', `updatedAt` = ? WHERE `taskId` = ?", [now, taskId]);
        await db.query(
          "INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, 'System', 'system', ?, ?)",
          [crypto.randomUUID(), taskId, "Waiting for a tag with assignees (Task Tags Master).", now],
        );
        changed += 1;
        outcomes.set(taskId, "held");
        continue;
      }
      if (done && state !== "Held") { outcomes.set(taskId, "skipped"); continue; }

      let touched = false;
      for (const [userId, role] of wanted) {
        const has = present.get(userId);
        if (!has) {
          await db.query(
            "INSERT IGNORE INTO `task_people` (`id`, `taskId`, `userId`, `userName`, `role`, `addedAt`) VALUES (?, ?, ?, ?, ?, ?)",
            [crypto.randomUUID(), taskId, userId, names.get(userId) || "", role, now],
          );
          touched = true;
        } else if (has !== role && (role === "assignee" || !done)) {
          await db.query("UPDATE `task_people` SET `role` = ? WHERE `taskId` = ? AND `userId` = ?", [role, taskId, userId]);
          touched = true;
        }
      }
      if (!done) {
        const extra = [...present.keys()].filter((userId) => !wanted.has(userId));
        if (extra.length) {
          await db.query("DELETE FROM `task_people` WHERE `taskId` = ? AND `userId` IN (?)", [taskId, extra]);
          touched = true;
        }
      }
      const remark = `Assigned by tag (${tagNames.join(", ")}) to ${assigneeIds.map((userId) => names.get(userId) || "").join(", ")}.`.slice(0, 2000);
      if (state === "Held") {
        await markRouted(db, taskId);
        await db.query("UPDATE `tasks` SET `lastUpdateAt` = ?, `lastUpdateBy` = 'System' WHERE `id` = ?", [now, taskId]);
        released += 1;
      } else if (!state) {
        await db.query("INSERT IGNORE INTO `task_routing` (`taskId`, `state`, `updatedAt`) VALUES (?, 'Routed', ?)", [taskId, now]);
      }
      if (state === "Held" || touched) {
        await db.query(
          "INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, 'System', 'system', ?, ?)",
          [crypto.randomUUID(), taskId, remark, now],
        );
        changed += 1;
      }
      outcomes.set(taskId, "routed");
    }
  }
  return { outcomes, released, changed };
}

/** One task: its people become those of its tags (see syncTasksByTags). */
export async function routeTaskByTags(db: Db, taskId: string): Promise<RouteOutcome> {
  const { outcomes } = await syncTasksByTags(db, [taskId], { adopt: MAIL_TAG_ROUTING });
  return outcomes.get(String(taskId)) || "skipped";
}

/**
 * After a tag's people change: every open task carrying the tag follows the new mapping.
 * Returns how many waiting tasks went to their people.
 */
export async function routeHeldTasksOfTag(db: Db, tagId: string): Promise<number> {
  const [rows] = await db.query(
    "SELECT l.`taskId` FROM `task_tag_links` l JOIN `tasks` t ON t.`id` = l.`taskId` WHERE l.`tagId` = ? AND t.`reassigned` = 0 AND (t.`status` <> 'Done' OR EXISTS (SELECT 1 FROM `task_routing` r WHERE r.`taskId` = t.`id` AND r.`state` = 'Held')) LIMIT 5000",
    [tagId],
  );
  const { released } = await syncTasksByTags(db, (rows as any[]).map((row) => String(row.taskId)), { adopt: MAIL_TAG_ROUTING });
  return released;
}

const REROUTE_KEY = "reroute-by-tags-v1";
let rerouting = false;

/**
 * One time: open tasks made before tag routing (people from the mail's recipients), and
 * tasks that kept earlier people, get exactly the people of their tags. Only tasks the AI
 * has finished reading; reassigned and Done tasks are left alone.
 */
export async function rerouteOpenTasksOnce(db: Db): Promise<number> {
  if (!MAIL_TAG_ROUTING || rerouting) return 0;
  rerouting = true;
  try {
    const [done] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` = ? LIMIT 1", [REROUTE_KEY]);
    if ((done as any[]).length) return 0;
    const [rows] = await db.query(
      `SELECT t.\`id\` FROM \`tasks\` t JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\` WHERE t.\`status\` <> 'Done' AND t.\`reassigned\` = 0 AND ${AI_FINISHED}`,
    );
    const { changed } = await syncTasksByTags(db, (rows as any[]).map((row) => String(row.id)), { adopt: true });
    await db.query("INSERT IGNORE INTO `task_alerts` (`alertKey`, `sentAt`) VALUES (?, ?)", [REROUTE_KEY, nowIso()]);
    if (changed) console.log(`${LOG} Open tasks set to the people of their tags: ${changed}`);
    return changed;
  } finally {
    rerouting = false;
  }
}

// A held task counts as waiting only while it is open and needs action.
const WAITING = "r.`state` = 'Held' AND t.`status` <> 'Done' AND (ai.`noAction` IS NULL OR ai.`noAction` = 0)";
// The AI has had its turn: it read the task, or gave up on it.
export const AI_FINISHED = "(ai.`aiStatus` IN ('Done', 'Stale', 'Manual') OR (ai.`aiStatus` = 'Error' AND ai.`attempts` >= 3))";

/** What is waiting for a person: tags without assignees (with their held tasks) and untagged tasks. */
export async function unmappedSummary(db: Db): Promise<{ tags: { id: string; name: string; waiting: number; oldest: string }[]; untagged: number }> {
  const [tagRows] = await db.query(
    `SELECT g.\`id\`, g.\`name\`, COUNT(*) AS waiting, MIN(t.\`lastMailAt\`) AS oldest
     FROM \`task_routing\` r JOIN \`tasks\` t ON t.\`id\` = r.\`taskId\` LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
     JOIN \`task_tag_links\` l ON l.\`taskId\` = t.\`id\` JOIN \`task_tags\` g ON g.\`id\` = l.\`tagId\`
     WHERE ${WAITING} GROUP BY g.\`id\`, g.\`name\` ORDER BY g.\`name\``,
  );
  const mapped = await mappedTagIds(db);
  const [untaggedRows] = await db.query(
    `SELECT COUNT(*) AS n FROM \`task_routing\` r JOIN \`tasks\` t ON t.\`id\` = r.\`taskId\` LEFT JOIN \`task_ai\` ai ON ai.\`taskId\` = t.\`id\`
     WHERE ${WAITING} AND ${AI_FINISHED} AND NOT EXISTS (SELECT 1 FROM \`task_tag_links\` l WHERE l.\`taskId\` = t.\`id\`)`,
  );
  return {
    tags: (tagRows as any[]).filter((row) => !mapped.has(String(row.id))).map((row) => ({ id: String(row.id), name: String(row.name), waiting: Number(row.waiting || 0), oldest: String(row.oldest || "") })),
    untagged: Number((untaggedRows as any[])[0]?.n || 0),
  };
}

export const DEFAULT_UNMAPPED_MESSAGE = `🏷️ *TASKS WAITING FOR MAPPING*

These tags have no Assignee / Tracker. Their tasks are held back until you map them:
{{tags}}

*Untagged tasks:* {{untagged}}

Please update immediately:
{{link}}`;

export function buildUnmappedMessage(template: string, summary: { tags: { name: string; waiting: number }[]; untagged: number }, appUrl: string) {
  const base = /\{\{\s*tags\s*\}\}/.test(template) ? template : DEFAULT_UNMAPPED_MESSAGE;
  const tags = summary.tags.length ? summary.tags.map((tag) => `• ${tag.name} – ${tag.waiting} task${tag.waiting === 1 ? "" : "s"}`).join("\n") : "• None";
  return base
    .replace(/\{\{\s*tags\s*\}\}/g, tags)
    .replace(/\{\{\s*untagged\s*\}\}/g, String(summary.untagged))
    .replace(/\{\{\s*link\s*\}\}/g, `${appUrl.replace(/\/+$/, "")}/#${TAG_MAPPING_MENU}`);
}

/** India date and time of day, for the once-a-day reminder. */
function indiaClock(now: Date) {
  const shifted = new Date(now.getTime() + 5.5 * 3600_000);
  return { date: shifted.toISOString().slice(0, 10), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

type Send = (config: WhatsappSenderConfig, message: string) => Promise<{ status: string; error?: string }>;

/**
 * WhatsApp to the people who map tags: at once when a tag first has tasks waiting, and once
 * each morning while anything is still waiting. Uses the WhatsApp Master configuration
 * saved for the "Unmapped Tags" menu; without one, nothing is sent.
 */
export async function runRoutingAlert(db: Db, options: { send?: Send; now?: Date } = {}): Promise<"sent" | "nothing" | "not-configured" | "failed"> {
  if (!MAIL_TAG_ROUTING) return "nothing";
  const summary = await unmappedSummary(db);
  if (!summary.tags.length && !summary.untagged) return "nothing";
  const clock = indiaClock(options.now || new Date());
  const keys = summary.tags.map((tag) => `tag:${tag.id}`);
  if (summary.untagged) keys.push(`untagged:${clock.date}`);
  if (clock.minutes >= 9 * 60 + 30) keys.push(`daily:${clock.date}`);
  const [sentRows] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` IN (?)", [keys]);
  const already = new Set((sentRows as any[]).map((row) => String(row.alertKey)));
  const fresh = keys.filter((key) => !already.has(key));
  if (!fresh.length) return "nothing";

  let config: any = null;
  try {
    const [rows] = await db.query(
      "SELECT `loginId`, `pass`, `groupId`, `message` FROM `whatsapp_configs` WHERE `active` = 'Yes' AND `menu` = ? ORDER BY `updateTimestamp` DESC, `id` DESC LIMIT 1",
      [TAG_MAPPING_MENU],
    );
    config = (rows as any[])[0] || null;
  } catch { config = null; }
  if (!config?.loginId || !config?.pass || config.pass === "********" || !config?.groupId) return "not-configured";

  const message = buildUnmappedMessage(String(config.message || ""), summary, process.env.APP_PUBLIC_URL || "https://system.lngrp.in");
  const send: Send = options.send || ((senderConfig, text) => sendWhatsappTextMessage(senderConfig, text));
  const result = await send({ loginId: String(config.loginId), pass: String(config.pass), groupId: String(config.groupId), message: String(config.message || "") }, message);
  if (result.status !== "Sent") {
    console.warn(`${LOG} WhatsApp alert was not sent:`, result.error || result.status);
    return "failed";
  }
  for (const key of fresh) await db.query("INSERT IGNORE INTO `task_alerts` (`alertKey`, `sentAt`) VALUES (?, ?)", [key, nowIso()]);
  return "sent";
}
