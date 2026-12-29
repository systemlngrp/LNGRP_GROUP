import dotenv from "dotenv";
dotenv.config();
export const PORT = parseInt(process.env.PORT || "3000", 10);
export const AUTH_SECRET = process.env.AUTH_SECRET || "dev-auth-secret-change-me";
export const AUTH_TTL_SECONDS = Number(process.env.AUTH_TTL_SECONDS || 60 * 60 * 24);
export const GLOBAL_ITEM_RENAME_ALLOWED_EMAIL = "pankaj@bizskilledu.com";
export const NPD_SYNC_SECRET = String(process.env.NPD_SYNC_SECRET || "").trim();
// IMPORT_KEY is the shared secret name used by the manual order importer.
// Keep ORDER_SYNC_SECRET as a backwards-compatible override.
export const ORDER_SYNC_SECRET = String(process.env.ORDER_SYNC_SECRET || process.env.IMPORT_KEY || "").trim();
// Sales targets pushed hourly by the Sales Analysis Apps Script (defaults to the NPD sync secret).
export const SALES_TARGET_SYNC_SECRET = String(process.env.SALES_TARGET_SYNC_SECRET || NPD_SYNC_SECRET).trim();
export const NPD_SYNC_ALLOWED_TAB = String(process.env.NPD_SYNC_ALLOWED_TAB || "NPD").trim();
export const NPD_SYNC_LOG_PREFIX = "[NPD_SYNC]";
export const TALLY_SYNC_SECRET = String(process.env.TALLY_SYNC_SECRET || "!Office1@").trim();
export const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || "").trim();
// Newest stable Gemini Flash model (Gemini API docs, Nov 2026).
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const APP_BUILD_MARKER = "lngrp-erp-2026-09-08-npd-firm-wise-public-v2";
// Mail intake ("Email to Task" Google script -> mail_messages). Off unless MAIL_TASKS=on.
export const MAIL_TASKS_ENABLED = String(process.env.MAIL_TASKS || "off").trim().toLowerCase() === "on";
export const MAIL_INTAKE_SECRET = String(process.env.MAIL_INTAKE_SECRET || "").trim();
// Attachment working copies on the server: deleted after this many days, oldest first above the size cap.
export const MAIL_FILES_KEEP_DAYS = Math.max(1, Number(process.env.MAIL_FILES_KEEP_DAYS) || 7);
export const MAIL_FILES_MAX_BYTES = Math.max(50 * 1024 * 1024, Number(process.env.MAIL_FILES_MAX_BYTES) || 2 * 1024 * 1024 * 1024);
// AI tagging of tasks (Gemini). Needs MAIL_TASKS=on as well. MAIL_AI_FROM (YYYY-MM-DD) limits
// it to mails received on or after that day; MAIL_AI_BATCH is how many tasks are read per minute (15 unless set, at most 20).
export const MAIL_AI_ENABLED = MAIL_TASKS_ENABLED && String(process.env.MAIL_AI || "off").trim().toLowerCase() === "on";
export const MAIL_AI_BATCH = Math.min(20, Math.max(1, Number(process.env.MAIL_AI_BATCH) || 15));
export const MAIL_AI_FROM = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.MAIL_AI_FROM || "").trim())
    ? new Date(String(process.env.MAIL_AI_FROM).trim() + "T00:00:00+05:30").toISOString()
    : "";
// Optional: a different (for example cheaper) Gemini model for mail tagging only.
// Senders that only produce automatic notices (calendar notices, script notices). Their
// mails never become tasks. MAIL_SKIP_SENDERS adds more, separated by commas: a full address
// (alerts@portal.com) or a whole domain starting with @ (@newsletter.com).
export const MAIL_SKIP_SENDERS = [
    "calendar-notification@google.com",
    "noreply-apps-scripts-notifications@google.com",
    ...String(process.env.MAIL_SKIP_SENDERS || "").toLowerCase().split(",").map((entry) => entry.trim()).filter((entry) => entry.includes("@")),
];
// WhatsApp to Task: messages to the official WhatsApp number (Meta Cloud API) become tasks.
// Needs MAIL_TASKS=on as well. WA_VERIFY_TOKEN is the word typed in Meta's console when the
// webhook address is entered; WA_APP_SECRET checks that a call is from Meta; WA_ACCESS_TOKEN
// downloads the files; WA_PHONE_NUMBER_ID (optional) accepts that number only;
// WA_QUIET_MINUTES is how long a sender must be quiet before their messages are sorted.
export const WHATSAPP_TASKS_ENABLED = MAIL_TASKS_ENABLED && String(process.env.WHATSAPP_TASKS || "").trim().toLowerCase() === "on";
export const WA_VERIFY_TOKEN = String(process.env.WA_VERIFY_TOKEN || "").trim();
export const WA_APP_SECRET = String(process.env.WA_APP_SECRET || "").trim();
export const WA_ACCESS_TOKEN = String(process.env.WA_ACCESS_TOKEN || "").trim();
export const WA_PHONE_NUMBER_ID = String(process.env.WA_PHONE_NUMBER_ID || "").trim();
export const WA_GRAPH_VERSION = /^v\d+\.\d+$/.test(String(process.env.WA_GRAPH_VERSION || "").trim()) ? String(process.env.WA_GRAPH_VERSION).trim() : "";
export const WA_QUIET_MS = Math.min(60, Math.max(1, Number(process.env.WA_QUIET_MINUTES) || 3)) * 60_000;
// Tasks go to the Assignees and Trackers of their tags (Task Tags Master), not to whoever
// received the mail. On whenever AI tagging is on; MAIL_TAG_ROUTING=off goes back to recipients.
export const MAIL_TAG_ROUTING = MAIL_AI_ENABLED && String(process.env.MAIL_TAG_ROUTING || "on").trim().toLowerCase() !== "off";
// How much the AI "thinks" before answering a mail. Thinking is charged at the output rate
// and was most of the cost. low (default), minimal, or default (the model's own choice).
export const MAIL_AI_THINKING = ((value) => (["low", "minimal", "default"].includes(value) ? value : "low"))(String(process.env.MAIL_AI_THINKING || "").trim().toLowerCase());
export const MAIL_AI_MODEL = String(process.env.MAIL_AI_MODEL || "").trim();
// AI orders (owner, 8-Dec-2026): order mails are punched into the app by the AI and wait in
// Orders → Pending AI Approval. On with the mail AI; AI_ORDERS=off switches it off.
export const AI_ORDERS_ENABLED = MAIL_AI_ENABLED && String(process.env.AI_ORDERS || "on").trim().toLowerCase() !== "off";
// Order mails received from this day (India) are punched automatically; older ones only by the
// task's "Punch order by AI" button.
export const AI_ORDERS_FROM = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.AI_ORDERS_FROM || "").trim()) ? String(process.env.AI_ORDERS_FROM).trim() : "2026-12-08";
// AI receipts (owner, 11-Dec-2026): customer payment advices read into the AI Receipts Register. AI_RECEIPTS=off stops it.
export const AI_RECEIPTS_ENABLED = MAIL_AI_ENABLED && String(process.env.AI_RECEIPTS || "on").trim().toLowerCase() !== "off";
export const AI_RECEIPTS_FROM = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.AI_RECEIPTS_FROM || "").trim()) ? String(process.env.AI_RECEIPTS_FROM).trim() : "2026-12-01";
// Bank statements that come by email (owner, 28-Dec-2026) go into Receipts -> Bank Statements. BANK_STATEMENT_MAILS=off stops it;
// BANK_STATEMENT_MAILS_FROM (YYYY-MM-DD, India) is the first day whose mails are read.
export const BANK_STATEMENT_MAILS_ENABLED = MAIL_TASKS_ENABLED && String(process.env.BANK_STATEMENT_MAILS || "on").trim().toLowerCase() !== "off";
export const BANK_STATEMENT_MAILS_FROM = new Date(`${/^\d{4}-\d{2}-\d{2}$/.test(String(process.env.BANK_STATEMENT_MAILS_FROM || "").trim()) ? String(process.env.BANK_STATEMENT_MAILS_FROM).trim() : "2026-12-28"}T00:00:00+05:30`).toISOString();
