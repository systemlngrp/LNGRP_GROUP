// Password Master (owner, 9-Dec-2026): some parties send their POs as password-protected
// PDFs or zips. Admin (or users given the menu) saves Party, Document Type and Password here.
// When a locked file comes in by mail or WhatsApp, the saved passwords are tried; the file
// that opens is kept as an opened copy, "<name> (unlocked).pdf", which the AI reads. A file
// no password opens stays on the task as it is, with a remark. Passwords are stored
// encrypted (AES-256-GCM) and shown masked.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type express from "express";
import { AUTH_SECRET } from "./config.js";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };
type User = { id?: string; name?: string | null; email?: string | null; role?: string | null; status?: string | null; menuAccess?: string[] | null };

export const PASSWORD_MASTER_MENU = "/tasks/password-master";
// Document Type is the business document (owner, 9-Dec-2026); new types can be typed in.
export const DOCUMENT_TYPES = ["Purchase Order", "Bank Statement", "Invoice", "Delivery Schedule", "Debit Note", "Credit Note", "Ledger Statement"];
const OLD_TYPES = new Set(["All files", "PDF", "Zip"]); // file types saved by the first version
const cleanType = (value: unknown) => { const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 40); return !text || OLD_TYPES.has(text) ? "Purchase Order" : text; };
const UNLOCKED_SUFFIX = " (unlocked)";
const MAX_PDF_BYTES = 20 * 1024 * 1024;

/**
 * Password Master (owner, 10-Dec-2026): not for every Admin. Only the Super Admin (System Admin
 * login) and users who have the Password Master tick in Users, Admins included.
 */
export function canUsePasswordMaster(user: User | null | undefined) {
  if (!user) return false;
  const login = [(user as any).userId, (user as any).email].map((value) => String(value || "").trim().toLowerCase());
  if (user.role === "Admin" && login.includes("system.lngrp.in")) return true;
  if (String(user.status || "Active") !== "Active") return false;
  return (user.menuAccess || []).includes(PASSWORD_MASTER_MENU);
}

// ---- Encryption of stored passwords ----
const key = () => crypto.createHash("sha256").update(`file-passwords:${String(process.env.FILE_PASSWORDS_KEY || AUTH_SECRET)}`).digest();
export function sealPassword(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}
export function openPassword(sealed: string): string | null {
  try {
    const [version, iv, tag, data] = String(sealed || "").split(":");
    if (version !== "v1") return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch { return null; }
}
export const maskPassword = (plain: string) => (plain ? `${plain.slice(0, 1)}${"•".repeat(Math.max(3, Math.min(10, plain.length - 1)))}` : "");

let ready = false;
export function resetPasswordMasterForTests() { ready = false; }
export async function ensurePasswordMasterTable(db: Db) {
  if (ready) return;
  await db.query("CREATE TABLE IF NOT EXISTS `file_passwords` (id VARCHAR(64) NOT NULL PRIMARY KEY, companyId VARCHAR(64) NULL, partyName VARCHAR(255) NULL, documentType VARCHAR(40) NOT NULL DEFAULT 'Purchase Order', secret TEXT NOT NULL, active VARCHAR(5) NOT NULL DEFAULT 'Yes', addedBy VARCHAR(255) NULL, addedAt VARCHAR(40) NULL, updatedBy VARCHAR(255) NULL, updatedAt VARCHAR(40) NULL)");
  ready = true;
}

/**
 * Every active saved password, newest first. The document type is only a label: what a locked
 * file is cannot be known until it is open, so each file is tried with all of them.
 */
export async function loadPasswords(db: Db): Promise<string[]> {
  try {
    await ensurePasswordMasterTable(db);
    const [rows] = await db.query("SELECT `secret` FROM `file_passwords` WHERE `active` = 'Yes' ORDER BY `updatedAt` DESC");
    const list = (rows as any[]).map((row) => openPassword(String(row.secret))).filter((value): value is string => typeof value === "string" && value.length > 0);
    return [...new Set(list)];
  } catch (error) {
    console.warn("[password-master] passwords not loaded", (error as Error).message);
    return [];
  }
}

// ---- PDFs ----
export const isPdf = (file: { filename: string; mimeType?: string }) => /\.pdf$/i.test(file.filename) || /pdf$/i.test(String(file.mimeType || ""));
/** True when the PDF is encrypted (needs a password to open, or is locked against copying). */
export function pdfIsLocked(data: Buffer | null | undefined): boolean {
  if (!data || data.length < 8) return false;
  // The /Encrypt entry sits in the trailer, near the end; small files are searched whole.
  const tail = data.length > 4_000_000 ? Buffer.concat([data.subarray(0, 200_000), data.subarray(data.length - 400_000)]) : data;
  return /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(tail.toString("latin1"));
}

type PdfLib = typeof import("@cantoo/pdf-lib");
let pdfPromise: Promise<PdfLib> | null = null;
const loadPdf = () => (pdfPromise ||= import("@cantoo/pdf-lib").then((module: any) => (module.default?.PDFDocument ? module.default : module) as PdfLib));

/** An opened copy of a locked PDF, using the first password that works ("" first, for PDFs locked only against copying). */
export async function unlockPdf(data: Buffer, passwords: string[]): Promise<Buffer | null> {
  if (!data.length || data.length > MAX_PDF_BYTES) return null;
  const { PDFDocument } = await loadPdf();
  for (const password of ["", ...passwords.filter(Boolean)]) {
    try {
      const doc = await PDFDocument.load(new Uint8Array(data), { password, updateMetadata: false } as any);
      return Buffer.from(await doc.save());
    } catch { /* next password */ }
  }
  return null;
}

export const unlockedName = (filename: string) => {
  const ext = path.extname(filename);
  return `${filename.slice(0, filename.length - ext.length)}${UNLOCKED_SUFFIX}${ext || ".pdf"}`.slice(0, 250);
};
export const isUnlockedCopy = (filename: string) => path.basename(filename, path.extname(filename)).endsWith(UNLOCKED_SUFFIX);

type FileIn = { filename: string; mimeType: string; sizeBytes: number; driveUrl: string; driveFileId: string; data: Buffer | null };
/**
 * The files with an opened copy added after each locked PDF that a saved password opens.
 * The names of PDFs still locked are added to lockedNames.
 */
export async function withUnlockedPdfs<T extends FileIn>(files: T[], passwords: string[], lockedNames: string[] = []): Promise<T[]> {
  const extra: FileIn[] = [];
  const names = new Set(files.map((file) => file.filename));
  for (const file of files) {
    if (!isPdf(file) || isUnlockedCopy(file.filename) || !pdfIsLocked(file.data)) continue;
    const name = unlockedName(file.filename);
    if (names.has(name)) continue;
    const opened = await unlockPdf(file.data!, passwords).catch(() => null);
    if (!opened) { lockedNames.push(file.filename); continue; }
    names.add(name);
    extra.push({ filename: name, mimeType: "application/pdf", sizeBytes: opened.length, driveUrl: "", driveFileId: "", data: opened });
  }
  return [...files, ...(extra as T[])];
}

/** Which of a mail's stored files are still locked: a locked PDF with no opened copy, or a locked zip whose files were not taken out. */
export async function stillLockedFiles(files: Array<{ filename: string; mimeType?: string; fullPath: string }>): Promise<string[]> {
  const { zipIsLocked, isZip } = await import("./mailZip.js");
  const names = new Set(files.map((file) => file.filename));
  const out: string[] = [];
  for (const file of files) {
    if (!file.fullPath || isUnlockedCopy(file.filename)) continue;
    const pdf = isPdf(file);
    const zip = isZip({ filename: file.filename, mimeType: String(file.mimeType || "") });
    if (!pdf && !zip) continue;
    if (pdf && names.has(unlockedName(file.filename))) continue;
    if (zip) {
      const prefix = `${file.filename.replace(/\.zip$/i, "")} - `;
      if ([...names].some((name) => name.startsWith(prefix))) continue;
    }
    let data: Buffer;
    try { data = fs.readFileSync(file.fullPath); } catch { continue; }
    if (pdf ? pdfIsLocked(data) : await zipIsLocked(data)) out.push(file.filename);
  }
  return out;
}

// ---- Routes ----
type RouteDeps = {
  getPool: () => Promise<any>;
  getRequestUser: (req: express.Request) => Promise<User | null>;
  /** Tries the saved passwords again on the locked files of recent mails. */
  retryLocked?: (db: Db) => Promise<number>;
};

const toRow = (row: any) => {
  const plain = openPassword(String(row.secret || "")) || "";
  return {
    id: String(row.id), companyId: String(row.companyId || ""), partyName: String(row.partyName || ""), documentType: cleanType(row.documentType),
    masked: maskPassword(plain), readable: Boolean(plain), active: String(row.active || "Yes"),
    addedBy: String(row.addedBy || ""), addedAt: String(row.addedAt || ""), updatedBy: String(row.updatedBy || ""), updatedAt: String(row.updatedAt || ""),
  };
};

export function registerPasswordMaster(app: express.Express, deps: RouteDeps) {
  const guard = async (req: express.Request, res: express.Response) => {
    const user = await deps.getRequestUser(req).catch(() => null);
    if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
    if (!canUsePasswordMaster(user)) { res.status(403).json({ error: "You do not have access to the Password Master." }); return null; }
    const db = await deps.getPool().catch(() => null);
    if (!db) { res.status(503).json({ error: "DB connection not available" }); return null; }
    await ensurePasswordMasterTable(db);
    return { user, db: db as Db };
  };
  const who = (user: User) => String(user.name || user.email || "User").slice(0, 255);
  const retry = (db: Db) => {
    if (!deps.retryLocked) return;
    void deps.retryLocked(db).then((count) => { if (count) console.log(`[password-master] Locked files opened after a password was saved: ${count}`); })
      .catch((error) => console.warn("[password-master] retry failed", (error as Error).message));
  };
  const readBody = async (db: Db, body: any, editing: boolean) => {
    const password = String(body?.password ?? "");
    if (!editing && !password) return { error: "Enter the password." };
    if (password.length > 200) return { error: "The password is too long." };
    const documentType = cleanType(body?.documentType);
    // Party (owner, 9-Dec-2026): a buyer from Companies Master, a supplier ("supplier:<id>"), or a name typed in.
    const companyId = String(body?.companyId || "").trim();
    let partyName = "";
    if (companyId.startsWith("supplier:")) {
      const [rows] = await db.query("SELECT `name` FROM `suppliers` WHERE `id` = ? LIMIT 1", [companyId.slice(9)]);
      partyName = String((rows as any[])[0]?.name || "");
      if (!partyName) return { error: "Supplier not found in Vendors." };
    } else if (companyId) {
      const [rows] = await db.query("SELECT `name` FROM `companies` WHERE `id` = ? LIMIT 1", [companyId]);
      partyName = String((rows as any[])[0]?.name || "");
      if (!partyName) return { error: "Party not found in Companies Master." };
    } else partyName = String(body?.partyName || "").replace(/\s+/g, " ").trim().slice(0, 255);
    return { companyId: companyId || null, partyName: partyName || null, documentType, password, active: String(body?.active || "Yes") === "No" ? "No" : "Yes" };
  };

  app.get("/api/password-master", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const [rows] = await ctx.db.query("SELECT * FROM `file_passwords` ORDER BY `partyName`, `addedAt`");
      return res.json((rows as any[]).map(toRow));
    } catch (error) {
      console.error("[password-master] list failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to load the passwords." });
    }
  });

  // Shows one password in full, for the person who asks (Admin or users given the menu).
  app.get("/api/password-master/:id/show", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    const [rows] = await ctx.db.query("SELECT `secret` FROM `file_passwords` WHERE id = ? LIMIT 1", [String(req.params.id)]);
    const row = (rows as any[])[0];
    if (!row) return res.status(404).json({ error: "Not found." });
    res.setHeader("Cache-Control", "no-store");
    return res.json({ password: openPassword(String(row.secret)) || "" });
  });

  app.post("/api/password-master", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const data = await readBody(ctx.db, req.body, false);
      if ("error" in data) return res.status(400).json(data);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await ctx.db.query("INSERT INTO `file_passwords` (id, companyId, partyName, documentType, secret, active, addedBy, addedAt, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, data.companyId, data.partyName, data.documentType, sealPassword(data.password), data.active, who(ctx.user), now, who(ctx.user), now]);
      retry(ctx.db);
      return res.json({ ok: true, id });
    } catch (error) {
      console.error("[password-master] save failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to save the password." });
    }
  });

  app.put("/api/password-master/:id", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const data = await readBody(ctx.db, req.body, true);
      if ("error" in data) return res.status(400).json(data);
      const now = new Date().toISOString();
      // An empty password keeps the saved one.
      const [result] = data.password
        ? await ctx.db.query("UPDATE `file_passwords` SET companyId = ?, partyName = ?, documentType = ?, secret = ?, active = ?, updatedBy = ?, updatedAt = ? WHERE id = ?", [data.companyId, data.partyName, data.documentType, sealPassword(data.password), data.active, who(ctx.user), now, String(req.params.id)])
        : await ctx.db.query("UPDATE `file_passwords` SET companyId = ?, partyName = ?, documentType = ?, active = ?, updatedBy = ?, updatedAt = ? WHERE id = ?", [data.companyId, data.partyName, data.documentType, data.active, who(ctx.user), now, String(req.params.id)]);
      if (!(result as any)?.affectedRows) return res.status(404).json({ error: "Password not found." });
      if (data.active === "Yes") retry(ctx.db);
      return res.json({ ok: true });
    } catch (error) {
      console.error("[password-master] update failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to update the password." });
    }
  });

  app.delete("/api/password-master/:id", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      await ctx.db.query("DELETE FROM `file_passwords` WHERE id = ?", [String(req.params.id)]);
      return res.json({ ok: true });
    } catch (error) {
      console.error("[password-master] delete failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to delete the password." });
    }
  });
}

// ---- At intake, and again when a password is saved ----
/**
 * A mail's files with zips taken out and locked PDFs opened, using the saved passwords
 * (loaded only when a locked file is there). lockedNames gets the files no password opens.
 */
export async function openMailFiles<T extends FileIn>(db: Db, files: T[], lockedNames: string[] = []): Promise<T[]> {
  const { withZipContents, isZip, zipIsLocked } = await import("./mailZip.js");
  let zipPasswords: string[] = [];
  for (const file of files) if (isZip(file) && file.data && (await zipIsLocked(file.data))) { zipPasswords = await loadPasswords(db); break; }
  const all = await withZipContents(files, zipPasswords, lockedNames);
  if (!all.some((file) => isPdf(file) && !isUnlockedCopy(file.filename) && pdfIsLocked(file.data))) return all;
  return withUnlockedPdfs(all, await loadPasswords(db), lockedNames);
}

const RETRY_DAYS = 45;
/**
 * Tries the saved passwords again on the locked files of the mails of the last 45 days. Opened
 * files are added to their mail, and the mail is read again by the AI (orders, or the task).
 * Returns how many mails got opened files.
 */
export async function retryLockedFiles(db: Db): Promise<number> {
  const intake = await import("./mailIntake.js");
  const since = new Date(Date.now() - RETRY_DAYS * 86_400_000).toISOString();
  const [rows] = await db.query(
    "SELECT a.`mailId`, a.`filename`, a.`mimeType`, a.`sizeBytes`, a.`localPath` FROM `mail_attachments` a JOIN `mail_messages` m ON m.`id` = a.`mailId` WHERE m.`receivedAt` >= ? AND a.`localPath` IS NOT NULL ORDER BY a.`mailId`",
    [since],
  );
  const byMail = new Map<string, any[]>();
  for (const row of rows as any[]) {
    const list = byMail.get(String(row.mailId)) || [];
    list.push(row);
    byMail.set(String(row.mailId), list);
  }
  let opened = 0;
  for (const [mailId, list] of byMail) {
    if (!list.some((row) => /\.(pdf|zip)$/i.test(String(row.filename)))) continue;
    const stored = list.map((row) => ({ filename: String(row.filename), mimeType: String(row.mimeType || ""), fullPath: intake.storedFilePath(row.localPath) }));
    const locked = await stillLockedFiles(stored);
    if (!locked.length) continue;
    const inputs: FileIn[] = [];
    for (const file of stored.filter((item) => locked.includes(item.filename))) {
      try { const data = fs.readFileSync(file.fullPath); inputs.push({ filename: file.filename, mimeType: file.mimeType, sizeBytes: data.length, driveUrl: "", driveFileId: "", data }); } catch { /* gone */ }
    }
    const stillLocked: string[] = [];
    const result = await openMailFiles(db, inputs, stillLocked);
    const added = result.slice(inputs.length);
    if (!added.length) continue;
    await intake.addMailFiles(db as any, mailId, added);
    opened += 1;
    await rereadMail(db, mailId);
  }
  return opened;
}

/** The mail is read again: its AI order job, if it had one, else its task. */
async function rereadMail(db: Db, mailId: string) {
  const now = new Date().toISOString();
  const [jobs] = await db.query("SELECT `taskId` FROM `ai_order_jobs` WHERE `mailId` = ? LIMIT 1", [mailId]).catch(() => [[]]);
  if ((jobs as any[]).length) {
    await db.query("UPDATE `ai_order_jobs` SET `status` = 'Waiting', `attempts` = 0, `updatedAt` = ? WHERE `mailId` = ?", [now, mailId]);
    return;
  }
  const [links] = await db.query("SELECT `taskId` FROM `task_mails` WHERE `mailId` = ?", [mailId]).catch(() => [[]]);
  const ids = (links as any[]).map((row) => String(row.taskId));
  if (ids.length) await db.query("UPDATE `task_ai` SET `aiStatus` = 'Stale', `updatedAt` = '2000-01-01T00:00:00.000Z' WHERE `taskId` IN (?)", [ids]).catch(() => undefined);
}
