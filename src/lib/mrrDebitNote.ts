import type { MaterialIn } from "../types";

/** Owner, 16-Dec-2026: an MRR short by more than this (invoice qty − received qty) needs a Debit Note at Accounts approval. */
export const DN_SHORTAGE_LIMIT = 40;

const num = (v: unknown) => Number(v || 0) || 0;
const linesOf = (mrr: Partial<MaterialIn>) => (Array.isArray(mrr.lines) ? mrr.lines : []) as any[];
const received = (l: any) => num(l.actualQty ?? l.qty);

/** Total invoice qty − total received qty (positive = shortage). */
export function mrrShortage(mrr: Partial<MaterialIn>) {
  const lines = linesOf(mrr);
  const inv = lines.reduce((s, l) => s + num(l.invoiceQty), 0);
  const rec = lines.reduce((s, l) => s + received(l), 0);
  return Math.round((inv - rec) * 1000) / 1000;
}

export const mrrNeedsDebitNote = (mrr: Partial<MaterialIn>) => mrrShortage(mrr) > DN_SHORTAGE_LIMIT;
export const mrrDebitNoteMissing = (mrr: Partial<MaterialIn>) => mrrNeedsDebitNote(mrr) && !String(mrr.debitNote || "").trim();

/** Line-wise shortage × invoice rate (only lines that are short). */
export function mrrDebitNoteLines(mrr: Partial<MaterialIn>) {
  return linesOf(mrr).map((l) => {
    const short = Math.max(0, num(l.invoiceQty) - received(l));
    const rate = num(l.invoiceRate ?? l.rate);
    return { itemId: String(l.itemId || ""), invoiceQty: num(l.invoiceQty), receivedQty: received(l), short, rate, amount: Math.round(short * rate * 100) / 100 };
  });
}
