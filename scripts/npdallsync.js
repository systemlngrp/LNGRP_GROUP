// Owner, 29-Dec-2026: copy NPD, PHP and Plate items from the ERP database (DB_*) to a second
// database (DB2_*) on the same hosting. Run by a Hostinger cron job, e.g. every 5 minutes:
//   node --env-file=<app .env> scripts/sync-db.js
// One-way mirror: rows are added/updated in DB2, and rows removed from the ERP are removed from DB2.
// Missing tables / columns are created in DB2 from the ERP's own table definitions.
import mysql from "mysql2/promise";

const TABLES = ["npd", "php_item_master", "plate_item_master"];
const BATCH = 300;
// Owner, 30-Dec-2026: copy item details only — never stock. Any stock-type column is left out,
// so stock kept in the second database is not overwritten.
const STOCK_COL = /stock|opening|closing|balance|qty|quantity/i;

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
    const columns = srcCols.map((c) => c.Field).filter((c) => c === "id" || !STOCK_COL.test(c));
    const skipped = srcCols.map((c) => c.Field).filter((c) => c !== "id" && STOCK_COL.test(c));
    if (skipped.length) console.log(`[sync-db] ${table}: stock columns not copied: ${skipped.join(", ")}`);

    // 2. Upsert every row (these tables are small: a few thousand rows).
    const [rows] = await src.query(`SELECT * FROM ${q(table)}`);
    const colSql = columns.map(q).join(", ");
    const updateSql = columns.filter((c) => c !== "id").map((c) => `${q(c)} = VALUES(${q(c)})`).join(", ");
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const values = chunk.map((row) => columns.map((c) => row[c]));
      await dst.query(`INSERT INTO ${q(table)} (${colSql}) VALUES ? ON DUPLICATE KEY UPDATE ${updateSql}`, [values]);
    }

    // 3. Remove rows that no longer exist in the ERP.
    const srcIds = new Set(rows.map((r) => String(r.id)));
    const [dstIds] = await dst.query(`SELECT id FROM ${q(table)}`);
    const gone = dstIds.map((r) => String(r.id)).filter((id) => !srcIds.has(id));
    for (let i = 0; i < gone.length; i += BATCH) {
      await dst.query(`DELETE FROM ${q(table)} WHERE id IN (?)`, [gone.slice(i, i + BATCH)]);
    }
    console.log(`[sync-db] ${table}: ${rows.length} rows copied, ${gone.length} removed`);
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
