import { Fragment, useEffect, useMemo, useState } from "react";
import { Columns3, FileSpreadsheet, FileText, Minus, Plus, RefreshCw, Search, X } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";
import { Select } from "../components/Select";

type Movement = { entity: string; id: string; date: string; kind: string; qty: number; ref?: string };
type LiveRow = {
  itemType: "FG" | "PHP" | "PLATE";
  erp: string;
  itemName: string;
  company?: string;
  opening: number;
  production: number;
  receiptPurchase: number;
  receiptRejection: number;
  dispatched: number;
  loadingWastage: number;
  live: number;
  movements: Movement[];
};
type LiveResponse = { cutoff: { asOn: string; cutoffDate: string } | null; rows: LiveRow[] };

const TABS: Array<{ key: LiveRow["itemType"]; label: string }> = [
  { key: "FG", label: "FG (Unit-II)" },
  { key: "PHP", label: "PHP" },
  { key: "PLATE", label: "Plate" },
];
const KIND_LABEL: Record<string, string> = {
  production: "Printed / produced",
  receiptPurchase: "FG Purchase MRR",
  receiptRejection: "Rejection In MRR",
  dispatched: "Loaded",
  loadingWastage: "Loading wastage",
};
type ColKey = "erp" | "party" | "item" | "opening" | "production" | "receipts" | "loaded" | "wastage" | "live";
const COLS: Array<{ key: ColKey; label: string; num?: boolean; get: (r: LiveRow) => string | number }> = [
  { key: "erp", label: "ERP", get: (r) => r.erp },
  { key: "party", label: "Party Name", get: (r) => r.company || "" },
  { key: "item", label: "Item", get: (r) => r.itemName },
  { key: "opening", label: "Opening", num: true, get: (r) => r.opening },
  { key: "production", label: "Production", num: true, get: (r) => r.production },
  { key: "receipts", label: "Receipts", num: true, get: (r) => r.receiptPurchase + r.receiptRejection },
  { key: "loaded", label: "Loaded", num: true, get: (r) => r.dispatched },
  { key: "wastage", label: "Loading Wastage", num: true, get: (r) => r.loadingWastage },
  { key: "live", label: "Live Stock", num: true, get: (r) => r.live },
];
const HIDE_KEY = "live-stock-hidden-cols";
const fmt = (value: number) => (value ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "-");

export function LiveStockReport() {
  const [data, setData] = useState<LiveResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<LiveRow["itemType"]>("FG");
  const [query, setQuery] = useState("");
  const [onlyMoved, setOnlyMoved] = useState(false);
  const [open, setOpen] = useState<string>("");
  const [party, setParty] = useState("");
  const [erpQ, setErpQ] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "in" | "zero" | "neg">("all");
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 } | null>(null);
  const [showCols, setShowCols] = useState(false);
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(1);
  const [hidden, setHidden] = useState<ColKey[]>(() => { try { return JSON.parse(localStorage.getItem(HIDE_KEY) || "[]"); } catch { return []; } });
  const toggleCol = (k: ColKey) => setHidden((h) => { const n = h.includes(k) ? h.filter((x) => x !== k) : [...h, k]; try { localStorage.setItem(HIDE_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const cols = COLS.filter((c) => !hidden.includes(c.key));
  const clearFilters = () => { setQuery(""); setErpQ(""); setParty(""); setStockFilter("all"); setOnlyMoved(false); setSort(null); };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/live-stock", { headers: getDataAuthHeaders(false) as HeadersInit });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error || "Could not load live stock");
      setData(body);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const e = erpQ.trim().toLowerCase();
    const list = (data?.rows || [])
      .filter((row) => row.itemType === tab)
      .filter((row) => !onlyMoved || row.movements.length > 0)
      .filter((row) => !q || row.itemName.toLowerCase().includes(q))
      .filter((row) => !e || row.erp.toLowerCase().includes(e))
      .filter((row) => !party || (row.company || "") === party)
      .filter((row) => stockFilter === "all" || (stockFilter === "in" ? row.live > 0 : stockFilter === "zero" ? Math.abs(row.live) < 0.0001 : row.live < 0));
    if (sort) { const c = COLS.find((x) => x.key === sort.key)!; return list.sort((a, b) => { const x = c.get(a), y = c.get(b); return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir; }); }
    return list.sort((a, b) => (a.live < 0 ? -1 : 0) - (b.live < 0 ? -1 : 0) || a.itemName.localeCompare(b.itemName));
  }, [data, tab, query, erpQ, party, stockFilter, onlyMoved, sort]);
  useEffect(() => { setPage(1); }, [tab, query, erpQ, party, stockFilter, onlyMoved, sort, pageSize]);
  const pages = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const pageRows = pageSize ? rows.slice((page - 1) * pageSize, page * pageSize) : rows;
  const parties = useMemo(() => Array.from(new Set((data?.rows || []).filter((r) => r.itemType === tab).map((r) => r.company || "").filter(Boolean))).sort(), [data, tab]);
  const totalFor = (k: ColKey) => rows.reduce((t, r) => t + Number(COLS.find((c) => c.key === k)!.get(r) || 0), 0);
  const tabLabel = TABS.find((t) => t.key === tab)?.label || tab;
  const stamp = () => new Date().toLocaleString("en-GB");
  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const aoa: (string | number)[][] = [cols.map((c) => c.label)];
    aoa.push(cols.map((c, i) => (c.num ? Math.round(totalFor(c.key) * 100) / 100 : i === 0 ? `TOTAL (${rows.length} items)` : "")));
    for (const r of rows) aoa.push(cols.map((c) => c.get(r)));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = cols.map((c) => ({ wch: c.key === "item" || c.key === "party" ? 40 : 14 }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, tab);
    XLSX.writeFile(wb, `Live_Stock_${tab}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const exportPdf = async () => {
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(13); doc.text(`Live Stock – ${tabLabel}`, 10, 12);
    doc.setFontSize(8); doc.text(`Printed ${stamp()}  ·  ${rows.length} items`, 10, 17);
    const total = cols.map((c, i) => (c.num ? fmt(totalFor(c.key)) : i === 0 ? "TOTAL" : ""));
    autoTable(doc, { startY: 20, head: [cols.map((c) => c.label)], body: [total, ...rows.map((r) => cols.map((c) => { const v = c.get(r); return typeof v === "number" ? fmt(v) : v; }))], styles: { fontSize: 7, cellPadding: 1.2 }, headStyles: { fillColor: [3, 105, 161] },
      columnStyles: Object.fromEntries(cols.map((c, i) => [i, { halign: c.num ? "right" : "left" }])), didParseCell: (d) => { if (d.section === "body" && d.row.index === 0) { d.cell.styles.fontStyle = "bold"; d.cell.styles.fillColor = [224, 231, 255]; } } });
    doc.save(`Live_Stock_${tab}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };
  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => ({
          opening: sum.opening + row.opening,
          production: sum.production + row.production,
          receipt: sum.receipt + row.receiptPurchase + row.receiptRejection,
          dispatched: sum.dispatched + row.dispatched,
          wastage: sum.wastage + row.loadingWastage,
          live: sum.live + row.live,
          negative: sum.negative + (row.live < 0 ? 1 : 0),
        }),
        { opening: 0, production: 0, receipt: 0, dispatched: 0, wastage: 0, live: 0, negative: 0 },
      ),
    [rows],
  );

  const th = "border border-slate-400 px-2 py-2";
  const td = "border border-slate-300 px-2 py-1.5";
  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold text-slate-800">Live FG / PHP / Plate Stock</h1>
        <button onClick={() => void exportExcel()} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-emerald-700"><FileSpreadsheet className="h-4 w-4" /> Excel</button>
        <button onClick={() => void exportPdf()} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-700"><FileText className="h-4 w-4" /> PDF</button>
        <div className="relative">
          <button onClick={() => setShowCols((v) => !v)} className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold hover:bg-slate-50"><Columns3 className="h-4 w-4" /> Columns</button>
          {showCols && <div className="absolute right-0 z-30 mt-1 w-52 rounded-md border border-slate-300 bg-white p-2 shadow-lg">{COLS.map((c) => <label key={c.key} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={!hidden.includes(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}</label>)}</div>}
        </div>
        <a href="#/reports/live-stock/job-wise" className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-bold text-white hover:bg-sky-800">Job-wise FG</a>
        <button onClick={() => void load()} className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold hover:bg-slate-50" disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button key={item.key} onClick={() => setTab(item.key)} className={`rounded-md px-4 py-1.5 text-sm font-bold ${tab === item.key ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{item.label}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 items-center gap-2 rounded-md border border-slate-300 bg-slate-50 p-2 md:grid-cols-[130px_1fr_1.4fr_150px_auto_auto]">
        <input value={erpQ} onChange={(event) => setErpQ(event.target.value)} placeholder="ERP" className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
        <div className="relative"><Search className="absolute left-2 top-2 h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Item" className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-2 text-sm" /></div>
        <Select compact value={party} onChange={setParty} options={[{ value: "", label: "All parties" }, ...parties.map((p) => ({ value: p, label: p }))]} placeholder="Party" />
        <select value={stockFilter} onChange={(event) => setStockFilter(event.target.value as any)} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm"><option value="all">All stock</option><option value="in">In stock</option><option value="zero">Zero</option><option value="neg">Negative</option></select>
        <label className="flex items-center gap-1 whitespace-nowrap text-sm text-slate-700"><input type="checkbox" checked={onlyMoved} onChange={(event) => setOnlyMoved(event.target.checked)} /> Only movement</label>
        <button onClick={clearFilters} className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm hover:bg-slate-100"><X className="h-4 w-4" /> Clear</button>
      </div>

      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
        <table className="w-full min-w-[1100px] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-sky-800 text-left text-xs uppercase text-white">
            <tr>
              <th className={`${th} w-12 text-center`}>#</th>
              {cols.map((c) => <th key={c.key} onClick={() => setSort((cur) => (cur?.key === c.key ? (cur.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))} className={`${th} cursor-pointer select-none whitespace-nowrap ${c.num ? "text-right" : ""}`}>{c.label}{sort?.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</th>)}
              <th className={`${th} w-14 text-center`}>View</th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-indigo-50 font-bold">
              <td className={td} />
              {cols.map((c, i) => <td key={c.key} className={`${td} ${c.num ? "text-right" : ""}`}>{c.num ? fmt(totalFor(c.key)) : i === 0 ? `Total (${rows.length})` : ""}</td>)}
              <td className={td} />
            </tr>
            {pageRows.map((row, idx) => {
              const key = `${row.itemType}|${row.erp}`;
              const negative = row.live < 0;
              const isOpen = open === key;
              return (
                <Fragment key={key}>
                  <tr className={`${negative ? "bg-red-50" : idx % 2 ? "bg-slate-50" : "bg-white"} hover:bg-sky-50`}>
                    <td className={`${td} text-center text-slate-500`}>{(page - 1) * (pageSize || 0) + idx + 1}</td>
                    {cols.map((c) => {
                      const v = c.get(row);
                      if (c.key === "live") return <td key={c.key} className={`${td} text-right font-bold ${negative ? "text-red-700" : "text-slate-900"}`}>{row.live.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>;
                      return <td key={c.key} className={`${td} ${c.num ? "text-right" : ""} ${c.key === "erp" ? "whitespace-nowrap font-mono font-bold" : ""}`}>{c.num ? fmt(v as number) : (v as string) || "-"}</td>;
                    })}
                    <td className={`${td} text-center`}>
                      <button onClick={() => setOpen(isOpen ? "" : key)} title={isOpen ? "Hide details" : "Show details"} className={`inline-flex h-7 w-7 items-center justify-center rounded border ${isOpen ? "border-rose-500 bg-rose-50 text-rose-700" : "border-sky-600 bg-sky-50 text-sky-700"}`}>{isOpen ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}</button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={cols.length + 2} className="border border-slate-300 bg-slate-50 px-6 py-2">
                        {row.movements.length === 0 ? <span className="text-xs text-slate-500">No movement.</span> : (
                          <table className="border-collapse text-xs">
                            <thead><tr className="bg-slate-200">{["Date", "Type", "Slip / Job", "Qty"].map((h) => <th key={h} className="border border-slate-300 px-2 py-1 text-left">{h}</th>)}</tr></thead>
                            <tbody>
                              {row.movements.map((movement, index) => (
                                <tr key={`${movement.id}-${index}`}>
                                  <td className="border border-slate-300 px-2 py-1">{movement.date}</td>
                                  <td className="border border-slate-300 px-2 py-1">{KIND_LABEL[movement.kind] || movement.kind}</td>
                                  <td className="border border-slate-300 px-2 py-1">{movement.ref}</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right">{movement.kind === "dispatched" || movement.kind === "loadingWastage" ? "−" : "+"}{fmt(movement.qty)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-600">Rows</span>
        <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))} className="rounded-md border border-slate-300 px-2 py-1">{[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}<option value={0}>All</option></select>
        <span className="text-slate-600">{rows.length ? `${(page - 1) * (pageSize || rows.length) + 1}–${pageSize ? Math.min(page * pageSize, rows.length) : rows.length} of ${rows.length}` : "0 items"}</span>
        <div className="ml-auto flex items-center gap-1">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-40">Prev</button>
          {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 2).map((n, i, arr) => <Fragment key={n}>{i > 0 && n - arr[i - 1] > 1 ? <span className="px-1">…</span> : null}<button onClick={() => setPage(n)} className={`rounded border px-2 py-1 ${n === page ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white"}`}>{n}</button></Fragment>)}
          <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
