import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

process.env.MAIL_TASKS = "on";
process.env.MAIL_INTAKE_SECRET = "test-secret";
const intake = await import("./mailIntake.js");

type Row = Record<string, any>;

function makeDb() {
  const mails: Row[] = [];
  const files: Row[] = [];
  const db = {
    query: async (sql: string, params: any[] = []) => {
      if (sql.startsWith("CREATE TABLE")) return [[]];
      if (sql.startsWith("SELECT `id`, `toList`")) return [mails.filter((m) => m.uniqueKey === params[0])];
      if (sql.startsWith("INSERT INTO `mail_messages`")) {
        if (mails.some((m) => m.uniqueKey === params[1])) throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
        mails.push({ id: params[0], uniqueKey: params[1], primaryMailbox: params[5], toList: params[9], ccList: params[10], subject: params[11], bodyText: params[12], receivedAt: params[13], seenInMailboxes: params[15], attachmentCount: 0 });
        return [{}];
      }
      if (sql.startsWith("UPDATE `mail_messages` SET `toList`")) {
        Object.assign(mails.find((m) => m.id === params[3])!, { toList: params[0], ccList: params[1], seenInMailboxes: params[2] });
        return [{}];
      }
      if (sql.startsWith("UPDATE `mail_messages` SET `attachmentCount`")) {
        mails.find((m) => m.id === params[1])!.attachmentCount = params[0];
        return [{}];
      }
      if (sql.startsWith("SELECT `id`, `filename`")) return [files.filter((f) => f.mailId === params[0])];
      if (sql.startsWith("INSERT INTO `mail_attachments`")) {
        files.push({ id: params[0], mailId: params[1], filename: params[2], sizeBytes: params[4], driveUrl: params[5], localPath: params[7] });
        return [{}];
      }
      if (sql.startsWith("UPDATE `mail_attachments` SET `driveUrl`")) {
        const file = files.find((f) => f.id === params[5])!;
        file.driveUrl = file.driveUrl || params[0];
        file.localPath = file.localPath || params[2];
        return [{}];
      }
      if (sql.startsWith("UPDATE `mail_attachments` SET `localPath` = NULL")) {
        files.filter((f) => f.localPath === params[1]).forEach((f) => { f.localPath = null; });
        return [{}];
      }
      if (sql.includes("COUNT(*) AS mails")) return [[{ mails: mails.length, lastCollectedAt: null }]];
      if (sql.includes("COUNT(*) AS attachments")) return [[{ attachments: files.length }]];
      throw new Error("Unexpected SQL: " + sql);
    },
  };
  return { db: db as any, mails, files };
}

const baseMail = {
  uniqueKey: "rfc:abc", mailbox: "NPD@lngrp.in", messageId: "1a22", threadId: "1a22",
  internetMessageId: "<po1@cust>", sender: "Customer <c@cust.com>", to: "Npd <npd@lngrp.in>",
  cc: "", subject: "Purchase order 4500018280", body: "PFA signed PO", receivedAt: "2026-12-03T11:05:14+05:30",
  seenInMailboxes: "npd@lngrp.in",
};

let originalCwd = "";
let workDir = "";
before(() => {
  originalCwd = process.cwd();
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-intake-"));
  process.chdir(workDir);
});
after(() => {
  process.chdir(originalCwd);
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("mail intake payload", () => {
  it("normalizes a mail", () => {
    const mail = intake.parseMailPayload(baseMail) as any;
    assert.equal(mail.primaryMailbox, "npd@lngrp.in");
    assert.equal(mail.receivedAt, "2026-12-03T05:35:14.000Z");
    assert.deepEqual(mail.seenInMailboxes, ["npd@lngrp.in"]);
  });

  it("rejects a mail without its key, mailbox or message id", () => {
    assert.match((intake.parseMailPayload({ ...baseMail, uniqueKey: "" }) as any).error, /uniqueKey/);
    assert.match((intake.parseMailPayload({ ...baseMail, mailbox: "not-an-email" }) as any).error, /mailbox/);
    assert.match((intake.parseMailPayload({ ...baseMail, messageId: "" }) as any).error, /messageId/);
  });

  it("keeps file names inside the working folder", () => {
    assert.equal(intake.safeFileName("../../etc/passwd"), "passwd");
    assert.equal(intake.safeFileName("..\\..\\secret.pdf"), "secret.pdf");
    assert.equal(intake.safeFileName("PO 18280 (final).pdf"), "PO 18280 _final_.pdf");
    assert.equal(intake.safeFileName(""), "file");
  });
});

describe("saving mails", () => {
  it("saves a mail once and merges a later copy from another mailbox", async () => {
    const { db, mails, files } = makeDb();
    const data = Buffer.from("%PDF-1.4 test").toString("base64");
    const first = await intake.saveMail(db, intake.parseMailPayload({
      ...baseMail, attachments: [{ filename: "PO.pdf", mimeType: "application/pdf", size: 13, driveUrl: "https://drive/x", driveFileId: "x", dataBase64: data }],
    }) as any);
    assert.equal(first.status, "saved");
    assert.equal(mails.length, 1);
    assert.equal(files.length, 1);
    const saved = path.join(intake.mailFilesDir(), files[0].localPath);
    assert.equal(fs.readFileSync(saved, "utf8"), "%PDF-1.4 test");
    assert.ok(!saved.includes(`${path.sep}uploads${path.sep}`));

    const second = await intake.saveMail(db, intake.parseMailPayload({
      ...baseMail, mailbox: "misdesk@lngrp.in", messageId: "9z", seenInMailboxes: "npd@lngrp.in, misdesk@lngrp.in",
      cc: "Mis <misdesk@lngrp.in>", attachments: [{ filename: "PO.pdf", mimeType: "application/pdf", size: 13 }],
    }) as any);
    assert.equal(second.status, "updated");
    assert.equal(second.id, first.id);
    assert.equal(mails.length, 1);
    assert.equal(files.length, 1);
    assert.deepEqual(JSON.parse(mails[0].seenInMailboxes), ["npd@lngrp.in", "misdesk@lngrp.in"]);
    assert.equal(mails[0].ccList, "Mis <misdesk@lngrp.in>");
    assert.equal(mails[0].primaryMailbox, "npd@lngrp.in");
    assert.equal(mails[0].attachmentCount, 1);
  });
});

describe("working copy clean-up", () => {
  const day = 24 * 60 * 60 * 1000;
  it("removes old files, then the oldest above the size cap", () => {
    const now = 100 * day;
    const files = [
      { relativePath: "old.pdf", sizeBytes: 10, modifiedMs: now - 8 * day },
      { relativePath: "a.pdf", sizeBytes: 60, modifiedMs: now - 3 * day },
      { relativePath: "b.pdf", sizeBytes: 60, modifiedMs: now - 2 * day },
      { relativePath: "c.pdf", sizeBytes: 60, modifiedMs: now - 1 * day },
    ];
    assert.deepEqual(intake.pickWorkingFilesToDelete(files, now, 7, 1000), ["old.pdf"]);
    assert.deepEqual(intake.pickWorkingFilesToDelete(files, now, 7, 130).sort(), ["a.pdf", "old.pdf"]);
    assert.deepEqual(intake.pickWorkingFilesToDelete(files, now, 7, 0).sort(), ["a.pdf", "b.pdf", "c.pdf", "old.pdf"]);
  });

  it("deletes the file and clears its path in the database", async () => {
    const { db, files } = makeDb();
    const dir = path.join(intake.mailFilesDir(), "2026-11");
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, "old_1_PO.pdf");
    fs.writeFileSync(full, "x");
    const old = new Date(Date.now() - 9 * day);
    fs.utimesSync(full, old, old);
    files.push({ id: "f1", mailId: "m1", filename: "PO.pdf", localPath: "2026-11/old_1_PO.pdf" });
    const result = await intake.cleanMailWorkingFiles(db);
    assert.equal(result.deleted >= 1, true);
    assert.equal(fs.existsSync(full), false);
    assert.equal(files[0].localPath, null);
  });
});

describe("mail intake route", () => {
  function makeApp() {
    const routes: Record<string, (req: any, res: any) => Promise<any>> = {};
    const app = { post: (p: string, h: any) => { routes["POST " + p] = h; }, get: (p: string, h: any) => { routes["GET " + p] = h; } };
    return { app: app as any, routes };
  }
  function makeRes() {
    const res: any = { statusCode: 200, body: null };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: any) => { res.body = body; return res; };
    return res;
  }

  it("refuses a wrong secret and accepts the right one", async () => {
    const { db, mails } = makeDb();
    const { app, routes } = makeApp();
    intake.resetMailIntakeSchemaForTests();
    intake.registerMailIntake(app, async () => db);
    const handler = routes["POST /api/mail-intake"];

    const denied = makeRes();
    await handler({ headers: { "x-mail-intake-secret": "wrong" }, body: { mails: [baseMail] } }, denied);
    assert.equal(denied.statusCode, 401);
    assert.equal(mails.length, 0);

    const ok = makeRes();
    await handler({ headers: { "x-mail-intake-secret": "test-secret" }, body: { mails: [baseMail, { uniqueKey: "" }] } }, ok);
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.body.results.map((r: any) => r.status), ["saved", "error"]);
    assert.equal(mails.length, 1);

    const status = makeRes();
    await routes["GET /api/mail-intake/status"]({ headers: { "x-mail-intake-secret": "test-secret" } }, status);
    assert.equal(status.body.mails, 1);
  });
});
