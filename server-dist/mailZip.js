// Zip attachments (owner, 9-Dec-2026): a PO sent inside a .zip is unpacked when the mail is
// saved, so the PDFs, images, Excel, CSV and Word files inside are kept as attachments of
// their own and read by the AI like any other file. The zip itself stays attached.
import path from "node:path";
let xlsxPromise = null;
// The spreadsheet library carries a zip reader (CFB); loaded only when a zip arrives.
const loadXlsx = () => (xlsxPromise ||= import("xlsx").then((module) => (module.default || module)));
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
/** The readable files inside a zip, named "zip name / inner name". Empty when it cannot be opened (e.g. a password). */
export async function unzipReadable(file) {
    if (!file.data || !file.data.length || file.data.length > MAX_ZIP_BYTES)
        return [];
    try {
        const XLSX = await loadXlsx();
        const container = XLSX.CFB.read(file.data, { type: "buffer" });
        const out = [];
        let total = 0;
        (container.FileIndex || []).forEach((entry, index) => {
            if (out.length >= MAX_INNER_FILES || entry?.type !== 2 || !entry.content)
                return;
            const inner = String(container.FullPaths?.[index] || entry.name || "").replace(/^Root Entry\//, "");
            const base = path.posix.basename(inner);
            // Skip the reader's own marker entry, hidden Mac folders and zips inside the zip.
            if (!base || base.startsWith("\u0001") || base.startsWith(".") || inner.startsWith("__MACOSX/"))
                return;
            const mime = MIME_BY_EXT[path.extname(base).toLowerCase()];
            if (!mime)
                return;
            const data = Buffer.from(entry.content);
            if (!data.length || data.length > MAX_INNER_BYTES || total + data.length > MAX_TOTAL_BYTES)
                return;
            total += data.length;
            out.push({ filename: `${file.filename.replace(/\.zip$/i, "")} - ${base}`.slice(0, 250), mimeType: mime, sizeBytes: data.length, driveUrl: "", driveFileId: "", data });
        });
        return out;
    }
    catch (error) {
        console.warn(`[mail-zip] ${file.filename} could not be opened:`, error.message);
        return [];
    }
}
/** The attachments with the readable files of every zip added after them. */
export async function withZipContents(files) {
    if (!files.some(isZip))
        return files;
    const extra = [];
    for (const file of files)
        if (isZip(file))
            extra.push(...(await unzipReadable(file)));
    const names = new Set(files.map((file) => file.filename));
    return [...files, ...extra.filter((file) => !names.has(file.filename))];
}
