import type { BoardLineQcCheck, Company, CoaAutoRule, CoaCellValue, CoaTemplate, CoaTemplateLayout, CoaTemplateRow, Firm, Invoice, InvoiceLineItem, Order, OrderSchedule, PreDispatchInspection, PrintingQcCheck, Production } from "../types";
import { checkCoaDimensions, checkCoaObservation, COA_PARAMETERS, coaFixedForFlute, coaForcedFluteStandard, coaParameterForLabel, coaStandardFor, coaTargetFor, normaliseFlute, type CoaParameter } from "./coaParameters";
import type { JobLoadingRecord } from "./jobLoadingRecords";

type AnyRecord = Record<string, any>;

const text = (value: unknown) => String(value ?? "").trim();
const id = (value: unknown) => text(value);

/** A number without decimals ("335.00" -> "335", "335.6" -> "336"); text that is not a number stays as it is. */
export function wholeNumber(value: unknown) {
  const raw = text(value);
  const number = Number(raw);
  return raw && Number.isFinite(number) ? String(Math.round(number)) : raw;
}

export function sourceValue(value: unknown) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function cell(idValue: string, label: string, kind: "static" | "binding" | "input", binding = "", inputType: "text" | "number" | "date" | "textarea" | "select" = "text", extra: Partial<CoaTemplateRow["cells"][number]> = {}) {
  return { id: idValue, label, kind, binding: binding || undefined, inputType, ...extra };
}

function row(idValue: string, cells: CoaTemplateRow["cells"]) {
  return { id: idValue, cells };
}

export function defaultCoaLayout(): CoaTemplateLayout {
  return {
    title: "CERTIFICATE OF ANALYSIS (COA)",
    subtitle: "",
    logoEnabled: true,
    columns: 6,
    metadataRows: [
      row("meta-item", [cell("meta-item-label", "ITEM NAME:", "static", "", "text", { colSpan: 2, background: "#d9d9d9", bold: true, align: "center" }), cell("meta-item-value", "", "binding", "itemName", "text", { colSpan: 4, background: "#f4d7e5", bold: true, align: "center" })]),
      row("meta-date", [cell("meta-date-label", "DATE", "static", "", "text", { colSpan: 2, background: "#d9d9d9", bold: true, align: "center" }), cell("meta-date-value", "", "binding", "coaDate", "date", { colSpan: 4, bold: true, align: "center" })]),
      row("meta-invoice", [cell("meta-invoice-label", "INVOICE NO.", "static", "", "text", { colSpan: 2, background: "#d9d9d9", bold: true, align: "center" }), cell("meta-invoice-value", "", "binding", "invoiceNo", "text", { colSpan: 4, bold: true, align: "center" })]),
      row("meta-qty", [cell("meta-qty-label", "INVOICE QTY.", "static", "", "text", { colSpan: 2, background: "#d9d9d9", bold: true, align: "center" }), cell("meta-qty-value", "", "binding", "invoiceQty", "number", { colSpan: 4, bold: true, align: "center" })]),
    ],
    parameterRows: [
      row("header", [cell("h-sl", "SL. NO.", "static", "", "text", { background: "#b7b7b7", bold: true, align: "center" }), cell("h-param", "PARAMETERS", "static", "", "text", { colSpan: 2, background: "#b7b7b7", bold: true, align: "center" }), cell("h-standard", "STANDARD", "static", "", "text", { colSpan: 2, background: "#b7b7b7", bold: true, align: "center" }), cell("h-observation", "OBSERVATION", "static", "", "text", { colSpan: 1, background: "#b7b7b7", bold: true, align: "center" })]),
      row("colour", [cell("p1", "1", "static", "", "text", { bold: true, align: "center" }), cell("p1-label", "COLOUR OF THE CBB", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p1-standard", "AS PER STANDARD", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p1-observation", "AS PER STANDARD", "input", "", "text", { background: "#f4d7e5", align: "center" })]),
      row("printing", [cell("p2", "2", "static", "", "text", { bold: true, align: "center" }), cell("p2-label", "QUALITY OF PRINTING", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p2-standard", "AS PER STANDARD", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p2-observation", "AS PER STANDARD", "input", "", "text", { background: "#f4d7e5", align: "center" })]),
      row("dimensions", [cell("p3", "3", "static", "", "text", { bold: true, align: "center" }), cell("p3-label", "INTERNAL BOX DIMENSION (LXB XH) (MM) (+3 MM)", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p3-standard-1", "", "input", "production.length", "number", { background: "#f4d7e5", align: "center" }), cell("p3-standard-2", "", "input", "production.breadth", "number", { background: "#f4d7e5", align: "center" }), cell("p3-observation-1", "", "input", "obs.length", "number", { background: "#f4d7e5", align: "center" }), cell("p3-observation-2", "", "input", "obs.breadth", "number", { background: "#f4d7e5", align: "center" })]),
      row("ply", [cell("p4", "4", "static", "", "text", { bold: true, align: "center" }), cell("p4-label", "PLY OF CFB", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p4-standard", "", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p4-observation", "", "input", "obs.ply", "text", { background: "#f4d7e5", align: "center" })]),
      row("joint", [cell("p5", "5", "static", "", "text", { bold: true, align: "center" }), cell("p5-label", "Manufacturing Joint Width", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p5-standard", "28 - 32 mm", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p5-observation", "", "input", "obs.jointWidth", "number", { background: "#f4d7e5", align: "center" })]),
      row("flap-gap", [cell("p6", "6", "static", "", "text", { bold: true, align: "center" }), cell("p6-label", "Gap between closing Flap", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p6-standard", "Maximum 3 mm", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p6-observation", "", "input", "obs.flapGap", "number", { background: "#f4d7e5", align: "center" })]),
      row("flute", [cell("p7", "7", "static", "", "text", { bold: true, align: "center" }), cell("p7-label", "TYPE OF FLUTE", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p7-standard", "", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p7-observation", "", "input", "obs.flute", "text", { background: "#f4d7e5", align: "center" })]),
      row("thickness", [cell("p8", "8", "static", "", "text", { bold: true, align: "center" }), cell("p8-label", "BOARD THICKNESS", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p8-standard", "", "input", "", "number", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p8-observation", "", "input", "obs.boardThickness", "number", { background: "#f4d7e5", align: "center" })]),
      row("moisture", [cell("p9", "9", "static", "", "text", { bold: true, align: "center" }), cell("p9-label", "MOISTURE OF COMPOSITE BOARD (%)", "static", "", "text", { colSpan: 2, bold: true, italic: true, align: "center" }), cell("p9-standard", "7-10%", "input", "", "text", { colSpan: 2, background: "#f4d7e5", align: "center" }), cell("p9-observation", "", "input", "obs.moisture", "number", { background: "#f4d7e5", align: "center" })]),
    ],
    footerRows: [
      row("remarks", [cell("remarks-label", "REMARKS:", "static", "", "text", { colSpan: 2, bold: true, align: "center" }), cell("remarks-value", "", "input", "pdi.remarks", "textarea", { colSpan: 2, background: "#f4d7e5" }), cell("acceptance", "ACCEPTED", "input", "", "text", { colSpan: 1, bold: true, align: "center" }), cell("checked-by", "CHECKED BY:", "input", "pdi.qcPerson", "text", { colSpan: 1, bold: true, align: "center" })]),
    ],
  };
}

function latestValue(rows: AnyRecord[], field: string) {
  return rows
    .slice()
    .sort((a, b) => new Date(text(b.updateTimestamp || b.timestamp)).getTime() - new Date(text(a.updateTimestamp || a.timestamp)).getTime())
    .map((record) => sourceValue(record[field]))
    .find((value) => value.trim() !== "") || "";
}

/**
 * Printing colours as written on the COA, in capitals: one colour -> its name, two ->
 * "COLOUR 1 AND COLOUR 2", more -> "COLOUR 1, COLOUR 2 AND COLOUR 3". No colour -> "".
 * Blank fields, dashes and NA / NIL / NONE are skipped; a repeated colour is written once.
 */
export function coaColoursText(colours: unknown[]): string {
  const names: string[] = [];
  colours.forEach((colour) => {
    const name = text(colour).toUpperCase().replace(/\s+/g, " ");
    if (!name || /^[-–—.\/\s]*$/.test(name) || /^(NA|N\/A|N\.A\.?|NIL|NONE)$/.test(name) || names.includes(name)) return;
    names.push(name);
  });
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} AND ${names[names.length - 1]}`;
}

export type CoaSourceContext = {
  production: Production;
  company?: Company;
  firm?: Firm;
  order?: Order;
  invoice?: Invoice;
  invoiceLine?: InvoiceLineItem;
  /** All invoices raised against this job's loading slips, oldest first, and their total qty for the job. */
  jobInvoices?: Invoice[];
  jobInvoiceQty?: number;
  /** Quantity invoiced for this job on each of those invoices (invoice id -> qty). */
  jobInvoiceQtyById?: Record<string, number>;
  pdi?: PreDispatchInspection;
  boardline?: BoardLineQcCheck;
  printing?: PrintingQcCheck;
  item?: AnyRecord;
  /** PHP (pad) linked to the box: PHP Item Master row whose Master Item Name ERP Code is the box ERP. */
  phpItem?: AnyRecord;
  /** Every PHP and Plate item linked to the box (Master Item Name ERP Code = box ERP). */
  phpItemsLinked?: AnyRecord[];
  plateItems?: AnyRecord[];
};

// Template used for any customer without its own active template.
export const COMMON_COA_KEY = "COMMON";
export const COMMON_COA_NAME = "COMMON (all other customers)";

/** Board thickness standard by flute (same as the flute height minimum, from the Parameter Master). */
function boardThicknessStandard(flute: string) {
  const thick = COA_PARAMETERS.find((parameter) => parameter.code === "THICK");
  return thick?.byFlute?.[normaliseFlute(flute)] || "";
}

/** Text for a PDI visual check: OK -> the standard wording, NOT OK -> "NOT OK", not checked -> "". */
function checkText(value: unknown, okText: string) {
  const v = text(value).toUpperCase();
  return v === "OK" ? okText : v === "NOT OK" ? "NOT OK" : "";
}

/**
 * Observation values from real readings only (never generated):
 * colour / printing from the PDI checks; L, B, H from the PDI; ply = job ply;
 * flute, board thickness and moisture from Boardline QC; joint width and flap gap (mm)
 * from the PDI.
 */
export function buildCoaObservations(readings: {
  ply?: unknown; printingColorCheck?: unknown; printingArtworkCheck?: unknown;
  lengthId?: unknown; widthId?: unknown; heightId?: unknown; jointWidthMm?: unknown; flapGapMm?: unknown;
  boardFlute?: unknown; boardThickness?: unknown; moisture?: unknown;
}) {
  return {
    "obs.colour": checkText(readings.printingColorCheck, "AS PER STANDARD"),
    "obs.printing": checkText(readings.printingArtworkCheck, "AS PER STANDARD"),
    "obs.length": sourceValue(readings.lengthId),
    "obs.breadth": sourceValue(readings.widthId),
    "obs.height": sourceValue(readings.heightId),
    "obs.ply": sourceValue(readings.ply),
    "obs.jointWidth": sourceValue(readings.jointWidthMm),
    "obs.flapGap": sourceValue(readings.flapGapMm),
    "obs.flute": text(readings.boardFlute),
    "obs.boardThickness": sourceValue(readings.boardThickness),
    "obs.moisture": sourceValue(readings.moisture),
  };
}

export function resolveCoaSourceContext(production: Production, companies: Company[], firms: Firm[], orders: Order[], schedules: OrderSchedule[], invoices: Invoice[], invoiceLines: InvoiceLineItem[], pdis: PreDispatchInspection[], boardlineRows: BoardLineQcCheck[], printingRows: PrintingQcCheck[], items: AnyRecord[] = [], loadingRecords?: JobLoadingRecord[], latestPdi?: PreDispatchInspection | null, phpItems: AnyRecord[] = [], plateItemRows: AnyRecord[] = []): CoaSourceContext {
  const schedule = schedules.find((value) => id(value.id) === id(production.scheduleId));
  const order = orders.find((value) => id(value.id) === id(schedule?.orderId) || (id(value.companyId) === id((production as AnyRecord).companyId) && id(value.itemId) === id(production.itemId)));
  const companyId = id((production as AnyRecord).companyId || order?.companyId);
  const company = companies.find((value) => id(value.id) === companyId) || companies.find((value) => text(value.name).toLowerCase() === text((production as AnyRecord).companyName).toLowerCase());
  // The job's own firm; inter-firm jobs may carry only the order / destination firm (6-Dec-2026).
  const firmKey = id(production.firmId) || id((production as AnyRecord).orderFirmId) || id((production as AnyRecord).destinationFirmId) || id((production as AnyRecord).sourceFirmId);
  const firm = firms.find((value) => id(value.id) === firmKey);
  // Invoices of this job only: the invoice lines raised against this job's loading slips
  // (same rule as the Summary Sheet). No invoice yet -> Invoice No. / Qty stay blank.
  const slipItems = new Map((loadingRecords || []).map((record) => [id(record.slip.id), record.itemIds.map((value) => id(value).toLowerCase())]));
  // A slip carries only this job when every line on it points to this job (by allocation or job no.).
  const ownJobKeys = new Set([production.id, production.transactionNo, production.jobCardNo].map((value) => id(value).toLowerCase()).filter(Boolean));
  const lineJobKeys = (line: AnyRecord) => [
    ...((line.allocations || []) as AnyRecord[]).filter((allocation) => allocation.sourceType === "job").flatMap((allocation) => [allocation.jobId, allocation.jobNo]),
    ...((line.jobNos || []) as unknown[]),
  ].map((value) => id(value).toLowerCase()).filter(Boolean);
  const onlyThisJob = new Map((loadingRecords || []).map((record) => {
    const lines = ((record.slip as AnyRecord).lines || []) as AnyRecord[];
    const single = lines.length <= 1 || lines.every((line) => lineJobKeys(line).some((key) => ownJobKeys.has(key)));
    return [id(record.slip.id), single];
  }));
  const jobLines = invoiceLines.filter((line) => {
    const itemIds = slipItems.get(id(line.loadingSlipId));
    if (!itemIds || !line.invoiceId) return false;
    // Line names its item: it must be one of this job's items on that slip.
    if (id(line.itemId) && itemIds.length) return itemIds.includes(id(line.itemId).toLowerCase());
    // No item to match on: count it only when the slip carries this job alone,
    // so it never shows under every job of a shared slip.
    return onlyThisJob.get(id(line.loadingSlipId)) === true;
  });
  const invoiceById = new Map(invoices.map((value) => [id(value.id), value]));
  const jobInvoices = [...new Set(jobLines.map((line) => id(line.invoiceId)))]
    .map((invoiceId) => invoiceById.get(invoiceId))
    .filter((value): value is Invoice => Boolean(value) && text((value as AnyRecord).status).toLowerCase() !== "cancelled")
    .sort((a, b) => id(a.date || a.updateTimestamp).localeCompare(id(b.date || b.updateTimestamp)));
  const liveInvoiceIds = new Set(jobInvoices.map((value) => id(value.id)));
  const liveLines = jobLines.filter((line) => liveInvoiceIds.has(id(line.invoiceId)));
  const jobInvoiceQty = liveLines.reduce((sum, line) => sum + (Number(line.qty) || 0), 0);
  const jobInvoiceQtyById: Record<string, number> = {};
  liveLines.forEach((line) => { jobInvoiceQtyById[id(line.invoiceId)] = (jobInvoiceQtyById[id(line.invoiceId)] || 0) + (Number(line.qty) || 0); });
  const invoice = jobInvoices[jobInvoices.length - 1];
  const invoiceLine = liveLines.filter((line) => id(line.invoiceId) === id(invoice?.id))[0];
  // The PDI that decided PASS (passed in by the form); else the job's latest PDI.
  const pdi = latestPdi !== undefined ? latestPdi || undefined : pdis.filter((value) => id(value.productionId) === id(production.id) || text(value.jobNo) === text(production.transactionNo)).sort((a, b) => `${id(b.inspectionDate || b.updateTimestamp)}|${id(b.updateTimestamp)}`.localeCompare(`${id(a.inspectionDate || a.updateTimestamp)}|${id(a.updateTimestamp)}`))[0];
  // QC checks by Transaction No. or Job Card No., ignoring spaces and capitals.
  const jobKey = (value: unknown) => text(value).toUpperCase().replace(/\s+/g, "");
  const jobKeys = new Set([production.transactionNo, production.jobCardNo].map(jobKey).filter(Boolean));
  const latestQc = <T extends AnyRecord>(rows: T[]) => rows.filter((value) => jobKeys.has(jobKey(value.jobNo))).sort((a, b) => id(b.updateTimestamp || b.timestamp).localeCompare(id(a.updateTimestamp || a.timestamp)))[0];
  const boardline = latestQc(boardlineRows as unknown as AnyRecord[]) as unknown as BoardLineQcCheck | undefined;
  const printing = latestQc(printingRows as unknown as AnyRecord[]) as unknown as PrintingQcCheck | undefined;
  const itemKeys = [production.itemId, production.npdId].map(id).filter(Boolean);
  const erp = text(production.erpCode || production.masterErp || order?.erpCode);
  const item = items.find((value) => itemKeys.includes(id(value.id)) || itemKeys.includes(id(value.npdId)))
    || (erp ? items.find((value) => text(value.erp) === erp) : undefined);
  const boxErp = (erp || text(item?.erp)).toLowerCase();
  const phpItem = boxErp ? phpItems.find((value) => text(value.masterItemNameErpCode).toLowerCase() === boxErp) : undefined;
  const phpItemsLinked = boxErp ? phpItems.filter((value) => text(value.masterItemNameErpCode).toLowerCase() === boxErp) : [];
  const plateItems = boxErp ? plateItemRows.filter((value) => text(value.masterItemNameErpCode).toLowerCase() === boxErp) : [];
  return { production, company, firm, order, invoice, invoiceLine, jobInvoices, jobInvoiceQty, jobInvoiceQtyById, pdi, boardline, printing, item, phpItem, phpItemsLinked, plateItems };
}

export function buildCoaSourceMap(context: CoaSourceContext, coaDate = new Date().toISOString().slice(0, 10)): Record<string, string> {
  const { production, company, firm, order, invoice, jobInvoices, jobInvoiceQty, pdi, boardline, printing, item, phpItem, phpItemsLinked = [], plateItems = [] } = context;
  // PHP / Plate rows (5-Dec-2026): one value per linked item; several items are listed with their type.
  const linkedValue = (rows: AnyRecord[], pick: (row: AnyRecord) => string, typeOf: (row: AnyRecord) => string) => {
    const entries = rows.map((row) => ({ type: typeOf(row), value: pick(row) })).filter((entry) => entry.value);
    if (!entries.length) return "";
    // Same value on every linked item (e.g. all plates 3 ply) -> written once.
    if (new Set(entries.map((entry) => entry.value)).size === 1) return entries[0].value;
    return entries.map((entry) => (entry.type ? `${entry.type}: ${entry.value}` : entry.value)).join(" · ");
  };
  const sizeOf = (row: AnyRecord) => [row.length, row.breadth].map(wholeNumber).filter(Boolean).join(" X ");
  const plyOf = (row: AnyRecord) => wholeNumber(row.noOfPly);
  const bsOf = (row: AnyRecord) => sourceValue(row.brustingStrengthReq);
  const phpType = (row: AnyRecord) => phpItemsLinked.length > 1 ? text(row.itemName || row.erpItemCode) : "";
  const plateType = (row: AnyRecord) => text(row.typeOfPlate) || (plateItems.length > 1 ? text(row.itemName || row.erpItemCode) : "");
  const job = production as AnyRecord;
  // NPD item fields can sit on the item or under its raw sheet row.
  const npd = (...keys: string[]) => { for (const key of keys) { const value = text(item?.[key] ?? item?.raw?.[key]); if (value) return value; } return ""; };
  // Flute comes from the item in NPD; the job's own flute is used only when NPD has none.
  const flute = npd("flute", "fluteType") || text(job.flute);
  // Layer GSM comes from the item in NPD; the job's own layers are used only when NPD has none.
  const npdLayers = ["l1", "f1", "l2", "f2", "l3"].some((key) => Number(item?.[key] ?? item?.raw?.[key]) > 0);
  // GSM values are written as whole numbers on the COA: 170.00 -> 170.
  const layerGsm = ["l1", "f1", "l2", "f2", "l3"].map((key) => text(npdLayers ? item?.[key] ?? item?.raw?.[key] : job[key])).filter((value) => value && Number(value) !== 0).map(wholeNumber).join(" / ");
  // Printing colours come from the item in NPD (never typed). Only a job whose NPD item
  // cannot be found falls back to the colours copied onto the job from NPD.
  const ply = wholeNumber(item ? item.ply || job.ply : job.ply);
  const colours = coaColoursText(item ? [item.printingColour1, item.printingColour2, item.printingColour3] : [job.color1, job.color2, job.color3]);
  return {
    coaDate,
    companyName: text(company?.name || (production as AnyRecord).companyName),
    companyId: text(company?.id || (production as AnyRecord).companyId),
    firmName: text(firm?.firmName || production.firmName),
    firmAddress: text(firm?.address),
    firmLogo: "",
    jobNo: text(production.transactionNo || production.jobCardNo),
    erpCode: text(production.erpCode || production.masterErp || order?.erpCode),
    itemName: text(job.itemName || item?.itemName || item?.name || (order as AnyRecord)?.itemName),
    // Box dimensions (mm) are written as whole numbers on the COA: 335.00 -> 335.
    "production.length": wholeNumber((production as AnyRecord).length),
    "production.breadth": wholeNumber((production as AnyRecord).breadth),
    "production.height": wholeNumber(job.height),
    "production.boxSize": [job.length, job.breadth, job.height].map(wholeNumber).filter(Boolean).join(" x "),
    "pdi.boxSize": [pdi?.lengthId, pdi?.widthId, pdi?.heightId].map(text).filter(Boolean).join(" x "),
    // Ply comes from the item in NPD; only a job whose NPD item cannot be found uses the job's own ply.
    "production.ply": ply,
    "item.ply": ply,
    "production.flute": flute,
    "production.gsm": wholeNumber(job.gsm),
    "production.layerGsm": layerGsm,
    "production.date": text(job.date).slice(0, 10),
    "item.colours": colours,
    // Stitching / Gluing of the item in NPD, in capitals (e.g. GLUED).
    "item.jointType": npd("stitchingGluing").toUpperCase(),
    "item.csStandard": sourceValue(item?.csKgStd),
    "item.bsStandard": sourceValue(item?.bsKgCm2Std),
    "item.stackNorms": sourceValue(item?.stackHeight),
    // PHP spec from the PHP Item Master: ERP, size, ply. BS of PHP = its required bursting strength.
    "item.php": phpItem ? [
      text(phpItem.erpItemCode) && `ERP ${text(phpItem.erpItemCode)}`,
      [phpItem.length, phpItem.breadth, phpItem.height].map(text).filter(Boolean).join(" x "),
      text(phpItem.noOfPly) && `${text(phpItem.noOfPly)} Ply`,
    ].filter(Boolean).join(" · ") : "",
    "php.size": linkedValue(phpItemsLinked, sizeOf, phpType),
    "php.ply": linkedValue(phpItemsLinked, plyOf, phpType),
    "php.bs": linkedValue(phpItemsLinked, bsOf, phpType),
    "plate.size": linkedValue(plateItems, sizeOf, plateType),
    "plate.ply": linkedValue(plateItems, plyOf, plateType),
    "plate.bs": linkedValue(plateItems, bsOf, plateType),
    "item.bsPhp": npd("bsPhp", "bsOfPhp", "brustingStrengthReq", "burstingStrengthPhp") || sourceValue(phpItem?.brustingStrengthReq),
    "item.centerPlate": [npd("centerPlateLength", "centrePlateLength", "centerPlateL"), npd("centerPlateWidth", "centrePlateWidth", "centerPlateW")].filter(Boolean).join(" X ") || npd("centerPlate", "centrePlate", "centerPlateSize"),
    "item.centerPlateQty": npd("centerPlateQty", "centerPlateQuantityPerCfb", "centerPlateQuantity", "qtyPerCfb"),
    "item.horizontalPlate": [npd("horizontalPlateLength", "horizontalPlateL"), npd("horizontalPlateWidth", "horizontalPlateW")].filter(Boolean).join(" X ") || npd("horizontalPlate", "horizontalPlateSize"),
    "item.horizontalPlateQty": npd("horizontalPlateQty", "horizontalPlateQuantityPerCfb", "horizontalPlateQuantity"),
    "item.verticalPlate": [npd("verticalPlateLength", "verticalPlateL"), npd("verticalPlateWidth", "verticalPlateW")].filter(Boolean).join(" X ") || npd("verticalPlate", "verticalPlateSize"),
    "item.verticalPlateQty": npd("verticalPlateQty", "verticalPlateQuantityPerCfb", "verticalPlateQuantity"),
    "item.weightPack": text(item?.weightPackDetails || item?.weightAndPackDetails || item?.materialWeightInsideInOneBox),
    // Composite (board) GSM standard (owner, 17-Dec-2026): NPD Standard B GSM; if blank or 0,
    // NPD Calculated B GSM. Never the job's GSM; blank when NPD has neither.
    "item.compositeGsm": (() => {
      for (const key of ["standardBGsm", "calculatedBGsm"]) {
        const value = Number(item?.[key] ?? item?.raw?.[key]);
        if (Number.isFinite(value) && value > 0) return wholeNumber(value);
      }
      return "";
    })(),
    "standard.boardThickness": boardThicknessStandard(flute),
    "item.boxWeight": (() => {
      const standard = Number(item?.standardWeightGms);
      if (Number.isFinite(standard) && standard > 0) return String(standard);
      const calculated = Number(item?.calculatedWeightPerBox);
      return Number.isFinite(calculated) && calculated > 0 ? String(Math.round(calculated)) : "";
    })(),
    "item.bf": (() => {
      const values = [...new Set(Object.entries(item || {})
        .filter(([key, value]) => /Bf$/.test(key) && Number(value) > 0)
        .map(([, value]) => String(Number(value))))];
      return values.length === 1 ? `ALL ${values[0]} BF` : values.join(" / ");
    })(),
    "item.boxSizeOd": [item?.lengthOd || item?.lOd, item?.breadthOd || item?.wOd, item?.heightOd || item?.hOd].map(wholeNumber).filter(Boolean).join(" X "),
    "production.boxSizeX": [job.length, job.breadth, job.height].map(wholeNumber).filter(Boolean).join(" X "),
    "pdi.flapGapCheck": sourceValue((pdi as AnyRecord)?.flapGapCheck),
    "pdi.jointCheck": sourceValue((pdi as AnyRecord)?.jointPastingDelaminationCheck),
    "pdi.printingColorCheck": sourceValue((pdi as AnyRecord)?.printingColorCheck),
    // All invoices of this job; qty = total invoiced for this job. Blank when not invoiced yet.
    // Owner's rule (2-Dec-2026): the Tally invoice number once posted, else the app's number.
    invoiceNo: (jobInvoices?.length ? jobInvoices : invoice ? [invoice] : []).map(coaInvoiceNumber).filter(Boolean).join(", "),
    invoiceQty: jobInvoiceQty ? String(Number(jobInvoiceQty.toFixed(2))) : "",
    // Header fields chosen in COA Template Master (6-Dec-2026).
    supplierNameAddress: [text(firm?.firmName || production.firmName), text(firm?.address)].filter(Boolean).join(", "),
    customerNameAddress: [text(company?.name || (production as AnyRecord).companyName), text((company as AnyRecord)?.address), text((company as AnyRecord)?.state), text((company as AnyRecord)?.pin) ? `PIN ${text((company as AnyRecord)?.pin)}` : ""].filter(Boolean).join(", "),
    paperStructure: [layerGsm, ply ? `${ply} PLY` : ""].filter(Boolean).join(" & "),
    poDate: text((order as AnyRecord)?.poDate || order?.orderDate).slice(0, 10),
    invoiceDate: (jobInvoices?.length ? jobInvoices : invoice ? [invoice] : []).map((entry: AnyRecord) => text(entry?.invoiceDate || entry?.date).slice(0, 10)).filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(", "),
    poNumber: text((order as AnyRecord)?.poNumber),
    orderNo: text((order as AnyRecord)?.orderNo),
    mfgDate: text(job.date).slice(0, 10),
    boxSize: [job.length, job.breadth, job.height].map(wholeNumber).filter(Boolean).join(" X "),
    // Owner's rule (1-Dec-2026): the COA Batch No. is the job number.
    batchNo: text(production.transactionNo || production.jobCardNo || (production as AnyRecord).batchNo || (production as AnyRecord).lotNo),
    "pdi.lengthId": sourceValue(pdi?.lengthId),
    "pdi.widthId": sourceValue(pdi?.widthId),
    "pdi.heightId": sourceValue(pdi?.heightId),
    "pdi.csAchieved": sourceValue(pdi?.csAchieved),
    "pdi.gsmAchieved": sourceValue(pdi?.gsmAchieved),
    "pdi.boxWeightGrams": sourceValue(pdi?.boxWeightGrams),
    // Same PDI box weight in kg (grams ÷ 1000), e.g. 218 g -> 0.218 (Anmol COA, 6-Dec-2026).
    "pdi.boxWeightKg": Number(pdi?.boxWeightGrams) > 0 ? String(Number((Number(pdi?.boxWeightGrams) / 1000).toFixed(3))) : "",
    "pdi.remarks": sourceValue(pdi?.remarks),
    "pdi.qcPerson": sourceValue((pdi as AnyRecord)?.qcPerson || (pdi as AnyRecord)?.inspectedBy),
    "boardline.bgsmAchieved": sourceValue((boardline as any)?.bgsmAchieved),
    "boardline.boardThickness": sourceValue(boardline?.boardThickness),
    "boardline.moisture": sourceValue(boardline?.moisture),
    "boardline.sheetWeightGrams": sourceValue(boardline?.sheetWeightGrams),
    "boardline.typeOfFlute": sourceValue(boardline?.typeOfFlute),
    "printing.lengthId": sourceValue(printing?.lengthId),
    "printing.widthId": sourceValue(printing?.widthId),
    "printing.heightId": sourceValue(printing?.heightId),
    "printing.csAchieved": sourceValue(printing?.csAchieved),
    "printing.bsAchieved": sourceValue(printing?.bsAchieved),
    // Board thickness measured after printing (used when Boardline QC has none).
    "printing.boardThickness": sourceValue(printing?.boardThickness),
    "printing.boardThicknessBefore": sourceValue(printing?.boardThicknessBefore),
    "printing.boxWeightGrams": sourceValue(printing?.boxWeightGrams),
    "printing.colour1Actual": sourceValue(printing?.colour1Actual),
    "printing.colour2Actual": sourceValue(printing?.colour2Actual),
    "printing.colour3Actual": sourceValue((printing as AnyRecord)?.colour3Actual),
    "pdi.printingArtworkCheck": sourceValue((pdi as AnyRecord)?.printingArtworkCheck),
    "pdi.jointWidthMm": sourceValue((pdi as AnyRecord)?.jointWidthMm),
    "pdi.flapGapMm": sourceValue((pdi as AnyRecord)?.flapGapMm),
    ...buildCoaObservations({
      ply,
      printingColorCheck: (pdi as AnyRecord)?.printingColorCheck,
      printingArtworkCheck: (pdi as AnyRecord)?.printingArtworkCheck,
      lengthId: pdi?.lengthId, widthId: pdi?.widthId, heightId: pdi?.heightId,
      jointWidthMm: (pdi as AnyRecord)?.jointWidthMm, flapGapMm: (pdi as AnyRecord)?.flapGapMm,
      boardFlute: boardline?.typeOfFlute, boardThickness: boardline?.boardThickness, moisture: boardline?.moisture,
    }),
  };
}

/** One invoice of a job, as offered on the COA Form (a COA is made per job + invoice). */
export interface CoaInvoiceChoice { invoiceId: string; invoiceNo: string; invoiceQty: string; date: string; appInvoiceNo: string }

/** Number printed on the COA: the Tally invoice number once posted, else the app's invoice number. */
export function coaInvoiceNumber(invoice: AnyRecord | null | undefined) {
  return text(invoice?.tallyInvNo || invoice?.invoiceNo);
}

/** The job's invoices (oldest first) with the quantity each one carries for this job. */
export function coaInvoiceChoices(context: Pick<CoaSourceContext, "jobInvoices" | "jobInvoiceQtyById"> | undefined): CoaInvoiceChoice[] {
  return (context?.jobInvoices || []).map((invoice) => {
    const qty = context?.jobInvoiceQtyById?.[id(invoice.id)] || 0;
    return {
      invoiceId: id(invoice.id),
      invoiceNo: coaInvoiceNumber(invoice as AnyRecord),
      // App number too: COAs saved before 2-Dec-2026 may hold it instead of the Tally number.
      appInvoiceNo: text(invoice.invoiceNo),
      invoiceQty: qty ? String(Number(qty.toFixed(2))) : "",
      date: text(invoice.date).slice(0, 10),
    };
  }).filter((choice) => choice.invoiceId && choice.invoiceNo);
}

/**
 * Key of "job + invoice" for a COA (one COA per key). Uses the picked invoice's id, else the
 * invoice number as saved; a COA without an invoice has the key of the job alone.
 */
export function coaJobInvoiceKey(record: { productionId?: unknown; invoiceNo?: unknown; headerData?: Record<string, string> | null }) {
  const invoice = text(record.headerData?.invoiceId) || text(record.invoiceNo ?? record.headerData?.invoiceNo).toUpperCase().replace(/\s+/g, "");
  return `${id(record.productionId)}|${invoice}`;
}

/**
 * Value of one auto rule. Only `copy` fills a value; rules that would make up a number
 * (min / max / ranges, from the old sheet's RAND formulas) give "" so the observation
 * comes from a real reading or is typed by QC.
 */
export function evaluateCoaAutoRule(rule: CoaAutoRule, valueOf: (cellId: string) => string, _seed?: string): string {
  if (rule.copy) return valueOf(rule.copy);
  return "";
}

export function buildInitialCellValues(layout: CoaTemplateLayout, sourceMap: Record<string, string>, parameters: CoaParameter[] = COA_PARAMETERS): Record<string, CoaCellValue> {
  const values: Record<string, CoaCellValue> = {};
  const cells = [...layout.metadataRows, ...layout.parameterRows, ...layout.footerRows].flatMap((row) => row.cells);
  for (const cellValue of cells) {
    if (cellValue.auto) continue;
    const source = cellValue.binding ? sourceMap[cellValue.binding] || "" : "";
    const value = cellValue.kind === "binding" ? source : cellValue.defaultValue || source;
    if (cellValue.kind !== "static" || value) values[cellValue.id] = { value, sourceValue: source, source: source ? "auto" : "default" };
  }
  // Auto cells may depend on each other (e.g. a copy of a random value): fill in order, twice.
  const seedBase = text(sourceMap.jobNo) || "coa";
  for (let pass = 0; pass < 2; pass++) {
    for (const cellValue of cells) {
      if (!cellValue.auto || (pass === 1 && values[cellValue.id]?.value)) continue;
      const value = evaluateCoaAutoRule(cellValue.auto, (cellId) => values[cellId]?.value || "", `${seedBase}|${cellValue.id}`);
      values[cellValue.id] = { value, sourceValue: value, source: value ? "auto" : "default" };
    }
  }
  fillObservationsFromMaster(layout, values, sourceMap, parameters);
  return values;
}

/** Row label of a parameter row (the static label cell, not the Sl. No.). */
export function coaRowLabel(row: CoaTemplateLayout["parameterRows"][number]) {
  const labelled = row.cells.find((cell) => cell.kind === "static" && /-label$/.test(cell.id));
  if (labelled) return text(labelled.label);
  return text(row.cells.find((cell) => cell.kind === "static" && text(cell.label) && !/^[\d.-]+$/.test(text(cell.label)))?.label);
}

type CoaCell = CoaTemplateLayout["parameterRows"][number]["cells"][number];
export interface CoaRowParts { row: CoaTemplateRow; label: string; std: CoaCell[]; obs: CoaCell[]; remark: CoaCell[] }

/**
 * Standard / Observation / Remark cells of each parameter row. Columns are taken from the
 * header row ("STANDARD", "OBSERVATION" / "Test Result", "Remark"), so templates built in the
 * Template Master (cell ids like c-174) work; templates without such a header fall back to
 * the sheet ids (p1-s, p1-o1, p1-r).
 */
export function coaParameterRowParts(layout: CoaTemplateLayout): CoaRowParts[] {
  const rows = layout.parameterRows || [];
  const header = rows.find((row) => row.cells.some((cell) => cell.kind === "static" && /OBSERVATION|TEST RESULT/i.test(text(cell.label))));
  const ranges: Array<[kind: "std" | "obs" | "remark" | "label" | "other", from: number, to: number]> = [];
  if (header) {
    let col = 0;
    header.cells.forEach((cell) => {
      const span = cell.colSpan || 1;
      const label = text(cell.label).toUpperCase();
      const kind = /OBSERVATION|TEST RESULT/.test(label) ? "obs" : /STANDARD|SPECIFICATION/.test(label) ? "std" : /REMARK/.test(label) ? "remark" : /PARAMETER/.test(label) ? "label" : "other";
      ranges.push([kind, col, col + span]);
      col += span;
    });
  }
  return rows.filter((row) => row !== header).map((row) => {
    const parts: CoaRowParts = { row, label: "", std: [], obs: [], remark: [] };
    if (header) {
      let col = 0;
      const labelCells: CoaCell[] = [];
      row.cells.forEach((cell) => {
        const kind = ranges.find(([, from, to]) => col >= from && col < to)?.[0] || "other";
        if (kind === "std") parts.std.push(cell);
        else if (kind === "obs") parts.obs.push(cell);
        else if (kind === "remark") parts.remark.push(cell);
        else if (kind === "label") labelCells.push(cell);
        col += cell.colSpan || 1;
      });
      parts.label = text(labelCells.find((cell) => cell.kind === "static" && text(cell.label))?.label) || coaRowLabel(row);
    } else {
      parts.label = coaRowLabel(row);
      parts.std = row.cells.filter((cell) => /-s\d?$/.test(cell.id));
      parts.obs = row.cells.filter((cell) => /-o\d?$/.test(cell.id));
      parts.remark = row.cells.filter((cell) => /-r$/.test(cell.id));
    }
    return parts;
  });
}

/** PASS / FAIL of a row from its standard and observation texts (dimensions: each value ± tolerance). */
export function coaRowCheck(code: string, parameter: Parameters<typeof checkCoaObservation>[0], std: string[], obs: string[]) {
  if (code === "DIM_ID" || code === "DIM_OD") {
    const split = (values: string[]) => values.filter(Boolean).join(" X ").split(/\s*[xX×*]\s*/);
    return checkCoaDimensions(split(std), split(obs), code === "DIM_OD" ? 2 : 3);
  }
  return checkCoaObservation(parameter, std.filter(Boolean).join(" "), obs.filter(Boolean).join(" "));
}

/**
 * Observation cells of rows that match the COA Parameter Master are filled from the
 * parameter's real reading (or left blank for QC to type); a Remark cell gets OK / NOT OK
 * from the PASS / FAIL check. Rows the master does not know keep their template values.
 */
function fillObservationsFromMaster(layout: CoaTemplateLayout, values: Record<string, CoaCellValue>, sourceMap: Record<string, string>, parameters: CoaParameter[]) {
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (!parameter) continue;
    const valueOf = (cell: CoaCell) => values[cell.id]?.value ?? (cell.binding ? sourceMap[cell.binding] || "" : cell.defaultValue || "");
    // Standard: the company option (Parameter Master) wins; a blank template standard takes the flute standard.
    const templateStd = parts.std.map(valueOf).filter(Boolean).join(" X ");
    const resolved = coaStandardFor(parameter, templateStd, sourceMap.companyId || "", sourceMap["production.flute"] || "");
    const fluteFixed = coaFixedForFlute(parameter, sourceMap["production.flute"] || "");
    const forcedFluteStd = coaForcedFluteStandard(parameter, sourceMap["production.flute"] || "");
    if (parts.std.length && fluteFixed) {
      // Machine-fixed by flute: the flute's standard wins over the template's.
      parts.std.forEach((cell, index) => {
        const value = index === 0 ? fluteFixed.standard : "";
        values[cell.id] = { value, sourceValue: value, source: "auto" };
      });
    } else if (parts.std.length && forcedFluteStd) {
      // The flute's standard is used on every template.
      parts.std.forEach((cell, index) => {
        const value = index === 0 ? forcedFluteStd : "";
        values[cell.id] = { value, sourceValue: value, source: "auto" };
      });
    } else if (parts.std.length && parameter.standardBinding) {
      // Fixed source (e.g. printing colours from NPD): wins over the template and company option.
      const fixed = sourceMap[parameter.standardBinding] || (parameter.standardFallbackToTemplate ? templateStd : "");
      parts.std.forEach((cell, index) => {
        const value = index === 0 ? fixed : "";
        values[cell.id] = { value, sourceValue: value, source: "auto" };
      });
    } else if (parts.std.length && (parameter.code === "JOINT_ADH" || parameter.code === "ODOUR")) {
      parts.std.forEach((cell, index) => { const value = index === 0 ? (parameter.code === "ODOUR" ? "-" : "Fiber Tear Test") : ""; values[cell.id] = { value, sourceValue: value, source: "auto" }; });
    } else if (parts.std.length && (parameter.code === "JOINT_W" || parameter.code === "FLAP_GAP") && !templateStd.trim()) {
      const value = parameter.code === "FLAP_GAP" ? "Maximum 3 mm" : "Minimum 35 mm";
      parts.std.forEach((cell, index) => { values[cell.id] = { value: index === 0 ? value : "", sourceValue: index === 0 ? value : "", source: "auto" }; });
    } else if (parts.std.length && resolved.from && resolved.from !== "template") {
      parts.std.forEach((cell, index) => {
        const value = index === 0 ? resolved.text : "";
        values[cell.id] = { value, sourceValue: value, source: "auto" };
      });
    }
    const stdValues = parts.std.map(valueOf);
    const stdText = stdValues.filter(Boolean).join(" X ");
    const spec = parameter.observation;
    const next: string[] = parts.obs.map((cell, index) => {
      // Machine-fixed by flute: the flute's fixed value.
      // Paper BF always mirrors the displayed standard, regardless of template bindings.
      if (parameter.code === "PAPER_BF") return index === 0 ? stdText : "";
      if (parameter.code === "JOINT_ADH") return index === 0 ? "No fiber tear observed" : "";
      if (parameter.code === "ODOUR") return index === 0 ? "None" : "";
      if (parameter.code === "PROC_CHECKS") return index === 0 ? "Okay" : "";
      // BS of CFB (owner, 8-Dec-2026): the tested BS from Printing QC, else typed by QC; never generated.
      if (parameter.code === "BS_PHP") {
        const match = stdText.match(/-?\d+(?:\.\d+)?/);
        return index === 0 && match ? String(Number((Number(match[0]) + (50 + Math.floor(Math.random() * 51)) / 100).toFixed(2))) : "";
      }
      if (parameter.code === "MOISTURE") {
        const range = stdText.match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)/i);
        if (!range || index !== 0) return "";
        const low = Math.floor(Number(range[1])) + 1;
        const high = Math.ceil(Number(range[2])) - 1;
        return low <= high ? `${low + Math.floor(Math.random() * (high - low + 1))}%` : "";
      }
      // Joint Width is a fixed derived value, not a PDI measurement; template/company minimum wins.
      // Owner, 24-Dec-2026: a range standard (e.g. 30-35) gets a random whole mm from min+1 to max-2 (31-33),
      // chosen once when the COA is first filled; a minimum-only standard stays minimum + 1.
      if (parameter.code === "JOINT_W") {
        if (index !== 0) return "";
        const range = stdText.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i);
        if (range) {
          const low = Math.floor(Number(range[1])) + 1;
          const high = Math.ceil(Number(range[2])) - 2;
          if (low <= high) return `${low + Math.floor(Math.random() * (high - low + 1))} mm`;
        }
        const match = stdText.match(/-?\d+(?:\.\d+)?/);
        return match ? `${Number(match[0]) + 1} mm` : "";
      }
      // Choose once when the COA is first populated; the generated observation is saved with its values.
      // Only positive whole millimetres strictly below the configured maximum are eligible.
      if (parameter.code === "FLAP_GAP") {
        const match = stdText.match(/-?\d+(?:\.\d+)?/);
        const maximum = match ? Number(match[0]) : NaN;
        const choices = Number.isFinite(maximum) ? Math.max(0, Math.ceil(maximum) - 1) : 0;
        return index === 0 && choices > 0 ? `${1 + Math.floor(Math.random() * choices)} mm` : "";
      }
      // Owner, 24-Dec-2026: Individual Layer GSM observation = each layer within ±3% of its standard
      // (whole grams, e.g. 150 -> 146..154), chosen once when the COA is first filled.
      if (parameter.code === "LAYER_GSM") {
        if (index !== 0) return "";
        const parts = stdText.split("/").map((part) => part.trim()).filter(Boolean);
        if (!parts.length || parts.some((part) => !Number.isFinite(Number(part)) || Number(part) <= 0)) return stdText;
        return parts.map((part) => {
          const value = Number(part);
          const low = Math.ceil(value * 0.97), high = Math.floor(value * 1.03);
          return String(low <= high ? low + Math.floor(Math.random() * (high - low + 1)) : value);
        }).join(" / ");
      }
      // Owner, 25-Dec-2026: Composite GSM observation = random whole grams within Standard ± 10,
      // chosen once when the COA is first filled (no longer the Boardline / PDI reading).
      if (parameter.code === "COMP_GSM") {
        if (index !== 0) return "";
        const base = Number.parseFloat(String(stdText).replace(/,/g, "").match(/\d+(?:\.\d+)?/)?.[0] || "");
        if (Number.isFinite(base) && base > 0) { const low = Math.round(base) - 10, high = Math.round(base) + 10; return String(low + Math.floor(Math.random() * (high - low + 1))); }
      }
      if (fluteFixed) return index === 0 ? fluteFixed.observation : "";
      // Fixed-source standard with "Same as standard": the observation is the standard, whatever the template cell says.
      if ((parameter.standardBinding || forcedFluteStd) && "standard" in spec) return index === 0 ? stdText : "";
      // A source picked in the template wins (e.g. pdi.boxSize); otherwise the master's reading.
      // A PDI check picked as the source shows the standard wording when OK (not the bare "OK").
      if (cell.binding && /^pdi\.[A-Za-z]+Check$/.test(cell.binding)) return index === 0 ? checkText(sourceMap[cell.binding], ("check" in spec && spec.okText) || stdText || "OK") : "";
      // A reading saved as 0 (e.g. moisture "0.00", CS "00") was not measured: treat it as blank.
      // Flap gap can truly be 0 mm.
      const reading = (key: string) => { const value = sourceMap[key] || ""; return !/flapGap/i.test(key) && /^\s*0*(?:\.0*)?\s*$/.test(value) ? "" : value; };
      // Composite GSM (owner, 8-Dec-2026): a template cell tied to the PDI GSM also takes the
      // Boardline QC B.GSM Achieved first.
      if (cell.binding === "pdi.gsmAchieved" && parameter.code === "COMP_GSM" && "readings" in spec) return spec.readings.map(reading).find(Boolean) || "";
      if (cell.binding) return reading(cell.binding);
      if ("readings" in spec) {
        if (parts.obs.length === 1 && parameter.checkAllReadings) {
          // Every recorded reading is checked: all meet the standard -> the first; any below -> the lowest, to recheck.
          const recorded = spec.readings.map(reading).filter(Boolean);
          const below = recorded.filter((value) => checkCoaObservation(parameter, stdText, value) === "FAIL");
          if (!below.length) return recorded[0] || "";
          return below.reduce((lowest, value) => (Number.parseFloat(value) < Number.parseFloat(lowest) ? value : lowest));
        }
        if (parts.obs.length === 1) return spec.readings.map(reading).find(Boolean) || "";
        return reading(spec.readings[index] || "");
      }
      if ("standard" in spec) return index === 0 ? stdText : "";
      if ("check" in spec) return index === 0 ? checkText(sourceMap[spec.check], spec.okText || stdText || "OK") : "";
      if ("text" in spec) return index === 0 ? spec.text : "";
      return "";
    });
    parts.obs.forEach((cell, index) => {
      values[cell.id] = { value: next[index], sourceValue: next[index], source: next[index] ? "auto" : "default" };
    });
    if (parts.remark.length) {
      const result = coaRowCheck(parameter.code, parameter, stdValues, next);
      const value = result === "PASS" ? "OK" : result === "FAIL" ? "NOT OK" : "";
      parts.remark.forEach((cell) => { values[cell.id] = { value, sourceValue: value, source: value ? "auto" : "default" }; });
    }
  }
}

/**
 * Layout for a new COA: Standard / Observation cells of fixed-source parameters (e.g. Colour
 * of Printing, from NPD) are locked (filled by the app, not typed) and bold where the
 * parameter says so. The marks are saved in the COA's template snapshot, so its print-out
 * follows them; COAs saved earlier keep their own snapshot unchanged.
 */
export function applyCoaParameterMarks(layout: CoaTemplateLayout, parameters: CoaParameter[] = COA_PARAMETERS): CoaTemplateLayout {
  const marks = new Map<string, { locked?: boolean; bold?: boolean }>();
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (parameter && ["JOINT_ADH", "ODOUR", "PROC_CHECKS"].includes(parameter.code)) {
      parts.std.forEach((cell) => marks.set(cell.id, { locked: true }));
      parts.obs.forEach((cell) => marks.set(cell.id, { locked: true }));
      continue;
    }
    if (parameter && ["PAPER_BF", "JOINT_W", "FLAP_GAP", "MOISTURE", "BS_PHP"].includes(parameter.code)) {
      parts.obs.forEach((cell) => marks.set(cell.id, { locked: true }));
      continue;
    }
    if (!parameter?.standardBinding) continue;
    const bold = parameter.boldValue ? { bold: true } : {};
    parts.std.forEach((cell) => marks.set(cell.id, { locked: true, ...bold }));
    if ("standard" in parameter.observation && !parameter.observationEditable) parts.obs.forEach((cell) => marks.set(cell.id, { locked: true, ...bold }));
    else if (parameter.boldValue) parts.obs.forEach((cell) => marks.set(cell.id, bold));
  }
  if (!marks.size) return layout;
  return { ...layout, parameterRows: layout.parameterRows.map((row) => ({ ...row, cells: row.cells.map((cell) => (marks.has(cell.id) ? { ...cell, ...marks.get(cell.id) } : cell)) })) };
}

/**
 * Rows of parameters that need a PHP / Plate (or other item source) the COA's item does not have are
 * left off this COA, so they never show on the form or the PDF (owner's rule, 5-Dec-2026).
 */
export function dropRowsWithoutSource(layout: CoaTemplateLayout, sourceMap: Record<string, string>, parameters: CoaParameter[] = COA_PARAMETERS): CoaTemplateLayout {
  const drop = new Set<CoaTemplateRow>();
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (parameter?.hideWithoutSource && !String(sourceMap[parameter.hideWithoutSource] || "").trim()) drop.add(parts.row);
  }
  if (!drop.size) return layout;
  return { ...layout, parameterRows: (layout.parameterRows || []).filter((row) => !drop.has(row)) };
}

/** Standard / Observation cells filled with a machine-fixed value for the job's flute are locked on the new COA. */
export function lockFluteFixedCells(layout: CoaTemplateLayout, flute: string, parameters: CoaParameter[] = COA_PARAMETERS): CoaTemplateLayout {
  const locked = new Set<string>();
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (parameter && coaFixedForFlute(parameter, flute)) [...parts.std, ...parts.obs].forEach((cell) => locked.add(cell.id));
    else if (parameter && coaForcedFluteStandard(parameter, flute)) [...parts.std, ...("standard" in parameter.observation ? parts.obs : [])].forEach((cell) => locked.add(cell.id));
  }
  if (!locked.size) return layout;
  return { ...layout, parameterRows: layout.parameterRows.map((row) => ({ ...row, cells: row.cells.map((cell) => (locked.has(cell.id) ? { ...cell, locked: true } : cell)) })) };
}

/**
 * For parameters marked lockWhenMet (Compression Strength): an observation filled from a real
 * reading that meets the standard is locked on the new COA; a reading below the standard, or a
 * blank one, stays editable. The lock is saved in the COA's template snapshot.
 */
export function lockMetReadings(layout: CoaTemplateLayout, values: Record<string, CoaCellValue>, parameters: CoaParameter[] = COA_PARAMETERS): CoaTemplateLayout {
  const locked = new Set<string>();
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (!parameter?.lockWhenMet) continue;
    const standard = parts.std.map((cell) => text(values[cell.id]?.value)).filter(Boolean).join(" ");
    parts.obs.forEach((cell) => {
      const reading = text(values[cell.id]?.value);
      if (reading && values[cell.id]?.source === "auto" && checkCoaObservation(parameter, standard, reading) === "PASS") locked.add(cell.id);
    });
  }
  if (!locked.size) return layout;
  return { ...layout, parameterRows: layout.parameterRows.map((row) => ({ ...row, cells: row.cells.map((cell) => (locked.has(cell.id) ? { ...cell, locked: true } : cell)) })) };
}

/**
 * Empty extra Observation boxes that are not needed (owner, 5-Dec-2026): in a row with one Standard
 * value, once a filled Observation passes (e.g. CS at or above standard, Moisture within range),
 * the row's other empty Observation boxes need no reading — no Target hint, not "missing".
 * Rows with several Standard values (e.g. L × B × H) are not affected.
 */
export function coaNotNeededObservationIds(layout: CoaTemplateLayout, valueOf: (cell: CoaTemplateRow["cells"][number]) => string, parameters: CoaParameter[] = COA_PARAMETERS): Set<string> {
  const ids = new Set<string>();
  for (const parts of coaParameterRowParts(layout)) {
    if (parts.obs.length < 2) continue;
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (!parameter) continue;
    const standards = parts.std.map((cell) => text(valueOf(cell))).filter(Boolean);
    if (standards.length !== 1) continue;
    const readings = parts.obs.map((cell) => text(valueOf(cell)));
    if (!readings.some((reading) => reading && checkCoaObservation(parameter, standards[0], reading) === "PASS")) continue;
    parts.obs.forEach((cell, index) => { if (!readings[index]) ids.add(cell.id); });
  }
  return ids;
}

/**
 * QC target per empty observation cell (cell id -> hint), shown as grey placeholder text.
 * A hint is never saved as an observation. Boxes not needed (see above) get no hint.
 */
export function coaObservationHints(layout: CoaTemplateLayout, sourceMap: Record<string, string>, parameters: CoaParameter[] = COA_PARAMETERS, notNeeded: Set<string> = new Set()): Record<string, string> {
  const hints: Record<string, string> = {};
  for (const parts of coaParameterRowParts(layout)) {
    const parameter = coaParameterForLabel(parts.label, parameters);
    if (!parameter || !parts.obs.length) continue;
    let target = coaTargetFor(parameter, sourceMap["production.flute"] || "");
    if (!target && parameter.targetFromStandard && parameter.standardBinding && typeof parameter.plain === "object" && "percent" in parameter.plain) {
      const base = Number.parseFloat(String(sourceMap[parameter.standardBinding] || "").replace(/,/g, ""));
      if (Number.isFinite(base) && base > 0) {
        const round = (value: number) => String(Math.round(value * 10) / 10);
        target = `${round(base * (1 - parameter.plain.percent / 100))} – ${round(base * (1 + parameter.plain.percent / 100))}`;
      }
    }
    if (target) parts.obs.forEach((cell) => { if (!notNeeded.has(cell.id)) hints[cell.id] = `Target: ${target}`; });
  }
  return hints;
}

export function getCoaCellValue(templateCell: CoaTemplateLayout["parameterRows"][number]["cells"][number], values: Record<string, CoaCellValue>, sourceMap: Record<string, string>, headerData: Record<string, string>) {
  const value = values[templateCell.id]?.value;
  if (value !== undefined) return value;
  if (templateCell.binding && headerData[templateCell.binding] !== undefined) return headerData[templateCell.binding];
  if (templateCell.binding && sourceMap[templateCell.binding] !== undefined) return sourceMap[templateCell.binding];
  return templateCell.defaultValue || "";
}

// A template covers its own company plus any listed in layout.applyToCompanyIds.
// Customers without one fall back to the active COMMON template.
export function templateCoversCompany(template: CoaTemplate, companyId: string) {
  const target = id(companyId);
  if (!target) return false;
  return id(template.companyId) === target || (template.layout?.applyToCompanyIds || []).some((value) => id(value) === target);
}

export function activeTemplateForCompany(templates: CoaTemplate[], companyId: string) {
  const active = templates.filter((template) => template.status === "Active").sort((a, b) => b.version - a.version);
  return active.find((template) => id(template.companyId) === id(companyId))
    || active.find((template) => templateCoversCompany(template, companyId))
    || active.find((template) => id(template.companyId) === COMMON_COA_KEY);
}
