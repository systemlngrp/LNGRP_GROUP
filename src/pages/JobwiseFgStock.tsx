import { Fragment, useEffect, useMemo, useState } from "react";
import { Boxes, Clock, Eye, EyeOff, History, Info, Layers, PackageOpen, PackagePlus, RefreshCw, Search, TriangleAlert, Warehouse, X } from "lucide-react";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { getDataAuthHeaders } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { Select } from "../components/Select";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { exportsAllowed } from "../lib/exportPolicy";
import { AddToOpeningDialog } from "../components/AddToOpeningDialog";
import { useData } from "../hooks/useData";

// Job-wise FG stock: each FG item's live stock split into Opening (older stock from the
// physical count, less what is loaded from it since) and each job's balance (printed −
// loaded − loading wastage, jobs from 17-Nov-2026). One row per Opening / job.

type Movement = { kind: string; qty: number; bucket?: string };
type LiveRow = { itemType: string; erp: string; itemName: string; company?: string; opening: number; live: number; movements: Movement[] };
type StockLine = { key: string; company: string; erp: string; itemName: string; source: "Opening" | "Job" | "Purchase"; jobNo: string; qty: number; age?: number | null; ageBucket?: string; rate?: number | null; amount?: number };
type GroupBy = "none" | "erp" | "company";

// Owner, 28-Dec-2026: ageing — days since the job date / MRR date / opening count date.
const AGE_BUCKETS = [
  { key: "0-15", label: "0–15 days", max: 15, tone: "from-emerald-600 to-green-600", pill: "border-emerald-500 bg-emerald-100 text-emerald-800" },
  { key: "16-30", label: "16–30 days", max: 30, tone: "from-sky-600 to-blue-600", pill: "border-sky-500 bg-sky-100 text-sky-800" },
  { key: "31-60", label: "31–60 days", max: 60, tone: "from-amber-500 to-orange-600", pill: "border-amber-500 bg-amber-100 text-amber-900" },
  { key: "60+", label: "60+ days", max: Infinity, tone: "from-red-600 to-rose-700", pill: "border-red-500 bg-red-100 text-red-800" },
];
const bucketOf = (age: number | null | undefined) => (age == null ? "" : AGE_BUCKETS.find((b) => age <= b.max)!.key);
function parseDay(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  let m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]);
  m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const t = Date.parse(text);
  return Number.isFinite(t) ? t : null;
}
const ageDays = (day: number | null) => (day == null ? null : Math.max(0, Math.floor((Date.now() - day) / 86400000)));

const rs = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;
const n0 = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

function splitRow(row: LiveRow): StockLine[] {
  const parts = new Map<string, number>([["Opening", row.opening]]);
  for (const m of row.movements) {
    const bucket = m.bucket || "Opening";
    const sign = m.kind === "dispatched" || m.kind === "loadingWastage" ? -1 : 1;
    parts.set(bucket, (parts.get(bucket) || 0) + sign * m.qty);
  }
  return [...parts.entries()]
    .map(([label, qty]) => ({ label, qty: Math.round(qty * 100) / 100 }))
    .filter((part) => Math.abs(part.qty) > 0.001)
    .map((part) => ({
      key: `${row.erp}|${part.label}`,
      company: row.company || "",
      erp: row.erp,
      itemName: row.itemName,
      source: (part.label === "Opening" ? "Opening" : /\/MRR\//i.test(part.label) ? "Purchase" : "Job") as StockLine["source"],
      jobNo: part.label === "Opening" ? "" : part.label,
      qty: part.qty,
    }));
}

const defaultOrder = (a: StockLine, b: StockLine) =>
  (a.company || "~").localeCompare(b.company || "~") ||
  a.erp.localeCompare(b.erp, undefined, { numeric: true }) ||
  (a.source === b.source ? a.jobNo.localeCompare(b.jobNo, undefined, { numeric: true }) : a.source === "Opening" ? -1 : b.source === "Opening" ? 1 : a.source === "Purchase" ? -1 : 1);

export function JobwiseFgStock() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const isSystemAdmin = isAdmin && [user?.userId, (user as any)?.email].some((value) => String(value || "").trim().toLowerCase() === "system.lngrp.in");
  const [rows, setRows] = useState<LiveRow[]>([]);
  const [asOn, setAsOn] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [range, setRange] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/live-stock", { headers: getDataAuthHeaders(false) as HeadersInit });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error || "Could not load stock");
      setRows((body.rows || []).filter((row: LiveRow) => row.itemType === "FG"));
      setAsOn(body.cutoff?.asOn || "");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const [productions] = useData<any>("productions", [], { fields: ["id", "transactionNo", "jobCardNo", "date", "scheduleId"], firmScope: "all", cacheToLocalStorage: false } as any);
  const [mrrs] = useData<any>("material_in", [], { fields: ["id", "transactionNo", "date"], firmScope: "all", cacheToLocalStorage: false } as any);
  // Owner, 28-Dec-2026: Rate = the job's order rate (job → schedule → order). Opening / purchase rows
  // (no job) use the item's latest order rate.
  const [schedules] = useData<any>("orders_schedule", [], { fields: ["id", "orderId"], firmScope: "all", cacheToLocalStorage: false } as any);
  const [orders] = useData<any>("orders", [], { fields: ["id", "rate", "erpCode", "date"], firmScope: "all", cacheToLocalStorage: false } as any);
  const rateLookup = useMemo(() => {
    const orderById = new Map<string, any>((orders as any[]).map((o) => [String(o.id), o]));
    const orderBySchedule = new Map<string, any>();
    for (const sc of schedules as any[]) { const o = orderById.get(String(sc.orderId)); if (o) orderBySchedule.set(String(sc.id), o); }
    const byJob = new Map<string, number>();
    for (const p of productions as any[]) {
      const rate = Number(orderBySchedule.get(String(p.scheduleId))?.rate || 0);
      if (!rate) continue;
      for (const k of [p.transactionNo, p.jobCardNo, String(p.transactionNo || "").split("/").pop()]) { const key = String(k ?? "").trim(); if (key && !byJob.has(key)) byJob.set(key, rate); }
    }
    const byErp = new Map<string, { rate: number; day: number }>();
    for (const o of orders as any[]) {
      const rate = Number(o.rate || 0); const erp = String(o.erpCode ?? "").trim(); if (!rate || !erp) continue;
      const day = parseDay(o.date) ?? 0; const cur = byErp.get(erp);
      if (!cur || day >= cur.day) byErp.set(erp, { rate, day });
    }
    return { byJob, byErp };
  }, [orders, schedules, productions]);
  const dateByRef = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of productions as any[]) { const d = parseDay(p.date); if (d == null) continue; for (const k of [p.transactionNo, p.jobCardNo, String(p.transactionNo || "").split("/").pop()]) { const key = String(k ?? "").trim(); if (key && !map.has(key)) map.set(key, d); } }
    for (const m of (Array.isArray(mrrs) ? mrrs : (mrrs as any)?.rows || []) as any[]) { const d = parseDay(m.date); if (d != null && String(m.transactionNo || "").trim()) map.set(String(m.transactionNo).trim(), d); }
    return map;
  }, [productions, mrrs]);
  const openingDay = useMemo(() => parseDay(asOn.split(" ")[0]) ?? Date.UTC(2026, 10, 26), [asOn]);
  const allLines = useMemo(() => rows.flatMap(splitRow).map((line) => {
    const age = ageDays(line.source === "Opening" ? openingDay : dateByRef.get(line.jobNo) ?? null);
    const rate = (line.source === "Job" ? rateLookup.byJob.get(line.jobNo) : undefined) ?? rateLookup.byErp.get(line.erp)?.rate ?? null;
    return { ...line, age, ageBucket: bucketOf(age), rate, amount: rate ? Math.round(rate * line.qty * 100) / 100 : 0 };
  }).sort(defaultOrder), [rows, dateByRef, openingDay, rateLookup]);
  const [ageFilter, setAgeFilter] = useState("");
  // Owner, 28-Dec-2026: hide / show the tiles and filters (remembered on this device).
  const [panelsHidden, setPanelsHidden] = useState(() => { try { return localStorage.getItem("jobwiseFgPanelsHidden") === "1"; } catch { return false; } });
  const togglePanels = () => setPanelsHidden((v) => { try { localStorage.setItem("jobwiseFgPanelsHidden", v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const companyOptions = useMemo(() => [...new Set(allLines.map((line) => line.company).filter(Boolean))].sort().map((value) => ({ value, label: value })), [allLines]);

  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allLines.filter((line) => {
      if (company && line.company !== company) return false;
      if (sourceFilter && line.source !== sourceFilter) return false;
      if (ageFilter && line.ageBucket !== ageFilter) return false;
      if (range === "neg" && line.qty >= 0) return false;
      if (range === "upto100" && (line.qty <= 0 || line.qty > 100)) return false;
      if (range === "over100" && line.qty <= 100) return false;
      if (words.length) {
        const text = `${line.company} ${line.erp} ${line.itemName} ${line.source} ${line.jobNo}`.toLowerCase();
        if (!words.every((word) => text.includes(word))) return false;
      }
      return true;
    });
  }, [allLines, search, company, sourceFilter, range, ageFilter]);

  const { sorted, sort, toggle } = useTableSort(filtered, (line, key) => (key === "source" ? (line.source === "Opening" ? "" : line.jobNo) : (line as any)[key]));

  const tiles = useMemo(() => {
    const total = filtered.reduce((sum, line) => sum + line.qty, 0);
    const opening = filtered.filter((line) => line.source === "Opening").reduce((sum, line) => sum + line.qty, 0);
    const purchases = filtered.filter((line) => line.source === "Purchase").reduce((sum, line) => sum + line.qty, 0);
    const amt = (list: StockLine[]) => list.reduce((sum, line) => sum + (line.amount || 0), 0);
    return {
      amount: amt(filtered),
      amountOpening: amt(filtered.filter((line) => line.source === "Opening")),
      amountJobs: amt(filtered.filter((line) => line.source === "Job")),
      amountPurchases: amt(filtered.filter((line) => line.source === "Purchase")),
      noRate: filtered.filter((line) => !line.rate).length,
      total,
      opening,
      purchases,
      jobs: total - opening - purchases,
      items: new Set(filtered.map((line) => line.erp)).size,
      jobCount: filtered.filter((line) => line.source === "Job" && line.qty > 0).length,
      negative: filtered.filter((line) => line.qty < 0).length,
      ageing: AGE_BUCKETS.map((b) => ({ ...b, qty: allLines.filter((line) => line.ageBucket === b.key && line.qty > 0 && (!company || line.company === company) && (!sourceFilter || line.source === sourceFilter)).reduce((sum, line) => sum + line.qty, 0), amount: allLines.filter((line) => line.ageBucket === b.key && line.qty > 0 && (!company || line.company === company) && (!sourceFilter || line.source === sourceFilter)).reduce((sum, line) => sum + (line.amount || 0), 0) })),
    };
  }, [filtered, allLines, company, sourceFilter]);

  // Groups (by ERP or company) keep the sorted order inside each group.
  const groups = useMemo(() => {
    if (groupBy === "none") return [];
    const map = new Map<string, { key: string; title: string; sub: string; lines: StockLine[] }>();
    for (const line of sorted) {
      const key = groupBy === "erp" ? line.erp : line.company || "(No company)";
      if (!map.has(key)) map.set(key, { key, title: groupBy === "erp" ? line.erp : key, sub: groupBy === "erp" ? `${line.itemName}${line.company ? ` · ${line.company}` : ""}` : "", lines: [] });
      map.get(key)!.lines.push(line);
    }
    const list = [...map.values()];
    if (!sort) list.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    return list;
  }, [groupBy, sorted, sort]);

  const toggleGroup = (key: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  const exportRows = () => sorted.map((line, index) => ({ "Sl No": index + 1, "Opening / Job No.": line.source === "Opening" ? "Opening" : line.source === "Purchase" ? `Purchase ${line.jobNo}` : line.jobNo, Company: line.company, ERP: line.erp, Item: line.itemName, Stock: line.qty, Rate: line.rate ?? "", Amount: line.amount || 0, "Age (days)": line.age ?? "", Ageing: line.ageBucket || "" }));
  const downloadExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(exportRows());
    sheet["!cols"] = [{ wch: 6 }, { wch: 18 }, { wch: 34 }, { wch: 12 }, { wch: 55 }, { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 10 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Job-wise FG Stock");
    XLSX.writeFile(book, `Jobwise_FG_Stock_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const downloadPdf = () => {
    const doc = new jsPDF("l", "mm", "a4");
    doc.setFontSize(14);
    doc.text("Job-wise FG Stock", 14, 14);
    doc.setFontSize(9);
    doc.text(`Total ${n0(tiles.total)} · Opening ${n0(tiles.opening)} · In jobs ${n0(tiles.jobs)} · ${tiles.items} items · Amount Rs ${Math.round(tiles.amount).toLocaleString("en-IN")} · ${new Date().toLocaleString("en-IN")}`, 14, 20);
    autoTable(doc, {
      head: [["Sl", "Opening / Job No.", "Company", "ERP", "Item", "Stock", "Rate", "Amount (Rs)", "Age", "Ageing"]],
      body: exportRows().map((row) => [row["Sl No"], row["Opening / Job No."], row.Company, row.ERP, row.Item, n0(row.Stock), String(row.Rate), row.Rate ? Math.round(Number(row.Amount)).toLocaleString("en-IN") : "", String(row["Age (days)"]), row.Ageing]),
      startY: 24,
      theme: "grid",
      styles: { fontSize: 7.5, cellPadding: 1.5 },
      headStyles: { fillColor: [11, 71, 115], textColor: 255 },
      columnStyles: { 0: { cellWidth: 10 }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right", cellWidth: 24 }, 8: { halign: "right" } },
      didParseCell: (data) => {
        if (data.section !== "body") return;
        const raw = sorted[data.row.index];
        if (raw?.qty < 0) data.cell.styles.textColor = [185, 28, 28];
        else if (raw?.source === "Opening") data.cell.styles.fillColor = [255, 247, 230];
      },
    });
    doc.save(`Jobwise_FG_Stock_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const th = "border border-black px-3 py-2.5 text-[11px] font-black uppercase tracking-wide";
  const td = "border border-black px-3 py-1.5";
  const lineRow = (line: StockLine, index: number) => (
    <tr key={line.key} className={`${line.qty < 0 ? "bg-red-50" : line.source === "Opening" ? "bg-amber-50" : line.source === "Purchase" ? "bg-violet-50" : index % 2 ? "bg-slate-50" : "bg-white"} hover:bg-indigo-50`}>
      <td className={`${td} text-center text-xs font-bold text-slate-500`}>{index + 1}</td>
      <td className={`${td} text-center`}>
        {line.source === "Opening"
          ? <span className="inline-block rounded-full border border-amber-400 bg-amber-100 px-2.5 py-0.5 text-[11px] font-black text-amber-800">Opening</span>
          : line.source === "Purchase"
            ? <span className="inline-block rounded-full border border-violet-400 bg-violet-100 px-2.5 py-0.5 text-[11px] font-black text-violet-800" title="FG Purchase MRR">Purchase {line.jobNo}</span>
            : <span className="inline-block rounded-full border border-emerald-400 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-black text-emerald-800">{line.jobNo}</span>}
      </td>
      <td className={`${td} text-left text-xs font-semibold text-slate-700`} style={{ textAlign: "left" }}>{line.company || "-"}</td>
      <td className={`${td} text-center font-mono text-xs font-bold`}>{line.erp}</td>
      <td className={`${td} text-left text-xs font-semibold`} style={{ textAlign: "left" }}>{line.itemName}</td>
      <td style={{ textAlign: "right" }} className={`${td} text-right text-sm font-black ${line.qty < 0 ? "text-red-700" : "text-slate-900"}`}>{n0(line.qty)}</td>
      <td className={`${td} text-right text-xs font-semibold`} style={{ textAlign: "right" }}>{line.rate ? line.rate.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : <span className="text-slate-400">-</span>}</td>
      <td className={`${td} text-right text-sm font-black ${(line.amount || 0) < 0 ? "text-red-700" : ""}`} style={{ textAlign: "right" }}>{line.rate ? rs(line.amount || 0) : "-"}</td>
      <td className={`${td} text-right text-xs font-bold`} style={{ textAlign: "right" }}>{line.age ?? "-"}</td>
      <td className={`${td} text-center`}>{line.ageBucket ? <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-black ${AGE_BUCKETS.find((b) => b.key === line.ageBucket)!.pill}`}>{line.ageBucket}</span> : "-"}</td>
    </tr>
  );

  const TILES = [
    { label: "Total Amount", value: rs(tiles.amount), sub: tiles.noRate ? `${tiles.noRate} rows without rate` : "", icon: Warehouse, tone: "from-slate-800 to-slate-900" },
    { label: "Total FG Stock", value: n0(tiles.total), sub: rs(tiles.amount), icon: Warehouse, tone: "from-indigo-600 to-violet-600" },
    { label: "Opening (old stock)", value: n0(tiles.opening), sub: rs(tiles.amountOpening), icon: PackageOpen, tone: "from-amber-500 to-orange-600" },
    { label: "In Jobs", value: n0(tiles.jobs), sub: rs(tiles.amountJobs), icon: Boxes, tone: "from-emerald-600 to-teal-600" },
    { label: "In Purchases", value: n0(tiles.purchases), sub: rs(tiles.amountPurchases), icon: PackageOpen, tone: "from-violet-600 to-purple-700" },
    { label: "Items", value: String(tiles.items), icon: Layers, tone: "from-sky-600 to-cyan-600" },
    { label: "Jobs with Stock", value: String(tiles.jobCount), icon: Boxes, tone: "from-fuchsia-600 to-pink-600" },
    { label: "Negative Rows", value: String(tiles.negative), icon: TriangleAlert, tone: tiles.negative ? "from-red-600 to-rose-700" : "from-slate-500 to-slate-600", onClick: () => setRange(range === "neg" ? "" : "neg") },
  ];

  return (
    <div className="space-y-3 p-4 text-black">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-black pb-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black uppercase tracking-tight">Job-wise FG Stock <span className="group relative inline-flex cursor-help text-slate-500"><Info size={16} /><span className="pointer-events-none absolute left-0 top-6 z-30 hidden w-80 rounded-md border-2 border-black bg-white p-2 text-[11px] font-semibold normal-case tracking-normal text-slate-700 shadow-lg group-hover:block">Jobs from 17-Nov: printed − loaded − loading wastage. Opening: older stock from the physical count{asOn ? ` as on ${asOn}` : ""}, less what is loaded from it since. Purchase: each FG Purchase MRR, received − loaded against it. Age: days since the job date, MRR date or opening count date.</span></span></h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin ? <button type="button" onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 text-sm font-black text-white shadow hover:bg-emerald-800"><PackagePlus size={16} /> Add / Reduce Opening</button> : null}
          {isSystemAdmin ? <button type="button" onClick={() => setHistoryOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border-2 border-black bg-white px-3 py-2 text-sm font-bold hover:bg-slate-50"><History size={16} /> Opening History</button> : null}
          {exportsAllowed() ? <><button type="button" onClick={downloadExcel} className="rounded-md border-2 border-emerald-700 px-3 py-2 text-sm font-bold text-emerald-700">Excel</button><button type="button" onClick={downloadPdf} className="rounded-md border-2 border-red-700 px-3 py-2 text-sm font-bold text-red-700">PDF</button></> : null}
          <button type="button" onClick={togglePanels} title={panelsHidden ? "Show tiles & filters" : "Hide tiles & filters"} className={`inline-flex items-center gap-1.5 rounded-md border-2 border-black px-3 py-2 text-sm font-bold ${panelsHidden ? "bg-indigo-700 text-white" : "bg-white"}`}>{panelsHidden ? <Eye size={15} /> : <EyeOff size={15} />} {panelsHidden ? "Show filters" : "Hide filters"}</button>
          <button type="button" data-export="refresh" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 rounded-md border-2 border-black bg-white px-3 py-2 text-sm font-bold"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh</button>
        </div>
      </div>

      {notice ? <div className="flex items-center justify-between rounded-md border-2 border-emerald-600 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800"><span>{notice}</span><button type="button" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
      {error ? <div className="rounded-md border-2 border-red-600 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div> : null}

      {panelsHidden && (search || company || sourceFilter || range || ageFilter) ? <div className="flex items-center gap-2 rounded-md border-2 border-amber-500 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900">Filters are applied (hidden). <button type="button" onClick={() => { setSearch(""); setCompany(""); setSourceFilter(""); setRange(""); setAgeFilter(""); }} className="rounded border border-amber-700 bg-white px-2 py-0.5">Clear all</button></div> : null}
      {panelsHidden ? null : <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        {TILES.map((tile) => (
          <button key={tile.label} type="button" onClick={tile.onClick} className={`rounded-lg bg-gradient-to-br ${tile.tone} px-3 py-2 text-left text-white shadow transition ${tile.onClick ? "hover:shadow-lg" : "cursor-default"} ${tile.label === "Negative Rows" && range === "neg" ? "ring-4 ring-black" : ""}`}>
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wide opacity-90"><span>{tile.label}</span><tile.icon size={14} /></div>
            <div className="text-xl font-black leading-tight">{tile.value}</div>
            {(tile as any).sub ? <div className="text-[11px] font-bold opacity-90">{(tile as any).sub}</div> : null}
          </button>
        ))}
      </div>

      <div className="rounded-lg border-2 border-black bg-white p-2">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-slate-700"><Clock size={14} /> Stock ageing (positive stock) {ageFilter ? <button type="button" onClick={() => setAgeFilter("")} className="ml-auto rounded border border-black px-2 py-0.5 text-[10px] font-bold normal-case">Clear ageing filter</button> : null}</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {tiles.ageing.map((b) => {
            const total = tiles.ageing.reduce((sum, x) => sum + x.qty, 0) || 1;
            return (
              <button key={b.key} type="button" onClick={() => setAgeFilter(ageFilter === b.key ? "" : b.key)} className={`rounded-lg bg-gradient-to-br ${b.tone} px-3 py-2 text-left text-white shadow transition hover:shadow-lg ${ageFilter === b.key ? "ring-4 ring-black" : ""}`}>
                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wide opacity-90"><span>{b.label}</span><span>{Math.round((b.qty / total) * 100)}%</span></div>
                <div className="text-xl font-black leading-tight">{n0(b.qty)}</div>
                <div className="text-[11px] font-bold opacity-90">{rs(b.amount)}</div>
                <div className="mt-1 h-1.5 w-full rounded bg-white/30"><div className="h-1.5 rounded bg-white" style={{ width: `${(b.qty / total) * 100}%` }} /></div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-lg border-2 border-black bg-white p-2 lg:grid-cols-[minmax(220px,1.4fr)_4fr] lg:items-end">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search company, ERP, item or job no." className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm" />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Company</span><Select compact value={company} onChange={setCompany} options={[{ value: "", label: "All" }, ...companyOptions]} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Opening / Job</span><Select compact value={sourceFilter} onChange={setSourceFilter} options={[{ value: "", label: "All" }, { value: "Opening", label: "Opening only" }, { value: "Job", label: "Jobs only" }, { value: "Purchase", label: "Purchases only" }]} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Stock</span><Select compact value={range} onChange={setRange} options={[{ value: "", label: "All" }, { value: "neg", label: "Negative" }, { value: "upto100", label: "Up to 100" }, { value: "over100", label: "More than 100" }]} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Ageing</span><Select compact value={ageFilter} onChange={setAgeFilter} options={[{ value: "", label: "All" }, ...AGE_BUCKETS.map((b) => ({ value: b.key, label: b.label }))]} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Group by</span><Select compact value={groupBy} onChange={(value) => { setGroupBy((value || "none") as GroupBy); setCollapsed(new Set()); }} options={[{ value: "none", label: "No grouping" }, { value: "erp", label: "ERP" }, { value: "company", label: "Company" }]} placeholder="No grouping" /></div>
        </div>
      </div>

      </>}

      <div className="overflow-auto rounded-lg border-2 border-black bg-white shadow-sm">
        <table className="min-w-[1250px] w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="bg-gradient-to-r from-[#0b4773] via-[#1d4ed8] to-[#0f766e] text-white">
              <th className={`${th} w-14 text-center`}>Sl</th>
              <th className={`${th} text-center`}><SortHeader label="Opening / Job No." sortKey="source" sort={sort} onToggle={toggle} align="center" /></th>
              <th className={`${th} text-left`} style={{ textAlign: "left" }}><SortHeader label="Company" sortKey="company" sort={sort} onToggle={toggle} /></th>
              <th className={`${th} text-center`}><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggle} align="center" /></th>
              <th className={`${th} text-left`} style={{ textAlign: "left" }}><SortHeader label="Item" sortKey="itemName" sort={sort} onToggle={toggle} /></th>
              <th className={`${th} text-right`}><SortHeader label="Stock" sortKey="qty" sort={sort} onToggle={toggle} align="right" /></th>
              <th className={`${th} text-right`}><SortHeader label="Rate" sortKey="rate" sort={sort} onToggle={toggle} align="right" /></th>
              <th className={`${th} text-right`}><SortHeader label="Amount" sortKey="amount" sort={sort} onToggle={toggle} align="right" /></th>
              <th className={`${th} text-right`}><SortHeader label="Age (days)" sortKey="age" sort={sort} onToggle={toggle} align="right" /></th>
              <th className={`${th} text-center`}>Ageing</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length ? <tr><td colSpan={10} className="p-8 text-center font-bold text-slate-500">Loading…</td></tr> : null}
            {!loading && !sorted.length ? <tr><td colSpan={10} className="p-8 text-center font-bold text-slate-500">No stock rows match.</td></tr> : null}
            {groupBy === "none"
              ? sorted.map((line, index) => lineRow(line, index))
              : groups.map((group) => {
                  const subtotal = group.lines.reduce((sum, line) => sum + line.qty, 0);
                  const isCollapsed = collapsed.has(group.key);
                  return (
                    <Fragment key={group.key}>
                      <tr className="cursor-pointer bg-gradient-to-r from-slate-800 to-slate-700 text-white" onClick={() => toggleGroup(group.key)}>
                        <td className={`${td} text-center font-black`}>{isCollapsed ? "▸" : "▾"}</td>
                        <td className={`${td} text-left`} style={{ textAlign: "left" }} colSpan={4}>
                          <span className="font-black">{group.title}</span>
                          {group.sub ? <span className="ml-2 text-xs font-semibold text-slate-200">{group.sub}</span> : null}
                          <span className="ml-2 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold">{group.lines.length} rows</span>
                        </td>
                        <td className={`${td} text-right font-black ${subtotal < 0 ? "text-red-300" : ""}`}>{n0(subtotal)}</td>
                        <td className={td} />
                        <td className={`${td} text-right font-black ${group.lines.reduce((a, l) => a + (l.amount || 0), 0) < 0 ? "text-red-300" : "text-amber-200"}`}>{rs(group.lines.reduce((a, l) => a + (l.amount || 0), 0))}</td>
                        <td className={td} colSpan={2} />
                      </tr>
                      {isCollapsed ? null : group.lines.map((line, index) => lineRow(line, index))}
                    </Fragment>
                  );
                })}
          </tbody>
        </table>
      </div>

      {addOpen ? <AddToOpeningDialog source="Job-wise FG Stock" onClose={() => setAddOpen(false)} onSaved={(message) => { setNotice(message); void load(); }} /> : null}
      {historyOpen ? <OpeningHistoryDialog onClose={() => setHistoryOpen(false)} /> : null}
    </div>
  );
}

function OpeningHistoryDialog({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/fg-opening/history", { headers: getDataAuthHeaders(false) as HeadersInit })
      .then((response) => response.json().then((body) => ({ ok: response.ok, body })))
      .then(({ ok, body }) => (ok ? setRows(body || []) : setError(body?.error || "Could not load history")))
      .catch(() => setError("Could not load history"));
  }, []);
  const cell = "border border-black px-2 py-1.5";
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border-2 border-black bg-white shadow-2xl">
        <div className="flex items-center justify-between bg-gradient-to-r from-slate-800 to-indigo-700 px-4 py-3 text-white">
          <div className="flex items-center gap-2 font-black uppercase"><History size={18} /> Opening Stock Changes</div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-white/20"><X size={18} /></button>
        </div>
        <div className="overflow-auto p-3">
          {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{error}</div> : null}
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 bg-[#0b4773] text-white">
              <tr>{["When", "By", "ERP", "Item", "Firm", "Change", "Opening before → after", "Firm opening before → after", "Reason", "From"].map((label) => <th key={label} className={`${cell} text-left font-black uppercase`}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.length ? rows.map((row) => (
                <tr key={row.id} className="odd:bg-slate-50">
                  <td className={cell}>{new Date(row.updateTimestamp).toLocaleString("en-IN")}</td>
                  <td className={cell}>{row.updatedBy}</td>
                  <td className={`${cell} font-mono`}>{row.erp}</td>
                  <td className={cell}>{row.itemName}</td>
                  <td className={cell}>{row.firmName}</td>
                  <td className={`${cell} text-right font-black ${Number(row.qty) < 0 ? "text-red-700" : "text-emerald-700"}`}>{Number(row.qty) > 0 ? "+" : ""}{Number(row.qty).toLocaleString("en-IN")}</td>
                  <td className={`${cell} text-right`}>{Number(row.liveBefore).toLocaleString("en-IN")} → {Number(row.liveAfter).toLocaleString("en-IN")}</td>
                  <td className={`${cell} text-right`}>{Number(row.firmBefore).toLocaleString("en-IN")} → {Number(row.firmAfter).toLocaleString("en-IN")}</td>
                  <td className={cell}>{row.reason}</td>
                  <td className={cell}>{row.source}</td>
                </tr>
              )) : <tr><td colSpan={10} className="p-6 text-center font-bold text-slate-500">{error ? "" : "No additions yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
