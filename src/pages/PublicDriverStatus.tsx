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
          className="w-full border-0 border-b-2 border-slate-300 bg-transparent px-1 py-3 pr-10 text-base font-semibold uppercase focus:border-violet-700 focus:outline-none"
          placeholder={placeholder}
          autoComplete="off"
        />
        <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-700" />
      </div>
      {open ? (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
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
              className="block w-full border-b border-slate-100 px-4 py-3 text-left text-sm font-semibold uppercase text-black hover:bg-violet-50 focus:bg-violet-50 focus:outline-none"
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
    if (!isSecurity) setDriverName(truck?.driverName || "");
  };

  const handleSubmit = async () => {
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSecurity ? { truckId, guardName: driverName, status, source: "security" } : { truckId, driverName, status }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to update status.");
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
  const vehicleOptions = useMemo<SearchableOption[]>(() => trucks.map((t) => ({ value: t.truckNo, label: t.truckNo })), [trucks]);
  const [vehicleText, setVehicleText] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!trucks.length) return;
    try {
      const last = JSON.parse(window.localStorage.getItem(storeKey) || "{}");
      const t = trucks.find((row) => row.id === last.truckId);
      if (t && !truckId) { setTruckId(t.id); setVehicleText(t.truckNo); setDriverName(last.driverName || (isSecurity ? "" : t.driverName || "")); }
    } catch { /* no saved values */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trucks]);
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

  const card = "rounded-lg border border-slate-200 bg-white p-5 shadow-sm";
  const q = (n: number, text: string) => <div className="mb-3 text-base font-semibold text-slate-900">{n}. {text} <span className="text-red-600">*</span></div>;

  return (
    <div className="min-h-screen bg-violet-50 px-3 py-6 text-black sm:px-6">
      <div className="mx-auto w-full max-w-xl space-y-3">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="h-2.5 bg-violet-700" />
          <div className="p-5">
            <div className="flex items-center gap-3">
              <TruckIcon size={28} className="text-violet-700" />
              <h1 className="text-2xl font-bold text-slate-900">{isSecurity ? "LNGRP – Security Vehicle In / Out" : "LNGRP – Driver Status"}</h1>
            </div>
            <p className="mt-2 text-sm text-slate-600">{isSecurity ? "Gate security: record a vehicle coming in or going out. No login needed." : "Update your vehicle's status. No login needed."}</p>
            <p className="mt-2 text-xs text-red-600">* Required</p>
          </div>
        </div>

        {loading ? (
          <div className={`${card} flex justify-center py-12`}><Spinner /></div>
        ) : done ? (
          <div className={card}>
            <div className="flex items-center gap-2 text-lg font-semibold text-emerald-700"><CheckCircle size={22} /> Your response has been recorded.</div>
            <p className="mt-2 text-sm text-slate-700">{vehicleText} – {lastSaved} – {driverName}</p>
            <button type="button" onClick={() => { setDone(false); setMessage(""); setStatus(""); }} className="mt-4 text-sm font-semibold text-violet-700 underline">Submit another response</button>
          </div>
        ) : (
          <>
            {error ? <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div> : null}
            {!error && trucks.length === 0 ? <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">No internal vehicles found in Truck Master.</div> : null}

            <div className={card}>
              {q(1, "Vehicle No.")}
              <SearchableDropdown label="" value={vehicleText} placeholder="Type to search vehicle" options={vehicleOptions} onChange={pickVehicle} />
              {vehicleText && !truckId ? <div className="mt-2 text-xs font-semibold text-red-600">Pick a vehicle from the list.</div> : null}
            </div>

            <div className={card}>
              {q(2, isSecurity ? "Guard Name" : "Driver Name")}
              {isSecurity
                ? <input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="Your name" className="w-full border-0 border-b-2 border-slate-300 bg-transparent px-1 py-3 text-base font-semibold uppercase focus:border-violet-700 focus:outline-none" />
                : <SearchableDropdown label="" value={driverName} placeholder="Type to search or enter name" options={driverOptions} onChange={setDriverName} />}
            </div>

            <div className={card}>
              {q(3, isSecurity ? "In / Out" : "Status")}
              <div className="grid gap-2">
                {statusOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setStatus(option.value)}
                    className={`flex items-center gap-3 rounded-lg border px-4 py-4 text-left text-base font-semibold uppercase ${status === option.value ? "border-violet-700 bg-violet-50 text-violet-900" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}
                  >
                    <span className={`inline-block h-5 w-5 rounded-full border-2 ${status === option.value ? "border-violet-700 bg-violet-700 shadow-[inset_0_0_0_3px_white]" : "border-slate-400"}`} />
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => void submit()}
                disabled={saving || !truckId || !driverName || !status}
                className="flex items-center gap-2 rounded-md bg-violet-700 px-7 py-3 text-base font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <Spinner size={18} className="text-white" /> : null}
                Submit
              </button>
              <button
                type="button"
                onClick={() => { setTruckId(""); setVehicleText(""); setDriverName(""); setStatus(""); setError(""); setMessage(""); }}
                className="flex items-center gap-1 text-sm font-semibold text-violet-700 hover:underline"
              >
                <RotateCcw size={14} /> Clear form
              </button>
            </div>
            <p className="pt-2 text-center text-xs text-slate-500">LNGRP GROUP</p>
          </>
        )}
      </div>
    </div>
  );
}