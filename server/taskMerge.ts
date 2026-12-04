// Joining two tasks into one: by a person (Merge), or by itself when the AI finds that a
// WhatsApp task is about the same party and the same order as another open WhatsApp task.
import crypto from "node:crypto";
import type mysql from "mysql2/promise";

type Db = Pick<mysql.Pool, "query">;
const JOIN_WINDOW_DAYS = 7;

/** Everything of task `fromId` moves into task `intoId`; `fromId` is then removed. */
export async function mergeTasks(db: Db, fromId: string, intoId: string, note: string, byName = "System"): Promise<boolean> {
  if (!fromId || !intoId || fromId === intoId) return false;
  const [rows] = await db.query("SELECT `id`, `lastMailAt` FROM `tasks` WHERE `id` IN (?)", [[fromId, intoId]]);
  const tasks = new Map((rows as any[]).map((row) => [String(row.id), row]));
  if (!tasks.has(fromId) || !tasks.has(intoId)) return false;
  const now = new Date().toISOString();

  await db.query("UPDATE `task_mails` SET `taskId` = ? WHERE `taskId` = ?", [intoId, fromId]);
  const [tagRows] = await db.query("SELECT `tagId` FROM `task_tag_links` WHERE `taskId` = ?", [fromId]);
  for (const row of tagRows as any[]) await db.query("INSERT IGNORE INTO `task_tag_links` (`taskId`, `tagId`) VALUES (?, ?)", [intoId, String(row.tagId)]);
  await db.query("DELETE FROM `task_tag_links` WHERE `taskId` = ?", [fromId]);

  // People of both tasks stay on the joined task; an assignee stays an assignee.
  const [intoPeople] = await db.query("SELECT `userId`, `role` FROM `task_people` WHERE `taskId` = ?", [intoId]);
  const present = new Map((intoPeople as any[]).map((row) => [String(row.userId), String(row.role)]));
  const [fromPeople] = await db.query("SELECT `id`, `userId`, `role` FROM `task_people` WHERE `taskId` = ?", [fromId]);
  for (const person of fromPeople as any[]) {
    const userId = String(person.userId);
    if (!present.has(userId)) await db.query("UPDATE `task_people` SET `taskId` = ? WHERE `id` = ?", [intoId, String(person.id)]);
    else if (person.role === "assignee" && present.get(userId) !== "assignee") await db.query("UPDATE `task_people` SET `role` = 'assignee' WHERE `taskId` = ? AND `userId` = ?", [intoId, userId]);
  }
  await db.query("DELETE FROM `task_people` WHERE `taskId` = ?", [fromId]);
  await db.query("UPDATE `task_remarks` SET `taskId` = ? WHERE `taskId` = ?", [intoId, fromId]);

  // If either task had already gone to its people, the joined task has.
  const [routing] = await db.query("SELECT `taskId`, `state` FROM `task_routing` WHERE `taskId` IN (?)", [[fromId, intoId]]);
  const states = new Map((routing as any[]).map((row) => [String(row.taskId), String(row.state)]));
  if (states.get(fromId) === "Routed" && states.get(intoId) === "Held") await db.query("UPDATE `task_routing` SET `state` = 'Routed', `updatedAt` = ? WHERE `taskId` = ?", [now, intoId]);
  await db.query("DELETE FROM `task_routing` WHERE `taskId` = ?", [fromId]);

  // The AI reads the joined task again, with all its mails.
  await db.query("DELETE FROM `task_ai` WHERE `taskId` = ?", [fromId]);
  await db.query("UPDATE `task_ai` SET `aiStatus` = 'Stale', `updatedAt` = ? WHERE `taskId` = ? AND `aiStatus` IN ('Done', 'Stale', 'Manual')", [now, intoId]);

  const lastMailAt = [String(tasks.get(fromId).lastMailAt || ""), String(tasks.get(intoId).lastMailAt || "")].sort().pop() || now;
  await db.query("UPDATE `tasks` SET `lastMailAt` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [lastMailAt, now, byName.slice(0, 255), intoId]);
  await db.query("DELETE FROM `tasks` WHERE `id` = ?", [fromId]);
  await db.query(
    "INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, ?, 'system', ?, ?)",
    [crypto.randomUUID(), intoId, byName.slice(0, 255), note.slice(0, 2000), now],
  );
  return true;
}

// "PO-4521", "PO No. 4521" and "4521" are the same order number.
/** Tasks a person has separated by hand are never joined again by the app. */
async function keptApart(db: Db, taskIds: string[]): Promise<boolean> {
  const [rows] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` IN (?) LIMIT 1", [taskIds.map((id) => `nojoin:${id}`)]);
  return (rows as any[]).length > 0;
}

/**
 * Moves the chosen mails of a task into a new task (two matters that landed in one).
 * The new task starts with the same people and tags; the AI reads both again.
 * Returns the new task's id, or "" when nothing could be moved.
 */
export async function splitTask(db: Db, taskId: string, mailIds: string[], byName: string): Promise<string> {
  const [taskRows] = await db.query("SELECT `id`, `status`, `reassigned`, `firstMailId` FROM `tasks` WHERE `id` = ? LIMIT 1", [taskId]);
  const task = (taskRows as any[])[0];
  if (!task) return "";
  const [mailRows] = await db.query(
    "SELECT m.`id`, m.`subject`, m.`sender`, m.`receivedAt` FROM `task_mails` tm JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE tm.`taskId` = ? ORDER BY m.`receivedAt`, m.`collectedAt`",
    [taskId],
  );
  const mails = mailRows as any[];
  const wanted = new Set(mailIds.map(String));
  const moving = mails.filter((mail) => wanted.has(String(mail.id)));
  const staying = mails.filter((mail) => !wanted.has(String(mail.id)));
  // At least one mail must move and at least one must stay.
  if (!moving.length || !staying.length) return "";
  const now = new Date().toISOString();
  const newId = crypto.randomUUID();
  const last = (list: any[]) => list.map((mail) => String(mail.receivedAt || "")).sort().pop() || now;
  await db.query(
    "INSERT INTO `tasks` (`id`, `title`, `status`, `statusByName`, `reassigned`, `firstMailId`, `sender`, `lastMailAt`, `createdAt`, `lastUpdateAt`, `lastUpdateBy`) VALUES (?, ?, 'Assigned', ?, ?, ?, ?, ?, ?, ?, ?)",
    [newId, String(moving[0].subject || "(no subject)").slice(0, 500), byName.slice(0, 255), Number(task.reassigned || 0), String(moving[0].id), String(moving[0].sender || "").slice(0, 500), last(moving), now, now, byName.slice(0, 255)],
  );
  await db.query("UPDATE `task_mails` SET `taskId` = ? WHERE `taskId` = ? AND `mailId` IN (?)", [newId, taskId, moving.map((mail) => String(mail.id))]);
  await db.query("UPDATE `tasks` SET `firstMailId` = ?, `lastMailAt` = ?, `lastUpdateAt` = ?, `lastUpdateBy` = ? WHERE `id` = ?", [String(staying[0].id), last(staying), now, byName.slice(0, 255), taskId]);

  const [people] = await db.query("SELECT `userId`, `userName`, `role` FROM `task_people` WHERE `taskId` = ?", [taskId]);
  for (const person of people as any[]) {
    await db.query("INSERT IGNORE INTO `task_people` (`id`, `taskId`, `userId`, `userName`, `role`, `addedAt`) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), newId, String(person.userId), String(person.userName || ""), String(person.role), now]);
  }
  const [tags] = await db.query("SELECT `tagId` FROM `task_tag_links` WHERE `taskId` = ?", [taskId]);
  for (const tag of tags as any[]) await db.query("INSERT IGNORE INTO `task_tag_links` (`taskId`, `tagId`) VALUES (?, ?)", [newId, String(tag.tagId)]);
  const [routing] = await db.query("SELECT `state` FROM `task_routing` WHERE `taskId` = ? LIMIT 1", [taskId]);
  const state = String((routing as any[])[0]?.state || "");
  if (state) await db.query("INSERT IGNORE INTO `task_routing` (`taskId`, `state`, `updatedAt`) VALUES (?, ?, ?)", [newId, state, now]);

  // The AI reads both again: the old summary covered both matters.
  await db.query("UPDATE `task_ai` SET `aiStatus` = 'Stale', `updatedAt` = ? WHERE `taskId` = ? AND `aiStatus` IN ('Done', 'Stale', 'Manual')", [now, taskId]);
  for (const id of [taskId, newId]) await db.query("INSERT IGNORE INTO `task_alerts` (`alertKey`, `sentAt`) VALUES (?, ?)", [`nojoin:${id}`, now]);
  const remark = (id: string, text: string) => db.query(
    "INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, ?, 'system', ?, ?)",
    [crypto.randomUUID(), id, byName.slice(0, 255), text.slice(0, 2000), now],
  );
  await remark(taskId, `${moving.length} mail${moving.length === 1 ? "" : "s"} moved to a new task by ${byName}: ${String(moving[0].subject || "")}`);
  await remark(newId, `Separated from another task by ${byName}.`);
  return newId;
}

const plain = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/^(purchaseorder|order|po|ref|reference|invoice|inv|bill)?(number|num|no)?(?=\d)/, "");
const partyKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|inc|co|company|india|m\/s|ms)\b/g, " ").replace(/[^a-z0-9]+/g, "");

function matterOf(refsJson: unknown): { party: string; reference: string } {
  let data: any = {};
  try { data = JSON.parse(String(refsJson || "{}")) || {}; } catch { data = {}; }
  const refs = data.references && typeof data.references === "object" ? data.references : data;
  return { party: partyKey(refs?.customer || refs?.party || refs?.supplier), reference: plain(refs?.poNumber || refs?.invoiceNumber || refs?.reference) };
}

/** Same party and the same order number: both must be known, or nothing is joined. */
export function sameMatter(a: { party: string; reference: string }, b: { party: string; reference: string }): boolean {
  if (!a.reference || a.reference !== b.reference) return false;
  if (a.party.length < 4 || b.party.length < 4) return false;
  return a.party === b.party || a.party.includes(b.party) || b.party.includes(a.party);
}

/**
 * After the AI has read a WhatsApp task: if another open WhatsApp task of the last week is
 * about the same party and the same order number (a PO and its annexure, a page sent
 * later), this task is joined into that one. Returns the task it was joined into, or "".
 */
export async function joinSameMatter(db: Db, taskId: string): Promise<string> {
  const [ownRows] = await db.query(
    "SELECT t.`id`, t.`createdAt`, m.`primaryMailbox`, ai.`refsJson` FROM `tasks` t JOIN `mail_messages` m ON m.`id` = t.`firstMailId` LEFT JOIN `task_ai` ai ON ai.`taskId` = t.`id` WHERE t.`id` = ? LIMIT 1",
    [taskId],
  );
  const own = (ownRows as any[])[0];
  if (!own || String(own.primaryMailbox) !== "whatsapp") return "";
  const matter = matterOf(own.refsJson);
  if (!matter.reference || matter.party.length < 4) return "";
  const since = new Date(Date.now() - JOIN_WINDOW_DAYS * 86_400_000).toISOString();
  const [rows] = await db.query(
    "SELECT t.`id`, ai.`refsJson` FROM `tasks` t JOIN `mail_messages` m ON m.`id` = t.`firstMailId` JOIN `task_ai` ai ON ai.`taskId` = t.`id` WHERE t.`id` <> ? AND t.`status` <> 'Done' AND t.`lastMailAt` >= ? AND m.`primaryMailbox` = 'whatsapp' AND ai.`aiStatus` IN ('Done', 'Stale') ORDER BY t.`createdAt` LIMIT 500",
    [taskId, since],
  );
  const match = (rows as any[]).find((row) => sameMatter(matter, matterOf(row.refsJson)));
  if (!match) return "";
  // Never undo what a person separated.
  if (await keptApart(db, [taskId, String(match.id)])) return "";
  const joined = await mergeTasks(db, taskId, String(match.id), "A further WhatsApp message about the same party and order was added to this task.");
  return joined ? String(match.id) : "";
}
