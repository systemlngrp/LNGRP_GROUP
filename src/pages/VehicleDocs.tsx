import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";

// Owner, 25-Dec-2026: Truck › Vehicle Docs — read-only view of the "Vehicle Doc." tab
// of the Vehicle Tracking sheet. Red = expired, amber = due in 30 days.
type DocRow = { vehicleNo: string; pollution: string; insurance: string; permit: string; tax: string; fitness: string; tyres: string[] };
const DOCS: Array<[keyof DocRow, string]> = [["pollution", "Pollution"], ["insurance", "Insurance"], ["permit", "Permit"], ["tax", "Road Tax"], ["fitness", "Fitness"]];

const parseDate = (v: string) => {
  const m = String(v || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
};
const daysLeft = (v: string) => {
  const d = parseDate(v);
  if (!d) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - t.getTime()) / 86400000);
};
const fmt = (v: string) => { const d = parseDate(v); return d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-"; };

export function VehicleDocs() {
  const [rows, setRows] = useState<DocRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "expired" | "due" | "ok">("all");

  const load = async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/vehicle-docs", { headers: getDataAuthHeaders(false) as HeadersInit });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not load");
      setRows(j);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const enriched = useMemo(() => rows.map((r) => {
    const docs = DOCS.map(([key, label]) => ({ key, label, date: String(r[key] || ""), days: daysLeft(String(r[key] || "")) }));
    const alarms = docs.filter((d) => d.days === null || d.days <= 30).map((d) => d.days === null ? `${d.label}: no date` : d.days < 0 ? `${d.label} expired` : `Renew ${d.label}`);
    const state = docs.some((d) => d.days !== null && d.days < 0) || docs.some((d) => d.days === null) ? "expired" : docs.some((d) => (d.days as number) <= 30) ? "due" : "ok";
    return { ...r, docs, alarms, state };
  }), [rows]);

  const counts = useMemo(() => ({ expired: enriched.filter((r) => r.state === "expired").length, due: enriched.filter((r) => r.state === "due").length, ok: enriched.filter((r) => r.state === "ok").length }), [enriched]);
  const shown = enriched.filter((r) => (filter === "all" || r.state === filter) && (!q.trim() || r.vehicleNo.toLowerCase().replace(/\s+/g, "").includes(q.toLowerCase().replace(/\s+/g, ""))));

  const cellCls = (days: number | null) => days === null ? "bg-slate-100 text-slate-500" : days < 0 ? "bg-red-100 text-red-800" : days <= 30 ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div><h2 className="text-xl font-bold uppercase tracking-tight text-black">Vehicle Docs</h2></div>
        <button type="button" style={{ width: "auto" }} onClick={() => void load()} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold"><RefreshCw size={15} /> Refresh</button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([["all", "Vehicles", enriched.length, "bg-indigo-50 text-indigo-900"], ["expired", "Expired / No date", counts.expired, "bg-red-50 text-red-800"], ["due", "Due in 30 days", counts.due, "bg-amber-50 text-amber-900"], ["ok", "All OK", counts.ok, "bg-emerald-50 text-emerald-800"]] as const).map(([key, label, value, tone]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-lg border-2 p-3 text-left ${tone} ${filter === key ? "border-indigo-700 ring-2 ring-indigo-300" : "border-black"}`}>
            <div className="text-[11px] font-black uppercase">{label}</div>
            <div className="text-xl font-black tabular-nums">{value}</div>
          </button>
        ))}
      </div>

      <div className="relative max-w-sm">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vehicle no." className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm" />
      </div>

      {error ? <div className="rounded border-2 border-red-500 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {loading && !rows.length ? <div className="p-6 text-sm font-bold text-slate-500">Loading…</div> : (
        <div className="overflow-x-auto rounded border border-black">
          <table className="min-w-full border-collapse text-sm">
            <thead className="bg-indigo-700 text-white">
              <tr>
                <th className="border border-black px-3 py-2 text-left text-xs font-black uppercase">Vehicle No.</th>
                {DOCS.map(([, label]) => <th key={label} className="border border-black px-3 py-2 text-center text-xs font-black uppercase">{label}</th>)}
                <th className="border border-black px-3 py-2 text-left text-xs font-black uppercase">Alarm</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.vehicleNo}>
                  <td className="border border-black px-3 py-2 font-black whitespace-nowrap">{r.vehicleNo}</td>
                  {r.docs.map((d) => (
                    <td key={d.label} className={`border border-black px-3 py-2 text-center whitespace-nowrap ${cellCls(d.days)}`}>
                      <div className="font-bold">{fmt(d.date)}</div>
                      <div className="text-[11px] font-black">{d.days === null ? "No date" : d.days < 0 ? `Expired ${-d.days} d ago` : `${d.days} days left`}</div>
                    </td>
                  ))}
                  <td className="border border-black px-3 py-2 text-xs font-bold text-red-700">{r.alarms.join(", ") || <span className="text-emerald-700">OK</span>}</td>
                </tr>
              ))}
              {!shown.length ? <tr><td colSpan={7} className="px-3 py-8 text-center font-bold text-slate-500">No vehicles.</td></tr> : null}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">Read from the "Vehicle Doc." tab of the Vehicle Tracking sheet (updates every 10 minutes). Change dates in the sheet.</p>
    </div>
  );
}
