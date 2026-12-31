import { readFileSync } from "node:fs";
import { planTab } from "./sheetSyncCore.js";
const maps = JSON.parse(readFileSync("./sheetHeaderMaps.json","utf8"));
// parse "## Sheet name" CSV export
const text = readFileSync(process.argv[2], "utf8");
const tabs = {}; let cur=null;
for (const block of text.split(/^## Sheet name: /m).slice(1)) { const nl=block.indexOf("\n"); tabs[block.slice(0,nl).trim()] = block.slice(nl+1); }
function csv(s){const rows=[];let row=[],f="",q=false;for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c=='"'){if(s[i+1]=='"'){f+='"';i++}else q=false}else f+=c}else if(c=='"')q=true;else if(c==','){row.push(f);f=""}else if(c=='\n'){row.push(f);rows.push(row);row=[];f=""}else if(c!='\r')f+=c}if(f||row.length){row.push(f);rows.push(row)}return rows.filter(r=>r.some(x=>x!==""))}
const cfgs = {
  "PHP ITEM MASTER": { idHeader: "phpid", idColumn: "phpId", keyColumn: "erpItemCode", headerMap: maps.PHP_ITEM_MASTER_HEADER_MAP, mode: "full" },
  "PLATE ITEM MASTER": { idHeader: "plateid", idColumn: "plateId", keyColumn: "erpItemCode", headerMap: maps.PLATE_ITEM_MASTER_HEADER_MAP, mode: "full" },
  "NPD": { idHeader: "NPD ID", idColumn: "npdId", keyColumn: "erp", headerMap: maps.NPD_SYNC_HEADER_MAP, mode: "columns" },
  "Companies": { idHeader: "Id", idColumn: "id", keyColumn: "companies", headerMap: maps.COMPANY_SYNC_HEADER_MAP, mode: "columns" },
};
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log("FAIL", m); } };
for (const [tab, cfg] of Object.entries(cfgs)) {
  const all = csv(tabs[tab]); const sheet = { header: all[0], rows: all.slice(1) };
  const map = new Map(cfg.headerMap.map(([h,c]) => [h.trim(), c]));
  // "DB" = the sheet rows mapped to DB columns + one extra column + a changed row + a new item
  const dbRows = sheet.rows.map(r => { const o = {}; sheet.header.forEach((h,i)=>{ const c = map.get(h.trim()); if (c && !(c in o)) o[c] = r[i] ?? ""; }); o.newDbColumn = "X"; return o; });
  const columns = [...new Set([...cfg.headerMap.map(x=>x[1]), "newDbColumn", "id", "syncSource"])];
  if (cfg.mode === "full") {
    const withKey = dbRows.filter(r => String(r[cfg.keyColumn]||"").trim());
    const counts = new Map(); withKey.forEach(r=>counts.set(r[cfg.keyColumn].trim(),(counts.get(r[cfg.keyColumn].trim())||0)+1));
    const target = withKey.find(r => counts.get(r[cfg.keyColumn].trim())===1);
    target.itemName = (target.itemName||"") + " CHANGED";
    dbRows.push({ ...target, erpItemCode: "TEST-NEW-1", [cfg.idColumn]: sheet.rows[0][sheet.header.findIndex(h=>h.trim()===cfg.idHeader)], itemName: "NEW TEST ITEM" });
  }
  const plan = planTab(sheet, { columns, rows: dbRows }, cfg);
  const r = plan.report;
  console.log(tab, "| sheet rows", sheet.rows.length, "| updated rows", r.updatedRows, "cells", r.updatedCells, "| added rows", r.addedRows, "| new cols", r.addedHeaders.join(","), "| repeated sheet ERP", r.repeatedSheetKeys.length, "| repeated DB ERP", r.repeatedDbKeys.length, "| no ERP", r.skippedNoKey);
  ok(r.addedHeaders.includes("newDbColumn"), tab+" adds missing column");
  ok(!r.addedHeaders.includes("id") && !r.addedHeaders.includes("syncSource"), tab+" skips technical columns");
  const idAt = plan.header.findIndex(h=>h===cfg.idHeader);
  ok(plan.updates.every(u => u.values[idAt] === String(sheet.rows[u.rowIndex][idAt]||"").trim() || u.values[idAt] === sheet.rows[u.rowIndex][idAt]), tab+" never changes ID");
  if (cfg.mode === "full") {
    ok(r.addedRows === 1, tab+" adds exactly the new item");
    const ids = new Set([...sheet.rows.map(x=>String(x[idAt]||"").trim()).filter(Boolean)]);
    ok(!ids.has(plan.appends[0][idAt]) && plan.appends[0][idAt], tab+" new item gets a new unique ID (DB id already used in sheet)");
    ok(plan.updates.some(u => u.cells.some(c => String(c.value).endsWith(" CHANGED"))), tab+" updates the changed row");
    ok(plan.updates.every(u => u.cells.every(c => plan.header[c.col] === "newDbColumn" || String(c.value).endsWith(" CHANGED"))), tab+" changes nothing else");
  } else {
    ok(r.addedRows === 0, tab+" adds no rows (columns only)");
    ok(plan.updates.every(u => u.cells.every(c => plan.header[c.col] === "newDbColumn")), tab+" only fills the new column");
  }
}
console.log(fail ? `${fail} FAILED` : "ALL PASSED");
