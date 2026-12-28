import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import { accountInText, checkStatement, findMapping, gridsOfFile, linesOfAi, linesOfGrid, readAmount, readDate, typeOf } from "./bankStatementParse.js";
import { fitOf, sureLinks } from "./bankReceiptLink.js";
import { canUseBankStatements, planLines, statementHint } from "./bankStatements.js";

const TODAY = "2026-12-28";
const xl: any = (XLSX as any).default || XLSX;
const read = async (data: Buffer | string, last: number | null = null) => {
  const [grid] = await gridsOfFile(Buffer.from(data as any));
  const mapping = findMapping(grid);
  assert.ok(mapping, "columns found");
  return checkStatement(linesOfGrid(grid, mapping!), TODAY, last);
};

describe("bank statement files", () => {
  it("reads the common format from CSV, day first, commas in amounts", async () => {
    const p = await read(`Account Number,00000012345678\n\nDate,Narration,Ref / Cheque No.,Debit,Credit,Balance\n05/12/2026,NEFT from ABC Foods,UTR0001,,"1,50,000.00","6,50,000.00"\n05/12/2026,"Cheque paid, XYZ",000123,"80,000.00",,"5,70,000.00"\n06/12/2026,Bank charges,-,118.00,,"5,69,882.00"\n`);
    assert.deepEqual([p.fromDate, p.toDate, p.opening, p.closing, p.totalDebit, p.totalCredit], ["2026-12-05", "2026-12-06", 50000000, 56988200, 8011800, 15000000]);
    assert.deepEqual(p.lines.map((line) => [line.type, line.chequeNo]), [["NEFT", "UTR0001"], ["Cheque", "000123"], ["Charges", ""]]);
  });
  it("reads real Excel dates and an HDFC-like layout with a star row, wrapped narration and a summary", async () => {
    const sheet = xl.utils.aoa_to_sheet([["Statement of account"], [], ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"], ["********", "****", "****", "****", "****", "****", "****"],
      [{ t: "n", v: 46362, z: "dd/mm/yyyy" }, "UPI-SOME", "1", "06/12/26", 100.1, "", 899.9], ["", "SECOND PART", "", "", "", "", ""], ["07/12/26", "INT PD", "", "07/12/26", "", 0.2, 900.1], [], ["STATEMENT SUMMARY :-"], ["Opening Balance", "", "Dr Count", "Cr Count", "Debits", "Credits", "Closing Bal"], ["1,000.00", "", "1", "1", "100.10", "0.20", "900.10"]]);
    const book = xl.utils.book_new(); xl.utils.book_append_sheet(book, sheet, "S");
    const p = await read(xl.write(book, { type: "buffer", bookType: "xlsx" }));
    assert.equal(p.lines.length, 2); assert.equal(p.lines[0].date, "2026-12-06"); assert.equal(p.lines[0].narration, "UPI-SOME SECOND PART"); assert.equal(p.opening, 100000);
  });
  it("puts a newest-first statement in order and reads one amount column with Dr/Cr", async () => {
    const p = await read(`Txn Date,Description,Amount,Dr / Cr,Balance,Dr / Cr\n07-Dec-2026,B,50,CR,150,CR\n06-Dec-2026,A,100,DR,100,CR\n`);
    assert.deepEqual(p.lines.map((line) => line.narration), ["A", "B"]); assert.equal(p.opening, 20000);
  });
  it("overdraft: Dr balances are minus, also when the bank prints no sign", async () => {
    const marked = await read(`Date,Particulars,Debit,Credit,Balance\n06/12/2026,A,100,,1100.00 Dr\n06/12/2026,B,,50,1050.00 Dr\n`);
    const bare = await read(`Date,Particulars,Debit,Credit,Balance\n06/12/2026,A,100,,1100.00\n06/12/2026,B,,50,1050.00\n`);
    assert.equal(marked.closing, -105000); assert.equal(bare.closing, -105000); assert.equal(bare.opening, -100000);
    assert.equal((await read(`Date,Particulars,Debit,Credit,Balance\n07/12/2026,C,10,,1060.00\n`, -105000)).closing, -106000);
  });
  it("refuses a statement with a missing line, an unreadable date, a wrong amount or a future date", async () => {
    const head = "Date,Particulars,Debit,Credit,Balance\n";
    await assert.rejects(read(`${head}06/12/2026,A,100,,900\n06/12/2026,B,100,,700\n`), /balance does not match/);
    await assert.rejects(read(`${head}06/12/2026,A,100,,900\n06/xx/2026,B,100,,800\n07/12/2026,C,100,,700\n`), /could not be read/);
    await assert.rejects(read(`${head}06/12/2026,A,100,,900\n06/xx/2026,B,100,,800\n`), /could not be read/);
    await assert.rejects(read(`${head}06/12/2026,A,1OO,,900\n07/12/2026,B,10,,890\n`), /not an amount/);
    await assert.rejects(read(`${head}30/12/2026,A,100,,900\n`), /future date/);
    await assert.rejects(read(`${head}`), /No transactions/);
  });
  it("reads dates, amounts and types", () => {
    assert.equal(readDate("28 Dec 2026 10:15"), "2026-12-28"); assert.equal(readDate("31/02/2026"), ""); assert.equal(readDate("12/28/2026", true), "2026-12-28");
    assert.deepEqual(readAmount("1,00,000.50 Cr"), { paise: 10000050, mark: "cr" }); assert.equal(readAmount("-"), null); assert.equal(readAmount("(50)")?.paise, -5000); assert.ok(Number.isNaN(readAmount("abc")!.paise));
    assert.deepEqual(["RTGS CHGS", "UPI/123", "NEFTINW-1", "MB:PAYMENT"].map((n) => typeOf(n)), ["Charges", "UPI", "NEFT", "Other"]);
  });
  it("knows when a file is of another account", () => {
    assert.equal(accountInText("A/c No: 00012345678901", "12345678901", ["99999999999"]), "same");
    assert.equal(accountInText("A/c No: 99999999999", "12345678901", ["99999999999"]), "other");
    assert.equal(accountInText("Account XXXXXX8901", "12345678901", []), "same"); assert.equal(accountInText("", "12345678901", []), "unknown");
  });
  it("reads the AI's answer and refuses an unclear line", () => {
    assert.equal(linesOfAi(`{"accountNo":"1","lines":[{"date":"2026-12-06","narration":"A","debit":100,"credit":0,"balance":-5}]}`).lines[0].balance, -500);
    assert.throws(() => linesOfAi(`{"lines":[{"date":"","debit":1,"balance":1}]}`), /Line 1/); assert.throws(() => linesOfAi("sorry"), /could not be read/);
  });
});

describe("saving only new lines", () => {
  const line = (date: string, debit: number, credit: number, balance: number) => ({ date, valueDate: "", narration: "", chequeNo: "", debit, credit, balance, type: "" });
  const store = (plan: ReturnType<typeof planLines>) => plan.fresh.map((row) => ({ date: row.date, seq: row.seq, key: row.key, balance: row.balance, opening: row.balance - row.credit + row.debit }));
  const day = [line("2026-12-06", 0, 100, 1100), line("2026-12-06", 100, 0, 1000), line("2026-12-06", 0, 100, 1100), line("2026-12-06", 50, 0, 1050)];
  it("keeps real repeats, skips a second upload, and adds the rest of a part-day", () => {
    const first = planLines(day.slice(0, 2), [], null);
    const saved = store(first);
    const second = planLines(day, saved, null);
    assert.deepEqual([second.fresh.length, second.skipped, second.gap], [2, 2, null]); assert.deepEqual(second.fresh.map((row) => row.seq), [2, 3]);
    assert.equal(planLines(day, [...saved, ...store(second)], null).fresh.length, 0);
  });
  it("places a separate later or earlier part of the same day", () => {
    const late = planLines(day.slice(3), store(planLines(day.slice(0, 1), [], null)), null);
    assert.deepEqual([late.fresh[0].seq, late.gap], [1, null]);
    const early = planLines([line("2026-12-06", 0, 10, 1000)], store(planLines(day.slice(0, 1), [], null)), null);
    assert.equal(early.fresh[0].seq, -1);
  });
  it("shows a missing day", () => {
    assert.equal(planLines(day, [], { date: "2026-12-05", balance: 1000 }).gap, null);
    assert.deepEqual(planLines(day, [], { date: "2026-12-04", balance: 700 }).gap, { savedDate: "2026-12-04", savedBalance: 700 });
  });
  it("is only for Admins and users given the menu", () => {
    assert.equal(canUseBankStatements({ id: "1", role: "Employee", menuAccess: ["/receipts/register"] }), false);
    assert.equal(canUseBankStatements({ id: "1", role: "Employee", menuAccess: ["/receipts/bank-statements"] }), true);
    assert.equal(canUseBankStatements({ id: "1", role: "Admin", status: "Inactive" }), false);
  });
});

describe("statements in emails", () => {
  const accounts = [{ accountNo: "12345678901", bankName: "State Bank of India" }];
  const hint = (fileName: string, subject = "", sender = "") => statementHint({ fileName, subject, sender }, accounts);
  it("tells a likely bank statement from other files before opening it", () => {
    assert.equal(hint("AcctStmt_XX8901_28122026.xls"), "strong");
    assert.equal(hint("OpTransactionHistory.xls", "Daily", "alerts@demobank.in <alerts@icicibank.com>"), "strong");
    assert.equal(hint("statement.pdf", "State Bank statement of account"), "strong");
    assert.equal(hint("Ledger statement.xlsx", "Statement of account", "a@supplier.in"), "maybe");
    assert.equal(hint("PO 123.pdf", "New order"), "no"); assert.equal(hint("bank statement.jpg"), "no");
  });
});

describe("linking credits with AI receipts", () => {
  const line = (over: any = {}) => ({ id: 1, bankAccountId: "a", firmId: "f", date: "2026-12-28", credit: 15000000, chequeNo: "", narration: "NEFT-SBIN526362123456-ABC FOODS", notReceiptId: "", ...over });
  const receipt = (over: any = {}) => ({ id: "r1", receiptNo: "", bankAccountId: "a", firmId: "f", companyName: "ABC Foods", date: "2026-12-27", reference: "SBIN526362123456", net: 15000000, status: "Pending", ...over });
  it("is sure only with the same account, UTR and amount", () => {
    assert.equal(fitOf(line(), receipt()), "sure");
    assert.equal(fitOf(line(), receipt({ bankAccountId: "" })), "likely"); assert.equal(fitOf(line(), receipt({ reference: "X" })), "likely");
    assert.equal(fitOf(line(), receipt({ reference: "", date: "2026-12-01" })), "possible");
    for (const over of [{ bankAccountId: "b" }, { net: 15000001 }, { bankAccountId: "", firmId: "g" }, { date: "2026-08-01" }]) assert.equal(fitOf(line(), receipt(over)), null);
    assert.equal(fitOf(line({ chequeNo: "000123", narration: "CLG" }), receipt({ reference: "123" })), "likely");
    assert.equal(fitOf(line({ chequeNo: "4321", narration: "CLG" }), receipt({ reference: "004321" })), "sure");
  });
  it("never links when two fit, or again after a person unlinked it", () => {
    assert.equal(sureLinks([line()], [receipt()]).length, 1);
    assert.equal(sureLinks([line()], [receipt(), receipt({ id: "r2" })]).length, 0); assert.equal(sureLinks([line(), line({ id: 2 })], [receipt()]).length, 0);
    assert.equal(sureLinks([line({ notReceiptId: "r1" })], [receipt()]).length, 0);
  });
});
