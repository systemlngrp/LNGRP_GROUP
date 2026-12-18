import { prepareOpenings, saveOpenings } from "./salesOpenings.js";
import { ensureReceiptTable, prepareReceiptRegister, prepareReceipts, RECEIPT_COLUMNS } from "./salesReceipts.js";
/** Sales Analysis data (owner, 18-Dec-2026): every active Admin, or anyone with at least one Sales Analysis page ticked in
 *  Users (same rule as the menu, src/auth/AuthContext.tsx). The ticks choose the pages; the data behind them is shared. */
const salesTicks = (user) => { let list = user?.menuAccess; if (typeof list === "string") {
    try {
        list = JSON.parse(list);
    }
    catch {
        list = list.split(",");
    }
} return (Array.isArray(list) ? list : []).map(s); };
export const canView = (user) => user?.status === "Active" && (user?.role === "Admin" || salesTicks(user).some((key) => key === "/sales-analysis" || key.startsWith("/sales-analysis/")));
/** Uploading the registers stays with the System Admin login (the Apps Script signs in with it). */
const canUpload = (user) => user?.status === "Active" && user?.role === "Admin" && [user?.userId, user?.email].some((value) => s(value).toLowerCase() === "system.lngrp.in");
export const SALES_ANALYSIS_FIRMS = ["Unit-I", "Unit-II", "LNKI", "LNPI"];
const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const TEXT = {
    voucherNo: 100, voucherType: 100, reference: 191, originalInvoiceNo: 100, party: 255, gstin: 20, placeOfSupply: 100,
    itemName: 500, stockGroup: 191, hsn: 20, unit: 30, salesLedger: 191,
};
const LONG_TEXT = ["bundleBreakup", "narration"];
const NUMBERS = ["actualQty", "billedQty", "rate", "discountPercent", "itemValue", "cgst", "sgst", "igst", "tcs", "roundOff", "otherCharges", "voucherTotal"];
const COLUMNS = ["id", "firm", "entryType", "voucherDate", "originalInvoiceDate", "lineNo", ...Object.keys(TEXT), ...LONG_TEXT, ...NUMBERS, "month", "financialYear", "syncedAt"];
const s = (value) => String(value ?? "").trim();
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function financialYearOf(date) {
    const year = Number(date.slice(0, 4));
    const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
    return `${start}-${start + 1}`;
}
/** Checks one firm's upload and returns the rows to save; throws a readable message when anything is off. */
export function prepareSalesAnalysisRows(body, syncedAt) {
    const firm = s(body?.firm);
    if (!SALES_ANALYSIS_FIRMS.includes(firm))
        throw new Error(`firm must be one of ${SALES_ANALYSIS_FIRMS.join(", ")}.`);
    const lines = Array.isArray(body?.lines) ? body.lines : [];
    const lineNos = new Map();
    // Blank voucher no (owner, 18-Dec-2026): the line is loaded, not refused. Its voucher is named "(blank)", "(blank 2)"…
    // per firm, type and year, so its lines stay together; a new one starts at a line carrying the voucher total, or
    // when the date or party changes. The sheet keeps them blank.
    const blanks = new Map();
    let lastBlank = null;
    const sums = {
        Sale: { lines: 0, itemValue: 0, voucherTotal: 0 },
        "Credit Note": { lines: 0, itemValue: 0, voucherTotal: 0 },
    };
    const rows = lines.map((line, index) => {
        const at = `Line ${index + 1} (${s(line?.voucherNo) || "no voucher no"})`;
        const entryType = s(line?.entryType);
        if (!sums[entryType])
            throw new Error(`${at}: entryType must be Sale or Credit Note.`);
        const voucherDate = s(line.voucherDate);
        if (!isDate(voucherDate))
            throw new Error(`${at}: date is not valid.`);
        const originalInvoiceDate = s(line.originalInvoiceDate);
        if (originalInvoiceDate && !isDate(originalInvoiceDate))
            throw new Error(`${at}: original invoice date is not valid.`);
        const financialYear = financialYearOf(voucherDate);
        let voucherNo = s(line.voucherNo);
        if (!voucherNo) {
            const scope = `${entryType}|${financialYear}`;
            const party = s(line.party);
            const continues = lastBlank && lastBlank.scope === scope && lastBlank.date === voucherDate && lastBlank.party === party && !Number(line.voucherTotal || 0);
            if (continues)
                voucherNo = lastBlank.name;
            else {
                const count = (blanks.get(scope) || 0) + 1;
                blanks.set(scope, count);
                voucherNo = count === 1 ? "(blank)" : `(blank ${count})`;
                lastBlank = { scope, date: voucherDate, party, name: voucherNo };
            }
        }
        else
            lastBlank = null;
        const voucherKey = `${firm}|${entryType === "Sale" ? "S" : "CN"}|${financialYear}|${voucherNo}`;
        const lineNo = (lineNos.get(voucherKey) || 0) + 1;
        lineNos.set(voucherKey, lineNo);
        const numbers = NUMBERS.map((key) => {
            const value = Number(line[key] ?? 0);
            if (!Number.isFinite(value))
                throw new Error(`${at}: ${key} is not a number.`);
            return value;
        });
        sums[entryType].lines += 1;
        sums[entryType].itemValue += Number(line.itemValue ?? 0);
        sums[entryType].voucherTotal += Number(line.voucherTotal ?? 0);
        return [
            `${voucherKey}|${lineNo}`, firm, entryType, voucherDate, originalInvoiceDate || null, lineNo,
            ...Object.entries(TEXT).map(([key, max]) => (key === "voucherNo" ? voucherNo : s(line[key])).slice(0, max) || null),
            ...LONG_TEXT.map((key) => s(line[key]) || null),
            ...numbers,
            MONTHS[Number(voucherDate.slice(5, 7)) - 1], financialYear, syncedAt,
        ];
    });
    if (!sums.Sale.lines)
        throw new Error("No sales lines received; nothing was changed.");
    for (const [type, sum] of Object.entries(sums)) {
        const sent = body?.totals?.[type];
        if (!sent || Number(sent.lines) !== sum.lines || !(Math.abs(Number(sent.itemValue) - sum.itemValue) <= 0.5) || !(Math.abs(Number(sent.voucherTotal) - sum.voucherTotal) <= 0.5)) {
            throw new Error(`${type}: lines do not match the sheet's TOTAL row; nothing was changed.`);
        }
    }
    const years = Array.from(new Set(rows.map((row) => String(row[COLUMNS.indexOf("financialYear")]))));
    return { firm, rows, years, sums };
}
let tableReady = null;
export function ensureSalesAnalysisTable(db) {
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
    `).then(() => db.query(
        // 17-Dec-2026: three 1-April LNPI invoices were once synced a day early, into the year before. The right
        // copies (1-Apr-2026) exist; an upload replaces only its own year, so the wrong ones are removed here.
        "DELETE FROM `salesanalysis` WHERE firm = 'LNPI' AND financialYear = '2025-2026' AND voucherDate = '2026-03-31' AND voucherNo IN ('LNIP/26-27/00001', 'LNIP/26-27/00002', 'LNIP/26-27/00003')")).then(() => undefined).catch((error) => {
            tableReady = null;
            throw error;
        });
    }
    return tableReady;
}
// The group's own firms as they are named in the registers' Party column.
const OWN_FIRMS = "(party LIKE 'LAXMI NARAYAN CORRUGATED BOARDS%' OR party LIKE 'LAXMI NARAYAN KRAFT INDUSTRIES%' OR party LIKE 'LAXMI NARAYAN PACKAGING INDUSTRIES%')";
const VOUCHER = "firm, entryType, financialYear, voucherNo";
const DATES = "DATE_FORMAT(voucherDate, '%Y-%m-%d') AS voucherDate, DATE_FORMAT(originalInvoiceDate, '%Y-%m-%d') AS originalInvoiceDate";
/** Sort columns of the page; one row = one voucher. */
const SORTS = {
    date: "vDate {d}", firm: "firm {d}", voucherNo: "LENGTH(voucherNo) {d}, voucherNo {d}", party: "vParty {d}",
    itemValue: "vValue {d}", gst: "vGst {d}", total: "vTotal {d}", originalNo: "vOriginalNo {d}", originalDate: "vOriginalDate {d}",
};
// Long repeated query values can arrive as an object instead of an array.
const list = (value) => (Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : value === undefined ? [] : [value]).map(s).filter(Boolean);
/**
 * Filters of the page. Firm, date, party, state, own firm and search pick whole vouchers. Item and
 * Stock Group pick single lines (byLine): item value is then exact, but GST and voucher total are
 * known only for the whole voucher, so the page does not add them up.
 */
export function salesAnalysisWhere(query) {
    const where = ["1 = 1"];
    const args = [];
    const pick = (column, values) => { if (values.length) {
        where.push(`${column} IN (?)`);
        args.push(values);
    } };
    pick("firm", list(query.firm));
    if (isDate(s(query.from))) {
        where.push("voucherDate >= ?");
        args.push(s(query.from));
    }
    if (isDate(s(query.to))) {
        where.push("voucherDate <= ?");
        args.push(s(query.to));
    }
    pick("party", list(query.party));
    pick("placeOfSupply", list(query.state));
    if (s(query.own) === "outside")
        where.push(`(party IS NULL OR NOT ${OWN_FIRMS})`);
    if (s(query.own) === "own")
        where.push(OWN_FIRMS);
    const words = s(query.search).split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.length) {
        const hit = words.map(() => "CONCAT_WS(' ', voucherNo, party, itemName, gstin, hsn, originalInvoiceNo, narration) LIKE ?").join(" AND ");
        where.push(`(${VOUCHER}) IN (SELECT ${VOUCHER} FROM \`salesanalysis\` WHERE ${hit})`);
        args.push(...words.map((word) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
    }
    const items = list(query.item);
    const groups = list(query.group);
    pick("itemName", items);
    pick("stockGroup", groups);
    return { sql: where.join(" AND "), args, byLine: items.length > 0 || groups.length > 0 };
}
let syncTableReady = null;
/** Last hourly check of each firm, also when nothing had changed. */
function ensureSyncTable(db) {
    if (!syncTableReady) {
        syncTableReady = db.query(`
      CREATE TABLE IF NOT EXISTS \`salesanalysis_sync\` (
        \`firm\` VARCHAR(20) PRIMARY KEY,
        \`checkedAt\` VARCHAR(40) NOT NULL,
        \`ok\` TINYINT NOT NULL,
        \`message\` VARCHAR(1000) NULL,
        \`tallySync\` VARCHAR(40) NULL
      ) DEFAULT CHARSET=utf8mb4
    `).then(() => undefined).catch((error) => {
            syncTableReady = null;
            throw error;
        });
    }
    return syncTableReady;
}
export function registerSalesAnalysis(app, deps) {
    const page = (run) => async (req, res) => {
        try {
            // The register itself (every voucher of every party) is for Admins only (owner, 18-Dec-2026).
            const user = await deps.getRequestUser(req);
            if (!canView(user) || user?.role !== "Admin")
                return res.status(403).json({ error: "Not allowed." });
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureSalesAnalysisTable(db);
            return res.json(await run(db, req));
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    };
    // Filter lists and the last sync of each firm.
    app.get("/api/sales-analysis/options", deps.requireAuth, page(async (db) => {
        await ensureSyncTable(db);
        const distinct = async (column) => (await db.query(`SELECT DISTINCT ${column} AS v FROM \`salesanalysis\` WHERE ${column} IS NOT NULL ORDER BY v`))[0].map((row) => row.v);
        const [updated] = await db.query("SELECT firm, MAX(syncedAt) AS syncedAt FROM `salesanalysis` GROUP BY firm");
        const [checks] = await db.query("SELECT firm, checkedAt, ok, message, tallySync FROM `salesanalysis_sync`");
        return { parties: await distinct("party"), items: await distinct("itemName"), groups: await distinct("stockGroup"), states: await distinct("placeOfSupply"), updated, checks };
    }));
    // Full voucher for the popup.
    app.get("/api/sales-analysis/voucher", deps.requireAuth, page(async (db, req) => {
        const [rows] = await db.query(`SELECT *, ${DATES} FROM \`salesanalysis\` WHERE firm = ? AND entryType = ? AND financialYear = ? AND voucherNo = ? ORDER BY lineNo`, [s(req.query.firm), s(req.query.type), s(req.query.year), s(req.query.no)]);
        return { rows };
    }));
    // One tab (Sale / Credit Note), a page of vouchers with their lines, and the totals of both types for the same filters.
    app.get("/api/sales-analysis", deps.requireAuth, page(async (db, req) => {
        const entryType = s(req.query.type) === "Credit Note" ? "Credit Note" : "Sale";
        const { sql, args, byLine } = salesAnalysisWhere(req.query);
        const dir = s(req.query.sortDir) === "asc" ? "ASC" : "DESC";
        const sort = SORTS[s(req.query.sortKey)];
        const order = `${sort ? `${sort.replaceAll("{d}", dir)}, ` : ""}vDate DESC, firm, LENGTH(voucherNo) DESC, voucherNo DESC`;
        const grouped = `SELECT ${VOUCHER}, MAX(voucherDate) AS vDate, MAX(party) AS vParty, SUM(itemValue) AS vValue, SUM(cgst + sgst + igst) AS vGst, SUM(voucherTotal) AS vTotal,
      MAX(originalInvoiceNo) AS vOriginalNo, MAX(originalInvoiceDate) AS vOriginalDate FROM \`salesanalysis\` WHERE entryType = ? AND ${sql} GROUP BY ${VOUCHER} ORDER BY ${order}`;
        const all = s(req.query.all) === "1";
        if (all) {
            const [rows] = await db.query(`SELECT *, ${DATES} FROM \`salesanalysis\` WHERE entryType = ? AND ${sql} ORDER BY voucherDate, firm, LENGTH(voucherNo), voucherNo, lineNo`, [entryType, ...args]);
            return { rows, byLine };
        }
        const pageSize = Math.min(250, Math.max(1, Number(req.query.pageSize) || 50));
        const pageNo = Math.max(1, Number(req.query.page) || 1);
        const [vouchers] = await db.query(`${grouped} LIMIT ? OFFSET ?`, [entryType, ...args, pageSize, (pageNo - 1) * pageSize]);
        const keys = vouchers.map((row) => [row.firm, row.entryType, row.financialYear, row.voucherNo]);
        const keyOf = (row) => [row.firm, row.entryType, row.financialYear, row.voucherNo].join("|");
        const byKey = new Map(keys.map((key) => [key.join("|"), null]));
        if (keys.length) {
            const [whole] = await db.query(`SELECT ${VOUCHER}, COUNT(*) AS allLines, SUM(cgst) AS cgst, SUM(sgst) AS sgst, SUM(igst) AS igst, SUM(tcs) AS tcs, SUM(roundOff) AS roundOff, SUM(otherCharges) AS otherCharges, SUM(voucherTotal) AS total
         FROM \`salesanalysis\` WHERE (${VOUCHER}) IN (?) GROUP BY ${VOUCHER}`, [keys]);
            for (const row of whole)
                byKey.set(keyOf(row), { ...row, lines: [] });
            const [lines] = await db.query(`SELECT id, ${VOUCHER}, ${DATES}, originalInvoiceNo, party, itemName, billedQty, unit, rate, itemValue FROM \`salesanalysis\` WHERE (${VOUCHER}) IN (?) AND ${sql} ORDER BY lineNo`, [keys, ...args]);
            for (const line of lines) {
                const voucher = byKey.get(keyOf(line));
                if (!voucher)
                    continue;
                if (!voucher.lines.length)
                    Object.assign(voucher, { voucherDate: line.voucherDate, party: line.party, originalInvoiceNo: line.originalInvoiceNo, originalInvoiceDate: line.originalInvoiceDate });
                voucher.lines.push({ id: line.id, itemName: line.itemName, billedQty: line.billedQty, unit: line.unit, rate: line.rate, itemValue: line.itemValue });
            }
        }
        const [totals] = await db.query(`SELECT entryType, COUNT(*) AS \`lines\`, COUNT(DISTINCT firm, financialYear, voucherNo) AS vouchers, SUM(itemValue) AS itemValue, SUM(cgst + sgst + igst) AS gst, SUM(tcs + roundOff + otherCharges) AS other, SUM(voucherTotal) AS total
       FROM \`salesanalysis\` WHERE ${sql} GROUP BY entryType`, args);
        return { vouchers: Array.from(byKey.values()).filter((voucher) => voucher?.lines.length), totals, byLine };
    }));
    // Google Apps Script upload: signed in as the System Admin login (Project Settings of the script), or the Tally sync secret.
    const uploadGuard = (req, res, next) => {
        if (req.header("x-tally-sync-secret"))
            return deps.tallySyncSecretGuard(req, res, next);
        return deps.requireAuth(req, res, () => {
            deps.getRequestUser(req)
                .then((user) => (canUpload(user) ? next() : res.status(403).json({ error: "This login is not allowed to update Sales Analysis." })))
                .catch((error) => res.status(500).json({ error: error.message }));
        });
    };
    // Result of every run, also when no firm had a change: shows on the page that the hourly sync is alive.
    app.post("/api/tally-sync/sales-analysis/status", uploadGuard, async (req, res) => {
        try {
            const rows = (Array.isArray(req.body?.firms) ? req.body.firms : [])
                .filter((row) => SALES_ANALYSIS_FIRMS.includes(s(row?.firm)))
                .map((row) => [s(row.firm), new Date().toISOString(), row.ok ? 1 : 0, s(row.message).slice(0, 1000), s(row.tallySync).slice(0, 40) || null]);
            if (!rows.length)
                return res.status(400).json({ error: "No firms received." });
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureSyncTable(db);
            await db.query("INSERT INTO `salesanalysis_sync` (firm, checkedAt, ok, message, tallySync) VALUES ? ON DUPLICATE KEY UPDATE checkedAt = VALUES(checkedAt), ok = VALUES(ok), message = VALUES(message), tallySync = COALESCE(VALUES(tallySync), tallySync)", [rows]);
            return res.json({ ok: true });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Receipts of one group (server/salesReceipts.ts): replaces all its rows in one transaction.
    app.post("/api/tally-sync/sales-receipts", uploadGuard, async (req, res) => {
        let prepared;
        try {
            prepared = prepareReceipts(req.body, new Date().toISOString());
        }
        catch (error) {
            return res.status(400).json({ error: error.message });
        }
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureReceiptTable(db);
            // Once a group's receipts come from the Tally Receipt Registers, the old sheet's tabs are no longer used.
            const [tally] = await db.query("SELECT 1 FROM `salesreceipts` WHERE `grp` = ? AND `source` = 'tally' LIMIT 1", [prepared.group]);
            if (tally.length)
                return res.json({ ok: true, skipped: true, group: prepared.group, message: "Not used: receipts of this group now come from the Tally Receipt Registers." });
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query("DELETE FROM `salesreceipts` WHERE `grp` = ?", [prepared.group]);
                const insert = `INSERT INTO \`salesreceipts\` (${RECEIPT_COLUMNS.map((column) => `\`${column}\``).join(", ")}) VALUES ?`;
                for (let i = 0; i < prepared.rows.length; i += 500)
                    await conn.query(insert, [prepared.rows.slice(i, i + 500)]);
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            return res.json({ ok: true, group: prepared.group, receipts: prepared.rows.length, collection: prepared.total });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Receipt Register of one firm (server/salesReceipts.ts prepareReceiptRegister): replaces that firm's Tally receipts and,
    // the first time, the old sheet's receipts of its group, in one transaction.
    app.post("/api/tally-sync/receipt-register", uploadGuard, async (req, res) => {
        let prepared;
        try {
            prepared = prepareReceiptRegister(req.body, new Date().toISOString());
        }
        catch (error) {
            return res.status(400).json({ error: error.message });
        }
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureReceiptTable(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query("DELETE FROM `salesreceipts` WHERE `firm` = ? AND `source` = 'tally'", [prepared.firm]);
                await conn.query("DELETE FROM `salesreceipts` WHERE `grp` = ? AND (`source` IS NULL OR `source` = 'sheet')", [prepared.group]);
                const insert = `INSERT INTO \`salesreceipts\` (${RECEIPT_COLUMNS.map((column) => `\`${column}\``).join(", ")}) VALUES ?`;
                for (let i = 0; i < prepared.rows.length; i += 500)
                    await conn.query(insert, [prepared.rows.slice(i, i + 500)]);
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            return res.json({ ok: true, firm: prepared.firm, receipts: prepared.receipts, lines: prepared.rows.length, amount: prepared.total });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Opening balances of one group and date (server/salesOpenings.ts), e.g. from the sheet's COMPANY DETAILS tabs.
    app.post("/api/tally-sync/sales-openings", uploadGuard, async (req, res) => {
        let prepared;
        try {
            prepared = prepareOpenings(req.body);
        }
        catch (error) {
            return res.status(400).json({ error: error.message });
        }
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            return res.json(await saveOpenings(db, prepared, "Sync"));
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    app.post("/api/tally-sync/sales-analysis", uploadGuard, async (req, res) => {
        let prepared;
        try {
            prepared = prepareSalesAnalysisRows(req.body, new Date().toISOString());
        }
        catch (error) {
            return res.status(400).json({ error: error.message });
        }
        try {
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureSalesAnalysisTable(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query("DELETE FROM `salesanalysis` WHERE `firm` = ? AND `financialYear` IN (?)", [prepared.firm, prepared.years]);
                const insert = `INSERT INTO \`salesanalysis\` (${COLUMNS.map((column) => `\`${column}\``).join(", ")}) VALUES ?`;
                for (let i = 0; i < prepared.rows.length; i += 500)
                    await conn.query(insert, [prepared.rows.slice(i, i + 500)]);
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            return res.json({ ok: true, firm: prepared.firm, years: prepared.years, sales: prepared.sums.Sale.lines, creditNotes: prepared.sums["Credit Note"].lines });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
}
