import React, { useEffect, useMemo, useState } from "react";
import { Building2, CheckCircle, Clock, Truck as TruckIcon, User } from "lucide-react";
import type { Truck, TruckLiveStatus } from "../types";
import { formatTruckDateTime, formatTruckDuration, normalizeTruckStatus, TRUCK_DRIVER_UPDATE_STATUSES, TRUCK_STATUS_STYLES, allowedStatusesFor } from "../lib/truckStatus";
import { Spinner } from "../components/Spinner";
import { useTrackPageLoading } from "../components/DataLoadingBoundary";
import { useAuth } from "../auth/AuthContext";
import { Select } from "../components/Select";

function getDriverSelectableStatus(value?: string | null): TruckLiveStatus | "" {
  const status = normalizeTruckStatus(value);
  return status && TRUCK_DRIVER_UPDATE_STATUSES.includes(status) ? status : "";
}

const PARTY_VISIBLE_STATUSES = new Set<TruckLiveStatus>(["LOADING", "IN-TRANSIT", "REPORTED TO PARTY", "UNLOADING"]);

export function TruckStatusUpdate() {
  const { user } = useAuth();
  const [truck, setTruck] = useState<Truck | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<TruckLiveStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(Date.now());
  // Drivers (users with designation "Driver") pick the truck they are running.
  const [truckId, setTruckId] = useState<string>(() => { try { return localStorage.getItem("driver-truck-id") || ""; } catch { return ""; } });
  const [trucks, setTrucks] = useState<Array<{ id: string; truckNo: string; liveStatus?: string }>>([]);
  const chooseTruck = (id: string) => { setTruckId(id); try { localStorage.setItem("driver-truck-id", id); } catch { /* ignore */ } };

  const authHeaders = useMemo(() => {
    const token = window.localStorage.getItem("authToken") || "";
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const fetchStatus = async (background = false) => {
    try {
      if (!background) setLoading(true);
      if (!truckId) { setTruck(null); return; }
      const response = await fetch(`/api/truck-driver/status?truckId=${encodeURIComponent(truckId)}`, { headers: authHeaders });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Unable to load truck status.");
      }
      const data = await response.json();
      const nextTruck = data.truck as Truck;
      setTruck(nextTruck);
      setSelectedStatus(getDriverSelectableStatus(nextTruck.liveStatus));
      setError("");
    } catch (err) {
      setError((err as Error).message || "Unable to load truck status.");
    } finally {
      if (!background) setLoading(false);
    }
  };

  useTrackPageLoading(loading, error || null, () => void fetchStatus());

  useEffect(() => {
    void fetch("/api/truck-driver/trucks", { headers: authHeaders }).then((r) => (r.ok ? r.json() : { trucks: [] })).then((d) => setTrucks(d.trucks || [])).catch(() => undefined);
  }, []);
  useEffect(() => {
    void fetchStatus();
    const refreshId = window.setInterval(() => void fetchStatus(true), 30000);
    const tickId = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(refreshId);
      window.clearInterval(tickId);
    };
  }, [truckId]);

  const handleSave = async () => {
    if (!selectedStatus) return;
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/truck-driver/status", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ liveStatus: selectedStatus, truckId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to update truck status.");
      setTruck(data.truck as Truck);
      setSelectedStatus(getDriverSelectableStatus(data.truck?.liveStatus));
      setMessage("Status updated live.");
    } catch (err) {
      setError((err as Error).message || "Unable to update truck status.");
    } finally {
      setSaving(false);
    }
  };

  const status = normalizeTruckStatus(truck?.liveStatus) || "EMPTY";
  const style = TRUCK_STATUS_STYLES[status];
  const partyName = String(truck?.partyName || "").trim();
  const showPartyName = PARTY_VISIBLE_STATUSES.has(status) && Boolean(partyName);

  if (loading) {
    return <div className="flex min-h-[50vh] items-center justify-center"><Spinner /></div>;
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 px-2 sm:px-0">
      <h2 className="border-b border-black pb-3 text-xl font-black uppercase text-black">Truck Status Update</h2>
      <div className="space-y-4 rounded border-2 border-black bg-white p-4">
        <label className="block">
          <span className="text-xs font-black uppercase text-slate-600">Truck</span>
          <div className="mt-1"><Select value={truckId} onChange={(v) => { chooseTruck(v); setMessage(""); }} options={trucks.map((t: any) => ({ value: t.id, label: t.categoryName ? `${t.truckNo} - ${t.categoryName}` : t.truckNo }))} placeholder="Type truck number" noOptionsMessage="No truck found" /></div>
        </label>
        <label className="block">
          <span className="text-xs font-black uppercase text-slate-600">Status</span>
          <select value={selectedStatus} onChange={(e) => { setSelectedStatus(e.target.value as TruckLiveStatus | ""); setMessage(""); }} disabled={!truckId} className="mt-1 w-full rounded border-2 border-black px-3 py-3 text-lg font-bold disabled:bg-slate-100">
            <option value="">-- Select status --</option>
            {allowedStatusesFor(user as any, TRUCK_DRIVER_UPDATE_STATUSES).map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => void handleSave()} disabled={!truckId || !selectedStatus || saving} className="w-full rounded border-2 border-black bg-blue-700 px-4 py-3 text-lg font-black uppercase text-white disabled:opacity-50">{saving ? "Saving..." : "Save"}</button>
        {message ? <div className="rounded border border-emerald-600 bg-emerald-50 p-3 font-bold text-emerald-800">{message}</div> : null}
        {error && truckId ? <div className="rounded border border-red-600 bg-red-50 p-3 font-bold text-red-700">{error}</div> : null}
      </div>
    </div>
  );
}

function Info({ label, value, icon, wide = false }: { label: string; value: string; icon: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`flex items-center gap-3 p-4 sm:p-5 ${wide ? "md:col-span-2" : ""}`}>
      <div className="flex h-10 w-10 items-center justify-center rounded border border-black bg-slate-100 text-indigo-700">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-black uppercase text-slate-500">{label}</div>
        <div className="break-words text-sm font-black uppercase leading-snug text-black">{value}</div>
      </div>
    </div>
  );
}
