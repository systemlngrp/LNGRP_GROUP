const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const s = (value) => String(value ?? "").trim();
const n = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};
const round2 = (value) => Number(Number(value || 0).toFixed(2));
/** Same as getInvoiceGrandTotal (src/lib/gatePasses.ts): the value posted to Tally. */
function invoiceGrandTotal(row) {
    const otherCharges = n(row.otherCharges);
    const nonTaxableOtherCharges = otherCharges !== 0 && n(row.otherChargesGstRate) > 0 ? 0 : otherCharges;
    return round2(n(row.totalAfterGst) + nonTaxableOtherCharges + n(row.tcsAmount) + n(row.roundOff));
}
let tablesReady = null;
function ensureTables(db) {
    if (!tablesReady) {
        tablesReady = (async () => {
            await db.query(`
        CREATE TABLE IF NOT EXISTS \`tally_sales_audit\` (
          \`id\` VARCHAR(191) PRIMARY KEY,
          \`firmId\` VARCHAR(64) NOT NULL,
          \`voucherDate\` VARCHAR(10) NOT NULL,
          \`voucherNo\` VARCHAR(100),
          \`voucherType\` VARCHAR(100),
          \`partyName\` VARCHAR(255),
          \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`guid\` VARCHAR(191),
          \`remoteId\` VARCHAR(191),
          \`syncedAt\` VARCHAR(40),
          INDEX \`idx_tally_sales_audit_firm_date\` (\`firmId\`, \`voucherDate\`)
        )
      `);
            await db.query(`
        CREATE TABLE IF NOT EXISTS \`tally_sales_audit_sync\` (
          \`firmId\` VARCHAR(64) PRIMARY KEY,
          \`fromDate\` VARCHAR(10),
          \`toDate\` VARCHAR(10),
          \`voucherCount\` INT NOT NULL DEFAULT 0,
          \`syncedAt\` VARCHAR(40),
          \`lastError\` TEXT,
          \`lastErrorAt\` VARCHAR(40),
          \`computer\` VARCHAR(255)
        )
      `);
        })().catch((error) => {
            tablesReady = null;
            throw error;
        });
    }
    return tablesReady;
}
export function registerSalesAudit(app, deps) {
    // Tally PC: firms with their Tally port and company name.
    app.get("/api/tally-sync/sales-audit/firms", deps.tallySyncSecretGuard, async (_req, res) => {
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        try {
            const [rows] = await db.query("SELECT id, firmName, shortName, tallyPortNo FROM `firms` ORDER BY firmName");
            return res.json(rows.filter((row) => s(row.tallyPortNo)).map((row) => ({ id: s(row.id), firmName: s(row.firmName), shortName: s(row.shortName), tallyPortNo: s(row.tallyPortNo) })));
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Tally PC: upload one firm's Sales vouchers for fromDate..toDate (replaces them),
    // or report that Tally could not be read ({ error }).
    app.post("/api/tally-sync/sales-audit", deps.tallySyncSecretGuard, async (req, res) => {
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        const firmId = s(req.body?.firmId);
        const fromDate = s(req.body?.fromDate);
        const toDate = s(req.body?.toDate);
        const computer = s(req.body?.computer).slice(0, 250);
        const now = new Date().toISOString();
        if (!firmId || !DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
            return res.status(400).json({ error: "firmId, fromDate and toDate (YYYY-MM-DD) are required." });
        }
        try {
            await ensureTables(db);
            const errorText = s(req.body?.error);
            if (errorText) {
                await db.query("INSERT INTO `tally_sales_audit_sync` (firmId, lastError, lastErrorAt, computer) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE lastError = VALUES(lastError), lastErrorAt = VALUES(lastErrorAt), computer = VALUES(computer)", [firmId, errorText.slice(0, 2000), now, computer]);
                deps.publishRealtimeDataChange(["tally_sales_audit"]);
                return res.json({ ok: true, saved: 0 });
            }
            const vouchers = Array.isArray(req.body?.vouchers) ? req.body.vouchers : [];
            const rows = vouchers
                .map((voucher) => {
                const voucherDate = s(voucher.voucherDate);
                const guid = s(voucher.guid);
                const voucherNo = s(voucher.voucherNo);
                if (!DATE_RE.test(voucherDate) || voucherDate < fromDate || voucherDate > toDate)
                    return null;
                const key = guid || `${voucherDate}|${s(voucher.voucherType)}|${voucherNo}`;
                return [
                    `${firmId}|${key}`.slice(0, 191),
                    firmId,
                    voucherDate,
                    voucherNo.slice(0, 100),
                    s(voucher.voucherType).slice(0, 100),
                    s(voucher.partyName).slice(0, 255),
                    round2(n(voucher.amount)),
                    guid.slice(0, 191),
                    s(voucher.remoteId).slice(0, 191),
                    now,
                ];
            })
                .filter(Boolean);
            const unique = Array.from(new Map(rows.map((row) => [row[0], row])).values());
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query("DELETE FROM `tally_sales_audit` WHERE firmId = ? AND voucherDate BETWEEN ? AND ?", [firmId, fromDate, toDate]);
                for (let i = 0; i < unique.length; i += 200) {
                    await conn.query("INSERT INTO `tally_sales_audit` (id, firmId, voucherDate, voucherNo, voucherType, partyName, amount, guid, remoteId, syncedAt) VALUES ?", [unique.slice(i, i + 200)]);
                }
                await conn.query("INSERT INTO `tally_sales_audit_sync` (firmId, fromDate, toDate, voucherCount, syncedAt, lastError, lastErrorAt, computer) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?) ON DUPLICATE KEY UPDATE fromDate = VALUES(fromDate), toDate = VALUES(toDate), voucherCount = VALUES(voucherCount), syncedAt = VALUES(syncedAt), lastError = NULL, lastErrorAt = NULL, computer = VALUES(computer)", [firmId, fromDate, toDate, unique.length, now, computer]);
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            deps.publishRealtimeDataChange(["tally_sales_audit"]);
            return res.json({ ok: true, saved: unique.length });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Page: app sale invoices + Tally vouchers of all firms for from..to.
    app.get("/api/sales-audit", deps.requireAuth, async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user || !deps.canView(user))
            return res.status(403).json({ error: "Forbidden" });
        const from = s(req.query.from);
        const to = s(req.query.to);
        if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to)
            return res.status(400).json({ error: "from and to (YYYY-MM-DD) are required." });
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        try {
            await ensureTables(db);
            const [invoiceRows] = await db.query(`SELECT inv.id, inv.firmId, inv.invoiceNo, LEFT(inv.\`date\`, 10) AS invDate, inv.totalAfterGst, inv.otherCharges, inv.otherChargesGstRate,
                inv.tcsAmount, inv.roundOff, inv.tallyTimestamp, inv.tallyInvNo, inv.tallyInvId, c.name AS companyName
           FROM \`invoices\` inv
           LEFT JOIN \`companies\` c ON c.id = inv.companyId
          WHERE LEFT(inv.\`date\`, 10) BETWEEN ? AND ?`, [from, to]);
            const [voucherRows] = await db.query("SELECT * FROM `tally_sales_audit` WHERE voucherDate BETWEEN ? AND ?", [from, to]);
            const [syncRows] = await db.query("SELECT * FROM `tally_sales_audit_sync`");
            const [firmRows] = await db.query("SELECT id, firmName, shortName, tallyPortNo FROM `firms`");
            res.setHeader("Cache-Control", "no-store");
            return res.json({
                from,
                to,
                firms: firmRows.map((row) => ({ id: s(row.id), firmName: s(row.firmName), shortName: s(row.shortName), tallyPortNo: s(row.tallyPortNo) })),
                invoices: invoiceRows.map((row) => ({
                    id: s(row.id),
                    firmId: s(row.firmId),
                    invoiceNo: s(row.invoiceNo),
                    date: s(row.invDate),
                    companyName: s(row.companyName),
                    value: invoiceGrandTotal(row),
                    postedToTally: s(row.tallyTimestamp) !== "",
                    tallyInvNo: s(row.tallyInvNo),
                    tallyInvId: s(row.tallyInvId),
                })),
                vouchers: voucherRows.map((row) => ({
                    id: s(row.id),
                    firmId: s(row.firmId),
                    voucherDate: s(row.voucherDate),
                    voucherNo: s(row.voucherNo),
                    voucherType: s(row.voucherType),
                    partyName: s(row.partyName),
                    amount: round2(n(row.amount)),
                    guid: s(row.guid),
                    remoteId: s(row.remoteId),
                })),
                sync: syncRows.map((row) => ({
                    firmId: s(row.firmId),
                    fromDate: s(row.fromDate),
                    toDate: s(row.toDate),
                    voucherCount: n(row.voucherCount),
                    syncedAt: s(row.syncedAt),
                    lastError: s(row.lastError),
                    lastErrorAt: s(row.lastErrorAt),
                    computer: s(row.computer),
                })),
            });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
}
