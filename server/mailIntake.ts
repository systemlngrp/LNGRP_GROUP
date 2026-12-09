// Mail intake: receives the mails collected by the "Email to Task" Google script and
// stores them in tables of their own (mail_messages, mail_attachments). Nothing here
// reads or writes any existing ERP table. The whole feature is off unless MAIL_TASKS=on.
import { openMailFiles } from "./filePasswords.js";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Express, Request, Response } from "express";
import type mysql from "mysql2/promise";
import { MAIL_FILES_KEEP_DAYS, MAIL_FILES_MAX_BYTES, MAIL_INTAKE_SECRET, MAIL_TASKS_ENABLED } from "./config.js";

const LOG = "[MAIL_INTAKE]";
export const MAX_MAILS_PER_REQUEST = 50;
export const MAX_INLINE_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BODY_CHARS = 2_000_000;

// Working copies of attachments. Deliberately NOT under uploads/, which the app serves
// to anyone who has the link; mail attachments are only ever sent through a checked route.
// They are kept OUTSIDE the app's folder (owner, 8-Dec-2026): each deploy on Hostinger
// replaces the app's folder, which removed the working copies and left the AI unable to read
// a PO file the same day. TASK_FILES_DIR may name the folder; by default it is
// lngrp-task-files in the server account's home folder.
let filesRoot = "";
function taskFilesRoot(): string {
  if (filesRoot) return filesRoot;
  const configured = String(process.env.TASK_FILES_DIR || "").trim();
  // Tests run in a folder of their own.
  if (!configured && process.env.NODE_TEST_CONTEXT) return process.cwd();
  const wanted = configured || path.join(os.homedir(), "lngrp-task-files");
  try {
    fs.mkdirSync(wanted, { recursive: true });
    fs.accessSync(wanted, fs.constants.W_OK);
    filesRoot = wanted;
  } catch (error) {
    console.warn(`${LOG} Folder ${wanted} cannot be used (${(error as Error).message}); keeping files in the app folder.`);
    filesRoot = process.cwd();
  }
  return filesRoot;
}
export const mailFilesDir = () => path.join(taskFilesRoot(), "mail-files");
// WhatsApp files are kept apart from mail working copies: they have no Drive copy at first,
// so the 7-day clean-up of mail-files must never touch them. Their stored path starts "wa/".
export const waFilesDir = () => path.join(taskFilesRoot(), "wa-files");
/** Full path on the server of a stored attachment, or "" when the path is not a safe one. */
export function storedFilePath(localPath: unknown): string {
  const value = String(localPath || "");
  if (!value) return "";
  const isWhatsapp = value.startsWith("wa/");
  const inside = (root: string) => { const full = path.resolve(root, isWhatsapp ? value.slice(3) : value); return full.startsWith(root + path.sep) ? full : ""; };
  const current = inside(isWhatsapp ? waFilesDir() : mailFilesDir());
  // A copy saved before the folder moved may still be in the app's folder.
  if (current && !fs.existsSync(current)) {
    const legacy = inside(path.join(process.cwd(), isWhatsapp ? "wa-files" : "mail-files"));
    if (legacy && fs.existsSync(legacy)) return legacy;
  }
  return current;
}

export type MailAttachmentInput = {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  driveUrl: string;
  driveFileId: string;
  data: Buffer | null;
};

export type MailInput = {
  uniqueKey: string;
  internetMessageId: string;
  inReplyTo: string;
  referencesIds: string;
  primaryMailbox: string;
  gmailMessageId: string;
  gmailThreadId: string;
  sender: string;
  toList: string;
  ccList: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
  seenInMailboxes: string[];
  attachments: MailAttachmentInput[];
};

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export function normalizeMailboxes(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,;\n]/);
  return [...new Set(list.map((item) => String(item ?? "").trim().toLowerCase()).filter((item) => /^[^\s@]+@[^\s@]+$/.test(item)))];
}

export function mergeMailboxes(existing: unknown, incoming: string[]): string[] {
  let current: unknown = existing;
  if (typeof existing === "string") {
    try { current = JSON.parse(existing); } catch { current = existing; }
  }
  return [...new Set([...normalizeMailboxes(current), ...incoming])];
}

/** Address lines arrive as "Name <a@x>, Name <b@y>": keep each distinct entry once. */
export function mergeAddressLines(existing: unknown, incoming: unknown): string {
  const split = (value: unknown) => String(value ?? "").split(/\n|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((item) => item.trim()).filter(Boolean);
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const entry of [...split(existing), ...split(incoming)]) {
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  return merged.join(", ");
}

export function safeFileName(value: unknown): string {
  const base = path.basename(String(value ?? "").replace(/\\/g, "/")).replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "").trim();
  return (base || "file").slice(-120);
}

function isoOrBlank(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : "";
}

export function parseMailPayload(raw: unknown): MailInput | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Mail is not an object" };
  const row = raw as Record<string, unknown>;
  const uniqueKey = text(row.uniqueKey, 200);
  if (!uniqueKey) return { error: "uniqueKey is missing" };
  if (uniqueKey.length > 100) return { error: "uniqueKey is too long" };
  const primaryMailbox = normalizeMailboxes([row.mailbox])[0] || "";
  if (!primaryMailbox) return { error: "mailbox is missing or not an email address" };
  const gmailMessageId = text(row.messageId, 64);
  if (!gmailMessageId) return { error: "messageId is missing" };

  const attachments: MailAttachmentInput[] = [];
  for (const item of Array.isArray(row.attachments) ? row.attachments.slice(0, 50) : []) {
    if (!item || typeof item !== "object") continue;
    const file = item as Record<string, unknown>;
    const filename = text(file.filename, 255);
    if (!filename) continue;
    let data: Buffer | null = null;
    const encoded = typeof file.dataBase64 === "string" ? file.dataBase64 : "";
    if (encoded) {
      const decoded = Buffer.from(encoded, "base64");
      if (decoded.length > MAX_INLINE_FILE_BYTES) return { error: `Attachment ${filename} is over the file size limit` };
      if (decoded.length) data = decoded;
    }
    const size = Number(file.size);
    attachments.push({
      filename,
      mimeType: text(file.mimeType, 150),
      sizeBytes: data ? data.length : (Number.isFinite(size) && size > 0 ? Math.floor(size) : 0),
      driveUrl: text(file.driveUrl, 500),
      driveFileId: text(file.driveFileId, 100),
      data,
    });
  }

  return {
    uniqueKey,
    internetMessageId: text(row.internetMessageId, 512),
    inReplyTo: text(row.inReplyTo, 512),
    referencesIds: text(row.references, 20000),
    primaryMailbox,
    gmailMessageId,
    gmailThreadId: text(row.threadId, 64),
    sender: text(row.sender, 500),
    toList: text(row.to, 20000),
    ccList: text(row.cc, 20000),
    subject: text(row.subject, 1000),
    bodyText: String(row.body ?? "").slice(0, MAX_BODY_CHARS),
    receivedAt: isoOrBlank(row.receivedAt),
    seenInMailboxes: mergeMailboxes(row.seenInMailboxes, [primaryMailbox]),
    attachments,
  };
}

let schemaReady = false;
export function resetMailIntakeSchemaForTests() { schemaReady = false; }

// Called after mails are stored, so tasks can be made from them without waiting.
let mailSavedHook: (() => void) | null = null;
export function setMailSavedHook(hook: (() => void) | null) { mailSavedHook = hook; }

export async function ensureMailIntakeSchema(db: Pick<mysql.Pool, "query">) {
  if (schemaReady) return;
  await db.query(`CREATE TABLE IF NOT EXISTS \`mail_messages\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`uniqueKey\` VARCHAR(100) NOT NULL,
    \`internetMessageId\` VARCHAR(512),
    \`inReplyTo\` VARCHAR(512),
    \`referencesIds\` TEXT,
    \`primaryMailbox\` VARCHAR(255) NOT NULL,
    \`gmailMessageId\` VARCHAR(64) NOT NULL,
    \`gmailThreadId\` VARCHAR(64),
    \`sender\` VARCHAR(500),
    \`toList\` TEXT,
    \`ccList\` TEXT,
    \`subject\` VARCHAR(1000),
    \`bodyText\` MEDIUMTEXT,
    \`receivedAt\` VARCHAR(30),
    \`collectedAt\` VARCHAR(30) NOT NULL,
    \`seenInMailboxes\` TEXT,
    \`attachmentCount\` INT NOT NULL DEFAULT 0,
    \`processStatus\` VARCHAR(20) NOT NULL DEFAULT 'New',
    UNIQUE KEY \`uq_mail_messages_uniqueKey\` (\`uniqueKey\`),
    KEY \`idx_mail_messages_internetMessageId\` (\`internetMessageId\`(191)),
    KEY \`idx_mail_messages_receivedAt\` (\`receivedAt\`),
    KEY \`idx_mail_messages_processStatus\` (\`processStatus\`)
  ) DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS \`mail_attachments\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`mailId\` VARCHAR(36) NOT NULL,
    \`filename\` VARCHAR(255) NOT NULL,
    \`mimeType\` VARCHAR(150),
    \`sizeBytes\` BIGINT NOT NULL DEFAULT 0,
    \`driveUrl\` VARCHAR(500),
    \`driveFileId\` VARCHAR(100),
    \`localPath\` VARCHAR(500),
    \`localSavedAt\` VARCHAR(30),
    \`localDeletedAt\` VARCHAR(30),
    KEY \`idx_mail_attachments_mailId\` (\`mailId\`),
    KEY \`idx_mail_attachments_localPath\` (\`localPath\`(191))
  ) DEFAULT CHARSET=utf8mb4`);
  schemaReady = true;
}

function writeWorkingCopy(mailId: string, index: number, file: MailAttachmentInput, receivedAt: string): string {
  if (!file.data) return "";
  const month = (receivedAt || new Date().toISOString()).slice(0, 7);
  const relative = path.join(month, `${mailId}_${index + 1}_${safeFileName(file.filename)}`);
  const full = path.join(mailFilesDir(), relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, file.data);
  return relative.split(path.sep).join("/");
}

async function addAttachments(db: Pick<mysql.Pool, "query">, mailId: string, mail: MailInput, existing: any[]) {
  const now = new Date().toISOString();
  let index = existing.length;
  for (const file of mail.attachments) {
    const match = existing.find((row) => String(row.filename) === file.filename && (!file.sizeBytes || !Number(row.sizeBytes) || Number(row.sizeBytes) === file.sizeBytes));
    if (match) {
      // Already recorded: only fill in what was missing (a Drive link saved later, or the working copy).
      const localPath = !match.localPath && file.data ? writeWorkingCopy(mailId, existing.indexOf(match), file, mail.receivedAt) : "";
      if (localPath || (!match.driveUrl && file.driveUrl)) {
        await db.query(
          "UPDATE `mail_attachments` SET `driveUrl` = COALESCE(NULLIF(`driveUrl`, ''), ?), `driveFileId` = COALESCE(NULLIF(`driveFileId`, ''), ?), `localPath` = COALESCE(`localPath`, ?), `localSavedAt` = COALESCE(`localSavedAt`, ?), `localDeletedAt` = IF(? IS NULL, `localDeletedAt`, NULL) WHERE `id` = ?",
          [file.driveUrl, file.driveFileId, localPath || null, localPath ? now : null, localPath || null, match.id],
        );
      }
      continue;
    }
    const localPath = writeWorkingCopy(mailId, index, file, mail.receivedAt);
    await db.query(
      "INSERT INTO `mail_attachments` (`id`, `mailId`, `filename`, `mimeType`, `sizeBytes`, `driveUrl`, `driveFileId`, `localPath`, `localSavedAt`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), mailId, file.filename, file.mimeType, file.sizeBytes, file.driveUrl, file.driveFileId, localPath || null, localPath ? now : null],
    );
    index += 1;
  }
  return index;
}

/** Adds files to a saved mail (e.g. a locked file opened later with a new password). */
export async function addMailFiles(db: Pick<mysql.Pool, "query">, mailId: string, files: MailAttachmentInput[]) {
  const [mailRows] = await db.query("SELECT `receivedAt` FROM `mail_messages` WHERE `id` = ? LIMIT 1", [mailId]);
  const [rows] = await db.query("SELECT `id`, `filename`, `sizeBytes`, `driveUrl`, `localPath` FROM `mail_attachments` WHERE `mailId` = ? ORDER BY `filename`", [mailId]);
  const count = await addAttachments(db, mailId, { attachments: files, receivedAt: String((mailRows as any[])[0]?.receivedAt || "") } as MailInput, rows as any[]);
  await db.query("UPDATE `mail_messages` SET `attachmentCount` = ? WHERE `id` = ?", [count, mailId]);
  return count;
}

export type MailSaveResult = { uniqueKey: string; status: "saved" | "updated" | "error"; id?: string; error?: string };

/** Saves one mail. The same uniqueKey sent again only adds what is new (mailboxes, CC, files). */
export async function saveMail(db: Pick<mysql.Pool, "query">, mail: MailInput): Promise<MailSaveResult> {
  const findExisting = async () => {
    const [rows] = await db.query("SELECT `id`, `toList`, `ccList`, `seenInMailboxes` FROM `mail_messages` WHERE `uniqueKey` = ? LIMIT 1", [mail.uniqueKey]);
    return (rows as any[])[0] || null;
  };
  let existing = await findExisting();
  let status: MailSaveResult["status"] = "updated";
  if (!existing) {
    const id = crypto.randomUUID();
    try {
      await db.query(
        "INSERT INTO `mail_messages` (`id`, `uniqueKey`, `internetMessageId`, `inReplyTo`, `referencesIds`, `primaryMailbox`, `gmailMessageId`, `gmailThreadId`, `sender`, `toList`, `ccList`, `subject`, `bodyText`, `receivedAt`, `collectedAt`, `seenInMailboxes`, `attachmentCount`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
        [id, mail.uniqueKey, mail.internetMessageId, mail.inReplyTo, mail.referencesIds, mail.primaryMailbox, mail.gmailMessageId, mail.gmailThreadId, mail.sender, mail.toList, mail.ccList, mail.subject, mail.bodyText, mail.receivedAt || null, new Date().toISOString(), JSON.stringify(mail.seenInMailboxes)],
      );
      existing = { id, toList: mail.toList, ccList: mail.ccList, seenInMailboxes: JSON.stringify(mail.seenInMailboxes) };
      status = "saved";
    } catch (error) {
      // Two requests carrying the same mail at once: the other one saved it first.
      if ((error as any)?.code !== "ER_DUP_ENTRY") throw error;
      existing = await findExisting();
      if (!existing) throw error;
    }
  }
  const id = String(existing.id);
  if (status === "updated") {
    await db.query(
      // Back to New so the task picks up the people from the extra mailbox.
      "UPDATE `mail_messages` SET `toList` = ?, `ccList` = ?, `seenInMailboxes` = ?, `processStatus` = 'New' WHERE `id` = ?",
      [mergeAddressLines(existing.toList, mail.toList), mergeAddressLines(existing.ccList, mail.ccList), JSON.stringify(mergeMailboxes(existing.seenInMailboxes, mail.seenInMailboxes)), id],
    );
  }
  if (mail.attachments.length) {
    const [rows] = await db.query("SELECT `id`, `filename`, `sizeBytes`, `driveUrl`, `localPath` FROM `mail_attachments` WHERE `mailId` = ? ORDER BY `filename`", [id]);
    // Files inside a zip are kept as attachments of their own, so the AI reads them too, and a
    // locked PDF or zip is opened with the passwords of the Password Master.
    const count = await addAttachments(db, id, { ...mail, attachments: await openMailFiles(db, mail.attachments) }, rows as any[]);
    await db.query("UPDATE `mail_messages` SET `attachmentCount` = ? WHERE `id` = ?", [count, id]);
  }
  return { uniqueKey: mail.uniqueKey, status, id };
}

export type WorkingFile = { relativePath: string; sizeBytes: number; modifiedMs: number };

/**
 * Which working copies to delete: everything older than keepDays, then the oldest
 * remaining files until the folder is back under maxBytes.
 */
export function pickWorkingFilesToDelete(files: WorkingFile[], nowMs: number, keepDays: number, maxBytes: number): string[] {
  const cutoff = nowMs - keepDays * 24 * 60 * 60 * 1000;
  const remove = new Set<string>();
  const kept: WorkingFile[] = [];
  for (const file of files) {
    if (file.modifiedMs < cutoff) remove.add(file.relativePath);
    else kept.push(file);
  }
  let total = kept.reduce((sum, file) => sum + file.sizeBytes, 0);
  for (const file of kept.sort((a, b) => a.modifiedMs - b.modifiedMs)) {
    if (total <= maxBytes) break;
    remove.add(file.relativePath);
    total -= file.sizeBytes;
  }
  return [...remove];
}

export function listWorkingFiles(root = mailFilesDir()): WorkingFile[] {
  const files: WorkingFile[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      try {
        const stat = fs.statSync(full);
        files.push({ relativePath: path.relative(root, full).split(path.sep).join("/"), sizeBytes: stat.size, modifiedMs: stat.mtimeMs });
      } catch { /* removed meanwhile */ }
    }
  };
  walk(root);
  return files;
}

export async function cleanMailWorkingFiles(db: Pick<mysql.Pool, "query"> | null, nowMs = Date.now()) {
  const root = mailFilesDir();
  const files = listWorkingFiles(root);
  const remove = pickWorkingFilesToDelete(files, nowMs, MAIL_FILES_KEEP_DAYS, MAIL_FILES_MAX_BYTES);
  let deleted = 0;
  for (const relativePath of remove) {
    try {
      fs.unlinkSync(path.join(root, relativePath));
      deleted += 1;
      if (db) await db.query("UPDATE `mail_attachments` SET `localPath` = NULL, `localDeletedAt` = ? WHERE `localPath` = ?", [new Date(nowMs).toISOString(), relativePath]);
    } catch (error) {
      console.warn(`${LOG} Could not delete working copy ${relativePath}:`, (error as Error).message);
    }
  }
  return { files: files.length, deleted };
}

export function mailIntakeSecretError(req: Request, res: Response): boolean {
  return secretError(req, res);
}

function secretError(req: Request, res: Response): boolean {
  if (!MAIL_TASKS_ENABLED) { res.status(503).json({ error: "Mail intake is switched off." }); return true; }
  if (!MAIL_INTAKE_SECRET) { res.status(503).json({ error: "MAIL_INTAKE_SECRET is not configured." }); return true; }
  const provided = String(req.headers["x-mail-intake-secret"] || req.headers["x-sync-secret"] || "").trim();
  const expected = Buffer.from(MAIL_INTAKE_SECRET);
  const given = Buffer.from(provided);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    res.status(401).json({ error: "Invalid mail intake secret." });
    return true;
  }
  return false;
}

export function registerMailIntake(app: Express, getPool: () => Promise<mysql.Pool | null>) {
  app.post("/api/mail-intake", async (req, res) => {
    if (secretError(req, res)) return;
    const mails = req.body?.mails;
    if (!Array.isArray(mails) || !mails.length) return res.status(400).json({ error: "mails must be a non-empty list." });
    if (mails.length > MAX_MAILS_PER_REQUEST) return res.status(400).json({ error: `At most ${MAX_MAILS_PER_REQUEST} mails per request.` });
    try {
      const db = await getPool();
      if (!db) return res.status(503).json({ error: "Database unavailable" });
      await ensureMailIntakeSchema(db);
      const results: MailSaveResult[] = [];
      for (const raw of mails) {
        const parsed = parseMailPayload(raw);
        if ("error" in parsed) {
          results.push({ uniqueKey: text((raw as any)?.uniqueKey, 100), status: "error", error: parsed.error });
          continue;
        }
        try {
          results.push(await saveMail(db, parsed));
        } catch (error) {
          console.error(`${LOG} Could not save mail ${parsed.uniqueKey}:`, error);
          results.push({ uniqueKey: parsed.uniqueKey, status: "error", error: "Could not save this mail." });
        }
      }
      if (mailSavedHook && results.some((result) => result.status !== "error")) {
        try { mailSavedHook(); } catch (error) { console.warn(`${LOG} After-save step failed:`, (error as Error).message); }
      }
      return res.json({ ok: true, results });
    } catch (error) {
      console.error(`${LOG} Request failed:`, error);
      return res.status(500).json({ error: "Mail intake failed." });
    }
  });

  // For checking the set-up: how many mails are stored and how much space the working copies use.
  app.get("/api/mail-intake/status", async (req, res) => {
    if (secretError(req, res)) return;
    try {
      const db = await getPool();
      if (!db) return res.status(503).json({ error: "Database unavailable" });
      await ensureMailIntakeSchema(db);
      const [mailRows] = await db.query("SELECT COUNT(*) AS mails, MAX(`collectedAt`) AS lastCollectedAt FROM `mail_messages`");
      const [fileRows] = await db.query("SELECT COUNT(*) AS attachments FROM `mail_attachments`");
      const files = listWorkingFiles();
      return res.json({
        ok: true,
        mails: Number((mailRows as any[])[0]?.mails || 0),
        lastCollectedAt: (mailRows as any[])[0]?.lastCollectedAt || null,
        attachments: Number((fileRows as any[])[0]?.attachments || 0),
        workingCopies: files.length,
        workingCopyBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
        keepDays: MAIL_FILES_KEEP_DAYS,
        maxBytes: MAIL_FILES_MAX_BYTES,
      });
    } catch (error) {
      console.error(`${LOG} Status failed:`, error);
      return res.status(500).json({ error: "Mail intake status failed." });
    }
  });

  if (!MAIL_TASKS_ENABLED) return;
  const clean = () => {
    void (async () => {
      const db = await getPool();
      const result = await cleanMailWorkingFiles(db);
      if (result.deleted) console.log(`${LOG} Working copies deleted: ${result.deleted} of ${result.files}`);
    })().catch((error) => console.warn(`${LOG} Clean-up failed:`, (error as Error).message));
  };
  setTimeout(clean, 5 * 60_000).unref();
  setInterval(clean, 6 * 60 * 60_000).unref();
}
