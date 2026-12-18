// Receipts (owner, 18-Dec-2026), round 1: the receipt tabs "LNKI-LNCB RECEIPT" and "LNPI RECEIPT" of the old
// Sales Analysis Google Sheet, sent hourly by the same Apps Script as the sales registers. Later the source
// changes to receipt registers straight from Tally; the table stays.
// Collection = the sheet's COLLECTION column (Credit - Debit on almost every row), as the old report adds it up.
// The tab has no firm column, so `firm` is taken from the invoice prefix (LNCB1/LNCB2/LNKI) or the bank account.
export const RECEIPT_GROUPS = ["LNKI-LNCB", "LNPI"];
const s = (value) => String(value ?? "").trim();
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const money = (value, where) => {
    const n = Number(value ?? 0);
    if (!Number.isFinite(n) || Math.abs(n) > 1e12)
        throw new Error(`${where}: amount is not valid.`);
    return Math.round(n * 100) / 100;
};
/** Unit-I / Unit-II / LNKI from the invoice number, else the bank account; null when neither says. */
export function receiptFirm(group, invNo, account) {
    if (group === "LNPI")
        return "LNPI";
    const inv = invNo.toUpperCase().replace(/\s/g, "");
    if (inv.startsWith("LNCB1/"))
        return "Unit-I";
    if (inv.startsWith("LNCB2/"))
        return "Unit-II";
    if (inv.startsWith("LNKI/"))
        return "LNKI";
    const bank = account.toUpperCase();
    if (/ALLAHABAD BANK/.test(bank))
        return "LNKI";
    if (/UNIT[\s-]*(II|2)\b/.test(bank))
        return "Unit-II";
    if (/UNIT[\s-]*(I|1)\b/.test(bank))
        return "Unit-I";
    return null;
}
export function prepareReceipts(body, syncedAt) {
    const group = s(body?.group);
    if (!RECEIPT_GROUPS.includes(group))
        throw new Error("Group is not valid.");
    const sent = Array.isArray(body?.rows) ? body.rows : [];
    if (!sent.length || sent.length > 100000)
        throw new Error("No receipts received.");
    let total = 0;
    const rows = sent.map((line, index) => {
        const where = `row ${s(line?.row) || index + 2}`;
        const date = s(line?.date);
        if (!isDate(date))
            throw new Error(`${where}: date "${date}" is not valid.`);
        const party = s(line?.party).slice(0, 255);
        if (!party)
            throw new Error(`${where}: company name is blank.`);
        const account = s(line?.account).slice(0, 255);
        const invNo = s(line?.invNo).slice(0, 100);
        const collection = money(line?.collection, where);
        total += collection;
        return [group, date, party, account, money(line?.debit, where), money(line?.credit, where), collection, s(line?.narration).slice(0, 2000), invNo,
            s(line?.invDate).slice(0, 20), s(line?.fy).slice(0, 20), s(line?.person).slice(0, 255), receiptFirm(group, invNo, account), Number(line?.row) || index + 2, syncedAt];
    });
    return { group, rows, total: Math.round(total * 100) / 100 };
}
export const RECEIPT_COLUMNS = ["grp", "receiptDate", "party", "account", "debit", "credit", "collection", "narration", "invNo", "invDate", "fy", "dealingPerson", "firm", "sourceRow", "syncedAt"];
let ready = null;
export function ensureReceiptTable(db) {
    if (!ready) {
        ready = db.query(`CREATE TABLE IF NOT EXISTS \`salesreceipts\` (
      \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`grp\` VARCHAR(20) NOT NULL, \`receiptDate\` DATE NOT NULL, \`party\` VARCHAR(255) NOT NULL,
      \`account\` VARCHAR(255) NULL, \`debit\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`credit\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`collection\` DECIMAL(15,2) NOT NULL DEFAULT 0,
      \`narration\` TEXT NULL, \`invNo\` VARCHAR(100) NULL, \`invDate\` VARCHAR(20) NULL, \`fy\` VARCHAR(20) NULL, \`dealingPerson\` VARCHAR(255) NULL,
      \`firm\` VARCHAR(20) NULL, \`sourceRow\` INT NULL, \`syncedAt\` VARCHAR(40) NULL,
      KEY \`idx_salesreceipts_date\` (\`grp\`, \`receiptDate\`), KEY \`idx_salesreceipts_party\` (\`party\`)
    ) DEFAULT CHARSET=utf8mb4`).then(() => undefined).catch((error) => { ready = null; throw error; });
    }
    return ready;
}
