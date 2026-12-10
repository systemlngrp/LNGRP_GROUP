import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

process.env.MAIL_TASKS = "on";
process.env.MAIL_INTAKE_SECRET = "test-secret";
const intake = await import("./mailIntake.js");
const tasks = await import("./mailTasks.js");

// Runs the real SQL of both modules on an in-memory database. Only MySQL-only
// spellings are translated; table and column names are checked for real.
function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  const translate = (sql: string) => {
    let out = sql.replace(/CONVERT\(((?:[^()]|\([^()]*\))+) USING utf8mb4\) COLLATE utf8mb4_unicode_ci/g, "$1").replace(/DEFAULT CHARSET=utf8mb4/g, "").replace(/INSERT IGNORE/g, "INSERT OR IGNORE").replace(/\bIF\(/g, "IIF(");
    if (/^\s*CREATE TABLE/.test(out)) {
      const open = out.indexOf("(");
      const close = out.lastIndexOf(")");
      const lines = out.slice(open + 1, close).split("\n").map((line) => line.trim().replace(/,$/, "")).filter(Boolean)
        .filter((line) => !/^KEY /.test(line))
        .map((line) => line.replace(/^UNIQUE KEY `[^`]+` /, "UNIQUE ").replace(/\(\d+\)\)/g, ")"));
      out = out.slice(0, open + 1) + lines.join(",\n") + ")";
    }
    return out;
  };
  const query = async (sql: string, params: any[] = []) => {
    const flat: any[] = [];
    let index = 0;
    const text = translate(sql).replace(/\?/g, () => {
      const value = params[index++];
      if (Array.isArray(value)) { flat.push(...value); return value.map(() => "?").join(", "); }
      flat.push(value === undefined ? null : typeof value === "boolean" ? Number(value) : value);
      return "?";
    });
    try {
      const statement = sqlite.prepare(text);
      if (/^\s*SELECT/i.test(text)) return [statement.all(...flat)];
      const info = statement.run(...flat);
      return [{ affectedRows: Number(info.changes) }];
    } catch (error) {
      if (/UNIQUE constraint failed/.test(String((error as Error).message))) throw Object.assign(error as Error, { code: "ER_DUP_ENTRY" });
      throw new Error(`${(error as Error).message}\nSQL: ${text}`);
    }
  };
  sqlite.exec("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, designation TEXT, role TEXT, status TEXT)");
  return { db: { query } as any, sqlite };
}

const users = {
  npd: { id: "u-npd", name: "Deborishi", email: "npd@lngrp.in", role: "Employee", status: "Active" },
  mis: { id: "u-mis", name: "Abhijit", email: "MISDESK@lngrp.in", role: "Employee", status: "Active" },
  ops: { id: "u-ops", name: "Atwar", email: "operations@lngrp.in", role: "Employee", status: "Active" },
  boss: { id: "u-boss", name: "Vivek", email: "vivekagarwal@lngrp.in", role: "Admin", status: "Active" },
  other: { id: "u-other", name: "Outsider", email: "accountant@lngrp.in", role: "Employee", status: "Active" },
};

function mail(overrides: Record<string, unknown> = {}) {
  return intake.parseMailPayload({
    uniqueKey: "rfc:1", mailbox: "npd@lngrp.in", messageId: "g1", threadId: "g1",
    internetMessageId: "<po1@cust.com>", sender: "Dipankar <d@cust.com>",
    to: "Npd <npd@lngrp.in>, Mis <misdesk@lngrp.in>, Someone <x@cust.com>", cc: "Atwar <operations@lngrp.in>",
    subject: "Purchase order 4500018280", body: "PFA signed PO", receivedAt: "2026-12-03T10:00:00Z",
    seenInMailboxes: "npd@lngrp.in, misdesk@lngrp.in, operations@lngrp.in, vivekagarwal@lngrp.in", ...overrides,
  }) as any;
}

function makeApp(db: any, current: { user: any }) {
  const routes: Record<string, (req: any, res: any) => Promise<any>> = {};
  const app = { post: (p: string, h: any) => { routes["POST " + p] = h; }, get: (p: string, h: any) => { routes["GET " + p] = h; } };
  tasks.registerMailTasks(app as any, {
    getPool: async () => db,
    getRequestUser: async () => current.user,
    // Everyone here has the task menus; nobody but Admins has the Dashboard menu.
    hasPermission: (user: any, menu: string) => user.role === "Admin" || (user.id !== "u-noaccess" && menu !== "/tasks/dashboard"),
    isSuperAdmin: (user: any) => user.id === "u-super",
  });
  const call = async (key: string, req: any = {}) => {
    const res: any = { statusCode: 200, body: null, headers: {} };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: any) => { res.body = body; return res; };
    res.setHeader = (name: string, value: string) => { res.headers[name] = value; };
    await routes[key]({ query: {}, params: {}, body: {}, headers: {}, ...req }, res);
    return res;
  };
  return { call };
}

let originalCwd = "";
let workDir = "";
before(() => {
  originalCwd = process.cwd();
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-tasks-"));
  process.chdir(workDir);
});
after(() => {
  process.chdir(originalCwd);
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("who gets a task", () => {
  const byEmail = new Map([["npd@lngrp.in", "A"], ["misdesk@lngrp.in", "B"], ["operations@lngrp.in", "C"], ["boss@lngrp.in", "D"]]);

  it("To are assignees; CC and BCC are trackers", () => {
    const result = tasks.decideTaskPeople({ toList: "N <NPD@lngrp.in>, x@cust.com", ccList: "operations@lngrp.in", seenInMailboxes: '["npd@lngrp.in","operations@lngrp.in","boss@lngrp.in"]', sender: "c@cust.com" }, byEmail);
    assert.deepEqual(result, { assignees: ["A"], trackers: ["C", "D"], sentOnly: false });
  });

  it("with none of our users in To, everyone who received it is an assignee", () => {
    const result = tasks.decideTaskPeople({ toList: "x@cust.com", ccList: "npd@lngrp.in", seenInMailboxes: "npd@lngrp.in, boss@lngrp.in", sender: "c@cust.com" }, byEmail);
    assert.deepEqual(result, { assignees: ["A", "D"], trackers: [], sentOnly: false });
  });

  it("an internal sender tracks the task", () => {
    const result = tasks.decideTaskPeople({ toList: "misdesk@lngrp.in", ccList: "", seenInMailboxes: "misdesk@lngrp.in", sender: "Boss <boss@lngrp.in>" }, byEmail);
    assert.deepEqual(result, { assignees: ["B"], trackers: ["D"], sentOnly: false });
  });

  it("our own mail to a customer has no assignee; the sender and CC'd colleagues track", () => {
    const result = tasks.decideTaskPeople({ toList: "x@cust.com", ccList: "operations@lngrp.in", seenInMailboxes: "npd@lngrp.in, operations@lngrp.in", sender: "N <npd@lngrp.in>" }, byEmail);
    assert.deepEqual(result, { assignees: [], trackers: ["C", "A"], sentOnly: true });
  });

  it("our own mail to a group address is a task for the colleagues who received it", () => {
    const result = tasks.decideTaskPeople({ toList: "all@lngrp.in", ccList: "", seenInMailboxes: "boss@lngrp.in, npd@lngrp.in, misdesk@lngrp.in", sender: "boss@lngrp.in" }, byEmail);
    assert.deepEqual(result, { assignees: ["A", "B"], trackers: ["D"], sentOnly: false });
  });

  it("reads the message ids a reply points to", () => {
    assert.deepEqual(tasks.referencedMessageIds("<b@x>", "<a@x> <b@x>"), ["<b@x>", "<a@x>"]);
    assert.deepEqual(tasks.referencedMessageIds("", ""), []);
  });

  it("reassigning leaves one assignee and turns the rest into trackers", () => {
    const next = tasks.rolesAfterReassign([{ userId: "A", role: "assignee" }, { userId: "B", role: "assignee" }, { userId: "C", role: "tracker" }], "D");
    assert.deepEqual(next, [{ userId: "A", role: "tracker" }, { userId: "B", role: "tracker" }, { userId: "C", role: "tracker" }, { userId: "D", role: "assignee" }]);
  });
});

describe("tasks from mails, end to end", () => {
  it("creates, tracks, reassigns and reopens a task", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    const { db, sqlite } = makeDb();
    const insertUser = sqlite.prepare("INSERT INTO users (id, name, email, designation, role, status) VALUES (?, ?, ?, '', ?, ?)");
    Object.values(users).forEach((user) => insertUser.run(user.id, user.name, user.email, user.role, user.status));
    await tasks.ensureMailTaskSchema(db);
    const current = { user: users.npd as any };
    const { call } = makeApp(db, current);
    const people = () => sqlite.prepare("SELECT userId, role FROM task_people ORDER BY userId").all().map((row: any) => `${row.userId}:${row.role}`);

    // A mail to two of our users, one in CC, one who received it unnamed (BCC), with a file.
    const pdf = Buffer.from("%PDF test").toString("base64");
    await intake.saveMail(db, mail({ attachments: [{ filename: "PO.pdf", mimeType: "application/pdf", size: 9, dataBase64: pdf }] }));
    assert.equal(await tasks.processPendingMails(db), 1);
    assert.deepEqual(people(), ["u-boss:tracker", "u-mis:assignee", "u-npd:assignee", "u-ops:tracker"]);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()!.n, 1);

    // The same mail arriving again from another mailbox changes nothing.
    await intake.saveMail(db, mail({ mailbox: "misdesk@lngrp.in", messageId: "g2" }));
    await tasks.processPendingMails(db);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()!.n, 1);
    assert.equal(people().length, 4);

    // My Tasks for an assignee, Tracking for a tracker, nothing for an outsider.
    let res = await call("GET /api/tasks", { query: { view: "my" } });
    assert.equal(res.body.length, 1);
    assert.deepEqual(res.body[0].assignees, ["Abhijit", "Deborishi"]);
    assert.equal(res.body[0].attachmentCount, 1);
    const taskId = res.body[0].id;
    current.user = users.ops;
    assert.equal((await call("GET /api/tasks", { query: { view: "my" } })).body.length, 0);
    assert.equal((await call("GET /api/tasks", { query: { view: "tracking" } })).body.length, 1);
    current.user = users.other;
    assert.equal((await call("GET /api/tasks", { query: { view: "my" } })).body.length, 0);
    assert.equal((await call("GET /api/tasks/:id", { params: { id: taskId } })).statusCode, 403);

    // A tracker can remark but cannot change the status or reassign.
    current.user = users.ops;
    assert.equal((await call("POST /api/tasks/:id/remarks", { params: { id: taskId }, body: { remark: "Please do today" } })).statusCode, 200);
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "Done" } })).statusCode, 403);
    assert.equal((await call("POST /api/tasks/:id/reassign", { params: { id: taskId }, body: { userId: users.other.id } })).statusCode, 403);

    // An assignee takes it up; everyone sees who did.
    current.user = users.mis;
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "Working" } })).statusCode, 400);
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "In Progress" } })).statusCode, 200);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.body.task.status, "In Progress");
    assert.equal(res.body.task.statusByName, "Abhijit");
    assert.equal(res.body.task.lastUpdateBy, "Abhijit");
    assert.equal(res.body.myRole, "assignee");
    assert.equal(res.body.mails.length, 1);
    assert.equal(res.body.attachments[0].filename, "PO.pdf");
    assert.ok(res.body.remarks.some((remark: any) => remark.remark === "Please do today" && remark.userName === "Atwar"));

    // The file opens for people on the task only.
    const fileId = res.body.attachments[0].id;
    current.user = users.other;
    assert.equal((await call("GET /api/tasks/attachments/:id", { params: { id: fileId } })).statusCode, 403);

    // Reassign: the new person is the only assignee; earlier assignees track.
    current.user = users.mis;
    assert.equal((await call("POST /api/tasks/:id/reassign", { params: { id: taskId }, body: { userId: users.other.id, remark: "Accounts to handle" } })).statusCode, 200);
    assert.deepEqual(people(), ["u-boss:tracker", "u-mis:tracker", "u-npd:tracker", "u-ops:tracker", "u-other:assignee"]);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.body.task.status, "Assigned");
    assert.equal(res.body.myRole, "tracker");
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "Done" } })).statusCode, 403);

    // The new assignee finishes it; a Done task cannot be reassigned.
    current.user = users.other;
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "Done" } })).statusCode, 200);
    assert.equal((await call("POST /api/tasks/:id/reassign", { params: { id: taskId }, body: { userId: users.npd.id } })).statusCode, 400);
    assert.equal((await call("GET /api/tasks", { query: { view: "my", status: "open" } })).body.length, 0);
    assert.equal((await call("GET /api/tasks", { query: { view: "my", status: "done" } })).body.length, 1);

    // A reply in the same conversation joins the task and reopens it; the earlier
    // assignee stays a tracker because the task was reassigned.
    await intake.saveMail(db, mail({ uniqueKey: "rfc:2", messageId: "g3", internetMessageId: "<re1@cust.com>", inReplyTo: "<po1@cust.com>", references: "<po1@cust.com>", subject: "Re: Purchase order 4500018280", receivedAt: "2026-12-03T12:00:00Z" }));
    assert.equal(await tasks.processPendingMails(db), 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()!.n, 1);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.body.task.status, "Assigned");
    assert.equal(res.body.mails.length, 2);
    assert.deepEqual(people(), ["u-boss:tracker", "u-mis:tracker", "u-npd:tracker", "u-ops:tracker", "u-other:assignee"]);

    // A mail to nobody we know still becomes a task, visible to Admins as unmatched.
    await intake.saveMail(db, mail({ uniqueKey: "rfc:3", mailbox: "info@lngrp.in", messageId: "g4", internetMessageId: "<n@x>", to: "info@lngrp.in", cc: "", seenInMailboxes: "info@lngrp.in", subject: "Hello" }));
    await tasks.processPendingMails(db);
    assert.equal((await call("GET /api/tasks", { query: { view: "unmatched" } })).statusCode, 403);
    current.user = users.boss;
    res = await call("GET /api/tasks", { query: { view: "unmatched" } });
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].title, "Hello");
    assert.equal((await call("GET /api/tasks/:id", { params: { id: res.body[0].id } })).statusCode, 200);

    // The System Admin sees every task and can act on any of them.
    current.user = users.boss;
    assert.equal((await call("GET /api/tasks", { query: { view: "all" } })).statusCode, 403);
    assert.equal((await call("GET /api/tasks/:id", { params: { id: taskId } })).statusCode, 200);
    current.user = { id: "u-super", name: "System Admin", role: "Admin", status: "Active" };
    res = await call("GET /api/tasks", { query: { view: "all", status: "all" } });
    assert.equal(res.body.length, 2);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.myRole, null);
    assert.equal(res.body.canManage, true);
    assert.equal((await call("POST /api/tasks/:id/remarks", { params: { id: taskId }, body: { remark: "Admin note" } })).statusCode, 200);
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "In Progress" } })).statusCode, 200);
    assert.equal((await call("POST /api/tasks/:id/reassign", { params: { id: taskId }, body: { userId: users.npd.id } })).statusCode, 200);
    assert.deepEqual(people().filter((entry) => entry.endsWith(":assignee")), ["u-npd:assignee"]);
    assert.equal(people().some((entry) => entry.startsWith("u-super")), false);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.body.task.lastUpdateBy, "System Admin");

    // Drive copies are to be shared with each task's assignees and trackers, once.
    sqlite.prepare("UPDATE mail_attachments SET driveFileId = 'DRIVE1' WHERE filename = 'PO.pdf'").run();
    let shares = await tasks.pendingDriveShares(db);
    assert.deepEqual(shares.map((share: any) => share.email).sort(), ["accountant@lngrp.in", "misdesk@lngrp.in", "npd@lngrp.in", "operations@lngrp.in", "vivekagarwal@lngrp.in"]);
    assert.ok(shares.every((share: any) => share.driveFileId === "DRIVE1"));
    const noSecret = await call("GET /api/mail-intake/shares", { headers: {} });
    assert.equal(noSecret.statusCode, 401);
    const secret = { "x-mail-intake-secret": "test-secret" };
    assert.equal((await call("GET /api/mail-intake/shares", { headers: secret })).body.shares.length, 5);
    res = await call("POST /api/mail-intake/shares", { headers: secret, body: { results: [
      { driveFileId: "DRIVE1", email: "NPD@lngrp.in", ok: true }, { driveFileId: "DRIVE1", email: "misdesk@lngrp.in", ok: true },
      { driveFileId: "DRIVE1", email: "accountant@lngrp.in", ok: false, note: "Drive refused" }, { driveFileId: "", email: "x@lngrp.in", ok: true },
    ] } });
    assert.equal(res.body.saved, 3);
    shares = await tasks.pendingDriveShares(db);
    assert.deepEqual(shares.map((share: any) => share.email).sort(), ["operations@lngrp.in", "vivekagarwal@lngrp.in"]);

    // No menu access, no tasks.
    current.user = { id: "u-noaccess", name: "No", role: "Employee", status: "Active" };
    assert.equal((await call("GET /api/tasks", { query: { view: "my" } })).statusCode, 403);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM mail_messages WHERE processStatus <> 'Tasked'").get()!.n, 0);
  });
});

describe("conversations: sent mails and late originals", () => {
  it("keeps our own replies with the task without making them tasks", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    const { db, sqlite } = makeDb();
    const insertUser = sqlite.prepare("INSERT INTO users (id, name, email, designation, role, status) VALUES (?, ?, ?, '', ?, ?)");
    Object.values(users).forEach((user) => insertUser.run(user.id, user.name, user.email, user.role, user.status));
    await tasks.ensureMailTaskSchema(db);
    const current = { user: users.npd as any };
    const { call } = makeApp(db, current);
    const count = (sql: string) => Number((sqlite.prepare(sql).get() as any).n);
    const status = (key: string) => (sqlite.prepare("SELECT processStatus FROM mail_messages WHERE uniqueKey = ?").get(key) as any).processStatus;

    // 1. One of our users writes to a customer first: stored, but not a task.
    await intake.saveMail(db, mail({ uniqueKey: "s1", messageId: "s1", internetMessageId: "<quote@lngrp.in>", sender: "Deborishi <npd@lngrp.in>", to: "Buyer <b@cust.com>", cc: "", subject: "Quotation for cartons", body: "Our quotation is attached.", receivedAt: "2026-12-01T09:00:00Z", seenInMailboxes: "npd@lngrp.in" }));
    assert.equal(await tasks.processPendingMails(db), 1);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 0);
    assert.equal(status("s1"), "SentOnly");

    // 2. The customer answers: now it is a task, and it carries our quotation too.
    await intake.saveMail(db, mail({ uniqueKey: "r1", messageId: "r1", internetMessageId: "<ans@cust.com>", inReplyTo: "<quote@lngrp.in>", references: "<quote@lngrp.in>", sender: "Buyer <b@cust.com>", to: "npd@lngrp.in", cc: "", subject: "Re: Quotation for cartons", body: "Please revise the rate.", receivedAt: "2026-12-01T11:00:00Z", seenInMailboxes: "npd@lngrp.in" }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 1);
    assert.equal(status("s1"), "Tasked");
    let res = await call("GET /api/tasks", { query: { view: "my" } });
    assert.equal(res.body[0].mailCount, 2);
    const taskId = res.body[0].id;
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.deepEqual(res.body.mails.map((entry: any) => entry.subject).sort(), ["Quotation for cartons", "Re: Quotation for cartons"]);

    // 2b. The assignee replies: the task moves from Assigned to In Progress in his name.
    await intake.saveMail(db, mail({ uniqueKey: "s1b", messageId: "s1b", internetMessageId: "<ack@lngrp.in>", inReplyTo: "<ans@cust.com>", sender: "Deborishi <npd@lngrp.in>", to: "b@cust.com", cc: "", subject: "Re: Quotation for cartons", body: "Will revise and send.", receivedAt: "2026-12-01T11:30:00Z", seenInMailboxes: "npd@lngrp.in" }));
    await tasks.processPendingMails(db);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.deepEqual([res.body.task.status, res.body.task.statusByName], ["In Progress", "Deborishi"]);
    assert.ok(res.body.remarks.some((remark: any) => remark.remark === "Moved to In Progress: reply sent by Deborishi."));

    // 3. Our reply joins the task; the sender stays its assignee and a finished task stays finished.
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: taskId }, body: { status: "Done" } })).statusCode, 200);
    await intake.saveMail(db, mail({ uniqueKey: "s2", messageId: "s2", internetMessageId: "<rev@lngrp.in>", inReplyTo: "<ans@cust.com>", references: "<quote@lngrp.in> <ans@cust.com>", sender: "Deborishi <npd@lngrp.in>", to: "b@cust.com", cc: "operations@lngrp.in", subject: "Re: Quotation for cartons", body: "Revised rate attached.", receivedAt: "2026-12-01T12:00:00Z", seenInMailboxes: "npd@lngrp.in, operations@lngrp.in" }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 1);
    res = await call("GET /api/tasks/:id", { params: { id: taskId } });
    assert.equal(res.body.task.status, "Done");
    assert.equal(res.body.mails.length, 4);
    assert.deepEqual(sqlite.prepare("SELECT userId, role FROM task_people ORDER BY userId").all().map((row: any) => `${row.userId}:${row.role}`), ["u-npd:assignee", "u-ops:tracker"]);

    // 4. The customer writes again: the task reopens.
    await intake.saveMail(db, mail({ uniqueKey: "r2", messageId: "r2", internetMessageId: "<ok@cust.com>", inReplyTo: "<rev@lngrp.in>", sender: "Buyer <b@cust.com>", to: "npd@lngrp.in", cc: "", subject: "Re: Quotation for cartons", body: "One more change.", receivedAt: "2026-12-01T13:00:00Z", seenInMailboxes: "npd@lngrp.in" }));
    await tasks.processPendingMails(db);
    assert.equal((await call("GET /api/tasks/:id", { params: { id: taskId } })).body.task.status, "Assigned");

    // 5. An original that is fetched after its reply (a backfill) joins the reply's task quietly.
    await intake.saveMail(db, mail({ uniqueKey: "b2", messageId: "b2", internetMessageId: "<re-enq@cust.com>", inReplyTo: "<enq@cust.com>", sender: "Other <o@cust.com>", to: "misdesk@lngrp.in", cc: "", subject: "Re: Enquiry", receivedAt: "2026-11-20T10:00:00Z", seenInMailboxes: "misdesk@lngrp.in" }));
    await tasks.processPendingMails(db);
    current.user = users.mis;
    const enquiry = (await call("GET /api/tasks", { query: { view: "my" } })).body[0];
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: enquiry.id }, body: { status: "Done" } })).statusCode, 200);
    await intake.saveMail(db, mail({ uniqueKey: "b1", messageId: "b1", internetMessageId: "<enq@cust.com>", sender: "Other <o@cust.com>", to: "misdesk@lngrp.in", cc: "", subject: "Enquiry", receivedAt: "2026-11-19T10:00:00Z", seenInMailboxes: "misdesk@lngrp.in" }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 2);
    res = await call("GET /api/tasks/:id", { params: { id: enquiry.id } });
    assert.equal(res.body.mails.length, 2);
    assert.equal(res.body.task.status, "Done");
    assert.equal(count("SELECT COUNT(*) AS n FROM mail_messages WHERE processStatus <> 'Tasked'"), 0);
  });
});

describe("automatic notices", () => {
  it("a forward of a mail that already has an open task joins that task", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    const { db, sqlite } = makeDb();
    const insertUser = sqlite.prepare("INSERT INTO users (id, name, email, designation, role, status) VALUES (?, ?, ?, '', ?, ?)");
    Object.values(users).forEach((user) => insertUser.run(user.id, user.name, user.email, user.role, user.status));
    await tasks.ensureMailTaskSchema(db);
    const count = (sql: string) => Number((sqlite.prepare(sql).get() as any).n);
    assert.equal(tasks.plainSubject("RE: Fwd: [EXTERNAL] FW: Purchase order 4500018348 "), "purchase order 4500018348");
    assert.deepEqual(tasks.forwardedOriginal({ subject: "Fwd: Purchase order 4500018348", bodyText: "see below\n---------- Forwarded message ---------\nFrom: Dipankar Kalita <Dipankar.Kalita@nenpl.in>\nDate: Tue\nSubject: Purchase order 4500018348\nTo: npd@lngrp.in" }), { sender: "dipankar.kalita@nenpl.in", subject: "purchase order 4500018348" });
    assert.equal(tasks.forwardedOriginal({ subject: "Purchase order", bodyText: "Please supply" }), null);

    const now = new Date().toISOString();
    await intake.saveMail(db, mail({ uniqueKey: "o1", messageId: "o1", internetMessageId: "<o1@nenpl>", sender: "Dipankar Kalita <Dipankar.Kalita@nenpl.in>", subject: "Purchase order 4500018348", body: "PFA PO", receivedAt: now }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 1);
    // Forwarded by a colleague from another mailbox: no second task.
    await intake.saveMail(db, mail({ uniqueKey: "f1", messageId: "f1", internetMessageId: "<f1@lngrp>", sender: "Atwar Rehman <operations@lngrp.in>", subject: "Fwd: Purchase order 4500018348", body: "FYI\n---------- Forwarded message ---------\nFrom: Dipankar Kalita <Dipankar.Kalita@nenpl.in>\nSubject: Purchase order 4500018348\n", receivedAt: now }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 1);
    assert.equal(count("SELECT COUNT(*) AS n FROM task_mails"), 2);
    assert.equal(count("SELECT COUNT(*) AS n FROM task_remarks WHERE remark LIKE 'Forward of the same mail added to this task%'"), 1);
    // A forward of a different mail, or from another sender with the same subject, is its own task.
    await intake.saveMail(db, mail({ uniqueKey: "f2", messageId: "f2", internetMessageId: "<f2@lngrp>", sender: "Atwar Rehman <operations@lngrp.in>", subject: "Fwd: Purchase order 4500018348", body: "---------- Forwarded message ---------\nFrom: Someone <x@other.com>\nSubject: Purchase order 4500018348\n", receivedAt: now }));
    await intake.saveMail(db, mail({ uniqueKey: "f3", messageId: "f3", internetMessageId: "<f3@lngrp>", sender: "Atwar Rehman <operations@lngrp.in>", subject: "Fwd: Artwork query", body: "---------- Forwarded message ---------\nFrom: Dipankar Kalita <Dipankar.Kalita@nenpl.in>\nSubject: Artwork query\n", receivedAt: now }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 3);
    // The same mail sent separately to a second address (its own message id and link): one task.
    const before = count("SELECT COUNT(*) AS n FROM tasks");
    await intake.saveMail(db, mail({ uniqueKey: "i1", messageId: "i1", internetMessageId: "<i1@itc>", sender: "ITC Sourcing <noreply@itcportal.com>", to: "npd@lngrp.in", subject: "228542 - RFQ/40502 accepted", body: "Dear vendor, your bid for 9,000 EA is accepted. Confirm at https://itc.example/x?u=npd or write to npd@lngrp.in", receivedAt: now }));
    await intake.saveMail(db, mail({ uniqueKey: "i2", messageId: "i2", internetMessageId: "<i2@itc>", sender: "ITC Sourcing <noreply@itcportal.com>", to: "operations@lngrp.in", subject: "228542 - RFQ/40502 accepted", body: "Dear vendor, your bid for 9,000 EA is accepted. Confirm at https://itc.example/x?u=ops or write to operations@lngrp.in", receivedAt: now }));
    // Same sender, subject and text, but another file attached (another PO): its own task.
    await intake.saveMail(db, mail({ uniqueKey: "p1", messageId: "p1", internetMessageId: "<p1@cust>", sender: "Buyer <buyer@cust.com>", to: "npd@lngrp.in", subject: "Purchase order", body: "Dear sir, please find the purchase order attached.", receivedAt: now, attachments: [{ filename: "PO-111.pdf", mimeType: "application/pdf", size: 1000 }] }));
    await intake.saveMail(db, mail({ uniqueKey: "p2", messageId: "p2", internetMessageId: "<p2@cust>", sender: "Buyer <buyer@cust.com>", to: "npd@lngrp.in", subject: "Purchase order", body: "Dear sir, please find the purchase order attached.", receivedAt: now, attachments: [{ filename: "PO-222.pdf", mimeType: "application/pdf", size: 1200 }] }));
    // The same mail with the same file, sent to a second address: joins.
    await intake.saveMail(db, mail({ uniqueKey: "p3", messageId: "p3", internetMessageId: "<p3@cust>", sender: "Buyer <buyer@cust.com>", to: "operations@lngrp.in", subject: "Purchase order", body: "Dear sir, please find the purchase order attached.", receivedAt: now, attachments: [{ filename: "PO-222.pdf", mimeType: "application/pdf", size: 1200 }] }));
    // An alert with the same subject but another amount stays its own task.
    await intake.saveMail(db, mail({ uniqueKey: "i3", messageId: "i3", internetMessageId: "<i3@itc>", sender: "ITC Sourcing <noreply@itcportal.com>", to: "npd@lngrp.in", subject: "228542 - RFQ/40502 accepted", body: "Dear vendor, your bid for 8,000 EA is accepted. Confirm at https://itc.example/x?u=npd", receivedAt: now }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks") - before, 4);
    assert.equal(count("SELECT COUNT(*) AS n FROM task_remarks WHERE remark LIKE 'The same mail, sent separately%'"), 2);

    // A finished task does not take forwards.
    sqlite.exec("UPDATE tasks SET status = 'Done'");
    const doneCount = count("SELECT COUNT(*) AS n FROM tasks");
    await intake.saveMail(db, mail({ uniqueKey: "f4", messageId: "f4", internetMessageId: "<f4@lngrp>", sender: "Atwar Rehman <operations@lngrp.in>", subject: "FW: Purchase order 4500018348", body: "---------- Forwarded message ---------\nFrom: Dipankar Kalita <Dipankar.Kalita@nenpl.in>\nSubject: Purchase order 4500018348\n", receivedAt: now }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), doneCount + 1);
  });

  it("never become tasks, and the ones already made are removed once", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    const { db, sqlite } = makeDb();
    const insertUser = sqlite.prepare("INSERT INTO users (id, name, email, designation, role, status) VALUES (?, ?, ?, '', ?, ?)");
    Object.values(users).forEach((user) => insertUser.run(user.id, user.name, user.email, user.role, user.status));
    await tasks.ensureMailTaskSchema(db);
    const count = (sql: string) => Number((sqlite.prepare(sql).get() as any).n);
    assert.equal(tasks.isNoiseSender("Western Australia Holidays (Google Calendar) <calendar-notification@google.com>"), true);
    assert.equal(tasks.isNoiseSender("Ravi <ravi@customer.com>"), false);
    assert.equal(tasks.isNoiseSender("Alerts <x@portal.com>", ["@portal.com"]), true);

    // Tasks made before the sender was on the list (as on the live server), and a real one.
    const calendar = "Western Australia Holidays (Google Calendar) <calendar-notification@google.com>";
    await intake.saveMail(db, mail({ uniqueKey: "c1", messageId: "c1", internetMessageId: "<c1@g>", sender: "Holidays <old-notice@example.com>", subject: "New event: Boxing Day" }));
    await intake.saveMail(db, mail({ uniqueKey: "real", messageId: "real", internetMessageId: "<real@c>", sender: "Ravi <ravi@customer.com>", subject: "Order" }));
    await tasks.processPendingMails(db);
    sqlite.prepare("UPDATE mail_messages SET sender = ? WHERE uniqueKey = 'c1'").run(calendar);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 2);
    assert.equal(await tasks.purgeNoiseTasks(db), 1);
    assert.deepEqual(sqlite.prepare("SELECT title FROM tasks").all().map((row: any) => row.title), ["Order"]);
    assert.equal(count("SELECT COUNT(*) AS n FROM task_mails"), 1);
    assert.equal((sqlite.prepare("SELECT processStatus FROM mail_messages WHERE uniqueKey = 'c1'").get() as any).processStatus, "Skipped");
    assert.equal(await tasks.purgeNoiseTasks(db), 0);

    // A new notice is stored but makes no task.
    await intake.saveMail(db, mail({ uniqueKey: "c2", messageId: "c2", internetMessageId: "<c2@g>", sender: calendar, subject: "New event: Anzac Day" }));
    await tasks.processPendingMails(db);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 1);
    assert.equal((sqlite.prepare("SELECT processStatus FROM mail_messages WHERE uniqueKey = 'c2'").get() as any).processStatus, "Skipped");
  });
});
