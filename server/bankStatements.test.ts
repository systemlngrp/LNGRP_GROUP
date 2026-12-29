import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import { accountInText, creditsOf, findMapping, gridsOfFile, linesOfAi, linesOfGrid, readAmount, readDate, typeOf } from "./bankStatementParse.js";
import { onAccountOf } from "./aiReceipts.js";
import { canApproveOnBank, canSeeBankReceipts, fitOf, sureLinks } from "./bankReceipts.js";
import { canUseBankStatements, newLines, senderAddress, statementHint } from "./bankStatements.js";

const TODAY = "2026-12-28";
const xl: any = (XLSX as any).default || XLSX;
const read = async (data: Buffer | string) => {
  const [grid] = await gridsOfFile(Buffer.from(data as any));
  const mapping = findMapping(grid);
  assert.ok(mapping, "columns found");
  return creditsOf(linesOfGrid(grid, mapping!), TODAY);
};

describe("bank statement files", () => {
  it("takes only the money received, day first, commas in amounts", async () => {
    const p = await read(`Account Number,00000012345678\n\nDate,Narration,Ref / Cheque No.,Debit,Credit,Balance\n05/12/2026,NEFT from ABC Foods,UTR0001,,"1,50,000.00","6,50,000.00"\n05/12/2026,"Cheque paid, XYZ",000123,"80,000.00",,"5,70,000.00"\n06/12/2026,Bank charges,-,118.00,,"5,69,882.00"\n`);
    assert.deepEqual([p.fromDate, p.toDate, p.totalCredit], ["2026-12-05", "2026-12-06", 15000000]);
    assert.deepEqual(p.lines.map((line) => [line.type, line.chequeNo, line.credit]), [["NEFT", "UTR0001", 15000000]]);
  });
  it("does not need a balance or debit column, and does not check balances", async () => {
    assert.equal((await read(`Date,Narration,Credit\n06/12/2026,A,100\n`)).lines[0].balance, null);
    assert.equal((await read(`Date,Particulars,Debit,Credit,Balance\n06/12/2026,A,,100,900\n06/12/2026,B,,100,\n`)).lines.length, 2);
  });
  it("reads real Excel dates, a star row, wrapped narration and a summary", async () => {
    const sheet = xl.utils.aoa_to_sheet([["Statement of account"], [], ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"], ["********", "****", "****", "****", "****", "****", "****"],
      [{ t: "n", v: 46362, z: "dd/mm/yyyy" }, "UPI-SOME", "1", "06/12/26", "", 100.1, 899.9], ["", "SECOND PART", "", "", "", "", ""], ["07/12/26", "INT PD", "", "07/12/26", "", 0.2, 900.1], [], ["STATEMENT SUMMARY :-"], ["Opening Balance", "", "Dr Count", "Cr Count", "Debits", "Credits", "Closing Bal"], ["1,000.00", "", "1", "1", "100.10", "0.20", "900.10"]]);
    const book = xl.utils.book_new(); xl.utils.book_append_sheet(book, sheet, "S");
    const p = await read(xl.write(book, { type: "buffer", bookType: "xlsx" }));
    assert.equal(p.lines.length, 2); assert.equal(p.lines[0].date, "2026-12-06"); assert.equal(p.lines[0].narration, "UPI-SOME SECOND PART");
  });
  it("one amount column: never takes a payment for a receipt", async () => {
    const p = await read(`Txn Date,Description,Amount,Dr / Cr,Balance,Dr / Cr\n07-Dec-2026,B,50,CR,150,CR\n06-Dec-2026,A,100,DR,100,CR\n05-Dec-2026,C,70,CR,200,CR\n`);
    assert.deepEqual(p.lines.map((line) => line.narration), ["C", "B"]);
    assert.deepEqual((await read(`Date,Description,Amount\n06/12/2026,A,-100\n06/12/2026,B,50\n`)).lines.map((line) => line.narration), ["B"]);
    await assert.rejects(read(`Date,Description,Amount\n06/12/2026,A,100\n06/12/2026,B,50\n`), /Dr or Cr/);
  });
  it("refuses an unreadable date or amount, and a future date", async () => {
    const head = "Date,Particulars,Debit,Credit,Balance\n";
    await assert.rejects(read(`${head}06/xx/2026,B,,100,800\n07/12/2026,C,,100,700\n`), /could not be read/);
    await assert.rejects(read(`${head}06/12/2026,A,,100,900\n06/xx/2026,B,,100,800\n`), /could not be read/);
    await assert.rejects(read(`${head}06/12/2026,A,,1OO,900\n07/12/2026,B,,10,890\n`), /not an amount/);
    await assert.rejects(read(`${head}30/12/2026,A,,100,900\n`), /future date/); await assert.rejects(read(head), /No transactions/);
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

describe("saving only new receipts", () => {
  const line = (narration: string, balance: number | null = null, credit = 100, date = "2026-12-06") => ({ date, valueDate: "", narration, chequeNo: "", debit: 0, credit, balance, type: "" });
  it("skips what is saved and keeps two real receipts of the same amount", () => {
    const [x, y] = [line("NEFT SBIN526362123456 ABC"), line("NEFT HDFC526362999999 XYZ")];
    assert.deepEqual(newLines([x, y], [x]), [false, true]); assert.deepEqual(newLines([y], [x]), [true]);
    assert.deepEqual(newLines([x, x], [x]), [false, true]); assert.deepEqual(newLines([x], []), [true]);
    assert.deepEqual(newLines([line("NEFT/SBIN526362123456")], [x]), [false], "same UTR, printed differently in the PDF");
  });
  it("uses the printed balance when both have it", () => {
    assert.deepEqual(newLines([line("CASH", 500)], [line("CASH", 400)]), [true]); assert.deepEqual(newLines([line("other text", 500)], [line("CASH", -500)]), [false]);
  });
  it("knows a sender by the address", () => assert.equal(senderAddress('"Bank a@b.c" <Alerts@Bank.in>'), "alerts@bank.in"));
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

describe("linking bank lines with payment advices", () => {
  const line = (over: any = {}) => ({ id: 1, bankAccountId: "a", firmId: "f", date: "2026-12-28", credit: 15000000, chequeNo: "", narration: "NEFT-SBIN526362123456-ABC FOODS", ...over });
  const receipt = (over: any = {}) => ({ id: "r1", bankAccountId: "a", firmId: "f", companyId: "c", date: "2026-12-27", reference: "SBIN526362123456", net: 15000000, ...over });
  const links = (lines: any[], receipts: any[], off = new Set<string>()) => sureLinks(lines, receipts, off).map((link) => [link.lineId, ...link.receiptIds]);
  it("by itself only with the same account, UTR and amount", () => {
    assert.deepEqual(links([line()], [receipt()]), [[1, "r1"]]);
    for (const over of [{ bankAccountId: "" }, { bankAccountId: "b" }, { reference: "X" }, { net: 1 }, { date: "2026-08-01" }]) assert.deepEqual(links([line()], [receipt(over)]), []);
    assert.deepEqual(links([line({ chequeNo: "4321", narration: "CLG" })], [receipt({ reference: "004321" })]), [[1, "r1"]]);
  });
  it("several advices of one transfer, only when all of them add up exactly", () => {
    const two = [receipt({ net: 10000000 }), receipt({ id: "r2", net: 5000000 })];
    assert.deepEqual(links([line()], two), [[1, "r1", "r2"]]);
    assert.deepEqual(links([line()], [...two, receipt({ id: "r3", net: 100 })]), []); assert.deepEqual(links([line()], [two[0]]), []);
  });
  it("never when in doubt, or again after a person unlinked it", () => {
    assert.deepEqual(links([line()], [receipt(), receipt({ id: "r2" })]), []); assert.deepEqual(links([line(), line({ id: 2 })], [receipt()]), []);
    assert.deepEqual(links([line()], [receipt()], new Set(["1|r1"])), []);
  });
  it("suggests by UTR, or by amount and date; never more than is open", () => {
    assert.equal(fitOf(line(), receipt({ bankAccountId: "" })), "likely"); assert.equal(fitOf(line(), receipt({ reference: "" })), "likely");
    assert.equal(fitOf(line(), receipt({ reference: "", net: 5 })), "possible"); assert.equal(fitOf(line(), receipt({ net: 15000001 })), null);
    assert.equal(fitOf(line(), receipt(), 100), null); assert.equal(fitOf(line(), receipt({ bankAccountId: "", firmId: "g" })), null);
  });
  it("counts what is not set against an invoice as On Account", () => {
    assert.equal(onAccountOf(100, []), 100); assert.equal(onAccountOf(90, [{ invoiceId: "i", net: 100 }, { invoiceId: "", net: -10 }]), 0);
    assert.equal(onAccountOf(100, [{ invoiceId: "i", net: 60 }, { invoiceId: null, net: 40 }]), 40);
  });
  it("who may approve and who may only see", () => {
    const user = (menu: string) => ({ id: "1", role: "Employee", menuAccess: [menu] });
    assert.deepEqual([canApproveOnBank(user("/receipts/pending-approval")), canApproveOnBank(user("/receipts/pending-tally")), canSeeBankReceipts(user("/receipts/pending-tally")), canSeeBankReceipts(user("/receipts/bank-statements"))], [true, false, true, false]);
  });
});
