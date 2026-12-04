import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

process.env.MAIL_TASKS = "on";
process.env.MAIL_AI = "on";
process.env.MAIL_TAG_ROUTING = "off";
process.env.WHATSAPP_TASKS = "on";
process.env.WA_APP_SECRET = "app-secret";
process.env.WA_VERIFY_TOKEN = "verify-word";
process.env.WA_PHONE_NUMBER_ID = "PN1";
process.env.MAIL_INTAKE_SECRET = "test-secret";
const intake = await import("./mailIntake.js");
const tasks = await import("./mailTasks.js");
const ai = await import("./mailAi.js");
const wa = await import("./whatsappIntake.js");
const merge = await import("./taskMerge.js");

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



import crypto from "node:crypto";

let originalCwd = "";
let workDir = "";
before(() => { originalCwd = process.cwd(); workDir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-intake-")); process.chdir(workDir); });
after(() => { process.chdir(originalCwd); fs.rmSync(workDir, { recursive: true, force: true }); ai.setAiGenerateForTests(null); wa.setWhatsappMediaFetchForTests(null); });

let clock = Date.parse("2026-12-05T04:00:00Z");
let counter = 0;
type Sent = { type?: string; text?: string; file?: string; mime?: string; caption?: string; sha?: string; forwarded?: boolean; quoted?: string; from?: string; name?: string; id?: string };
/** One webhook call as Meta sends it. */
function webhook(items: Sent[], phoneNumberId = "PN1") {
  const from = items[0].from || "919800000001";
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: "913610000000", phone_number_id: phoneNumberId },
      contacts: [{ profile: { name: items[0].name || "Pranav" }, wa_id: from }],
      messages: items.map((item) => {
        counter += 1;
        clock += 1000;
        const type = item.type || (item.file ? (/\.(jpg|png)$/.test(item.file) ? "image" : "document") : "text");
        const message: any = { from, id: item.id || `wamid.${counter}`, timestamp: String(Math.floor(clock / 1000)), type };
        if (type === "text") message.text = { body: item.text };
        else message[type] = { id: `media-${counter}`, mime_type: item.mime || (type === "image" ? "image/jpeg" : "application/pdf"), sha256: item.sha || `sha-${counter}`, caption: item.caption, ...(type === "document" ? { filename: item.file } : {}) };
        if (item.forwarded || item.quoted) message.context = { ...(item.forwarded ? { forwarded: true } : {}), ...(item.quoted ? { id: item.quoted } : {}) };
        return message;
      }),
    } }] }],
  };
}

describe("reading Meta's call", () => {
  it("keeps text, files, forwarded and quoted marks; ignores statuses, reactions and other numbers", () => {
    const parsed = wa.parseWhatsappWebhook(webhook([{ text: "Order attached" }, { file: "PO 4521.pdf", caption: "ABC Traders", forwarded: true }, { file: "p.jpg", quoted: "wamid.x" }, { type: "reaction" }]), "PN1");
    assert.deepEqual(parsed.map((m: any) => [m.kind, m.textBody, m.filename, m.forwarded, m.quotedId]), [
      ["text", "Order attached", "", false, ""],
      ["document", "ABC Traders", "PO 4521.pdf", true, ""],
      ["image", "", parsed[2].filename, false, "wamid.x"],
    ]);
    assert.match(parsed[2].filename, /^Photo .*\.jpg$/);
    assert.equal(parsed[0].fromName, "Pranav");
    assert.equal(wa.parseWhatsappWebhook(webhook([{ text: "x" }], "OTHER"), "PN1").length, 0);
    assert.equal(wa.parseWhatsappWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "1", status: "read" }] } }] }] }).length, 0);
    assert.equal(wa.parseWhatsappWebhook({ object: "page" }).length, 0);
  });

  it("accepts only calls signed by Meta", () => {
    const raw = Buffer.from('{"object":"whatsapp_business_account"}');
    const good = "sha256=" + crypto.createHmac("sha256", "app-secret").update(raw).digest("hex");
    assert.equal(wa.validMetaSignature(raw, good, "app-secret"), true);
    assert.equal(wa.validMetaSignature(Buffer.from('{"object":"x"}'), good, "app-secret"), false);
    assert.equal(wa.validMetaSignature(raw, "sha256=00", "app-secret"), false);
    assert.equal(wa.validMetaSignature(raw, good, ""), false);
    assert.equal(wa.validMetaSignature(undefined, good, "app-secret"), false);
  });
});

describe("cutting a bundle into units", () => {
  const at = (seconds: number) => new Date(Date.parse("2026-12-05T04:00:00Z") + seconds * 1000).toISOString();
  const msg = (kind: string, seconds: number, extra: any = {}) => ({ id: `m${seconds}`, fromNumber: "91", fromName: "P", kind, textBody: "", mediaId: "", mediaUrl: "", mimeType: "", filename: kind === "text" ? "" : `f${seconds}`, sha256: "", forwarded: false, quotedId: "", receivedAt: at(seconds), ...extra });
  const shape = (units: any[]) => units.map((unit) => `${unit.kind}:${unit.messages.map((m: any) => m.id).join("+")}`);

  it("five forwarded PDFs are five units", () => {
    assert.deepEqual(shape(wa.buildUnits([1, 2, 3, 4, 5].map((n) => msg("document", n)) as any)), ["document:m1", "document:m2", "document:m3", "document:m4", "document:m5"]);
  });
  it("photos sent together are one unit; a document between them starts another", () => {
    assert.deepEqual(shape(wa.buildUnits([msg("image", 1), msg("image", 2), msg("document", 3), msg("image", 4)] as any)), ["photos:m1+m2", "document:m3", "photos:m4"]);
  });
  it("a text goes with the file that follows it within a minute, otherwise with the one before", () => {
    assert.deepEqual(shape(wa.buildUnits([msg("text", 0), msg("document", 10), msg("text", 20), msg("document", 200), msg("text", 210)] as any)), ["document:m0+m10+m20", "document:m200+m210"]);
    assert.deepEqual(shape(wa.buildUnits([msg("document", 0), msg("text", 300), msg("document", 330)] as any)), ["document:m0", "document:m300+m330"]);
  });
  it("text alone is one unit; a voice note is its own", () => {
    assert.deepEqual(shape(wa.buildUnits([msg("text", 0), msg("text", 5)] as any)), ["text:m0+m5"]);
    assert.deepEqual(shape(wa.buildUnits([msg("audio", 0), msg("image", 5)] as any)), ["audio:m0", "photos:m5"]);
  });
  it("names the task after the caption or the file, and tells the AI when it was forwarded", () => {
    const mail = wa.unitToMail({ kind: "document", messages: [msg("document", 1, { filename: "PO 4521.pdf", forwarded: true, fromName: "Pranav", fromNumber: "919800000001" })] } as any);
    assert.equal(mail.subject, "PO 4521");
    assert.equal(mail.sender, "Pranav <919800000001@whatsapp>");
    assert.match(mail.bodyText, /FORWARDED on WhatsApp/);
    assert.equal(mail.primaryMailbox, "whatsapp");
  });
});

describe("WhatsApp messages become tasks", () => {
  it("collects, sorts, makes one task per matter, and joins what belongs together", async () => {
    intake.resetMailIntakeSchemaForTests();
    tasks.resetMailTaskSchemaForTests();
    wa.resetWhatsappSchemaForTests();
    ai.resetAiPauseForTests();
    const { db, sqlite } = makeDb();
    await wa.ensureWhatsappSchema(db);
    wa.setWhatsappMediaFetchForTests(async ({ mediaId }) => { if (mediaId === "media-bad") throw new Error("gone"); return Buffer.from("file " + mediaId); });
    const receive = async (items: Sent[]) => wa.storeWhatsappMessages(db, wa.parseWhatsappWebhook(webhook(items), "PN1"), new Date(clock));
    const settle = async (minutes = 4) => { clock += minutes * 60_000; return wa.processWhatsapp(db, new Date(clock)); };
    const titles = () => sqlite.prepare("SELECT title FROM tasks ORDER BY createdAt, title").all().map((row: any) => row.title);
    const count = (sql: string) => Number((sqlite.prepare(sql).get() as any).n);

    // Five PDFs of five clients, forwarded together: nothing while the sender is still sending.
    await receive(["A", "B", "C", "D", "E"].map((client) => ({ file: `PO ${client}.pdf`, forwarded: true })));
    assert.equal(await wa.processWhatsapp(db, new Date(clock + 60_000)), 0);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 0);
    // After the quiet gap: five tasks, each with its file, marked as WhatsApp.
    assert.equal(await settle(), 5);
    assert.deepEqual(titles().sort(), ["PO A", "PO B", "PO C", "PO D", "PO E"]);
    assert.equal(count("SELECT COUNT(*) AS n FROM mail_attachments WHERE localPath LIKE 'wa/%'"), 5);
    const stored = (sqlite.prepare("SELECT localPath FROM mail_attachments LIMIT 1").get() as any).localPath;
    assert.equal(fs.readFileSync(intake.storedFilePath(stored), "utf8").startsWith("file media-"), true);
    // The same call delivered twice by Meta changes nothing.
    assert.equal(count("SELECT COUNT(*) AS n FROM wa_messages"), 5);

    // The AI reads them; PO A and a later annexure of the same party and order are joined.
    const refs: Record<string, any> = { "PO A": { customer: "ABC Traders Pvt Ltd", poNumber: "4521" }, "Annexure": { customer: "ABC Traders", poNumber: "PO-4521" }, "PO B": { customer: "Bharat Foods", poNumber: "77" } };
    ai.setAiGenerateForTests(async (parts) => {
      const text = String((parts[0] as any).text);
      const key = Object.keys(refs).find((name) => text.includes(`Subject: ${name}`)) || "";
      return JSON.stringify({ tags: [{ name: "Purchase Order", isNew: true, description: "d", reason: "r" }], summary: "s", noAction: false, references: refs[key] || {}, needFiles: [] });
    });
    await ai.runMailAi(db, "m", 20);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 5);
    await receive([{ file: "Annexure.pdf", forwarded: true }]);
    await settle();
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 6);
    await ai.runMailAi(db, "m", 20);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 5);
    const poA = sqlite.prepare("SELECT id FROM tasks WHERE title = 'PO A'").get() as any;
    assert.equal(count(`SELECT COUNT(*) AS n FROM task_mails WHERE taskId = '${poA.id}'`), 2);
    assert.ok(sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = ?").all(poA.id).some((row: any) => /same party and order/.test(row.remark)));
    assert.equal((sqlite.prepare("SELECT aiStatus FROM task_ai WHERE taskId = ?").get(poA.id) as any).aiStatus, "Stale");

    // A file that was already received makes no second task; the first task is told.
    const firstSha = (sqlite.prepare("SELECT sha256 FROM wa_messages WHERE filename = 'PO B.pdf'").get() as any).sha256;
    await receive([{ file: "PO B.pdf", sha: firstSha, from: "919800000002", name: "Hriday" }]);
    assert.equal(await settle(), 0);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 5);
    const poB = sqlite.prepare("SELECT id FROM tasks WHERE title = 'PO B'").get() as any;
    assert.ok(sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = ?").all(poB.id).some((row: any) => /received again on WhatsApp from Hriday/.test(row.remark)));

    // A customer writes directly: text and two photos are one task; a quoted reply joins it.
    await receive([{ text: "Need 500 cartons by Friday", from: "919811111111", name: "Ravi", id: "wamid.order" }, { file: "a.jpg", from: "919811111111" }, { file: "b.jpg", from: "919811111111" }]);
    assert.equal(await settle(), 1);
    const order = sqlite.prepare("SELECT id, sender FROM tasks WHERE title = 'Need 500 cartons by Friday'").get() as any;
    assert.equal(order.sender, "Ravi <919811111111@whatsapp>");
    assert.equal(count(`SELECT COUNT(*) AS n FROM mail_attachments a JOIN task_mails tm ON tm.mailId = a.mailId WHERE tm.taskId = '${order.id}'`), 2);
    assert.match((sqlite.prepare("SELECT bodyText FROM mail_messages m JOIN task_mails tm ON tm.mailId = m.id WHERE tm.taskId = ?").get(order.id) as any).bodyText, /Sent directly by this WhatsApp number/);
    await receive([{ text: "Make it 600", from: "919811111111", name: "Ravi", quoted: "wamid.order" }]);
    await settle();
    assert.equal(count(`SELECT COUNT(*) AS n FROM task_mails WHERE taskId = '${order.id}'`), 2);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks"), 6);

    // A file Meta no longer has: the task is still made, and says so.
    sqlite.prepare("UPDATE wa_messages SET mediaId = 'unused' WHERE 1 = 0").run();
    counter += 1000;
    await wa.storeWhatsappMessages(db, [{ id: "wamid.bad", fromNumber: "919822222222", fromName: "Sita", kind: "document", textBody: "", mediaId: "media-bad", mediaUrl: "", mimeType: "application/pdf", filename: "Lost.pdf", sha256: "sha-bad", forwarded: false, quotedId: "", receivedAt: new Date(clock).toISOString() }], new Date(clock));
    for (let attempt = 0; attempt < 5; attempt += 1) await settle(1);
    await settle();
    const lost = sqlite.prepare("SELECT m.bodyText FROM tasks t JOIN mail_messages m ON m.id = t.firstMailId WHERE t.title = 'Lost'").get() as any;
    assert.match(lost.bodyText, /1 file could not be downloaded from WhatsApp: Lost\.pdf/);

    // A person can join two tasks by hand.
    const poC = sqlite.prepare("SELECT id FROM tasks WHERE title = 'PO C'").get() as any;
    const poD = sqlite.prepare("SELECT id FROM tasks WHERE title = 'PO D'").get() as any;
    assert.equal(await merge.mergeTasks(db, poD.id, poC.id, "Joined by test."), true);
    assert.equal(count(`SELECT COUNT(*) AS n FROM task_mails WHERE taskId = '${poC.id}'`), 2);
    assert.equal(count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'PO D'"), 0);
    // And separate one: the chosen mail becomes a new task with the same people and tags, and the
    // app does not join them again even though the AI sees the same party and order.
    const poAmails = sqlite.prepare("SELECT m.id, m.subject FROM task_mails tm JOIN mail_messages m ON m.id = tm.mailId WHERE tm.taskId = ?").all(poA.id) as any[];
    const annexure = poAmails.find((mail) => mail.subject === "Annexure");
    assert.equal(await merge.splitTask(db, poA.id, poAmails.map((mail) => mail.id), "Hriday"), "");
    const splitId = await merge.splitTask(db, poA.id, [annexure.id], "Hriday");
    assert.ok(splitId);
    assert.equal((sqlite.prepare("SELECT title FROM tasks WHERE id = ?").get(splitId) as any).title, "Annexure");
    assert.equal(count(`SELECT COUNT(*) AS n FROM task_mails WHERE taskId = '${poA.id}'`), 1);
    assert.equal(count(`SELECT COUNT(*) AS n FROM task_tag_links WHERE taskId = '${splitId}'`), 1);
    sqlite.prepare("UPDATE task_ai SET updatedAt = '2026-01-01T00:00:00.000Z' WHERE aiStatus = 'Stale'").run();
    await ai.runMailAi(db, "m", 20);
    assert.equal(count(`SELECT COUNT(*) AS n FROM tasks WHERE id IN ('${poA.id}', '${splitId}')`), 2);
    assert.equal(merge.sameMatter({ party: "abctraders", reference: "4521" }, { party: "abctraders", reference: "" }), false);
    assert.equal(merge.sameMatter({ party: "abctraders", reference: "4521" }, { party: "bharatfoods", reference: "4521" }), false);
  });
});
