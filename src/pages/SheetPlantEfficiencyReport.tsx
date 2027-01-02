import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { ExcelExport } from "../components/ExcelExport";
import { EFFICIENCY_ROWS, efficiencyMeasures, runMinutes, toHm, totalsFor } from "../lib/machineTime";
import type { MachineTimeAuto } from "../lib/machineTime";
import { fetchMachineTime } from "./MachineTimeLog";

// Owner, 02-Jan-2027: Report › Sheet Plant Efficiency — like the sheet "Efficiency Report": Selected Day |
// Till Date this Month | Selected Month, plus the day-wise "Sheet Plant Efficiency" table. Data from Production › Machine Time.
const todayIso = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const fmt = (v: number) => (v ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "-");
const EMPTY: MachineTimeAuto = { paperKg: 0, linearMeter: 0, starchKg: 0, inkQty: 0, firewoodKg: 0, saleValue: 0 };

export function SheetPlantEfficiencyReport() {
  const { activeFirm } = useAuth() as any;
  const [day, setDay] = useState(todayIso());
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchMachineTime>> | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const range = useMemo(() => {
    const ms = [day.slice(0, 7), todayIso().slice(0, 7), month].sort();
    return { from: `${ms[0]}-01`, to: `${ms[ms.length - 1]}-31` };
  }, [day, month]);
  useEffect(() => {
    let live = true;
    setError("");
    fetchMachineTime(range.from, range.to).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [range, tick, activeFirm?.id]);

  const cols = useMemo(() => {
    if (!data) return null;
    const entries = data.logs.map((log) => ({ log, auto: data.auto[log.date] || EMPTY }));
    const cur = todayIso().slice(0, 7);
    const pick = (fn: (d: string) => boolean) => efficiencyMeasures(totalsFor(entries.filter((e) => fn(e.log.date)), data.rates), data.rates);
    return { day: pick((d) => d === day), till: pick((d) => d.startsWith(cur) && d <= todayIso()), month: pick((d) => d.startsWith(month)) };
  }, [data, day, month]);

  const daily = useMemo(() => (data?.logs || []).filter((l) => l.date.startsWith(month)).sort((a, b) => (a.date < b.date ? -1 : 1)).map((log) => {
    const auto = data!.auto[log.date] || EMPTY;
    const run = runMinutes(log);
    const r = (v: number) => Math.round(v * 100) / 100;
    return { date: log.date, meter: auto.linearMeter, start: log.startTime || "", stop: log.stopTime || "", runHrs: r(run / 60), speed: run ? r(auto.linearMeter / run) : 0, tonnage: auto.paperKg, perHr: run ? r(auto.paperKg / (run / 60)) : 0 };
  }), [data, month]);

  const excel = cols ? EFFICIENCY_ROWS.map((r) => ({ Measure: r.label, [`Day ${day}`]: cols.day[r.key], "Till Date this Month": cols.till[r.key], [`Month ${month}`]: cols.month[r.key] })) : [];
  const TH = "border border-black px-3 py-2 text-xs font-black uppercase";
  const TD = "border border-black px-3 py-1.5 text-sm text-right";
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleString("en-IN", { month: "short", year: "numeric" });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h1 className="text-xl font-bold uppercase tracking-tight text-black">Sheet Plant Efficiency{activeFirm?.shortName ? ` — ${activeFirm.shortName}` : ""}</h1>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setTick((t) => t + 1)} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase"><RefreshCw size={14} /> Refresh</button>
          <ExcelExport data={excel} fileName={`Sheet_Plant_Efficiency_${month}`} sheetName="Efficiency" />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-xs font-black uppercase">Date<input type="date" value={day} onChange={(e) => setDay(e.target.value || todayIso())} className="ml-2 rounded border-2 border-black px-2 py-1 text-sm" /></label>
        <label className="text-xs font-black uppercase">Month<input type="month" value={month} onChange={(e) => setMonth(e.target.value || todayIso().slice(0, 7))} className="ml-2 rounded border-2 border-black px-2 py-1 text-sm" /></label>
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div> : null}
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="w-full min-w-[720px] border-collapse">
          <thead className="bg-blue-700 text-white"><tr>
            <th className={`${TH} text-left`}>Measure</th><th className={TH}>{day.split("-").reverse().join("-")}</th><th className={TH}>Till Date this Month</th><th className={TH}>{monthLabel}</th>
          </tr></thead>
          <tbody>
            {!cols ? <tr><td colSpan={4} className="p-6 text-center text-sm font-bold text-slate-500">{error ? "-" : "Loading…"}</td></tr> : EFFICIENCY_ROWS.map((r) => (
              <tr key={r.key} className="hover:bg-blue-50">
                <td className="border border-black px-3 py-1.5 text-sm font-bold">{r.label}</td>
                {[cols.day, cols.till, cols.month].map((c, i) => <td key={i} className={TD}>{(r.key === "holdMinutes" || r.key === "runningMinutes") && c[r.key] ? toHm(c[r.key] as number) : r.pct && c[r.key] ? `${fmt(c[r.key] as number)}%` : fmt(c[r.key] as number)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="pt-2 text-sm font-black uppercase">Day-wise — {monthLabel}</h2>
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="w-full min-w-[720px] border-collapse">
          <thead className="bg-slate-100"><tr>{["Date", "Total Linear Meter", "Start", "Stop", "Run Time (h:mm)", "Speed Mtr/min", "Total Tonnage (kg)", "Tonnage / Hr"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody>
            {daily.length === 0 ? <tr><td colSpan={8} className="p-4 text-center text-sm font-bold text-slate-500">No Machine Time entries this month.</td></tr> : daily.map((d) => (
              <tr key={d.date}><td className={`${TD} text-left font-bold`}>{d.date.split("-").reverse().join("-")}</td><td className={TD}>{fmt(d.meter)}</td><td className={TD}>{d.start || "-"}</td><td className={TD}>{d.stop || "-"}</td><td className={TD}>{d.runHrs ? toHm(d.runHrs * 60) : "-"}</td><td className={TD}>{fmt(d.speed)}</td><td className={TD}>{fmt(d.tonnage)}</td><td className={TD}>{fmt(d.perHr)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
