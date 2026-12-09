// Zip attachments (owner, 9-Dec-2026): a PO sent inside a .zip is unpacked when the mail is
// saved, so the PDFs, images, Excel, CSV and Word files inside are kept as attachments of
// their own and read by the AI like any other file. The zip itself stays attached.
import path from "node:path";
let zipPromise = null;
// Loaded only when a zip arrives. Reads plain zips and password zips (ZipCrypto and AES).
const loadZip = () => (zipPromise ||= import("@zip.js/zip.js").then((module) => {
    const zip = (module.default?.ZipReader ? module.default : module);
    zip.configure({ useWebWorkers: false });
    return zip;
}));
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_INNER_FILES = 10;
const MAX_INNER_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const MIME_BY_EXT = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".heic": "image/heic",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
    ".xls": "application/vnd.ms-excel",
    ".csv": "text/csv",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const isZip = (file) => /\.zip$/i.test(file.filename) || /(^|\/)(x-)?zip(-compressed)?$/i.test(file.mimeType);
/**
 * The readable files inside a zip, named "zip name - inner name". A zip with a password is
 * opened with the first of `passwords` that works; locked is true when none does.
 */
export async function openZip(file, passwords = []) {
    if (!file.data || !file.data.length || file.data.length > MAX_ZIP_BYTES)
        return { files: [], locked: false };
    let reader = null;
    try {
        const zip = await loadZip();
        reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(file.data)));
        const entries = await reader.getEntries();
        const out = [];
        let total = 0;
        let locked = false;
        let working = null;
        for (const entry of entries) {
            if (out.length >= MAX_INNER_FILES)
                break;
            if (entry.directory || !entry.getData)
                continue;
            const inner = String(entry.filename || "");
            const base = path.posix.basename(inner.replace(/\\/g, "/"));
            // Skip hidden Mac folders, dotfiles and zips inside the zip.
            if (!base || base.startsWith(".") || inner.startsWith("__MACOSX/"))
                continue;
            const mime = MIME_BY_EXT[path.extname(base).toLowerCase()];
            if (!mime)
                continue;
            if (!entry.uncompressedSize || entry.uncompressedSize > MAX_INNER_BYTES || total + entry.uncompressedSize > MAX_TOTAL_BYTES)
                continue;
            let data = null;
            if (!entry.encrypted)
                data = await entry.getData(new zip.Uint8ArrayWriter());
            else {
                // The password that opened one file is tried first on the next.
                for (const password of working !== null ? [working, ...passwords.filter((item) => item !== working)] : passwords) {
                    try {
                        data = await entry.getData(new zip.Uint8ArrayWriter(), { password });
                        working = password;
                        break;
                    }
                    catch { /* next password */ }
                }
                if (!data) {
                    locked = true;
                    continue;
                }
            }
            const buffer = Buffer.from(data);
            if (!buffer.length)
                continue;
            total += buffer.length;
            out.push({ filename: `${file.filename.replace(/\.zip$/i, "")} - ${base}`.slice(0, 250), mimeType: mime, sizeBytes: buffer.length, driveUrl: "", driveFileId: "", data: buffer });
        }
        return { files: out, locked };
    }
    catch (error) {
        console.warn(`[mail-zip] ${file.filename} could not be opened:`, error.message);
        return { files: [], locked: false };
    }
    finally {
        await reader?.close?.().catch?.(() => undefined);
    }
}
/** The readable files inside a zip (no passwords tried). */
export async function unzipReadable(file) {
    return (await openZip(file)).files;
}
/** True when the zip holds a file with a password. */
export async function zipIsLocked(data) {
    try {
        const zip = await loadZip();
        const reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(data)));
        const entries = await reader.getEntries();
        await reader.close();
        return entries.some((entry) => entry.encrypted && !entry.directory);
    }
    catch {
        return false;
    }
}
/** The attachments with the readable files of every zip added after them. Zips still locked are named in lockedNames. */
export async function withZipContents(files, passwords = [], lockedNames = []) {
    if (!files.some(isZip))
        return files;
    const extra = [];
    for (const file of files) {
        if (!isZip(file))
            continue;
        const opened = await openZip(file, passwords);
        if (opened.locked)
            lockedNames.push(file.filename);
        extra.push(...opened.files);
    }
    const names = new Set(files.map((file) => file.filename));
    return [...files, ...extra.filter((file) => !names.has(file.filename))];
}
