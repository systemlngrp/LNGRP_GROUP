import { useEffect, useMemo, useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { useData } from "../hooks/useData";
import { Select } from "../components/Select";
import { ExcelExport } from "../components/ExcelExport";
import type { Company, Firm } from "../types";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";

// CS Based Company master (QC → BoardLine QC Check, owner's request 5-Dec-2026):
// QC tags companies here. It is a tagging list only; nothing else depends on it yet.

type Row = { id: string; companyId: string; companyName: string; active: string; remarks: string; taggedBy: string; taggedAt: string; updatedBy?: string; updatedAt?: string };

const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
const label = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
const showDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value || "-" : date.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export function CsBasedCompanyMaster() {
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [newRemarks, setNewRemarks] = useState("");
  const [search, setSearch] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [remarkDrafts, setRemarkDrafts] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/cs-based-companies", { headers: headers() });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Could not load the list.");
      setRows(Array.isArray(payload) ? payload : []);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const companyById = useMemo(() => new Map(companies.map((company) => [String(company.id), company])), [companies]);
  const firmName = (company?: Company) => {
    const firm = firms.find((entry) => String(entry.id) === String((company as any)?.orderFirmId || ""));
    return firm ? getFirmDisplayName(firm) : "All firms";
  };
  const taggedIds = useMemo(() => new Set(rows.map((row) => String(row.companyId))), [rows]);
  const companyOptions = useMemo(() => companies
    .filter((company) => !taggedIds.has(String(company.id)))
    .map((company) => ({ value: String(company.id), label: company.name }))
    .sort((a, b) => a.label.localeCompare(b.label)), [companies, taggedIds]);

  const view = useMemo(() => {
    const words = searchWords(search);
    return rows
      .map((row) => ({ ...row, firm: firmName(companyById.get(String(row.companyId))), name: companyById.get(String(row.companyId))?.name || row.companyName }))
      .filter((row) => (!firmFilter || row.firm === firmFilter) && (!activeFilter || row.active === activeFilter) && matchesTableSearch([row.name, row.firm, row.active, row.remarks, row.taggedBy], words));
  }, [rows, search, firmFilter, activeFilter, companyById, firms]);
  const firmOptions = useMemo(() => [...new Set(rows.map((row) => firmName(companyById.get(String(row.companyId)))))].sort().map((value) => ({ value, label: value })), [rows, companyById, firms]);

  const call = async (url: string, method: string, body?: unknown, done?: string) => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(url, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Could not save.");
      if (done) setMessage(done);
      await load();
      return true;
    } catch (error) {
      setMessage((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async () => {
    if (!companyId) return setMessage("Select a company.");
    const name = companyById.get(companyId)?.name || "Company";
    if (await call("/api/cs-based-companies", "POST", { companyId, remarks: newRemarks }, `${name} tagged as CS based.`)) { setCompanyId(""); setNewRemarks(""); }
  };
  const update = (row: Row, patch: Partial<Row>) => call(`/api/cs-based-companies/${encodeURIComponent(row.id)}`, "PUT", { active: patch.active ?? row.active, remarks: patch.remarks ?? row.remarks });
  const remove = async (row: Row & { name: string }) => {
    if (!window.confirm(`Remove ${row.name} from CS Based Company?`)) return;
    await call(`/api/cs-based-companies/${encodeURIComponent(row.id)}`, "DELETE", undefined, `${row.name} removed.`);
  };
  const exportRows = view.map((row) => ({ Company: row.name, "Allowed Firm": row.firm, Active: row.active, Remarks: row.remarks || "", "Tagged By": row.taggedBy || "", "Tagged On": showDate(row.taggedAt) }));
  const hasFilters = Boolean(search.trim() || firmFilter || activeFilter);

  return (
    <div className="space-y-4 text-black">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight">CS Based Company</h2>
        <ExcelExport data={exportRows} fileName="CS_Based_Company" sheetName="CS Based Company" />
      </div>
      {message ? <div role="status" className="rounded border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm font-semibold">{message}</div> : null}

      <div className="rounded border-2 border-black bg-white p-3">
        <div className="mb-2 text-sm font-black uppercase">Tag a company</div>
        <div className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_auto] md:items-end">
          <div className="min-w-0"><span className={label}>Company *</span><Select value={companyId} onChange={setCompanyId} options={companyOptions} placeholder="Search company" /></div>
          <label className="min-w-0"><span className={label}>Remarks</span><input value={newRemarks} onChange={(event) => setNewRemarks(event.target.value)} className="h-[38px] w-full rounded border-2 border-black px-2 text-sm" placeholder="Optional" /></label>
          <button type="button" onClick={() => void add()} disabled={busy || !companyId} className="h-[38px] rounded border-2 border-black bg-indigo-700 px-5 text-sm font-bold text-white disabled:opacity-50">Add</button>
        </div>
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className={label}>Allowed Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={label}>Active</span><Select compact value={activeFilter} onChange={setActiveFilter} options={[{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }]} placeholder="All" /></div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {hasFilters ? <button type="button" onClick={() => { setSearch(""); setFirmFilter(""); setActiveFilter(""); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold hover:bg-slate-100">Clear</button> : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div className="text-xs font-bold text-slate-600">{view.length.toLocaleString("en-IN")} of {rows.length.toLocaleString("en-IN")} companies</div>
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-[900px] w-full border-collapse text-xs">
          <thead><tr className="bg-cyan-800 text-white">{["Sl", "Company", "Allowed Firm", "Active", "Remarks", "Tagged By", "Tagged On", "Remove"].map((head) => <th key={head} className="border border-black px-2 py-2 text-left uppercase">{head}</th>)}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={8} className="p-6 text-center">Loading...</td></tr> : view.length ? view.map((row, index) => (
              <tr key={row.id} className="odd:bg-white even:bg-slate-50">
                <td className="border border-black p-2">{index + 1}</td>
                <td className="border border-black p-2 font-bold">{row.name}</td>
                <td className="border border-black p-2">{row.firm}</td>
                <td className="border border-black p-2">
                  <select value={row.active} disabled={busy} onChange={(event) => void update(row, { active: event.target.value })} className={`rounded border border-black px-2 py-1 font-bold ${row.active === "Yes" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </td>
                <td className="border border-black p-2">
                  <input value={remarkDrafts[row.id] ?? row.remarks ?? ""} disabled={busy} onChange={(event) => setRemarkDrafts((current) => ({ ...current, [row.id]: event.target.value }))} onBlur={() => { const next = remarkDrafts[row.id]; if (next !== undefined && next !== (row.remarks || "")) void update(row, { remarks: next }).then(() => setRemarkDrafts((current) => { const copy = { ...current }; delete copy[row.id]; return copy; })); }} className="w-full min-w-[180px] rounded border border-slate-400 px-2 py-1" placeholder="Remarks" />
                </td>
                <td className="border border-black p-2">{row.taggedBy || "-"}</td>
                <td className="whitespace-nowrap border border-black p-2">{showDate(row.taggedAt)}</td>
                <td className="border border-black p-2 text-center"><button type="button" onClick={() => void remove(row)} disabled={busy} title="Remove" className="rounded border border-red-700 p-1 text-red-700 hover:bg-red-50 disabled:opacity-50"><Trash2 size={14} /></button></td>
              </tr>
            )) : <tr><td colSpan={8} className="p-6 text-center text-slate-500">No companies tagged yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
