import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

process.env.MAIL_TASKS = "on";
process.env.MAIL_AI = "on";
const orders = await import("./aiOrders.js");

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  const translate = (sql: string) => {
    let out = sql.replace(/DEFAULT CHARSET=utf8mb4/g, "").replace(/INSERT IGNORE/g, "INSERT OR IGNORE");
    if (/^\s*CREATE TABLE/.test(out)) {
      const open = out.indexOf("(");
      const close = out.lastIndexOf(")");
      const lines = out.slice(open + 1, close).split("\n").map((line) => line.trim().replace(/,$/, "")).filter(Boolean)
        .filter((line) => !/^KEY /.test(line))
        .map((line) => line.replace(/^UNIQUE KEY `[^`]+` /, "UNIQUE "));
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
    const statement = sqlite.prepare(text);
    if (/^\s*SELECT/i.test(text)) return [statement.all(...flat)];
    return [{ affectedRows: Number(statement.run(...flat).changes) }];
  };
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, userId TEXT, role TEXT, status TEXT);
    CREATE TABLE task_alerts (alertKey TEXT PRIMARY KEY, sentAt TEXT);
    CREATE TABLE task_remarks (id TEXT PRIMARY KEY, taskId TEXT, userId TEXT, userName TEXT, kind TEXT, remark TEXT, createdAt TEXT);
    CREATE TABLE mail_messages (id TEXT PRIMARY KEY, sender TEXT, subject TEXT, bodyText TEXT, receivedAt TEXT, uniqueKey TEXT UNIQUE, internetMessageId TEXT, inReplyTo TEXT, referencesIds TEXT, primaryMailbox TEXT, processStatus TEXT, attachmentCount INTEGER DEFAULT 0);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, status TEXT, statusByName TEXT, reassigned INTEGER, firstMailId TEXT, sender TEXT, lastMailAt TEXT, createdAt TEXT, lastUpdateAt TEXT, lastUpdateBy TEXT);
    CREATE TABLE task_people (id TEXT PRIMARY KEY, taskId TEXT, userId TEXT, userName TEXT, role TEXT, addedAt TEXT);
    CREATE TABLE task_tag_links (taskId TEXT, tagId TEXT);
    CREATE TABLE task_routing (taskId TEXT PRIMARY KEY, state TEXT, updatedAt TEXT);
    CREATE TABLE mail_attachments (id TEXT PRIMARY KEY, mailId TEXT, filename TEXT, mimeType TEXT, localPath TEXT, sizeBytes INTEGER DEFAULT 0);
    CREATE TABLE task_mails (taskId TEXT, mailId TEXT);
    CREATE TABLE invoices (id TEXT PRIMARY KEY, invoiceNo TEXT, date TEXT, companyId TEXT);
    CREATE TABLE invoice_line_items (id TEXT PRIMARY KEY, invoiceId TEXT, itemId TEXT, npdId TEXT, rate REAL);
    CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT, gstNo TEXT, orderFirmId TEXT, active TEXT);
    CREATE TABLE firms (id TEXT PRIMARY KEY, firmName TEXT, shortName TEXT);
    CREATE TABLE npd (id TEXT PRIMARY KEY, erp TEXT, itemName TEXT, rate TEXT, companyId TEXT, customerName TEXT, syncStatus TEXT);
    CREATE TABLE orders (id TEXT PRIMARY KEY, orderNo TEXT, orderDate TEXT, firmId TEXT, companyId TEXT, itemId TEXT, itemDescription TEXT, qty REAL, rate REAL, poNumber TEXT, poDate TEXT, status TEXT, aiApproval TEXT, aiTaskId TEXT, orderBy TEXT, aiApprovedBy TEXT);
    CREATE TABLE orders_schedule (id TEXT PRIMARY KEY, orderId TEXT, scheduledDate TEXT, qty REAL);
    CREATE TABLE order_qty_requests (id TEXT PRIMARY KEY, orderId TEXT, status TEXT);
    CREATE TABLE unlinked_schedules (id TEXT PRIMARY KEY, uschNo TEXT, companyId TEXT, itemId TEXT, itemName TEXT, scheduledDate TEXT, qty REAL, status TEXT);
  `);
  sqlite.exec(`
    INSERT INTO users VALUES ('admin', 'System Admin', 'system.lngrp.in', 'system.lngrp.in', 'Admin', 'Active');
    INSERT INTO firms VALUES ('f2', 'Laxmi Narayan Corrugated Boards LLP Unit-II', 'LNCB-2'), ('fk', 'Laxmi Narayan Kraft Industries', 'LNKI');
    INSERT INTO companies VALUES ('c1', 'Emami Limited', '18AAACE1234F1Z5', '', 'Yes'),
      ('c2', 'ITC Limited Foods Division', '18AAACI1111A1Z1', 'fk', 'Yes'),
      ('c3', 'ITC Limited Foods Division – (Integrated Foods)', '18AAACI1111A1Z1', 'fk', 'Yes');
    INSERT INTO npd (id, erp, itemName, rate, companyId, customerName) VALUES ('i1', '90011', 'Emami 5 Ply Master Box 450x300x250', '12', 'c1', 'Emami Limited'),
      ('i2', '90012', 'Emami 3 Ply Shipper 300x200x150', '8', 'c1', 'Emami Limited');
  `);
  return { db: { query } as any, sqlite };
}

const today = orders.indiaToday();
const later = (days: number) => orders.indiaToday(Date.now() + days * 86_400_000);

describe("AI orders", () => {
  it("reads only the expected fields from the AI", () => {
    const ext = orders.parseExtraction('```json\n{"kind":"new_order","partyName":" Emami  Ltd ","partyGstin":"18aaace1234f1z5","pos":[{"poNumber":"6500674704","poDate":"2026-12-04","lines":[{"description":"Master box","qty":"1,300","rate":12.5,"deliveries":[{"date":"2026-12-10","qty":500},{"date":"bad","qty":5}]},{"qty":5}]}],"extra":"ignored"}\n```');
    assert.equal(ext.kind, "new_order");
    assert.equal(ext.partyName, "Emami Ltd");
    assert.equal(ext.partyGstin, "18AAACE1234F1Z5");
    assert.equal(ext.pos[0].lines.length, 1);
    assert.deepEqual(ext.pos[0].lines[0], { description: "Master box", customerCode: "", erpCode: "", qty: 1300, rate: 12.5, deliveries: [{ date: "2026-12-10", qty: 500 }] });
    assert.equal(orders.parseExtraction('{"kind":"something"}').kind, "none");
  });

  it("finds the party by GSTIN or name, and stops when it is not sure", () => {
    const companies = [
      { id: "c1", name: "Emami Limited", gstNo: "18AAACE1234F1Z5", orderFirmId: "" },
      { id: "c2", name: "ITC Limited Foods Division", gstNo: "18AAACI1111A1Z1", orderFirmId: "fk" },
      { id: "c3", name: "ITC Limited Foods Division – (Integrated Foods)", gstNo: "18AAACI1111A1Z1", orderFirmId: "fk" },
      { id: "c4", name: "Dabur India Ltd", gstNo: "", orderFirmId: "" },
    ];
    assert.equal(orders.matchCompany(companies, "Some name", "18AAACE1234F1Z5").company?.id, "c1");
    assert.equal(orders.matchCompany(companies, "M/s Emami Ltd.", "").company?.id, "c1");
    assert.equal(orders.matchCompany(companies, "DABUR INDIA LIMITED", "").company?.id, "c4");
    // Two divisions share one GSTIN: only an exact name decides.
    assert.equal(orders.matchCompany(companies, "ITC Limited Foods Division", "18AAACI1111A1Z1").company?.id, "c2");
    assert.match(String(orders.matchCompany(companies, "ITC Ltd", "18AAACI1111A1Z1").reason), /2 parties/);
    assert.match(String(orders.matchCompany(companies, "Hindustan Unilever", "").reason), /not found/);
  });

  it("matches items by the customer's code, and does not guess when the code is new", () => {
    const items = [
      { id: "a", erp: "99970235", name: "CFC BOUNCE 25G REV2 MONSSON SEP26_FPBI06943", rate: 0 },
      { id: "b", erp: "99970433", name: "CFC BOUNCE DC 25G JUN26 HPL_FPBI06757", rate: 0 },
      { id: "c", erp: "90250101", name: "CFC BOUNCE 28GM 144PKS HPL  FPBI05926", rate: 0 },
    ];
    const line = (code: string, description: string) => ({ description, customerCode: code, qty: 1, rate: 0, deliveries: [] });
    assert.equal(orders.matchByCode(line("FPBI06943", "CFC BOUNCE 25G"), items).item?.id, "a");
    // A scan read I as 1.
    assert.equal(orders.matchByCode(line("FPB106757", "CFC BOUNCE 25G"), items).item?.id, "b");
    assert.equal(orders.matchByCode(line("", "CFC BOUNCE 28GM FPBI05926"), items).item?.id, "c");
    // A code no item carries: a new item, not matched by name.
    assert.deepEqual(orders.matchByCode(line("FPBI06957", "CFC BOUNCE 25G PROMO REV2 HPL"), items), { missing: "FPBI06957" });
    // No code: left to the AI.
    assert.deepEqual(orders.matchByCode(line("", "Corner pads"), items), {});
    assert.deepEqual(orders.itemCodes("CFC BOUNCE 25G 450X300X250 SEP26_FPBI06943"), ["FPB106943"]);
    // Digits-only codes (Emami): found in the item name and on the PO line.
    assert.deepEqual(orders.itemCodes("PME-NR-RG-OL-180ML-MB-NP_151047405"), ["151047405"]);
    const emami = [{ id: "e1", erp: "99970223", name: "PME-NR-RG-OL-180ML-MB-NP_151047405", rate: 33.6 }, { id: "e2", erp: "99970224", name: "PME-NR-RG-OL-90ML-MB-NP_151047406", rate: 20 }];
    assert.equal(orders.matchByCode(line("151047405", "Master box 180 ml"), emami).item?.id, "e1");
    assert.deepEqual(orders.matchByCode(line("151099999", "Master box 180 ml"), emami), { missing: "151099999" });
  });

  it("punches a new order once, skips duplicates and orders without a rate", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    const saved: any[] = [];
    let counter = 0;
    orders.setAiOrderDeps({
      saveRecord: async (table, data, userId, flags) => {
        saved.push({ table, data, userId, flags });
        if (table === "orders") {
          counter += 1;
          sqlite.prepare("INSERT INTO orders (id, orderNo, orderDate, firmId, companyId, itemId, itemDescription, qty, rate, poNumber, poDate, status, aiApproval, aiTaskId, orderBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(data.id, `ORD/${counter}`, data.orderDate, data.firmId, data.companyId, data.itemId, data.itemDescription || null, data.qty, data.rate, data.poNumber, data.poDate || null, data.status, data.aiApproval, data.aiTaskId, data.orderBy);
        } else {
          sqlite.prepare("INSERT INTO orders_schedule (id, orderId, scheduledDate, qty) VALUES (?, ?, ?, ?)").run(data.id, data.orderId, data.scheduledDate, data.qty);
        }
        return { status: 200, body: { success: true } };
      },
      addSchedule: async () => ({ error: "not used" }),
      addUnlinkedSchedule: async () => ({ error: "not used" }),
      requestQtyChange: async () => ({ error: "not used" }),
      newOrderNo: async () => "ORD/X",
    });
    // Mails before the feature started are never queued.
    await orders.aiOrdersStartedAt(db);
    assert.equal(await orders.queueOrderMail(db, "t0", { id: "old", receivedAt: "2020-01-01T00:00:00Z" }, "new_order"), false);

    await new Promise((resolve) => setTimeout(resolve, 5));
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, ?, ?)").run("m1", "purchase@emami.com", "New Order DEC 26", "Please supply as per PO 6500674704", now);
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, ?, ?)").run("m2", "purchase@emami.com", "FW: New Order DEC 26", "Forwarding the same PO again", now);
    assert.equal(await orders.queueOrderMail(db, "t1", { id: "m1", receivedAt: now }, "new_order"), true);
    // The same mail is queued once.
    await orders.queueOrderMail(db, "t1", { id: "m1", receivedAt: now }, "new_order");

    const extraction = JSON.stringify({
      kind: "new_order", partyName: "Emami Ltd", partyGstin: "", pos: [{ poNumber: "6500674704", poDate: today, lines: [
        { description: "5 Ply Master Box 450x300x250", qty: 1300, rate: 0, deliveries: [{ date: later(3), qty: 500 }, { date: "2020-01-01", qty: 100 }] },
        { description: "Corner pads", qty: 2000, rate: 0, deliveries: [] },
        { description: "3 Ply Shipper", qty: 800, rate: 8, deliveries: [] },
      ] }],
    });
    const calls: string[] = [];
    const generate = async (parts: any[]) => {
      const text = String(parts[0].text);
      calls.push(text.startsWith("Match") ? "match" : "extract");
      return text.startsWith("Match") ? JSON.stringify({ matches: [{ line: 0, itemId: "i1", sure: true }, { line: 2, itemId: "i2", sure: false }] }) : extraction;
    };
    // The party's last bill of the matched item, within a year: an older bill and another party's do not count.
    sqlite.exec(`INSERT INTO invoices VALUES ('v1', 'LNCB-2/26-27/02668', '${later(-20)}', 'c1'), ('v2', 'OLD/1', '${later(-400)}', 'c1'), ('v3', 'OTHER/1', '${later(-1)}', 'c2');
      INSERT INTO invoice_line_items VALUES ('l1', 'v1', 'i1', 'i1', 12.25), ('l2', 'v2', 'i1', 'i1', 9), ('l3', 'v3', 'i1', 'i1', 15);`);
    // A schedule that came before the order waits as an Unlinked Schedule: only a reminder.
    sqlite.exec(`INSERT INTO unlinked_schedules VALUES ('u1', 'USCH/26-27/0007', 'c1', 'i1', 'Emami 5 Ply Master Box 450x300x250', '${later(2)}', 400, 'Pending'), ('u2', 'USCH/26-27/0008', 'c1', 'i1', 'x', '${later(3)}', 100, 'Linked')`);
    assert.equal(await orders.processOrderQueue(db, generate, async () => [], () => false), "ok");
    assert.deepEqual(calls, ["extract", "match"]);
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 't1'").all() as any[]).some((row) => /ORD\/1.*Reminder: 1 Unlinked Schedule waiting for this party and item: USCH\/26-27\/0007/.test(String(row.remark))));
    assert.equal((sqlite.prepare("SELECT status FROM unlinked_schedules WHERE id = 'u1'").get() as any).status, "Pending");

    const made = sqlite.prepare("SELECT * FROM orders ORDER BY orderNo").all() as any[];
    assert.equal(made.length, 3);
    // Matched item, saved as AI with Pending AI Approval, Unit-II for a party with no firm lock;
    // no rate in the PO, so the party's last bill within a year.
    assert.deepEqual([made[0].itemId, made[0].firmId, made[0].aiApproval, made[0].orderBy, made[0].status, made[0].qty, made[0].rate], ["i1", "f2", "Pending", "AI", "Pending PH", 1300, 12.25]);
    // No rate and no bill: punched without a rate, filled in Pending AI Approval.
    assert.deepEqual([made[1].itemDescription, made[1].rate], ["Corner pads", 0]);
    // Not matched with confidence: saved without an ERP, with the description.
    assert.deepEqual([made[2].itemId, made[2].itemDescription, made[2].rate], ["", "3 Ply Shipper", 8]);
    assert.equal(saved.find((entry) => entry.table === "orders").flags.aiOrderInternal, true);
    assert.equal(saved.find((entry) => entry.table === "orders").data.whatsappSendStatus, "Pending");
    // Only the future delivery became a schedule row.
    assert.deepEqual((sqlite.prepare("SELECT scheduledDate, qty FROM orders_schedule").all() as any[]).map((row) => [row.scheduledDate, row.qty]), [[later(3), 500]]);
    const remarks = (sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 't1' ORDER BY createdAt").all() as any[]).map((row) => String(row.remark));
    assert.ok(remarks.some((text) => /^Order punched by AI: ORD\/1, Emami Limited/.test(text) && /1 schedule row/.test(text) && /not added .*2020-01-01/.test(text)));
    assert.ok(remarks.some((text) => /ORD\/1.*Rate not in PO; taken from last billing of this item for this party: 12.25 \(Invoice LNCB-2\/26-27\/02668/.test(text)));
    assert.ok(remarks.some((text) => /ORD\/2.*Corner pads.*@ no rate.*Rate not available/.test(text)));
    // A second reading of the same mail punches nothing again and repeats no remark.
    const before = (sqlite.prepare("SELECT COUNT(*) AS n FROM task_remarks WHERE taskId = 't1'").get() as any).n;
    sqlite.exec("UPDATE ai_order_jobs SET status = 'Waiting'");
    await orders.processOrderQueue(db, generate, async () => [], () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM task_remarks WHERE taskId = 't1'").get() as any).n, before);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get() as any).n, 3);

    // The same PO arriving again in another task is not punched twice.
    await orders.queueOrderMail(db, "t2", { id: "m2", receivedAt: now }, "new_order");
    await orders.processOrderQueue(db, generate, async () => [], () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get() as any).n, 3);
    // An AI order that was rejected (cancelled) is punched again on the next reading.
    sqlite.exec("UPDATE orders SET status = 'Cancelled' WHERE orderNo = 'ORD/1'");
    sqlite.exec("UPDATE ai_order_jobs SET status = 'Waiting' WHERE mailId = 'm1'");
    await orders.processOrderQueue(db, generate, async () => [], () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM orders WHERE itemId = 'i1' AND status <> 'Cancelled'").get() as any).n, 1);
    sqlite.exec("UPDATE orders SET status = 'Cancelled' WHERE orderNo = 'ORD/4'");
    sqlite.exec("UPDATE orders SET status = 'Pending PH' WHERE orderNo = 'ORD/1'");
    const again = (sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 't2'").all() as any[]).map((row) => String(row.remark));
    assert.ok(again.some((text) => /already on Order ORD\/1/.test(text)));
    assert.ok(again.some((text) => /already on Order ORD\/2/.test(text)));
  });

  it("reads each party's order separately and gives each party of a WhatsApp message its own task", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    let counter = 0;
    orders.setAiOrderDeps({
      saveRecord: async (table, data) => {
        if (table === "orders") {
          counter += 1;
          sqlite.prepare("INSERT INTO orders (id, orderNo, orderDate, firmId, companyId, itemId, itemDescription, qty, rate, poNumber, poDate, status, aiApproval, aiTaskId, orderBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(data.id, `ORD/${counter}`, data.orderDate, data.firmId, data.companyId, data.itemId, data.itemDescription || null, data.qty, data.rate, data.poNumber, data.poDate || null, data.status, data.aiApproval, data.aiTaskId, data.orderBy);
        }
        return { status: 200, body: { success: true } };
      },
      addSchedule: async () => ({ error: "not used" }),
      addUnlinkedSchedule: async () => ({ error: "not used" }),
      requestQtyChange: async () => ({ error: "not used" }),
      newOrderNo: async () => "ORD/X",
    });
    await orders.aiOrdersStartedAt(db);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const now = new Date().toISOString();
    sqlite.exec(`INSERT INTO companies VALUES ('c9', 'Clenovate Technology', '', '', 'Yes');
      INSERT INTO npd (id, erp, itemName, rate, companyId, customerName) VALUES ('i9', '77001', 'Centrol 500 ml Box', '9', 'c9', 'Clenovate Technology');`);
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt, uniqueKey, primaryMailbox, processStatus) VALUES (?, ?, ?, ?, ?, ?, 'whatsapp', 'Tasked')")
      .run("w1", "Abhijit <919800000000@whatsapp>", "Clenovate technology:", "Clenovate technology: Centrol 500 ml 500 pcs, delivery tomorrow", now, "wa:1");
    sqlite.prepare("INSERT INTO mail_attachments (id, mailId, filename, mimeType, localPath) VALUES ('a1', 'w1', 'PO-212.pdf', 'application/pdf', 'wa/x.pdf')").run();
    sqlite.prepare("INSERT INTO tasks VALUES ('tw', 'Clenovate technology:', 'Assigned', 'System', 0, 'w1', 'Abhijit', ?, ?, ?, 'System')").run(now, now, now);
    sqlite.exec(`INSERT INTO task_mails (mailId, taskId) VALUES ('w1', 'tw'); INSERT INTO task_people VALUES ('p1', 'tw', 'u1', 'Abhijit', 'assignee', '${now}');
      INSERT INTO task_tag_links VALUES ('tw', 'tag-order'); INSERT INTO task_routing VALUES ('tw', 'Routed', '${now}');`);
    await orders.queueOrderMail(db, "tw", { id: "w1", receivedAt: now }, "new_order");
    const extraction = JSON.stringify({ orders: [
      { kind: "new_order", partyName: "Clenovate Technology", files: [], pos: [{ poNumber: "", poDate: "", lines: [{ description: "Centrol 500 ml", qty: 500, rate: 0, deliveries: [] }] }] },
      { kind: "new_order", partyName: "Emami Ltd", files: ["PO-212.pdf"], pos: [{ poNumber: "PO/2026-27/212", poDate: today, lines: [{ description: "3 Ply Shipper 300x200x150", qty: 300, rate: 8, deliveries: [] }] }] },
    ] });
    const generate = async (parts: any[]) => {
      const text = String(parts[0].text);
      if (!text.startsWith("Match")) return extraction;
      return text.includes("Centrol") ? JSON.stringify({ matches: [{ line: 0, itemId: "i9", sure: true }] }) : JSON.stringify({ matches: [{ line: 0, itemId: "i2", sure: true }] });
    };
    const readFiles = async () => [{ text: 'ATTACHED FILE "PO-212.pdf" follows; contents as text' }];
    assert.equal(await orders.processOrderQueue(db, generate, readFiles, () => false), "ok");
    const made = sqlite.prepare("SELECT companyId, itemId, qty, poNumber, aiTaskId FROM orders ORDER BY orderNo").all() as any[];
    assert.equal(made.length, 2);
    // The text order of the first party stays on the task, as a Verbal PO.
    assert.deepEqual([made[0].companyId, made[0].itemId, made[0].aiTaskId], ["c9", "i9", "tw"]);
    assert.match(made[0].poNumber, /^VERBAL-\d\d\/\d\d\/\d\d-77001$/);
    // The other party's PO file gets its own task, with the same people, tags and routing.
    const split = sqlite.prepare("SELECT * FROM tasks WHERE id <> 'tw'").get() as any;
    assert.equal(split.title, "Order from Emami Ltd");
    assert.deepEqual([made[1].companyId, made[1].poNumber, made[1].aiTaskId], ["c1", "PO/2026-27/212", split.id]);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM task_people WHERE taskId = ?").get(split.id) as any).n, 1);
    assert.equal((sqlite.prepare("SELECT state FROM task_routing WHERE taskId = ?").get(split.id) as any).state, "Routed");
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM task_tag_links WHERE taskId = ?").get(split.id) as any).n, 1);
    const splitMail = sqlite.prepare("SELECT m.* FROM mail_messages m JOIN task_mails tm ON tm.mailId = m.id WHERE tm.taskId = ?").get(split.id) as any;
    assert.deepEqual((sqlite.prepare("SELECT filename FROM mail_attachments WHERE mailId = ?").all(splitMail.id) as any[]).map((row) => row.filename), ["PO-212.pdf"]);
    assert.equal((sqlite.prepare("SELECT status FROM ai_order_jobs WHERE mailId = ?").get(splitMail.id) as any).status, "Done");
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 'tw'").all() as any[]).some((row) => /Emami Ltd.*moved to its own task/.test(row.remark)));
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM task_alerts WHERE alertKey = ?").get(`nojoin:${split.id}`) as any).n, 1);
    // Reading the message again makes no second task and no second order.
    sqlite.exec("UPDATE ai_order_jobs SET status = 'Waiting' WHERE mailId = 'w1'");
    await orders.processOrderQueue(db, generate, readFiles, () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get() as any).n, 2);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get() as any).n, 2);
    // The split task, punched again by hand, reads only its own party.
    sqlite.prepare("UPDATE ai_order_jobs SET status = 'Waiting' WHERE mailId = ?").run(splitMail.id);
    await orders.processOrderQueue(db, generate, readFiles, () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get() as any).n, 2);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get() as any).n, 2);
  });

  it("understands both the several-party and the older one-party reply", () => {
    const list = orders.parseExtractions('{"orders":[{"kind":"new_order","partyName":"A","files":["x.pdf"],"pos":[{"poNumber":"1","lines":[{"description":"Box","qty":5}]}]},{"kind":"none","pos":[]}]}');
    assert.deepEqual(list.map((entry) => [entry.partyName, entry.files]), [["A", ["x.pdf"]]]);
    assert.equal(orders.parseExtractions('{"kind":"schedule","partyName":"B","pos":[{"lines":[{"description":"Box","qty":5}]}]}')[0].partyName, "B");
    assert.equal(orders.parseExtraction('{"orders":[{"kind":"new_order","partyName":"C","pos":[]}]}').partyName, "C");
    assert.equal(orders.verbalPoNumber("2026-12-10", "77001"), "VERBAL-10/12/26-77001");
  });

  it("marks an order task Done by AI only when all its AI work is complete", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    await orders.ensureAiOrderSchema(db);
    const now = new Date().toISOString();
    const task = (id: string) => sqlite.prepare("INSERT INTO tasks VALUES (?, 'x', 'Assigned', 'System', 0, '', '', ?, ?, ?, 'System')").run(id, now, now, now);
    const line = (taskId: string, outcome: string, orderId: string | null) => sqlite.prepare("INSERT INTO ai_order_lines (id, taskId, mailId, kind, outcome, orderId, note, createdAt) VALUES (?, ?, 'm', 'new_order', ?, ?, ?, ?)").run(`${taskId}-${outcome}-${orderId}`, taskId, outcome, orderId, outcome, now);
    sqlite.exec(`INSERT INTO orders (id, orderNo, status, aiApproval, aiApprovedBy) VALUES ('o1', 'ORD/11350', 'Pending PH', 'Pending', NULL), ('o2', 'ORD/11351', 'Pending Scheduling', NULL, NULL), ('o3', 'ORD/11352', 'Cancelled', 'Rejected', 'Vivek')`);
    task("a"); line("a", "Punched", "o1");
    // Not yet approved: stays open.
    assert.equal(await orders.markTaskDoneIfComplete(db, "a"), false);
    sqlite.exec("UPDATE orders SET aiApproval = 'Approved', aiApprovedBy = 'Vivek Agarwal' WHERE id = 'o1'");
    assert.equal(await orders.markTaskDoneIfComplete(db, "a"), true);
    assert.deepEqual(Object.values(sqlite.prepare("SELECT status, statusByName FROM tasks WHERE id = 'a'").get() as any), ["Done", "AI"]);
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 'a'").all() as any[]).some((row) => row.remark === "Marked Done by AI: order ORD/11350 approved by Vivek Agarwal."));
    // A schedule added to its order completes the task.
    task("b"); line("b", "Scheduled", "o2");
    assert.equal(await orders.markTaskDoneIfComplete(db, "b"), true);
    // A skipped line, a rejected order, an unlinked schedule or a mail still to read: open.
    task("c"); line("c", "Punched", "o1"); line("c", "Skipped", null);
    task("d"); line("d", "Punched", "o3");
    task("e"); line("e", "Unlinked", null);
    task("f"); line("f", "Punched", "o1");
    sqlite.exec(`INSERT INTO ai_order_jobs (id, mailId, taskId, kind, status, attempts, createdAt, updatedAt) VALUES ('j', 'mf', 'f', 'new_order', 'Waiting', 0, '${now}', '${now}')`);
    for (const id of ["c", "d", "e", "f"]) assert.equal(await orders.markTaskDoneIfComplete(db, id), false, id);
  });

  it("adds a schedule to its one pending order, and raises a qty change for a revised PO", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    sqlite.exec(`INSERT INTO orders (id, orderNo, orderDate, firmId, companyId, itemId, qty, rate, poNumber, status) VALUES
      ('o1', 'ORD/10', '${today}', 'f2', 'c1', 'i1', 5000, 12, 'PO-77', 'Pending Scheduling'),
      ('o2', 'ORD/11', '${today}', 'f2', 'c1', 'i2', 3000, 8, 'PO-78', 'Pending Scheduling')`);
    const schedules: any[] = [];
    const qtyChanges: any[] = [];
    orders.setAiOrderDeps({
      saveRecord: async () => ({ status: 500, body: { error: "not used" } }),
      addSchedule: async (input) => { schedules.push(input); return { scheduleNo: "SCH/1", orderNo: "ORD/10" }; },
      addUnlinkedSchedule: async () => ({ uschNo: "USCH/1" }),
      requestQtyChange: async (input) => { qtyChanges.push(input); return {}; },
      newOrderNo: async () => "ORD/X",
    });
    await orders.aiOrdersStartedAt(db);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, ?, ?)").run("s1", "a@emami.com", "Schedule", "Dispatch schedule", now);
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, ?, ?)").run("r1", "a@emami.com", "Revised PO PO-78", "Revised qty", now);
    await orders.queueOrderMail(db, "ts", { id: "s1", receivedAt: now }, "schedule");
    await orders.queueOrderMail(db, "tr", { id: "r1", receivedAt: now }, "revised_po");
    const generate = async (parts: any[]) => {
      const text = String(parts[0].text);
      if (text.startsWith("Match")) return JSON.stringify({ matches: [{ line: 0, itemId: text.includes('"description":"3 Ply Shipper"') ? "i2" : "i1", sure: true }] });
      if (text.includes("Revised qty")) return JSON.stringify({ kind: "revised_po", partyName: "Emami Limited", pos: [{ poNumber: "PO 78", lines: [{ description: "3 Ply Shipper", qty: 2500, rate: 8 }] }] });
      return JSON.stringify({ kind: "schedule", partyName: "Emami Limited", pos: [{ poNumber: "PO-77", lines: [{ description: "Master Box 450x300x250", qty: 1000, deliveries: [{ date: later(2), qty: 1000 }] }] }] });
    };
    await orders.processOrderQueue(db, generate, async () => [], () => false);
    assert.deepEqual(schedules, [{ orderId: "o1", scheduledDate: later(2), qty: 1000, who: "AI" }]);
    assert.equal(qtyChanges.length, 1);
    assert.deepEqual([qtyChanges[0].orderId, qtyChanges[0].additionalQty], ["o2", -500]);
    const remarks = (sqlite.prepare("SELECT remark FROM task_remarks").all() as any[]).map((row) => String(row.remark));
    assert.ok(remarks.some((text) => /^Schedule added by AI: ORD\/10/.test(text)));
    assert.ok(remarks.some((text) => /Change Qty request raised by AI on ORD\/11 \(−500, new qty 2,500\)/.test(text)));
  });

  it("reads every mail of an order conversation that can carry an order, from 8 Dec", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    sqlite.exec("ALTER TABLE mail_messages ADD COLUMN collectedAt TEXT");
    orders.setAiOrderDeps({ saveRecord: async () => ({ status: 200, body: {} }), addSchedule: async () => ({}), addUnlinkedSchedule: async () => ({}), requestQtyChange: async () => ({}), newOrderNo: async () => "" });
    assert.equal(await orders.aiOrdersStartedAt(db), "2026-12-07T18:30:00.000Z");
    const add = (id: string, sender: string, subject: string, at: string) => {
      sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, '', ?)").run(id, sender, subject, at);
      sqlite.prepare("INSERT INTO task_mails VALUES ('tn', ?)").run(id);
    };
    add("c1", "Dipankar Kalita <Dipankar.Kalita@nenpl.in>", "Purchase order 4500018348", "2026-12-08T09:26:52.000Z");
    add("c2", "Atwar Rehman <operations@lngrp.in>", "Fwd: Purchase order 4500018348", "2026-12-08T09:46:39.000Z");
    add("c3", "MIS LNCG <misdesk@lngrp.in>", "Re: Purchase order 4500018348", "2026-12-08T09:50:19.000Z");
    add("c4", "Old Customer <a@b.com>", "PO", "2026-12-07T10:00:00.000Z");
    // The customer's mail and the forward; not the internal reply, not a mail before 8 Dec.
    assert.equal(await orders.queueTaskOrderMails(db, "tn", "new_order"), 2);
    assert.deepEqual((sqlite.prepare("SELECT mailId FROM ai_order_jobs ORDER BY mailId").all() as any[]).map((row) => row.mailId), ["c1", "c2"]);
    // Asked again: nothing new.
    assert.equal(await orders.queueTaskOrderMails(db, "tn", "new_order"), 2);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM ai_order_jobs").get() as any).n, 2);
    // The button: every mail, any date, read again.
    sqlite.exec("UPDATE ai_order_jobs SET status = 'Done'");
    assert.equal(await orders.queueTaskOrderMails(db, "tn", "new_order", { force: true }), 4);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM ai_order_jobs WHERE status = 'Waiting'").get() as any).n, 4);
    assert.equal(orders.mayCarryOrder({ sender: "x@lngrp.in", subject: "Re: PO", fileCount: 1 }), true);
    assert.equal(orders.mayCarryOrder({ sender: "Name <918811042263@whatsapp>", subject: "WhatsApp" }), true);
  });

  it("keeps the job when the AI service is down, and gives up after three failures", async () => {
    orders.resetAiOrderSchemaForTests();
    const { db, sqlite } = makeDb();
    orders.setAiOrderDeps({ saveRecord: async () => ({ status: 200, body: {} }), addSchedule: async () => ({}), addUnlinkedSchedule: async () => ({}), requestQtyChange: async () => ({}), newOrderNo: async () => "" });
    await orders.aiOrdersStartedAt(db);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO mail_messages (id, sender, subject, bodyText, receivedAt) VALUES (?, ?, ?, ?, ?)").run("x1", "a@b.com", "PO", "PO", now);
    await orders.queueOrderMail(db, "tx", { id: "x1", receivedAt: now }, "new_order");
    assert.equal(await orders.processOrderQueue(db, async () => { throw new Error("402 credits depleted"); }, async () => [], (message) => /402/.test(message)), "service-down");
    assert.equal((sqlite.prepare("SELECT status, attempts FROM ai_order_jobs").get() as any).attempts, 0);
    for (let round = 0; round < 3; round += 1) await orders.processOrderQueue(db, async () => "not json", async () => [], () => false);
    assert.deepEqual({ ...(sqlite.prepare("SELECT status, attempts FROM ai_order_jobs").get() as any) }, { status: "Failed", attempts: 3 });
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 'tx'").all() as any[]).some((row) => /please punch it by hand/.test(String(row.remark))));
    orders.setAiOrderDeps(null);
  });
});

describe("parties sharing a GSTIN", () => {
  const a = { id: "c63", name: "EMAMI LIMITED", gstNo: "18AAACH7412G1ZS", orderFirmId: "" };
  const b = { id: "c64", name: "EMAMI LIMITED-(PACHARIA)", gstNo: "18AAACH7412G1ZS", orderFirmId: "" };
  const c = { id: "c1", name: "OTHER", gstNo: "19AAACH7412G1ZS", orderFirmId: "" };
  it("searches all of them and takes the party from the PO's orders, then the items", () => {
    assert.deepEqual(orders.gstSiblings([a, b, c], a).map((row) => row.id), ["c63", "c64"]);
    assert.equal(orders.pickGstParty(a, [a, b], ["c64", "c64"], ["c63"]).company.id, "c64");
    assert.equal(orders.pickGstParty(a, [a, b], [], ["c64"]).company.id, "c64");
    assert.equal(orders.pickGstParty(a, [a, b], ["c63", "c64"], ["c63", "c64"]).company.id, "c63");
    assert.equal(orders.pickGstParty(c, [c], ["c64"], []).company.id, "c1");
  });
  it("takes a new PO's party from the plant in its delivery address", () => {
    const am = { ...a, address: "EPIP COMPLEX AMINGAON DIST - KAMRUP ASSAM" };
    const pa = { ...b, address: "PO- PACHARIA DIST- KAMRUP  ASSAM" };
    assert.equal(orders.pickGstParty(am, [am, pa], [], [], "Emami Ltd, Vill & PO Pacharia, Kamrup, Assam 781380").company.id, "c64");
    assert.match(orders.pickGstParty(am, [am, pa], [], [], "Pacharia plant").why, /PACHARIA/);
    assert.equal(orders.pickGstParty(pa, [am, pa], [], [], "EPIP Complex, Amingaon, Guwahati").company.id, "c63");
    // The PO's own orders still come first; an address naming neither or both leaves the old rules.
    assert.equal(orders.pickGstParty(am, [am, pa], ["c63"], [], "Pacharia").company.id, "c63");
    assert.equal(orders.pickGstParty(am, [am, pa], [], ["c64"], "Kamrup, Assam").company.id, "c64");
    assert.equal(orders.pickGstParty(am, [am, pa], [], [], "Amingaon and Pacharia").company.id, "c63");
  });
});

describe("AI orders: our ERP code on the order (12-Dec-2026)", () => {
  it("takes the party's item whose ERP the line gives", () => {
    const items = [
      { id: "a", erp: "90770056", name: "CORRUGATED BOX CONTINENTAL SAUCE 900GM X 12 PCS (120 GSM)", rate: 22, companyId: "c", source: "FG" },
      { id: "b", erp: "90690001", name: "FRESHY MIXED PICKLE 4.0 KG (5PLY)", rate: 28, companyId: "c", source: "FG" },
    ] as any;
    assert.equal(orders.matchByErp({ description: "Corrugated box continental sauce revised", customerCode: "", erpCode: "90690001", qty: 1, rate: 0, deliveries: [] }, items)?.id, "b");
    assert.equal(orders.matchByErp({ description: "x 90770056", customerCode: "", qty: 1, rate: 0, deliveries: [] }, items)?.id, "a");
    assert.equal(orders.matchByErp({ description: "no code", customerCode: "", erpCode: "", qty: 1, rate: 0, deliveries: [] }, items), undefined);
  });
});

describe("AI orders: our firm from the PO's addressee (14-Dec-2026)", () => {
  it("reads LNPI, LNKI and the units", () => {
    assert.equal(orders.firmFromAddressee("Laxmi Narayan Packaging Industries"), "LNPI");
    assert.equal(orders.firmFromAddressee("LAXMI NARAYAN KRAFT INDUSTRIES"), "LNKI");
    assert.equal(orders.firmFromAddressee("Laxmi Narayan Corrugated Boards LLP Unit-I"), "UNIT1");
    assert.equal(orders.firmFromAddressee("Laxmi Narayan Corrugated Boards LLP (Unit-II)"), "UNIT2");
    assert.equal(orders.firmFromAddressee("Laxmi Narayan Corrugated Boards"), "");
  });
});
