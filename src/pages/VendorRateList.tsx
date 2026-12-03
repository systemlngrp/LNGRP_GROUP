import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useData, getDataAuthHeaders } from "../hooks/useData";
import type { Material, Supplier } from "../types";
import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox } from "../components/ReportFilterBox";
import { isApprovalRequired, parseApprovedVendors } from "../lib/approvedVendors";
import * as XLSX from "xlsx";

type ApprovalLog = { id: string; at: string; byName?: string; entity: string; recordId: string; recordName?: string; field: string; oldValue?: string; newValue?: string };

const fmtDateTime = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

function useApprovalLogs() {
  const [logs, setLogs] = useState<ApprovalLog[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/approval-logs", { headers: getDataAuthHeaders(false) })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => { if (!cancelled) setLogs(Array.isArray(rows) ? rows : []); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);
  return { logs, loading };
}

/** Vendors > Rate List: every Approval Required material with its approved vendors and rates. */
export function VendorRateList() {
  const navigate = useNavigate();
  const [materials] = useData<Material>("materials", []);
  const [suppliers] = useData<Supplier>("suppliers", []);
  const { logs } = useApprovalLogs();
  const [search, setSearch] = useState("");
  const supplierName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  const rows = useMemo(() => {
    const list: Array<{ material: Material; supplierId: string; vendor: string; rate: number; lastBy: string; lastAt: string }> = [];
    for (const material of materials) {
      if (!isApprovalRequired(material)) continue;
      const entries = parseApprovedVendors(material.approvedVendors);
      const materialLogs = logs.filter((log) => log.recordId === material.id);
      if (!entries.length) list.push({ material, supplierId: "", vendor: "", rate: 0, lastBy: "", lastAt: "" });
      for (const entry of entries) {
        const vendor = supplierName.get(entry.supplierId) || entry.supplierId;
        const last = materialLogs.find((log) => log.field.endsWith(`: ${vendor}`) && !log.field.startsWith("Approved vendor removed"));
        list.push({ material, supplierId: entry.supplierId, vendor, rate: entry.rate, lastBy: last?.byName || "", lastAt: last?.at || "" });
      }
    }
    const q = search.trim().toLowerCase();
    return list
      .filter((row) => !q || [row.material.erpCode, row.material.name, row.vendor].join(" ").toLowerCase().includes(q))
      .sort((a, b) => String(a.material.name).localeCompare(String(b.material.name)) || a.vendor.localeCompare(b.vendor));
  }, [materials, logs, supplierName, search]);

  const exportExcel = () => {
    const ws = XLSX.utils.json_to_sheet(rows.map((row) => ({ "ERP Code": row.material.erpCode || "", Material: row.material.name, UOM: row.material.uom || "", "Approved Vendor": row.vendor || "(none yet)", "Approved Rate": row.rate || "", "Last changed by": row.lastBy, "Last changed on": fmtDateTime(row.lastAt) })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Rate List");
    XLSX.writeFile(wb, "Vendor_Rate_List.xlsx");
  };

  return (
    <div className="space-y-4">
      <MasterHeader title="Rate List">
        <button type="button" onClick={exportExcel} className="h-9 rounded-full border-2 border-black px-3 text-xs font-black uppercase hover:bg-slate-100">Export</button>
      </MasterHeader>
      <ReportFilterBox search={search} onSearch={setSearch} hasFilters={Boolean(search.trim())} onClear={() => setSearch("")} />
      <div className="text-xs font-bold text-slate-700">Materials with Approval Required = Yes, their approved vendors and approved rates. Rates are changed in Material Master.</div>
      <div className="overflow-auto border-2 border-black">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-slate-100">
            <tr>
              {["ERP Code", "Material", "UOM", "Approved Vendor", "Approved Rate", "Last changed by", "Last changed on", ""].map((h) => (
                <th key={h} className="border border-black px-3 py-2 text-left font-bold uppercase whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={8} className="px-4 py-6 text-center">No materials marked Approval Required yet.</td></tr>
            ) : rows.map((row) => (
              <tr key={`${row.material.id}-${row.supplierId}`} className="hover:bg-indigo-50/40">
                <td className="border border-black px-3 py-2 whitespace-nowrap">{row.material.erpCode || ""}</td>
                <td className="border border-black px-3 py-2">{row.material.name}</td>
                <td className="border border-black px-3 py-2">{row.material.uom || ""}</td>
                <td className="border border-black px-3 py-2">{row.vendor || <span className="text-red-600 font-bold">No approved vendor yet</span>}</td>
                <td className="border border-black px-3 py-2 text-right">{row.vendor ? row.rate.toFixed(2) : ""}</td>
                <td className="border border-black px-3 py-2 whitespace-nowrap">{row.lastBy}</td>
                <td className="border border-black px-3 py-2 whitespace-nowrap">{fmtDateTime(row.lastAt)}</td>
                <td className="border border-black px-3 py-2 whitespace-nowrap">
                  <button type="button" onClick={() => navigate(`/vendors/approval-history?record=${row.material.id}`)} className="text-indigo-700 font-bold underline">History</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Vendors > Approval History: every change to vendor approval, Approval Required, approved vendors and rates. */
export function ApprovalHistory() {
  const { logs, loading } = useApprovalLogs();
  const [search, setSearch] = useState("");
  const [searchParams] = useSearchParams();
  const recordFilter = searchParams.get("record") || "";
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => (!recordFilter || log.recordId === recordFilter) && (!q || [log.entity, log.recordName, log.field, log.oldValue, log.newValue, log.byName].join(" ").toLowerCase().includes(q)));
  }, [logs, search, recordFilter]);
  return (
    <div className="space-y-4">
      <MasterHeader title="Approval History" />
      <ReportFilterBox search={search} onSearch={setSearch} hasFilters={Boolean(search.trim())} onClear={() => setSearch("")} />
      <div className="text-xs font-bold text-slate-700">{loading ? "Loading…" : `${rows.length.toLocaleString()} change(s)`}{recordFilter ? " for one material" : ""}. Kept automatically when anyone changes Approved By, Approval Required, approved vendors or approved rates.</div>
      <div className="overflow-auto border-2 border-black">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-slate-100">
            <tr>
              {["When", "Changed by", "Type", "Vendor / Material", "What changed", "Old", "New"].map((h) => (
                <th key={h} className="border border-black px-3 py-2 text-left font-bold uppercase whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-6 text-center">{loading ? "Loading…" : "No approval changes recorded yet."}</td></tr>
            ) : rows.map((log) => (
              <tr key={log.id}>
                <td className="border border-black px-3 py-2 whitespace-nowrap">{fmtDateTime(log.at)}</td>
                <td className="border border-black px-3 py-2 whitespace-nowrap">{log.byName || ""}</td>
                <td className="border border-black px-3 py-2">{log.entity}</td>
                <td className="border border-black px-3 py-2">{log.recordName || ""}</td>
                <td className="border border-black px-3 py-2">{log.field}</td>
                <td className="border border-black px-3 py-2">{log.oldValue || ""}</td>
                <td className="border border-black px-3 py-2 font-bold">{log.newValue || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
