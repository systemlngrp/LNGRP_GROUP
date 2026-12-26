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
            // Item lines and ledger split of the voucher (for the difference reasons).
            await db.query("ALTER TABLE `tally_sales_audit` ADD COLUMN `detail` JSON NULL").catch((error) => {
                if (!/duplicate column/i.test(String(error?.message || "")))
                    throw error;
            });
            await db.query(`
        CREATE TABLE IF NOT EXISTS \`sales_audit_round_off_log\` (
          \`id\` VARCHAR(36) PRIMARY KEY,
          \`invoiceId\` VARCHAR(64) NOT NULL,
          \`invoiceNo\` VARCHAR(100),
          \`tallyVoucherNo\` VARCHAR(100),
          \`oldRoundOff\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`newRoundOff\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`oldTotal\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`tallyTotal\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`updatedBy\` VARCHAR(255),
          \`updateTimestamp\` VARCHAR(40),
          INDEX \`idx_sales_audit_round_off_invoice\` (\`invoiceId\`)
        )
      `);
            await db.query(`
        CREATE TABLE IF NOT EXISTS \`sales_audit_rate_log\` (
          \`id\` VARCHAR(36) PRIMARY KEY,
          \`invoiceId\` VARCHAR(64) NOT NULL,
          \`invoiceNo\` VARCHAR(100),
          \`tallyVoucherNo\` VARCHAR(100),
          \`before\` JSON,
          \`after\` JSON,
          \`updatedBy\` VARCHAR(255),
          \`updateTimestamp\` VARCHAR(40),
          INDEX \`idx_sales_audit_rate_invoice\` (\`invoiceId\`)
        )
      `);
            await db.query(`
        CREATE TABLE IF NOT EXISTS \`sales_audit_date_log\` (
          \`id\` VARCHAR(36) PRIMARY KEY,
          \`invoiceId\` VARCHAR(64) NOT NULL,
          \`invoiceNo\` VARCHAR(100),
          \`tallyVoucherNo\` VARCHAR(100),
          \`oldDate\` VARCHAR(50),
          \`newDate\` VARCHAR(10),
          \`updatedBy\` VARCHAR(255),
          \`updateTimestamp\` VARCHAR(40),
          INDEX \`idx_sales_audit_date_invoice\` (\`invoiceId\`)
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
                    voucher.detail && typeof voucher.detail === "object" ? JSON.stringify(voucher.detail) : null,
                ];
            })
                .filter(Boolean);
            const unique = Array.from(new Map(rows.map((row) => [row[0], row])).values());
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query("DELETE FROM `tally_sales_audit` WHERE firmId = ? AND voucherDate BETWEEN ? AND ?", [firmId, fromDate, toDate]);
                for (let i = 0; i < unique.length; i += 200) {
                    await conn.query("INSERT INTO `tally_sales_audit` (id, firmId, voucherDate, voucherNo, voucherType, partyName, amount, guid, remoteId, syncedAt, detail) VALUES ?", [unique.slice(i, i + 200)]);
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
    // Page (Admin): make the app invoice's round off match Tally for invoices that
    // differ from their Tally voucher by less than Rs 1. Each pair is checked again
    // here; the change is logged in sales_audit_round_off_log.
    app.post("/api/sales-audit/apply-round-off", deps.requireAuth, async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user || !deps.canApplyRoundOff(user))
            return res.status(403).json({ error: "Only Admin can change invoice round off." });
        const pairs = (Array.isArray(req.body?.pairs) ? req.body.pairs : [])
            .map((pair) => ({ invoiceId: s(pair?.invoiceId), voucherId: s(pair?.voucherId) }))
            .filter((pair) => pair.invoiceId && pair.voucherId)
            .slice(0, 500);
        if (!pairs.length)
            return res.status(400).json({ error: "No invoices given." });
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        const userName = s(user.name || user.userId || "User");
        const now = new Date().toISOString();
        const updated = [];
        const skipped = [];
        try {
            await ensureTables(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                for (const pair of pairs) {
                    const [invoiceRows] = await conn.query("SELECT id, invoiceNo, firmId, totalAfterGst, otherCharges, otherChargesGstRate, tcsAmount, roundOff, tallyTimestamp FROM `invoices` WHERE id = ? FOR UPDATE", [pair.invoiceId]);
                    const [voucherRows] = await conn.query("SELECT id, firmId, voucherNo, amount FROM `tally_sales_audit` WHERE id = ?", [pair.voucherId]);
                    const invoice = invoiceRows[0];
                    const voucher = voucherRows[0];
                    if (!invoice || !voucher) {
                        skipped.push({ ...pair, reason: "Invoice or Tally voucher not found" });
                        continue;
                    }
                    if (s(invoice.firmId) !== s(voucher.firmId)) {
                        skipped.push({ ...pair, invoiceNo: invoice.invoiceNo, reason: "Different firm" });
                        continue;
                    }
                    const oldTotal = invoiceGrandTotal(invoice);
                    const tallyTotal = round2(n(voucher.amount));
                    const diff = round2(tallyTotal - oldTotal);
                    if (Math.abs(diff) < 0.01 || Math.abs(diff) >= 1) {
                        skipped.push({ ...pair, invoiceNo: invoice.invoiceNo, reason: `Difference ${diff} is not a round off` });
                        continue;
                    }
                    const oldRoundOff = round2(n(invoice.roundOff));
                    const newRoundOff = round2(oldRoundOff + diff);
                    await conn.query("UPDATE `invoices` SET roundOff = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [newRoundOff, `${userName} (Tally round off)`, now, invoice.id]);
                    await conn.query("INSERT INTO `sales_audit_round_off_log` (id, invoiceId, invoiceNo, tallyVoucherNo, oldRoundOff, newRoundOff, oldTotal, tallyTotal, updatedBy, updateTimestamp) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?)", [invoice.id, s(invoice.invoiceNo), s(voucher.voucherNo), oldRoundOff, newRoundOff, oldTotal, tallyTotal, userName, now]);
                    updated.push({ invoiceId: invoice.id, invoiceNo: s(invoice.invoiceNo), oldRoundOff, newRoundOff, oldTotal, tallyTotal });
                }
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            if (updated.length)
                deps.publishRealtimeDataChange(["invoices"]);
            return res.json({ ok: true, updated, skipped });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Page (Admin): set the app invoice date to its Tally voucher's date (same
    // financial year only). Logged in sales_audit_date_log.
    app.post("/api/sales-audit/apply-tally-date", deps.requireAuth, async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user || !deps.canApplyRoundOff(user))
            return res.status(403).json({ error: "Only Admin can change invoice dates." });
        const pairs = (Array.isArray(req.body?.pairs) ? req.body.pairs : [])
            .map((pair) => ({ invoiceId: s(pair?.invoiceId), voucherId: s(pair?.voucherId) }))
            .filter((pair) => pair.invoiceId && pair.voucherId)
            .slice(0, 500);
        if (!pairs.length)
            return res.status(400).json({ error: "No invoices given." });
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        const userName = s(user.name || user.userId || "User");
        const now = new Date().toISOString();
        const fy = (d) => { const y = Number(d.slice(0, 4)); return Number(d.slice(5, 7)) >= 4 ? y : y - 1; };
        const updated = [];
        const skipped = [];
        try {
            await ensureTables(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                for (const pair of pairs) {
                    const [invoiceRows] = await conn.query("SELECT id, invoiceNo, firmId, `date` FROM `invoices` WHERE id = ? FOR UPDATE", [pair.invoiceId]);
                    const [voucherRows] = await conn.query("SELECT id, firmId, voucherNo, voucherDate FROM `tally_sales_audit` WHERE id = ?", [pair.voucherId]);
                    const invoice = invoiceRows[0];
                    const voucher = voucherRows[0];
                    if (!invoice || !voucher) {
                        skipped.push({ ...pair, reason: "Invoice or Tally voucher not found" });
                        continue;
                    }
                    if (s(invoice.firmId) !== s(voucher.firmId)) {
                        skipped.push({ ...pair, invoiceNo: invoice.invoiceNo, reason: "Different firm" });
                        continue;
                    }
                    const oldDate = s(invoice.date);
                    const newDate = s(voucher.voucherDate);
                    if (!DATE_RE.test(newDate) || oldDate.slice(0, 10) === newDate) {
                        skipped.push({ ...pair, invoiceNo: invoice.invoiceNo, reason: "Same date" });
                        continue;
                    }
                    if (!DATE_RE.test(oldDate.slice(0, 10)) || fy(oldDate) !== fy(newDate)) {
                        skipped.push({ ...pair, invoiceNo: invoice.invoiceNo, reason: "Different financial year" });
                        continue;
                    }
                    await conn.query("UPDATE `invoices` SET `date` = ?, tallyInvDate = COALESCE(NULLIF(tallyInvDate, ''), ?), updatedBy = ?, updateTimestamp = ? WHERE id = ?", [newDate, newDate, `${userName} (Tally date)`, now, invoice.id]);
                    await conn.query("INSERT INTO `sales_audit_date_log` (id, invoiceId, invoiceNo, tallyVoucherNo, oldDate, newDate, updatedBy, updateTimestamp) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)", [invoice.id, s(invoice.invoiceNo), s(voucher.voucherNo), oldDate, newDate, userName, now]);
                    updated.push({ invoiceId: invoice.id, invoiceNo: s(invoice.invoiceNo), oldDate, newDate });
                }
                await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            if (updated.length)
                deps.publishRealtimeDataChange(["invoices"]);
            return res.json({ ok: true, updated, skipped });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Page (Admin): set the app invoice's GST % to Tally's (line rates are kept). Body:
    // { preview, plans: [{ invoiceId, voucherId, interState, lines: [{ lineId, rate, gstRate }] }] }.
    // Lines, taxes and totals are recalculated like the invoice form; the round off
    // makes the total equal Tally when the new total is within Rs 1 of it, else the
    // total is rounded to the rupee as usual. preview = true changes nothing.
    // A full copy before/after is kept in sales_audit_rate_log.
    app.post("/api/sales-audit/apply-tally-rate", deps.requireAuth, async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user || !deps.canApplyRoundOff(user))
            return res.status(403).json({ error: "Only Admin can change invoice GST %." });
        const preview = req.body?.preview === true;
        const plans = (Array.isArray(req.body?.plans) ? req.body.plans : []).slice(0, 300);
        if (!plans.length)
            return res.status(400).json({ error: "No invoices given." });
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        const userName = s(user.name || user.userId || "User");
        const now = new Date().toISOString();
        const halfUp = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
        const results = [];
        const skipped = [];
        try {
            await ensureTables(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                for (const plan of plans) {
                    const invoiceId = s(plan?.invoiceId);
                    const voucherId = s(plan?.voucherId);
                    const [invoiceRows] = await conn.query("SELECT * FROM `invoices` WHERE id = ? FOR UPDATE", [invoiceId]);
                    const [voucherRows] = await conn.query("SELECT id, firmId, voucherNo, amount FROM `tally_sales_audit` WHERE id = ?", [voucherId]);
                    const invoice = invoiceRows[0];
                    const voucher = voucherRows[0];
                    if (!invoice || !voucher) {
                        skipped.push({ invoiceId, reason: "Invoice or Tally voucher not found" });
                        continue;
                    }
                    const [lineRows] = await conn.query("SELECT * FROM `invoice_line_items` WHERE invoiceId = ?", [invoiceId]);
                    const lines = lineRows;
                    const proposed = new Map();
                    (Array.isArray(plan?.lines) ? plan.lines : []).forEach((line) => proposed.set(s(line?.lineId), { rate: n(line?.rate), gstRate: n(line?.gstRate) }));
                    if (!proposed.size || [...proposed.keys()].some((lineId) => !lines.some((line) => s(line.id) === lineId))) {
                        skipped.push({ invoiceId, invoiceNo: s(invoice.invoiceNo), reason: "Lines do not belong to the invoice" });
                        continue;
                    }
                    if ([...proposed.values()].some((line) => ![0, 5, 12, 18, 28].includes(line.gstRate))) {
                        skipped.push({ invoiceId, invoiceNo: s(invoice.invoiceNo), reason: "Invalid GST %" });
                        continue;
                    }
                    const interState = plan?.interState === true;
                    const newLines = lines.map((line) => {
                        const change = proposed.get(s(line.id));
                        const rate = n(line.rate); // GST only: the app rate is never changed here
                        const gstRate = change ? change.gstRate : n(line.gstRate);
                        const amount = halfUp(n(line.qty) * rate);
                        const tax = interState ? { cgst: 0, sgst: 0, igst: halfUp((amount * gstRate) / 100) } : (() => { const half = halfUp((amount * gstRate) / 100 / 2); return { cgst: half, sgst: half, igst: 0 }; })();
                        return { id: s(line.id), qty: n(line.qty), oldRate: n(line.rate), rate, oldGstRate: n(line.gstRate), gstRate, amount, ...tax };
                    });
                    const otherCharges = n(invoice.otherCharges);
                    const taxableOther = otherCharges !== 0 && n(invoice.otherChargesGstRate) > 0;
                    const totalBeforeGst = halfUp(newLines.reduce((sum, line) => sum + line.amount, 0) + (taxableOther ? otherCharges : 0));
                    const cgst = halfUp(newLines.reduce((sum, line) => sum + line.cgst, 0) + n(invoice.otherChargesCgst));
                    const sgst = halfUp(newLines.reduce((sum, line) => sum + line.sgst, 0) + n(invoice.otherChargesSgst));
                    const igst = halfUp(newLines.reduce((sum, line) => sum + line.igst, 0) + n(invoice.otherChargesIgst));
                    const totalAfterGst = halfUp(totalBeforeGst + cgst + sgst + igst);
                    const tcsRate = n(invoice.tcsRate);
                    const tcsAmount = tcsRate > 0 ? halfUp((totalBeforeGst * tcsRate) / 100) : n(invoice.tcsAmount);
                    const baseTotal = halfUp(totalAfterGst + (taxableOther ? 0 : otherCharges) + tcsAmount);
                    const tallyTotal = round2(n(voucher.amount));
                    const tallyGap = halfUp(tallyTotal - baseTotal);
                    const roundOff = Math.abs(tallyGap) < 1 ? tallyGap : halfUp(Math.round(baseTotal) - baseTotal);
                    const oldTotal = invoiceGrandTotal(invoice);
                    const summary = {
                        invoiceId,
                        invoiceNo: s(invoice.invoiceNo),
                        tallyVoucherNo: s(voucher.voucherNo),
                        oldTotal,
                        newTotal: halfUp(baseTotal + roundOff),
                        tallyTotal,
                        roundOff,
                        lines: newLines.filter((line) => proposed.has(line.id)).map((line) => ({ id: line.id, qty: line.qty, oldRate: line.oldRate, rate: line.rate, oldGstRate: line.oldGstRate, gstRate: line.gstRate })),
                    };
                    results.push(summary);
                    if (preview)
                        continue;
                    for (const line of newLines) {
                        await conn.query("UPDATE `invoice_line_items` SET rate = ?, gstRate = ?, amount = ?, cgst = ?, sgst = ?, igst = ?, updateTimestamp = ? WHERE id = ?", [line.rate, line.gstRate, line.amount, line.cgst, line.sgst, line.igst, now, line.id]);
                    }
                    const gstRates = Array.from(new Set(newLines.map((line) => line.gstRate)));
                    await conn.query("UPDATE `invoices` SET gstRate = ?, totalBeforeGst = ?, cgst = ?, sgst = ?, igst = ?, totalAfterGst = ?, tcsAmount = ?, roundOff = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [gstRates.length === 1 ? gstRates[0] : n(invoice.gstRate), totalBeforeGst, cgst, sgst, igst, totalAfterGst, tcsAmount, roundOff, `${userName} (Tally GST %)`, now, invoiceId]);
                    await conn.query("INSERT INTO `sales_audit_rate_log` (id, invoiceId, invoiceNo, tallyVoucherNo, `before`, `after`, updatedBy, updateTimestamp) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)", [invoiceId, s(invoice.invoiceNo), s(voucher.voucherNo), JSON.stringify({ invoice, lines }), JSON.stringify({ totalBeforeGst, cgst, sgst, igst, totalAfterGst, tcsAmount, roundOff, lines: newLines }), userName, now]);
                }
                if (preview)
                    await conn.rollback();
                else
                    await conn.commit();
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
            if (!preview && results.length)
                deps.publishRealtimeDataChange(["invoices", "invoice_line_items"]);
            return res.json({ ok: true, preview, updated: results, skipped });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    // Page: app sale invoices + Tally vouchers of all firms for from..to.
    // Owner, 26-Dec-2026: set invoice item rates to the Tally voucher's item rates (lines matched by item
    // name, else by position), recalculate GST and totals, and log the old invoice. Admin only.
    app.post("/api/sales-audit/apply-tally-item-rate", deps.requireAuth, async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user || !deps.canApplyRoundOff(user))
            return res.status(403).json({ error: "Only Admin can change invoice rates." });
        const invoiceId = s(req.body?.invoiceId);
        const voucherId = s(req.body?.voucherId);
        const preview = req.body?.preview === true;
        const db = await deps.getPool();
        if (!db)
            return res.status(500).json({ error: "DB connection not available" });
        const halfUp = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
        try {
            await ensureTables(db);
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                const [invoiceRows] = await conn.query("SELECT * FROM `invoices` WHERE id = ? FOR UPDATE", [invoiceId]);
                const [voucherRows] = await conn.query("SELECT id, voucherNo, amount, detail FROM `tally_sales_audit` WHERE id = ?", [voucherId]);
                const invoice = invoiceRows[0];
                const voucher = voucherRows[0];
                if (!invoice || !voucher) {
                    await conn.rollback();
                    return res.status(404).json({ error: "Invoice or Tally voucher not found" });
                }
                const detail = typeof voucher.detail === "string" ? JSON.parse(voucher.detail || "{}") : (voucher.detail || {});
                const tItems = Array.isArray(detail.items) ? detail.items : [];
                const [lineRows] = await conn.query("SELECT * FROM `invoice_line_items` WHERE invoiceId = ? ORDER BY id", [invoiceId]);
                const lines = lineRows;
                const [itemRows] = lines.length ? await conn.query("SELECT id, name FROM `materials` WHERE id IN (?)", [lines.map((l) => l.itemId).filter(Boolean).concat([""])]).catch(() => [[]]) : [[]];
                const nameOf = new Map(itemRows.map((r) => [s(r.id), s(r.name)]));
                const norm = (v) => s(v).toLowerCase().replace(/[^a-z0-9]/g, "");
                const interState = n(invoice.igst) > 0 && n(invoice.cgst) === 0;
                const used = new Set();
                const newLines = lines.map((line, index) => {
                    let ti = tItems.findIndex((t, k) => !used.has(k) && norm(t.name) && norm(t.name) === norm(line.itemName || line.name || nameOf.get(s(line.itemId))));
                    if (ti < 0 && tItems.length === lines.length && !used.has(index))
                        ti = index;
                    if (ti >= 0)
                        used.add(ti);
                    const rate = ti >= 0 && n(tItems[ti].rate) > 0 ? n(tItems[ti].rate) : n(line.rate);
                    const gstRate = n(line.gstRate);
                    const amount = halfUp(n(line.qty) * rate);
                    const tax = interState ? { cgst: 0, sgst: 0, igst: halfUp((amount * gstRate) / 100) } : (() => { const half = halfUp((amount * gstRate) / 100 / 2); return { cgst: half, sgst: half, igst: 0 }; })();
                    return { id: s(line.id), qty: n(line.qty), oldRate: n(line.rate), rate, gstRate, amount, ...tax };
                });
                const otherCharges = n(invoice.otherCharges);
                const taxableOther = otherCharges !== 0 && n(invoice.otherChargesGstRate) > 0;
                const totalBeforeGst = halfUp(newLines.reduce((sum, line) => sum + line.amount, 0) + (taxableOther ? otherCharges : 0));
                const cgst = halfUp(newLines.reduce((sum, line) => sum + line.cgst, 0) + n(invoice.otherChargesCgst));
                const sgst = halfUp(newLines.reduce((sum, line) => sum + line.sgst, 0) + n(invoice.otherChargesSgst));
                const igst = halfUp(newLines.reduce((sum, line) => sum + line.igst, 0) + n(invoice.otherChargesIgst));
                const totalAfterGst = halfUp(totalBeforeGst + cgst + sgst + igst);
                const tcsRate = n(invoice.tcsRate);
                const tcsAmount = tcsRate > 0 ? halfUp((totalBeforeGst * tcsRate) / 100) : n(invoice.tcsAmount);
                const baseTotal = halfUp(totalAfterGst + (taxableOther ? 0 : otherCharges) + tcsAmount);
                const tallyTotal = round2(n(voucher.amount));
                const gap = halfUp(tallyTotal - baseTotal);
                const roundOff = Math.abs(gap) < 1 ? gap : halfUp(Math.round(baseTotal) - baseTotal);
                const summary = { invoiceNo: s(invoice.invoiceNo), tallyVoucherNo: s(voucher.voucherNo), oldTotal: invoiceGrandTotal(invoice), newTotal: halfUp(baseTotal + roundOff), tallyTotal, totalBeforeGst, cgst, sgst, igst, roundOff, lines: newLines.map((l) => ({ id: l.id, qty: l.qty, oldRate: l.oldRate, rate: l.rate })) };
                if (preview) {
                    await conn.rollback();
                    return res.json({ ok: true, preview: true, ...summary });
                }
                const userName = s(user.name || user.userId || "User");
                const now = new Date().toISOString();
                for (const line of newLines)
                    await conn.query("UPDATE `invoice_line_items` SET rate = ?, amount = ?, cgst = ?, sgst = ?, igst = ?, updateTimestamp = ? WHERE id = ?", [line.rate, line.amount, line.cgst, line.sgst, line.igst, now, line.id]);
                await conn.query("UPDATE `invoices` SET totalBeforeGst = ?, cgst = ?, sgst = ?, igst = ?, totalAfterGst = ?, tcsAmount = ?, roundOff = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [totalBeforeGst, cgst, sgst, igst, totalAfterGst, tcsAmount, roundOff, `${userName} (Tally rate)`, now, invoiceId]);
                await conn.query("INSERT INTO `sales_audit_rate_log` (id, invoiceId, invoiceNo, tallyVoucherNo, `before`, `after`, updatedBy, updateTimestamp) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)", [invoiceId, s(invoice.invoiceNo), s(voucher.voucherNo), JSON.stringify({ invoice, lines }), JSON.stringify(summary), userName, now]);
                await conn.commit();
                deps.publishRealtimeDataChange(["invoices", "invoice_line_items"]);
                return res.json({ ok: true, ...summary });
            }
            catch (error) {
                await conn.rollback().catch(() => undefined);
                throw error;
            }
            finally {
                conn.release();
            }
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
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
                inv.tcsAmount, inv.roundOff, inv.totalBeforeGst, inv.cgst, inv.sgst, inv.igst, inv.otherChargesCgst, inv.otherChargesSgst, inv.otherChargesIgst, inv.tallyTimestamp, inv.tallyInvNo, inv.tallyInvId, c.name AS companyName
           FROM \`invoices\` inv
           LEFT JOIN \`companies\` c ON c.id = inv.companyId
          WHERE LEFT(inv.\`date\`, 10) BETWEEN ? AND ?`, [from, to]);
            const [lineRows] = await db.query(`SELECT ili.id, ili.invoiceId, ili.itemSource, ili.qty, ili.rate, ili.amount, ili.gstRate,
                n.itemName AS npdItemName, pm.itemName AS phpItemName, plm.itemName AS plateItemName, m.name AS materialName
           FROM \`invoice_line_items\` ili
           JOIN \`invoices\` inv ON inv.id = ili.invoiceId
           LEFT JOIN \`npd\` n ON n.id = COALESCE(NULLIF(ili.npdId, ''), NULLIF(ili.itemId, ''))
           LEFT JOIN \`php_item_master\` pm ON pm.id = ili.itemId
           LEFT JOIN \`plate_item_master\` plm ON plm.id = ili.itemId
           LEFT JOIN \`materials\` m ON m.id = ili.itemId
          WHERE LEFT(inv.\`date\`, 10) BETWEEN ? AND ?`, [from, to]);
            const linesByInvoice = new Map();
            lineRows.forEach((row) => {
                const source = s(row.itemSource).toUpperCase();
                const name = (source === "PHP" ? s(row.phpItemName) : source === "PLATE" ? s(row.plateItemName) : source === "MATERIAL" ? s(row.materialName) : s(row.npdItemName)) ||
                    s(row.npdItemName) || s(row.phpItemName) || s(row.plateItemName) || s(row.materialName) || "Unknown Item";
                const list = linesByInvoice.get(s(row.invoiceId)) || [];
                list.push({ id: s(row.id), name, qty: n(row.qty), rate: n(row.rate), amount: round2(n(row.amount)), gstRate: n(row.gstRate) });
                linesByInvoice.set(s(row.invoiceId), list);
            });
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
                    detail: (() => {
                        const otherCharges = n(row.otherCharges);
                        const taxableOther = otherCharges !== 0 && n(row.otherChargesGstRate) > 0;
                        return {
                            // Taxable value of the items only (other charges shown on their own).
                            sales: round2(n(row.totalBeforeGst) - (taxableOther ? otherCharges : 0)),
                            cgst: round2(n(row.cgst)),
                            sgst: round2(n(row.sgst)),
                            igst: round2(n(row.igst)),
                            other: round2(otherCharges),
                            tcs: round2(n(row.tcsAmount)),
                            roundOff: round2(n(row.roundOff)),
                            items: linesByInvoice.get(s(row.id)) || [],
                        };
                    })(),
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
                    detail: (() => {
                        if (!row.detail)
                            return null;
                        if (typeof row.detail === "object")
                            return row.detail;
                        try {
                            return JSON.parse(String(row.detail));
                        }
                        catch {
                            return null;
                        }
                    })(),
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
