// Clearing old tasks (owner, 10-Dec-2026): every task with no mail on or after 8-Dec-2026
// (India), open ones included, and the mails before that day that belong to no remaining
// task, are taken out of the app. Nothing is lost: each row is first copied into a backup
// table of the same name with "archive_" in front, from which it can be restored.
// A conversation with a mail on or after 8 Dec stays whole, older mails included.
// Gmail, Google Drive, the "Email to Task" sheet, tags and orders are not touched.
type Db = { query: (sql: string, params?: any[]) => Promise<any> };

const LOG = "[TASK_ARCHIVE]";
/** 8-Dec-2026 00:00 in India. */
export const ARCHIVE_BEFORE = "2026-12-07T18:30:00.000Z";
const CHUNK = 300;

// Tables keyed by the task, then those keyed by the mail. Order matters: links before rows.
const TASK_TABLES: Array<[string, string]> = [
  ["task_people", "taskId"], ["task_remarks", "taskId"], ["task_ai", "taskId"], ["task_tag_links", "taskId"],
  ["task_routing", "taskId"], ["ai_order_jobs", "taskId"], ["ai_order_lines", "taskId"], ["task_mails", "taskId"], ["tasks", "id"],
];
const MAIL_TABLES: Array<[string, string]> = [["mail_attachments", "mailId"], ["wa_messages", "mailId"], ["mail_messages", "id"]];

async function tableExists(db: Db, table: string) {
  try { await db.query(`SELECT 1 FROM \`${table}\` LIMIT 1`); return true; } catch { return false; }
}

/** Copies the rows into archive_<table>, then removes them. Returns how many were moved. */
async function moveRows(db: Db, table: string, column: string, ids: string[]): Promise<number> {
  if (!ids.length || !(await tableExists(db, table))) return 0;
  const archive = `archive_${table}`;
  await db.query(`CREATE TABLE IF NOT EXISTS \`${archive}\` AS SELECT * FROM \`${table}\` WHERE 1 = 0`);
  let moved = 0;
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK);
    await db.query(`INSERT INTO \`${archive}\` SELECT * FROM \`${table}\` WHERE \`${column}\` IN (?)`, [chunk]);
    const [result] = await db.query(`DELETE FROM \`${table}\` WHERE \`${column}\` IN (?)`, [chunk]);
    moved += Number((result as any)?.affectedRows || 0);
  }
  return moved;
}

let busy = false;

/** Runs once (marked in task_alerts). Returns what was moved, or null when already done. */
export async function archiveOldTasksOnce(db: Db, before = ARCHIVE_BEFORE): Promise<{ tasks: number; mails: number } | null> {
  if (busy) return null;
  busy = true;
  try {
    const key = `archive-before:${before}`;
    const [done] = await db.query("SELECT `alertKey` FROM `task_alerts` WHERE `alertKey` = ? LIMIT 1", [key]);
    if ((done as any[]).length) return null;

    const [taskRows] = await db.query("SELECT `id` FROM `tasks` WHERE COALESCE(NULLIF(`lastMailAt`, ''), `createdAt`) < ?", [before]);
    const taskIds = (taskRows as any[]).map((row) => String(row.id));
    const old = new Set(taskIds);

    // Mails of those tasks, and older mails with no task at all; never a mail of a task that stays.
    const [linkRows] = await db.query("SELECT `taskId`, `mailId` FROM `task_mails`");
    const keep = new Set<string>();
    const linked = new Set<string>();
    const mailIds = new Set<string>();
    for (const row of linkRows as any[]) {
      const mailId = String(row.mailId);
      linked.add(mailId);
      if (old.has(String(row.taskId))) mailIds.add(mailId); else keep.add(mailId);
    }
    const [looseRows] = await db.query("SELECT `id` FROM `mail_messages` WHERE COALESCE(NULLIF(`receivedAt`, ''), `collectedAt`) < ?", [before]);
    for (const row of looseRows as any[]) if (!linked.has(String(row.id))) mailIds.add(String(row.id));
    for (const mailId of keep) mailIds.delete(mailId);
    const mails = [...mailIds];

    for (const [table, column] of TASK_TABLES) await moveRows(db, table, column, taskIds);
    for (const [table, column] of MAIL_TABLES) await moveRows(db, table, column, mails);

    await db.query("INSERT IGNORE INTO `task_alerts` (`alertKey`, `sentAt`) VALUES (?, ?)", [key, new Date().toISOString()]);
    console.log(`${LOG} Moved to the archive tables: ${taskIds.length} tasks, ${mails.length} mails (before ${before}).`);
    return { tasks: taskIds.length, mails: mails.length };
  } finally {
    busy = false;
  }
}
