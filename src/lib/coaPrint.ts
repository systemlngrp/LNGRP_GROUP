import type { CoaRecord, CoaTemplateCell, CoaTemplateRow } from "../types";

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char));
const cellValue = (record: CoaRecord, cell: CoaTemplateCell) => {
  if (cell.kind === "static") return cell.label || "";
  return record.cellValues?.[cell.id]?.value || (cell.defaultValue || "");
};

function renderRows(record: CoaRecord, rows: CoaTemplateRow[]) {
  return rows.map((row) => `<tr>${row.cells.map((cell) => {
    // Data cells are tinted only while empty (a reminder to fill them);
    // filled cells print white. Label/header cells keep their colour.
    const value = String(cellValue(record, cell) ?? "").trim();
    const background = cell.kind === "static" || !value ? cell.background : "";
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

export function buildCoaPrintHtml(record: CoaRecord, issuer: CoaIssuer = {}) {
  const layout = record.templateSnapshot;
  const logo = layout.logoEnabled && issuer.logo ? `<img class="logo" src="${escapeHtml(issuer.logo)}" alt="Logo">` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(record.coaNo || "COA")}</title><style>
    @page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;color:#111;background:#fff}.sheet{max-width:190mm;margin:auto}.brand{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px 0 8px;text-align:center}.brand .logo{width:32mm;max-height:24mm;object-fit:contain;margin-bottom:2px}.brand-title{font-size:20px;font-weight:800}.brand-address{font-size:12px;max-width:160mm;white-space:pre-line}.brand-gst{font-size:12px;font-weight:700;white-space:pre-line}.subtitle{text-align:center;border:1px solid #111;border-top:0;padding:5px;font-weight:800}.issuer{text-align:center;font-size:10px;padding:3px}table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:6px}td{border:1px solid #111;padding:5px;min-height:20px;vertical-align:middle;white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px}.footer{margin-top:8px}.system-note{margin-top:10px;text-align:center;font-size:10px;font-style:italic;color:#444}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
  </style></head><body><main class="sheet"><div class="brand">${logo}<div class="brand-title">${escapeHtml(issuer.name || record.headerData?.pdfFirmName || record.firmName || "")}</div>${issuer.address ? `<div class="brand-address">${escapeHtml(issuer.address)}</div>` : ""}${issuer.gst ? `<div class="brand-gst">${escapeHtml(issuer.gst)}</div>` : ""}</div><div class="subtitle" style="border-top:1px solid #111">${escapeHtml(layout.title || "CERTIFICATE OF ANALYSIS (COA)")}</div>${layout.subtitle ? `<div class="issuer">${escapeHtml(layout.subtitle)}</div>` : ""}<table>${renderRows(record, layout.metadataRows || [])}</table><table>${renderRows(record, layout.parameterRows || [])}</table><table class="footer">${renderRows(record, layout.footerRows || [])}</table><div class="system-note">This is a system generated document, therefore it requires no signature.</div></main></body></html>`;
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
