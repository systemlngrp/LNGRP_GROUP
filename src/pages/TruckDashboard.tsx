// Owner, 22-Dec-2026: Truck dashboard (Admin: all drivers) and Driver Report Card (driver: only themselves).
// Trip = LOADING until the truck is EMPTY again; working hours = first to last status update a driver made that day.
import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

type DriverSum = { driver: string; trips: number; openTrips: number; destinations: string[]; hours: number; days: number; trucks: string[]; breakdowns: number };
type Trip = { truckNo: string; driver: string; start: string; end: string; hours: number | null; parties: string[]; invoices: string[]; breakdowns: number; complete: boolean };
type Day = { driver: string; day: string; first: string; last: string; hours: number; updates: number; trucks: string[] };

const dt = (v?: string) => (v ? new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function TruckDashboard({ reportCard = false }: { reportCard?: boolean }) {
  const { user } = useAuth();
  const isDriver = user?.role === "TruckDriver";
  const [from, setFrom] = useState(() => iso(new Date(Date.now() - 30 * 864e5)));
  const [to, setTo] = useState(() => iso(new Date()));
  const [driver, setDriver] = useState("");
  const [data, setData] = useState<{ drivers: DriverSum[]; trips: Trip[]; days: Day[]; self: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true); setError("");
    try {
      const t = localStorage.getItem("authToken") || "";
      const r = await fetch(`/api/truck-dashboard?from=${from}&to=${to}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "Could not load");
      setData(j);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [from, to]);
  const drivers = (data?.drivers || []).filter((d) => !driver || d.driver === driver);
  const trips = (data?.trips || []).filter((t) => !driver || t.driver === driver);
  const days = (data?.days || []).filter((d) => !driver || d.driver === driver);
  const total = useMemo(() => ({ trips: drivers.reduce((a, d) => a + d.trips, 0), hours: Math.round(drivers.reduce((a, d) => a + d.hours, 0) * 10) / 10, breakdowns: drivers.reduce((a, d) => a + d.breakdowns, 0), destinations: new Set(drivers.flatMap((d) => d.destinations)).size }), [drivers]);
  const title = isDriver || reportCard ? `Driver Report Card${data?.self ? ` – ${data.self}` : ""}` : "Truck Dashboard";
  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(drivers.map((d) => ({ Driver: d.driver, Trips: d.trips, "Open trips": d.openTrips, "Working hours": d.hours, Days: d.days, Destinations: d.destinations.join(", "), Trucks: d.trucks.join(", "), Breakdowns: d.breakdowns }))), "Drivers");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trips.map((t) => ({ Driver: t.driver, Truck: t.truckNo, Start: dt(t.start), End: t.end ? dt(t.end) : "Running", Hours: t.hours ?? "", Destination: t.parties.join(", "), Invoices: t.invoices.join(", "), Breakdowns: t.breakdowns }))), "Trips");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(days.map((d) => ({ Driver: d.driver, Date: d.day, "First update": dt(d.first), "Last update": dt(d.last), Hours: d.hours, Updates: d.updates, Trucks: d.trucks.join(", ") }))), "Working hours");
    XLSX.writeFile(wb, `${title.replace(/[^A-Za-z0-9]+/g, "_")}_${from}_${to}.xlsx`);
  };
  const exportPdf = async () => {
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(13); doc.text(`${title}  (${from} to ${to})`, 10, 12);
    autoTable(doc, { startY: 16, head: [["Driver", "Trips", "Open", "Hours", "Days", "Destinations", "Trucks", "Breakdowns"]], body: drivers.map((d) => [d.driver, d.trips, d.openTrips, d.hours, d.days, d.destinations.join(", "), d.trucks.join(", "), d.breakdowns]), styles: { fontSize: 8 } });
    autoTable(doc, { head: [["Driver", "Truck", "Start", "End", "Hours", "Destination", "Invoices"]], body: trips.map((t) => [t.driver, t.truckNo, dt(t.start), t.end ? dt(t.end) : "Running", t.hours ?? "", t.parties.join(", "), t.invoices.join(", ")]), styles: { fontSize: 7 } });
    doc.save(`${title.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`);
  };
  const th = "border border-slate-400 px-2 py-2 text-left";
  const td = "border border-slate-300 px-2 py-1.5";
  return (
    <div className="space-y-3 p-4">
      <h1 className="text-xl font-bold text-slate-800">{title}</h1>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }} className="rounded-md border border-slate-300 bg-slate-50 p-2">
        <label className="text-sm">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border border-slate-300 px-2 py-1" /></label>
        <label className="text-sm">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-slate-300 px-2 py-1" /></label>
        {!isDriver && <select value={driver} onChange={(e) => setDriver(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm"><option value="">All drivers</option>{(data?.drivers || []).map((d) => <option key={d.driver} value={d.driver}>{d.driver}</option>)}</select>}
        <span style={{ flex: 1 }} />
        <button onClick={() => void exportExcel()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white"><FileSpreadsheet className="h-4 w-4" /> Excel</button>
        <button onClick={() => void exportPdf()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-1.5 text-sm font-bold text-white"><FileText className="h-4 w-4" /> PDF</button>
        <button onClick={() => void load()} style={{ width: "auto" }} className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
      </div>
      {error && <div className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[["Trips done", total.trips], ["Working hours", total.hours], ["Destinations", total.destinations], ["Breakdowns", total.breakdowns]].map(([l, v]) => <div key={String(l)} className="rounded-md border-2 border-black bg-white p-3"><div className="text-xs font-bold uppercase text-slate-500">{l}</div><div className="text-2xl font-black">{v}</div></div>)}
      </div>
      {!isDriver && (
        <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
          <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{["Driver", "Trips", "Open trips", "Working hours", "Days", "Destinations", "Trucks", "Breakdowns"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{drivers.length ? drivers.map((d) => <tr key={d.driver} className="cursor-pointer hover:bg-sky-50" onClick={() => setDriver(driver === d.driver ? "" : d.driver)}><td className={`${td} font-bold`}>{d.driver}</td><td className={td}>{d.trips}</td><td className={td}>{d.openTrips}</td><td className={td}>{d.hours}</td><td className={td}>{d.days}</td><td className={td}>{d.destinations.join(", ") || "-"}</td><td className={td}>{d.trucks.join(", ")}</td><td className={td}>{d.breakdowns}</td></tr>) : <tr><td colSpan={8} className={`${td} text-center text-slate-500`}>{loading ? "Loading..." : "No driver updates in this period."}</td></tr>}</tbody></table>
        </div>
      )}
      <h2 className="pt-2 text-base font-bold">Trips</h2>
      <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
        <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{[...(isDriver ? [] : ["Driver"]), "Truck", "Start (Loading)", "End (Empty)", "Hours", "Destination", "Invoices", "Breakdowns"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{trips.length ? trips.map((t, i) => <tr key={i} style={{ background: t.breakdowns ? "#fecaca" : t.complete ? "#dcfce7" : "#fef9c3" }}>{!isDriver && <td className={`${td} font-bold`}>{t.driver || "-"}</td>}<td className={td}>{t.truckNo}</td><td className={td}>{dt(t.start)}</td><td className={td}>{t.end ? dt(t.end) : "Running"}</td><td className={td}>{t.hours ?? "-"}</td><td className={td}>{t.parties.join(", ") || "-"}</td><td className={td}>{t.invoices.join(", ") || "-"}</td><td className={td}>{t.breakdowns || "-"}</td></tr>) : <tr><td colSpan={8} className={`${td} text-center text-slate-500`}>No trips.</td></tr>}</tbody></table>
      </div>
      <h2 className="pt-2 text-base font-bold">Working hours</h2>
      <div className="overflow-x-auto rounded-md border border-slate-400 bg-white">
        <table className="w-full border-collapse text-sm"><thead className="bg-sky-800 text-xs uppercase text-white"><tr>{[...(isDriver ? [] : ["Driver"]), "Date", "First update", "Last update", "Hours", "Updates", "Trucks"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{days.length ? days.sort((a, b) => b.day.localeCompare(a.day)).map((d, i) => <tr key={i}>{!isDriver && <td className={`${td} font-bold`}>{d.driver}</td>}<td className={td}>{d.day}</td><td className={td}>{dt(d.first)}</td><td className={td}>{dt(d.last)}</td><td className={td}>{d.hours}</td><td className={td}>{d.updates}</td><td className={td}>{d.trucks.join(", ")}</td></tr>) : <tr><td colSpan={7} className={`${td} text-center text-slate-500`}>No updates.</td></tr>}</tbody></table>
      </div>
    </div>
  );
}
