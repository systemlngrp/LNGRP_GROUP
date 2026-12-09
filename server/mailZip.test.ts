import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { isZip, withZipContents } from "./mailZip.js";

function makeZip(entries: Record<string, string>): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
  const script = `import zipfile,sys,json\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nfor k,v in json.loads(sys.argv[2]).items(): z.writestr(k,v)\nz.close()`;
  const file = path.join(dir, "t.zip");
  execFileSync("python3", ["-I", "-c", script, file, JSON.stringify(entries)]);
  return fs.readFileSync(file);
}
const file = (filename: string, mimeType: string, data: Buffer | null) => ({ filename, mimeType, sizeBytes: data?.length || 0, driveUrl: "", driveFileId: "", data });

describe("zip attachments", () => {
  it("knows a zip by name or type", () => {
    assert.equal(isZip({ filename: "PO.ZIP", mimeType: "" }), true);
    assert.equal(isZip({ filename: "x", mimeType: "application/x-zip-compressed" }), true);
    assert.equal(isZip({ filename: "po.pdf", mimeType: "application/pdf" }), false);
  });
  it("adds the readable files inside, skipping other files, Mac folders and nested zips", async () => {
    const zip = makeZip({ "orders/PO 6500.pdf": "%PDF-1.4 x", "rates.xlsx": "xx", "notes.txt": "skip", "__MACOSX/._PO.pdf": "skip", "inner.zip": "skip" });
    const out = await withZipContents([file("Emami PO.zip", "application/zip", zip), file("cover.pdf", "application/pdf", Buffer.from("%PDF"))]);
    assert.deepEqual(out.map((row) => row.filename), ["Emami PO.zip", "cover.pdf", "Emami PO - PO 6500.pdf", "Emami PO - rates.xlsx"]);
    assert.equal(out[2].mimeType, "application/pdf");
    assert.equal(out[2].data?.toString(), "%PDF-1.4 x");
  });
  it("leaves mails without a zip, and zips it cannot open, as they are", async () => {
    const plain = [file("po.pdf", "application/pdf", Buffer.from("%PDF"))];
    assert.equal(await withZipContents(plain), plain);
    const out = await withZipContents([file("broken.zip", "application/zip", Buffer.from("not a zip"))]);
    assert.deepEqual(out.map((row) => row.filename), ["broken.zip"]);
  });
});
