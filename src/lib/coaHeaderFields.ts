import type { CoaCellInputType, CoaTemplateCell, CoaTemplateRow } from "../types";

/**
 * COA header ("data") fields (owner, 6-Dec-2026): the top part of a COA (Item Name, Date, Invoice
 * No. …) is chosen per template in COA Template Master. Each field says where its value comes from;
 * the list is shown in COA Parameter Master.
 */
export type CoaHeaderField = {
  code: string;
  label: string;
  /** Header / source-map key the value comes from ("" = typed by QC). */
  binding: string;
  inputType: CoaCellInputType;
  source: string;
};

export const COA_HEADER_FIELDS: CoaHeaderField[] = [
  { code: "ITEM_NAME", label: "ITEM NAME:", binding: "itemName", inputType: "text", source: "Item master name of the job" },
  { code: "CUSTOMER", label: "CUSTOMER NAME:", binding: "companyName", inputType: "text", source: "Company of the job" },
  { code: "ERP", label: "ERP CODE:", binding: "erpCode", inputType: "text", source: "Item ERP of the job" },
  { code: "COA_DATE", label: "DATE", binding: "coaDate", inputType: "date", source: "COA Date picked on the COA Form" },
  { code: "INVOICE_NO", label: "INVOICE NO.", binding: "invoiceNo", inputType: "text", source: "Invoice(s) of the job (Tally number once posted)" },
  { code: "INVOICE_QTY", label: "INVOICE QTY.", binding: "invoiceQty", inputType: "number", source: "Qty of this item on the job's invoice(s)" },
  { code: "INVOICE_DATE", label: "INVOICE DATE", binding: "invoiceDate", inputType: "date", source: "Date of the job's invoice" },
  { code: "BATCH_NO", label: "BATCH NO.", binding: "batchNo", inputType: "text", source: "Job No." },
  { code: "PO_NUMBER", label: "PO NUMBER", binding: "poNumber", inputType: "text", source: "PO Number on the job's order" },
  { code: "ORDER_NO", label: "ORDER NO.", binding: "orderNo", inputType: "text", source: "Order No. of the job" },
  { code: "MFG_DATE", label: "MFG. DATE", binding: "mfgDate", inputType: "date", source: "Job (production) date" },
  { code: "BOX_SIZE", label: "BOX SIZE (L X B X H)", binding: "boxSize", inputType: "text", source: "Box size of the job" },
  { code: "SUPPLIER", label: "SUPPLIER NAME & ADDRESS", binding: "supplierNameAddress", inputType: "text", source: "Firm name + address (Firm master)" },
  { code: "CUSTOMER_ADDRESS", label: "CUSTOMER NAME & ADDRESS", binding: "customerNameAddress", inputType: "text", source: "Company name + address + PIN (Companies master)" },
  { code: "VEHICLE_NO", label: "VEHICLE NO.", binding: "vehicleNo", inputType: "text", source: "Truck No. of the loading slip (of this job) under the invoice picked on the COA" },
  { code: "PAPER_STRUCTURE", label: "PAPER STRUCTURE & NO. OF PLY", binding: "paperStructure", inputType: "text", source: "Layer GSMs + ply of the job, e.g. 140 / 120 / 120 & 3 PLY" },
  { code: "PO_DATE", label: "P.O. DATE", binding: "poDate", inputType: "date", source: "PO Date on the job's order (Order Date when not filled)" },
  { code: "EXP_DATE", label: "EXP DATE", binding: "expDate", inputType: "date", source: "Mfg. Date + shelf life (months) set on the template" },
  { code: "MATERIAL_CODE", label: "MATERIAL CODE", binding: "", inputType: "text", source: "Typed by QC (customer's material code)" },
  { code: "FREE_TEXT", label: "REMARK", binding: "", inputType: "text", source: "Typed by QC on the COA Form" },
];

/** Bindings filled by the app (locked on the COA Form unless the row is marked editable). */
export const COA_FETCHED_HEADER_BINDINGS = COA_HEADER_FIELDS.map((field) => field.binding).filter((binding) => binding && binding !== "coaDate");

export function coaHeaderFieldForBinding(binding?: string) {
  return COA_HEADER_FIELDS.find((field) => field.binding === String(binding || "") && field.binding);
}

const labelCell = (id: string, label: string, colSpan: number): CoaTemplateCell => ({ id, label, kind: "static", colSpan, background: "#d9d9d9", bold: true, align: "center" });
const valueCell = (id: string, field: CoaHeaderField, colSpan: number, editable: boolean): CoaTemplateCell => ({
  id,
  label: "",
  kind: field.binding ? "binding" : "input",
  binding: field.binding || undefined,
  inputType: field.inputType,
  colSpan,
  bold: true,
  align: "center",
  editable,
  headerField: field.code,
});

/** One header row: one field (label 2 + value 4 columns) or two side by side (1 + 2 each). */
export function buildCoaHeaderRow(entries: Array<{ field: CoaHeaderField; label?: string; editable?: boolean }>, stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`): CoaTemplateRow {
  const pair = entries.length > 1;
  const cells = entries.slice(0, 2).flatMap((entry, index) => [
    labelCell(`meta-${stamp}-${index}-label`, entry.label ?? entry.field.label, pair ? 1 : 2),
    valueCell(`meta-${stamp}-${index}-value`, entry.field, pair ? 2 : 4, Boolean(entry.editable)),
  ]);
  return { id: `meta-${stamp}`, cells };
}

/** Reads a header row back as fields (label text, field, editable) for the template editor. */
export function readCoaHeaderRow(row: CoaTemplateRow) {
  const entries: Array<{ field: CoaHeaderField; label: string; editable: boolean }> = [];
  row.cells.forEach((cell, index) => {
    if (cell.kind === "static") return;
    const field = coaHeaderFieldForBinding(cell.binding) || COA_HEADER_FIELDS.find((value) => !value.binding && value.code === cell.headerField) || COA_HEADER_FIELDS[COA_HEADER_FIELDS.length - 1];
    const label = row.cells[index - 1]?.kind === "static" ? String(row.cells[index - 1].label || "") : field.label;
    entries.push({ field, label, editable: Boolean(cell.editable) });
  });
  return entries;
}

// Templates made from the old COA sheets name their header boxes in words ("Supplier Name & Address",
// "P.O. Date", "Vehicle No." …) but some boxes were typed-in or bound to a narrower value. Each box is
// matched to its Header Field by its label so the app fills it (owner, 6-Dec-2026).
const HEADER_LABEL_RULES: Array<{ test: RegExp; code: string }> = [
  { test: /supplier/i, code: "SUPPLIER" },
  { test: /customer.*address|consignee.*address/i, code: "CUSTOMER_ADDRESS" },
  { test: /^(job name|item name|pack reference|item)\b/i, code: "ITEM_NAME" },
  { test: /paper\s*structure/i, code: "PAPER_STRUCTURE" },
  { test: /vehicle|truck/i, code: "VEHICLE_NO" },
  { test: /^p\.?\s*o\.?\s*(no|number)/i, code: "PO_NUMBER" },
  { test: /^p\.?\s*o\.?\s*date/i, code: "PO_DATE" },
  { test: /^inv(oice)?\.?\s*date/i, code: "INVOICE_DATE" },
  { test: /^inv(oice)?\.?\s*(no|number)/i, code: "INVOICE_NO" },
  { test: /^(invoice\s*)?(qty|quantity)|^pcs\b/i, code: "INVOICE_QTY" },
  { test: /^(mfg|date of (mfg|manufactur))/i, code: "MFG_DATE" },
  { test: /^exp(iry)?\.?\s*date/i, code: "EXP_DATE" },
  { test: /^batch/i, code: "BATCH_NO" },
  { test: /^erp/i, code: "ERP" },
  { test: /^material\s*code/i, code: "MATERIAL_CODE" },
];

export function coaHeaderFieldForLabel(label: string) {
  const clean = String(label || "").replace(/[:\s]+$/, "").trim();
  const rule = HEADER_LABEL_RULES.find((entry) => entry.test.test(clean));
  return rule ? COA_HEADER_FIELDS.find((field) => field.code === rule.code) : undefined;
}

/** Header boxes bound by their label (only boxes not already set up through Header Rows). */
export function bindCoaHeaderByLabel<T extends { metadataRows?: CoaTemplateRow[] }>(layout: T): T {
  if (!layout?.metadataRows?.length) return layout;
  let changed = false;
  const metadataRows = layout.metadataRows.map((row) => ({
    ...row,
    cells: row.cells.map((cell, index) => {
      if (cell.kind === "static" || cell.headerField) return cell;
      const previous = row.cells[index - 1];
      if (!previous || previous.kind !== "static") return cell;
      const field = coaHeaderFieldForLabel(String(previous.label || ""));
      if (!field || !field.binding || cell.binding === field.binding) return cell;
      changed = true;
      return { ...cell, kind: "binding" as const, binding: field.binding, inputType: field.inputType, headerField: field.code };
    }),
  }));
  return changed ? { ...layout, metadataRows } : layout;
}

/** Owner, 24-Dec-2026: every parameter has ONE observation box (first CS, then Moisture and the rest). Rows that still carry
 *  several observation boxes (the old triple layout) are merged into the first box. */
export function singleCompressionObservation<T extends { parameterRows?: CoaTemplateRow[] }>(layout: T): T {
  if (!layout?.parameterRows?.length) return layout;
  const parameterRows = layout.parameterRows.map((row) => {
    // Owner, 24-Dec-2026: one observation box for every parameter (Compression Strength, Moisture, ...).
    const stdIndex = row.cells.findIndex((cell) => cell.id.endsWith("-s"));
    if (stdIndex < 0) return row;
    const after = row.cells.slice(stdIndex + 1);
    const observations = after.filter((cell) => cell.kind === "input" && Boolean(cell.auto));
    if (observations.length < 2) return row;
    const span = observations.reduce((sum, cell) => sum + (cell.colSpan || 1), 0);
    const first = { ...observations[0], colSpan: span };
    const drop = new Set(observations.slice(1).map((cell) => cell.id));
    return { ...row, cells: row.cells.filter((cell) => !drop.has(cell.id)).map((cell) => (cell.id === first.id ? first : cell)) };
  });
  return { ...layout, parameterRows };
}

/** Owner, 25-Dec-2026: the COA must follow the company template exactly. The template editor saves the
 *  Standard as the box's label; older copies also carry a separate default value that could be stale
 *  (PepsiCo: label 4-9%, default 7-10%). The label the user saved wins. */
export function standardFromTemplateLabel<T extends { parameterRows?: CoaTemplateRow[] }>(layout: T, stdCellIds: Set<string>): T {
  if (!layout?.parameterRows?.length || !stdCellIds.size) return layout;
  return {
    ...layout,
    parameterRows: layout.parameterRows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => (stdCellIds.has(cell.id) && cell.kind === "input" && !cell.binding && String(cell.label || "").trim() ? { ...cell, defaultValue: String(cell.label).trim() } : cell)),
    })),
  };
}

/** Owner, 25-Dec-2026: Moisture has ONE observation box on every template (merges plain input boxes too). */
export function singleObservationForRows<T extends { parameterRows?: CoaTemplateRow[] }>(layout: T, obsByRow: Map<number, string[]>, labelTest: RegExp): T {
  if (!layout?.parameterRows?.length) return layout;
  return {
    ...layout,
    parameterRows: layout.parameterRows.map((row, rowIndex) => {
      const ids = obsByRow.get(rowIndex) || [];
      if (ids.length < 2 || !labelTest.test(row.cells.map((cell) => cell.label || "").join(" "))) return row;
      const obs = row.cells.filter((cell) => ids.includes(cell.id));
      const span = obs.reduce((sum, cell) => sum + (cell.colSpan || 1), 0);
      const keep = obs[0].id;
      return { ...row, cells: row.cells.filter((cell) => cell.id === keep || !ids.includes(cell.id)).map((cell) => (cell.id === keep ? { ...cell, colSpan: span } : cell)) };
    }),
  };
}
