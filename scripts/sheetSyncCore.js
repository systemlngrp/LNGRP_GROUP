// Owner, 31-Dec-2026: plan the changes that copy database rows into one tab of the NPD Google Sheet.
// Pure functions (no database, no Google) so they can be tested. Used by scripts/npdsheetsync.js.
//
// Rules:
// - Rows are matched by ERP (NPD: ERP; PHP / Plate: ERP Item Code; Companies: GST NO when only one
//   row has it, else Company name). A matched row keeps its own sheet ID; only its data is updated.
// - A database row with a new ERP is added as a new row with a new, unique ID.
// - Database columns missing in the tab are added at the end of the header row.
// - mode "columns" (NPD, Companies): existing rows only get the newly added columns; no new rows.
// - Never written: the ID column, Timestamp of an existing row, cells holding a formula, and an
//   empty database value over a filled sheet cell.
import { randomBytes } from "node:crypto";

export const SKIP_DB_COLUMNS = /^(id|syncsource|syncstatus|synchash|syncerror|syncedat|lastsyncedat|sheetrow.*|sheetrownumber|updatedby|updatetimestamp|npdupdatetimestamp|tallytimestamp)$/i;
// Stock figures are not copied to the sheet (item details only).
export const STOCK_DB_COLUMNS = /^(opening|openingqty|receipt|production|productionoutputqty|invoiced|balance|closing|stock.*|.*stock)$/i;

const str = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const numLike = /^-?\d+(\.\d+)?$/;
export function sameValue(a, b) {
  const x = str(a), y = str(b);
  if (x === y) return true;
  if (numLike.test(x) && numLike.test(y)) return Number(x) === Number(y);
  return false;
}
const gstKey = (v) => str(v).replace(/\s+/g, "").toUpperCase();
const nameKey = (v) => str(v).replace(/\s+/g, " ").toUpperCase();

/** DB column -> sheet header: a header already in the tab wins, else the map's first header, else the column name. */
export function columnHeaders(headerRow, headerMap, dbColumns) {
  const inTab = new Map(headerRow.map((h, i) => [str(h), i]));
  const byCol = new Map();
  for (const [header, col] of headerMap) {
    if (!byCol.has(col)) byCol.set(col, []);
    byCol.get(col).push(header);
  }
  const out = new Map();
  for (const col of dbColumns) {
    if (SKIP_DB_COLUMNS.test(col) || STOCK_DB_COLUMNS.test(col)) continue;
    const options = byCol.get(col) || [];
    const present = options.find((h) => inTab.has(str(h)));
    out.set(col, present ? str(present) : str(options[0] || col));
  }
  return out;
}

export function newId(taken) {
  let id;
  do { id = randomBytes(4).toString("hex"); } while (taken.has(id));
  taken.add(id);
  return id;
}

/**
 * @param sheet  { header: string[], rows: string[][] }  (rows below the header, as read with formulas)
 * @param db     { columns: string[], rows: object[] }
 * @param cfg    { idHeader, idColumn, keyColumn | "companies", headerMap, mode: "full" | "columns" }
 */
export function planTab(sheet, db, cfg) {
  const header = sheet.header.map(str);
  const colHeader = columnHeaders(header, cfg.headerMap, db.columns);
  const addedHeaders = [];
  for (const h of new Set(colHeader.values())) if (!header.includes(h)) { header.push(h); addedHeaders.push(h); }
  const idx = new Map(header.map((h, i) => [h, i]));
  const idAt = idx.get(str(cfg.idHeader));
  const report = { updatedRows: 0, updatedCells: 0, addedRows: 0, addedHeaders, skippedNoKey: 0, repeatedDbKeys: [], repeatedSheetKeys: [] };

  // Sheet keys
  const keyCol = cfg.keyColumn;
  const keyHeader = keyCol === "companies" ? null : colHeader.get(keyCol);
  const sheetKey = new Map(); // key -> first row index
  const gstRows = new Map(), nameRows = new Map();
  sheet.rows.forEach((r, i) => {
    if (keyCol === "companies") {
      const g = gstKey(r[idx.get(colHeader.get("gstNo"))]); if (g) gstRows.set(g, [...(gstRows.get(g) || []), i]);
      const n = nameKey(r[idx.get(colHeader.get("name"))]); if (n && !nameRows.has(n)) nameRows.set(n, i);
      return;
    }
    const k = str(r[idx.get(keyHeader)]);
    if (!k) return;
    if (sheetKey.has(k)) report.repeatedSheetKeys.push(k); else sheetKey.set(k, i);
  });
  const idRows = new Map();
  sheet.rows.forEach((r, i) => { const v = str(r[idx.get(str(cfg.idHeader))]); if (v && !idRows.has(v)) idRows.set(v, i); });
  const findRow = (dbRow) => {
    // By ERP; a sheet row with no ERP yet is found by its own ID (so it is updated, not added twice).
    if (keyCol !== "companies") {
      const byKey = sheetKey.get(str(dbRow[keyCol]));
      if (byKey !== undefined) return byKey;
      const byId = idRows.get(str(dbRow[cfg.idColumn]));
      return byId !== undefined && !str(sheet.rows[byId][idx.get(keyHeader)]) ? byId : undefined;
    }
    const list = gstRows.get(gstKey(dbRow.gstNo));
    if (list && list.length === 1) return list[0];
    return nameRows.get(nameKey(dbRow.name));
  };
  const dbKey = (dbRow) => (keyCol === "companies" ? nameKey(dbRow.name) : str(dbRow[keyCol]));

  // Repeated keys in the database are skipped
  const count = new Map();
  db.rows.forEach((r) => { const k = dbKey(r); if (k) count.set(k, (count.get(k) || 0) + 1); });
  report.repeatedDbKeys = [...count].filter(([, n]) => n > 1).map(([k]) => k);

  const takenIds = new Set(sheet.rows.map((r) => str(r[idAt])).filter(Boolean));
  const newColumns = new Set(addedHeaders);
  const updates = []; // { rowIndex, values }
  const appends = [];
  for (const dbRow of db.rows) {
    const k = dbKey(dbRow);
    if (!k) { report.skippedNoKey++; continue; }
    if (count.get(k) > 1) continue;
    const at = findRow(dbRow);
    if (at !== undefined) {
      const row = [...sheet.rows[at]];
      while (row.length < header.length) row.push("");
      let changed = 0;
      const cells = [];
      for (const [col, h] of colHeader) {
        const c = idx.get(h);
        if (c === idAt || col === "timestamp") continue;
        if (cfg.mode === "columns" && !newColumns.has(h)) continue;
        const v = dbRow[col];
        if (str(row[c]).startsWith("=")) continue;            // keep formulas
        if (!str(v) && str(row[c])) continue;                 // keep filled cell over empty DB value
        if (sameValue(row[c], v)) continue;
        row[c] = str(v); changed++; cells.push({ col: c, value: str(v) });
      }
      if (changed) { updates.push({ rowIndex: at, values: row, cells }); report.updatedRows++; report.updatedCells += changed; }
    } else if (cfg.mode === "full") {
      const row = new Array(header.length).fill("");
      for (const [col, h] of colHeader) row[idx.get(h)] = str(dbRow[col]);
      const own = str(dbRow[cfg.idColumn]);
      row[idAt] = own && !takenIds.has(own) ? (takenIds.add(own), own) : newId(takenIds);
      appends.push(row);
      if (keyCol !== "companies") sheetKey.set(k, -1);
      report.addedRows++;
    }
  }
  return { header, updates, appends, report };
}

/** "A", "B", ... "AA" for a 0-based column number. */
export function colLetter(n) {
  let s = "";
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
