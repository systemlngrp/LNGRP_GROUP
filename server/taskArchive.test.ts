import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { archiveOldTasksOnce } from "./taskArchive.js";

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  const query = async (sql: string, params: any[] = []) => {
    const flat: any[] = [];
    let index = 0;
    const text = sql.replace(/INSERT IGNORE/g, "INSERT OR IGNORE").replace(/\?/g, () => {
      const value = params[index++];
      if (Array.isArray(value)) { flat.push(...value); return value.map(() => "?").join(", "); }
      flat.push(value ?? null);
      return "?";
    });
    const statement = sqlite.prepare(text);
    if (/^\s*SELECT/i.test(text)) return [statement.all(...flat)];
    return [{ affectedRows: Number(statement.run(...flat).changes) }];
  };
  sqlite.exec(`
    CREATE TABLE task_alerts (alertKey TEXT PRIMARY KEY, sentAt TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, status TEXT, lastMailAt TEXT, createdAt TEXT);
    CREATE TABLE task_mails (taskId TEXT, mailId TEXT);
    CREATE TABLE task_people (id TEXT, taskId TEXT, userId TEXT);
    CREATE TABLE task_remarks (id TEXT, taskId TEXT, remark TEXT);
    CREATE TABLE task_ai (taskId TEXT, summary TEXT);
    CREATE TABLE task_tag_links (taskId TEXT, tagId TEXT);
    CREATE TABLE task_routing (taskId TEXT, state TEXT);
    CREATE TABLE task_tags (id TEXT, name TEXT);
    CREATE TABLE mail_messages (id TEXT PRIMARY KEY, subject TEXT, receivedAt TEXT, collectedAt TEXT);
    CREATE TABLE mail_attachments (id TEXT, mailId TEXT, filename TEXT);
    INSERT INTO tasks VALUES ('old-open', 'Old open', 'Assigned', '2026-12-05T10:00:00.000Z', '2026-12-05T10:00:00.000Z'),
      ('old-done', 'Old done', 'Done', '2026-12-07T18:29:59.000Z', '2026-12-07T10:00:00.000Z'),
      ('live', 'Started 5 Dec, reply 9 Dec', 'In Progress', '2026-12-09T05:00:00.000Z', '2026-12-05T10:00:00.000Z'),
      ('new', 'New', 'Assigned', '2026-12-07T18:30:00.000Z', '2026-12-07T18:30:00.000Z');
    INSERT INTO mail_messages VALUES ('m1', 'old open', '2026-12-05T10:00:00.000Z', ''), ('m2', 'old done', '2026-12-07T18:29:59.000Z', ''),
      ('m3', 'live first', '2026-12-05T10:00:00.000Z', ''), ('m4', 'live reply', '2026-12-09T05:00:00.000Z', ''),
      ('m5', 'new', '2026-12-07T18:30:00.000Z', ''), ('m6', 'unmatched old', '2026-12-04T10:00:00.000Z', ''), ('m7', 'unmatched new', '2026-12-09T10:00:00.000Z', '');
    INSERT INTO task_mails VALUES ('old-open', 'm1'), ('old-done', 'm2'), ('live', 'm3'), ('live', 'm4'), ('new', 'm5');
    INSERT INTO task_people VALUES ('p1', 'old-open', 'u1'), ('p2', 'live', 'u1');
    INSERT INTO task_remarks VALUES ('r1', 'old-done', 'x'), ('r2', 'new', 'y');
    INSERT INTO task_ai VALUES ('old-open', 's'), ('live', 's');
    INSERT INTO task_tag_links VALUES ('old-open', 'g1'), ('live', 'g1');
    INSERT INTO task_tags VALUES ('g1', 'Purchase Order');
    INSERT INTO mail_attachments VALUES ('a1', 'm1', 'po.pdf'), ('a3', 'm3', 'po.pdf'), ('a6', 'm6', 'x.pdf');
  `);
  return { db: { query } as any, sqlite };
}

const ids = (sqlite: DatabaseSync, sql: string) => (sqlite.prepare(sql).all() as any[]).map((row) => Object.values(row)[0]).sort();

describe("Archiving tasks before 8 Dec", () => {
  it("moves old tasks (open ones too) and old loose mails into archive tables, keeps live conversations whole", async () => {
    const { db, sqlite } = makeDb();
    assert.deepEqual(await archiveOldTasksOnce(db), { tasks: 2, mails: 3 });
    assert.deepEqual(ids(sqlite, "SELECT id FROM tasks"), ["live", "new"]);
    assert.deepEqual(ids(sqlite, "SELECT id FROM mail_messages"), ["m3", "m4", "m5", "m7"]);
    assert.deepEqual(ids(sqlite, "SELECT id FROM mail_attachments"), ["a3"]);
    assert.deepEqual(ids(sqlite, "SELECT taskId FROM task_people"), ["live"]);
    assert.deepEqual(ids(sqlite, "SELECT taskId FROM task_remarks"), ["new"]);
    assert.deepEqual(ids(sqlite, "SELECT taskId FROM task_tag_links"), ["live"]);
    // Nothing lost: all in the archive tables; tags untouched.
    assert.deepEqual(ids(sqlite, "SELECT id FROM archive_tasks"), ["old-done", "old-open"]);
    assert.deepEqual(ids(sqlite, "SELECT id FROM archive_mail_messages"), ["m1", "m2", "m6"]);
    assert.deepEqual(ids(sqlite, "SELECT id FROM archive_mail_attachments"), ["a1", "a6"]);
    assert.deepEqual(ids(sqlite, "SELECT taskId FROM archive_task_mails"), ["old-done", "old-open"]);
    assert.deepEqual(ids(sqlite, "SELECT id FROM task_tags"), ["g1"]);
    // Runs once.
    assert.equal(await archiveOldTasksOnce(db), null);
  });
});
