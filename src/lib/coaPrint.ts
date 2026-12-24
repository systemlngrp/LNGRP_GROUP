import type { CoaRecord, CoaTemplateCell, CoaTemplateRow } from "../types";
import { coaNotNeededObservationIds, coaParameterRowParts, coaRowCheck } from "./coa";
import { COA_PARAMETERS, coaParameterForLabel, type CoaParameter } from "./coaParameters";

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char));
// Owner, 24-Dec-2026: an Observation box counts as filled only with a real value. Old sheet templates
// carry a default observation (e.g. "37") that the form does not show; it was letting blank COAs print.
const observationIdsCache = new WeakMap<object, Set<string>>();
const observationIds = (record: CoaRecord) => {
  const layout = record.templateSnapshot as any;
  if (!layout) return new Set<string>();
  let ids = observationIdsCache.get(layout);
  if (!ids) { ids = new Set(coaParameterRowParts(layout).flatMap((part) => part.obs.map((cell) => cell.id))); observationIdsCache.set(layout, ids); }
  return ids;
};
const cellValue = (record: CoaRecord, cell: CoaTemplateCell) => {
  if (cell.kind === "static") return cell.label || "";
  const value = record.cellValues?.[cell.id]?.value;
  if (observationIds(record).has(cell.id)) return value || "";
  return value || (cell.defaultValue || "");
};

/**
 * What is still empty on a COA (owner's rule, 4-Dec-2026, updated the same evening): the COA
 * cannot be saved, previewed, printed or finalized until it is filled.
 *  - Data (top) and the bottom part: every input / fetched box.
 *  - Parameters: every Standard and every Observation box of every parameter row.
 * Only a per-parameter Remark / Result column stays optional.
 */
export function coaMissingFields(record: CoaRecord): { ids: string[]; labels: string[] } {
  const layout = record.templateSnapshot;
  const ids: string[] = [];
  const labels: string[] = [];
  if (!layout) return { ids, labels };
  const blank = (cell: CoaTemplateCell) => String(cellValue(record, cell) ?? "").trim() === "";
  const checkPlainRows = (rows: CoaTemplateRow[], fallback: string) => rows.forEach((row) => {
    let label = "";
    row.cells.forEach((cell) => {
      if (cell.kind === "static") {
        const textLabel = String(cell.label || "").replace(/[:\s]+$/, "").trim();
        if (textLabel) label = textLabel;
        return;
      }
      if (blank(cell)) {
        ids.push(cell.id);
        labels.push(label || fallback);
      }
    });
  });
  checkPlainRows(layout.metadataRows || [], "Data box");
  const parts = coaParameterRowParts(layout);
  // Extra Observation boxes not needed once a reading passes (owner, 5-Dec-2026).
  const notNeeded = coaNotNeededObservationIds(layout, (cell) => String(cellValue(record, cell) ?? ""));
  const remarkIds = new Set(parts.flatMap((part) => part.remark.map((cell) => cell.id)));
  const partByRow = new Map(parts.map((part) => [part.row, part]));
  (layout.parameterRows || []).forEach((row) => {
    const part = partByRow.get(row);
    const name = part?.label || "parameter";
    row.cells.forEach((cell) => {
      if (cell.kind === "static" || remarkIds.has(cell.id) || notNeeded.has(cell.id) || !blank(cell)) return;
      ids.push(cell.id);
      if (part?.std.some((value) => value.id === cell.id)) labels.push(`Standard – ${name}`);
      else if (part?.obs.some((value) => value.id === cell.id)) labels.push(`Observation – ${name}`);
      else labels.push(name);
    });
  });
  checkPlainRows(layout.footerRows || [], "Bottom box");
  return { ids, labels: [...new Set(labels)] };
}

/**
 * Observations outside their standard (owner, 16-Dec-2026): COA Parameter Master pass rule
 * (minimum / maximum / range). Any FAIL blocks print and download for everyone, old COAs too.
 */
export function coaFailedObservations(record: CoaRecord, parameters: CoaParameter[] = COA_PARAMETERS): { ids: string[]; labels: string[] } {
  const ids: string[] = [];
  const labels: string[] = [];
  const layout = record.templateSnapshot;
  if (!layout) return { ids, labels };
  coaParameterRowParts(layout).forEach((part) => {
    const parameter = coaParameterForLabel(part.label, parameters);
    if (!parameter) return;
    const value = (cell: CoaTemplateCell) => String(cellValue(record, cell) ?? "").trim();
    const std = part.std.map(value);
    const obs = part.obs.map(value);
    if (!std.some(Boolean) || !obs.some(Boolean)) return;
    if (coaRowCheck(parameter.code, parameter, std, obs) !== "FAIL") return;
    part.obs.forEach((cell) => { if (value(cell)) ids.push(cell.id); });
    labels.push(`${part.label} (${obs.filter(Boolean).join(", ")} vs ${std.filter(Boolean).join(" X ")})`);
  });
  return { ids, labels };
}

/** Everything that stops a COA from printing / downloading: blank boxes and out-of-standard observations. */
export function coaPrintBlockers(record: CoaRecord, parameters?: CoaParameter[]): { ids: string[]; labels: string[] } {
  const missing = coaMissingFields(record);
  const failed = coaFailedObservations(record, parameters);
  return { ids: [...missing.ids, ...failed.ids], labels: [...missing.labels.map((label) => `Blank – ${label}`), ...failed.labels.map((label) => `Out of standard – ${label}`)] };
}

export function coaMissingMessage(action: string, missing: { labels: string[] }) {
  const shown = missing.labels.slice(0, 8).join(", ");
  return `Fill before ${action}: ${shown}${missing.labels.length > 8 ? ` and ${missing.labels.length - 8} more` : ""}.`;
}

/**
 * Parameter rows for the PDF (owner's rule, 3-Dec-2026): a parameter whose Standard,
 * Observation and Remark / Result are all blank is left out, and the serial numbers are
 * renumbered. Rows joined by a merged (row-spanning) cell always print, so the table
 * keeps its shape.
 */
function printableParameterRows(record: CoaRecord, rows: CoaTemplateRow[]) {
  const parts = coaParameterRowParts(record.templateSnapshot);
  const partsByRow = new Map(parts.map((part) => [part.row, part]));
  const spanned = new Set<CoaTemplateRow>();
  rows.forEach((row, index) => {
    const span = Math.max(1, ...row.cells.map((cell) => cell.rowSpan || 1));
    if (span > 1) for (let at = index; at < Math.min(rows.length, index + span); at += 1) spanned.add(rows[at]);
  });
  const filled = (cells: CoaTemplateCell[]) => cells.some((cell) => String(cellValue(record, cell) ?? "").trim() !== "");
  const kept = rows.filter((row) => {
    const part = partsByRow.get(row);
    if (!part || spanned.has(row)) return true;
    if (!part.std.length && !part.obs.length && !part.remark.length) return true;
    return filled(part.std) || filled(part.obs) || filled(part.remark);
  });
  // Renumber the serial cell (first cell holding only a number) of each parameter row kept.
  const serials = new Map<string, string>();
  if (kept.length !== rows.length) {
    let serial = 0;
    kept.forEach((row) => {
      if (!partsByRow.has(row)) return;
      const first = row.cells[0];
      if (first && first.kind === "static" && /^\d+\.?$/.test(String(first.label || "").trim())) serials.set(first.id, String((serial += 1)));
    });
  }
  return { rows: kept, serials };
}

/**
 * Not-needed empty Observation boxes (a reading in the row already passed) are dropped from the PDF;
 * the box before them widens over their columns, so the row prints like a one-box row (5-Dec-2026).
 */
function mergeNotNeeded(row: CoaTemplateRow, notNeeded: Set<string>): CoaTemplateCell[] {
  if (!row.cells.some((cell) => notNeeded.has(cell.id))) return row.cells;
  const cells: CoaTemplateCell[] = [];
  let carry = 0;
  row.cells.forEach((cell) => {
    const span = Math.max(1, cell.colSpan || 1);
    if (notNeeded.has(cell.id)) {
      const previous = cells[cells.length - 1];
      if (previous && previous.kind !== "static") cells[cells.length - 1] = { ...previous, colSpan: Math.max(1, previous.colSpan || 1) + span };
      else carry += span;
      return;
    }
    cells.push(carry ? { ...cell, colSpan: span + carry } : cell);
    carry = 0;
  });
  return cells;
}

let plainEmptyCells = false;
function renderRows(record: CoaRecord, rows: CoaTemplateRow[], serials: Map<string, string> = new Map(), notNeeded: Set<string> = new Set()) {
  return rows.map((row) => `<tr>${mergeNotNeeded(row, notNeeded).map((cell) => {
    if (serials.has(cell.id)) cell = { ...cell, label: serials.get(cell.id) };
    // Data cells are tinted only while empty (a reminder to fill them);
    // filled cells print white. Label/header cells keep their colour.
    const value = String(cellValue(record, cell) ?? "").trim();
    const background = cell.kind === "static" ? cell.background : !value && !plainEmptyCells ? cell.background : "";
    const styles = [
      background ? `background:${background}` : "",
      cell.color ? `color:${cell.color}` : "",
      cell.bold ? "font-weight:700" : "",
      cell.italic ? "font-style:italic" : "",
      cell.align ? `text-align:${cell.align}` : "text-align:center",
    ].filter(Boolean).join(";");
    return `<td colspan="${Math.max(1, cell.colSpan || 1)}" rowspan="${Math.max(1, cell.rowSpan || 1)}" style="${styles}">${escapeHtml(cellValue(record, cell))}${cell.unit ? ` ${escapeHtml(cell.unit)}` : ""}</td>`;
  }).join("")}</tr>`).join("");
}

/** Firm name for the COA heading, without the unit, e.g. "... LLP (Unit-II)" -> "... LLP". */
export function coaIssuerName(name: unknown) {
  return String(name ?? "")
    .replace(/[\s,\-–]*\(?\s*unit\s*[-–:]?\s*(?:[ivx]+|\d+)\s*\)?\s*$/i, "")
    .trim();
}

export type CoaIssuer = { name?: string; address?: string; gst?: string; logo?: string };

/** forPdf (invoice PDF, owner 14-Dec-2026): firm header instead of the letter-pad space, empty cells white. */
export function buildCoaPrintHtml(record: CoaRecord, issuer: CoaIssuer = {}, opts: { forPdf?: boolean } = {}) {
  if (opts.forPdf) {
    record = { ...record, headerData: { ...(record.headerData || {}), letterPad: "No" } } as CoaRecord;
    plainEmptyCells = true;
    try { return buildCoaPrintHtmlInner(record, issuer); } finally { plainEmptyCells = false; }
  }
  return buildCoaPrintHtmlInner(record, issuer);
}
function buildCoaPrintHtmlInner(record: CoaRecord, issuer: CoaIssuer = {}) {
  const layout = record.templateSnapshot;
  const printableRows = printableParameterRows(record, layout.parameterRows || []);
  const notNeededObservations = coaNotNeededObservationIds(layout, (cell) => String(cellValue(record, cell) ?? ""));
  // "Print on Letter Pad": the letter pad already carries the firm's name, logo, address and GST,
  // so the firm block and the system-generated note are left out.
  // The page margin is 0 so Chrome has no room for its own header / footer (date, title,
  // about:blank, 1/1); the blank space (4 cm top/bottom, 1 cm left, 1.7 cm right) is body padding.
  const letterPad = record.headerData?.letterPad === "Yes";
  const logo = layout.logoEnabled && issuer.logo ? `<img class="logo" src="${escapeHtml(issuer.logo)}" alt="Logo">` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(record.coaNo || "COA")}</title><style>
    @page{size:A4 portrait;margin:${letterPad ? "0" : "10mm"}}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;color:#111;background:#fff}.sheet{max-width:190mm;margin:auto}.brand{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px 0 8px;text-align:center}.brand .logo{width:32mm;max-height:24mm;object-fit:contain;margin-bottom:2px}.brand-title{font-size:20px;font-weight:800}.brand-address{font-size:12px;max-width:160mm;white-space:pre-line}.brand-gst{font-size:12px;font-weight:700;white-space:pre-line}.subtitle{text-align:center;border:1px solid #111;border-top:0;padding:5px;font-weight:800}.issuer{text-align:center;font-size:10px;padding:3px}table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:6px}td{border:1px solid #111;padding:5px;min-height:20px;vertical-align:middle;white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px}.footer{margin-top:8px}.system-note{margin-top:10px;text-align:center;font-size:10px;font-style:italic;color:#444}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}${letterPad ? "body{padding:40mm 17mm 40mm 10mm}.sheet{max-width:none}" : ""}
  </style></head><body><main class="sheet">${letterPad ? "" : `<div class="brand">${logo}<div class="brand-title">${escapeHtml(issuer.name || record.headerData?.pdfFirmName || record.firmName || "")}</div>${issuer.address ? `<div class="brand-address">${escapeHtml(issuer.address)}</div>` : ""}${issuer.gst ? `<div class="brand-gst">${escapeHtml(issuer.gst)}</div>` : ""}</div>`}<div class="subtitle" style="border-top:1px solid #111">${escapeHtml(layout.title || "CERTIFICATE OF ANALYSIS (COA)")}</div>${layout.subtitle ? `<div class="issuer">${escapeHtml(layout.subtitle)}</div>` : ""}<table>${renderRows(record, layout.metadataRows || [])}</table><table>${renderRows(record, printableRows.rows, printableRows.serials, notNeededObservations)}</table><table class="footer">${renderRows(record, layout.footerRows || [])}</table>${letterPad ? "" : `<div class="system-note">This is a system generated document, therefore it requires no signature.</div>`}</main></body></html>`;
}

export function printCoaRecord(record: CoaRecord, issuer?: CoaIssuer) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.write(buildCoaPrintHtml(record, issuer));
  win.document.close();
  win.focus();
  window.setTimeout(() => win.print(), 150);
  return true;
}
