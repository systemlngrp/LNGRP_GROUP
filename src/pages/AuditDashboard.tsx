import React, { useCallback, useEffect, useMemo, useState } from "react";
import { getDataAuthHeaders } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { orderedFirmTabs } from "../components/FirmTabs";
import { ExcelExport } from "../components/ExcelExport";
import { formatDate } from "../lib/serial";
import { cn } from "../lib/utils";
import {
  computeSalesAuditByFirm,
  planTallyRateFix,
  type TallyRateFixPlan,
  salesAuditDateRange,
  type SalesAuditAppInvoice,
  type SalesAuditDetail,
  type SalesAuditReasonType,
  type SalesAuditRow,
  type SalesAuditStatus,
  type SalesAuditTallyVoucher,
} from "../lib/reports/salesAudit";

/**
 * Audit Dashboard — Sales only (for now): app sale invoices vs the Sales
 * vouchers in each firm's Tally company, day-wise and invoice-wise.
 * The Tally side is uploaded by TallyCodes/TallyAudit/sales_audit_sync.py on
 * the Tally PC (last 15 days, every 15 minutes). The earlier all-time audit
 * (Invoice / Consumption / Manufacturing / Debit Note) is kept in
 * AuditDashboardLegacy.tsx to bring back one at a time.
 */

type SyncInfo = { firmId: string; fromDate: string; toDate: string; voucherCount: number; syncedAt: string; lastError: string; lastErrorAt: string; computer: string };
type FirmInfo = { id: string; firmName: string; shortName: string; tallyPortNo: string };
type ApiResult = { firms: FirmInfo[]; invoices: SalesAuditAppInvoice[]; vouchers: SalesAuditTallyVoucher[]; sync: SyncInfo[] };

const STATUSES: SalesAuditStatus[] = ["Value differs", "Other firm Tally", "Round off", "Missing in Tally", "Missing in App", "Date differs", "Matched"];
const STATUS_STYLE: Record<SalesAuditStatus, string> = {
  Matched: "border-emerald-800 bg-emerald-50 text-emerald-700",
  "Round off": "border-sky-800 bg-sky-50 text-sky-800",
  "Other firm Tally": "border-purple-800 bg-purple-50 text-purple-800",
  "Value differs": "border-red-800 bg-red-50 text-red-700",
  "Missing in Tally": "border-red-800 bg-red-50 text-red-700",
  "Missing in App": "border-red-800 bg-red-50 text-red-700",
  "Not posted to Tally": "border-amber-700 bg-amber-50 text-amber-800",
  "Date differs": "border-amber-700 bg-amber-50 text-amber-800",
};

const money = (value: number | null) => (value == null ? "-" : Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const count = (value: number) => Number(value || 0).toLocaleString("en-IN");
function syncTime(value: string) {
  const parsed = new Date(value);
  if (!value || Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
}

const TH = "px-3 py-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-700";
const TD = "px-3 py-2 text-xs font-bold text-slate-900";

export function AuditDashboard() {
  const { user } = useAuth();
  const isAdmin = String((user as any)?.role || "") === "Admin";
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState("");
  const initial = useMemo(() => salesAuditDateRange(), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [data, setData] = useState<ApiResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [firmTab, setFirmTab] = useState("");
  const [selectedDay, setSelectedDay] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "issues" | SalesAuditStatus>("issues");
  const [reasonFilter, setReasonFilter] = useState<"" | SalesAuditReasonType>("");
  const [openRow, setOpenRow] = useState("");

  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/sales-audit?from=${from}&to=${to}`, { headers: getDataAuthHeaders(false) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
      setData(body as ApiResult);
    } catch (loadError) {
      setError((loadError as Error).message || "Could not load the sales audit.");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 120000);
    return () => window.clearInterval(timer);
  }, [load]);

  // One result per firm: each firm's invoices go to its own Tally company.
  const perFirm = useMemo(() => {
    if (!data) return new Map<string, ReturnType<typeof computeSalesAuditByFirm> extends Map<string, infer R> ? R : never>();
    const firmIds = new Set<string>([...data.firms.filter((firm) => firm.tallyPortNo).map((firm) => firm.id), ...data.invoices.map((row) => row.firmId), ...data.vouchers.map((row) => row.firmId)]);
    // Owner, 12-Dec-2026: the App side is only invoices successfully posted to Tally.
    return computeSalesAuditByFirm(data.invoices.filter((row) => row.postedToTally), data.vouchers, from, to, Array.from(firmIds).filter(Boolean));
  }, [data, from, to]);

  const tabs = useMemo(() => orderedFirmTabs((data?.firms || []).filter((firm) => perFirm.has(firm.id))), [data, perFirm]);
  const activeFirmId = tabs.some((tab) => tab.id === firmTab) ? firmTab : tabs[0]?.id || "";
  const result = perFirm.get(activeFirmId);
  const sync = data?.sync.find((row) => row.firmId === activeFirmId);
  const activeFirmName = tabs.find((tab) => tab.id === activeFirmId)?.label || "";
  const notPostedCount = useMemo(() => (data?.invoices || []).filter((row) => row.firmId === activeFirmId && !row.postedToTally && row.date >= from && row.date <= to).length, [activeFirmId, data, from, to]);
  const firmLabel = (firmId: string) => orderedFirmTabs((data?.firms || []).filter((firm) => firm.id === firmId))[0]?.label || "other firm";

  useEffect(() => setSelectedDay(""), [activeFirmId, from, to]);

  const outsideSync = sync?.fromDate && (from < sync.fromDate || to > sync.toDate);
  const rows = useMemo(
    () =>
      (result?.rows || []).filter((row) => {
        if (selectedDay && row.date !== selectedDay) return false;
        if (reasonFilter && !row.reasons.some((reason) => reason.type === reasonFilter)) return false;
        if (statusFilter === "issues") return row.status !== "Matched" && row.status !== "Round off";
        return !statusFilter || row.status === statusFilter;
      }),
    [reasonFilter, result, selectedDay, statusFilter]
  );
  const reasonCounts = useMemo(() => {
    const counts = new Map<string, number>();
    (result?.rows || [])
      .filter((row) => !selectedDay || row.date === selectedDay)
      .forEach((row) => new Set(row.reasons.map((reason) => reason.type)).forEach((type) => counts.set(type, (counts.get(type) || 0) + 1)));
    return counts;
  }, [result, selectedDay]);
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    (result?.rows || []).filter((row) => !selectedDay || row.date === selectedDay).forEach((row) => counts.set(row.status, (counts.get(row.status) || 0) + 1));
    return counts;
  }, [result, selectedDay]);
  const issueCount = Array.from(statusCounts.entries()).reduce((sum, [status, value]) => sum + (status === "Matched" || status === "Round off" ? 0 : value), 0);
  const roundOffRows = useMemo(() => (result?.rows || []).filter((row) => row.status === "Round off" && row.appInvoiceId && row.tallyVoucherId), [result]);

  const dateRows = useMemo(() => (result?.rows || []).filter((row) => row.status === "Date differs" && row.appInvoiceId && row.tallyVoucherId), [result]);

  const applyTallyDate = async () => {
    if (!dateRows.length || applying) return;
    const ok = window.confirm(
      `Change the invoice date of ${dateRows.length} ${activeFirmName} invoice(s) to the date in Tally?\n\n${dateRows.slice(0, 15).map((row) => `${row.appInvoiceNo}: ${formatDate(row.appDate)} -> ${formatDate(row.tallyDate)}`).join("\n")}${dateRows.length > 15 ? "\n…" : ""}\n\nOnly within the same financial year. Each change is logged.`
    );
    if (!ok) return;
    setApplying(true);
    setNotice("");
    try {
      const response = await fetch("/api/sales-audit/apply-tally-date", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
        body: JSON.stringify({ pairs: dateRows.map((row) => ({ invoiceId: row.appInvoiceId, voucherId: row.tallyVoucherId })) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
      const skipped = (body.skipped || []) as Array<{ invoiceNo?: string; reason: string }>;
      setNotice(`Invoice date updated to Tally date on ${(body.updated || []).length} invoice(s).${skipped.length ? ` Skipped ${skipped.length}: ${skipped.map((item) => `${item.invoiceNo || "?"} (${item.reason})`).join(", ")}` : ""}`);
      await load();
    } catch (applyError) {
      setNotice(`Could not update dates: ${(applyError as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  const ratePlans = useMemo(() => (result?.rows || []).map(planTallyRateFix).filter(Boolean) as TallyRateFixPlan[], [result]);
  const [rateDialog, setRateDialog] = useState<null | { updated: any[]; skipped: any[]; plans: TallyRateFixPlan[] }>(null);

  const callRateFix = async (plans: TallyRateFixPlan[], preview: boolean) => {
    const response = await fetch("/api/sales-audit/apply-tally-rate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
      body: JSON.stringify({
        preview,
        plans: plans.map((plan) => ({ invoiceId: plan.invoiceId, voucherId: plan.voucherId, interState: plan.interState, lines: plan.lines.map((line) => ({ lineId: line.lineId, rate: line.newRate, gstRate: line.newGstRate })) })),
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
    return body as { updated: any[]; skipped: any[] };
  };

  const previewRateFix = async () => {
    if (!ratePlans.length || applying) return;
    setApplying(true);
    setNotice("");
    try {
      const ready = ratePlans.filter((plan) => !plan.problem);
      const body = ready.length ? await callRateFix(ready, true) : { updated: [], skipped: [] };
      const clientSkipped = ratePlans.filter((plan) => plan.problem).map((plan) => ({ invoiceNo: plan.invoiceNo, reason: plan.problem }));
      setRateDialog({ updated: body.updated || [], skipped: [...clientSkipped, ...(body.skipped || [])], plans: ready });
    } catch (previewError) {
      setNotice(`Could not prepare the GST % update: ${(previewError as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  const confirmRateFix = async () => {
    if (!rateDialog) return;
    const ids = new Set(rateDialog.updated.map((item) => item.invoiceId));
    const plans = rateDialog.plans.filter((plan) => ids.has(plan.invoiceId));
    if (!plans.length) return setRateDialog(null);
    setApplying(true);
    try {
      const body = await callRateFix(plans, false);
      setNotice(`GST % updated from Tally on ${(body.updated || []).length} invoice(s).${body.skipped?.length ? ` Skipped ${body.skipped.length}.` : ""}`);
      setRateDialog(null);
      await load();
    } catch (applyError) {
      setNotice(`Could not update GST %: ${(applyError as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  const applyRoundOff = async () => {
    if (!roundOffRows.length || applying) return;
    const ok = window.confirm(
      `Change the round off of ${roundOffRows.length} ${activeFirmName} invoice(s) so the app value equals Tally?\n\nOnly invoices that differ from Tally by less than Rs 1 are changed. Each change is logged.`
    );
    if (!ok) return;
    setApplying(true);
    setNotice("");
    try {
      const response = await fetch("/api/sales-audit/apply-round-off", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
        body: JSON.stringify({ pairs: roundOffRows.map((row) => ({ invoiceId: row.appInvoiceId, voucherId: row.tallyVoucherId })) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
      const skipped = (body.skipped || []) as Array<{ invoiceNo?: string; reason: string }>;
      setNotice(`Round off updated on ${(body.updated || []).length} invoice(s).${skipped.length ? ` Skipped ${skipped.length}: ${skipped.map((item) => `${item.invoiceNo || "?"} (${item.reason})`).join(", ")}` : ""}`);
      await load();
    } catch (applyError) {
      setNotice(`Could not update round off: ${(applyError as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  const exportRows = useMemo(
    () =>
      (result?.rows || []).map((row) => ({
        Firm: activeFirmName,
        Date: row.date,
        "App Invoice No": row.appInvoiceNo,
        "Tally Voucher No": row.tallyVoucherNo,
        "Tally Company": row.tallyFirmId ? firmLabel(row.tallyFirmId) : activeFirmName,
        Party: row.party,
        "App Date": row.appDate,
        "Tally Date": row.tallyDate,
        "App Value": row.appValue ?? "",
        "Tally Value": row.tallyValue ?? "",
        Difference: row.difference,
        Status: row.status,
        Reason: row.reasons.map((reason) => `${reason.type}: ${reason.text}`).join(" | "),
      })),
    [activeFirmName, result]
  );

  const totals = result?.totals;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border-2 border-slate-900 bg-white p-4 shadow-[4px_4px_0px_0px_rgba(15,23,42,1)]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-xl font-black uppercase tracking-tight text-slate-950 md:text-2xl">Audit Dashboard — Sales</h2>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[10px] font-black uppercase text-slate-600">
              From
              <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="mt-1 block rounded border-2 border-black px-2 py-1.5 text-sm" />
            </label>
            <label className="text-[10px] font-black uppercase text-slate-600">
              To
              <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="mt-1 block rounded border-2 border-black px-2 py-1.5 text-sm" />
            </label>
            <button type="button" onClick={() => { const range = salesAuditDateRange(); setFrom(range.from); setTo(range.to); }} className="rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase hover:bg-slate-100">
              Last 15 days
            </button>
            <button type="button" onClick={() => void load()} disabled={loading} className="rounded border-2 border-black bg-indigo-700 px-3 py-2 text-xs font-black uppercase text-white disabled:opacity-60">
              {loading ? "Loading…" : "Refresh"}
            </button>
            <ExcelExport data={exportRows} fileName={`Sales_Audit_${activeFirmName}_${from}_${to}`} sheetName="Sales Audit" className="h-9 px-3 text-xs" />
          </div>
        </div>
      </section>

      {error ? <div className="rounded border-2 border-red-900 bg-red-50 px-3 py-2 text-sm font-bold text-red-800">{error}</div> : null}
      {notice ? <div className="rounded border-2 border-sky-900 bg-sky-50 px-3 py-2 text-sm font-bold text-sky-900">{notice}</div> : null}

      <div className="flex flex-wrap gap-1 border-b-2 border-black" role="tablist">
        {tabs.map((tab) => {
          const active = tab.id === activeFirmId;
          const issues = perFirm.get(tab.id)?.totals.issues || 0;
          return (
            <button key={tab.id} type="button" title={tab.name} onClick={() => setFirmTab(tab.id)} className={`rounded-t border-2 border-b-0 border-black px-4 py-2 text-sm font-black uppercase tracking-wide ${active ? "bg-indigo-700 text-white" : "bg-white text-black hover:bg-indigo-50"}`}>
              {tab.label}
              <span className={`ml-1 rounded px-1.5 py-0.5 text-xs ${issues ? "bg-red-600 text-white" : active ? "bg-white text-indigo-700" : "bg-slate-200 text-black"}`}>{issues ? `${count(issues)} issues` : "OK"}</span>
            </button>
          );
        })}
      </div>

      {data ? (
        <div className={cn("rounded border-2 px-3 py-2 text-xs font-bold", sync?.syncedAt && !sync.lastError ? "border-slate-900 bg-slate-50 text-slate-700" : "border-red-900 bg-red-50 text-red-800")}>
          {sync?.syncedAt ? (
            <>Tally last read: {syncTime(sync.syncedAt)} — {formatDate(sync.fromDate)} to {formatDate(sync.toDate)}, {count(sync.voucherCount)} Sales vouchers{sync.computer ? ` (${sync.computer})` : ""}.</>
          ) : (
            <>Tally has not been read for this firm yet. Run sales_audit_sync on the Tally PC.</>
          )}
          {sync?.lastError ? <div className="mt-1 text-red-700">Last attempt {syncTime(sync.lastErrorAt)} failed: {sync.lastError}</div> : null}
          {outsideSync ? <div className="mt-1 text-amber-800">The selected dates go beyond what was read from Tally ({formatDate(sync!.fromDate)} to {formatDate(sync!.toDate)}); Tally figures outside it show as 0.</div> : null}
        </div>
      ) : null}

      {totals ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          {[
            { label: "App invoices", value: `${count(totals.appCount)} | ${money(totals.appValue)}` },
            { label: "Tally vouchers", value: `${count(totals.tallyCount)} | ${money(totals.tallyValue)}` },
            { label: "Difference (Tally − App)", value: money(totals.difference), bad: Math.abs(totals.difference) >= 0.01 },
            { label: "Not yet posted (not compared)", value: count(notPostedCount), warn: notPostedCount > 0 },
            { label: "Round off (< Rs 1)", value: count(totals.roundOff), warn: totals.roundOff > 0 },
            { label: "Issues", value: count(totals.issues), bad: totals.issues > 0 },
          ].map((tile) => (
            <div key={tile.label} className={cn("rounded-lg border-2 border-slate-900 bg-white px-3 py-2", tile.bad && "border-red-800 bg-red-50", tile.warn && "border-amber-700 bg-amber-50")}>
              <div className="text-[10px] font-black uppercase tracking-wide text-slate-600">{tile.label}</div>
              <div className={cn("mt-1 text-base font-black text-slate-950", tile.bad && "text-red-700")}>{tile.value}</div>
            </div>
          ))}
        </div>
      ) : null}

      <section className="overflow-hidden rounded-xl border-2 border-slate-900 bg-white shadow-[4px_4px_0px_0px_rgba(15,23,42,1)]">
        <div className="border-b-2 border-slate-900 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-3 py-2 text-[11px] font-black uppercase tracking-[0.16em] text-white">Day-wise (click a day to see its invoices)</div>
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse text-xs">
            <thead className="bg-slate-100">
              <tr className="divide-x divide-slate-900 border-b-2 border-slate-900">
                <th className={`${TH} text-left`}>Date</th>
                <th className={`${TH} text-right`}>App Count</th>
                <th className={`${TH} text-right`}>Tally Count</th>
                <th className={`${TH} text-right`}>App Value</th>
                <th className={`${TH} text-right`}>Tally Value</th>
                <th className={`${TH} text-right`}>Difference</th>
                <th className={`${TH} text-left`}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {(result?.days || []).map((day) => {
                const bad = day.issues > 0 || Math.abs(day.difference) >= 0.01;
                const active = selectedDay === day.date;
                return (
                  <tr key={day.date} onClick={() => setSelectedDay(active ? "" : day.date)} className={cn("cursor-pointer divide-x divide-slate-300 hover:bg-indigo-50", active && "bg-indigo-100")}>
                    <td className={TD}>{formatDate(day.date)}</td>
                    <td className={`${TD} text-right`}>{count(day.appCount)}</td>
                    <td className={`${TD} text-right`}>{count(day.tallyCount)}</td>
                    <td className={`${TD} text-right`}>{money(day.appValue)}</td>
                    <td className={`${TD} text-right`}>{money(day.tallyValue)}</td>
                    <td className={cn(`${TD} text-right`, Math.abs(day.difference) >= 0.01 ? "text-red-700" : "text-emerald-700")}>{money(day.difference)}</td>
                    <td className={TD}>
                      <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] font-black uppercase", bad ? STATUS_STYLE["Value differs"] : STATUS_STYLE.Matched)}>{bad ? `${day.issues || ""} Difference`.trim() : "Matched"}</span>
                    </td>
                  </tr>
                );
              })}
              {totals ? (
                <tr className="divide-x divide-slate-300 border-t-2 border-slate-900 bg-slate-100">
                  <td className={`${TD} font-black uppercase`}>Total</td>
                  <td className={`${TD} text-right font-black`}>{count(totals.appCount)}</td>
                  <td className={`${TD} text-right font-black`}>{count(totals.tallyCount)}</td>
                  <td className={`${TD} text-right font-black`}>{money(totals.appValue)}</td>
                  <td className={`${TD} text-right font-black`}>{money(totals.tallyValue)}</td>
                  <td className={cn(`${TD} text-right font-black`, Math.abs(totals.difference) >= 0.01 ? "text-red-700" : "text-emerald-700")}>{money(totals.difference)}</td>
                  <td className={TD} />
                </tr>
              ) : null}
              {!result && !loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-xs font-black uppercase text-slate-500">No data</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border-2 border-slate-900 bg-white shadow-[4px_4px_0px_0px_rgba(15,23,42,1)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-900 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-3 py-2 text-[11px] font-black uppercase tracking-[0.16em] text-white">
          <span>
            Invoice-wise {selectedDay ? `— ${formatDate(selectedDay)}` : `— ${formatDate(from)} to ${formatDate(to)}`}
            {selectedDay ? (
              <button type="button" onClick={() => setSelectedDay("")} className="ml-2 rounded bg-white px-2 py-0.5 text-[10px] text-slate-900">
                All days
              </button>
            ) : null}
          </span>
          <div className="flex flex-wrap items-center gap-2">
          {isAdmin && roundOffRows.length ? (
            <button type="button" onClick={() => void applyRoundOff()} disabled={applying} className="rounded border border-white bg-sky-600 px-2 py-1 text-[11px] font-black normal-case tracking-normal text-white hover:bg-sky-700 disabled:opacity-60">
              {applying ? "Updating…" : `Apply Tally round off in App (${count(roundOffRows.length)})`}
            </button>
          ) : null}
          {isAdmin && ratePlans.length ? (
            <button type="button" onClick={() => void previewRateFix()} disabled={applying} className="rounded border border-white bg-rose-600 px-2 py-1 text-[11px] font-black normal-case tracking-normal text-white hover:bg-rose-700 disabled:opacity-60">
              {applying ? "Working…" : `Apply Tally GST % in App (${count(ratePlans.length)})`}
            </button>
          ) : null}
          {isAdmin && dateRows.length ? (
            <button type="button" onClick={() => void applyTallyDate()} disabled={applying} className="rounded border border-white bg-amber-600 px-2 py-1 text-[11px] font-black normal-case tracking-normal text-white hover:bg-amber-700 disabled:opacity-60">
              {applying ? "Updating…" : `Apply Tally date in App (${count(dateRows.length)})`}
            </button>
          ) : null}
          {reasonCounts.size ? (
            <select value={reasonFilter} onChange={(event) => setReasonFilter(event.target.value as any)} className="rounded border border-white/40 bg-white px-2 py-1 text-[11px] font-bold normal-case tracking-normal text-slate-900">
              <option value="">All reasons</option>
              {Array.from(reasonCounts.entries()).map(([type, value]) => (
                <option key={type} value={type}>
                  {type} ({count(value)})
                </option>
              ))}
            </select>
          ) : null}
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as any)} className="rounded border border-white/40 bg-white px-2 py-1 text-[11px] font-bold normal-case tracking-normal text-slate-900">
            <option value="issues">Only issues ({count(issueCount)})</option>
            <option value="">All ({count(Array.from(statusCounts.values()).reduce((a, b) => a + b, 0))})</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status} ({count(statusCounts.get(status) || 0)})
              </option>
            ))}
          </select>
          </div>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="min-w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100">
              <tr className="divide-x divide-slate-900 border-b-2 border-slate-900">
                <th className={`${TH} text-left`}>Date</th>
                <th className={`${TH} text-left`}>App Invoice No</th>
                <th className={`${TH} text-left`}>Tally Voucher No</th>
                <th className={`${TH} text-left`}>Party</th>
                <th className={`${TH} text-right`}>App Value</th>
                <th className={`${TH} text-right`}>Tally Value</th>
                <th className={`${TH} text-right`}>Difference</th>
                <th className={`${TH} text-left`}>Status</th>
                <th className={`${TH} text-left`}>Reason (click row for lines)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-8 text-center text-xs font-black uppercase text-emerald-700">
                    {statusFilter === "issues" ? "No issues — everything matches." : "No invoices."}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <React.Fragment key={row.key}>
                  <tr onClick={() => setOpenRow(openRow === row.key ? "" : row.key)} className={cn("cursor-pointer divide-x divide-slate-300 hover:bg-indigo-50", openRow === row.key && "bg-indigo-50")}>
                    <td className={TD}>
                      {formatDate(row.date)}
                      {row.status === "Date differs" ? <div className="text-[10px] text-amber-800">Tally: {formatDate(row.tallyDate)}</div> : null}
                    </td>
                    <td className={TD}>{row.appInvoiceNo || "-"}</td>
                    <td className={TD}>
                      {row.tallyVoucherNo || "-"}
                      {row.tallyFirmId ? <div className="text-[10px] font-black text-purple-800">In {firmLabel(row.tallyFirmId)} Tally</div> : null}
                    </td>
                    <td className={TD}>{row.party || "-"}</td>
                    <td className={`${TD} text-right`}>{money(row.appValue)}</td>
                    <td className={`${TD} text-right`}>{money(row.tallyValue)}</td>
                    <td className={cn(`${TD} text-right`, Math.abs(row.difference) >= 0.01 ? "text-red-700" : "text-emerald-700")}>{money(row.difference)}</td>
                    <td className={TD}>
                      <span className={cn("inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-black uppercase", STATUS_STYLE[row.status])}>{row.status}</span>
                    </td>
                    <td className={`${TD} min-w-[260px]`}>
                      {row.reasons.length ? (
                        <ul className="space-y-0.5">
                          {row.reasons.map((reason, index) => (
                            <li key={index}>
                              <span className="mr-1 rounded bg-red-100 px-1 text-[10px] font-black uppercase text-red-800">{reason.type}</span>
                              {reason.text}
                            </li>
                          ))}
                        </ul>
                      ) : row.status === "Value differs" ? (
                        <span className="text-[11px] text-slate-500">{row.tallyDetail ? "Not found in lines" : "Run the updated Tally script to see why"}</span>
                      ) : null}
                    </td>
                  </tr>
                  {openRow === row.key ? (
                    <tr>
                      <td colSpan={9} className="bg-slate-50 px-3 py-3">
                        <CompareLines row={row} />
                      </td>
                    </tr>
                  ) : null}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {rateDialog ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !applying && setRateDialog(null)}>
          <div className="max-h-[85vh] w-full max-w-4xl overflow-auto rounded-lg border-2 border-black bg-white p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black uppercase">Apply Tally GST % in App — {activeFirmName}</h3>
            <p className="mt-1 text-xs font-semibold text-slate-600">Only the GST % becomes Tally's. Rate and qty are not changed. Taxes and totals are recalculated; if the new total is within Rs 1 of Tally the round off makes it equal, else it is rounded to the rupee. Nothing is saved until you click Apply.</p>
            <table className="mt-3 min-w-full text-xs">
              <thead className="bg-slate-100 text-[10px] uppercase">
                <tr>
                  <th className="px-2 py-1 text-left">Invoice</th>
                  <th className="px-2 py-1 text-left">GST % (old → new)</th>
                  <th className="px-2 py-1 text-right">Old total</th>
                  <th className="px-2 py-1 text-right">New total</th>
                  <th className="px-2 py-1 text-right">Tally</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rateDialog.updated.length === 0 ? (
                  <tr><td colSpan={5} className="px-2 py-3 text-center font-bold text-slate-500">No invoice can be updated automatically.</td></tr>
                ) : rateDialog.updated.map((item) => (
                  <tr key={item.invoiceId}>
                    <td className="px-2 py-1 font-bold">{item.invoiceNo}<div className="text-[10px] text-slate-500">{item.tallyVoucherNo}</div></td>
                    <td className="px-2 py-1">{item.lines.map((line: any) => <div key={line.id}>{line.oldGstRate}% → <b>{line.gstRate}%</b></div>)}</td>
                    <td className="px-2 py-1 text-right">{money(item.oldTotal)}</td>
                    <td className="px-2 py-1 text-right font-black">{money(item.newTotal)}</td>
                    <td className="px-2 py-1 text-right">{money(item.tallyTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rateDialog.skipped.length ? (
              <div className="mt-3 rounded border border-amber-700 bg-amber-50 p-2 text-xs">
                <div className="font-black uppercase text-amber-800">Not changed ({rateDialog.skipped.length}) — check these by hand</div>
                {rateDialog.skipped.map((item, index) => <div key={index}>{item.invoiceNo || item.invoiceId}: {item.reason}</div>)}
              </div>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRateDialog(null)} disabled={applying} className="rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase">Cancel</button>
              <button type="button" onClick={() => void confirmRateFix()} disabled={applying || !rateDialog.updated.length} className="rounded border-2 border-black bg-rose-600 px-3 py-2 text-xs font-black uppercase text-white disabled:opacity-50">
                {applying ? "Saving…" : `Apply to ${rateDialog.updated.length} invoice(s)`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DetailBlock({ title, detail }: { title: string; detail?: SalesAuditDetail | null }) {
  if (!detail) return <div className="flex-1 rounded border border-slate-300 bg-white p-2 text-xs font-bold text-slate-500">{title}: no details{title === "Tally" ? " (run the updated Tally script)" : ""}</div>;
  const total = detail.sales + detail.cgst + detail.sgst + detail.igst + detail.other + detail.tcs + detail.roundOff;
  return (
    <div className="flex-1 overflow-x-auto rounded border border-slate-300 bg-white p-2">
      <div className="mb-1 text-[11px] font-black uppercase text-slate-700">{title}</div>
      <table className="min-w-full text-[11px]">
        <thead>
          <tr className="border-b border-slate-300 text-left text-[10px] uppercase text-slate-500">
            <th className="py-1 pr-2">Item</th>
            <th className="py-1 pr-2 text-right">Qty</th>
            <th className="py-1 pr-2 text-right">Rate</th>
            <th className="py-1 pr-2 text-right">Amount</th>
            {title === "App" ? <th className="py-1 text-right">GST %</th> : null}
          </tr>
        </thead>
        <tbody>
          {detail.items.map((line, index) => (
            <tr key={index} className="border-b border-slate-100">
              <td className="py-1 pr-2 font-bold">{line.name}</td>
              <td className="py-1 pr-2 text-right">{Number(line.qty || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
              <td className="py-1 pr-2 text-right">{Number(line.rate || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
              <td className="py-1 pr-2 text-right">{money(line.amount)}</td>
              {title === "App" ? <td className="py-1 text-right">{line.gstRate ?? "-"}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-2 gap-x-4 text-[11px] font-bold sm:grid-cols-4">
        <span>Taxable: {money(detail.sales)}</span>
        <span>CGST: {money(detail.cgst)}</span>
        <span>SGST: {money(detail.sgst)}</span>
        <span>IGST: {money(detail.igst)}</span>
        <span>Other charges: {money(detail.other)}</span>
        <span>TCS: {money(detail.tcs)}</span>
        <span>Round off: {money(detail.roundOff)}</span>
        <span className="font-black">Total: {money(Number(total.toFixed(2)))}</span>
      </div>
      {detail.others?.length ? <div className="mt-1 text-[11px] text-slate-600">Other ledgers: {detail.others.map((other) => `${other.name} ${money(other.amount)}`).join(", ")}</div> : null}
    </div>
  );
}

function CompareLines({ row }: { row: SalesAuditRow }) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row">
      <DetailBlock title="App" detail={row.appDetail} />
      <DetailBlock title="Tally" detail={row.tallyDetail} />
    </div>
  );
}
