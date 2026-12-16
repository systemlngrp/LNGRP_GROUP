import React, { Fragment, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { ChevronDown, ChevronRight, Download, Pencil, Search, Undo2 } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { Spinner } from "../components/Spinner";
import { FirmTabs, countByFirm } from "../components/FirmTabs";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import type { Firm, Material, MaterialIn, Supplier } from "../types";

/**
 * Owner, 16-Dec-2026: Material Receipt › Tally Posted MRR — read-only list of
 * MRRs successfully posted to Tally (status Completed), newest posting first.
 */
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayIso = () => new Date().toISOString().slice(0, 10);
const day = (v?: string) => String(v || "").slice(0, 10);
const lineValue = (l: any) => Number(l.actualValue ?? l.value ?? Number(l.qty || 0) * Number(l.rate || 0)) || 0;
const fmtStamp = (v?: string) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export function MrrTallyPosted() {
  const { user } = useAuth();
  const isSystemAdmin = user?.role === "Admin" && [user?.userId, user?.email].some((v) => String(v || "").trim().toLowerCase() === "system.lngrp.in");
  const [undoRow, setUndoRow] = useState<any>(null);
  const [undoReason, setUndoReason] = useState("");
  const [undoDeleted, setUndoDeleted] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const [materialIn, , loading] = useData<MaterialIn>("material-in", [], {
    firmScope: "all",
    endpointOverride: "/api/material-in?status=Completed",
    storageKey: "material-in-tally-posted",
  });
  const [materials] = useData<Material>("materials", []);
  const npdItems = useNpdItemNames();
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [firms] = useData<Firm>("firms", []);
  const [firmTab, setFirmTab] = useState("");
  const [search, setSearch] = useState("");
  const [dateBy, setDateBy] = useState<"posted" | "mrr">("posted");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [open, setOpen] = useState<string[]>([]);

  const itemName = useMemo(() => {
    const map = new Map<string, string>();
    [...(materials as any[]), ...(npdItems as any[])].forEach((r) => { if (!map.has(r.id)) map.set(r.id, r.name); });
    return (id: string) => map.get(id) || "Unknown";
  }, [materials, npdItems]);
  const supplierName = useMemo(() => {
    const map = new Map(suppliers.map((s: any) => [s.id, s.name]));
    return (id: string) => map.get(id) || id || "";
  }, [suppliers]);
  const firmName = useMemo(() => {
    const map = new Map(firms.map((f) => [f.id, (f as any).shortName || f.firmName]));
    return (m: MaterialIn) => map.get(String(m.firmId || "")) || m.firmName || "";
  }, [firms]);

  const rows = useMemo(() => materialIn
    .filter((m) => m.status === "Completed" && !hidden.includes(m.id))
    .map((m) => {
      const lines = m.lines || [];
      const total = (Number((m as any).totalInvoiceValueAfterGst) || Number((m as any).totalInvoiceValue) || lines.reduce((s, l) => s + lineValue(l), 0)) + Number((m as any).roundOff || 0);
      const taxable = Number((m as any).totalInvoiceValue) || lines.reduce((s2, l) => s2 + lineValue(l), 0);
      const gst = Number((m as any).totalCgst || 0) + Number((m as any).totalSgst || 0) + Number((m as any).totalIgst || 0);
      return { m, lines, total, taxable, gst, party: supplierName(m.supplierId), firm: firmName(m), posted: m.tallyTimestamp || "" };
    }), [materialIn, supplierName, firmName, hidden]);

  const firmCounts = useMemo(() => countByFirm(rows, (r) => r.m.firmId), [rows]);
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (firmTab && r.m.firmId !== firmTab) return false;
      const d = dateBy === "posted" ? day(r.posted) : day(r.m.date);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      if (!words.length) return true;
      const text = [r.m.transactionNo, r.m.tallyVoucherNo, r.party, r.m.invoiceNo, r.firm, r.m.mrrType, r.lines.map((l) => itemName(l.itemId)).join(" ")].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [rows, firmTab, search, dateBy, fromDate, toDate, itemName]);

  const { sorted, sort, toggle } = useTableSort(filtered, (r, key) => {
    switch (key) {
      case "firm": return r.firm;
      case "mrrNo": return String(r.m.transactionNo || "");
      case "mrrDate": return day(r.m.date);
      case "party": return r.party;
      case "total": return r.total;
      case "posted": return r.posted;
      case "mrrType": return String(r.m.mrrType || "");
      case "invoice": return String(r.m.invoiceNo || "");
      case "taxable": return r.taxable;
      case "gst": return r.gst;
      case "roundOff": return Number((r.m as any).roundOff || 0);
      case "vchNo": { const n = Number(String(r.m.tallyVoucherNo || "").replace(/[^0-9.]/g, "")); return r.m.tallyVoucherNo ? (Number.isFinite(n) && n ? n : String(r.m.tallyVoucherNo)) : ""; }
      case "vchDate": return day(r.m.tallyVoucherDate);
      case "remark": return String(r.m.tallySyncRemark || "");
      default: return "";
    }
  }, [], { key: "posted", direction: "desc" });

  const today = todayIso();
  const month = today.slice(0, 7);
  const scoped = firmTab ? rows.filter((r) => r.m.firmId === firmTab) : rows;
  const tiles = [
    { label: "Posted today", value: scoped.filter((r) => day(r.posted) === today).length, cls: "bg-green-700 text-white" },
    { label: "Posted this month", value: scoped.filter((r) => day(r.posted).slice(0, 7) === month).length, cls: "bg-indigo-700 text-white" },
    { label: "Total posted", value: scoped.length, cls: "bg-slate-800 text-white" },
    { label: "Showing", value: filtered.length, cls: "bg-white text-black" },
  ];

  const exportExcel = () => {
    const data = sorted.flatMap((r) => (r.lines.length ? r.lines : [null]).map((l: any) => ({
      Firm: r.firm,
      "MRR No": r.m.transactionNo,
      "MRR Date": day(r.m.date),
      "MRR Type": r.m.mrrType || "",
      Party: r.party,
      "Invoice No": r.m.invoiceNo || "",
      "Invoice Date": day(r.m.invDate),
      "Taxable Value": Math.round(r.taxable * 100) / 100,
      GST: Math.round(r.gst * 100) / 100,
      "Round Off": Number((r.m as any).roundOff || 0),
      "Total After GST": Math.round(r.total * 100) / 100,
      "Tally Voucher No": r.m.tallyVoucherNo || "",
      "Tally Voucher Date": day(r.m.tallyVoucherDate),
      "Posted On": fmtStamp(r.posted),
      Item: l ? itemName(l.itemId) : "",
      Qty: l ? Number(l.qty || 0) : "",
      UOM: l ? l.uom || "" : "",
      Rate: l ? Number(l.rate || 0) : "",
      Value: l ? Math.round(lineValue(l) * 100) / 100 : "",
    })));
    const sheet = XLSX.utils.json_to_sheet(data);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Tally Posted MRR");
    XLSX.writeFile(book, `Tally_Posted_MRR_${today}.xlsx`);
  };

  const doUndo = async () => {
    if (!undoRow) return;
    setUndoBusy(true);
    try {
      const res = await fetch(`/api/material-in/${undoRow.m.id}/undo-tally`, { method: "POST", headers: { "Content-Type": "application/json", ...getDataAuthHeaders() }, body: JSON.stringify({ reason: undoReason.trim(), deletedInTally: undoDeleted }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Undo failed.");
      setHidden((p) => [...p, undoRow.m.id]);
      setUndoRow(null);
      alert(`${undoRow.m.transactionNo} is back in Pending MRR Tally Posting.`);
    } catch (e) { alert((e as Error).message); } finally { setUndoBusy(false); }
  };

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-2 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Tally Posted MRR</h2>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>

      <FirmTabs firms={firms} counts={firmCounts} value={firmTab} onChange={setFirmTab} />

      <div className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search MRR No, voucher no, party, invoice no, item" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div><span className={LABEL}>Date By</span><select value={dateBy} onChange={(e) => setDateBy(e.target.value as any)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="posted">Posted Date</option><option value="mrr">MRR Date</option></select></div>
          <div><span className={LABEL}>From Date</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
          <div><span className={LABEL}>To Date</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {tiles.map((t) => <div key={t.label} className={`rounded border-2 border-black p-3 text-center ${t.cls}`}><div className="text-[11px] font-black uppercase">{t.label}</div><div className="text-2xl font-black">{t.value}</div></div>)}
      </div>

      {loading && !rows.length ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="min-w-[1150px] w-full border-collapse">
            <thead className="sticky top-0 bg-green-700">
              <tr>
                <th className={TH} />
                <th className={TH}><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="MRR No" sortKey="mrrNo" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="MRR Date" sortKey="mrrDate" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="MRR Type" sortKey="mrrType" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Party" sortKey="party" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Invoice No / Date" sortKey="invoice" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Taxable Value" sortKey="taxable" sort={sort} onToggle={toggle} align="right" /></th>
                <th className={TH}><SortHeader label="GST" sortKey="gst" sort={sort} onToggle={toggle} align="right" /></th>
                <th className={TH}><SortHeader label="Round Off" sortKey="roundOff" sort={sort} onToggle={toggle} align="right" /></th>
                <th className={TH}><SortHeader label="Total After GST" sortKey="total" sort={sort} onToggle={toggle} align="right" /></th>
                <th className={TH}><SortHeader label="Tally Voucher No" sortKey="vchNo" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Voucher Date" sortKey="vchDate" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Posted On" sortKey="posted" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Remark" sortKey="remark" sort={sort} onToggle={toggle} /></th>
                {isSystemAdmin ? <th className={TH}>Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr><td colSpan={isSystemAdmin ? 16 : 15} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No posted MRR found.</td></tr>
              ) : sorted.map((r) => {
                const isOpen = open.includes(r.m.id);
                return (
                  <Fragment key={r.m.id}>
                    <tr className="hover:bg-slate-50">
                      <td className={`${TD} w-8 text-center`}><button type="button" onClick={() => setOpen((p) => isOpen ? p.filter((x) => x !== r.m.id) : [...p, r.m.id])} title="Show items">{isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button></td>
                      <td className={`${TD} whitespace-nowrap font-bold`}>{r.firm}</td>
                      <td className={`${TD} whitespace-nowrap font-black text-blue-800`}>{r.m.transactionNo}</td>
                      <td className={`${TD} whitespace-nowrap`}>{formatDate(day(r.m.date))}</td>
                      <td className={`${TD} whitespace-nowrap`}>{r.m.mrrType || "-"}</td>
                      <td className={`${TD} uppercase`}>{r.party}</td>
                      <td className={`${TD} whitespace-nowrap`}>{r.m.invoiceNo || "-"}{r.m.invDate ? <div className="text-[10px] text-slate-500">{formatDate(day(r.m.invDate))}</div> : null}</td>
                      <td className={`${TD} whitespace-nowrap text-right`}>{money(r.taxable)}</td>
                      <td className={`${TD} whitespace-nowrap text-right`}>{money(r.gst)}</td>
                      <td className={`${TD} whitespace-nowrap text-right`}>{money(Number((r.m as any).roundOff || 0))}</td>
                      <td className={`${TD} whitespace-nowrap text-right font-black`}>{money(r.total)}</td>
                      <td className={`${TD} whitespace-nowrap text-center font-black`}>{r.m.tallyVoucherNo || "-"}</td>
                      <td className={`${TD} whitespace-nowrap`}>{r.m.tallyVoucherDate ? formatDate(day(r.m.tallyVoucherDate)) : "-"}</td>
                      <td className={`${TD} whitespace-nowrap font-bold text-green-800`}>{fmtStamp(r.posted) || "-"}</td>
                      <td className={`${TD} max-w-[260px] break-words`}>{r.m.tallySyncRemark || "-"}</td>
                      {isSystemAdmin ? (
                        <td className={`${TD} whitespace-nowrap text-center`}>
                          <div className="flex items-center justify-center gap-1">
                            <button type="button" disabled title="Undo Tally posting first, then edit from Pending MRR Tally Posting" className="cursor-not-allowed rounded border border-slate-300 p-1.5 text-slate-300"><Pencil size={14} /></button>
                            <button type="button" onClick={() => { setUndoRow(r); setUndoReason(""); setUndoDeleted(false); }} title="Undo Tally posting" className="rounded border-2 border-red-700 bg-red-600 p-1.5 text-white hover:bg-red-700"><Undo2 size={14} /></button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                    {isOpen && (
                      <tr><td colSpan={isSystemAdmin ? 16 : 15} className="border border-black bg-slate-50 p-2">
                        <table className="w-full max-w-[860px] border-collapse bg-white text-xs">
                          <thead><tr className="bg-slate-200">{["#", "Item", "Qty", "UOM", "Rate", "Value"].map((h) => <th key={h} className="border border-slate-400 px-2 py-1 text-left font-black uppercase">{h}</th>)}</tr></thead>
                          <tbody>{r.lines.map((l: any, i) => (
                            <tr key={i}>
                              <td className="border border-slate-300 px-2 py-1">{i + 1}</td>
                              <td className="border border-slate-300 px-2 py-1 font-semibold">{itemName(l.itemId)}</td>
                              <td className="border border-slate-300 px-2 py-1 text-right">{Number(l.qty || 0).toLocaleString("en-IN")}</td>
                              <td className="border border-slate-300 px-2 py-1">{l.uom || "-"}</td>
                              <td className="border border-slate-300 px-2 py-1 text-right">{Number(l.rate || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                              <td className="border border-slate-300 px-2 py-1 text-right">{money(lineValue(l))}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {undoRow ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded border-2 border-black bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-lg font-black uppercase text-red-700">Undo Tally Posting</h3>
            <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-black bg-slate-50 p-2 text-xs">
              <span className="font-black">MRR No</span><span>{undoRow.m.transactionNo}</span>
              <span className="font-black">Party</span><span>{undoRow.party}</span>
              <span className="font-black">Total</span><span>{money(undoRow.total)}</span>
              <span className="font-black">Tally Voucher No</span><span>{undoRow.m.tallyVoucherNo || "-"}</span>
            </div>
            <label className="mb-1 block text-[11px] font-black uppercase">Reason *</label>
            <textarea value={undoReason} onChange={(e) => setUndoReason(e.target.value)} rows={3} className="mb-3 w-full rounded border-2 border-black p-2 text-sm" />
            <label className="mb-4 flex items-start gap-2 text-sm font-bold"><input type="checkbox" checked={undoDeleted} onChange={(e) => setUndoDeleted(e.target.checked)} className="mt-1 h-4 w-4 accent-red-600" /> I have deleted this Purchase voucher in Tally.</label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUndoRow(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={undoBusy || !undoReason.trim() || !undoDeleted} onClick={doUndo} className="rounded border-2 border-black bg-red-600 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-40">{undoBusy ? "Undoing…" : "Undo Posting"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
