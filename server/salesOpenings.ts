import type mysql from "mysql2/promise";

// Opening balances (owner, 18-Dec-2026): one row per group, company and "as on" date, because a company that
// buys from both groups has a separate balance in each set of books, and Companies Master has room for only one.
// More dates can be added later (for example 01-04-2026); dues on a date start from the latest opening on or
// before it. The first set comes from the old Sales Analysis sheet's two COMPANY DETAILS tabs, as on 01-04-2025.

export const OPENING_GROUPS = ["LNKI-LNCB", "LNPI"];
const s = (value: unknown) => String(value ?? "").trim();
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const openingKey = (value: unknown) => s(value).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "").slice(0, 191);

let ready: Promise<void> | null = null;
export function ensureOpeningTable(db: mysql.Pool) {
  if (!ready) {
    ready = db.query(`CREATE TABLE IF NOT EXISTS \`salesopenings\` (
      \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`grp\` VARCHAR(20) NOT NULL, \`asOn\` DATE NOT NULL, \`nameKey\` VARCHAR(191) NOT NULL,
      \`companyName\` VARCHAR(255) NOT NULL, \`openingBalance\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`openingOverdue\` DECIMAL(15,2) NOT NULL DEFAULT 0,
      \`paymentTerms\` INT NULL, \`source\` VARCHAR(40) NULL, \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL,
      UNIQUE KEY \`uq_salesopenings\` (\`grp\`, \`nameKey\`, \`asOn\`)
    ) DEFAULT CHARSET=utf8mb4`).then(() => undefined).catch((error) => { ready = null; throw error; });
  }
  return ready;
}

const money = (value: unknown, where: string) => {
  const text = s(value).replace(/,/g, "");
  if (!text || text === "-") return 0;
  const n = Number(text);
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new Error(`${where}: "${s(value)}" is not an amount.`);
  return Math.round(n * 100) / 100;
};

/** Checks a set of openings for one group and date; throws a readable message. */
export function prepareOpenings(body: any) {
  const group = s(body?.group);
  if (!OPENING_GROUPS.includes(group)) throw new Error("Group is not valid.");
  const asOn = s(body?.asOn);
  if (!isDate(asOn) || asOn < "2020-04-01") throw new Error("As-on date is not valid.");
  const sent: any[] = Array.isArray(body?.rows) ? body.rows : [];
  if (!sent.length || sent.length > 5000) throw new Error("No opening balances received.");
  const seen = new Map<string, any>();
  for (const [index, line] of sent.entries()) {
    const name = s(line?.company).slice(0, 255);
    const key = openingKey(name);
    if (!key || /^companyname$/.test(key)) continue;
    const where = name || `row ${index + 1}`;
    const termsText = s(line?.terms);
    const terms = termsText === "" || termsText === "-" ? null : Number(termsText);
    if (terms !== null && (!Number.isInteger(terms) || terms < 0 || terms > 365)) throw new Error(`${where}: payment terms "${termsText}" is not a number of days.`);
    seen.set(key, { key, name, opening: money(line?.opening, where), overdue: money(line?.overdue, where), terms });
  }
  if (!seen.size) throw new Error("No opening balances received.");
  return { group, asOn, rows: Array.from(seen.values()), replace: body?.replace === true, source: s(body?.source).slice(0, 40) || "app" };
}

export async function saveOpenings(db: mysql.Pool, prepared: ReturnType<typeof prepareOpenings>, by: string) {
  await ensureOpeningTable(db);
  const at = new Date().toISOString();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    if (prepared.replace) await conn.query("DELETE FROM `salesopenings` WHERE grp = ? AND asOn = ?", [prepared.group, prepared.asOn]);
    const values = prepared.rows.map((row) => [prepared.group, prepared.asOn, row.key, row.name, row.opening, row.overdue, row.terms, prepared.source, by, at]);
    for (let i = 0; i < values.length; i += 500) {
      await conn.query(
        "INSERT INTO `salesopenings` (grp, asOn, nameKey, companyName, openingBalance, openingOverdue, paymentTerms, source, updatedBy, updatedAt) VALUES ? ON DUPLICATE KEY UPDATE companyName = VALUES(companyName), openingBalance = VALUES(openingBalance), openingOverdue = VALUES(openingOverdue), paymentTerms = VALUES(paymentTerms), source = VALUES(source), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)",
        [values.slice(i, i + 500)]);
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
  const total = prepared.rows.reduce((sum, row) => sum + row.opening, 0);
  return { ok: true, group: prepared.group, asOn: prepared.asOn, companies: prepared.rows.length, opening: Math.round(total * 100) / 100 };
}

export type Opening = { key: string; name: string; asOn: string; opening: number; overdue: number; terms: number | null };

/** For each company, the latest opening of the group on or before the date. */
export async function openingsOn(db: mysql.Pool, group: string, date: string) {
  await ensureOpeningTable(db);
  const [rows] = await db.query(
    "SELECT nameKey, companyName, DATE_FORMAT(asOn, '%Y-%m-%d') AS asOn, openingBalance, openingOverdue, paymentTerms FROM `salesopenings` WHERE grp = ? AND asOn <= ? ORDER BY asOn",
    [group, date]);
  const out = new Map<string, Opening>();
  for (const row of rows as any[]) {
    out.set(row.nameKey, { key: row.nameKey, name: row.companyName, asOn: row.asOn, opening: Number(row.openingBalance), overdue: Number(row.openingOverdue), terms: row.paymentTerms === null ? null : Number(row.paymentTerms) });
  }
  return out;
}

// ---------- dues ----------
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const dmy = (date: string) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);
/** Invoice numbers as receipts write them: "LNCB2/26-27/1418" in full, or the running number alone. */
const invFull = (value: unknown) => s(value).toUpperCase().replace(/\s/g, "");
const invTail = (value: unknown) => { const m = s(value).match(/(\d+)\s*$/); return m ? String(Number(m[1])) : ""; };
const onAccount = (invNo: string) => { const v = invFull(invNo).replace(/\./g, ""); return !v || v === "-" || /^ON(A\/?C|ACCOUNT)$/.test(v); };

export type Due = { name: string; dues: number; notDue: number; overdue: number; overdue7: number; onAccount: number; terms: number; from: string };

/**
 * Dues of every company on a date, as the old LNKI-LNCB REPORT works them out:
 *  total dues = opening + sales (with GST, less credit notes) - collections, both from the opening's date;
 *  not due    = what is still open on invoices dated within the payment terms (invoice less its credit notes and
 *               the receipts against it, matched by invoice number and company);
 *  overdue    = total dues - not due (never below 0); overdue in 7 days uses invoices within terms - 7 days.
 */
export async function duesOn(db: mysql.Pool, opts: { group: string; firms: string[]; date: string; openings: Map<string, Opening>; termsOf: (key: string) => number; own: (key: string) => boolean }) {
  const { group, firms, date, openings } = opts;
  const starts = Array.from(openings.values()).map((o) => o.asOn).sort();
  const first = starts[0];
  const [[range]] = await db.query("SELECT DATE_FORMAT(MIN(voucherDate), '%Y-%m-%d') AS first FROM `salesanalysis` WHERE firm IN (?)", [firms]) as any;
  const salesFrom = s(range?.first);
  if (!first) return { ready: false, reason: "no opening balances are entered for this group (Opening Balances page).", salesFrom, openingDate: "", rows: new Map<string, Due>() };
  if (!salesFrom || salesFrom > first) {
    return { ready: false, reason: `they start from the opening balances as on ${dmy(first)}, so they need sales from that date. Sales in the app start ${salesFrom ? dmy(salesFrom) : "nowhere"}; they show once the earlier sales are synced.`, salesFrom, openingDate: first, rows: new Map<string, Due>() };
  }
  const [lines] = await db.query(
    `SELECT entryType AS type, party, voucherNo, originalInvoiceNo AS orig, DATE_FORMAT(voucherDate, '%Y-%m-%d') AS d, SUM(voucherTotal) AS total
     FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL AND voucherDate BETWEEN ? AND ? GROUP BY entryType, party, voucherNo, orig, d, firm, financialYear`,
    [firms, first, date]);
  const [receipts] = await db.query(
    "SELECT party, invNo, DATE_FORMAT(receiptDate, '%Y-%m-%d') AS d, collection FROM `salesreceipts` WHERE grp = ? AND receiptDate BETWEEN ? AND ?", [group, first, date]);
  type Inv = { d: string; open: number };
  const per = new Map<string, { sales: number; col: number; onAcc: number; invs: Map<string, Inv>; tails: Map<string, Inv[]> }>();
  const startOf = (key: string) => openings.get(key)?.asOn || first;
  const names = new Map<string, string>();
  const get = (key: string, name?: string) => {
    if (name && !names.has(key)) names.set(key, s(name));
    let p = per.get(key);
    if (!p) { p = { sales: 0, col: 0, onAcc: 0, invs: new Map(), tails: new Map() }; per.set(key, p); }
    return p;
  };
  const credits: any[] = [];
  for (const line of lines as any[]) {
    const key = openingKey(line.party);
    if (!key || opts.own(key) || line.d < startOf(key)) continue;
    const p = get(key, line.party);
    const total = Number(line.total || 0);
    if (line.type === "Credit Note") { p.sales -= total; credits.push({ key, line, total }); continue; }
    p.sales += total;
    const inv = { d: line.d, open: total };
    p.invs.set(invFull(line.voucherNo), inv);
    const tail = invTail(line.voucherNo);
    if (tail) p.tails.set(tail, [...(p.tails.get(tail) || []), inv]);
  }
  const find = (p: ReturnType<typeof get>, invNo: string, before: string) => {
    const exact = p.invs.get(invFull(invNo));
    if (exact) return exact;
    const list = (p.tails.get(invTail(invNo)) || []).filter((inv) => inv.d <= before);
    return list.length ? list[list.length - 1] : null;
  };
  for (const { key, line, total } of credits) {
    const p = get(key);
    const inv = line.orig ? find(p, line.orig, line.d) : null;
    if (inv) inv.open -= total; else p.onAcc += total;
  }
  for (const r of receipts as any[]) {
    const key = openingKey(r.party);
    if (!key || opts.own(key) || r.d < startOf(key)) continue;
    const p = get(key, r.party);
    const amount = Number(r.collection || 0);
    p.col += amount;
    // As the old sheet: on account = receipts written "-" or "ON A/C". A receipt naming an invoice that is not found still lowers the dues.
    if (onAccount(r.invNo)) { p.onAcc += amount; continue; }
    const inv = find(p, r.invNo, r.d);
    if (inv) inv.open -= amount;
  }
  const rows = new Map<string, Due>();
  for (const key of new Set([...openings.keys(), ...per.keys()])) {
    if (opts.own(key)) continue;
    const p = per.get(key);
    const o = openings.get(key);
    const terms = o?.terms ?? opts.termsOf(key);
    const dues = round2((o?.opening || 0) + (p?.sales || 0) - (p?.col || 0));
    const within = (from: string) => { let sum = 0; for (const inv of p?.invs.values() || []) if (inv.d >= from) sum += Math.max(0, inv.open); return sum; };
    const notDue = round2(within(addDays(date, -terms)));
    const notDue7 = round2(within(addDays(date, 7 - terms)));
    rows.set(key, { name: o?.name || names.get(key) || key, dues, notDue, overdue: round2(Math.max(0, dues - notDue)), overdue7: round2(Math.max(0, dues - notDue7)), onAccount: round2(p?.onAcc || 0), terms, from: o?.asOn || first });
  }
  return { ready: true, reason: "", salesFrom, openingDate: first, rows };
}
