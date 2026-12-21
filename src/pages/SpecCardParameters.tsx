import React, { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { DEFAULT_SPEC_PARAMS, SPEC_PARAM_DEFS, loadSpecParams, saveSpecParams, type SpecParams } from "../lib/specFormulas";

export function SpecCardParameters() {
  const { user } = useAuth();
  const isAdmin = (user as any)?.role === "Admin";
  const [values, setValues] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<Record<string, any>>({});
  const [log, setLog] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const load = async () => {
    const { params, rows, log } = await loadSpecParams();
    setValues(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])));
    setMeta(Object.fromEntries(rows.map((r: any) => [r.paramKey, r])));
    setLog(log);
  };
  useEffect(() => { void load(); }, []);
  const save = async () => {
    const out: SpecParams = {};
    for (const d of SPEC_PARAM_DEFS) { const v = Number(values[d.key]); if (!Number.isFinite(v)) return setMsg(`${d.label}: enter a number`); out[d.key] = v; }
    setMsg("Saving...");
    try { const r = await saveSpecParams(out); setMsg(`Saved (${r.changed} changed)`); await load(); } catch (e) { setMsg((e as Error).message); }
  };
  const label = (k: string) => SPEC_PARAM_DEFS.find((d) => d.key === k)?.label || k;
  return <div className="mx-auto max-w-5xl space-y-4 pb-8">
    <div className="flex items-center justify-between border-b-2 border-black pb-3"><h2 className="text-xl font-black uppercase">Spec Card Parameters</h2>{isAdmin ? <button type="button" onClick={() => void save()} className="rounded bg-cyan-700 px-5 py-2 font-bold text-white">Save</button> : <span className="text-sm font-bold text-slate-600">View only (Admin can edit)</span>}</div>
    {msg ? <p className="font-bold text-cyan-800">{msg}</p> : null}
    <div className="overflow-x-auto rounded border-2 border-black bg-white"><table className="w-full border-collapse text-sm"><thead className="bg-cyan-800 text-white"><tr>{["Parameter", "Value", "Sheet default", "Used in formula", "Last changed"].map((h) => <th key={h} className="border border-black p-2 text-left">{h}</th>)}</tr></thead>
      <tbody>{SPEC_PARAM_DEFS.map((d) => <tr key={d.key}><td className="border border-black p-2 font-bold">{d.label}</td>
        <td className="border border-black p-2"><input disabled={!isAdmin} className="w-28 rounded border border-black px-2 py-1 disabled:bg-slate-100" value={values[d.key] ?? ""} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })} /></td>
        <td className="border border-black p-2">{DEFAULT_SPEC_PARAMS[d.key]}</td><td className="border border-black p-2 text-xs">{d.usedIn}</td>
        <td className="border border-black p-2 text-xs">{meta[d.key] ? `${meta[d.key].updatedBy} · ${String(meta[d.key].updateTimestamp || "").slice(0, 16).replace("T", " ")}` : "Default"}</td></tr>)}</tbody></table></div>
    <div className="rounded border-2 border-black bg-white p-3 text-sm"><h3 className="mb-2 font-black uppercase">Formulas</h3><ul className="list-disc space-y-1 pl-5">
      <li>OD = ID + OD addition (3 ply / 5–7 ply)</li><li>Flap = OD width ÷ 2 (+ flap extra for 5/7 ply)</li>
      <li>Cutting length = 2 × (OD length + OD width) + cutting allowance</li><li>Reel deckle (inch) = ((2 × flap + OD height) × ups + trimming) ÷ 25.4; cm = inch × 2.54</li>
      <li>Cal. BS = (Top×BF + Backing1×BF + Backing2×BF) ÷ liner divisor + (Fluting1×BF + Fluting2×BF) ÷ flute divisor</li>
      <li>Cal. B.GSM = sum of all layer GSM + Fluting1 × take-up 1 + Fluting2 × take-up 2 (by flute type)</li>
      <li>Cal. sheet weight (kg) = ((reel cm × 10 − trimming) ÷ ups) × cutting length × Cal. B.GSM ÷ 1,000,000,000</li>
      <li>Cal. box weight = sheet weight − box weight reduction %; Required box wt. = standard weight (g) ÷ 1000</li><li>Target CS = required CS × target CS factor</li></ul></div>
    <div className="rounded border-2 border-black bg-white p-3 text-sm"><h3 className="mb-2 font-black uppercase">Change log</h3>{log.length ? <table className="w-full text-xs"><tbody>{log.map((l, i) => <tr key={i}><td className="p-1">{String(l.updateTimestamp || "").slice(0, 16).replace("T", " ")}</td><td className="p-1">{l.updatedBy}</td><td className="p-1 font-bold">{label(l.paramKey)}</td><td className="p-1">{l.oldValue ?? "default"} → {l.newValue}</td></tr>)}</tbody></table> : <p>No changes yet.</p>}</div>
  </div>;
}
