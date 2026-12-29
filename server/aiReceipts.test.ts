import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

process.env.MAIL_TASKS = "on";
process.env.MAIL_AI = "on";
const receipts = await import("./aiReceipts.js");

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.function("LEFT", (text: any, size: any) => String(text ?? "").slice(0, Number(size)));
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
    CREATE TABLE task_remarks (id TEXT PRIMARY KEY, taskId TEXT, userId TEXT, userName TEXT, kind TEXT, remark TEXT, createdAt TEXT);
    CREATE TABLE task_tags (id TEXT PRIMARY KEY, name TEXT, otherNames TEXT);
    CREATE TABLE task_tag_links (taskId TEXT, tagId TEXT);
    CREATE TABLE task_mails (mailId TEXT PRIMARY KEY, taskId TEXT);
    CREATE TABLE mail_messages (id TEXT PRIMARY KEY, sender TEXT, subject TEXT, bodyText TEXT, receivedAt TEXT, uniqueKey TEXT, primaryMailbox TEXT);
    CREATE TABLE mail_attachments (id TEXT PRIMARY KEY, mailId TEXT, filename TEXT, mimeType TEXT, localPath TEXT);
    CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT, gstNo TEXT, orderFirmId TEXT, active TEXT, address TEXT);
    CREATE TABLE firms (id TEXT PRIMARY KEY, firmName TEXT);
    CREATE TABLE invoices (id TEXT PRIMARY KEY, companyId TEXT, firmId TEXT, tallyInvNo TEXT, tallyInvDate TEXT, date TEXT, totalAfterGst REAL);
    INSERT INTO firms VALUES ('f2', 'Laxmi Narayan Corrugated Boards LLP (Unit-II)'), ('fk', 'Laxmi Narayan Kraft Industries');
    INSERT INTO companies VALUES ('c1', 'Joyshree Assam Industries', '', '', 'Yes', ''), ('c2', 'Other Party Ltd', '', '', 'Yes', '');
    INSERT INTO invoices VALUES ('i1', 'c1', 'f2', 'LNCB2/26-27/2113', '2026-11-20', '2026-11-20', 59000),
      ('i2', 'c1', 'f2', 'LNCB2/26-27/2114', '2026-11-22', '2026-11-22', 41300),
      ('i3', 'c2', 'f2', 'LNCB2/26-27/2115', '2026-11-22', '2026-11-22', 1000);
    INSERT INTO task_tags VALUES ('tg', 'Customer Payment Received', '["Payment Advice"]');
    INSERT INTO task_tag_links VALUES ('t1', 'tg');
    INSERT INTO task_mails VALUES ('m1', 't1');
    INSERT INTO mail_messages VALUES ('m1', 'Accounts <acc@joyshree.example>', 'Payment advice', 'Please find the payment advice attached.', '2026-12-04T10:00:00Z', 'k1', 'misdesk');
  `);
  return { db: { query }, sqlite };
}

describe("AI receipts", () => {
  it("matches invoices only by the Tally Invoice No., loosely and within the customer", () => {
    const invoices: any[] = [
      { id: "a", tallyInvNo: "LNCB2/26-27/2113", tallyInvDate: "2026-11-20", date: "", firmId: "f", companyId: "c", total: 0 },
      { id: "b", tallyInvNo: "LNCB2/25-26/2113", tallyInvDate: "2025-06-01", date: "", firmId: "f", companyId: "c", total: 0 },
      { id: "c", tallyInvNo: "LNKI/26-27/0398", tallyInvDate: "2026-12-01", date: "", firmId: "k", companyId: "c", total: 0 },
    ];
    assert.equal(receipts.matchInvoice("LNCB-2/26-27/2113", invoices, "2026-12-04").invoice?.id, "a");
    assert.equal(receipts.matchInvoice("lncb2 2627 2113", invoices, "2026-12-04").invoice?.id, "a");
    // Number alone: the one within a year before the payment.
    assert.equal(receipts.matchInvoice("2113", invoices, "2026-12-04").invoice?.id, "a");
    assert.equal(receipts.matchInvoice("398", invoices, "2026-12-04").invoice?.id, "c");
    assert.equal(receipts.matchInvoice("9999", invoices, "2026-12-04").status, "Not found");
    assert.equal(receipts.matchInvoice("2113", invoices, "2026-05-01").invoice?.id, "b");
    assert.equal(receipts.matchInvoice("2113", [...invoices, { ...invoices[0], id: "d", tallyInvNo: "LNKI/26-27/2113" }], "2026-12-04").status, "Check invoice");
  });

  it("reads a payment advice and keeps it waiting for the bank, once", async () => {
    receipts.resetAiReceiptSchemaForTests();
    const { db, sqlite } = makeDb();
    const reply = JSON.stringify({ payments: [{ payerName: "Joyshree Assam Industries", payeeName: "Laxmi Narayan Corrugated Boards LLP Unit II", payeeAccountNo: "XXXXXXX4567", payeeBank: "SBI", paymentDate: "2026-12-03", mode: "neft", reference: "UTIBR52026120300123", documentNo: "1500012345", gross: 100300, tds: 100.3, otherDeductions: 0, net: 100199.7,
      lines: [{ invoiceNo: "2113", invoiceDate: "", amount: 59000, tds: 59, deductions: 0, net: 58941 }, { invoiceNo: "LNCB2/26-27/2114", amount: 41300, tds: 41.3, deductions: 0, net: 41258.7 }, { invoiceNo: "2115", amount: 1, net: 1 }] }] });
    const generate = async () => reply;
    const bank = await import("./bankMaster.js");
    await bank.ensureBankSchema(db);
    sqlite.exec("INSERT INTO bank_accounts (id, firmId, firmName, bankName, ifsc, accountNo, tallyLedger, active) VALUES ('b1', 'f2', 'Unit-II', 'State Bank of India', 'SBIN0001234', '38881234567', 'SBI CA 4567', 'Yes'), ('b2', 'f2', 'Unit-II', 'HDFC Bank', 'HDFC0000123', '50200012345', 'HDFC CA', 'Yes')");
    assert.equal(await receipts.processReceiptQueue(db, generate, async () => [], () => false), "ok");
    assert.equal((sqlite.prepare("SELECT bankAccountId FROM receipts").get() as any).bankAccountId, "b1");
    const rows = sqlite.prepare("SELECT * FROM receipts").all() as any[];
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].status, rows[0].companyId, rows[0].firmId, rows[0].mode, rows[0].netAmount, rows[0].source, rows[0].taskId], ["Pending", "c1", "f2", "NEFT", 100199.7, "Email", "t1"]);
    const lines = sqlite.prepare("SELECT invoiceText, tallyInvNo, matchStatus FROM receipt_lines ORDER BY lineNo").all() as any[];
    // 2115 is another customer's invoice: not matched here.
    assert.deepEqual(lines.map((line) => [line.tallyInvNo, line.matchStatus]), [["LNCB2/26-27/2113", "Matched"], ["LNCB2/26-27/2114", "Matched"], [null, "Not found"]]);
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 't1'").all() as any[]).some((row) => /waits for the money in the bank statement/.test(row.remark)));
    // The same payment again (forward, re-read): not added twice.
    sqlite.exec("INSERT INTO task_mails VALUES ('m2', 't1'); INSERT INTO mail_messages VALUES ('m2', 'x', 'Fwd: Payment advice', 'fwd', '2026-12-05T10:00:00Z', 'k2', 'misdesk');");
    await receipts.processReceiptQueue(db, generate, async () => [], () => false);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM receipts").get() as any).n, 1);
    assert.ok((sqlite.prepare("SELECT remark FROM task_remarks WHERE taskId = 't1'").all() as any[]).some((row) => /already in the receipts/.test(row.remark)));
  });

  it("checks a bank account and masks its number", async () => {
    const bank = await import("./bankMaster.js");
    assert.equal(bank.maskAccountNo("38881234567"), "XXXX4567");
    const others: any[] = [{ id: "b1", accountNo: "38881234567", ifsc: "SBIN0001234", statementFolder: "SBI-LNCB2" }];
    assert.match(bank.checkAccount({ firmId: "f", bankName: "SBI", accountNo: "38881234567", ifsc: "SBIN0001234" }, others) || "", /already/);
    assert.match(bank.checkAccount({ firmId: "f", bankName: "SBI", accountNo: "123", ifsc: "" }, others) || "", /6 to 20 digits/);
    assert.match(bank.checkAccount({ firmId: "f", bankName: "SBI", accountNo: "1234567", ifsc: "SBI1234" }, others) || "", /IFSC/);
    assert.match(bank.checkAccount({ firmId: "f", bankName: "Axis", accountNo: "1234567", statementFolder: "sbi-lncb2" }, others) || "", /statement folder/);
    assert.equal(bank.checkAccount({ firmId: "f", bankName: "Axis", accountNo: "1234567", ifsc: "UTIB0000123" }, others), null);
    const list: any[] = [
      { id: "s", firmId: "f", firmName: "U2", bankName: "State Bank of India", ifsc: "SBIN0001234", accountNo: "38881234567", active: "Yes" },
      { id: "h", firmId: "f", firmName: "U2", bankName: "HDFC Bank", ifsc: "HDFC0000123", accountNo: "50200014567", active: "Yes" },
      { id: "k", firmId: "g", firmName: "KI", bankName: "Axis Bank", ifsc: "UTIB0000123", accountNo: "91702000999", active: "Yes" },
    ];
    // Full number, masked with the bank name, masked and fitting two, not shown at all.
    assert.equal(bank.accountFromAdvice(list, { accountNo: "91702000999" }).account?.id, "k");
    assert.equal(bank.accountFromAdvice(list, { accountNo: "XXXX4567", bankName: "HDFC" }).account?.id, "h");
    assert.equal(bank.accountFromAdvice(list, { accountNo: "XXXX4567" }).account, null);
    assert.match(bank.accountFromAdvice(list, { accountNo: "XXXX4567" }).note, /fits 2/);
    assert.equal(bank.accountFromAdvice(list, {}).account, null);
    assert.match(bank.accountFromAdvice(list, { accountNo: "38881234567", ifsc: "SBIN0009999" }).note, /IFSC/);
  });

  it("keeps only payments received, as numbers", () => {
    const list = receipts.parsePayments('```json\n{"payments":[{"payerName":"A","mode":"cheque no 123","net":"1,25,000.50","lines":[{"invoiceNo":"2113","net":"1,25,000.50"}]},{"payerName":"B","net":0,"lines":[]}]}\n```');
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].mode, list[0].net, list[0].lines[0].net], ["Cheque", 125000.5, 125000.5]);
  });
});

describe("AI receipts: customer from our Tally Invoice No. (12-Dec-2026)", () => {
  it("takes the one customer whose invoices the advice names, never by the bare number", () => {
    const invoices = [
      { id: "1", companyId: "itc", firmId: "lnki", tallyInvNo: "LNKI/26-27/0387", tallyInvDate: "2026-11-20", date: "2026-11-20", total: 1 },
      { id: "2", companyId: "other", firmId: "u2", tallyInvNo: "LNCB2/26-27/0387", tallyInvDate: "2026-11-20", date: "2026-11-20", total: 1 },
    ];
    assert.equal(receipts.customerFromInvoices(["LNKI/26-27/0387"], invoices)?.companyId, "itc");
    assert.equal(receipts.customerFromInvoices(["387"], invoices), null);
    assert.equal(receipts.customerFromInvoices(["LNKI/26-27/0387", "LNCB2/26-27/0387"], invoices), null);
  });
});

describe("AI receipts: deductions on their invoice, and the narration (15-Dec-2026)", () => {
  it("folds a minus line into its invoice with the reason", () => {
    const lines = receipts.foldDeductions([
      { invoiceNo: "LNKI/26-27/0342", amount: 974229, tds: 0, deductions: 0, net: 974229, note: "" },
      { invoiceNo: "LNKI/26-27/0342", amount: -4622.74, tds: 0, deductions: 0, net: -4622.74, note: "", deductionReason: "Debit note DN/118 shortage" },
    ] as any);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].deductions, 4622.74);
    assert.equal(lines[0].net, 969606.26);
    assert.match(String(lines[0].deductionReason), /DN\/118/);
    const narration = receipts.buildNarration({ companyName: "DABUR INDIA LIMITED", mode: "NEFT", reference: "UTR1" }, [{ invoiceText: "LNKI/26-27/0342", deductions: 4622.74, deductionReason: "Debit note DN/118 shortage" }]);
    assert.match(narration, /Received from DABUR INDIA LIMITED via NEFT UTR UTR1, against Inv LNKI\/26-27\/0342, less ₹4,622.74 \(Debit note DN\/118 shortage\)/);
  });
});
