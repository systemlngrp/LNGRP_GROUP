import { ExcelExport } from "../components/ExcelExport";
import React, { useEffect, useMemo, useState } from "react";
import { useTruckLabel } from "../hooks/useTruckLabel";
import { Copy, Download, MapPin, Search } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { useData } from "../hooks/useData";
import type { Company, DispatchPlan, LoadingSlip, Order, Truck, TruckStatusLog } from "../types";
import { formatTruckDateTime, formatTruckDuration, normalizeTruckStatus, TRUCK_LIVE_STATUSES, TRUCK_STATUS_STYLES, truckRowColor } from "../lib/truckStatus";
import { Select } from "../components/Select";
import { useVehicleDocAlarms, vehicleKey } from "../lib/vehicleDocAlarms";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";

function isInternalTruck(truck: Truck) {
  return String(truck.truckType || "").trim().toLowerCase() === "internal";
}

function getSortTime(value?: string) {
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}


/** Owner, 15-Dec-2026: open the truck's live GPS link (set in Trucks Master). */
function gpsButton(link?: string) {
  return link
    ? <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-xs font-black uppercase text-white hover:bg-emerald-700"><MapPin size={12} /> Open GPS</a>
    : <span title="No GPS link – add it in Trucks Master" className="inline-flex cursor-not-allowed items-center gap-1 rounded bg-slate-200 px-2 py-1 text-xs font-black uppercase text-slate-500"><MapPin size={12} /> GPS</span>;
}

export function TruckStatusReport() {
  const truckLabel = useTruckLabel();
  const [trucks, , , trucksApi] = useData<Truck>("trucks", []);
  // Owner, 28-Dec-2026: Current Location / Fuel typed in the table (Admin); saved on the truck.
  // Owner, 30-Dec-2026: Current Location / Fuel come only from the Vivi Track API (not typed); "Refresh GPS" runs it now.
  const [gpsStatus, setGpsStatus] = useState<any>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const gpsHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
  useEffect(() => { fetch("/api/vivi-track/status", { headers: gpsHeaders() }).then((r) => r.json()).then(setGpsStatus).catch(() => {}); }, []);
  const refreshGps = async () => {
    setGpsBusy(true);
    try { const r = await fetch("/api/vivi-track/refresh", { method: "POST", headers: gpsHeaders() }); setGpsStatus(await r.json()); window.dispatchEvent(new CustomEvent("sync-data-trucks")); }
    catch (e) { setGpsStatus({ ok: false, error: (e as Error).message }); } finally { setGpsBusy(false); }
  };
  const ago = (iso?: string) => { const t = iso ? Date.parse(iso) : NaN; if (!Number.isFinite(t)) return ""; const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const stale = (iso?: string) => { const t = iso ? Date.parse(iso) : NaN; return !Number.isFinite(t) || Date.now() - t > 60 * 60 * 1000; };
  const saveTruckField = async (truck: any, key: "currentLocation" | "fuel", value: string) => {
    if (String(truck[key] || "") === value) return;
    try { await trucksApi.saveItem({ ...truck, [key]: value } as any); } catch (e) { alert((e as Error).message || "Could not save"); }
  };
  const [loadingSlips] = useData<LoadingSlip>("loading_slips", []);
  const [dispatchPlans] = useData<DispatchPlan>("dispatch_plans", []);
  const [orders] = useData<Order>("orders", []);
  const [companies] = useData<Company>("companies", []);
  const [searchTerm, setSearchTerm] = useState("");
  const [vehicleNoFilter, setVehicleNoFilter] = useState("");
  const docAlarms = useVehicleDocAlarms();
  const alarmFor = (truckNo: unknown) => docAlarms.get(vehicleKey(truckNo));
  const [partyFilter, setPartyFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [statusLogs] = useData<TruckStatusLog>("truck-status-logs", [], { cacheToLocalStorage: false });
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);


  
  const activeSlipsByTruck = useMemo(() => {
    const map = new Map<string, LoadingSlip>();
    [...loadingSlips]
      .filter((slip) => slip.status !== "Cancelled" && String(slip.truckId || "").trim())
      .sort((a, b) => getSortTime(b.updateTimestamp || b.date) - getSortTime(a.updateTimestamp || a.date))
      .forEach((slip) => {
        if (!map.has(slip.truckId)) map.set(slip.truckId, slip);
      });
    return map;
  }, [loadingSlips]);

  const latestPartyByTruckId = useMemo(() => {
    const map = new Map<string, string>();
    statusLogs.forEach((log) => {
      const truckId = String(log.truckId || "").trim();
      const partyName = String(log.partyName || "").trim();
      if (truckId && partyName && !map.has(truckId)) map.set(truckId, partyName);
    });
    return map;
  }, [statusLogs]);

  const baseRows = useMemo(() => {
    const planById = new Map(dispatchPlans.map((plan) => [plan.id, plan]));
    const orderById = new Map(orders.map((order) => [order.id, order]));
    const companyById = new Map(companies.map((company) => [company.id, company]));

    return trucks.filter(isInternalTruck).map((truck) => {
      const slip = activeSlipsByTruck.get(truck.id);
      const partyNames = new Set<string>();

      if (slip?.companyName) partyNames.add(slip.companyName);
      if (slip?.companyId) {
        const company = companyById.get(slip.companyId);
        if (company?.name) partyNames.add(company.name);
      }

      (slip?.lines || []).forEach((line) => {
        if (line.companyName) partyNames.add(line.companyName);
        if (line.companyId) {
          const company = companyById.get(line.companyId);
          if (company?.name) partyNames.add(company.name);
        }
        const plan = planById.get(line.dispatchPlanId);
        const order = plan ? orderById.get(plan.orderId) : undefined;
        const company = order ? companyById.get(order.companyId) : undefined;
        if (company?.name) partyNames.add(company.name);
      });

      const liveStatus = normalizeTruckStatus(truck.liveStatus) || "EMPTY";
      const latestLogParty = latestPartyByTruckId.get(truck.id) || "";
      return {
        truck,
        liveStatus,
        party: latestLogParty || Array.from(partyNames).filter(Boolean).join(", ") || "-",
      };
    }).sort((a, b) => {
      const statusA = a.liveStatus.localeCompare(b.liveStatus);
      return statusA || a.truck.truckNo.localeCompare(b.truck.truckNo, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [activeSlipsByTruck, companies, dispatchPlans, latestPartyByTruckId, loadingSlips, orders, trucks]);


  const vehicleNoOptions = useMemo(
    () => [
      ...Array.from(new Set(baseRows.map((row) => String(row.truck.truckNo || "").trim()).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
        .map((truckNo) => ({ value: truckNo, label: truckLabel(truckNo), searchText: truckLabel(truckNo) })),
    ],
    [baseRows]
  );

  const partyOptions = useMemo(
    () => [
      ...Array.from(new Set(baseRows.map((row) => String(row.party || "").trim()).filter((party) => party && party !== "-")))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .map((party) => ({ value: party, label: party, searchText: party })),
    ],
    [baseRows]
  );

  const filteredRows = useMemo(() => {
    return baseRows.filter((row) => {
      if (vehicleNoFilter && row.truck.truckNo !== vehicleNoFilter) return false;
      if (partyFilter && row.party !== partyFilter) return false;
      if (statusFilter && row.liveStatus !== statusFilter) return false;
      return true;
    });
  }, [baseRows, partyFilter, statusFilter, vehicleNoFilter]);

  // Table search: only the columns the table shows (Duration ticks with `now`).
  const rows = useTableSearch(filteredRows, searchTerm, (row) => [
    row.truck.truckNo,
    row.liveStatus,
    formatTruckDateTime(row.truck.statusUpdatedAt),
    row.party,
    formatTruckDuration(row.truck.statusUpdatedAt, now),
    row.truck.driverName,
    row.truck.mobileNo,
  ], [now]);

  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(rows, (row, key) => {
    switch (key) {
      case "truckNo": return row.truck.truckNo;
      case "liveStatus": return row.liveStatus;
      case "statusUpdatedAt": return row.truck.statusUpdatedAt || "";
      case "party": return row.party;
      case "duration": {
        const time = row.truck.statusUpdatedAt ? new Date(row.truck.statusUpdatedAt).getTime() : NaN;
        return Number.isFinite(time) ? now - time : null;
      }
      case "driverName": return row.truck.driverName || "";
      case "mobileNo": return row.truck.mobileNo || "";
      case "currentLocation": return (row.truck as any).currentLocation || "";
      case "fuel": return (row.truck as any).fuel || "";
      default: return "";
    }
  }, [now]);

  const [copiedWhich, setCopiedWhich] = useState("");
  const handleCopyDriverFormLink = async (which: "driver" | "security" = "driver") => {
    const url = `${window.location.origin}/#/${which === "security" ? "security-vehicle" : "driver-status"}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyFeedback(true);
      setCopiedWhich(which);
      window.setTimeout(() => setCopyFeedback(false), 2000);
    } catch (error) {
      console.error("Failed to copy driver form link:", error);
    }
  };

  // Owner, 15-Dec-2026: PDF of the list as shown (filters, search and sort applied).
  // Owner, 22-Dec-2026: status tiles on top and the same colours as the screen.
  const downloadPdf = () => {
    const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const TILE: Record<string, [string, string]> = {
      "EMPTY": ["#84cc16", "#000000"], "LOADING": ["#fde047", "#000000"], "IN-TRANSIT": ["#6d28d9", "#ffffff"], "REPORTED TO PARTY": ["#67e8f9", "#000000"], "UNLOADING": ["#000000", "#ffffff"],
      "RETURNING": ["#15803d", "#ffffff"], "BILL PENDING": ["#dc2626", "#ffffff"], "NOT UNLOADED": ["#67e8f9", "#dc2626"], "REJECTED": ["#dc2626", "#ffffff"], "BREAKDOWN": ["#ea580c", "#ffffff"],
    };
    const doc = new jsPDF("l", "mm", "a4");
    const stamp = new Date();
    doc.setFont("helvetica", "bold"); doc.setFontSize(14);
    doc.text("TRUCK STATUS", 14, 13);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    doc.text(`As on ${stamp.toLocaleString("en-IN")}  ·  ${sortedRows.length} truck(s)`, 14, 18);
    const tw = 268 / 5, thh = 12;
    TRUCK_LIVE_STATUSES.forEach((st, i) => {
      const x = 14 + (i % 5) * tw, y = 22 + Math.floor(i / 5) * (thh + 2);
      const [bg, fg] = TILE[st] || ["#e2e8f0", "#000000"];
      doc.setFillColor(...hex(bg)); doc.setDrawColor(0); doc.rect(x, y, tw - 2, thh, "FD");
      doc.setTextColor(...hex(fg)); doc.setFont("helvetica", "bold");
      doc.setFontSize(7); doc.text(st, x + (tw - 2) / 2, y + 4.5, { align: "center" });
      doc.setFontSize(12); doc.text(String(counts.get(st) || 0), x + (tw - 2) / 2, y + 10, { align: "center" });
    });
    doc.setTextColor(0);
    const statuses: string[] = sortedRows.map((r: any) => String(r.liveStatus || "").toUpperCase());
    autoTable(doc, {
      startY: 22 + 2 * (thh + 2) + 2,
      head: [["Sl", "Vehicle No.", "Live Status", "Date & Time", "Party", "Duration", "Driver Name", "Driver Number", "Alarm"]],
      body: sortedRows.map(({ truck, liveStatus, party }: any, i: number) => [
        String(i + 1), truckLabel(truck.truckNo, truck.id), liveStatus, formatTruckDateTime(truck.statusUpdatedAt) || "-", party || "-",
        formatTruckDuration(truck.statusUpdatedAt, now) || "-", truck.driverName || "-", truck.mobileNo || "-", alarmFor(truck.truckNo) || (alarmFor(truck.truckNo) === "" ? "OK" : "-"),
      ]),
      theme: "grid",
      styles: { fontSize: 8, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.15, textColor: 0 },
      headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 10 }, 1: { fontStyle: "bold" }, 2: { fontStyle: "bold", halign: "center" } },
      didParseCell: (d) => {
        if (d.section !== "body") return;
        const st = statuses[d.row.index];
        if (d.column.index === 2 && TILE[st]) { d.cell.styles.fillColor = hex(TILE[st][0]); d.cell.styles.textColor = hex(TILE[st][1]); return; }
        const tint = truckRowColor(st);
        if (tint) d.cell.styles.fillColor = hex(tint);
      },
    });
    doc.save(`Truck_Status_${stamp.toISOString().slice(0, 10)}.pdf`);
  };

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    TRUCK_LIVE_STATUSES.forEach((status) => map.set(status, 0));
    trucks.filter(isInternalTruck).forEach((truck) => {
      const status = normalizeTruckStatus(truck.liveStatus) || "EMPTY";
      map.set(status, (map.get(status) || 0) + 1);
    });
    return map;
  }, [trucks]);

  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase";
  const TD = "border border-black px-2 py-2 text-xs text-black";
  const statusOptions = TRUCK_LIVE_STATUSES.map((value) => ({ value, label: value }));
  const hasFilters = Boolean(searchTerm.trim() || vehicleNoFilter || partyFilter || statusFilter);
  const clearFilters = () => { setSearchTerm(""); setVehicleNoFilter(""); setPartyFilter(""); setStatusFilter(""); };
  const badge = (status: string) => (
    <span className={`${TRUCK_STATUS_STYLES[status as keyof typeof TRUCK_STATUS_STYLES]?.badge || ""} inline-flex justify-center whitespace-nowrap border px-2 py-0.5 text-[10px] font-black uppercase`}>{status}</span>
  );

  // Owner, 30-Dec-2026: Excel = the table content as shown (filters / sort applied).
  const excelRows = sortedRows.map(({ truck, liveStatus, party }: any) => {
    const t: any = truck;
    return {
      "Vehicle No.": truckLabel(t.truckNo, t.id),
      "Live Status": liveStatus,
      "Date & Time": formatTruckDateTime(t.statusUpdatedAt) || "",
      "Party": party || "",
      "Duration": formatTruckDuration(t.statusUpdatedAt, now) || "",
      "Driver Name": t.driverName || "",
      "Driver Number": t.mobileNo || "",
      "GPS Link": t.gpsLink || "",
      "Current Location": t.gpsTime ? (t.currentLocation || "") : "",
      "Speed": t.gpsTime ? (Number(t.gpsSpeed) > 0 ? `Running ${Math.round(Number(t.gpsSpeed))} km/h` : "Stopped") : "",
      "Fuel": t.fuelTime ? (t.fuel || "") : "",
      "Last Sync": t.gpsSyncedAt ? formatTruckDateTime(t.gpsSyncedAt) : "",
      "Alarm": alarmFor(t.truckNo) || (alarmFor(t.truckNo) === "" ? "OK" : ""),
    };
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Truck Status</h2>
        <div className="ml-auto flex items-center gap-2">
        <button type="button" data-header-action="true" disabled={gpsBusy} onClick={() => void refreshGps()} title="Refresh GPS" className="inline-flex items-center justify-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50 disabled:opacity-50">{gpsBusy ? "Refreshing…" : "Refresh GPS"}</button>
        <ExcelExport data={excelRows} fileName={`Truck_Status_${new Date().toISOString().slice(0, 10)}`} sheetName="Truck Status" />
        <button type="button" data-header-action="true" onClick={downloadPdf} title="Download PDF" className="inline-flex items-center justify-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50">
          <Download size={14} /> PDF
        </button>
        </div>
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className={LABEL}>Vehicle No.</span><Select id="truck-status-vehicle-filter" compact options={vehicleNoOptions} value={vehicleNoFilter} onChange={setVehicleNoFilter} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Status</span><Select compact options={statusOptions} value={statusFilter} onChange={setStatusFilter} placeholder="All" /></div>
          <div className="col-span-2 min-w-0 md:col-span-1"><span className={LABEL}>Party</span><Select id="truck-status-party-filter" compact options={partyOptions} value={partyFilter} onChange={setPartyFilter} placeholder="All" /></div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      {/* Status counts: tap one to show only those trucks. */}
      <div className="grid grid-cols-3 gap-2 md:grid-cols-5 xl:grid-cols-10">
        {TRUCK_LIVE_STATUSES.map((status) => {
          const style = TRUCK_STATUS_STYLES[status];
          const active = statusFilter === status;
          return (
            <button
              type="button"
              key={status}
              onClick={() => setStatusFilter(active ? "" : status)}
              aria-pressed={active}
              className={`${style.tile} min-h-[52px] border-2 px-2 py-1.5 text-center ${active ? "border-indigo-700 ring-2 ring-indigo-600" : "border-black"}`}
            >
              <div className="text-[10px] font-black uppercase leading-tight">{style.label}</div>
              <div className="text-lg font-black">{counts.get(status) || 0}</div>
            </button>
          );
        })}
      </div>

      {/* Phones: one card per truck. */}
      <div className="space-y-2 md:hidden">
        {sortedRows.length === 0 ? (
          <div className="rounded border border-black bg-white p-6 text-center text-sm font-bold text-slate-500">No trucks found.</div>
        ) : sortedRows.map(({ truck, liveStatus, party }) => {
          const duration = formatTruckDuration(truck.statusUpdatedAt, now);
          const longDuration = duration !== "-" && Number(duration.split(":")[0]) >= 24;
          return (
            <div key={truck.id} className="rounded-lg border-2 border-black bg-white p-3 text-black">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-black uppercase text-blue-800">{truckLabel(truck.truckNo, truck.id)}</span>
                <span className="flex items-center gap-2">{gpsButton(truck.gpsLink)}{badge(liveStatus)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
                <span>{formatTruckDateTime(truck.statusUpdatedAt)}</span>
                {alarmFor(truck.truckNo) ? <span className="rounded bg-red-600 px-1.5 py-0.5 font-black text-white">{alarmFor(truck.truckNo)}</span> : null}
                <span className={`rounded px-1.5 py-0.5 font-black ${longDuration ? "bg-red-600 text-white" : "bg-slate-100 text-black"}`}>{duration}</span>
              </div>
              {party && party !== "-" ? <div className="mt-1 break-words text-xs font-bold uppercase">{party}</div> : null}
              {truck.driverName || truck.mobileNo ? (
                <div className="mt-1 text-[11px] font-semibold text-slate-700">
                  Driver <span className="font-bold uppercase text-black">{truck.driverName || "-"}</span>
                  {truck.mobileNo ? <> · <a href={`tel:${truck.mobileNo}`} className="font-bold text-indigo-700 underline">{truck.mobileNo}</a></> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="hidden overflow-hidden rounded border border-black bg-white md:block">
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse">
            <thead className="sticky top-0 z-30 bg-slate-100">
              <tr>
                <th className={TH}><SortHeader label={"Vehicle No."} sortKey="truckNo" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}><SortHeader label={"Live Status"} sortKey="liveStatus" sort={sort} onToggle={toggleSort} align="center" /></th>
                <th className={TH}><SortHeader label={"Date & Time"} sortKey="statusUpdatedAt" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}><SortHeader label={"Party"} sortKey="party" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}><SortHeader label={"Duration"} sortKey="duration" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className={TH}><SortHeader label={"Driver Name"} sortKey="driverName" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}><SortHeader label={"Driver Number"} sortKey="mobileNo" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}>GPS</th>
                <th className={TH}><SortHeader label={"Current Location"} sortKey="currentLocation" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}>Speed</th>
                <th className={TH}><SortHeader label={"Fuel"} sortKey="fuel" sort={sort} onToggle={toggleSort} /></th>
                <th className={TH}>Last Sync</th>
                <th className={TH}>Alarm</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No trucks found.</td>
                </tr>
              ) : sortedRows.map(({ truck, liveStatus, party }) => {
                const duration = formatTruckDuration(truck.statusUpdatedAt, now);
                const longDuration = duration !== "-" && Number(duration.split(":")[0]) >= 24;
                return (
                  <tr key={truck.id} style={{ background: truckRowColor(truck.liveStatus) || undefined }}>
                    <td className={`${TD} whitespace-nowrap font-black uppercase text-blue-800`}>{truckLabel(truck.truckNo, truck.id)}</td>
                    <td className={`${TD} text-center`}>{badge(liveStatus)}</td>
                    <td className={`${TD} whitespace-nowrap font-semibold`}>{formatTruckDateTime(truck.statusUpdatedAt)}</td>
                    <td className={`${TD} uppercase`}>{party}</td>
                    <td className={`${TD} whitespace-nowrap text-right font-black ${longDuration ? "bg-red-600 text-white" : ""}`}>{duration}</td>
                    <td className={`${TD} uppercase`}>{truck.driverName || "-"}</td>
                    <td className={`${TD} whitespace-nowrap`}>{truck.mobileNo || "-"}</td>
                    <td className={`${TD} whitespace-nowrap text-center`}>{gpsButton(truck.gpsLink)}</td>
                    <td className={`${TD} min-w-[200px]`}>{(truck as any).gpsTime ? (
                      <div className={stale((truck as any).gpsTime) ? "opacity-60" : ""}>
                        <div className="flex items-start gap-1 text-xs font-semibold">{(truck as any).gpsLat ? <a href={`https://www.google.com/maps?q=${(truck as any).gpsLat},${(truck as any).gpsLng}`} target="_blank" rel="noopener noreferrer" title="Open in Google Maps" onClick={(e) => e.stopPropagation()}>📍</a> : null}<span>{(truck as any).currentLocation || "-"}</span></div>
                      </div>
                    ) : <span className="text-[11px] text-slate-400">No GPS data</span>}</td>
                    <td className={`${TD} whitespace-nowrap text-center`}>{(truck as any).gpsTime ? (
                      Number((truck as any).gpsSpeed) > 0
                        ? <span className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-black text-white">Running · {Math.round(Number((truck as any).gpsSpeed))} km/h</span>
                        : <span className="rounded bg-red-600 px-2 py-1 text-[11px] font-black text-white">Stopped</span>
                    ) : <span className="text-[11px] text-slate-400">-</span>}</td>
                    <td className={`${TD} min-w-[90px] text-center`}>{(truck as any).fuelTime ? (
                      <div className={stale((truck as any).fuelTime) ? "opacity-60" : ""}><div className={`text-xs font-black ${parseFloat(String((truck as any).fuel || "")) < 50 ? "text-red-700" : ""}`}>{(truck as any).fuel || "-"}</div></div>
                    ) : <span className="text-[11px] text-slate-400">-</span>}</td>
                    <td className={`${TD} whitespace-nowrap text-center text-[11px] font-semibold`}>{(truck as any).gpsSyncedAt ? ago((truck as any).gpsSyncedAt) : "-"}</td>
                    <td className={`${TD} text-center text-xs font-black ${alarmFor(truck.truckNo) ? "bg-red-600 text-white" : alarmFor(truck.truckNo) === "" ? "bg-emerald-600 text-white" : ""}`}>{alarmFor(truck.truckNo) ?? "-"}{alarmFor(truck.truckNo) === "" ? "OK" : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
