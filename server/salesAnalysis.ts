import type { Express, RequestHandler } from "express";
import type mysql from "mysql2/promise";

// Sales Analysis (owner, 17-Dec-2026): table `salesanalysis` = the item lines of the
// four Tally registers (Google Sheets 9001-9004), sales and credit notes together.
// A Google Apps Script (kept in Google) reads the sheets and sends one firm at a time. Each upload
// replaces that firm's rows for the financial years it carries, in one transaction.
// CGST..voucherTotal are whole-voucher figures and sit on the voucher's first line only,
// as in the sheets, so a plain SUM is right.

type Deps = { getPool: () => Promise<mysql.Pool | null>; tallySyncSecretGuard: RequestHandler };

export const SALES_ANALYSIS_FIRMS = ["Unit-I", "Unit-II", "LNKI", "LNPI"];
const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const TEXT: Record<string, number> = {
  voucherNo: 100, voucherType: 100, reference: 191, originalInvoiceNo: 100, party: 255, gstin: 20, placeOfSupply: 100,
  itemName: 500, stockGroup: 191, hsn: 20, unit: 30, salesLedger: 191,
};
const LONG_TEXT = ["bundleBreakup", "narration"];
const NUMBERS = ["actualQty", "billedQty", "rate", "discountPercent", "itemValue", "cgst", "sgst", "igst", "tcs", "roundOff", "otherCharges", "voucherTotal"];
const COLUMNS = ["id", "firm", "entryType", "voucherDate", "originalInvoiceDate", "lineNo", ...Object.keys(TEXT), ...LONG_TEXT, ...NUMBERS, "month", "financialYear", "syncedAt"];

const s = (value: unknown) => String(value ?? "").trim();
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function financialYearOf(date: string) {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${start + 1}`;
}

/** Checks one firm's upload and returns the rows to save; throws a readable message when anything is off. */
export function prepareSalesAnalysisRows(body: any, syncedAt: string) {
  const firm = s(body?.firm);
  if (!SALES_ANALYSIS_FIRMS.includes(firm)) throw new Error(`firm must be one of ${SALES_ANALYSIS_FIRMS.join(", ")}.`);
  const lines = Array.isArray(body?.lines) ? body.lines : [];
  const lineNos = new Map<string, number>();
  const sums: Record<string, { lines: number; itemValue: number; voucherTotal: number }> = {
    Sale: { lines: 0, itemValue: 0, voucherTotal: 0 },
    "Credit Note": { lines: 0, itemValue: 0, voucherTotal: 0 },
  };
  const rows = lines.map((line: any, index: number) => {
    const at = `Line ${index + 1} (${s(line?.voucherNo) || "no voucher no"})`;
    const entryType = s(line?.entryType);
    if (!sums[entryType]) throw new Error(`${at}: entryType must be Sale or Credit Note.`);
    const voucherDate = s(line.voucherDate);
    if (!isDate(voucherDate)) throw new Error(`${at}: date is not valid.`);
    const originalInvoiceDate = s(line.originalInvoiceDate);
    if (originalInvoiceDate && !isDate(originalInvoiceDate)) throw new Error(`${at}: original invoice date is not valid.`);
    const voucherNo = s(line.voucherNo);
    if (!voucherNo) throw new Error(`${at}: voucher no is blank.`);
    const financialYear = financialYearOf(voucherDate);
    const voucherKey = `${firm}|${entryType === "Sale" ? "S" : "CN"}|${financialYear}|${voucherNo}`;
    const lineNo = (lineNos.get(voucherKey) || 0) + 1;
    lineNos.set(voucherKey, lineNo);
    const numbers = NUMBERS.map((key) => {
      const value = Number(line[key] ?? 0);
      if (!Number.isFinite(value)) throw new Error(`${at}: ${key} is not a number.`);
      return value;
    });
    sums[entryType].lines += 1;
    sums[entryType].itemValue += Number(line.itemValue ?? 0);
    sums[entryType].voucherTotal += Number(line.voucherTotal ?? 0);
    return [
      `${voucherKey}|${lineNo}`, firm, entryType, voucherDate, originalInvoiceDate || null, lineNo,
      ...Object.entries(TEXT).map(([key, max]) => s(line[key]).slice(0, max) || null),
      ...LONG_TEXT.map((key) => s(line[key]) || null),
      ...numbers,
      MONTHS[Number(voucherDate.slice(5, 7)) - 1], financialYear, syncedAt,
    ];
  });
  if (!sums.Sale.lines) throw new Error("No sales lines received; nothing was changed.");
  for (const [type, sum] of Object.entries(sums)) {
    const sent = body?.totals?.[type];
    if (!sent || Number(sent.lines) !== sum.lines || !(Math.abs(Number(sent.itemValue) - sum.itemValue) <= 0.5) || !(Math.abs(Number(sent.voucherTotal) - sum.voucherTotal) <= 0.5)) {
      throw new Error(`${type}: lines do not match the sheet's TOTAL row; nothing was changed.`);
    }
  }
  const years = Array.from(new Set(rows.map((row: any[]) => String(row[COLUMNS.indexOf("financialYear")])))) as string[];
  return { firm, rows, years, sums };
}

let tableReady: Promise<void> | null = null;
export function ensureSalesAnalysisTable(db: mysql.Pool) {
  if (!tableReady) {
    tableReady = db.query(`
      CREATE TABLE IF NOT EXISTS \`salesanalysis\` (
        \`id\` VARCHAR(191) PRIMARY KEY,
        \`firm\` VARCHAR(20) NOT NULL,
        \`entryType\` VARCHAR(20) NOT NULL,
        \`voucherDate\` DATE NOT NULL,
        \`originalInvoiceDate\` DATE NULL,
        \`lineNo\` INT NOT NULL,
        ${Object.entries(TEXT).map(([key, max]) => `\`${key}\` VARCHAR(${max}) NULL`).join(",\n        ")},
        ${LONG_TEXT.map((key) => `\`${key}\` TEXT NULL`).join(",\n        ")},
        ${NUMBERS.map((key) => `\`${key}\` DECIMAL(18,${["actualQty", "billedQty", "rate", "discountPercent"].includes(key) ? 4 : 2}) NOT NULL DEFAULT 0`).join(",\n        ")},
        \`month\` VARCHAR(12) NOT NULL,
        \`financialYear\` VARCHAR(9) NOT NULL,
        \`syncedAt\` VARCHAR(40) NOT NULL,
        INDEX \`idx_salesanalysis_firm_year\` (\`firm\`, \`financialYear\`, \`entryType\`),
        INDEX \`idx_salesanalysis_date\` (\`voucherDate\`)
      ) DEFAULT CHARSET=utf8mb4
    `).then(() => undefined).catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
}

export function registerSalesAnalysis(app: Express, deps: Deps) {
  app.post("/api/tally-sync/sales-analysis", deps.tallySyncSecretGuard, async (req, res) => {
    let prepared: ReturnType<typeof prepareSalesAnalysisRows>;
    try {
      prepared = prepareSalesAnalysisRows(req.body, new Date().toISOString());
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    try {
      const db = await deps.getPool();
      if (!db) return res.status(500).json({ error: "DB connection not available" });
      await ensureSalesAnalysisTable(db);
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query("DELETE FROM `salesanalysis` WHERE `firm` = ? AND `financialYear` IN (?)", [prepared.firm, prepared.years]);
        const insert = `INSERT INTO \`salesanalysis\` (${COLUMNS.map((column) => `\`${column}\``).join(", ")}) VALUES ?`;
        for (let i = 0; i < prepared.rows.length; i += 500) await conn.query(insert, [prepared.rows.slice(i, i + 500)]);
        await conn.commit();
      } catch (error) {
        await conn.rollback().catch(() => undefined);
        throw error;
      } finally {
        conn.release();
      }
      return res.json({ ok: true, firm: prepared.firm, years: prepared.years, sales: prepared.sums.Sale.lines, creditNotes: prepared.sums["Credit Note"].lines });
    } catch (error) {
      return res.status(500).json({ error: (error as Error).message });
    }
  });
}
