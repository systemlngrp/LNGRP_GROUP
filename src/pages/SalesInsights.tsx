import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, PolarAngleAxis, RadialBar, RadialBarChart, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Maximize2, RefreshCw, X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { targetApi } from "../lib/companyTargets";
import { dmy, GROUP_CHOICES, indiaToday, inr, Notice, Segmented, short, ui, type GroupChoice } from "./salesDash";

// Sales Insights (owner, 20-Dec-2026): one page of key sales figures, graphical and interactive. Period A (e.g. this
// month so far) against period B (same days last month); every figure shows its change. Tapping a chart or a card
// opens the list behind it. Data: /api/sales-insights (server/companyTargets.ts). A salesman sees his own customers.

const C = { a: "#7c3aed", b: "#cbd5e1", last: "#94a3b8", target: "#f59e0b", col: "#059669", up: "#059669", down: "#e11d48", grid: "#e2e8f0", sky: "#0284c7" };
const axis = { fontSize: 11, fill: "#334155" };
const shortAxis = (v: number) => { const a = Math.abs(v); return a >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(Math.round(v)); };
const cut = (text: string, n = 22) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

type Preset = "mtd" | "mly" | "lm" | "ytd" | "custom";
const PRESETS: [Preset, string][] = [["mtd", "This month vs last month"], ["mly", "This month vs same month last year"], ["lm", "Last month vs month before"], ["ytd", "Year to date vs last year"], ["custom", "Custom"]];
const lastDayOf = (m: string) => `${m}-${String(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
const addM = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const shift = (date: string, months: number) => { const m = addM(date.slice(0, 7), months); const day = Math.min(Number(date.slice(8, 10)), Number(lastDayOf(m).slice(8, 10))); return `${m}-${String(day).padStart(2, "0")}`; };
function periods(preset: Preset, asOn: string) {
  const m = asOn.slice(0, 7);
  if (preset === "mly") return { aFrom: `${m}-01`, aTo: asOn, bFrom: shift(`${m}-01`, -12), bTo: shift(asOn, -12) };
  if (preset === "lm") { const l = addM(m, -1); const p = addM(m, -2); return { aFrom: `${l}-01`, aTo: lastDayOf(l), bFrom: `${p}-01`, bTo: lastDayOf(p) }; }
  if (preset === "ytd") { const y = Number(asOn.slice(0, 4)) - (Number(asOn.slice(5, 7)) < 4 ? 1 : 0); return { aFrom: `${y}-04-01`, aTo: asOn, bFrom: `${y - 1}-04-01`, bTo: shift(asOn, -12) }; }
  return { aFrom: `${m}-01`, aTo: asOn, bFrom: shift(`${m}-01`, -1), bTo: shift(asOn, -1) };
}

/** Change of A against B; lowerIsBetter flips the colour (overdue, days to pay, credit notes). */
function Delta({ a, b, lowerIsBetter, unit = "%" }: { a: number | null; b: number | null; lowerIsBetter?: boolean; unit?: "%" | "days" | "pts" }) {
  if (a === null || b === null || (unit === "%" && !b)) return <span className="text-xs font-semibold text-slate-600">no comparison</span>;
  const change = unit === "%" ? ((a - b) / Math.abs(b)) * 100 : a - b;
  if (Math.abs(change) < 0.05) return <span className="text-xs font-semibold text-slate-600">same as before</span>;
  const good = lowerIsBetter ? change < 0 : change > 0;
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
  return <span className={`inline-flex items-center gap-0.5 text-xs font-bold ${good ? "text-emerald-700" : "text-rose-700"}`}><Icon size={14} />{Math.abs(change).toFixed(unit === "days" ? 0 : 1)}{unit === "%" ? "%" : unit === "days" ? " days" : " pts"}</span>;
}

function Card({ title, sub, onOpen, children, className = "" }: { title: string; sub?: string; onOpen?: () => void; children: ReactNode; className?: string }) {
  return (
    <section className={`${ui.card} flex flex-col p-4 ${className}`}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div><h3 className="text-sm font-extrabold text-slate-900">{title}</h3>{sub ? <p className="text-xs font-medium text-slate-700">{sub}</p> : null}</div>
        {onOpen ? <button type="button" onClick={onOpen} title="Open the full list" aria-label={`Open the full list: ${title}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-violet-50 hover:text-violet-700"><Maximize2 size={15} /></button> : null}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

type Col = { label: string; get: (row: any) => ReactNode; right?: boolean };
type Drill = { title: string; sub?: string; cols: Col[]; rows: any[] };

function DrillPanel({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside role="dialog" aria-label={drill.title} className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div><h3 className="text-lg font-extrabold text-slate-900">{drill.title}</h3>{drill.sub ? <p className="text-sm text-slate-700">{drill.sub}</p> : null}</div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-auto">
          <table className="w-full border-separate border-spacing-0">
            <thead><tr><th className={ui.th}>#</th>{drill.cols.map((c) => <th key={c.label} className={`${ui.th} ${c.right ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
            <tbody>{!drill.rows.length ? <tr><td colSpan={drill.cols.length + 1} className="px-6 py-10 text-center text-sm text-slate-700">Nothing here.</td></tr> : drill.rows.map((row, i) => (
              <tr key={i} className="hover:bg-violet-50/40"><td className={`${ui.td} text-slate-600`}>{i + 1}</td>{drill.cols.map((c) => <td key={c.label} className={c.right ? ui.num : ui.td}>{c.get(row)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </aside>
    </div>
  );
}

const money = (v: any) => inr(v);
const custCols: Col[] = [{ label: "Customer", get: (r) => r.company }, { label: "Salesman", get: (r) => r.person }];
const tipStyle = { borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 };

export function SalesInsights() {
  const [group, setGroup] = useState<GroupChoice>("BOTH");
  const [preset, setPreset] = useState<Preset>("mtd");
  const [asOn, setAsOn] = useState(indiaToday());
  const [custom, setCustom] = useState(() => periods("mtd", indiaToday()));
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [drill, setDrill] = useState<Drill | null>(null);
  const range = preset === "custom" ? custom : periods(preset, asOn);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    targetApi(`/api/sales-insights?${new URLSearchParams({ group, ...range })}`, undefined, controller.signal)
      .then((body) => { setData(body); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [group, range.aFrom, range.aTo, range.bFrom, range.bTo, reload]);

  const aLabel = data ? `${dmy(data.a.from)} to ${dmy(data.a.to)}` : ""; const bLabel = data ? `${dmy(data.b.from)} to ${dmy(data.b.to)}` : "";
  const open = (d: Drill) => setDrill(d);
  const diverging = useMemo(() => (data ? [...data.growing.slice(0, 7).reverse(), ...data.falling.slice(0, 7)].map((r: any) => ({ ...r, label: cut(r.company, 24) })) : []), [data]);

  return (
    <div className={ui.page}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Sales Insights</h2>
          <p className="text-sm font-medium text-slate-700">Key sales figures at a glance{data?.scope ? ` · your customers (${data.scope})` : ""}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Segmented value={group} options={GROUP_CHOICES} onChange={(v) => setGroup(v as GroupChoice)} />
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
      </div>

      <div className={`${ui.card} flex flex-wrap items-end gap-3 p-3`}>
        <div className="min-w-[250px]"><span className={ui.label}>Compare</span>
          <select aria-label="Compare" value={preset} onChange={(e) => { const p = e.target.value as Preset; if (p === "custom") setCustom(periods(preset === "custom" ? "mtd" : preset, asOn)); setPreset(p); }} className={ui.input}>
            {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></div>
        {preset === "custom" ? (
          <>
            {(["aFrom", "aTo", "bFrom", "bTo"] as const).map((k) => (
              <label key={k} className="w-40"><span className={ui.label}>{k.startsWith("a") ? "This period" : "Against"} {k.endsWith("From") ? "from" : "to"}</span>
                <input type="date" value={custom[k]} onChange={(e) => e.target.value && setCustom({ ...custom, [k]: e.target.value })} className={ui.input} /></label>
            ))}
          </>
        ) : (
          <label className="w-44"><span className={ui.label}>As on</span><input type="date" value={asOn} max={indiaToday()} onChange={(e) => e.target.value && setAsOn(e.target.value)} className={ui.input} /></label>
        )}
        {data ? <div className="ml-auto flex items-center gap-4 text-xs font-semibold text-slate-700">
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: C.a }} />{aLabel}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: C.b }} />{bLabel}</span>
        </div> : null}
      </div>

      {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
      {!data ? (error ? null : <div className="flex justify-center py-24"><Spinner /></div>) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Row 1: headline figures */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Headline label="Net sales" value={short(data.a.net)} delta={<Delta a={data.a.net} b={data.b.net} />} note={`Before: ${short(data.b.net)}`}
              onClick={() => open({ title: "Net sales by month", sub: "Last 12 months", cols: [{ label: "Month", get: (r) => r.m }, { label: "Net sales", get: (r) => money(r.v), right: true }], rows: [...data.spark].reverse() })}>
              <div className="h-10"><ResponsiveContainer><AreaChart data={data.spark}><Area dataKey="v" type="monotone" stroke={C.a} fill={C.a} fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} /></AreaChart></ResponsiveContainer></div>
            </Headline>
            <Gauge label={`Target ${data.month.month}`} pct={data.month.pct} sub={data.month.target ? `${short(data.month.sales)} of ${short(data.month.target)}` : "No target set"} />
            <Headline label="Projected month-end" value={short(data.month.projected)} tone={data.month.projectedPct === null ? "slate" : data.month.projectedPct >= 100 ? "emerald" : "rose"}
              delta={data.month.projectedPct === null ? <span className="text-xs text-slate-600">no target</span> : <span className={`text-xs font-bold ${data.month.projectedPct >= 100 ? "text-emerald-700" : "text-rose-700"}`}>{data.month.projectedPct}% of target</span>}
              note={`Pace of ${data.month.doneDays} of ${data.month.monthDays} days`} />
            <Headline label="Collection" value={short(data.a.collection)} delta={<Delta a={data.a.collection} b={data.b.collection} />} note={`Before: ${short(data.b.collection)}`} tone="emerald" />
            <Headline label="Overdue" value={data.a.duesReady ? short(data.a.overdue) : "—"} delta={data.a.duesReady && data.b.duesReady ? <Delta a={data.a.overdue} b={data.b.overdue} lowerIsBetter /> : <span className="text-xs text-slate-600">dues not ready</span>} note={data.a.duesReady ? `Total dues ${short(data.a.dues)}` : ""} tone="rose" />
            <Headline label="Avg days to pay" value={data.a.payDays === null ? "—" : `${data.a.payDays} days`} delta={<Delta a={data.a.payDays} b={data.b.payDays} lowerIsBetter unit="days" />} note={data.b.payDays === null ? "From receipts naming bills" : `Before: ${data.b.payDays} days`} tone="sky"
              onClick={() => open({ title: "Days to pay by customer", sub: "Receipts in the last 6 months, from bill date to receipt date", cols: [...custCols, { label: "Avg days", get: (r) => <span className={r.terms && r.days > r.terms ? "font-bold text-rose-700" : ""}>{r.days}</span>, right: true }, { label: "Terms", get: (r) => r.terms || "—", right: true }, { label: "Paid", get: (r) => money(r.paid), right: true }], rows: [...data.payRows].sort((x: any, y: any) => y.days - x.days) })} />
          </div>
          <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
            <Mini label="Customers billed" a={data.a.customers} b={data.b.customers} />
            <Mini label="Invoices" a={data.a.invoices} b={data.b.invoices} />
            <Mini label="Gross sales" a={data.a.gross} b={data.b.gross} money />
            <Mini label="Credit notes" a={data.a.creditNotes} b={data.b.creditNotes} money lowerIsBetter />
            <Mini label="Credit notes %" a={data.a.cnPct} b={data.b.cnPct} pts lowerIsBetter />
            <Mini label="Avg per invoice" a={data.a.invoices ? data.a.gross / data.a.invoices : 0} b={data.b.invoices ? data.b.gross / data.b.invoices : 0} money />
          </div>

          {/* Row 2: trend */}
          <Card title="Sales month by month" sub="This financial year (bars) against last year, with target and collection. Tap a month for its customers.">
            <div className="h-72"><ResponsiveContainer>
              <ComposedChart data={data.trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                onClick={(e: any) => { const m = e?.activePayload?.[0]?.payload; if (m) open({ title: `New and lost customers, ${m.month}`, cols: [{ label: "New customers", get: (r) => r.n || "" }, { label: "Lost customers", get: (r) => r.l || "" }], rows: zip(data.newLost.find((x: any) => x.key === m.key)) }); }}>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="month" tick={axis} /><YAxis tick={axis} tickFormatter={shortAxis} width={52} />
                <Tooltip contentStyle={tipStyle} formatter={(v: any, n: any) => [v === null ? "—" : inr(v), n]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="cur" name="This year" fill={C.a} radius={[6, 6, 0, 0]} maxBarSize={34} cursor="pointer" />
                <Line dataKey="last" name="Last year" stroke={C.last} strokeDasharray="5 4" strokeWidth={2} dot={false} />
                <Line dataKey="collection" name="Collection" stroke={C.col} strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
                <Line dataKey="target" name="Target" stroke={C.target} strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
              </ComposedChart>
            </ResponsiveContainer></div>
          </Card>

          {/* Row 3: customers */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Growing and falling customers" sub="Change against the other period; green up, red down. Tap a bar or open the list."
              onOpen={() => open({ title: "Customers: change against the other period", sub: `${aLabel} vs ${bLabel}`, cols: [...custCols, { label: "This period", get: (r) => money(r.a), right: true }, { label: "Before", get: (r) => money(r.b), right: true }, { label: "Change", get: (r) => <span className={r.diff >= 0 ? "font-bold text-emerald-700" : "font-bold text-rose-700"}>{inr(r.diff)}{r.pct !== null ? ` (${r.pct}%)` : ""}</span>, right: true }], rows: [...data.growing, ...[...data.falling].reverse()].sort((x: any, y: any) => y.diff - x.diff) })}>
              <div className="h-80"><ResponsiveContainer>
                <BarChart data={diverging} layout="vertical" margin={{ left: 8, right: 16 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={axis} tickFormatter={shortAxis} /><YAxis type="category" dataKey="label" width={150} tick={{ ...axis, fontSize: 10 }} />
                  <Tooltip contentStyle={tipStyle} formatter={(v: any) => inr(v)} labelFormatter={(l: any, p: any) => p?.[0]?.payload?.company || l} />
                  <ReferenceLine x={0} stroke="#64748b" />
                  <Bar dataKey="diff" name="Change" radius={4} cursor="pointer" onClick={(r: any) => open({ title: r.company, sub: `${aLabel} vs ${bLabel}`, cols: [{ label: "Period", get: (x) => x.p }, { label: "Sales", get: (x) => money(x.v), right: true }], rows: [{ p: "This period", v: r.a }, { p: "Before", v: r.b }, { p: "Change", v: r.diff }] })}>
                    {diverging.map((r: any) => <Cell key={r.key} fill={r.diff >= 0 ? C.up : C.down} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer></div>
            </Card>
            <Card title={`Customers going quiet (${data.quiet.length})`} sub="Regular buyers not ordering for far longer than usual · bar = usual monthly sales at risk"
              onOpen={() => open({ title: "Customers going quiet", sub: "4+ order days in the last 12 months; days since last order more than twice the usual gap (and 15+ days over it)", cols: [...custCols, { label: "Last order", get: (r) => dmy(r.lastOrder) }, { label: "Usual gap", get: (r) => `${r.usualGap} d`, right: true }, { label: "Since", get: (r) => <b className="text-rose-700">{r.since} d</b>, right: true }, { label: "Monthly avg", get: (r) => money(r.monthly), right: true }], rows: data.quiet })}>
              {data.quiet.length ? <div className="h-80"><ResponsiveContainer>
                <BarChart data={data.quiet.slice(0, 10).map((r: any) => ({ ...r, label: cut(r.company, 24) }))} layout="vertical" margin={{ left: 8, right: 16 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={axis} tickFormatter={shortAxis} /><YAxis type="category" dataKey="label" width={150} tick={{ ...axis, fontSize: 10 }} />
                  <Tooltip contentStyle={tipStyle} content={({ payload }: any) => { const r = payload?.[0]?.payload; return r ? <div className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs shadow"><b>{r.company}</b><div>Last order {dmy(r.lastOrder)} · {r.since} days ago</div><div>Usually every {r.usualGap} days</div><div>Monthly avg {inr(r.monthly)}</div></div> : null; }} />
                  <Bar dataKey="monthly" fill={C.down} radius={4} />
                </BarChart>
              </ResponsiveContainer></div> : <Empty text="No regular customer has gone quiet." />}
            </Card>
            <Card title="New and lost customers" sub="This financial year · lost = 90 days without a sale ran out that month. Tap a month for names.">
              <div className="h-64"><ResponsiveContainer>
                <BarChart data={data.newLost.map((r: any) => ({ ...r, lostNeg: r.lost === null ? null : -r.lost }))} stackOffset="sign"
                  onClick={(e: any) => { const m = e?.activePayload?.[0]?.payload; if (m && m.new !== null) open({ title: `New and lost customers, ${m.month}`, cols: [{ label: "New customers", get: (r) => r.n || "" }, { label: "Lost customers", get: (r) => r.l || "" }], rows: zip(m) }); }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="month" tick={axis} /><YAxis tick={axis} allowDecimals={false} />
                  <Tooltip contentStyle={tipStyle} formatter={(v: any, n: any) => [Math.abs(v), n]} />
                  <ReferenceLine y={0} stroke="#64748b" />
                  <Bar dataKey="new" name="New" fill={C.up} stackId="s" radius={[4, 4, 0, 0]} cursor="pointer" />
                  <Bar dataKey="lostNeg" name="Lost" fill={C.down} stackId="s" radius={[4, 4, 0, 0]} cursor="pointer" />
                </BarChart>
              </ResponsiveContainer></div>
            </Card>
            <Card title="Dependence on top customers" sub={`${data.concentration.customers} customers billed this period`}
              onOpen={() => open({ title: "Top 10 customers this period", cols: [{ label: "Customer", get: (r) => r.company }, { label: "Sales", get: (r) => money(r.value), right: true }, { label: "Share", get: (r) => `${r.share}%`, right: true }], rows: data.concentration.list })}>
              <div className="grid h-64 grid-cols-2 items-center">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={[{ name: "Top 5", value: data.concentration.top5 }, { name: "Next 5", value: data.concentration.top10 - data.concentration.top5 }, { name: "All others", value: data.concentration.rest }]} dataKey="value" innerRadius="58%" outerRadius="90%" paddingAngle={2} isAnimationActive={false}>
                      {[C.a, "#a78bfa", C.b].map((c) => <Cell key={c} fill={c} />)}
                    </Pie>
                    <Tooltip contentStyle={tipStyle} formatter={(v: any) => inr(v)} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="space-y-2 text-sm">
                  {[["Top 5", data.concentration.top5, C.a], ["Next 5", data.concentration.top10 - data.concentration.top5, "#a78bfa"], ["All others", data.concentration.rest, C.b]].map(([n, v, c]: any) => (
                    <div key={n} className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 font-semibold text-slate-900"><span className="h-3 w-3 rounded-sm" style={{ background: c }} />{n}</span><span className="tabular-nums text-slate-900">{data.concentration.total ? Math.round((v / data.concentration.total) * 100) : 0}%</span></div>
                  ))}
                  <div className="border-t border-slate-200 pt-2 text-xs text-slate-700">Biggest: <b className="text-slate-900">{data.concentration.list[0]?.company || "—"}</b> {data.concentration.list[0] ? `(${data.concentration.list[0].share}%)` : ""}</div>
                </div>
              </div>
            </Card>
          </div>

          {/* Row 4: splits */}
          <div className={`grid gap-4 ${data.byPerson.length ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
            <Card title="By firm" sub="This period against the other">
              <PairBars rows={data.byFirm} />
            </Card>
            {data.byPerson.length ? <Card title="By salesman" sub="Bars: sales · amber dash: month target"
              onOpen={() => open({ title: "By salesman", cols: [{ label: "Salesman", get: (r) => r.name }, { label: "This period", get: (r) => money(r.a), right: true }, { label: "Before", get: (r) => money(r.b), right: true }, { label: "Month target", get: (r) => money(r.target), right: true }], rows: data.byPerson })}>
              <PairBars rows={data.byPerson} target />
            </Card> : null}
            <Card title="By stock group" sub="Before GST · top 8"
              onOpen={() => open({ title: "By stock group", sub: "Item value before GST", cols: [{ label: "Stock group", get: (r) => r.name }, { label: "This period", get: (r) => money(r.a), right: true }, { label: "Before", get: (r) => money(r.b), right: true }, { label: "Change", get: (r) => <Delta a={r.a} b={r.b} />, right: true }], rows: data.byStock })}>
              <PairBars rows={data.byStock.slice(0, 8)} horizontal />
            </Card>
          </div>

          {/* Row 5: money and price */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Days to pay against terms" sub="Biggest payers, last 6 months · red = slower than terms"
              onOpen={() => open({ title: "Days to pay by customer", sub: "Receipts in the last 6 months, from bill date to receipt date", cols: [...custCols, { label: "Avg days", get: (r) => <span className={r.terms && r.days > r.terms ? "font-bold text-rose-700" : ""}>{r.days}</span>, right: true }, { label: "Terms", get: (r) => r.terms || "—", right: true }, { label: "Paid", get: (r) => money(r.paid), right: true }], rows: [...data.payRows].sort((x: any, y: any) => y.days - x.days) })}>
              {data.payRows.length ? <div className="h-72"><ResponsiveContainer>
                <ComposedChart data={data.payRows.slice(0, 10).map((r: any) => ({ ...r, label: cut(r.company, 18) }))} layout="vertical" margin={{ left: 4, right: 12 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={axis} unit="d" /><YAxis type="category" dataKey="label" width={118} tick={{ ...axis, fontSize: 10 }} />
                  <Tooltip contentStyle={tipStyle} formatter={(v: any, n: any) => [`${v} days`, n]} labelFormatter={(l: any, p: any) => p?.[0]?.payload?.company || l} />
                  <Bar dataKey="days" name="Avg days" radius={4}>{data.payRows.slice(0, 10).map((r: any) => <Cell key={r.key} fill={r.terms && r.days > r.terms ? C.down : C.sky} />)}</Bar>
                  <Scatter dataKey="terms" name="Terms" fill={C.target} shape="diamond" />
                </ComposedChart>
              </ResponsiveContainer></div> : <Empty text="No receipts naming bills yet." />}
            </Card>
            <Card title={`Rate drops (${data.rateDrops.length})`} sub="Items sold below their rate of the 3 months before · loss = drop × qty"
              onOpen={() => open({ title: "Rate drops", sub: "Same customer and item, this period's average rate against the 3 months before", cols: [...custCols, { label: "Item", get: (r) => r.item }, { label: "Was", get: (r) => r.was.toLocaleString("en-IN"), right: true }, { label: "Now", get: (r) => r.now.toLocaleString("en-IN"), right: true }, { label: "Change", get: (r) => <b className="text-rose-700">{r.pct}%</b>, right: true }, { label: "Qty", get: (r) => r.qty.toLocaleString("en-IN"), right: true }, { label: "Loss", get: (r) => money(r.loss), right: true }], rows: data.rateDrops })}>
              {data.rateDrops.length ? <ul className="space-y-2">
                {data.rateDrops.slice(0, 7).map((r: any) => { const max = data.rateDrops[0].loss || 1; return (
                  <li key={`${r.key}|${r.item}`} className="text-xs">
                    <div className="flex justify-between gap-2"><span className="truncate font-semibold text-slate-900" title={`${r.company} · ${r.item}`}>{cut(r.item, 30)}</span><span className="font-bold text-rose-700">{r.pct}%</span></div>
                    <div className="flex items-center gap-2"><div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-rose-500" style={{ width: `${Math.max(4, (r.loss / max) * 100)}%` }} /></div><span className="w-16 text-right tabular-nums text-slate-900">{short(r.loss)}</span></div>
                    <div className="truncate text-slate-600">{r.company}</div>
                  </li>); })}
              </ul> : <Empty text="No rate drops of 3% or more." />}
            </Card>
            <Card title="Credit notes" sub="Customers with the most credit notes this period · bar = % of their sales"
              onOpen={() => open({ title: "Credit notes by customer", cols: [...custCols, { label: "Sales", get: (r) => money(r.sales), right: true }, { label: "Credit notes", get: (r) => money(r.creditNotes), right: true }, { label: "% of sales", get: (r) => (r.pct === null ? "—" : `${r.pct}%`), right: true }], rows: data.cnRows })}>
              {data.cnRows.length ? <div className="h-72"><ResponsiveContainer>
                <BarChart data={data.cnRows.slice(0, 10).map((r: any) => ({ ...r, label: cut(r.company, 18), pctShow: r.pct ?? 100 }))} layout="vertical" margin={{ left: 4, right: 12 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" tick={axis} unit="%" /><YAxis type="category" dataKey="label" width={118} tick={{ ...axis, fontSize: 10 }} />
                  <Tooltip contentStyle={tipStyle} content={({ payload }: any) => { const r = payload?.[0]?.payload; return r ? <div className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs shadow"><b>{r.company}</b><div>Credit notes {inr(r.creditNotes)}</div><div>Sales {inr(r.sales)}</div><div>{r.pct === null ? "No sales this period" : `${r.pct}% of sales`}</div></div> : null; }} />
                  <Bar dataKey="pctShow" fill={C.target} radius={4} />
                </BarChart>
              </ResponsiveContainer></div> : <Empty text="No credit notes this period." />}
            </Card>
          </div>

          <Notice>Customers only: own firms and related parties are left out. Sales follow Target Settings (with or without GST, credit notes subtracted), like the Sales Report; stock groups are before GST. Days to pay use receipts that name a bill.</Notice>
        </div>
      )}
      {drill ? <DrillPanel drill={drill} onClose={() => setDrill(null)} /> : null}
    </div>
  );
}

const zip = (m: any) => { if (!m) return []; const n = m.newList || []; const l = m.lostList || []; return Array.from({ length: Math.max(n.length, l.length) }, (_, i) => ({ n: n[i], l: l[i] })); };
const Empty = ({ text }: { text: string }) => <div className="flex h-40 items-center justify-center text-sm font-medium text-slate-700">{text}</div>;

function Headline({ label, value, delta, note, tone = "violet", onClick, children }: { label: string; value: ReactNode; delta: ReactNode; note?: string; tone?: string; onClick?: () => void; children?: ReactNode }) {
  const bar: Record<string, string> = { violet: "bg-violet-600", emerald: "bg-emerald-600", rose: "bg-rose-600", sky: "bg-sky-600", slate: "bg-slate-400" };
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick} className={`${ui.card} relative overflow-hidden p-4 text-left ${onClick ? "transition hover:border-violet-300 hover:shadow-md" : ""}`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${bar[tone] || bar.violet}`} />
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">{label}</div>
      <div className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">{value}</div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2">{delta}{note ? <span className="text-[11px] text-slate-600">{note}</span> : null}</div>
      {children ? <div className="mt-2">{children}</div> : null}
    </Tag>
  );
}

function Gauge({ label, pct, sub }: { label: string; pct: number | null; sub: string }) {
  const value = pct === null ? 0 : Math.min(pct, 150);
  const fill = pct === null ? C.b : pct >= 100 ? C.up : pct >= 75 ? C.target : C.down;
  return (
    <div className={`${ui.card} relative overflow-hidden p-4`}>
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">{label}</div>
      <div className="relative h-24">
        <ResponsiveContainer>
          <RadialBarChart innerRadius="72%" outerRadius="100%" data={[{ v: value }]} startAngle={210} endAngle={-30}>
            <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
            <RadialBar dataKey="v" cornerRadius={8} fill={fill} background={{ fill: "#f1f5f9" }} isAnimationActive={false} />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 flex items-center justify-center text-xl font-extrabold text-slate-900">{pct === null ? "—" : `${pct}%`}</div>
      </div>
      <div className="text-center text-[11px] font-medium text-slate-700">{sub}</div>
    </div>
  );
}

function Mini({ label, a, b, money: isMoney, pts, lowerIsBetter }: { label: string; a: number; b: number; money?: boolean; pts?: boolean; lowerIsBetter?: boolean }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-700">{label}</div>
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-base font-extrabold tabular-nums text-slate-900">{isMoney ? short(a) : pts ? `${a}%` : Math.round(a).toLocaleString("en-IN")}</span>
        <Delta a={a} b={b} lowerIsBetter={lowerIsBetter} unit={pts ? "pts" : "%"} />
      </div>
    </div>
  );
}

function PairBars({ rows, target, horizontal }: { rows: any[]; target?: boolean; horizontal?: boolean }) {
  if (!rows.length) return <Empty text="No sales in either period." />;
  const data = rows.map((r) => ({ ...r, label: cut(r.name, horizontal ? 20 : 14) }));
  return (
    <div className="h-64"><ResponsiveContainer>
      {horizontal ? (
        <BarChart data={data} layout="vertical" margin={{ left: 4, right: 12 }} barGap={2}>
          <CartesianGrid stroke={C.grid} horizontal={false} />
          <XAxis type="number" tick={axis} tickFormatter={shortAxis} /><YAxis type="category" dataKey="label" width={120} tick={{ ...axis, fontSize: 10 }} />
          <Tooltip contentStyle={tipStyle} formatter={(v: any, n: any) => [inr(v), n]} labelFormatter={(l: any, p: any) => p?.[0]?.payload?.name || l} />
          <Bar dataKey="a" name="This period" fill={C.a} radius={3} /><Bar dataKey="b" name="Before" fill={C.b} radius={3} />
        </BarChart>
      ) : (
        <ComposedChart data={data} barGap={2}>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="label" tick={axis} /><YAxis tick={axis} tickFormatter={shortAxis} width={52} />
          <Tooltip contentStyle={tipStyle} formatter={(v: any, n: any) => [inr(v), n]} labelFormatter={(l: any, p: any) => p?.[0]?.payload?.name || l} />
          <Bar dataKey="a" name="This period" fill={C.a} radius={[5, 5, 0, 0]} maxBarSize={40} /><Bar dataKey="b" name="Before" fill={C.b} radius={[5, 5, 0, 0]} maxBarSize={40} />
          {target ? <Scatter dataKey="target" name="Month target" fill={C.target} shape={(p: any) => <rect x={p.cx - 16} y={p.cy - 2} width={32} height={4} rx={2} fill={C.target} />} /> : null}
        </ComposedChart>
      )}
    </ResponsiveContainer></div>
  );
}
