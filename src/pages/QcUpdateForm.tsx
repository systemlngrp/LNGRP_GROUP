import { FormEvent, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, RotateCcw, Save } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { Select } from "../components/Select";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import type { QcBlockLocationMaster, QcFileNoMaster, QcUpdateRecord } from "../types";
import { fileNoOptions } from "../lib/qcFileNo";

const today = () => new Date().toISOString().slice(0, 10);
const initialForm = { npdId: "", erpNo: "", itemName: "", fileNo: "", indexNo: "", zoneNo: "", location: "", sampleNo: "", remarks: "", updatedBy: "", updateDate: today() };
const inputClass = "w-full rounded border border-black bg-white p-2 text-sm";
const lockedClass = "w-full rounded border border-black bg-slate-100 p-2 text-sm";
// Owner's rules (1-Dec-2026): Control Sample Zone Number is Z1 to Z15; Index No. runs per
// File No. and Control Sample Number per zone, each the next after the highest used.
const ZONES = Array.from({ length: 15 }, (_, index) => `Z${index + 1}`);
const toNumber = (value: unknown) => { const n = Number(String(value ?? "").trim()); return Number.isFinite(n) ? n : 0; };
const same = (a: unknown, b: unknown) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

export function QcUpdateForm() {
  const { user } = useAuth();
  const items = useNpdItemsWithoutStock();
  const [locations] = useData<QcBlockLocationMaster>("qc_block_location_masters", [], { firmScope: "all" });
  const [fileNos, setFileNos] = useData<QcFileNoMaster>("qc_file_no_masters", [], { firmScope: "all" });
  const [savedRecords] = useData<QcUpdateRecord>("qc_update_records", [], { firmScope: "all" });
  const displayName = useMemo(() => String(user?.name || user?.userId || user?.email || "").trim(), [user]);
  const [form, setForm] = useState(() => ({ ...initialForm, updatedBy: displayName }));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // The item's last saved QC update; its Index No. / Control Sample Number are kept as they are.
  const [loaded, setLoaded] = useState<QcUpdateRecord | null>(null);
  const [newFileNo, setNewFileNo] = useState<string | null>(null);
  // Latest saved record per item: the numbers in use now.
  const latestPerItem = useMemo(() => {
    const map = new Map<string, QcUpdateRecord>();
    for (const record of savedRecords) {
      const key = String(record.npdId || record.erpNo || record.id || "").trim().toLowerCase();
      const current = map.get(key);
      if (!current || String(record.updateTimestamp || record.updateDate || "") > String(current.updateTimestamp || current.updateDate || "")) map.set(key, record);
    }
    return [...map.values()];
  }, [savedRecords]);
  const nextIndexFor = (fileNo: string) => String(Math.max(0, ...latestPerItem.filter((r) => same(r.fileNo, fileNo) && String(r.npdId || "") !== form.npdId).map((r) => toNumber(r.indexNo))) + 1);
  const nextSampleFor = (zoneNo: string) => String(Math.max(0, ...latestPerItem.filter((r) => same(r.zoneNo, zoneNo) && String(r.npdId || "") !== form.npdId).map((r) => toNumber(r.sampleNo))) + 1);
  const pickFile = (fileNo: string) => setForm((current) => ({ ...current, fileNo, indexNo: loaded?.indexNo ? current.indexNo : fileNo ? nextIndexFor(fileNo) : "" }));
  const pickZone = (zoneNo: string) => setForm((current) => ({ ...current, zoneNo, sampleNo: loaded?.sampleNo ? current.sampleNo : zoneNo ? nextSampleFor(zoneNo) : current.sampleNo }));
  const addFileNo = async () => {
    const value = String(newFileNo || "").trim();
    if (!value) { setError("Type the new File No. first."); return; }
    if (fileNos.some((row) => same(row.fileNo, value))) { setError(`File No. ${value} already exists.`); return; }
    try {
      await setFileNos([...fileNos, { id: crypto.randomUUID(), fileNo: value, active: "Yes", updatedBy: displayName, updateTimestamp: new Date().toISOString() }]);
      setNewFileNo(null); setError("");
      pickFile(value);
      setMessage(`File No. ${value} created.`);
    } catch (addError) { setError(addError instanceof Error ? addError.message : "Unable to create File No."); }
  };
  const setField = (key: keyof typeof initialForm, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const reset = () => { setForm({ ...initialForm, updatedBy: displayName }); setLoaded(null); setError(""); setMessage(""); };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setMessage("");
    if (!form.npdId.trim()) { setError("NPD ERP / Item is required."); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/qc-update-records/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, id: crypto.randomUUID(), updatedBy: displayName, updateDate: today(), updateTimestamp: new Date().toISOString() }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to save QC update.");
      setForm({ ...initialForm, updatedBy: displayName }); setLoaded(null); setError(""); setMessage("QC update saved successfully.");
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Unable to save QC update."); }
    finally { setSaving(false); }
  };
  const npdOptions = useMemo(() => items.map((item: any) => ({ value: String(item.id || ""), label: `${item.erp || ""} - ${item.name || ""}`, searchText: `${item.erp || ""} ${item.name || ""} ${item.customer || ""}` })).filter((option) => option.value), [items]);
  const selectNpd = (npdId: string) => { const item = items.find((value: any) => String(value.id) === npdId) as any; setForm((current) => ({ ...current, npdId, erpNo: String(item?.erp || ""), itemName: String(item?.name || "") })); setError(""); };
  useEffect(() => {
    if (!form.npdId) return;
    const item = items.find((value: any) => String(value.id) === form.npdId) as any;
    const erpNo = String(item?.erp || form.erpNo || "").trim();
    const matching = savedRecords
      .filter((record) => String(record.npdId || "") === form.npdId || (erpNo && String(record.erpNo || "").trim().toLowerCase() === erpNo.toLowerCase()))
      .sort((a, b) => String(b.updateTimestamp || b.updateDate || "").localeCompare(String(a.updateTimestamp || a.updateDate || "")));
    const saved = matching[0];
    setLoaded(saved || null);
    setForm((current) => ({
      ...current,
      erpNo,
      itemName: String(item?.name || current.itemName || ""),
      fileNo: String(saved?.fileNo || ""),
      indexNo: String(saved?.indexNo || ""),
      zoneNo: String(saved?.zoneNo || ""),
      location: String(saved?.location || ""),
      sampleNo: String(saved?.sampleNo || ""),
      remarks: String(saved?.remarks || ""),
    }));
    setMessage(saved ? "Saved QC update data loaded." : "");
  }, [form.npdId, form.erpNo, items, savedRecords]);
  // Zones (5-Dec-2026): Z1–Z15, every zone already used on saved records (legacy), and zones
  // added here with "+" (kept once a record is saved with them).
  const [addedZones, setAddedZones] = useState<string[]>([]);
  const [newZone, setNewZone] = useState<string | null>(null);
  const usedZones = useMemo(() => {
    const seen = new Map<string, string>();
    savedRecords.forEach((record) => { const zone = String(record.zoneNo || "").trim(); if (zone && !ZONES.some((value) => same(value, zone))) seen.set(zone.toLowerCase(), zone); });
    return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  }, [savedRecords]);
  const zoneOptions = useMemo(() => {
    const options = ZONES.map((zone) => ({ value: zone, label: zone }));
    const extra = [...addedZones.filter((zone) => !usedZones.some((used) => same(used, zone))).map((zone) => ({ value: zone, label: zone })), ...usedZones.map((zone) => ({ value: zone, label: `${zone} (Legacy)` }))];
    const all = [...options, ...extra];
    return form.zoneNo && !all.some((option) => same(option.value, form.zoneNo)) ? [...all, { value: form.zoneNo, label: `${form.zoneNo} (Legacy)` }] : all;
  }, [form.zoneNo, addedZones, usedZones]);
  const addZone = () => {
    const value = String(newZone || "").trim().toUpperCase();
    if (!value) { setError("Type the new Zone first."); return; }
    if (zoneOptions.some((option) => same(option.value, value))) { setError(`Zone ${value} already exists.`); return; }
    setAddedZones((current) => [...current, value]);
    setNewZone(null); setError("");
    pickZone(value);
    setMessage(`Zone ${value} added. It is kept once you save this record.`);
  };
  const locationOptions = useMemo(() => locations.filter(location => String(location.active || "").toLowerCase() === "yes").map(location => ({ value: location.name, label: location.name })), [locations]);
  const fileNoSelectOptions = useMemo(() => fileNoOptions(fileNos, form.fileNo), [fileNos, form.fileNo]);
  return <div className="mx-auto max-w-5xl space-y-5 text-black">
    <div className="border-b border-black pb-3"><h2 className="text-xl font-bold uppercase">QC Update Form</h2></div>
    {message && <div className="flex items-center gap-2 rounded border border-emerald-700 bg-emerald-100 p-3 font-bold text-emerald-900"><CheckCircle2 size={18} />{message}</div>}
    {error && <div className="rounded border border-red-700 bg-red-100 p-3 font-bold text-red-900">{error}</div>}
    <form onSubmit={save} className="space-y-5">
      <section className="rounded border-2 border-black bg-white p-4"><h3 className="mb-4 bg-indigo-800 p-3 font-bold uppercase text-white">QC Information</h3><div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="space-y-1 md:col-span-2"><span className="font-bold">NPD ERP / Item <span className="text-red-700">*</span></span><Select value={form.npdId} onChange={selectNpd} options={npdOptions} placeholder="Search ERP or Item" /></label>
        <div className="space-y-1"><span className="font-bold">File No. <span className="text-gray-500">(optional)</span></span>
          <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Select value={form.fileNo} onChange={pickFile} options={fileNoSelectOptions} placeholder="Search File No." noOptionsMessage="No active File Nos." /></div>
            <button type="button" title="Create a new File No." aria-label="Create a new File No." onClick={() => setNewFileNo(newFileNo === null ? "" : null)} className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded border-2 border-black bg-white hover:bg-slate-100"><Plus size={18} /></button></div>
          {newFileNo !== null && <div className="flex gap-2 pt-1"><input autoFocus className={inputClass} value={newFileNo} onChange={(e) => setNewFileNo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addFileNo(); } }} placeholder="New File No." /><button type="button" onClick={() => void addFileNo()} className="rounded bg-indigo-700 px-3 text-sm font-bold text-white">Add</button></div>}
        </div>
        <label className="space-y-1"><span className="font-bold">Index No. <span className="text-gray-500">(auto, next in the file)</span></span><input className={lockedClass} readOnly value={form.indexNo} placeholder="Pick a File No." /></label>
        <div className="space-y-1"><span className="font-bold">Control Sample Zone Number <span className="text-gray-500">(optional)</span></span>
          <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Select value={form.zoneNo} onChange={pickZone} options={zoneOptions} placeholder="Select Zone" /></div>
            <button type="button" title="Add a new Zone" aria-label="Add a new Zone" onClick={() => setNewZone(newZone === null ? "" : null)} className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded border-2 border-black bg-white hover:bg-slate-100"><Plus size={18} /></button></div>
          {newZone !== null && <div className="flex gap-2 pt-1"><input autoFocus className={inputClass} value={newZone} onChange={(e) => setNewZone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addZone(); } }} placeholder="New Zone, e.g. Z16" /><button type="button" onClick={addZone} className="rounded bg-indigo-700 px-3 text-sm font-bold text-white">Add</button></div>}
        </div>
        <label className="space-y-1"><span className="font-bold">Block Location <span className="text-gray-500">(optional)</span></span><Select value={form.location} onChange={(value) => setField("location", value)} options={locationOptions} placeholder="Select Location" /></label>
        <label className="space-y-1"><span className="font-bold">Control Sample Number <span className="text-gray-500">(suggested, editable)</span></span><input className={inputClass} value={form.sampleNo} onChange={(e) => setField("sampleNo", e.target.value)} /></label>
        <label className="space-y-1 md:col-span-2"><span className="font-bold">Remarks</span><textarea className={`${inputClass} min-h-24`} value={form.remarks} onChange={(e) => setField("remarks", e.target.value)} /></label>
      </div></section>
      <div className="flex flex-wrap gap-3"><button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded bg-emerald-700 px-5 py-3 font-bold text-white disabled:opacity-60"><Save size={17} />{saving ? "Saving..." : "Save"}</button><button type="button" onClick={reset} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-5 py-3 font-bold"><RotateCcw size={17} />Clear / Reset</button></div>
    </form>
  </div>;
}

