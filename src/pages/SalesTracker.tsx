import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, RefreshCw, Search } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { exportsAllowed } from "../lib/exportPolicy";
import { monthLabel, nameKey, num } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { Chip, FY_MONTHS, fyIndex, GROUP_CHOICES, indiaToday, inr, Kpi, Notice, personOf, Segmented, short, Spark, ui, useSalesReport, type GroupChoice } from "./salesDash";

// Sales Tracker (owner, 18-Dec-2026). Reference only: the old "SALES TARCKER DASHBOARD" tab (period sales by
// company, contribution %, sales against target, month-on-month trend). Data: /api/sales-report, one or both groups.

export function SalesTracker() {
  const [choice, setChoice] = useState<GroupChoice>("BOTH");
  const [date, setDate] = useState(indiaToday());
  const [reload, setReload] = useState(0);
  const { data, loading, error } = useSalesReport(choice, date, reload);
  const month = data?.month || date.slice(0, 7);
  const last = fyIndex(month);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [from, to] = range && range[1] <= last ? range : [last, last];
  const [orderBy, setOrderBy] = useState<"sales" | "target">("sales");
  const [person, setPerson] = useState("");
  const [search, setSearch] = useState("");

  const isMonth = from === last && to === last;
  const fyYear = Number((data?.yearStart || "2026").slice(0, 4));
  const monthOf = (index: number) => `${index < 9 ? fyYear : fyYear + 1}-${String(((index + 3) % 12) + 1).padStart(2, "0")}`;
  const periodName = from === to ? monthLabel(monthOf(from)) : `${monthLabel(monthOf(from))} – ${monthLabel(monthOf(to))}`;

  // Customers only: related parties (group firms, Pawan Kraft, Purbanchal, Megha Trading) are left out, as the old SALES TRACKER.
  const rows = useMemo(() => (data?.rows || []).filter((row: any) => !row.related).map((row: any) => {
    const sales = (row.months || []).slice(from, to + 1).reduce((t: number, v: number) => t + num(v), 0);
    return { ...row, sales, trend: (row.months || []).slice(0, last + 1) };
  }), [data, from, to, last]);
  const persons = useMemo(() => Array.from(new Set<string>(rows.map(personOf))).sort(), [rows]);
  const active = rows.filter((row: any) => Math.round(row.sales) || (isMonth && Math.round(num(row.target))));
  const listed = active.filter((row: any) => (!person || personOf(row) === person) && (!search.trim() || nameKey(row.company).includes(nameKey(search))));
  const total = listed.reduce((t: number, row: any) => t + row.sales, 0);
  const allSales = active.reduce((t: number, row: any) => t + row.sales, 0);
  const target = listed.reduce((t: number, row: any) => t + num(row.target), 0);
  const top10 = [...listed].sort((a: any, b: any) => b.sales - a.sales).slice(0, 10).reduce((t: number, row: any) => t + row.sales, 0);
  const ordered = useMemo(() => [...listed].sort((a: any, b: any) => orderBy === "target" ? num(b.target) - num(a.target) || b.sales - a.sales : b.sales - a.sales), [listed, orderBy]);
  const { sorted, sort, toggle } = useTableSort(ordered, (row: any, key) => key === "person" ? personOf(row) : key === "share" ? row.sales : key === "achieved" ? (num(row.target) > 0 ? row.sales / num(row.target) : -1) : row[key], []);

  const chart = useMemo(() => FY_MONTHS.slice(0, last + 1).map((name, index) => ({
    name, index, value: Math.round(rows.filter((row: any) => !person || personOf(row) === person).reduce((t: number, row: any) => t + num(row.months?.[index]), 0)),
  })), [rows, last, person]);

  const achieved = (row: any) => {
    const t = num(row.target);
    if (!t) return <Chip tone="none">No target</Chip>;
    const pct = (row.sales / t) * 100;
    return <Chip tone={pct >= 100 ? "good" : pct >= 75 ? "ok" : "bad"}>{pct.toFixed(0)}%</Chip>;
  };
  const basis = data ? `Sales ${data.withGst ? "with" : "before"} GST${data.creditNotes ? ", minus credit notes" : ""}; related parties (group firms, Pawan Kraft, Purbanchal, Megha Trading) left out.` : "";

  function exportExcel() {
    const out = sorted.map((row: any, i: number) => ({
      "#": i + 1, Company: row.company, "Dealing Person": personOf(row), [`Sales ${periodName}`]: Math.round(row.sales), "Share %": total ? Number(((row.sales / total) * 100).toFixed(2)) : 0,
      ...(isMonth ? { Target: Math.round(num(row.target)), "Achieved %": num(row.target) ? Number(((row.sales / num(row.target)) * 100).toFixed(1)) : "" } : {}),
      ...Object.fromEntries(FY_MONTHS.slice(0, last + 1).map((m, idx) => [m, Math.round(num(row.months?.[idx]))])),
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(out), "Sales Tracker");
    XLSX.writeFile(book, `Sales Tracker ${periodName}.xlsx`);
  }

  const H = (label: string, key: string, align?: "right") => <th className={`${ui.th} ${align === "right" ? "text-right" : ""}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></th>;

  return (
    <div className={ui.page}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Sales Tracker</h2>
          <p className="text-sm font-medium text-slate-700">Who is buying, how much, and how it compares with target · {periodName}</p>
        </div>
        <div className="flex items-center gap-2">
          {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!sorted.length} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-40"><Download size={15} /> Excel</button> : null}
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
      </div>

      <div className={`${ui.card} flex flex-wrap items-end gap-3 p-3`}>
        <div><span className={ui.label}>Firms</span><Segmented value={choice} options={GROUP_CHOICES} onChange={(v) => { setChoice(v); setPerson(""); }} /></div>
        <div className="w-40"><span className={ui.label}>As on</span><input type="date" aria-label="As on" value={date} min="2025-04-01" max={indiaToday()} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setRange(null); } }} className={ui.input} /></div>
        <div className="w-32"><span className={ui.label}>From month</span>
          <select aria-label="From month" value={from} onChange={(e) => { const f = Number(e.target.value); setRange([f, Math.max(f, to)]); }} className={ui.input}>{FY_MONTHS.slice(0, last + 1).map((m, i) => <option key={m} value={i}>{m}</option>)}</select></div>
        <div className="w-32"><span className={ui.label}>To month</span>
          <select aria-label="To month" value={to} onChange={(e) => { const t = Number(e.target.value); setRange([Math.min(from, t), t]); }} className={ui.input}>{FY_MONTHS.slice(0, last + 1).map((m, i) => <option key={m} value={i}>{m}</option>)}</select></div>
        <div className="w-48"><span className={ui.label}>Dealing person</span>
          <select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={ui.input}><option value="">Everyone</option>{persons.map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
        <div className="min-w-[200px] flex-1"><span className={ui.label}>Search</span>
          <div className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company" className={`${ui.input} pl-9`} /></div></div>
        <div><span className={ui.label}>Order by</span><Segmented value={orderBy} options={[["sales", "Sales"], ["target", "Target"]]} onChange={(v) => setOrderBy(v as "sales" | "target")} /></div>
      </div>

      {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
      {!data ? (loading ? <div className="flex justify-center py-16"><Spinner /></div> : null) : (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label={`Sales · ${periodName}`} value={short(total)} sub={`${listed.filter((r: any) => Math.round(r.sales)).length} companies billed`} note={basis} />
            <Kpi label="Top 10 share" tone="sky" value={total ? `${((top10 / total) * 100).toFixed(1)}%` : "-"} sub={`${short(top10)} from the 10 biggest`} />
            {isMonth ? (
              <Kpi label="Month target" tone="amber" value={target ? short(target) : "-"} sub={target ? `${((total / target) * 100).toFixed(1)}% achieved` : month < data.targetsFrom ? `Targets start ${monthLabel(data.targetsFrom)}` : "No targets set"} note="Targets page, this month" />
            ) : (
              <Kpi label="Monthly average" tone="amber" value={short(total / (to - from + 1))} sub={`over ${to - from + 1} months`} />
            )}
            <Kpi label={person || search ? "Share of all sales" : "Year to date"} tone="emerald" value={person || search ? (allSales ? `${((total / allSales) * 100).toFixed(1)}%` : "-") : short(rows.reduce((t: number, r: any) => t + num(r.ytd), 0))} sub={person || search ? `of ${short(allSales)}` : `from ${monthLabel(`${fyYear}-04`)}`} />
          </div>

          <div className={`${ui.card} p-4`}>
            <div className="mb-2 flex items-baseline justify-between"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">Month on month</h3><span className="text-xs font-medium text-slate-700">Click a bar to see that month</span></div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "#0f172a", fontSize: 12 }} />
                  <YAxis tickLine={false} axisLine={false} width={64} tick={{ fill: "#0f172a", fontSize: 11 }} tickFormatter={(v) => short(v).replace("₹", "")} />
                  <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v) => [inr(v), "Sales"]} />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]} onClick={(entry: any) => setRange([entry.index, entry.index])} className="cursor-pointer">
                    {chart.map((entry) => <Cell key={entry.name} fill={entry.index >= from && entry.index <= to ? "#7c3aed" : "#ddd6fe"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className={`${ui.card} overflow-hidden`}>
            <div data-plain-table className="max-h-[calc(100vh-180px)] overflow-auto">
              <table className="w-full min-w-[1000px] border-separate border-spacing-0">
                <thead><tr>
                  <th className={`${ui.th} w-12`}>#</th>{H("Company", "company")}{H("Person", "person")}{H(`Sales`, "sales", "right")}{H("Share", "share")}
                  {isMonth ? <>{H("Target", "target", "right")}{H("Achieved", "achieved")}</> : null}
                  <th className={ui.th}>Trend {FY_MONTHS[0]}–{FY_MONTHS[last]}</th>
                </tr></thead>
                <tbody>
                  {!sorted.length ? <tr><td colSpan={8} className="px-6 py-12 text-center text-sm font-semibold text-slate-700">No sales in this period.</td></tr> : sorted.map((row: any, i: number) => {
                    const share = total ? (row.sales / total) * 100 : 0;
                    return (
                      <tr key={row.key} className="hover:bg-violet-50/50">
                        <td className={`${ui.td} text-slate-700 tabular-nums`}>{i + 1}</td>
                        <td className={`${ui.td} max-w-[320px] font-semibold`}>{row.company}{!row.inMaster ? <div className="text-[11px] font-semibold text-rose-700">Not in Companies Master</div> : null}</td>
                        <td className={ui.td}>{row.person ? personOf(row) : <span className="text-slate-500">—</span>}</td>
                        <td className={`${ui.num} font-bold`}>{inr(row.sales)}</td>
                        <td className={`${ui.td} w-40`}><div className="flex items-center gap-2"><div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-violet-600" style={{ width: `${Math.min(100, share * 4)}%` }} /></div><span className="w-12 text-right text-xs font-semibold tabular-nums">{share.toFixed(1)}%</span></div></td>
                        {isMonth ? <><td className={ui.num}>{num(row.target) ? inr(row.target) : <span className="text-slate-500">—</span>}</td><td className={ui.td}>{achieved(row)}</td></> : null}
                        <td className={ui.td}><Spark values={row.trend} highlight={[from, to]} /></td>
                      </tr>
                    );
                  })}
                </tbody>
                {sorted.length ? <tfoot><tr className="bg-violet-50 font-bold">
                  <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5" /><td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-sm">Total · {sorted.length} companies</td><td className="sticky bottom-0 bg-violet-50" />
                  <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-right text-sm tabular-nums">{inr(total)}</td><td className="sticky bottom-0 bg-violet-50" />
                  {isMonth ? <><td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-right text-sm tabular-nums">{inr(target)}</td><td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-sm">{target ? `${((total / target) * 100).toFixed(0)}%` : ""}</td></> : null}
                  <td className="sticky bottom-0 bg-violet-50" />
                </tr></tfoot> : null}
              </table>
            </div>
          </div>
          <Notice>{basis} Month figures for the running month are up to {data.date ? data.date.split("-").reverse().join("-") : ""}. {isMonth ? "" : "Targets show only when a single month is chosen."}</Notice>
        </div>
      )}
    </div>
  );
}
