import type {
  BoardLineQcCheck,
  Company,
  DispatchPlan,
  Invoice,
  InvoiceLineItem,
  Item,
  LoadingSlip,
  Material,
  MaterialIssueReelLine,
  Order,
  OrderSchedule,
  PreDispatchInspection,
  PrintingQcCheck,
  Production,
  ProductionProcessing,
  QcUpdateRecord,
  QualityComplaint,
  MaterialReturnReelLine,
  Truck,
} from "../types";
import { findLatestInspection, photoPath } from "./pdiReportData";
import { getProductionActualPaperUsed } from "./productionMaterialUsage";
import { resolvePlanQuantity } from "./samplingPlanQty";

export type TraceabilityStatus = "JOB OPEN" | "JOB CLOSED" | "JOB CANCELLED";
export type TraceabilityValue = string | number | "";

export type TraceabilityReelIssue = {
  reelNo: string;
  reelSize: TraceabilityValue;
  gsm: TraceabilityValue;
  bf: TraceabilityValue;
  netIssue: TraceabilityValue;
  issueTimestamp: string;
};

export type TraceabilityRecord = {
  id: string;
  productionId: string;
  firmName: string;
  jobNo: string;
  lotNo: string;
  lotNumbers: string[];
  itemName: string;
  partyName: string;
  erpCode: string;
  status: TraceabilityStatus;
  paperIssue: TraceabilityReelIssue[];
  planning: {
    planQuantity: TraceabilityValue;
    plannedDate: string;
    jobWeightKg: TraceabilityValue;
    realizationPerKg: TraceabilityValue;
    customerSpecification: string;
    customerArtwork: string;
  };
  boardline: {
    quantityProducedPcs: TraceabilityValue;
    paperRequiredKg: TraceabilityValue;
    paperUsedKg: TraceabilityValue;
    paperWastagePercent: TraceabilityValue;
    boardWastagePcs: TraceabilityValue;
    boardWastagePercent: TraceabilityValue;
    qcExecutive: string;
    rapc: TraceabilityValue;
    cuttingSizeMm: TraceabilityValue;
    ups: TraceabilityValue;
    ply: TraceabilityValue;
    flute: string;
    paperSpec: string;
    sizeLxWxHmm: string;
    plannedPaper: TraceabilityValue;
    lineIncharge: string;
    sheetPlantRequiredSize: string;
    sheetPlantProducedSize: string;
    sheetPlantProducedSizeDr: string;
    cuttingSizeProduced: TraceabilityValue;
    typeOfFluteProduced: string;
    bgsmAchieved: TraceabilityValue;
    boardThicknessAchieved: TraceabilityValue;
    sheetWeightGramsAchieved: TraceabilityValue;
    moistureAchieved: TraceabilityValue;
  };
  converting: {
    quantityProduced: TraceabilityValue;
    sizeAchieved: string;
    boardThicknessAchieved: TraceabilityValue;
    printingColourRequired: string;
    printingColourIdentified: string;
    boxWeightGrams: TraceabilityValue;
    standardCsKg: TraceabilityValue;
    achievedCsKg: TraceabilityValue;
    standardBsKg: TraceabilityValue;
    achievedBsKg: TraceabilityValue;
    operatorIncharge: string;
    qcInspector: string;
  };
  pdi: {
    boxSizeRequired: string;
    boxSizeAchieved: string;
    csAchievedRequired: string;
    bgsmAchieved: TraceabilityValue;
    boxWeightAchievedGrams: TraceabilityValue;
    artworkCheck: string;
    printingColorCheck: string;
    boxSquaringCheck: string;
    flapGapCheck: string;
    jointPastingDelaminationCheck: string;
    remarks: string;
    frontPhoto: string;
    backPhoto: string;
    /** Owner, 31-Dec-2026: all PDI photos (up to 5: front, back, length, width, height). */
    photos?: Array<{ label: string; path: string }>;
    qcInspector: string;
    result: string;
  };
  /** Owner, 31-Dec-2026: "System Warnings Given" — warnings the QC forms gave for this job. */
  warnings?: { boardline: string[]; printing: string[]; pdi: string[] };
  dispatch: {
    plannedQuantity: TraceabilityValue;
    dispatchQuantity: TraceabilityValue;
    dispatchDate: string;
    invoiceNo: string;
    rate: TraceabilityValue;
    saleValue: TraceabilityValue;
    vehicleNo: string;
    driverName: string;
    driverNo: string;
  };
  timeChart: {
    plannedForProduction: string;
    productionFromBoardline: string;
    productionFromPrinting: string;
    preDispatchInspection: string;
    dispatch: string;
  };
  searchText: string;
};

export type TraceabilityInputs = {
  productions: Production[];
  items: Item[];
  companies?: Company[];
  orders?: Order[];
  schedules?: OrderSchedule[];
  processing?: ProductionProcessing[];
  boardline?: BoardLineQcCheck[];
  printing?: PrintingQcCheck[];
  inspections?: PreDispatchInspection[];
  dispatchPlans?: DispatchPlan[];
  loadingSlips?: LoadingSlip[];
  invoices?: Invoice[];
  invoiceLineItems?: InvoiceLineItem[];
  trucks?: Truck[];
  qcUpdates?: QcUpdateRecord[];
  complaints?: QualityComplaint[];
  materials?: Material[];
  materialIssueReelLines?: MaterialIssueReelLine[];
  materialReturnReelLines?: MaterialReturnReelLine[];
  /** Security trips (driver on a truck from gate-out to back at plant). */
  driverAssignments?: Array<{ truckId?: string; truckNo?: string; driverUserId?: string; driverName?: string; driverMobile?: string; assignedAt?: string; endedAt?: string | null }>;
  /** Users' mobile numbers (server only) — Driver No. = the phone of the driver's user. */
  driverPhones?: Array<{ id: string; name: string; mobile: string }>;
};

const text = (value: unknown) => String(value ?? "").trim();
const key = (value: unknown) => text(value).toLowerCase().replace(/\s+/g, " ");
const rows = <T>(value: T[] | null | undefined): T[] => Array.isArray(value) ? value : [];
const numberValue = (value: unknown): TraceabilityValue => {
  if (value === "" || value === null || value === undefined) return "";
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : text(value);
};
const firstText = (...values: unknown[]) => values.map(text).find(Boolean) || "";
const firstValue = (...values: unknown[]): TraceabilityValue => {
  for (const value of values) {
    if (value !== null && value !== undefined && text(value)) return numberValue(value);
  }
  return "";
};
const latest = <T>(rows: T[], timestamp: (row: T) => unknown) => [...rows].sort((left, right) => text(timestamp(left)).localeCompare(text(timestamp(right)))).at(-1);
const dateText = (value: unknown) => text(value).slice(0, 19);
const formatDate = (value: unknown) => text(value).slice(0, 10);
const normalizedJob = (value: unknown) => key(value).replace(/^0+(?=\d)/, "");
const sameJob = (left: unknown, right: unknown) => normalizedJob(left) === normalizedJob(right);
const reelIdentity = (line: Pick<MaterialIssueReelLine, "id" | "packingSlipId" | "ourReelNo">) => {
  const packingSlipId = key(line.packingSlipId);
  const reelNo = key(line.ourReelNo);
  return packingSlipId || reelNo ? `${packingSlipId}|${reelNo}` : key(line.id);
};
const joinSize = (...values: unknown[]) => {
  const parts = values.map(text);
  return parts.some(Boolean) ? parts.join(" x ") : "";
};
const joinNonEmpty = (separator: string, ...values: unknown[]) => values.map(text).filter(Boolean).join(separator);

function latestByJob<T extends { jobNo?: string | number }>(rows: T[], jobNo: string) {
  return latest(rows.filter((row) => sameJob(row.jobNo, jobNo)), (row) => (row as T & { updateTimestamp?: string; timestamp?: string }).updateTimestamp || (row as T & { timestamp?: string }).timestamp);
}

function processingFor(rows: ProductionProcessing[], production: Production, jobNo: string) {
  return rows.filter((row) => key(row.productionId) === key(production.id) || sameJob(row.jobNo, jobNo));
}

function processingQuantity(rows: ProductionProcessing[], machineName: string) {
  return rows
    .filter((row) => key(row.machineName) === key(machineName))
    .reduce((total, row) => total + Math.max(0, Number(row.qty || 0)), 0);
}

function processingDate(rows: ProductionProcessing[], machineName: string) {
  return latest(rows.filter((row) => key(row.machineName) === key(machineName)), (row) => row.updateTimestamp || row.date)?.date || "";
}

function productionLoadingSlips(production: Production, jobNo: string, plans: DispatchPlan[], slips: LoadingSlip[]) {
  const planIds = new Set(plans.filter((plan) => key(plan.productionId) === key(production.id)).map((plan) => key(plan.id)));
  return slips.filter((slip) => key(slip.status) !== "cancelled" && (slip.lines || []).some((line) => {
    if (planIds.has(key(line.dispatchPlanId))) return true;
    if ((line.jobNos || []).some((value) => sameJob(value, jobNo))) return true;
    return (line.allocations || []).some((allocation) => allocation.sourceType === "job" && (key(allocation.jobId) === key(production.id) || sameJob(allocation.jobNo, jobNo)));
  }));
}

function statusOf(production: Production): TraceabilityStatus {
  if (production.status === "Cancelled" || text(production.cancelTimestamp)) return "JOB CANCELLED";
  if (production.status === "Completed" || text(production.closeDate) || key(production.closeBy) === "yes") return "JOB CLOSED";
  return "JOB OPEN";
}

function layerValue(value: unknown) {
  const normalized = text(value);
  if (!normalized) return "";
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) return normalized;
  if (numeric === 0) return "";
  return String(numeric);
}

function paperSpec(item?: Item) {
  if (!item) return "";
  return [
    item.l1,
    item.f1,
    item.l2,
    item.f2,
    item.l3,
    item.f3,
  ].map(layerValue).filter(Boolean).join(" - ");
}

function plannedPaper(production: Production): TraceabilityValue {
  return [production.l1, production.f1, production.l2, production.f2, production.l3]
    .map(layerValue)
    .filter(Boolean)
    .join(" - ");
}

function explicitLineIncharge(board?: BoardLineQcCheck) {
  if (!board) return "";
  const lineInchargeKeys = new Set(["lineincharge", "lineinchargename", "lineinchargeperson"]);
  const rawBoard = board as unknown as Record<string, unknown>;
  return Object.entries(rawBoard)
    .filter(([field]) => lineInchargeKeys.has(field.toLowerCase().replace(/[^a-z0-9]/g, "")))
    .map(([, value]) => text(value))
    .find(Boolean) || "";
}

function processingLineIncharge(rows: ProductionProcessing[]) {
  return firstText(latest(
    rows.filter((row) => key(row.machineName) === "corrugation liner" && text(row.operatorName)),
    (row) => row.updateTimestamp || row.date,
  )?.operatorName);
}

export function buildTraceabilityPaperIssueDetails(
  production: Production,
  jobNo: string,
  materials: Material[] = [],
  issueReelLines: MaterialIssueReelLine[] = [],
  returnReelLines: MaterialReturnReelLine[] = [],
): TraceabilityReelIssue[] {
  const belongsToProduction = (line: { productionId?: string; jobNo?: string }) =>
    (text(line.productionId) && key(line.productionId) === key(production.id)) ||
    (text(line.jobNo) && sameJob(line.jobNo, jobNo));
  const eligibleIssues = rows(issueReelLines).filter((line) => belongsToProduction(line) && Number(line.weightKg || 0) > 0);
  const returnedWeights = new Map<string, number>();
  rows(returnReelLines).filter((line) => belongsToProduction(line) && Number(line.weightKg || 0) > 0).forEach((line) => {
    const identity = reelIdentity(line);
    returnedWeights.set(identity, (returnedWeights.get(identity) || 0) + Number(line.weightKg || 0));
  });

  const grouped = new Map<string, { line: MaterialIssueReelLine; issuedWeight: number }>();
  eligibleIssues.forEach((line) => {
    const identity = reelIdentity(line);
    const existing = grouped.get(identity);
    if (existing) existing.issuedWeight += Number(line.weightKg || 0);
    else grouped.set(identity, { line, issuedWeight: Number(line.weightKg || 0) });
  });

  const materialById = new Map(rows(materials).map((material) => [key(material.id), material]));
  return Array.from(grouped.entries())
    .map(([identity, entry]) => {
      const material = materialById.get(key(entry.line.materialId));
      const netIssue = Math.max(0, Number((entry.issuedWeight - (returnedWeights.get(identity) || 0)).toFixed(2)));
      return {
        reelNo: text(entry.line.ourReelNo),
        reelSize: numberValue(material?.size),
        gsm: numberValue(material?.gsm),
        bf: numberValue(material?.bf),
        netIssue: numberValue(netIssue),
        issueTimestamp: text(entry.line.updateTimestamp),
      };
    })
    .sort((left, right) => left.issueTimestamp.localeCompare(right.issueTimestamp) || left.reelNo.localeCompare(right.reelNo));
}

export function buildTraceabilityRecord(production: Production, input: TraceabilityInputs): TraceabilityRecord {
  const jobNo = firstText(production.transactionNo, production.jobCardNo);
  const board = latestByJob(rows(input.boardline), jobNo);
  const printing = latestByJob(rows(input.printing), jobNo);
  const inspection = findLatestInspection(rows(input.inspections), production.id, jobNo);
  const productionProcessing = processingFor(rows(input.processing), production, jobNo);
  const item = rows(input.items).find((candidate) =>
    [candidate.id, candidate.erp].some((value) => key(value) && (key(value) === key(production.itemId) || key(value) === key(production.npdId) || key(value) === key(production.erpCode) || key(value) === key(board?.erp) || key(value) === key(printing?.erp)))
  );
  const schedule = rows(input.schedules).find((candidate) => key(candidate.id) === key(production.scheduleId));
  const order = rows(input.orders).find((candidate) => key(candidate.id) === key(schedule?.orderId));
  const company = rows(input.companies).find((candidate) => key(candidate.id) === key(order?.companyId));
  const erpCode = firstText(production.erpCode, inspection?.erpCode, board?.erp, printing?.erp, item?.erp);
  const partyName = firstText(production.companyName, inspection?.partyName, board?.partyName, printing?.partyName, company?.name);
  const itemName = firstText((production as Production & { itemName?: string }).itemName, item?.name, inspection?.itemName, board?.itemName, printing?.itemName);
  const plans = rows(input.dispatchPlans).filter((plan) => key(plan.productionId) === key(production.id));
  const slips = productionLoadingSlips(production, jobNo, rows(input.dispatchPlans), rows(input.loadingSlips));
  const latestSlip = latest(slips, (slip) => slip.updateTimestamp || slip.date);
  const invoice = rows(input.invoices).find((candidate) => key(candidate.id) === key(latestSlip?.invoiceId));
  const invoiceLine = rows(input.invoiceLineItems).find((line) => key(line.invoiceId) === key(invoice?.id) && (key(line.npdId) === key(production.npdId) || key(line.itemId) === key(production.itemId)));
  const truck = rows(input.trucks).find((candidate) => key(candidate.id) === key(latestSlip?.truckId));
  // Driver of the trip that carried this dispatch: the trip of that truck running at the dispatch time.
  const dispatchAt = text(latestSlip?.updateTimestamp || latestSlip?.date || invoice?.date);
  const vehicleKey = (v: unknown) => text(v).replace(/[^a-z0-9]/gi, "").toUpperCase();
  const tripsOfTruck = rows(input.driverAssignments).filter((t) => (latestSlip?.truckId && key(t.truckId) === key(latestSlip.truckId)) || (vehicleKey(t.truckNo) && vehicleKey(t.truckNo) === vehicleKey(latestSlip?.truckNo || truck?.truckNo)));
  const dayOf = (v: unknown) => text(v).slice(0, 10);
  const trip = tripsOfTruck
    .filter((t) => text(t.assignedAt) && (!dispatchAt || dayOf(t.assignedAt) <= dayOf(dispatchAt)) && (!t.endedAt || !dispatchAt || dayOf(t.endedAt) >= dayOf(dispatchAt)))
    .sort((a, b) => text(b.assignedAt).localeCompare(text(a.assignedAt)))[0]
    || tripsOfTruck.filter((t) => dispatchAt && dayOf(t.assignedAt) >= dayOf(dispatchAt)).sort((a, b) => text(a.assignedAt).localeCompare(text(b.assignedAt)))[0];
  const complaintLots = rows(input.complaints)
    .filter((complaint) => key(complaint.erpCode) === key(erpCode) && sameJob(complaint.lotNo, jobNo))
    .map((complaint) => text(complaint.lotNo));
  const lotNumbers = [...new Set([text(inspection?.lotNo), text(printing?.lotNoPrinted), ...complaintLots].filter(Boolean))];
  const planQuantity = resolvePlanQuantity(production.plannedQty, production.qty, board?.planQty, printing?.planQty, inspection?.plannedQty, plans.reduce((sum, plan) => sum + Number(plan.plannedQty || 0), 0));
  const plannedPaperValue = plannedPaper(production);
  const lineIncharge = firstText(explicitLineIncharge(board), processingLineIncharge(productionProcessing));
  const paperRequired = firstValue(production.totalPaperWeight);
  const paperUsed = numberValue(getProductionActualPaperUsed(production));
  const requiredNumber = Number(paperRequired || 0);
  const usedNumber = Number(paperUsed || 0);
  const paperWastagePercent = requiredNumber > 0 && usedNumber > 0 ? Number(Math.max(0, ((usedNumber - requiredNumber) / requiredNumber) * 100).toFixed(2)) : "";
  const customerArtwork = firstText(item?.artwork);
  const customerSpecification = firstText((item as any)?.artworkUpload, item?.artwork, item?.spec);
  const boardWastagePcs = firstValue((production as Production & { boardWastagePcs?: number }).boardWastagePcs);
  const boardWastagePercent = firstValue((production as Production & { boardWastagePercent?: number }).boardWastagePercent);
  const boardlineQuantity = processingQuantity(productionProcessing, "Corrugation Liner");
  const printingQuantity = processingQuantity(productionProcessing, "Printing");
  const dispatchQuantity = slips.reduce((total, slip) => total + (slip.lines || []).reduce((lineTotal, line) => {
    const allocationQuantity = (line.allocations || []).filter((allocation) => allocation.sourceType === "job" && (key(allocation.jobId) === key(production.id) || sameJob(allocation.jobNo, jobNo))).reduce((sum, allocation) => sum + Number(allocation.qty || 0), 0);
    if (allocationQuantity > 0) return lineTotal + allocationQuantity;
    const belongsToJob = (line.jobNos || []).some((value) => sameJob(value, jobNo));
    return lineTotal + (belongsToJob || plans.some((plan) => key(plan.id) === key(line.dispatchPlanId)) ? Number(line.loadedQty || 0) : 0);
  }, 0), 0);
  const latestQcUpdate = latest(rows(input.qcUpdates).filter((record) => key(record.erpNo) === key(erpCode)), (record) => record.updateTimestamp || record.updateDate);
  const latestComplaint = latest(rows(input.complaints).filter((record) => key(record.erpCode) === key(erpCode)), (record) => record.timestamp || record.dateOfComplaint);
  const latestPlan = latest(plans, (plan) => plan.updateTimestamp || plan.date);
  const plannedDate = firstText(production.scheduledDate, schedule?.scheduledDate, production.date);
  const actualPdiDate = inspection?.inspectionDate || inspection?.updateTimestamp || "";
  const normalizedPrintingColors = joinNonEmpty(" / ", printing?.printingColor1Standard, printing?.printingColour2Standard, (printing as any)?.printingColour3Standard);
  const actualPrintingColors = joinNonEmpty(" / ", printing?.colour1Actual, printing?.colour2Actual, (printing as any)?.colour3Actual);
  const paperIssue = buildTraceabilityPaperIssueDetails(
    production,
    jobNo,
    rows(input.materials),
    rows(input.materialIssueReelLines),
    rows(input.materialReturnReelLines),
  );

  return {
    id: production.id,
    productionId: production.id,
    firmName: firstText(production.firmName),
    jobNo,
    lotNo: firstText(...lotNumbers),
    lotNumbers,
    itemName,
    partyName,
    erpCode,
    status: statusOf(production),
    paperIssue,
    planning: {
      planQuantity,
      plannedDate: formatDate(plannedDate),
      jobWeightKg: firstValue(production.totalWeightOfSet, production.totalPaperWeight),
      realizationPerKg: firstValue(production.realizationPerKg),
      customerSpecification,
      customerArtwork,
    },
    boardline: {
      quantityProducedPcs: numberValue(boardlineQuantity || production.prodFromSheetPlant),
      paperRequiredKg: paperRequired,
      paperUsedKg: paperUsed,
      paperWastagePercent,
      boardWastagePcs,
      boardWastagePercent,
      qcExecutive: firstText(board?.qcPerson),
      rapc: firstValue((item as Item & { internalRapc?: number } | undefined)?.internalRapc, item?.rapc),
      cuttingSizeMm: firstValue(board?.cuttingSizeMm, item?.cuttingSize),
      ups: firstValue(production.ups, item?.ups),
      ply: firstValue(production.ply, item?.ply, board?.ply),
      flute: firstText(production.flute, item?.flute, board?.typeOfFlute),
      paperSpec: paperSpec(item),
      sizeLxWxHmm: joinSize(production.length || item?.length, production.breadth || item?.breadth, production.height || item?.height),
      plannedPaper: plannedPaperValue,
      lineIncharge,
      sheetPlantRequiredSize: firstText((production as Production & { sheetPlantRequiredSize?: string }).sheetPlantRequiredSize, board?.standard),
      sheetPlantProducedSize: firstText(board?.flapHeightFlapOperatorSide),
      sheetPlantProducedSizeDr: firstText(board?.flapHeightFlapDriveSide),
      cuttingSizeProduced: firstValue((production as Production & { cuttingSizeProduced?: number }).cuttingSizeProduced, board?.cuttingSizeMm),
      typeOfFluteProduced: firstText(board?.typeOfFlute),
      bgsmAchieved: firstValue(board?.boardGsm, printing?.csAchieved, printing?.bsAchieved),
      boardThicknessAchieved: firstValue(board?.boardThickness, printing?.boardThickness),
      sheetWeightGramsAchieved: firstValue(board?.sheetWeightGrams, printing?.boxWeightGrams),
      moistureAchieved: firstValue(board?.moisture),
    },
    converting: {
      quantityProduced: numberValue(printingQuantity || production.prodFromFFG),
      sizeAchieved: firstText(printing?.boxSizeAchieved, joinSize(printing?.lengthId, printing?.widthId, printing?.heightId)),
      boardThicknessAchieved: firstValue(printing?.boardThickness, board?.boardThickness),
      printingColourRequired: normalizedPrintingColors,
      printingColourIdentified: actualPrintingColors,
      boxWeightGrams: firstValue(printing?.boxWeightGrams, inspection?.boxWeightGrams),
      standardCsKg: firstValue(printing?.csStandard),
      achievedCsKg: firstValue(printing?.csAchieved),
      standardBsKg: firstValue(printing?.bsStandard),
      achievedBsKg: firstValue(printing?.bsAchieved),
      operatorIncharge: firstText(printing?.operatorName),
      qcInspector: firstText(printing?.qcPerson),
    },
    pdi: {
      boxSizeRequired: firstText(printing?.standardBoxSize, board?.standard),
      boxSizeAchieved: firstText(inspection?.lengthId && inspection?.widthId && inspection?.heightId ? joinSize(inspection.lengthId, inspection.widthId, inspection.heightId) : ""),
      csAchievedRequired: joinNonEmpty(" / ", inspection?.csAchieved, printing?.csStandard),
      bgsmAchieved: firstValue(inspection?.bGsm, board?.boardGsm),
      boxWeightAchievedGrams: firstValue(inspection?.boxWeightGrams, printing?.boxWeightGrams),
      artworkCheck: firstText(inspection?.printingArtworkCheck),
      printingColorCheck: firstText(inspection?.printingColorCheck),
      boxSquaringCheck: firstText(inspection?.boxSquaringCheck),
      flapGapCheck: firstText(inspection?.flapGapCheck),
      jointPastingDelaminationCheck: firstText(inspection?.jointPastingDelaminationCheck),
      remarks: firstText(inspection?.remarks, board?.boardlineRemarks, printing?.column40, latestQcUpdate?.remarks, latestComplaint?.issueDetails),
      frontPhoto: photoPath(inspection?.frontPhoto),
      backPhoto: photoPath(inspection?.backPhoto),
      photos: ([["Front", inspection?.frontPhoto], ["Back", inspection?.backPhoto], ["Length", (inspection as any)?.lengthPhoto], ["Width", (inspection as any)?.widthPhoto], ["Height", (inspection as any)?.heightPhoto]] as Array<[string, unknown]>)
        .map(([label, p]) => ({ label, path: photoPath(p as any) })).filter((x) => x.path),
      qcInspector: firstText(inspection?.qcPerson),
      result: firstText(inspection?.result),
    },
    warnings: {
      boardline: [...new Set([board?.systemAutoCorrection1, board?.systemAutoCorrection2, board?.systemAutoCorrection3, board?.systemAutoCorrection4, board?.systemAutoCorrection5, (board as any)?.csCheckWarning, (board as any)?.bgsmWarning, (board as any)?.previousCustomerComplaintWarning].map(text).filter(Boolean))],
      printing: [...new Set([printing?.systemAutoCorrection1, printing?.systemAutoCorrection2, printing?.systemAutoCorrection3, (printing as any)?.previousCustomerComplaintWarning].map(text).filter(Boolean))],
      pdi: [
        ...([["Artwork check", inspection?.printingArtworkCheck], ["Printing colour check", inspection?.printingColorCheck], ["Box squaring check", inspection?.boxSquaringCheck], ["Flap gap check", inspection?.flapGapCheck], ["Joint pasting / delamination check", inspection?.jointPastingDelaminationCheck]] as Array<[string, unknown]>)
          .filter(([, v]) => text(v) && !/^ok$/i.test(text(v))).map(([label, v]) => `${label}: ${text(v)}`),
        ...(/fail/i.test(text(inspection?.result)) ? [`PDI result: ${text(inspection?.result)}`] : []),
      ],
    },
    dispatch: {
      plannedQuantity: firstValue(latestPlan?.plannedQty, planQuantity),
      dispatchQuantity: dispatchQuantity || firstValue(latestPlan?.loadedQty),
      dispatchDate: formatDate(firstText(latestSlip?.date, invoice?.date)),
      invoiceNo: firstText(invoice?.invoiceNo, latestSlip?.invoiceNo),
      rate: firstValue(invoiceLine?.rate, production.rate, order?.rate),
      saleValue: firstValue(invoiceLine?.amount, order?.orderAmount),
      vehicleNo: firstText(latestSlip?.truckNo, truck?.truckNo),
      driverName: firstText(trip?.driverName, truck?.driverName),
      // Owner, 31-Dec-2026: Driver No. = phone number of the driver's user (by user id, else by name).
      driverNo: firstText(
        rows(input.driverPhones).find((u) => trip?.driverUserId && key(u.id) === key(trip.driverUserId))?.mobile,
        rows(input.driverPhones).find((u) => key(u.name) && key(u.name) === key(firstText(trip?.driverName, truck?.driverName)))?.mobile,
        trip?.driverMobile, truck?.mobileNo),
    },
    timeChart: {
      plannedForProduction: dateText(plannedDate),
      productionFromBoardline: dateText(processingDate(productionProcessing, "Corrugation Liner")),
      productionFromPrinting: dateText(processingDate(productionProcessing, "Printing")),
      preDispatchInspection: dateText(actualPdiDate),
      dispatch: dateText(firstText(latestSlip?.date, invoice?.date)),
    },
    searchText: [jobNo, ...lotNumbers, erpCode, partyName, itemName, firstText(production.firmName)].map(key).join(" "),
  };
}

export function buildTraceabilityRecords(input: TraceabilityInputs) {
  return rows(input.productions)
    .filter((production): production is Production => Boolean(production && text(production.id)))
    .map((production) => buildTraceabilityRecord(production, input));
}

export function filterTraceabilityRecords(records: TraceabilityRecord[], search: string) {
  const query = key(search);
  const searchableRecords = records.filter((record) => record.status !== "JOB CANCELLED");
  // Owner, 31-Dec-2026: digits = the end of the job number (118 → …/118, …/1118); only those jobs.
  // The list is sorted by job number, highest first.
  const jobDigits = (record: TraceabilityRecord) => (text(record.jobNo).match(/(\d+)\s*$/) || [])[1] || "";
  const digitsOnly = /^\d+$/.test(query);
  const matchingRecords = (query
    ? searchableRecords.filter((record) => digitsOnly
      ? [jobDigits(record), ...(record.lotNumbers || []).map((lot) => (text(lot).match(/(\d+)\s*$/) || [])[1] || "")]
        .some((d) => d && (d.endsWith(query) || String(Number(d)).endsWith(query)))
      : record.searchText.includes(query))
    : searchableRecords)
    .slice()
    .sort((a, b) => (Number(jobDigits(b)) || 0) - (Number(jobDigits(a)) || 0));
  const seenJobs = new Set<string>();
  return matchingRecords.filter((record) => {
    const job = normalizedJob(record.jobNo);
    if (!job) return true;
    if (seenJobs.has(job)) return false;
    seenJobs.add(job);
    return true;
  });
}

export type TraceabilitySearchEntry = Pick<TraceabilityRecord, "id" | "productionId" | "firmName" | "jobNo" | "lotNo" | "lotNumbers" | "itemName" | "partyName" | "erpCode" | "status" | "searchText">;

/**
 * The search fields of every job (same values as buildTraceabilityRecords),
 * without building the full record. The lists are indexed once instead of
 * being searched again for every job; the full record of one job comes from
 * buildTraceabilityRecord.
 */
export function buildTraceabilitySearchIndex(input: TraceabilityInputs): TraceabilitySearchEntry[] {
  const pdiNormalized = (value: unknown) => text(value).toLowerCase();
  const groupBy = <T>(list: T[], keyOf: (row: T) => string) => {
    const map = new Map<string, T[]>();
    list.forEach((row) => {
      const groupKey = keyOf(row);
      const group = map.get(groupKey);
      if (group) group.push(row);
      else map.set(groupKey, [row]);
    });
    return map;
  };
  const firstByKey = <T>(list: T[], keyOf: (row: T) => string) => {
    const map = new Map<string, T>();
    list.forEach((row) => { const rowKey = keyOf(row); if (!map.has(rowKey)) map.set(rowKey, row); });
    return map;
  };
  const boardlineByJob = groupBy(rows(input.boardline), (row) => normalizedJob(row.jobNo));
  const printingByJob = groupBy(rows(input.printing), (row) => normalizedJob(row.jobNo));
  const latestOfJob = <T>(groups: Map<string, T[]>, jobNo: string) =>
    latest(groups.get(normalizedJob(jobNo)) || [], (row) => (row as T & { updateTimestamp?: string; timestamp?: string }).updateTimestamp || (row as T & { timestamp?: string }).timestamp);
  // Inspections matching the job id or job no, in list order (findLatestInspection
  // then applies its own id-first rule to them).
  const inspectionsList = rows(input.inspections);
  const inspectionIndexById = groupBy(inspectionsList.map((row, index) => ({ row, index })), (entry) => pdiNormalized(entry.row.productionId));
  const inspectionIndexByJob = groupBy(inspectionsList.map((row, index) => ({ row, index })), (entry) => pdiNormalized(entry.row.jobNo));
  const inspectionsFor = (productionId: string, jobNo: string) => {
    const seen = new Set<number>();
    return [...(inspectionIndexById.get(pdiNormalized(productionId)) || []), ...(inspectionIndexByJob.get(pdiNormalized(jobNo)) || [])]
      .filter((entry) => (seen.has(entry.index) ? false : (seen.add(entry.index), true)))
      .sort((a, b) => a.index - b.index)
      .map((entry) => entry.row);
  };
  // First item whose id or ERP equals any non-empty candidate key.
  const items = rows(input.items);
  const itemIndexByKey = new Map<string, number>();
  items.forEach((candidate, index) => {
    [candidate.id, candidate.erp].forEach((value) => {
      const itemKey = key(value);
      if (itemKey && !itemIndexByKey.has(itemKey)) itemIndexByKey.set(itemKey, index);
    });
  });
  const findItem = (...candidates: unknown[]) => {
    let best = -1;
    candidates.forEach((value) => {
      const candidateKey = key(value);
      if (!candidateKey) return;
      const index = itemIndexByKey.get(candidateKey);
      if (index !== undefined && (best < 0 || index < best)) best = index;
    });
    return best < 0 ? undefined : items[best];
  };
  const scheduleById = firstByKey(rows(input.schedules), (row) => key(row.id));
  const orderById = firstByKey(rows(input.orders), (row) => key(row.id));
  const companyById = firstByKey(rows(input.companies), (row) => key(row.id));
  const complaintsByErp = groupBy(rows(input.complaints), (row) => key(row.erpCode));

  return rows(input.productions)
    .filter((production): production is Production => Boolean(production && text(production.id)))
    .map((production) => {
      const jobNo = firstText(production.transactionNo, production.jobCardNo);
      const board = latestOfJob(boardlineByJob, jobNo);
      const printing = latestOfJob(printingByJob, jobNo);
      const inspection = findLatestInspection(inspectionsFor(production.id, jobNo), production.id, jobNo);
      const item = findItem(production.itemId, production.npdId, production.erpCode, board?.erp, printing?.erp);
      const schedule = scheduleById.get(key(production.scheduleId));
      const order = orderById.get(key(schedule?.orderId));
      const company = companyById.get(key(order?.companyId));
      const erpCode = firstText(production.erpCode, inspection?.erpCode, board?.erp, printing?.erp, item?.erp);
      const partyName = firstText(production.companyName, inspection?.partyName, board?.partyName, printing?.partyName, company?.name);
      const itemName = firstText((production as Production & { itemName?: string }).itemName, item?.name, inspection?.itemName, board?.itemName, printing?.itemName);
      const complaintLots = (complaintsByErp.get(key(erpCode)) || [])
        .filter((complaint) => sameJob(complaint.lotNo, jobNo))
        .map((complaint) => text(complaint.lotNo));
      const lotNumbers = [...new Set([text(inspection?.lotNo), text(printing?.lotNoPrinted), ...complaintLots].filter(Boolean))];
      return {
        id: production.id,
        productionId: production.id,
        firmName: firstText(production.firmName),
        jobNo,
        lotNo: firstText(...lotNumbers),
        lotNumbers,
        itemName,
        partyName,
        erpCode,
        status: statusOf(production),
        searchText: [jobNo, ...lotNumbers, erpCode, partyName, itemName, firstText(production.firmName)].map(key).join(" "),
      };
    });
}

/** Full record of one job (null when the job is not in the list). */
export function buildTraceabilityRecordById(input: TraceabilityInputs, productionId: string) {
  const production = rows(input.productions).find((row) => Boolean(row && text(row.id)) && row.id === productionId);
  return production ? buildTraceabilityRecord(production, input) : null;
}
