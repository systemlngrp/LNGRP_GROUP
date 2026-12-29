/**
 * AI Receipts Register (owner, 11-Dec-2026).
 *
 * Money we RECEIVE from customers. A mail or WhatsApp tagged "Customer Payment Received" is read
 * by the AI (mail text and its PDF / Excel files): payer, date, mode, UTR / cheque no., gross,
 * TDS, other deductions, net and the invoices it settles. The receipt is kept ready until the money
 * shows in the bank statement; it is approved only there, on the bank line (owner, 29-Dec-2026,
 * bankReceipts.ts), where the accountant corrects it (a remark for every correction) and it gets the
 * firm's Receipt No. What is not set against an invoice is On Account and can be set against invoices
 * later. Approved lines wait in Pending Tally Posting until the Tally script on the office PC posts
 * them and reports back (voucher no. / ID, or the error).
 *
 * Invoices are matched ONLY by the Tally Invoice No. of the customer's invoices (owner): spaces,
 * dashes, slashes and the year part do not matter; a line that fits no invoice, or more than one,
 * is marked for the accountant. A receipt with the same UTR and net amount, or the same customer,
 * net amount and date, is not added twice; one transfer can carry several advices (same UTR,
 * different amounts).
 */
import crypto from "node:crypto";
import type express from "express";
import { AI_RECEIPTS_ENABLED, AI_RECEIPTS_FROM } from "./config.js";
import { gstSiblings, loadCompanies, matchCompany, normalizeParty, type CompanyRow } from "./aiOrders.js";
import { linkedAmount, linkSure, loadCreditNotes, notesJson, notesProblem, pendingAmount, readNotes, type LineNotes } from "./creditNotes.js";
import { accountFromAdvice, loadBankAccounts, loadTdsLedgers, maskAccountNo } from "./bankMaster.js";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };
type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
type Generate = (parts: Part[]) => Promise<string>;
type FileReader = (files: any[]) => Promise<Part[]>;
type User = { id: string; name?: string; email?: string | null; role?: string; status?: string; menuAccess?: string[] };

const LOG = "[AI_RECEIPTS]";
const MAX_ATTEMPTS = 3;
const BODY_CHARS = 12_000;
export const RECEIPT_TAG = "customer payment received";
export const RECEIPT_MENUS = ["/receipts/pending-approval", "/receipts/not-received", "/receipts/credit-note-pending", "/receipts/register", "/receipts/pending-tally", "/receipts/bank-master"];
export const MODES = ["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash", "Other"];

const nowIso = () => new Date().toISOString();
const num = (value: unknown) => { const n = Number(String(value ?? "").replace(/[,₹\s]/g, "")); return Number.isFinite(n) ? n : 0; };
const money = (value: number) => Math.round(value * 100) / 100;
const clean = (value: unknown, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const toDate = (value: unknown) => { const text = clean(value, 20); return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ""; };
const rupees = (value: number) => `₹${money(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const looseRef = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export type Deps = {
  /** Next document number in a firm's series (e.g. LNCB2/RCPT/26-27/00001). */
  newReceiptNo: (firmId: string, date: string) => Promise<string>;
};
let deps: Deps | null = null;
export function setAiReceiptDeps(value: Deps | null) { deps = value; }

// ---------- schema ----------

let schemaReady = false;
export function resetAiReceiptSchemaForTests() { schemaReady = false; }
export async function ensureReceiptSchema(db: Db) {
  if (schemaReady) return;
  await db.query(`CREATE TABLE IF NOT EXISTS \`receipts\` (
    \`id\` VARCHAR(36) NOT NULL PRIMARY KEY,
    \`receiptNo\` VARCHAR(60) NULL,
    \`firmId\` VARCHAR(64) NULL, \`firmName\` VARCHAR(255) NULL,
    \`companyId\` VARCHAR(64) NULL, \`companyName\` VARCHAR(255) NULL, \`payerText\` VARCHAR(255) NULL,
    \`receiptDate\` VARCHAR(10) NULL, \`mode\` VARCHAR(20) NULL, \`reference\` VARCHAR(100) NULL, \`documentNo\` VARCHAR(100) NULL,
    \`grossAmount\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`tdsAmount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
    \`otherDeductions\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`netAmount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
    \`source\` VARCHAR(20) NULL, \`taskId\` VARCHAR(36) NULL, \`mailId\` VARCHAR(36) NULL, \`aiNote\` TEXT NULL,
    \`status\` VARCHAR(20) NOT NULL DEFAULT 'Pending',
    \`createdBy\` VARCHAR(120) NULL, \`createdAt\` VARCHAR(40) NULL, \`updatedAt\` VARCHAR(40) NULL,
    \`approvedBy\` VARCHAR(120) NULL, \`approvedAt\` VARCHAR(40) NULL, \`remark\` TEXT NULL, \`corrections\` TEXT NULL,
    \`tallyStatus\` VARCHAR(20) NULL, \`tallyVoucherNo\` VARCHAR(100) NULL, \`tallyVoucherId\` VARCHAR(100) NULL,
    \`tallyVoucherDate\` VARCHAR(20) NULL, \`tallyPostedAt\` VARCHAR(40) NULL, \`tallyError\` TEXT NULL, \`tallyAttempts\` INT NOT NULL DEFAULT 0,
    KEY \`idx_receipts_status\` (\`status\`), KEY \`idx_receipts_company\` (\`companyId\`), KEY \`idx_receipts_tally\` (\`tallyStatus\`)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`receipt_lines\` (
    \`id\` VARCHAR(36) NOT NULL PRIMARY KEY,
    \`receiptId\` VARCHAR(36) NOT NULL, \`lineNo\` INT NOT NULL DEFAULT 0,
    \`invoiceText\` VARCHAR(120) NULL, \`tallyInvNo\` VARCHAR(120) NULL, \`invoiceId\` VARCHAR(64) NULL, \`invoiceDate\` VARCHAR(20) NULL,
    \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`tds\` DECIMAL(15,2) NOT NULL DEFAULT 0,
    \`deductions\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`net\` DECIMAL(15,2) NOT NULL DEFAULT 0,
    \`matchStatus\` VARCHAR(20) NULL, \`note\` VARCHAR(500) NULL,
    KEY \`idx_receipt_lines_receipt\` (\`receiptId\`)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`ai_receipt_jobs\` (
    \`id\` VARCHAR(36) NOT NULL PRIMARY KEY,
    \`mailId\` VARCHAR(36) NOT NULL, \`taskId\` VARCHAR(36) NOT NULL,
    \`status\` VARCHAR(20) NOT NULL DEFAULT 'Waiting', \`attempts\` INT NOT NULL DEFAULT 0, \`note\` TEXT NULL,
    \`createdAt\` VARCHAR(40) NULL, \`updatedAt\` VARCHAR(40) NULL,
    UNIQUE KEY \`uq_ai_receipt_jobs_mail\` (\`mailId\`)
  )`);
  // The bank account a payment went to (Bank Master, owner 11-Dec-2026).
  const addColumn = (sql: string) => db.query(sql).catch((error: any) => { if (error?.code !== "ER_DUP_FIELDNAME" && !/duplicate column/i.test(String(error?.message || ""))) throw error; });
  await addColumn("ALTER TABLE `receipts` ADD COLUMN `bankAccountId` VARCHAR(36) NULL");
  // The Tally narration (owner, 15-Dec-2026) and each deduction's reason as the payer gave it.
  await addColumn("ALTER TABLE `receipts` ADD COLUMN `narration` TEXT NULL");
  await addColumn("ALTER TABLE `receipt_lines` ADD COLUMN `deductionReason` VARCHAR(300) NULL");
  // Credit notes set against the deduction (owner, 29-Dec-2026), see creditNotes.ts.
  await addColumn("ALTER TABLE `receipt_lines` ADD COLUMN `creditNotes` TEXT NULL");
  schemaReady = true;
  await tidyPendingReceipts(db).catch((error) => console.warn("[receipts] tidy:", (error as Error).message));
}

// ---------- invoice matching (Tally Invoice No. only) ----------

export type InvoiceRow = { id: string; companyId: string; firmId: string; tallyInvNo: string; tallyInvDate: string; date: string; total: number };

/** A Tally invoice number compared loosely: letters and digits only, and the same without the year part. */
export function invoiceKeys(value: unknown) {
  const text = String(value ?? "").toUpperCase();
  const full = text.replace(/[^A-Z0-9]/g, "");
  // Year parts like 26-27, 2026-27, 2026-2027, 26/27.
  const noYear = text.replace(/\b(20)?\d{2}\s*[-/]\s*(20)?\d{2}\b/g, " ").replace(/[^A-Z0-9]/g, "");
  const tail = (text.match(/(\d+)\D*$/)?.[1] || "").replace(/^0+/, "");
  return { full, noYear, tail };
}

/**
 * The customer's invoice (by Tally Invoice No.) a payment line names: exact first, then without
 * the year part, then by its number alone. More than one candidate is never guessed: the latest
 * invoice dated on or before the payment wins only when the others are older than a year.
 */
export function matchInvoice(text: string, invoices: InvoiceRow[], receiptDate: string): { invoice?: InvoiceRow; status: "Matched" | "Check invoice" | "Not found"; note?: string } {
  const want = invoiceKeys(text);
  if (!want.full) return { status: "Not found", note: "No invoice number" };
  const withNo = invoices.filter((row) => row.tallyInvNo);
  const pick = (list: InvoiceRow[]) => {
    if (list.length === 1) return { invoice: list[0], status: "Matched" as const };
    if (list.length > 1) {
      // Same number in different years: the one within a year before the payment, if only one is.
      const day = receiptDate || nowIso().slice(0, 10);
      const yearAgo = new Date(new Date(`${day}T00:00:00Z`).getTime() - 370 * 86400000).toISOString().slice(0, 10);
      const recent = list.filter((row) => { const d = (row.tallyInvDate || row.date || "").slice(0, 10); return d && d <= day && d >= yearAgo; });
      if (recent.length === 1) return { invoice: recent[0], status: "Matched" as const };
      return { status: "Check invoice" as const, note: `Fits ${list.length} invoices: ${list.slice(0, 4).map((row) => row.tallyInvNo).join(", ")}` };
    }
    return null;
  };
  return pick(withNo.filter((row) => invoiceKeys(row.tallyInvNo).full === want.full))
    || pick(withNo.filter((row) => want.noYear && invoiceKeys(row.tallyInvNo).noYear === want.noYear))
    || pick(withNo.filter((row) => want.tail && invoiceKeys(row.tallyInvNo).tail === want.tail))
    || { status: "Not found", note: "No invoice of this customer has this Tally Invoice No." };
}

async function loadInvoices(db: Db, companyIds: string[]): Promise<InvoiceRow[]> {
  if (!companyIds.length) return [];
  const [rows] = await db.query("SELECT `id`, `companyId`, `firmId`, `tallyInvNo`, `tallyInvDate`, `date`, `totalAfterGst` FROM `invoices` WHERE `companyId` IN (?) AND COALESCE(`tallyInvNo`, '') <> ''", [companyIds]);
  return (rows as any[]).map((row) => ({ id: String(row.id), companyId: String(row.companyId || ""), firmId: String(row.firmId || ""), tallyInvNo: String(row.tallyInvNo || ""), tallyInvDate: String(row.tallyInvDate || "").slice(0, 10), date: String(row.date || "").slice(0, 10), total: num(row.totalAfterGst) }));
}

// ---------- AI: reading the payment advice ----------

export type ExtractedLine = { invoiceNo: string; invoiceDate: string; amount: number; tds: number; deductions: number; net: number; note: string; creditNotes?: LineNotes; deductionReason?: string };
export type ExtractedPayment = { payerName: string; payerGstin: string; payeeName: string; payeeAccountNo: string; payeeIfsc: string; payeeBank: string; paymentDate: string; mode: string; reference: string; documentNo: string; gross: number; tds: number; otherDeductions: number; net: number; lines: ExtractedLine[] };

export function buildReceiptPrompt(mail: { sender: string; subject: string; bodyText: string; receivedAt: string }, fileNames: string[]) {
  return `You read payment advices for Laxmi Narayan Group (Laxmi Narayan Corrugated Boards LLP Unit-I and Unit-II, Laxmi Narayan Kraft Industries "LNKI", Laxmi Narayan Packaging Industries), manufacturers of corrugated boxes in Assam, India.
Find every payment that a CUSTOMER has made TO Laxmi Narayan Group in this message (payment advice, remittance advice, "payment released", UTR details). Read the attached files carefully (PDF, Excel, images): the details are often only there.
A payment made BY Laxmi Narayan Group to a supplier, a demand to pay, an invoice, a ledger statement or a reminder is NOT a payment received: leave it out.

For each payment received give:
- "payerName": the customer who paid, as written; "payerGstin": their GSTIN if shown, else "".
- "payeeName": our company / unit it was paid to, as written ("" if not shown).
- "payeeAccountNo": OUR bank account number the money was credited to, exactly as written, including any masking like XXXX1234 ("" if not shown). Never the customer's own account.
- "payeeIfsc": the IFSC of that account of ours ("" if not shown); "payeeBank": the name of our bank as written ("" if not shown).
- "paymentDate": YYYY-MM-DD (value date or payment date).
- "mode": one of NEFT, RTGS, IMPS, UPI, Cheque, Cash, Other.
- "reference": the UTR / bank reference / cheque number exactly as written ("" if none).
- "documentNo": the customer's own payment or clearing document number ("" if none).
- "gross": total of the invoices settled before deductions; "tds": TDS deducted; "otherDeductions": all other deductions (debit notes, rejection, shortage, penalty, discount, advance adjusted); "net": the amount actually paid. Numbers only; 0 when not shown.
- "lines": one per invoice of ours in the advice: "invoiceNo" exactly as written, "invoiceDate" YYYY-MM-DD or "", "amount" (invoice amount), "tds", "deductions" (all other deductions against that invoice, as a POSITIVE number), "net" (paid against it), "deductionReason" (why it was deducted, as the payer wrote it, e.g. "Debit note DN/118 - shortage 120 boxes", "rate difference", "GST TDS 2%"; "" when no reason is given), "note" or "".
  "creditNotes": the credit note or debit note numbers that explain that line's deduction, each with "no" exactly as written and its "amount" as a POSITIVE number; [] when the advice names none. The note's amount is part of "deductions" too.
  A debit note, shortage, rejection or other deduction listed against one of our invoices goes into THAT invoice's "deductions" and "deductionReason"; never a separate line with a minus amount.
Never guess a number that is not written.
When there is no payment received, return "payments": [].

Reply with JSON only:
{"payments":[{"payerName":"","payerGstin":"","payeeName":"","payeeAccountNo":"","payeeIfsc":"","payeeBank":"","paymentDate":"","mode":"NEFT","reference":"","documentNo":"","gross":0,"tds":0,"otherDeductions":0,"net":0,"lines":[{"invoiceNo":"","invoiceDate":"","amount":0,"tds":0,"deductions":0,"net":0,"deductionReason":"","creditNotes":[{"no":"","amount":0}],"note":""}]}]}

Attached files: ${fileNames.length ? fileNames.join(", ") : "none"}

MESSAGE START
From: ${mail.sender}
Subject: ${mail.subject}
Received: ${mail.receivedAt}

${String(mail.bodyText || "").slice(0, BODY_CHARS)}
MESSAGE END`;
}

function extractJson(textValue: string) {
  const trimmed = String(textValue || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() || trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  return start === -1 || end <= start ? candidate : candidate.slice(start, end + 1);
}

const modeOf = (value: unknown) => {
  const text = String(value || "").toUpperCase();
  return MODES.find((mode) => text.includes(mode.toUpperCase())) || (/CHQ|CHEQUE|CHECK/.test(text) ? "Cheque" : text ? "Other" : "");
};

/** The AI's reading is untrusted text: keep only the expected fields. */
export function parsePayments(textValue: string): ExtractedPayment[] {
  const data = JSON.parse(extractJson(textValue));
  const list = Array.isArray(data?.payments) ? data.payments : [];
  return list.slice(0, 10).map((entry: any) => ({
    payerName: clean(entry?.payerName, 200), payerGstin: clean(entry?.payerGstin, 20).toUpperCase(), payeeName: clean(entry?.payeeName, 200),
    payeeAccountNo: clean(entry?.payeeAccountNo, 40), payeeIfsc: clean(entry?.payeeIfsc, 20).toUpperCase(), payeeBank: clean(entry?.payeeBank, 120),
    paymentDate: toDate(entry?.paymentDate), mode: modeOf(entry?.mode), reference: clean(entry?.reference, 100), documentNo: clean(entry?.documentNo, 100),
    gross: money(num(entry?.gross)), tds: money(num(entry?.tds)), otherDeductions: money(num(entry?.otherDeductions)), net: money(num(entry?.net)),
    lines: (Array.isArray(entry?.lines) ? entry.lines : []).slice(0, 200).map((line: any) => ({
      invoiceNo: clean(line?.invoiceNo, 100), invoiceDate: toDate(line?.invoiceDate), amount: money(num(line?.amount)), tds: money(num(line?.tds)),
      deductions: money(num(line?.deductions)), net: money(num(line?.net)), note: clean(line?.note, 200), deductionReason: clean(line?.deductionReason, 300),
      creditNotes: readNotes({ items: (Array.isArray(line?.creditNotes) ? line.creditNotes : []).map((item: any) => ({ written: item?.no, amount: num(item?.amount) || (line.creditNotes.length === 1 ? num(line?.deductions) : 0) })) }),
    })).filter((line: ExtractedLine) => line.invoiceNo || line.net || line.amount),
  })).map((entry: ExtractedPayment) => ({ ...entry, lines: foldDeductions(entry.lines) })).filter((entry: ExtractedPayment) => entry.net > 0 || entry.lines.length);
}

/**
 * Deductions belong to their invoice (owner, 15-Dec-2026): a minus or zero-amount line (a debit note,
 * shortage, rate difference) is folded into the line of the same invoice as a positive deduction,
 * with its reason. A deduction that names no invoice of the advice stays as its own line, its
 * deduction positive.
 */
export function foldDeductions<T extends { amount: number; tds: number; deductions: number; net: number; note?: string; deductionReason?: string }>(lines: Array<T & { invoiceNo?: string; invoiceText?: string }>): Array<T & { invoiceNo?: string; invoiceText?: string }> {
  const keyOf = (line: any) => invoiceKeys(String(line.invoiceNo ?? line.invoiceText ?? ""));
  const out = lines.map((line) => ({ ...line }));
  const isDeduction = (line: any) => num(line.amount) <= 0 && (num(line.net) < 0 || num(line.amount) < 0 || num(line.deductions) > 0);
  const kept: typeof out = [];
  for (const line of out) {
    if (!isDeduction(line)) { kept.push(line); continue; }
    const amountOff = money(Math.max(Math.abs(num(line.amount)), Math.abs(num(line.net)), Math.abs(num(line.deductions))));
    const reason = [line.deductionReason, line.note].map((text) => String(text || "").trim()).filter(Boolean).join("; ");
    const key = keyOf(line);
    const home = key.full ? out.find((other) => other !== line && !isDeduction(other) && (keyOf(other).full === key.full || (key.noYear && keyOf(other).noYear === key.noYear))) : undefined;
    if (home) {
      home.deductions = money(num(home.deductions) + amountOff);
      home.net = money(num(home.amount) - num(home.tds) - num(home.deductions));
      const notes = readNotes((line as any).creditNotes);
      if (notes.items.length) { const own = readNotes((home as any).creditNotes); (home as any).creditNotes = { items: [...own.items, ...notes.items], none: own.none }; }
      home.deductionReason = [home.deductionReason, reason].map((text) => String(text || "").trim()).filter(Boolean).join("; ");
    } else {
      kept.push({ ...line, amount: 0, deductions: amountOff, net: money(-amountOff), deductionReason: reason });
    }
  }
  return kept;
}

/** The receipt voucher's narration for Tally (owner, 15-Dec-2026). */
export function buildNarration(receipt: { companyName?: string; payerText?: string; mode?: string; reference?: string; documentNo?: string }, lines: Array<{ invoiceText?: string; tallyInvNo?: string; deductions?: number; deductionReason?: string; tds?: number; creditNotes?: unknown }>): string {
  const who = receipt.companyName || receipt.payerText || "customer";
  const via = [receipt.mode ? `via ${receipt.mode}` : "", receipt.reference ? `UTR ${receipt.reference}` : ""].filter(Boolean).join(" ");
  const invoices = [...new Set(lines.map((line) => line.tallyInvNo || line.invoiceText || "").filter(Boolean))];
  const tds = lines.reduce((sum, line) => sum + num(line.tds), 0);
  const inr = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  // The credit note no. always stands in the narration (owner, 29-Dec-2026), also one not found in Tally yet.
  const cuts = lines.filter((line) => num(line.deductions) > 0).flatMap((line) => {
    const { items } = readNotes(line.creditNotes);
    const rest = money(num(line.deductions) - linkedAmount({ items, none: false }));
    const written = items.filter((item) => !item.key).map((item) => item.written).filter((no) => !looseRef(line.deductionReason).includes(looseRef(no)));
    const why = [line.deductionReason, ...written].filter(Boolean).join(", ");
    return [...items.filter((item) => item.key).map((item) => `Credit Note ${item.no} ${inr(item.amount)}`), ...(rest > 0.004 ? [`${inr(rest)}${why ? ` (${why})` : ""}`] : [])];
  });
  return [
    `Received from ${who}${via ? ` ${via}` : ""}`,
    invoices.length ? `against Inv ${invoices.join(", ")}` : "",
    tds > 0 ? `TDS ₹${tds.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "",
    cuts.length ? `less ${cuts.join(", ")}` : "",
    receipt.documentNo ? `Doc ${receipt.documentNo}` : "",
  ].filter(Boolean).join(", ").slice(0, 1000);
}

/** Pending receipts: deductions folded into their invoices and a narration filled (runs once per start). */
async function tidyPendingReceipts(db: Db) {
  const [rows] = await db.query("SELECT `id`, `companyName`, `payerText`, `mode`, `reference`, `documentNo`, `narration` FROM `receipts` WHERE `status` = 'Pending'");
  for (const receipt of rows as any[]) {
    const [lineRows] = await db.query("SELECT * FROM `receipt_lines` WHERE `receiptId` = ? ORDER BY `lineNo`", [receipt.id]);
    const lines = (lineRows as any[]).map((line) => ({ ...line, amount: num(line.amount), tds: num(line.tds), deductions: num(line.deductions), net: num(line.net), deductionReason: line.deductionReason || "", creditNotes: readNotes(line.creditNotes) }));
    const folded = foldDeductions(lines);
    const changed = folded.length !== lines.length || folded.some((line, index) => num(line.deductions) !== num(lines[index]?.deductions));
    if (changed) await saveLines(db, String(receipt.id), folded);
    if (!String(receipt.narration || "").trim() || changed) await db.query("UPDATE `receipts` SET `narration` = ? WHERE `id` = ?", [buildNarration(receipt, folded), receipt.id]);
  }
}

// ---------- receipts ----------

async function taskRemark(db: Db, taskId: string, remark: string) {
  if (!taskId) return;
  await db.query(
    "INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, 'AI', 'system', ?, ?)",
    [crypto.randomUUID(), taskId, remark.slice(0, 2000), nowIso()],
  ).catch(() => undefined);
}

/** A receipt already in the register (not rejected) for the same payment, or null. */
export async function duplicateReceipt(db: Db, input: { companyId: string; reference: string; net: number; date: string; excludeId?: string }): Promise<any | null> {
  // A payment whose customer is not decided yet is still checked (12-Dec-2026): the same UTR on any
  // receipt, or the same amount and date on another undecided one (the same advice in two mails).
  const [rows] = input.companyId
    ? await db.query("SELECT `id`, `receiptNo`, `reference`, `netAmount`, `receiptDate`, `status` FROM `receipts` WHERE `companyId` = ? AND `status` <> 'Rejected' AND `id` <> ?", [input.companyId, input.excludeId || ""])
    : await db.query("SELECT `id`, `receiptNo`, `reference`, `netAmount`, `receiptDate`, `status`, `companyId` FROM `receipts` WHERE `status` <> 'Rejected' AND `id` <> ?", [input.excludeId || ""]);
  const ref = looseRef(input.reference);
  const sameNet = (row: any) => Math.abs(num(row.netAmount) - input.net) < 0.01;
  // One transfer can settle two advices (owner, 29-Dec-2026): the same UTR with another amount is another advice.
  const sameRef = (row: any) => ref.length >= 6 && looseRef(row.reference) === ref && (sameNet(row) || !(input.net > 0));
  const sameDay = (row: any) => sameNet(row) && input.net > 0 && String(row.receiptDate || "") === input.date && Boolean(input.date);
  return (rows as any[]).find((row) => sameRef(row) || ((input.companyId || !String(row.companyId || "")) && sameDay(row))) || null;
}

/** The firm a payment went to: the firm of its matched invoices, else the payee name. */
function pickFirm(firms: { id: string; name: string }[], invoiceFirms: string[], payeeName: string) {
  const counts = new Map<string, number>();
  for (const id of invoiceFirms.filter(Boolean)) counts.set(id, (counts.get(id) || 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (top.length && (top.length === 1 || top[0][1] > top[1][1])) return firms.find((firm) => firm.id === top[0][0]) || null;
  const want = normalizeParty(payeeName);
  if (!want) return null;
  const score = (name: string) => {
    const a = new Set(want.split(" ")); const b = new Set(normalizeParty(name).split(" "));
    let common = 0; for (const word of a) if (word.length > 1 && b.has(word)) common += 1;
    // "Unit-II" and "Unit II" and "Kraft" decide between the firms.
    const unit = (text: string) => (/\bii\b|unit 2|\b2\b/.test(text) ? "2" : /\bi\b|unit 1|\b1\b/.test(text) ? "1" : "");
    return common + (unit(want) && unit(want) === unit(normalizeParty(name)) ? 2 : 0);
  };
  const ranked = firms.map((firm) => ({ firm, value: score(firm.name) })).sort((a, b) => b.value - a.value);
  return ranked[0] && ranked[0].value >= 2 && (!ranked[1] || ranked[1].value < ranked[0].value) ? ranked[0].firm : null;
}

async function loadFirms(db: Db) {
  const [rows] = await db.query("SELECT `id`, `firmName` FROM `firms`");
  return (rows as any[]).map((row) => ({ id: String(row.id), name: String(row.firmName || "") }));
}

/** Matches the lines of a receipt to the customer's invoices (by Tally Invoice No.). */
export function matchLines(lines: { invoiceText: string }[], invoices: InvoiceRow[], receiptDate: string) {
  return lines.map((line) => {
    const found = matchInvoice(line.invoiceText, invoices, receiptDate);
    return { invoiceId: found.invoice?.id || "", tallyInvNo: found.invoice?.tallyInvNo || "", invoiceDate: found.invoice ? (found.invoice.tallyInvDate || found.invoice.date) : "", firmId: found.invoice?.firmId || "", matchStatus: found.status, note: found.note || "" };
  });
}

async function saveLines(db: Db, receiptId: string, lines: any[]) {
  await db.query("DELETE FROM `receipt_lines` WHERE `receiptId` = ?", [receiptId]);
  for (const [index, line] of lines.entries()) {
    await db.query(
      "INSERT INTO `receipt_lines` (`id`, `receiptId`, `lineNo`, `invoiceText`, `tallyInvNo`, `invoiceId`, `invoiceDate`, `amount`, `tds`, `deductions`, `net`, `matchStatus`, `note`, `deductionReason`, `creditNotes`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), receiptId, index + 1, clean(line.invoiceText, 120) || null, clean(line.tallyInvNo, 120) || null, clean(line.invoiceId, 64) || null, clean(line.invoiceDate, 20) || null,
        money(num(line.amount)), money(num(line.tds)), money(num(line.deductions)), money(num(line.net)), clean(line.matchStatus, 20) || null, clean(line.note, 500) || null, clean(line.deductionReason, 300) || null, num(line.deductions) > 0 ? notesJson(readNotes(line.creditNotes)) : null],
    );
  }
}

/**
 * The customer by our Tally Invoice Nos. on the advice (owner, 12-Dec-2026), when the payer's name is
 * masked (ITC LIMI***) or not in Companies Master. Only exact numbers (with or without the year part)
 * count, never the bare tail number; all lines found must belong to one customer.
 */
export function customerFromInvoices(lineTexts: string[], invoices: InvoiceRow[]): { companyId: string; found: number } | null {
  const ids = new Set<string>();
  let found = 0;
  for (const text of lineTexts) {
    const want = invoiceKeys(text);
    if (!want.full || !/[A-Z]/.test(want.full)) continue;
    let hits = invoices.filter((row) => invoiceKeys(row.tallyInvNo).full === want.full);
    if (!hits.length && want.noYear.length >= 4) hits = invoices.filter((row) => invoiceKeys(row.tallyInvNo).noYear === want.noYear);
    const owners = new Set(hits.map((row) => row.companyId).filter(Boolean));
    if (owners.size !== 1) continue;
    found += 1;
    owners.forEach((id) => ids.add(id));
  }
  return ids.size === 1 && found ? { companyId: [...ids][0], found } : null;
}

async function loadAllTallyInvoices(db: Db): Promise<InvoiceRow[]> {
  const [rows] = await db.query("SELECT `id`, `companyId`, `firmId`, `tallyInvNo`, `tallyInvDate`, `date`, `totalAfterGst` FROM `invoices` WHERE COALESCE(`tallyInvNo`, '') <> ''");
  return (rows as any[]).map((row) => ({ id: String(row.id), companyId: String(row.companyId || ""), firmId: String(row.firmId || ""), tallyInvNo: String(row.tallyInvNo || ""), tallyInvDate: String(row.tallyInvDate || "").slice(0, 10), date: String(row.date || "").slice(0, 10), total: num(row.totalAfterGst) }));
}

/** Saves one payment read by the AI as a receipt waiting for approval (or notes the duplicate). */
async function savePayment(db: Db, job: { mailId: string; taskId: string }, payment: ExtractedPayment, companies: CompanyRow[], firms: { id: string; name: string }[], source: string) {
  const byName = matchCompany(companies, payment.payerName, payment.payerGstin);
  let company = byName.company;
  const reason = byName.reason;
  let customerNote = "";
  if (!company && payment.lines.length) {
    const owner = customerFromInvoices(payment.lines.map((line) => line.invoiceNo), await loadAllTallyInvoices(db).catch(() => []));
    const found = owner ? companies.find((row) => row.id === owner.companyId) : undefined;
    if (found) { company = found; customerNote = `Customer taken from our Tally Invoice No. on the advice (payer written as "${payment.payerName || "-"}"); check it.`; }
  }
  const date = payment.paymentDate;
  {
    const dup = await duplicateReceipt(db, { companyId: company?.id || "", reference: payment.reference, net: payment.net, date });
    if (dup) {
      await taskRemark(db, job.taskId, `AI: payment of ${rupees(payment.net)} from ${company?.name || payment.payerName || "the payer"}${payment.reference ? ` (ref ${payment.reference})` : ""} is already in the receipts (${dup.receiptNo || "waiting for the bank"}); not added again.`);
      return "duplicate";
    }
  }
  const invoices = company ? await loadInvoices(db, gstSiblings(companies, company).map((row) => row.id)) : [];
  const matched = matchLines(payment.lines.map((line) => ({ invoiceText: line.invoiceNo })), invoices, date);
  // Our bank account only as the advice shows it (owner, 11-Dec-2026: never a default, never a guess).
  const bank = accountFromAdvice(await loadBankAccounts(db), { accountNo: payment.payeeAccountNo, ifsc: payment.payeeIfsc, bankName: payment.payeeBank });
  const byInvoices = pickFirm(firms, matched.map((line) => line.firmId), payment.payeeName);
  const firm = bank.account ? (firms.find((row) => row.id === bank.account!.firmId) || byInvoices) : byInvoices;
  const firmClash = bank.account && byInvoices && byInvoices.id !== bank.account.firmId ? `The advice's bank account is ${bank.account.firmName}'s, but the invoices are ${byInvoices.name}'s; check the firm.` : "";
  const gross = payment.gross || money(payment.lines.reduce((sum, line) => sum + line.amount, 0));
  const notes = [
    company ? customerNote : `Customer not decided: ${reason}`,
    firm ? "" : "Firm not decided from the bank account, the invoices or the payee; pick it.",
    bank.account ? "" : `Bank account: ${bank.note} Pick it from the Bank Master.`,
    firmClash,
    matched.some((line) => line.matchStatus !== "Matched") ? `${matched.filter((line) => line.matchStatus !== "Matched").length} invoice line(s) to check.` : "",
    Math.abs(gross - payment.tds - payment.otherDeductions - payment.net) > 1 && gross ? `Gross ${rupees(gross)} − TDS ${rupees(payment.tds)} − deductions ${rupees(payment.otherDeductions)} ≠ net ${rupees(payment.net)}; check the amounts.` : "",
  ].filter(Boolean).join(" ");
  const id = crypto.randomUUID();
  await db.query(
    "INSERT INTO `receipts` (`id`, `bankAccountId`, `firmId`, `firmName`, `companyId`, `companyName`, `payerText`, `receiptDate`, `mode`, `reference`, `documentNo`, `grossAmount`, `tdsAmount`, `otherDeductions`, `netAmount`, `source`, `taskId`, `mailId`, `aiNote`, `status`, `createdBy`, `createdAt`, `updatedAt`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'AI', ?, ?)",
    [id, bank.account?.id || null, firm?.id || null, firm?.name || null, company?.id || null, company?.name || null, payment.payerName || null, date || null, payment.mode || null, payment.reference || null, payment.documentNo || null,
      gross, payment.tds, payment.otherDeductions, payment.net, source, job.taskId, job.mailId, notes || null, nowIso(), nowIso()],
  );
  const noted = company && payment.lines.some((line) => line.creditNotes?.items.length) ? await loadCreditNotes(db, gstSiblings(companies, company)).catch(() => []) : [];
  const taken: LineNotes[] = [];
  for (const line of payment.lines) {
    // Each credit note once: what an earlier line took is off the open amount of the next.
    const left = noted.map((note) => ({ ...note, open: note.open - taken.flatMap((notes) => notes.items).reduce((sum, item) => sum + (item.key === note.key ? item.amount : 0), 0) }));
    taken.push(linkSure(readNotes(line.creditNotes), left));
  }
  const savedLines = payment.lines.map((line, index) => ({ creditNotes: taken[index], invoiceText: line.invoiceNo, ...matched[index], amount: line.amount, tds: line.tds, deductions: line.deductions, net: line.net, deductionReason: line.deductionReason || "", note: [line.note, matched[index].note].filter(Boolean).join("; ") }));
  await saveLines(db, id, savedLines);
  await db.query("UPDATE `receipts` SET `narration` = ? WHERE `id` = ?", [buildNarration({ companyName: company?.name, payerText: payment.payerName, mode: payment.mode, reference: payment.reference, documentNo: payment.documentNo }, savedLines), id]);
  await taskRemark(db, job.taskId, `AI read a payment of ${rupees(payment.net)} from ${company?.name || payment.payerName || "the customer"}${payment.reference ? ` (${payment.mode || "ref"} ${payment.reference})` : ""}${date ? ` on ${date}` : ""}; it waits for the money in the bank statement (Bank Receipt Approval).${notes ? ` ${notes}` : ""}`);
  return "saved";
}

// ---------- queue ----------

/** Mails of tasks tagged Customer Payment Received (from AI_RECEIPTS_FROM) not yet read for receipts. */
export async function queueReceiptMails(db: Db): Promise<number> {
  const [tagRows] = await db.query("SELECT `id`, `name`, `otherNames` FROM `task_tags`");
  const tagIds = (tagRows as any[]).filter((row) => String(row.name || "").trim().toLowerCase() === RECEIPT_TAG).map((row) => String(row.id));
  if (!tagIds.length) return 0;
  // No JOIN with ai_receipt_jobs: on the live database the new tables and the task tables have
  // different collations, and a JOIN between them fails (12-Dec-2026). Matched in JS instead.
  const [rows] = await db.query(
    "SELECT tm.`mailId`, tm.`taskId` FROM `task_tag_links` l JOIN `task_mails` tm ON tm.`taskId` = l.`taskId` JOIN `mail_messages` m ON m.`id` = tm.`mailId` WHERE l.`tagId` IN (?) AND LEFT(COALESCE(m.`receivedAt`, ''), 10) >= ? AND COALESCE(m.`uniqueKey`, '') NOT LIKE 'req:%' ORDER BY m.`receivedAt` DESC LIMIT 500",
    [tagIds, AI_RECEIPTS_FROM],
  );
  const mailIds = [...new Set((rows as any[]).map((row) => String(row.mailId)))];
  const [doneRows] = mailIds.length ? await db.query("SELECT `mailId` FROM `ai_receipt_jobs` WHERE `mailId` IN (?)", [mailIds]) : [[]];
  const known = new Set((doneRows as any[]).map((row) => String(row.mailId)));
  let queued = 0;
  for (const row of (rows as any[]).filter((entry) => !known.has(String(entry.mailId))).slice(0, 20)) {
    const [result] = await db.query("INSERT IGNORE INTO `ai_receipt_jobs` (`id`, `mailId`, `taskId`, `status`, `attempts`, `createdAt`, `updatedAt`) VALUES (?, ?, ?, 'Waiting', 0, ?, ?)", [crypto.randomUUID(), String(row.mailId), String(row.taskId), nowIso(), nowIso()]);
    queued += Number((result as any)?.affectedRows || 0);
  }
  return queued;
}

let running = false;
/** Reads a few waiting payment mails. "service-down" when the AI service does not answer. */
export async function processReceiptQueue(db: Db, generate: Generate, readFiles: FileReader, isServiceError: (message: string) => boolean, limit = 5): Promise<"ok" | "service-down"> {
  if (!AI_RECEIPTS_ENABLED || running) return "ok";
  running = true;
  try {
    await ensureReceiptSchema(db);
    await queueReceiptMails(db);
    const [jobs] = await db.query("SELECT `id`, `mailId`, `taskId`, `attempts` FROM `ai_receipt_jobs` WHERE `status` = 'Waiting' ORDER BY `createdAt` LIMIT ?", [limit]);
    if (!(jobs as any[]).length) return "ok";
    const companies = await loadCompanies(db);
    const firms = await loadFirms(db);
    for (const job of jobs as any[]) {
      try {
        const [mailRows] = await db.query("SELECT `id`, `primaryMailbox`, `sender`, `subject`, `bodyText`, `receivedAt` FROM `mail_messages` WHERE `id` = ? LIMIT 1", [job.mailId]);
        const mail = (mailRows as any[])[0];
        let note = "Mail not found";
        if (mail) {
          const [fileRows] = await db.query("SELECT `filename`, `mimeType`, `localPath` FROM `mail_attachments` WHERE `mailId` = ?", [job.mailId]);
          const files = (fileRows as any[]).filter((file) => String(file.localPath || ""));
          const parts = await readFiles(files);
          const payments = parsePayments(await generate([{ text: buildReceiptPrompt({ sender: String(mail.sender || ""), subject: String(mail.subject || ""), bodyText: String(mail.bodyText || ""), receivedAt: String(mail.receivedAt || "") }, files.map((file) => String(file.filename))) }, ...parts]));
          const source = String(mail.primaryMailbox || "") === "whatsapp" || /@whatsapp>?\s*$/i.test(String(mail.sender || "")) ? "WhatsApp" : "Email";
          const outcomes: string[] = [];
          for (const payment of payments) outcomes.push(await savePayment(db, { mailId: String(job.mailId), taskId: String(job.taskId) }, payment, companies, firms, source));
          note = payments.length ? outcomes.join(", ") : "No payment received in this mail";
        }
        await db.query("UPDATE `ai_receipt_jobs` SET `status` = 'Done', `note` = ?, `updatedAt` = ? WHERE `id` = ?", [note.slice(0, 1000), nowIso(), job.id]);
      } catch (error) {
        const message = String((error as Error).message || "AI error");
        if (isServiceError(message)) return "service-down";
        const attempts = Number(job.attempts || 0) + 1;
        const failed = attempts >= MAX_ATTEMPTS;
        await db.query("UPDATE `ai_receipt_jobs` SET `status` = ?, `attempts` = ?, `note` = ?, `updatedAt` = ? WHERE `id` = ?", [failed ? "Failed" : "Waiting", attempts, message.slice(0, 1000), nowIso(), job.id]);
        if (failed) await taskRemark(db, String(job.taskId), "AI could not read the payment in this mail; enter the receipt by hand (Receipts → AI Receipts Register → New Receipt).");
        console.warn(`${LOG} Mail ${job.mailId} could not be read:`, message);
      }
    }
    return "ok";
  } finally {
    running = false;
  }
}

// ---------- routes ----------

export function canUseReceipts(user: User | null | undefined) {
  if (!user) return false;
  if (user.role === "Admin") return true;
  if (String(user.status || "Active") !== "Active") return false;
  const list = user.menuAccess || [];
  return list.includes("*") || RECEIPT_MENUS.some((menu) => list.includes(menu));
}

type RouteDeps = {
  getPool: () => Promise<any>;
  getRequestUser: (req: express.Request) => Promise<User | null>;
  tallyGuard: express.RequestHandler;
  /** Receipts approved on their bank line: only these go to Tally. */
  approvedOnBank: (db: Db) => Promise<Set<string>>;
  /** A receipt was posted to Tally: its bank line follows. */
  postedToTally: (db: Db, receiptId: string) => Promise<void>;
};

const fieldsOf = (row: any) => ({
  ...row,
  grossAmount: num(row.grossAmount), tdsAmount: num(row.tdsAmount), otherDeductions: num(row.otherDeductions), netAmount: num(row.netAmount), tallyAttempts: Number(row.tallyAttempts || 0),
});

export async function receiptsWithLines(db: Db, where: string, params: any[]) {
  const [rows] = await db.query(`SELECT * FROM \`receipts\` WHERE ${where} ORDER BY COALESCE(\`receiptDate\`, '') DESC, \`createdAt\` DESC LIMIT 1000`, params);
  const list = (rows as any[]).map(fieldsOf);
  const ids = list.map((row) => row.id);
  const lines = new Map<string, any[]>();
  if (ids.length) {
    const [lineRows] = await db.query("SELECT * FROM `receipt_lines` WHERE `receiptId` IN (?) ORDER BY `lineNo`", [ids]);
    for (const line of lineRows as any[]) {
      const entry = { ...line, amount: num(line.amount), tds: num(line.tds), deductions: num(line.deductions), net: num(line.net), creditNotes: readNotes(line.creditNotes) };
      lines.set(String(line.receiptId), [...(lines.get(String(line.receiptId)) || []), entry]);
    }
  }
  return list.map((row) => ({ ...row, lines: lines.get(row.id) || [] }));
}

export type ReceiptInput = {
  bankAccountId: string; firmId: string; companyId: string; receiptDate: string; mode: string; reference: string; documentNo: string;
  grossAmount: number; tdsAmount: number; otherDeductions: number; netAmount: number;
  lines: { invoiceText: string; invoiceId: string; amount: number; tds: number; deductions: number; net: number; note: string; deductionReason: string; creditNotes: LineNotes }[];
};

function readInput(body: any): ReceiptInput {
  return {
    bankAccountId: clean(body?.bankAccountId, 36), firmId: clean(body?.firmId, 64), companyId: clean(body?.companyId, 64), receiptDate: toDate(body?.receiptDate), mode: MODES.includes(String(body?.mode)) ? String(body.mode) : "",
    reference: clean(body?.reference, 100), documentNo: clean(body?.documentNo, 100),
    grossAmount: money(num(body?.grossAmount)), tdsAmount: money(num(body?.tdsAmount)), otherDeductions: money(num(body?.otherDeductions)), netAmount: money(num(body?.netAmount)),
    lines: (Array.isArray(body?.lines) ? body.lines : []).slice(0, 200).map((line: any) => ({
      invoiceText: clean(line?.invoiceText, 120), invoiceId: clean(line?.invoiceId, 64), amount: money(num(line?.amount)), tds: money(num(line?.tds)),
      deductions: money(num(line?.deductions)), net: money(num(line?.net)), note: clean(line?.note, 500), deductionReason: clean(line?.deductionReason, 300), creditNotes: readNotes(line?.creditNotes),
    })).filter((line: any) => line.invoiceText || line.invoiceId || line.net || line.amount || line.deductions),
  };
}

/**
 * Checks a receipt before it is approved or entered; resolves its lines' invoices. onBankLine: the money is on the bank
 * statement, so it is no duplicate, and a line that fits no invoice or several stays On Account.
 */
async function checkInput(db: Db, input: ReceiptInput, excludeId: string, onBankLine = false): Promise<{ error: string } | { firmName: string; companyName: string; bankName: string; lines: any[] }> {
  if (!input.firmId) return { error: "Pick the firm." };
  if (!input.companyId) return { error: "Pick the customer." };
  if (!input.receiptDate) return { error: "Enter the receipt date." };
  if (input.receiptDate > new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)) return { error: "The receipt date cannot be in the future." };
  if (!input.mode) return { error: "Pick the mode." };
  if (!(input.netAmount > 0)) return { error: "Enter the net amount received." };
  const gross = input.grossAmount || input.netAmount + input.tdsAmount + input.otherDeductions;
  if (Math.abs(gross - input.tdsAmount - input.otherDeductions - input.netAmount) > 1) return { error: `Gross ${rupees(gross)} − TDS − other deductions must equal the net ${rupees(input.netAmount)}.` };
  input.grossAmount = money(gross);
  const [firmRows] = await db.query("SELECT `firmName` FROM `firms` WHERE `id` = ? LIMIT 1", [input.firmId]);
  if (!(firmRows as any[])[0]) return { error: "Firm not found." };
  // The bank account it was received in: one of the firm's active accounts in the Bank Master, picked
  // by the accountant from what the advice shows (never filled by default).
  const accounts = (await loadBankAccounts(db)).filter((account) => account.firmId === input.firmId && account.active === "Yes");
  const bank = accounts.find((account) => account.id === input.bankAccountId);
  if (input.bankAccountId && !bank) return { error: "That bank account is not an active account of this firm in the Bank Master." };
  if (!bank && accounts.length) return { error: "Pick the bank account it was received in." };
  const companies = await loadCompanies(db);
  const company = companies.find((row) => row.id === input.companyId);
  if (!company) return { error: "Customer not found." };
  const dup = onBankLine ? null : await duplicateReceipt(db, { companyId: input.companyId, reference: input.reference, net: input.netAmount, date: input.receiptDate, excludeId });
  if (dup) return { error: `This payment is already in the receipts (${dup.receiptNo || "pending approval"}, ${rupees(num(dup.netAmount))}${dup.reference ? `, ref ${dup.reference}` : ""}).` };
  const invoices = await loadInvoices(db, gstSiblings(companies, company).map((row) => row.id));
  const lines = input.lines.map((line) => {
    const picked = line.invoiceId ? invoices.find((row) => row.id === line.invoiceId) : undefined;
    const found = picked ? { invoice: picked, status: "Matched" as const, note: "" } : line.invoiceText ? matchInvoice(line.invoiceText, invoices, input.receiptDate) : { status: "Not found" as const, note: "" };
    return { ...line, invoiceText: line.invoiceText || found.invoice?.tallyInvNo || "", invoiceId: found.invoice?.id || "", tallyInvNo: found.invoice?.tallyInvNo || "", invoiceDate: found.invoice ? (found.invoice.tallyInvDate || found.invoice.date) : "", matchStatus: found.status, note: [line.note, found.invoice ? "" : found.note].filter(Boolean).join("; ") };
  });
  if (input.lines.some((line) => line.creditNotes.items.some((item) => item.key))) {
    const problem = notesProblem(input.lines, await loadCreditNotes(db, gstSiblings(companies, company), excludeId, onBankLine));
    if (problem) return { error: problem };
  }
  if (!onBankLine && needsPick(lines)) return { error: `Invoice line "${needsPick(lines)}" fits more than one invoice; pick the invoice.` };
  return { firmName: String((firmRows as any[])[0].firmName || ""), companyName: company.name, bankName: bank ? `${bank.bankName} ${maskAccountNo(bank.accountNo)}` : "", lines };
}

/** The part of a receipt not set against an invoice of ours. A deduction without an invoice counts as adjusted. */
export function onAccountOf(net: number, lines: Array<{ invoiceId?: string | null; net: number }>): number {
  return money(num(net) - lines.reduce((sum, line) => sum + (line.invoiceId || num(line.net) < 0 ? num(line.net) : 0), 0));
}
const fullNarration = (receipt: Parameters<typeof buildNarration>[0], net: number, lines: any[]) => {
  const open = onAccountOf(net, lines);
  return `${buildNarration(receipt, lines.filter((line) => line.invoiceId || num(line.net) < 0))}${open > 0.004 ? `, On Account ${rupees(open)}` : ""}`.slice(0, 1000);
};
const overset = (net: number, lines: any[]) => onAccountOf(net, lines) < -1 ? `The invoice lines add up to ${rupees(net - onAccountOf(net, lines))}, more than the net ${rupees(net)}.` : "";
const allocationText = (net: number, lines: any[]) => [...lines.filter((line) => line.invoiceId).map((line) => `${line.tallyInvNo} ${rupees(num(line.net))}`), ...lines.flatMap((line) => readNotes(line.creditNotes).items.filter((item) => item.key).map((item) => `Credit Note ${item.no} ${rupees(item.amount)}`)), ...(lines.some((line) => pendingAmount(line) > 0.004) ? [`Credit note pending ${rupees(lines.reduce((sum, line) => sum + pendingAmount(line), 0))}`] : []), ...(onAccountOf(net, lines) > 0.004 ? [`On Account ${rupees(onAccountOf(net, lines))}`] : [])].join(", ") || "-";

/**
 * Approves a receipt on its bank line: bank account, firm and date are the bank line's. receipt null = no advice came;
 * a receipt is made from what the accountant entered. Runs in the caller's transaction.
 */
export async function approveOnBankLine(db: Db, receipt: any | null, body: any, bank: { bankAccountId: string; firmId: string; date: string }, by: string): Promise<{ error: string } | { id: string; receiptNo: string; net: number; summary: string }> {
  if (!deps) return { error: "Receipts are not available." };
  const input = readInput({ ...body, bankAccountId: bank.bankAccountId, firmId: bank.firmId, receiptDate: bank.date });
  const checked = await checkInput(db, input, String(receipt?.id || ""), true);
  if ("error" in checked) return checked;
  const over = overset(input.netAmount, checked.lines);
  if (over) return { error: over };
  const remark = clean(body?.remark, 1000);
  const changes: string[] = [];
  if (receipt) {
    // Every correction of what the AI read needs a remark (owner, 11-Dec-2026); filling in what it left blank does not.
    const was = (label: string, before: unknown, after: unknown) => { if (String(before ?? "") && String(before ?? "") !== String(after ?? "")) changes.push(`${label} ${String(after ?? "") || "-"} (was ${String(before ?? "") || "-"})`); };
    was("Customer", receipt.companyName, checked.companyName);
    was("Mode", receipt.mode, input.mode);
    was("Ref", receipt.reference || "", input.reference);
    const moneyWas = (label: string, before: unknown, after: number) => { if (Math.abs(num(before) - after) > 0.004) changes.push(`${label} ${rupees(after)} (was ${rupees(num(before))})`); };
    moneyWas("Gross", receipt.grossAmount, input.grossAmount);
    moneyWas("TDS", receipt.tdsAmount, input.tdsAmount);
    moneyWas("Deductions", receipt.otherDeductions, input.otherDeductions);
    moneyWas("Net", receipt.netAmount, input.netAmount);
    const [oldLines] = await db.query("SELECT `invoiceText`, `invoiceId`, `net` FROM `receipt_lines` WHERE `receiptId` = ? ORDER BY `lineNo`", [receipt.id]);
    const sig = (list: any[]) => list.map((line) => `${line.invoiceId || line.invoiceText}|${money(num(line.net))}`).join(";");
    if (sig(oldLines as any[]) !== sig(checked.lines)) changes.push("Invoice lines changed");
    if (changes.length && !remark) return { error: "Enter a remark for the corrections before approving." };
  }
  // The remark box carries the narration (owner, 15-Dec-2026); left as the app wrote it, it is written again from the approved figures.
  const narration = remark && remark !== clean(receipt?.narration, 1000) ? remark : fullNarration({ companyName: checked.companyName, mode: input.mode, reference: input.reference, documentNo: input.documentNo }, input.netAmount, checked.lines);
  const kept = receipt?.receiptNo && String(receipt.firmId || "") === input.firmId ? String(receipt.receiptNo) : "";
  const receiptNo = kept || await deps.newReceiptNo(input.firmId, input.receiptDate);
  const now = nowIso();
  const id = String(receipt?.id || crypto.randomUUID());
  const values: Record<string, unknown> = {
    receiptNo, bankAccountId: input.bankAccountId, firmId: input.firmId, firmName: checked.firmName, companyId: input.companyId, companyName: checked.companyName, receiptDate: input.receiptDate, mode: input.mode,
    reference: input.reference || null, documentNo: input.documentNo || null, grossAmount: input.grossAmount, tdsAmount: input.tdsAmount, otherDeductions: input.otherDeductions, netAmount: input.netAmount,
    status: "Approved", approvedBy: by, approvedAt: now, remark: remark || null, corrections: changes.join("; ") || null, narration, tallyStatus: "Pending", tallyError: null, updatedAt: now,
    ...(receipt ? {} : { id, source: "Bank", createdBy: by, createdAt: now }),
  };
  const names = Object.keys(values);
  if (receipt) await db.query(`UPDATE \`receipts\` SET ${names.map((name) => `\`${name}\` = ?`).join(", ")} WHERE \`id\` = ?`, [...Object.values(values), id]);
  else await db.query(`INSERT INTO \`receipts\` (${names.map((name) => `\`${name}\``).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, Object.values(values));
  await saveLines(db, id, checked.lines);
  await taskRemark(db, String(receipt?.taskId || ""), `Receipt ${receiptNo} (${rupees(input.netAmount)} from ${checked.companyName}) approved on its bank statement line by ${by}.${changes.length ? ` Corrected: ${changes.join("; ")}.` : ""} Now in Pending Tally Posting.`);
  return { id, receiptNo, net: input.netAmount, summary: `${receiptNo}, ${checked.companyName}: ${allocationText(input.netAmount, checked.lines)}${changes.length ? `. Corrected: ${changes.join("; ")}` : ""}` };
}

/** Links credit notes named on advices that have come into Tally since. Returns the receipts changed. */
export async function linkLateCreditNotes(db: Db): Promise<Array<{ receiptId: string; text: string }>> {
  await ensureReceiptSchema(db);
  const [rows] = await db.query("SELECT l.`id`, l.`receiptId`, l.`creditNotes`, r.`companyId` FROM `receipt_lines` l JOIN `receipts` r ON r.`id` = l.`receiptId` WHERE l.`creditNotes` LIKE '%\"key\":\"\"%' AND r.`status` IN ('Pending', 'Approved') AND COALESCE(r.`tallyStatus`, '') <> 'Posted' AND COALESCE(r.`companyId`, '') <> '' LIMIT 500");
  if (!(rows as any[]).length) return [];
  const companies = await loadCompanies(db);
  const changed: Array<{ receiptId: string; text: string }> = [];
  for (const row of rows as any[]) {
    const company = companies.find((entry) => entry.id === String(row.companyId));
    const before = readNotes(row.creditNotes);
    if (!company || before.none) continue;
    const after = linkSure(before, await loadCreditNotes(db, gstSiblings(companies, company)));
    const found = after.items.filter((item, index) => item.key && !before.items[index].key);
    if (!found.length) continue;
    const [old] = await receiptsWithLines(db, "`id` = ?", [row.receiptId]);
    const [result] = await db.query("UPDATE `receipt_lines` SET `creditNotes` = ? WHERE `id` = ? AND `creditNotes` = ?", [notesJson(after), row.id, row.creditNotes]);
    if (!Number((result as any).affectedRows)) continue;
    const [now] = await receiptsWithLines(db, "`id` = ?", [row.receiptId]);
    // A narration the app wrote itself is written again; a typed one stays.
    const written = clean(old.narration, 1000);
    const next = written === fullNarration(old, old.netAmount, old.lines) ? fullNarration(now, now.netAmount, now.lines) : written === buildNarration(old, old.lines) ? buildNarration(now, now.lines) : "";
    if (next) await db.query("UPDATE `receipts` SET `narration` = ? WHERE `id` = ?", [next, row.receiptId]);
    changed.push({ receiptId: String(row.receiptId), text: found.map((item) => `Credit Note ${item.no} ${rupees(item.amount)}`).join(", ") });
  }
  return changed;
}

/** Sets an approved receipt against other invoices (On Account money adjusted later). Amounts of the receipt stay. */
export async function allocateReceipt(db: Db, id: string, lines: any[]): Promise<{ error: string } | { before: string; after: string }> {
  const [receipt] = await receiptsWithLines(db, "`id` = ? AND `status` = 'Approved'", [id]);
  if (!receipt) return { error: "Approved receipt not found. Refresh the page." };
  const input = readInput({ ...receipt, lines });
  const checked = await checkInput(db, input, id, true);
  if ("error" in checked) return checked;
  const over = overset(input.netAmount, checked.lines);
  if (over) return { error: over };
  const before = allocationText(receipt.netAmount, receipt.lines); const after = allocationText(receipt.netAmount, checked.lines);
  if (before === after && JSON.stringify(receipt.lines.map((line: any) => line.creditNotes)) === JSON.stringify(checked.lines.map((line) => line.creditNotes))) return { error: "Nothing was changed." };
  await saveLines(db, id, checked.lines);
  if (clean(receipt.narration, 1000) === fullNarration(receipt, receipt.netAmount, receipt.lines)) await db.query("UPDATE `receipts` SET `narration` = ? WHERE `id` = ?", [fullNarration(receipt, receipt.netAmount, checked.lines), id]);
  await db.query("UPDATE `receipts` SET `updatedAt` = ? WHERE `id` = ?", [nowIso(), id]);
  return { before, after };
}

const needsPick = (lines: any[]) => lines.find((line) => line.matchStatus === "Check invoice")?.invoiceText || "";

export function registerAiReceipts(app: express.Express, routeDeps: RouteDeps) {
  const guard = async (req: express.Request, res: express.Response) => {
    const user = await routeDeps.getRequestUser(req).catch(() => null);
    if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
    if (!canUseReceipts(user)) { res.status(403).json({ error: "You do not have access to Receipts." }); return null; }
    const db = await routeDeps.getPool().catch(() => null);
    if (!db) { res.status(503).json({ error: "DB connection not available" }); return null; }
    await ensureReceiptSchema(db);
    return { db: db as Db, user };
  };
  const who = (user: User) => String(user.name || user.email || "User");

  app.get("/api/receipts", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const status = String(req.query.status || "Pending");
      const tally = String(req.query.tally || "");
      if (tally) return res.json(await receiptsWithLines(ctx.db, "`status` = 'Approved' AND COALESCE(`tallyStatus`, 'Pending') IN (?)", [tally === "Open" ? ["Pending", "Failed"] : [tally]]));
      if (status === "All") return res.json(await receiptsWithLines(ctx.db, "1 = 1", []));
      return res.json(await receiptsWithLines(ctx.db, "`status` = ?", [status]));
    } catch (error) {
      return res.status(500).json({ error: `Unable to load the receipts: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // The customer's invoices that carry a Tally Invoice No., for picking a line's invoice.
  app.get("/api/receipts/invoices", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const companies = await loadCompanies(ctx.db);
      const company = companies.find((row) => row.id === String(req.query.companyId || ""));
      if (!company) return res.json([]);
      const invoices = await loadInvoices(ctx.db, gstSiblings(companies, company).map((row) => row.id));
      return res.json(invoices.sort((a, b) => (b.tallyInvDate || b.date).localeCompare(a.tallyInvDate || a.date)).slice(0, 500));
    } catch (error) {
      return res.status(500).json({ error: `Unable to load the invoices: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // The customer's Tally credit notes with what is still open, for picking one against a deduction.
  app.get("/api/receipts/credit-notes", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const companies = await loadCompanies(ctx.db);
      const company = companies.find((row) => row.id === String(req.query.companyId || ""));
      return res.json(company ? (await loadCreditNotes(ctx.db, gstSiblings(companies, company), clean(req.query.receiptId, 36))).slice(0, 1000) : []);
    } catch (error) {
      return res.status(500).json({ error: `Unable to load the credit notes: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // A payment advice entered by hand: like one read by the AI, it waits for its bank line (owner, 29-Dec-2026).
  app.post("/api/receipts", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      if (!deps) return res.status(503).json({ error: "Receipts are not available." });
      const input = readInput(req.body);
      const checked = await checkInput(ctx.db, input, "");
      if ("error" in checked) return res.status(400).json({ error: checked.error });
      const id = crypto.randomUUID();
      const now = nowIso();
      await ctx.db.query(
        "INSERT INTO `receipts` (`id`, `bankAccountId`, `firmId`, `firmName`, `companyId`, `companyName`, `receiptDate`, `mode`, `reference`, `documentNo`, `grossAmount`, `tdsAmount`, `otherDeductions`, `netAmount`, `source`, `status`, `createdBy`, `createdAt`, `updatedAt`, `narration`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', 'Pending', ?, ?, ?, ?)",
        [id, input.bankAccountId || null, input.firmId, checked.firmName, input.companyId, checked.companyName, input.receiptDate, input.mode, input.reference || null, input.documentNo || null,
          input.grossAmount, input.tdsAmount, input.otherDeductions, input.netAmount, who(ctx.user), now, now, clean(req.body?.remark, 500) || buildNarration({ companyName: checked.companyName, mode: input.mode, reference: input.reference, documentNo: input.documentNo }, checked.lines)],
      );
      await saveLines(ctx.db, id, checked.lines);
      return res.json({ ok: true, id });
    } catch (error) {
      return res.status(500).json({ error: `Unable to save the receipt: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // Reject a payment advice. Approval is only on the bank line (bankReceipts.ts).
  app.post("/api/receipts/:id/decision", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      if (!deps) return res.status(503).json({ error: "Receipts are not available." });
      const [rows] = await ctx.db.query("SELECT * FROM `receipts` WHERE `id` = ? LIMIT 1", [String(req.params.id || "")]);
      const receipt = (rows as any[])[0];
      if (!receipt) return res.status(404).json({ error: "Receipt not found." });
      if (String(receipt.status) !== "Pending") return res.status(400).json({ error: `This receipt is already ${receipt.status}.` });
      const decision = String(req.body?.decision || "");
      const remark = clean(req.body?.remark, 500);
      const now = nowIso();
      if (decision === "Reject") {
        if (!remark) return res.status(400).json({ error: "Enter the reject remark." });
        await ctx.db.query("UPDATE `receipts` SET `status` = 'Rejected', `approvedBy` = ?, `approvedAt` = ?, `remark` = ?, `updatedAt` = ? WHERE `id` = ?", [who(ctx.user), now, remark, now, receipt.id]);
        await taskRemark(ctx.db, String(receipt.taskId || ""), `Receipt of ${rupees(num(receipt.netAmount))} from ${receipt.companyName || receipt.payerText || "the customer"} rejected by ${who(ctx.user)}: ${remark}`);
        return res.json({ ok: true, status: "Rejected" });
      }
      return res.status(400).json({ error: "Receipts are approved on their bank statement line (Bank Receipt Approval)." });
    } catch (error) {
      return res.status(500).json({ error: `Unable to save the decision: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // Admin: the AI reads this receipt's mail again (e.g. after the reader improved); this copy is rejected.
  app.post("/api/receipts/:id/reread", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    if (String((ctx.user as any)?.role || "") !== "Admin") return res.status(403).json({ error: "Admin only." });
    const [rows] = await ctx.db.query("SELECT `id`, `mailId`, `status` FROM `receipts` WHERE `id` = ? LIMIT 1", [String(req.params.id || "")]);
    const receipt = (rows as any[])[0];
    if (!receipt || String(receipt.status) !== "Pending" || !receipt.mailId) return res.status(400).json({ error: "Only a pending receipt read from a mail can be read again." });
    const [siblings] = await ctx.db.query("SELECT `id` FROM `receipts` WHERE `mailId` = ? AND `status` = 'Pending'", [receipt.mailId]);
    const ids = (siblings as any[]).map((row) => row.id);
    await ctx.db.query("UPDATE `receipts` SET `status` = 'Rejected', `remark` = 'Read again by the AI', `updatedAt` = ? WHERE `id` IN (?)", [nowIso(), ids]);
    await ctx.db.query("DELETE FROM `ai_receipt_jobs` WHERE `mailId` = ?", [receipt.mailId]);
    return res.json({ ok: true, rejected: ids.length });
  });

  // A receipt that failed in Tally is sent again.
  app.post("/api/receipts/:id/tally-retry", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    await ctx.db.query("UPDATE `receipts` SET `tallyStatus` = 'Pending', `tallyError` = NULL, `updatedAt` = ? WHERE `id` = ? AND `status` = 'Approved' AND `tallyStatus` = 'Failed'", [nowIso(), String(req.params.id || "")]);
    return res.json({ ok: true });
  });

  // ---- link for the Tally script on the office PC (same secret as the invoice sync) ----
  app.get("/api/tally-sync/pending-receipts", routeDeps.tallyGuard, async (_req, res) => {
    try {
      const db = await routeDeps.getPool();
      if (!db) return res.status(500).json({ error: "DB connection not available" });
      await ensureReceiptSchema(db);
      const list = await receiptsWithLines(db, "`status` = 'Approved' AND COALESCE(`tallyStatus`, 'Pending') = 'Pending'", []).then(async (rows) => { const ready = await routeDeps.approvedOnBank(db); return rows.filter((row) => ready.has(String(row.id))); });
      const companyIds = [...new Set(list.map((row) => String(row.companyId || "")).filter(Boolean))];
      const ledgers = new Map<string, any>();
      if (companyIds.length) {
        const [rows] = await db.query("SELECT * FROM `companies` WHERE `id` IN (?)", [companyIds]);
        for (const row of rows as any[]) ledgers.set(String(row.id), { name: row.name, tallyLedgerName: row.tallyLedgerName || row.tallyName || row.name, gstNo: row.gstNo || "" });
      }
      const accounts = new Map((await loadBankAccounts(db)).map((account) => [account.id, account]));
      const tdsLedgers = await loadTdsLedgers(db);
      return res.json(list.map((row) => ({
        bank: accounts.get(String(row.bankAccountId || "")) ? { id: row.bankAccountId, tallyLedger: accounts.get(String(row.bankAccountId))!.tallyLedger, bankName: accounts.get(String(row.bankAccountId))!.bankName, accountNo: maskAccountNo(accounts.get(String(row.bankAccountId))!.accountNo) } : null,
        tdsLedger: tdsLedgers.get(String(row.firmId || "")) || "",
        id: row.id, receiptNo: row.receiptNo, firmId: row.firmId, firmName: row.firmName, receiptDate: row.receiptDate, mode: row.mode, reference: row.reference, documentNo: row.documentNo,
        customer: { id: row.companyId, ...(ledgers.get(String(row.companyId)) || { name: row.companyName }) },
        grossAmount: row.grossAmount, tdsAmount: row.tdsAmount, otherDeductions: row.otherDeductions, netAmount: row.netAmount, narration: String(row.narration || "").trim() || [row.mode, row.reference ? `Ref ${row.reference}` : "", row.receiptNo].filter(Boolean).join(" "),
        bills: row.lines.filter((line: any) => line.tallyInvNo).map((line: any) => ({ tallyInvNo: line.tallyInvNo, invoiceDate: line.invoiceDate, amount: line.amount, tds: line.tds, deductions: line.deductions, deductionReason: line.deductionReason || "", net: line.net,
          // Already in Tally: only set against the bill, never posted again. The rest of the deduction has no credit note.
          creditNotes: readNotes(line.creditNotes).items.filter((item) => item.key).map((item) => ({ firm: item.key.split("|")[0], creditNoteNo: item.no, amount: item.amount })), deductionWithoutCreditNote: money(line.deductions - linkedAmount(readNotes(line.creditNotes))) })),
        unmatchedLines: row.lines.filter((line: any) => !line.tallyInvNo).map((line: any) => ({ invoiceText: line.invoiceText, net: line.net, note: line.note })),
      })));
    } catch (error) {
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  app.post("/api/tally-sync/receipts/:id/status", routeDeps.tallyGuard, async (req, res) => {
    try {
      const db = await routeDeps.getPool();
      if (!db) return res.status(500).json({ error: "DB connection not available" });
      await ensureReceiptSchema(db);
      const status = String(req.body?.status || "");
      if (status !== "Posted" && status !== "Failed") return res.status(400).json({ error: "status must be Posted or Failed." });
      const id = String(req.params.id || "");
      const [rows] = await db.query("SELECT `id`, `taskId`, `receiptNo` FROM `receipts` WHERE `id` = ? AND `status` = 'Approved' LIMIT 1", [id]);
      const receipt = (rows as any[])[0];
      if (!receipt) return res.status(404).json({ error: "Approved receipt not found." });
      const now = nowIso();
      if (status === "Posted") {
        await db.query("UPDATE `receipts` SET `tallyStatus` = 'Posted', `tallyVoucherNo` = ?, `tallyVoucherId` = ?, `tallyVoucherDate` = ?, `tallyPostedAt` = ?, `tallyError` = NULL, `tallyAttempts` = `tallyAttempts` + 1, `updatedAt` = ? WHERE `id` = ?",
          [clean(req.body?.voucherNo, 100) || null, clean(req.body?.voucherId, 100) || null, clean(req.body?.voucherDate, 20) || null, now, now, id]);
        await routeDeps.postedToTally(db, id);
      } else {
        await db.query("UPDATE `receipts` SET `tallyStatus` = 'Failed', `tallyError` = ?, `tallyAttempts` = `tallyAttempts` + 1, `updatedAt` = ? WHERE `id` = ?", [clean(req.body?.error, 2000) || "Tally refused the voucher.", now, id]);
      }
      return res.json({ ok: true });
    } catch (error) {
      return res.status(500).json({ error: (error as Error).message });
    }
  });
}
