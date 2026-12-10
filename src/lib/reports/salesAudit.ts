// Sales Audit (Audit Dashboard): app sale invoices vs Sales vouchers read
// from each firm's Tally company by TallyCodes/TallyAudit/sales_audit_sync.py.
// Shared by the server endpoint and the page.

export type SalesAuditLine = { id?: string; name: string; qty: number; rate: number; amount: number; gstRate?: number };
/** Value split of one invoice / voucher: items' taxable value, taxes, other charges, TCS, round off. */
export type SalesAuditDetail = {
  sales: number;
  cgst: number;
  sgst: number;
  igst: number;
  other: number;
  tcs: number;
  roundOff: number;
  items: SalesAuditLine[];
  others?: Array<{ name: string; amount: number }>;
};
export type SalesAuditReasonType = "Qty" | "Rate" | "GST rate" | "GST amount" | "Item" | "Taxable value" | "Other charges" | "TCS" | "Round off";
export type SalesAuditReason = { type: SalesAuditReasonType; text: string };

export type SalesAuditAppInvoice = {
  id: string;
  firmId: string;
  invoiceNo: string;
  date: string;
  companyName: string;
  value: number;
  postedToTally: boolean;
  tallyInvNo: string;
  tallyInvId: string;
  detail?: SalesAuditDetail;
};

export type SalesAuditTallyVoucher = {
  id: string;
  firmId: string;
  voucherDate: string;
  voucherNo: string;
  voucherType: string;
  partyName: string;
  amount: number;
  guid: string;
  remoteId: string;
  detail?: SalesAuditDetail | null;
};

export type SalesAuditStatus = "Matched" | "Round off" | "Value differs" | "Other firm Tally" | "Date differs" | "Not posted to Tally" | "Missing in Tally" | "Missing in App";

export type SalesAuditRow = {
  key: string;
  date: string;
  appInvoiceId: string;
  appInvoiceNo: string;
  tallyVoucherId: string;
  tallyVoucherNo: string;
  /** Firm whose Tally holds the voucher, when it is not the invoice's own firm. */
  tallyFirmId: string;
  party: string;
  appDate: string;
  tallyDate: string;
  appValue: number | null;
  tallyValue: number | null;
  difference: number;
  status: SalesAuditStatus;
  /** Why the value differs (only for "Value differs" with Tally details). */
  reasons: SalesAuditReason[];
  appDetail?: SalesAuditDetail;
  tallyDetail?: SalesAuditDetail | null;
};

export type SalesAuditDay = {
  date: string;
  appCount: number;
  appValue: number;
  tallyCount: number;
  tallyValue: number;
  difference: number;
  issues: number;
};

export type SalesAuditResult = {
  days: SalesAuditDay[];
  rows: SalesAuditRow[];
  totals: SalesAuditDay & { notPosted: number; roundOff: number };
};

export const SALES_AUDIT_REMOTE_ID_PREFIX = "LNGRP-INV-";
export const SALES_AUDIT_DEFAULT_DAYS = 15;
/** A matched invoice differing from Tally by less than this is a round-off difference. */
export const SALES_AUDIT_ROUND_OFF_LIMIT = 1;

const round2 = (value: number) => Number(Number(value || 0).toFixed(2));
const norm = (value: unknown) => String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");

export function salesAuditDateRange(days = SALES_AUDIT_DEFAULT_DAYS, today = new Date()) {
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const from = new Date(today);
  from.setDate(from.getDate() - (days - 1));
  return { from: local(from), to: local(today) };
}

function eachDate(from: string, to: string) {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return out;
  for (let t = start; t <= end && out.length < 400; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const fmt = (value: number, digits = 2) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: digits });
const itemKey = (name: string) => String(name || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function groupLines(lines: SalesAuditLine[]) {
  const map = new Map<string, SalesAuditLine & { gstRates: Set<number> }>();
  lines.forEach((line) => {
    const key = itemKey(line.name);
    const entry = map.get(key) || { name: line.name, qty: 0, rate: 0, amount: 0, gstRates: new Set<number>() };
    entry.qty += Number(line.qty || 0);
    entry.amount += Number(line.amount || 0);
    if (line.gstRate != null) entry.gstRates.add(Number(line.gstRate));
    map.set(key, entry);
  });
  map.forEach((entry) => {
    entry.rate = entry.qty ? entry.amount / entry.qty : 0;
  });
  return map;
}

/** Works out what makes an app invoice and its Tally voucher differ. */
export function salesAuditReasons(app?: SalesAuditDetail, tally?: SalesAuditDetail | null): SalesAuditReason[] {
  if (!app || !tally) return [];
  const reasons: SalesAuditReason[] = [];
  const appItems = groupLines(app.items || []);
  const tallyItems = groupLines(tally.items || []);
  type Grouped = SalesAuditLine & { gstRates: Set<number> };
  const pairs: Array<[Grouped, Grouped]> = [];
  const leftApp: Grouped[] = [];
  const leftTally = new Map(tallyItems);
  appItems.forEach((line, key) => {
    const match = leftTally.get(key);
    if (match) {
      pairs.push([line, match]);
      leftTally.delete(key);
    } else leftApp.push(line);
  });
  // Different names on the two sides (e.g. Unit-1 -> Unit-2 posted as "Corrugated Boards"):
  // pair what is left by closest amount.
  const onlyApp: Grouped[] = [];
  leftApp.forEach((line) => {
    let bestKey = "";
    leftTally.forEach((candidate, key) => {
      if (!bestKey || Math.abs(candidate.amount - line.amount) < Math.abs(leftTally.get(bestKey)!.amount - line.amount)) bestKey = key;
    });
    if (bestKey) {
      pairs.push([line, leftTally.get(bestKey)!]);
      leftTally.delete(bestKey);
    } else onlyApp.push(line);
  });

  pairs.forEach(([a, t]) => {
    const label = itemKey(a.name) === itemKey(t.name) ? a.name : `${a.name} / Tally: ${t.name}`;
    if (Math.abs(a.qty - t.qty) >= 0.001) reasons.push({ type: "Qty", text: `${label}: App ${fmt(a.qty, 3)} / Tally ${fmt(t.qty, 3)}` });
    if (Math.abs(a.rate - t.rate) >= 0.005) reasons.push({ type: "Rate", text: `${label}: App ${fmt(a.rate, 4)} / Tally ${fmt(t.rate, 4)}` });
    else if (Math.abs(a.amount - t.amount) >= 1 && Math.abs(a.qty - t.qty) < 0.001) reasons.push({ type: "Taxable value", text: `${label}: App ${fmt(a.amount)} / Tally ${fmt(t.amount)}` });
  });
  onlyApp.forEach((line) => reasons.push({ type: "Item", text: `Only in App: ${line.name} (${fmt(line.qty, 3)} x ${fmt(line.rate, 4)} = ${fmt(line.amount)})` }));
  leftTally.forEach((line) => reasons.push({ type: "Item", text: `Only in Tally: ${line.name} (${fmt(line.qty, 3)} x ${fmt(line.rate, 4)} = ${fmt(line.amount)})` }));

  const taxableGap = round2(tally.sales - app.sales);
  if (Math.abs(taxableGap) >= 1 && !reasons.length) reasons.push({ type: "Taxable value", text: `App ${fmt(app.sales)} / Tally ${fmt(tally.sales)}` });

  const appTax = round2(app.cgst + app.sgst + app.igst);
  const tallyTax = round2(tally.cgst + tally.sgst + tally.igst);
  const taxBase = (detail: SalesAuditDetail) => detail.sales + (detail.other || 0);
  const effectiveRate = (tax: number, base: number) => (base > 0 ? Math.round((tax / base) * 1000) / 10 : 0);
  const appRates = new Set<number>();
  (app.items || []).forEach((line) => line.gstRate != null && appRates.add(Number(line.gstRate)));
  const appRate = appRates.size === 1 ? Array.from(appRates)[0] : effectiveRate(appTax, taxBase(app));
  const tallyRate = effectiveRate(tallyTax, taxBase(tally));
  const nearest = [0, 5, 12, 18, 28].reduce((best, rate) => (Math.abs(rate - tallyRate) < Math.abs(best - tallyRate) ? rate : best), 0);
  if (Math.abs(appTax - tallyTax) >= 1) {
    if (Math.abs(nearest - tallyRate) <= 0.3 && Math.abs(nearest - appRate) > 0.3) reasons.push({ type: "GST rate", text: `App ${fmt(appRate)}% / Tally ${fmt(nearest)}% (tax App ${fmt(appTax)} / Tally ${fmt(tallyTax)})` });
    else if (Math.abs(tallyTax - (taxBase(tally) * appRate) / 100) >= 1 || (app.igst > 0) !== (tally.igst > 0)) reasons.push({ type: "GST amount", text: `App ${fmt(appTax)} / Tally ${fmt(tallyTax)}${app.igst && !tally.igst ? " (App IGST, Tally CGST+SGST)" : !app.igst && tally.igst ? " (App CGST+SGST, Tally IGST)" : ""}` });
  } else if ((app.igst > 0) !== (tally.igst > 0) && (appTax || tallyTax)) {
    reasons.push({ type: "GST amount", text: app.igst > 0 ? "App IGST, Tally CGST+SGST" : "App CGST+SGST, Tally IGST" });
  }
  if (Math.abs(round2(tally.other - app.other)) >= 0.01) {
    const names = (tally.others || []).map((other) => `${other.name} ${fmt(other.amount)}`).join(", ");
    reasons.push({ type: "Other charges", text: `App ${fmt(app.other)} / Tally ${fmt(tally.other)}${names ? ` (${names})` : ""}` });
  }
  if (Math.abs(round2(tally.tcs - app.tcs)) >= 0.01) reasons.push({ type: "TCS", text: `App ${fmt(app.tcs)} / Tally ${fmt(tally.tcs)}` });
  if (Math.abs(round2(tally.roundOff - app.roundOff)) >= 0.01) reasons.push({ type: "Round off", text: `App ${fmt(app.roundOff)} / Tally ${fmt(tally.roundOff)}` });
  return reasons;
}

function voucherIndex(vouchers: SalesAuditTallyVoucher[]) {
  const byRemote = new Map<string, SalesAuditTallyVoucher>();
  const byGuid = new Map<string, SalesAuditTallyVoucher>();
  const byNumber = new Map<string, SalesAuditTallyVoucher>();
  vouchers.forEach((voucher) => {
    const remote = String(voucher.remoteId || "").trim();
    if (remote.startsWith(SALES_AUDIT_REMOTE_ID_PREFIX)) byRemote.set(remote.slice(SALES_AUDIT_REMOTE_ID_PREFIX.length), voucher);
    if (voucher.guid) byGuid.set(norm(voucher.guid), voucher);
    if (voucher.voucherNo) byNumber.set(norm(voucher.voucherNo), voucher);
  });
  return { byRemote, byGuid, byNumber };
}

/**
 * All firms together. Each invoice is first matched in its own firm's Tally; an
 * invoice not found there is looked for in the other firms' Tally by the app id,
 * the Tally id and the saved Tally voucher no (status "Other firm Tally"). A voucher
 * matched this way is not shown again as "Missing in App" in its own firm.
 */
export function computeSalesAuditByFirm(appInvoices: SalesAuditAppInvoice[], vouchers: SalesAuditTallyVoucher[], from: string, to: string, firmIds: string[]) {
  const results = new Map<string, SalesAuditResult>();
  const crossMatched = new Map<string, SalesAuditTallyVoucher>();
  const usedVoucherIds = new Set<string>();
  // Pass 1: own firm (same rules as computeSalesAudit).
  firmIds.forEach((firmId) => {
    const own = computeSalesAudit(appInvoices.filter((row) => row.firmId === firmId), vouchers.filter((row) => row.firmId === firmId), from, to);
    own.rows.forEach((row) => row.appInvoiceId && row.tallyVoucherId && usedVoucherIds.add(row.tallyVoucherId));
    results.set(firmId, own);
  });
  // Pass 2: invoices still missing, in the other firms' Tally.
  const free = vouchers.filter((voucher) => !usedVoucherIds.has(voucher.id));
  const index = voucherIndex(free);
  const take = (voucher?: SalesAuditTallyVoucher) => (voucher && !usedVoucherIds.has(voucher.id) ? voucher : undefined);
  appInvoices.forEach((invoice) => {
    const own = results.get(invoice.firmId);
    const row = own?.rows.find((item) => item.appInvoiceId === invoice.id);
    if (!row || row.tallyVoucherId) return;
    const voucher =
      take(index.byRemote.get(invoice.id)) ||
      take(invoice.tallyInvId ? index.byGuid.get(norm(invoice.tallyInvId)) : undefined) ||
      take(invoice.tallyInvNo ? index.byNumber.get(norm(invoice.tallyInvNo)) : undefined);
    if (!voucher || voucher.firmId === invoice.firmId) return;
    usedVoucherIds.add(voucher.id);
    crossMatched.set(invoice.id, voucher);
  });
  if (!crossMatched.size) return results;
  // Pass 3: rebuild each firm with the cross-firm pairs.
  firmIds.forEach((firmId) => {
    results.set(
      firmId,
      computeSalesAudit(appInvoices.filter((row) => row.firmId === firmId), vouchers.filter((row) => row.firmId === firmId), from, to, { crossMatched, usedVoucherIds })
    );
  });
  return results;
}

export function computeSalesAudit(
  appInvoices: SalesAuditAppInvoice[],
  vouchers: SalesAuditTallyVoucher[],
  from: string,
  to: string,
  cross?: { crossMatched: Map<string, SalesAuditTallyVoucher>; usedVoucherIds: Set<string> }
): SalesAuditResult {
  const inRange = (date: string) => date >= from && date <= to;
  const byRemote = new Map<string, SalesAuditTallyVoucher>();
  const byGuid = new Map<string, SalesAuditTallyVoucher>();
  const byNumber = new Map<string, SalesAuditTallyVoucher>();
  vouchers.forEach((voucher) => {
    const remote = String(voucher.remoteId || "").trim();
    if (remote.startsWith(SALES_AUDIT_REMOTE_ID_PREFIX)) byRemote.set(remote.slice(SALES_AUDIT_REMOTE_ID_PREFIX.length), voucher);
    if (voucher.guid) byGuid.set(norm(voucher.guid), voucher);
    if (voucher.voucherNo) byNumber.set(norm(voucher.voucherNo), voucher);
  });

  const used = new Set<string>();
  const rows: SalesAuditRow[] = [];
  const take = (voucher?: SalesAuditTallyVoucher) => (voucher && !used.has(voucher.id) ? voucher : undefined);

  appInvoices.forEach((invoice) => {
    const crossVoucher = cross?.crossMatched.get(invoice.id);
    const voucher =
      crossVoucher ||
      take(byRemote.get(invoice.id)) ||
      take(invoice.tallyInvId ? byGuid.get(norm(invoice.tallyInvId)) : undefined) ||
      take(invoice.tallyInvNo ? byNumber.get(norm(invoice.tallyInvNo)) : undefined) ||
      take(!invoice.tallyInvNo && invoice.invoiceNo ? byNumber.get(norm(invoice.invoiceNo)) : undefined);
    if (voucher) used.add(voucher.id);
    const appValue = round2(invoice.value);
    const tallyValue = voucher ? round2(voucher.amount) : null;
    let status: SalesAuditStatus;
    if (crossVoucher) status = "Other firm Tally";
    else if (voucher) {
      const gap = Math.abs(round2((tallyValue || 0) - appValue));
      if (gap >= SALES_AUDIT_ROUND_OFF_LIMIT) status = "Value differs";
      else if (gap >= 0.01) status = "Round off";
      else if (voucher.voucherDate && voucher.voucherDate !== invoice.date) status = "Date differs";
      else status = "Matched";
    } else status = invoice.postedToTally ? "Missing in Tally" : "Not posted to Tally";
    rows.push({
      key: `app-${invoice.id}`,
      date: invoice.date,
      appInvoiceId: invoice.id,
      appInvoiceNo: invoice.invoiceNo,
      tallyVoucherId: voucher?.id || "",
      tallyVoucherNo: voucher?.voucherNo || invoice.tallyInvNo || "",
      tallyFirmId: crossVoucher ? crossVoucher.firmId : "",
      party: invoice.companyName || voucher?.partyName || "",
      appDate: invoice.date,
      tallyDate: voucher?.voucherDate || "",
      appValue,
      tallyValue,
      difference: round2((tallyValue || 0) - appValue),
      status,
      reasons:
        voucher && (status === "Value differs" || (status === "Other firm Tally" && Math.abs(round2((tallyValue || 0) - appValue)) >= SALES_AUDIT_ROUND_OFF_LIMIT))
          ? salesAuditReasons(invoice.detail, voucher.detail)
          : [],
      appDetail: invoice.detail,
      tallyDetail: voucher?.detail,
    });
  });

  vouchers.forEach((voucher) => {
    if (used.has(voucher.id) || (cross && cross.usedVoucherIds.has(voucher.id)) || !inRange(voucher.voucherDate)) return;
    const tallyValue = round2(voucher.amount);
    rows.push({
      key: `tally-${voucher.id}`,
      date: voucher.voucherDate,
      appInvoiceId: "",
      appInvoiceNo: "",
      tallyVoucherId: voucher.id,
      tallyVoucherNo: voucher.voucherNo,
      tallyFirmId: "",
      party: voucher.partyName,
      appDate: "",
      tallyDate: voucher.voucherDate,
      appValue: null,
      tallyValue,
      difference: tallyValue,
      status: "Missing in App",
      reasons: [],
      tallyDetail: voucher.detail,
    });
  });

  rows.sort((a, b) => a.date.localeCompare(b.date) || (a.appInvoiceNo || a.tallyVoucherNo).localeCompare(b.appInvoiceNo || b.tallyVoucherNo, undefined, { numeric: true }));

  const dayMap = new Map<string, SalesAuditDay>(eachDate(from, to).map((date) => [date, { date, appCount: 0, appValue: 0, tallyCount: 0, tallyValue: 0, difference: 0, issues: 0 }]));
  const dayOf = (date: string) => {
    if (!dayMap.has(date)) dayMap.set(date, { date, appCount: 0, appValue: 0, tallyCount: 0, tallyValue: 0, difference: 0, issues: 0 });
    return dayMap.get(date)!;
  };
  rows.forEach((row) => {
    if (row.appValue != null && inRange(row.appDate)) {
      const day = dayOf(row.appDate);
      day.appCount += 1;
      day.appValue += row.appValue;
    }
    if (row.tallyValue != null && inRange(row.tallyDate)) {
      const day = dayOf(row.tallyDate);
      day.tallyCount += 1;
      day.tallyValue += row.tallyValue;
    }
    if (row.status !== "Matched" && row.status !== "Round off" && inRange(row.date)) dayOf(row.date).issues += 1;
  });
  const days = Array.from(dayMap.values())
    .map((day) => ({ ...day, appValue: round2(day.appValue), tallyValue: round2(day.tallyValue), difference: round2(day.tallyValue - day.appValue) }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const totals: SalesAuditDay & { notPosted: number; roundOff: number } = { date: "Total", appCount: 0, appValue: 0, tallyCount: 0, tallyValue: 0, difference: 0, issues: 0, notPosted: 0, roundOff: 0 };
  days.forEach((day) => {
    totals.appCount += day.appCount;
    totals.appValue = round2(totals.appValue + day.appValue);
    totals.tallyCount += day.tallyCount;
    totals.tallyValue = round2(totals.tallyValue + day.tallyValue);
    totals.issues += day.issues;
  });
  totals.difference = round2(totals.tallyValue - totals.appValue);
  totals.notPosted = rows.filter((row) => row.status === "Not posted to Tally").length;
  totals.roundOff = rows.filter((row) => row.status === "Round off" && inRange(row.date)).length;
  return { days, rows, totals };
}

export type TallyRateFixPlan = {
  invoiceId: string;
  voucherId: string;
  invoiceNo: string;
  interState: boolean;
  lines: Array<{ lineId: string; name: string; oldRate: number; newRate: number; oldGstRate: number; newGstRate: number }>;
  /** Why it cannot be fixed automatically (empty = can be fixed). */
  problem: string;
};

/** Proposed change of an app invoice's line rates and GST % to Tally's (server re-checks the total). */
export function planTallyRateFix(row: SalesAuditRow): TallyRateFixPlan | null {
  if (row.status !== "Value differs" || !row.appInvoiceId || !row.tallyVoucherId) return null;
  const types = new Set(row.reasons.map((reason) => reason.type));
  if (!types.has("Rate") && !types.has("GST rate")) return null;
  const base: TallyRateFixPlan = { invoiceId: row.appInvoiceId, voucherId: row.tallyVoucherId, invoiceNo: row.appInvoiceNo, interState: false, lines: [], problem: "" };
  const blocking = (["Qty", "Item", "Other charges", "TCS", "Taxable value"] as SalesAuditReasonType[]).filter((type) => types.has(type));
  if (blocking.length) return { ...base, problem: `Also differs in ${blocking.join(", ")}` };
  const app = row.appDetail;
  const tally = row.tallyDetail;
  if (!app || !tally) return { ...base, problem: "No details" };
  if ((app.items || []).some((line) => !line.id)) return { ...base, problem: "Invoice lines not found" };
  const appRates = new Set((app.items || []).map((line) => Number(line.gstRate || 0)));
  if (appRates.size > 1) return { ...base, problem: "More than one GST rate in the invoice" };
  const tallyTax = tally.cgst + tally.sgst + tally.igst;
  const taxBase = tally.sales + (tally.other || 0);
  const effective = taxBase > 0 ? (tallyTax / taxBase) * 100 : 0;
  const slab = [0, 5, 12, 18, 28].reduce((best, rate) => (Math.abs(rate - effective) < Math.abs(best - effective) ? rate : best), 0);
  if (Math.abs(slab - effective) > 0.3) return { ...base, problem: `Tally GST ${effective.toFixed(2)}% is not a standard rate` };
  const tallyItems = groupLines(tally.items || []);
  const appKeys = new Set((app.items || []).map((line) => itemKey(line.name)));
  const singlePair = appKeys.size === 1 && tallyItems.size === 1;
  const lines: TallyRateFixPlan["lines"] = [];
  for (const line of app.items || []) {
    const match = tallyItems.get(itemKey(line.name)) || (singlePair ? Array.from(tallyItems.values())[0] : undefined);
    if (!match || !match.qty) return { ...base, problem: `Item ${line.name} not found in Tally` };
    const newRate = Math.round((match.amount / match.qty) * 10000) / 10000;
    lines.push({ lineId: String(line.id), name: line.name, oldRate: Number(line.rate || 0), newRate, oldGstRate: Number(line.gstRate || 0), newGstRate: slab });
  }
  return { ...base, interState: tally.igst > 0 && tally.cgst === 0, lines };
}