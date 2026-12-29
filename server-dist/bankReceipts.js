import { allocateReceipt, approveOnBankLine, ensureReceiptSchema, linkLateCreditNotes, onAccountOf, receiptsForTally, receiptsWithLines } from "./aiReceipts.js";
import { pendingAmount } from "./creditNotes.js";
import { loadBankAccounts, loadTdsLedgers } from "./bankMaster.js";
import { ensureStatementSchema } from "./bankStatements.js";
export const APPROVAL_MENU = "/receipts/pending-approval";
export const TALLY_MENU = "/receipts/pending-tally";
export const CREDIT_NOTE_MENU = "/receipts/credit-note-pending";
export const NOT_RECEIVED_MENU = "/receipts/not-received";
const DAY = 864e5;
const MAX_DAYS = 60;
const PAGE = 50;
class UserError extends Error {
    status;
    code;
    constructor(message, status = 400, code = "") {
        super(message);
        this.status = status;
        this.code = code;
    }
}
const loose = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const bare = (value) => loose(value).replace(/^0+/, "");
const paise = (value) => Math.round(Number(value || 0) * 100);
const rupees = (value) => `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const daysApart = (a, b) => (isDate(a) && isDate(b) ? Math.abs(Date.parse(a) - Date.parse(b)) / DAY : null);
const nowIso = () => new Date().toISOString();
// ---------- what fits what ----------
/** The advice's UTR / cheque no. is the bank line's, or stands in its narration. */
export function sameReference(line, reference) {
    const ref = loose(reference);
    if (ref.length < 6)
        return false;
    return (bare(ref).length >= 4 && bare(line.chequeNo) === bare(ref)) || (ref.length >= 8 && (loose(line.chequeNo).includes(ref) || loose(line.narration).includes(ref)));
}
/** Whether an advice can belong to a bank line at all, whatever its amount. */
export function canBelong(line, receipt) {
    if (receipt.bankAccountId ? receipt.bankAccountId !== line.bankAccountId : receipt.firmId && receipt.firmId !== line.firmId)
        return false;
    const apart = daysApart(line.date, receipt.date);
    return receipt.net > 0 && (apart === null || apart <= MAX_DAYS);
}
/** likely = shown as suggested; possible = can be picked; null = does not fit in what is still open on the line. */
export function fitOf(line, receipt, open = line.credit) {
    if (!canBelong(line, receipt) || receipt.net > open)
        return null;
    if (sameReference(line, receipt.reference))
        return "likely";
    const apart = daysApart(line.date, receipt.date);
    return receipt.net === open && apart !== null && apart <= 7 ? "likely" : "possible";
}
/** The sure links: every advice of the line's account and UTR, when one alone or all together are the bank amount. */
export function sureLinks(lines, receipts, unlinked = new Set()) {
    const found = lines.map((line) => ({ line, hits: receipts.filter((receipt) => receipt.bankAccountId && canBelong(line, receipt) && sameReference(line, receipt.reference)) }));
    const claims = new Map();
    for (const { hits } of found)
        for (const receipt of hits)
            claims.set(receipt.id, (claims.get(receipt.id) || 0) + 1);
    return found.flatMap(({ line, hits }) => {
        if (!hits.length || hits.some((receipt) => claims.get(receipt.id) !== 1 || unlinked.has(`${line.id}|${receipt.id}`)))
            return [];
        const exact = hits.filter((receipt) => receipt.net === line.credit);
        const all = hits.reduce((sum, receipt) => sum + receipt.net, 0) === line.credit;
        if (exact.length === 1 && hits.length === 1)
            return [{ lineId: line.id, receiptIds: [exact[0].id] }];
        return !exact.length && all ? [{ lineId: line.id, receiptIds: hits.map((receipt) => receipt.id) }] : [];
    });
}
// ---------- database ----------
let ready = null;
async function ensureSchema(db) {
    await ensureReceiptSchema(db);
    await ensureStatementSchema(db);
    if (!ready) {
        ready = (async () => {
            await db.query(`CREATE TABLE IF NOT EXISTS \`bank_line_receipts\` (
        \`receiptId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`lineId\` BIGINT NOT NULL, \`linkedBy\` VARCHAR(255) NULL, \`linkedAt\` VARCHAR(40) NULL,
        KEY \`idx_blr_line\` (\`lineId\`)
      ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
            await db.query(`CREATE TABLE IF NOT EXISTS \`bank_line_unlinked\` (
        \`lineId\` BIGINT NOT NULL, \`receiptId\` VARCHAR(36) NOT NULL, PRIMARY KEY (\`lineId\`, \`receiptId\`)
      ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
            await db.query("CREATE TABLE IF NOT EXISTS `bank_receipt_lock` (`id` INT NOT NULL PRIMARY KEY)");
            await db.query("INSERT IGNORE INTO `bank_receipt_lock` (id) VALUES (1)");
            await db.query(`CREATE TABLE IF NOT EXISTS \`bank_receipt_log\` (
        \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`lineId\` BIGINT NULL, \`receiptId\` VARCHAR(36) NULL, \`at\` VARCHAR(40) NOT NULL,
        \`byName\` VARCHAR(255) NULL, \`what\` VARCHAR(40) NOT NULL, \`detail\` TEXT NULL,
        KEY \`idx_brl_line\` (\`lineId\`), KEY \`idx_brl_receipt\` (\`receiptId\`)
      ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        })().catch((error) => { ready = null; throw error; });
    }
    return ready;
}
const log = (db, lineId, receiptId, by, what, detail = "") => db.query("INSERT INTO `bank_receipt_log` (lineId, receiptId, at, byName, what, detail) VALUES (?, ?, ?, ?, ?, ?)", [lineId, receiptId, nowIso(), by, what, detail.slice(0, 4000) || null]);
const LINE = "SELECT id, bankAccountId, firmId, DATE_FORMAT(txnDate, '%Y-%m-%d') AS txnDate, credit, chequeNo, narration, reference, txnType, approvalStatus, approvedBy, approvedAt, tallyStatus, tallyVoucherNo, tallyNote, tallyBy, tallyAt, tallyAnyway FROM `bank_statement_lines`";
const toLine = (row) => ({ id: Number(row.id), bankAccountId: String(row.bankAccountId), firmId: String(row.firmId), date: String(row.txnDate), credit: paise(row.credit), chequeNo: String(row.chequeNo || ""), narration: String(row.narration || "") });
const toReceipt = (row) => ({ id: String(row.id), bankAccountId: String(row.bankAccountId || ""), firmId: String(row.firmId || ""), companyId: String(row.companyId || ""), date: String(row.receiptDate || "").slice(0, 10), reference: String(row.reference || ""), net: paise(row.netAmount) });
/** Advices that no bank line has yet, from a day on (undated ones too). */
async function freeReceipts(db, from) {
    const since = new Date(Date.parse(from) - MAX_DAYS * DAY).toISOString().slice(0, 10);
    const [rows] = await db.query("SELECT `id`, `receiptNo`, `bankAccountId`, `firmId`, `companyId`, `companyName`, `payerText`, `receiptDate`, `reference`, `netAmount`, `status` FROM `receipts` WHERE `status` IN ('Pending', 'Approved') AND COALESCE(`tallyStatus`, '') <> 'Posted' AND (COALESCE(`receiptDate`, '') = '' OR `receiptDate` >= ?)", [since]);
    const [taken] = await db.query("SELECT receiptId FROM `bank_line_receipts`");
    const used = new Set(taken.map((row) => String(row.receiptId)));
    return rows.filter((row) => !used.has(String(row.id)));
}
/** Links what is sure on lines not approved yet, and lets go of advices rejected since. */
export async function linkReceipts(db) {
    await ensureSchema(db);
    const [rows] = await db.query(`${LINE} WHERE approvalStatus = 'Pending' ORDER BY txnDate`);
    const lines = rows.map(toLine);
    if (!lines.length)
        return 0;
    const [links] = await db.query("SELECT r.receiptId, r.lineId FROM `bank_line_receipts` r JOIN `bank_statement_lines` l ON l.id = r.lineId WHERE l.approvalStatus = 'Pending'");
    const ids = links.map((row) => String(row.receiptId));
    const [good] = ids.length ? await db.query("SELECT `id` FROM `receipts` WHERE `id` IN (?) AND `status` <> 'Rejected'", [ids]) : [[]];
    const keep = new Set(good.map((row) => String(row.id)));
    const gone = links.filter((row) => !keep.has(String(row.receiptId)));
    for (const row of gone) {
        await db.query("DELETE FROM `bank_line_receipts` WHERE receiptId = ?", [row.receiptId]);
        await log(db, Number(row.lineId), String(row.receiptId), "AI", "Unlinked", "The payment advice was rejected");
    }
    const busy = new Set(links.filter((row) => keep.has(String(row.receiptId))).map((row) => Number(row.lineId)));
    const open = lines.filter((line) => !busy.has(line.id));
    if (!open.length)
        return 0;
    const [off] = await db.query("SELECT lineId, receiptId FROM `bank_line_unlinked`");
    const unlinked = new Set(off.map((row) => `${row.lineId}|${row.receiptId}`));
    let linked = 0;
    for (const link of sureLinks(open, (await freeReceipts(db, open[0].date)).map(toReceipt), unlinked)) {
        // One statement, so two rounds at the same time cannot link half of a set.
        const at = nowIso();
        const [result] = await db.query("INSERT IGNORE INTO `bank_line_receipts` (receiptId, lineId, linkedBy, linkedAt) VALUES ?", [link.receiptIds.map((id) => [id, link.lineId, "AI", at])]);
        if (!Number(result.affectedRows))
            continue;
        linked += 1;
        for (const id of link.receiptIds)
            await log(db, link.lineId, id, "AI", "Linked", "Same bank account, UTR and amount");
    }
    return linked;
}
const linkedIds = async (db, lineId) => { const [rows] = await db.query("SELECT receiptId FROM `bank_line_receipts` WHERE lineId = ? ORDER BY linkedAt, receiptId", [lineId]); return rows.map((row) => String(row.receiptId)); };
async function inTransaction(db, work) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const result = await work(conn);
        await conn.commit();
        return result;
    }
    catch (error) {
        await conn.rollback().catch(() => undefined);
        throw error;
    }
    finally {
        conn.release();
    }
}
async function lockLine(db, id, approvalStatus, tally = ["Pending"]) {
    const [rows] = await db.query(`${LINE} WHERE id = ? FOR UPDATE`, [id]);
    const row = rows[0];
    if (!row)
        throw new UserError("This bank line was not found. Refresh the page.", 404);
    if (row.approvalStatus !== approvalStatus)
        throw new UserError(approvalStatus === "Pending" ? "This bank line is already approved. Refresh the page." : "This bank line is not approved. Refresh the page.", 409);
    if (!tally.includes(row.tallyStatus))
        throw new UserError(row.tallyStatus === "Posting" ? "This bank line is being posted to Tally just now. Refresh the page in a minute." : `This bank line is marked "${row.tallyStatus}" for Tally. Refresh the page.`, 409);
    return row;
}
/** Approvals and invoice changes run one after another, so two cannot use the same credit note. Lasts to the end of the transaction. */
const oneAtATime = (db) => db.query("SELECT id FROM `bank_receipt_lock` WHERE id = 1 FOR UPDATE");
export async function linkByHand(pool, lineId, receiptId, by) {
    return inTransaction(pool, async (db) => {
        const line = toLine(await lockLine(db, lineId, "Pending"));
        const [rows] = await db.query("SELECT * FROM `receipts` WHERE `id` = ? AND `status` IN ('Pending', 'Approved') AND COALESCE(`tallyStatus`, '') <> 'Posted'", [receiptId]);
        if (!rows[0])
            throw new UserError("This payment advice is no longer open. Refresh the page.", 409);
        const ids = await linkedIds(db, lineId);
        const [have] = ids.length ? await db.query("SELECT `netAmount` FROM `receipts` WHERE `id` IN (?)", [ids]) : [[]];
        const open = line.credit - have.reduce((sum, row) => sum + paise(row.netAmount), 0);
        if (!fitOf(line, toReceipt(rows[0]), open))
            throw new UserError(`This payment advice does not fit: ${rupees(Math.max(0, open))} is still open on this bank line.`, 409);
        const [result] = await db.query("INSERT IGNORE INTO `bank_line_receipts` (receiptId, lineId, linkedBy, linkedAt) VALUES (?, ?, ?, ?)", [receiptId, lineId, by, nowIso()]);
        if (!Number(result.affectedRows))
            throw new UserError("This payment advice is already linked with another bank line.", 409);
        await db.query("DELETE FROM `bank_line_unlinked` WHERE lineId = ? AND receiptId = ?", [lineId, receiptId]);
        await log(db, lineId, receiptId, by, "Linked");
        return { ok: true };
    });
}
export async function unlink(pool, lineId, receiptId, by) {
    return inTransaction(pool, async (db) => {
        await lockLine(db, lineId, "Pending");
        const [result] = await db.query("DELETE FROM `bank_line_receipts` WHERE receiptId = ? AND lineId = ?", [receiptId, lineId]);
        if (!Number(result.affectedRows))
            throw new UserError("This is not linked any more. Refresh the page.", 409);
        await db.query("INSERT IGNORE INTO `bank_line_unlinked` (lineId, receiptId) VALUES (?, ?)", [lineId, receiptId]);
        // A receipt made on the bank line itself has no advice behind it, so it goes with the link.
        await db.query("UPDATE `receipts` SET `status` = 'Rejected', `remark` = 'Taken off its bank line', `updatedAt` = ? WHERE `id` = ? AND `source` = 'Bank'", [nowIso(), receiptId]);
        await log(db, lineId, receiptId, by, "Unlinked");
        return { ok: true };
    });
}
/** Approves a bank line with all its receipts at once. entries: one per linked receipt, or one with no id when no advice came. */
export async function approveLine(pool, lineId, entries, by, sure) {
    await ensureSchema(pool);
    return inTransaction(pool, async (db) => {
        const row = await lockLine(db, lineId, "Pending");
        await oneAtATime(db);
        const line = toLine(row);
        const ids = await linkedIds(db, lineId);
        const sent = (Array.isArray(entries) ? entries : []).slice(0, 50);
        const sentIds = sent.map((entry) => clip(entry?.id, 36));
        if (ids.length ? sentIds.length !== ids.length || ids.some((id) => !sentIds.includes(id)) : sent.length !== 1 || sentIds[0])
            throw new UserError("The payment advices of this line have changed. Refresh the page.", 409);
        const total = sent.reduce((sum, entry) => sum + paise(entry?.netAmount), 0);
        if (total !== line.credit)
            throw new UserError(`The net amounts add up to ${rupees(total)}, but the bank received ${rupees(line.credit)}. They must be equal.`);
        if (!ids.length && !sure) {
            const near = (await freeReceipts(db, line.date)).find((entry) => { const receipt = toReceipt(entry); return canBelong(line, receipt) && (sameReference(line, receipt.reference) || (receipt.net === line.credit && receipt.companyId === clip(sent[0]?.companyId, 64) && (daysApart(receipt.date, line.date) ?? 99) <= 7)); });
            if (near)
                throw new UserError(`A payment advice of ${near.companyName || near.payerText || "a customer"} for ${rupees(paise(near.netAmount))}${near.reference ? ` (${near.reference})` : ""} is waiting and may be this money. Link it instead, or approve again if it is another payment.`, 409, "advice-waiting");
        }
        const done = [];
        for (const entry of sent) {
            const id = clip(entry?.id, 36);
            const [receipts] = id ? await db.query("SELECT * FROM `receipts` WHERE `id` = ? FOR UPDATE", [id]) : [[null]];
            const receipt = receipts[0] || null;
            if (id && (!receipt || receipt.status === "Rejected"))
                throw new UserError("A payment advice of this line was rejected. Refresh the page.", 409);
            const result = await approveOnBankLine(db, receipt, entry, { bankAccountId: line.bankAccountId, firmId: line.firmId, date: line.date }, by);
            if ("error" in result)
                throw new UserError(result.error);
            if (!id)
                await db.query("INSERT INTO `bank_line_receipts` (receiptId, lineId, linkedBy, linkedAt) VALUES (?, ?, ?, ?)", [result.id, lineId, by, nowIso()]);
            await log(db, lineId, result.id, by, "Approved", result.summary);
            done.push(result.receiptNo);
        }
        await db.query("UPDATE `bank_statement_lines` SET approvalStatus = 'Approved', matchStatus = 'Matched', approvedBy = ?, approvedAt = ? WHERE id = ?", [by, nowIso(), lineId]);
        return { ok: true, receiptNos: done };
    });
}
/** Takes an approval back while the line is not in Tally: the receipts stay linked and are approved again. */
export async function sendBack(pool, lineId, reason, by) {
    if (!reason)
        throw new UserError("Write the reason for sending it back.");
    return inTransaction(pool, async (db) => {
        await lockLine(db, lineId, "Approved", TO_POST);
        const ids = await linkedIds(db, lineId);
        if (ids.length)
            await db.query("UPDATE `receipts` SET `status` = 'Pending', `tallyStatus` = NULL, `updatedAt` = ? WHERE `id` IN (?)", [nowIso(), ids]);
        await db.query("UPDATE `bank_statement_lines` SET approvalStatus = 'Pending', matchStatus = 'Unmatched', approvedBy = NULL, approvedAt = NULL, tallyStatus = 'Pending', tallyVoucherNo = NULL, tallyNote = NULL, tallyBy = NULL, tallyAt = NULL, tallyAnyway = 0 WHERE id = ?", [lineId]);
        await log(db, lineId, null, by, "Sent back", reason);
        return { ok: true };
    });
}
// ---------- Tally ----------
// Approving a line is what sends it to Tally: the script on the Tally PC (TallyCodes/receipt) takes every line that is
// Pending, says so first (Posting), and then reports Posted, Failed, Already in Tally (same UTR and amount found there)
// or Possible duplicate (the accountant decides). A person can mark a line Not to post, and put it back.
/** Still waiting for Tally or for the accountant. */
export const TO_POST = ["Pending", "Failed", "Possible duplicate"];
/** Will not be posted by the script. */
export const NOT_POSTED = ["Not to post", "Already in Tally"];
const SCRIPT_RESULTS = ["Posted", "Failed", "Already in Tally", "Possible duplicate"];
/** The receipts carry the same status, for the AI Receipts Register. */
async function setTally(db, lineId, status, by, more = {}) {
    const at = nowIso();
    await db.query("UPDATE `bank_statement_lines` SET tallyStatus = ?, tallyVoucherNo = ?, tallyNote = ?, tallyBy = ?, tallyAt = ?, tallyAnyway = ? WHERE id = ?", [status, more.voucherNo || null, more.note || null, by, at, more.anyway ? 1 : 0, lineId]);
    const ids = await linkedIds(db, lineId);
    if (ids.length)
        await db.query("UPDATE `receipts` SET `tallyStatus` = ?, `tallyVoucherNo` = ?, `tallyVoucherId` = ?, `tallyVoucherDate` = ?, `tallyPostedAt` = ?, `tallyError` = ?, `updatedAt` = ? WHERE `id` IN (?)", [status, more.voucherNo || null, more.voucherId || null, more.voucherDate || null, status === "Posted" ? at : null, status === "Failed" ? more.note || null : null, at, ids]);
}
/** Marks lines the script must leave alone. All of them or none. */
export async function dontPost(pool, lineIds, reason, voucherNo, by) {
    const ids = [...new Set(lineIds.filter((id) => id > 0))].sort((a, b) => a - b);
    if (!ids.length || ids.length > 200)
        throw new UserError("Tick the bank lines first (200 at the most).");
    if (!reason)
        throw new UserError("Write the reason.");
    if (voucherNo && ids.length > 1)
        throw new UserError("A Tally voucher number can be given for one bank line at a time.");
    return inTransaction(pool, async (db) => {
        for (const id of ids) {
            await lockLine(db, id, "Approved", TO_POST);
            await setTally(db, id, "Not to post", by, { note: reason, voucherNo });
            await log(db, id, null, by, "Not to post", `${reason}${voucherNo ? `. Tally voucher ${voucherNo}` : ""}`);
        }
        return { ok: true, marked: ids.length };
    });
}
/** Back to the script. anyway: a person has checked that it is not in Tally, so the duplicate check is left out. */
export async function postAgain(pool, lineId, anyway, by) {
    return inTransaction(pool, async (db) => {
        const row = await lockLine(db, lineId, "Approved", ["Failed", "Possible duplicate", ...NOT_POSTED]);
        if (["Possible duplicate", "Already in Tally"].includes(row.tallyStatus) && !anyway)
            throw new UserError("Check in Tally first that this money is not entered there.");
        await setTally(db, lineId, "Pending", by, { anyway });
        await log(db, lineId, null, by, anyway ? "Post to Tally anyway" : row.tallyStatus === "Failed" ? "Post to Tally again" : "Put back for Tally", `Was: ${row.tallyStatus}`);
        return { ok: true };
    });
}
/** The lines as the script posts them: one Receipt voucher for one bank line, with all its receipts. */
async function tallyLines(db, rows) {
    if (!rows.length)
        return [];
    const [links] = await db.query("SELECT receiptId, lineId FROM `bank_line_receipts` WHERE lineId IN (?) ORDER BY linkedAt, receiptId", [rows.map((row) => row.id)]);
    const receipts = await receiptsForTally(db, links.map((link) => String(link.receiptId)));
    const accounts = new Map((await loadBankAccounts(db)).map((account) => [account.id, account]));
    const tds = await loadTdsLedgers(db);
    return rows.map((row) => ({
        id: Number(row.id), firmId: row.firmId, date: row.txnDate, amount: Number(row.credit), reference: row.chequeNo || "", narration: row.narration || "", type: row.txnType || "", status: row.tallyStatus, postAnyway: Boolean(Number(row.tallyAnyway)),
        bankName: accounts.get(String(row.bankAccountId))?.bankName || "", bankLedger: accounts.get(String(row.bankAccountId))?.tallyLedger || "", tdsLedger: tds.get(String(row.firmId)) || "",
        receipts: links.filter((link) => Number(link.lineId) === Number(row.id)).map((link) => receipts.get(String(link.receiptId))).filter(Boolean),
    }));
}
export async function linesForTally(db) {
    await ensureSchema(db);
    const [rows] = await db.query(`${LINE} WHERE approvalStatus = 'Approved' AND tallyStatus IN ('Pending', 'Posting') ORDER BY txnDate, id LIMIT 500`);
    return tallyLines(db, rows);
}
/** The script takes a line just before posting it, so nobody can send it back or change its mark meanwhile. */
export async function takeForTally(pool, lineId, computer) {
    await ensureSchema(pool);
    return inTransaction(pool, async (db) => {
        const row = await lockLine(db, lineId, "Approved", ["Pending", "Posting"]);
        // Left at Posting by a run that broke off: the same computer carries on at once, another one after 15 minutes.
        if (row.tallyStatus === "Posting" && row.tallyBy !== computer && Date.now() - Date.parse(row.tallyAt || "") < 9e5)
            throw new UserError(`${row.tallyBy} is posting this line.`, 409);
        await db.query("UPDATE `bank_statement_lines` SET tallyStatus = 'Posting', tallyBy = ?, tallyAt = ? WHERE id = ?", [computer, nowIso(), lineId]);
        return (await tallyLines(db, [row]))[0];
    });
}
export async function tallyResult(pool, lineId, body) {
    await ensureSchema(pool);
    const status = String(body?.status || "");
    if (!SCRIPT_RESULTS.includes(status))
        throw new UserError(`status must be one of: ${SCRIPT_RESULTS.join(", ")}.`);
    return inTransaction(pool, async (db) => {
        await lockLine(db, lineId, "Approved", ["Posting", status]);
        const voucherNo = clip(body?.voucherNo, 100);
        const note = clip(body?.note, 1000);
        await setTally(db, lineId, status, "Tally", { voucherNo, voucherId: clip(body?.voucherId, 100), voucherDate: clip(body?.voucherDate, 20), note });
        await log(db, lineId, null, "Tally", status, [voucherNo ? `Voucher ${voucherNo}` : "", note].filter(Boolean).join(". "));
        return { ok: true };
    });
}
const withPending = (receipt) => ({ ...receipt, onAccount: onAccountOf(receipt.netAmount, receipt.lines), creditNotePending: Math.round(receipt.lines.reduce((sum, line) => sum + pendingAmount(line), 0) * 100) / 100 });
/** The lines with their receipts and, where money is still open, the advices that could fit. */
async function withReceipts(db, rows, options) {
    if (!rows.length)
        return [];
    const [links] = await db.query("SELECT receiptId, lineId, linkedBy FROM `bank_line_receipts` WHERE lineId IN (?) ORDER BY linkedAt, receiptId", [rows.map((row) => row.id)]);
    const ids = links.map((row) => String(row.receiptId));
    const receipts = new Map((ids.length ? await receiptsWithLines(db, "`id` IN (?)", [ids]) : []).map((receipt) => [String(receipt.id), withPending(receipt)]));
    const free = options ? await freeReceipts(db, rows.map((row) => row.txnDate).sort()[0]) : [];
    return rows.map((row) => {
        const mine = links.filter((link) => Number(link.lineId) === Number(row.id)).map((link) => receipts.get(String(link.receiptId))).filter(Boolean);
        const line = toLine(row);
        const open = line.credit - mine.reduce((sum, receipt) => sum + paise(receipt.netAmount), 0);
        const fits = open > 0 ? free.map((entry) => ({ entry, fit: fitOf(line, toReceipt(entry), open), apart: daysApart(line.date, String(entry.receiptDate || "").slice(0, 10)) ?? 99 })).filter((entry) => entry.fit)
            .sort((a, b) => Number(b.fit === "likely") - Number(a.fit === "likely") || Number(paise(b.entry.netAmount) === open) - Number(paise(a.entry.netAmount) === open) || a.apart - b.apart).slice(0, 40) : [];
        return { ...row, id: Number(row.id), credit: Number(row.credit), receipts: mine, open: open / 100, options: fits.map(({ entry, fit }) => ({ id: entry.id, companyName: entry.companyName || entry.payerText || "", date: entry.receiptDate || "", reference: entry.reference || "", net: Number(entry.netAmount), suggested: fit === "likely" })) };
    });
}
// ---------- routes ----------
const active = (user) => Boolean(user && String(user.status || "Active") === "Active");
const has = (user, menu) => user.role === "Admin" || (user.menuAccess || []).includes("*") || (user.menuAccess || []).includes(menu);
export const canApproveOnBank = (user) => active(user) && has(user, APPROVAL_MENU);
export const canSeeBankReceipts = (user) => active(user) && (has(user, APPROVAL_MENU) || has(user, TALLY_MENU));
export const canSeeNotReceived = (user) => canSeeBankReceipts(user) || (active(user) && (has(user, NOT_RECEIVED_MENU) || has(user, CREDIT_NOTE_MENU)));
export function registerBankReceipts(app, deps) {
    const route = (allowed, handler) => async (req, res) => {
        const user = await deps.getRequestUser(req).catch(() => null);
        if (!user)
            return res.status(401).json({ error: "Unauthorized" });
        if (!allowed(user))
            return res.status(403).json({ error: "You do not have access to this page." });
        const db = await deps.getPool().catch(() => null);
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        res.setHeader("Cache-Control", "no-store");
        try {
            await ensureSchema(db);
            return res.json(await handler({ db, by: String(user.name || user.email || "User").slice(0, 120), req }));
        }
        catch (error) {
            if (error instanceof UserError)
                return res.status(error.status).json({ error: error.message, code: error.code });
            console.error("[bank-receipts]", error.message);
            return res.status(500).json({ error: "Something went wrong. Nothing was saved. Please try again." });
        }
    };
    const lineId = (req) => Number.parseInt(String(req.params.id), 10) || 0;
    app.get("/api/bank-receipts/accounts", route(canSeeNotReceived, async ({ db }) => ({ accounts: (await loadBankAccounts(db)).map((account) => ({ id: account.id, firmId: account.firmId, firmName: account.firmName, bankName: account.bankName, masked: account.accountNo.replace(/^.*(?=.{4}$)/, "XXXX") })) })));
    app.post("/api/bank-receipts/refresh", route(canSeeNotReceived, async ({ db }) => {
        for (const change of await linkLateCreditNotes(db))
            await log(db, null, change.receiptId, "AI", "Credit note linked", change.text);
        return { linked: await linkReceipts(db) };
    }));
    app.get("/api/bank-receipts/lines", route(canSeeBankReceipts, async ({ db, req }) => {
        const approved = req.query.status === "Approved";
        const where = approved ? ["l.approvalStatus = 'Approved'", "l.tallyStatus IN (?)"] : ["l.approvalStatus = 'Pending'"];
        const params = approved ? [req.query.tally === "off" ? NOT_POSTED : [...TO_POST, "Posting"]] : [];
        const accountId = clip(req.query.accountId, 36);
        const from = clip(req.query.from, 10);
        const to = clip(req.query.to, 10);
        const search = clip(req.query.search, 100);
        if (accountId) {
            where.push("l.bankAccountId = ?");
            params.push(accountId);
        }
        if (isDate(from)) {
            where.push("l.txnDate >= ?");
            params.push(from);
        }
        if (isDate(to)) {
            where.push("l.txnDate <= ?");
            params.push(to);
        }
        if (search) {
            const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
            const amount = Number(search.replace(/,/g, ""));
            // The customer and receipt no. are on the receipts: their ids first (no JOIN, see above).
            const [named] = await db.query("SELECT `id` FROM `receipts` WHERE `status` <> 'Rejected' AND (`companyName` LIKE ? OR `payerText` LIKE ? OR `receiptNo` LIKE ?) LIMIT 2000", [like, like, like]);
            const ids = named.map((row) => row.id);
            where.push(`(l.narration LIKE ? OR l.chequeNo LIKE ? OR l.reference LIKE ?${Number.isFinite(amount) ? " OR l.credit = ?" : ""}${ids.length ? " OR l.id IN (SELECT lineId FROM `bank_line_receipts` WHERE receiptId IN (?))" : ""})`);
            params.push(like, like, like, ...(Number.isFinite(amount) ? [amount] : []), ...(ids.length ? [ids] : []));
        }
        const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page || "1"), 10) || 1));
        const clause = `WHERE ${where.join(" AND ")}`;
        const [[total]] = await db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(l.credit), 0) AS credit FROM \`bank_statement_lines\` l ${clause}`, params);
        const [rows] = await db.query(`${LINE} l ${clause} ORDER BY l.txnDate DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, PAGE, (page - 1) * PAGE]);
        return { lines: await withReceipts(db, rows, !approved), total: Number(total.n), credit: Number(total.credit), pageSize: PAGE };
    }));
    app.post("/api/bank-receipts/lines/:id/link", route(canApproveOnBank, ({ db, by, req }) => linkByHand(db, lineId(req), clip(req.body?.receiptId, 36), by)));
    app.post("/api/bank-receipts/lines/:id/unlink", route(canApproveOnBank, ({ db, by, req }) => unlink(db, lineId(req), clip(req.body?.receiptId, 36), by)));
    app.post("/api/bank-receipts/lines/:id/approve", route(canApproveOnBank, ({ db, by, req }) => approveLine(db, lineId(req), req.body?.receipts, by, req.body?.sure === true)));
    app.post("/api/bank-receipts/lines/:id/send-back", route(canApproveOnBank, ({ db, by, req }) => sendBack(db, lineId(req), clip(req.body?.reason, 500), by)));
    app.post("/api/bank-receipts/dont-post", route(canApproveOnBank, ({ db, by, req }) => dontPost(db, (Array.isArray(req.body?.lineIds) ? req.body.lineIds : []).map((id) => Number.parseInt(String(id), 10) || 0), clip(req.body?.reason, 500), clip(req.body?.voucherNo, 100), by)));
    app.post("/api/bank-receipts/lines/:id/post-again", route(canApproveOnBank, ({ db, by, req }) => postAgain(db, lineId(req), req.body?.anyway === true, by)));
    // ---- link for the Tally script (same secret as the invoice sync) ----
    const script = (handler) => async (req, res) => {
        const db = await deps.getPool().catch(() => null);
        if (!db)
            return res.status(503).json({ error: "DB connection not available" });
        try {
            return res.json(await handler(db, req));
        }
        catch (error) {
            return res.status(error instanceof UserError ? error.status : 500).json({ error: error.message });
        }
    };
    app.get("/api/tally-sync/bank-receipts", deps.tallyGuard, script((db) => linesForTally(db)));
    app.post("/api/tally-sync/bank-receipts/:id/take", deps.tallyGuard, script((db, req) => takeForTally(db, lineId(req), clip(req.body?.computer, 100) || "Tally computer")));
    app.post("/api/tally-sync/bank-receipts/:id/result", deps.tallyGuard, script((db, req) => tallyResult(db, lineId(req), req.body)));
    /** Payment advices whose money is not on any saved bank statement yet. */
    app.get("/api/bank-receipts/not-received", route(canSeeNotReceived, async ({ db }) => {
        const ids = (await freeReceipts(db, "2000-06-01")).map((row) => row.id);
        return { receipts: ids.length ? await receiptsWithLines(db, "`id` IN (?)", [ids]) : [] };
    }));
    /** Approved money not fully set against invoices. */
    app.get("/api/bank-receipts/on-account", route(canSeeBankReceipts, async ({ db }) => {
        const [rows] = await db.query("SELECT r.`id` FROM `receipts` r LEFT JOIN `receipt_lines` l ON l.`receiptId` = r.`id` WHERE r.`status` = 'Approved' GROUP BY r.`id`, r.`netAmount` HAVING r.`netAmount` - COALESCE(SUM(CASE WHEN COALESCE(l.`invoiceId`, '') <> '' OR l.`net` < 0 THEN l.`net` ELSE 0 END), 0) > 0.004");
        const ids = rows.map((row) => row.id);
        const list = ids.length ? await receiptsWithLines(db, "`id` IN (?)", [ids]) : [];
        return { receipts: list.map(withPending) };
    }));
    /** Money approved on a bank line whose deduction still has no credit note. */
    app.get("/api/bank-receipts/credit-note-pending", route(canSeeNotReceived, async ({ db }) => {
        const [links] = await db.query("SELECT receiptId FROM `bank_line_receipts`");
        const all = links.map((row) => row.receiptId);
        const [rows] = all.length ? await db.query("SELECT DISTINCT r.`id` FROM `receipts` r JOIN `receipt_lines` l ON l.`receiptId` = r.`id` WHERE r.`status` = 'Approved' AND l.`deductions` > 0 AND r.`id` IN (?)", [all]) : [[]];
        const ids = rows.map((row) => row.id);
        const list = ids.length ? await receiptsWithLines(db, "`id` IN (?)", [ids]) : [];
        return { receipts: list.map(withPending).filter((receipt) => receipt.creditNotePending > 0) };
    }));
    app.post("/api/bank-receipts/receipts/:receiptId/allocate", route(canApproveOnBank, async ({ db, by, req }) => {
        const id = clip(req.params.receiptId, 36);
        return inTransaction(db, async (conn) => {
            await conn.query("SELECT `id` FROM `receipts` WHERE `id` = ? FOR UPDATE", [id]);
            await oneAtATime(conn);
            const result = await allocateReceipt(conn, id, req.body?.lines);
            if ("error" in result)
                throw new UserError(result.error);
            const [link] = await conn.query("SELECT lineId FROM `bank_line_receipts` WHERE receiptId = ?", [id]);
            await log(conn, Number(link[0]?.lineId) || null, id, by, "Invoices changed", `${result.before} → ${result.after}${clip(req.body?.remark, 300) ? `. Remark: ${clip(req.body.remark, 300)}` : ""}`);
            return { ok: true };
        });
    }));
    /** Who did what on a bank line, or on a receipt. */
    app.get("/api/bank-receipts/log", route(canSeeBankReceipts, async ({ db, req }) => {
        const receiptId = clip(req.query.receiptId, 36);
        const [rows] = await db.query(`SELECT at, byName, what, detail FROM \`bank_receipt_log\` WHERE ${receiptId ? "receiptId = ?" : "lineId = ?"} ORDER BY id DESC LIMIT 100`, [receiptId || Number.parseInt(String(req.query.lineId), 10) || 0]);
        return { log: rows };
    }));
}
