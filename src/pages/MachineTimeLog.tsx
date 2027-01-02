import { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { getDataAuthHeaders } from "../hooks/useData";
import { ExcelExport } from "../components/ExcelExport";
import { boilerMinutes, efficiencyMeasures, hmToMinutes, runMinutes, toHm, totalsFor, validateMachineTime } from "../lib/machineTime";
import type { MachineTimeAuto, MachineTimeLog as Log, MachineTimeRates } from "../lib/machineTime";

// Owner, 02-Jan-2027: Production › Machine Time — one daily log per firm (sheet "Machine Time").
// Starch / Ink / Firewood come from Daily Consumption; paper and linear meter from production.
type Data = { logs: Log[]; auto: Record<string, MachineTimeAuto>; rates: MachineTimeRates };
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";
const EMPTY_AUTO: MachineTimeAuto = { paperKg: 0, linearMeter: 0, starchKg: 0, inkQty: 0, firewoodKg: 0, saleValue: 0 };
const fmt = (v: unknown) => (Number(v || 0) ? Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "-");

const FIELDS: Array<{ key: keyof Log | "holdTime"; label: string; type: "time" | "number" | "int" | "hm" | "text"; group: string }> = [
  { key: "noOfJobs", label: "No. of Jobs", type: "int", group: "Machine" },
  { key: "startTime", label: "Start Time", type: "time", group: "Machine" },
  { key: "stopTime", label: "Stop Time", type: "time", group: "Machine" },
  { key: "holdTime", label: "Hold Time (h:mm)", type: "hm", group: "Machine" },
  { key: "paperBreak", label: "Paper Break", type: "int", group: "Machine Stop (No. of Times)" },
  { key: "fluteChange", label: "Flute Change", type: "int", group: "Machine Stop (No. of Times)" },
  { key: "hotPlateCleaning", label: "Hot Plate Cleaning", type: "int", group: "Machine Stop (No. of Times)" },
  { key: "breakdown", label: "Breakdown", type: "int", group: "Machine Stop (No. of Times)" },
  { key: "others", label: "Others", type: "int", group: "Machine Stop (No. of Times)" },
  { key: "boilerStart", label: "Boiler Start Time", type: "time", group: "Boiler" },
  { key: "boilerStop", label: "Boiler Stop Time", type: "time", group: "Boiler" },
  { key: "waterOpening", label: "Water Opening", type: "number", group: "Boiler" },
  { key: "waterClosing", label: "Water Closing", type: "number", group: "Boiler" },
  { key: "blowDown", label: "Blow Down No. of Times", type: "int", group: "Boiler" },
  { key: "waterDischarge", label: "Water Discharge", type: "number", group: "Boiler" },
  { key: "steamConsumed", label: "Total Steam Consumed", type: "number", group: "Boiler" },
  { key: "endReelProduced", label: "Total End Reel Produced", type: "int", group: "Other Info" },
  { key: "endReelConsumed", label: "Total End Reel Consumed", type: "int", group: "Other Info" },
  { key: "leftOverGlue", label: "Left Over Glue", type: "number", group: "Other Info" },
  { key: "wastageSaleValue", label: "Wastage Sale Value", type: "number", group: "Other Info" },
  { key: "remarks", label: "Remarks", type: "text", group: "Other Info" },
];

export async function fetchMachineTime(from: string, to: string): Promise<Data> {
  const r = await fetch(`/api/machine-time?from=${from}&to=${to}`, { headers: getDataAuthHeaders(true) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || `Error ${r.status}`);
  return body as Data;
}

export function MachineTimeLog() {
  const { user, activeFirm } = useAuth() as any;
  const isAdmin = String(user?.role || "") === "Admin";
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const [formAuto, setFormAuto] = useState<MachineTimeAuto>(EMPTY_AUTO);
  const [rates, setRates] = useState<MachineTimeRates | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try { setData(await fetchMachineTime(from, to)); } catch (e) { setError((e as Error).message); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load, activeFirm?.id]);

  // Auto figures for the date being entered.
  useEffect(() => {
    if (!form?.date) return;
    let live = true;
    fetchMachineTime(form.date, form.date).then((d) => { if (live) setFormAuto(d.auto[form.date] || EMPTY_AUTO); }).catch(() => undefined);
    return () => { live = false; };
  }, [form?.date]);

  const INT_KEYS = FIELDS.filter((f) => f.type === "int").map((f) => String(f.key));
  const openForm = (log?: Log) => setForm(log ? { ...log, holdTime: log.holdMinutes != null && log.holdMinutes !== ("" as any) ? toHm(Number(log.holdMinutes)) : "" } : { date: today() });
  const save = async () => {
    if (!form) return;
    const problem = validateMachineTime(form, INT_KEYS);
    if (problem) { alert(problem); return; }
    const { holdTime, ...rest } = form;
    const payload = { ...rest, holdMinutes: holdTime ? hmToMinutes(holdTime) : null };
    setSaving(true);
    try {
      const r = await fetch("/api/machine-time", { method: "POST", headers: { ...getDataAuthHeaders(true), "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Error ${r.status}`);
      setForm(null);
      await load();
    } catch (e) { alert(`Could not save: ${(e as Error).message}`); } finally { setSaving(false); }
  };
  const remove = async (date: string) => {
    if (!window.confirm(`Delete the Machine Time entry of ${date}?`)) return;
    const r = await fetch(`/api/machine-time/${date}`, { method: "DELETE", headers: getDataAuthHeaders(true) });
    if (!r.ok) alert("Could not delete."); else await load();
  };
  const saveRates = async () => {
    if (!rates) return;
    const r = await fetch("/api/machine-time-rates", { method: "POST", headers: { ...getDataAuthHeaders(true), "Content-Type": "application/json" }, body: JSON.stringify(rates) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { alert(body?.error || "Could not save rates."); return; }
    setRates(null);
    await load();
  };

  const rows = useMemo(() => (data?.logs || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((log) => {
    const auto = data?.auto[log.date] || EMPTY_AUTO;
    const m = efficiencyMeasures(totalsFor([{ log, auto }], data!.rates), data!.rates);
    return { log, auto, m, run: runMinutes(log) };
  }), [data]);

  const excel = rows.map(({ log, auto, m, run }) => ({
    Date: log.date, "No. of Jobs": log.noOfJobs ?? "", "Start Time": log.startTime ?? "", "Stop Time": log.stopTime ?? "", "Hold Time": toHm(Number(log.holdMinutes || 0)), "Run Time": toHm(run), "Run (min)": run,
    "Paper Break": log.paperBreak ?? "", "Flute Change": log.fluteChange ?? "", "Hot Plate Cleaning": log.hotPlateCleaning ?? "", Breakdown: log.breakdown ?? "", Others: log.others ?? "",
    "Firewood (kg)": auto.firewoodKg, "Boiler Start": log.boilerStart ?? "", "Boiler Stop": log.boilerStop ?? "", "Boiler Hr Operated": toHm(boilerMinutes(log)), "Water Opening": log.waterOpening ?? "", "Water Closing": log.waterClosing ?? "", "Blow Down": log.blowDown ?? "", "Water Discharge": log.waterDischarge ?? "", "Steam Consumed": log.steamConsumed ?? "",
    "Starch (kg)": auto.starchKg, Ink: auto.inkQty, "End Reel Produced": log.endReelProduced ?? "", "End Reel Consumed": log.endReelConsumed ?? "", "Left Over Glue": log.leftOverGlue ?? "",
    "Paper Consumed (kg)": auto.paperKg, "Linear Meter": auto.linearMeter, "Steam / Ton": m.steamPerTon, "Make Up Water": m.makeUpWater, "Make Up Water %": m.makeUpWaterPct, "Fuel Cost / Ton": m.fuelCostPerTon, "Steam : Fuel": m.steamFuelRatio,
    "Speed Mtr/min": m.speedMtrMin, "Production / Hr": m.productionPerHr, "Wastage Sale Value": log.wastageSaleValue ?? "", "Ink / Kg": m.inkPerKg, "Starch / Kg": m.starchPerKg, "Sale Value": auto.saleValue, "Sale / Kg": m.saleValuePerKg, "Wastage %": m.wastagePct, Remarks: log.remarks ?? "",
  }));

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase whitespace-nowrap";
  const TD = "border border-black px-2 py-1.5 text-xs text-right whitespace-nowrap";
  const groups = [...new Set(FIELDS.map((f) => f.group))];
  const runPreview = form ? runMinutes({ ...(form as Log), holdMinutes: form.holdTime ? hmToMinutes(form.holdTime) || 0 : 0 }) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h1 className="text-xl font-bold uppercase tracking-tight text-black">Machine Time{activeFirm?.shortName ? ` — ${activeFirm.shortName}` : ""}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase"><RefreshCw size={14} /> Refresh</button>
          {isAdmin && data ? <button type="button" onClick={() => setRates({ ...data.rates })} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase"><Settings2 size={14} /> Rates</button> : null}
          <ExcelExport data={excel} fileName={`Machine_Time_${from}_${to}`} sheetName="Machine Time" />
          <button type="button" onClick={() => openForm()} className="inline-flex items-center gap-1 rounded border-2 border-black bg-blue-700 px-3 py-2 text-xs font-black uppercase text-white"><Plus size={14} /> Add Day</button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-black uppercase">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ml-2 rounded border-2 border-black px-2 py-1 text-sm" /></label>
        <label className="text-xs font-black uppercase">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ml-2 rounded border-2 border-black px-2 py-1 text-sm" /></label>
        <span className="text-xs font-semibold text-slate-600">Starch, Ink and Firewood come from Daily Consumption. Paper from reel issue − return, linear meter from production.</span>
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div> : null}
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="w-full border-collapse">
          <thead className="bg-blue-700 text-white"><tr>
            {["Date", "Jobs", "Start", "Stop", "Hold", "Run", "Stops", "Paper (kg)", "Linear Mtr", "Speed Mtr/min", "Prod / Hr", "Boiler Hrs", "Steam", "Steam / Ton", "Make Up %", "Firewood", "Fuel Cost / Ton", "Steam : Fuel", "Starch", "Ink", "Wastage %", ""].map((h) => <th key={h} className={TH}>{h}</th>)}
          </tr></thead>
          <tbody>
            {!data ? <tr><td colSpan={22} className="p-6 text-center text-sm font-bold text-slate-500">{error ? "-" : "Loading…"}</td></tr> : rows.length === 0 ? <tr><td colSpan={22} className="p-6 text-center text-sm font-bold text-slate-500">No entries in this period.</td></tr> : rows.map(({ log, auto, m, run }) => (
              <tr key={log.date} className="hover:bg-blue-50">
                <td className={`${TD} text-left font-bold`}>{log.date.split("-").reverse().join("-")}</td>
                <td className={TD}>{fmt(log.noOfJobs)}</td><td className={TD}>{log.startTime || "-"}</td><td className={TD}>{log.stopTime || "-"}</td><td className={TD}>{log.holdMinutes ? toHm(Number(log.holdMinutes)) : "-"}</td><td className={TD}>{run ? toHm(run) : "-"}</td>
                <td className={TD}>{fmt(m.machineStops)}</td><td className={TD}>{fmt(auto.paperKg)}</td><td className={TD}>{fmt(auto.linearMeter)}</td><td className={`${TD} font-bold`}>{fmt(m.speedMtrMin)}</td><td className={TD}>{fmt(m.productionPerHr)}</td>
                <td className={TD}>{boilerMinutes(log) ? toHm(boilerMinutes(log)) : "-"}</td><td className={TD}>{fmt(log.steamConsumed)}</td><td className={TD}>{fmt(m.steamPerTon)}</td><td className={TD}>{fmt(m.makeUpWaterPct)}</td><td className={TD}>{fmt(auto.firewoodKg)}</td><td className={TD}>{fmt(m.fuelCostPerTon)}</td><td className={TD}>{fmt(m.steamFuelRatio)}</td>
                <td className={TD}>{fmt(auto.starchKg)}</td><td className={TD}>{fmt(auto.inkQty)}</td><td className={TD}>{fmt(m.wastagePct)}</td>
                <td className={`${TD} text-center`}><span className="inline-flex gap-1"><button type="button" title="Edit" onClick={() => openForm(log)} className="rounded border border-black p-1 hover:bg-amber-100"><Pencil size={12} /></button>{isAdmin ? <button type="button" title="Delete" onClick={() => void remove(log.date)} className="rounded border border-black p-1 hover:bg-red-100"><Trash2 size={12} /></button> : null}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="border-b-2 border-black bg-blue-700 px-4 py-3 text-sm font-black uppercase text-white">Machine Time — Daily Entry</div>
            <div className="space-y-4 overflow-y-auto p-4">
              <label className="block max-w-xs space-y-1"><span className="text-xs font-black uppercase">Date</span><input type="date" value={form.date || ""} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full rounded border-2 border-black p-2" /></label>
              {groups.map((g) => (
                <div key={g}>
                  <div className="mb-2 border-b border-black text-xs font-black uppercase text-blue-800">{g}</div>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {FIELDS.filter((f) => f.group === g).map((f) => (
                      <label key={String(f.key)} className={`block space-y-1 ${f.type === "text" ? "col-span-2 md:col-span-4" : ""}`}>
                        <span className="text-[11px] font-black uppercase">{f.label}</span>
                        <input type={f.type === "number" || f.type === "int" ? "number" : f.type === "hm" ? "text" : f.type} step={f.type === "int" ? 1 : "any"} min={f.type === "number" || f.type === "int" ? 0 : undefined} placeholder={f.type === "hm" ? "e.g. 2:35" : undefined} inputMode={f.type === "int" ? "numeric" : undefined} value={form[f.key as string] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} className="w-full rounded border-2 border-black p-2 text-sm" />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <div className="mb-2 border-b border-black text-xs font-black uppercase text-green-800">Auto (from app data for this date)</div>
                <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                  {[["Run Time (h:mm)", toHm(runPreview)], ["Boiler Hr Operated", toHm(boilerMinutes(form as Log))], ["Paper Consumed (kg)", formAuto.paperKg], ["Linear Meter", formAuto.linearMeter], ["Firewood (kg)", formAuto.firewoodKg], ["Starch (kg)", formAuto.starchKg], ["Ink", formAuto.inkQty], ["Sale Value", formAuto.saleValue]].map(([l, v]) => (
                    <div key={String(l)} className="rounded border border-slate-400 bg-slate-50 p-2"><div className="text-[10px] font-black uppercase text-slate-600">{l}</div><div className="font-black">{typeof v === "string" ? v : fmt(v)}</div></div>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t-2 border-black p-3">
              <button type="button" onClick={() => setForm(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={saving} onClick={() => void save()} className="rounded border-2 border-black bg-blue-700 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {rates ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="border-b-2 border-black bg-amber-500 px-4 py-3 text-sm font-black uppercase">Efficiency Rates (Admin)</div>
            <div className="space-y-3 p-4">
              {([["firewoodRate", "Fire Wood Rate / Kg"], ["inkRate", "Ink Rate / Kg"], ["starchRate", "Glue / Starch Rate"], ["makeUpFactor", "Make Up Water Factor"]] as const).map(([k, l]) => (
                <label key={k} className="block space-y-1"><span className="text-xs font-black uppercase">{l}</span><input type="number" step="any" min={0} value={rates[k]} onChange={(e) => setRates({ ...rates, [k]: Number(e.target.value) })} className="w-full rounded border-2 border-black p-2 text-right" /></label>
              ))}
            </div>
            <div className="flex justify-end gap-2 border-t-2 border-black p-3">
              <button type="button" onClick={() => setRates(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" onClick={() => void saveRates()} className="rounded border-2 border-black bg-amber-500 px-4 py-2 text-sm font-black uppercase">Save</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
