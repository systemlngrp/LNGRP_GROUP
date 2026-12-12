import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getDataAuthHeaders } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { buildQcPendingJobs, QC_PENDING_FROM, type QcPendingStage } from "../lib/qcPendingJobs";

// Pending Boardline QC / Pending Printing QC / Pending PDI (owner, 11-Dec-2026). View only.
const CONFIG: Record<QcPendingStage, { title: string; rule: string; form: string; button: string }> = {
  boardline: { title: "Pending Boardline QC", rule: "Jobs with Corrugation Liner production (from 16-Nov-2026) and no Boardline QC check saved.", form: "/quality/boardline-qc/form", button: "Start QC" },
  printing: { title: "Pending Printing QC", rule: "Jobs with Printing production (from 16-Nov-2026) and no Printing QC check saved.", form: "/quality/printing-qc/form", button: "Start QC" },
  pdi: { title: "Pending PDI", rule: "Jobs (from 16-Nov-2026) with Boardline production + Boardline QC, and Printing production + Printing QC for printed jobs, and no PDI saved.", form: "/quality/pre-dispatch-inspection/form", button: "Start PDI" },
};

// Production entries carry a date only: show the date, never a made-up time (owner, 12-Dec-2026).
const fmtDate = (value?: string) => {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(value || "");
};
const fmt = (value?: string) => {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) return fmtDate(value);
  const date = new Date(String(value).replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const shortJob = (value: string) => String(value || "").split("/").pop() || value;
const qtyFmt = (value: number) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const age = (value: string) => {
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return "";
  const hours = Math.max(0, Math.floor((Date.now() - date.getTime()) / 3_600_000));
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
};

export function QcPendingJobs({ stage }: { stage: QcPendingStage }) {
  const config = CONFIG[stage];
  const [source, setSource] = useState<any>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const { resolveOrderItem } = useOrderItemCatalog({ includeMaterials: false });
  useEffect(() => {
    let cancelled = false;
    setSource(null); setError("");
    fetch("/api/qc-pending/source", { headers: getDataAuthHeaders(false) })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data?.error || "Could not load."); return data; })
      .then((data) => { if (!cancelled) setSource(data); })
      .catch((e) => { if (!cancelled) setError(String(e?.message || e)); });
    return () => { cancelled = true; };
  }, [stage]);
  const rows = useMemo(() => {
    if (!source) return [];
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const jobById = new Map<string, any>((source.jobs || []).map((job: any) => [String(job.id), job]));
    return buildQcPendingJobs(stage, source).map((row) => {
      const job = jobById.get(row.productionId);
      const item = job ? (resolveOrderItem({ itemId: job.itemId || job.npdId, itemSource: job.itemSource || "FG", erpCode: job.erpCode } as any) as any) : null;
      return { ...row, itemName: row.itemName || String(item?.name || item?.itemName || ""), erp: row.erp || String(item?.erp || "") };
    }).filter((row) => {
      const day = row.firstDate.slice(0, 10);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
      const hay = [row.jobNo, row.partyName, row.itemName, row.erp, row.qcPerson].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [source, stage, search, fromDate, toDate, resolveOrderItem]);
  const input = "rounded border-2 border-slate-300 px-2 py-1.5 text-sm text-black";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div>
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">{config.title}</h2>
          <p className="text-xs font-semibold text-slate-600">{config.rule}</p>
        </div>
        <div className="rounded bg-amber-100 px-4 py-2 text-center"><div className="text-[10px] font-black uppercase text-amber-900">Pending</div><div className="text-2xl font-black text-amber-900">{source ? rows.length : "…"}</div></div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <input className={`${input} min-w-[220px]`} placeholder="Search job, company, item, ERP" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="text-xs font-bold text-black">From <input type="date" min={QC_PENDING_FROM} className={input} value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></label>
        <label className="text-xs font-bold text-black">To <input type="date" className={input} value={toDate} onChange={(e) => setToDate(e.target.value)} /></label>
        <button type="button" className="rounded border-2 border-black px-3 py-1.5 text-sm font-bold" onClick={() => { setSearch(""); setFromDate(""); setToDate(""); }}>Clear</button>
      </div>
      {error && <div className="rounded border-2 border-red-300 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div>}
      {!source && !error && <div className="text-sm font-semibold text-slate-600">Loading…</div>}
      {source && (
        // One list, no pages; header stays on top while scrolling (owner, 12-Dec-2026).
        <div data-disable-table-pagination="true" className="max-h-[calc(100vh-230px)] overflow-auto rounded border-2 border-black">
          <table className="w-full table-auto text-xs sm:text-sm">
            <thead className="sticky top-0 z-10 bg-slate-800 text-left text-[11px] font-black uppercase text-white">
              <tr>
                <th className="px-2 py-2 text-right">#</th><th className="px-2 py-2">Job No.</th><th className="px-2 py-2">Company</th><th className="px-2 py-2 min-w-[180px]">Item</th><th className="px-2 py-2">ERP</th>
                <th className="px-2 py-2 whitespace-nowrap">First Prod.</th><th className="px-2 py-2 whitespace-nowrap">Last Prod.</th><th className="px-2 py-2 text-right">Qty</th>
                {stage === "pdi" && <><th className="px-2 py-2 whitespace-nowrap">Boardline QC</th><th className="px-2 py-2 whitespace-nowrap">Printing QC</th><th className="px-2 py-2">QC Person</th></>}
                <th className="px-2 py-2 whitespace-nowrap">Pending Since</th><th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={13} className="px-2 py-6 text-center font-semibold text-slate-600">Nothing pending.</td></tr>}
              {rows.map((row, index) => (
                <tr key={`${row.productionId}-${row.jobNo}`} className="border-t border-slate-200 align-top odd:bg-white even:bg-slate-50">
                  <td className="px-2 py-1.5 text-right text-slate-500">{index + 1}</td>
                  <td className="px-2 py-1.5 font-bold whitespace-nowrap" title={row.jobNo}>{shortJob(row.jobNo)}</td>
                  <td className="px-2 py-1.5">{row.partyName}</td>
                  <td className="px-2 py-1.5 break-words">{row.itemName}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{row.erp}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{fmtDate(row.firstDate)}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{fmtDate(row.lastDate)}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">{qtyFmt(row.qty)}</td>
                  {stage === "pdi" && <><td className="px-2 py-1.5 whitespace-nowrap">{fmt(row.boardlineQcAt)}</td><td className="px-2 py-1.5 whitespace-nowrap">{row.printingQcAt ? fmt(row.printingQcAt) : "Plain job"}</td><td className="px-2 py-1.5">{row.qcPerson}</td></>}
                  <td className="px-2 py-1.5 font-bold text-amber-800 whitespace-nowrap">{age(stage === "pdi" ? (row.printingQcAt || row.boardlineQcAt || row.lastDate) : row.firstDate)}</td>
                  <td className="px-2 py-1.5"><Link to={config.form} className="whitespace-nowrap rounded bg-black px-2 py-1 text-xs font-bold text-white">{config.button}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default QcPendingJobs;
