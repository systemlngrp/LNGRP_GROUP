import { useEffect, useMemo, useState } from "react";
import { CheckCircle, ChevronDown, RotateCcw, Truck as TruckIcon } from "lucide-react";
import type { Truck } from "../types";
import { Spinner } from "../components/Spinner";

type SearchableOption = {
  value: string;
  label: string;
};

type SearchableDropdownProps = {
  label: string;
  value: string;
  placeholder: string;
  options: SearchableOption[];
  onChange: (value: string) => void;
};

function isAuthVehicleListError(message: string) {
  return /unauthorized|forbidden/i.test(message);
}

function normalizeText(value: string) {
  return value.trim().toLowerCase();
}

function SearchableDropdown({ label, value, placeholder, options, onChange }: SearchableDropdownProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const query = normalizeText(searchQuery);
  const filteredOptions = useMemo(
    () => options.filter((option) => normalizeText(option.label).includes(query)).slice(0, 80),
    [options, query]
  );

  return (
    <div className="relative block space-y-2">
      {label ? <span className="text-xs font-black uppercase text-slate-600">{label}</span> : null}
      <div className="relative">
        <input
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setSearchQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setSearchQuery("");
            setOpen(true);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          className="w-full rounded border-2 border-black bg-white px-4 py-4 pr-11 text-base font-black uppercase focus:outline-none focus:ring-2 focus:ring-indigo-600"
          placeholder={placeholder}
          autoComplete="off"
        />
        <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-700" />
      </div>
      {open ? (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded border-2 border-black bg-white shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
          {filteredOptions.length > 0 ? filteredOptions.map((option) => (
            <button
              key={`${label}-${option.value}`}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(option.value);
                setSearchQuery("");
                setOpen(false);
              }}
              className="block w-full border-b border-slate-200 px-4 py-3 text-left text-sm font-black uppercase text-black hover:bg-indigo-50 focus:bg-indigo-50 focus:outline-none"
            >
              <span className="block truncate">{option.label}</span>
            </button>
          )) : (
            <div className="px-4 py-3 text-sm font-bold uppercase text-slate-500">No results found</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

const DRIVER_STATUS_OPTIONS = [
  { value: "Reported", label: "Reported" },
  { value: "UNLOADING", label: "UNLOADING" },
  { value: "Released", label: "Released" },
];

// Owner, 15-Dec-2026: the same form for the gate security (no login): Vehicle IN / OUT.
const SECURITY_STATUS_OPTIONS = [
  { value: "VEHICLE IN", label: "Vehicle IN (entered factory)" },
  { value: "VEHICLE OUT", label: "Vehicle OUT (left factory)" },
];

export function PublicDriverStatus({ mode = "driver" }: { mode?: "driver" | "security" } = {}) {
  const isSecurity = mode === "security";
  const statusOptions = isSecurity ? SECURITY_STATUS_OPTIONS : DRIVER_STATUS_OPTIONS;
  const storeKey = isSecurity ? "lngrp-security-form" : "lngrp-driver-form";
  const [lastSaved, setLastSaved] = useState("");
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [truckId, setTruckId] = useState("");
  const [driverName, setDriverName] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  // Owner, 22-Dec-2026: security assigns the driver when the vehicle goes OUT (trip start).
  const [drivers, setDrivers] = useState<Array<{ id: string; name: string }>>([]);
  const [tripDriver, setTripDriver] = useState("");
  const [runningWarn, setRunningWarn] = useState("");
  const needDriver = isSecurity && status === "VEHICLE OUT";
  const [inResult, setInResult] = useState<"" | "EMPTY" | "REJECTED">("");
  const [party, setParty] = useState("");
  const [parties, setParties] = useState<string[]>([]);
  const isIn = isSecurity && status === "VEHICLE IN";
  useEffect(() => { if (isSecurity) void fetch("/api/public/parties", { headers: secAuth() }).then((r) => (r.ok ? r.json() : [])).then((d) => setParties(Array.isArray(d) ? d : [])).catch(() => undefined); }, [isSecurity]);
  const tripDriverId = drivers.find((d) => normalizeText(d.name) === normalizeText(tripDriver))?.id || "";
  // Guard / driver name comes from the signed-in user.
  useEffect(() => {
    const t = window.localStorage.getItem("authToken") || "";
    if (!t) return;
    void fetch("/api/auth/me", { headers: { Authorization: `Bearer ${t}` } }).then((r) => (r.ok ? r.json() : null)).then((u) => { const n = String(u?.name || u?.userId || "").trim(); if (n) setDriverName(n); }).catch(() => undefined);
  }, []);
  const secAuth = (): Record<string, string> => { const t = window.localStorage.getItem("authToken") || ""; return t ? { Authorization: `Bearer ${t}` } : {}; };
  useEffect(() => { if (isSecurity) void fetch("/api/public/drivers", { headers: secAuth() }).then((r) => (r.ok ? r.json() : [])).then((d) => setDrivers(Array.isArray(d) ? d : [])).catch(() => undefined); }, [isSecurity]);

  const driverOptions = useMemo<SearchableOption[]>(() => {
    const names = new Map<string, string>();
    trucks.forEach((truck) => {
      const name = String(truck.driverName || "").trim();
      if (name && !names.has(normalizeText(name))) names.set(normalizeText(name), name);
    });
    return Array.from(names.values())
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .map((name) => ({ value: name, label: name }));
  }, [trucks]);

  useEffect(() => {
    let mounted = true;
    const fetchTrucks = async () => {
      try {
        setLoading(true);
        const response = await fetch("/api/public/trucks");
        const data = await response.json().catch(() => []);
        if (!response.ok) throw new Error(data.error || "Unable to load vehicles.");
        if (mounted) setTrucks(Array.isArray(data) ? data : []);
      } catch (err) {
        if (mounted) {
          const message = (err as Error).message || "Unable to load vehicles.";
          setError(isAuthVehicleListError(message) ? "" : message);
          setTrucks([]);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void fetchTrucks();
    return () => { mounted = false; };
  }, []);

  const handleTruckChange = (value: string) => {
    setTruckId(value);
    const truck = trucks.find((row) => row.id === value);
    if (isSecurity) setTripDriver(String(truck?.driverName || "").trim());
  };

  const handleSubmit = async (force = false) => {
    if (needDriver && !tripDriverId) { setError("Select the driver from the list."); return; }
    if (isIn && !inResult) { setError("Select Empty or Rejected."); return; }
    if (isIn && inResult === "REJECTED" && !parties.includes(party)) { setError("Select the party from the list."); return; }
    if (!truckId || !driverName || !status) {
      setError(isSecurity ? "Select vehicle, guard name and In / Out." : "Select vehicle, driver name and status.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/public/truck-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...secAuth() },
        body: JSON.stringify(isSecurity ? { truckId, guardName: driverName, status, source: "security", driverUserId: needDriver ? tripDriverId : undefined, inResult: isIn ? inResult : undefined, partyName: isIn && inResult === "REJECTED" ? party : undefined, force } : { truckId, driverName, status }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && data.running) { setRunningWarn(data.error || "Trip already running."); return; }
      if (!response.ok) throw new Error(data.error || "Unable to update status.");
      setRunningWarn("");
      setLastSaved(statusOptions.find((o) => o.value === status)?.label || status);
      setMessage("Vehicle status updated successfully.");
      setStatus("");
    } catch (err) {
      setError((err as Error).message || "Unable to update status.");
    } finally {
      setSaving(false);
    }
  };

  // Owner, 15-Dec-2026: Google-Form style, no login. Remembers this phone's last vehicle and driver.
  const vehicleOptions = useMemo<SearchableOption[]>(() => trucks.map((t) => ({ value: t.truckNo, label: (t as any).categoryName ? `${t.truckNo} - ${(t as any).categoryName}` : t.truckNo })), [trucks]);
  const [vehicleText, setVehicleText] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!trucks.length) return;
    try {
      const last = JSON.parse(window.localStorage.getItem(storeKey) || "{}");
      const t = trucks.find((row) => row.id === last.truckId);
      if (t && !truckId) { setTruckId(t.id); setVehicleText(t.truckNo);  }
    } catch { /* no saved values */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trucks]);
  // Driver: start with the truck security last assigned to this driver.
  useEffect(() => {
    if (isSecurity || !trucks.length) return;
    const t = window.localStorage.getItem("authToken") || "";
    if (!t) return;
    void fetch("/api/driver/last-truck", { headers: { Authorization: `Bearer ${t}` } }).then((r) => (r.ok ? r.json() : null)).then((a) => {
      const hit = a && trucks.find((row) => row.id === a.truckId || normalizeText(row.truckNo) === normalizeText(String(a.truckNo || "")));
      if (hit) { setTruckId(hit.id); setVehicleText(hit.truckNo); }
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trucks, isSecurity]);
  const pickVehicle = (text: string) => {
    setVehicleText(text);
    const t = trucks.find((row) => normalizeText(row.truckNo) === normalizeText(text));
    if (t) handleTruckChange(t.id); else setTruckId("");
  };
  const submit = async () => {
    await handleSubmit();
  };
  useEffect(() => {
    if (message) {
      try { window.localStorage.setItem(storeKey, JSON.stringify({ truckId, driverName })); } catch { /* ignore */ }
      setDone(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);

  // Owner, 15-Dec-2026: standard app form look (same as Vehicle Live Update), no login.
  const LABEL = "text-xs font-black uppercase text-slate-600";
  const INPUT = "w-full rounded border-2 border-black bg-white px-4 py-4 text-base font-black uppercase focus:outline-none focus:ring-2 focus:ring-indigo-600";
  const title = isSecurity ? "Security Vehicle In / Out" : "Driver Status Update";

  return (
    <div className="min-h-screen bg-slate-100 px-3 py-6 text-black sm:px-6">
      <div className="mx-auto w-full max-w-md overflow-visible rounded border-2 border-black bg-white sm:shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
        <div className="rounded-t-sm border-b-2 border-black bg-indigo-700 px-4 py-4 text-white">
          <h1 className="flex items-center justify-center gap-2 text-center text-xl font-black uppercase leading-tight sm:text-2xl"><TruckIcon size={24} /> {title}</h1>
        </div>

        {loading ? (
          <div className="flex justify-center py-12"><Spinner /></div>
        ) : done ? (
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-2 rounded border border-emerald-700 bg-emerald-50 px-3 py-3 text-sm font-black uppercase text-emerald-700"><CheckCircle size={20} /> Saved</div>
            <div className="space-y-1 text-sm font-bold uppercase">
              <div>Vehicle: {vehicleText}</div>
              <div>{isSecurity ? "In / Out" : "Status"}: {lastSaved}</div>
              <div>{isSecurity ? "Guard" : "Driver"}: {driverName}</div>
              {isSecurity && tripDriver && lastSaved.toUpperCase().includes("OUT") ? <div>Trip driver: {tripDriver}</div> : null}
              {isSecurity && inResult && lastSaved.toUpperCase().includes(" IN") ? <div>Vehicle: {inResult}{inResult === "REJECTED" ? ` – ${party}` : " – PLANT"}</div> : null}
            </div>
            <button type="button" onClick={() => { setDone(false); setMessage(""); setStatus(""); }} className="w-full rounded border-2 border-black bg-indigo-700 px-4 py-3 text-base font-black uppercase text-white hover:bg-indigo-800">New Entry</button>
          </div>
        ) : (
          <div className="space-y-4 p-4 sm:space-y-5 sm:p-5">
            {error ? <div className="rounded border border-red-700 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</div> : null}
            {!error && trucks.length === 0 ? <div className="rounded border border-amber-700 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">No internal vehicles found in Truck Master.</div> : null}

            <div className="block space-y-2">
              <span className={LABEL}>Vehicle No. *</span>
              <SearchableDropdown label="" value={vehicleText} placeholder="Choose vehicle / type to search" options={vehicleOptions} onChange={pickVehicle} />
              {vehicleText && !truckId ? <div className="text-xs font-bold text-red-600">Pick a vehicle from the list.</div> : null}
              {isSecurity && truckId ? <div className="rounded border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm font-bold uppercase text-indigo-900">Assigned driver: {String(trucks.find((t) => t.id === truckId)?.driverName || "").trim() || "None"}</div> : null}
            </div>

            <div className="block space-y-2">
              <span className={LABEL}>{isSecurity ? "Guard Name *" : "Driver Name *"}</span>
              {isSecurity
                ? <input value={driverName} readOnly placeholder="Loading your name…" className={`${INPUT} bg-slate-100`} />
                : <input value={driverName} readOnly placeholder="Loading your name…" className={`${INPUT} bg-slate-100`} />}
            </div>

            <label className="block space-y-2">
              <span className={LABEL}>{isSecurity ? "In / Out *" : "Status *"}</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={INPUT}>
                <option value="">{isSecurity ? "Select In / Out" : "Select status"}</option>
                {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>

            {isIn && (
              <div className="block space-y-2">
                <span className={LABEL}>Vehicle is *</span>
                <div className="grid grid-cols-2 gap-2">
                  {(["EMPTY", "REJECTED"] as const).map((v) => <button key={v} type="button" onClick={() => setInResult(v)} className={`rounded border-2 border-black px-3 py-3 text-base font-black uppercase ${inResult === v ? (v === "EMPTY" ? "bg-lime-500 text-black" : "bg-red-600 text-white") : "bg-white"}`}>{v === "EMPTY" ? "Empty" : "Rejected"}</button>)}
                </div>
              </div>
            )}
            {isIn && inResult === "REJECTED" && (
              <div className="block space-y-2">
                <span className={LABEL}>Party (rejected by) *</span>
                <SearchableDropdown label="" value={party} placeholder="Type to search party" options={parties.map((p) => ({ value: p, label: p }))} onChange={setParty} />
                {party && !parties.includes(party) ? <div className="text-xs font-bold text-red-600">Pick a party from the list.</div> : null}
              </div>
            )}
            {needDriver && (
              <div className="block space-y-2">
                <span className={LABEL}>Driver for this trip *</span>
                <SearchableDropdown label="" value={tripDriver} placeholder="Type to search driver" options={drivers.map((d) => ({ value: d.name, label: d.name }))} onChange={(v) => { setTripDriver(v); setRunningWarn(""); }} />
                {tripDriver && !tripDriverId ? <div className="text-xs font-bold text-red-600">Pick a driver from the list.</div> : null}
              </div>
            )}
            {runningWarn ? (
              <div className="space-y-2 rounded border border-amber-600 bg-amber-50 p-3 text-sm font-bold text-amber-900">
                <div>{runningWarn}</div>
                <button type="button" onClick={() => void handleSubmit(true)} className="w-full rounded border-2 border-black bg-amber-500 px-3 py-2 font-black uppercase">Close old trip and assign</button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={saving || !truckId || !driverName || !status || (needDriver && !tripDriverId) || (isIn && (!inResult || (inResult === "REJECTED" && !parties.includes(party))))}
              className="flex w-full items-center justify-center gap-2 rounded border-2 border-black bg-indigo-700 px-4 py-4 text-lg font-black uppercase text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? <Spinner size={18} className="text-white" /> : null}
              Submit
            </button>
          </div>
        )}
      </div>
    </div>
  );
}