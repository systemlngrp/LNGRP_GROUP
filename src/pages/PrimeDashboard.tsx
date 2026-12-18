import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Phone, RefreshCw, Search } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { monthLabel, nameKey, num, targetApi } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { dmy, FY_MONTHS, fyIndex, GROUP_CHOICES, indiaToday, inr, Kpi, Notice, personOf, Segmented, short, ui, useSalesReport, type GroupChoice } from "./salesDash";

// Prime Dashboard (owner, 18-Dec-2026). Reference only: the old "PRIME DASHBOARD" tab (overdues and the next 7 days
// by dealing person, a company's sales month by month, one item's quantity and value month by month).

const qty = (v: unknown) => Math.round(num(v)).toLocaleString("en-IN");

export function PrimeDashboard() {
  const [choice, setChoice] = useState<GroupChoice>("LNKI-LNCB");
  const [date, setDate] = useState(indiaToday());
  const [reload, setReload] = useState(0);
  const { data, loading, error } = useSalesReport(choice, date, reload);
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState("");
  const [item, setItem] = useState("");
  const [trend, setTrend] = useState<{ loading: boolean; error: string; items: any[]; months: string[] }>({ loading: false, error: "", items: [], months: [] });

  const rows: any[] = data?.rows || [];
  const persons = useMemo(() => Array.from(new Set<string>(rows.filter((r) => num(r.ytd) || num(r.dues)).map(personOf))).sort(), [rows]);
  const mine = rows.filter((row) => !picked.length || picked.includes(personOf(row)));
  const ready = Boolean(data?.dues?.ready);
  const overdue = mine.filter((row) => Math.round(num(row.overdue)) > 0 || Math.round(num(row.overdue7)) > 0)
    .filter((row) => !search.trim() || nameKey(row.company).includes(nameKey(search)));
  const { sorted, sort, toggle } = useTableSort(overdue, (row: any, key) => (key === "person" ? personOf(row) : row[key]), [], { key: "overdue", direction: "desc" });
  const sum = (list: any[], key: string) => list.reduce((t, row) => t + num(row[key]), 0);
  const last = fyIndex(data?.month || date.slice(0, 7));

  // Company for the trend: the chosen one, else the biggest buyer of the year among the picked persons.
  const buyers = useMemo(() => [...mine].filter((r) => !r.related && Math.round(num(r.ytd))).sort((a, b) => num(b.ytd) - num(a.ytd)), [mine]);
  const current = rows.find((r) => r.key === company) || buyers[0];
  const companyChart = current ? FY_MONTHS.slice(0, last + 1).map((name, i) => ({ name, value: Math.round(num(current.months?.[i])) })) : [];

  useEffect(() => {
    if (!current) { setTrend({ loading: false, error: "", items: [], months: [] }); return; }
    const controller = new AbortController();
    setTrend((old) => ({ ...old, loading: true, error: "" }));
    const groups: string[] = current.groups || [choice];
    Promise.all(groups.map((group) => targetApi(`/api/sales-item-trend?${new URLSearchParams({ group, key: current.key, date })}`, undefined, controller.signal)))
      .then((list) => {
        const items = new Map<string, any>();
        for (const body of list) for (const it of body.items) {
          const k = it.item.toLowerCase(); const old = items.get(k);
          if (!old) { items.set(k, { ...it, months: { ...it.months } }); continue; }
          old.qty += it.qty; old.value += it.value;
          for (const [m, cell] of Object.entries<any>(it.months)) { const c = old.months[m] || (old.months[m] = { qty: 0, value: 0 }); c.qty += cell.qty; c.value += cell.value; }
        }
        setTrend({ loading: false, error: "", items: Array.from(items.values()).sort((a, b) => b.value - a.value), months: list[0]?.months || [] });
      })
      .catch((e) => { if (!controller.signal.aborted) setTrend({ loading: false, error: (e as Error).message, items: [], months: [] }); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key, date, choice, reload]);

  const chosenItem = trend.items.find((it) => it.item === item) || trend.items[0];
  const itemChart = chosenItem ? trend.months.map((m) => ({ name: monthLabel(m).slice(0, 3), qty: Math.round(num(chosenItem.months[m]?.qty)), value: Math.round(num(chosenItem.months[m]?.value)) })) : [];

  const togglePerson = (name: string) => setPicked((old) => (old.includes(name) ? old.filter((p) => p !== name) : [...old, name]));
  const H = (label: string, key: string, align?: "right") => <th className={`${ui.th} ${align === "right" ? "text-right" : ""}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></th>;

  return (
    <div className={ui.page}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Prime Dashboard</h2>
          <p className="text-sm font-medium text-slate-700">Money to collect, and how each customer and item is moving · as on {dmy(data?.date || date)}</p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
      </div>

      <div className={`${ui.card} space-y-3 p-3`}>
        <div className="flex flex-wrap items-end gap-3">
          <div><span className={ui.label}>Firms</span><Segmented value={choice} options={GROUP_CHOICES} onChange={(v) => { setChoice(v); setPicked([]); setCompany(""); setItem(""); }} /></div>
          <div className="w-40"><span className={ui.label}>As on</span><input type="date" aria-label="As on" value={date} min="2025-04-01" max={indiaToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className={ui.input} /></div>
        </div>
        <div>
          <span className={ui.label}>Dealing persons</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setPicked([])} className={`rounded-full border px-3 py-1 text-sm font-semibold ${!picked.length ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>Everyone</button>
            {persons.map((p) => <button key={p} type="button" onClick={() => togglePerson(p)} className={`rounded-full border px-3 py-1 text-sm font-semibold ${picked.includes(p) ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>{p}</button>)}
          </div>
        </div>
      </div>

      {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
      {!data ? (loading ? <div className="flex justify-center py-16"><Spinner /></div> : null) : (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Overdue today" tone="rose" value={ready ? short(sum(mine, "overdue")) : "—"} sub={ready ? `${mine.filter((r) => Math.round(num(r.overdue)) > 0).length} companies` : "Waiting for older sales"} />
            <Kpi label="Falling due in 7 days" tone="amber" value={ready ? short(sum(mine, "overdue7") - sum(mine, "overdue")) : "—"} sub={ready ? "on top of today's overdue" : ""} note="Overdue in 7 days minus overdue today" />
            <Kpi label="Total dues" tone="sky" value={ready ? short(sum(mine, "dues")) : "—"} sub={ready ? `${short(sum(mine, "notDue"))} not yet due` : ""} />
            <Kpi label="Collected this month" tone="emerald" value={short(sum(mine, "colMonth"))} sub={`${short(sum(mine, "monthSales"))} sold this month`} />
          </div>

          <div className="grid gap-4 xl:grid-cols-5">
            <div className={`${ui.card} overflow-hidden xl:col-span-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">Overdues</h3>
                <div className="relative w-56"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input type="text" aria-label="Search company" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company" className={`${ui.input} h-9 pl-8`} /></div>
              </div>
              {!ready ? <div className="p-4"><Notice>Dues show once sales go back to the opening-balance date: {data.dues.reason}</Notice></div> : (
                <div data-plain-table className="max-h-[520px] overflow-auto">
                  <table className="w-full min-w-[640px] border-separate border-spacing-0">
                    <thead><tr>{H("Company", "company")}{H("Person", "person")}{H("Overdue", "overdue", "right")}{H("Overdue in 7 days", "overdue7", "right")}{H("Total dues", "dues", "right")}</tr></thead>
                    <tbody>{!sorted.length ? <tr><td colSpan={5} className="px-6 py-10 text-center text-sm font-semibold text-slate-700">Nothing overdue.</td></tr> : sorted.map((row: any) => (
                      <tr key={row.key} onClick={() => { setCompany(row.key); setItem(""); }} className={`cursor-pointer ${current?.key === row.key ? "bg-violet-50" : "hover:bg-slate-50"}`}>
                        <td className={`${ui.td} max-w-[260px]`}><div className="font-semibold">{row.company}{row.related ? <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-800">Related party</span> : null}</div>{row.phone ? <a href={`tel:${row.phone}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-xs font-medium text-violet-700"><Phone size={11} />{row.contact ? `${row.contact} · ` : ""}{row.phone}</a> : null}</td>
                        <td className={ui.td}>{personOf(row)}</td>
                        <td className={`${ui.num} font-bold text-rose-700`}>{Math.round(num(row.overdue)) ? inr(row.overdue) : "—"}</td>
                        <td className={`${ui.num} text-amber-800`}>{Math.round(num(row.overdue7)) ? inr(row.overdue7) : "—"}</td>
                        <td className={ui.num}>{inr(row.dues)}</td>
                      </tr>
                    ))}</tbody>
                    {sorted.length ? <tfoot><tr className="font-bold">
                      <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-sm">Total · {sorted.length}</td><td className="sticky bottom-0 bg-violet-50" />
                      <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-right text-sm tabular-nums text-rose-700">{inr(sum(sorted, "overdue"))}</td>
                      <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-right text-sm tabular-nums">{inr(sum(sorted, "overdue7"))}</td>
                      <td className="sticky bottom-0 bg-violet-50 px-3 py-2.5 text-right text-sm tabular-nums">{inr(sum(sorted, "dues"))}</td>
                    </tr></tfoot> : null}
                  </table>
                </div>
              )}
            </div>

            <div className={`${ui.card} p-4 xl:col-span-2`}>
              <span className={ui.label}>Company</span>
              <select aria-label="Company" value={current?.key || ""} onChange={(e) => { setCompany(e.target.value); setItem(""); }} className={ui.input}>
                {buyers.map((r) => <option key={r.key} value={r.key}>{r.company}</option>)}
              </select>
              {current ? <>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-slate-50 p-2"><div className="text-[10px] font-bold uppercase text-slate-700">Year</div><div className="text-sm font-extrabold tabular-nums">{short(current.ytd)}</div></div>
                  <div className="rounded-xl bg-slate-50 p-2"><div className="text-[10px] font-bold uppercase text-slate-700">Avg / month</div><div className="text-sm font-extrabold tabular-nums">{short(num(current.ytd) / (last + 1))}</div></div>
                  <div className="rounded-xl bg-slate-50 p-2"><div className="text-[10px] font-bold uppercase text-slate-700">Last month</div><div className="text-sm font-extrabold tabular-nums">{short(current.lastMonth)}</div></div>
                </div>
                <div className="mt-3 h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={companyChart} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "#0f172a", fontSize: 11 }} />
                      <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: "#0f172a", fontSize: 10 }} tickFormatter={(v) => short(v).replace("₹", "")} />
                      <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v) => [inr(v), "Sales"]} />
                      <Bar dataKey="value" fill="#7c3aed" radius={[5, 5, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </> : <p className="mt-3 text-sm font-medium text-slate-700">No sales this year.</p>}
            </div>
          </div>

          {current ? (
            <div className={`${ui.card} p-4`}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">Item trend</h3><p className="text-xs font-medium text-slate-700">{current.company} · quantity (bars) and value before GST (line)</p></div>
                <div className="w-full max-w-md"><span className={ui.label}>Item</span>
                  <select aria-label="Item" value={chosenItem?.item || ""} onChange={(e) => setItem(e.target.value)} className={ui.input} disabled={!trend.items.length}>
                    {trend.items.map((it) => <option key={it.item} value={it.item}>{it.item} · {short(it.value)}</option>)}
                  </select></div>
              </div>
              {trend.error ? <div className="mt-3 text-sm font-semibold text-rose-700">{trend.error}</div> : trend.loading && !trend.items.length ? <div className="flex justify-center py-10"><Spinner /></div> : !chosenItem ? <p className="mt-3 text-sm font-medium text-slate-700">No items billed this year.</p> : (
                <div className="mt-3 grid gap-4 lg:grid-cols-3">
                  <div className="h-60 lg:col-span-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={itemChart} margin={{ top: 6, right: 8, left: 4, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: "#0f172a", fontSize: 11 }} />
                        <YAxis yAxisId="q" tickLine={false} axisLine={false} width={56} tick={{ fill: "#0f172a", fontSize: 10 }} />
                        <YAxis yAxisId="v" orientation="right" tickLine={false} axisLine={false} width={64} tick={{ fill: "#0f172a", fontSize: 10 }} tickFormatter={(v) => short(v).replace("₹", "")} />
                        <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v, name) => (name === "qty" ? [qty(v), "Quantity"] : [inr(v), "Value"])} />
                        <Bar yAxisId="q" dataKey="qty" fill="#c4b5fd" radius={[5, 5, 0, 0]} />
                        <Line yAxisId="v" dataKey="value" stroke="#7c3aed" strokeWidth={2.5} dot={{ r: 3 }} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <table className="w-full border-separate border-spacing-0">
                      <thead><tr><th className={ui.th}>Month</th><th className={`${ui.th} text-right`}>Qty{chosenItem.unit ? ` (${chosenItem.unit})` : ""}</th><th className={`${ui.th} text-right`}>Value</th></tr></thead>
                      <tbody>{itemChart.map((m) => <tr key={m.name}><td className={`${ui.td} py-1.5`}>{m.name}</td><td className={`${ui.num} py-1.5`}>{m.qty ? qty(m.qty) : "—"}</td><td className={`${ui.num} py-1.5`}>{m.value ? inr(m.value) : "—"}</td></tr>)}</tbody>
                      <tfoot><tr className="font-bold"><td className="bg-violet-50 px-3 py-2 text-sm">Total</td><td className="bg-violet-50 px-3 py-2 text-right text-sm tabular-nums">{qty(chosenItem.qty)}</td><td className="bg-violet-50 px-3 py-2 text-right text-sm tabular-nums">{inr(chosenItem.value)}</td></tr></tfoot>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
