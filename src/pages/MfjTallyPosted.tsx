import React, { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Search } from "lucide-react";
import { useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import type { Production, ProductionProcessing } from "../types";

/** Owner, 16-Dec-2026: Production Processing › Tally Posted MFJ — Manufacturing Journals posted to Tally (read-only). */
const day = (v?: string) => String(v || "").slice(0, 10);
const posted = (v?: string) => ["posted", "completed"].includes(String(v || "").trim().toLowerCase());
const stamp = (v?: string) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const stageOf = (m?: string) => (/print/i.test(String(m || "")) ? "Printing" : "Corrugation Liner");

export function MfjTallyPosted() {
  const [processing, , loading] = useData<ProductionProcessing>("production_processing", [], { firmScope: "all", storageKey: "manufacturing-journal-processing" });
  const [productions] = useData<Production>("productions", [], { firmScope: "all", storageKey: "manufacturing-journal-productions" });
  const [tab, setTab] = useState("");
  const [search, setSearch] = useState("");
  const [dateBy, setDateBy] = useState<"posted" | "job" | "voucher">("posted");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const jobById = useMemo(() => new Map(productions.map((p) => [p.id, p])), [productions]);
  const rows = useMemo(() => processing.filter((r: any) => posted(r.tallyPostingStatus)).map((r: any) => {
    const stage = stageOf(r.machineName);
    const job: any = jobById.get(r.productionId) || {};
    return { r, stage, unit: stage === "Printing" ? "Unit-2" : "Unit-1", item: r.itemName || job.remarks || "-", erp: String(r.erp || job.erpCode || "-") };
  }), [processing, jobById]);

  const counts = useMemo(() => ({ "": rows.length, "Corrugation Liner": rows.filter((x) => x.stage === "Corrugation Liner").length, Printing: rows.filter((x) => x.stage === "Printing").length }), [rows]);
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((x) => {
      if (tab && x.stage !== tab) return false;
      const d = dateBy === "posted" ? day(x.r.tallyTimestamp) : dateBy === "voucher" ? day(x.r.tallyVoucherDate) : day(x.r.date);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      if (!words.length) return true;
      const text = [x.r.jobNo, x.item, x.erp, x.r.tallyVoucherNo, x.unit, x.stage, x.r.tallyPostingRemark].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [rows, tab, search, dateBy, fromDate, toDate]);

  const { sorted, sort, toggle } = useTableSort(filtered, (x, key) => {
    switch (key) {
      case "date": return day(x.r.date);
      case "jobNo": return Number(String(x.r.jobNo || "").split("/").pop()) || String(x.r.jobNo || "");
      case "unit": return x.unit;
      case "item": return x.item;
      case "erp": return x.erp;
      case "stage": return x.stage;
      case "qty": return Number(x.r.qty || 0);
      case "posted": return String(x.r.tallyTimestamp || "");
      case "vchNo": { const n = Number(String(x.r.tallyVoucherNo || "").split("/").pop()); return Number.isFinite(n) && n ? n : String(x.r.tallyVoucherNo || ""); }
      case "vchDate": return day(x.r.tallyVoucherDate);
      case "remark": return String(x.r.tallyPostingRemark || "");
      default: return "";
    }
  }, [], { key: "posted", direction: "desc" });

  const today = new Date().toISOString().slice(0, 10);
  const scoped = tab ? rows.filter((x) => x.stage === tab) : rows;
  const tiles = [
    { label: "Posted today", value: scoped.filter((x) => day(x.r.tallyTimestamp) === today).length, cls: "bg-green-700 text-white" },
    { label: "Posted this month", value: scoped.filter((x) => day(x.r.tallyTimestamp).slice(0, 7) === today.slice(0, 7)).length, cls: "bg-indigo-700 text-white" },
    { label: "Total posted", value: scoped.length, cls: "bg-slate-800 text-white" },
    { label: "Showing", value: filtered.length, cls: "bg-white text-black" },
  ];

  const exportExcel = () => {
    const data = sorted.map((x) => ({ Date: day(x.r.date), "Job No": x.r.jobNo, Unit: x.unit, "Item Name": x.item, ERP: x.erp, Stage: x.stage, Quantity: Number(x.r.qty || 0), "Posted On": stamp(x.r.tallyTimestamp), "Tally Voucher No": x.r.tallyVoucherNo || "", "Voucher Date": day(x.r.tallyVoucherDate), Remark: x.r.tallyPostingRemark || "" }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), "Tally Posted MFJ");
    XLSX.writeFile(book, `Tally_Posted_MFJ_${today}.xlsx`);
  };

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-2 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const H = (label: string, key: string, align?: "right") => <th className={TH}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Tally Posted MFJ</h2>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>

      <div className="flex gap-2">
        {(["", "Corrugation Liner", "Printing"] as const).map((t) => (
          <button key={t || "all"} type="button" onClick={() => setTab(t)} className={`rounded-md border-2 px-3 py-1.5 text-xs font-black uppercase ${tab === t ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black"}`}>
            {t || "All"} <span className="ml-1 rounded bg-white/80 px-1.5 text-[10px] text-black">{counts[t].toLocaleString("en-IN")}</span>
          </button>
        ))}
      </div>

      <div className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search job no, voucher no, item, ERP" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div><span className={LABEL}>Date By</span><select value={dateBy} onChange={(e) => setDateBy(e.target.value as any)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="posted">Posted Date</option><option value="voucher">Voucher Date</option><option value="job">Job Date</option></select></div>
          <div><span className={LABEL}>From Date</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
          <div><span className={LABEL}>To Date</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {tiles.map((t) => <div key={t.label} className={`rounded border-2 border-black p-3 text-center ${t.cls}`}><div className="text-[11px] font-black uppercase">{t.label}</div><div className="text-2xl font-black">{t.value.toLocaleString("en-IN")}</div></div>)}
      </div>

      {loading && !rows.length ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="min-w-[1200px] w-full border-collapse">
            <thead className="sticky top-0 bg-green-700"><tr>
              {H("Date", "date")}{H("Job No", "jobNo")}{H("Unit", "unit")}{H("Item Name", "item")}{H("ERP", "erp")}{H("Stage", "stage")}{H("Quantity", "qty", "right")}{H("Posted On", "posted")}{H("Tally Voucher No", "vchNo")}{H("Voucher Date", "vchDate")}{H("Remark", "remark")}
            </tr></thead>
            <tbody>
              {sorted.length === 0 ? <tr><td colSpan={11} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No posted Manufacturing Journal found.</td></tr> : sorted.map((x) => (
                <tr key={x.r.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(day(x.r.date))}</td>
                  <td className={`${TD} whitespace-nowrap font-black text-blue-800`}>{x.r.jobNo}</td>
                  <td className={`${TD} whitespace-nowrap font-bold`}>{x.unit}</td>
                  <td className={TD}>{x.item}</td>
                  <td className={`${TD} whitespace-nowrap`}>{x.erp}</td>
                  <td className={`${TD} whitespace-nowrap`}>{x.stage}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black`}>{Number(x.r.qty || 0).toLocaleString("en-IN")}</td>
                  <td className={`${TD} whitespace-nowrap font-bold text-green-800`}>{stamp(x.r.tallyTimestamp) || "-"}</td>
                  <td className={`${TD} whitespace-nowrap text-center font-black`}>{x.r.tallyVoucherNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{x.r.tallyVoucherDate ? formatDate(day(x.r.tallyVoucherDate)) : "-"}</td>
                  <td className={`${TD} max-w-[260px] break-words`}>{x.r.tallyPostingRemark || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
