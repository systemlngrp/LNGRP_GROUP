import { useMemo, useState } from "react";
import { Eye, EyeOff, Columns3 } from "lucide-react";
import { useServerReport } from "../hooks/useServerReport";
import { ORDERS_TILES_FROM, type PendingPoDetailRow } from "../lib/reports/summarySheetTiles";

// Owner, 23-Dec-2026: Total Pending PO (Sales menu) — the orders behind the "Total Pending PO Value" tile:
// (order qty − cancelled − qty in jobs) × rate, from 17-11-2026 to today by default.
const TABLES = ["orders", "orders_schedule", "productions", "php_job_master", "plate_job_master", "companies", "firms", "npd"];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtDate = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "");
const money = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const ageDays = (iso: string) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(`${iso}T00:00:00`).getTime()) / 86400000)) : 0);

type Col = { key: string; label: string; num?: boolean; get: (r: PendingPoDetailRow) => string | number };
const COLS: Col[] = [
  { key: "orderNo", label: "Order No", get: (r) => r.orderNo },
  { key: "orderDate", label: "Order Date", get: (r) => fmtDate(r.orderDate) },
  { key: "firm", label: "Firm", get: (r) => r.firm },
  { key: "company", label: "Company", get: (r) => r.company },
  { key: "erp", label: "ERP", get: (r) => r.erp },
  { key: "item", label: "Item", get: (r) => r.item },
  { key: "poNumber", label: "PO No", get: (r) => [r.poNumber, r.poType].filter(Boolean).join(" · ") },
  { key: "qty", label: "Order Qty", num: true, get: (r) => r.qty },
  { key: "cancelled", label: "Cancelled", num: true, get: (r) => r.cancelled },
  { key: "inJobs", label: "In Jobs", num: true, get: (r) => r.inJobs },
  { key: "pending", label: "Pending Qty", num: true, get: (r) => r.pending },
  { key: "rate", label: "Rate", num: true, get: (r) => r.rate },
  { key: "value", label: "Pending Value", num: true, get: (r) => r.value },
  { key: "age", label: "Age (days)", num: true, get: (r) => ageDays(r.orderDate) },
];

const pref = (key: string, fallback: boolean) => { try { const v = localStorage.getItem(key); return v == null ? fallback : v !== "0"; } catch { return fallback; } };
const save = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* ignore */ } };

export default function TotalPendingPo() {
  const { result, loading, failed } = useServerReport<PendingPoDetailRow[]>("pending-po-detail", {}, TABLES, true, { minRefreshMs: 60_000 });
  const rows = result || [];
  const [showTiles, setShowTiles] = useState(() => pref("tpp-tiles", true));
  const [showFilters, setShowFilters] = useState(() => pref("tpp-filters", true));
  const [showCols, setShowCols] = useState(false);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("tpp-hidden") || "[]"); } catch { return []; } });
  const [search, setSearch] = useState("");
  const [firm, setFirm] = useState("");
  const [company, setCompany] = useState("");
  const [item, setItem] = useState("");
  const [po, setPo] = useState("");
  const [from, setFrom] = useState(ORDERS_TILES_FROM);
  const [to, setTo] = useState(today());
  const [sortKey, setSortKey] = useState("orderDate");
  const [asc, setAsc] = useState(false);

  const opts = (get: (r: PendingPoDetailRow) => string) => Array.from(new Set(rows.map(get).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const firmOpts = useMemo(() => opts((r) => r.firm), [rows]);
  const companyOpts = useMemo(() => opts((r) => r.company), [rows]);
  const itemOpts = useMemo(() => opts((r) => r.item), [rows]);
  const poOpts = useMemo(() => opts((r) => r.poNumber), [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => (!from || r.orderDate >= from) && (!to || r.orderDate <= to)
      && (!firm || r.firm === firm) && (!company || r.company === company) && (!item || r.item === item) && (!po || r.poNumber === po)
      && (!q || [r.orderNo, r.company, r.item, r.erp, r.poNumber, r.firm].some((v) => v.toLowerCase().includes(q))));
    const col = COLS.find((c) => c.key === sortKey);
    if (col) list.sort((a, b) => { const x = sortKey === "orderDate" ? a.orderDate : col.get(a); const y = sortKey === "orderDate" ? b.orderDate : col.get(b); const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)); return asc ? c : -c; });
    return list;
  }, [rows, search, firm, company, item, po, from, to, sortKey, asc]);

  const totals = useMemo(() => ({ orders: filtered.length, pending: filtered.reduce((t, r) => t + r.pending, 0), value: filtered.reduce((t, r) => t + r.value, 0) }), [filtered]);
  const cols = COLS.filter((c) => !hidden.includes(c.key));

  const toggleCol = (key: string) => setHidden((h) => { const next = h.includes(key) ? h.filter((k) => k !== key) : [...h, key]; save("tpp-hidden", JSON.stringify(next)); return next; });
  const sortBy = (key: string) => { if (sortKey === key) setAsc((a) => !a); else { setSortKey(key); setAsc(true); } };

  const exportRows = async (kind: "xlsx" | "pdf") => {
    const head = ["SL No", ...cols.map((c) => c.label)];
    const body = filtered.map((r, i) => [i + 1, ...cols.map((c) => c.get(r))]);
    const stamp = today();
    if (kind === "xlsx") {
      const XLSX = await import("xlsx");
      const ws = XLSX.utils.aoa_to_sheet([head, ...body, ["", ...cols.map((c) => (c.key === "pending" ? totals.pending : c.key === "value" ? totals.value : c.key === "orderNo" ? "TOTAL" : ""))]]);
      ws["!cols"] = head.map((h) => ({ wch: h === "Company" || h === "Item" ? 40 : 14 }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Total Pending PO");
      XLSX.writeFile(wb, `Total_Pending_PO_${stamp}.xlsx`);
      return;
    }
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(13); doc.text("TOTAL PENDING PO", 10, 12);
    doc.setFontSize(8); doc.text(`${fmtDate(from)} to ${fmtDate(to)}  ·  ${totals.orders} orders  ·  Pending qty ${money(totals.pending)}  ·  Pending value Rs ${money(totals.value)}  ·  Printed ${new Date().toLocaleString("en-IN")}`, 10, 17);
    autoTable(doc, { startY: 20, head: [head], body: body.map((r) => r.map((v) => (typeof v === "number" ? money(v) : String(v)))), theme: "grid", styles: { fontSize: 6.5, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: 0.1 }, headStyles: { fillColor: [224, 102, 102], textColor: 255 } });
    doc.save(`Total_Pending_PO_${stamp}.pdf`);
  };

  const sel = (label: string, value: string, set: (v: string) => void, options: string[]) => (
    <label className="text-[11px] font-black uppercase text-slate-700">{label}
      <select value={value} onChange={(e) => set(e.target.value)} className="mt-1 w-full rounded border border-black px-2 py-1.5 text-sm font-normal normal-case">
        <option value="">All</option>{options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
  const btn = "w-auto shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold text-black hover:bg-slate-50";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div>
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">Total Pending PO</h2>
          <div className="text-xs font-semibold text-slate-600">Order value not yet planned into jobs · (order qty − cancelled − in jobs) × rate</div>
        </div>
        <div className="flex w-auto flex-nowrap items-center gap-2">
        <button type="button" className={btn} onClick={() => setShowTiles((v) => { save("tpp-tiles", v ? "0" : "1"); return !v; })}>{showTiles ? <EyeOff size={15} /> : <Eye size={15} />} Tiles</button>
        <button type="button" className={btn} onClick={() => setShowFilters((v) => { save("tpp-filters", v ? "0" : "1"); return !v; })}>{showFilters ? <EyeOff size={15} /> : <Eye size={15} />} Filters</button>
        <div className="relative w-auto shrink-0">
          <button type="button" className={btn} onClick={() => setShowCols((v) => !v)}><Columns3 size={15} /> Columns</button>
          {showCols && <div className="absolute right-0 z-20 mt-1 w-48 rounded border border-black bg-white p-2 shadow">
            {COLS.map((c) => <label key={c.key} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={!hidden.includes(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}</label>)}
          </div>}
        </div>
        <button type="button" onClick={() => void exportRows("xlsx")} title="Download Excel" className="w-auto shrink-0 rounded border border-emerald-700 bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Excel</button>
        <button type="button" onClick={() => void exportRows("pdf")} title="Download PDF" className="w-auto shrink-0 rounded border border-rose-700 bg-rose-600 px-3 py-2 text-sm font-bold text-white">PDF</button>
        </div>
      </div>

      {showTiles && <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-lg border-2 border-black bg-indigo-50 p-3 text-indigo-900"><div className="text-[11px] font-black uppercase">Orders</div><div className="text-xl font-black tabular-nums">{totals.orders}</div></div>
        <div className="rounded-lg border-2 border-black bg-amber-50 p-3 text-amber-900"><div className="text-[11px] font-black uppercase">Pending Qty</div><div className="text-xl font-black tabular-nums">{money(totals.pending)}</div></div>
        <div className="rounded-lg border-2 border-black bg-[#e06666] p-3 text-white"><div className="text-[11px] font-black uppercase">Total Pending PO Value</div><div className="text-xl font-black tabular-nums">₹ {money(Math.round(totals.value))}</div></div>
      </div>}

      {showFilters && <div className="space-y-3 rounded border border-black bg-white p-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order no, company, item, ERP, PO" className="w-full rounded border border-black px-3 py-2 text-sm" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {sel("Firm", firm, setFirm, firmOpts)}
          {sel("Company", company, setCompany, companyOpts)}
          {sel("Item", item, setItem, itemOpts)}
          {sel("PO Number", po, setPo, poOpts)}
          <label className="text-[11px] font-black uppercase text-slate-700">From Date<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full rounded border border-black px-2 py-1.5 text-sm" /></label>
          <label className="text-[11px] font-black uppercase text-slate-700">To Date<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 w-full rounded border border-black px-2 py-1.5 text-sm" /></label>
        </div>
        <button type="button" onClick={() => { setSearch(""); setFirm(""); setCompany(""); setItem(""); setPo(""); setFrom(ORDERS_TILES_FROM); setTo(today()); }} className="text-xs font-bold text-indigo-700 underline">Reset filters</button>
      </div>}

      <div className="max-h-[70vh] overflow-auto rounded border border-black bg-white">
        {loading && !result ? <div className="p-6 text-center text-sm font-bold text-slate-600">Loading…</div>
          : failed ? <div className="p-6 text-center text-sm font-bold text-red-700">Could not load the report. Please refresh.</div>
          : <table className="min-w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-[#4d7c0f] text-white">
              <tr>
                <th className="border border-black px-2 py-2">SL</th>
                {cols.map((c) => <th key={c.key} onClick={() => sortBy(c.key)} className="cursor-pointer select-none whitespace-nowrap border border-black px-2 py-2">{c.label}{sortKey === c.key ? (asc ? " ▲" : " ▼") : ""}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => (
                <tr key={r.orderId} className={`${i % 2 ? "bg-slate-50" : "bg-white"} hover:bg-amber-50`}>
                  <td className="border border-black px-2 py-1.5 text-center">{i + 1}</td>
                  {cols.map((c) => { const v = c.get(r); return <td key={c.key} className={`border border-black px-2 py-1.5 ${c.num ? "text-right tabular-nums" : ""} ${c.key === "value" ? "font-bold" : ""}`}>{typeof v === "number" ? money(v) : v}</td>; })}
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={cols.length + 1} className="p-6 text-center text-slate-500">No pending PO.</td></tr>}
            </tbody>
            {filtered.length > 0 && <tfoot className="bg-slate-100 font-black">
              <tr>
                <td className="border border-black px-2 py-1.5">Total</td>
                {cols.map((c) => <td key={c.key} className="border border-black px-2 py-1.5 text-right tabular-nums">{c.key === "pending" ? money(totals.pending) : c.key === "value" ? money(totals.value) : ""}</td>)}
              </tr>
            </tfoot>}
          </table>}
      </div>
    </div>
  );
}
