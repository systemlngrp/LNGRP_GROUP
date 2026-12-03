let xlsxPromise = null;
const loadXlsx = () => (xlsxPromise ||= import("xlsx").then((module) => (module.default || module)));
const MAX_CHARS = 20_000;
const MAX_SHEETS = 5;
const MAX_ROWS = 300;
const isExcel = (name, mime) => /\.(xlsx|xlsm|xls)$/i.test(name) || /(spreadsheet|ms-excel)/i.test(mime);
const isCsv = (name, mime) => /\.csv$/i.test(name) || /text\/csv/i.test(mime);
const isDocx = (name, mime) => /\.docx$/i.test(name) || /wordprocessingml/i.test(mime);
export function canReadAsText(filename, mimeType) {
    const name = String(filename || "");
    const mime = String(mimeType || "");
    return isExcel(name, mime) || isCsv(name, mime) || isDocx(name, mime);
}
function decodeEntities(value) {
    return value
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
/** The text of a .docx: paragraphs on their own lines, table cells separated by " | ". */
export function docxText(XLSX, buffer) {
    const container = XLSX.CFB.read(buffer, { type: "buffer" });
    const index = container.FullPaths.findIndex((entry) => /(^|\/)word\/document\.xml$/i.test(entry));
    if (index < 0)
        return "";
    const xml = Buffer.from(container.FileIndex[index].content).toString("utf8");
    return decodeEntities(xml
        .replace(/<w:tab\b[^>]*\/>/g, "\t")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<\/w:tc>/g, " | ")
        .replace(/<\/w:tr>/g, "\n")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")).replace(/[ \t]+\n/g, "\n").replace(/( \| )+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
/** The first sheets of a workbook as CSV text, one block per sheet. */
export function excelText(XLSX, buffer) {
    const workbook = XLSX.read(buffer, { type: "buffer", sheetRows: MAX_ROWS });
    const blocks = [];
    for (const name of workbook.SheetNames.slice(0, MAX_SHEETS)) {
        const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[name], { blankrows: false }).replace(/,+$/gm, "").trim();
        if (csv)
            blocks.push(`Sheet "${name}":\n${csv}`);
    }
    return blocks.join("\n\n");
}
/** Text for the AI, or "" when the file is not a kind we convert or cannot be read. */
export async function attachmentText(filename, mimeType, buffer) {
    const name = String(filename || "");
    const mime = String(mimeType || "");
    try {
        let text = "";
        if (isCsv(name, mime))
            text = buffer.toString("utf8");
        else if (isDocx(name, mime))
            text = docxText(await loadXlsx(), buffer);
        else if (isExcel(name, mime))
            text = excelText(await loadXlsx(), buffer);
        text = text.trim();
        if (!text)
            return "";
        return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + "\n[file continues; only the first part is shown]" : text;
    }
    catch {
        return "";
    }
}
