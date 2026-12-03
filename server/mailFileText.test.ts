import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import XLSX from "xlsx";
import { attachmentText, canReadAsText } from "./mailFileText.js";

describe("attachments as text for the AI", () => {
  it("knows which files it converts", () => {
    assert.equal(canReadAsText("Schedule Dec.xlsx", ""), true);
    assert.equal(canReadAsText("old.xls", "application/vnd.ms-excel"), true);
    assert.equal(canReadAsText("list.csv", "text/csv"), true);
    assert.equal(canReadAsText("PO.docx", ""), true);
    assert.equal(canReadAsText("PO.pdf", "application/pdf"), false);
    assert.equal(canReadAsText("old.doc", "application/msword"), false);
  });

  it("reads an Excel schedule, sheet by sheet", async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Item", "Qty", "Date"], ["CFC DF 18g", 5000, "2026-12-10"], ["CFC ML 70g", 2500, "2026-12-14"]]), "Schedule");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Note"], ["Deliver before noon"]]), "Remarks");
    const text = await attachmentText("schedule.xlsx", "", XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.match(text, /Sheet "Schedule":\nItem,Qty,Date\nCFC DF 18g,5000,2026-12-10\nCFC ML 70g,2500,2026-12-14/);
    assert.match(text, /Sheet "Remarks":\nNote\nDeliver before noon/);
  });

  it("reads a Word file, keeping paragraphs and table rows apart", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docx-"));
    const file = path.join(dir, "po.docx");
    const xml = '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Purchase Order 4500018280</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>CFC DF 18g</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>5000 &amp; more</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
    execFileSync("python3", ["-I", "-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nz.writestr('[Content_Types].xml','<Types/>')\nz.writestr('word/document.xml',sys.argv[2])\nz.close()", file, xml]);
    const text = await attachmentText("po.docx", "", fs.readFileSync(file));
    fs.rmSync(dir, { recursive: true, force: true });
    assert.match(text, /^Purchase Order 4500018280\n/);
    assert.match(text, /CFC DF 18g\n? \| 5000 & more/);
  });

  it("returns nothing for a file it cannot read, without failing", async () => {
    assert.equal(await attachmentText("broken.docx", "", Buffer.from("not a zip")), "");
    assert.equal(await attachmentText("PO.pdf", "application/pdf", Buffer.from("%PDF")), "");
  });

  it("cuts a very long file and says so", async () => {
    const text = await attachmentText("big.csv", "text/csv", Buffer.from("a,b,c\n".repeat(10000)));
    assert.ok(text.length < 20200);
    assert.match(text, /only the first part is shown\]$/);
  });
});
