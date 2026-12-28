/**
 * Bank Statements (owner, 28-Dec-2026), in the Receipts section: the daily bank statement of each account in
 * the Bank Master is uploaded (Excel, CSV or PDF), checked, and its lines saved in one common format.
 *
 * bank_statement_uploads  one row per upload. status Draft = read and shown, not saved yet; Saved = lines are in.
 * bank_statement_files    the original file, compressed.
 * bank_statement_lines    one row per bank transaction, once only, however often a day is uploaded.
 * bank_statement_layouts  columns matched by hand for a bank whose headings are not recognised.
 *
 * Reference is a free text column (owner will say its use later). Party, matching and Tally columns are kept ready
 * and stay blank until the matching is built. Bank statements are private: only Admins and users given this menu.
 */
import crypto from "node:crypto";
import zlib from "node:zlib";
import type express from "express";
import type mysql from "mysql2/promise";
import { loadBankAccounts, maskAccountNo, type BankAccount } from "./bankMaster.js";
import { loadPasswords, pdfIsLocked, unlockPdf } from "./filePasswords.js";
import {
  accountInText, checkStatement, columnsOf, findMapping, gridsOfFile, headingKey, linesOfAi, linesOfGrid, mappingProblem, PDF_PROMPT, rupeeText, STATEMENT_FIELDS,
  type Cell, type ParsedStatement, type StatementLine, type StatementMapping,
} from "./bankStatementParse.js";

type User = { id: string; name?: string; email?: string | null; role?: string; status?: string; menuAccess?: string[] };
type Conn = Pick<mysql.PoolConnection, "query">;

export const BANK_STATEMENTS_MENU = "/receipts/bank-statements";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PAGE = 100;
const LINE_COLUMNS = "l.id, l.uploadId, l.bankAccountId, DATE_FORMAT(l.txnDate, '%Y-%m-%d') AS txnDate, DATE_FORMAT(l.valueDate, '%Y-%m-%d') AS valueDate, l.narration, l.chequeNo, l.debit, l.credit, l.balance, l.reference, l.txnType, l.partyName, l.matchedWith, l.matchStatus, l.tallyStatus, l.tallyVoucherNo";

class UserError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const clip = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const paise = (value: unknown) => Math.round(Number(value || 0) * 100);
const money = (value: number) => (value / 100).toFixed(2);
const todayIndia = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const dmy = (date: string) => `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`;

export function canUseBankStatements(user: User | null | undefined) {
  if (!user) return false;
  if (String(user.status || "Active") !== "Active") return false;
  const list = user.menuAccess || [];
  return user.role === "Admin" || list.includes("*") || list.includes(BANK_STATEMENTS_MENU);
}

let ready: Promise<void> | null = null;
export function ensureStatementSchema(db: Conn) {
  if (!ready) {
    ready = (async () => {
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_uploads\` (
        \`id\` VARCHAR(36) NOT NULL PRIMARY KEY, \`bankAccountId\` VARCHAR(36) NOT NULL, \`firmId\` VARCHAR(64) NOT NULL,
        \`status\` VARCHAR(10) NOT NULL DEFAULT 'Draft', \`fromDate\` DATE NULL, \`toDate\` DATE NULL,
        \`openingBalance\` DECIMAL(18,2) NULL, \`closingBalance\` DECIMAL(18,2) NULL, \`totalDebit\` DECIMAL(18,2) NULL, \`totalCredit\` DECIMAL(18,2) NULL,
        \`lineCount\` INT NOT NULL DEFAULT 0, \`addedCount\` INT NOT NULL DEFAULT 0, \`skippedCount\` INT NOT NULL DEFAULT 0,
        \`fileName\` VARCHAR(255) NULL, \`fileType\` VARCHAR(10) NULL, \`draftJson\` LONGTEXT NULL,
        \`uploadedBy\` VARCHAR(255) NULL, \`uploadedById\` VARCHAR(64) NULL, \`uploadedAt\` VARCHAR(40) NOT NULL,
        KEY \`idx_bsu_account\` (\`bankAccountId\`, \`status\`, \`toDate\`)
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_files\` (
        \`uploadId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`data\` LONGBLOB NOT NULL
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_lines\` (
        \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`uploadId\` VARCHAR(36) NOT NULL, \`bankAccountId\` VARCHAR(36) NOT NULL, \`firmId\` VARCHAR(64) NOT NULL,
        \`txnDate\` DATE NOT NULL, \`daySeq\` INT NOT NULL, \`valueDate\` DATE NULL, \`narration\` VARCHAR(1000) NULL, \`chequeNo\` VARCHAR(100) NULL,
        \`debit\` DECIMAL(18,2) NOT NULL DEFAULT 0, \`credit\` DECIMAL(18,2) NOT NULL DEFAULT 0, \`balance\` DECIMAL(18,2) NOT NULL,
        \`reference\` VARCHAR(255) NULL, \`txnType\` VARCHAR(20) NULL, \`partyName\` VARCHAR(255) NULL, \`matchedWith\` VARCHAR(100) NULL,
        \`matchStatus\` VARCHAR(20) NOT NULL DEFAULT 'Unmatched', \`tallyStatus\` VARCHAR(20) NOT NULL DEFAULT 'Pending', \`tallyVoucherNo\` VARCHAR(100) NULL,
        \`lineKey\` VARCHAR(100) NOT NULL, \`createdAt\` VARCHAR(40) NULL, \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL,
        UNIQUE KEY \`uq_bsl_line\` (\`bankAccountId\`, \`lineKey\`),
        KEY \`idx_bsl_order\` (\`bankAccountId\`, \`txnDate\`, \`daySeq\`), KEY \`idx_bsl_upload\` (\`uploadId\`)
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_layouts\` (
        \`bankAccountId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`headingKey\` VARCHAR(500) NOT NULL, \`columnsJson\` TEXT NOT NULL,
        \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL
      ) DEFAULT CHARSET=utf8mb4`);
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
}

/**
 * What makes a bank line the same line in another upload: date, amounts and balance, and for exact repeats their
 * count within the file. Narration is left out because banks print it differently in Excel and PDF.
 */
export function lineKeys(lines: StatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const key = `${line.date}|${line.debit}|${line.credit}|${line.balance}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    return `${key}|${count}`;
  });
}

type SavedLine = { date: string; seq: number; key: string; opening: number; balance: number };
export type Plan = { fresh: Array<StatementLine & { key: string; seq: number }>; skipped: number; gap: { savedDate: string; savedBalance: number } | null };

/** Which lines are new, their place in the day, and whether the statement carries on from what is saved. */
export function planLines(lines: StatementLine[], saved: SavedLine[], before: { date: string; balance: number } | null): Plan {
  const keys = lineKeys(lines);
  const savedKeys = new Map(saved.map((row) => [row.key, row]));
  const byDay = new Map<string, number[]>();
  lines.forEach((line, index) => byDay.set(line.date, [...(byDay.get(line.date) || []), index]));
  const fresh: Plan["fresh"] = [];
  let gap: Plan["gap"] = null;
  let firstDay = true;
  for (const [day, indexes] of byDay) {
    const there = saved.filter((row) => row.date === day).sort((a, b) => a.seq - b.seq);
    const known = indexes.findIndex((index) => savedKeys.has(keys[index]));
    let offset = 0;
    let previous = before;
    if (known >= 0) offset = savedKeys.get(keys[indexes[known]])!.seq - known;
    else if (there.length) {
      // Another part of a day already saved: before its first line, or after its last one.
      const ends = lines[indexes[indexes.length - 1]].balance;
      const starts = lines[indexes[0]].balance - lines[indexes[0]].credit + lines[indexes[0]].debit;
      const after = there[there.length - 1];
      if (ends === there[0].opening && starts !== after.balance) offset = there[0].seq - indexes.length;
      else { offset = after.seq + 1; previous = { date: day, balance: after.balance }; }
    }
    if (firstDay && known !== 0 && previous) {
      const line = lines[indexes[0]];
      if (line.balance - line.credit + line.debit !== previous.balance) gap = { savedDate: previous.date, savedBalance: previous.balance };
    }
    firstDay = false;
    indexes.forEach((index, place) => { if (!savedKeys.has(keys[index])) fresh.push({ ...lines[index], key: keys[index], seq: offset + place }); });
  }
  return { fresh, skipped: lines.length - fresh.length, gap };
}

async function planFor(db: Conn, accountId: string, parsed: ParsedStatement): Promise<Plan> {
  const [rows] = await db.query("SELECT DATE_FORMAT(txnDate, '%Y-%m-%d') AS d, daySeq, lineKey, debit, credit, balance FROM `bank_statement_lines` WHERE bankAccountId = ? AND txnDate BETWEEN ? AND ?", [accountId, parsed.fromDate, parsed.toDate]);
  const saved = (rows as any[]).map((row) => ({ date: row.d, seq: Number(row.daySeq), key: row.lineKey, balance: paise(row.balance), opening: paise(row.balance) - paise(row.credit) + paise(row.debit) }));
  const [prior] = await db.query("SELECT DATE_FORMAT(txnDate, '%Y-%m-%d') AS d, balance FROM `bank_statement_lines` WHERE bankAccountId = ? AND txnDate < ? ORDER BY txnDate DESC, daySeq DESC, id DESC LIMIT 1", [accountId, parsed.fromDate]);
  const before = (prior as any[])[0];
  return planLines(parsed.lines, saved, before ? { date: before.d, balance: paise(before.balance) } : null);
}

/** Places where the saved balance does not carry on: a day's statement is missing there. */
export async function findGaps(db: Conn, accountId?: string) {
  const [rows] = await db.query(
    `SELECT t.bankAccountId, DATE_FORMAT(t.prevDate, '%Y-%m-%d') AS afterDate, DATE_FORMAT(t.txnDate, '%Y-%m-%d') AS beforeDate, t.prevBalance, t.balance - t.credit + t.debit AS opening FROM (
       SELECT bankAccountId, txnDate, debit, credit, balance,
         LAG(balance) OVER (PARTITION BY bankAccountId ORDER BY txnDate, daySeq, id) AS prevBalance,
         LAG(txnDate) OVER (PARTITION BY bankAccountId ORDER BY txnDate, daySeq, id) AS prevDate
       FROM \`bank_statement_lines\` ${accountId ? "WHERE bankAccountId = ?" : ""}
     ) t WHERE t.prevBalance IS NOT NULL AND t.prevBalance + t.credit - t.debit <> t.balance ORDER BY t.txnDate LIMIT 200`, accountId ? [accountId] : []);
  return (rows as any[]).map((row) => ({ bankAccountId: String(row.bankAccountId), afterDate: row.afterDate, beforeDate: row.beforeDate, closing: Number(row.prevBalance), opening: Number(row.opening) }));
}

type Deps = {
  getPool: () => Promise<any>;
  getRequestUser: (req: express.Request) => Promise<User | null>;
  /** Sends a PDF to the app's AI and returns its answer. */
  readPdf: (prompt: string, pdf: Buffer) => Promise<string>;
};

export function registerBankStatements(app: express.Express, deps: Deps) {
  const who = (user: User) => String(user.name || user.email || "User").slice(0, 255);
  const route = (handler: (ctx: { db: mysql.Pool; user: User; req: express.Request; res: express.Response }) => Promise<unknown>) => async (req: express.Request, res: express.Response) => {
    const user = await deps.getRequestUser(req).catch(() => null);
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    if (!canUseBankStatements(user)) return res.status(403).json({ error: "You do not have access to Bank Statements." });
    const db = await deps.getPool().catch(() => null);
    if (!db) return res.status(503).json({ error: "DB connection not available" });
    res.setHeader("Cache-Control", "no-store");
    try {
      await ensureStatementSchema(db);
      const body = await handler({ db, user, req, res });
      if (!res.headersSent) res.json(body);
    } catch (error) {
      if (error instanceof UserError) return res.status(error.status).json({ error: error.message });
      console.error("[bank-statements]", (error as Error).message);
      return res.status(500).json({ error: "Something went wrong with the bank statements. Nothing was saved. Please try again." });
    }
  };
  const label = (account: BankAccount) => `${account.bankName} ${maskAccountNo(account.accountNo)}`;

  app.get("/api/bank-statements/accounts", route(async ({ db }) => {
    const accounts = await loadBankAccounts(db);
    const [last] = await db.query(
      `SELECT bankAccountId, d, balance FROM (SELECT bankAccountId, DATE_FORMAT(txnDate, '%Y-%m-%d') AS d, balance, ROW_NUMBER() OVER (PARTITION BY bankAccountId ORDER BY txnDate DESC, daySeq DESC, id DESC) AS n FROM \`bank_statement_lines\`) t WHERE n = 1`);
    const lastOf = new Map((last as any[]).map((row) => [String(row.bankAccountId), row]));
    return {
      accounts: accounts.filter((account) => account.active === "Yes" || lastOf.has(account.id)).map((account) => ({
        id: account.id, firmId: account.firmId, firmName: account.firmName, bankName: account.bankName, masked: maskAccountNo(account.accountNo), active: account.active,
        lastDate: lastOf.get(account.id)?.d || "", lastBalance: lastOf.has(account.id) ? Number(lastOf.get(account.id).balance) : null,
      })),
      gaps: await findGaps(db),
    };
  }));

  /** Reads the file (first time, or again with columns matched by hand) and shows what will be saved. */
  app.post("/api/bank-statements/preview", route(async ({ db, user, req }) => {
    const body = req.body || {};
    let draftId = clip(body.draftId, 36);
    let accountId = clip(body.accountId, 36);
    let fileName = clip(body.fileName, 255);
    let data: Buffer;
    if (draftId) {
      const [rows] = await db.query("SELECT u.bankAccountId, u.fileName, f.data FROM `bank_statement_uploads` u JOIN `bank_statement_files` f ON f.uploadId = u.id WHERE u.id = ? AND u.status = 'Draft' AND u.uploadedById = ?", [draftId, String(user.id)]);
      const row = (rows as any[])[0];
      if (!row) throw new UserError("This upload is no longer open. Choose the file again.", 404);
      accountId = String(row.bankAccountId); fileName = String(row.fileName || ""); data = zlib.gunzipSync(row.data);
    } else {
      data = Buffer.from(String(body.base64 || "").replace(/^data:[^,]*,/, ""), "base64");
      if (!data.length) throw new UserError("Choose the statement file.");
      if (data.length > MAX_FILE_BYTES) throw new UserError("The file is bigger than 5 MB. Upload a shorter period.");
    }
    const accounts = await loadBankAccounts(db);
    const account = accounts.find((row) => row.id === accountId);
    if (!account || account.active !== "Yes") throw new UserError("Pick the bank account.");
    const ext = (fileName.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
    if (!["xlsx", "xls", "csv", "txt", "pdf"].includes(ext)) throw new UserError("Upload the statement as Excel, CSV or PDF.");
    const others = accounts.filter((row) => row.id !== account.id).map((row) => row.accountNo);

    let lines: StatementLine[] = [];
    let head = "";
    let usedMapping: { mapping: StatementMapping; row: Cell[] } | null = null;
    let choose: { rows: Cell[][]; mapping: StatementMapping; message: string } | null = null;
    if (ext === "pdf") {
      let pdf: Buffer | null = data;
      if (pdfIsLocked(data)) {
        pdf = await unlockPdf(data, await loadPasswords(db as any));
        if (!pdf) throw new UserError("This PDF is password-protected. Save its password in the Password Master (Document Type: Bank Statement) and upload it again.");
      }
      const answer = await deps.readPdf(PDF_PROMPT, pdf).catch((error) => { throw new UserError(`The PDF could not be read: ${clip((error as Error).message, 200)}`, 502); });
      try { const read = linesOfAi(answer); lines = read.lines; head = read.accountNo; } catch (error) { throw new UserError((error as Error).message); }
    } else {
      const grids = await gridsOfFile(data).catch((error) => { throw new UserError((error as Error).message); });
      if (!grids.length) throw new UserError("The file is empty.");
      const [layoutRows] = await db.query("SELECT headingKey, columnsJson FROM `bank_statement_layouts` WHERE bankAccountId = ?", [account.id]);
      const layout = (layoutRows as any[])[0];
      let grid = grids[0];
      let mapping: StatementMapping | null = null;
      if (body.mapping) {
        const columns: StatementMapping["columns"] = {};
        for (const field of STATEMENT_FIELDS) { const value = body.mapping?.columns?.[field]; if (Number.isInteger(value) && value >= 0 && value <= 60) columns[field] = value; }
        mapping = { headerRow: Math.max(0, Math.min(grid.length - 1, Number.parseInt(body.mapping.headerRow, 10) || 0)), columns };
        const problem = mappingProblem(mapping);
        if (problem) throw new UserError(problem);
        usedMapping = { mapping, row: grid[mapping.headerRow] };
      } else {
        for (const sheet of grids) {
          const remembered = layout ? sheet.slice(0, 80).findIndex((row) => headingKey(row) === layout.headingKey) : -1;
          mapping = remembered >= 0 ? { headerRow: remembered, columns: JSON.parse(layout.columnsJson) } : findMapping(sheet);
          if (mapping) { grid = sheet; break; }
        }
      }
      if (!mapping) {
        const guess = grid.slice(0, 80).map((row, index) => ({ index, columns: columnsOf(row) })).sort((a, b) => Object.keys(b.columns).length - Object.keys(a.columns).length)[0];
        choose = { rows: grid.slice(0, 40), mapping: { headerRow: guess?.index || 0, columns: guess?.columns || {} }, message: "This bank's columns were not recognised. Match them once; the app will remember them for this account." };
      } else {
        head = grid.slice(0, mapping.headerRow).map((row) => row.map(String).join(" ")).join("\n");
        try { lines = linesOfGrid(grid, mapping); } catch (error) { throw new UserError((error as Error).message); }
      }
    }

    const named = accountInText(head, account.accountNo, others);
    if (named === "other") throw new UserError(`This statement is of another account, not ${label(account)}. Pick the right bank account.`);

    let parsed: ParsedStatement | null = null;
    let plan: Plan | null = null;
    if (!choose) {
      const [lastRows] = lines.length ? await db.query("SELECT balance FROM `bank_statement_lines` WHERE bankAccountId = ? AND txnDate <= ? ORDER BY txnDate DESC, daySeq DESC, id DESC LIMIT 1", [account.id, lines[0].date]) : [[]];
      const last = (lastRows as any[])[0];
      try { parsed = checkStatement(lines, todayIndia(), last ? paise(last.balance) : null); } catch (error) { throw new UserError((error as Error).message); }
      plan = await planFor(db, account.id, parsed);
    }

    const at = new Date().toISOString();
    const draft = JSON.stringify({ parsed, layout: usedMapping ? { headingKey: headingKey(usedMapping.row), columns: usedMapping.mapping.columns } : null });
    if (draftId) await db.query("UPDATE `bank_statement_uploads` SET draftJson = ?, uploadedAt = ? WHERE id = ? AND status = 'Draft'", [draft, at, draftId]);
    else {
      // Uploads that were read but never saved are cleared after a day.
      const old = new Date(Date.now() - 864e5).toISOString();
      await db.query("DELETE f FROM `bank_statement_files` f JOIN `bank_statement_uploads` u ON u.id = f.uploadId WHERE u.status = 'Draft' AND u.uploadedAt < ?", [old]);
      await db.query("DELETE FROM `bank_statement_uploads` WHERE status = 'Draft' AND uploadedAt < ?", [old]);
      draftId = crypto.randomUUID();
      await db.query("INSERT INTO `bank_statement_files` (uploadId, data) VALUES (?, ?)", [draftId, zlib.gzipSync(data)]);
      await db.query("INSERT INTO `bank_statement_uploads` (id, bankAccountId, firmId, status, fileName, fileType, draftJson, uploadedBy, uploadedById, uploadedAt) VALUES (?, ?, ?, 'Draft', ?, ?, ?, ?, ?, ?)",
        [draftId, account.id, account.firmId, fileName, ext, draft, who(user), String(user.id), at]);
    }
    if (choose || !parsed || !plan) return { draftId, choose };
    const fresh = new Set(plan.fresh.map((line) => line.key));
    const keys = lineKeys(parsed.lines);
    return {
      draftId, fromDate: parsed.fromDate, toDate: parsed.toDate, opening: parsed.opening / 100, closing: parsed.closing / 100, totalDebit: parsed.totalDebit / 100, totalCredit: parsed.totalCredit / 100,
      added: plan.fresh.length, skipped: plan.skipped,
      accountNote: named === "unknown" ? `The file does not show its account number. Check that it is the statement of ${label(account)}.` : "",
      gap: plan.gap ? `The opening balance ${rupeeText(parsed.opening)} does not match the last saved balance ${rupeeText(plan.gap.savedBalance)} of ${dmy(plan.gap.savedDate)}. A statement in between is missing.` : "",
      lines: parsed.lines.map((line, index) => ({ ...line, debit: line.debit / 100, credit: line.credit / 100, balance: line.balance / 100, isNew: fresh.has(keys[index]) })),
    };
  }));

  app.post("/api/bank-statements/:id/save", route(async ({ db, user, req }) => {
    const id = clip(req.params.id, 36);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query("SELECT * FROM `bank_statement_uploads` WHERE id = ? AND uploadedById = ? FOR UPDATE", [id, String(user.id)]);
      const upload = (rows as any[])[0];
      if (!upload) throw new UserError("This upload is no longer open. Choose the file again.", 404);
      if (upload.status === "Saved") throw new UserError("This statement is already saved.", 409);
      const draft = JSON.parse(upload.draftJson || "{}");
      const parsed: ParsedStatement | null = draft.parsed;
      if (!parsed?.lines?.length) throw new UserError("Match the columns first.");
      // One save at a time per account, so two people cannot place the same day twice.
      await conn.query("SELECT id FROM `bank_accounts` WHERE id = ? FOR UPDATE", [upload.bankAccountId]);
      const plan = await planFor(conn, upload.bankAccountId, parsed);
      if (plan.gap && req.body?.allowGap !== true) throw new UserError("The opening balance does not match the last saved balance. Tick the box to save anyway.", 409);
      if (!plan.fresh.length) throw new UserError("Every line of this statement is already saved.", 409);
      const at = new Date().toISOString();
      const values = plan.fresh.map((line) => [id, upload.bankAccountId, upload.firmId, line.date, line.seq, line.valueDate || null, line.narration || null, line.chequeNo || null, money(line.debit), money(line.credit), money(line.balance), line.type, line.key, at]);
      for (let i = 0; i < values.length; i += 500) {
        await conn.query("INSERT INTO `bank_statement_lines` (uploadId, bankAccountId, firmId, txnDate, daySeq, valueDate, narration, chequeNo, debit, credit, balance, txnType, lineKey, createdAt) VALUES ?", [values.slice(i, i + 500)]);
      }
      await conn.query("UPDATE `bank_statement_uploads` SET status = 'Saved', fromDate = ?, toDate = ?, openingBalance = ?, closingBalance = ?, totalDebit = ?, totalCredit = ?, lineCount = ?, addedCount = ?, skippedCount = ?, draftJson = NULL, uploadedAt = ? WHERE id = ?",
        [parsed.fromDate, parsed.toDate, money(parsed.opening), money(parsed.closing), money(parsed.totalDebit), money(parsed.totalCredit), parsed.lines.length, plan.fresh.length, plan.skipped, at, id]);
      if (draft.layout) await conn.query("INSERT INTO `bank_statement_layouts` (bankAccountId, headingKey, columnsJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE headingKey = VALUES(headingKey), columnsJson = VALUES(columnsJson), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)",
        [upload.bankAccountId, draft.layout.headingKey, JSON.stringify(draft.layout.columns), who(user), at]);
      await conn.commit();
      return { ok: true, added: plan.fresh.length, skipped: plan.skipped };
    } catch (error) {
      await conn.rollback().catch(() => undefined);
      throw error;
    } finally { conn.release(); }
  }));

  app.get("/api/bank-statements/uploads", route(async ({ db, req }) => {
    const accountId = clip(req.query.accountId, 36);
    const [rows] = await db.query(
      `SELECT id, bankAccountId, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate, openingBalance, closingBalance, totalDebit, totalCredit, lineCount, addedCount, skippedCount, fileName, uploadedBy, uploadedAt
       FROM \`bank_statement_uploads\` WHERE status = 'Saved' ${accountId ? "AND bankAccountId = ?" : ""} ORDER BY uploadedAt DESC LIMIT 200`, accountId ? [accountId] : []);
    return { uploads: rows };
  }));

  app.get("/api/bank-statements/lines", route(async ({ db, req }) => {
    const where: string[] = []; const params: any[] = [];
    const accountId = clip(req.query.accountId, 36); const from = clip(req.query.from, 10); const to = clip(req.query.to, 10); const search = clip(req.query.search, 100);
    if (accountId) { where.push("l.bankAccountId = ?"); params.push(accountId); }
    if (isDate(from)) { where.push("l.txnDate >= ?"); params.push(from); }
    if (isDate(to)) { where.push("l.txnDate <= ?"); params.push(to); }
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
      const amount = Number(search.replace(/,/g, ""));
      where.push(`(l.narration LIKE ? OR l.chequeNo LIKE ? OR l.reference LIKE ?${Number.isFinite(amount) ? " OR l.debit = ? OR l.credit = ?" : ""})`);
      params.push(like, like, like, ...(Number.isFinite(amount) ? [amount, amount] : []));
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page || "1"), 10) || 1));
    const [[total]] = await db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit FROM \`bank_statement_lines\` l ${clause}`, params) as any;
    const [rows] = await db.query(`SELECT ${LINE_COLUMNS} FROM \`bank_statement_lines\` l ${clause} ORDER BY l.txnDate DESC, l.bankAccountId, l.daySeq DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, PAGE, (page - 1) * PAGE]);
    return { lines: rows, total: Number(total.n), debit: Number(total.debit), credit: Number(total.credit), page, pageSize: PAGE };
  }));

  app.put("/api/bank-statements/lines/:id/reference", route(async ({ db, user, req }) => {
    const reference = clip(req.body?.reference, 255);
    const [result] = await db.query("UPDATE `bank_statement_lines` SET reference = ?, updatedBy = ?, updatedAt = ? WHERE id = ?", [reference || null, who(user), new Date().toISOString(), Number.parseInt(req.params.id, 10) || 0]);
    if (!(result as any).affectedRows) throw new UserError("Line not found.", 404);
    return { ok: true, reference };
  }));

  app.get("/api/bank-statements/:id/file", route(async ({ db, req, res }) => {
    const [rows] = await db.query("SELECT u.fileName, f.data FROM `bank_statement_uploads` u JOIN `bank_statement_files` f ON f.uploadId = u.id WHERE u.id = ? AND u.status = 'Saved'", [clip(req.params.id, 36)]);
    const row = (rows as any[])[0];
    if (!row) throw new UserError("File not found.", 404);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(String(row.fileName || "statement"))}`);
    res.send(zlib.gunzipSync(row.data));
  }));
}
