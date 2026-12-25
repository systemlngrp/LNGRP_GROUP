import { useEffect, useMemo, useState } from "react";
import { Download, Eye, FolderOpen, History, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";

// Owner, 25-Dec-2026: Truck › Vehicle Docs — same columns as the "Vehicle Doc." sheet
// (copied once into the app). Admins edit cells and alarm days per document.
type Row = Record<string, string>;
type Kind = "pollution" | "insurance" | "permit" | "tax" | "fitness";
const DOCS: Array<[Kind, string, string, string, string]> = [
  ["pollution", "Pollution", "Pollution Date Exp", "bg-[#0b3d6e]", "POLLUTION"],
  ["insurance", "Insurance", "Insurance Date Exp", "bg-[#5a1236]", "INSURANCE"],
  ["permit", "Permit", "Permit Valid Upto", "bg-[#0b3d6e]", "PERMIT"],
  ["tax", "Road Tax", "Tax Valid Upto", "bg-[#7a3b0c]", "TAX"],
  ["fitness", "Fitness", "Fitness Valid Upto", "bg-[#123f3f]", "FITNESS"],
];
const TYRES: Array<[string, string]> = [
  ["tyreFrontLeft", "Front (Left)"], ["tyreFrontRight", "Front (Right)"], ["tyreBackLeft1", "Back (Left)"], ["tyreBackLeft2", "Back (Left)"],
  ["tyreBackRight1", "Back (Right)"], ["tyreBackRight2", "Back (Right)"], ["tyreStepney", "Stepney Tyre"],
];

const FIELD_LABEL: Record<string, string> = Object.fromEntries([
  ...DOCS.map(([k, label]) => [k, label]),
  ...DOCS.map(([k, label]) => [`alarmDays:${k}`, `Alarm Days – ${label}`]),
  ...TYRES.map(([k, label]) => [k, `Tyre ${label}`]),
  ["fileUpload", "Document uploaded"], ["fileDelete", "Document deleted"],
]);
// Dates are kept as the sheet wrote them (M/D/YYYY); the editor uses YYYY-MM-DD.
const parseDate = (v: string) => {
  const s = String(v || "").trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
};
const toIso = (v: string) => { const d = parseDate(v); return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : ""; };
const fromIso = (v: string) => { const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : ""; };
const today = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
const daysLeft = (v: string) => { const d = parseDate(v); return d ? Math.round((d.getTime() - today().getTime()) / 86400000) : null; };
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");

export function VehicleDocs() {
  const { user } = useAuth();
  const canEdit = user?.role === "Admin";
  const [rows, setRows] = useState<Row[]>([]);
  const [alarmDays, setAlarmDays] = useState<Record<Kind, number>>({ pollution: 15, insurance: 15, permit: 15, tax: 15, fitness: 15 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "expired" | "due" | "ok">("all");
  const [editing, setEditing] = useState<{ v: string; f: string; value: string } | null>(null);
  const [logs, setLogs] = useState<any[] | null>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [docsFor, setDocsFor] = useState<string | null>(null);
  const [docType, setDocType] = useState("Pollution");
  const [uploading, setUploading] = useState("");
  const loadFiles = async () => { const r = await fetch("/api/vehicle-docs/files", { headers: headers() }); if (r.ok) setFiles(await r.json()); };
  useEffect(() => { void loadFiles(); }, []);
  const readB64 = (f: File) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(f); });
  const uploadFiles = async (list: FileList | null) => {
    if (!list || !docsFor) return;
    const arr = Array.from(list);
    for (let i = 0; i < arr.length; i++) {
      setUploading(`Uploading ${i + 1} of ${arr.length}…`);
      const r = await fetch("/api/vehicle-docs/files", { method: "POST", headers: headers(), body: JSON.stringify({ vehicleNo: docsFor, docType, name: arr[i].name, base64: await readB64(arr[i]) }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setUploading(`${arr[i].name}: ${j.error || "failed"}`); await loadFiles(); return; }
    }
    setUploading(""); await loadFiles();
  };
  const deleteFile = async (f: any) => {
    if (!window.confirm(`Delete ${f.originalName}? This cannot be undone.`)) return;
    await fetch(`/api/vehicle-docs/files/${f.id}`, { method: "DELETE", headers: headers() }); await loadFiles();
  };
  const openLogs = async () => {
    setLogs([]);
    const r = await fetch("/api/vehicle-docs/logs", { headers: headers() });
    setLogs(r.ok ? await r.json() : []);
  };

  const headers = () => ({ ...(getDataAuthHeaders(false) as Record<string, string>), "Content-Type": "application/json" });
  const load = async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/vehicle-docs", { headers: headers() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not load");
      setRows(j.rows || []); setAlarmDays((p) => ({ ...p, ...(j.alarmDays || {}) }));
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const saveCell = async (vehicleNo: string, field: string, value: string) => {
    setEditing(null);
    const old = rows.find((r) => r.vehicleNo === vehicleNo)?.[field] || "";
    if (old === value) return;
    setRows((p) => p.map((r) => (r.vehicleNo === vehicleNo ? { ...r, [field]: value } : r)));
    const r = await fetch("/api/vehicle-docs/cell", { method: "POST", headers: headers(), body: JSON.stringify({ vehicleNo, field, value }) });
    if (!r.ok) { setMsg("Save failed"); setRows((p) => p.map((x) => (x.vehicleNo === vehicleNo ? { ...x, [field]: old } : x))); } else setMsg(`Saved ${vehicleNo}`);
  };
  const saveAlarmDays = async (kind: Kind, days: number) => {
    if (!Number.isFinite(days) || days < 0 || days > 365) return;
    setAlarmDays((p) => ({ ...p, [kind]: days }));
    const r = await fetch("/api/vehicle-docs/alarm-days", { method: "POST", headers: headers(), body: JSON.stringify({ kind, days }) });
    setMsg(r.ok ? "Alarm days saved" : "Save failed");
  };

  const enriched = useMemo(() => rows.map((r) => {
    const docs = DOCS.map(([key, label, , , word]) => {
      const exp = parseDate(r[key] || ""); const days = daysLeft(r[key] || ""); const ad = alarmDays[key] ?? 15;
      return { key, label, word, exp, days, ad, alarmAt: exp ? new Date(exp.getTime() - ad * 86400000) : null };
    });
    const alarms = docs.filter((d) => d.days === null || d.days <= d.ad).map((d) => (d.days === null ? `${d.word} NO DATE` : d.days < 0 ? `${d.word} FAILED` : `RENEW ${d.word}`));
    const state = docs.some((d) => d.days === null || d.days < 0) ? "expired" : docs.some((d) => (d.days as number) <= d.ad) ? "due" : "ok";
    return { r, docs, alarms, state };
  }), [rows, alarmDays]);
  const counts = useMemo(() => ({ expired: enriched.filter((x) => x.state === "expired").length, due: enriched.filter((x) => x.state === "due").length, ok: enriched.filter((x) => x.state === "ok").length }), [enriched]);
  const shown = enriched.filter((x) => (filter === "all" || x.state === filter) && (!q.trim() || x.r.vehicleNo.toLowerCase().replace(/\s+/g, "").includes(q.toLowerCase().replace(/\s+/g, ""))));

  const dateCls = (days: number | null, ad: number) => (days === null ? "bg-slate-200 text-slate-600" : days < 0 ? "bg-red-600 text-white" : days <= ad ? "bg-orange-400 text-black" : "bg-white text-black");
  const isEditing = (v: string, f: string) => !!editing && editing.v === v && editing.f === f;
  const TH = "border border-black px-2 py-1 text-center text-[11px] font-black uppercase";
  const TD = "border border-black px-2 py-2 text-center whitespace-nowrap";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div><h2 className="text-xl font-bold uppercase tracking-tight text-black">Vehicle Docs</h2></div>
        <div className="flex w-auto items-center gap-2">
          {msg ? <span className="text-xs font-bold text-emerald-700">{msg}</span> : null}
          <button type="button" style={{ width: "auto" }} onClick={() => void openLogs()} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold"><History size={15} /> Logs</button>
          <button type="button" style={{ width: "auto" }} onClick={() => void load()} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold"><RefreshCw size={15} /> Refresh</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([["all", "Vehicles", enriched.length, "bg-indigo-50 text-indigo-900"], ["expired", "Expired / No date", counts.expired, "bg-red-50 text-red-800"], ["due", "In alarm", counts.due, "bg-orange-50 text-orange-900"], ["ok", "All OK", counts.ok, "bg-emerald-50 text-emerald-800"]] as const).map(([key, label, value, tone]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-lg border-2 p-3 text-left ${tone} ${filter === key ? "border-indigo-700 ring-2 ring-indigo-300" : "border-black"}`}>
            <div className="text-[11px] font-black uppercase">{label}</div>
            <div className="text-xl font-black tabular-nums">{value}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded border border-black bg-slate-50 p-3">
        <div className="text-xs font-black uppercase text-slate-700">Alarm days before expiry</div>
        {DOCS.map(([key, label]) => (
          <label key={`${key}-${alarmDays[key]}`} className="flex flex-col text-[11px] font-bold">
            {label}
            <input type="number" min={0} max={365} disabled={!canEdit} defaultValue={alarmDays[key]}
              onBlur={(e) => { const n = Number(e.target.value); if (n !== alarmDays[key]) void saveAlarmDays(key, n); }}
              className="w-20 rounded border-2 border-black px-2 py-1 text-sm disabled:bg-slate-100" />
          </label>
        ))}
        <div className="relative ml-auto w-64">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vehicle no." className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm" />
        </div>
      </div>

      {error ? <div className="rounded border-2 border-red-500 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {loading && !rows.length ? <div className="p-6 text-sm font-bold text-slate-500">Loading…</div> : (
        <div className="overflow-x-auto rounded border border-black">
          <table className="min-w-full border-collapse text-sm">
            <thead className="text-white">
              <tr>
                <th rowSpan={2} className="sticky left-0 z-10 border border-black bg-cyan-300 px-3 py-2 text-left text-sm font-black text-black">Vehicle No.</th>
                <th rowSpan={2} className="border border-black bg-cyan-300 px-3 py-2 text-center text-sm font-black text-black">ALARM</th>
                {DOCS.map(([key, label, , bg]) => <th key={key} colSpan={4} className={`border border-black px-3 py-2 text-center text-xs font-black uppercase ${bg}`}>{label}</th>)}
                <th colSpan={7} className="border border-black bg-[#7a5c00] px-3 py-2 text-center text-xs font-black uppercase">Tyre Details</th>
                <th rowSpan={2} className="border border-black bg-slate-700 px-3 py-2 text-center text-xs font-black uppercase">Docs</th>
              </tr>
              <tr>
                {DOCS.map(([key, , sub, bg]) => [
                  <th key={key + "d"} className={`${TH} ${bg}`}>{sub}</th>,
                  <th key={key + "l"} className={`${TH} bg-yellow-300 text-black`}>Days Left</th>,
                  <th key={key + "n"} className={`${TH} bg-rose-200 text-rose-900`}>Alarm Days</th>,
                  <th key={key + "a"} className={`${TH} bg-rose-100 text-rose-900`}>Alarm Date</th>,
                ])}
                {TYRES.map(([f, label]) => <th key={f} className={`${TH} bg-[#c99a00] text-white`}>{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ r, docs, alarms }) => (
                <tr key={r.vehicleNo}>
                  <td className="sticky left-0 z-10 border border-black bg-emerald-50 px-3 py-2 font-black whitespace-nowrap">{r.vehicleNo}</td>
                  <td className={`border border-black px-3 py-2 text-center text-xs font-black ${alarms.length ? "bg-red-600 text-white" : "bg-emerald-600 text-white"}`}>{alarms.join(" ") || "OK"}</td>
                  {docs.map((d) => [
                    <td key={d.key + "d"} className={`${TD} min-w-[140px] font-bold ${dateCls(d.days, d.ad)} ${canEdit ? "cursor-pointer" : ""}`} onClick={() => { if (canEdit && !isEditing(r.vehicleNo, d.key)) setEditing({ v: r.vehicleNo, f: d.key, value: toIso(r[d.key] || "") }); }}>
                      {isEditing(r.vehicleNo, d.key) && editing ? (
                        <input type="date" autoFocus value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          onBlur={() => void saveCell(r.vehicleNo, d.key, fromIso(editing.value))}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(null); }}
                          className="w-full min-w-0 rounded border border-black px-0.5 py-0.5 text-xs text-black" />
                      ) : fmt(d.exp)}
                    </td>,
                    <td key={d.key + "l"} className={`${TD} bg-amber-50 font-bold tabular-nums`}>{d.days === null ? "-" : d.days.toLocaleString("en-IN")}</td>,
                    <td key={d.key + "n"} className={`${TD} bg-rose-50 text-xs font-bold`}>{d.ad}</td>,
                    <td key={d.key + "a"} className={`${TD} bg-rose-50 text-xs font-bold`}>{fmt(d.alarmAt)}</td>,
                  ])}
                  {TYRES.map(([f]) => (
                    <td key={f} className={`${TD} min-w-[130px] font-mono text-xs font-bold ${canEdit ? "cursor-pointer" : ""}`} onClick={() => { if (canEdit && !isEditing(r.vehicleNo, f)) setEditing({ v: r.vehicleNo, f, value: r[f] || "" }); }}>
                      {isEditing(r.vehicleNo, f) && editing ? (
                        <input autoFocus value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          onBlur={() => void saveCell(r.vehicleNo, f, editing.value.trim())}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(null); }}
                          className="w-full min-w-0 rounded border border-black px-0.5 py-0.5 text-xs" />
                      ) : (r[f] || "-")}
                    </td>
                  ))}
                  <td className={`${TD} bg-slate-50`}>
                    <button type="button" style={{ width: "auto" }} onClick={() => { setDocsFor(r.vehicleNo); setUploading(""); }} className="inline-flex items-center gap-1 rounded border border-black bg-white px-2 py-1 text-xs font-bold hover:bg-slate-100"><FolderOpen size={14} /> {files.filter((f) => f.vehicleNo === r.vehicleNo).length}</button>
                  </td>
                </tr>
              ))}
              {!shown.length ? <tr><td colSpan={30} className="px-3 py-8 text-center font-bold text-slate-500">No vehicles.</td></tr> : null}
            </tbody>
          </table>
        </div>
      )}
      {docsFor ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setDocsFor(null)}>
          <div className="max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-lg border-2 border-black bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-black px-4 py-3">
              <div className="text-lg font-black uppercase">{docsFor} – Documents</div>
              <button type="button" style={{ width: "auto" }} onClick={() => setDocsFor(null)} className="rounded border border-black p-1"><X size={16} /></button>
            </div>
            {canEdit ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-slate-50 px-4 py-3">
                <select value={docType} onChange={(e) => setDocType(e.target.value)} className="rounded border-2 border-black px-2 py-1.5 text-sm font-bold">
                  {["Pollution", "Insurance", "Permit", "Road Tax", "Fitness", "RC", "Other"].map((t) => <option key={t}>{t}</option>)}
                </select>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border-2 border-black bg-indigo-700 px-3 py-1.5 text-sm font-bold text-white">
                  <Upload size={14} /> Upload files
                  <input type="file" multiple accept="application/pdf,image/*" className="hidden" onChange={(e) => { void uploadFiles(e.target.files); e.target.value = ""; }} />
                </label>
                {uploading ? <span className="text-xs font-bold text-slate-700">{uploading}</span> : null}
              </div>
            ) : null}
            <div className="max-h-[60vh] overflow-auto">
              <table className="min-w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-slate-800 text-white">
                  <tr>{["Type", "File", "Uploaded", "By", ""].map((h) => <th key={h} className="border border-black px-3 py-2 text-left text-xs font-black uppercase">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {files.filter((f) => f.vehicleNo === docsFor).map((f) => (
                    <tr key={f.id}>
                      <td className="border border-slate-300 px-3 py-1.5 font-bold">{f.docType}</td>
                      <td className="border border-slate-300 px-3 py-1.5 break-all">{f.originalName}</td>
                      <td className="border border-slate-300 px-3 py-1.5 whitespace-nowrap">{f.uploadedAt ? new Date(f.uploadedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"}</td>
                      <td className="border border-slate-300 px-3 py-1.5">{f.uploadedBy}</td>
                      <td className="border border-slate-300 px-3 py-1.5 whitespace-nowrap">
                        <a href={`/uploads/${encodeURIComponent(f.filename)}`} target="_blank" rel="noreferrer" className="mr-2 inline-flex items-center gap-1 rounded border border-sky-700 px-2 py-0.5 text-xs font-bold text-sky-800"><Eye size={13} /> View</a>
                        <a href={`/uploads/${encodeURIComponent(f.filename)}`} download={f.originalName} className="mr-2 inline-flex items-center gap-1 rounded border border-emerald-700 px-2 py-0.5 text-xs font-bold text-emerald-800"><Download size={13} /> Download</a>
                        {canEdit ? <button type="button" style={{ width: "auto" }} onClick={() => void deleteFile(f)} className="inline-flex items-center gap-1 rounded border border-red-600 px-2 py-0.5 text-xs font-bold text-red-700"><Trash2 size={13} /></button> : null}
                      </td>
                    </tr>
                  ))}
                  {!files.some((f) => f.vehicleNo === docsFor) ? <tr><td colSpan={5} className="px-3 py-8 text-center font-bold text-slate-500">No documents yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
      {logs ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setLogs(null)}>
          <div className="max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-lg border-2 border-black bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-black px-4 py-3">
              <div className="text-lg font-black uppercase">Vehicle Docs – Change Logs</div>
              <button type="button" style={{ width: "auto" }} onClick={() => setLogs(null)} className="rounded border border-black p-1"><X size={16} /></button>
            </div>
            <div className="max-h-[70vh] overflow-auto">
              <table className="min-w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-slate-800 text-white">
                  <tr>{["Date & Time", "Vehicle", "Field", "Old", "New", "Changed By"].map((h) => <th key={h} className="border border-black px-3 py-2 text-left text-xs font-black uppercase">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="border border-slate-300 px-3 py-1.5 whitespace-nowrap">{l.changedAt ? new Date(l.changedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"}</td>
                      <td className="border border-slate-300 px-3 py-1.5 font-bold whitespace-nowrap">{l.vehicleNo === "ALL" ? "All vehicles" : l.vehicleNo}</td>
                      <td className="border border-slate-300 px-3 py-1.5">{FIELD_LABEL[l.field] || l.field}</td>
                      <td className="border border-slate-300 px-3 py-1.5 text-red-700">{l.oldValue || "-"}</td>
                      <td className="border border-slate-300 px-3 py-1.5 font-bold text-emerald-700">{l.newValue || "-"}</td>
                      <td className="border border-slate-300 px-3 py-1.5">{l.changedBy}</td>
                    </tr>
                  ))}
                  {!logs.length ? <tr><td colSpan={6} className="px-3 py-8 text-center font-bold text-slate-500">No changes yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
      <p className="text-xs text-slate-500">{canEdit ? "Click a date or tyre number to change it (Enter saves, Esc cancels). " : ""}Copied once from the Vehicle Doc. sheet; changes here are not written back to the sheet.</p>
    </div>
  );
}
