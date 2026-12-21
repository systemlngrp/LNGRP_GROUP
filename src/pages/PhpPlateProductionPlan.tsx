import { Fragment, useMemo, useState } from "react";
import { Download, FileText, Pencil, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { Select } from "../components/Select";
import { SendReportWhatsappButton } from "../components/SendReportWhatsappButton";
import { usePageDataStatus } from "../components/DataLoadingBoundary";
import { exportsAllowed } from "../lib/exportPolicy";
import { formatDate } from "../lib/serial";
import { getFirmOptions } from "../lib/firmDisplay";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { buildPhpPlateWorkflowJobs, computePhpPlatePlanRows, groupPhpPlatePlanByShift, phpPlatePlanTotals, type PhpPlatePlanRow, type PhpPlateSource } from "../lib/phpPlatePlan";
import { buildReportPdf, phpPlatePlanPdfSpec } from "../lib/reports/whatsappReports";
import type { Company, Firm, Order, OrderSchedule, Production } from "../types";

const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
const qty = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const shortNo = (value: string) => value.match(/(\d{2}-\d{2}\/[^/]+)$/)?.[1] || value || "-";
const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const STATUS_CLASS: Record<PhpPlatePlanRow["status"], string> = {
  Pending: "bg-amber-100 text-amber-800",
  "In Progress": "bg-sky-100 text-sky-800",
  Complete: "bg-emerald-100 text-emerald-800",
};

/** PHP / Plate Production Plan for one Plan Date: Shift, then Sequence (like the FG Production Plan). */
export function PhpPlateProductionPlan({ source }: { source: PhpPlateSource }) {
  const label = source === "PHP" ? "PHP" : "Plate";
  const reportKey = source === "PHP" ? "php-production-plan" : "plate-production-plan";
  const [sourceJobs, , , { refresh: refreshSourceJobs }] = useData<Production>(source === "PHP" ? "php_job_master" : "plate_job_master", [], { firmScope: "all", storageKey: source === "PHP" ? "php-job-master-all-firms" : "plate-job-master-all-firms" });
  const [fgProductions] = useData<Production>("productions", [], { firmScope: "all", storageKey: "productions-all-firms" });
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const [orders] = useData<Order>("orders", [], { firmScope: "all" });
  const [companies] = useData<Company>("companies", [], { firmScope: "all", storageKey: "companies-all-firms" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all", storageKey: "firms-all" });
  const { itemsBySource } = useOrderItemCatalog();
  const { loading } = usePageDataStatus();
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const sourceJobIds = useMemo(() => new Set(sourceJobs.map((job) => job.id)), [sourceJobs]);
  // Owner, 21-Dec-2026: Admin edits a PHP / Plate job's plan qty, capped at schedule qty x sets per box (server checks too).
  type QtyLimit = { scheduleNo: string; scheduleQty: number; setsPerBox: number; allowed: number; otherQty: number; maxQty: number };
  const [qtyEdit, setQtyEdit] = useState<{ id: string; jobNo: string; erp: string; current: number; limit: QtyLimit | null; loading: boolean; qty: string; reason: string; saving: boolean; error: string } | null>(null);
  const apiSource = source === "PHP" ? "php" : "plate";
  const authHeaders = (): Record<string, string> => { const t = window.localStorage.getItem("authToken") || ""; return t ? { Authorization: `Bearer ${t}` } : {}; };
  const openQtyEdit = async (row: PhpPlatePlanRow) => {
    setQtyEdit({ id: row.job.id, jobNo: row.jobNo, erp: row.erp || "", current: Number(row.plannedQty) || 0, limit: null, loading: true, qty: String(row.plannedQty ?? ""), reason: "", saving: false, error: "" });
    try {
      const r = await fetch(`/api/php-plate-jobs/${apiSource}/${row.job.id}/plan-qty-limit`, { headers: authHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not load the schedule limit.");
      setQtyEdit((e) => e && { ...e, loading: false, limit: d.limit, error: d.limit ? "" : "This job has no schedule, so its qty can't be edited here." });
    } catch (err) {
      setQtyEdit((e) => e && { ...e, loading: false, error: (err as Error).message });
    }
  };
  const saveQtyEdit = async () => {
    if (!qtyEdit) return;
    const value = Number(qtyEdit.qty);
    if (!(value > 0)) { setQtyEdit({ ...qtyEdit, error: "Enter a plan qty above 0." }); return; }
    if (qtyEdit.limit && value > qtyEdit.limit.maxQty) { setQtyEdit({ ...qtyEdit, error: `Max ${qtyEdit.limit.maxQty.toLocaleString("en-IN")} – schedule ${qtyEdit.limit.scheduleQty.toLocaleString("en-IN")} x ${qtyEdit.limit.setsPerBox} per box, other jobs ${qtyEdit.limit.otherQty.toLocaleString("en-IN")}.` }); return; }
    if (!qtyEdit.reason.trim()) { setQtyEdit({ ...qtyEdit, error: "Enter a reason." }); return; }
    setQtyEdit({ ...qtyEdit, saving: true, error: "" });
    try {
      const r = await fetch(`/api/php-plate-jobs/${apiSource}/${qtyEdit.id}/plan-qty`, { method: "PATCH", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ qty: value, reason: qtyEdit.reason.trim() }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not save.");
      setQtyEdit(null);
      await refreshSourceJobs();
    } catch (err) {
      setQtyEdit((e) => e && { ...e, saving: false, error: (err as Error).message });
    }
  };
  const allowExports = exportsAllowed();

  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [firmFilter, setFirmFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [shiftFilter, setShiftFilter] = useState("");
  const [methodologyFilter, setMethodologyFilter] = useState("");
  const [search, setSearch] = useState("");

  const jobs = useMemo(() => buildPhpPlateWorkflowJobs(source, sourceJobs, fgProductions), [fgProductions, source, sourceJobs]);
  const sourceItems = useMemo(() => (itemsBySource as any)[source] || [], [itemsBySource, source]);
  // Every job for the date (dropdown choices), then with the filters (same code as the WhatsApp PDF).
  const dayRows = useMemo(
    () => computePhpPlatePlanRows({ source, date: selectedDate, jobs, schedules, orders, companies, firms, sourceItems }),
    [companies, firms, jobs, orders, schedules, selectedDate, source, sourceItems]
  );
  const filtered = useMemo(() => computePhpPlatePlanRows({
    source, date: selectedDate, jobs, schedules, orders, companies, firms, sourceItems,
    filters: { firm: firmFilter, company: companyFilter, item: itemFilter, shift: shiftFilter, methodology: methodologyFilter },
  }), [companies, companyFilter, firmFilter, firms, itemFilter, jobs, methodologyFilter, orders, schedules, selectedDate, shiftFilter, source, sourceItems]);
  const rows = useMemo(() => {
    const words = searchWords(search);
    if (!words.length) return filtered;
    return filtered.filter((row) => matchesTableSearch([row.jobNo, row.firmName, row.companyName, row.itemName, row.mainErp, row.erp, row.methodology, row.shift, row.status, row.sequence], words));
  }, [filtered, search]);
  const totals = useMemo(() => phpPlatePlanTotals(rows), [rows]);
  const groups = useMemo(() => groupPhpPlatePlanByShift(rows), [rows]);

  const options = (values: string[]) => Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }));
  const firmOptions = useMemo(() => {
    const ids = new Set(dayRows.map((row) => row.firmId).filter(Boolean));
    return getFirmOptions(firms).filter((option) => ids.has(String(option.value)));
  }, [dayRows, firms]);
  const companyOptions = useMemo(() => options(dayRows.map((row) => row.companyName)), [dayRows]);
  const itemOptions = useMemo(() => options(dayRows.map((row) => row.itemName)), [dayRows]);
  const shiftOptions = useMemo(() => options(dayRows.map((row) => row.shift)), [dayRows]);
  const methodologyOptions = useMemo(() => options(dayRows.map((row) => row.methodology)), [dayRows]);
  const hasFilters = Boolean(firmFilter || companyFilter || itemFilter || shiftFilter || methodologyFilter || search.trim());
  const clearFilters = () => { setFirmFilter(""); setCompanyFilter(""); setItemFilter(""); setShiftFilter(""); setMethodologyFilter(""); setSearch(""); };

  const handlePdf = () => {
    if (!rows.length) return;
    buildReportPdf(phpPlatePlanPdfSpec(reportKey, rows, selectedDate)).save(`${label}_Production_Plan_${selectedDate}.pdf`);
  };
  const handleExcel = async () => {
    if (!rows.length) return;
    const xlsxModule: any = await import("xlsx-js-style");
    const XLSX = xlsxModule.utils ? xlsxModule : xlsxModule.default;
    const spec = phpPlatePlanPdfSpec(reportKey, rows, selectedDate);
    const aoa: (string | number)[][] = [[spec.title], [spec.subtitle], spec.head, ...spec.body, spec.foot || []];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const lastCol = spec.head.length - 1;
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }, { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } }];
    ws["!cols"] = spec.head.map((header) => ({ wch: /Company|Item/.test(header) ? 32 : Math.max(8, header.length + 2) }));
    ws["!freeze"] = { xSplit: 0, ySplit: 3 };
    const thin = { style: "thin", color: { rgb: "000000" } };
    const style = (bold: boolean, fill?: string) => ({ font: { name: "Arial", sz: 9, bold }, alignment: { vertical: "center", wrapText: true }, border: { top: thin, bottom: thin, left: thin, right: thin }, ...(fill ? { fill: { patternType: "solid", fgColor: { rgb: fill } } } : {}) });
    const set = (r: number, c: number, s: any) => { const ref = XLSX.utils.encode_cell({ r, c }); if (!ws[ref]) ws[ref] = { t: "s", v: "" }; ws[ref].s = s; };
    set(0, 0, { font: { name: "Arial", sz: 14, bold: true }, alignment: { horizontal: "center" } });
    set(1, 0, { font: { name: "Arial", sz: 10, bold: true }, alignment: { horizontal: "center" } });
    const groupRows = new Set(spec.groupRows || []);
    for (let c = 0; c <= lastCol; c += 1) set(2, c, style(true, "D9E1F2"));
    spec.body.forEach((_, index) => { for (let c = 0; c <= lastCol; c += 1) set(3 + index, c, style(groupRows.has(index), groupRows.has(index) ? "E2E8F0" : undefined)); });
    for (let c = 0; c <= lastCol; c += 1) set(3 + spec.body.length, c, style(true, "D9E1F2"));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${label} Production Plan`);
    XLSX.writeFile(wb, `${label}_Production_Plan_${selectedDate}.xlsx`);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b border-black pb-2">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">{label} Production Plan</h2>
        <div data-header-action="true" className="flex flex-wrap items-center justify-end gap-3">
          <div className="flex items-center gap-2">
            <label className="text-sm font-bold uppercase text-black">Plan Date:</label>
            <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value || todayKey())} className="rounded border-2 border-black p-1 text-sm focus:border-indigo-600 focus:outline-none" />
          </div>
          {allowExports ? (
            <>
              <button type="button" data-export="excel" onClick={() => void handleExcel()} disabled={!rows.length} title="Download Excel" className="inline-flex items-center gap-2 rounded border border-emerald-700 px-3 py-1.5 text-sm font-bold uppercase tracking-tight text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"><Download size={16} /><span>Excel</span></button>
              <button type="button" data-export="pdf" onClick={handlePdf} disabled={!rows.length} title="Download PDF" className="inline-flex items-center gap-2 rounded border border-red-700 px-3 py-1.5 text-sm font-bold uppercase tracking-tight text-red-700 hover:bg-red-50 disabled:opacity-40"><FileText size={16} /><span>PDF</span></button>
            </>
          ) : null}
          <SendReportWhatsappButton
            report={reportKey}
            title={`${label} Production Plan`}
            loading={loading}
            disabled={!rows.length}
            buildRequest={() => ({ date: selectedDate, filters: { firm: firmFilter, company: companyFilter, item: itemFilter, shift: shiftFilter, methodology: methodologyFilter }, label: formatDate(selectedDate) })}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-4">
        {[
          { label: "Jobs", value: String(totals.jobs), tone: "from-indigo-500 to-indigo-700" },
          { label: "Planned Qty", value: qty(totals.planned), tone: "from-emerald-500 to-emerald-700" },
          { label: "Produced", value: qty(totals.produced), tone: "from-sky-500 to-sky-700" },
          { label: "Balance", value: qty(totals.balance), tone: "from-orange-500 to-orange-700" },
        ].map((tile) => (
          <div key={tile.label} className={`rounded-xl border-2 border-black bg-gradient-to-br ${tile.tone} p-3 text-white shadow`}>
            <div className="text-[10px] font-black uppercase tracking-widest">{tile.label}</div>
            <div className="text-xl font-black">{tile.value}</div>
          </div>
        ))}
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="h-[34px] w-full rounded border-2 border-black pl-9 pr-3 text-sm" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <div className="min-w-0"><span className={LABEL}>Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Company</span><Select compact value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Shift</span><Select compact value={shiftFilter} onChange={setShiftFilter} options={shiftOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Methodology</span><Select compact value={methodologyFilter} onChange={setMethodologyFilter} options={methodologyOptions} placeholder="All" /></div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div data-disable-table-pagination="true" className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="min-w-[1100px] w-full border-collapse text-sm">
          <thead className="bg-slate-900 text-xs uppercase text-white">
            <tr>
              {["Seq", "Shift", "Job No", "Firm", "Company", `${label} Item`, "Main ERP", `${label} ERP`, "Methodology", "Planned", "Produced", "Balance", "Status"].map((header) => (
                <th key={header} className={`border border-black px-3 py-2 ${["Planned", "Produced", "Balance"].includes(header) ? "text-right" : "text-left"}`}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length ? (
              <tr><td colSpan={13} className="px-3 py-10 text-center font-bold text-slate-500">{loading ? "Loading…" : `No ${label} jobs scheduled for ${formatDate(selectedDate)}.`}</td></tr>
            ) : groups.map((group) => {
              const groupTotals = phpPlatePlanTotals(group.rows);
              return (
                <Fragment key={group.shift}>
                  <tr className="bg-slate-200"><td colSpan={13} className="border border-black px-3 py-1.5 text-xs font-black uppercase">{formatDate(selectedDate)} · {group.shift} Shift</td></tr>
                  {group.rows.map((row) => (
                    <tr key={`${row.job.id}-${row.jobNo}`} className="hover:bg-slate-50">
                      <td className="border border-black px-3 py-2 font-black">{row.sequence === null ? <span className="text-xs font-bold text-red-600">No sequence</span> : row.sequence}</td>
                      <td className="border border-black px-3 py-2">{row.shift}</td>
                      <td className="border border-black px-3 py-2 font-bold">{shortNo(row.jobNo)}</td>
                      <td className="border border-black px-3 py-2">{row.firmName}</td>
                      <td className="border border-black px-3 py-2">{row.companyName || "-"}</td>
                      <td className="border border-black px-3 py-2">{row.itemName || "-"}</td>
                      <td className="border border-black px-3 py-2">{row.mainErp || "-"}</td>
                      <td className="border border-black px-3 py-2 font-bold">{row.erp || "-"}</td>
                      <td className="border border-black px-3 py-2">{row.methodology || "-"}</td>
                      <td className="border border-black px-3 py-2 text-right whitespace-nowrap">{qty(row.plannedQty)}{isAdmin && sourceJobIds.has(row.job.id) ? <button type="button" title="Edit plan qty" onClick={() => void openQtyEdit(row)} className="ml-2 inline-flex rounded border border-blue-700 p-0.5 align-middle text-blue-700 hover:bg-blue-50"><Pencil className="h-3 w-3" /></button> : null}</td>
                      <td className="border border-black px-3 py-2 text-right">{qty(row.producedQty)}</td>
                      <td className="border border-black px-3 py-2 text-right font-bold">{qty(row.balanceQty)}</td>
                      <td className="border border-black px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-black ${STATUS_CLASS[row.status]}`}>{row.status}</span></td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-black">
                    <td colSpan={9} className="border border-black px-3 py-1.5 text-xs uppercase">{group.shift} total · {groupTotals.jobs} jobs</td>
                    <td className="border border-black px-3 py-1.5 text-right">{qty(groupTotals.planned)}</td>
                    <td className="border border-black px-3 py-1.5 text-right">{qty(groupTotals.produced)}</td>
                    <td className="border border-black px-3 py-1.5 text-right">{qty(groupTotals.balance)}</td>
                    <td className="border border-black px-3 py-1.5" />
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
          {rows.length ? (
            <tfoot>
              <tr className="bg-indigo-100 font-black">
                <td colSpan={9} className="border border-black px-3 py-2 uppercase">Total · {totals.jobs} jobs</td>
                <td className="border border-black px-3 py-2 text-right">{qty(totals.planned)}</td>
                <td className="border border-black px-3 py-2 text-right">{qty(totals.produced)}</td>
                <td className="border border-black px-3 py-2 text-right">{qty(totals.balance)}</td>
                <td className="border border-black px-3 py-2" />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {qtyEdit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !qtyEdit.saving && setQtyEdit(null)}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5" onClick={(event) => event.stopPropagation()}>
            <h2 className="mb-1 text-lg font-black uppercase">Edit {label} Plan Qty</h2>
            <p className="mb-3 text-xs font-bold text-slate-600">{qtyEdit.jobNo} · {qtyEdit.erp}</p>
            {qtyEdit.loading ? <p className="text-sm font-bold">Loading schedule…</p> : qtyEdit.limit ? (
              <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold">
                <span>Schedule</span><span className="text-right">{qtyEdit.limit.scheduleNo || "-"}</span>
                <span>Schedule qty (boxes)</span><span className="text-right">{qtyEdit.limit.scheduleQty.toLocaleString("en-IN")}</span>
                <span>Sets per box</span><span className="text-right">{qtyEdit.limit.setsPerBox}</span>
                <span>Allowed ({label.toLowerCase()} qty)</span><span className="text-right">{qtyEdit.limit.allowed.toLocaleString("en-IN")}</span>
                <span>Other jobs, same item</span><span className="text-right">{qtyEdit.limit.otherQty.toLocaleString("en-IN")}</span>
                <span className="text-emerald-700">Max for this job</span><span className="text-right text-emerald-700">{qtyEdit.limit.maxQty.toLocaleString("en-IN")}</span>
              </div>
            ) : null}
            {qtyEdit.limit ? (
              <>
                <label className="mb-1 block text-xs font-black uppercase">New plan qty (now {qtyEdit.current.toLocaleString("en-IN")})</label>
                <input type="number" min={1} max={qtyEdit.limit.maxQty} className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={qtyEdit.qty} onChange={(event) => setQtyEdit({ ...qtyEdit, qty: event.target.value, error: "" })} />
                <label className="mb-1 block text-xs font-black uppercase">Reason</label>
                <input className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={qtyEdit.reason} onChange={(event) => setQtyEdit({ ...qtyEdit, reason: event.target.value, error: "" })} />
              </>
            ) : null}
            {qtyEdit.error ? <p className="mb-3 text-sm font-bold text-red-700">{qtyEdit.error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={qtyEdit.saving} onClick={() => setQtyEdit(null)} className="rounded border border-black px-4 py-2 text-sm font-black">Cancel</button>
              {qtyEdit.limit ? <button type="button" disabled={qtyEdit.saving} onClick={() => void saveQtyEdit()} className="rounded border border-black bg-blue-700 px-4 py-2 text-sm font-black text-white disabled:opacity-60">{qtyEdit.saving ? "Saving..." : "Save"}</button> : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PhpProductionPlan() {
  return <PhpPlateProductionPlan source="PHP" />;
}

export function PlateProductionPlan() {
  return <PhpPlateProductionPlan source="PLATE" />;
}
