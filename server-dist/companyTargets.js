import { ensureSalesAnalysisTable } from "./salesAnalysis.js";
import { ensureReceiptTable } from "./salesReceipts.js";
import { duesOn, ensureOpeningTable, openingKey, openingsOn, prepareOpenings, saveOpenings } from "./salesOpenings.js";
export const TARGET_GROUPS = { "LNKI-LNCB": ["Unit-I", "Unit-II", "LNKI"], LNPI: ["LNPI"] };
/** Targets are kept from this month on. */
export const FIRST_TARGET_MONTH = "2026-12";
const s = (value) => String(value ?? "").trim();
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
export const isMonth = (value) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
export const addMonths = (month, count) => {
    const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
};
const monthsBetween = (from, to) => {
    const out = [];
    for (let month = from; month <= to && out.length < 240; month = addMonths(month, 1))
        out.push(month);
    return out;
};
const indiaToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
/** Names are matched on letters and digits only (a comma or space makes no difference). */
export const nameKey = (value) => s(value).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
// The group's own firms are not customers with a target.
const OWN_FIRMS = ["laxminarayancorrugatedboards", "laxminarayankraftindustries", "laxminarayanpackagingindustries"];
/** Own firms of each group: sales between them are never counted in that group. */
const GROUP_FIRMS = { "LNKI-LNCB": ["laxminarayancorrugatedboards", "laxminarayankraftindustries"], LNPI: ["laxminarayanpackagingindustries"] };
/**
 * Related parties (owner, 18-Dec-2026, as the old Sales Analysis sheet): the group firms by name, plus every company
 * marked Related Party = Yes in Companies Master (first set for Pawan Kraft, Purbanchal and Megha Trading). The old
 * LNKI-LNCB REPORT keeps them for dues and collections (dealing person "FIRM"); the old SALES TRACKER leaves them out.
 */
const isOwnFirm = (key) => OWN_FIRMS.some((firm) => key.startsWith(firm));
const relatedOf = (base, name) => { const key = nameKey(name); return isOwnFirm(key) || s(base.byName.get(key)?.relatedParty) === "Yes"; };
export const DEFAULT_SETTINGS = {
    avg: { mode: "last", months: 3, from: "", to: "" }, auto: { mode: "last", months: 12, from: "", to: "" },
    increase: 0, withGst: true, creditNotes: true, zeroMonths: "zero", roundTo: 0, whenEmpty: "auto", carry: true,
};
/** Checks the settings form; throws a readable message. */
export function parseTargetSettings(body) {
    const period = (value, label) => {
        if (value?.mode === "fixed") {
            const from = s(value.from);
            const to = s(value.to);
            if (!isMonth(from) || !isMonth(to))
                throw new Error(`${label}: choose the From and To month.`);
            if (from > to)
                throw new Error(`${label}: From month is after To month.`);
            if (monthsBetween(from, to).length > 24)
                throw new Error(`${label}: choose up to 24 months.`);
            return { mode: "fixed", months: 0, from, to };
        }
        const months = Number(value?.months);
        if (!Number.isInteger(months) || months < 1 || months > 24)
            throw new Error(`${label}: months must be 1 to 24.`);
        return { mode: "last", months, from: "", to: "" };
    };
    const increase = Number(body?.increase ?? 0);
    if (!Number.isFinite(increase) || increase < -100 || increase > 500)
        throw new Error("Increase must be between -100 and 500 %.");
    const roundTo = Number(body?.roundTo ?? 0);
    if (![0, 1000, 5000, 10000].includes(roundTo))
        throw new Error("Round off is not valid.");
    return {
        avg: period(body?.avg, "Avg Sales"), auto: period(body?.auto, "Automated Target"), increase: round2(increase), roundTo,
        withGst: body?.withGst !== false, creditNotes: body?.creditNotes !== false,
        zeroMonths: body?.zeroMonths === "skip" ? "skip" : "zero", whenEmpty: body?.whenEmpty === "zero" ? "zero" : "auto", carry: body?.carry !== false,
    };
}
/**
 * Months a period covers for a target month. The running month is never averaged, and months before
 * the first sales data are left out (not counted as zero).
 */
export function periodMonths(period, month, currentMonth, dataStart) {
    const lastFull = addMonths(currentMonth, -1);
    const before = addMonths(month, -1);
    const end = [period.mode === "fixed" ? period.to : before, lastFull].sort()[0];
    const start = period.mode === "fixed" ? period.from : addMonths(end, 1 - period.months);
    const asked = period.mode === "fixed" ? monthsBetween(period.from, period.to).length : period.months;
    const months = dataStart ? monthsBetween(start > dataStart ? start : dataStart, end) : [];
    return { months, asked };
}
const average = (sales, months, zeroMonths) => {
    const values = months.map((month) => sales.get(month) || 0);
    const count = zeroMonths === "skip" ? values.filter((value) => Math.abs(value) > 0.004).length : values.length;
    // More returns than sales in the whole period: no negative average.
    return count ? Math.max(0, round2(values.reduce((sum, value) => sum + value, 0) / count)) : 0;
};
export function automatedTarget(sales, months, settings) {
    const value = average(sales, months, settings.zeroMonths) * (1 + settings.increase / 100);
    return settings.roundTo ? Math.round(value / settings.roundTo) * settings.roundTo : round2(value);
}
export const finalTarget = (manual, automated, settings) => (manual !== null ? manual : settings.whenEmpty === "auto" ? automated : 0);
/** Monday to Saturday days of a month; passed = those before today. */
export function workingDays(month, today) {
    const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    let total = 0;
    let passed = 0;
    for (let day = 1; day <= days; day += 1) {
        const date = `${month}-${String(day).padStart(2, "0")}`;
        if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0)
            continue;
        total += 1;
        if (date < today)
            passed += 1;
    }
    return { total, passed, left: total - passed };
}
let tablesReady = null;
export function ensureCompanyTargetTables(db) {
    if (!tablesReady) {
        tablesReady = (async () => {
            // rowKey = "c:<companies.id>", or "p:<name key>" for a Tally party that is not in Companies Master.
            await db.query(`CREATE TABLE IF NOT EXISTS \`companytargets\` (
        \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`grp\` VARCHAR(20) NOT NULL, \`month\` CHAR(7) NOT NULL, \`rowKey\` VARCHAR(191) NOT NULL,
        \`companyId\` VARCHAR(36) NULL, \`companyName\` VARCHAR(255) NOT NULL, \`dealingPerson\` VARCHAR(255) NULL,
        \`manualTarget\` DECIMAL(15,2) NULL, \`avgSales\` DECIMAL(15,2) NULL, \`automatedTarget\` DECIMAL(15,2) NULL, \`target\` DECIMAL(15,2) NULL,
        \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL,
        UNIQUE KEY \`uq_companytargets\` (\`grp\`, \`month\`, \`rowKey\`), KEY \`idx_companytargets_company\` (\`companyId\`)
      ) DEFAULT CHARSET=utf8mb4`);
            await db.query("CREATE TABLE IF NOT EXISTS `companytargetmonths` (`grp` VARCHAR(20) NOT NULL, `month` CHAR(7) NOT NULL, `lockedAt` VARCHAR(40) NOT NULL, PRIMARY KEY (`grp`, `month`)) DEFAULT CHARSET=utf8mb4");
            await db.query("CREATE TABLE IF NOT EXISTS `companytargetsettings` (`grp` VARCHAR(20) NOT NULL, `effectiveFrom` CHAR(7) NOT NULL, `settings` TEXT NOT NULL, `updatedBy` VARCHAR(255) NULL, `updatedAt` VARCHAR(40) NULL, PRIMARY KEY (`grp`, `effectiveFrom`)) DEFAULT CHARSET=utf8mb4");
            await db.query("CREATE TABLE IF NOT EXISTS `companytargetlog` (`id` BIGINT AUTO_INCREMENT PRIMARY KEY, `at` VARCHAR(40) NOT NULL, `byUser` VARCHAR(255) NULL, `grp` VARCHAR(20) NOT NULL, `month` CHAR(7) NOT NULL, `kind` VARCHAR(10) NOT NULL, `companyName` VARCHAR(255) NULL, `oldValue` TEXT NULL, `newValue` TEXT NULL, KEY `idx_companytargetlog` (`grp`, `kind`, `id`)) DEFAULT CHARSET=utf8mb4");
            // Related Party in Companies Master (owner, 18-Dec-2026). Added once; the three parties of the old sheet's list are set to Yes then.
            // The column may already have been added by the server's column check, so a log row marks that the seed was done.
            const [col] = await db.query("SHOW COLUMNS FROM `companies` LIKE 'relatedParty'");
            if (!col.length)
                await db.query("ALTER TABLE `companies` ADD COLUMN `relatedParty` VARCHAR(5) NULL");
            const [seeded] = await db.query("SELECT 1 FROM `companytargetlog` WHERE kind = 'relseed' LIMIT 1");
            if (!seeded.length) {
                await db.query("UPDATE `companies` SET relatedParty = 'Yes' WHERE UPPER(name) LIKE '%PAWAN KRAFT PAPER%' OR UPPER(name) LIKE '%PURBANCHAL PAPER%' OR UPPER(name) LIKE '%MEGHA TRADING%'");
                await db.query("INSERT INTO `companytargetlog` (`at`, `byUser`, `grp`, `month`, `kind`, `companyName`) VALUES (?, 'system', 'ALL', '2026-12', 'relseed', 'Related Party first set')", [new Date().toISOString()]);
            }
        })().catch((error) => { tablesReady = null; throw error; });
    }
    return tablesReady;
}
/** Everything of one group that does not depend on the settings. */
async function loadBase(db, group, today) {
    const [raw] = await db.query(`SELECT entryType AS type, DATE_FORMAT(voucherDate, '%Y-%m') AS month, party, SUM(voucherTotal) AS gst, SUM(itemValue) AS basic,
      SUM(IF(voucherDate < ?, voucherTotal, 0)) AS gstY, SUM(IF(voucherDate < ?, itemValue, 0)) AS basicY
     FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL GROUP BY type, month, party`, [today, today, TARGET_GROUPS[group]]);
    const [companies] = await db.query("SELECT id, name, salesPerson, reffPerson, active, relatedParty FROM `companies`");
    const byName = new Map();
    for (const company of companies) {
        const key = nameKey(company.name);
        const other = byName.get(key);
        if (key && (!other || (other.active === "No" && company.active !== "No")))
            byName.set(key, company);
    }
    const rows = raw;
    return { raw: rows, companies: companies, byName, dataStart: rows.map((row) => row.month).sort()[0] || "" };
}
/** `group` given: only that group's own firms are left out, so sister firms show as related parties (dues pages). */
function partiesOf(base, settings, group) {
    const parties = new Map();
    const own = (key) => (group ? GROUP_FIRMS[group] : OWN_FIRMS).some((firm) => key.startsWith(firm));
    const of = (name) => {
        const key = nameKey(name);
        if (!key || own(key))
            return null;
        const company = base.byName.get(key);
        const rowKey = company ? `c:${company.id}` : `p:${key}`.slice(0, 191);
        let party = parties.get(rowKey);
        if (!party) {
            party = { rowKey, companyId: company ? String(company.id) : null, name: s(company?.name) || s(name), person: s(company?.salesPerson), ref: s(company?.reffPerson), inMaster: Boolean(company), related: isOwnFirm(key) || s(company?.relatedParty) === "Yes", sales: new Map(), toYesterday: new Map() };
            parties.set(rowKey, party);
        }
        return party;
    };
    for (const company of base.companies)
        of(company.name); // every company, active or not (owner)
    for (const row of base.raw) {
        const credit = row.type === "Credit Note";
        if (credit && !settings.creditNotes)
            continue;
        const party = of(row.party);
        if (!party)
            continue;
        const sign = credit ? -1 : 1;
        party.sales.set(row.month, (party.sales.get(row.month) || 0) + sign * Number(settings.withGst ? row.gst : row.basic));
        party.toYesterday.set(row.month, (party.toYesterday.get(row.month) || 0) + sign * Number(settings.withGst ? row.gstY : row.basicY));
    }
    return { parties, of };
}
async function loadSettings(db, group) {
    const [rows] = await db.query("SELECT effectiveFrom, settings, updatedBy, updatedAt FROM `companytargetsettings` WHERE grp = ? ORDER BY effectiveFrom", [group]);
    return rows.map((row) => ({ effectiveFrom: s(row.effectiveFrom), settings: { ...DEFAULT_SETTINGS, ...JSON.parse(row.settings) }, updatedBy: s(row.updatedBy), updatedAt: s(row.updatedAt) }));
}
const settingsFor = (versions, month) => [...versions].reverse().find((version) => version.effectiveFrom <= month)?.settings || DEFAULT_SETTINGS;
/**
 * Live figures of one month for every company of the group. `stored` = decided rows up to this month,
 * oldest first: the month's own row counts, else (carry) the last one before it. A row without an
 * amount but with updatedAt was cleared by hand, so nothing is carried over it.
 */
function buildMonth(base, stored, settings, month, today) {
    const currentMonth = today.slice(0, 7);
    const { parties, of } = partiesOf(base, settings);
    const manual = new Map();
    for (const row of stored) {
        if (row.month !== month && !settings.carry)
            continue;
        // A party typed before it was in Companies Master follows its name into the master.
        let party = parties.get(row.rowKey) || (row.companyId ? null : of(row.companyName));
        if (!party) {
            const master = base.companies.find((company) => String(company.id) === row.companyId);
            party = { rowKey: row.rowKey, companyId: row.companyId, name: row.companyName, person: s(master?.salesPerson || row.dealingPerson), ref: s(master?.reffPerson), inMaster: Boolean(row.companyId), related: relatedOf(base, row.companyName), sales: new Map(), toYesterday: new Map() };
            parties.set(party.rowKey, party);
        }
        const other = manual.get(party.rowKey);
        if (!other || other.month !== row.month || row.rowKey === party.rowKey)
            manual.set(party.rowKey, row);
    }
    const avgPeriod = periodMonths(settings.avg, month, currentMonth, base.dataStart);
    const autoPeriod = periodMonths(settings.auto, month, currentMonth, base.dataStart);
    const lastMonth = addMonths(month, -1);
    const rows = Array.from(parties.values()).map((party) => {
        const row = manual.get(party.rowKey);
        const manualTarget = row && row.manualTarget !== null ? Number(row.manualTarget) : null;
        const automated = automatedTarget(party.sales, autoPeriod.months, settings);
        const target = finalTarget(manualTarget, automated, settings);
        const sales = round2(party.sales.get(month) || 0);
        return {
            key: party.rowKey, companyId: party.companyId, company: party.name, person: party.person, ref: party.ref, inMaster: party.inMaster,
            lastMonth: round2(party.sales.get(lastMonth) || 0), avgSales: average(party.sales, avgPeriod.months, settings.zeroMonths), automated, manual: manualTarget, target,
            carriedFrom: manualTarget !== null && row.month !== month ? s(row.month) : "",
            sales, salesToYesterday: round2(party.toYesterday.get(month) || 0), updatedBy: s(row?.updatedBy), updatedAt: s(row?.updatedAt),
        };
    });
    return { rows, avgPeriod, autoPeriod };
}
const storedUpTo = async (db, group, month) => (await db.query("SELECT * FROM `companytargets` WHERE grp = ? AND month <= ? AND (month = ? OR manualTarget IS NOT NULL OR updatedAt IS NOT NULL) ORDER BY month, id", [group, month, month]))[0];
/** Stores the figures of every finished month that is not locked yet. */
async function lockFinishedMonths(db, group, today, base, versions) {
    const finished = monthsBetween(FIRST_TARGET_MONTH, addMonths(today.slice(0, 7), -1));
    if (!finished.length)
        return;
    const [locked] = await db.query("SELECT month FROM `companytargetmonths` WHERE grp = ?", [group]);
    const done = new Set(locked.map((row) => s(row.month)));
    for (const month of finished.filter((entry) => !done.has(entry))) {
        const { rows } = buildMonth(base, await storedUpTo(db, group, month), settingsFor(versions, month), month, today);
        const keep = rows.filter((row) => row.manual !== null || row.target || row.avgSales || row.automated);
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const [mine] = await conn.query("INSERT IGNORE INTO `companytargetmonths` (grp, month, lockedAt) VALUES (?, ?, ?)", [group, month, new Date().toISOString()]);
            if (mine.affectedRows && keep.length) {
                await conn.query("INSERT INTO `companytargets` (grp, month, rowKey, companyId, companyName, dealingPerson, manualTarget, avgSales, automatedTarget, target, updatedBy, updatedAt) VALUES ? ON DUPLICATE KEY UPDATE dealingPerson = VALUES(dealingPerson), avgSales = VALUES(avgSales), automatedTarget = VALUES(automatedTarget), target = VALUES(target)", [keep.map((row) => [group, month, row.key, row.companyId, row.company.slice(0, 255), row.person || null, row.manual, row.avgSales, row.automated, row.target, row.updatedBy || null, row.updatedAt || null])]);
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
    }
}
/** Targets of a month as the Targets page shows them (locked months as they were stored). */
async function monthTargets(db, group, month, today) {
    const [base, versions] = await Promise.all([loadBase(db, group, today), loadSettings(db, group)]);
    await lockFinishedMonths(db, group, today, base, versions);
    const settings = settingsFor(versions, month);
    const stored = await storedUpTo(db, group, month);
    const built = buildMonth(base, stored, settings, month, today);
    const locked = month < today.slice(0, 7);
    let rows = built.rows;
    if (month < FIRST_TARGET_MONTH)
        rows = rows.map((row) => ({ ...row, target: 0 }));
    else if (locked) {
        const kept = new Map(stored.filter((row) => row.month === month).map((row) => [s(row.rowKey), row]));
        rows = rows.map((row) => {
            const old = kept.get(row.key);
            return { ...row, person: old ? s(old.dealingPerson) : row.person, avgSales: Number(old?.avgSales || 0), automated: Number(old?.automatedTarget || 0), target: Number(old?.target || 0) };
        });
    }
    return { base, settings, built, locked, rows };
}
const isDate = (value) => /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const lastDay = (month) => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
/** 1 April of the financial year of a date. */
export const yearStart = (date) => `${Number(date.slice(5, 7)) >= 4 ? date.slice(0, 4) : Number(date.slice(0, 4)) - 1}-04-01`;
export function registerCompanyTargets(app, deps) {
    class BadRequest extends Error {
    }
    class Forbidden extends Error {
    }
    const handle = (run) => async (req, res) => {
        try {
            const user = await deps.getRequestUser(req);
            if (!deps.canView(user))
                return res.status(403).json({ error: "Not allowed." });
            const db = await deps.getPool();
            if (!db)
                return res.status(500).json({ error: "DB connection not available" });
            await ensureSalesAnalysisTable(db);
            await ensureCompanyTargetTables(db);
            return res.json(await run(db, req, user));
        }
        catch (error) {
            return res.status(error instanceof BadRequest ? 400 : error instanceof Forbidden ? 403 : 500).json({ error: error.message });
        }
    };
    const groupOf = (value) => { const group = s(value); if (!TARGET_GROUPS[group])
        throw new BadRequest("Group is not valid."); return group; };
    const byName = (user) => s(user?.name || user?.userId || user?.email).slice(0, 255);
    // Whose data (owner, 18-Dec-2026): an Admin sees every company; anyone else only the companies whose Sales Person in
    // Companies Master is the dealing person set on their user (first name: Bikram Barman = BIKRAM). No dealing person = none.
    const personKey = (value) => { const first = s(value).toUpperCase().split(/\s+/)[0] || ""; if (first === "BANAJIT")
        return "BANJIT"; return first === "PARTY" ? "PARTY WITHOUT ORDER" : first; };
    const scopeOf = (user) => (user?.role === "Admin" ? null : personKey(user?.dealingPerson));
    const mine = (scope, person) => scope === null || (Boolean(scope) && personKey(person) === scope);
    const adminOnly = (user) => { if (user?.role !== "Admin")
        throw new Forbidden("Only Admins can open this."); };
    /** Company keys ("c:<id>") of the user's customers; null = all (Admin). */
    const myKeys = async (db, user) => {
        const scope = scopeOf(user);
        if (scope === null)
            return null;
        if (!scope)
            return new Set();
        const [rows] = await db.query("SELECT id, salesPerson FROM `companies`");
        return new Set(rows.filter((row) => personKey(row.salesPerson) === scope).map((row) => `c:${row.id}`));
    };
    const mustBeMine = async (db, user, key) => {
        const keys = await myKeys(db, user);
        if (keys && !keys.has(key))
            throw new Forbidden("This company is not one of your customers.");
    };
    app.get("/api/company-targets", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const group = groupOf(req.query.group);
        const today = indiaToday();
        const currentMonth = today.slice(0, 7);
        const month = s(req.query.month) || currentMonth;
        const maxMonth = addMonths(currentMonth, 12);
        if (!isMonth(month) || month < FIRST_TARGET_MONTH || month > maxMonth)
            throw new BadRequest(`Choose a month from ${FIRST_TARGET_MONTH} to ${maxMonth}.`);
        const { base, settings, built, locked, rows } = await monthTargets(db, group, month, today);
        return {
            group, month, currentMonth, firstMonth: FIRST_TARGET_MONTH, maxMonth, locked, settings, dataStart: base.dataStart, avgPeriod: built.avgPeriod, autoPeriod: built.autoPeriod,
            days: workingDays(month, today), rows,
        };
    }));
    // Manual targets. null = blank (the settings decide), 0 = no target.
    app.post("/api/company-targets", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const group = groupOf(req.body?.group);
        const month = s(req.body?.month);
        const currentMonth = indiaToday().slice(0, 7);
        if (!isMonth(month) || month > addMonths(currentMonth, 12))
            throw new BadRequest("Month is not valid.");
        if (month < currentMonth || month < FIRST_TARGET_MONTH)
            throw new BadRequest("This month is over, so its targets are locked.");
        const sent = Array.isArray(req.body?.rows) ? req.body.rows : [];
        if (!sent.length || sent.length > 5000)
            throw new BadRequest("No targets received.");
        const today = indiaToday();
        const [base, versions] = await Promise.all([loadBase(db, group, today), loadSettings(db, group)]);
        const known = new Map(buildMonth(base, await storedUpTo(db, group, month), settingsFor(versions, month), month, today).rows.map((row) => [row.key, row]));
        const changes = new Map();
        for (const entry of sent) {
            const row = known.get(s(entry?.key));
            if (!row)
                throw new BadRequest("A company in the list was not found. Refresh and try again.");
            const value = entry.manual === null || entry.manual === "" || entry.manual === undefined ? null : Number(entry.manual);
            if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1e12))
                throw new BadRequest(`${row.company}: target is not a valid amount.`);
            const next = value === null ? null : round2(value);
            if (next !== row.manual)
                changes.set(row.key, { row, value: next });
        }
        if (!changes.size)
            return { ok: true, saved: 0 };
        const at = new Date().toISOString();
        const by = byName(user);
        const list = Array.from(changes.values());
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query("INSERT INTO `companytargets` (grp, month, rowKey, companyId, companyName, dealingPerson, manualTarget, updatedBy, updatedAt) VALUES ? ON DUPLICATE KEY UPDATE companyName = VALUES(companyName), dealingPerson = VALUES(dealingPerson), manualTarget = VALUES(manualTarget), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)", [list.map(({ row, value }) => [group, month, row.key, row.companyId, row.company.slice(0, 255), row.person || null, value, by, at])]);
            await conn.query("INSERT INTO `companytargetlog` (at, byUser, grp, month, kind, companyName, oldValue, newValue) VALUES ?", [list.map(({ row, value }) => [at, by, group, month, "target", row.company.slice(0, 255), row.manual === null ? null : String(row.manual), value === null ? null : String(value)])]);
            await conn.commit();
        }
        catch (error) {
            await conn.rollback().catch(() => undefined);
            throw error;
        }
        finally {
            conn.release();
        }
        return { ok: true, saved: changes.size };
    }));
    // Sales report (owner, 18-Dec-2026): every company of a group with its target, sales and collections as on a date.
    app.get("/api/sales-report", deps.requireAuth, handle(async (db, req, user) => {
        const group = groupOf(req.query.group || "LNKI-LNCB");
        const today = indiaToday();
        const date = s(req.query.date) || today;
        if (!isDate(date) || date > today || date < "2025-04-01")
            throw new BadRequest("Choose a date from 01-04-2025 to today.");
        const asked = [].concat(req.query.firm ?? []).map(s);
        const firms = TARGET_GROUPS[group].filter((firm) => !asked.length || asked.includes(firm));
        if (!firms.length)
            throw new BadRequest("Firm is not valid.");
        const month = date.slice(0, 7);
        const { base, settings, rows } = await monthTargets(db, group, month, today);
        const previous = addMonths(month, -1);
        const from = yearStart(date);
        const amount = settings.withGst ? "voucherTotal" : "itemValue";
        const [sums] = await db.query(`SELECT party, entryType AS type,
        SUM(IF(voucherDate BETWEEN ? AND ?, ${amount}, 0)) AS monthSales, SUM(IF(voucherDate >= ? AND voucherDate < ?, ${amount}, 0)) AS toYesterday,
        SUM(IF(voucherDate = ?, ${amount}, 0)) AS day, SUM(IF(voucherDate BETWEEN ? AND ?, ${amount}, 0)) AS lastMonth, SUM(IF(voucherDate >= ?, ${amount}, 0)) AS ytd
       FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL AND voucherDate BETWEEN ? AND ? GROUP BY party, entryType`, [`${month}-01`, date, `${month}-01`, date, date, `${previous}-01`, lastDay(previous), from, firms, [from, `${previous}-01`].sort()[0], date]);
        await ensureReceiptTable(db);
        // Collections: by company for the whole group, as the old reports (round 1: the LNKI-LNCB source has no firm column).
        const [collected] = await db.query(`SELECT party, SUM(IF(receiptDate = ?, collection, 0)) AS colDay, SUM(IF(receiptDate >= ?, collection, 0)) AS colMonth, SUM(collection) AS colYtd
       FROM \`salesreceipts\` WHERE grp = ? AND receiptDate BETWEEN ? AND ? GROUP BY party`, [date, `${month}-01`, group, from, date]);
        const [[latest]] = await db.query("SELECT DATE_FORMAT(MAX(receiptDate), '%Y-%m-%d') AS last, MAX(syncedAt) AS synced FROM `salesreceipts` WHERE grp = ?", [group]);
        const { of } = partiesOf(base, settings, group); // sister firms stay, as related parties (old report "FIRM" rows)
        const blank = { monthSales: 0, toYesterday: 0, day: 0, lastMonth: 0, ytd: 0, colDay: 0, colMonth: 0, colYtd: 0, avgSales: 0, months: new Array(12).fill(0) };
        const byKey = new Map(rows.map((row) => [row.key, { key: row.key, company: row.company, person: row.person, ref: row.ref, inMaster: row.inMaster, related: relatedOf(base, row.company), target: row.target, ...blank, months: new Array(12).fill(0), avgSales: round2(Number(row.avgSales || 0)) }]));
        const fields = ["monthSales", "toYesterday", "day", "lastMonth", "ytd"];
        for (const line of sums) {
            if (line.type === "Credit Note" && !settings.creditNotes)
                continue;
            const party = of(line.party);
            if (!party)
                continue;
            let row = byKey.get(party.rowKey);
            if (!row) {
                row = { key: party.rowKey, company: party.name, person: party.person, ref: party.ref, inMaster: party.inMaster, related: party.related, target: 0, ...blank, months: new Array(12).fill(0) };
                byKey.set(party.rowKey, row);
            }
            const sign = line.type === "Credit Note" ? -1 : 1;
            for (const field of fields)
                row[field] = round2(row[field] + sign * Number(line[field] || 0));
        }
        // Month on month (owner, 18-Dec-2026, old "TOP 30 COMPANIES MONTH ON MONTH SALE"): every month of the financial year up to the date.
        const [monthly] = await db.query(`SELECT party, entryType AS type, MONTH(voucherDate) AS m, SUM(${amount}) AS total FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL AND voucherDate BETWEEN ? AND ? GROUP BY party, entryType, m`, [firms, from, date]);
        for (const line of monthly) {
            if (line.type === "Credit Note" && !settings.creditNotes)
                continue;
            const party = of(line.party);
            if (!party)
                continue;
            let row = byKey.get(party.rowKey);
            if (!row) {
                row = { key: party.rowKey, company: party.name, person: party.person, ref: party.ref, inMaster: party.inMaster, related: party.related, target: 0, ...blank, months: new Array(12).fill(0) };
                byKey.set(party.rowKey, row);
            }
            const index = (Number(line.m) + 8) % 12; // April = 0
            row.months[index] = round2(row.months[index] + (line.type === "Credit Note" ? -1 : 1) * Number(line.total || 0));
        }
        for (const line of collected) {
            const party = of(line.party);
            if (!party)
                continue;
            let row = byKey.get(party.rowKey);
            if (!row) {
                row = { key: party.rowKey, company: party.name, person: party.person, ref: party.ref, inMaster: party.inMaster, related: party.related, target: 0, ...blank, months: new Array(12).fill(0) };
                byKey.set(party.rowKey, row);
            }
            for (const field of ["colDay", "colMonth", "colYtd"])
                row[field] = round2(row[field] + Number(line[field] || 0));
        }
        // Dues (owner, 18-Dec-2026): for the whole group, from the latest opening balance on or before the date.
        const own = (key) => GROUP_FIRMS[group].some((firm) => key.startsWith(firm)); // only the group's own firms
        const [termRows] = await db.query("SELECT name, paymentTerms FROM `companies`");
        const terms = new Map();
        for (const row of termRows) {
            const days = parseInt(s(row.paymentTerms), 10);
            if (Number.isFinite(days))
                terms.set(openingKey(row.name), days);
        }
        const due = await duesOn(db, { group, firms: TARGET_GROUPS[group], date, openings: await openingsOn(db, group, date), termsOf: (key) => terms.get(key) ?? 0, own });
        if (due.ready) {
            const zero = { dues: 0, notDue: 0, overdue: 0, overdue7: 0, onAccount: 0 };
            for (const row of byKey.values())
                Object.assign(row, zero);
            for (const [key, value] of due.rows) {
                const party = of(value.name);
                if (!party)
                    continue;
                let row = byKey.get(party.rowKey);
                if (!row) {
                    row = { key: party.rowKey, company: party.name, person: party.person, ref: party.ref, inMaster: party.inMaster, related: party.related, target: 0, ...blank, ...zero, months: new Array(12).fill(0) };
                    byKey.set(party.rowKey, row);
                }
                for (const field of ["dues", "notDue", "overdue", "overdue7", "onAccount"])
                    row[field] = round2((row[field] || 0) + value[field]);
                row.terms = value.terms;
            }
        }
        // Contacts for the Overdue List (Companies Master).
        const [contacts] = await db.query("SELECT id, contactPerson, contactNumber, email, priority FROM `companies`");
        const contactOf = new Map(contacts.map((row) => [`c:${row.id}`, row]));
        for (const row of byKey.values()) {
            const c = contactOf.get(row.key);
            if (c)
                Object.assign(row, { contact: s(c.contactPerson), phone: s(c.contactNumber), email: s(c.email), priority: s(c.priority) });
        }
        return {
            dues: { ready: due.ready, reason: due.reason, openingDate: due.openingDate, salesFrom: due.salesFrom },
            group, date, month, firms, allFirms: TARGET_GROUPS[group], yearStart: from, previous, withGst: settings.withGst, creditNotes: settings.creditNotes,
            receiptsUpTo: s(latest?.last), receiptsSynced: s(latest?.synced), targetsFrom: FIRST_TARGET_MONTH, days: workingDays(month, date), rows: Array.from(byKey.values()).filter((row) => mine(scopeOf(user), row.person)), scope: scopeOf(user),
        };
    }));
    // Opening balances by group and as-on date (server/salesOpenings.ts).
    app.get("/api/sales-openings", deps.requireAuth, handle(async (db, req, user) => {
        const group = groupOf(req.query.group || "LNKI-LNCB");
        await ensureOpeningTable(db);
        const [dates] = await db.query("SELECT DATE_FORMAT(asOn, '%Y-%m-%d') AS asOn, COUNT(*) AS companies, SUM(openingBalance) AS opening FROM `salesopenings` WHERE grp = ? GROUP BY asOn ORDER BY asOn", [group]);
        const list = dates;
        const asOn = s(req.query.asOn) || s(list[list.length - 1]?.asOn);
        const [rows] = asOn ? await db.query("SELECT nameKey AS `key`, companyName AS company, openingBalance AS opening, openingOverdue AS overdue, paymentTerms AS terms, source, updatedBy, updatedAt FROM `salesopenings` WHERE grp = ? AND asOn = ? ORDER BY companyName", [group, asOn]) : [[]];
        const scope = scopeOf(user);
        if (scope === null)
            return { group, asOn, dates: list, rows };
        const [companies] = await db.query("SELECT name, salesPerson FROM `companies`");
        const person = new Map(companies.map((c) => [nameKey(c.name), c.salesPerson]));
        return { group, asOn, dates: [], rows: rows.filter((row) => mine(scope, person.get(s(row.key)))) };
    }));
    app.post("/api/sales-openings", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        let prepared;
        try {
            prepared = prepareOpenings(req.body);
        }
        catch (error) {
            throw new BadRequest(error.message);
        }
        return saveOpenings(db, prepared, byName(user));
    }));
    // Weekly targets (owner, 18-Dec-2026; old "Weekly Target Sheet" tab): both groups together, weeks 1-7, 8-14, 15-21, 22-end.
    // Sales target of a week = month targets of the ticked dealing persons ÷ 4, plus what earlier weeks fell short; the
    // collection target is typed per week (kept in `weeklytargets`) and also carries the shortfall forward.
    const weekOf = (day) => (day <= 7 ? 0 : day <= 14 ? 1 : day <= 21 ? 2 : 3);
    let weeklyReady = null;
    const ensureWeekly = (db) => (weeklyReady ||= db.query(`CREATE TABLE IF NOT EXISTS \`weeklytargets\` (
    \`month\` VARCHAR(7) NOT NULL, \`week\` TINYINT NOT NULL, \`collectionTarget\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL,
    PRIMARY KEY (\`month\`, \`week\`)) DEFAULT CHARSET=utf8mb4`).catch((error) => { weeklyReady = null; throw error; }));
    app.get("/api/weekly-targets", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        await ensureWeekly(db);
        await ensureReceiptTable(db);
        const today = indiaToday();
        const month = s(req.query.month) || today.slice(0, 7);
        if (!isMonth(month) || month < "2025-04" || month > today.slice(0, 7))
            throw new BadRequest("Choose a month from Apr 2025 to this month.");
        const ticked = [].concat(req.query.person ?? []).map(personKey).filter(Boolean);
        const from = `${month}-01`;
        const to = lastDay(month);
        const persons = new Set();
        const target = new Map();
        const sales = new Map();
        const add = (map, person, week, value) => { const list = map.get(person) || [0, 0, 0, 0]; list[week] += value; map.set(person, list); };
        let withGst = true;
        let creditNotes = true;
        for (const group of Object.keys(TARGET_GROUPS)) {
            const { base, settings, rows } = await monthTargets(db, group, month < FIRST_TARGET_MONTH ? FIRST_TARGET_MONTH : month, today);
            if (group === "LNKI-LNCB") {
                withGst = settings.withGst;
                creditNotes = settings.creditNotes;
            }
            if (month >= FIRST_TARGET_MONTH)
                for (const row of rows) {
                    const person = personKey(row.person) || "NO PERSON";
                    persons.add(person);
                    target.set(person, (target.get(person) || 0) + Number(row.target || 0));
                }
            const { of } = partiesOf(base, settings);
            const [lines] = await db.query(
            // As the old sheet (owner, 18-Dec-2026): gross sales with GST, credit notes not taken off.
            "SELECT party, entryType AS type, DAY(voucherDate) AS d, SUM(voucherTotal) AS total FROM `salesanalysis` WHERE firm IN (?) AND party IS NOT NULL AND entryType = 'Sale' AND voucherDate BETWEEN ? AND ? GROUP BY party, entryType, d", [TARGET_GROUPS[group], from, to]);
            for (const line of lines) {
                const party = of(line.party);
                if (!party)
                    continue;
                const person = personKey(party.person) || "NO PERSON";
                persons.add(person);
                add(sales, person, weekOf(Number(line.d)), Number(line.total || 0));
            }
        }
        // Collections: the receipt tab's own DEALING PERSON column, as the old sheet. SUSPENSE is always counted (as the old
        // sheet); GST REFUNDABLE is shown on its own line.
        const [receipts] = await db.query("SELECT grp, party, dealingPerson, DAY(receiptDate) AS d, SUM(collection) AS total FROM `salesreceipts` WHERE receiptDate BETWEEN ? AND ? GROUP BY grp, party, dealingPerson, d", [from, to]);
        const collected = new Map();
        const suspense = [0, 0, 0, 0];
        let gstRefundable = 0;
        let gstInWeeks = 0;
        const gstByPerson = new Map();
        for (const line of receipts) {
            const key = nameKey(line.party);
            const value = Number(line.total || 0);
            const week = weekOf(Number(line.d));
            // As the old sheet: LNPI's GST REFUNDABLE and SUSPENSE count in every week; LNKI-LNCB's GST REFUNDABLE counts
            // under its dealing person. All GST REFUNDABLE of the month is also shown on its own line.
            if (key === "gstrefundable")
                gstRefundable += value;
            if (key === "suspense" || (key === "gstrefundable" && line.grp === "LNPI")) {
                suspense[week] += value;
                if (key === "gstrefundable")
                    gstInWeeks += value;
                continue;
            }
            const person = personKey(line.dealingPerson) || "NO PERSON";
            if (key === "gstrefundable")
                gstByPerson.set(person, (gstByPerson.get(person) || 0) + value);
            persons.add(person);
            add(collected, person, week, value);
        }
        const chosen = ticked.length ? ticked : ["BIKRAM", "BHASKAR", "BANJIT"];
        const sum4 = (map) => [0, 1, 2, 3].map((week) => round2(chosen.reduce((total, person) => total + (map.get(person)?.[week] || 0), 0)));
        const salesDone = sum4(sales);
        const collectedDone = sum4(collected).map((value, week) => round2(value + suspense[week]));
        gstInWeeks += chosen.reduce((total, person) => total + (gstByPerson.get(person) || 0), 0);
        const monthTarget = round2(chosen.reduce((total, person) => total + (target.get(person) || 0), 0));
        // Collection targets of the month, else the latest month before it.
        const [stored] = await db.query("SELECT month, week, collectionTarget FROM `weeklytargets` WHERE month = (SELECT MAX(month) FROM `weeklytargets` WHERE month <= ?) ORDER BY week", [month]);
        const storedList = stored;
        const collectionTargets = [0, 1, 2, 3].map((week) => Number(storedList.find((row) => Number(row.week) === week + 1)?.collectionTarget || 0));
        const day = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : 31;
        const started = [0, 1, 2, 3].map((week) => day >= [1, 8, 15, 22][week]);
        const carry = (base, done) => {
            const out = [];
            let short = 0;
            for (let week = 0; week < 4; week++) {
                const weekTarget = round2(base[week] + short);
                const gap = started[week] ? round2(done[week] - weekTarget) : 0;
                out.push({ target: weekTarget, done: done[week], gap });
                short = started[week] && gap < 0 ? -gap : 0;
            }
            return out;
        };
        return {
            month, today, persons: Array.from(persons).sort(), chosen, monthTarget, withGst, creditNotes,
            targetsFrom: FIRST_TARGET_MONTH, collectionFrom: s(storedList[0]?.month), collectionTargets,
            sales: carry([0, 1, 2, 3].map(() => round2(monthTarget / 4)), salesDone), collection: carry(collectionTargets, collectedDone),
            gstRefundable: round2(gstRefundable), gstInWeeks: round2(gstInWeeks),
        };
    }));
    app.post("/api/weekly-targets", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        await ensureWeekly(db);
        const month = s(req.body?.month);
        if (!isMonth(month))
            throw new BadRequest("Month is not valid.");
        const values = Array.isArray(req.body?.collectionTargets) ? req.body.collectionTargets : [];
        if (values.length !== 4)
            throw new BadRequest("Send the four weekly collection targets.");
        const amounts = values.map((value, index) => { const n = Number(value); if (!Number.isFinite(n) || n < 0 || n > 1e12)
            throw new BadRequest(`Week ${index + 1}: not a valid amount.`); return round2(n); });
        const at = new Date().toISOString();
        const by = byName(user);
        await db.query("INSERT INTO `weeklytargets` (month, week, collectionTarget, updatedBy, updatedAt) VALUES ? ON DUPLICATE KEY UPDATE collectionTarget = VALUES(collectionTarget), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)", [amounts.map((amount, index) => [month, index + 1, amount, by, at])]);
        return { ok: true };
    }));
    // Item-wise sales (owner, 18-Dec-2026; old "ITEM WISE SALES" tabs): each company's items, this month against the
    // average of the 3 full months before it, last month and the year. Item lines carry no GST, so values are before GST.
    app.get("/api/sales-items", deps.requireAuth, handle(async (db, req, user) => {
        const group = groupOf(req.query.group || "LNKI-LNCB");
        const today = indiaToday();
        const date = s(req.query.date) || today;
        if (!isDate(date) || date > today || date < "2025-04-01")
            throw new BadRequest("Choose a date from 01-04-2025 to today.");
        const asked = [].concat(req.query.firm ?? []).map(s);
        const firms = TARGET_GROUPS[group].filter((firm) => !asked.length || asked.includes(firm));
        if (!firms.length)
            throw new BadRequest("Firm is not valid.");
        const month = date.slice(0, 7);
        const avgFrom = addMonths(month, -3);
        const previous = addMonths(month, -1);
        const from = [yearStart(date), `${avgFrom}-01`].sort()[0];
        const { base, settings } = await monthTargets(db, group, month < FIRST_TARGET_MONTH ? FIRST_TARGET_MONTH : month, today);
        const { of } = partiesOf(base, settings);
        const [lines] = await db.query(`SELECT party, itemName AS item, entryType AS type, DATE_FORMAT(voucherDate, '%Y-%m') AS m, voucherDate >= ? AS inYear, SUM(billedQty) AS qty, SUM(itemValue) AS value, MAX(unit) AS unit
       FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL AND itemName IS NOT NULL AND voucherDate BETWEEN ? AND ? GROUP BY party, itemName, entryType, m, inYear`, [yearStart(date), firms, from, date]);
        const [[first]] = await db.query("SELECT DATE_FORMAT(MIN(voucherDate), '%Y-%m') AS m FROM `salesanalysis` WHERE firm IN (?)", [firms]);
        const avgMonths = [1, 2, 3].map((n) => addMonths(month, -n)).filter((m) => m >= s(first?.m));
        const rows = new Map();
        for (const line of lines) {
            const party = of(line.party);
            if (!party)
                continue;
            const item = s(line.item);
            const key = `${party.rowKey}|${item.toLowerCase()}`;
            let row = rows.get(key);
            if (!row) {
                row = { key, company: party.name, person: party.person, ref: party.ref, item, unit: s(line.unit), qty: 0, value: 0, lastQty: 0, lastValue: 0, avgQty: 0, avgValue: 0, ytdQty: 0, ytdValue: 0 };
                rows.set(key, row);
            }
            const sign = line.type === "Credit Note" ? -1 : 1;
            if (line.type === "Credit Note" && !settings.creditNotes)
                continue;
            const qty = sign * Number(line.qty || 0);
            const value = sign * Number(line.value || 0);
            if (line.m === month) {
                row.qty += qty;
                row.value += value;
            }
            if (line.m === previous) {
                row.lastQty += qty;
                row.lastValue += value;
            }
            if (avgMonths.includes(line.m)) {
                row.avgQty += qty / avgMonths.length;
                row.avgValue += value / avgMonths.length;
            }
            if (Number(line.inYear)) {
                row.ytdQty += qty;
                row.ytdValue += value;
            }
        }
        const list = Array.from(rows.values()).filter((row) => mine(scopeOf(user), row.person)).filter((row) => Math.round(row.value) || Math.round(row.avgValue) || Math.round(row.lastValue) || Math.round(row.ytdValue))
            .map((row) => { for (const k of ["qty", "value", "lastQty", "lastValue", "avgQty", "avgValue", "ytdQty", "ytdValue"])
            row[k] = round2(row[k]); return row; });
        return { group, date, month, firms, allFirms: TARGET_GROUPS[group], yearStart: yearStart(date), previous, avgMonths, creditNotes: settings.creditNotes, rows: list };
    }));
    // Item trend of one company (owner, 18-Dec-2026, Prime Dashboard; old PRIME DASHBOARD item box): every item of the
    // company, quantity and value (before GST) month by month from the start of the financial year to the date.
    app.get("/api/sales-item-trend", deps.requireAuth, handle(async (db, req, user) => {
        const group = groupOf(req.query.group || "LNKI-LNCB");
        const key = s(req.query.key);
        if (!key)
            throw new BadRequest("Choose a company.");
        await mustBeMine(db, user, key);
        const today = indiaToday();
        const date = s(req.query.date) || today;
        if (!isDate(date) || date > today || date < "2025-04-01")
            throw new BadRequest("Choose a date from 01-04-2025 to today.");
        const from = yearStart(date);
        const { base, settings } = await monthTargets(db, group, date.slice(0, 7) < FIRST_TARGET_MONTH ? FIRST_TARGET_MONTH : date.slice(0, 7), today);
        const { of } = partiesOf(base, settings);
        const [lines] = await db.query(`SELECT party, itemName AS item, entryType AS type, DATE_FORMAT(voucherDate, '%Y-%m') AS m, SUM(billedQty) AS qty, SUM(itemValue) AS value, MAX(unit) AS unit
       FROM \`salesanalysis\` WHERE firm IN (?) AND party IS NOT NULL AND itemName IS NOT NULL AND voucherDate BETWEEN ? AND ? GROUP BY party, itemName, entryType, m`, [TARGET_GROUPS[group], from, date]);
        const items = new Map();
        for (const line of lines) {
            if (line.type === "Credit Note" && !settings.creditNotes)
                continue;
            if (of(line.party)?.rowKey !== key)
                continue;
            const item = s(line.item);
            let row = items.get(item.toLowerCase());
            if (!row) {
                row = { item, unit: s(line.unit), months: {}, qty: 0, value: 0 };
                items.set(item.toLowerCase(), row);
            }
            const sign = line.type === "Credit Note" ? -1 : 1;
            const cell = row.months[line.m] || (row.months[line.m] = { qty: 0, value: 0 });
            cell.qty = round2(cell.qty + sign * Number(line.qty || 0));
            cell.value = round2(cell.value + sign * Number(line.value || 0));
            row.qty = round2(row.qty + sign * Number(line.qty || 0));
            row.value = round2(row.value + sign * Number(line.value || 0));
        }
        return { group, key, date, from, months: monthsBetween(from.slice(0, 7), date.slice(0, 7)), creditNotes: settings.creditNotes, items: Array.from(items.values()).sort((a, b) => b.value - a.value) };
    }));
    // Follow-up fields of All Company Details (owner, 18-Dec-2026; old ALL COMPANY DETAILS columns Priority, Followup
    // Frequency, Auto Email, Followup Approval). Kept in the app, one row per company (Companies Master id or party name).
    let followupTable = null;
    const followupsReady = (db) => (followupTable ||= db.query("CREATE TABLE IF NOT EXISTS `companyfollowups` (rowKey VARCHAR(191) NOT NULL PRIMARY KEY, companyName VARCHAR(255), priority VARCHAR(20), frequency VARCHAR(20), autoEmail VARCHAR(5), approval VARCHAR(20), note VARCHAR(500), updatedBy VARCHAR(255), updatedAt VARCHAR(40))").then(() => undefined).catch((error) => { followupTable = null; throw error; }));
    app.get("/api/company-followups", deps.requireAuth, handle(async (db, _req, user) => {
        await followupsReady(db);
        const [rows] = await db.query("SELECT rowKey AS `key`, priority, frequency, autoEmail, approval, note, updatedBy, updatedAt FROM `companyfollowups`");
        const keys = await myKeys(db, user);
        return { rows: keys ? rows.filter((row) => keys.has(row.key)) : rows };
    }));
    app.post("/api/company-followups", deps.requireAuth, handle(async (db, req, user) => {
        await followupsReady(db);
        const key = s(req.body?.key).slice(0, 191);
        if (!key)
            throw new BadRequest("Company is missing.");
        await mustBeMine(db, user, key);
        const pick = (value, allowed) => { const v = s(value); if (v && !allowed.includes(v))
            throw new BadRequest(`"${v}" is not allowed.`); return v || null; };
        const row = {
            priority: pick(req.body?.priority, ["High", "Medium", "Low"]), frequency: pick(req.body?.frequency, ["Daily", "Weekly", "Fortnightly", "Monthly"]),
            autoEmail: pick(req.body?.autoEmail, ["Yes", "No"]), approval: pick(req.body?.approval, ["Approved", "Pending", "Not needed"]), note: s(req.body?.note).slice(0, 500) || null,
        };
        const at = new Date().toISOString();
        await db.query("INSERT INTO `companyfollowups` (rowKey, companyName, priority, frequency, autoEmail, approval, note, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE companyName = VALUES(companyName), priority = VALUES(priority), frequency = VALUES(frequency), autoEmail = VALUES(autoEmail), approval = VALUES(approval), note = VALUES(note), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)", [key, s(req.body?.company).slice(0, 255) || null, row.priority, row.frequency, row.autoEmail, row.approval, row.note, byName(user), at]);
        return { ok: true, key, ...row, updatedAt: at };
    }));
    // Follow-up Log (owner, 18-Dec-2026): a child table of the company, many entries per company (call, email, visit or
    // WhatsApp), each with an optional next follow-up date. Keyed like companyfollowups ("c:<companies.id>" or "p:<name>").
    const LOG_TYPES = ["Call", "Email", "Visit", "WhatsApp"];
    let logTable = null;
    const logReady = (db) => (logTable ||= db.query("CREATE TABLE IF NOT EXISTS `companyfollowuplog` (id BIGINT AUTO_INCREMENT PRIMARY KEY, rowKey VARCHAR(191) NOT NULL, companyName VARCHAR(255), followDate DATE NOT NULL, type VARCHAR(20) NOT NULL, contactPerson VARCHAR(255), notes TEXT, nextDate DATE NULL, loggedBy VARCHAR(255), loggedAt VARCHAR(40), KEY idx_companyfollowuplog (rowKey, followDate)) DEFAULT CHARSET=utf8mb4").then(async () => {
        // Payment promised (owner, 18-Dec-2026): amount and date the client promised, shown in Upcoming Payments.
        const [cols] = await db.query("SHOW COLUMNS FROM `companyfollowuplog`");
        const have = new Set(cols.map((c) => c.Field));
        if (!have.has("promisedAmount"))
            await db.query("ALTER TABLE `companyfollowuplog` ADD COLUMN promisedAmount DECIMAL(15,2) NULL, ADD COLUMN promisedDate DATE NULL");
    }).catch((error) => { logTable = null; throw error; }));
    const logCols = "id, rowKey AS `key`, companyName AS company, DATE_FORMAT(followDate, '%Y-%m-%d') AS followDate, type, contactPerson, notes, DATE_FORMAT(nextDate, '%Y-%m-%d') AS nextDate, loggedBy, loggedAt, promisedAmount, DATE_FORMAT(promisedDate, '%Y-%m-%d') AS promisedDate";
    app.get("/api/company-followup-log", deps.requireAuth, handle(async (db, req, user) => {
        await logReady(db);
        const key = s(req.query.key).slice(0, 191);
        if (!key)
            throw new BadRequest("Company is missing.");
        await mustBeMine(db, user, key);
        const [rows] = await db.query(`SELECT ${logCols} FROM \`companyfollowuplog\` WHERE rowKey = ? ORDER BY followDate DESC, id DESC`, [key]);
        return { rows };
    }));
    // Latest entry per company: its date and its next follow-up date, for the Last / Next due columns.
    app.get("/api/company-followup-log/summary", deps.requireAuth, handle(async (db, _req, user) => {
        await logReady(db);
        const [rows] = await db.query(`SELECT l.rowKey AS \`key\`, DATE_FORMAT(l.followDate, '%Y-%m-%d') AS lastDate, l.type AS lastType, DATE_FORMAT(l.nextDate, '%Y-%m-%d') AS nextDate, l.notes AS lastNotes, l.loggedBy AS lastBy, l.loggedAt AS lastAt,
         l.contactPerson AS lastContact, l.promisedAmount, DATE_FORMAT(l.promisedDate, '%Y-%m-%d') AS promisedDate,
         (SELECT COUNT(*) FROM \`companyfollowuplog\` n WHERE n.rowKey = l.rowKey) AS entries
       FROM \`companyfollowuplog\` l
       WHERE l.id = (SELECT y.id FROM \`companyfollowuplog\` y WHERE y.rowKey = l.rowKey ORDER BY y.followDate DESC, y.id DESC LIMIT 1)`);
        const keys = await myKeys(db, user);
        return { rows: keys ? rows.filter((row) => keys.has(row.key)) : rows };
    }));
    app.post("/api/company-followup-log", deps.requireAuth, handle(async (db, req, user) => {
        await logReady(db);
        const key = s(req.body?.key).slice(0, 191);
        const followDate = s(req.body?.followDate);
        const nextDate = s(req.body?.nextDate);
        const type = s(req.body?.type);
        if (!key)
            throw new BadRequest("Company is missing.");
        await mustBeMine(db, user, key);
        if (!isDate(followDate) || followDate > indiaToday())
            throw new BadRequest("Pick the follow-up date (today or earlier).");
        if (!LOG_TYPES.includes(type))
            throw new BadRequest("Pick Call, Email, Visit or WhatsApp.");
        if (nextDate && (!isDate(nextDate) || nextDate < followDate))
            throw new BadRequest("Next follow-up date must be on or after the follow-up date.");
        const notes = s(req.body?.notes).slice(0, 4000);
        if (!notes)
            throw new BadRequest("Write what was discussed.");
        const promisedAmount = req.body?.promisedAmount === undefined || req.body?.promisedAmount === "" || req.body?.promisedAmount === null ? null : Number(req.body.promisedAmount);
        const promisedDate = s(req.body?.promisedDate);
        if (promisedAmount !== null && !(Number.isFinite(promisedAmount) && promisedAmount > 0))
            throw new BadRequest("Promised amount must be more than 0.");
        if (promisedAmount !== null && (!isDate(promisedDate) || promisedDate < followDate))
            throw new BadRequest("Pick the date the payment was promised for (on or after the follow-up date).");
        if (promisedAmount === null && promisedDate)
            throw new BadRequest("Enter the promised amount, or clear the promised date.");
        const [result] = await db.query("INSERT INTO `companyfollowuplog` (rowKey, companyName, followDate, type, contactPerson, notes, nextDate, loggedBy, loggedAt, promisedAmount, promisedDate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [key, s(req.body?.company).slice(0, 255) || null, followDate, type, s(req.body?.contactPerson).slice(0, 255) || null, notes, nextDate || null, byName(user), new Date().toISOString(), promisedAmount === null ? null : round2(promisedAmount), promisedAmount === null ? null : promisedDate]);
        return { ok: true, id: result.insertId };
    }));
    // Upcoming Payments (owner, 18-Dec-2026): every promised payment from the follow-up log, with what the company has
    // paid since the follow-up (Tally receipts of both groups, matched to the company like the Sales Report). Received when
    // that covers the promise; Missed when the promised date has passed without it.
    app.get("/api/company-promises", deps.requireAuth, handle(async (db, _req, user) => {
        await logReady(db);
        const today = indiaToday();
        const [promises] = await db.query(`SELECT ${logCols} FROM \`companyfollowuplog\` WHERE promisedAmount IS NOT NULL ORDER BY promisedDate, id`);
        const keys = await myKeys(db, user);
        const list = promises.filter((p) => !keys || keys.has(p.key));
        if (!list.length)
            return { today, rows: [] };
        const from = list.map((p) => p.followDate).sort()[0];
        const paid = new Map();
        for (const group of Object.keys(TARGET_GROUPS)) {
            const { base, settings } = await monthTargets(db, group, [today.slice(0, 7), FIRST_TARGET_MONTH].sort()[1], today);
            const { of } = partiesOf(base, settings, group);
            const [receipts] = await db.query("SELECT party, DATE_FORMAT(receiptDate, '%Y-%m-%d') AS d, SUM(collection) AS amount FROM `salesreceipts` WHERE grp = ? AND receiptDate BETWEEN ? AND ? GROUP BY party, d", [group, from, today]);
            for (const r of receipts) {
                const key = of(r.party)?.rowKey;
                if (!key)
                    continue;
                paid.set(key, [...(paid.get(key) || []), { d: r.d, amount: Number(r.amount || 0) }]);
            }
        }
        const rows = list.map((p) => {
            const received = round2((paid.get(p.key) || []).filter((r) => r.d >= p.followDate).reduce((t, r) => t + r.amount, 0));
            const amount = Number(p.promisedAmount);
            const later = list.some((q) => q.key === p.key && q.id > p.id); // a newer promise of the same company replaces this one
            const status = received >= amount - 1 ? "Received" : later ? "Replaced" : p.promisedDate < today ? "Missed" : p.promisedDate === today ? "Due today" : "Upcoming";
            return { ...p, promisedAmount: amount, received, status };
        });
        return { today, rows };
    }));
    // Only the person who logged an entry can remove it.
    app.post("/api/company-followup-log/delete", deps.requireAuth, handle(async (db, req, user) => {
        await logReady(db);
        const id = Number(req.body?.id);
        if (!Number.isInteger(id) || id <= 0)
            throw new BadRequest("Entry is missing.");
        const [found] = await db.query("SELECT loggedBy, rowKey FROM `companyfollowuplog` WHERE id = ?", [id]);
        const row = found[0];
        if (!row)
            throw new BadRequest("This entry is already removed.");
        await mustBeMine(db, user, s(row.rowKey));
        if (s(row.loggedBy) !== byName(user))
            throw new BadRequest(`Only ${row.loggedBy || "the person who logged it"} can remove this entry.`);
        await db.query("DELETE FROM `companyfollowuplog` WHERE id = ?", [id]);
        return { ok: true };
    }));
    app.get("/api/company-targets/log", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const group = groupOf(req.query.group);
        const kind = s(req.query.kind) === "settings" ? "settings" : "target";
        const month = s(req.query.month);
        const [rows] = await db.query(`SELECT id, at, byUser, month, companyName, oldValue, newValue FROM \`companytargetlog\` WHERE grp = ? AND kind = ? ${isMonth(month) ? "AND month = ?" : ""} ORDER BY id DESC LIMIT 300`, isMonth(month) ? [group, kind, month] : [group, kind]);
        return { rows };
    }));
    app.get("/api/company-target-settings", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const group = groupOf(req.query.group);
        const today = indiaToday();
        const month = [today.slice(0, 7), FIRST_TARGET_MONTH].sort()[1];
        const versions = await loadSettings(db, group);
        const [first] = await db.query("SELECT DATE_FORMAT(MIN(voucherDate), '%Y-%m') AS month FROM `salesanalysis` WHERE firm IN (?)", [TARGET_GROUPS[group]]);
        return { group, month, maxMonth: addMonths(month, 12), settings: settingsFor(versions, month), versions, defaults: DEFAULT_SETTINGS, dataStart: s(first[0]?.month) };
    }));
    const readSettings = (body) => {
        const group = groupOf(body?.group);
        const effectiveFrom = s(body?.effectiveFrom);
        const first = [indiaToday().slice(0, 7), FIRST_TARGET_MONTH].sort()[1];
        if (!isMonth(effectiveFrom) || effectiveFrom < first || effectiveFrom > addMonths(first, 12))
            throw new BadRequest("Apply from: choose this month or a later one. Finished months are locked.");
        try {
            return { group, effectiveFrom, settings: parseTargetSettings(body?.settings) };
        }
        catch (error) {
            throw new BadRequest(error.message);
        }
    };
    // Old and new figures side by side; saves nothing.
    app.post("/api/company-target-settings/preview", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const { group, effectiveFrom, settings } = readSettings(req.body);
        const today = indiaToday();
        const [base, versions, stored] = await Promise.all([loadBase(db, group, today), loadSettings(db, group), storedUpTo(db, group, effectiveFrom)]);
        const before = buildMonth(base, stored, settingsFor(versions, effectiveFrom), effectiveFrom, today);
        const after = buildMonth(base, stored, settings, effectiveFrom, today);
        const old = new Map(before.rows.map((row) => [row.key, row]));
        const sum = (rows, key) => round2(rows.reduce((total, row) => total + row[key], 0));
        const rows = after.rows
            .map((row) => ({ key: row.key, company: row.company, person: row.person, manual: row.manual, oldAvg: old.get(row.key)?.avgSales || 0, newAvg: row.avgSales, oldAuto: old.get(row.key)?.automated || 0, newAuto: row.automated, oldTarget: old.get(row.key)?.target || 0, newTarget: row.target }))
            .filter((row) => row.oldAvg !== row.newAvg || row.oldAuto !== row.newAuto || row.oldTarget !== row.newTarget)
            .sort((a, b) => Math.abs(b.newTarget - b.oldTarget) - Math.abs(a.newTarget - a.oldTarget) || Math.abs(b.newAuto - b.oldAuto) - Math.abs(a.newAuto - a.oldAuto));
        return {
            avgPeriod: after.avgPeriod, autoPeriod: after.autoPeriod, changed: rows.length, targetChanged: rows.filter((row) => row.oldTarget !== row.newTarget).length, rows: rows.slice(0, 50),
            totals: { oldAvg: sum(before.rows, "avgSales"), newAvg: sum(after.rows, "avgSales"), oldAuto: sum(before.rows, "automated"), newAuto: sum(after.rows, "automated"), oldTarget: sum(before.rows, "target"), newTarget: sum(after.rows, "target") },
        };
    }));
    app.post("/api/company-target-settings", deps.requireAuth, handle(async (db, req, user) => {
        adminOnly(user);
        const { group, effectiveFrom, settings } = readSettings(req.body);
        const versions = await loadSettings(db, group);
        const at = new Date().toISOString();
        const by = byName(user);
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query("INSERT INTO `companytargetsettings` (grp, effectiveFrom, settings, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE settings = VALUES(settings), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)", [group, effectiveFrom, JSON.stringify(settings), by, at]);
            await conn.query("INSERT INTO `companytargetlog` (at, byUser, grp, month, kind, oldValue, newValue) VALUES (?, ?, ?, ?, 'settings', ?, ?)", [at, by, group, effectiveFrom, JSON.stringify(settingsFor(versions, effectiveFrom)), JSON.stringify(settings)]);
            await conn.commit();
        }
        catch (error) {
            await conn.rollback().catch(() => undefined);
            throw error;
        }
        finally {
            conn.release();
        }
        return { ok: true };
    }));
}
