// Owner, 22-Dec-2026: Logistics dashboard (Admin: all drivers / trucks) and Driver Report Card (driver: only themselves).
// Trip = security assigns a driver (vehicle OUT) until the truck is EMPTY again (older trips: LOADING → EMPTY); working hours = first to last status update a driver made that day.
import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, FileSpreadsheet, FileText, RefreshCw, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Select } from "../components/Select";
import { truckRowColor } from "../lib/truckStatus";

type DriverSum = { driver: string; trips: number; openTrips: number; destinations: string[]; hours: number; days: number; trucks: string[]; breakdowns: number };
type Trip = { truckNo: string; driver: string; assignedBy?: string; start: string; end: string; hours: number | null; parties: string[]; invoices: string[]; breakdowns: number; complete: boolean };
type Day = { driver: string; day: string; first: string; last: string; hours: number; updates: number; trucks: string[] };
type Fleet = { truckNo: string; status: string; since: string; type: string; lastDriver: string; party: string };

const dt = (v?: string) => (v ? new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;
const since = (v: string) => { if (!v) return "-"; const h = (Date.now() - new Date(v).getTime()) / 3600000; return h < 24 ? `${Math.floor(h)}h ${Math.round((h % 1) * 60)}m` : `${Math.floor(h / 24)}d ${Math.floor(h % 24)}h`; };
const ON_ROAD = new Set(["IN-TRANSIT", "REPORTED TO PARTY", "UNLOADING", "RETURNING", "NOT UNLOADED"]);

function Bars({ title, items, color = "#0369a1" }: { title: string; items: Array<[string, number]>; color?: string }) {
  const max = Math.max(1, ...items.map((i) => i[1]));
  return (
    <div className="rounded-md border-2 border-black bg-white p-3">
      <div className="mb-2 text-sm font-black uppercase text-slate-700">{title}</div>
      {items.length === 0 ? <div className="text-sm text-slate-500">No data</div> : (
        <div className="space-y-1">{items.map(([k, v]) => (
          <div key={k} className="flex items-center gap-2 text-xs">
            <div className="w-28 shrink-0 truncate font-bold" title={k}>{k}</div>
            <div className="h-4 flex-1 rounded bg-slate-100"><div className="h-4 rounded" style={{ width: `${(v / max) * 100}%`, background: color }} /></div>
            <div className="w-10 text-right font-bold">{v}</div>
          </div>))}
        </div>
      )}
    </div>
  );
}

export function TruckDashboard({ reportCard = false }: { reportCard?: boolean }) {
  const { user } = useAuth();
  const { hasAccess } = useAuth() as any;
  const isDriver = reportCard || user?.role === "TruckDriver" || (!!(user as any)?.isDriver && !(typeof hasAccess === "function" && hasAccess("/truck/dashboard")) && (user as any)?.role !== "Admin");
  const [from, setFrom] = useState(() => iso(new Date(Date.now() - 30 * 864e5)));
  const [to, setTo] = useState(() => iso(new Date()));
  const [driver, setDriver] = useState("");
  const [truck, setTruck] = useState("");
  const [q, setQ] = useState("");
  const [showTiles, setShowTiles] = useState(() => { try { return localStorage.getItem("truck-dash-tiles") !== "0"; } catch { return true; } });
  const toggleTiles = () => setShowTiles((v) => { try { localStorage.setItem("truck-dash-tiles", v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [data, setData] = useState<{ drivers: DriverSum[]; trips: Trip[]; days: Day[]; fleet?: Fleet[]; self: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true); setError("");
    try {
      const t = localStorage.getItem("authToken") || "";
      const r = await fetch(`/api/truck-dashboard?from=${from}&to=${to}${reportCard ? "&self=1" : ""}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "Could not load");
      setData(j);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [from, to]);
  const quick = (days: number | "month") => { const now = new Date(); setTo(iso(now)); setFrom(days === "month" ? iso(new Date(now.getFullYear(), now.getMonth(), 1)) : iso(new Date(Date.now() - (days - 1) * 864e5))); };

  const ql = q.trim().toLowerCase();
  const trips = (data?.trips || []).filter((t) => (!driver || t.driver === driver) && (!truck || t.truckNo === truck) && (!ql || [t.driver, t.truckNo, ...t.parties, ...t.invoices].join(" ").toLowerCase().includes(ql)));
  const days = (data?.days || []).filter((d) => (!driver || d.driver === driver) && (!truck || d.trucks.includes(truck)));
  const fleet = (data?.fleet || []).filter((f) => !truck || f.truckNo === truck);
  const done = trips.filter((t) => t.complete);
  const kpi = {
    trips: done.length,
    running: trips.filter((t) => !t.complete).length,
    avg: done.length ? r1(done.reduce((a, t) => a + (t.hours || 0), 0) / done.length) : 0,
    hours: r1(days.reduce((a, d) => a + d.hours, 0)),
    dest: new Set(trips.flatMap((t) => t.parties)).size,
    breakdowns: trips.reduce((a, t) => a + t.breakdowns, 0),
    today: r1(days.filter((d) => d.day === iso(new Date())).reduce((a, d) => a + d.hours, 0)),
  };
  const ranking = useMemo(() => {
    const m = new Map<string, { driver: string; trips: number; running: number; hours: number; tripHours: number; breakdowns: number; dest: Set<string>; trucks: Set<string> }>();
    for (const t of trips) { if (!t.driver) continue; const e = m.get(t.driver) || { driver: t.driver, trips: 0, running: 0, hours: 0, tripHours: 0, breakdowns: 0, dest: new Set(), trucks: new Set() }; if (t.complete) { e.trips++; e.tripHours += t.hours || 0; } else e.running++; e.breakdowns += t.breakdowns; t.parties.forEach((p) => e.dest.add(p)); e.trucks.add(t.truckNo); m.set(t.driver, e); }
    for (const d of days) { const e = m.get(d.driver) || { driver: d.driver, trips: 0, running: 0, hours: 0, tripHours: 0, breakdowns: 0, dest: new Set(), trucks: new Set() }; e.hours += d.hours; d.trucks.forEach((x) => e.trucks.add(x)); m.set(d.driver, e); }
    return [...m.values()].sort((a, b) => b.trips - a.trips || b.hours - a.hours);
  }, [trips, days]);
  const perDay = useMemo(() => { const m = new Map<string, number>(); for (const t of done) { const k = (t.end || t.start).slice(5, 10); m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14); }, [done]);
  const byDriver = ranking.slice(0, 8).map((r) => [r.driver, r.trips] as [string, number]);
  const byDest = useMemo(() => { const m = new Map<string, number>(); for (const t of trips) for (const p of t.parties) m.set(p, (m.get(p) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8); }, [trips]);
  const fleetCount = { empty: fleet.filter((f) => f.status === "EMPTY").length, road: fleet.filter((f) => ON_ROAD.has(f.status)).length, loading: fleet.filter((f) => f.status === "LOADING").length, breakdown: fleet.filter((f) => f.status === "BREAKDOWN").length };
  const driverOptions = [{ value: "", label: "All drivers" }, ...[...new Set([...(data?.drivers || []).map((d) => d.driver), ...(data?.trips || []).map((t) => t.driver)].filter(Boolean))].sort().map((d) => ({ value: d, label: d }))];
  const truckOptions = [{ value: "", label: "All trucks" }, ...[...new Set([...(data?.fleet || []).map((f) => f.truckNo), ...(data?.trips || []).map((t) => t.truckNo)].filter(Boolean))].sort().map((d) => ({ value: d, label: d }))];
  const title = isDriver || reportCard ? `My Report Card${data?.self ? ` – ${data.self}` : ""}` : "Logistics Dashboard";

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ranking.map((d) => ({ Driver: d.driver, Trips: d.trips, Running: d.running, "Working hours": r1(d.hours), "Avg trip hrs": d.trips ? r1(d.tripHours / d.trips) : "", Breakdowns: d.breakdowns, Destinations: [...d.dest].join(", "), Trucks: [...d.trucks].join(", ") }))), "Drivers");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trips.map((t) => ({ Driver: t.driver, Truck: t.truckNo, Start: dt(t.start), End: t.end ? dt(t.end) : "Running", Hours: t.hours ?? "", Destination: t.parties.join(", "), Invoices: t.invoices.join(", "), Breakdowns: t.breakdowns }))), "Trips");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(days.map((d) => ({ Driver: d.driver, Date: d.day, "First update": dt(d.first), "Last update": dt(d.last), Hours: d.hours, Updates: d.updates, Trucks: d.trucks.join(", ") }))), "Working hours");
    if (fleet.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fleet.map((f) => ({ Truck: f.truckNo, Status: f.status, Since: since(f.since), "Last driver": f.lastDriver, Party: f.party }))), "Fleet");
    XLSX.writeFile(wb, `${title.replace(/[^A-Za-z0-9]+/g, "_")}_${from}_${to}.xlsx`);
  };
  const exportPdf = async () => {
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(13); doc.text(`${title}  (${from} to ${to})`, 10, 12);
    doc.setFontSize(9); doc.text(`Trips ${kpi.trips} · Running ${kpi.running} · Avg trip ${kpi.avg} h · Working ${kpi.hours} h · Destinations ${kpi.dest} · Breakdowns ${kpi.breakdowns}`, 10, 18);
    autoTable(doc, { startY: 22, head: [["Driver", "Trips", "Running", "Hours", "Avg trip", "Breakdowns", "Destinations"]], body: ranking.map((d) => [d.driver, d.trips, d.running, r1(d.hours), d.trips ? r1(d.tripHours / d.trips) : "-", d.breakdowns, [...d.dest].join(", ")]), styles: { fontSize: 8 } });
    autoTable(doc, { head: [["Driver", "Truck", "Start", "End", "Hours", "Destination", "Invoices"]], body: trips.map((t) => [t.driver, t.truckNo, dt(t.start), t.end ? dt(t.end) : "Running", t.hours ?? "", t.parties.join(", "), t.invoices.join(", ")]), styles: { fontSize: 7 } });
    doc.save(`${title.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`);
  };

  const th = "border border-slate-400 px-2 py-2 text-left whitespace-nowrap";
  const td = "border border-slate-300 px-2 py-1.5";
  const card = (label: string, value: string | number, tone = "bg-white") => <div key={label} className={`rounded-md border-2 border-black p-3 ${tone}`}><div className="text-[11px] font-bold uppercase text-slate-600">{label}</div><div className="text-2xl font-black">{value}</div></div>;
  return (
    <div className="space-y-3 p-4">
      <h1 className="text-xl font-bold text-slate-800">{title}</h1>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }} className="rounded-md border border-slate-300 bg-slate-50 p-2">
        {[["Today", 1], ["7 days", 7], ["30 days", 30], ["This month", "month"]].map(([l, d]) => <button key={String(l)} onClick={() => quick(d as any)} style={{ width: "auto" }} className="rounded border border-slate-400 bg-white px-2 py-1 text-sm font-bold hover:bg-sky-50">{l}</button>)}
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm" />
        <span className="text-sm">to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm" />
        {!isDriver && <div style={{ minWidth: 200 }}><Select compact value={driver} onChange={setDriver} options={driverOptions} placeholder="Driver" /></div>}
        <div style={{ minWidth: 180 }}><Select compact value={truck} onChange={setTruck} options={truckOptions} placeholder="Truck No." /></div>
        <div className="relative"><Search className="absolute left-2 top-2 h-4 w-4 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Party / invoice" className="rounded border border-slate-300 py-1.5 pl-8 pr-2 text-sm" /></div>
        <span style={{ flex: 1 }} />
        <button onClick={toggleTiles} title={showTiles ? "Hide tiles" : "Show tiles"} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold">{showTiles ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {showTiles ? "Hide tiles" : "Show tiles"}</button>
        <button onClick={() => void exportExcel()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white"><FileSpreadsheet className="h-4 w-4" /> Excel</button>
        <button onClick={() => void exportPdf()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-1.5 text-sm font-bold text-white"><FileText className="h-4 w-4" /> PDF</button>
        <button onClick={() => void load()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
      </div>
      {error && <div className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {showTiles && (<>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        {card("Trips done", kpi.trips, "bg-emerald-50")}
        {card("Running now", kpi.running, "bg-yellow-50")}
        {card("Avg trip (hrs)", kpi.avg)}
        {card(isDriver ? "My hours" : "Working hours", kpi.hours)}
        {card("Hours today", kpi.today)}
        {card("Destinations", kpi.dest)}
        {card("Breakdowns", kpi.breakdowns, kpi.breakdowns ? "bg-red-100" : "bg-white")}
        {!isDriver ? card("Top driver", ranking[0]?.driver || "-") : card("Days worked", days.length)}
      </div>

      {!isDriver && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {card("Fleet – Empty", fleetCount.empty, "bg-green-200")}
          {card("Fleet – Loading", fleetCount.loading, "bg-yellow-200")}
          {card("Fleet – On road", fleetCount.road, "bg-blue-200")}
          {card("Fleet – Breakdown", fleetCount.breakdown, fleetCount.breakdown ? "bg-red-400" : "bg-white")}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        <Bars title="Trips per day" items={perDay} />
        {!isDriver ? <Bars title="Trips by driver" items={byDriver} color="#4f46e5" /> : <Bars title="My hours per day" items={days.slice().sort((a, b) => a.day.localeCompare(b.day)).slice(-14).map((d) => [d.day.slice(5), d.hours] as [string, number])} color="#4f46e5" />}
        <Bars title="Top destinations" items={byDest} color="#059669" />
      </div>
      </>)}

      {!isDriver && (<>
        <h2 className="pt-2 text-base font-bold">Driver ranking</h2>
        <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
          <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{["#", "Driver", "Trips", "Running", "Working hrs", "Avg trip hrs", "Breakdowns", "Destinations", "Trucks"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{ranking.length ? ranking.map((d, i) => <tr key={d.driver} className="cursor-pointer hover:bg-sky-50" onClick={() => setDriver(driver === d.driver ? "" : d.driver)}><td className={td}>{i + 1}</td><td className={`${td} font-bold`}>{d.driver}</td><td className={td}>{d.trips}</td><td className={td}>{d.running}</td><td className={td}>{r1(d.hours)}</td><td className={td}>{d.trips ? r1(d.tripHours / d.trips) : "-"}</td><td className={td}>{d.breakdowns}</td><td className={td}>{[...d.dest].join(", ") || "-"}</td><td className={td}>{[...d.trucks].join(", ")}</td></tr>) : <tr><td colSpan={9} className={`${td} text-center text-slate-500`}>{loading ? "Loading..." : "No driver updates in this period."}</td></tr>}</tbody></table>
        </div>
      </>)}

      <h2 className="pt-2 text-base font-bold">{isDriver ? "My trips" : "Trips"}</h2>
      <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
        <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{[...(isDriver ? [] : ["Driver"]), "Truck", "Start (Out)", "End (Empty)", "Hours", "Destination", "Invoices", "Assigned by", "Breakdowns"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{trips.length ? trips.map((t, i) => <tr key={i} style={{ background: t.breakdowns ? "#fecaca" : t.complete ? "#dcfce7" : "#fef9c3" }}>{!isDriver && <td className={`${td} font-bold`}>{t.driver || "-"}</td>}<td className={td}>{t.truckNo}</td><td className={td}>{dt(t.start)}</td><td className={td}>{t.end ? dt(t.end) : "Running"}</td><td className={td}>{t.hours ?? "-"}</td><td className={td}>{t.parties.join(", ") || "-"}</td><td className={td}>{t.invoices.join(", ") || "-"}</td><td className={td}>{t.assignedBy || "-"}</td><td className={td}>{t.breakdowns || "-"}</td></tr>) : <tr><td colSpan={9} className={`${td} text-center text-slate-500`}>No trips.</td></tr>}</tbody></table>
      </div>
      <h2 className="pt-2 text-base font-bold">{isDriver ? "My working days" : "Working hours"}</h2>
      <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
        <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{[...(isDriver ? [] : ["Driver"]), "Date", "First update", "Last update", "Hours", "Updates", "Trucks"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{days.length ? days.slice().sort((a, b) => b.day.localeCompare(a.day)).map((d, i) => <tr key={i}>{!isDriver && <td className={`${td} font-bold`}>{d.driver}</td>}<td className={td}>{d.day}</td><td className={td}>{dt(d.first)}</td><td className={td}>{dt(d.last)}</td><td className={td}>{d.hours}</td><td className={td}>{d.updates}</td><td className={td}>{d.trucks.join(", ")}</td></tr>) : <tr><td colSpan={7} className={`${td} text-center text-slate-500`}>No updates.</td></tr>}</tbody></table>
      </div>
    </div>
  );
}
