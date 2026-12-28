/**
 * Bank Statements (owner, 28-Dec-2026), in the Receipts section: the daily bank statement of each account in the Bank
 * Master is uploaded or comes by email (Excel, CSV or PDF), and the money received in it is saved. Payments are not
 * saved and balances are not checked (owner); the original files are kept, so payments can be read from them later.
 *
 * bank_statement_uploads    one row per statement. Draft = read and shown, not saved yet; Saved = its credits are in;
 *                           Waiting = came by email and needs a person's check; Ignored = not needed.
 * bank_statement_files      the original file, compressed.
 * bank_statement_lines      one row per credit, once only, however often a day is uploaded.
 * bank_statement_layouts    columns matched by hand for a bank whose headings are not recognised.
 * bank_statement_mail_jobs  the mail attachments already looked at.
 *
 * Reference is a free text column (owner will say its use later). Every saved credit waits in Pending Bank Tally
 * Posting (tallyStatus Pending) and is linked with its AI receipt (bankReceiptLink.ts). Bank statements are private:
 * only Admins and users given these menus.
 */
import crypto from "node:crypto";
import zlib from "node:zlib";
import type express from "express";
import type mysql from "mysql2/promise";
import fs from "node:fs";
import { loadBankAccounts, maskAccountNo, type BankAccount } from "./bankMaster.js";
import { isUnlockedCopy, loadPasswords, pdfIsLocked, unlockedName, unlockPdf } from "./filePasswords.js";
import { storedFilePath } from "./mailIntake.js";
import { linkByHand, linkReceipts, receiptsWithoutBankLine, unlink, withReceipts } from "./bankReceiptLink.js";
import {
  accountInText, accountNamed, columnsOf, creditsOf, findMapping, gridsOfFile, headingKey, linesOfAi, linesOfGrid, mappingProblem, PDF_PROMPT, STATEMENT_FIELDS,
  type Cell, type ParsedStatement, type StatementLine, type StatementMapping,
} from "./bankStatementParse.js";

type User = { id: string; name?: string; email?: string | null; role?: string; status?: string; menuAccess?: string[] };
type Conn = Pick<mysql.PoolConnection, "query">;

export const BANK_STATEMENTS_MENU = "/receipts/bank-statements";
export const BANK_TALLY_MENU = "/receipts/bank-pending-tally";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PAGE = 100;
const LINE_COLUMNS = "l.id, l.uploadId, l.bankAccountId, DATE_FORMAT(l.txnDate, '%Y-%m-%d') AS txnDate, DATE_FORMAT(l.valueDate, '%Y-%m-%d') AS valueDate, l.narration, l.chequeNo, l.credit, l.reference, l.txnType, l.partyName, l.matchedWith, l.matchStatus, l.tallyStatus, l.tallyVoucherNo, l.firmId, l.receiptId, l.notReceiptId";

class UserError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const clip = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const paise = (value: unknown) => Math.round(Number(value || 0) * 100);
const money = (value: number) => (value / 100).toFixed(2);
const todayIndia = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

export function canUseBankStatements(user: User | null | undefined) {
  if (!user) return false;
  if (String(user.status || "Active") !== "Active") return false;
  const list = user.menuAccess || [];
  return user.role === "Admin" || list.includes("*") || list.includes(BANK_STATEMENTS_MENU) || list.includes(BANK_TALLY_MENU);
}

let ready: Promise<void> | null = null;
export function ensureStatementSchema(db: Conn) {
  if (!ready) {
    ready = (async () => {
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_uploads\` (
        \`id\` VARCHAR(36) NOT NULL PRIMARY KEY, \`bankAccountId\` VARCHAR(36) NOT NULL, \`firmId\` VARCHAR(64) NOT NULL,
        \`status\` VARCHAR(10) NOT NULL DEFAULT 'Draft', \`fromDate\` DATE NULL, \`toDate\` DATE NULL,
        \`totalCredit\` DECIMAL(18,2) NULL,
        \`lineCount\` INT NOT NULL DEFAULT 0, \`addedCount\` INT NOT NULL DEFAULT 0, \`skippedCount\` INT NOT NULL DEFAULT 0,
        \`fileName\` VARCHAR(255) NULL, \`fileType\` VARCHAR(10) NULL, \`draftJson\` LONGTEXT NULL,
        \`uploadedBy\` VARCHAR(255) NULL, \`uploadedById\` VARCHAR(64) NULL, \`uploadedAt\` VARCHAR(40) NOT NULL,
        \`mailId\` VARCHAR(36) NULL, \`attachmentId\` VARCHAR(36) NULL, \`fileHash\` VARCHAR(64) NULL, \`note\` VARCHAR(500) NULL,
        \`autoReady\` TINYINT NOT NULL DEFAULT 0, \`checkedAt\` VARCHAR(40) NULL,
        KEY \`idx_bsu_hash\` (\`fileHash\`), KEY \`idx_bsu_account\` (\`bankAccountId\`, \`status\`, \`toDate\`)
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_files\` (
        \`uploadId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`data\` LONGBLOB NOT NULL
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_lines\` (
        \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY, \`uploadId\` VARCHAR(36) NOT NULL, \`bankAccountId\` VARCHAR(36) NOT NULL, \`firmId\` VARCHAR(64) NOT NULL,
        \`txnDate\` DATE NOT NULL, \`daySeq\` INT NOT NULL, \`valueDate\` DATE NULL, \`narration\` VARCHAR(1000) NULL, \`chequeNo\` VARCHAR(100) NULL,
        \`credit\` DECIMAL(18,2) NOT NULL, \`balance\` DECIMAL(18,2) NULL,
        \`reference\` VARCHAR(255) NULL, \`txnType\` VARCHAR(20) NULL, \`partyName\` VARCHAR(255) NULL, \`matchedWith\` VARCHAR(100) NULL,
        \`matchStatus\` VARCHAR(20) NOT NULL DEFAULT 'Unmatched', \`tallyStatus\` VARCHAR(20) NOT NULL DEFAULT 'Pending', \`tallyVoucherNo\` VARCHAR(100) NULL,
        \`receiptId\` VARCHAR(36) NULL, \`notReceiptId\` VARCHAR(36) NULL,
        \`createdAt\` VARCHAR(40) NULL, \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL,
        UNIQUE KEY \`uq_bsl_receipt\` (\`receiptId\`),
        KEY \`idx_bsl_order\` (\`bankAccountId\`, \`txnDate\`, \`daySeq\`), KEY \`idx_bsl_upload\` (\`uploadId\`)
      ) DEFAULT CHARSET=utf8mb4`);
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_layouts\` (
        \`bankAccountId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`headingKey\` VARCHAR(500) NOT NULL, \`columnsJson\` TEXT NOT NULL,
        \`updatedBy\` VARCHAR(255) NULL, \`updatedAt\` VARCHAR(40) NULL
      ) DEFAULT CHARSET=utf8mb4`);
      // One row per mail attachment looked at, so each is read once.
      await db.query(`CREATE TABLE IF NOT EXISTS \`bank_statement_mail_jobs\` (
        \`attachmentId\` VARCHAR(36) NOT NULL PRIMARY KEY, \`status\` VARCHAR(20) NOT NULL, \`attempts\` INT NOT NULL DEFAULT 0,
        \`note\` VARCHAR(500) NULL, \`updatedAt\` VARCHAR(40) NOT NULL
      ) DEFAULT CHARSET=utf8mb4`);
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
}

type SavedLine = { date: string; credit: number; balance: number | null; narration: string; chequeNo: string };
const loose = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Numbers long enough to be a UTR or cheque number. */
const refs = (line: { narration: string; chequeNo: string }) => `${line.chequeNo} ${line.narration}`.toUpperCase().split(/[^A-Z0-9]+/).filter((word) => word.length >= 6 && /\d{4}/.test(word)).map((word) => word.replace(/^0+/, ""));

/** The same bank entry read again: same day and amount, and the same printed balance or, without one, the same UTR or text. */
export function sameEntry(a: SavedLine, b: SavedLine): boolean {
  if (a.date !== b.date || a.credit !== b.credit) return false;
  if (a.balance !== null && b.balance !== null) return Math.abs(a.balance) === Math.abs(b.balance);
  const [x, y] = [loose(a.narration), loose(b.narration)];
  if (x === y || (x.length >= 8 && y.includes(x)) || (y.length >= 8 && x.includes(y))) return true;
  const other = new Set(refs(b));
  return refs(a).some((ref) => other.has(ref));
}

/** For each line, whether it is new. Each saved line answers for one line only, so real repeats are kept. */
export function newLines(lines: StatementLine[], saved: SavedLine[]): boolean[] {
  const left = [...saved];
  return lines.map((line) => {
    const at = left.findIndex((row) => sameEntry(line, row));
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

async function newOf(db: Conn, accountId: string, parsed: ParsedStatement): Promise<boolean[]> {
  const [rows] = await db.query("SELECT DATE_FORMAT(txnDate, '%Y-%m-%d') AS d, credit, balance, narration, chequeNo FROM `bank_statement_lines` WHERE bankAccountId = ? AND txnDate BETWEEN ? AND ? ORDER BY txnDate, id", [accountId, parsed.fromDate, parsed.toDate]);
  return newLines(parsed.lines, (rows as any[]).map((row) => ({ date: row.d, credit: paise(row.credit), balance: row.balance === null ? null : paise(row.balance), narration: String(row.narration || ""), chequeNo: String(row.chequeNo || "") })));
}

type Deps = {
  getPool: () => Promise<any>;
  getRequestUser: (req: express.Request) => Promise<User | null>;
  /** Sends a PDF to the app's AI and returns its answer. */
  readPdf: (prompt: string, pdf: Buffer) => Promise<string>;
};

const label = (account: BankAccount) => `${account.bankName} ${maskAccountNo(account.accountNo)}`;
const extOf = (fileName: string) => (fileName.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
const FILE_TYPES = ["xlsx", "xls", "csv", "txt", "pdf"];

type RawRead = {
  lines: StatementLine[]; head: string;
  layout: { headingKey: string; columns: StatementMapping["columns"] } | null;
  choose: { rows: Cell[][]; mapping: StatementMapping; message: string } | null;
};
type Draft = { parsed?: ParsedStatement | null; layout?: RawRead["layout"]; pdf?: { lines: StatementLine[]; head: string } };

/** The lines printed in a file, before any check of balances. account = whose remembered columns to use, when known. */
async function readFile(db: Conn, readPdf: Deps["readPdf"], fileName: string, data: Buffer, account: BankAccount | null, sentMapping?: any): Promise<RawRead> {
  if (extOf(fileName) === "pdf") {
    let pdf: Buffer | null = data;
    if (pdfIsLocked(data)) {
      pdf = await unlockPdf(data, await loadPasswords(db as any));
      if (!pdf) throw new UserError("This PDF is password-protected. Save its password in the Password Master (Document Type: Bank Statement) and try again.");
    }
    const answer = await readPdf(PDF_PROMPT, pdf).catch((error) => { throw new UserError(`The PDF could not be read: ${clip((error as Error).message, 200)}`, 502); });
    try { const read = linesOfAi(answer); return { lines: read.lines, head: read.accountNo, layout: null, choose: null }; } catch (error) { throw new UserError((error as Error).message); }
  }
  const grids = await gridsOfFile(data).catch((error) => { throw new UserError((error as Error).message); });
  if (!grids.length) throw new UserError("The file is empty.");
  let grid = grids[0];
  let mapping: StatementMapping | null = null;
  let layout: RawRead["layout"] = null;
  if (sentMapping) {
    const columns: StatementMapping["columns"] = {};
    for (const field of STATEMENT_FIELDS) { const value = sentMapping?.columns?.[field]; if (Number.isInteger(value) && value >= 0 && value <= 60) columns[field] = value; }
    mapping = { headerRow: Math.max(0, Math.min(grid.length - 1, Number.parseInt(sentMapping.headerRow, 10) || 0)), columns };
    const problem = mappingProblem(mapping);
    if (problem) throw new UserError(problem);
    layout = { headingKey: headingKey(grid[mapping.headerRow]), columns };
  } else {
    const [layoutRows] = account ? await db.query("SELECT headingKey, columnsJson FROM `bank_statement_layouts` WHERE bankAccountId = ?", [account.id]) : [[]];
    const saved = (layoutRows as any[])[0];
    for (const sheet of grids) {
      const remembered = saved ? sheet.slice(0, 80).findIndex((row) => headingKey(row) === saved.headingKey) : -1;
      mapping = remembered >= 0 ? { headerRow: remembered, columns: JSON.parse(saved.columnsJson) } : findMapping(sheet);
      if (mapping) { grid = sheet; break; }
    }
  }
  const textOf = (rows: Cell[][]) => rows.map((row) => row.map(String).join(" ")).join("\n");
  if (!mapping) {
    const guess = grid.slice(0, 80).map((row, index) => ({ index, columns: columnsOf(row) })).sort((a, b) => Object.keys(b.columns).length - Object.keys(a.columns).length)[0];
    return { lines: [], head: textOf(grid.slice(0, 20)), layout: null, choose: { rows: grid.slice(0, 40), mapping: { headerRow: guess?.index || 0, columns: guess?.columns || {} }, message: "This bank's columns were not recognised. Match them once; the app will remember them for this account." } };
  }
  try { return { lines: linesOfGrid(grid, mapping), head: textOf(grid.slice(0, mapping.headerRow)), layout, choose: null }; } catch (error) { throw new UserError((error as Error).message); }
}

function readCredits(lines: StatementLine[]): ParsedStatement {
  try { return creditsOf(lines, todayIndia()); } catch (error) { throw new UserError((error as Error).message); }
}

/** The bare address of a mail's sender. */
export const senderAddress = (value: unknown) => { const text = String(value ?? ""); return (text.match(/<([^<>]+)>\s*$/)?.[1] || text).trim().toLowerCase(); };

class NeedsCheck extends Error {}
class NothingNew extends UserError { constructor() { super("There is nothing new to save in this statement.", 409); } }

/**
 * Saves the credits of a read statement. By a person (user), or by itself from an email (user null): then only when a
 * statement of this account from the same sender was accepted before, so a stranger's mail never goes in by itself.
 */
async function saveUpload(db: mysql.Pool, id: string, user: User | null, by: string) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM `bank_statement_uploads` WHERE id = ? FOR UPDATE", [id]);
    const upload = (rows as any[])[0];
    if (upload?.status === "Saved") throw new UserError("This statement is already saved.", 409);
    if (!upload || !(upload.status === "Waiting" || (upload.status === "Draft" && user && String(upload.uploadedById) === String(user.id)))) throw new UserError("This upload is no longer open. Choose the file again.", 404);
    const draft: Draft = JSON.parse(upload.draftJson || "{}");
    const parsed = draft.parsed;
    if (!parsed?.lines?.length || !upload.bankAccountId) throw new UserError("Open the statement and check it first.");
    // One save at a time per account, so two people cannot place the same day twice.
    await conn.query("SELECT id FROM `bank_accounts` WHERE id = ? FOR UPDATE", [upload.bankAccountId]);
    const isNew = await newOf(conn, upload.bankAccountId, parsed);
    const fresh = parsed.lines.filter((_, index) => isNew[index]);
    if (!fresh.length) throw new NothingNew();
    if (!user) {
      const [mails] = await conn.query("SELECT id, sender FROM `mail_messages` WHERE id = ? OR id IN (SELECT mailId FROM `bank_statement_uploads` WHERE bankAccountId = ? AND status = 'Saved' AND mailId IS NOT NULL)", [upload.mailId, upload.bankAccountId]);
      const from = senderAddress((mails as any[]).find((row) => row.id === upload.mailId)?.sender);
      if (!from || !(mails as any[]).some((row) => row.id !== upload.mailId && senderAddress(row.sender) === from)) throw new NeedsCheck("First statement of this account from this sender: check it once. Later ones are saved by themselves.");
    }
    const at = new Date().toISOString();
    const place = new Map<string, number>();
    const values = fresh.map((line) => {
      const seq = (place.get(line.date) || 0) + 1; place.set(line.date, seq);
      return [id, upload.bankAccountId, upload.firmId, line.date, seq, line.valueDate || null, line.narration || null, line.chequeNo || null, money(line.credit), line.balance === null ? null : money(line.balance), line.type, at];
    });
    for (let i = 0; i < values.length; i += 500) {
      await conn.query("INSERT INTO `bank_statement_lines` (uploadId, bankAccountId, firmId, txnDate, daySeq, valueDate, narration, chequeNo, credit, balance, txnType, createdAt) VALUES ?", [values.slice(i, i + 500)]);
    }
    await conn.query("UPDATE `bank_statement_uploads` SET status = 'Saved', note = NULL, fromDate = ?, toDate = ?, totalCredit = ?, lineCount = ?, addedCount = ?, skippedCount = ?, draftJson = NULL, uploadedBy = ?, uploadedAt = ? WHERE id = ?",
      [parsed.fromDate, parsed.toDate, money(parsed.totalCredit), parsed.lines.length, fresh.length, parsed.lines.length - fresh.length, by, at, id]);
    if (draft.layout) await conn.query("INSERT INTO `bank_statement_layouts` (bankAccountId, headingKey, columnsJson, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE headingKey = VALUES(headingKey), columnsJson = VALUES(columnsJson), updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)",
      [upload.bankAccountId, draft.layout.headingKey, JSON.stringify(draft.layout.columns), by, at]);
    await conn.commit();
    return { ok: true, added: fresh.length, skipped: parsed.lines.length - fresh.length };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally { conn.release(); }
}

// ---------- statements that come by email (owner, 28-Dec-2026) ----------

const AI_NAME = "AI (email)";
const MAIL_ATTEMPTS = 3;
const STATEMENT_WORDS = /statement|\bstmt|e-?stmt|passbook|transaction|account ?activity|\btxns?\b/i;

/** How likely a mail's file is one of our bank statements, from its name, subject and sender, before it is opened. */
export function statementHint(mail: { fileName: string; subject: string; sender: string }, accounts: Pick<BankAccount, "accountNo" | "bankName">[]): "strong" | "maybe" | "no" {
  if (!FILE_TYPES.includes(extOf(mail.fileName))) return "no";
  const name = mail.fileName.replace(/[_.]+/g, " ");
  const words = `${name} ${mail.subject}`;
  if (accountNamed(words, accounts)) return "strong";
  const statement = STATEMENT_WORDS.test(words);
  const all = `${words} ${mail.sender}`.toLowerCase();
  const bank = /\bbank\b|bank\.(in|com|co|net)|e-?statement/.test(all) || accounts.some((account) => {
    const key = account.bankName.toLowerCase().replace(/\b(bank|ltd|limited|the|of)\b/g, " ").replace(/\s+/g, " ").trim();
    return key.length > 2 && new RegExp(`\\b${key.replace(/[^a-z0-9 ]/g, ".")}`).test(all);
  });
  return statement && bank ? "strong" : statement || bank ? "maybe" : "no";
}

type MailFile = { attachmentId: string; mailId: string; fileName: string; subject: string; sender: string; data: Buffer };

/** Reads one file from a mail: saves it by itself when it is surely ours, keeps it waiting for a check, or leaves it. Returns what happened. */
export async function takeMailFile(db: mysql.Pool, readPdf: Deps["readPdf"], file: MailFile, lastTry = true): Promise<string> {
  const accounts = (await loadBankAccounts(db as any)).filter((account) => account.active === "Yes");
  const hint = statementHint(file, accounts);
  const isPdf = extOf(file.fileName) === "pdf";
  // A PDF is sent to the AI, so only one that looks like a bank statement; Excel and CSV are opened here.
  if (hint === "no" || (isPdf && hint !== "strong") || !file.data.length || file.data.length > MAX_FILE_BYTES) return "Not a bank statement";
  const hash = crypto.createHash("sha256").update(file.data).digest("hex");
  const [same] = await db.query("SELECT id FROM `bank_statement_uploads` WHERE status <> 'Draft' AND (fileHash = ? OR attachmentId = ?) LIMIT 1", [hash, file.attachmentId]);
  if ((same as any[]).length) return "Same file already received";

  if (isPdf && pdfIsLocked(file.data)) {
    const [opened] = await db.query("SELECT id FROM `mail_attachments` WHERE mailId = ? AND filename = ? LIMIT 1", [file.mailId, unlockedName(file.fileName)]);
    if ((opened as any[]).length) return "Its opened copy is read instead";
  }

  let account: BankAccount | null = null;
  let inFile = false;
  let draft: Draft = {};
  let note = "";
  try {
    let raw = await readFile(db, readPdf, file.fileName, file.data, null);
    account = accountNamed(raw.head, accounts);
    if (!account) account = accountNamed(file.fileName.replace(/[_.]+/g, " "), accounts);
    inFile = Boolean(account);
    if (!account) account = accountNamed(file.subject, accounts);
    // Not named anywhere: kept only when it clearly is a bank statement (a supplier's ledger has the same columns).
    if (!account && hint !== "strong") return "Not a bank statement";
    if (account && !isPdf) raw = await readFile(db, readPdf, file.fileName, file.data, account); // with its remembered columns
    if (raw.choose && hint !== "strong") return "Not a bank statement";
    if (isPdf) draft.pdf = { lines: raw.lines, head: raw.head };
    if (raw.choose) note = "The columns were not recognised. Open it and match them once.";
    else if (!account) note = raw.lines.length || !isPdf ? `The account number in it is not in the Bank Master, or it shows none.` : "No transactions were found in it.";
    else {
      draft.parsed = readCredits(raw.lines);
      if (inFile && !draft.parsed.lines.length) return "No money received in it";
      if (!inFile) note = "The file does not show its account number. Check the account.";
    }
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    if (error.status === 502 && !lastTry) throw error; // the AI did not answer: tried again
    if (hint !== "strong") return "Not a bank statement";
    note = error.message;
  }

  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const autoReady = Boolean(draft.parsed && inFile);
  await db.query("INSERT INTO `bank_statement_files` (uploadId, data) VALUES (?, ?)", [id, zlib.gzipSync(file.data)]);
  await db.query("INSERT INTO `bank_statement_uploads` (id, bankAccountId, firmId, status, fileName, fileType, draftJson, uploadedBy, uploadedAt, mailId, attachmentId, fileHash, note, autoReady, checkedAt) VALUES (?, ?, ?, 'Waiting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, account?.id || "", account?.firmId || "", clip(file.fileName, 255), extOf(file.fileName), JSON.stringify(draft), AI_NAME, at, file.mailId, file.attachmentId, hash, clip(note, 500) || null, autoReady ? 1 : 0, at]);
  // The opened copy of a locked PDF replaces the locked one that was waiting.
  if (isUnlockedCopy(file.fileName)) {
    const [locked] = await db.query("SELECT id, fileName FROM `bank_statement_uploads` WHERE mailId = ? AND status = 'Waiting' AND id <> ?", [file.mailId, id]);
    for (const row of locked as any[]) if (unlockedName(String(row.fileName)) === file.fileName) await ignoreUpload(db, String(row.id), "Opened with its password");
  }
  return autoReady ? trySaveWaiting(db, id) : `Waiting: ${note}`;
}

async function ignoreUpload(db: Conn, id: string, note: string) {
  const [result] = await db.query("UPDATE `bank_statement_uploads` SET status = 'Ignored', draftJson = NULL, note = ? WHERE id = ? AND status = 'Waiting'", [clip(note, 500), id]);
  if (!(result as any).affectedRows) return false;
  await db.query("DELETE FROM `bank_statement_files` WHERE uploadId = ?", [id]);
  return true;
}

async function trySaveWaiting(db: mysql.Pool, id: string): Promise<string> {
  try {
    const saved = await saveUpload(db, id, null, AI_NAME);
    return `Saved ${saved.added} receipts`;
  } catch (error) {
    if (error instanceof NothingNew) { await ignoreUpload(db, id, "Everything in it was already saved"); return "Everything in it was already saved"; }
    if (!(error instanceof NeedsCheck)) throw error;
    await db.query("UPDATE `bank_statement_uploads` SET note = ?, checkedAt = ? WHERE id = ? AND status = 'Waiting'", [clip(error.message, 500), new Date().toISOString(), id]);
    return `Waiting: ${error.message}`;
  }
}

/** One round: new files from mails received on or after `from`, oldest first; then waiting ones a later save may have cleared. */
export async function runMailStatements(db: mysql.Pool, readPdf: Deps["readPdf"], from: string, limit = 40) {
  await ensureStatementSchema(db);
  const stale = new Date(Date.now() - 15 * 60_000).toISOString();
  // WhatsApp files (stored under wa/) are not taken.
  const [rows] = await db.query(
    `SELECT a.id, a.mailId, a.filename, a.localPath, a.sizeBytes, m.subject, m.sender, j.attempts FROM \`mail_attachments\` a JOIN \`mail_messages\` m ON m.id = a.mailId
     LEFT JOIN \`bank_statement_mail_jobs\` j ON j.attachmentId = a.id
     WHERE m.receivedAt >= ? AND a.localPath IS NOT NULL AND a.localPath <> '' AND a.localPath NOT LIKE 'wa/%'
       AND (j.attachmentId IS NULL OR (j.attempts < ${MAIL_ATTEMPTS} AND (j.status = 'Retry' OR (j.status = 'Working' AND j.updatedAt < ?))))
     ORDER BY m.receivedAt, a.filename LIMIT ?`, [from, stale, limit]);
  for (const row of rows as any[]) {
    const id = String(row.id);
    const now = () => new Date().toISOString();
    // Claimed first, so two server processes never read the same file.
    const [claim] = row.attempts === null
      ? await db.query("INSERT IGNORE INTO `bank_statement_mail_jobs` (attachmentId, status, attempts, updatedAt) VALUES (?, 'Working', 1, ?)", [id, now()])
      : await db.query("UPDATE `bank_statement_mail_jobs` SET status = 'Working', attempts = attempts + 1, updatedAt = ? WHERE attachmentId = ? AND attempts = ?", [now(), id, Number(row.attempts)]);
    if (!(claim as any).affectedRows) continue;
    const lastTry = Number(row.attempts || 0) + 1 >= MAIL_ATTEMPTS;
    let status = "Done"; let note = "";
    try {
      const fileName = String(row.filename || "");
      if (!FILE_TYPES.includes(extOf(fileName)) || Number(row.sizeBytes) > MAX_FILE_BYTES) note = "Not a bank statement";
      else {
        const full = storedFilePath(row.localPath);
        const data = full && fs.existsSync(full) ? fs.readFileSync(full) : null;
        note = data ? await takeMailFile(db, readPdf, { attachmentId: id, mailId: String(row.mailId), fileName, subject: String(row.subject || ""), sender: String(row.sender || ""), data }, lastTry) : "The file is not on the server";
      }
    } catch (error) {
      status = lastTry ? "Failed" : "Retry"; note = (error as Error).message;
      console.warn("[bank-statements] mail file:", note);
    }
    await db.query("UPDATE `bank_statement_mail_jobs` SET status = ?, note = ?, updatedAt = ? WHERE attachmentId = ?", [status, clip(note, 500), now(), id]);
  }
  const [again] = await db.query("SELECT u.id FROM `bank_statement_uploads` u WHERE u.status = 'Waiting' AND u.autoReady = 1 AND EXISTS (SELECT 1 FROM `bank_statement_uploads` s WHERE s.bankAccountId = u.bankAccountId AND s.status = 'Saved' AND s.uploadedAt > u.checkedAt) ORDER BY u.uploadedAt LIMIT 20");
  for (const row of again as any[]) await trySaveWaiting(db, String(row.id)).catch((error) => console.warn("[bank-statements] waiting file:", (error as Error).message));
}

/** Looks for bank statements in the collected mails every minute. */
export function startBankStatementMails(deps: Pick<Deps, "getPool" | "readPdf">, from: string) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { const db = await deps.getPool(); if (db) await runMailStatements(db, deps.readPdf, from); }
    catch (error) { if ((error as any)?.code !== "ER_NO_SUCH_TABLE") console.warn("[bank-statements] mail round:", (error as Error).message); }
    finally { running = false; }
  };
  setInterval(run, 60_000).unref();
}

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

  app.get("/api/bank-statements/accounts", route(async ({ db }) => {
    const accounts = await loadBankAccounts(db);
    const [last] = await db.query("SELECT bankAccountId, DATE_FORMAT(MAX(toDate), '%Y-%m-%d') AS d FROM `bank_statement_uploads` WHERE status = 'Saved' GROUP BY bankAccountId");
    const lastOf = new Map((last as any[]).map((row) => [String(row.bankAccountId), String(row.d || "")]));
    return {
      accounts: accounts.filter((account) => account.active === "Yes" || lastOf.has(account.id)).map((account) => ({
        id: account.id, firmId: account.firmId, firmName: account.firmName, bankName: account.bankName, masked: maskAccountNo(account.accountNo), active: account.active,
        lastDate: lastOf.get(account.id) || "",
      })),
    };
  }));

  /** Reads the file (first time, again with columns matched by hand, or one that came by email) and shows what will be saved. */
  app.post("/api/bank-statements/preview", route(async ({ db, user, req }) => {
    const body = req.body || {};
    let draftId = clip(body.draftId, 36);
    let accountId = clip(body.accountId, 36);
    let fileName = clip(body.fileName, 255);
    let data: Buffer;
    let earlier: Draft = {};
    if (draftId) {
      const [rows] = await db.query("SELECT u.bankAccountId, u.fileName, u.status, u.draftJson, f.data FROM `bank_statement_uploads` u JOIN `bank_statement_files` f ON f.uploadId = u.id WHERE u.id = ? AND (u.status = 'Waiting' OR (u.status = 'Draft' AND u.uploadedById = ?))", [draftId, String(user.id)]);
      const row = (rows as any[])[0];
      if (!row) throw new UserError("This upload is no longer open. Choose the file again.", 404);
      if (row.status === "Draft" || !accountId) accountId = String(row.bankAccountId);
      fileName = String(row.fileName || ""); data = zlib.gunzipSync(row.data); earlier = JSON.parse(row.draftJson || "{}");
    } else {
      data = Buffer.from(String(body.base64 || "").replace(/^data:[^,]*,/, ""), "base64");
      if (!data.length) throw new UserError("Choose the statement file.");
      if (data.length > MAX_FILE_BYTES) throw new UserError("The file is bigger than 5 MB. Upload a shorter period.");
    }
    const accounts = await loadBankAccounts(db as any);
    const account = accounts.find((row) => row.id === accountId);
    if (!account || account.active !== "Yes") throw new UserError("Pick the bank account.");
    if (!FILE_TYPES.includes(extOf(fileName))) throw new UserError("Upload the statement as Excel, CSV or PDF.");

    // A PDF the AI has already read is not sent again.
    const raw: RawRead = earlier.pdf?.lines?.length ? { ...earlier.pdf, layout: null, choose: null } : await readFile(db, deps.readPdf, fileName, data, account, body.mapping);
    const named = accountInText(raw.head, account.accountNo, accounts.filter((row) => row.id !== account.id).map((row) => row.accountNo));
    if (named === "other") throw new UserError(`This statement is of another account, not ${label(account)}. Pick the right bank account.`);
    const parsed = raw.choose ? null : readCredits(raw.lines);
    if (parsed && !parsed.lines.length) throw new UserError("There is no money received in this statement.");
    const isNew = parsed ? await newOf(db, account.id, parsed) : [];

    const at = new Date().toISOString();
    const draft = JSON.stringify({ parsed, layout: raw.layout, pdf: extOf(fileName) === "pdf" ? { lines: raw.lines, head: raw.head } : undefined } satisfies Draft);
    if (draftId) await db.query("UPDATE `bank_statement_uploads` SET draftJson = ?, autoReady = IF(bankAccountId = ?, autoReady, 0), bankAccountId = ?, firmId = ? WHERE id = ? AND status IN ('Draft', 'Waiting')", [draft, account.id, account.id, account.firmId, draftId]);
    else {
      // Uploads that were read but never saved are cleared after a day.
      const old = new Date(Date.now() - 864e5).toISOString();
      await db.query("DELETE f FROM `bank_statement_files` f JOIN `bank_statement_uploads` u ON u.id = f.uploadId WHERE u.status = 'Draft' AND u.uploadedAt < ?", [old]);
      await db.query("DELETE FROM `bank_statement_uploads` WHERE status = 'Draft' AND uploadedAt < ?", [old]);
      draftId = crypto.randomUUID();
      await db.query("INSERT INTO `bank_statement_files` (uploadId, data) VALUES (?, ?)", [draftId, zlib.gzipSync(data)]);
      await db.query("INSERT INTO `bank_statement_uploads` (id, bankAccountId, firmId, status, fileName, fileType, draftJson, uploadedBy, uploadedById, uploadedAt, fileHash) VALUES (?, ?, ?, 'Draft', ?, ?, ?, ?, ?, ?, ?)",
        [draftId, account.id, account.firmId, fileName, extOf(fileName), draft, who(user), String(user.id), at, crypto.createHash("sha256").update(data).digest("hex")]);
    }
    if (raw.choose || !parsed) return { draftId, choose: raw.choose };
    const added = isNew.filter(Boolean).length;
    return {
      draftId, fromDate: parsed.fromDate, toDate: parsed.toDate, totalCredit: parsed.totalCredit / 100, added, skipped: isNew.length - added,
      accountNote: named === "unknown" ? `The file does not show its account number. Check that it is the statement of ${label(account)}.` : "",
      lines: parsed.lines.map((line, index) => ({ date: line.date, narration: line.narration, chequeNo: line.chequeNo, type: line.type, credit: line.credit / 100, isNew: isNew[index] })),
    };
  }));

  app.post("/api/bank-statements/:id/save", route(({ db, user, req }) => saveUpload(db, clip(req.params.id, 36), user, who(user))));

  /** Statements from emails that wait for a check. */
  app.get("/api/bank-statements/waiting", route(async ({ db }) => {
    const [rows] = await db.query("SELECT u.id, u.bankAccountId, u.fileName, u.note, u.uploadedAt, m.sender, m.subject FROM `bank_statement_uploads` u LEFT JOIN `mail_messages` m ON m.id = u.mailId WHERE u.status = 'Waiting' ORDER BY u.uploadedAt LIMIT 200")
      .catch((error: any) => { if (error?.code === "ER_NO_SUCH_TABLE") return [[]] as any; throw error; });
    return { waiting: rows };
  }));
  app.post("/api/bank-statements/:id/ignore", route(async ({ db, user, req }) => {
    if (!(await ignoreUpload(db, clip(req.params.id, 36), `Ignored by ${who(user)}`))) throw new UserError("This statement is no longer waiting.", 404);
    return { ok: true };
  }));

  app.get("/api/bank-statements/uploads", route(async ({ db, req }) => {
    const accountId = clip(req.query.accountId, 36);
    const [rows] = await db.query(
      `SELECT id, bankAccountId, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate, totalCredit, lineCount, addedCount, skippedCount, fileName, uploadedBy, uploadedAt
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
      where.push(`(l.narration LIKE ? OR l.chequeNo LIKE ? OR l.reference LIKE ?${Number.isFinite(amount) ? " OR l.credit = ?" : ""})`);
      params.push(like, like, like, ...(Number.isFinite(amount) ? [amount] : []));
    }
    // Pending Bank Tally Posting: only what is not in Tally yet, with its AI receipt.
    const pending = req.query.pending === "1";
    if (pending) {
      where.push("l.tallyStatus = 'Pending'");
      const show = String(req.query.show || "");
      if (show === "linked") where.push("l.receiptId IS NOT NULL");
      if (show === "unlinked") where.push("l.receiptId IS NULL");
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page || "1"), 10) || 1));
    const [[total]] = await db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(l.credit), 0) AS credit FROM \`bank_statement_lines\` l ${clause}`, params) as any;
    const [rows] = await db.query(`SELECT ${LINE_COLUMNS} FROM \`bank_statement_lines\` l ${clause} ORDER BY l.txnDate DESC, l.bankAccountId, l.daySeq DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, PAGE, (page - 1) * PAGE]);
    return { lines: pending ? await withReceipts(db as any, rows as any[]) : rows, total: Number(total.n), credit: Number(total.credit), page, pageSize: PAGE };
  }));

  /** Links what is sure (new statements, and receipts read or corrected since), then lists approved receipts with no bank line. */
  app.post("/api/bank-statements/link-receipts", route(async ({ db }) => ({ linked: await linkReceipts(db as any), noBankLine: await receiptsWithoutBankLine(db as any) })));
  app.post("/api/bank-statements/lines/:id/link", route(async ({ db, user, req }) => {
    const problem = await linkByHand(db as any, Number.parseInt(req.params.id, 10) || 0, clip(req.body?.receiptId, 36), who(user));
    if (problem) throw new UserError(problem, 409);
    return { ok: true };
  }));
  app.post("/api/bank-statements/lines/:id/unlink", route(async ({ db, user, req }) => {
    if (!(await unlink(db as any, Number.parseInt(req.params.id, 10) || 0, who(user)))) throw new UserError("This transaction is not linked. Refresh the page.", 409);
    return { ok: true };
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
