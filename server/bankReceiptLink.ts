/**
 * Bank statement credits linked with AI Receipts (owner, 28-Dec-2026). Every saved bank line waits for Tally; a credit
 * linked with a receipt takes its customer, invoices, TDS and deductions from there. One receipt fits one bank line.
 *
 * By itself: same bank account, same UTR / cheque no., same amount, and only one of each. Same amount alone is only
 * suggested, for a person to confirm. The receipt's details are always read from the receipt, so a correction made
 * on approval shows here too; a rejected receipt lets go of its line.
 */
import { ensureReceiptSchema } from "./aiReceipts.js";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };
export type LinkLine = { id: number; bankAccountId: string; firmId: string; date: string; credit: number; chequeNo: string; narration: string; notReceiptId: string };
export type LinkReceipt = { id: string; receiptNo: string; bankAccountId: string; firmId: string; companyName: string; date: string; reference: string; net: number; status: string };

const DAY = 864e5;
const MAX_DAYS = 60;
const loose = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const bare = (value: unknown) => loose(value).replace(/^0+/, "");
const paise = (value: unknown) => Math.round(Number(value || 0) * 100);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const daysApart = (a: string, b: string) => (isDate(a) && isDate(b) ? Math.abs(Date.parse(a) - Date.parse(b)) / DAY : null);

/** The receipt's UTR / cheque no. is the bank line's, or stands in its narration. */
export function sameReference(line: Pick<LinkLine, "chequeNo" | "narration">, reference: string): boolean {
  const ref = loose(reference);
  if (ref.length < 6) return false;
  return (bare(ref).length >= 4 && bare(line.chequeNo) === bare(ref)) || (ref.length >= 8 && (loose(line.chequeNo).includes(ref) || loose(line.narration).includes(ref)));
}

/** sure = linked by itself; likely = suggested; possible = can be picked; null = does not fit. */
export function fitOf(line: LinkLine, receipt: LinkReceipt): "sure" | "likely" | "possible" | null {
  if (line.credit <= 0 || line.credit !== receipt.net) return null;
  if (receipt.bankAccountId ? receipt.bankAccountId !== line.bankAccountId : receipt.firmId && receipt.firmId !== line.firmId) return null;
  const apart = daysApart(line.date, receipt.date);
  if (apart !== null && apart > MAX_DAYS) return null;
  const reference = sameReference(line, receipt.reference);
  if (reference && receipt.bankAccountId) return "sure";
  return reference || (apart !== null && apart <= 7) ? "likely" : "possible";
}

export function sureLinks(lines: LinkLine[], receipts: LinkReceipt[]): Array<{ line: LinkLine; receipt: LinkReceipt }> {
  const pairs = lines.flatMap((line) => receipts.filter((receipt) => fitOf(line, receipt) === "sure").map((receipt) => ({ line, receipt })));
  const count = (key: (pair: (typeof pairs)[number]) => unknown, value: unknown) => pairs.filter((pair) => key(pair) === value).length;
  return pairs.filter((pair) => count((p) => p.line.id, pair.line.id) === 1 && count((p) => p.receipt.id, pair.receipt.id) === 1 && pair.line.notReceiptId !== pair.receipt.id);
}

const LINE = "SELECT id, bankAccountId, firmId, DATE_FORMAT(txnDate, '%Y-%m-%d') AS d, credit, chequeNo, narration, notReceiptId FROM `bank_statement_lines`";
const toLine = (row: any): LinkLine => ({ id: Number(row.id), bankAccountId: String(row.bankAccountId), firmId: String(row.firmId), date: String(row.d), credit: paise(row.credit), chequeNo: String(row.chequeNo || ""), narration: String(row.narration || ""), notReceiptId: String(row.notReceiptId || "") });
const RECEIPT = "SELECT `id`, `receiptNo`, `bankAccountId`, `firmId`, `companyName`, `payerText`, `receiptDate`, `reference`, `netAmount`, `status` FROM `receipts`";
const toReceipt = (row: any): LinkReceipt => ({ id: String(row.id), receiptNo: String(row.receiptNo || ""), bankAccountId: String(row.bankAccountId || ""), firmId: String(row.firmId || ""), companyName: String(row.companyName || row.payerText || ""), date: String(row.receiptDate || "").slice(0, 10), reference: String(row.reference || ""), net: paise(row.netAmount), status: String(row.status) });

/** Receipts that no bank line has taken yet, from a day on (undated ones too). */
export async function freeReceipts(db: Db, from: string): Promise<LinkReceipt[]> {
  await ensureReceiptSchema(db);
  const since = new Date(Date.parse(from) - MAX_DAYS * DAY).toISOString().slice(0, 10);
  const [rows] = await db.query(`${RECEIPT} WHERE \`status\` IN ('Pending', 'Approved') AND COALESCE(\`tallyStatus\`, '') <> 'Posted' AND (\`receiptDate\` IS NULL OR \`receiptDate\` = '' OR \`receiptDate\` >= ?)`, [since]);
  const [taken] = await db.query("SELECT receiptId FROM `bank_statement_lines` WHERE receiptId IS NOT NULL");
  const used = new Set((taken as any[]).map((row) => String(row.receiptId)));
  return (rows as any[]).map(toReceipt).filter((receipt) => !used.has(receipt.id));
}

/** Links what is sure, and lets go of receipts that were rejected since. Returns the number linked. */
export async function linkReceipts(db: Db): Promise<number> {
  await ensureReceiptSchema(db);
  const now = new Date().toISOString();
  const [held] = await db.query("SELECT DISTINCT receiptId FROM `bank_statement_lines` WHERE receiptId IS NOT NULL AND tallyStatus = 'Pending'");
  const ids = (held as any[]).map((row) => String(row.receiptId));
  if (ids.length) {
    const [good] = await db.query("SELECT `id` FROM `receipts` WHERE `id` IN (?) AND `status` <> 'Rejected'", [ids]);
    const keep = new Set((good as any[]).map((row) => String(row.id)));
    const gone = ids.filter((id) => !keep.has(id));
    if (gone.length) await db.query("UPDATE `bank_statement_lines` SET receiptId = NULL, matchStatus = 'Unmatched', updatedBy = 'AI', updatedAt = ? WHERE receiptId IN (?) AND tallyStatus = 'Pending'", [now, gone]);
  }
  const [open] = await db.query(`${LINE} WHERE credit > 0 AND receiptId IS NULL AND tallyStatus = 'Pending' ORDER BY txnDate`);
  const lines = (open as any[]).map(toLine);
  if (!lines.length) return 0;
  let linked = 0;
  for (const { line, receipt } of sureLinks(lines, await freeReceipts(db, lines[0].date))) linked += (await setLink(db, line.id, receipt.id, "AI")) ? 1 : 0;
  return linked;
}

async function setLink(db: Db, lineId: number, receiptId: string, by: string): Promise<boolean> {
  try {
    const [result] = await db.query("UPDATE `bank_statement_lines` SET receiptId = ?, matchStatus = 'Linked', notReceiptId = NULL, updatedBy = ?, updatedAt = ? WHERE id = ? AND receiptId IS NULL AND tallyStatus = 'Pending'", [receiptId, by, new Date().toISOString(), lineId]);
    return Boolean((result as any).affectedRows);
  } catch (error) {
    if ((error as any)?.code === "ER_DUP_ENTRY") return false; // another line took this receipt first
    throw error;
  }
}

/** A person's choice. Returns the reason it was refused, or "". */
export async function linkByHand(db: Db, lineId: number, receiptId: string, by: string): Promise<string> {
  await ensureReceiptSchema(db);
  const [lineRows] = await db.query(`${LINE} WHERE id = ? AND receiptId IS NULL AND tallyStatus = 'Pending'`, [lineId]);
  if (!(lineRows as any[])[0]) return "This transaction is already linked. Refresh the page.";
  const [receiptRows] = await db.query(`${RECEIPT} WHERE \`id\` = ? AND \`status\` IN ('Pending', 'Approved')`, [receiptId]);
  if (!(receiptRows as any[])[0]) return "This receipt is no longer open. Refresh the page.";
  if (!fitOf(toLine((lineRows as any[])[0]), toReceipt((receiptRows as any[])[0]))) return "The receipt's amount or bank account does not fit this transaction.";
  return (await setLink(db, lineId, receiptId, by)) ? "" : "This receipt is already linked with another transaction.";
}

/** Takes the link off; the same receipt is not linked to this line by itself again. */
export async function unlink(db: Db, lineId: number, by: string): Promise<boolean> {
  const [result] = await db.query("UPDATE `bank_statement_lines` SET notReceiptId = receiptId, receiptId = NULL, matchStatus = 'Unmatched', updatedBy = ?, updatedAt = ? WHERE id = ? AND receiptId IS NOT NULL AND tallyStatus = 'Pending'", [by, new Date().toISOString(), lineId]);
  return Boolean((result as any).affectedRows);
}

/** Adds to each shown line its linked receipt with invoices, or the receipts that could fit it. */
export async function withReceipts(db: Db, rows: any[]) {
  await ensureReceiptSchema(db);
  const ids = rows.map((row) => row.receiptId).filter(Boolean);
  const linked = new Map<string, any>();
  if (ids.length) {
    const [receipts] = await db.query("SELECT `id`, `receiptNo`, `companyName`, `payerText`, `receiptDate`, `reference`, `grossAmount`, `tdsAmount`, `otherDeductions`, `netAmount`, `status` FROM `receipts` WHERE `id` IN (?)", [ids]);
    const [lines] = await db.query("SELECT `receiptId`, `invoiceText`, `tallyInvNo`, `net` FROM `receipt_lines` WHERE `receiptId` IN (?) ORDER BY `lineNo`", [ids]);
    for (const receipt of receipts as any[]) linked.set(String(receipt.id), { ...receipt, companyName: receipt.companyName || receipt.payerText || "", tdsAmount: Number(receipt.tdsAmount), otherDeductions: Number(receipt.otherDeductions), netAmount: Number(receipt.netAmount), grossAmount: Number(receipt.grossAmount), invoices: [] });
    for (const line of lines as any[]) linked.get(String(line.receiptId))?.invoices.push({ no: line.tallyInvNo || line.invoiceText || "", matched: Boolean(line.tallyInvNo), net: Number(line.net) });
  }
  const open = rows.filter((row) => !row.receiptId && Number(row.credit) > 0);
  const free = open.length ? await freeReceipts(db, open.map((row) => row.txnDate).sort()[0]) : [];
  const rank = { sure: 0, likely: 1, possible: 2 };
  return rows.map((row) => {
    if (row.receiptId) return { ...row, receipt: linked.get(String(row.receiptId)) || null, options: [] };
    if (!(Number(row.credit) > 0)) return { ...row, receipt: null, options: [] };
    const line = toLine({ ...row, d: row.txnDate });
    const options = free.map((receipt) => ({ receipt, fit: fitOf(line, receipt) })).filter((entry) => entry.fit)
      .sort((a, b) => rank[a.fit!] - rank[b.fit!] || (daysApart(line.date, a.receipt.date) ?? 99) - (daysApart(line.date, b.receipt.date) ?? 99)).slice(0, 10)
      .map(({ receipt, fit }) => ({ id: receipt.id, receiptNo: receipt.receiptNo, companyName: receipt.companyName, date: receipt.date, reference: receipt.reference, status: receipt.status, suggested: fit !== "possible" }));
    return { ...row, receipt: null, options };
  });
}

/** Approved receipts whose money is not on the bank statement saved for that day. */
export async function receiptsWithoutBankLine(db: Db) {
  const [spans] = await db.query("SELECT bankAccountId, DATE_FORMAT(MIN(txnDate), '%Y-%m-%d') AS first, DATE_FORMAT(MAX(txnDate), '%Y-%m-%d') AS last FROM `bank_statement_lines` GROUP BY bankAccountId");
  if (!(spans as any[]).length) return [];
  const spanOf = new Map((spans as any[]).map((row) => [String(row.bankAccountId), row]));
  const from = (spans as any[]).map((row) => String(row.first)).sort()[0];
  return (await freeReceipts(db, from)).filter((receipt) => { const span = spanOf.get(receipt.bankAccountId); return receipt.status === "Approved" && span && receipt.date >= span.first && receipt.date <= span.last; })
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 500).map((receipt) => ({ ...receipt, net: receipt.net / 100 }));
}
