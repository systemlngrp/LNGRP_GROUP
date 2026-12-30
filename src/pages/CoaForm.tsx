import { displayJobNo } from "../lib/jobNumber";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Eye, Save } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Select } from "../components/Select";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { activeTemplateForCompany, applyCoaParameterMarks, coaNotNeededObservationIds, dropRowsWithoutSource, buildCoaSourceMap, buildInitialCellValues, lockFluteFixedCells, lockMetReadings, coaInvoiceChoices, coaJobInvoiceKey, coaObservationHints, coaParameterRowParts, coaRowCheck, coaRowLabel, getCoaCellValue, resolveCoaSourceContext, type CoaSourceContext, defaultCoaLayout } from "../lib/coa";
import { coaParameterForLabel, mergeCoaParameters, type CoaParameterRecord } from "../lib/coaParameters";
import { coaFailedObservations, coaMissingFields, coaMissingMessage, printCoaRecord } from "../lib/coaPrint";
import { COA_FETCHED_HEADER_BINDINGS, bindCoaHeaderByLabel, singleCompressionObservation, singleObservationForRows, standardFromTemplateLabel } from "../lib/coaHeaderFields";
import { getOrganizationLogoUrl } from "../lib/pdfLogo";
import { useNpdItemsWithoutStockState } from "../hooks/useNpdItems";
import { resolveCsStandard } from "../lib/pdiResult";
import { COA_PDI_MESSAGE, coaPdiBlockMessage, latestPdiByProduction, pdiStatusByProduction, type JobPdiStatus } from "../lib/coaPdiGate";
import { buildJobLoadingRecords } from "../lib/jobLoadingRecords";
import type { BoardLineQcCheck, Company, CoaCellValue, CoaRecord, CoaTemplate, DispatchPlan, Firm, Invoice, InvoiceLineItem, LoadingSlip, Order, OrderSchedule, PreDispatchInspection, PrintingQcCheck, Production, Setting } from "../types";
import { hasSpecialPermission, PERMISSION_COA_EDIT_FETCHED } from "../lib/specialPermissions";

const field = "w-full rounded border-2 border-black bg-white px-3 py-2 text-sm";
// Filled by the app, not typed: grey background (app convention).
const lockedField = field.replace("bg-white", "bg-slate-200");
const text = (value: unknown) => String(value ?? "").trim();

function cellRows(layout: ReturnType<typeof defaultCoaLayout>) {
  return [...layout.metadataRows, ...layout.parameterRows, ...layout.footerRows];
}

export function CoaForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, activeFirm } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  // Owner's rule (1-Dec-2026): on the COA Form only an Admin may edit values the app
  // fetches (item, ERP, customer, invoice no./qty and every locked reading). Others cannot.
  // Admin, or users given "Edit COA fetched values" in Users Master, may edit fetched values.
  const canEditFetched = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_COA_EDIT_FETCHED);
  // Owner, 24-Dec-2026: opened for one job (from the Summary Sheet): load only that job's data from the
  // server. Picking another job switches to the full lists.
  const [scopeParams] = useSearchParams();
  const presetJobId = !id ? String(scopeParams.get("productionId") || "") : "";
  const [fullMode, setFullMode] = useState(false);
  const scoped = Boolean(presetJobId) && !fullMode;
  const [scope, setScope] = useState<any>(null);
  const [scopeFailed, setScopeFailed] = useState(false);
  useEffect(() => {
    if (!scoped) return;
    let alive = true;
    fetch(`/api/coa/job-scope?productionId=${encodeURIComponent(presetJobId)}`, { headers: getDataAuthHeaders(false) as HeadersInit })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body) => { if (alive) setScope(body); })
      .catch(() => { if (alive) { setScopeFailed(true); setFullMode(true); } });
    return () => { alive = false; };
  }, [scoped, presetJobId]);
  const full = !scoped;
  const [fullProductions, , fullProductionsLoading] = useData<Production>("productions", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [companies, , companiesLoading] = useData<Company>("companies", [], { firmScope: "all", realtimeGapMs: 60_000 });
  const [firms, , firmsLoading] = useData<Firm>("firms", [], { firmScope: "all" });
  const [fullOrders, , fullOrdersLoading] = useData<Order>("orders", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [fullSchedules, , fullSchedulesLoading] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [fullInvoices, , fullInvoicesLoading] = useData<Invoice>("invoices", [], { firmScope: "all", enabled: full, storageKey: "coa-invoices-lite", fields: ["id", "invoiceNo", "tallyInvNo", "status", "date", "updateTimestamp", "firmId", "companyId"], realtimeGapMs: 60_000 });
  const [fullInvoiceLines, , fullInvoiceLinesLoading] = useData<InvoiceLineItem>("invoice_line_items", [], { firmScope: "all", enabled: full, storageKey: "coa-invoice-lines-lite", fields: ["id", "invoiceId", "loadingSlipId", "itemId", "npdId", "qty"], realtimeGapMs: 60_000 });
  const [fullPdis, , fullPdisLoading] = useData<PreDispatchInspection>("pre_dispatch_inspections", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  // COA Parameter Master (built-in list + saved edits).
  const [phpItems] = useData<any>("php_item_master", [], { firmScope: "all", realtimeGapMs: 60_000 });
  const [plateItemRows] = useData<any>("plate_item_master", [], { firmScope: "all", realtimeGapMs: 60_000 });
  const [parameterRecords] = useData<CoaParameterRecord>("coa_parameters", [], { firmScope: "all" });
  const coaParameters = useMemo(() => mergeCoaParameters(parameterRecords), [parameterRecords]);
  // Loading slips and plans: which invoices belong to the job.
  const [fullLoadingSlips, , fullLoadingSlipsLoading] = useData<LoadingSlip>("loading_slips", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [fullDispatchPlans, , fullDispatchPlansLoading] = useData<DispatchPlan>("dispatch_plans", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [fullBoardlineRows] = useData<BoardLineQcCheck>("boardline_qc_checks", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const [fullPrintingRows] = useData<PrintingQcCheck>("printing_qc_checks", [], { firmScope: "all", realtimeGapMs: 60_000, enabled: full });
  const scopeLoading = scoped && !scope;
  const pickList = <T,>(fullList: T[], key: string): T[] => (scoped ? ((scope?.[key] as T[]) || []) : fullList);
  const productions = useMemo(() => pickList(fullProductions, "productions"), [scoped, scope, fullProductions]);
  const orders = useMemo(() => pickList(fullOrders, "orders"), [scoped, scope, fullOrders]);
  const schedules = useMemo(() => pickList(fullSchedules, "schedules"), [scoped, scope, fullSchedules]);
  const invoices = useMemo(() => pickList(fullInvoices, "invoices"), [scoped, scope, fullInvoices]);
  const invoiceLines = useMemo(() => pickList(fullInvoiceLines, "invoiceLines"), [scoped, scope, fullInvoiceLines]);
  const pdis = useMemo(() => pickList(fullPdis, "pdis"), [scoped, scope, fullPdis]);
  const loadingSlips = useMemo(() => pickList(fullLoadingSlips, "loadingSlips"), [scoped, scope, fullLoadingSlips]);
  const dispatchPlans = useMemo(() => pickList(fullDispatchPlans, "dispatchPlans"), [scoped, scope, fullDispatchPlans]);
  const boardlineRows = useMemo(() => pickList(fullBoardlineRows, "boardline"), [scoped, scope, fullBoardlineRows]);
  const printingRows = useMemo(() => pickList(fullPrintingRows, "printing"), [scoped, scope, fullPrintingRows]);
  const productionsLoading = scoped ? scopeLoading : fullProductionsLoading;
  const ordersLoading = scoped ? scopeLoading : fullOrdersLoading;
  const schedulesLoading = scoped ? scopeLoading : fullSchedulesLoading;
  const invoicesLoading = scoped ? scopeLoading : fullInvoicesLoading;
  const invoiceLinesLoading = scoped ? scopeLoading : fullInvoiceLinesLoading;
  const pdisLoading = scoped ? scopeLoading : fullPdisLoading;
  const loadingSlipsLoading = scoped ? scopeLoading : fullLoadingSlipsLoading;
  const dispatchPlansLoading = scoped ? scopeLoading : fullDispatchPlansLoading;
  const [rawTemplates, , templatesLoading] = useData<CoaTemplate>("coa-templates", []);
  // Header boxes of sheet-made templates are bound by their label (Supplier, P.O. No./Date, Vehicle …).
  const templates = useMemo(() => rawTemplates.map((template) => { const bound = singleCompressionObservation(bindCoaHeaderByLabel(template.layout)); const parts = coaParameterRowParts(bound as any); const stdIds = new Set(parts.flatMap((part) => part.std.map((cell) => cell.id))); const rowsList = (bound as any).parameterRows || []; const obsByRow = new Map(parts.map((part) => [rowsList.indexOf(part.row), part.obs.map((cell) => cell.id)] as [number, string[]])); return { ...template, layout: singleObservationForRows(standardFromTemplateLabel(bound, stdIds), obsByRow, /MOISTURE/i) }; }), [rawTemplates]);
  const [settings] = useData<Setting>("settings", []);
  const { items: npdItems, loading: npdLoading } = useNpdItemsWithoutStockState();
  // Everything a job's COA is filled from (6-Dec-2026): the job is not filled in before all of it has
  // loaded, so Item Name / Invoice No. / Qty are not saved blank on a slow load.
  const dataReady = ![productionsLoading, firmsLoading, companiesLoading, ordersLoading, schedulesLoading, invoicesLoading, invoiceLinesLoading, pdisLoading, loadingSlipsLoading, dispatchPlansLoading, templatesLoading, npdLoading].some(Boolean);
  const [records, , , api] = useData<CoaRecord>("coa-records", []);
  const [productionId, setProductionId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [copiedFromTemplate, setCopiedFromTemplate] = useState(false);
  const [layout, setLayout] = useState(defaultCoaLayout());
  const [headerData, setHeaderData] = useState<Record<string, string>>({ coaDate: new Date().toISOString().slice(0, 10) });
  const [cellValues, setCellValues] = useState<Record<string, CoaCellValue>>({});
  const [editingRecord, setEditingRecord] = useState<CoaRecord | null>(null);
  const [loadedId, setLoadedId] = useState("");
  const [message, setMessage] = useState("");
  // A job picked whose PDI is FAIL / not recorded: only its message is shown, no data.
  const [blocked, setBlocked] = useState<{ jobId: string; status: JobPdiStatus; text: string } | null>(null);
  const production = productions.find((value) => value.id === productionId);
  // COA only for jobs whose latest PDI is PASS; the COA's PDI values come from that same PDI.
  const latestPdi = useMemo(() => latestPdiByProduction(productions, pdis), [pdis, productions]);
  // No CS Std on the item (and no CS Required on the PDI) + all checks OK also allows COA.
  const pdiStatus = useMemo(() => {
    const productionById = new Map(productions.map((job) => [job.id, job]));
    return pdiStatusByProduction(productions, pdis, (jobId, inspection) => {
      const job = productionById.get(jobId) as any;
      const item = (npdItems as any[]).find((value) => String(value.id) === String(job?.itemId || job?.npdId) || (text(value.erp) && text(value.erp) === text(job?.erpCode || job?.masterErp || inspection.erpCode)));
      return resolveCsStandard(item?.csKgStd, inspection.csRequired);
    });
  }, [npdItems, pdis, productions]);
  const pdiPassed = (jobId: string) => pdiStatus.get(jobId) === "PASS";
  const jobLoading = useMemo(() => buildJobLoadingRecords(productions, loadingSlips, dispatchPlans), [productions, loadingSlips, dispatchPlans]);
  const contextFor = (job: Production) => resolveCoaSourceContext(job, companies, firms, orders, schedules, invoices, invoiceLines, pdis, boardlineRows, printingRows, npdItems as any[], jobLoading.get(job.id) || [], latestPdi.get(job.id) || null, phpItems as any[], plateItemRows as any[]);
  const context = useMemo<CoaSourceContext | undefined>(() => production ? contextFor(production) : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boardlineRows, companies, firms, invoiceLines, invoices, npdItems, orders, pdis, printingRows, production, schedules, jobLoading, latestPdi, phpItems, plateItemRows]);
  // Vehicle No. = truck of the loading slip(s) of the job's invoice(s); EXP Date = Mfg + template shelf life (6-Dec-2026).
  // Owner, 15-Dec-2026: Vehicle No. = Invoice No. picked on the COA -> its loading slip(s) that carry THIS job -> truck.
  const vehicleForInvoice = (invoiceId: string, job: any) => {
    if (!invoiceId || !job) return "";
    const jobId = String(job.id || "");
    const jobNo = String(job.transactionNo || job.jobCardNo || "").trim();
    const slips = loadingSlips.filter((slip: any) => String(slip.invoiceId || "") === invoiceId && slip.status !== "Cancelled");
    const withJob = slips.filter((slip: any) => { const j = JSON.stringify(slip); return (jobId && j.includes(jobId)) || (jobNo && j.includes(`"${jobNo}"`)); });
    return [...new Set((withJob.length ? withJob : slips).map((slip: any) => String(slip.truckNo || "").trim()).filter(Boolean))].join(", ");
  };
  const withFormSources = (map: Record<string, string>, ctx: any, months?: number, pickedInvoiceId?: string) => {
    map.vehicleNo = vehicleForInvoice(String(pickedInvoiceId || ""), ctx?.job || production);
    const mfg = String(map.mfgDate || "");
    if (Number(months || 0) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(mfg)) {
      const date = new Date(`${mfg}T00:00:00`);
      date.setMonth(date.getMonth() + Number(months));
      map.expDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(mfg)) {
      // Owner, 24-Dec-2026: no shelf life on the template -> EXP Date = MFG Date + 365 days.
      const date = new Date(`${mfg}T00:00:00`);
      date.setDate(date.getDate() + 365);
      map.expDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    } else map.expDate = "";
    return map;
  };
  const sourceMap = useMemo(() => context ? withFormSources(buildCoaSourceMap(context, headerData.coaDate || new Date().toISOString().slice(0, 10)), context, layout.expiryMonths, headerData.invoiceId) : {}, [context, headerData.coaDate, headerData.invoiceId, loadingSlips, layout.expiryMonths]);
  const activeTemplate = context?.company ? activeTemplateForCompany(templates, context.company.id) : undefined;
  const pdiTag = (status?: JobPdiStatus) => status === "PASS" ? "✅ PDI PASS" : status === "FAIL" ? "❌ PDI FAIL" : status === "PENDING" ? "⚠️ PDI not PASS" : "⚠️ PDI not recorded";
  const jobOptions = productions.filter((value) => value.status !== "Cancelled").map((value) => ({ value: value.id, label: `${displayJobNo(text(value.transactionNo || value.jobCardNo))} – ${pdiTag(pdiStatus.get(value.id))}`, searchText: `${value.transactionNo || value.jobCardNo} ${displayJobNo(value.transactionNo || value.jobCardNo)} ${value.companyName || ""} ${value.erpCode || value.masterErp || ""}` }));
  if (scoped) jobOptions.push({ value: "__all__", label: "Show all jobs…", searchText: "all jobs" } as any);
  const isReadOnly = editingRecord?.status === "Final" && !canManage;

  useEffect(() => {
    if (!id || loadedId === id || !records.length) return;
    const record = records.find((value) => value.id === id);
    if (!record) return setMessage("COA record not found.");
    if (!pdis.length || !productions.length) return; // wait for the PDIs before checking
    // Not PASS on the data loaded so far: show the message but keep checking, because the PDIs
    // may still be arriving (the form used to stay on "PDI not recorded" for a job that had passed).
    if (!pdiPassed(record.productionId)) { const status = pdiStatus.get(record.productionId) || "NONE"; setBlocked({ jobId: record.productionId, status, text: coaPdiBlockMessage(status, record.jobNo || "") }); setMessage(""); return; }
    setBlocked(null);
    setLoadedId(id); setCopiedFromTemplate(false); setEditingRecord(record); setProductionId(record.productionId); setTemplateId(record.templateId); setLayout(record.status === "Final" ? (record.templateSnapshot || defaultCoaLayout()) : singleCompressionObservation(record.templateSnapshot || defaultCoaLayout())); setHeaderData(record.headerData || {}); setCellValues(record.cellValues || {});
  }, [id, loadedId, records, pdis, productions, pdiStatus]);

  // "Job + invoice" keys that already have a COA (other than the one open for editing).
  const usedKeys = useMemo(() => {
    const keys = new Map<string, string>();
    records.forEach((record) => {
      if (record.id === editingRecord?.id) return;
      keys.set(coaJobInvoiceKey(record), record.coaNo);
      const number = text(record.invoiceNo ?? record.headerData?.invoiceNo).toUpperCase().replace(/\s+/g, "");
      keys.set(`${record.productionId}|${number}`, record.coaNo);
    });
    return keys;
  }, [records, editingRecord]);
  const selectJob = (nextProductionId: string) => {
    if (nextProductionId === "__all__") { setFullMode(true); return; }
    const nextProduction = productions.find((value) => value.id === nextProductionId);
    if (!nextProduction) return;
    if (!pdiPassed(nextProductionId)) {
      // FAIL / not recorded: show only the message; clear everything else.
      const status = pdiStatus.get(nextProductionId) || "NONE";
      setBlocked({ jobId: nextProductionId, status, text: coaPdiBlockMessage(status, displayJobNo(text(nextProduction.transactionNo || nextProduction.jobCardNo))) });
      setEditingRecord(null); setProductionId(""); setTemplateId(""); setLayout(defaultCoaLayout()); setHeaderData({ coaDate: new Date().toISOString().slice(0, 10) }); setCellValues({}); setMessage("");
      return;
    }
    setBlocked(null);
    setCopiedFromTemplate(false);
    const nextContext = contextFor(nextProduction);
    const nextTemplate = nextContext.company ? activeTemplateForCompany(templates, nextContext.company.id) : undefined;
    // One COA per job + invoice: a single free invoice is picked by itself; with several the user picks one.
    const free = coaInvoiceChoices(nextContext).filter((choice) => !usedKeys.has(`${nextProductionId}|${choice.invoiceId}`) && !usedKeys.has(`${nextProductionId}|${choice.invoiceNo.toUpperCase().replace(/\s+/g, "")}`) && !usedKeys.has(`${nextProductionId}|${choice.appInvoiceNo.toUpperCase().replace(/\s+/g, "")}`));
    const picked = free.length === 1 ? free[0] : undefined;
    const nextSource = { ...withFormSources(buildCoaSourceMap(nextContext), { ...nextContext, job: productions.find((p: any) => p.id === nextProductionId) }, nextTemplate?.layout?.expiryMonths, picked?.invoiceId || ""), invoiceId: picked?.invoiceId || "", invoiceNo: picked?.invoiceNo || "", invoiceQty: picked?.invoiceQty || "" };
    const nextValues = nextTemplate ? buildInitialCellValues(nextTemplate.layout, nextSource, coaParameters) : {};
    setEditingRecord(null); setProductionId(nextProductionId); setTemplateId(nextTemplate?.id || ""); setLayout(nextTemplate ? dropRowsWithoutSource(lockFluteFixedCells(lockMetReadings(applyCoaParameterMarks(nextTemplate.layout, coaParameters), nextValues, coaParameters), nextSource["production.flute"] || "", coaParameters), nextSource, coaParameters) : defaultCoaLayout()); setHeaderData({ ...nextSource, ...(nextTemplate?.layout?.pdfFirmId ? { pdfFirmId: nextTemplate.layout.pdfFirmId, pdfFirmName: nextTemplate.layout.pdfFirmName || firms.find((row) => row.id === nextTemplate.layout.pdfFirmId)?.firmName || "" } : {}) }); setCellValues(nextValues); setMessage(nextTemplate ? "" : "No active COA template is configured for this customer company.");
  };
  // A new COA stopped for PDI opens by itself once that job's PDI shows as PASS (late-arriving PDIs).
  useEffect(() => {
    if (id || !blocked || pdiStatus.get(blocked.jobId) !== "PASS") return;
    selectJob(blocked.jobId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, blocked, pdiStatus]);
  // ?productionId= (PDI Report → Generate COA) opens the form with that job selected.
  const [searchParams] = useSearchParams();
  const presetDone = useRef(false);
  // Safety: if a data source never reports loaded, open the job after 20 s anyway (late values still fill in).
  const [waitedLong, setWaitedLong] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setWaitedLong(true), 20000); return () => window.clearTimeout(timer); }, []);
  useEffect(() => {
    const preset = searchParams.get("productionId");
    if (id || presetDone.current || !preset || productionId) return;
    if (!(dataReady || waitedLong) || !productions.some((value) => value.id === preset) || !companies.length || !templates.length || !pdis.length || !loadingSlips.length) return;
    presetDone.current = true;
    selectJob(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, searchParams, productions, companies, templates, productionId, pdis, loadingSlips, dataReady, waitedLong]);
  // Template fields still blank (to fill by hand or fix the source entry). Saving is still allowed.
  const missingFields = useMemo(() => {
    if (!templateId || !production) return [] as string[];
    const missing: string[] = [];
    if (!text(headerData.invoiceNo)) missing.push("Invoice No.");
    if (!text(headerData.invoiceQty)) missing.push("Invoice Qty.");
    // First observation cell of every master parameter (typed by QC when no reading exists).
    const firstObs = new Map<string, string>();
    coaParameterRowParts(layout).forEach((parts) => { if (parts.obs[0] && coaParameterForLabel(parts.label, coaParameters)) firstObs.set(parts.obs[0].id, parts.label); });
    cellRows(layout).forEach((row) => {
      const name = coaRowLabel(row as any) || text(row.cells.find((cell: any) => cell.kind === "static" && text(cell.label))?.label);
      row.cells.forEach((cell: any) => {
        if (cell.kind !== "binding" && !firstObs.has(cell.id)) return;
        if (!text(getCoaCellValue(cell, cellValues, sourceMap, headerData))) missing.push(firstObs.get(cell.id) || name || text(cell.label) || text(cell.binding));
      });
    });
    return [...new Set(missing)];
  }, [cellValues, coaParameters, headerData, layout, production, sourceMap, templateId]);
  // Observations outside their standard (COA Parameter Master pass rules). Shown, not blocking.
  const outOfStandard = useMemo(() => {
    if (!templateId || !production) return [] as string[];
    const out: string[] = [];
    coaParameterRowParts(layout).forEach((parts) => {
      const parameter = coaParameterForLabel(parts.label, coaParameters);
      if (!parameter) return;
      const valueOf = (cell: any) => text(getCoaCellValue(cell, cellValues, sourceMap, headerData));
      const std = parts.std.map(valueOf);
      const obs = parts.obs.map(valueOf);
      if (coaRowCheck(parameter.code, parameter, std, obs) === "FAIL") out.push(`${parts.label} (${obs.filter(Boolean).join(", ")} vs ${std.filter(Boolean).join(" X ")})`);
    });
    return out;
  }, [cellValues, coaParameters, headerData, layout, production, sourceMap, templateId]);
  const updateHeader = (key: string, value: string) => {
    setHeaderData((current) => {
      // Manually changing the invoice number removes the old invoice ID association.
      const next = { ...current, [key]: value };
      if (key === "invoiceNo") next.invoiceId = "";
      return next;
    });
    if (["invoiceNo", "invoiceQty", "itemName", "erpCode", "companyName", "batchNo"].includes(key)) {
      setCellValues((current) => {
        const updated = { ...current };
        cellRows(layout).forEach((row) => row.cells.forEach((cell: any) => {
          if (cell.binding === key) updated[cell.id] = { ...(updated[cell.id] || {}), value, source: "manual" };
        }));
        return updated;
      });
    }
  };
  const updateCell = (cellId: string, value: string) => setCellValues((current) => ({ ...current, [cellId]: { ...(current[cellId] || {}), value, source: "manual" } }));
  // Invoices of the selected job; Invoice No. is picked from these, never typed.
  const invoiceChoices = useMemo(() => coaInvoiceChoices(context), [context]);
  const usedCoaFor = (choice: { invoiceId: string; invoiceNo: string; appInvoiceNo?: string }) => usedKeys.get(`${productionId}|${choice.invoiceId}`) || usedKeys.get(`${productionId}|${choice.invoiceNo.toUpperCase().replace(/\s+/g, "")}`) || (choice.appInvoiceNo ? usedKeys.get(`${productionId}|${choice.appInvoiceNo.toUpperCase().replace(/\s+/g, "")}`) : "") || "";
  const invoiceOptions = [
    // Shown only as a way to clear a pick; an unpicked box shows how many invoices the job has.
    ...(invoiceChoices.length ? [{ value: "__none__", label: "No invoice (blank)" }] : []),
    ...invoiceChoices.map((choice) => ({ value: choice.invoiceId, label: `${choice.invoiceNo}${choice.date ? ` · ${choice.date.split("-").reverse().join("-")}` : ""}${choice.invoiceQty ? ` · Qty ${choice.invoiceQty}` : ""}${usedCoaFor(choice) ? ` · COA made (${usedCoaFor(choice)})` : ""}` })),
    // An older COA whose invoice text is not one of the job's invoices keeps showing what was saved.
    ...(headerData.invoiceNo && !headerData.invoiceId && !invoiceChoices.some((choice) => choice.invoiceNo === headerData.invoiceNo) ? [{ value: "__saved__", label: `${headerData.invoiceNo} (as saved)` }] : []),
  ];
  const invoiceValue = headerData.invoiceId || (invoiceChoices.find((choice) => choice.invoiceNo === headerData.invoiceNo)?.invoiceId) || (headerData.invoiceNo ? "__saved__" : "");
  // New, unsaved COA: fetched boxes still empty fill in by themselves when their data arrives late;
  // a single free invoice is picked once invoices load. Typed values are never overwritten.
  useEffect(() => {
    if (id || editingRecord || !productionId || !templateId) return;
    setCellValues((current) => {
      let changed = false;
      const updated = { ...current };
      cellRows(layout).forEach((row) => row.cells.forEach((cell: any) => {
        if (cell.kind !== "binding" || !cell.binding) return;
        const stored = current[cell.id];
        if (stored?.source === "manual" || String(stored?.value ?? "").trim()) return;
        const fromHeader = String(headerData[cell.binding] ?? "").trim();
        const fresh = fromHeader || (["invoiceId", "invoiceNo", "invoiceQty"].includes(cell.binding) ? "" : String(sourceMap[cell.binding] ?? "").trim());
        if (!fresh) return;
        updated[cell.id] = { ...(stored || {}), value: fresh, sourceValue: fresh, source: "auto" };
        changed = true;
      }));
      return changed ? updated : current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, editingRecord, productionId, templateId, layout, sourceMap, headerData]);
  useEffect(() => {
    if (id || editingRecord || !productionId || headerData.invoiceId || String(headerData.invoiceNo || "").trim()) return;
    const free = invoiceChoices.filter((choice) => !usedCoaFor(choice));
    if (free.length === 1) pickInvoice(free[0].invoiceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, editingRecord, productionId, invoiceChoices, headerData.invoiceId, headerData.invoiceNo]);
  const pickInvoice = (invoiceId: string) => {
    if (invoiceId === "__saved__") return;
    const choice = invoiceChoices.find((value) => value.invoiceId === invoiceId);
    if (choice && usedCoaFor(choice)) return setMessage(`COA ${usedCoaFor(choice)} is already made for this job and invoice ${choice.invoiceNo}. Only one COA per job + invoice.`);
    setMessage("");
    const next = { invoiceId: choice?.invoiceId || "", invoiceNo: choice?.invoiceNo || "", invoiceQty: choice?.invoiceQty || "" };
    setHeaderData((current) => ({ ...current, ...next }));
    // The certificate's own Invoice No. / Qty cells follow the pick.
    setCellValues((current) => {
      const updated = { ...current };
      cellRows(layout).forEach((row) => row.cells.forEach((cell: any) => {
        if (cell.binding === "invoiceNo" || cell.binding === "invoiceQty") { const value = next[cell.binding as "invoiceNo" | "invoiceQty"]; updated[cell.id] = { value, sourceValue: value, source: value ? "auto" : "default" }; }
        if (cell.binding === "vehicleNo") { const value = vehicleForInvoice(next.invoiceId, production); updated[cell.id] = { value, sourceValue: value, source: value ? "auto" : "default" }; }
      }));
      return updated;
    });
  };
  const copyFromTemplate = () => {
    if (isReadOnly) return setMessage("You do not have permission to modify this COA.");
    if (!activeTemplate) return setMessage("No active COA template is available for this customer.");
    // Copying while item / QC data still load leaves NPD standards blank (8-Dec-2026).
    if (!dataReady) return setMessage("Item and QC data are still loading. Wait a moment, then click Copy from Template again.");
    if (!window.confirm("Copy the latest customer template into this COA? This replaces the current parameter layout, standards and observations. The COA will not change until you click Save.")) return;
    const nextValues = buildInitialCellValues(activeTemplate.layout, { ...sourceMap, ...headerData }, coaParameters);
    const nextLayout = dropRowsWithoutSource(lockFluteFixedCells(
      lockMetReadings(applyCoaParameterMarks(activeTemplate.layout, coaParameters), nextValues, coaParameters),
      sourceMap["production.flute"] || "",
      coaParameters,
    ), sourceMap, coaParameters);
    setTemplateId(activeTemplate.id);
    setLayout(nextLayout);
    setCellValues(nextValues);
    setCopiedFromTemplate(true);
    setMessage("Latest template copied. Review the values and click Save to apply it to this COA.");
  };
  const buildRecord = (): CoaRecord | null => {
    if (!production || !context?.company || !templateId) return null;
    const template = templates.find((value) => value.id === templateId);
    const now = new Date().toISOString();
    return { id: editingRecord?.id || crypto.randomUUID(), coaNo: editingRecord?.coaNo || `COA-${new Date().getFullYear()}-${Date.now()}`, templateId, templateVersion: copiedFromTemplate ? (template?.version || 1) : (editingRecord?.templateVersion || template?.version || 1), templateSnapshot: copiedFromTemplate ? layout : (editingRecord?.templateSnapshot || layout), companyId: context.company.id, companyName: context.company.name, firmId: activeFirm?.id || context.firm?.id, firmName: activeFirm?.firmName || context.firm?.firmName || production.firmName, productionId: production.id, jobNo: text(production.transactionNo || production.jobCardNo), erpCode: headerData.erpCode || sourceMap.erpCode, itemName: headerData.itemName || sourceMap.itemName, invoiceNo: headerData.invoiceNo || "", invoiceQty: headerData.invoiceQty || "", batchNo: (canEditFetched && headerData.batchNo) || sourceMap.batchNo || headerData.batchNo || "", coaDate: headerData.coaDate || now.slice(0, 10), headerData, cellValues, status: editingRecord?.status === "Final" ? "Final" : "Draft", createdBy: editingRecord?.createdBy || text(user?.userId || user?.name), createdTimestamp: editingRecord?.createdTimestamp || now, updatedBy: text(user?.userId || user?.name) || "System User", updateTimestamp: now };
  };
  // Boxes still empty (owner's rule, 4-Dec-2026): shown dark red at once; no Save Draft,
  // Preview / PDF until every data box and every parameter with a Standard has its Observation.
  const liveRecord = buildRecord();
  const liveMissing = liveRecord ? coaMissingFields(liveRecord) : { ids: [] as string[], labels: [] as string[] };
  const missingIds = liveMissing.ids;
  const liveFailed = liveRecord ? coaFailedObservations(liveRecord, coaParameters) : { ids: [] as string[], labels: [] as string[] };
  const preview = () => {
    const record = buildRecord();
    if (!record) return setMessage("Select a Job No. with a customer that has an active COA template.");
    const missing = coaMissingFields(record);
    if (missing.labels.length) return setMessage(coaMissingMessage("downloading the COA PDF", missing) + " Empty boxes are marked dark red.");
    const failed = coaFailedObservations(record, coaParameters);
    if (failed.labels.length) return setMessage(`Cannot print or download: ${failed.labels.length} observation(s) out of standard – ${failed.labels.join(" · ")}. Red boxes must be within standard.`);
    // Heading as on the app's other PDFs: logo, firm name, address and GSTIN of the PDF firm (else the job firm).
    // Owner, 30-Dec-2026: COA choice, else the template's "Firm Name (on COA)", else the job firm.
    const firm = firms.find((value) => value.id === (record.headerData?.pdfFirmId || (record as any).templateSnapshot?.pdfFirmId || record.firmId)) || firms.find((value) => value.firmName === (record.headerData?.pdfFirmName || (record as any).templateSnapshot?.pdfFirmName || record.firmName));
    printCoaRecord(record, { name: firm?.firmName || record.headerData?.pdfFirmName || (record as any).templateSnapshot?.pdfFirmName || record.firmName || activeFirm?.firmName || "", address: firm?.address || "", gst: firm?.gstDetails || "", logo: getOrganizationLogoUrl(settings[0]) });
  };
  const save = async () => {
    if (!production || !context?.company || !templateId) return setMessage("Select a Job No. with a customer that has an active COA template.");
    if (isReadOnly) return setMessage("Final COAs cannot be edited by this user.");
    if (!pdiPassed(production.id)) return setMessage(COA_PDI_MESSAGE);
    const record = buildRecord();
    if (!record) return setMessage("Unable to build COA record.");
    const missing = coaMissingFields(record);
    if (missing.labels.length) return setMessage(coaMissingMessage("saving", missing) + " Empty boxes are marked dark red.");
    // A COA saved earlier keeps saving while its invoice is unchanged (older data may hold repeats).
    const existingCoa = editingRecord && coaJobInvoiceKey(editingRecord) === coaJobInvoiceKey(record) ? "" : usedKeys.get(coaJobInvoiceKey(record));
    if (existingCoa) return setMessage(record.invoiceNo ? `COA ${existingCoa} is already made for this job and invoice ${record.invoiceNo}. Only one COA per job + invoice.` : `COA ${existingCoa} is already made for this job without an invoice. Open that COA, or pick an invoice.`);
    try { if (editingRecord) await api.saveItem(record); else await api.addItem(record); navigate("/quality/coa/master", { replace: true }); } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save COA."); }
  };
  // QC targets shown in empty observation boxes (hint only; never saved as a reading).
  const notNeededObservations = useMemo(() => coaNotNeededObservationIds(layout, (cell) => String(getCoaCellValue(cell, cellValues, sourceMap, headerData) ?? ""), coaParameters), [layout, cellValues, sourceMap, headerData, coaParameters]);
  const observationHints = useMemo(() => coaObservationHints(layout, sourceMap, coaParameters, notNeededObservations), [layout, sourceMap, coaParameters, notNeededObservations]);
  const renderCell = (cell: any) => {
    const value = cell.kind === "static" ? cell.label || "" : getCoaCellValue(cell, cellValues, sourceMap, headerData);
    // Fetched values (locked readings, item name, invoice no./qty) are editable by an Admin only.
    // Header fields from the template: locked unless the template marks the row editable.
    const headerBound = COA_FETCHED_HEADER_BINDINGS.includes(cell.binding);
    const invoiceField = headerBound;
    const locked = !canEditFetched && (Boolean(cell.locked) || (headerBound && !cell.editable));
    const failedCell = liveFailed.ids.includes(cell.id);
    const redCell = (missingIds.includes(cell.id) && !String(value ?? "").trim()) || failedCell;
    const red = redCell ? " border-red-950! bg-red-700! text-white! placeholder:text-red-100!" : "";
    const styles = { backgroundColor: redCell ? undefined : cell.background || "transparent", color: cell.color || "#111", fontWeight: cell.bold ? 700 : 400, fontStyle: cell.italic ? "italic" : "normal", textAlign: cell.align || "center" } as const;
    return <td key={cell.id} colSpan={Math.max(1, cell.colSpan || 1)} rowSpan={Math.max(1, cell.rowSpan || 1)} style={styles} className={`border border-black p-1 align-middle ${redCell ? "bg-red-800!" : ""}`}>{cell.kind === "static" ? <span className="whitespace-pre-wrap">{value}</span> : cell.inputType === "textarea" ? <textarea className={`${field} min-h-16 border-black bg-white${red}`} value={value} disabled={isReadOnly} onChange={(event) => updateCell(cell.id, event.target.value)} /> : <input className={`${locked ? lockedField : field} border-black${red}`} style={{ fontWeight: cell.bold ? 700 : undefined, textAlign: locked ? "center" : undefined }} type={cell.inputType === "number" || cell.inputType === "date" ? cell.inputType : "text"} value={value} placeholder={observationHints[cell.id] || undefined} title={locked ? "Filled by the app (not typed)" : observationHints[cell.id] || undefined} disabled={isReadOnly} readOnly={locked} required={cell.required} onChange={(event) => {
      if (locked) return;
      if (invoiceField) updateHeader(cell.binding, event.target.value);
      else updateCell(cell.id, event.target.value);
    }} />}</td>;
  };

  return <div className="space-y-5 text-black"><div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black pb-3"><div><h2 className="text-xl font-bold uppercase">COA Form</h2><p className="text-sm font-semibold text-slate-600">Company-wise COA generation</p></div></div>{message && <div className="rounded border-2 border-amber-700 bg-amber-50 p-3 font-bold">{message}</div>}{!id && !productionId && searchParams.get("productionId") && !dataReady && !waitedLong ? <div role="status" className="rounded border-2 border-indigo-700 bg-indigo-50 p-3 font-bold">Loading job data… the job opens once item, invoice and order data have loaded.</div> : null}{blocked ? <div role="alert" className={`rounded border-2 p-4 text-lg font-black ${blocked.status === "FAIL" ? "border-red-700 bg-red-50 text-red-800" : "border-amber-700 bg-amber-50 text-amber-900"}`}>{blocked.text}</div> : null}{!blocked && liveMissing.labels.length ? <div role="alert" className="rounded border-2 border-red-900 bg-red-700 p-3 text-sm font-bold text-white">{liveMissing.ids.length} box{liveMissing.ids.length === 1 ? "" : "es"} still empty (dark red). Fill them to Save Draft, Preview or Print: {liveMissing.labels.slice(0, 8).join(", ")}{liveMissing.labels.length > 8 ? ` and ${liveMissing.labels.length - 8} more` : ""}.</div> : null}{!blocked && missingFields.length ? <div className="rounded border-2 border-yellow-600 bg-yellow-50 p-3 text-sm font-bold text-yellow-900">Not found (type the reading, or fix the source entry): {missingFields.join(", ")}</div> : null}{!blocked && outOfStandard.length ? <div role="alert" className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{outOfStandard.length} observation{outOfStandard.length === 1 ? "" : "s"} out of standard (red boxes) – Print / Download blocked: {outOfStandard.join(" · ")}</div> : null}<section className="rounded border-2 border-black bg-white p-4"><h3 className="mb-4 bg-cyan-800 p-3 font-bold uppercase text-white">Job Details</h3><div className={`grid gap-3 md:grid-cols-2 xl:grid-cols-4 ${blocked ? "[&>label:not(:first-child)]:hidden" : ""}`}><label className="space-y-1 xl:col-span-2"><span className="font-bold">Job No. *</span><Select value={productionId || blocked?.jobId || ""} onChange={selectJob} options={jobOptions} placeholder="Select Job No." disabled={Boolean(editingRecord)} /></label><label className="space-y-1"><span className="font-bold">Customer Company</span><input className={lockedField} readOnly value={context?.company?.name || headerData.companyName || ""} /></label><label className="space-y-1"><span className="font-bold">Internal Firm</span><input className={lockedField} readOnly value={activeFirm?.firmName || context?.firm?.firmName || headerData.firmName || ""} /></label><label className="space-y-1"><span className="font-bold">PDF Firm Name</span><Select value={headerData.pdfFirmId || ""} onChange={(value) => { const firm = firms.find((row) => row.id === value); setHeaderData((current) => ({ ...current, pdfFirmId: value || "", pdfFirmName: firm?.firmName || "" })); }} options={[{ value: "", label: layout?.pdfFirmName ? `Template: ${layout.pdfFirmName}` : "Default (job firm)" }, ...firms.map((firm) => ({ value: firm.id, label: firm.firmName }))]} placeholder={layout?.pdfFirmName ? `Template: ${layout.pdfFirmName}` : "Default (job firm)"} disabled={isReadOnly} /></label><label className="space-y-1"><span className="font-bold">ERP</span><input className={canEditFetched ? field : lockedField} readOnly={!canEditFetched} disabled={canEditFetched && isReadOnly} value={headerData.erpCode || sourceMap.erpCode || ""} onChange={(event) => { if (canEditFetched) updateHeader("erpCode", event.target.value); }} /></label><label className="space-y-1"><span className="font-bold">Item</span><input className={canEditFetched ? field : lockedField} readOnly={!canEditFetched} disabled={canEditFetched && isReadOnly} value={headerData.itemName || sourceMap.itemName || ""} onChange={(event) => { if (canEditFetched) updateHeader("itemName", event.target.value); }} /></label><label className="space-y-1"><span className="font-bold">COA Date *</span><input type="date" className={field} value={headerData.coaDate || ""} disabled={isReadOnly} onChange={(event) => updateHeader("coaDate", event.target.value)} /></label><label className="space-y-1"><span className="font-bold">Invoice No.</span><Select wrapLabels value={invoiceValue} onChange={pickInvoice} options={invoiceOptions} placeholder={invoiceChoices.length ? `Select invoice (${invoiceChoices.length} on this job)` : "No invoice on this job yet"} noOptionsMessage="No invoice on this job yet" disabled={isReadOnly || !productionId} />{canEditFetched ? <input className={field} value={headerData.invoiceNo || ""} disabled={isReadOnly} onChange={(event) => updateHeader("invoiceNo", event.target.value)} placeholder="Admin: enter or correct invoice number" aria-label="Editable invoice number" /> : null}</label><label className="space-y-1"><span className="font-bold">Invoice Qty.</span><input className={canEditFetched ? field : lockedField} type="number" min="0" step="any" value={headerData.invoiceQty || ""} disabled={canEditFetched && isReadOnly} readOnly={!canEditFetched} onChange={(event) => { if (canEditFetched) updateHeader("invoiceQty", event.target.value); }} /></label><label className="space-y-1"><span className="font-bold">Batch No. <span className="text-xs text-slate-500">(= Job No.)</span></span><input className={canEditFetched ? field : lockedField} readOnly={!canEditFetched} disabled={canEditFetched && isReadOnly} value={(canEditFetched && headerData.batchNo) || sourceMap.batchNo || headerData.batchNo || ""} onChange={(event) => { if (canEditFetched) updateHeader("batchNo", event.target.value); }} /></label></div></section>{blocked ? null : templateId ? <section className="rounded border-2 border-black bg-white p-4"><div className="mb-4 border-b-2 border-black pb-2"><h3 className="text-lg font-black uppercase">{layout.title}</h3><p className="text-sm font-semibold text-slate-600">Template version {templates.find((value) => value.id === templateId)?.version || editingRecord?.templateVersion || "historical"}</p></div><div className="overflow-auto"><table className="min-w-[900px] border-collapse text-xs"><tbody>{cellRows(layout).map((row) => <tr key={row.id}>{row.cells.map(renderCell)}</tr>)}</tbody></table></div><div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t-2 border-black pt-3"><label className="mr-auto flex cursor-pointer items-center gap-2 rounded border-2 border-black px-3 py-2 text-sm font-bold"><input type="checkbox" className="h-4 w-4" checked={headerData.letterPad === "Yes"} disabled={isReadOnly} onChange={(event) => setHeaderData((current) => ({ ...current, letterPad: event.target.checked ? "Yes" : "" }))} />Print on Letter Pad <span className="text-xs font-semibold text-slate-500">(no firm details in PDF)</span></label><button type="button" onClick={copyFromTemplate} disabled={isReadOnly || !activeTemplate || !dataReady} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-4 py-2 font-bold disabled:opacity-50" title="Replace this COA layout and values with the latest active customer template"><Copy size={16} /> Copy from Template</button><button type="button" onClick={preview} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-4 py-2 font-bold"><Eye size={16} /> Preview / Print</button><button type="button" onClick={() => void save()} disabled={isReadOnly} className="inline-flex items-center gap-2 rounded bg-indigo-700 px-4 py-2 font-bold text-white disabled:opacity-50"><Save size={16} /> Save Draft</button></div></section> : <div className="rounded border-2 border-black bg-white p-8 text-center font-bold">Select a Job No. to load its active company template.</div>}</div>;
}
