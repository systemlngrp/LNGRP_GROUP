import { computePendingPoRows, isPlannableProductionOrder, poApplicableCompanyIds } from "./pendingPo";
import type {
  Company,
  DispatchPlan,
  Firm,
  GateEntry,
  GatePass,
  Indent,
  IndentLine,
  Invoice,
  InvoiceLineItem,
  LoadingSlip,
  Machine,
  Material,
  MaterialIn,
  MaterialIssue,
  MaterialIssueLine,
  MaterialIssueReelLine,
  MaterialReturn,
  MaterialReturnLine,
  MaterialReturnReelLine,
  Order,
  OrderSchedule,
  Production,
  ProductionProcessing,
  PurchaseOrder,
  PurchaseOrderLine,
  SampleRequest,
  Setting,
} from "../types";
import { getPendingDailyConsumables } from "./dailyConsumables";
import { deriveGatePassState, hasSavedReturnableReceiptGateEntry, isReturnableGatePass } from "./gatePassState";
import { canCreateMrrForGateEntry } from "./gateEntryState";
import { parseMandatoryMachinesByType } from "./mandatoryMachines";
import { buildProductionCorrugatedSheetUsageMap, buildProductionMaterialUsageMap, getProductionActualPaperUsed, hasProductionCorrugatedSheetUsage } from "./productionMaterialUsage";
import { getRequiredMachinesForProduction, resolveProductionProcessingRoute } from "./productionType";
import { normalizeMachineName } from "./productionMachineNames";
import { getCurrentProcessingMachine, isCorrugationLinerComplete, isMachineStepFull } from "./productionProcessingProgress";
import { buildOrderSourceByScheduleId, buildScheduleConsumptionByScheduleId } from "./productionScheduleQty";
import { computePendingLinkedPlanningRows } from "./pendingLinkedPlanning";
import { isJobDueByToday, isJobOnOrAfterPendingReturnStart, isProductionClosed, isProductionPendingMaterialIssue, isProductionPendingPH, isProductionReadyForTally } from "./productionStageFilters";
import { withIndentTotals } from "./indentTotals";
import { getPendingReturnJobReelLines } from "./materialMovement";
import { buildReelTransferContext, DEFAULT_REEL_TRANSFER_WINDOW_HOURS, getCorrugationFullTime } from "./reelTransfer";
import { countEligibleLoadingPlans } from "./pendingLoadingEligibility";
import { isPendingDailyConsumableTally } from "./materialIssueClassification";
import { buildPendingInvoicingContext, getPendingInvoicingSlip } from "./pendingInvoicing";
import { buildLoadedQtyByScheduleId, getScheduleDispatchPendingQty } from "./dispatchPlanBalances";
import { normalizeOrderItemSource } from "./orderItems";
import { slipAwaitsWastageConfirmation } from "./loadingWastageConfirmation";
import { orderScheduleTotals } from "./orderCancelRule";

type OrderCatalogItem = {
  id: string;
  erp?: string | number;
  name?: string;
  raw?: Record<string, unknown>;
};
type PendingTaskUser = {
  id?: string;
  name?: string;
  role?: string;
};


export type PendingTaskRow = {
  name: string;
  countKey: string;
  count: number;
  section: PendingTaskSection;
};

export type PendingTaskSection = "Purchase" | "Orders" | "Jobs" | "Sales" | "Gate Pass";

export type PendingTaskGroup = {
  section: PendingTaskSection;
  rows: PendingTaskRow[];
  sectionTotal: number;
};

export const PENDING_TASK_DEFINITIONS = [
  { section: "Purchase", name: "Indent Pending", countKey: "/indent/pending" },
  { section: "Purchase", name: "Pending PO Items", countKey: "/purchase-orders/pending-indent-lines" },
  { section: "Purchase", name: "Purchase Order Pending Approval", countKey: "/purchase-orders/pending-approval" },
  { section: "Purchase", name: "Pending Material Receipt", countKey: "/material-receipt/pending-mrr" },
  { section: "Purchase", name: "Pending MRR Approvals", countKey: "/material-receipt/approvals" },
  { section: "Purchase", name: "Pending MRR Tally Posting", countKey: "/material-receipt/pending-tally" },
  { section: "Purchase", name: "Pending Debit Note", countKey: "/material-receipt/pending-debit-note" },
  { section: "Purchase", name: "Pending Credit Note", countKey: "/material-receipt/pending-credit-note" },
  { section: "Jobs", name: "Pending Non-Job Material Issue", countKey: "/material-movement/pending-non-job-issue" },
  { section: "Jobs", name: "Pending Consumption Tally Posting", countKey: "/material-movement/pending-consumption-tally" },
  { section: "Orders", name: "Pending AI Approval", countKey: "/orders/pending-ai-approval" },
  { section: "Orders", name: "Pending Salesman Approval", countKey: "/orders/pending-ph" },
  { section: "Orders", name: "Pending Scheduling", countKey: "/orders/pending-scheduling" },
  { section: "Orders", name: "Pending PO & ERP Selection", countKey: "/production/pending-po" },
  { section: "Jobs", name: "Pending Production Plan", countKey: "/production/pending" },
  { section: "Jobs", name: "Pending NPD", countKey: "/production/pending-npd" },
  { section: "Jobs", name: "Pending Material Issue", countKey: "/production/pending-consumption" },
  { section: "Jobs", name: "Pending Material Return", countKey: "/production/pending-material-return" },
  { section: "Jobs", name: "Job Transfer", countKey: "/production/pending-job-transfer" },
  { section: "Jobs", name: "Pending Printing", countKey: "/production/pending-printing" },
  { section: "Jobs", name: "Pending Production Tally Entry", countKey: "/production/pending-tally" },
  { section: "Jobs", name: "Pending Job Closure", countKey: "/production/pending-job-closure" },
  { section: "Jobs", name: "Pending Machine Processing", countKey: "/production/pending-machine-processing" },
  { section: "Jobs", name: "Pending PHP Planning", countKey: "/production/php/pending-planning" },
  { section: "Jobs", name: "Pending Plate Planning", countKey: "/production/plate/pending-planning" },
  { section: "Jobs", name: "Pending PHP/Plate Production", countKey: "/production/php-plate/pending-production" },
  { section: "Jobs", name: "Pending Samples", countKey: "/samples/pending" },
  { section: "Sales", name: "Pending Dispatch Planning", countKey: "/dispatch/pending-planning" },
  { section: "Sales", name: "Pending Loading", countKey: "/loading/pending" },
  { section: "Sales", name: "Pending PHP Loading Tally", countKey: "/loading/php/pending-tally" },
  { section: "Sales", name: "Pending Plate Loading Tally", countKey: "/loading/plate/pending-tally" },
  { section: "Sales", name: "Pending Loading Wastage", countKey: "/billing/pending-loading-wastage" },
  { section: "Sales", name: "Pending Invoicing", countKey: "/billing/pending" },
  { section: "Sales", name: "Pending Billing Tally Posting", countKey: "/billing/pending-tally" },
  { section: "Gate Pass", name: "Pending Returnable Gate Pass Items", countKey: "/gate-pass/pending-returnable" },
] as const;

const PENDING_TASK_SECTION_ORDER: PendingTaskSection[] = ["Purchase", "Orders", "Jobs", "Sales", "Gate Pass"];
export type BuildPendingTaskCountsArgs = {
  firms: Firm[];
  materialIn: MaterialIn[];
  productions: Production[];
  phpJobMaster: Production[];
  plateJobMaster: Production[];
  materials: Material[];
  orders: Order[];
  npdItems: Array<{ id: string; erp?: string | number; name?: string; boxType?: string; rapc?: string | number }>;
  materialIssues: MaterialIssue[];
  materialIssueLines: MaterialIssueLine[];
  materialIssueReelLines: MaterialIssueReelLine[];
  materialReturns: MaterialReturn[];
  materialReturnLines: MaterialReturnLine[];
  materialReturnReelLines: MaterialReturnReelLine[];
  sampleRequests: SampleRequest[];
  indents: Indent[];
  indentLines: IndentLine[];
  purchaseOrders: PurchaseOrder[];
  purchaseOrderLines?: PurchaseOrderLine[];
  gateEntries: GateEntry[];
  schedules: OrderSchedule[];
  dispatchPlans: DispatchPlan[];
  loadingSlips: LoadingSlip[];
  phpLoadingSlips: LoadingSlip[];
  plateLoadingSlips: LoadingSlip[];
  invoices: Invoice[];
  gatePasses?: GatePass[];
  companies?: Company[];
  invoiceLineItems?: InvoiceLineItem[];
  machines?: Machine[];
  processing?: ProductionProcessing[];
  settings?: Setting[];
  consumptions?: Array<{ status?: string }>;
  pendingJobClosureCount?: number;
  user?: PendingTaskUser | null;
  resolveOrderItem?: (order?: Order) => OrderCatalogItem | undefined;
  findItemAcrossSources?: (itemId: string, source?: string, erpCode?: string | number) => OrderCatalogItem | undefined;
  itemsBySource?: Record<string, OrderCatalogItem[]>;
};

const isPendingPH = (status?: string | null) => !status || status === "Pending PH";
const normalizeDate = (value?: string | null) => String(value || "").slice(0, 10);

function parseLocalYmd(dateStr?: string) {
  if (!dateStr) return null;
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, monthIndex, day);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

function normalizeErpCode(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

function toOptionalNumber(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : undefined;
}

/** Group rows by key, keeping the original row order inside each group. */
function groupBy<T, K>(rows: T[], getKey: (row: T) => K) {
  const groups = new Map<K, T[]>();
  rows.forEach((row) => {
    const key = getKey(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  });
  return groups;
}

/** Map key -> first row with that key (same result as Array.find on that key). */
function firstBy<T, K>(rows: T[], getKey: (row: T) => K) {
  const index = new Map<K, T>();
  rows.forEach((row) => {
    const key = getKey(row);
    if (!index.has(key)) index.set(key, row);
  });
  return index;
}

/**
 * Normalized ERP -> first item (in list order) carrying that ERP in any of its
 * ERP fields. Equivalent to scanning the list with items.find(...).
 */
function indexItemsByErp(items: OrderCatalogItem[]) {
  const index = new Map<string, OrderCatalogItem>();
  items.forEach((item) => {
    const raw = item.raw || {};
    [item.erp, raw.erpItemCode, raw.masterItemNameErpCode].forEach((value) => {
      const key = normalizeErpCode(value);
      if (!index.has(key)) index.set(key, item);
    });
  });
  return index;
}

function findItemByErpIndexed(index: Map<string, OrderCatalogItem>, erpCode: string) {
  const normalizedErp = normalizeErpCode(erpCode);
  if (!normalizedErp) return undefined;
  return index.get(normalizedErp);
}

function getSetsPerBox(item?: OrderCatalogItem) {
  return toOptionalNumber(item?.raw?.numberOfSetsPerBox);
}

function getPendingFgQty(schedule: OrderSchedule, producedQty: number) {
  return Math.max(
    Number(schedule.qty || 0) - Number(producedQty || 0) - Number(schedule.canceledQty || 0),
    0
  );
}

function getScheduledQty(schedule: OrderSchedule) {
  return Math.max(Number(schedule.qty || 0) - Number(schedule.canceledQty || 0), 0);
}


/** Schedules counted in Pending Production Plan, with their pending production qty. */
export function getPendingProductionPlanSchedules(schedules: OrderSchedule[], productions: Production[], phpJobs: Production[], plateJobs: Production[], dispatchPlans: DispatchPlan[], loadingSlips: LoadingSlip[], orders: Order[], companies: Company[] = [], resolveOrderItem?: (order?: Order) => OrderCatalogItem | undefined) {
  const orderById = new Map(orders.map((order) => [String(order.id), order]));
  const poApplicable = poApplicableCompanyIds(companies);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cutoffDate = new Date(today);
  cutoffDate.setDate(cutoffDate.getDate() + 2);
  cutoffDate.setHours(23, 59, 59, 999);

  const consumptionByScheduleId = buildScheduleConsumptionByScheduleId(productions, phpJobs, plateJobs, { dispatchPlans, loadingSlips }, buildOrderSourceByScheduleId(schedules, orders));
  const getPendingProductionQty = (schedule: OrderSchedule) => String(schedule.linkedProductionId || "").trim() ? 0 :
    Math.max(
      Number(schedule.qty || 0) - Number(consumptionByScheduleId.get(schedule.id)?.effectiveConsumedQty || 0) - Number(schedule.canceledQty || 0),
      0
    );

  return schedules.map((schedule) => ({ schedule, pendingQty: getPendingProductionQty(schedule) })).filter(({ schedule, pendingQty }) => {
    if (pendingQty <= 0) return false;
    const scheduledDate = parseLocalYmd(schedule.scheduledDate);
    if (!scheduledDate) return false;
    if (scheduledDate.getTime() > cutoffDate.getTime()) return false;
    // Same rows as the page: FG orders that can be planned now.
    return isPlannableProductionOrder(orderById.get(String(schedule.orderId)), poApplicable, resolveOrderItem);
  });
}

function getPendingProductionPlanCount(schedules: OrderSchedule[], productions: Production[], phpJobs: Production[], plateJobs: Production[], dispatchPlans: DispatchPlan[], loadingSlips: LoadingSlip[], orders: Order[], companies: Company[] = [], resolveOrderItem?: (order?: Order) => OrderCatalogItem | undefined) {
  return getPendingProductionPlanSchedules(schedules, productions, phpJobs, plateJobs, dispatchPlans, loadingSlips, orders, companies, resolveOrderItem).length;
}

function getPendingLinkedPlanningCount(
  source: "PHP" | "PLATE",
  schedules: OrderSchedule[],
  orders: Order[],
  _fgProductions: Production[],
  phpJobs: Production[],
  plateJobs: Production[],
  resolveOrderItem?: (order?: Order) => OrderCatalogItem | undefined,
  itemsBySource: Record<string, OrderCatalogItem[]> = {}
) {
  // Same rows as the page (one per schedule and PHP / Plate item).
  return computePendingLinkedPlanningRows({
    source,
    schedules,
    orders,
    companies: [],
    jobRows: source === "PHP" ? phpJobs : plateJobs,
    sourceItems: (itemsBySource[source] || []) as any,
    resolveOrderItem: (resolveOrderItem || (() => undefined)) as any,
  }).length;
}

function getPendingPhpPlateProductionCount(phpJobs: Production[], plateJobs: Production[]) {
  return [...phpJobs, ...plateJobs]
    .filter((job) => job.status !== "Cancelled")
    .filter((job) => String(job.scheduledDate || "").trim() && String(job.shift || "").trim() && String(job.sequence || "").trim())
    .filter((job) => !String(job.jobCompletionTimeOutput || "").trim() || !(Number(job.productionOutputQty || 0) > 0)).length;
}

function getPendingMachineProcessingCount(
  productions: Production[],
  machines: Machine[] = [],
  processing: ProductionProcessing[] = [],
  settings: Setting[] = [],
  findItemAcrossSources?: (itemId: string, source?: string, erpCode?: string | number) => OrderCatalogItem | undefined,
  user?: PendingTaskUser | null,
  machineNameFilter?: string
) {
  if (machines.length === 0) return 0;
  const normalizedMachineNameFilter = machineNameFilter ? normalizeMachineName(machineNameFilter) : "";
  const mandatoryMachinesMapping = parseMandatoryMachinesByType(settings[0]);
  const isMachineAssignedToOperator = (machine: Machine) => {
    if (user?.role !== "Operator") return true;
    const assignedIds = Array.isArray(machine.assignedOperatorIds) ? machine.assignedOperatorIds : [];
    const assignedNames = Array.isArray(machine.assignedOperatorNames) ? machine.assignedOperatorNames : [];
    const normalizedUserName = String(user.name || "").trim().toLowerCase();
    return assignedIds.includes(String(user.id || "")) || assignedNames.some((name) => String(name || "").trim().toLowerCase() === normalizedUserName);
  };
  const visibleMachineIds = new Set(machines.filter(isMachineAssignedToOperator).map((machine) => machine.id));
  const processingByProductionId = groupBy(processing, (row) => row.productionId);

  return productions
    .filter((p) => p.status !== "Completed" && p.status !== "Cancelled" && !isProductionClosed(p as any) && !p.cancelTimestamp && !p.tallyTimestamp)
    .reduce((count, production) => {
      // Only this job's processing rows; every helper below filters by productionId anyway.
      const processing = processingByProductionId.get(production.id) || [];
      const item = findItemAcrossSources?.(String(production.itemId || "").trim(), production.itemSource, production.erpCode);
      const requiredMachines = Array.from(
        new Set(
          getRequiredMachinesForProduction(production, item, mandatoryMachinesMapping, machines)
            .map((machineName) => normalizeMachineName(machineName))
            .filter(Boolean)
        )
      );
      const currentMachineName = getCurrentProcessingMachine(processing, production.id, requiredMachines);
      const pendingForProduction = requiredMachines.filter((machineName) => {
        const normalizedRequiredMachine = normalizeMachineName(machineName);
        if (normalizedRequiredMachine !== currentMachineName) return false;
        if (normalizedMachineNameFilter && normalizedRequiredMachine !== normalizedMachineNameFilter) return false;
        const machine = machines.find((m) => normalizeMachineName(m.name) === normalizedRequiredMachine);
        if (!machine || !visibleMachineIds.has(machine.id)) return false;
        const reportedForThisMachine = processing
          .filter((row) => row.productionId === production.id && normalizeMachineName(row.machineName) === normalizedRequiredMachine)
          .reduce((sum, row) => sum + Number(row.qty || 0), 0);
        const pending = Math.max(0, Number(production.qty || 0) - reportedForThisMachine);
        return !isMachineStepFull(processing, production.id, normalizedRequiredMachine) && (pending > 0 || reportedForThisMachine > 0);
      }).length;
      return count + pendingForProduction;
    }, 0);
}

function getPendingReturnableGatePassCount(gatePasses: GatePass[] = [], gateEntries: GateEntry[], materialIn: MaterialIn[]) {
  return gatePasses
    .filter((gatePass) => isReturnableGatePass(gatePass))
    .filter((gatePass) => !hasSavedReturnableReceiptGateEntry(gatePass, gateEntries))
    .filter((gatePass) => {
      const state = deriveGatePassState(gatePass, materialIn);
      return state === "Open" || state === "Partially Returned";
    }).length;
}

export function buildPendingTaskCounts(args: BuildPendingTaskCountsArgs): Record<string, number> {
  const firms = Array.isArray(args.firms) ? args.firms : [];
  const purchaseOrderLines = args.purchaseOrderLines || [];
  const receivedQtyByPoLineId = new Map<string, number>();
  args.materialIn.forEach((entry) => {
    (entry.lines || []).forEach((line) => {
      if (!line?.poLineId) return;
      receivedQtyByPoLineId.set(
        line.poLineId,
        Number(receivedQtyByPoLineId.get(line.poLineId) || 0) + Number(line.actualQty || line.qty || 0),
      );
    });
  });
  const getPoLineCancelledQty = (line: PurchaseOrderLine) => Math.max(0, Number(line.cancelledQty || 0));
  const getPoLinePendingQty = (line: PurchaseOrderLine) =>
    Math.max(0, Number(line.qty || 0) - Number(receivedQtyByPoLineId.get(line.id) || 0) - getPoLineCancelledQty(line));
  // Index once instead of scanning whole lists inside loops. Every index keeps
  // the original list order (and first-match semantics for single lookups), so
  // all counts are identical to the previous nested find/filter/some versions.
  const indentLinesByIndentId = groupBy(args.indentLines, (line) => line.indentId);
  const normalizedIndents = args.indents.map((indent) =>
    withIndentTotals(indent, indentLinesByIndentId.get(indent.id) || [])
  );
  const approvedIndentIds = new Set(
    normalizedIndents.filter((indent) => indent.status === "Approved").map((indent) => indent.id)
  );
  const orderById = firstBy(args.orders, (order) => order.id);
  const npdItemById = firstBy(args.npdItems, (item) => item.id);
  const activeProductionIds = new Set(
    args.productions
      .filter((production) => production.status !== "Cancelled" && !production.cancelTimestamp)
      .map((production) => production.id)
  );
  const processingByProductionId = groupBy(args.processing || [], (row) => row.productionId);
  const productionById = firstBy(args.productions, (production) => production.id);
  const plannedQtyByScheduleId = new Map<unknown, number>();
  args.dispatchPlans.forEach((plan) => {
    plannedQtyByScheduleId.set(plan.scheduleId, (plannedQtyByScheduleId.get(plan.scheduleId) || 0) + Number(plan.plannedQty || 0));
  });
  const upcomingConsumptionByScheduleId = buildScheduleConsumptionByScheduleId(args.productions, args.phpJobMaster, args.plateJobMaster, undefined, buildOrderSourceByScheduleId(args.schedules, args.orders));
  const productionUsageMap = buildProductionMaterialUsageMap(
    args.materialIssues,
    args.materialIssueLines,
    args.materialReturns,
    args.materialReturnLines,
    args.materialIssueReelLines,
    args.materialReturnReelLines
  );
  const productionCorrugatedSheetUsageMap = buildProductionCorrugatedSheetUsageMap(
    args.materials,
    args.materialIssues,
    args.materialIssueLines,
    args.materialReturns,
    args.materialReturnLines
  );
  const pendingConsumptionTallyCount = args.materialIssues.filter(isPendingDailyConsumableTally).length;
  const pendingPhpLoadingTallyCount = args.phpLoadingSlips.filter(
    (slip) =>
      String(slip.phpConsumptionTransactionNo || "").trim() !== "" &&
      String(slip.tallyTimestamp || "").trim() === "" &&
      String(slip.status || "Active").trim().toLowerCase() !== "cancelled"
  ).length;
  const pendingPlateLoadingTallyCount = args.plateLoadingSlips.filter(
    (slip) =>
      String(slip.plateConsumptionTransactionNo || "").trim() !== "" &&
      String(slip.tallyTimestamp || "").trim() === "" &&
      String(slip.status || "Active").trim().toLowerCase() !== "cancelled"
  ).length;
  const linkedPhpIds = new Set(args.productions.map((production) => String(production.phpScheduledJobId || "").trim()).filter(Boolean));
  const linkedPlateIds = new Set(args.productions.map((production) => String(production.plateScheduledJobId || "").trim()).filter(Boolean));
  const processingCandidates = [
    ...args.productions.map((production) => resolveProductionProcessingRoute(production, args.phpJobMaster, args.plateJobMaster)),
    ...args.phpJobMaster.filter((job) => !linkedPhpIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PHP" as const })),
    ...args.plateJobMaster.filter((job) => !linkedPlateIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PLATE" as const })),
  ];

  // Loading slips (17-Nov-2026 on) whose FG jobs still need the wastage / Pending FG ticks: one count per slip.
  const pendingLoadingWastageCount = args.loadingSlips.filter((slip) => slipAwaitsWastageConfirmation(slip)).length;
  return {
    "/material-receipt/approvals": args.materialIn.filter((m) => ["Pending PH", "Pending Accounts", "Pending MD"].includes(m.status)).length,
    "/material-receipt/pending-ph-approval": args.materialIn.filter((m) => m.status === "Pending PH").length,
    "/material-receipt/pending-accounts-approval": args.materialIn.filter((m) => m.status === "Pending Accounts").length,
    "/material-receipt/pending-md-approval": args.materialIn.filter((m) => m.status === "Pending MD").length,
    "/material-receipt/pending-tally": args.materialIn.filter((m) => m.status === "Pending Tally" && String(m.mrrType || "").trim().toLowerCase() !== "rejection in").length,
    "/production/pending-po": computePendingPoRows({ orders: args.orders, schedules: args.schedules, companies: args.companies || [] }).length,
    "/production/pending": getPendingProductionPlanCount(args.schedules, args.productions, args.phpJobMaster, args.plateJobMaster, args.dispatchPlans, args.loadingSlips, args.orders, args.companies || [], args.resolveOrderItem),
    // Same rows as the Pending NPD page: FG orders whose item is missing box
    // type or RAPC.
    "/production/pending-npd": (() => {
      const fgItemById = new Map<string, any>();
      (args.itemsBySource?.FG || []).forEach((item: any) => { const id = String(item?.id ?? ""); if (!fgItemById.has(id)) fgItemById.set(id, item); });
      return args.schedules.filter((schedule) => {
        const order = orderById.get(schedule.orderId);
        if (!order || order.status === "Cancelled") return false;
        if (normalizeOrderItemSource(order.itemSource) !== "FG") return false;
        const item = fgItemById.get(String(order.itemId || "").trim());
        if (!item) return false;
        const boxType = String(item?.boxType || item?.raw?.boxType || "").trim();
        const rapcValue = String(item?.raw?.rapc ?? item?.rapc ?? "").trim();
        return !boxType || !rapcValue;
      }).length;
    })(),
    "/production/pending-consumption": args.productions.filter((p) =>
      isProductionPendingMaterialIssue(p, getProductionActualPaperUsed(p, productionUsageMap), hasProductionCorrugatedSheetUsage(p, productionCorrugatedSheetUsageMap))
    ).length,
    "/production/pending-material-return": new Set(
      getPendingReturnJobReelLines(args.materialIssueReelLines, args.materialReturnReelLines, args.productions)
        .filter((line) => activeProductionIds.has(line.productionId) && isJobDueByToday(productionById.get(line.productionId) || {}) && isJobOnOrAfterPendingReturnStart(productionById.get(line.productionId) || {}))
        .map((line) => line.productionId)
    ).size,
    "/production/pending-job-transfer": (() => {
      const windowHours = Number(args.settings?.[0]?.reelTransferWindowHours || DEFAULT_REEL_TRANSFER_WINDOW_HOURS);
      const now = Date.now();
      return args.productions.filter((production) => {
        if (production.status === "Cancelled" || production.cancelTimestamp) return false;
        // A job can only be eligible once Corrugation Liner is Full and the
        // transfer window is still open (buildReelTransferContext returns
        // corrugation_incomplete / window_expired first). Check that cheaply
        // before building the full reel-balance context.
        const fullTime = getCorrugationFullTime(processingByProductionId.get(production.id) || [], production.id);
        if (!fullTime || now > fullTime + windowHours * 60 * 60 * 1000) return false;
        return buildReelTransferContext(
          production,
          args.processing || [],
          args.materialIssueReelLines,
          args.materialReturnReelLines,
          args.materialIssueLines,
          args.productions,
          windowHours,
          now
        ).eligible;
      }).length;
    })(),
    "/production/pending-tally": args.productions.filter((p) =>
      isProductionReadyForTally(p, getProductionActualPaperUsed(p, productionUsageMap), hasProductionCorrugatedSheetUsage(p, productionCorrugatedSheetUsageMap))
    ).length,
    // Same rows as the Pending Job Closure page.
    "/production/pending-job-closure": args.productions.filter((p) => !p.closeBy && !p.closeDate && p.status !== "Cancelled").length,
    "/production/pending-machine-processing": getPendingMachineProcessingCount(
      processingCandidates,
      args.machines,
      args.processing,
      args.settings,
      args.findItemAcrossSources,
      args.user
    ),
    "/production/pending-printing": getPendingMachineProcessingCount(
      processingCandidates,
      args.machines,
      args.processing,
      args.settings,
      args.findItemAcrossSources,
      args.user,
      "Printing"
    ),
    "/production/php/pending-planning": getPendingLinkedPlanningCount(
      "PHP",
      args.schedules,
      args.orders,
      args.productions,
      args.phpJobMaster,
      args.plateJobMaster,
      args.resolveOrderItem,
      args.itemsBySource
    ),
    "/production/plate/pending-planning": getPendingLinkedPlanningCount(
      "PLATE",
      args.schedules,
      args.orders,
      args.productions,
      args.phpJobMaster,
      args.plateJobMaster,
      args.resolveOrderItem,
      args.itemsBySource
    ),
    "/production/php-plate/pending-production": getPendingPhpPlateProductionCount(args.phpJobMaster, args.plateJobMaster),
    "/indent/pending": normalizedIndents.filter((i) => i.status === "Pending").length,
    "/purchase-orders/pending-indent-lines": args.indentLines.filter((line) =>
      approvedIndentIds.has(line.indentId) &&
      Number(line.qty || 0) - Number(line.cancelledQty || 0) - Number(line.orderedQty || 0) > 0
    ).length,
    "/purchase-orders/pending-approval": args.purchaseOrders.filter((po) => po.status === "Pending Approval").length,
    "/purchase-orders/item-not-received": purchaseOrderLines.filter((line) => getPoLinePendingQty(line) > 0).length,
    "/purchase-orders/item-cancelled": purchaseOrderLines.filter((line) => getPoLineCancelledQty(line) > 0).length,
    "/material-receipt/pending-mrr": args.gateEntries.filter(canCreateMrrForGateEntry).length,
    "/material-receipt/pending-debit-note": args.materialIn.filter((m) => m.debitNote && !m.tallyTimestamp).length,
    "/material-receipt/pending-credit-note": args.materialIn.filter((m) => m.mrrType === "Rejection In" && !m.creditTallyTimestamp).length,
    "/material-movement/pending-non-job-issue": getPendingDailyConsumables(firms, args.productions, args.materialIssues).length,
    "/material-movement/pending-consumption-tally": pendingConsumptionTallyCount,
    "/loading/php/pending-tally": pendingPhpLoadingTallyCount,
    "/loading/plate/pending-tally": pendingPlateLoadingTallyCount,
    "/samples/pending": args.sampleRequests.filter((s) => !s.jobCardNo && !s.cancelTimestamp).length,
    // Orders punched by AI wait in Pending AI Approval first (owner, 8-Dec-2026).
    "/orders/pending-ai-approval": args.orders.filter((o) => String((o as any).aiApproval || "") === "Pending" && o.status !== "Cancelled").length,
    "/orders/pending-ph": args.orders.filter((o) => isPendingPH(o.status) && String((o as any).aiApproval || "") !== "Pending").length,
    // Same rows as the Pending Scheduling page: order qty not yet scheduled.
    "/orders/pending-scheduling": (() => {
      const schedulesByOrderId = new Map<string, OrderSchedule[]>();
      args.schedules.forEach((schedule) => schedulesByOrderId.set(schedule.orderId, [...(schedulesByOrderId.get(schedule.orderId) || []), schedule]));
      return args.orders.filter((o) => o.status === "Pending Scheduling" && orderScheduleTotals(o, schedulesByOrderId.get(o.id) || []).yetToSchedule > 0).length;
    })(),
    // Same rows as the Pending Dispatch Planning page (AppSheet rule):
    // qty − cancelled − dispatched (loaded) > 0, scheduled by tomorrow.
    "/dispatch/pending-planning": (() => {
      const tomorrow = new Date();
      tomorrow.setHours(0, 0, 0, 0);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(23, 59, 59, 999);
      const loadedByScheduleId = buildLoadedQtyByScheduleId(args.dispatchPlans, args.loadingSlips);
      return args.schedules.filter((schedule) => {
        const scheduledDate = new Date(schedule.scheduledDate);
        if (isNaN(scheduledDate.getTime())) return false;
        return scheduledDate <= tomorrow && getScheduleDispatchPendingQty(schedule, loadedByScheduleId.get(String(schedule.id || "")) || 0) > 0;
      }).length;
    })(),
    "/loading/pending": countEligibleLoadingPlans({
      plans: args.dispatchPlans,
      orders: args.orders,
      schedules: args.schedules,
      productions: args.productions,
      phpJobs: args.phpJobMaster,
      plateJobs: args.plateJobMaster,
      loadingSlips: args.loadingSlips,
      resolveOrderItem: args.resolveOrderItem,
      findItemAcrossSources: args.findItemAcrossSources,
    }),
    // Same rows as the Pending Invoicing page (lib/pendingInvoicing).
    "/billing/pending": (() => {
      const ctx = buildPendingInvoicingContext({
        plans: args.dispatchPlans,
        orders: args.orders,
        invoiceLineItems: args.invoiceLineItems || [],
        findItemAcrossSources: args.findItemAcrossSources,
        resolveOrderItem: args.resolveOrderItem,
      });
      const companyById = new Map<string, Company>();
      (args.companies || []).forEach((company) => { if (!companyById.has(company.id)) companyById.set(company.id, company); });
      return args.loadingSlips.filter((slip) => {
        const pending = getPendingInvoicingSlip(ctx, slip);
        const firstLine: any = pending?.lines?.[0];
        if (!pending || !firstLine) return false;
        const plan = ctx.planById.get(firstLine.dispatchPlanId);
        const order = ctx.orderById.get(plan?.orderId as string);
        const company = companyById.get((order?.companyId || (pending as any).companyId || firstLine.companyId) as string);
        return Boolean(company || (pending as any).companyName || firstLine.companyName);
      }).length;
    })(),
    "/billing/pending-loading-wastage": pendingLoadingWastageCount,
    "/loading/pending-loading-wastage": pendingLoadingWastageCount,
    "/billing/pending-tally": args.invoices.filter((invoice) => !invoice.tallyTimestamp).length,
    "/gate-pass/pending-returnable": getPendingReturnableGatePassCount(args.gatePasses, args.gateEntries, args.materialIn),
    "/orders/upcoming": args.schedules.filter((schedule) => {
      if (!schedule?.scheduledDate) return false;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const cutoffDate = new Date(today);
      cutoffDate.setDate(cutoffDate.getDate() + 2);
      cutoffDate.setHours(23, 59, 59, 999);
      const consumptionByScheduleId = upcomingConsumptionByScheduleId;
      const getPendingProductionQty = (row: OrderSchedule) => String(row.linkedProductionId || "").trim() ? 0 :
        Math.max(
          Number(row.qty || 0) - Number(consumptionByScheduleId.get(row.id)?.effectiveConsumedQty || 0) - Number(row.canceledQty || 0),
          0
        );
      const scheduledDate = parseLocalYmd(schedule.scheduledDate);
      if (!scheduledDate) return false;
      return scheduledDate.getTime() > cutoffDate.getTime() && getPendingProductionQty(schedule) > 0;
    }).length,
    "/plant-head": args.materialIn.filter((m) => isPendingPH(m.status)).length +
      args.productions.filter(isProductionPendingPH).length +
      args.orders.filter((o) => isPendingPH(o.status)).length +
      (args.consumptions || []).filter((c) => isPendingPH(c.status)).length,
  };
}

export function getPendingTaskRows(counts: Record<string, number>): PendingTaskRow[] {
  return PENDING_TASK_DEFINITIONS.map((task) => ({
    ...task,
    count: counts[task.countKey] || 0,
  }));
}

export function getPendingTaskGroups(counts: Record<string, number>) {
  const rows = getPendingTaskRows(counts).filter((row) => row.count > 0);
  const groups = PENDING_TASK_SECTION_ORDER.map((section) => {
    const sectionRows = rows.filter((row) => row.section === section);
    return {
      section,
      rows: sectionRows,
      sectionTotal: sectionRows.reduce((sum, row) => sum + row.count, 0),
    };
  }).filter((group) => group.rows.length > 0);

  return {
    groups,
    grandTotal: groups.reduce((sum, group) => sum + group.sectionTotal, 0),
  };
}
