// WhatsApp to Task: messages sent to the official WhatsApp number (Meta Cloud API) become
// tasks, the same way mails do. Meta calls POST /api/whatsapp-intake for every message.
//
//   1. Collect: messages from one number are gathered until that number is quiet.
//   2. Sort:    the bundle is cut into units by fixed rules (each document is its own unit,
//               photos sent together are one, loose text goes with the nearest file).
//   3. Task:    every unit is stored like a mail and goes through the mail task flow
//               (AI summary and tags, people from the Task Tags Master).
//   4. Join:    after the AI has read it, a task about the same party and the same order
//               as another open WhatsApp task is joined to it (taskMerge.ts).
//
// Off unless MAIL_TASKS=on and WHATSAPP_TASKS=on. Nothing here touches other features.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAIL_FILES_KEEP_DAYS, WA_ACCESS_TOKEN, WA_APP_SECRET, WA_GRAPH_VERSION, WA_PHONE_NUMBER_ID, WA_QUIET_MS, WA_VERIFY_TOKEN, WHATSAPP_TASKS_ENABLED } from "./config.js";
import { ensureMailIntakeSchema, mailIntakeSecretError, safeFileName, saveMail, storedFilePath, waFilesDir } from "./mailIntake.js";
import { ensureMailTaskSchema, processPendingMails } from "./mailTasks.js";
import { waSeen } from "./waStatus.js";
const LOG = "[WA_INTAKE]";
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
const MEDIA_ATTEMPTS = 5;
const TEXT_NEAR_FILE_MS = 60_000;
const DUPLICATE_DAYS = 30;
const clip = (value, max) => String(value ?? "").trim().slice(0, max);
const EXTENSIONS = {
    "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.ms-excel": "xls", "text/csv": "csv",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/msword": "doc", "text/plain": "txt",
};
/** Reads Meta's webhook call into plain messages. Status updates, reactions and stickers are left out. */
export function parseWhatsappWebhook(body, onlyPhoneNumberId = "") {
    const messages = [];
    if (!body || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry))
        return messages;
    for (const entry of body.entry) {
        for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
            const value = change?.value;
            if (change?.field !== "messages" || !value || !Array.isArray(value.messages))
                continue;
            if (onlyPhoneNumberId && String(value.metadata?.phone_number_id || "") !== onlyPhoneNumberId)
                continue;
            const names = new Map();
            for (const contact of Array.isArray(value.contacts) ? value.contacts : [])
                names.set(String(contact?.wa_id || ""), clip(contact?.profile?.name, 200));
            for (const raw of value.messages) {
                const id = clip(raw?.id, 190);
                const fromNumber = clip(raw?.from, 30).replace(/[^\d+]/g, "");
                if (!id || !fromNumber)
                    continue;
                const seconds = Number(raw?.timestamp);
                const base = {
                    id, fromNumber, fromName: names.get(String(raw?.from || "")) || "",
                    forwarded: raw?.context?.forwarded === true || raw?.context?.frequently_forwarded === true,
                    quotedId: clip(raw?.context?.id, 190),
                    receivedAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString(),
                    mediaId: "", mediaUrl: "", mimeType: "", filename: "", sha256: "", textBody: "",
                };
                const type = String(raw?.type || "");
                if (type === "text") {
                    const textBody = clip(raw.text?.body, 20000);
                    if (textBody)
                        messages.push({ ...base, kind: "text", textBody });
                }
                else if (type === "document" || type === "image" || type === "video" || type === "audio") {
                    const media = raw[type] || {};
                    const mimeType = clip(media.mime_type, 150).split(";")[0].trim().toLowerCase();
                    const extension = EXTENSIONS[mimeType] || mimeType.split("/")[1] || "bin";
                    const label = type === "image" ? "Photo" : type === "video" ? "Video" : type === "audio" ? "Voice note" : "Document";
                    messages.push({
                        ...base, kind: type, textBody: clip(media.caption, 20000),
                        mediaId: clip(media.id, 100), mediaUrl: clip(media.url, 1000), mimeType, sha256: clip(media.sha256, 100),
                        filename: safeFileName(clip(media.filename, 200) || `${label} ${base.receivedAt.slice(0, 19).replace(/[T:]/g, "-")}.${extension}`),
                    });
                }
                else if (type === "location") {
                    const place = raw.location || {};
                    messages.push({ ...base, kind: "text", textBody: clip(`Location: ${[place.name, place.address].filter(Boolean).join(", ")} (${place.latitude}, ${place.longitude})`, 1000) });
                }
                else if (type === "contacts") {
                    const cards = (Array.isArray(raw.contacts) ? raw.contacts : []).map((card) => `${card?.name?.formatted_name || ""} ${(card?.phones || []).map((phone) => phone?.phone).filter(Boolean).join(", ")}`.trim()).filter(Boolean);
                    if (cards.length)
                        messages.push({ ...base, kind: "text", textBody: clip(`Contact shared: ${cards.join("; ")}`, 2000) });
                }
                // reaction, sticker, button, interactive, system, unsupported: nothing to make a task from.
            }
        }
    }
    return messages;
}
/**
 * Cuts one sender's bundle into units, by fixed rules (no AI):
 * every document is its own unit; photos and videos sent one after another are one unit;
 * a voice note is its own unit; a loose text goes with the file that follows it within a
 * minute, otherwise with the unit before it; text alone is one unit.
 */
export function buildUnits(bundle) {
    const sorted = [...bundle].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    const units = [];
    let looseTexts = [];
    let previousWasPhoto = false;
    for (const message of sorted) {
        if (message.kind === "text") {
            looseTexts.push(message);
            previousWasPhoto = false;
            continue;
        }
        const isPhoto = message.kind === "image" || message.kind === "video";
        if (isPhoto && previousWasPhoto && units.length && units[units.length - 1].kind === "photos") {
            units[units.length - 1].messages.push(message);
            continue;
        }
        const unit = { messages: [], kind: isPhoto ? "photos" : message.kind === "audio" ? "audio" : "document" };
        const fileTime = Date.parse(message.receivedAt);
        for (const text of looseTexts) {
            const near = fileTime - Date.parse(text.receivedAt) <= TEXT_NEAR_FILE_MS;
            if (near || !units.length)
                unit.messages.push(text);
            else
                units[units.length - 1].messages.push(text);
        }
        looseTexts = [];
        unit.messages.push(message);
        units.push(unit);
        previousWasPhoto = isPhoto;
    }
    if (looseTexts.length) {
        if (units.length)
            units[units.length - 1].messages.push(...looseTexts);
        else
            units.push({ messages: looseTexts, kind: "text" });
    }
    return units;
}
/** One unit as a mail record, so it can go through the mail task flow unchanged. */
export function unitToMail(unit, inReplyTo = "") {
    const first = unit.messages[0];
    const name = first.fromName || `+${first.fromNumber.replace(/^\+/, "")}`;
    const number = `+${first.fromNumber.replace(/^\+/, "")}`;
    const texts = unit.messages.map((message) => message.textBody).filter(Boolean);
    const files = unit.messages.filter((message) => message.kind !== "text");
    const firstLine = (texts[0] || "").split(/\r?\n/)[0].trim();
    const subject = unit.kind === "document" ? firstLine || files[0].filename.replace(/\.[a-z0-9]+$/i, "")
        : unit.kind === "photos" ? firstLine || `${files.length} photo${files.length === 1 ? "" : "s"} from ${name}`
            : unit.kind === "audio" ? firstLine || `Voice note from ${name}`
                : firstLine || `WhatsApp message from ${name}`;
    const forwarded = unit.messages.some((message) => message.forwarded);
    const header = [
        `[Received on WhatsApp from ${name} (${number})]`,
        forwarded
            ? "[This was FORWARDED on WhatsApp. The sender only passed it on: the real party (customer or supplier) is NOT the sender and must be found in the text or the attached files.]"
            : "[Sent directly by this WhatsApp number; unless the content says otherwise, the sender is the party.]",
        ...(unit.kind === "audio" ? ["[A voice note is attached; its speech has not been turned into text.]"] : []),
    ];
    return {
        uniqueKey: `wa:${first.id}`.slice(0, 190),
        internetMessageId: `<${first.id}@whatsapp>`.slice(0, 250),
        inReplyTo,
        referencesIds: inReplyTo,
        primaryMailbox: "whatsapp",
        gmailMessageId: "",
        gmailThreadId: "",
        sender: `${name} <${number.replace("+", "")}@whatsapp>`,
        toList: "",
        ccList: "",
        subject: subject.slice(0, 250),
        bodyText: [...header, "", ...texts].join("\n").slice(0, 60000),
        receivedAt: first.receivedAt,
        seenInMailboxes: [],
        attachments: [],
    };
}
let schemaReady = false;
export function resetWhatsappSchemaForTests() { schemaReady = false; }
export async function ensureWhatsappSchema(db) {
    if (schemaReady)
        return;
    await ensureMailIntakeSchema(db);
    await ensureMailTaskSchema(db);
    await db.query(`CREATE TABLE IF NOT EXISTS \`wa_messages\` (
    \`id\` VARCHAR(191) PRIMARY KEY,
    \`fromNumber\` VARCHAR(30) NOT NULL,
    \`fromName\` VARCHAR(255),
    \`kind\` VARCHAR(20) NOT NULL,
    \`textBody\` MEDIUMTEXT,
    \`mediaId\` VARCHAR(100),
    \`mediaUrl\` VARCHAR(1000),
    \`mimeType\` VARCHAR(150),
    \`filename\` VARCHAR(255),
    \`sha256\` VARCHAR(100),
    \`sizeBytes\` BIGINT NOT NULL DEFAULT 0,
    \`forwarded\` TINYINT NOT NULL DEFAULT 0,
    \`quotedId\` VARCHAR(191),
    \`receivedAt\` VARCHAR(30),
    \`arrivedAt\` VARCHAR(30),
    \`localPath\` VARCHAR(500),
    \`mediaAttempts\` INT NOT NULL DEFAULT 0,
    \`mediaError\` VARCHAR(300),
    \`state\` VARCHAR(20) NOT NULL DEFAULT 'New',
    \`mailId\` VARCHAR(36),
    KEY \`idx_wa_messages_state\` (\`state\`, \`fromNumber\`),
    KEY \`idx_wa_messages_sha\` (\`sha256\`)
  ) DEFAULT CHARSET=utf8mb4`);
    schemaReady = true;
}
/** Stores the messages of one webhook call. Meta may send the same message twice; it is kept once. */
export async function storeWhatsappMessages(db, messages, now = new Date()) {
    await ensureWhatsappSchema(db);
    let stored = 0;
    for (const message of messages) {
        const [result] = await db.query("INSERT IGNORE INTO `wa_messages` (`id`, `fromNumber`, `fromName`, `kind`, `textBody`, `mediaId`, `mediaUrl`, `mimeType`, `filename`, `sha256`, `forwarded`, `quotedId`, `receivedAt`, `arrivedAt`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [message.id, message.fromNumber, message.fromName, message.kind, message.textBody, message.mediaId, message.mediaUrl, message.mimeType, message.filename, message.sha256, message.forwarded ? 1 : 0, message.quotedId, message.receivedAt, now.toISOString()]);
        stored += Number(result?.affectedRows || 0);
    }
    return stored;
}
let mediaFetchForTests = null;
export function setWhatsappMediaFetchForTests(fetcher) { mediaFetchForTests = fetcher; }
/** Downloads one file from Meta with the access token. */
async function fetchMedia(message) {
    if (mediaFetchForTests)
        return mediaFetchForTests(message);
    if (!WA_ACCESS_TOKEN)
        throw new Error("WA_ACCESS_TOKEN is not set");
    const headers = { Authorization: `Bearer ${WA_ACCESS_TOKEN}` };
    let url = message.mediaUrl;
    if (!url) {
        const lookup = await fetch(`https://graph.facebook.com/${WA_GRAPH_VERSION ? WA_GRAPH_VERSION + "/" : ""}${encodeURIComponent(message.mediaId)}`, { headers, signal: AbortSignal.timeout(20_000) });
        if (!lookup.ok)
            throw new Error(`Media lookup failed (HTTP ${lookup.status})`);
        url = String((await lookup.json())?.url || "");
        if (!url)
            throw new Error("Meta gave no download address for this file");
    }
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
    if (!response.ok)
        throw new Error(`Media download failed (HTTP ${response.status})`);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_MEDIA_BYTES)
        throw new Error("File is larger than 30 MB");
    return data;
}
/** Brings the files of new messages onto the server. Meta keeps a file only for a few days. */
async function downloadPendingMedia(db, limit = 20) {
    const [rows] = await db.query("SELECT `id`, `mediaId`, `mediaUrl`, `filename`, `receivedAt`, `mediaAttempts` FROM `wa_messages` WHERE `state` = 'New' AND `kind` <> 'text' AND `localPath` IS NULL AND `mediaAttempts` < ? ORDER BY `arrivedAt` LIMIT ?", [MEDIA_ATTEMPTS, limit]);
    for (const row of rows) {
        try {
            const data = await fetchMedia({ mediaId: String(row.mediaId || ""), mediaUrl: String(row.mediaUrl || "") });
            const month = String(row.receivedAt || new Date().toISOString()).slice(0, 7);
            const relative = `${month}/${crypto.createHash("sha1").update(String(row.id)).digest("hex").slice(0, 16)}_${safeFileName(row.filename)}`;
            const full = path.join(waFilesDir(), relative);
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, data);
            await db.query("UPDATE `wa_messages` SET `localPath` = ?, `sizeBytes` = ?, `mediaError` = NULL WHERE `id` = ?", [`wa/${relative}`, data.length, String(row.id)]);
        }
        catch (error) {
            console.warn(`${LOG} File of message ${row.id} could not be downloaded:`, error.message);
            await db.query("UPDATE `wa_messages` SET `mediaAttempts` = `mediaAttempts` + 1, `mediaError` = ? WHERE `id` = ?", [String(error.message || "error").slice(0, 300), String(row.id)]);
        }
    }
}
const rowToMessage = (row) => ({
    id: String(row.id), fromNumber: String(row.fromNumber), fromName: String(row.fromName || ""), kind: row.kind, textBody: String(row.textBody || ""),
    mediaId: String(row.mediaId || ""), mediaUrl: String(row.mediaUrl || ""), mimeType: String(row.mimeType || ""), filename: String(row.filename || ""), sha256: String(row.sha256 || ""),
    forwarded: Number(row.forwarded || 0) === 1, quotedId: String(row.quotedId || ""), receivedAt: String(row.receivedAt || ""),
    localPath: String(row.localPath || ""), sizeBytes: Number(row.sizeBytes || 0), mediaError: String(row.mediaError || ""),
});
/** A file that already made a task recently is not made into another; the task is told it came again. */
async function setAsideDuplicates(db, bundle, now) {
    const kept = [];
    const seen = new Set();
    const since = new Date(now.getTime() - DUPLICATE_DAYS * 86_400_000).toISOString();
    for (const message of bundle) {
        if (message.kind === "text" || !message.sha256) {
            kept.push(message);
            continue;
        }
        let earlierMailId = "";
        if (seen.has(message.sha256))
            earlierMailId = "same-bundle";
        else {
            const [rows] = await db.query("SELECT `mailId` FROM `wa_messages` WHERE `sha256` = ? AND `id` <> ? AND `state` = 'Sorted' AND `mailId` IS NOT NULL AND `receivedAt` >= ? LIMIT 1", [message.sha256, message.id, since]);
            earlierMailId = String(rows[0]?.mailId || "");
        }
        seen.add(message.sha256);
        if (!earlierMailId) {
            kept.push(message);
            continue;
        }
        await db.query("UPDATE `wa_messages` SET `state` = 'Duplicate' WHERE `id` = ?", [message.id]);
        if (earlierMailId !== "same-bundle") {
            const [taskRows] = await db.query("SELECT `taskId` FROM `task_mails` WHERE `mailId` = ? LIMIT 1", [earlierMailId]);
            const taskId = String(taskRows[0]?.taskId || "");
            if (taskId) {
                await db.query("INSERT INTO `task_remarks` (`id`, `taskId`, `userId`, `userName`, `kind`, `remark`, `createdAt`) VALUES (?, ?, NULL, 'System', 'system', ?, ?)", [crypto.randomUUID(), taskId, `The same file (${message.filename}) was received again on WhatsApp from ${message.fromName || "+" + message.fromNumber}.`.slice(0, 2000), now.toISOString()]);
            }
        }
    }
    return kept;
}
let sorting = false;
/**
 * Closes the bundles of senders who have been quiet long enough: cuts each into units and
 * stores every unit as a mail, which the task flow then turns into a task.
 */
export async function processWhatsapp(db, now = new Date()) {
    if (sorting)
        return 0;
    sorting = true;
    let made = 0;
    try {
        await ensureWhatsappSchema(db);
        await downloadPendingMedia(db);
        const quietBefore = new Date(now.getTime() - WA_QUIET_MS).toISOString();
        const [senders] = await db.query("SELECT `fromNumber` FROM `wa_messages` WHERE `state` = 'New' GROUP BY `fromNumber` HAVING MAX(`arrivedAt`) <= ? AND SUM(CASE WHEN `kind` <> 'text' AND `localPath` IS NULL AND `mediaAttempts` < ? THEN 1 ELSE 0 END) = 0 LIMIT 50", [quietBefore, MEDIA_ATTEMPTS]);
        for (const sender of senders) {
            const [rows] = await db.query("SELECT * FROM `wa_messages` WHERE `state` = 'New' AND `fromNumber` = ? ORDER BY `receivedAt`, `arrivedAt`", [String(sender.fromNumber)]);
            const bundle = await setAsideDuplicates(db, rows.map(rowToMessage), now);
            const byId = new Map(bundle.map((message) => [message.id, message]));
            for (const unit of buildUnits(bundle)) {
                // A reply that quotes an earlier message belongs with that message's task.
                const quotedId = unit.messages.map((message) => message.quotedId).find(Boolean) || "";
                let inReplyTo = "";
                if (quotedId) {
                    const [quoted] = await db.query("SELECT m.`internetMessageId` FROM `wa_messages` w JOIN `mail_messages` m ON m.`id` = w.`mailId` WHERE w.`id` = ? LIMIT 1", [quotedId]);
                    inReplyTo = String(quoted[0]?.internetMessageId || "");
                }
                const mail = unitToMail(unit, inReplyTo);
                const failed = unit.messages.map((message) => byId.get(message.id)).filter((message) => message.kind !== "text" && !message.localPath);
                if (failed.length)
                    mail.bodyText += `\n\n[${failed.length} file${failed.length === 1 ? "" : "s"} could not be downloaded from WhatsApp: ${failed.map((message) => message.filename).join(", ")}]`;
                const saved = await saveMail(db, mail);
                if (!saved.id)
                    continue;
                const files = unit.messages.map((message) => byId.get(message.id)).filter((message) => message.kind !== "text" && message.localPath);
                const [present] = await db.query("SELECT `localPath` FROM `mail_attachments` WHERE `mailId` = ?", [saved.id]);
                const have = new Set(present.map((row) => String(row.localPath || "")));
                for (const file of files) {
                    if (have.has(file.localPath))
                        continue;
                    await db.query("INSERT INTO `mail_attachments` (`id`, `mailId`, `filename`, `mimeType`, `sizeBytes`, `driveUrl`, `driveFileId`, `localPath`, `localSavedAt`) VALUES (?, ?, ?, ?, ?, '', '', ?, ?)", [crypto.randomUUID(), saved.id, file.filename, file.mimeType, file.sizeBytes, file.localPath, now.toISOString()]);
                }
                if (files.length)
                    await db.query("UPDATE `mail_messages` SET `attachmentCount` = ? WHERE `id` = ?", [files.length, saved.id]);
                await db.query("UPDATE `wa_messages` SET `state` = 'Sorted', `mailId` = ? WHERE `id` IN (?)", [saved.id, unit.messages.map((message) => message.id)]);
                made += 1;
            }
        }
    }
    finally {
        sorting = false;
    }
    if (made)
        await processPendingMails(db);
    return made;
}
/** Is this call really from Meta? Meta signs the exact bytes it sends with the app secret. */
export function validMetaSignature(rawBody, header, secret = WA_APP_SECRET) {
    if (!rawBody || !secret)
        return false;
    const given = String(header || "").replace(/^sha256=/, "").trim().toLowerCase();
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    if (given.length !== expected.length)
        return false;
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
/** WhatsApp files whose Drive copy exists are removed from the server after the usual days. */
export async function cleanWhatsappFiles(db, nowMs = Date.now()) {
    const before = new Date(nowMs - MAIL_FILES_KEEP_DAYS * 86_400_000).toISOString();
    const [rows] = await db.query("SELECT `id`, `localPath` FROM `mail_attachments` WHERE `localPath` LIKE 'wa/%' AND `driveFileId` IS NOT NULL AND `driveFileId` <> '' AND `localSavedAt` <= ? LIMIT 500", [before]);
    let deleted = 0;
    for (const row of rows) {
        const full = storedFilePath(row.localPath);
        try {
            if (full && fs.existsSync(full))
                fs.unlinkSync(full);
        }
        catch {
            continue;
        }
        await db.query("UPDATE `mail_attachments` SET `localPath` = NULL, `localDeletedAt` = ? WHERE `id` = ?", [new Date(nowMs).toISOString(), String(row.id)]);
        deleted += 1;
    }
    return deleted;
}
export function registerWhatsappIntake(app, getPool) {
    const off = (res) => res.status(503).json({ error: "WhatsApp intake is switched off." });
    // Meta checks the address once, when it is entered in the developer console.
    app.get("/api/whatsapp-intake", (req, res) => {
        if (!WHATSAPP_TASKS_ENABLED || !WA_VERIFY_TOKEN)
            return off(res);
        if (req.query["hub.mode"] === "subscribe" && String(req.query["hub.verify_token"] || "") === WA_VERIFY_TOKEN) {
            return res.status(200).type("text/plain").send(String(req.query["hub.challenge"] || ""));
        }
        return res.status(403).json({ error: "Verify word does not match." });
    });
    // Every incoming WhatsApp message arrives here. Answered at once; the work is done after.
    app.post("/api/whatsapp-intake", async (req, res) => {
        if (!WHATSAPP_TASKS_ENABLED)
            return off(res);
        const stamp = new Date().toISOString();
        waSeen.calls += 1;
        waSeen.lastCallAt = stamp;
        if (!validMetaSignature(req.rawBody, req.headers["x-hub-signature-256"])) {
            // Almost always a wrong WA_APP_SECRET: the call cannot be trusted, so it is refused.
            waSeen.badSignature += 1;
            waSeen.lastBadSignatureAt = stamp;
            console.warn(`${LOG} A call was refused: its signature does not match WA_APP_SECRET.`);
            return res.status(401).json({ error: "Signature does not match." });
        }
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            const messages = parseWhatsappWebhook(req.body, WA_PHONE_NUMBER_ID);
            if (!messages.length) {
                // Messages for another phone number (WA_PHONE_NUMBER_ID does not match), or a call
                // with nothing to make a task from (a delivery status, a reaction).
                const forOthers = WA_PHONE_NUMBER_ID ? parseWhatsappWebhook(req.body, "") : [];
                if (forOthers.length) {
                    waSeen.otherNumber += forOthers.length;
                    waSeen.lastOtherNumberId = String(req.body?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id || "").slice(0, 40);
                }
                else
                    waSeen.nothingUseful += 1;
            }
            if (messages.length) {
                const stored = await storeWhatsappMessages(db, messages);
                waSeen.stored += stored;
                if (stored)
                    waSeen.lastStoredAt = stamp;
            }
            res.status(200).json({ ok: true });
            if (messages.length)
                void processWhatsapp(db).catch((error) => { waSeen.lastError = String(error.message || error).slice(0, 300); waSeen.lastErrorAt = new Date().toISOString(); console.warn(`${LOG} Processing failed:`, error.message); });
        }
        catch (error) {
            waSeen.lastError = String(error.message || error).slice(0, 300);
            waSeen.lastErrorAt = stamp;
            console.error(`${LOG} Receiving failed:`, error);
            if (!res.headersSent)
                res.status(500).json({ error: "Receiving failed." });
        }
    });
    // The Google script copies WhatsApp files to Drive: it asks which are waiting, fetches
    // each one, and reports the Drive link. Checked against the mail intake secret.
    app.get("/api/mail-intake/wa-files", async (req, res) => {
        if (!WHATSAPP_TASKS_ENABLED)
            return off(res);
        if (mailIntakeSecretError(req, res))
            return;
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            await ensureWhatsappSchema(db);
            const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 10));
            const [rows] = await db.query("SELECT a.`id`, a.`filename`, a.`mimeType`, a.`sizeBytes`, m.`receivedAt` FROM `mail_attachments` a JOIN `mail_messages` m ON m.`id` = a.`mailId` WHERE a.`localPath` LIKE 'wa/%' AND (a.`driveFileId` IS NULL OR a.`driveFileId` = '') ORDER BY a.`localSavedAt` LIMIT ?", [limit]);
            return res.json({ files: rows });
        }
        catch (error) {
            console.error(`${LOG} Listing files failed:`, error);
            return res.status(500).json({ error: "Listing files failed." });
        }
    });
    app.get("/api/mail-intake/wa-files/:id", async (req, res) => {
        if (!WHATSAPP_TASKS_ENABLED)
            return off(res);
        if (mailIntakeSecretError(req, res))
            return;
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            const [rows] = await db.query("SELECT `filename`, `mimeType`, `localPath` FROM `mail_attachments` WHERE `id` = ? AND `localPath` LIKE 'wa/%' LIMIT 1", [String(req.params.id)]);
            const file = rows[0];
            const full = storedFilePath(file?.localPath);
            if (!file || !full || !fs.existsSync(full))
                return res.status(404).json({ error: "File not found." });
            return res.json({ filename: String(file.filename), mimeType: String(file.mimeType || "application/octet-stream"), data: fs.readFileSync(full).toString("base64") });
        }
        catch (error) {
            console.error(`${LOG} Sending a file failed:`, error);
            return res.status(500).json({ error: "Sending the file failed." });
        }
    });
    app.post("/api/mail-intake/wa-files", async (req, res) => {
        if (!WHATSAPP_TASKS_ENABLED)
            return off(res);
        if (mailIntakeSecretError(req, res))
            return;
        try {
            const db = await getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            let saved = 0;
            for (const entry of (Array.isArray(req.body?.done) ? req.body.done : []).slice(0, 100)) {
                const id = clip(entry?.id, 36);
                const driveFileId = clip(entry?.driveFileId, 100);
                if (!id || !driveFileId)
                    continue;
                await db.query("UPDATE `mail_attachments` SET `driveFileId` = ?, `driveUrl` = ? WHERE `id` = ? AND `localPath` LIKE 'wa/%'", [driveFileId, clip(entry?.driveUrl, 500), id]);
                saved += 1;
            }
            return res.json({ ok: true, saved });
        }
        catch (error) {
            console.error(`${LOG} Saving Drive links failed:`, error);
            return res.status(500).json({ error: "Saving the Drive links failed." });
        }
    });
    if (!WHATSAPP_TASKS_ENABLED)
        return;
    console.log(`${LOG} WhatsApp intake is on${WA_APP_SECRET && WA_VERIFY_TOKEN && WA_ACCESS_TOKEN ? "" : " (WA_VERIFY_TOKEN, WA_APP_SECRET or WA_ACCESS_TOKEN is missing)"}.`);
    const run = () => {
        void (async () => {
            const db = await getPool();
            if (!db)
                return;
            await processWhatsapp(db);
        })().catch((error) => { waSeen.lastError = String(error.message || error).slice(0, 300); waSeen.lastErrorAt = new Date().toISOString(); console.warn(`${LOG} Processing failed:`, error.message); });
    };
    setInterval(run, 60_000).unref();
    setInterval(() => {
        void (async () => { const db = await getPool(); if (db)
            await cleanWhatsappFiles(db); })().catch(() => undefined);
    }, 6 * 3600_000).unref();
}
