import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

process.env.MAIL_TASKS = "on";
process.env.MAIL_AI = "on";
process.env.MAIL_INTAKE_SECRET = "test-secret";
const intake = await import("./mailIntake.js");
const tasks = await import("./mailTasks.js");
const ai = await import("./mailAi.js");
const routing = await import("./mailRouting.js");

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
      return [{ affectedRows: Number(statement.run(...flat).changes) }];
    } catch (error) {
      if (/UNIQUE constraint failed/.test(String((error as Error).message))) throw Object.assign(error as Error, { code: "ER_DUP_ENTRY" });
      throw new Error(`${(error as Error).message}\nSQL: ${text}`);
    }
  };
  sqlite.exec("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, designation TEXT, role TEXT, status TEXT)");
  return { db: { query } as any, sqlite };
}


let originalCwd = "";
let workDir = "";
before(() => { originalCwd = process.cwd(); workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-routing-")); process.chdir(workDir); });
after(() => { process.chdir(originalCwd); fs.rmSync(workDir, { recursive: true, force: true }); ai.setAiGenerateForTests(null); });

describe("tasks go to the people of their tags", () => {
  it("holds a task until its tag is mapped, then gives it to the tag's people", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    const { db, sqlite } = makeDb();
    const addUser = sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, '', 'Employee', 'Active')");
    [["u1", "Abhijit", "misdesk@lngrp.in"], ["u2", "Deborishi", "npd@lngrp.in"], ["u3", "Hriday", "eamd@lngrp.in"], ["u4", "Atwar", "operations@lngrp.in"]].forEach((user) => addUser.run(...user));
    sqlite.exec("CREATE TABLE whatsapp_configs (id TEXT, loginId TEXT, pass TEXT, groupId TEXT, menu TEXT, message TEXT, active TEXT, updateTimestamp TEXT)");
    await tasks.ensureMailTaskSchema(db);
    const send = async (key: string, subject: string, extra: Record<string, unknown> = {}) => {
      await intake.saveMail(db, intake.parseMailPayload({ uniqueKey: key, mailbox: "misdesk@lngrp.in", messageId: key, internetMessageId: `<${key}@c>`, sender: "C <c@cust.com>", to: "misdesk@lngrp.in", cc: "operations@lngrp.in", subject, body: "Body of " + subject, receivedAt: "2026-12-04T10:00:00Z", seenInMailboxes: "misdesk@lngrp.in, operations@lngrp.in", ...extra }) as any);
      await tasks.processPendingMails(db);
    };
    const calls: any[][] = [];
    const replies: string[] = [];
    ai.setAiGenerateForTests(async (parts) => { calls.push(parts); return replies.shift() ?? "{}"; });
    const reply = (tags: unknown[]) => JSON.stringify({ tags, summary: "s", noAction: false, suggestDone: false, references: {}, needFiles: [] });
    const people = (subject: string) => sqlite.prepare("SELECT p.userName, p.role FROM task_people p JOIN tasks t ON t.id = p.taskId WHERE t.title = ? ORDER BY p.userName").all(subject).map((row: any) => `${row.userName}:${row.role}`);

    const routes: Record<string, (req: any, res: any) => Promise<any>> = {};
    const current = { user: { id: "u1", name: "Abhijit", role: "Employee", status: "Active", menus: ["/tasks/my"] } as any };
    tasks.registerMailTasks({ post: (p: string, h: any) => { routes["POST " + p] = h; }, get: (p: string, h: any) => { routes["GET " + p] = h; } } as any, {
      getPool: async () => db, getRequestUser: async () => current.user, hasPermission: (user: any, menu: string) => user.menus.includes(menu), isSuperAdmin: (user: any) => user.id === "super",
    });
    const call = async (key: string, req: any = {}) => {
      const res: any = { statusCode: 200, body: null };
      res.status = (code: number) => { res.statusCode = code; return res; };
      res.json = (body: any) => { res.body = body; return res; };
      await routes[key]({ query: {}, params: {}, body: {}, headers: {}, ...req }, res);
      return res;
    };
    const staff = { id: "u1", name: "Abhijit", role: "Employee", status: "Active", menus: ["/tasks/my"] };
    const npd = { id: "u2", name: "Deborishi", role: "Employee", status: "Active", menus: ["/tasks/my"] };
    const mapper = { id: "u3", name: "Hriday", role: "Employee", status: "Active", menus: ["/tasks/unmapped-tags", "/tasks/untagged"] };

    // 1. A new mail is held back: the recipients do not get it.
    await send("k1", "Purchase order 1");
    assert.deepEqual(people("Purchase order 1"), []);
    assert.equal((await call("GET /api/tasks", { query: { view: "my" } })).body.length, 0);

    // 2. The AI tags it, but the tag has no people yet: still held, listed as waiting.
    replies.push(reply([{ name: "Purchase Order", isNew: true, description: "d", reason: "r" }]));
    await ai.runMailAi(db, "m");
    assert.match(String(calls[0][0].text), /no existing tag fits, CREATE a new tag[\s\S]*Return "tags": \[\] only when the mail itself cannot be understood/);
    assert.deepEqual(people("Purchase order 1"), []);
    assert.equal((await call("GET /api/tasks", { query: { view: "held" } })).statusCode, 403);
    current.user = mapper;
    assert.equal((await call("GET /api/tasks", { query: { view: "held" } })).body.length, 1);
    assert.equal((await call("GET /api/tasks", { query: { view: "untagged" } })).body.length, 0);
    let tagList = (await call("GET /api/task-tags")).body;
    assert.deepEqual([tagList.canMap, tagList.canManage, tagList.tagRouting, tagList.tags[0].waiting, tagList.tags[0].assignees.length], [true, false, true, 1, 0]);
    const poId = tagList.tags[0].id;

    // 3. WhatsApp: nothing without a configuration; once per new unmapped tag with one.
    const sent: string[] = [];
    const sender = async (_config: any, message: string) => { sent.push(message); return { status: "Sent" }; };
    const morning = new Date("2026-12-04T02:00:00Z"); // 07:30 in India
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: morning }), "not-configured");
    sqlite.prepare("INSERT INTO whatsapp_configs VALUES ('w1', 'login', 'pw', 'GROUP1', '/tasks/unmapped-tags', 'Tags alert', 'Yes', '2026-12-04')").run();
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: morning }), "sent");
    assert.match(sent[0], /• Purchase Order – 1 task\n[\s\S]*Untagged tasks:\* 0[\s\S]*\/tasks\/unmapped-tags/);
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: morning }), "nothing");
    // The morning reminder goes once a day while something is still waiting.
    const later = new Date("2026-12-04T05:00:00Z"); // 10:30 in India
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: later }), "sent");
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: later }), "nothing");

    // 4. Only a mapper sets the people; trackers alone are not enough.
    current.user = staff;
    assert.equal((await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: ["u2"] } })).statusCode, 403);
    current.user = mapper;
    // Trackers alone can be saved, but the tag stays unmapped and its tasks keep waiting.
    assert.deepEqual((await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: [], trackerIds: ["u4"] } })).body, { ok: true, released: 0 });
    assert.equal((await call("GET /api/task-tags")).body.tags[0].waiting, 1);
    const saved = await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: ["u2"], trackerIds: ["u4", "u2"] } });
    assert.deepEqual([saved.statusCode, saved.body.released], [200, 1]);

    // 5. The waiting task goes to the tag's people, not to the mail's recipients.
    assert.deepEqual(people("Purchase order 1"), ["Atwar:tracker", "Deborishi:assignee"]);
    current.user = npd;
    const mine = (await call("GET /api/tasks", { query: { view: "my" } })).body;
    assert.equal(mine.length, 1);
    const detail = (await call("GET /api/tasks/:id", { params: { id: mine[0].id } })).body;
    assert.ok(detail.remarks.some((remark: any) => remark.remark === "Assigned by tag (Purchase Order) to Deborishi."));
    assert.equal(detail.held, false);
    current.user = staff;
    assert.equal((await call("GET /api/tasks/:id", { params: { id: mine[0].id } })).statusCode, 403);
    assert.equal(await routing.runRoutingAlert(db, { send: sender, now: later }), "nothing");

    // 6. The next mail with a mapped tag is routed as soon as the AI has read it; a reply adds no recipients.
    await send("k2", "Purchase order 2");
    replies.push(reply([{ name: "PO" }]));
    await ai.runMailAi(db, "m");
    assert.match(String(calls[1][0].text), /"name":"Purchase Order"[^}]*"hasTeam":true/);
    assert.deepEqual(people("Purchase order 2"), ["Atwar:tracker", "Deborishi:assignee"]);
    await send("k2r", "Re: Purchase order 2", { inReplyTo: "<k2@c>", to: "misdesk@lngrp.in", receivedAt: "2026-12-04T11:00:00Z" });
    assert.deepEqual(people("Purchase order 2"), ["Atwar:tracker", "Deborishi:assignee"]);

    // 7. A new tag that belongs with a mapped one is mapped by the AI itself.
    await send("k3", "Wrong rate in PO");
    replies.push(reply([{ name: "Purchase Order Defect", isNew: true, description: "d", reason: "r", sameTeamAs: "Purchase Order" }]));
    await ai.runMailAi(db, "m");
    assert.deepEqual(people("Wrong rate in PO"), ["Atwar:tracker", "Deborishi:assignee"]);
    current.user = mapper;
    tagList = (await call("GET /api/task-tags")).body;
    const defect = tagList.tags.find((tag: any) => tag.name === "Purchase Order Defect");
    assert.deepEqual([defect.mappedBy, defect.assignees.map((person: any) => person.name)], ["AI", ["Deborishi"]]);
    // A new tag the AI cannot place stays unmapped.
    await send("k3b", "Vehicle insurance renewal");
    replies.push(reply([{ name: "Insurance Renewal", isNew: true, description: "d", reason: "r", sameTeamAs: "No Such Tag" }]));
    await ai.runMailAi(db, "m");
    assert.deepEqual(people("Vehicle insurance renewal"), []);

    // 8. When the AI is not sure it tags nothing: the task waits in Untagged Tasks for a mapper.
    await send("k4", "Please see");
    replies.push(reply([]));
    await ai.runMailAi(db, "m");
    const untagged = (await call("GET /api/tasks", { query: { view: "untagged" } })).body;
    assert.deepEqual(untagged.map((row: any) => row.title), ["Please see"]);
    assert.equal((await call("GET /api/task-tags")).body.untagged, 1);
    const open = (await call("GET /api/tasks/:id", { params: { id: untagged[0].id } })).body;
    assert.deepEqual([open.canManage, open.held], [true, true]);
    assert.equal((await call("POST /api/tasks/:id/tags", { params: { id: untagged[0].id }, body: { tagIds: [poId] } })).statusCode, 200);
    assert.deepEqual(people("Please see"), ["Atwar:tracker", "Deborishi:assignee"]);
    assert.equal((await call("GET /api/tasks", { query: { view: "untagged" } })).body.length, 0);
    // Once it has gone to its people, the mapper no longer manages it.
    assert.equal((await call("GET /api/tasks/:id", { params: { id: untagged[0].id } })).statusCode, 403);

    // Dashboard: counts by tag and by assignee; only people given that menu (or the System Admin).
    assert.equal((await call("GET /api/tasks/dashboard")).statusCode, 403);
    current.user = { id: "u9", name: "Viewer", role: "Employee", status: "Active", menus: ["/tasks/dashboard"] };
    const board = (await call("GET /api/tasks/dashboard")).body;
    assert.deepEqual(board.tags.map((row: any) => [row.name, row.assigned, row.inProgress, row.done]), [["Purchase Order", 3, 0, 0], ["Insurance Renewal", 1, 0, 0], ["Purchase Order Defect", 1, 0, 0]]);
    assert.deepEqual(board.assignees.map((row: any) => [row.name, row.assigned]), [["Deborishi", 4]]);
    const drill = (await call("GET /api/tasks", { query: { view: "dashboard", status: "all", assignee: "u2", taskStatus: "Assigned", tag: poId } })).body;
    assert.equal(drill.length, 3);
    assert.equal((await call("GET /api/tasks/:id", { params: { id: drill[0].id } })).body.canManage, false);
    assert.equal((await call("POST /api/tasks/:id/status", { params: { id: drill[0].id }, body: { status: "Done" } })).statusCode, 403);
    current.user = mapper;

    // 9. A task given to a person by hand is left alone by later mapping.
    const held = (await call("GET /api/tasks", { query: { view: "held" } })).body;
    assert.deepEqual(held.map((row: any) => row.title), ["Vehicle insurance renewal"]);
    assert.equal((await call("POST /api/tasks/:id/reassign", { params: { id: held[0].id }, body: { userId: "u1" } })).statusCode, 200);
    assert.equal((await call("GET /api/tasks", { query: { view: "held" } })).body.length, 0);
    const insurance = (await call("GET /api/task-tags")).body.tags.find((tag: any) => tag.name === "Insurance Renewal");
    assert.equal((await call("POST /api/task-tags/:id/people", { params: { id: insurance.id }, body: { assigneeIds: ["u4"] } })).body.released, 0);
    assert.deepEqual(people("Vehicle insurance renewal"), ["Abhijit:assignee"]);

    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM task_routing WHERE state = 'Held'").get()!.n, 0);

    // One time: a task read under the old instruction and left untagged is read again.
    await send("k5", "LNPI REPORT - BANJIT");
    replies.push(reply([]));
    await ai.runMailAi(db, "m");
    sqlite.prepare("DELETE FROM task_alerts WHERE alertKey = 'requeue-untagged-v2'").run();
    replies.push(reply([{ name: "Plant Daily Report", isNew: true, description: "d", reason: "r" }]));
    assert.equal(await ai.runMailAi(db, "m"), 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM task_tag_links l JOIN tasks t ON t.id = l.taskId WHERE t.title = 'LNPI REPORT - BANJIT'").get()!.n, 1);
    // It happens once: a task left untagged afterwards is not read in a loop.
    await send("k6", "Hmm");
    replies.push(reply([]));
    assert.equal(await ai.runMailAi(db, "m"), 1);
    assert.equal(await ai.runMailAi(db, "m"), 0);

    // 10. The Task Tags Master is the one rule: changing a tag's people moves its open tasks.
    const state = (subject: string) => String((sqlite.prepare("SELECT r.state FROM task_routing r JOIN tasks t ON t.id = r.taskId WHERE t.title = ?").get(subject) as any)?.state || "");
    sqlite.prepare("UPDATE tasks SET status = 'Done' WHERE title = 'Purchase order 2'").run();
    current.user = mapper;
    assert.deepEqual((await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: ["u1"], trackerIds: ["u2"] } })).body, { ok: true, released: 0 });
    assert.deepEqual(people("Purchase order 1"), ["Abhijit:assignee", "Deborishi:tracker"]);
    assert.deepEqual(people("Please see"), ["Abhijit:assignee", "Deborishi:tracker"]);
    // A Done task keeps the people it had.
    assert.deepEqual(people("Purchase order 2"), ["Atwar:tracker", "Deborishi:assignee"]);
    // A tag left with no assignee sends its open tasks back to waiting; mapping it again releases them.
    assert.deepEqual((await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: [], trackerIds: ["u2"] } })).body, { ok: true, released: 0 });
    assert.deepEqual([people("Purchase order 1"), state("Purchase order 1")], [[], "Held"]);
    assert.deepEqual(people("Purchase order 2"), ["Atwar:tracker", "Deborishi:assignee"]);
    assert.equal((await call("POST /api/task-tags/:id/people", { params: { id: poId }, body: { assigneeIds: ["u2"], trackerIds: ["u4"] } })).body.released, 2);
    assert.deepEqual([people("Purchase order 1"), state("Purchase order 1")], [["Atwar:tracker", "Deborishi:assignee"], "Routed"]);

    // 11. One time: open tasks made before tag routing (people from the mail's recipients)
    // get exactly the people of their tags.
    const makeOld = (subject: string, rows: [string, string, string][]) => {
      const id = String((sqlite.prepare("SELECT id FROM tasks WHERE title = ?").get(subject) as any).id);
      sqlite.prepare("DELETE FROM task_routing WHERE taskId = ?").run(id);
      sqlite.prepare("DELETE FROM task_people WHERE taskId = ?").run(id);
      rows.forEach(([userId, userName, role], index) => sqlite.prepare("INSERT INTO task_people (id, taskId, userId, userName, role, addedAt) VALUES (?, ?, ?, ?, ?, '2026-12-03')").run(`${id}-${index}`, id, userId, userName, role));
      return id;
    };
    // Tagged Purchase Order (Deborishi assignee, Atwar tracker) but held by the recipients.
    makeOld("Purchase order 1", [["u1", "Abhijit", "assignee"], ["u4", "Atwar", "assignee"], ["u3", "Hriday", "tracker"]]);
    // No tag at all, with the recipients.
    makeOld("Hmm", [["u1", "Abhijit", "assignee"]]);
    // Done, and reassigned by hand: both stay as they are.
    makeOld("Purchase order 2", [["u1", "Abhijit", "assignee"]]);
    assert.equal(await routing.rerouteOpenTasksOnce(db), 2);
    assert.deepEqual([people("Purchase order 1"), state("Purchase order 1")], [["Atwar:tracker", "Deborishi:assignee"], "Routed"]);
    assert.deepEqual([people("Hmm"), state("Hmm")], [[], "Held"]);
    assert.deepEqual([people("Purchase order 2"), state("Purchase order 2")], [["Abhijit:assignee"], ""]);
    assert.deepEqual(people("Vehicle insurance renewal"), ["Abhijit:assignee"]);
    current.user = mapper;
    assert.ok((await call("GET /api/tasks", { query: { view: "untagged" } })).body.some((row: any) => row.title === "Hmm"));
    current.user = npd;
    const after = (await call("GET /api/tasks", { query: { view: "my" } })).body.find((row: any) => row.title === "Purchase order 1");
    assert.ok((await call("GET /api/tasks/:id", { params: { id: after.id } })).body.remarks.some((remark: any) => remark.remark === "Assigned by tag (Purchase Order) to Deborishi."));
    // Lists come a page at a time, with the true total in a header.
    current.user = { id: "super", name: "System Admin", role: "Admin", status: "Active", menus: ["/tasks/my"] };
    const paged = async (query: Record<string, string>) => {
      const res: any = { statusCode: 200, body: null, headers: {} as Record<string, string> };
      res.status = (code: number) => { res.statusCode = code; return res; };
      res.json = (body: any) => { res.body = body; return res; };
      res.setHeader = (name: string, value: string) => { res.headers[name] = value; };
      await routes["GET /api/tasks"]({ query, params: {}, body: {}, headers: {} }, res);
      return res;
    };
    const whole = await paged({ view: "all", status: "all" });
    const totalTasks = Number(whole.headers["X-Total-Count"]);
    assert.equal(whole.body.length, totalTasks);
    assert.ok(totalTasks >= 6);
    const first = await paged({ view: "all", status: "all", page: "1", pageSize: "3" });
    const second = await paged({ view: "all", status: "all", page: "2", pageSize: "3" });
    assert.deepEqual([first.body.length, second.body.length, first.headers["X-Total-Count"]], [3, 3, String(totalTasks)]);
    assert.deepEqual([...first.body, ...second.body].map((row: any) => row.id), whole.body.slice(0, 6).map((row: any) => row.id));
    assert.equal((await paged({ view: "all", status: "all", page: "99", pageSize: "3" })).body.length, 0);

    // Tiles: how many open tasks are with each assignee; the assignee filter narrows the list.
    const tiles = (await paged({ view: "all", status: "open", counts: "assignees" })).body;
    assert.ok(tiles.length >= 2 && tiles.every((tile: any, index: number) => index === 0 || tiles[index - 1].count >= tile.count));
    const deb = tiles.find((tile: any) => tile.name === "Deborishi");
    const withDeb = await paged({ view: "all", status: "open", assignee: "u2", page: "1", pageSize: "50" });
    assert.deepEqual([withDeb.body.length, withDeb.headers["X-Total-Count"]], [deb.count, String(deb.count)]);
    assert.ok(withDeb.body.every((row: any) => row.assignees.includes("Deborishi")));
    // A tracker sees the tiles of the tasks he tracks.
    current.user = { id: "u4", name: "Atwar", role: "Employee", status: "Active", menus: ["/tasks/my"] };
    assert.deepEqual((await call("GET /api/tasks", { query: { view: "tracking", status: "open", counts: "assignees" } })).body.map((tile: any) => tile.name), ["Deborishi"]);

    // My Tasks shows the same tiles though he has no task of his own, and a tile lists that person's tasks.
    assert.equal((await call("GET /api/tasks", { query: { view: "my", status: "open" } })).body.length, 0);
    assert.deepEqual((await call("GET /api/tasks", { query: { view: "my", any: "1", status: "open", counts: "assignees" } })).body.map((tile: any) => tile.name), ["Deborishi"]);
    assert.equal((await call("GET /api/tasks", { query: { view: "my", any: "1", status: "open", assignee: "u2" } })).body.length, deb.count);

    // Bulk status: only one's own tasks change; a tracker's ticks are skipped.
    const debTasks = withDeb.body.map((row: any) => row.id);
    assert.deepEqual((await call("POST /api/tasks/bulk-status", { body: { ids: debTasks, status: "Done" } })).body, { ok: true, changed: 0, skipped: debTasks.length });
    assert.equal((await call("POST /api/tasks/bulk-status", { body: { ids: debTasks, status: "Assigned" } })).statusCode, 400);
    current.user = npd;
    assert.deepEqual((await call("POST /api/tasks/bulk-status", { body: { ids: debTasks, status: "In Progress", remark: "Started" } })).body, { ok: true, changed: debTasks.length, skipped: 0 });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'In Progress' AND statusByName = 'Deborishi'").get()!.n, debTasks.length);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM task_remarks WHERE remark = 'Status changed to In Progress. Started'").get()!.n, debTasks.length);
    // Already in that status: nothing to do.
    assert.deepEqual((await call("POST /api/tasks/bulk-status", { body: { ids: debTasks, status: "In Progress" } })).body, { ok: true, changed: 0, skipped: 0 });

    // It runs once.
    makeOld("Purchase order 1", [["u1", "Abhijit", "assignee"]]);
    assert.equal(await routing.rerouteOpenTasksOnce(db), 0);
    assert.deepEqual(people("Purchase order 1"), ["Abhijit:assignee"]);
  });
});
