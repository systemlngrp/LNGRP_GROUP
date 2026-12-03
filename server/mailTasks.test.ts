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
    let out = sql.replace(/DEFAULT CHARSET=utf8mb4/g, "").replace(/INSERT IGNORE/g, "INSERT OR IGNORE").replace(/\bIF\(/g, "IIF(");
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
    hasPermission: (user: any) => user.role === "Admin" || user.id !== "u-noaccess",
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
    assert.deepEqual(result, { assignees: ["A"], trackers: ["C", "D"] });
  });

  it("with none of our users in To, everyone who received it is an assignee", () => {
    const result = tasks.decideTaskPeople({ toList: "x@cust.com", ccList: "npd@lngrp.in", seenInMailboxes: "npd@lngrp.in, boss@lngrp.in", sender: "c@cust.com" }, byEmail);
    assert.deepEqual(result, { assignees: ["A", "D"], trackers: [] });
  });

  it("an internal sender tracks the task", () => {
    const result = tasks.decideTaskPeople({ toList: "misdesk@lngrp.in", ccList: "", seenInMailboxes: "misdesk@lngrp.in", sender: "Boss <boss@lngrp.in>" }, byEmail);
    assert.deepEqual(result, { assignees: ["B"], trackers: ["D"] });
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
