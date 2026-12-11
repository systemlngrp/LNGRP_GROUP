/**
 * Bank Master (owner, 11-Dec-2026), in the Receipts section.
 *
 * One row per bank account of a firm: bank, branch, IFSC, account no. (masked on screen except
 * for Admins), the exact Tally bank ledger, and the statement folder on the Tally PC and its
 * format. No default account: a receipt's bank is read from the payment advice (owner). With it, the TDS
 * ledger of each firm in Tally. Used by receipts (the account a payment went to), the Tally
 * script (ledgers) and later the bank statement matching. Statement passwords stay in the
 * Password Master. Admins add and edit; Receipts users can see it.
 */
import crypto from "node:crypto";
import type express from "express";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };
type User = { id: string; name?: string; email?: string | null; role?: string; status?: string; menuAccess?: string[] };

export const BANK_MASTER_MENU = "/receipts/bank-master";
export const STATEMENT_FORMATS = ["Excel", "CSV", "PDF"];

const nowIso = () => new Date().toISOString();
const clean = (value: unknown, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const maskAccountNo = (value: unknown) => {
  const digits = String(value ?? "").replace(/\s+/g, "");
  return digits.length > 4 ? `XXXX${digits.slice(-4)}` : digits;
};

let ready = false;
export function resetBankMasterSchemaForTests() { ready = false; }
export async function ensureBankSchema(db: Db) {
  if (ready) return;
  await db.query(`CREATE TABLE IF NOT EXISTS \`bank_accounts\` (
    \`id\` VARCHAR(36) NOT NULL PRIMARY KEY,
    \`firmId\` VARCHAR(64) NOT NULL, \`firmName\` VARCHAR(255) NULL,
    \`bankName\` VARCHAR(120) NOT NULL, \`branch\` VARCHAR(120) NULL, \`ifsc\` VARCHAR(20) NULL,
    \`accountNo\` VARCHAR(40) NOT NULL,
    \`tallyLedger\` VARCHAR(255) NULL, \`statementFolder\` VARCHAR(120) NULL, \`statementFormat\` VARCHAR(10) NULL,
    \`active\` VARCHAR(3) NOT NULL DEFAULT 'Yes',
    \`createdBy\` VARCHAR(120) NULL, \`createdAt\` VARCHAR(40) NULL, \`updatedBy\` VARCHAR(120) NULL, \`updatedAt\` VARCHAR(40) NULL,
    KEY \`idx_bank_accounts_firm\` (\`firmId\`)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`firm_tally_settings\` (
    \`firmId\` VARCHAR(64) NOT NULL PRIMARY KEY,
    \`tdsLedger\` VARCHAR(255) NULL,
    \`updatedBy\` VARCHAR(120) NULL, \`updatedAt\` VARCHAR(40) NULL
  )`);
  ready = true;
}

export type BankAccount = { id: string; firmId: string; firmName: string; bankName: string; branch: string; ifsc: string; accountNo: string; tallyLedger: string; statementFolder: string; statementFormat: string; active: string };

export async function loadBankAccounts(db: Db): Promise<BankAccount[]> {
  await ensureBankSchema(db);
  const [rows] = await db.query("SELECT * FROM `bank_accounts` ORDER BY `firmName`, `bankName`");
  return (rows as any[]).map((row) => ({
    id: String(row.id), firmId: String(row.firmId || ""), firmName: String(row.firmName || ""), bankName: String(row.bankName || ""), branch: String(row.branch || ""), ifsc: String(row.ifsc || ""),
    accountNo: String(row.accountNo || ""), tallyLedger: String(row.tallyLedger || ""), statementFolder: String(row.statementFolder || ""),
    statementFormat: String(row.statementFormat || ""), active: String(row.active || "Yes"),
  }));
}

export async function loadTdsLedgers(db: Db): Promise<Map<string, string>> {
  await ensureBankSchema(db);
  const [rows] = await db.query("SELECT `firmId`, `tdsLedger` FROM `firm_tally_settings`");
  return new Map((rows as any[]).map((row) => [String(row.firmId), String(row.tdsLedger || "")]));
}

/**
 * The account a payment advice names (owner, 11-Dec-2026: read it, never guess): by the account
 * number written in the advice (in full, or its last 4+ digits when masked), checked against the
 * IFSC or bank name when those are written too. Only one active account may fit.
 */
export function accountFromAdvice(accounts: BankAccount[], advice: { accountNo?: string; ifsc?: string; bankName?: string }): { account: BankAccount | null; note: string } {
  const written = String(advice.accountNo || "").toUpperCase();
  const digits = written.replace(/\D/g, "");
  const ifsc = String(advice.ifsc || "").toUpperCase().replace(/\s+/g, "");
  const bankWords = String(advice.bankName || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((word) => word.length > 2 && !["bank", "ltd", "limited", "the", "india", "of"].includes(word));
  const active = accounts.filter((account) => account.active === "Yes");
  if (digits.length < 4) return { account: null, note: written || ifsc || bankWords.length ? "The advice does not show enough of our account number to tell the bank account." : "The advice does not show which of our bank accounts was paid." };
  // Masked like XXXX1234 or ****1234: match the visible end; otherwise the full number.
  const masked = /[X*]/.test(written) || digits.length < 9;
  let found = active.filter((account) => (masked ? account.accountNo.endsWith(digits) : account.accountNo === digits));
  if (found.length > 1 && ifsc) found = found.filter((account) => account.ifsc === ifsc);
  if (found.length > 1 && bankWords.length) found = found.filter((account) => bankWords.some((word) => account.bankName.toLowerCase().includes(word)));
  if (found.length === 1) {
    if (ifsc && found[0].ifsc && found[0].ifsc !== ifsc) return { account: null, note: `Account ending ${digits.slice(-4)} is in the Bank Master with IFSC ${found[0].ifsc}, but the advice says ${ifsc}.` };
    return { account: found[0], note: "" };
  }
  return { account: null, note: found.length ? `Account ending ${digits.slice(-4)} fits ${found.length} accounts in the Bank Master.` : `Account ending ${digits.slice(-4)} is not in the Bank Master.` };
}

/** Checks one account before it is saved: the error, or null. */
export function checkAccount(input: Partial<BankAccount>, others: BankAccount[]): string | null {
  if (!input.firmId) return "Pick the firm.";
  if (!input.bankName) return "Enter the bank name.";
  if (!/^\d{6,20}$/.test(String(input.accountNo || ""))) return "Enter the account number (6 to 20 digits).";
  if (input.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(input.ifsc)) return "The IFSC must look like SBIN0001234.";
  if (input.statementFormat && !STATEMENT_FORMATS.includes(input.statementFormat)) return "Pick the statement format.";
  if (others.some((row) => row.id !== input.id && row.accountNo === input.accountNo && row.ifsc === (input.ifsc || row.ifsc))) return "This account number is already in the Bank Master.";
  if (input.statementFolder && others.some((row) => row.id !== input.id && row.statementFolder && row.statementFolder.toLowerCase() === String(input.statementFolder).toLowerCase())) return "Another account already uses this statement folder.";
  return null;
}

type RouteDeps = {
  getPool: () => Promise<any>;
  getRequestUser: (req: express.Request) => Promise<User | null>;
  canSee: (user: User) => boolean;
};

export function registerBankMaster(app: express.Express, routeDeps: RouteDeps) {
  const guard = async (req: express.Request, res: express.Response, edit: boolean) => {
    const user = await routeDeps.getRequestUser(req).catch(() => null);
    if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
    const seeing = user.role === "Admin" || routeDeps.canSee(user) || (user.menuAccess || []).includes(BANK_MASTER_MENU);
    if (!seeing || (edit && user.role !== "Admin")) { res.status(403).json({ error: edit ? "Only Admins can change the Bank Master." : "You do not have access to the Bank Master." }); return null; }
    const db = await routeDeps.getPool().catch(() => null);
    if (!db) { res.status(503).json({ error: "DB connection not available" }); return null; }
    await ensureBankSchema(db);
    return { db: db as Db, user };
  };

  app.get("/api/bank-accounts", async (req, res) => {
    const ctx = await guard(req, res, false);
    if (!ctx) return;
    try {
      const admin = ctx.user.role === "Admin";
      const accounts = await loadBankAccounts(ctx.db);
      const tds = await loadTdsLedgers(ctx.db);
      return res.json({
        accounts: accounts.map((account) => ({ ...account, accountNo: admin ? account.accountNo : maskAccountNo(account.accountNo), masked: maskAccountNo(account.accountNo) })),
        tdsLedgers: Object.fromEntries(tds),
        canEdit: admin,
      });
    } catch (error) {
      return res.status(500).json({ error: `Unable to load the Bank Master: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  app.post("/api/bank-accounts", async (req, res) => {
    const ctx = await guard(req, res, true);
    if (!ctx) return;
    try {
      const body = req.body || {};
      const input: Partial<BankAccount> = {
        id: clean(body.id, 36), firmId: clean(body.firmId, 64), bankName: clean(body.bankName, 120), branch: clean(body.branch, 120),
        ifsc: clean(body.ifsc, 20).toUpperCase().replace(/\s+/g, ""), accountNo: String(body.accountNo ?? "").replace(/\s+/g, "").slice(0, 40),
        tallyLedger: clean(body.tallyLedger, 255), statementFolder: clean(body.statementFolder, 120),
        statementFormat: clean(body.statementFormat, 10), active: body.active === "No" ? "No" : "Yes",
      };
      const accounts = await loadBankAccounts(ctx.db);
      const error = checkAccount(input, accounts);
      if (error) return res.status(400).json({ error });
      const [firmRows] = await ctx.db.query("SELECT `firmName` FROM `firms` WHERE `id` = ? LIMIT 1", [input.firmId]);
      const firmName = String((firmRows as any[])[0]?.firmName || "");
      if (!firmName) return res.status(400).json({ error: "Firm not found." });
      const who = String(ctx.user.name || ctx.user.email || "User");
      const now = nowIso();
      const existing = input.id ? accounts.find((row) => row.id === input.id) : undefined;
      if (input.id && !existing) return res.status(404).json({ error: "Bank account not found." });
      if (existing) {
        await ctx.db.query(
          "UPDATE `bank_accounts` SET `firmId` = ?, `firmName` = ?, `bankName` = ?, `branch` = ?, `ifsc` = ?, `accountNo` = ?, `tallyLedger` = ?, `statementFolder` = ?, `statementFormat` = ?, `active` = ?, `updatedBy` = ?, `updatedAt` = ? WHERE `id` = ?",
          [input.firmId, firmName, input.bankName, input.branch || null, input.ifsc || null, input.accountNo, input.tallyLedger || null, input.statementFolder || null, input.statementFormat || null, input.active, who, now, input.id],
        );
        return res.json({ ok: true, id: input.id });
      }
      const id = crypto.randomUUID();
      await ctx.db.query(
        "INSERT INTO `bank_accounts` (`id`, `firmId`, `firmName`, `bankName`, `branch`, `ifsc`, `accountNo`, `tallyLedger`, `statementFolder`, `statementFormat`, `active`, `createdBy`, `createdAt`, `updatedBy`, `updatedAt`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, input.firmId, firmName, input.bankName, input.branch || null, input.ifsc || null, input.accountNo, input.tallyLedger || null, input.statementFolder || null, input.statementFormat || null, input.active, who, now, who, now],
      );
      return res.json({ ok: true, id });
    } catch (error) {
      return res.status(500).json({ error: `Unable to save the bank account: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });

  // The TDS ledger of a firm in Tally (for posting receipts).
  app.post("/api/firm-tally-settings", async (req, res) => {
    const ctx = await guard(req, res, true);
    if (!ctx) return;
    try {
      const firmId = clean(req.body?.firmId, 64);
      const [firmRows] = await ctx.db.query("SELECT `id` FROM `firms` WHERE `id` = ? LIMIT 1", [firmId]);
      if (!(firmRows as any[]).length) return res.status(400).json({ error: "Firm not found." });
      const tdsLedger = clean(req.body?.tdsLedger, 255);
      const who = String(ctx.user.name || ctx.user.email || "User");
      await ctx.db.query("DELETE FROM `firm_tally_settings` WHERE `firmId` = ?", [firmId]);
      await ctx.db.query("INSERT INTO `firm_tally_settings` (`firmId`, `tdsLedger`, `updatedBy`, `updatedAt`) VALUES (?, ?, ?, ?)", [firmId, tdsLedger || null, who, nowIso()]);
      return res.json({ ok: true });
    } catch (error) {
      return res.status(500).json({ error: `Unable to save the TDS ledger: ${String((error as Error).message || "").slice(0, 200)}` });
    }
  });
}
