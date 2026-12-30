// Owner, 29-Dec-2026: copy NPD, PHP and Plate items from the ERP database (DB_*) to a second
// database (DB2_*) on the same hosting. Run by a Hostinger cron job, e.g. every 5 minutes:
//   node --env-file=<app .env> scripts/npdallsync.js
// Missing tables / columns are created in DB2 from the ERP's own table definitions.
import mysql from "mysql2/promise";
import { randomUUID } from "node:crypto";

// Owner, 30-Dec-2026: the second database keeps its own ids (already in use there). Rows are
// matched by ERP code; only item details are updated; new items get a new id; nothing is deleted.
const TABLES = ["npd", "php_item_master", "plate_item_master", "companies"];
const KEY = { npd: "erp", php_item_master: "erpItemCode", plate_item_master: "erpItemCode" };
// Companies: matched by GST No when only one company has it, else by Company Name.
const BATCH = 300;
// Owner, 30-Dec-2026: copy item details only — never stock. Any stock-type column is left out,
// so stock kept in the second database is not overwritten.
const STOCK_COL = /stock|opening|closing|balance|qty|quantity|overdue|target/i;

const need = (name) => {
  const value = process.env[name];
  if (!value) { console.error(`[sync-db] ${name} is not set`); process.exit(1); }
  return value;
};

const src = await mysql.createConnection({
  host: process.env.DB_HOST || "127.0.0.1", port: Number(process.env.DB_PORT || 3306),
  user: need("DB_USER"), password: need("DB_PASSWORD"), database: need("DB_NAME"),
  dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
});
const dst = await mysql.createConnection({
  host: process.env.DB2_HOST || "127.0.0.1", port: Number(process.env.DB2_PORT || 3306),
  user: need("DB2_USER"), password: need("DB2_PASSWORD"), database: need("DB2_NAME"),
  dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
});

const q = (name) => "`" + String(name).replace(/`/g, "``") + "`";

// Two cron runs never overlap.
const [[lock]] = await dst.query("SELECT GET_LOCK('lngrp_sync_db', 1) AS ok");
if (!lock?.ok) { console.log("[sync-db] previous run still busy, skipping"); process.exit(0); }

const started = Date.now();
try {
  for (const table of TABLES) {
    // 1. Table / columns in DB2 follow the ERP.
    const [[createRow]] = await src.query(`SHOW CREATE TABLE ${q(table)}`);
    const createSql = createRow["Create Table"];
    await dst.query(createSql.replace(/^CREATE TABLE/i, "CREATE TABLE IF NOT EXISTS"));
    const [srcCols] = await src.query(`SHOW COLUMNS FROM ${q(table)}`);
    const [dstCols] = await dst.query(`SHOW COLUMNS FROM ${q(table)}`);
    const have = new Set(dstCols.map((c) => c.Field));
    for (const col of srcCols) {
      if (have.has(col.Field) || STOCK_COL.test(col.Field)) continue;
      await dst.query(`ALTER TABLE ${q(table)} ADD COLUMN ${q(col.Field)} ${col.Type} NULL`);
    }
    const key = KEY[table];
    const columns = srcCols.map((c) => c.Field).filter((c) => c !== "id" && !STOCK_COL.test(c));
    const skipped = srcCols.map((c) => c.Field).filter((c) => c !== "id" && STOCK_COL.test(c));
    if (skipped.length) console.log(`[sync-db] ${table}: stock columns not copied: ${skipped.join(", ")}`);
    const idCol = dstCols.find((c) => c.Field === "id");
    const autoId = /auto_increment/i.test(String(idCol?.Extra || ""));

    // 2. Source rows by match key (blank or repeated keys are skipped).
    const [rows] = await src.query(`SELECT ${columns.map(q).join(", ")} FROM ${q(table)}`);
    const norm = (v) => String(v ?? "").trim();
    const gst = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase();
    const nm = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();
    const isCo = table === "companies";
    const keyOf = isCo ? (r) => nm(r.name) : (r) => norm(r[key]);
    const count = new Map();
    rows.forEach((r) => { const k = keyOf(r); if (k) count.set(k, (count.get(k) || 0) + 1); });
    const blank = rows.filter((r) => !keyOf(r)).length;
    const dup = [...count].filter(([, n]) => n > 1).map(([k]) => k);
    const good = rows.filter((r) => count.get(keyOf(r)) === 1);

    // 3. Find the DB2 row (its id is kept); update details only, or insert with a new id.
    const [dstRows] = await dst.query(isCo ? `SELECT id, gstNo, name FROM ${q(table)}` : `SELECT id, ${q(key)} AS k FROM ${q(table)}`);
    const findId = (() => {
      if (!isCo) { const m = new Map(); dstRows.forEach((r) => { const k = norm(r.k); if (k && !m.has(k)) m.set(k, r.id); }); return (row) => m.get(norm(row[key])); }
      const byGst = new Map(); const byName = new Map();
      dstRows.forEach((r) => { const g = gst(r.gstNo); if (g) byGst.set(g, [...(byGst.get(g) || []), r.id]); const n = nm(r.name); if (n && !byName.has(n)) byName.set(n, r.id); });
      return (row) => { const l = byGst.get(gst(row.gstNo)); return l && l.length === 1 ? l[0] : byName.get(nm(row.name)); };
    })();
    const upd = isCo ? columns : columns.filter((c) => c !== key);
    let updated = 0, added = 0;
    for (const row of good) {
      const hitId = findId(row);
      if (hitId != null) {
        if (upd.length) await dst.query(`UPDATE ${q(table)} SET ${upd.map((c) => `${q(c)} = ?`).join(", ")} WHERE id = ?`, [...upd.map((c) => row[c]), hitId]);
        updated++;
      } else {
        const cols = autoId ? columns : ["id", ...columns];
        const vals = autoId ? columns.map((c) => row[c]) : [randomUUID(), ...columns.map((c) => row[c])];
        await dst.query(`INSERT INTO ${q(table)} (${cols.map(q).join(", ")}) VALUES (?)`, [vals]);
        added++;
      }
    }
    console.log(`[sync-db] ${table}: ${updated} updated, ${added} added` +
      (blank ? `, ${blank} skipped (no match key)` : "") + (dup.length ? `, skipped repeated keys: ${dup.slice(0, 20).join(", ")}` : ""));

  }
  console.log(`[sync-db] done in ${Math.round((Date.now() - started) / 1000)} s`);
} catch (error) {
  console.error("[sync-db] failed:", error?.message || error);
  process.exitCode = 1;
} finally {
  await dst.query("SELECT RELEASE_LOCK('lngrp_sync_db')").catch(() => {});
  await src.end().catch(() => {});
  await dst.end().catch(() => {});
}
