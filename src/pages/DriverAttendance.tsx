import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, Search } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { useSearchParams } from "react-router-dom";

// Owner, 30-Dec-2026: Driver Attendance — users with designation Driver, current location, trip count;
// click a driver to view the Driver Trip Account (date-wise). View only for now.

const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase";
const TD = "border border-black px-2 py-2 text-xs text-black";
const IST = 19800000;
const istMonth = () => new Date(Date.now() + IST).toISOString().slice(0, 7);
const time = (iso: string) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + IST);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(11, 16);
};
const dmy = (day: string) => (day ? `${day.slice(8, 10)}-${day.slice(5, 7)}-${day.slice(2, 4)}` : "");
const ago = (iso: string) => {
  const ms = Date.now() - new Date(iso).getTime();
  if (!iso || Number.isNaN(ms)) return "";
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

async function api(url: string) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `Error ${r.status}`);
  return j;
}

export function DriverAttendance() {
  const [params, setParams] = useSearchParams();
  const driverId = params.get("driver") || "";
  const [month, setMonth] = useState(params.get("month") || istMonth());
  const [search, setSearch] = useState("");
  const [list, setList] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setBusy(true); setError("");
    api(`/api/driver-attendance?month=${month}${driverId ? `&driverId=${encodeURIComponent(driverId)}` : ""}`)
      .then((j) => { if (!live) return; if (driverId) setDetail(j); else setList(j.drivers || []); })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [month, driverId]);

  const open = (id: string) => setParams({ driver: id, month });
  const back = () => { setDetail(null); setParams({ month }); };

  const filtered = useMemo(() => {
    const w = search.trim().toLowerCase();
    return w ? list.filter((d) => `${d.name} ${d.mobile} ${d.truckNo}`.toLowerCase().includes(w)) : list;
  }, [list, search]);

  // Owner, 30-Dec-2026: only present days (on a trip or Security in / out; Sunday too when on a trip).
  const dayRows = useMemo(() => {
    if (!detail) return [];
    const out: any[] = [];
    for (const day of (detail.present || []) as string[]) {
      const trips = (detail.rows || []).filter((r: any) => r.date === day);
      if (trips.length) trips.forEach((t: any, i: number) => out.push({ day, first: i === 0, ...t }));
      else out.push({ day, first: true, continuing: true });
    }
    return out;
  }, [detail]);


  const downloadPdf = () => {
    if (!detail) return;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("Driver Trip Account", 148.5, 12, { align: "center" });
    doc.setFontSize(10); doc.text("LAXMI NARAYAN", 283, 12, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.text(`Driver Name: ${detail.driver?.name || ""}`, 14, 20); doc.text(`Mobile: ${detail.driver?.mobile || ""}`, 110, 20); doc.text(`Month: ${monthName}`, 200, 20);
    autoTable(doc, {
      startY: 24,
      head: [["Date", "In Time", "Security Sign", "Truck No.", "Inv. No.", "Customer Name", "Destination", "Out Time", "Security Sign", "Back at Plant", "Approved Diesel Qty (Ltrs)", "Approved by Sign"]],
      body: dayRows.map((r: any) => r.continuing
        ? [dmy(r.day), { content: "On trip", colSpan: 11, styles: { halign: "center" } } as any]
        : [r.first ? dmy(r.day) : "", time(r.inTime), r.inBy || "", r.truckNo || "", (r.invoices || []).join(", "), (r.customers || []).join(", "), (r.destinations || []).join(", "), time(r.outTime), r.outBy || "", r.returnTime ? `${dmy(new Date(new Date(r.returnTime).getTime() + IST).toISOString().slice(0, 10))} ${time(r.returnTime)}` : "On trip", "", ""]),
      theme: "grid",
      styles: { fontSize: 8, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.15, textColor: 0 },
      headStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: "bold", halign: "center" },
    });
    const y = (doc as any).lastAutoTable?.finalY || 30;
    doc.setFont("helvetica", "bold");
    doc.text(`Total trips: ${(detail.rows || []).length}     Present days: ${(detail.present || []).length}`, 14, y + 8);
    doc.text("Despatch Supervisor Signature: ____________________", 283, y + 8, { align: "right" });
    doc.save(`Driver_Trip_Account_${String(detail.driver?.name || "driver").replace(/\s+/g, "_")}_${month}.pdf`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-row flex-nowrap items-center justify-between gap-3 border-b border-black pb-3">
        <div className="flex min-w-0 flex-row flex-nowrap items-center gap-3">
          {driverId ? <button type="button" onClick={back} title="Back to drivers" style={{ width: "auto" }} className="inline-flex w-auto shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black shadow-sm hover:bg-slate-100"><ArrowLeft size={15} /> Drivers</button> : null}
          <h2 className="truncate text-xl font-bold uppercase tracking-tight text-black">{driverId ? "Driver Trip Account" : "Driver Attendance"}</h2>
        </div>
        <div className="flex shrink-0 flex-row flex-nowrap items-center gap-2">
        {driverId && detail ? <button type="button" onClick={downloadPdf} style={{ width: "auto" }} className="inline-flex w-auto shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black shadow-sm hover:bg-slate-100"><Download size={15} /> PDF</button> : null}
        <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setParams(driverId ? { driver: driverId, month: e.target.value } : { month: e.target.value }); }} className="w-auto rounded-md border-2 border-black px-2 py-1.5 text-sm font-bold" />
        </div>
      </div>

      {error ? <div className="rounded border border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{error}</div> : null}
      {busy ? <div className="text-sm font-bold text-slate-500">Loading…</div> : null}

      {!driverId ? (
        <>
          <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm" /></div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse bg-white">
              <thead className="bg-blue-700 text-white"><tr>
                <th className={TH}>Driver Name</th><th className={TH}>Mobile</th><th className={TH}>Truck</th>
                <th className={TH}>Current Location</th><th className={TH}>Driver Location</th><th className={TH}>Trip Count</th><th className={TH}>Present Days</th><th className={TH}>Last Trip</th>
              </tr></thead>
              <tbody>
                {!busy && filtered.length === 0 ? <tr><td colSpan={8} className="p-6 text-center text-sm font-bold text-slate-500">No drivers found.</td></tr> : null}
                {filtered.map((d) => (
                  <tr key={d.id} onClick={() => open(d.id)} className="cursor-pointer hover:bg-blue-50">
                    <td className={`${TD} font-black uppercase text-blue-800 underline`}>{d.name}{d.status === "Inactive" ? <span className="ml-1 text-[10px] text-slate-500">(Inactive)</span> : null}</td>
                    <td className={TD}>{d.mobile || "-"}</td>
                    <td className={`${TD} whitespace-nowrap font-bold`}>{d.truckNo || <span className="text-slate-400">Not on trip</span>}</td>
                    <td className={`${TD} min-w-[200px] text-xs font-semibold`}>{d.location?.time ? <>{d.location.lat ? <a href={`https://www.google.com/maps?q=${d.location.lat},${d.location.lng}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>📍 </a> : null}{d.location.place || "-"}</> : <span className="text-[11px] text-slate-400">-</span>}</td>
                    <td className={`${TD} min-w-[180px] text-xs font-semibold`}>{d.driverLocation?.lat ? <>{<a href={`https://www.google.com/maps?q=${d.driverLocation.lat},${d.driverLocation.lng}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>📍 </a>}{d.driverLocation.place || "-"}</> : <span className="text-[11px] text-slate-400">-</span>}</td>
                    <td className={`${TD} text-center text-sm font-black`}>{d.trips}</td>
                    <td className={`${TD} text-center text-sm font-black`}>{d.presentDays}</td>
                    <td className={`${TD} whitespace-nowrap`}>{d.lastTrip ? `${dmy(new Date(new Date(d.lastTrip).getTime() + IST).toISOString().slice(0, 10))} ${time(d.lastTrip)}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : detail ? (
        <div className="rounded border-2 border-black bg-white p-3">
          <div className="mb-3 grid grid-cols-2 gap-2 border border-black p-2 text-sm md:grid-cols-4">
            <div><span className="text-[10px] font-black uppercase text-slate-500">Driver Name</span><div className="font-black uppercase">{detail.driver?.name}</div></div>
            <div><span className="text-[10px] font-black uppercase text-slate-500">Mobile</span><div className="font-bold">{detail.driver?.mobile || "-"}</div></div>
            <div><span className="text-[10px] font-black uppercase text-slate-500">Month</span><div className="font-bold">{new Date(`${month}-01T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</div></div>
            <div><span className="text-[10px] font-black uppercase text-slate-500">Trips / Present days</span><div className="font-black">{(detail.rows || []).length} / {(detail.present || []).length}</div></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="bg-slate-100"><tr>
                <th className={TH}>Date</th><th className={TH}>In Time</th><th className={TH}>Security</th><th className={TH}>Truck No.</th>
                <th className={TH}>Inv. No.</th><th className={TH}>Customer Name</th><th className={TH}>Destination</th>
                <th className={TH}>Out Time</th><th className={TH}>Security</th><th className={TH}>Back at Plant</th>
              </tr></thead>
              <tbody>
                {dayRows.length === 0 ? <tr><td colSpan={10} className="p-6 text-center text-sm font-bold text-slate-500">No present days this month.</td></tr> : null}
                {dayRows.map((r, i) => r.continuing ? (
                  <tr key={i}>
                    <td className={`${TD} whitespace-nowrap font-bold`}>{dmy(r.day)}</td>
                    <td colSpan={9} className={`${TD} text-center text-slate-500`}>On trip</td>
                  </tr>
                ) : (
                  <tr key={i}>
                    <td className={`${TD} whitespace-nowrap font-bold`}>{r.first ? dmy(r.day) : ""}</td>
                    <td className={TD}>{time(r.inTime)}</td>
                    <td className={`${TD} text-[11px]`}>{r.inBy}</td>
                    <td className={`${TD} whitespace-nowrap font-bold`}>{r.truckNo}</td>
                    <td className={TD}>{(r.invoices || []).join(", ")}</td>
                    <td className={`${TD} uppercase`}>{(r.customers || []).join(", ")}</td>
                    <td className={`${TD} uppercase`}>{(r.destinations || []).join(", ")}</td>
                    <td className={TD}>{time(r.outTime)}</td>
                    <td className={`${TD} text-[11px]`}>{r.outBy}</td>
                    <td className={`${TD} whitespace-nowrap`}>{r.returnTime ? `${dmy(new Date(new Date(r.returnTime).getTime() + IST).toISOString().slice(0, 10))} ${time(r.returnTime)}` : <span className="text-amber-700">On trip</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
