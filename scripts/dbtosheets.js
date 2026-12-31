// Owner, 31-Dec-2026: copy tables from a database to a Google Sheet (one tab per table), run by a
// Hostinger cron job like npdallsync, e.g. every 30 minutes:
//   node --env-file=<app .env> scripts/dbtosheets.js
//
// Settings (in the app's .env on Hostinger — never in code or chat):
//   SHEETS_ID          the Google Sheet id (the long part of its link between /d/ and /edit)
//   GOOGLE_SA_FILE     path to the Google service account key file (.json) on the server
//                      (share the Sheet with that account's client_email as Editor)
//   SHEETS_FROM        DB2 (second database, default) or DB (ERP database) — uses DB2_* / DB_* settings
//   SHEETS_TABLES      optional, comma separated; default npd,php_item_master,plate_item_master,companies
//
// One-way: each run clears the tab and writes the table again (edits in the Sheet are overwritten).
import mysql from "mysql2/promise";
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const log = (...a) => console.log("[db-to-sheets]", ...a);
const need = (name) => {
  const v = process.env[name];
  if (!v) { console.error(`[db-to-sheets] ${name} is not set`); process.exit(1); }
  return v;
};

const SHEET_ID = need("SHEETS_ID");
const sa = JSON.parse(readFileSync(need("GOOGLE_SA_FILE"), "utf8"));
const P = String(process.env.SHEETS_FROM || "DB2").toUpperCase() === "DB" ? "DB" : "DB2";
const TABLES = String(process.env.SHEETS_TABLES || "npd,php_item_master,plate_item_master,companies").split(",").map((t) => t.trim()).filter(Boolean);
const CELL_MAX = 45000; // Google allows 50,000 characters per cell
const CHUNK = 5000;     // rows per write

// --- Google access token from the service account (no extra packages) ---
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google sign-in failed: ${j.error_description || j.error || r.status}`);
  return j.access_token;
}

const token = await accessToken();
const api = async (path, method = "GET", body) => {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Sheets ${method} ${path.split("?")[0]}: ${j?.error?.message || r.status}`);
  return j;
};

const db = await mysql.createConnection({
  host: process.env[`${P}_HOST`] || "127.0.0.1", port: Number(process.env[`${P}_PORT`] || 3306),
  user: need(`${P}_USER`), password: need(`${P}_PASSWORD`), database: need(`${P}_NAME`),
  dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
});

try {
  const meta = await api("?fields=sheets.properties(sheetId,title,gridProperties)");
  const tabs = new Map((meta.sheets || []).map((s) => [s.properties.title, s.properties]));
  for (const table of TABLES) {
    const started = Date.now();
    const [rows, fields] = await db.query(`SELECT * FROM \`${table.replace(/`/g, "")}\``);
    const cols = fields.map((f) => f.name);
    const cell = (v) => {
      if (v === null || v === undefined) return "";
      const s = typeof v === "object" ? JSON.stringify(v) : String(v);
      return s.length > CELL_MAX ? s.slice(0, CELL_MAX) : s;
    };
    const values = [cols, ...rows.map((r) => cols.map((c) => cell(r[c])))];
    // Tab: create if missing; make it big enough.
    const need = { rowCount: values.length + 10, columnCount: Math.max(cols.length, 1) };
    if (!tabs.has(table)) {
      await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: table, gridProperties: need } } }] });
    } else {
      const g = tabs.get(table).gridProperties || {};
      if ((g.rowCount || 0) < need.rowCount || (g.columnCount || 0) < need.columnCount) {
        await api(":batchUpdate", "POST", { requests: [{ updateSheetProperties: { properties: { sheetId: tabs.get(table).sheetId, gridProperties: { rowCount: Math.max(g.rowCount || 0, need.rowCount), columnCount: Math.max(g.columnCount || 0, need.columnCount) } }, fields: "gridProperties(rowCount,columnCount)" } }] });
      }
    }
    await api(`/values/${encodeURIComponent(`'${table}'`)}:clear`, "POST", {});
    for (let i = 0; i < values.length; i += CHUNK) {
      await api(`/values/${encodeURIComponent(`'${table}'!A${i + 1}`)}?valueInputOption=RAW`, "PUT", { values: values.slice(i, i + CHUNK) });
    }
    log(`${table}: ${rows.length} rows, ${cols.length} columns written in ${Math.round((Date.now() - started) / 1000)} s`);
  }
} catch (error) {
  console.error("[db-to-sheets] failed:", error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
