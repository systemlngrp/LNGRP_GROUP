import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import * as zip from "@zip.js/zip.js";
import { canUsePasswordMaster, maskPassword, openMailFiles, openPassword, pdfIsLocked, sealPassword, stillLockedFiles, unlockPdf, unlockedName, withUnlockedPdfs } from "./filePasswords.js";
import { openZip } from "./mailZip.js";

zip.configure({ useWebWorkers: false });

async function makePdf(text: string, userPassword?: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText(text, { x: 20, y: 100, size: 14, font: await doc.embedFont(StandardFonts.Helvetica) });
  if (userPassword) doc.encrypt({ userPassword, ownerPassword: `${userPassword}-owner` } as any);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
async function makeZip(entries: Record<string, Buffer>, password?: string): Promise<Buffer> {
  const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter(), password ? { password } : {});
  for (const [name, data] of Object.entries(entries)) await writer.add(name, new zip.Uint8ArrayReader(new Uint8Array(data)));
  return Buffer.from(await writer.close());
}
const file = (filename: string, mimeType: string, data: Buffer | null) => ({ filename, mimeType, sizeBytes: data?.length || 0, driveUrl: "", driveFileId: "", data });
// A Password Master with these rows; any other SQL is not expected.
const dbWith = (rows: Array<{ secret: string; documentType: string }>) => ({
  query: async (sql: string) => {
    if (sql.startsWith("CREATE TABLE")) return [[]];
    if (sql.startsWith("SELECT `secret` FROM `file_passwords`")) return [rows.map((row) => ({ ...row, active: "Yes" }))];
    throw new Error("Unexpected SQL: " + sql);
  },
});

describe("Password Master", () => {
  it("stores passwords sealed and shows them masked", () => {
    const sealed = sealPassword("Emami@123");
    assert.ok(!sealed.includes("Emami"));
    assert.equal(openPassword(sealed), "Emami@123");
    assert.equal(openPassword("v1:bad:bad:bad"), null);
    assert.equal(maskPassword("Emami@123"), "E••••••••");
  });

  it("is open to the Super Admin and to users given the menu, not to every Admin", () => {
    // Not every Admin (owner, 10-Dec-2026): the Super Admin, and users (Admins too) with the tick.
    assert.equal(canUsePasswordMaster({ role: "Admin" }), false);
    assert.equal(canUsePasswordMaster({ role: "Admin", email: "system.lngrp.in" } as any), true);
    assert.equal(canUsePasswordMaster({ role: "Admin", userId: "SYSTEM.LNGRP.IN" } as any), true);
    assert.equal(canUsePasswordMaster({ role: "Admin", status: "Active", menuAccess: ["/tasks/password-master"] }), true);
    assert.equal(canUsePasswordMaster({ role: "User", status: "Inactive", menuAccess: ["/tasks/password-master"] }), false);
    assert.equal(canUsePasswordMaster({ role: "User", menuAccess: ["/tasks/password-master"] }), true);
    assert.equal(canUsePasswordMaster({ role: "User", menuAccess: ["/tasks/ai-knowledge"] }), false);
    assert.equal(canUsePasswordMaster(null), false);
  });

  it("opens a locked PDF with the right password only", async () => {
    const locked = await makePdf("PO 6500667932 QTY 250", "po2026");
    assert.equal(pdfIsLocked(locked), true);
    assert.equal(pdfIsLocked(await makePdf("plain")), false);
    assert.equal(await unlockPdf(locked, ["wrong", "other"]), null);
    const opened = await unlockPdf(locked, ["wrong", "po2026"]);
    assert.ok(opened);
    assert.equal(pdfIsLocked(opened), false);
    assert.equal((await PDFDocument.load(opened!)).getPageCount(), 1);
  });

  it("adds an opened copy after each locked PDF and names the ones no password opens", async () => {
    const files = [file("PO.pdf", "application/pdf", await makePdf("PO", "po2026")), file("Other.pdf", "application/pdf", await makePdf("x", "secret9")), file("plain.pdf", "application/pdf", await makePdf("plain"))];
    const locked: string[] = [];
    const out = await withUnlockedPdfs(files, ["po2026"], locked);
    assert.deepEqual(out.map((row) => row.filename), ["PO.pdf", "Other.pdf", "plain.pdf", "PO (unlocked).pdf"]);
    assert.deepEqual(locked, ["Other.pdf"]);
    assert.equal(unlockedName("a.b.PDF"), "a.b (unlocked).PDF");
  });

  it("opens a password zip and the locked PDF inside it, trying every saved password", async () => {
    const inner = await makePdf("PO inside zip", "pdfpass");
    const zipped = await makeZip({ "PO 1.pdf": inner, "rates.csv": Buffer.from("a,b") }, "zippass");
    assert.deepEqual((await openZip(file("Emami.zip", "application/zip", zipped), ["bad"])).locked, true);
    const db = dbWith([{ secret: sealPassword("unused"), documentType: "Bank Statement" }, { secret: sealPassword("zippass"), documentType: "Purchase Order" }, { secret: sealPassword("pdfpass"), documentType: "Purchase Order" }]);
    const locked: string[] = [];
    const out = await openMailFiles(db, [file("Emami.zip", "application/zip", zipped)], locked);
    assert.deepEqual(out.map((row) => row.filename), ["Emami.zip", "Emami - PO 1.pdf", "Emami - rates.csv", "Emami - PO 1 (unlocked).pdf"]);
    assert.deepEqual(locked, []);
    assert.equal(pdfIsLocked(out[3].data), false);
  });

  it("leaves a file no saved password opens on the task as it is", async () => {
    const lockedPdf = await makePdf("PO", "nobody-knows");
    const locked: string[] = [];
    const out = await openMailFiles(dbWith([{ secret: sealPassword("po2026"), documentType: "Purchase Order" }]), [file("PO.pdf", "application/pdf", lockedPdf)], locked);
    assert.deepEqual(out.map((row) => row.filename), ["PO.pdf"]);
    assert.deepEqual(locked, ["PO.pdf"]);
    // Plain files: the Password Master is not even read.
    const plain = [file("po.pdf", "application/pdf", await makePdf("plain"))];
    assert.deepEqual((await openMailFiles(dbWith([]), plain)).map((row) => row.filename), ["po.pdf"]);
  });

  it("finds stored files that are still locked", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
    const write = (name: string, data: Buffer) => { const full = path.join(dir, name); fs.writeFileSync(full, data); return full; };
    const lockedPdf = await makePdf("PO", "x1");
    const lockedZip = await makeZip({ "a.pdf": await makePdf("a") }, "z1");
    const stored = [
      { filename: "A.pdf", mimeType: "application/pdf", fullPath: write("A.pdf", lockedPdf) },
      { filename: "B.pdf", mimeType: "application/pdf", fullPath: write("B.pdf", lockedPdf) },
      { filename: "B (unlocked).pdf", mimeType: "application/pdf", fullPath: write("B2.pdf", await makePdf("b")) },
      { filename: "C.zip", mimeType: "application/zip", fullPath: write("C.zip", lockedZip) },
      { filename: "D.pdf", mimeType: "application/pdf", fullPath: write("D.pdf", await makePdf("d")) },
    ];
    assert.deepEqual(await stillLockedFiles(stored), ["A.pdf", "C.zip"]);
  });
});
