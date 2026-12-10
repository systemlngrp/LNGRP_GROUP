// Sales Audit (Audit Dashboard): app sale invoices vs Sales vouchers read
// from each firm's Tally company by TallyCodes/TallyAudit/sales_audit_sync.py.
// Shared by the server endpoint and the page.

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
};

export type SalesAuditStatus = "Matched" | "Round off" | "Value differs" | "Date differs" | "Not posted to Tally" | "Missing in Tally" | "Missing in App";

export type SalesAuditRow = {
  key: string;
  date: string;
  appInvoiceId: string;
  appInvoiceNo: string;
  tallyVoucherId: string;
  tallyVoucherNo: string;
  party: string;
  appDate: string;
  tallyDate: string;
  appValue: number | null;
  tallyValue: number | null;
  difference: number;
  status: SalesAuditStatus;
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

export function computeSalesAudit(appInvoices: SalesAuditAppInvoice[], vouchers: SalesAuditTallyVoucher[], from: string, to: string): SalesAuditResult {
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
    const voucher =
      take(byRemote.get(invoice.id)) ||
      take(invoice.tallyInvId ? byGuid.get(norm(invoice.tallyInvId)) : undefined) ||
      take(invoice.tallyInvNo ? byNumber.get(norm(invoice.tallyInvNo)) : undefined) ||
      take(!invoice.tallyInvNo && invoice.invoiceNo ? byNumber.get(norm(invoice.invoiceNo)) : undefined);
    if (voucher) used.add(voucher.id);
    const appValue = round2(invoice.value);
    const tallyValue = voucher ? round2(voucher.amount) : null;
    let status: SalesAuditStatus;
    if (voucher) {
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
      party: invoice.companyName || voucher?.partyName || "",
      appDate: invoice.date,
      tallyDate: voucher?.voucherDate || "",
      appValue,
      tallyValue,
      difference: round2((tallyValue || 0) - appValue),
      status,
    });
  });

  vouchers.forEach((voucher) => {
    if (used.has(voucher.id) || !inRange(voucher.voucherDate)) return;
    const tallyValue = round2(voucher.amount);
    rows.push({
      key: `tally-${voucher.id}`,
      date: voucher.voucherDate,
      appInvoiceId: "",
      appInvoiceNo: "",
      tallyVoucherId: voucher.id,
      tallyVoucherNo: voucher.voucherNo,
      party: voucher.partyName,
      appDate: "",
      tallyDate: voucher.voucherDate,
      appValue: null,
      tallyValue,
      difference: tallyValue,
      status: "Missing in App",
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
