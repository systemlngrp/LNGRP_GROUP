import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Search, Undo2 } from "lucide-react";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { Spinner } from "../components/Spinner";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import { getFirmDisplayName } from "../lib/firmDisplay";
import type { Firm } from "../types";

/** Owner, 18-Dec-2026: Material Issue › Tally Posted Daily Consumables, with System Admin Undo. */
const day = (v?: string) => String(v || "").slice(0, 10);
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stamp = (v?: string) => { if (!v) return ""; const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

export function DailyConsumablesTallyPosted() {
  const { user } = useAuth();
  const isSystemAdmin = user?.role === "Admin" && [user?.userId, user?.email].some((v) => String(v || "").trim().toLowerCase() === "system.lngrp.in");
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [firmId, setFirmId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [search, setSearch] = useState("");
  const [undoRow, setUndoRow] = useState<any>(null);
  const [reason, setReason] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const all: any[] = [];
      for (let page = 1; page <= 40; page++) {
        const p = new URLSearchParams({ status: "posted", page: String(page), pageSize: "250" });
        if (firmId) p.set("firmId", firmId);
        if (fromDate) p.set("dateFrom", fromDate);
        if (toDate) p.set("dateTo", toDate);
        const res = await fetch(`/api/daily-consumptions?${p.toString()}`, { headers: getDataAuthHeaders(false) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Unable to load.");
        all.push(...(body.rows || []));
        if (all.length >= Number(body.total || 0) || !(body.rows || []).length) break;
      }
      setRows(all.filter((r) => String(r.tallyTimestamp || "").trim()));
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [firmId, fromDate, toDate]);
  useEffect(() => { void load(); }, [load]);

  const firmName = useMemo(() => { const m = new Map(firms.map((f) => [f.id, getFirmDisplayName(f)])); return (id: string, fallback?: string) => m.get(id) || fallback || "-"; }, [firms]);
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => !words.length || words.every((w) => [r.issueNo, r.consumptionTransactionNo, r.tallyVoucherNo, r.itemNames, r.remarks].join(" ").toLowerCase().includes(w)));
  }, [rows, search]);
  const { sorted, sort, toggle } = useTableSort(filtered, (r: any, key) => {
    switch (key) {
      case "qty": case "value": return Number(key === "qty" ? r.totalQty : r.totalValue) || 0;
      case "firm": return firmName(r.firmId, r.firmName);
      case "date": case "tallyVoucherDate": return day(r[key]);
      default: return String(r[key] || "");
    }
  }, [firms], { key: "tallyTimestamp", direction: "desc" });

  const today = new Date().toISOString().slice(0, 10);
  const totals = { count: filtered.length, today: filtered.filter((r) => day(r.tallyTimestamp) === today).length, value: filtered.reduce((s, r) => s + (Number(r.totalValue) || 0), 0) };

  const doUndo = async () => {
    if (!undoRow) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/daily-consumptions/${encodeURIComponent(undoRow.id)}/undo-tally`, { method: "POST", headers: { "Content-Type": "application/json", ...getDataAuthHeaders(true) }, body: JSON.stringify({ reason: reason.trim(), deletedInTally: deleted }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Undo failed.");
      setRows((p) => p.filter((r) => r.id !== undoRow.id));
      alert(`${undoRow.issueNo} is back in Pending Daily Consumables Tally Posting.`);
      setUndoRow(null);
    } catch (e) { alert((e as Error).message); } finally { setBusy(false); }
  };

  const exportExcel = () => {
    const data = sorted.map((r) => ({ "Issue No": r.issueNo, "Consumption No": r.consumptionTransactionNo || "", Firm: firmName(r.firmId, r.firmName), Date: day(r.date), Items: r.itemNames || "", "Total Qty": Number(r.totalQty) || 0, "Total Value": Math.round((Number(r.totalValue) || 0) * 100) / 100, "Tally Voucher No": r.tallyVoucherNo || "", "Voucher Date": day(r.tallyVoucherDate), "Posted On": stamp(r.tallyTimestamp), Remark: r.tallyPostingRemark || "" }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), "Tally Posted Consumables");
    XLSX.writeFile(book, `Tally_Posted_Daily_Consumables_${today}.xlsx`);
  };

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-1.5 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const H = (label: string, key: string, align?: "right") => <th className={TH}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Tally Posted Daily Consumables</h2>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {[["Posted", String(totals.count), "bg-indigo-50 text-indigo-900"], ["Posted Today", String(totals.today), "bg-white"], ["Total Value", `₹${money(totals.value)}`, "bg-green-50 text-green-800"]].map(([l, v, c]) => <div key={l} className={`rounded-lg border-2 border-black p-3 ${c}`}><div className="text-[11px] font-black uppercase">{l}</div><div className="text-xl font-black tabular-nums">{v}</div></div>)}
      </div>
      <div className="grid grid-cols-1 gap-2 rounded border border-black bg-white p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(130px,1fr))]">
        <label><span className={LABEL}>Search</span><div className="relative"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Issue no, voucher no, item" className="w-full rounded border-2 border-black py-1.5 pl-8 pr-2 text-sm" /></div></label>
        <label><span className={LABEL}>Firm</span><select value={firmId} onChange={(e) => setFirmId(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="">All</option>{firms.map((f) => <option key={f.id} value={f.id}>{getFirmDisplayName(f)}</option>)}</select></label>
        <label><span className={LABEL}>From</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
        <label><span className={LABEL}>To</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
      </div>
      {error ? <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</div> : null}
      {loading && !rows.length ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1150px] border-collapse">
            <thead className="sticky top-0 bg-green-700"><tr>{H("Issue No", "issueNo")}{H("Firm", "firm")}{H("Consumption No", "consumptionTransactionNo")}{H("Date", "date")}{H("Items", "itemNames")}{H("Total Qty", "qty", "right")}{H("Total Value", "value", "right")}{H("Tally Voucher No", "tallyVoucherNo")}{H("Voucher Date", "tallyVoucherDate")}{H("Posted On", "tallyTimestamp")}{isSystemAdmin ? <th className={TH}>Action</th> : null}</tr></thead>
            <tbody>
              {sorted.length === 0 ? <tr><td colSpan={isSystemAdmin ? 11 : 10} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No posted Daily Consumables.</td></tr> : sorted.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap font-bold`}>{r.issueNo}</td>
                  <td className={`${TD} whitespace-nowrap font-bold`}>{firmName(r.firmId, r.firmName)}</td>
                  <td className={`${TD} whitespace-nowrap text-indigo-700`}>{r.consumptionTransactionNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(day(r.date))}</td>
                  <td className={`${TD} max-w-[320px]`}>{r.itemNames || "-"}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black`}>{(Number(r.totalQty) || 0).toLocaleString("en-IN")}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black text-green-800`}>{money(Number(r.totalValue) || 0)}</td>
                  <td className={`${TD} whitespace-nowrap text-center font-black`}>{r.tallyVoucherNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.tallyVoucherDate ? formatDate(day(r.tallyVoucherDate)) : "-"}</td>
                  <td className={`${TD} whitespace-nowrap font-bold text-green-800`}>{stamp(r.tallyTimestamp)}</td>
                  {isSystemAdmin ? <td className={`${TD} text-center`}><button type="button" onClick={() => { setUndoRow(r); setReason(""); setDeleted(false); }} title="Undo Tally posting" className="rounded border-2 border-red-700 bg-red-600 p-1.5 text-white hover:bg-red-700"><Undo2 size={14} /></button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {undoRow ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded border-2 border-black bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-lg font-black uppercase text-red-700">Undo Tally Posting</h3>
            <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-black bg-slate-50 p-2 text-xs">
              <span className="font-black">Issue No</span><span>{undoRow.issueNo}</span>
              <span className="font-black">Firm / Date</span><span>{firmName(undoRow.firmId, undoRow.firmName)} · {formatDate(day(undoRow.date))}</span>
              <span className="font-black">Value</span><span>₹{money(Number(undoRow.totalValue) || 0)}</span>
              <span className="font-black">Tally Voucher No</span><span>{undoRow.tallyVoucherNo || "-"}</span>
            </div>
            <label className="mb-1 block text-[11px] font-black uppercase">Reason *</label>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mb-3 w-full rounded border-2 border-black p-2 text-sm" />
            <label className="mb-4 flex items-start gap-2 text-sm font-bold"><input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} className="mt-1 h-4 w-4 accent-red-600" /> I have deleted this voucher in Tally.</label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUndoRow(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={busy || !reason.trim() || !deleted} onClick={doUndo} className="rounded border-2 border-black bg-red-600 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-40">{busy ? "Undoing…" : "Undo Posting"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
