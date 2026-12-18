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
            s(line?.invDate).slice(0, 20), s(line?.fy).slice(0, 20), s(line?.person).slice(0, 255), receiptFirm(group, invNo, account), Number(line?.row) || index + 2, syncedAt, "sheet"];
    });
    return { group, rows, total: Math.round(total * 100) / 100 };
}
export const RECEIPT_COLUMNS = ["grp", "receiptDate", "party", "account", "debit", "credit", "collection", "narration", "invNo", "invDate", "fy", "dealingPerson", "firm", "sourceRow", "syncedAt", "source"];
/**
 * Receipts round 2 (owner, 18-Dec-2026): the "Receipt Register" tab of each firm's register spreadsheet (9001-9004),
 * synced from Tally. Columns: Date, Voucher No, Voucher Type, Party, Amount, Debited To (Bank / TDS / Disc), Against
 * Bills, Narration; a title row above and a TOTAL row below. "Against Bills" is one bill ("LNCB2/26-27/1234", "3080"),
 * several bills with their amounts ("551 (45,186.76) | 556 (44,139.38)"), "On Account", "New Ref 832" or blank. A
 * receipt is saved as one line per bill, so each bill gets its own amount. source = "tally".
 */
export const REGISTER_FIRMS = { "Unit-I": "LNKI-LNCB", "Unit-II": "LNKI-LNCB", LNKI: "LNKI-LNCB", LNPI: "LNPI" };
const REGISTER_HEADER = ["date", "voucher no", "voucher type", "party", "amount", "debited to (bank / tds / disc)", "against bills", "narration"];
const amountOf = (value, where) => {
    const n = typeof value === "number" ? value : Number(s(value).replace(/,/g, "") || 0);
    if (!Number.isFinite(n) || Math.abs(n) > 1e12)
        throw new Error(`${where}: amount "${s(value)}" is not valid.`);
    return Math.round(n * 100) / 100;
};
const dateOf = (value) => {
    const v = s(value);
    const dmy = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : v.slice(0, 10);
    return isDate(iso) ? iso : "";
};
/** "551 (45,186.76) | 556 (44,139.38) | On Account (0.40)" → bill lines; a single bill without an amount takes it all. */
export function billsOf(text, amount, where) {
    const parts = s(text).split("|").map((part) => part.trim()).filter(Boolean);
    if (!parts.length)
        return [{ invNo: "", amount }];
    const lines = parts.map((part) => {
        const m = part.match(/^(.*?)\s*\(\s*(-?[\d,]+(?:\.\d+)?)\s*\)$/);
        const ref = s(m ? m[1] : part).replace(/^new\s*ref\s*/i, "");
        return { invNo: /^on\s*account$/i.test(ref) ? "ON ACCOUNT" : ref.slice(0, 100), amount: m ? amountOf(m[2], where) : null };
    });
    if (lines.length === 1 && lines[0].amount === null)
        return [{ invNo: lines[0].invNo, amount }];
    const named = lines.reduce((t, line) => t + (line.amount || 0), 0);
    const out = lines.filter((line) => line.amount).map((line) => ({ invNo: line.invNo, amount: line.amount }));
    const rest = Math.round((amount - named) * 100) / 100;
    if (Math.abs(rest) >= 0.01)
        out.push({ invNo: "", amount: rest }); // part not split to a bill still lowers the dues
    return out;
}
export function prepareReceiptRegister(body, syncedAt) {
    const firm = s(body?.firm);
    const group = REGISTER_FIRMS[firm];
    if (!group)
        throw new Error(`firm must be one of ${Object.keys(REGISTER_FIRMS).join(", ")}.`);
    const sheet = Array.isArray(body?.rows) ? body.rows : [];
    const head = sheet.findIndex((row) => Array.isArray(row) && s(row[0]).toLowerCase() === "date");
    if (head < 0)
        throw new Error("Header row (Date, Voucher No, …) not found; nothing was changed.");
    const header = sheet[head].map((cell) => s(cell).toLowerCase());
    if (REGISTER_HEADER.some((name, i) => header[i] !== name))
        throw new Error(`Columns must be: ${REGISTER_HEADER.join(", ")}; nothing was changed.`);
    const rows = [];
    let total = 0;
    let sheetTotal = null;
    let receipts = 0;
    sheet.slice(head + 1).forEach((row, index) => {
        if (!Array.isArray(row) || row.every((cell) => !s(cell)))
            return;
        const at = head + index + 2;
        const where = `Row ${at}`;
        if (s(row[0]).toUpperCase() === "TOTAL") {
            sheetTotal = amountOf(row[4], where);
            return;
        }
        const date = dateOf(row[0]);
        if (!date)
            throw new Error(`${where}: date "${s(row[0])}" is not valid; nothing was changed.`);
        const party = s(row[3]).slice(0, 255);
        if (!party)
            throw new Error(`${where}: party is blank; nothing was changed.`);
        const amount = amountOf(row[4], where);
        total += amount;
        receipts += 1;
        const account = s(row[5]).slice(0, 255);
        const narration = [s(row[1]) && `Vch ${s(row[1])}`, s(row[7])].filter(Boolean).join(" · ").slice(0, 2000);
        for (const bill of billsOf(row[6], amount, where)) {
            rows.push([group, date, party, account, 0, bill.amount, bill.amount, narration, bill.invNo, null, null, null, firm, at, syncedAt, "tally"]);
        }
    });
    if (!receipts)
        throw new Error("No receipts received; nothing was changed.");
    if (sheetTotal === null || Math.abs(sheetTotal - total) > 1)
        throw new Error("Receipts do not add up to the sheet's TOTAL row; nothing was changed.");
    return { firm, group, rows, receipts, total: Math.round(total * 100) / 100 };
}
let ready = null;
export function ensureReceiptTable(db) {
    if (!ready) {
        ready = db.query(`CREATE TABLE IF NOT EXISTS \`salesreceipts\` (
      \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`grp\` VARCHAR(20) NOT NULL, \`receiptDate\` DATE NOT NULL, \`party\` VARCHAR(255) NOT NULL,
      \`account\` VARCHAR(255) NULL, \`debit\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`credit\` DECIMAL(15,2) NOT NULL DEFAULT 0, \`collection\` DECIMAL(15,2) NOT NULL DEFAULT 0,
      \`narration\` TEXT NULL, \`invNo\` VARCHAR(100) NULL, \`invDate\` VARCHAR(20) NULL, \`fy\` VARCHAR(20) NULL, \`dealingPerson\` VARCHAR(255) NULL,
      \`firm\` VARCHAR(20) NULL, \`sourceRow\` INT NULL, \`syncedAt\` VARCHAR(40) NULL,
      KEY \`idx_salesreceipts_date\` (\`grp\`, \`receiptDate\`), KEY \`idx_salesreceipts_party\` (\`party\`)
    ) DEFAULT CHARSET=utf8mb4`).then(async () => {
            // Where a row came from (owner, 18-Dec-2026): "sheet" = old Sales Analysis sheet tabs, "tally" = Receipt Register tabs.
            const [cols] = await db.query("SHOW COLUMNS FROM `salesreceipts` LIKE 'source'");
            if (!cols.length)
                await db.query("ALTER TABLE `salesreceipts` ADD COLUMN `source` VARCHAR(10) NULL");
        }).catch((error) => { ready = null; throw error; });
    }
    return ready;
}
