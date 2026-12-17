import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Search } from "lucide-react";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import { getFirmDisplayName } from "../lib/firmDisplay";
import type { Firm } from "../types";

/** Owner, 17-Dec-2026: Daily Consumables Master, item-wise (one row per item line). */
type Line = { id: string; dailyConsumptionId: string; materialId: string; materialName: string; erp: string; qty: number; uom: string; rate: number; amount: number; issueNo: string; consumptionTransactionNo: string; date: string; firmId: string; remarks: string; tallyPostingStatus: string; tallyTimestamp?: string; tallyPostingError?: string };
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Same rule as the server's Tally status filter: posted = has a Tally timestamp.
const tallyOf = (l: Line) => {
  const st = String(l.tallyPostingStatus || "").trim().toLowerCase();
  if (st === "cancelled") return "Cancelled";
  if (st === "not applicable") return "NA";
  if (String(l.tallyTimestamp || "").trim()) return "Posted";
  if (String(l.tallyPostingError || "").trim() || st.includes("fail")) return "Failed";
  return "Pending";
};

export function DailyConsumablesItemized() {
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<Line[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [firmId, setFirmId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 100;

  useEffect(() => {
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      setLoading(true); setError("");
      const p = new URLSearchParams();
      if (firmId) p.set("firmId", firmId);
      if (fromDate) p.set("dateFrom", fromDate);
      if (toDate) p.set("dateTo", toDate);
      if (status) p.set("status", status);
      try {
        const res = await fetch(`/api/daily-consumptions/items?${p.toString()}`, { headers: getDataAuthHeaders(false), signal: ctrl.signal });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Unable to load items.");
        setRows((body.rows || []).map((r: any) => ({ ...r, qty: Number(r.qty || 0), rate: Number(r.rate || 0), amount: Number(r.amount || 0) })));
      } catch (e) { if ((e as Error).name !== "AbortError") setError((e as Error).message); } finally { setLoading(false); }
    }, 250);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [firmId, fromDate, toDate, status]);

  const firmById = useMemo(() => new Map(firms.map((f) => [f.id, f])), [firms]);
  const firmCode = (id: string) => { const f = firmById.get(id); return f ? getFirmDisplayName(f) : "-"; };
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    return rows.filter((r) => { const t = [r.issueNo, r.consumptionTransactionNo, r.materialName, r.erp, r.date, formatDate(r.date), r.remarks, firmCode(r.firmId)].join(" ").toLowerCase(); return words.every((w) => t.includes(w)); });
  }, [rows, search, firmById]);

  const { sorted, sort, toggle } = useTableSort(filtered, (r, key) => {
    switch (key) {
      case "issueNo": return r.issueNo; case "firm": return firmCode(r.firmId); case "con": return r.consumptionTransactionNo;
      case "date": return r.date; case "tally": return tallyOf(r); case "item": return r.materialName; case "erp": return r.erp;
      case "qty": return r.qty; case "uom": return r.uom; case "rate": return r.rate; case "amount": return r.amount; default: return "";
    }
  }, [firmById], null);
  useEffect(() => setPage(1), [search, firmId, fromDate, toDate, status, sort]);
  const pageRows = sorted.slice((page - 1) * pageSize, page * pageSize);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const totals = useMemo(() => ({ qty: filtered.reduce((s, r) => s + r.qty, 0), amount: filtered.reduce((s, r) => s + r.amount, 0), issues: new Set(filtered.map((r) => r.dailyConsumptionId)).size, items: new Set(filtered.map((r) => r.materialId)).size }), [filtered]);

  const exportExcel = () => {
    const data = sorted.map((r) => ({ "Issue No": r.issueNo, Firm: firmCode(r.firmId), "Consumption No": r.consumptionTransactionNo, Date: r.date, "Tally Status": tallyOf(r), Item: r.materialName, ERP: r.erp, Qty: r.qty, UOM: r.uom, Rate: r.rate, Value: Math.round(r.amount * 100) / 100, Remarks: r.remarks || "" }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), "Daily Consumables Items");
    XLSX.writeFile(book, `Daily_Consumables_Itemized_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-1.5 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const H = (label: string, key: string, align?: "right") => <th className={TH}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;
  const pill = (s: string) => s === "Posted" || s === "Completed" ? "border-green-300 bg-green-50 text-green-800" : s === "Cancelled" ? "border-slate-300 bg-slate-100 text-slate-600" : s === "Failed" ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Daily Consumables (Itemized)</h2>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[["Item Lines", sorted.length.toLocaleString("en-IN"), "bg-indigo-50 text-indigo-900"], ["Issues", totals.issues.toLocaleString("en-IN"), "bg-white"], ["Total Qty", totals.qty.toLocaleString("en-IN"), "bg-white"], ["Total Value", money(totals.amount), "bg-green-50 text-green-800"]].map(([l, v, c]) => (
          <div key={l} className={`rounded-lg border-2 border-black p-3 ${c}`}><div className="text-[11px] font-black uppercase">{l}</div><div className="text-xl font-black tabular-nums">{v}</div></div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 rounded border border-black bg-white p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(130px,1fr))]">
        <label><span className={LABEL}>Search</span><div className="relative"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Issue no, item, ERP, remarks" className="w-full rounded border-2 border-black py-1.5 pl-8 pr-2 text-sm" /></div></label>
        <label><span className={LABEL}>Firm</span><select value={firmId} onChange={(e) => setFirmId(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="">All</option>{firms.map((f) => <option key={f.id} value={f.id}>{getFirmDisplayName(f)}</option>)}</select></label>
        <label><span className={LABEL}>From</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
        <label><span className={LABEL}>To</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
        <label><span className={LABEL}>Tally Status</span><select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="">All</option><option value="pending">Pending</option><option value="posted">Posted</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></select></label>
      </div>
      {error ? <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</div> : null}
      {loading && !rows.length ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1100px] border-collapse">
            <thead className="sticky top-0 bg-orange-700"><tr>{H("Issue No", "issueNo")}{H("Firm", "firm")}{H("Consumption No", "con")}{H("Date", "date")}{H("Tally Status", "tally")}{H("Item", "item")}{H("ERP", "erp")}{H("Qty", "qty", "right")}{H("UOM", "uom")}{H("Rate", "rate", "right")}{H("Value", "amount", "right")}</tr></thead>
            <tbody>
              {pageRows.length === 0 ? <tr><td colSpan={11} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No items found.</td></tr> : pageRows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap font-bold`}>{r.issueNo}</td>
                  <td className={`${TD} whitespace-nowrap font-bold`}>{firmCode(r.firmId)}</td>
                  <td className={`${TD} whitespace-nowrap text-indigo-700`}>{r.consumptionTransactionNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(r.date)}</td>
                  <td className={`${TD} text-center`}><span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${pill(tallyOf(r))}`}>{tallyOf(r)}</span></td>
                  <td className={`${TD} font-semibold`}>{r.materialName || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.erp || "-"}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black`}>{r.qty.toLocaleString("en-IN")}</td>
                  <td className={TD}>{r.uom || "-"}</td>
                  <td className={`${TD} whitespace-nowrap text-right`}>{r.rate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black text-green-800`}>{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 ? <div className="flex items-center justify-end gap-2 text-sm font-bold"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border-2 border-black px-3 py-1 disabled:opacity-40">Prev</button><span>Page {page} / {pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded border-2 border-black px-3 py-1 disabled:opacity-40">Next</button></div> : null}
    </div>
  );
}
