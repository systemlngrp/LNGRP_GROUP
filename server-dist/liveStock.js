import crypto from "node:crypto";
import { isPurchaseBucket, computeLiveStock, countsAfterCutoff, } from "./liveStockCompute.js";
// Live FG / PHP / Plate stock of Unit-II from the physical count (see liveStockCompute.ts).
// Opening rows: physical_stock_openings. Cutoff (time, ids saved before it, PHP/Plate job
// output at the cutoff): live_stock_cutoffs, latest row wins.
/** Jobs from this date were made in the app: their own record is their stock. */
const APP_START_DATE = "2026-11-17";
const parse = (value) => {
    if (Array.isArray(value))
        return value;
    if (value && typeof value === "object")
        return value;
    try {
        return value ? JSON.parse(String(value)) : null;
    }
    catch {
        return null;
    }
};
const arr = (value) => (Array.isArray(parse(value)) ? parse(value) : []);
const s = (value) => String(value ?? "").trim();
const n = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};
const sourceOf = (value) => {
    const raw = s(value).toUpperCase();
    return raw === "PHP" || raw === "PLATE" ? raw : raw === "" || raw === "FG" ? "FG" : "";
};
// What one slip takes out of stock. Shared by the live stock report and the save check,
// so both always agree. Linked PHP / Plate on an FG slip are counted from the FG slip's
// phpDetails / plateDetails (their own php / plate slips are often missing since Nov-2026),
// so php / plate slips linked to an FG slip (fgLoadingId) are not counted again.
function slipMovements(entity, row, erpFor, jobErp) {
    const out = [];
    if (["cancelled", "canceled"].includes(s(row?.status).toLowerCase()))
        return out;
    if (entity === "loading_slips" && s(row?.slipNo).startsWith("LNCB-1/"))
        return out;
    if (entity !== "loading_slips" && s(row?.fgLoadingId))
        return out;
    const fallback = entity === "php_loading_slips" ? "PHP" : entity === "plate_loading_slips" ? "PLATE" : "FG";
    for (const line of arr(row?.lines)) {
        const type = entity === "loading_slips" ? sourceOf(line.itemSource) : sourceOf(line.itemSource || fallback) || fallback;
        if (!type)
            continue;
        out.push({ entity, id: s(row.id), date: s(row.date), itemType: type, erp: erpFor(type, line.itemId, line.erpCode), itemName: s(line.itemName), kind: "dispatched", qty: n(line.loadedQty), ref: s(row.slipNo) });
    }
    if (entity === "loading_slips") {
        for (const [field, type] of [["phpDetails", "PHP"], ["plateDetails", "PLATE"]]) {
            for (const detail of arr(row?.[field])) {
                out.push({ entity, id: s(row.id), date: s(row.date), itemType: type, erp: erpFor(type, detail.itemId, detail.erpCode), itemName: s(detail.itemName), kind: "dispatched", qty: n(detail.requiredQty), ref: `${s(row.slipNo)} (linked ${type === "PLATE" ? "Plate" : "PHP"})` });
            }
        }
        for (const w of arr(row?.jobWastage)) {
            const job = jobErp.get(s(w.jobId));
            out.push({ entity, id: s(row.id), date: s(row.date), itemType: "FG", erp: job?.erp || "", itemName: job?.name, kind: "loadingWastage", qty: n(w.qty), ref: `${s(row.slipNo)} (${s(w.jobNo)})` });
        }
    }
    return out;
}
let tablesReady = false;
async function ensureTables(db) {
    if (tablesReady)
        return;
    await db.query(`
    CREATE TABLE IF NOT EXISTS \`physical_stock_openings\` (
      \`id\` VARCHAR(36) PRIMARY KEY,
      \`itemType\` VARCHAR(10) NOT NULL,
      \`erp\` VARCHAR(64) NOT NULL,
      \`itemName\` VARCHAR(500),
      \`qty\` DECIMAL(15,2) NOT NULL DEFAULT 0,
      \`asOn\` VARCHAR(40) NOT NULL,
      \`sourceSheet\` VARCHAR(255),
      \`sourceRow\` VARCHAR(50),
      \`remarks\` VARCHAR(1000),
      \`updatedBy\` VARCHAR(255),
      \`updateTimestamp\` VARCHAR(40),
      KEY \`idx_physical_stock_openings_asOn\` (\`asOn\`)
    )
  `);
    await db.query(`
    CREATE TABLE IF NOT EXISTS \`live_stock_cutoffs\` (
      \`id\` VARCHAR(36) PRIMARY KEY,
      \`asOn\` VARCHAR(40) NOT NULL,
      \`cutoffDate\` VARCHAR(10) NOT NULL,
      \`preCutoffIds\` LONGTEXT,
      \`jobBaselines\` LONGTEXT,
      \`updatedBy\` VARCHAR(255),
      \`updateTimestamp\` VARCHAR(40)
    )
  `);
    tablesReady = true;
}
async function unit1FirmId(db) {
    const [rows] = await db.query("SELECT id, firmName FROM `firms`");
    const norm = (value) => s(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
    return rows.find((firm) => {
        const name = norm(firm.firmName);
        return name.endsWith("unit1") || name.endsWith("uniti");
    })?.id || "";
}
async function unit2FirmId(db) {
    const [rows] = await db.query("SELECT id, firmName FROM `firms`");
    const norm = (value) => s(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
    return rows.find((firm) => {
        const name = norm(firm.firmName);
        return name.endsWith("unit2") || name.endsWith("unitii");
    })?.id || "";
}
async function loadCutoff(db) {
    const [rows] = await db.query("SELECT * FROM `live_stock_cutoffs` ORDER BY `updateTimestamp` DESC LIMIT 1");
    const row = rows[0];
    if (!row)
        return null;
    return {
        asOn: s(row.asOn),
        cutoffDate: s(row.cutoffDate),
        preCutoffIds: parse(row.preCutoffIds) || {},
        jobBaselines: parse(row.jobBaselines) || {},
    };
}
/** A plate / PHP job: linked as a plate job, or its own ERP differs from the Master ERP it belongs to. */
export function isPlateOrPhpJob(job) {
    const master = String(job.masterErp ?? "").trim();
    const own = String(job.erpCode ?? "").trim();
    return Boolean(String(job.plateScheduledJobId ?? "").trim()) || Boolean(master && own && own !== master);
}
export async function buildLiveStock(db) {
    await ensureTables(db);
    const cutoff = await loadCutoff(db);
    if (!cutoff)
        return { cutoff: null, rows: [], context: null };
    const from = cutoff.cutoffDate;
    const unit2 = await unit2FirmId(db);
    const unit1 = await unit1FirmId(db);
    const [openingRows] = await db.query("SELECT itemType, erp, itemName, qty FROM `physical_stock_openings` WHERE `asOn` = ?", [cutoff.asOn]);
    const openings = openingRows.map((row) => ({ itemType: s(row.itemType).toUpperCase(), erp: s(row.erp), itemName: s(row.itemName), qty: n(row.qty) }));
    // Item masters: ERP and names by id.
    const [npdRows] = await db.query("SELECT * FROM `npd`");
    const [phpRows] = await db.query("SELECT id, itemId, erpItemCode, itemName, masterItemNameErpCode FROM `php_item_master`");
    const [plateRows] = await db.query("SELECT id, itemId, erpItemCode, itemName, masterItemNameErpCode FROM `plate_item_master`");
    const npdById = new Map();
    const companyByErp = new Map();
    for (const row of npdRows) {
        npdById.set(s(row.id), { erp: s(row.erp), name: s(row.itemName) });
        const company = s(row.customerName || row.companyName);
        if (s(row.erp) && company && !companyByErp.has(s(row.erp)))
            companyByErp.set(s(row.erp), company);
    }
    const masterById = { PHP: new Map(), PLATE: new Map() };
    for (const [type, rows] of [["PHP", phpRows], ["PLATE", plateRows]]) {
        for (const row of rows) {
            const value = { erp: s(row.erpItemCode), name: s(row.itemName) };
            if (s(row.id))
                masterById[type].set(s(row.id), value);
            if (s(row.itemId))
                masterById[type].set(s(row.itemId), value);
        }
    }
    const itemNames = {};
    for (const value of npdById.values())
        if (value.erp && !itemNames[`FG|${value.erp}`])
            itemNames[`FG|${value.erp}`] = value.name;
    for (const type of ["PHP", "PLATE"])
        for (const value of masterById[type].values())
            if (value.erp && !itemNames[`${type}|${value.erp}`])
                itemNames[`${type}|${value.erp}`] = value.name;
    // PHP / Plate lines often carry the FG item's ERP in erpCode, so the item master decides.
    const erpFor = (type, itemId, erp) => (type === "FG" ? s(erp) || npdById.get(s(itemId))?.erp : masterById[type].get(s(itemId))?.erp || s(erp)) || "";
    const movements = [];
    // FG jobs started in the app: their whole record counts (printed - loaded - loading wastage).
    // Closed jobs count 0. Cancelled jobs do not count.
    const [appJobRows] = await db.query("SELECT id, transactionNo, masterErp, erpCode, plateScheduledJobId, npdId, closeBy, status FROM `productions` WHERE LEFT(`date`, 10) >= ? AND COALESCE(status, '') <> 'Cancelled'", [APP_START_DATE]);
    const appJobs = new Map();
    for (const job of appJobRows) {
        // Plate / PHP jobs carry the main FG's ERP as Master ERP but make plates / PHP (own ERP
        // differs, or linked as a plate job): never count them as the main FG's boxes (owner, 19-Dec-2026).
        if (isPlateOrPhpJob(job))
            continue;
        const npd = npdById.get(s(job.npdId));
        appJobs.set(s(job.id), { erp: s(job.masterErp) || npd?.erp || "", name: npd?.name || "", ref: s(job.transactionNo), no: s(job.transactionNo).split("/").pop() || s(job.transactionNo), closed: s(job.closeBy).toLowerCase() === "yes" });
    }
    const countedJob = (jobId) => { const job = appJobs.get(s(jobId)); return job && !job.closed ? job : null; };
    if (appJobs.size) {
        const [printRows] = await db.query("SELECT * FROM `production_processing` WHERE machineName LIKE '%rint%' AND productionId IN (?)", [[...appJobs.keys()]]);
        for (const row of printRows) {
            const job = countedJob(row.productionId);
            if (!job)
                continue;
            movements.push({ entity: "production_processing", id: s(row.id), date: s(row.date), itemType: "FG", erp: job.erp || s(row.erp), itemName: s(row.itemName) || job.name, kind: "production", qty: n(row.qty), ref: s(row.jobNo) || job.ref, always: true, bucket: job.no });
        }
    }
    // Receipts. FG Purchase MRRs of any firm but Unit-I (Unit-II, LNKI): each MRR is its own
    // lot (bucket = MRR number), loaded against like a job. Rejection In (and PHP / Plate
    // bought on an FG Purchase MRR) into Unit-II only, in Opening. Never the automatic
    // inter-firm MRRs.
    const [mrrRows] = await db.query(`SELECT * FROM \`material_in\`
     WHERE mrrType IN ('FG Purchase', 'Rejection In') AND date >= ?
       AND COALESCE(status, '') NOT IN ('Cancelled', 'Canceled')
       AND COALESCE(autoGenerated, '') <> 'Yes' AND COALESCE(interFirmFlow, '') <> 'Yes'`, [from]);
    // Owner, 25-Dec-2026: MRR lines left out of live stock (admin, with reason).
    const excluded = new Set();
    try {
        const [ex] = await db.query("SELECT materialInId, erp FROM `live_stock_excluded_mrr`");
        for (const e of ex)
            excluded.add(`${s(e.materialInId)}|${s(e.erp)}`);
    }
    catch { /* table not made yet */ }
    for (const row of mrrRows) {
        const firm = s(row.destinationFirmId) || s(row.firmId);
        const kind = s(row.mrrType) === "Rejection In" ? "receiptRejection" : "receiptPurchase";
        const mrrNo = s(row.transactionNo || row.mrrNo);
        for (const line of arr(row.lines)) {
            const type = sourceOf(line.itemSource);
            if (!type)
                continue;
            const qty = line.invoiceQty != null && s(line.invoiceQty) !== "" ? n(line.invoiceQty) : n(line.qty);
            const purchaseLot = kind === "receiptPurchase" && type === "FG" && !!mrrNo && (!unit1 || firm !== unit1);
            if (!purchaseLot && unit2 && firm && firm !== unit2)
                continue;
            if (excluded.has(`${s(row.id)}|${erpFor(type, line.npdId || line.itemId, line.erpCode)}`))
                continue;
            movements.push({ entity: "material_in", id: s(row.id), date: s(row.date), itemType: type, erp: erpFor(type, line.npdId || line.itemId, line.erpCode), itemName: s(line.itemName), kind, qty, ref: mrrNo, bucket: type === "FG" ? (purchaseLot ? mrrNo : "Opening") : undefined, firmId: purchaseLot ? firm : undefined });
        }
    }
    // Dispatch. FG: loading against an app job (from 17-Nov) counts whatever its date;
    // everything else (opening stock, older jobs, no job) counts after the count only.
    // Linked PHP / Plate on FG slips as before. Unit-I slips are boards / scrap.
    const [slipRows] = await db.query("SELECT * FROM `loading_slips` WHERE date >= ? AND COALESCE(status, '') <> 'Cancelled' AND COALESCE(slipNo, '') NOT LIKE 'LNCB-1/%'", [APP_START_DATE < from ? APP_START_DATE : from]);
    const wastageJobIds = new Set();
    for (const row of slipRows)
        for (const w of arr(row.jobWastage))
            if (s(w.jobId))
                wastageJobIds.add(s(w.jobId));
    const jobErp = new Map();
    if (wastageJobIds.size) {
        const [jobRows] = await db.query("SELECT id, masterErp, erpCode, plateScheduledJobId, npdId FROM `productions` WHERE id IN (?)", [[...wastageJobIds]]);
        for (const job of jobRows) {
            if (isPlateOrPhpJob(job))
                continue;
            const npd = npdById.get(s(job.npdId));
            jobErp.set(s(job.id), { erp: s(job.masterErp) || npd?.erp || "", name: npd?.name || "" });
        }
    }
    for (const row of slipRows) {
        const afterCount = countsAfterCutoff(cutoff, "loading_slips", s(row.id), s(row.date));
        for (const m of slipMovements("loading_slips", row, erpFor, jobErp))
            if (m.itemType !== "FG" && afterCount)
                movements.push(m);
        if (["cancelled", "canceled"].includes(s(row.status).toLowerCase()))
            continue;
        for (const line of arr(row.lines)) {
            if (sourceOf(line.itemSource) !== "FG")
                continue;
            const erp = erpFor("FG", line.itemId, line.erpCode);
            let toJobs = 0;
            for (const a of arr(line.allocations)) {
                if (s(a.sourceType) === "purchase" && s(a.mrrNo)) {
                    toJobs += n(a.qty);
                    movements.push({ entity: "loading_slips", id: s(row.id), date: s(row.date), itemType: "FG", erp, itemName: s(line.itemName), kind: "dispatched", qty: n(a.qty), ref: `${s(row.slipNo)} (${s(a.mrrNo)})`, always: true, bucket: s(a.mrrNo) });
                    continue;
                }
                if (s(a.sourceType) !== "job" || !appJobs.has(s(a.jobId)))
                    continue;
                toJobs += n(a.qty);
                const job = countedJob(a.jobId);
                if (job)
                    movements.push({ entity: "loading_slips", id: s(row.id), date: s(row.date), itemType: "FG", erp: job.erp || erp, itemName: s(line.itemName), kind: "dispatched", qty: n(a.qty), ref: `${s(row.slipNo)} (${job.ref})`, always: true, bucket: job.no });
            }
            const rest = n(line.loadedQty) - toJobs;
            if (afterCount && rest > 0.0001)
                movements.push({ entity: "loading_slips", id: s(row.id), date: s(row.date), itemType: "FG", erp, itemName: s(line.itemName), kind: "dispatched", qty: rest, ref: `${s(row.slipNo)} (old stock)`, bucket: "Opening" });
        }
        for (const w of arr(row.jobWastage)) {
            const isApp = appJobs.has(s(w.jobId));
            const job = countedJob(w.jobId);
            if (isApp && !job)
                continue;
            if (!isApp && !afterCount)
                continue;
            const info = jobErp.get(s(w.jobId));
            movements.push({ entity: "loading_slips", id: s(row.id), date: s(row.date), itemType: "FG", erp: job?.erp || info?.erp || "", itemName: info?.name, kind: "loadingWastage", qty: n(w.qty), ref: `${s(row.slipNo)} (${s(w.jobNo)})`, always: isApp, bucket: job ? job.no : "Opening" });
        }
    }
    // Owner, 17-Dec-2026: wastage entered on the Summary Sheet (Update Wastage) counts as loading wastage.
    try {
        const [sheetRows] = await db.query("SELECT id, transactionNo, summaryWastage, summaryWastageAt, date FROM `productions` WHERE COALESCE(summaryWastage, 0) > 0");
        for (const row of sheetRows) {
            const job = countedJob(row.id);
            if (!job)
                continue;
            movements.push({ entity: "productions", id: s(row.id), date: s(row.summaryWastageAt).slice(0, 10) || s(row.date).slice(0, 10), itemType: "FG", erp: job.erp, itemName: job.name, kind: "loadingWastage", qty: n(row.summaryWastage), ref: `Summary Sheet wastage (${job.ref})`, always: true, bucket: job.no });
        }
    }
    catch { /* column not created yet */ }
    for (const [table, type] of [["php_loading_slips", "PHP"], ["plate_loading_slips", "PLATE"]]) {
        const [rows] = await db.query(`SELECT * FROM \`${table}\` WHERE date >= ? AND COALESCE(status, '') <> 'Cancelled'`, [from]);
        for (const row of rows)
            movements.push(...slipMovements(table, row, erpFor, jobErp));
    }
    // PHP / Plate production: job output since the cutoff.
    const jobOutputs = [];
    for (const [table, type] of [["php_job_master", "PHP"], ["plate_job_master", "PLATE"]]) {
        const [rows] = await db.query(`SELECT * FROM \`${table}\``);
        for (const row of rows) {
            if (s(row.status) === "Cancelled" || s(row.cancelTimestamp))
                continue;
            const master = masterById[type].get(s(row.itemId));
            jobOutputs.push({ entity: table, id: s(row.id), date: s(row.date), itemType: type, erp: master?.erp || s(row.erpCode) || "", itemName: master?.name, output: n(row.productionOutputQty), ref: s(row.transactionNo) });
        }
    }
    // Owner, 28-Dec-2026: FG loading not linked to a job / MRR ("old stock") is taken from Opening only
    // while Opening has stock; the rest comes from the item's purchase MRR lots (oldest first).
    {
        const counts = (m) => m.always || countsAfterCutoff(cutoff, m.entity, m.id, m.date);
        const opening = new Map();
        for (const o of openings)
            if (o.itemType === "FG")
                opening.set(o.erp, (opening.get(o.erp) || 0) + o.qty);
        const lots = new Map();
        const sign = (m) => (m.kind === "dispatched" || m.kind === "loadingWastage" ? -1 : 1);
        for (const m of movements) {
            if (m.itemType !== "FG" || !counts(m))
                continue;
            const bucket = m.bucket || "Opening";
            if (bucket === "Opening") {
                if (!/\(old stock\)$/.test(String(m.ref || "")))
                    opening.set(m.erp, (opening.get(m.erp) || 0) + sign(m) * m.qty);
                continue;
            }
            if (!/\/MRR\//i.test(bucket))
                continue;
            const byLot = lots.get(m.erp) || new Map();
            const lot = byLot.get(bucket) || { qty: 0, date: "" };
            lot.qty += sign(m) * m.qty;
            if (m.kind === "receiptPurchase" && (!lot.date || s(m.date) < lot.date))
                lot.date = s(m.date);
            byLot.set(bucket, lot);
            lots.set(m.erp, byLot);
        }
        const oldStock = movements.filter((m) => m.itemType === "FG" && m.bucket === "Opening" && /\(old stock\)$/.test(String(m.ref || "")) && counts(m)).sort((x, y) => s(x.date).localeCompare(s(y.date)));
        const extra = [];
        for (const m of oldStock) {
            const free = Math.max(0, opening.get(m.erp) || 0);
            let need = m.qty - Math.min(free, m.qty);
            opening.set(m.erp, (opening.get(m.erp) || 0) - Math.min(free, m.qty));
            const byLot = lots.get(m.erp);
            if (need <= 0.0001 || !byLot)
                continue;
            for (const [mrrNo, lot] of [...byLot.entries()].sort((x, y) => x[1].date.localeCompare(y[1].date))) {
                if (need <= 0.0001)
                    break;
                const take = Math.min(need, Math.max(0, lot.qty));
                if (take <= 0.0001)
                    continue;
                lot.qty -= take;
                need -= take;
                m.qty -= take;
                extra.push({ ...m, qty: take, ref: String(m.ref).replace(/\(old stock\)$/, `(${mrrNo})`), bucket: mrrNo, always: true });
            }
            if (need > 0.0001)
                opening.set(m.erp, (opening.get(m.erp) || 0) - need);
        }
        for (let i = movements.length - 1; i >= 0; i--)
            if (movements[i].qty <= 0.0001 && /\(old stock\)$/.test(String(movements[i].ref || "")))
                movements.splice(i, 1);
        movements.push(...extra);
    }
    const rows = computeLiveStock({ cutoff, openings, movements, jobOutputs, itemNames })
        .map((row) => {
        if (row.itemType === "FG")
            return { ...row, company: companyByErp.get(row.erp) || "" };
        // PHP / Plate: party of the box (master ERP) they belong to.
        const master = (row.itemType === "PHP" ? phpRows : plateRows);
        const hit = master.find((m) => s(m.erpItemCode) === row.erp);
        const boxErp = (s(hit?.masterItemNameErpCode).match(/\d{8}/) || [""])[0];
        return { ...row, company: boxErp ? companyByErp.get(boxErp) || "" : "" };
    });
    return { cutoff: { asOn: cutoff.asOn, cutoffDate: cutoff.cutoffDate }, rows, context: { cutoff, erpFor, npdById, jobErp } };
}
export const LIVE_STOCK_SLIP_ENTITIES = ["loading_slips", "php_loading_slips", "plate_loading_slips"];
// Block a slip save that would take any item's live stock (physical count + movements
// since the cutoff) below zero. Only the change made by this save is checked, so an
// item that is already short can still be reduced or left as it is.
export async function checkSlipsAgainstLiveStock(db, entity, incoming) {
    const rowsIn = incoming.filter((row) => row && typeof row === "object" && s(row.id));
    if (!rowsIn.length)
        return [];
    const live = await buildLiveStock(db);
    if (!live.context)
        return [];
    const { cutoff, erpFor, jobErp } = live.context;
    const ids = rowsIn.map((row) => s(row.id));
    const [storedRows] = await db.query(`SELECT * FROM \`${entity}\` WHERE id IN (?)`, [ids]);
    const storedById = new Map(storedRows.map((row) => [s(row.id), row]));
    const missingJobs = new Set();
    for (const row of rowsIn)
        for (const w of arr(row.jobWastage))
            if (s(w.jobId) && !jobErp.has(s(w.jobId)))
                missingJobs.add(s(w.jobId));
    if (missingJobs.size) {
        const [jobRows] = await db.query("SELECT id, masterErp, erpCode, plateScheduledJobId, npdId FROM `productions` WHERE id IN (?)", [[...missingJobs]]);
        for (const job of jobRows) {
            if (isPlateOrPhpJob(job))
                continue;
            const npd = live.context.npdById.get(s(job.npdId));
            jobErp.set(s(job.id), { erp: s(job.masterErp) || npd?.erp || "", name: npd?.name || "" });
        }
    }
    const delta = new Map();
    const names = new Map();
    const add = (movements, sign, table) => {
        for (const m of movements) {
            if (!m.erp || !countsAfterCutoff(cutoff, table, m.id, m.date))
                continue;
            const key = `${m.itemType}|${m.erp}`;
            delta.set(key, (delta.get(key) || 0) + sign * m.qty);
            if (m.itemName && !names.has(key))
                names.set(key, m.itemName);
        }
    };
    for (const row of rowsIn) {
        const stored = storedById.get(s(row.id));
        const next = { ...(stored || {}), ...row };
        add(slipMovements(entity, next, erpFor, jobErp), 1, entity);
        if (stored)
            add(slipMovements(entity, stored, erpFor, jobErp), -1, entity);
    }
    const liveByKey = new Map(live.rows.map((row) => [`${row.itemType}|${row.erp}`, row]));
    const errors = [];
    for (const [key, change] of delta) {
        if (change <= 0.0001)
            continue;
        // Wastage scrap (Corrugated Wastage Scrap, Wastage Scrap Core Pipe) is not in the physical count: never blocked.
        const [, keyErp] = key.split("|");
        if (NO_STOCK_CHECK_ERPS.has(keyErp) || /scrap/i.test(liveByKey.get(key)?.itemName || names.get(key) || ""))
            continue;
        const row = liveByKey.get(key);
        const current = row?.live || 0;
        const after = Math.round((current - change) * 100) / 100;
        if (after >= -0.0001)
            continue;
        const [type, erp] = key.split("|");
        const label = type === "PLATE" ? "Plate" : type;
        errors.push(`${label} ${erp} ${row?.itemName || names.get(key) || ""}: live stock ${current.toLocaleString("en-IN")}, this slip takes ${change.toLocaleString("en-IN")}, which leaves ${after.toLocaleString("en-IN")}.`);
    }
    // FG Purchase lots: a slip may load a purchase only up to what is left of it, and only
    // on a slip of the firm that bought it.
    if (entity === "loading_slips") {
        const lots = new Map(purchaseLotsFromRows(live.rows).map((lot) => [`${lot.mrrNo}|${lot.erp}`, lot]));
        const lotDelta = new Map();
        const addLots = (row, sign) => {
            const firm = s(row?.firmId || row?.orderFirmId);
            for (const line of arr(row?.lines)) {
                if (sourceOf(line.itemSource) !== "FG")
                    continue;
                const erp = erpFor("FG", line.itemId, line.erpCode);
                for (const a of arr(line.allocations)) {
                    if (s(a.sourceType) !== "purchase" || !s(a.mrrNo))
                        continue;
                    const key = `${s(a.mrrNo)}|${erp}`;
                    const entry = lotDelta.get(key) || { qty: 0, firm, itemName: s(line.itemName) };
                    entry.qty += sign * n(a.qty);
                    if (sign > 0)
                        entry.firm = firm;
                    lotDelta.set(key, entry);
                }
            }
        };
        for (const row of rowsIn) {
            const stored = storedById.get(s(row.id));
            addLots({ ...(stored || {}), ...row }, 1);
            if (stored)
                addLots(stored, -1);
        }
        for (const [key, change] of lotDelta) {
            if (change.qty <= 0.0001)
                continue;
            const [mrrNo, erp] = key.split("|");
            const lot = lots.get(key);
            if (!lot) {
                errors.push(`Purchase ${mrrNo}: no stock of FG ${erp} ${change.itemName} on this MRR.`);
                continue;
            }
            if (lot.firmId && change.firm && lot.firmId !== change.firm) {
                errors.push(`Purchase ${mrrNo}: this stock belongs to another firm and can be loaded only on that firm's slips.`);
                continue;
            }
            const after = Math.round((lot.balance - change.qty) * 100) / 100;
            if (after < -0.0001)
                errors.push(`Purchase ${mrrNo} (FG ${erp} ${lot.itemName}): ${lot.balance.toLocaleString("en-IN")} left, this slip takes ${change.qty.toLocaleString("en-IN")}, which leaves ${after.toLocaleString("en-IN")}.`);
        }
    }
    return errors;
}
const NO_STOCK_CHECK_ERPS = new Set(["99010001", "99010004"]);
// FG Purchase lots from the live stock rows: received on the MRR − loaded against it.
export function purchaseLotsFromRows(rows) {
    const lots = new Map();
    for (const row of rows) {
        if (row.itemType !== "FG")
            continue;
        for (const m of row.movements || []) {
            if (!isPurchaseBucket(m.bucket))
                continue;
            const key = `${m.bucket}|${row.erp}`;
            let lot = lots.get(key);
            if (!lot) {
                lot = { erp: row.erp, itemName: row.itemName, mrrNo: s(m.bucket), mrrId: "", firmId: "", date: "", received: 0, loaded: 0, balance: 0 };
                lots.set(key, lot);
            }
            if (m.kind === "receiptPurchase") {
                lot.received += m.qty;
                lot.mrrId = m.id;
                lot.firmId = s(m.firmId) || lot.firmId;
                lot.date = s(m.date).slice(0, 10);
            }
            else if (m.kind === "dispatched" || m.kind === "loadingWastage")
                lot.loaded += m.qty;
        }
    }
    return [...lots.values()].map((lot) => ({ ...lot, received: Math.round(lot.received * 100) / 100, loaded: Math.round(lot.loaded * 100) / 100, balance: Math.round((lot.received - lot.loaded) * 100) / 100 }));
}
export function liveStockErrorMessage(errors) {
    return `Not enough stock (jobs from 17-Nov: printed − loaded − wastage; older stock: physical count as on 26-Nov-2026 5 PM − loaded since). Stock cannot go below zero:\n${errors.join("\n")}\nIf the stock is really there, ask Admin to add an adjustment row in the physical count.`;
}
export function registerLiveStock(app, getPool, getRequestUser, canView) {
    const isAdmin = (user) => s(user?.role) === "Admin";
    app.get("/api/live-stock", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!canView(user))
            return res.status(403).json({ error: "Forbidden" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const { cutoff, rows } = await buildLiveStock(db);
            return res.json({ cutoff, rows });
        }
        catch (error) {
            console.error("[LIVE_STOCK] failed", error.message);
            return res.status(500).json({ error: isAdmin(user) ? `Failed to build live stock: ${error.message}` : "Failed to build live stock" });
        }
    });
    // Any signed-in user: would saving these slips take any item below zero?
    app.post("/api/live-stock/check", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        const entity = s(req.body?.entity);
        if (!LIVE_STOCK_SLIP_ENTITIES.includes(entity))
            return res.status(400).json({ error: "Unknown entity" });
        const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const errors = await checkSlipsAgainstLiveStock(db, entity, rows);
            return res.json({ ok: errors.length === 0, errors, message: errors.length ? liveStockErrorMessage(errors) : "" });
        }
        catch (error) {
            console.error("[LIVE_STOCK] check failed", error.message);
            return res.status(500).json({ error: "Could not check live stock. Please try again." });
        }
    });
    // Admin: correct the output of a PHP / Plate job after it was entered, with a reason.
    // Each change is logged on the job (outputCorrections). A reduction may not take the
    // item's live stock below zero. Jobs made on the corrugator get their output from the
    // FG job's printing, so they are corrected there, not here.
    app.post("/api/live-stock/job-output", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const source = s(req.body?.source).toUpperCase();
        const jobId = s(req.body?.jobId);
        const reason = s(req.body?.reason);
        const newOutput = Number(req.body?.newOutput);
        if (!["PHP", "PLATE"].includes(source) || !jobId)
            return res.status(400).json({ error: "source (PHP / PLATE) and jobId are required" });
        if (!Number.isFinite(newOutput) || newOutput < 0)
            return res.status(400).json({ error: "New output must be 0 or more" });
        if (reason.length < 3)
            return res.status(400).json({ error: "Please give a reason" });
        const table = source === "PHP" ? "php_job_master" : "plate_job_master";
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const [jobRows] = await db.query(`SELECT * FROM \`${table}\` WHERE id = ? LIMIT 1`, [jobId]);
            const job = jobRows[0];
            if (!job)
                return res.status(404).json({ error: "Job not found" });
            if (s(job.status) === "Cancelled" || s(job.cancelTimestamp))
                return res.status(400).json({ error: "This job is cancelled" });
            const linkColumn = source === "PHP" ? "phpScheduledJobId" : "plateScheduledJobId";
            const [linkRows] = await db.query(`SELECT transactionNo FROM \`productions\` WHERE ${linkColumn} = ? AND COALESCE(status, '') <> 'Cancelled' LIMIT 1`, [jobId]);
            if (linkRows.length && s(job.methodology).toUpperCase() === "CORRUGATION") {
                return res.status(400).json({ error: `This job is made on the corrugator: its output comes from the printing of FG job ${s(linkRows[0].transactionNo)}. Correct the printing entry instead.` });
            }
            const oldOutput = n(job.productionOutputQty);
            const round = (value) => Math.round(value * 100) / 100;
            if (round(newOutput) === round(oldOutput))
                return res.status(400).json({ error: "The output is already " + oldOutput });
            // Stock check for a reduction: does this job's output count in live stock?
            if (newOutput < oldOutput) {
                const live = await buildLiveStock(db);
                if (live.context) {
                    const { cutoff } = live.context;
                    const counts = jobId in cutoff.jobBaselines || !s(job.date) || s(job.date).slice(0, 10) > cutoff.cutoffDate;
                    if (counts) {
                        const [masterRows] = await db.query(`SELECT erpItemCode, itemName FROM \`${source === "PHP" ? "php_item_master" : "plate_item_master"}\` WHERE id = ? OR itemId = ? LIMIT 1`, [s(job.itemId), s(job.itemId)]);
                        const erp = s(masterRows[0]?.erpItemCode) || s(job.erpCode);
                        const row = live.rows.find((item) => item.itemType === source && item.erp === erp);
                        const after = round((row?.live || 0) - (oldOutput - newOutput));
                        if (after < -0.0001) {
                            return res.status(400).json({ error: `Live stock of ${erp} ${row?.itemName || ""} is ${(row?.live || 0).toLocaleString("en-IN")}. Reducing this output by ${(oldOutput - newOutput).toLocaleString("en-IN")} would leave ${after.toLocaleString("en-IN")}: some of it has already been loaded.` });
                        }
                    }
                }
            }
            const [columnRows] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'outputCorrections'", [table]);
            if (!Number(columnRows[0]?.n || 0))
                await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`outputCorrections\` LONGTEXT NULL`);
            const now = new Date().toISOString();
            const who = s(user.name || user.userId);
            const log = arr(job.outputCorrections);
            log.push({ at: now, by: who, from: oldOutput, to: round(newOutput), reason: reason.slice(0, 500) });
            await db.query(`UPDATE \`${table}\` SET productionOutputQty = ?, outputCorrections = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?`, [round(newOutput), JSON.stringify(log), who, now, jobId]);
            return res.json({ success: true, from: oldOutput, to: round(newOutput) });
        }
        catch (error) {
            console.error("[LIVE_STOCK] job output change failed", error.message);
            return res.status(500).json({ error: "Could not change the output" });
        }
    });
    // Any signed-in user: one item's live stock with its parts (Production Form).
    app.get("/api/live-stock/item", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        const itemType = (s(req.query.type) || "FG").toUpperCase();
        const erp = s(req.query.erp);
        if (!erp)
            return res.status(400).json({ error: "erp is required" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const { cutoff, rows } = await buildLiveStock(db);
            const row = rows.find((item) => item.itemType === itemType && item.erp === erp);
            const empty = { itemType, erp, itemName: "", opening: 0, production: 0, receiptPurchase: 0, receiptRejection: 0, dispatched: 0, loadingWastage: 0, live: 0 };
            const { movements, ...parts } = row || { ...empty, movements: [] };
            // Printed qty (all dates) of the given jobs, for Production In Progress.
            const jobIds = s(req.query.jobs).split(",").map((id) => id.trim()).filter(Boolean).slice(0, 500);
            const printedByJob = {};
            if (jobIds.length) {
                const [printRows] = await db.query("SELECT productionId, SUM(qty) AS printed FROM `production_processing` WHERE machineName LIKE '%rint%' AND productionId IN (?) GROUP BY productionId", [jobIds]);
                for (const printRow of printRows)
                    printedByJob[s(printRow.productionId)] = n(printRow.printed);
            }
            return res.json({ cutoff, item: parts, printedByJob });
        }
        catch (error) {
            console.error("[LIVE_STOCK] item failed", error.message);
            return res.status(500).json({ error: "Could not load live stock" });
        }
    });
    // Any signed-in user: live stock per item, for the loading screens.
    app.get("/api/live-stock/levels", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const { cutoff, rows } = await buildLiveStock(db);
            return res.json({ cutoff, levels: Object.fromEntries(rows.map((row) => [`${row.itemType}|${row.erp}`, row.live])) });
        }
        catch (error) {
            console.error("[LIVE_STOCK] levels failed", error.message);
            return res.status(500).json({ error: "Could not load live stock" });
        }
    });
    // Any signed-in user: FG Purchase lots (received − loaded) for the loading popup.
    app.get("/api/live-stock/purchase-lots", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            const { rows } = await buildLiveStock(db);
            return res.json({ lots: purchaseLotsFromRows(rows) });
        }
        catch (error) {
            console.error("[LIVE_STOCK] purchase lots failed", error.message);
            return res.status(500).json({ error: "Could not load purchase lots" });
        }
    });
    app.get("/api/live-stock/openings", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!canView(user))
            return res.status(403).json({ error: "Forbidden" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            await ensureTables(db);
            const [rows] = await db.query("SELECT * FROM `physical_stock_openings` ORDER BY asOn DESC, itemType, erp");
            return res.json(rows);
        }
        catch (error) {
            console.error("[LIVE_STOCK] openings failed", error.message);
            return res.status(500).json({ error: "Failed to load openings" });
        }
    });
    // Owner, 22-Dec-2026: Admin edit from the Live Stock page — counted opening of one item,
    // and loading wastage of one slip/job (or Summary Sheet wastage). Every change is logged.
    const ensureEditLog = (db) => db.query("CREATE TABLE IF NOT EXISTS `live_stock_edit_log` (`id` INT AUTO_INCREMENT PRIMARY KEY, `kind` VARCHAR(30), `itemType` VARCHAR(10), `erp` VARCHAR(50), `ref` VARCHAR(255), `oldQty` DOUBLE, `newQty` DOUBLE, `reason` VARCHAR(500), `updatedBy` VARCHAR(255), `updateTimestamp` VARCHAR(64))");
    const who = (user) => s(user?.name || user?.userId || user?.email || "Admin");
    app.get("/api/live-stock/edit-info", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const db = await getPool();
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        try {
            await ensureTables(db);
            await ensureEditLog(db);
            const cutoff = await loadCutoff(db);
            const itemType = s(req.query.itemType).toUpperCase();
            const erp = s(req.query.erp);
            const [rows] = cutoff ? await db.query("SELECT qty FROM `physical_stock_openings` WHERE asOn = ? AND itemType = ? AND erp = ?", [cutoff.asOn, itemType, erp]) : [[]];
            const counted = rows.reduce((t, r) => t + n(r.qty), 0);
            const [log] = await db.query("SELECT kind, ref, oldQty, newQty, reason, updatedBy, updateTimestamp FROM `live_stock_edit_log` WHERE itemType = ? AND erp = ? ORDER BY id DESC LIMIT 20", [itemType, erp]);
            return res.json({ asOn: cutoff?.asOn || "", counted, log });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    app.post("/api/live-stock/exclude-mrr", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const id = s(req.body?.materialInId);
        const erp = s(req.body?.erp);
        const itemType = s(req.body?.itemType).toUpperCase() || "FG";
        const qty = Number(req.body?.qty) || 0;
        const ref = s(req.body?.ref);
        const reason = s(req.body?.reason);
        if (!id || !erp)
            return res.status(400).json({ error: "MRR and ERP are required." });
        if (reason.length < 3)
            return res.status(400).json({ error: "Please give a reason." });
        const db = await getPool();
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        await ensureEditLog(db);
        await db.query("CREATE TABLE IF NOT EXISTS `live_stock_excluded_mrr` (`materialInId` VARCHAR(36) NOT NULL, `erp` VARCHAR(64) NOT NULL, `reason` VARCHAR(500), `updatedBy` VARCHAR(255), `updateTimestamp` VARCHAR(64), PRIMARY KEY (`materialInId`, `erp`))");
        const now = new Date().toISOString();
        const by = who(user);
        await db.query("REPLACE INTO `live_stock_excluded_mrr` (materialInId, erp, reason, updatedBy, updateTimestamp) VALUES (?, ?, ?, ?, ?)", [id, erp, reason, by, now]);
        await db.query("INSERT INTO `live_stock_edit_log` (kind, itemType, erp, ref, oldQty, newQty, reason, updatedBy, updateTimestamp) VALUES ('exclude-mrr', ?, ?, ?, ?, 0, ?, ?, ?)", [itemType, erp, ref || id, qty, reason, by, now]);
        return res.json({ ok: true, old: qty, qty: 0 });
    });
    app.post("/api/live-stock/edit-opening", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const itemType = s(req.body?.itemType).toUpperCase();
        const erp = s(req.body?.erp);
        const qty = Number(req.body?.qty);
        const reason = s(req.body?.reason);
        if (!["FG", "PHP", "PLATE"].includes(itemType) || !erp)
            return res.status(400).json({ error: "Item is required." });
        if (!Number.isFinite(qty) || qty < 0)
            return res.status(400).json({ error: "Enter a qty of 0 or more." });
        if (reason.length < 3)
            return res.status(400).json({ error: "Please give a reason." });
        const db = await getPool();
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        await ensureTables(db);
        await ensureEditLog(db);
        const cutoff = await loadCutoff(db);
        if (!cutoff)
            return res.status(400).json({ error: "No physical count is set." });
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query("SELECT id, qty FROM `physical_stock_openings` WHERE asOn = ? AND itemType = ? AND erp = ? FOR UPDATE", [cutoff.asOn, itemType, erp]);
            const list = rows;
            const old = list.reduce((t, r) => t + n(r.qty), 0);
            const now = new Date().toISOString();
            const by = who(user);
            if (list.length) {
                await conn.query("UPDATE `physical_stock_openings` SET qty = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [qty, by, now, list[0].id]);
                if (list.length > 1)
                    await conn.query("UPDATE `physical_stock_openings` SET qty = 0, updatedBy = ?, updateTimestamp = ? WHERE id IN (?)", [by, now, list.slice(1).map((r) => r.id)]);
            }
            else {
                await conn.query("INSERT INTO `physical_stock_openings` (id, itemType, erp, itemName, qty, asOn, sourceSheet, sourceRow, remarks, updatedBy, updateTimestamp) VALUES (UUID(), ?, ?, ?, ?, ?, 'Edited on Live Stock', '', ?, ?, ?)", [itemType, erp, s(req.body?.itemName).slice(0, 500), qty, cutoff.asOn, reason.slice(0, 255), by, now]);
            }
            await conn.query("INSERT INTO `live_stock_edit_log` (kind, itemType, erp, ref, oldQty, newQty, reason, updatedBy, updateTimestamp) VALUES ('opening', ?, ?, ?, ?, ?, ?, ?, ?)", [itemType, erp, `Count ${cutoff.asOn}`, old, qty, reason.slice(0, 500), by, now]);
            await conn.commit();
            return res.json({ ok: true, old, qty });
        }
        catch (error) {
            await conn.rollback();
            return res.status(500).json({ error: error.message });
        }
        finally {
            conn.release();
        }
    });
    app.post("/api/live-stock/edit-wastage", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const entity = s(req.body?.entity);
        const id = s(req.body?.id);
        const jobNo = s(req.body?.jobNo);
        const erp = s(req.body?.erp);
        const qty = Number(req.body?.qty);
        const reason = s(req.body?.reason);
        if (!id || !["loading_slips", "productions"].includes(entity))
            return res.status(400).json({ error: "Wastage entry is required." });
        if (!Number.isFinite(qty) || qty < 0)
            return res.status(400).json({ error: "Enter a qty of 0 or more." });
        if (reason.length < 3)
            return res.status(400).json({ error: "Please give a reason." });
        const db = await getPool();
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        await ensureEditLog(db);
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const now = new Date().toISOString();
            const by = who(user);
            let old = 0;
            let ref = "";
            if (entity === "productions") {
                const [rows] = await conn.query("SELECT summaryWastage, transactionNo FROM `productions` WHERE id = ? FOR UPDATE", [id]);
                const row = rows[0];
                if (!row)
                    throw new Error("Production not found.");
                old = n(row.summaryWastage);
                ref = `Summary Sheet ${s(row.transactionNo)}`;
                await conn.query("UPDATE `productions` SET summaryWastage = ? WHERE id = ?", [qty, id]);
            }
            else {
                const [rows] = await conn.query("SELECT slipNo, jobWastage FROM `loading_slips` WHERE id = ? FOR UPDATE", [id]);
                const row = rows[0];
                if (!row)
                    throw new Error("Loading slip not found.");
                let list = [];
                try {
                    list = typeof row.jobWastage === "string" ? JSON.parse(row.jobWastage || "[]") : (row.jobWastage || []);
                }
                catch {
                    list = [];
                }
                const idx = list.findIndex((w) => s(w.jobNo) === jobNo);
                if (idx < 0)
                    throw new Error(`Job ${jobNo} not found on this slip.`);
                old = n(list[idx].qty);
                list[idx] = { ...list[idx], qty };
                ref = `${s(row.slipNo)} (${jobNo})`;
                await conn.query("UPDATE `loading_slips` SET jobWastage = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [JSON.stringify(list), by, now, id]);
            }
            await conn.query("INSERT INTO `live_stock_edit_log` (kind, itemType, erp, ref, oldQty, newQty, reason, updatedBy, updateTimestamp) VALUES ('wastage', 'FG', ?, ?, ?, ?, ?, ?, ?)", [erp, ref, old, qty, reason.slice(0, 500), by, now]);
            await conn.commit();
            return res.json({ ok: true, old, qty });
        }
        catch (error) {
            await conn.rollback();
            return res.status(500).json({ error: error.message });
        }
        finally {
            conn.release();
        }
    });
    // Admin: replace the opening rows of the given item types for one count (asOn).
    app.post("/api/live-stock/openings", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const asOn = s(req.body?.asOn);
        const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
        const itemTypes = [...new Set(rows.map((row) => s(row.itemType).toUpperCase()))].filter((type) => ["FG", "PHP", "PLATE"].includes(type));
        if (!asOn || !rows.length || !itemTypes.length)
            return res.status(400).json({ error: "asOn and rows (itemType FG / PHP / PLATE) are required" });
        const db = await getPool();
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        await ensureTables(db);
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query("DELETE FROM `physical_stock_openings` WHERE asOn = ? AND itemType IN (?)", [asOn, itemTypes]);
            const now = new Date().toISOString();
            for (const row of rows) {
                await conn.query("INSERT INTO `physical_stock_openings` (id, itemType, erp, itemName, qty, asOn, sourceSheet, sourceRow, remarks, updatedBy, updateTimestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), s(row.itemType).toUpperCase(), s(row.erp), s(row.itemName).slice(0, 500), n(row.qty), asOn, s(row.sourceSheet).slice(0, 255), s(row.sourceRow).slice(0, 50), s(row.remarks).slice(0, 1000), s(user.name || user.userId), now]);
            }
            await conn.commit();
            return res.json({ success: true, saved: rows.length });
        }
        catch (error) {
            await conn.rollback();
            console.error("[LIVE_STOCK] save openings failed", error.message);
            return res.status(500).json({ error: "Failed to save openings" });
        }
        finally {
            conn.release();
        }
    });
    // Admin: fix the cutoff. Movements dated the cutoff day count only when their id is in
    // postCutoffIds; PHP / Plate job output at this moment becomes the baseline.
    app.post("/api/live-stock/freeze", async (req, res) => {
        const user = await getRequestUser(req);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!isAdmin(user))
            return res.status(403).json({ error: "Admin only" });
        const asOn = s(req.body?.asOn);
        const cutoffDate = s(req.body?.cutoffDate);
        const post = (req.body?.postCutoffIds || {});
        if (!asOn || !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate))
            return res.status(400).json({ error: "asOn and cutoffDate (YYYY-MM-DD) are required" });
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "DB connection not available" });
            await ensureTables(db);
            const preCutoffIds = {};
            const sameDay = [
                ["production_processing", "SELECT id FROM `production_processing` WHERE date = ?"],
                ["loading_slips", "SELECT id FROM `loading_slips` WHERE date = ?"],
                ["php_loading_slips", "SELECT id FROM `php_loading_slips` WHERE date = ?"],
                ["plate_loading_slips", "SELECT id FROM `plate_loading_slips` WHERE date = ?"],
                ["material_in", "SELECT id FROM `material_in` WHERE date = ?"],
            ];
            for (const [entity, sql] of sameDay) {
                const [rows] = await db.query(sql, [cutoffDate]);
                const after = new Set((post[entity] || []).map((id) => s(id)));
                preCutoffIds[entity] = rows.map((row) => s(row.id)).filter((id) => !after.has(id));
            }
            const jobBaselines = {};
            for (const table of ["php_job_master", "plate_job_master"]) {
                const [rows] = await db.query(`SELECT id, productionOutputQty FROM \`${table}\` WHERE date <= ?`, [cutoffDate]);
                for (const row of rows)
                    jobBaselines[s(row.id)] = n(row.productionOutputQty);
            }
            const now = new Date().toISOString();
            await db.query("INSERT INTO `live_stock_cutoffs` (id, asOn, cutoffDate, preCutoffIds, jobBaselines, updatedBy, updateTimestamp) VALUES (?, ?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), asOn, cutoffDate, JSON.stringify(preCutoffIds), JSON.stringify(jobBaselines), s(user.name || user.userId), now]);
            return res.json({ success: true, preCutoffCounts: Object.fromEntries(Object.entries(preCutoffIds).map(([key, ids]) => [key, ids.length])), jobBaselines: Object.keys(jobBaselines).length });
        }
        catch (error) {
            console.error("[LIVE_STOCK] freeze failed", error.message);
            return res.status(500).json({ error: "Failed to save the cutoff" });
        }
    });
}
