/**
 * Credit notes set against a customer's deduction (owner, 29-Dec-2026).
 *
 * The credit notes are the ones in Tally, as they come into Sales Analysis (table salesanalysis, entryType Credit Note).
 * A payment advice that takes off a credit note is linked with it: by itself when the number (ours, or the customer's
 * own note no. kept as the Tally reference) and the amount are the same, otherwise picked by the accountant. The credit
 * note is already in Tally, so it is only adjusted, never posted again. A credit note cannot be used beyond its amount.
 * A deduction with no credit note is "credit note pending" until one is linked or it is marked as not needed.
 */
import { normalizeParty } from "./aiOrders.js";
const num = (value) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const money = (value) => Math.round(value * 100) / 100;
const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const loose = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** From the database (JSON text), the browser or the AI: only the expected fields. */
export function readNotes(value) {
    let body = value;
    if (typeof value === "string") {
        try {
            body = JSON.parse(value);
        }
        catch {
            body = null;
        }
    }
    const list = Array.isArray(body?.items) ? body.items : [];
    return {
        items: list.slice(0, 20).map((item) => ({ key: clip(item?.key, 191), no: clip(item?.no, 100), written: clip(item?.written, 100), amount: money(Math.abs(num(item?.amount))) })).filter((item) => item.key || item.written),
        none: body?.none === true,
    };
}
export const notesJson = (notes) => (notes.items.length || notes.none ? JSON.stringify(notes) : null);
export const linkedAmount = (notes) => money(notes.items.reduce((sum, item) => sum + (item.key ? item.amount : 0), 0));
/** The deduction of a line that no credit note covers yet. */
export const pendingAmount = (line) => { const notes = readNotes(line.creditNotes); return notes.none ? 0 : Math.max(0, money(num(line.deductions) - linkedAmount(notes))); };
/** The customer's credit notes from Tally with what is still open on each. companies = the customer and its GST siblings. */
export async function loadCreditNotes(db, companies, exceptReceiptId = "", lock = false) {
    const [rows] = await db.query("SELECT firm, financialYear, voucherNo, MAX(DATE_FORMAT(voucherDate, '%Y-%m-%d')) AS noteDate, MAX(party) AS party, MAX(gstin) AS gstin, MAX(reference) AS reference, MAX(originalInvoiceNo) AS originalInvoiceNo, SUM(voucherTotal) AS total FROM `salesanalysis` WHERE entryType = 'Credit Note' AND voucherNo NOT LIKE '(blank%' GROUP BY firm, financialYear, voucherNo").catch((error) => { if (error?.code === "ER_NO_SUCH_TABLE")
        return [[]]; throw error; });
    const gst = new Set(companies.map((company) => loose(company.gstNo)).filter((value) => value.length === 15));
    const names = new Set(companies.map((company) => normalizeParty(company.name)).filter(Boolean));
    const mine = rows.filter((row) => gst.has(loose(row.gstin)) || names.has(normalizeParty(row.party)));
    if (!mine.length)
        return [];
    const [taken] = await db.query(`SELECT l.\`creditNotes\` FROM \`receipt_lines\` l JOIN \`receipts\` r ON r.\`id\` = l.\`receiptId\` WHERE l.\`creditNotes\` IS NOT NULL AND r.\`status\` <> 'Rejected' AND r.\`id\` <> ?${lock ? " LOCK IN SHARE MODE" : ""}`, [exceptReceiptId]);
    const used = new Map();
    for (const row of taken)
        for (const item of readNotes(row.creditNotes).items)
            if (item.key)
                used.set(item.key, (used.get(item.key) || 0) + item.amount);
    return mine.map((row) => {
        const key = `${row.firm}|CN|${row.financialYear}|${row.voucherNo}`;
        const total = money(Math.abs(num(row.total)));
        return { key, firm: String(row.firm), no: String(row.voucherNo), date: String(row.noteDate || ""), reference: String(row.reference || ""), originalInvoiceNo: String(row.originalInvoiceNo || ""), total, open: Math.max(0, money(total - (used.get(key) || 0))) };
    }).filter((note) => note.total > 0).sort((a, b) => b.date.localeCompare(a.date));
}
/** The credit notes a number on an advice can mean: ours, or the customer's own note no. kept as the reference. */
export function notesNamed(written, notes) {
    const want = loose(written);
    if (!want)
        return [];
    const same = notes.filter((note) => loose(note.no) === want || (loose(note.reference) === want && want.length >= 3));
    if (same.length)
        return same;
    // "CN-25" for LNCB2/CN/26-27/00025: the last number, when the letters do not speak against it.
    const tail = written.match(/(\d+)\D*$/)?.[1]?.replace(/^0+/, "") || "";
    return tail ? notes.filter((note) => (note.no.match(/(\d+)\D*$/)?.[1] || "").replace(/^0+/, "") === tail) : [];
}
/** Links the notes written on an advice that are sure: one credit note by that number, exactly that amount, not used yet. */
export function linkSure(value, notes) {
    const open = new Map(notes.map((note) => [note.key, note.open]));
    for (const item of value.items)
        if (item.key)
            open.set(item.key, (open.get(item.key) || 0) - item.amount);
    return {
        ...value,
        items: value.items.map((item) => {
            if (item.key || !(item.amount > 0))
                return item;
            const fits = notesNamed(item.written, notes).filter((note) => Math.abs(note.total - item.amount) < 0.01 && (open.get(note.key) || 0) >= item.amount - 0.001);
            if (fits.length !== 1)
                return item;
            open.set(fits[0].key, (open.get(fits[0].key) || 0) - item.amount);
            return { ...item, key: fits[0].key, no: fits[0].no };
        }),
    };
}
/** Why the picked credit notes of a receipt cannot stand, or "". */
export function notesProblem(lines, notes) {
    const byKey = new Map(notes.map((note) => [note.key, note]));
    const asked = new Map();
    for (const line of lines) {
        if (linkedAmount(line.creditNotes) > num(line.deductions) + 0.01)
            return "The credit notes picked are more than the deduction of that invoice line.";
        for (const item of line.creditNotes.items)
            if (item.key)
                asked.set(item.key, money((asked.get(item.key) || 0) + item.amount));
    }
    for (const [key, amount] of asked) {
        const note = byKey.get(key);
        const name = key.split("|").pop();
        if (!note)
            return `Credit note ${name} was not found among this customer's credit notes in Tally.`;
        if (amount > note.open + 0.01)
            return `Credit note ${name} has only ₹${note.open.toLocaleString("en-IN", { minimumFractionDigits: 2 })} left; the rest is already used.`;
    }
    return "";
}
