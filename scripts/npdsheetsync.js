// Owner, 31-Dec-2026: copy PHP / Plate items (and missing columns of NPD and Companies) from the
// Hostinger database into the NPD Google Sheet. Run by a Hostinger cron job, e.g. every 30 minutes:
//   node --env-file=<app .env> scripts/npdsheetsync.js
// Test first without writing anything:
//   DRY_RUN=1 node --env-file=<app .env> scripts/npdsheetsync.js
//
// Settings (in the app's .env on Hostinger — never in code or chat):
//   NPD_SHEET_ID     the NPD Google Sheet id (default: the NPD sheet given by the owner)
//   GOOGLE_SA_FILE   path to the Google service account key (.json); share the Sheet with its client_email as Editor
//   SHEETS_FROM      DB (ERP database, default) or DB2 (second database)
//
// Rules are in scripts/sheetSyncCore.js: matched by ERP, the sheet ID is never changed, new ERP = new row
// with a new unique ID, missing columns are added, formulas and filled cells are never blanked.
import mysql from "mysql2/promise";
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planTab, colLetter } from "./sheetSyncCore.js";

const here = dirname(fileURLToPath(import.meta.url));
const maps = JSON.parse(readFileSync(join(here, "sheetHeaderMaps.json"), "utf8"));
const log = (...a) => console.log("[npd-sheet-sync]", ...a);
const need = (name) => { const v = process.env[name]; if (!v) { console.error(`[npd-sheet-sync] ${name} is not set`); process.exit(1); } return v; };

const SHEET_ID = process.env.NPD_SHEET_ID || "11t8tbmpCv_YsWKKQ1iedj2XBpJJUdpeLY5_-lce3g0I";
const DRY = /^(1|yes|true)$/i.test(String(process.env.DRY_RUN || ""));
const P = String(process.env.SHEETS_FROM || "DB").toUpperCase() === "DB2" ? "DB2" : "DB";

const TABS = [
  { tab: "PHP ITEM MASTER", table: "php_item_master", idHeader: "phpid", idColumn: "phpId", keyColumn: "erpItemCode", headerMap: maps.PHP_ITEM_MASTER_HEADER_MAP, mode: "full" },
  { tab: "PLATE ITEM MASTER", table: "plate_item_master", idHeader: "plateid", idColumn: "plateId", keyColumn: "erpItemCode", headerMap: maps.PLATE_ITEM_MASTER_HEADER_MAP, mode: "full" },
  { tab: "NPD", table: "npd", idHeader: "NPD ID", idColumn: "npdId", keyColumn: "erp", headerMap: maps.NPD_SYNC_HEADER_MAP, mode: "columns" },
  { tab: "Companies", table: "companies", idHeader: "Id", idColumn: "id", keyColumn: "companies", headerMap: maps.COMPANY_SYNC_HEADER_MAP, mode: "columns" },
];

// --- Google sign-in with the service account (no extra packages) ---
const sa = JSON.parse(readFileSync(need("GOOGLE_SA_FILE"), "utf8"));
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google sign-in failed: ${j.error_description || j.error || r.status}`);
  return j.access_token;
}
const token = await accessToken();
const api = async (path, method = "GET", body) => {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Sheets ${method} ${path.split("?")[0]}: ${j?.error?.message || r.status}`);
  return j;
};
const A1 = (tab, range) => encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${range}`);

const db = await mysql.createConnection({
  host: process.env[`${P}_HOST`] || "127.0.0.1", port: Number(process.env[`${P}_PORT`] || 3306),
  user: need(`${P}_USER`), password: need(`${P}_PASSWORD`), database: need(`${P}_NAME`),
  dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
});

try {
  const meta = await api("?fields=sheets.properties(sheetId,title,gridProperties)");
  const props = new Map((meta.sheets || []).map((s) => [s.properties.title, s.properties]));
  log(DRY ? "DRY RUN — nothing is written" : "writing to the sheet", `| from ${P}`);
  for (const cfg of TABS) {
    const p = props.get(cfg.tab);
    if (!p) { log(`${cfg.tab}: tab not found, skipped`); continue; }
    const got = await api(`/values/${A1(cfg.tab, "A1:ZZ")}?valueRenderOption=FORMULA`);
    const values = got.values || [];
    const sheet = { header: values[0] || [], rows: values.slice(1) };
    const [rows, fields] = await db.query(`SELECT * FROM \`${cfg.table}\``);
    const plan = planTab(sheet, { columns: fields.map((f) => f.name), rows }, cfg);
    const r = plan.report;
    log(`${cfg.tab}: ${r.updatedRows} rows to update (${r.updatedCells} cells), ${r.addedRows} new rows, ${r.addedHeaders.length} new columns${r.addedHeaders.length ? ` [${r.addedHeaders.join(", ")}]` : ""}` +
      (r.skippedNoKey ? `, ${r.skippedNoKey} DB rows without ERP skipped` : "") +
      (r.repeatedDbKeys.length ? `, repeated ERP in DB skipped: ${r.repeatedDbKeys.slice(0, 15).join(", ")}` : "") +
      (r.repeatedSheetKeys.length ? `, repeated ERP in sheet (first row updated): ${r.repeatedSheetKeys.slice(0, 15).join(", ")}` : ""));
    if (DRY) continue;

    const width = plan.header.length;
    const lastCol = colLetter(width - 1);
    const rowsNeeded = values.length + plan.appends.length + 5;
    if ((p.gridProperties?.columnCount || 0) < width || (p.gridProperties?.rowCount || 0) < rowsNeeded) {
      await api(":batchUpdate", "POST", { requests: [{ updateSheetProperties: { properties: { sheetId: p.sheetId, gridProperties: { columnCount: Math.max(p.gridProperties?.columnCount || 0, width), rowCount: Math.max(p.gridProperties?.rowCount || 0, rowsNeeded) } }, fields: "gridProperties(rowCount,columnCount)" } }] });
    }
    if (r.addedHeaders.length) await api(`/values/${A1(cfg.tab, `A1:${lastCol}1`)}?valueInputOption=RAW`, "PUT", { values: [plan.header] });
    // Only the changed cells are written (other cells, formulas and formats stay as they are).
    const cellData = plan.updates.flatMap((u) => u.cells.map((c) => ({ range: `'${cfg.tab.replace(/'/g, "''")}'!${colLetter(c.col)}${u.rowIndex + 2}`, values: [[c.value]] })));
    for (let i = 0; i < cellData.length; i += 1000) {
      await api("/values:batchUpdate", "POST", { valueInputOption: "USER_ENTERED", data: cellData.slice(i, i + 1000) });
    }
    if (plan.appends.length) {
      const start = values.length + 1;
      await api(`/values/${A1(cfg.tab, `A${start}:${lastCol}${start + plan.appends.length - 1}`)}?valueInputOption=USER_ENTERED`, "PUT", { values: plan.appends });
    }
    log(`${cfg.tab}: written`);
  }
} catch (error) {
  console.error("[npd-sheet-sync] failed:", error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
