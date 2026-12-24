import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { Download, Eye, EyeOff, FileText, Pencil, Search } from "lucide-react";
import { AddToOpeningDialog } from "../components/AddToOpeningDialog";
import { SummaryJobCorrection } from "../components/SummaryJobCorrection";
import { userDashboardName } from "../lib/dashboardName";
import { downloadSummaryExcel, downloadSummaryPdf, type SummaryExportInput } from "../lib/summarySheetExport";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useNpdItems } from "../hooks/useNpdItems";
import { computeSummarySheetRows, isoDateText, n, s } from "../lib/reports/summarySheet";
import type { PreAppDispatch, SummaryRow } from "../lib/reports/summarySheet";
import { useServerReport } from "../hooks/useServerReport";
import { computeSummarySheetSections, type SalesTargetFigures, monthStartKey, localDayKey, summarySheetCellClass } from "../lib/reports/summarySheetTiles";
import type { SummarySheetExtras, SummaryTile, SummaryTileSection } from "../lib/reports/summarySheetTiles";
import { realizationCellClass } from "../lib/jobCellColors";
import { findRealizationTargetForDate, parseRealizationTargets } from "../lib/realizationTargets";
import { ClientPagination } from "../components/ClientPagination";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { displayJobNo } from "../lib/jobNumber";
import { useAuth } from "../auth/AuthContext";
import { refreshSummarySheetUserColumns, useSummarySheetUserColumns } from "../hooks/useSummarySheetUserColumns";
import { MultiSelect } from "../components/MultiSelect";
import type { Company, DispatchPlan, Firm, Invoice, InvoiceLineItem, LoadingSlip, Order, OrderSchedule, PreDispatchInspection, Production, ProductionProcessing, Setting, Truck } from "../types";

const QC_RECORD_COLUMNS = ["Artwork","Spec","File No.","Index No","Sample Zone No","Sample No.","Block Location","Block No.","Sample Location","Sample No. (Control)"] as const;
const QC_LIVE_COLUMNS = ["SAMPLING PLAN QTY","Required Size","Check 1","Check 2","Check 3","Check 4","Required Cutting Size","Cutting Check 1","Cutting Check 2","Cutting Check 3","Cutting Check 4","Required B.GSM","BGSM MIN","BGSM MAX","GSM Check 1","GSM Check 2","GSM Check 3","GSM Check 4","PLY","Flute Check","Moisture Check","Board Thickness Achieved","BS Achieved","Board Weight Achieved (Grams)"] as const;
const QC_SUMMARY_COLUMNS = [...QC_RECORD_COLUMNS, ...QC_LIVE_COLUMNS] as const;
const COLUMNS = [
  // Keep the report readable in the same order users work through a job:
  // identity, production, dispatch/loading, stock/status, and finance/audit.
  "Sl No", "Job No.", "Date", "Party Name", "Item Name", "ERP",
  ...QC_RECORD_COLUMNS, ...QC_LIVE_COLUMNS,
  "Planned Qty", "Job Weight", "Meter", "Cutting Size", "UPS", "Sheets prdcd", "Plate per box",
  "Boardline Prod.", "Printing prod.", "PPR Rqd.", "PPR Used", "Paper Wastage", "Boardline Wastage", "Printing Wastage",
  "Realization / kg", "Actual Realization / kg",
  // Dispatch (invoiced, per invoice) 1-6, then Loading (slips) 1-6, then Invoice 1-6.
  "Total Dispatch", "Dispatch Qty 1", "Dispatch Date 1", "Dispatch Qty 2", "Dispatch Date 2", "Dispatch Qty 3", "Dispatch Date 3", "Dispatch Qty 4", "Dispatch Date 4", "Dispatch Qty 5", "Dispatch Date 5", "Dispatch Qty 6", "Dispatch Date 6",
  "Total Loading", "Loading No 1", "Loading Date 1", "Loading Qty 1", "Vehicle 1", "Loading No 2", "Loading Date 2", "Loading Qty 2", "Vehicle 2", "Loading No 3", "Loading Date 3", "Loading Qty 3", "Vehicle 3", "Loading No 4", "Loading Date 4", "Loading Qty 4", "Vehicle 4", "Loading No 5", "Loading Date 5", "Loading Qty 5", "Vehicle 5", "Loading No 6", "Loading Date 6", "Loading Qty 6", "Vehicle 6",
  "Total Invoice Value", "Invoice No. 1", "Invoice Value 1", "Invoice No. 2", "Invoice Value 2", "Invoice No. 3", "Invoice Value 3", "Invoice No. 4", "Invoice Value 4", "Invoice No. 5", "Invoice Value 5", "Invoice No. 6", "Invoice Value 6",
  "FG Stock", "FG LEFT", "Update Wastage", "Status", "Temporary Close", "Close Date", "Job Closed", "Remarks",
  "Board QC", "Print QC", "PDI REPORT", "COA",
  "Rate", "Sale Value", "wip value",
  "Customer Complaint", "Timestamp",
] as const;
// Black separator lines before columns (Admin sets them for everyone). Default = the Google sheet's lines.
type SeparatorWidth = "thin" | "thick";
const DEFAULT_SEPARATORS: Record<string, SeparatorWidth> = { Meter: "thin", "PPR Rqd.": "thin", "Total Dispatch": "thick" };
const SEPARATOR_PX: Record<SeparatorWidth, number> = { thin: 2, thick: 4 };
// Columns only Admin sees (never offered to other users).
const ADMIN_ONLY_COLUMNS = new Set<string>(["Temporary Close"]);
const SUMMARY_SECTIONS = [
  { label: "JOB & QC", start: "Sl No", end: "Board Weight Achieved (Grams)" },
  { label: "PRODUCTION", start: "Planned Qty", end: "Actual Realization / kg" },
  { label: "DISPATCH & LOADING", start: "Total Dispatch", end: "Invoice Value 6" },
  { label: "STOCK & STATUS", start: "FG Stock", end: "Remarks" },
  { label: "QC & DOCUMENTS", start: "Board QC", end: "COA" },
  { label: "FINANCE & REMARKS", start: "Rate", end: "Timestamp" },
] as const;
const SUMMARY_SHEET_TABLES = ["productions", "production_processing", "orders", "orders_schedule", "dispatch_plans", "loading_slips", "invoices", "invoice_line_items", "trucks", "companies", "firms", "npd", "pre_app_dispatches", "pre_dispatch_inspections", "boardline_qc_checks", "printing_qc_checks"];
// Display names (the data keeps its field names, so saved column choices still match).
const COLUMN_DISPLAY: Record<string, string> = {};
const columnTitle = (column: string) => COLUMN_DISPLAY[column] || column;
const SUMMARY_HIDDEN_COLUMNS_KEY = "summary-sheet-hidden-columns";
const SUMMARY_FREEZE_KEY = "summary-sheet-freeze-column";
const FREEZE_OPTIONS = ["Job No.", "Date", "Party Name", "Item Name", "ERP", "Planned Qty"];
// Frozen name columns are kept narrow (text wraps) so the frozen part stays small.
const FROZEN_NARROW = new Set(["Party Name", "Item Name"]);
const FROZEN_NARROW_WIDTH = 170;

const NUMERIC_COLUMNS = new Set([
  "Sl No", "Planned Qty", "Job Weight", "Meter", "UPS", "Sheets prdcd", "Plate per box", "Boardline Prod.", "Printing prod.",
  "PPR Rqd.", "PPR Used", "Paper Wastage", "Boardline Wastage", "Printing Wastage", "Realization / kg", "Actual Realization / kg",
  "Dispatched Qty", "Dispatched Qty (3 slips)", "Total Dispatch", "Dispatch Qty 1", "Dispatch Qty 2", "Dispatch Qty 3", "Dispatch Qty 4", "Dispatch Qty 5", "Dispatch Qty 6", "Invoice Value 4", "Invoice Value 5", "Invoice Value 6", "Total Loading", "Total Invoice Value", "Loading Qty 1", "Loading Qty 2", "Loading Qty 3", "Loading Qty 4", "Loading Qty 5", "Loading Qty 6", "FG Stock", "FG LEFT", "FINAL FG LEFT", "App Stock", "Rate",
  "Sale Value", "Sale Value (3 slips)", "Value", "App sale value", "Invoice Value 1", "Invoice Value 2", "Invoice Value 3", "wip value",
  "Pre-App Dispatched Qty", "Pre-App Sale Value", "Dispatched Qty incl. Pre-App", "Dispatched Qty incl. Pre-App (3 slips)", "Sale Value incl. Pre-App", "Sale Value incl. Pre-App (3 slips)",
]);
const CENTER_COLUMNS = new Set([
  "Date", "Dispatch Date", "Invoice Date 1", "Invoice Date 2", "Invoice Date 3", "Loading Date 1", "Loading Date 2", "Loading Date 3", "Loading Date 4", "Loading Date 5", "Loading Date 6",
  "Dispatch Date 1", "Dispatch Date 2", "Dispatch Date 3", "Dispatch Date 4", "Dispatch Date 5", "Dispatch Date 6",
  "Status", "Close Date", "Job Closed", "Dispatched From FG", "PDI REPORT",
  "Pre-App Invoice Date", "Invoice Date 1 incl. Pre-App",
]);
const DATE_COLUMNS = new Set([
  "Date", "Dispatch Date", "Invoice Date 1", "Invoice Date 2", "Invoice Date 3", "Loading Date 1", "Loading Date 2", "Loading Date 3", "Loading Date 4", "Loading Date 5", "Loading Date 6", "Close Date", "Timestamp",
  "Dispatch Date 1", "Dispatch Date 2", "Dispatch Date 3", "Dispatch Date 4", "Dispatch Date 5", "Dispatch Date 6",
  "Pre-App Invoice Date", "Invoice Date 1 incl. Pre-App",
]);
// Columns added up in the TOTAL row of the downloads (quantities and values, not rates).
const TOTAL_COLUMNS = new Set([
  "Planned Qty", "Job Weight", "Meter", "Sheets prdcd", "Boardline Prod.", "Printing prod.", "PPR Rqd.", "PPR Used",
  "Paper Wastage", "Boardline Wastage", "Printing Wastage",
  "Total Dispatch", "Dispatch Qty 1", "Dispatch Qty 2", "Dispatch Qty 3", "Dispatch Qty 4", "Dispatch Qty 5", "Dispatch Qty 6",
  "Total Loading", "Loading Qty 1", "Loading Qty 2", "Loading Qty 3", "Loading Qty 4", "Loading Qty 5", "Loading Qty 6",
  "Total Invoice Value", "Invoice Value 1", "Invoice Value 2", "Invoice Value 3", "Invoice Value 4", "Invoice Value 5", "Invoice Value 6",
  "FG Stock", "FG LEFT", "Update Wastage", "Sale Value", "wip value",
]);
const columnAlignment = (column: string) => NUMERIC_COLUMNS.has(column) ? "text-right" : CENTER_COLUMNS.has(column) ? "text-center" : "text-left";
const displayDate = (value: unknown) => {
  const iso = isoDateText(value);
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
};

// "26-27/11053" -> "26-27/0000011053" so serials sort as numbers within a financial year.
const jobNoSortKey = (value: unknown) => {
  const shown = displayJobNo(value);
  const match = shown.match(/^(\d{2}-\d{2})\/(\d+)$/);
  return match ? `${match[1]}/${match[2].padStart(10, "0")}` : shown;
};

// "LNCB-2/JOB/26-27/11053" -> "11053" (other numbers are shown as they are).
const jobSerial = (value: unknown) => {
  const shown = displayJobNo(value);
  const match = shown.match(/^\d{2}-\d{2}\/(\d+)$/);
  return match ? match[1] : shown;
};

const isZeroDisplay = (value: unknown) => {
  if (typeof value === "number") return value === 0 || !Number.isFinite(value);
  const text = String(value ?? "").trim();
  return /^[₹\s]*[-+]?0+(?:[.,]0+)?\s*%?$/.test(text);
};

// Admin: click a Remarks cell to type; it saves when you click away (like Google Sheets).
// Enter also saves, Alt+Enter adds a new line, Esc undoes the edit.
// Owner, 17-Dec-2026: Summary Sheet › Update Wastage. Total on top, past slip wastage, then a
// spreadsheet-style box (Admin): type, Enter / Tab / click away saves; Enter jumps to the next row.
function WastageCell({ row, isAdmin, onSaved }: { row: any; isAdmin: boolean; onSaved: (id: string, qty: number) => void }) {
  const id = s(row.__productionId);
  const sheet = n(row.__sheetWastage);
  const slip = n(row.__slipWastage);
  const [draft, setDraft] = useState(sheet ? String(sheet) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => { setDraft(sheet ? String(sheet) : ""); }, [sheet]);
  const save = async () => {
    const qty = draft.trim() === "" ? 0 : Number(draft);
    if (!Number.isFinite(qty) || qty < 0) { setError("0 or more"); return; }
    if (Math.abs(qty - sheet) < 0.0001) { setError(""); return; }
    const left = n(row["FG LEFT"]);
    if (qty - sheet > left + 0.0001) { setError(`Only ${left.toLocaleString("en-IN")} FG left`); setDraft(sheet ? String(sheet) : ""); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/productions/${encodeURIComponent(id)}/summary-wastage`, { method: "PATCH", headers: { "Content-Type": "application/json", ...getDataAuthHeaders(true) }, body: JSON.stringify({ qty, reason: "Entered on Summary Sheet" }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Not saved");
      onSaved(id, qty);
      setSaved(true); window.setTimeout(() => setSaved(false), 1500);
    } catch (e) { setError((e as Error).message); setDraft(sheet ? String(sheet) : ""); } finally { setBusy(false); }
  };
  const nextBox = (el: HTMLInputElement, step: number) => {
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-wastage-box]"));
    const at = boxes.indexOf(el);
    const target = boxes[at + step];
    if (target) { target.focus(); target.select(); } else el.blur();
  };
  return <div className="min-w-[110px] space-y-0.5 whitespace-normal text-left">
    <div className="text-sm font-black">Total: {(slip + sheet).toLocaleString("en-IN")}</div>
    <div className="text-[10px] text-slate-600" title={s(row.__slipWastageRefs)}>Slip: <b>{slip.toLocaleString("en-IN")}</b>{s(row.__slipWastageRefs) ? <span className="ml-1">({s(row.__slipWastageRefs)})</span> : null}</div>
    {isAdmin && id ? <input
      data-wastage-box
      type="number"
      min={0}
      step="any"
      value={draft}
      placeholder="0"
      onChange={(e) => { setDraft(e.target.value); setError(""); }}
      onFocus={(e) => e.target.select()}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); nextBox(e.currentTarget, 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); nextBox(e.currentTarget, -1); }
        else if (e.key === "Escape") { setDraft(sheet ? String(sheet) : ""); e.currentTarget.blur(); }
      }}
      title="Wastage for this job (counts as loading wastage). Enter = save and go to next row."
      className={`w-[60%] rounded-none border px-1 py-0.5 text-right text-xs font-bold outline-none focus:border-2 focus:border-blue-600 ${error ? "border-red-600 bg-red-50" : saved ? "border-green-600 bg-green-50" : "border-slate-400 bg-white"}`}
    /> : <div className="text-[10px] text-slate-600">Sheet: <b>{sheet.toLocaleString("en-IN")}</b></div>}
    {busy ? <div className="text-[10px] font-bold text-slate-500">Saving…</div> : error ? <div className="text-[10px] font-bold text-red-700">{error}</div> : null}
  </div>;
}

function RemarksCell({ productionId, value, onSaved }: { productionId: string; value: string; onSaved: (id: string, text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  const start = () => { setDraft(value); setError(""); cancelled.current = false; setEditing(true); };
  const save = async (text: string) => {
    setEditing(false);
    if (text.trim() === value.trim()) return;
    setSaving(true);
    setError("");
    onSaved(productionId, text.trim()); // show at once
    try {
      const response = await fetch(`/api/productions/${encodeURIComponent(productionId)}/remarks`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getDataAuthHeaders(true) },
        body: JSON.stringify({ remarks: text.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Not saved");
      onSaved(productionId, s(result.remarks ?? text.trim()));
    } catch (cause) {
      onSaved(productionId, value); // put the old text back
      setError(cause instanceof Error ? cause.message : "Not saved");
    } finally { setSaving(false); }
  };
  if (!editing) {
    return <div role="button" tabIndex={0} onClick={start} onKeyDown={(event) => { if (event.key === "Enter" || event.key === "F2") { event.preventDefault(); start(); } }} title="Click to edit Remarks" className="min-h-[20px] w-full cursor-text whitespace-pre-wrap text-left">
      {value || <span className="text-slate-300">&nbsp;</span>}
      {saving ? <div className="text-[10px] font-bold text-slate-500">Saving…</div> : null}
      {error ? <div className="text-[10px] font-bold text-red-700">{error} – click to try again</div> : null}
    </div>;
  }
  return <textarea autoFocus rows={3} maxLength={1000} value={draft}
    onChange={(event) => setDraft(event.target.value)}
    onFocus={(event) => { const end = event.target.value.length; event.target.setSelectionRange(end, end); }}
    onBlur={() => { if (cancelled.current) { cancelled.current = false; setEditing(false); return; } void save(draft); }}
    onKeyDown={(event) => {
      if (event.key === "Escape") { cancelled.current = true; event.currentTarget.blur(); }
      else if (event.key === "Enter" && event.altKey) {
        event.preventDefault();
        const el = event.currentTarget; const at = el.selectionStart;
        const next = `${draft.slice(0, at)}\n${draft.slice(el.selectionEnd)}`;
        setDraft(next);
        requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
      } else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); }
    }}
    className="w-full rounded border-2 border-indigo-600 bg-white p-1 text-[11px] font-normal text-black focus:outline-none" />;
}

// Tile boxes that need the tiles report (orders, sales, stocks...); the others add up the table rows.
const TILE_EXTRA_SECTIONS = new Set(["production", "sales", "orders", "stocks", "phpPlate"]);
// Tile boxes Admin can give a Dashboard user (whole boxes), in page order.
const TILE_SECTION_OPTIONS: Array<{ id: string; title: string }> = [
  { id: "plan", title: "Production Plan" },
  { id: "production", title: "Production Summary" },
  { id: "sales", title: "Sales" },
  { id: "orders", title: "Orders & Dispatch" },
  { id: "wastage", title: "Wastage Analysis" },
  { id: "stocks", title: "Stocks (Balance)" },
  { id: "phpPlate", title: "PHP & Plate" },
];

export function SummarySheetReport() {
  // Rows are calculated on the server; if it cannot, the lists are loaded and
  // calculated here as before. Jobs stay loaded for Close / Unclose.
  // Admin sees the full Summary Sheet. Everyone else sees it as "Dashboard": only the
  // filters and the table, with the columns Admin chose for them (no tiles, no column menu).
  const { user } = useAuth();
  // Users see their shared view as "<first name> Dashboard"; Admin sees the Summary Sheet.
  const pageTitle = user?.role === "Admin" ? "Summary Sheet" : userDashboardName(user);
  useEffect(() => {
    const previous = document.title;
    document.title = pageTitle;
    return () => { document.title = previous; };
  }, [pageTitle]);
  const isAdmin = user?.role === "Admin";
  const userSetup = useSummarySheetUserColumns(!isAdmin);
  const userColumnNames = isAdmin ? null : userSetup.columns;
  // Tile boxes Admin gave this Dashboard user (Admin sees every box).
  const userTileSections = isAdmin ? null : (userColumnNames?.length ? userSetup.tiles : []);
  const needsTileExtras = isAdmin || Boolean(userTileSections?.some((section) => TILE_EXTRA_SECTIONS.has(section)));
  const reportAllowed = isAdmin || Boolean(userColumnNames?.length);
  const serverReport = useServerReport<SummaryRow[]>("summary-sheet", {}, SUMMARY_SHEET_TABLES, reportAllowed, { minRefreshMs: 60_000 });
  // Only Admin may fall back to working the report out in the browser (that downloads every table).
  const browserFallback = isAdmin && serverReport.failed;
  // Reuse the exact live QC report calculations rather than independently recreating QC values.
  const qcReport = useServerReport<SummaryRow[]>("qc-view", {}, ["productions", "production_processing", "qc_update_records", "qc_block_records", "control_records", "boardline_qc_checks", "printing_qc_checks", "npd", "settings"], reportAllowed, { minRefreshMs: 60_000 });
  const qcByJob = useMemo(() => {
    const map = new Map<string, SummaryRow>();
    (qcReport.result || []).forEach((row) => {
      const job = s(row["Job No."]).toUpperCase();
      if (job) map.set(job, row);
    });
    return map;
  }, [qcReport.result]);
  const extrasReport = useServerReport<SummarySheetExtras>("summary-sheet-tiles", {}, ["orders", "orders_schedule", "dispatch_plans", "loading_slips", "invoices", "invoice_line_items", "npd", "materials", "material_in", "material_issue_lines", "material_firm_openings", "php_job_master", "plate_job_master"], needsTileExtras, { minRefreshMs: 60_000 });
  // Live job status / closure / remarks: only these columns are downloaded
  // (the full jobs list is ~11 MB). The full list loads only to save a
  // Close / Unclose, or when the browser has to calculate the report itself.
  const [jobStatuses] = useData<Production>("productions", [], {
    firmScope: "all",
    storageKey: "summary-sheet-job-status",
    fields: ["status", "closeBy", "closeDate", "temporaryClosed", "remarks", "date", "firmId", "firmName", "companyName", "transactionNo", "jobCardNo", "ffgTimestamp", "qty"],
    enabled: !browserFallback,
  });
  const [needFullJobs, setNeedFullJobs] = useState(false);
  const [fullProductions, setProductions, fullProductionsLoading] = useData<Production>("productions", [], { firmScope: "all", enabled: browserFallback || needFullJobs });
  const [closeOverrides, setCloseOverrides] = useState<Record<string, { closeBy: string; closeDate: string }>>({});
  const pendingCloseActions = useRef<Array<{ id: string; close: boolean }>>([]);
  // Remarks saved here: shown at once; everyone else gets them through the live job list.
  const [remarksOverrides, setRemarksOverrides] = useState<Record<string, string>>({});
  // The refreshed job list already has saved remarks (and later edits by others).
  useEffect(() => { setRemarksOverrides({}); }, [jobStatuses]);
  // Temporary Close ticks saved here: shown at once (the refreshed job list brings them too).
  const [tempOverrides, setTempOverrides] = useState<Record<string, string>>({});
  useEffect(() => { setTempOverrides({}); }, [jobStatuses]);
  const productions = useMemo(() => {
    const list = browserFallback ? fullProductions : jobStatuses;
    if (!Object.keys(closeOverrides).length && !Object.keys(tempOverrides).length) return list;
    return list.map((p) => {
      const next = closeOverrides[p.id] ? { ...p, ...closeOverrides[p.id] } : p;
      return p.id in tempOverrides ? { ...next, temporaryClosed: tempOverrides[p.id] } as Production : next;
    });
  }, [browserFallback, closeOverrides, tempOverrides, fullProductions, jobStatuses]);
  // Admin ticks / unticks Temporary Close: the job is hidden from the Summary Sheet only (not closed).
  const setTemporaryClose = async (id: string, value: boolean) => {
    if (!isAdmin || !id) return;
    setTempOverrides((current) => ({ ...current, [id]: value ? "Yes" : "" }));
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/productions/${encodeURIComponent(id)}/temporary-close`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ temporaryClosed: value }) });
      if (!response.ok) throw new Error(String((await response.json().catch(() => ({})))?.error || response.statusText));
    } catch (error) {
      setTempOverrides((current) => ({ ...current, [id]: value ? "" : "Yes" }));
      alert(`Temporary Close could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const [processing] = useData<ProductionProcessing>("production_processing", [], { firmScope: "all", enabled: browserFallback });
  const [orders] = useData<Order>("orders", [], { firmScope: "all", enabled: browserFallback });
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all", enabled: browserFallback });
  const [plans] = useData<DispatchPlan>("dispatch_plans", [], { firmScope: "all", storageKey: "summary-sheet-dispatch-plans", enabled: browserFallback });
  const [slips] = useData<LoadingSlip>("loading_slips", [], { firmScope: "all", storageKey: "summary-sheet-loading-slips", enabled: browserFallback });
  const [invoices] = useData<Invoice>("invoices", [], { firmScope: "all", storageKey: "summary-sheet-invoices", enabled: browserFallback });
  const [invoiceLines] = useData<InvoiceLineItem>("invoice_line_items", [], { firmScope: "all", storageKey: "summary-sheet-invoice-lines", enabled: browserFallback });
  const [trucks] = useData<Truck>("trucks", [], { firmScope: "all", enabled: browserFallback });
  const [preAppDispatches] = useData<PreAppDispatch>("pre_app_dispatches", [], { firmScope: "all", enabled: browserFallback });
  const [inspections] = useData<PreDispatchInspection>("pre_dispatch_inspections", [], { firmScope: "all", enabled: browserFallback });
  const [boardlineQc] = useData<any>("boardline_qc_checks", [], { firmScope: "all", enabled: browserFallback });
  const [printingQc] = useData<any>("printing_qc_checks", [], { firmScope: "all", enabled: browserFallback });
  const [companies] = useData<Company>("companies", [], { enabled: browserFallback });
  const [firms] = useData<Firm>("firms", []);
  const [settings] = useData<Setting>("settings", []);
  const stockItems = useNpdItems({ enabled: browserFallback });
  const realizationTargets = useMemo(() => parseRealizationTargets(settings[0]?.realizationPerKgTargets), [settings]);
  const [showTiles, setShowTiles] = useState(() => {
    try { return window.localStorage.getItem("summary-sheet-show-tiles") !== "no"; } catch { return true; }
  });
  useEffect(() => {
    try { window.localStorage.setItem("summary-sheet-show-tiles", showTiles ? "yes" : "no"); } catch { /* storage blocked */ }
  }, [showTiles]);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setHeaderSlot(document.getElementById("page-header-actions")), []);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // From/To dates are kept on the server per user, so they stay after a refresh and on any device.
  const datesLoaded = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("authToken") || "";
    fetch("/api/summary-sheet-dates", { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((saved) => {
        if (cancelled) return;
        if (saved) { setFrom(String(saved.from || "")); setTo(String(saved.to || "")); }
        datesLoaded.current = true;
      })
      .catch(() => { if (!cancelled) datesLoaded.current = true; });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!datesLoaded.current) return;
    if ((from && from.length !== 10) || (to && to.length !== 10)) return;
    const timer = window.setTimeout(() => {
      const token = localStorage.getItem("authToken") || "";
      fetch("/api/summary-sheet-dates", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ from, to: from && to && from > to ? "" : to }),
      }).catch(() => { /* kept on screen; saved next change */ });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [from, to]);
  // Target / Revised / Achieved / Short sales per day, pushed hourly from the Sales Analysis sheet.
  const [salesTargets, setSalesTargets] = useState<SalesTargetFigures | null>(null);
  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("authToken") || "";
    fetch("/api/sales-targets", { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((saved) => {
        if (cancelled || !saved || typeof saved.targetPerDay !== "number") return;
        setSalesTargets(saved as SalesTargetFigures);
      })
      .catch(() => { /* tiles stay blank */ });
    return () => { cancelled = true; };
  }, []);
  const [firmFilter, setFirmFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [closedFilter, setClosedFilter] = useState("Open"); // default: open jobs
  const [partyFilter, setPartyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [fgRangeFilter, setFgRangeFilter] = useState(""); // FG Stock: Negative / 0 / Up to 100 / More than 100
  // Hidden columns are remembered in this browser by column name, so a new
  // column added later shows by default and the others stay as chosen.
  const [visibleColumns, setVisibleColumns] = useState<number[]>(() => {
    try {
      const hidden = new Set<string>(JSON.parse(window.localStorage.getItem(SUMMARY_HIDDEN_COLUMNS_KEY) || "[]"));
      return COLUMNS.map((_, index) => index).filter((index) => !hidden.has(COLUMNS[index]));
    } catch {
      return COLUMNS.map((_, index) => index);
    }
  });
  useEffect(() => {
    try {
      const shown = new Set(visibleColumns);
      window.localStorage.setItem(SUMMARY_HIDDEN_COLUMNS_KEY, JSON.stringify(COLUMNS.filter((_, index) => !shown.has(index))));
    } catch { /* storage blocked */ }
  }, [visibleColumns]);
  // Frozen columns: the table's first columns up to this one stay fixed while scrolling sideways.
  const [freezeColumn, setFreezeColumn] = useState<string>(() => {
    try { return window.localStorage.getItem(SUMMARY_FREEZE_KEY) || ""; } catch { return ""; }
  });
  useEffect(() => { try { window.localStorage.setItem(SUMMARY_FREEZE_KEY, freezeColumn); } catch { /* storage blocked */ } }, [freezeColumn]);
  // Hidden columns and freeze are saved to the person's account, so phone and computer match.
  // First visit after this change: this browser's choice is uploaded.
  const viewSynced = useRef(false);
  useEffect(() => {
    let alive = true;
    const token = localStorage.getItem("authToken") || "";
    fetch("/api/summary-sheet-view", { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body) => {
        if (!alive) return;
        const view = body?.view;
        if (view && Array.isArray(view.hidden)) {
          const hidden = new Set<string>(view.hidden.map(String));
          setVisibleColumns(COLUMNS.map((_, index) => index).filter((index) => !hidden.has(COLUMNS[index])));
          setFreezeColumn(String(view.freeze || ""));
        }
        viewSynced.current = true;
        if (!view) setViewVersion((value) => value + 1); // upload this browser's choice
      })
      .catch(() => { /* offline: keep this browser's choice; not uploaded */ });
    return () => { alive = false; };
  }, []);
  const [viewVersion, setViewVersion] = useState(0);
  const firstViewSave = useRef(true);
  useEffect(() => {
    if (!viewSynced.current) return;
    if (firstViewSave.current && viewVersion === 0) { firstViewSave.current = false; return; }
    firstViewSave.current = false;
    const timer = window.setTimeout(() => {
      const shown = new Set(visibleColumns);
      const token = localStorage.getItem("authToken") || "";
      void fetch("/api/summary-sheet-view", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ hidden: COLUMNS.filter((_, index) => index > 0 && !shown.has(index)), freeze: freezeColumn }),
      }).catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [visibleColumns, freezeColumn, viewVersion]);
  const [phoneTable, setPhoneTable] = useState(false); // phones: job cards by default, full table on request
  // Phone = narrow screen, or a touch phone opened as "Desktop site" (wide layout on a small screen).
  const detectPhone = () => {
    if (typeof window === "undefined") return false;
    const narrow = window.matchMedia("(max-width: 767px)").matches;
    const touchPhone = window.matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) < 768;
    return narrow || touchPhone;
  };
  const [isPhone, setIsPhone] = useState(detectPhone);
  useEffect(() => {
    const update = () => setIsPhone(detectPhone());
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => { window.removeEventListener("resize", update); window.removeEventListener("orientationchange", update); };
  }, []);
  // Phones: tiles start hidden on every load; the eye on the jobs bar shows / hides them.
  const [phoneTiles, setPhoneTiles] = useState(false);
  const showCards = isAdmin && isPhone && !phoneTable; // compact phone table (key columns + eye for details)
  const [detailRow, setDetailRow] = useState<SummaryRow | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const queueCloseAction = (id: string, close: boolean) => {
    // Show the change at once; save it on the full job record.
    setCloseOverrides((current) => ({ ...current, [id]: close ? { closeBy: "Yes", closeDate: new Date().toISOString().slice(0, 10) } : { closeBy: "", closeDate: "" } }));
    pendingCloseActions.current.push({ id, close });
    setNeedFullJobs(true);
  };
  // Only Admin closes / uncloses jobs (the server refuses it for everyone else too).
  const closeJob = (id: string) => { if (isAdmin) queueCloseAction(id, true); };
  const uncloseJob = (id: string) => { if (isAdmin) queueCloseAction(id, false); };
  useEffect(() => {
    if (!needFullJobs || fullProductionsLoading || !fullProductions.length || !pendingCloseActions.current.length) return;
    const actions = pendingCloseActions.current.splice(0);
    const byId = new Map(actions.map((action) => [action.id, action.close]));
    const now = new Date().toISOString();
    void setProductions((current) => current.map((p) => {
      if (!byId.has(p.id)) return p;
      return byId.get(p.id)
        ? { ...p, closeBy: "Yes", closeDate: now.slice(0, 10), updatedBy: "System User", updateTimestamp: now }
        : { ...p, closeBy: "", closeDate: "", updatedBy: "System User", updateTimestamp: now };
    }));
  }, [fullProductions, fullProductionsLoading, needFullJobs, setProductions]);

  const productionById = useMemo(() => new Map(productions.map((production) => [production.id, production])), [productions]);
  const clientBaseRows = useMemo<SummaryRow[]>(
    () => (browserFallback ? computeSummarySheetRows({ productions, processing, orders, schedules, plans, slips, invoices, invoiceLines, trucks, companies, firms, preAppDispatches, inspections, boardlineQc, printingQc }, stockItems) : []),
    [browserFallback, boardlineQc, printingQc, inspections, preAppDispatches, companies, firms, invoiceLines, invoices, orders, plans, processing, productions, schedules, slips, stockItems, trucks]
  );
  // Owner's rule (21-Nov-2026): the Summary Sheet shows only jobs dated
  // 17-Nov-2026 or later; older jobs were bulk-closed and are left out.
  const SUMMARY_SHEET_FIRST_JOB_DATE = "2026-11-17";
  const allBaseRows = browserFallback ? clientBaseRows : (serverReport.result || []);
  const baseRows = useMemo(() => allBaseRows.filter((row) => s(row.Date) >= SUMMARY_SHEET_FIRST_JOB_DATE), [allBaseRows]);

  const isTemporaryClosed = (production?: Production) => s((production as any)?.temporaryClosed).toLowerCase() === "yes";
  // Rows with the live status / closure applied (before the filters).
  // FG Stock / FG LEFT follow Live Stock (same as Job-wise FG Stock): FG Stock = the item's
  // live stock (Opening + all its jobs); FG LEFT = this job's printed − loaded − loading wastage.
  const [liveFg, setLiveFg] = useState<{ item: Map<string, number>; job: Map<string, number>; slipWaste: Map<string, { qty: number; refs: string[] }> } | null>(null);
  const [wastageOverrides, setWastageOverrides] = useState<Record<string, number>>({});
  // Owner, 24-Dec-2026: Live Stock is heavy — load it once, then at most every 2 minutes
  // (it was re-fetched on every report refresh, ~16 times per visit).
  const [liveTick, setLiveTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setLiveTick((v) => v + 1), 120_000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/live-stock", { headers: getDataAuthHeaders(false) as HeadersInit })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!alive || !body?.rows) return;
        const item = new Map<string, number>();
        const job = new Map<string, number>();
        const slipWaste = new Map<string, { qty: number; refs: string[] }>();
        for (const row of body.rows as any[]) {
          if (row.itemType !== "FG") continue;
          item.set(s(row.erp), n(row.live));
          for (const m of row.movements || []) {
            if (!m.bucket || m.bucket === "Opening") continue;
            const sign = m.kind === "dispatched" || m.kind === "loadingWastage" ? -1 : 1;
            if (m.kind === "loadingWastage" && m.entity !== "productions") {
              const w = slipWaste.get(s(m.bucket)) || { qty: 0, refs: [] };
              w.qty += n(m.qty);
              w.refs.push(`${s(m.ref).replace(/\s*\(.*\)$/, "").split("/").slice(-1)[0]}: ${n(m.qty).toLocaleString("en-IN")}`);
              slipWaste.set(s(m.bucket), w);
            }
            job.set(s(m.bucket), (job.get(s(m.bucket)) || 0) + sign * n(m.qty));
          }
        }
        setLiveFg({ item, job, slipWaste });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [liveTick]);
  const liveRows = useMemo<SummaryRow[]>(() => baseRows.map((baseRow) => {
      const job = s(baseRow["Job No."]).toUpperCase();
      const qc = qcByJob.get(job) || qcByJob.get(job.split("/").pop() || "");
      const qcValues = Object.fromEntries(QC_SUMMARY_COLUMNS.map((column) => [column, qc?.[column] ?? ""]));
      baseRow = { ...baseRow, ...qcValues };
      // Job status and closure come from the live jobs list, so Close / Unclose
      // shows at once without waiting for the report to refresh.
      const production = productionById.get(s(baseRow.__productionId));
      if (!production) return baseRow;
      return {
        ...baseRow,
        // Stage comes from the report (worked out from the data); only closing / unclosing
        // here is applied at once. The saved status text is not used.
        Status: s(production.closeBy).toLowerCase() === "yes" && s(production.closeDate)
          ? "Job Closed"
          : s(baseRow.Status) === "Job Closed" ? "Pending Loading" : s(baseRow.Status),
        "Temporary Close": isTemporaryClosed(production) ? "Yes" : "",
        "Job Closed": s(production.closeBy).toLowerCase() === "yes" ? "Yes" : "",
        "Close Date": isoDateText(production.closeDate),
        Remarks: remarksOverrides[production.id] ?? s(production.remarks),
        ...(liveFg ? (() => {
          const itemStock = Math.round((liveFg.item.get(s(baseRow.ERP)) || 0) * 100) / 100;
          const jobLeft = Math.round((liveFg.job.get(s(baseRow["Job No."]).split("/").pop() || "") || 0) * 100) / 100;
          const jobKey = s(baseRow["Job No."]).split("/").pop() || "";
          const slip = liveFg.slipWaste.get(jobKey);
          const savedSheet = n((production as any).summaryWastage);
          const sheet = wastageOverrides[production.id] ?? savedSheet;
          // A just-saved change shows at once (live stock refreshes after).
          const left = Math.round((jobLeft - (sheet - savedSheet)) * 100) / 100;
          return { "FG Stock": itemStock, "App Stock": itemStock, "FG LEFT": left, "FINAL FG LEFT": left, "Update Wastage": Math.round(((slip?.qty || 0) + sheet) * 100) / 100, __slipWastage: slip?.qty || 0, __slipWastageRefs: (slip?.refs || []).join(" · "), __sheetWastage: sheet };
        })() : {}),
      };
    }), [baseRows, productionById, remarksOverrides, liveFg, qcByJob, wastageOverrides]);
  // Every filter but Status (the status tiles count over these rows).
  const rowsBeforeStatus = useMemo<SummaryRow[]>(() => liveRows.filter((row) => {
      const production = productionById.get(s(row.__productionId));
      if (production?.status === "Cancelled") return false;
      // Temporary Close: hidden from everyone; Admin sees them only under Closure = Temporary Closed.
      const temporary = isTemporaryClosed(production);
      if (closedFilter === "Temporary Closed") { if (!isAdmin || !temporary) return false; }
      else if (temporary && (closedFilter !== "" || !isAdmin)) return false;
      const closed = s(production?.closeBy).toLowerCase() === "yes" && s(production?.closeDate);
      if (closedFilter === "Closed" && !closed) return false;
      if (closedFilter === "Open" && closed) return false;
      if (firmFilter && s(row.__firmName).toLowerCase() !== firmFilter.toLowerCase()) return false;
      const rowDate = s(row.Date);
      if (from && rowDate < from) return false;
      if (to && rowDate > to) return false;
      if (partyFilter && s(row["Party Name"]) !== partyFilter) return false;
      if (itemFilter && s(row["Item Name"]) !== itemFilter) return false;
      if (erpFilter && s(row.ERP) !== erpFilter) return false;
      if (fgRangeFilter) {
        const fg = n(row["FG Stock"]);
        if (fgRangeFilter === "Negative" && !(fg < 0)) return false;
        if (fgRangeFilter === "Zero" && fg !== 0) return false;
        if (fgRangeFilter === "UpTo100" && !(fg > 0 && fg <= 100)) return false;
        if (fgRangeFilter === "Over100" && !(fg > 100)) return false;
      }
      return true;
    }), [liveRows, closedFilter, erpFilter, fgRangeFilter, firmFilter, from, isAdmin, itemFilter, partyFilter, productionById, to]);
  const filteredRows = useMemo<SummaryRow[]>(() => statusFilter ? rowsBeforeStatus.filter((row) => s(row.Status) === statusFilter) : rowsBeforeStatus, [rowsBeforeStatus, statusFilter]);
  // Status tiles: jobs per status over the filters above (Status filter not applied), searched like the table.
  const STATUS_TILES = ["Pending Corrugation", "Pending Printing", "Printed but Not Loaded", "Printed but Never Dispatched", "Pending Loading", "Pending Job Closure"] as const;

  const selectedColumnsDefault = useMemo(() => {
    if (!isAdmin) {
      const allowed = new Set(userColumnNames || []);
      const shown = new Set(visibleColumns);
      return COLUMNS.map((_, index) => index).filter((index) => index > 0 && !ADMIN_ONLY_COLUMNS.has(COLUMNS[index]) && allowed.has(COLUMNS[index]) && shown.has(index));
    }
    // Sl No (index 0) is not shown. It stays in COLUMNS so saved column choices keep their positions.
    return visibleColumns.filter((index) => index > 0 && index < COLUMNS.length);
  }, [isAdmin, userColumnNames, visibleColumns]);
  // Columns this person can show / hide (Admin: all; others: the ones Admin gave them).
  const pickableColumns = useMemo(() => {
    const allowed = isAdmin ? null : new Set(userColumnNames || []);
    return COLUMNS.map((_, index) => index).filter((index) => index > 0 && (!allowed || (allowed.has(COLUMNS[index]) && !ADMIN_ONLY_COLUMNS.has(COLUMNS[index]))));
  }, [isAdmin, userColumnNames]);
  const [userColumnsOpen, setUserColumnsOpen] = useState(false);
  // Separators: loaded once; null on the server = not set yet, so the defaults show.
  const [separators, setSeparators] = useState<Record<string, SeparatorWidth>>(DEFAULT_SEPARATORS);
  const [addOpeningOpen, setAddOpeningOpen] = useState(false);
  // Column order set by Admin for everyone (column names; null = the default order).
  const [columnOrder, setColumnOrder] = useState<string[] | null>(null);
  const [columnOrderOpen, setColumnOrderOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/summary-sheet-column-order", { headers: getDataAuthHeaders(false) as HeadersInit })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (alive && Array.isArray(body?.order)) setColumnOrder(body.order); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const selectedColumns = useMemo(() => orderColumns(selectedColumnsDefault, columnOrder), [selectedColumnsDefault, columnOrder]);
  const [separatorsOpen, setSeparatorsOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    const token = localStorage.getItem("authToken") || "";
    fetch("/api/summary-sheet-separators", { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (alive && body?.separators) setSeparators(body.separators); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  // A line on a hidden column moves to the next shown column; the first shown column gets none.
  const separatorByColumn = useMemo(() => {
    const map = new Map<number, number>();
    Object.entries(separators).forEach(([name, width]) => {
      const at = COLUMNS.indexOf(name as (typeof COLUMNS)[number]);
      if (at < 0) return;
      const target = selectedColumns.find((index) => index >= at);
      if (target === undefined || target === selectedColumns[0]) return;
      map.set(target, Math.max(map.get(target) || 0, SEPARATOR_PX[width] || 0));
    });
    return map;
  }, [selectedColumns, separators]);
  const separatorStyle = (columnIndex: number): React.CSSProperties | undefined => {
    const px = separatorByColumn.get(columnIndex);
    return px ? { borderLeft: `${px}px solid #000` } : undefined;
  };
  // Admin: correct a job's Corrugation / Printing / Loading / Loading Wastage (same tool as Job-wise Tracker).
  const [correctJob, setCorrectJob] = useState<SummaryRow | null>(null);
  // Search matches the shown columns as the cells display them (Sl No skipped;
  // Job Closed only by its "Yes (date)" text, not the button).
  const rows = useTableSearch(filteredRows, search, (row) => selectedColumns.map((columnIndex) => {
    if (columnIndex === 0) return "";
    const column = COLUMNS[columnIndex];
    if (column === "Job Closed") return s(row["Job Closed"]) === "Yes" ? "Closed" : "";
    const value = row[column] ?? "";
    if (column === "Job No.") return `${jobSerial(value)} ${s(value)}`;
    return DATE_COLUMNS.has(column) ? displayDate(value) : value;
  }), [selectedColumns]);
  const statusTileRows = useTableSearch(rowsBeforeStatus, search, (row) => selectedColumns.map((columnIndex) => {
    if (columnIndex === 0) return "";
    const column = COLUMNS[columnIndex];
    if (column === "Job Closed") return s(row["Job Closed"]) === "Yes" ? "Closed" : "";
    const value = row[column] ?? "";
    if (column === "Job No.") return `${jobSerial(value)} ${s(value)}`;
    return DATE_COLUMNS.has(column) ? displayDate(value) : value;
  }), [selectedColumns]);
  const statusTileCounts = useMemo(() => {
    const counts = new Map<string, number>();
    statusTileRows.forEach((row) => counts.set(s(row.Status), (counts.get(s(row.Status)) || 0) + 1));
    return STATUS_TILES.map((status) => ({ status, count: counts.get(status) || 0 }));
  }, [statusTileRows]);
  // Section bands follow the shown order: one band per run of columns from the same section.
  const selectedSections = useMemo(() => {
    const bands: Array<{ label: string; columns: number[] }> = [];
    for (const index of selectedColumns) {
      const section = SUMMARY_SECTIONS.find((item) => index >= COLUMNS.indexOf(item.start) && index <= COLUMNS.indexOf(item.end));
      const label = section?.label || "";
      const last = bands[bands.length - 1];
      if (last && last.label === label) last.columns.push(index);
      else bands.push({ label, columns: [index] });
    }
    return bands;
  }, [selectedColumns]);
  // QC & documents: "Open" when the record exists, "Add" to create it (opens in a new tab).
  const [coaRecords] = useData<any>("coa-records", []);
  const coaIdByProduction = useMemo(() => { const map = new Map<string, { id: string; at: string }>(); coaRecords.forEach((record: any) => { const id = s(record.productionId); if (!id) return; const at = s(record.updateTimestamp); const current = map.get(id); if (!current || at > current.at) map.set(id, { id: s(record.id), at }); }); return map; }, [coaRecords]);
  const documentLink = (column: string, row: SummaryRow): React.ReactNode => {
    const jobNo = s(row["Job No."]);
    const productionId = s(row.__productionId);
    const link = (href: string, label: string, exists: boolean, title: string) => <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={`inline-block rounded px-2 py-0.5 text-[11px] font-black ${exists ? "border border-emerald-700 bg-emerald-50 text-emerald-800" : "border border-indigo-700 bg-indigo-700 text-white"}`}>{label}</a>;
    if (column === "Board QC") return s(row["Board QC"]) ? link(`#/quality/boardline-qc/master?job=${encodeURIComponent(jobNo)}`, "Open", true, "Boardline QC checks of this job") : link(`#/quality/boardline-qc/form?productionId=${encodeURIComponent(productionId)}`, "Add", false, "Add a Boardline QC check for this job");
    if (column === "Print QC") return s(row["Print QC"]) ? link(`#/quality/printing-qc/master?job=${encodeURIComponent(jobNo)}`, "Open", true, "Printing QC checks of this job") : link(`#/quality/printing-qc/form?productionId=${encodeURIComponent(productionId)}`, "Add", false, "Add a Printing QC check for this job");
    // PDI: the cell colour shows the result (green PASS / red FAIL); the button just says Open.
    if (column === "PDI REPORT") return s(row["PDI REPORT"]) ? link(`#/quality/pdi-report?job=${encodeURIComponent(jobNo)}`, "Open", true, `PDI: ${s(row["PDI REPORT"])} – open the PDI report of this job`) : link(`#/quality/pre-dispatch-inspection/form?productionId=${encodeURIComponent(productionId)}`, "Add", false, "Add the PDI for this job");
    if (column === "COA") { if (s(row["PDI REPORT"]) !== "QC PASS") return s(row["PDI REPORT"]) === "QC FAIL" ? <span className="font-bold text-red-600">No COA</span> : ""; const coa = coaIdByProduction.get(productionId); return coa ? link(`#/quality/coa/form/${encodeURIComponent(coa.id)}`, "Open", true, "Open the COA of this job") : link(`#/quality/coa/form?productionId=${encodeURIComponent(productionId)}`, "Add", false, "Generate the COA for this job"); }
    return null;
  };
  const DOCUMENT_COLUMNS = new Set(["Board QC", "Print QC", "PDI REPORT", "COA"]);
  // Convert URLs embedded in summary values into links without changing the displayed text.
  const clickableSummaryValue = (value: unknown): React.ReactNode => {
    if (typeof value !== "string") return value as React.ReactNode;
    const urlPattern = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
    const matches = [...value.matchAll(urlPattern)];
    if (!matches.length) return value;
    const parts: React.ReactNode[] = [];
    let position = 0;
    matches.forEach((match, index) => {
      const start = match.index ?? 0;
      if (start > position) parts.push(value.slice(position, start));
      const raw = match[0];
      const url = raw.replace(/[),.;!?]+$/, "");
      const trailing = raw.slice(url.length);
      parts.push(<a key={index} href={url.toLowerCase().startsWith("www.") ? `https://${url}` : url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded border border-blue-700 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800 hover:bg-blue-100" title="Open link in new tab" aria-label="Open link in new tab">Open</a>);
      if (trailing) parts.push(trailing);
      position = start + raw.length;
    });
    if (position < value.length) parts.push(value.slice(position));
    return <span className="inline-flex flex-wrap items-center gap-1">{parts}</span>;
  };
  const valueForColumn = (row: SummaryRow, columnIndex: number, rowIndex: number) => {
    if (columnIndex === 0) return rowIndex + 1;
    const column = COLUMNS[columnIndex];
    const value = row[column] ?? "";
    if (DATE_COLUMNS.has(column)) return displayDate(value);
    if (column === "Job No.") return jobSerial(value); // serial only: no firm / JOB / financial-year prefix
    // Zero values show as an empty cell (0, "0", "0.00", "₹ 0", "0%"...).
    if (isZeroDisplay(value)) return "";
    return value;
  };
  const filterOptions = useMemo(() => ({
    statuses: ["Pending Material Issue", "Pending Corrugation", "Pending Printing", "Printed but Not Loaded", "Printed but Never Dispatched", "Pending Loading", "Pending Job Closure", "Job Closed"].filter((stage) => baseRows.some((r) => s(r.Status) === stage)),
    parties: [...new Set(rows.map((r) => s(r["Party Name"])).filter(Boolean))].sort(),
    items: [...new Set(rows.map((r) => s(r["Item Name"])).filter(Boolean))].sort(),
    erps: [...new Set(rows.map((r) => s(r.ERP)).filter(Boolean))].sort(),
  }), [baseRows, productions, rows]);
  // Header tiles like the Google Summary Sheet (rows 1-5): live job status,
  // firm filter only; range tiles use From-To (default this month).
  const tileRange = useMemo(() => ({ from: from || monthStartKey(), to: to || localDayKey(0) }), [from, to]);
  const tiles = useMemo(() => {
    const tileRows = baseRows.map((baseRow) => {
      const production = productionById.get(s(baseRow.__productionId));
      return production ? { ...baseRow, "Job Closed": s(production.closeBy).toLowerCase() === "yes" ? "Yes" : "" } : baseRow;
    }).filter((row) => {
      // Same filters as the table except the dates (they set the tiles' range).
      const production = productionById.get(s(row.__productionId));
      if (production?.status === "Cancelled") return false;
      if (isTemporaryClosed(production) !== (closedFilter === "Temporary Closed")) return false;
      if (firmFilter && s(row.__firmName).toLowerCase() !== firmFilter.toLowerCase()) return false;
      if (statusFilter && s(row.Status) !== statusFilter) return false;
      // Tiles ignore the Open/Closed filter (it now opens on "Open"), so they show what they showed before.
      if (partyFilter && s(row["Party Name"]) !== partyFilter) return false;
      if (itemFilter && s(row["Item Name"]) !== itemFilter) return false;
      if (erpFilter && s(row.ERP) !== erpFilter) return false;
      return true;
    });
    const firmNameById = new Map(firms.map((firm) => [firm.id, s(firm.firmName).toLowerCase()]));
    const cancelledDates = productions
      .filter((p) => p.status === "Cancelled" && (!firmFilter || (s((p as any).firmName).toLowerCase() || firmNameById.get(s(p.firmId))) === firmFilter.toLowerCase()))
      .filter((p) => !partyFilter || s((p as any).companyName) === partyFilter)
      .map((p) => isoDateText(p.date));
    const filters = { firm: firmFilter, party: partyFilter, item: itemFilter, erp: erpFilter };
    // WIP stock: jobs created whose FFG is not filled yet (same filters as the tiles).
    const wipJobs = tileRows.filter((row) => {
      const production = productionById.get(s(row.__productionId));
      return production && !s((production as any).ffgTimestamp);
    });
    const wip = productions.length ? { qty: wipJobs.reduce((sum, row) => sum + n(row["Planned Qty"]), 0), jobs: wipJobs.length } : null;
    return computeSummarySheetSections(tileRows, cancelledDates, tileRange, extrasReport.result || null, filters, Boolean(from || to), wip, new Date(), salesTargets);
  }, [salesTargets, baseRows, closedFilter, erpFilter, extrasReport.result, firmFilter, firms, from, itemFilter, partyFilter, productionById, productions, statusFilter, tileRange, to]);
  const shownTiles = useMemo(() => (userTileSections ? tiles.filter((section) => userTileSections.includes(section.id)) : tiles), [tiles, userTileSections]);
  const canSeeTiles = shownTiles.length > 0;
  useEffect(() => setPage(1), [closedFilter, erpFilter, fgRangeFilter, firmFilter, from, itemFilter, partyFilter, search, statusFilter, to, pageSize]);
  // Column sort over every searched row before paging (keys are column names); Sl No is not sortable.
  // Opens sorted by Date (oldest first), and by Job No. (lowest first) within a date.
  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(rows, (row, key) => {
    const column = key as (typeof COLUMNS)[number];
    if (column === "Job Closed") return s(row["Job Closed"]) === "Yes" ? isoDateText(row["Close Date"]) || "Yes" : "";
    const value = row[column] ?? "";
    // Date sorts by date, then job no. within the same date.
    if (column === "Date") return `${isoDateText(value)}|${jobNoSortKey(row["Job No."])}`;
    if (DATE_COLUMNS.has(column)) return isoDateText(value);
    if (column === "Job No.") return jobNoSortKey(value);
    return NUMERIC_COLUMNS.has(column) && s(value) !== "" ? n(value) : value;
  }, [], { key: "Date", direction: "asc" });

  // Open filter: every row on one page (no pagination). Closed / All Closure: paged as before.
  const showAllRows = closedFilter === "Open";
  // Open has thousands of jobs: draw the first ROW_BATCH and add more while scrolling
  // (drawing every row at once froze the browser for over a minute).
  const ROW_BATCH = 100;
  const [visibleCount, setVisibleCount] = useState(ROW_BATCH);
  useEffect(() => setVisibleCount(ROW_BATCH), [closedFilter, erpFilter, fgRangeFilter, firmFilter, from, itemFilter, partyFilter, search, statusFilter, to, sort?.key, sort?.direction]);
  const moreSentinel = useRef<HTMLDivElement | null>(null);
  const hasMoreRows = showAllRows && visibleCount < sortedRows.length;
  useEffect(() => {
    const target = moreSentinel.current;
    if (!target || !hasMoreRows || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => count + ROW_BATCH);
    }, { rootMargin: "600px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMoreRows, visibleCount]);
  const pagedRows = useMemo(() => showAllRows ? sortedRows.slice(0, visibleCount) : sortedRows.slice((page - 1) * pageSize, page * pageSize), [page, pageSize, showAllRows, sortedRows, visibleCount]);
  const rowOffset = showAllRows ? 0 : (page - 1) * pageSize;
  // Downloads (owner's rule, 5-Dec-2026): only what is on screen — the shown columns and the rows
  // on the current page (or the rows loaded so far in "show all"), in the screen's sort order.
  const [exporting, setExporting] = useState<"" | "excel" | "pdf">("");
  const buildExport = (): SummaryExportInput => {
    const exportColumns = selectedColumns.filter((index) => index > 0).map((index) => COLUMNS[index] as string);
    const exportRows = pagedRows;
    const shown = (row: SummaryRow, column: string, rowIndex: number): string => {
      if (column === "Job Closed") return s(row["Job Closed"]) === "Yes" ? `Yes${s(row["Close Date"]) ? ` (${displayDate(row["Close Date"])})` : ""}` : "";
      if (column === "COA") return coaIdByProduction.has(s(row.__productionId)) ? "Yes" : "";
      return s(valueForColumn(row, COLUMNS.indexOf(column as (typeof COLUMNS)[number]), rowOffset + rowIndex));
    };
    const label = (value: string) => value || "All";
    const range = from || to ? `${from ? displayDate(from) : "start"} to ${to ? displayDate(to) : "today"}` : "All dates";
    return {
      title: pageTitle,
      fileLabel: (from || to ? `${from || "start"}_to_${to || localDayKey(0)}` : `all_${localDayKey(0)}`).replace(/\//g, "-"),
      subtitle: [
        `Dates: ${range}`,
        `Firm: ${label(firmFilter)}`, `Status: ${label(statusFilter)}`, `Jobs: ${closedFilter || "All"}`,
        `Party: ${label(partyFilter)}`, `Item: ${label(itemFilter)}`, `ERP: ${label(erpFilter)}`,
        ...(search.trim() ? [`Search: ${search.trim()}`] : []),
        exportRows.length ? `Rows ${(rowOffset + 1).toLocaleString("en-IN")}–${(rowOffset + exportRows.length).toLocaleString("en-IN")} of ${sortedRows.length.toLocaleString("en-IN")} jobs` : "0 jobs", `Downloaded ${new Date().toLocaleString("en-IN")}`,
      ],
      columns: exportColumns,
      sections: selectedSections.map((section) => ({ label: section.label, columns: section.columns.filter((index) => index > 0).map((index) => COLUMNS[index] as string) })),
      rowCount: exportRows.length,
      displayValue: (rowIndex, column) => shown(exportRows[rowIndex], column, rowIndex),
      numericValue: (rowIndex, column) => {
        const row = exportRows[rowIndex];
        if (!NUMERIC_COLUMNS.has(column) || shown(row, column, rowIndex) === "") return null;
        const value = n(row[column]);
        return Number.isFinite(value) ? value : null;
      },
      cellClass: (rowIndex, column) => {
        const row = exportRows[rowIndex];
        if (column === "Realization / kg") return realizationCellClass(row[column], findRealizationTargetForDate(realizationTargets, s(row.Date))?.value);
        return summarySheetCellClass(column, row);
      },
      totalColumns: TOTAL_COLUMNS,
      numericColumns: NUMERIC_COLUMNS,
    };
  };
  const runExport = async (kind: "excel" | "pdf") => {
    if (exporting || !pagedRows.length) return;
    setExporting(kind);
    try {
      // Let the button show "Preparing…" before the work starts.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const input = buildExport();
      if (kind === "excel") await downloadSummaryExcel(input);
      else await downloadSummaryPdf(input);
    } catch (error) {
      console.error("Summary Sheet download failed:", error);
      alert("Download failed. Please try again.");
    } finally {
      setExporting("");
    }
  };
  const clearFilters = () => { setSearch(""); setFrom(""); setTo(""); setFirmFilter(""); setStatusFilter(""); setClosedFilter("Open"); setPartyFilter(""); setItemFilter(""); setErpFilter(""); setFgRangeFilter(""); };
  const toggleColumn = (columnIndex: number) => setVisibleColumns((current) => current.includes(columnIndex) ? current.filter((index) => index !== columnIndex) : [...current, columnIndex].sort((a, b) => a - b));
  // Freeze: sticky-left for the first shown columns up to the chosen one (header and rows).
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const frozenCount = useMemo(() => {
    const limit = freezeColumn ? COLUMNS.indexOf(freezeColumn as (typeof COLUMNS)[number]) : -1;
    if (limit <= 0) return 0;
    const at = selectedColumns.indexOf(limit);
    return at >= 0 ? at + 1 : selectedColumns.filter((index) => index <= limit).length;
  }, [freezeColumn, selectedColumns]);
  // Applied only when the freeze choice, shown columns, drawn rows or column widths change
  // (it used to rerun over every drawn row after every screen update, and re-trigger itself).
  useEffect(() => {
    const table = tableWrapRef.current?.querySelector("table");
    if (!table) return;
    let lastSignature = "";
    let done = new WeakSet<HTMLTableRowElement>();
    let lefts: number[] = [];
    const clear = () => {
      table.querySelectorAll<HTMLTableColElement>("col[data-frozen-width]").forEach((col) => {
        col.style.width = col.dataset.frozenWidth || "";
        delete col.dataset.frozenWidth;
      });
      table.querySelectorAll<HTMLTableCellElement>("[data-frozen]").forEach((cell) => {
        cell.style.position = ""; cell.style.left = ""; cell.style.zIndex = ""; cell.style.boxShadow = "";
        if (cell.dataset.frozen === "bg") cell.style.backgroundColor = "";
        delete cell.dataset.frozen;
      });
      done = new WeakSet();
      lefts = [];
    };
    const freezeRow = (row: HTMLTableRowElement, headRow: HTMLTableRowElement) => {
      if (done.has(row) || row.cells.length < lefts.length) return; // e.g. the "no records" row
      done.add(row);
      let rowFill = "";
      lefts.forEach((left, i) => {
        const cell = row.cells[i];
        // A frozen cell needs a solid background, or the scrolled columns show through it.
        const transparent = getComputedStyle(cell).backgroundColor === "rgba(0, 0, 0, 0)";
        cell.dataset.frozen = transparent ? "bg" : "1";
        if (transparent) {
          if (!rowFill) {
            let parent: HTMLElement | null = cell.parentElement;
            while (parent && parent !== table.parentElement) {
              const colour = getComputedStyle(parent).backgroundColor;
              if (colour && colour !== "rgba(0, 0, 0, 0)" && colour !== "transparent") { rowFill = colour; break; }
              parent = parent.parentElement;
            }
            rowFill = rowFill || "#ffffff";
          }
          cell.style.backgroundColor = rowFill;
        }
        cell.style.position = "sticky";
        cell.style.left = `${left}px`;
        cell.style.zIndex = row === headRow ? "41" : "2"; // header cells sit at z-index 31 (index.css)
        if (i === lefts.length - 1) cell.style.boxShadow = "2px 0 0 #000";
      });
    };
    const apply = () => {
      const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
      const bodyRows = Array.from(table.tBodies[0]?.rows || []);
      const widths = headRow ? Array.from(headRow.cells).slice(0, Math.max(frozenCount, 1)).map((cell) => Math.round(cell.getBoundingClientRect().width)).join(",") : "";
      const wrapWidth = tableWrapRef.current?.clientWidth || 0;
      const signature = `${frozenCount}|${selectedColumns.join(",")}|${wrapWidth}|${widths}`;
      if (signature !== lastSignature) {
        clear();
        if (!frozenCount || !headRow) { lastSignature = signature; return; }
        // Narrow frozen Party / Item Name columns (names wrap) before measuring.
        const cols = Array.from(table.querySelectorAll<HTMLTableColElement>(":scope > colgroup col"));
        selectedColumns.slice(0, frozenCount).forEach((columnIndex, i) => {
          const col = cols[i];
          if (!col || !FROZEN_NARROW.has(COLUMNS[columnIndex]) || headRow.cells[i]?.getBoundingClientRect().width <= FROZEN_NARROW_WIDTH) return;
          col.dataset.frozenWidth = col.style.width;
          col.style.width = `${FROZEN_NARROW_WIDTH}px`;
        });
        // The frozen part never covers more than half the table's visible width, or nothing
        // could scroll sideways; freezing stops at the last chosen column that fits.
        const maxFrozen = Math.max(wrapWidth * 0.5, 200);
        let x = 0;
        for (let i = 0; i < frozenCount && headRow.cells[i]; i += 1) {
          const width = headRow.cells[i].getBoundingClientRect().width;
          if (i > 0 && x + width > maxFrozen) break;
          lefts.push(x); x += width;
        }
        // Signature after our own narrowing, so the size change we cause does not loop.
        lastSignature = `${frozenCount}|${selectedColumns.join(",")}|${wrapWidth}|${Array.from(headRow.cells).slice(0, Math.max(frozenCount, 1)).map((cell) => Math.round(cell.getBoundingClientRect().width)).join(",")}`;
        freezeRow(headRow, headRow);
      }
      if (!lefts.length || !headRow) return;
      bodyRows.forEach((row) => freezeRow(row, headRow)); // only rows not yet frozen
    };
    let frame: number | null = null;
    const schedule = () => { if (frame === null) frame = requestAnimationFrame(() => { frame = null; apply(); }); };
    apply();
    const observer = new ResizeObserver(schedule);
    observer.observe(table);
    if (tableWrapRef.current) observer.observe(tableWrapRef.current);
    const rowsObserver = new MutationObserver(schedule);
    if (table.tBodies[0]) rowsObserver.observe(table.tBodies[0], { childList: true });
    return () => { observer.disconnect(); rowsObserver.disconnect(); if (frame !== null) cancelAnimationFrame(frame); };
  }, [frozenCount, selectedColumns, pagedRows, showCards]);
  if (!isAdmin && (userSetup.loaded && !userColumnNames || serverReport.failed)) {
    return <div className="space-y-4 pb-8">
      <h2 className="border-b border-black pb-3 text-xl font-bold uppercase">{pageTitle}</h2>
      <div className="rounded border-2 border-black bg-amber-50 p-6 text-center text-sm font-bold text-amber-900">
        {serverReport.failed && userColumnNames ? `${pageTitle} could not be loaded. Please try again in a minute.` : `${pageTitle} is not set up for you yet. Please contact Admin.`}
      </div>
    </div>;
  }
  return <div className="space-y-4 pb-8">
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-black pb-3">
      <h2 className={`text-xl font-bold uppercase ${isAdmin ? "text-purple-700" : ""}`}>{pageTitle}</h2>
      <div data-header-action="true" className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end">
        <label className="min-w-0 text-[10px] font-black uppercase tracking-wide text-slate-600">From Date<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} className="mt-0.5 block h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold text-black" /></label>
        <label className="min-w-0 text-[10px] font-black uppercase tracking-wide text-slate-600">To Date<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} className="mt-0.5 block h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold text-black" /></label>
        {(from || to) ? <button type="button" onClick={() => { setFrom(""); setTo(""); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold hover:bg-slate-100">Clear Dates</button> : null}
        <button type="button" data-export="excel" onClick={() => void runExport("excel")} disabled={Boolean(exporting) || !sortedRows.length} title="Download Excel (rows and columns shown on screen)" className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded border-2 border-emerald-700 bg-white px-3 text-xs font-bold uppercase text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"><Download size={15} />{exporting === "excel" ? "Preparing…" : "Excel"}</button>
        <button type="button" data-export="pdf" onClick={() => void runExport("pdf")} disabled={Boolean(exporting) || !sortedRows.length} title="Download PDF (rows and columns shown on screen)" className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded border-2 border-red-700 bg-white px-3 text-xs font-bold uppercase text-red-700 hover:bg-red-50 disabled:opacity-40"><FileText size={15} />{exporting === "pdf" ? "Preparing…" : "PDF"}</button>
      </div>
    </div>
    {canSeeTiles && headerSlot ? createPortal(
      <button
        type="button"
        onClick={() => setShowTiles((value) => !value)}
        title={showTiles ? "Hide tiles" : "Show tiles"}
        aria-pressed={showTiles}
        className={`inline-flex items-center justify-center rounded border border-black p-2 transition ${showTiles ? "bg-indigo-700 text-white hover:bg-indigo-800" : "bg-white text-black hover:bg-slate-100"}`}
      >
        {showTiles ? <Eye size={18} /> : <EyeOff size={18} />}
      </button>,
      headerSlot,
    ) : null}
    {canSeeTiles && showTiles && !isPhone ? <div className="grid grid-cols-1 items-start gap-2 lg:grid-cols-2">{shownTiles.map((section) => <SummaryTileGroup key={section.id} section={section} />)}</div> : null}
    <StatusTiles counts={statusTileCounts} active={statusFilter} onPick={(status) => setStatusFilter((current) => current === status ? "" : status)} />
    <div data-mf-panel="true" className="relative z-40 grid grid-cols-2 gap-2 rounded border border-black bg-white p-3 md:grid-cols-4 xl:grid-cols-6"><div className="relative col-span-2 xl:col-span-2"><Search className="absolute left-2 top-2.5 text-slate-500" size={16} /><input className="w-full rounded border border-black py-2 pl-8 pr-2" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} /></div><select className="rounded border border-black p-2" value={firmFilter} onChange={(event) => setFirmFilter(event.target.value)}><option value="">All Firms</option>{firms.map((firm) => <option key={firm.id} value={firm.firmName}>{getFirmDisplayName(firm)}</option>)}</select><select className="rounded border border-black p-2" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All Statuses</option>{filterOptions.statuses.map((v) => <option key={v}>{v}</option>)}</select><select aria-label="Job Status" title="Job Status" className="rounded border border-black p-2" value={closedFilter} onChange={(event) => setClosedFilter(event.target.value)}><option value="">All</option><option value="Open">Open</option>{isAdmin ? <option value="Temporary Closed">Temporary Closed</option> : null}<option value="Closed">Closed</option></select><select className="rounded border border-black p-2" value={partyFilter} onChange={(event) => setPartyFilter(event.target.value)}><option value="">All Parties</option>{filterOptions.parties.map((v) => <option key={v}>{v}</option>)}</select><select className="rounded border border-black p-2" value={itemFilter} onChange={(event) => setItemFilter(event.target.value)}><option value="">All Items</option>{filterOptions.items.map((v) => <option key={v}>{v}</option>)}</select><select className="rounded border border-black p-2" value={erpFilter} onChange={(event) => setErpFilter(event.target.value)}><option value="">All ERP</option>{filterOptions.erps.map((v) => <option key={v}>{v}</option>)}</select><select className="rounded border border-black p-2" value={fgRangeFilter} onChange={(event) => setFgRangeFilter(event.target.value)} title="FG Stock range"><option value="">All FG</option><option value="Negative">FG: Negative</option><option value="Zero">FG: 0</option><option value="UpTo100">FG: Up to 100</option><option value="Over100">FG: More than 100</option></select><button type="button" onClick={clearFilters} className="rounded border border-black px-3 py-2 font-bold">Clear Filters</button>{isAdmin ? <button type="button" onClick={() => setUserColumnsOpen(true)} className="rounded border border-black bg-indigo-700 px-3 py-2 font-bold text-white hover:bg-indigo-800">User Columns</button> : null}{isAdmin ? <button type="button" onClick={() => setSeparatorsOpen(true)} className="rounded border border-black bg-black px-3 py-2 font-bold text-white hover:bg-slate-800" title="Black lines between columns, for everyone">Separators</button> : null}{isAdmin ? <button type="button" onClick={() => setColumnOrderOpen(true)} className="rounded border border-black bg-sky-700 px-3 py-2 font-bold text-white hover:bg-sky-800" title="Move columns, for everyone">Column Order</button> : null}{isAdmin ? <button type="button" onClick={() => setAddOpeningOpen(true)} className="rounded border border-black bg-emerald-700 px-3 py-2 font-bold text-white hover:bg-emerald-800" title="Add or reduce an FG item's opening stock">± Opening Stock</button> : null}<details className="relative"><summary className="cursor-pointer rounded border border-black px-3 py-2 font-bold">Columns ({selectedColumns.length}/{pickableColumns.length})</summary><div className="absolute right-0 z-50 mt-1 max-h-96 w-72 overflow-auto rounded border-2 border-black bg-white p-3 shadow-lg"><div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-2 flex gap-2 border-b border-black bg-white px-3 py-2"><button type="button" onClick={() => setVisibleColumns(COLUMNS.map((_, index) => index))} className="flex-1 rounded border-2 border-black bg-indigo-700 px-2 py-1 text-xs font-bold text-white hover:bg-indigo-800">Reset Columns</button><button type="button" onClick={() => setVisibleColumns([0, 1])} className="flex-1 rounded border-2 border-black bg-white px-2 py-1 text-xs font-bold hover:bg-slate-100">Hide All</button></div>{pickableColumns.map((index) => <label key={`${COLUMNS[index]}-${index}`} className="flex items-center gap-2 py-1 text-xs"><input type="checkbox" checked={selectedColumns.includes(index)} onChange={() => toggleColumn(index)} /><span>{columnTitle(COLUMNS[index])}</span></label>)}</div></details>
<label className="flex items-center gap-2 rounded border border-black bg-white px-2 py-1 text-xs font-bold" title="Keep the first columns fixed while scrolling sideways">Freeze<select value={freezeColumn} onChange={(event) => setFreezeColumn(event.target.value)} className="min-w-0 flex-1 bg-transparent py-1 text-xs font-bold outline-none"><option value="">None</option>{FREEZE_OPTIONS.map((column) => <option key={column} value={column}>Up to {columnTitle(column)}</option>)}</select></label></div>
    {isAdmin && userColumnsOpen ? <SummaryUserColumnsDialog onClose={() => setUserColumnsOpen(false)} /> : null}
    {isAdmin && columnOrderOpen ? <ColumnOrderDialog value={columnOrder} onClose={() => setColumnOrderOpen(false)} onSaved={(next) => { setColumnOrder(next); setColumnOrderOpen(false); }} /> : null}
    {isAdmin && addOpeningOpen ? <AddToOpeningDialog source="Summary Sheet" onClose={() => setAddOpeningOpen(false)} onSaved={(message) => alert(message)} /> : null}
    {isAdmin && separatorsOpen ? <SeparatorsDialog value={separators} columnOrder={columnOrder} onClose={() => setSeparatorsOpen(false)} onSaved={(next) => { setSeparators(next); setSeparatorsOpen(false); }} /> : null}
    {isAdmin && correctJob ? <SummaryJobCorrection job={{ jobId: s(correctJob.__productionId), jobNo: s(correctJob["Job No."]), date: s(correctJob.Date), companyName: s(correctJob["Party Name"]), itemName: s(correctJob["Item Name"]), erp: s(correctJob.ERP), plannedQty: n(correctJob["Planned Qty"]) }} userName={String(user?.name || "Admin")} onClose={() => setCorrectJob(null)} /> : null}
{isPhone && !isAdmin && canSeeTiles ? <div className="flex justify-end"><button type="button" onClick={() => setPhoneTiles((value) => !value)} title={phoneTiles ? "Hide tiles" : "Show tiles"} aria-label={phoneTiles ? "Hide tiles" : "Show tiles"} aria-pressed={phoneTiles} className={`inline-flex h-8 w-8 items-center justify-center rounded border-2 border-black ${phoneTiles ? "bg-indigo-700 text-white" : "bg-white text-black"}`}>{phoneTiles ? <Eye size={16} /> : <EyeOff size={16} />}</button></div> : null}
{isPhone && isAdmin ? <div className="flex items-center justify-between gap-2"><span className="text-xs font-bold text-slate-700">{rows.length.toLocaleString("en-IN")} jobs</span><div className="flex items-center gap-2"><button type="button" onClick={() => setPhoneTiles((value) => !value)} title={phoneTiles ? "Hide tiles" : "Show tiles"} aria-label={phoneTiles ? "Hide tiles" : "Show tiles"} aria-pressed={phoneTiles} className={`inline-flex h-8 w-8 items-center justify-center rounded border-2 border-black ${phoneTiles ? "bg-indigo-700 text-white" : "bg-white text-black"}`}>{phoneTiles ? <Eye size={16} /> : <EyeOff size={16} />}</button><button type="button" onClick={() => setPhoneTable((value) => !value)} className="rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-bold">{phoneTable ? "Short table" : "Show full table"}</button></div></div> : null}
{isPhone && canSeeTiles && phoneTiles ? <div className="grid grid-cols-1 items-start gap-2">{shownTiles.map((section) => <SummaryTileGroup key={section.id} section={section} />)}</div> : null}
{showCards ? <div className="overflow-x-auto rounded border-2 border-black bg-white" data-disable-table-pagination="true"><table className="w-full border-collapse text-[11px]"><thead><tr className="bg-[#0b4773] text-left text-white">{["Job", "Party / Item", "Status", "Plan", "Disp.", "FG Left", ""].map((heading) => <th key={heading} className={`border border-black px-1.5 py-1.5 font-black ${["Plan", "Disp.", "FG Left"].includes(heading) ? "text-right" : ""}`}>{heading}</th>)}</tr></thead><tbody>{pagedRows.length ? pagedRows.map((row, index) => { const dispatched = valueForColumn(row, COLUMNS.indexOf("Total Dispatch"), 0); return <tr key={`${row["Job No."]}-m-${index}`} className="align-top">
  <td className={`border border-black px-1.5 py-1 font-black ${summarySheetCellClass("Job No.", row)}`}><div className="whitespace-nowrap">{valueForColumn(row, COLUMNS.indexOf("Job No."), 0)}</div><div className="whitespace-nowrap text-[9px] font-semibold">{displayDate(row.Date)}</div></td>
  <td className="border border-black px-1.5 py-1"><div className="line-clamp-2 font-bold">{s(row["Party Name"]) || "—"}</div><div className="line-clamp-2 text-[10px] text-slate-600">{s(row["Item Name"]) || "—"}</div></td>
  <td className="border border-black px-1.5 py-1 text-[9.5px] font-bold uppercase leading-tight">{s(row.Status) || "—"}</td>
  <td className={`border border-black px-1.5 py-1 text-right font-bold ${summarySheetCellClass("Planned Qty", row)}`}>{s(valueForColumn(row, COLUMNS.indexOf("Planned Qty"), 0))}</td>
  <td className={`border border-black px-1.5 py-1 text-right font-bold ${summarySheetCellClass("Total Dispatch", row)}`}>{s(dispatched) ? <a href={`#/quality/pdi-report?job=${encodeURIComponent(s(row["Job No."]))}`} target="_blank" rel="noopener noreferrer" className="underline decoration-dotted">{dispatched}</a> : ""}</td>
  <td className={`border border-black px-1.5 py-1 text-right font-bold ${summarySheetCellClass("FG LEFT", row)}`}>{s(valueForColumn(row, COLUMNS.indexOf("FG LEFT"), 0))}</td>
  <td className="border border-black px-1 py-1 text-center"><button type="button" onClick={() => setDetailRow(row)} title="View all details" aria-label="View all details" className="inline-flex h-7 w-7 items-center justify-center rounded border border-black bg-white text-indigo-700"><Eye size={14} /></button></td>
</tr>; }) : <tr><td colSpan={7} className="p-6 text-center text-sm">No summary rows found.</td></tr>}</tbody></table></div> : null}
{detailRow ? (() => { const production = productions.find((p) => s(p.transactionNo || p.jobCardNo) === s(detailRow["Job No."])); const closed = s(detailRow["Job Closed"]) === "Yes"; return <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-modal="true" aria-label="Job details" onClick={() => setDetailRow(null)}><div className="max-h-[88vh] w-full max-w-lg overflow-hidden rounded-t-xl border-2 border-black bg-white sm:rounded-xl" onClick={(event) => event.stopPropagation()}>
  <div className="flex items-center justify-between gap-2 border-b-2 border-black px-3 py-2"><div className="min-w-0"><div className="text-sm font-black">Job {valueForColumn(detailRow, COLUMNS.indexOf("Job No."), 0)} · {displayDate(detailRow.Date)}</div><div className="truncate text-xs font-bold text-slate-600">{s(detailRow["Party Name"])}</div></div><button type="button" onClick={() => setDetailRow(null)} className="rounded border-2 border-black px-3 py-1 text-xs font-bold">Close</button></div>
  <div className="max-h-[66vh] overflow-y-auto"><table className="w-full border-collapse text-xs"><tbody>{selectedColumns.filter((columnIndex) => columnIndex > 0 && COLUMNS[columnIndex] !== "Job Closed").map((columnIndex) => { const column = COLUMNS[columnIndex]; const value = s(valueForColumn(detailRow, columnIndex, 0)); return <tr key={column}><th className="w-[45%] border border-slate-300 bg-slate-50 px-2 py-1 text-left text-[10px] font-black uppercase text-slate-600">{columnTitle(column)}</th><td className={`border border-slate-300 px-2 py-1 font-semibold ${summarySheetCellClass(column, detailRow)}`}>{DOCUMENT_COLUMNS.has(column) && s(detailRow.__productionId) ? documentLink(column, detailRow) : value || "—"}</td></tr>; })}</tbody></table></div>
  {production && isAdmin ? <div className="flex justify-end gap-2 border-t-2 border-black px-3 py-2">{closed ? <button type="button" onClick={() => { uncloseJob(production.id); setDetailRow(null); }} className="rounded bg-amber-600 px-3 py-1.5 text-xs font-bold text-white">Unclose Job</button> : <button type="button" onClick={() => { closeJob(production.id); setDetailRow(null); }} className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">Close Job</button>}</div> : null}
</div></div>; })() : null}
{showCards ? null : <div ref={tableWrapRef} className="overflow-auto rounded border-2 border-black bg-white" {...(showAllRows ? { "data-disable-table-pagination": "true" } : {})}><table data-summary-resizable="true" className="min-w-[1200px] table-fixed border-collapse text-[11px]"><thead><tr>{selectedSections.flatMap((section) => { const segments: number[][] = []; section.columns.forEach((columnIndex) => { if (!segments.length || separatorByColumn.has(columnIndex)) segments.push([columnIndex]); else segments[segments.length - 1].push(columnIndex); }); const widest = segments.reduce((best, segment, at) => (segment.length > segments[best].length ? at : best), 0); return segments.map((segment, at) => <th key={`${section.label}-${segment[0]}`} colSpan={segment.length} style={separatorStyle(segment[0])} className="whitespace-nowrap border border-black bg-[#24165f] px-2 py-2 text-center font-black text-white">{at === widest ? section.label : ""}</th>); })}</tr><tr className="bg-[#0b4773] text-white">{selectedColumns.map((columnIndex) => <th key={`${COLUMNS[columnIndex]}-${columnIndex}`} style={separatorStyle(columnIndex)} className={`whitespace-nowrap border border-black px-2 py-2 font-black ${columnAlignment(COLUMNS[columnIndex])}`}>{columnIndex === 0 ? COLUMNS[columnIndex] : <SortHeader label={columnTitle(COLUMNS[columnIndex])} sortKey={COLUMNS[columnIndex]} sort={sort} onToggle={toggleSort} align={NUMERIC_COLUMNS.has(COLUMNS[columnIndex]) ? "right" : CENTER_COLUMNS.has(COLUMNS[columnIndex]) ? "center" : "left"} />}</th>)}</tr></thead><tbody>{pagedRows.length ? pagedRows.map((row, index) => { const target = findRealizationTargetForDate(realizationTargets, row.Date)?.value; return <tr key={s(row.__productionId) || `${row["Job No."]}-${index}`}>{selectedColumns.map((columnIndex) => { const column = COLUMNS[columnIndex]; const rowColorClass = column === "Realization / kg" ? realizationCellClass(row[column], target) : summarySheetCellClass(column, row); return <td key={`${column}-${columnIndex}`} style={separatorStyle(columnIndex)} className={`${column === "Remarks" ? "min-w-[180px] max-w-[280px] whitespace-normal break-words" : "whitespace-nowrap"} border border-black px-2 py-2 ${columnAlignment(column)} ${rowColorClass}`}>{column === "Update Wastage" ? <WastageCell row={row} isAdmin={isAdmin} onSaved={(id, qty) => setWastageOverrides((current) => ({ ...current, [id]: qty }))} /> : column === "Remarks" && isAdmin && s(row.__productionId) ? <RemarksCell productionId={s(row.__productionId)} value={s(row.Remarks)} onSaved={(id, text) => setRemarksOverrides((current) => ({ ...current, [id]: text }))} /> : column === "Job No." && isAdmin && s(row.__productionId) ? <span className="inline-flex items-center gap-1">{valueForColumn(row, columnIndex, rowOffset + index)}<button type="button" onClick={() => setCorrectJob(row)} title="Correct this job (Corrugation, Printing, Loading, Loading Wastage)" aria-label="Correct this job" className="inline-flex text-slate-500 hover:text-indigo-700"><Pencil size={12} /></button></span> : column === "Temporary Close" ? (isAdmin && s(row.__productionId) ? <label className="inline-flex cursor-pointer items-center justify-center" title="Temporary Close: hide this job from the Summary Sheet (the job stays open)"><input type="checkbox" className="h-5 w-5 cursor-pointer accent-purple-700" checked={s(row["Temporary Close"]) === "Yes"} onChange={(event) => void setTemporaryClose(s(row.__productionId), event.target.checked)} /></label> : "") : column === "Job Closed" && !isAdmin ? (s(row["Job Closed"]) === "Yes" ? `Yes${s(row["Close Date"]) ? ` (${displayDate(row["Close Date"])})` : ""}` : "") : column === "Job Closed" ? s(row["Job Closed"]) === "Yes" ? <div><button type="button" onClick={() => { const production = productions.find((p) => s(p.transactionNo || p.jobCardNo) === s(row["Job No."])); if (production) uncloseJob(production.id); }} className="rounded bg-amber-600 px-2 py-1 font-bold text-white">Unclose Job</button></div> : <button type="button" onClick={() => { const production = productions.find((p) => s(p.transactionNo || p.jobCardNo) === s(row["Job No."])); if (production) closeJob(production.id); }} className="rounded bg-emerald-600 px-2 py-1 font-bold text-white">Close Job</button> : DOCUMENT_COLUMNS.has(column) && s(row.__productionId) ? documentLink(column, row) : column === "Total Dispatch" && s(valueForColumn(row, columnIndex, rowOffset + index)) ? <a href={`#/quality/pdi-report?job=${encodeURIComponent(s(row["Job No."]))}`} target="_blank" rel="noopener noreferrer" title="Open PDI report for this job" className="font-bold underline decoration-dotted underline-offset-2">{valueForColumn(row, columnIndex, rowOffset + index)}</a> : clickableSummaryValue(valueForColumn(row, columnIndex, rowOffset + index))}</td>; })}</tr>; }) : <tr><td colSpan={selectedColumns.length || 1} className="bg-[#eaf2f8] p-8 text-center">No summary rows found.</td></tr>}</tbody></table></div>}
{showAllRows && sortedRows.length ? <div ref={moreSentinel} className="flex items-center justify-center gap-3 py-2 text-xs font-bold text-slate-600"><span>Showing {Math.min(visibleCount, sortedRows.length).toLocaleString("en-IN")} of {sortedRows.length.toLocaleString("en-IN")} jobs</span>{hasMoreRows ? <button type="button" onClick={() => setVisibleCount((count) => count + 500)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-bold text-black hover:bg-slate-100">Show more</button> : null}</div> : null}{showAllRows ? null : <ClientPagination page={page} pageSize={pageSize} totalItems={rows.length} onPageChange={setPage} onPageSizeChange={setPageSize} />}
  </div>;
}

// Status tiles: one colourful tile per status (name top-left, job count below); click filters by it.
const STATUS_TILE_TONES = [
  "from-sky-500 to-blue-700",
  "from-violet-500 to-purple-700",
  "from-amber-400 to-orange-600",
  "from-rose-500 to-red-700",
  "from-emerald-500 to-teal-700",
  "from-fuchsia-500 to-pink-700",
];
function StatusTiles({ counts, active, onPick }: { counts: Array<{ status: string; count: number }>; active: string; onPick: (status: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {counts.map(({ status, count }, index) => {
        const selected = active === status;
        return (
          <button
            key={status}
            type="button"
            onClick={() => onPick(status)}
            aria-pressed={selected}
            title={selected ? `Showing ${status} – click again to show all statuses` : `Show only ${status}`}
            className={`flex min-h-[72px] flex-col items-start justify-between rounded-lg bg-gradient-to-br px-3 py-2 text-left text-white shadow-[2px_2px_0_0_rgba(15,23,42,1)] transition hover:-translate-y-0.5 hover:brightness-110 ${STATUS_TILE_TONES[index % STATUS_TILE_TONES.length]} ${selected ? "ring-4 ring-black ring-offset-2" : active ? "opacity-60" : ""}`}
          >
            <span className="text-[11px] font-black uppercase leading-tight tracking-wide">{status}</span>
            <span className="mt-1 text-2xl font-black leading-none">{count.toLocaleString("en-IN")}</span>
          </button>
        );
      })}
    </div>
  );
}

const formatTileValue = (tile: SummaryTile) => {
  if (tile.value === null) return "";
  if (tile.format === "percent") return `${tile.value.toFixed(2)}%`;
  if (tile.format === "rate") return `₹ ${tile.value.toFixed(2)}`;
  if (tile.format === "money") return `₹ ${Math.round(tile.value).toLocaleString("en-IN")}`;
  if (tile.format === "count") return tile.value.toLocaleString("en-IN");
  return Number(tile.value.toFixed(2)).toLocaleString("en-IN");
};

function SummaryTileGroup({ section }: { section: SummaryTileSection }) {
  return (
    <section className="overflow-hidden rounded-md border-2 border-black bg-white shadow-[2px_2px_0_0_rgba(15,23,42,1)]">
      <div className="flex items-center justify-between border-b-2 border-black bg-[#0c343d] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white">
        <span>{section.title}</span>
      </div>
      <div className={section.columns === 4 ? "grid grid-cols-2 sm:grid-cols-4" : section.columns === 5 ? "grid grid-cols-2 sm:grid-cols-5" : section.columns === 6 ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" : "grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(128px,1fr))]"}>
        {section.tiles.map((tile) => {
          const body = <>
            <div className="line-clamp-2 text-[9.5px] font-black uppercase leading-[1.15] tracking-wide">{tile.label}</div>
            <div className={`mt-1 truncate text-[15px] font-black leading-none ${tile.value === null ? "opacity-40" : ""}`}>{tile.value === null ? "—" : formatTileValue(tile)}</div>
          </>;
          const className = `flex min-h-[54px] flex-col justify-between border-b border-r border-black/40 px-2 py-1.5 ${tile.tone}`;
          const title = tile.value === null ? `${tile.label}: not recorded in the app yet` : tile.note ? `${tile.label}: ${tile.note}` : tile.label;
          // Tiles with a page open it on click (Orders & Dispatch).
          return tile.href
            ? <a key={tile.id} href={`#${tile.href}`} className={`${className} cursor-pointer no-underline hover:brightness-95 hover:underline`} title={`${title} — click to open`}>{body}</a>
            : <div key={tile.id} className={className} title={title}>{body}</div>;
        })}
      </div>
    </section>
  );
}

/** Admin: choose which Summary Sheet columns each user sees on their "Dashboard". */
// Admin: choose the black line (none / thin / thick) before each column, for everyone.
function SeparatorsDialog({ value, columnOrder, onClose, onSaved }: { value: Record<string, SeparatorWidth>; columnOrder: string[] | null; onClose: () => void; onSaved: (next: Record<string, SeparatorWidth>) => void }) {
  const [draft, setDraft] = useState<Record<string, SeparatorWidth>>(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setSaving(true); setError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch("/api/summary-sheet-separators", { method: "PUT", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ separators: draft }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body?.error || response.statusText));
      onSaved(body.separators || draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    } finally {
      setSaving(false);
    }
  };
  const columns = orderColumns(COLUMNS.map((_, index) => index), columnOrder).map((index) => COLUMNS[index]).filter((column) => column !== "Sl No" && column !== "Job No."); // match Summary Sheet display order, including Admin column reordering
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!saving) onClose(); }}>
      <div className="flex max-h-[88vh] w-full max-w-md flex-col rounded border-2 border-black bg-white text-black" role="dialog" aria-modal="true" aria-label="Separators" onClick={(event) => event.stopPropagation()}>
        <div className="border-b-2 border-black px-4 py-3">
          <h3 className="text-lg font-black uppercase">Separators</h3>
          <p className="text-xs font-semibold text-slate-600">Black line before a column, for every user. A line on a hidden column shows before the next shown column.</p>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-2">
          {columns.map((column) => {
            const current = draft[column] || "";
            return (
              <div key={column} className="flex items-center justify-between gap-2 border-b border-slate-200 py-1">
                <span className={`text-xs ${current ? "font-black" : "font-semibold"}`}>{columnTitle(column)}</span>
                <div className="flex gap-1">
                  {(["", "thin", "thick"] as const).map((width) => (
                    <button key={width || "none"} type="button" onClick={() => setDraft((prev) => { const next = { ...prev }; if (width) next[column] = width; else delete next[column]; return next; })} className={`rounded border px-2 py-0.5 text-[11px] font-bold ${current === width ? "border-black bg-black text-white" : "border-slate-400 bg-white text-slate-700 hover:bg-slate-100"}`}>
                      {width === "" ? "None" : width === "thin" ? "Thin" : "Thick"}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {error ? <div className="mx-4 mb-2 rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{error}</div> : null}
        <div className="flex justify-between gap-2 border-t-2 border-black px-4 py-3">
          <button type="button" disabled={saving} onClick={() => setDraft(DEFAULT_SEPARATORS)} className="rounded border-2 border-black px-3 py-1.5 text-xs font-bold disabled:opacity-50">Reset to default</button>
          <div className="flex gap-2">
            <button type="button" disabled={saving} onClick={onClose} className="rounded border-2 border-black px-3 py-1.5 text-xs font-bold disabled:opacity-50">Cancel</button>
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded bg-black px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SummaryUserColumnsDialog({ onClose }: { onClose: () => void }) {
  const [users] = useData<any>("users", [], { firmScope: "all" });
  const setup = useSummarySheetUserColumns();
  const [userIds, setUserIds] = useState<string[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [tileSections, setTileSections] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  // "Copy" on a user with a Dashboard fills the columns from them without selecting them,
  // so the copy can be changed and saved for other users while theirs stays as it is.
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const choosable = COLUMNS.slice(1).filter((column) => !ADMIN_ONLY_COLUMNS.has(column)); // Sl No is always shown; Temporary Close is Admin's
  const userOptions = useMemo(() => users
    .filter((entry: any) => entry?.id && entry.role !== "Admin" && entry.role !== "TruckDriver")
    .map((entry: any) => ({ value: String(entry.id), label: `${entry.name || entry.userId || entry.id}${entry.userId && entry.name ? ` (${entry.userId})` : ""}${entry.status === "Inactive" ? " – Inactive" : ""}`, searchText: `${entry.name || ""} ${entry.userId || ""} ${entry.mobile || ""}` }))
    .sort((a: any, b: any) => a.label.localeCompare(b.label)), [users]);
  const userLabel = (id: string) => userOptions.find((option: any) => option.value === id)?.label || id;
  const configured = Object.entries(setup.users || {}).sort((a, b) => userLabel(a[0]).localeCompare(userLabel(b[0])));
  // Picking users loads the first one's setup, so it can be checked and changed.
  const chooseUsers = (ids: string[]) => {
    setUserIds(ids);
    setMessage("");
    if (copiedFrom) return; // keep the copied columns whatever users are picked
    const existing = setup.users?.[ids[0]];
    if (ids.length && !userIds.length && existing?.length) { setColumns(existing); setTileSections(setup.usersTiles?.[ids[0]] || []); }
    if (!ids.length) { setColumns([]); setTileSections([]); }
  };
  const toggleTile = (section: string) => setTileSections((current) => current.includes(section) ? current.filter((entry) => entry !== section) : [...current, section]);
  const toggle = (column: string) => setColumns((current) => current.includes(column) ? current.filter((entry) => entry !== column) : [...current, column]);
  const save = async (nextColumns: string[]) => {
    if (!userIds.length) { setMessage("Select at least one user."); return; }
    setSaving(true);
    setMessage("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch("/api/summary-sheet-user-columns", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ userIds, columns: COLUMNS.filter((column) => nextColumns.includes(column)), tiles: nextColumns.length ? TILE_SECTION_OPTIONS.map((option) => option.id).filter((id) => tileSections.includes(id)) : [] }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Unable to save.");
      await refreshSummarySheetUserColumns();
      setColumns(nextColumns);
      if (!nextColumns.length) setTileSections([]);
      setCopiedFrom(null);
      setMessage(nextColumns.length ? `Saved for ${userIds.length} user${userIds.length > 1 ? "s" : ""}.` : `Dashboard removed for ${userIds.length} user${userIds.length > 1 ? "s" : ""}.`);
    } catch (error) {
      setMessage((error as Error).message || "Unable to save.");
    } finally {
      setSaving(false);
    }
  };
  return <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-3" onClick={onClose}>
    <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded border-2 border-black bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
      <div className="flex items-center justify-between border-b-2 border-black px-4 py-3">
        <div><div className="text-lg font-black uppercase">User Columns (Dashboard)</div><div className="text-xs font-semibold text-slate-600">Users see the tile boxes and the table columns ticked here, with the filters. No setup = no Dashboard.</div></div>
        <button type="button" onClick={onClose} className="rounded border-2 border-black px-3 py-1 text-sm font-bold hover:bg-slate-100">Close</button>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-3">
          <div><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Users</span><MultiSelect value={userIds} onChange={chooseUsers} options={userOptions} placeholder="Select users..." /></div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-black uppercase text-slate-700">Columns: {columns.length} shown / {choosable.length - columns.length} hidden</span>
            <button type="button" onClick={() => setColumns([...choosable])} className="rounded border-2 border-black px-2 py-1 text-xs font-bold hover:bg-slate-100">Select all</button>
            <button type="button" onClick={() => setColumns([])} className="rounded border-2 border-black px-2 py-1 text-xs font-bold hover:bg-slate-100">Clear</button>
          </div>
          {copiedFrom ? <div className="flex flex-wrap items-center gap-2 rounded border border-indigo-300 bg-indigo-50 px-2 py-1.5 text-xs font-bold text-indigo-900">
            <span>Copied from {userLabel(copiedFrom)} ({(setup.users?.[copiedFrom] || []).length} cols). Pick the new users above, tick any extra columns, then Save.</span>
            <button type="button" onClick={() => { setCopiedFrom(null); setColumns(userIds.length ? setup.users?.[userIds[0]] || [] : []); setTileSections(userIds.length ? setup.usersTiles?.[userIds[0]] || [] : []); }} className="ml-auto rounded border border-indigo-700 bg-white px-2 py-0.5 text-[11px] font-black text-indigo-700 hover:bg-indigo-100">Cancel copy</button>
          </div> : null}
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {choosable.map((column) => {
              const shown = columns.includes(column);
              return <label key={column} className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs ${shown ? "border-emerald-600 bg-emerald-50" : "border-slate-300 bg-white"}`}>
                <span className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={shown} onChange={() => toggle(column)} className="accent-emerald-600" /><span className="truncate font-semibold">{columnTitle(column)}</span></span>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${shown ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"}`}>{shown ? "Shown" : "Hidden"}</span>
              </label>;
            })}
          </div>
          <div className="space-y-1 border-t border-slate-300 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black uppercase text-slate-700">Tiles: {tileSections.length} of {TILE_SECTION_OPTIONS.length} boxes shown</span>
              <button type="button" onClick={() => setTileSections(TILE_SECTION_OPTIONS.map((option) => option.id))} className="rounded border-2 border-black px-2 py-1 text-xs font-bold hover:bg-slate-100">Select all</button>
              <button type="button" onClick={() => setTileSections([])} className="rounded border-2 border-black px-2 py-1 text-xs font-bold hover:bg-slate-100">Clear</button>
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {TILE_SECTION_OPTIONS.map((option) => {
                const shown = tileSections.includes(option.id);
                return <label key={option.id} className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs ${shown ? "border-indigo-600 bg-indigo-50" : "border-slate-300 bg-white"}`}>
                  <span className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={shown} onChange={() => toggleTile(option.id)} className="accent-indigo-600" /><span className="truncate font-semibold">{option.title}</span></span>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${shown ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-600"}`}>{shown ? "Shown" : "Hidden"}</span>
                </label>;
              })}
            </div>
            <div className="text-[11px] font-semibold text-slate-600">The boxes follow the user's From / To dates and filters, the same as for Admin.</div>
          </div>
          {columns.length && !columns.includes("Job Closed") ? <div className="text-[11px] font-semibold text-slate-600">Tip: tick "Job Closed" if these users should be able to Close / Unclose jobs.</div> : null}
        </div>
        <div className="min-w-0">
          <div className="mb-1 text-[10px] font-black uppercase tracking-wide text-slate-600">Users with a Dashboard ({configured.length})</div>
          <div className="space-y-1">
            {configured.length ? configured.map(([id, list]) => <div key={id} className="flex items-stretch gap-1">
              <button type="button" onClick={() => { setCopiedFrom(null); setUserIds([id]); setColumns(list); setTileSections(setup.usersTiles?.[id] || []); setMessage(""); }} title="Edit this user's columns" className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded border px-2 py-1.5 text-left text-xs hover:bg-slate-50 ${!copiedFrom && userIds.length === 1 && userIds[0] === id ? "border-indigo-700 bg-indigo-50" : "border-slate-300"}`}><span className="truncate font-bold">{userLabel(id)}</span><span className="shrink-0 font-black text-emerald-700">{list.length} cols{(setup.usersTiles?.[id] || []).length ? ` · ${(setup.usersTiles?.[id] || []).length} tiles` : ""}</span></button>
              <button type="button" onClick={() => { setCopiedFrom(id); setUserIds([]); setColumns(list); setTileSections(setup.usersTiles?.[id] || []); setMessage(""); }} title={`Copy ${userLabel(id)}'s columns for new users`} className={`shrink-0 rounded border px-2 text-[11px] font-black ${copiedFrom === id ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-700 bg-white text-indigo-700 hover:bg-indigo-50"}`}>Copy</button>
            </div>) : <div className="text-xs text-slate-500">No user has a Dashboard yet.</div>}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t-2 border-black px-4 py-3">
        {message ? <span className="mr-auto text-xs font-bold text-slate-700">{message}</span> : null}
        <button type="button" disabled={saving || !userIds.length} onClick={() => void save([])} className="rounded border-2 border-red-700 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-40">Remove Dashboard</button>
        <button type="button" disabled={saving || !userIds.length || !columns.length} onClick={() => void save(columns)} className="rounded border-2 border-black bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40">{saving ? "Saving…" : `Save for ${userIds.length || 0} user${userIds.length === 1 ? "" : "s"}`}</button>
      </div>
    </div>
  </div>;
}

/** Puts the shown columns in the Admin's saved order; columns not in it keep their default place after the column before them. */
function orderColumns(columns: number[], order: string[] | null): number[] {
  if (!order?.length) return columns;
  const rank = new Map(order.map((name, at) => [name, at]));
  const known = columns.filter((index) => rank.has(COLUMNS[index])).sort((a, b) => (rank.get(COLUMNS[a]) as number) - (rank.get(COLUMNS[b]) as number));
  const result = [...known];
  columns.forEach((index, at) => {
    if (rank.has(COLUMNS[index])) return;
    const before = columns.slice(0, at).reverse().find((prev) => result.includes(prev));
    result.splice(before === undefined ? 0 : result.indexOf(before) + 1, 0, index);
  });
  return result;
}

// Admin: move Summary Sheet columns (drag, or the arrows), for every user.
function ColumnOrderDialog({ value, onClose, onSaved }: { value: string[] | null; onClose: () => void; onSaved: (next: string[] | null) => void }) {
  const allColumns = COLUMNS.slice(1) as string[];
  const [draft, setDraft] = useState<string[]>(() => orderColumns(allColumns.map((_, i) => i + 1), value).map((index) => COLUMNS[index] as string));
  const [dragging, setDragging] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const move = (from: number, to: number) => setDraft((current) => { if (to < 0 || to >= current.length || from === to) return current; const next = [...current]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next; });
  const save = async (order: string[] | null) => {
    setSaving(true); setError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch("/api/summary-sheet-column-order", { method: "PUT", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ order }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body?.error || response.statusText));
      onSaved(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!saving) onClose(); }}>
      <div className="flex max-h-[88vh] w-full max-w-md flex-col rounded border-2 border-black bg-white text-black" role="dialog" aria-modal="true" aria-label="Column Order" onClick={(event) => event.stopPropagation()}>
        <div className="border-b-2 border-black bg-sky-700 px-4 py-3 text-white">
          <h3 className="text-lg font-black uppercase">Column Order</h3>
          <p className="text-xs font-semibold text-sky-100">Drag a column, or use the arrows. Saved for every user; hidden columns keep their place.</p>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2">
          {draft.map((column, at) => (
            <div key={column} draggable onDragStart={() => setDragging(at)} onDragOver={(event) => { event.preventDefault(); if (dragging !== null && dragging !== at) { move(dragging, at); setDragging(at); } }} onDragEnd={() => setDragging(null)}
              className={`flex cursor-grab items-center justify-between gap-2 border-b border-slate-200 px-1 py-1 ${dragging === at ? "bg-sky-100" : "hover:bg-slate-50"}`}>
              <span className="flex items-center gap-2 text-xs font-semibold"><span className="w-6 text-right text-[10px] font-black text-slate-400">{at + 1}</span><span className="text-slate-400">⋮⋮</span>{columnTitle(column)}</span>
              <span className="flex gap-1">
                <button type="button" onClick={() => move(at, 0)} disabled={at === 0} className="rounded border px-1.5 text-[11px] font-bold disabled:opacity-30" title="To the start">⤒</button>
                <button type="button" onClick={() => move(at, at - 1)} disabled={at === 0} className="rounded border px-1.5 text-[11px] font-bold disabled:opacity-30" title="Up">▲</button>
                <button type="button" onClick={() => move(at, at + 1)} disabled={at === draft.length - 1} className="rounded border px-1.5 text-[11px] font-bold disabled:opacity-30" title="Down">▼</button>
              </span>
            </div>
          ))}
        </div>
        {error ? <div className="mx-4 mb-2 rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{error}</div> : null}
        <div className="flex justify-between gap-2 border-t-2 border-black px-4 py-3">
          <button type="button" disabled={saving} onClick={() => void save(null)} className="rounded border-2 border-black px-3 py-1.5 text-xs font-bold disabled:opacity-50">Reset to default</button>
          <div className="flex gap-2">
            <button type="button" disabled={saving} onClick={onClose} className="rounded border-2 border-black px-3 py-1.5 text-xs font-bold disabled:opacity-50">Cancel</button>
            <button type="button" disabled={saving} onClick={() => void save(draft)} className="rounded bg-sky-700 px-3 py-1.5 text-xs font-black text-white disabled:opacity-50">{saving ? "Saving..." : "Save for everyone"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
