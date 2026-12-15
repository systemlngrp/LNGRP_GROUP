import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { Firm, Setting } from "../types";
import { formatDate } from "./serial";
import { resolvePdfFirm } from "./pdfOrganizationHeader";
import { loadPdfLogo } from "./pdfLogo";

export type InvoicePdfLine = {
  erp: string;
  itemName: string;
  packing?: string;
  hsn: string;
  qty: number;
  uom: string;
  rate: number;
  amount: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
};

export type InvoicePdfData = {
  firm: Firm;
  setting?: Setting | null;
  tallyInvNo: string;
  appInvoiceNo: string;
  invoiceDate: string;
  eInvoiceNo?: string;
  ackNo?: string;
  ackDate?: string;
  /** e-invoice Signed QR Code text (from Tally); drawn as the QR on page 1 of each copy. */
  signedQr?: string;
  qrImage?: string;
  eWayBillNo?: string;
  poNumbers: string;
  poDates: string;
  orderNos: string;
  truckNos: string;
  slipNos: string;
  transporter?: string;
  customer: { name: string; address?: string; gstNo?: string; state?: string; pin?: string };
  shipTo?: string;
  lines: InvoicePdfLine[];
  otherCharges: number;
  otherChargesTax: number;
  tcsAmount: number;
  roundOff: number;
  grandTotal: number;
  /** COA print pages (full HTML documents) added after the invoice as portrait A4 pages. */
  coaHtmls?: string[];
};

const money = (n: number) => (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function twoDigits(n: number) { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`; }
function threeDigits(n: number) {
  const h = Math.floor(n / 100), r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? twoDigits(r) : ""].filter(Boolean).join(" ");
}
/** Indian numbering (Crore / Lakh / Thousand), e.g. "Rupees One Lakh Twenty Only". */
export function amountInWords(value: number) {
  const total = Math.round(Math.abs(Number(value) || 0) * 100);
  let rupees = Math.floor(total / 100);
  const paise = total % 100;
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(`${crore >= 100 ? threeDigits(crore) : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rupees) parts.push(threeDigits(rupees));
  const words = parts.join(" ") || "Zero";
  return `Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ""} Only`;
}

const COPIES = ["ORIGINAL FOR RECIPIENT", "DUPLICATE FOR TRANSPORTER", "TRIPLICATE FOR SUPPLIER"];
/** Tally style: "INR Two Lakh ... Only". */
function inrWords(value: number) { return amountInWords(value).replace(/^Rupees /, "INR ").replace(" and ", " and ").replace(/ Paise Only$/, " paise Only"); }
const STATE_BY_CODE: Record<string, string> = { "18": "Assam", "19": "West Bengal", "10": "Bihar", "09": "Uttar Pradesh", "07": "Delhi", "27": "Maharashtra", "24": "Gujarat", "29": "Karnataka", "33": "Tamil Nadu", "36": "Telangana", "37": "Andhra Pradesh", "06": "Haryana", "03": "Punjab", "08": "Rajasthan", "23": "Madhya Pradesh", "21": "Odisha", "20": "Jharkhand", "17": "Meghalaya", "16": "Tripura", "14": "Manipur", "13": "Nagaland", "15": "Mizoram", "12": "Arunachal Pradesh", "11": "Sikkim", "22": "Chhattisgarh", "05": "Uttarakhand", "02": "Himachal Pradesh", "01": "Jammu and Kashmir", "32": "Kerala", "30": "Goa" };
function gstinOf(text: string) { const m = String(text || "").toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/); return m ? m[0] : String(text || "").replace(/gstin(\/uin)?\s*:?\s*/i, "").trim(); }
function stateLine(gstin: string, fallback?: string) { const code = String(gstin || "").slice(0, 2); const name = STATE_BY_CODE[code] || fallback || ""; return name ? `State Name : ${name}${/^\d{2}$/.test(code) ? `, Code : ${code}` : ""}` : ""; }
const tallyDate = (value?: string) => { const d = value ? new Date(String(value).slice(0, 10) + "T00:00:00") : null; if (!d || Number.isNaN(d.getTime())) return String(value || ""); return `${d.getDate()}-${d.toLocaleString("en-GB", { month: "short" })}-${String(d.getFullYear()).slice(2)}`; };

export async function downloadInvoicePdf(data: InvoicePdfData) {
  const doc = new jsPDF("l", "mm", "a4");
  let logo = "";
  try { logo = await cropLogoMark(await loadPdfLogo(data.setting)); } catch (error) { console.warn("[Invoice PDF] logo", error); }
  if (String(data.signedQr || "").trim()) {
    try {
      const QRCode = (await import("qrcode")).default;
      data = { ...data, qrImage: await QRCode.toDataURL(String(data.signedQr).trim(), { margin: 0, errorCorrectionLevel: "M", width: 600 }) };
    } catch (error) { console.warn("[Invoice PDF] QR", error); }
  }
  for (let copy = 0; copy < COPIES.length; copy++) {
    if (copy > 0) doc.addPage();
    copyStartPageNo = doc.getNumberOfPages();
    drawInvoiceCopy(doc, data, COPIES[copy], logo);
  }
  for (const html of data.coaHtmls || []) {
    try { await addHtmlAsPortraitPages(doc, html); } catch (error) { console.warn("[Invoice PDF] COA page", error); }
  }
  const safe = (s: string) => String(s || "").replace(/[\\/:*?"<>|]+/g, "-").trim();
  doc.save(`${safe(data.tallyInvNo || data.appInvoiceNo)}_${safe(data.customer.name).slice(0, 40)}.pdf`);
}

/** The Settings logo has the words "LAXMI NARAYAN" under the mark; the invoice shows the mark only. */
async function cropLogoMark(dataUrl: string, keep = 0.8) {
  if (!dataUrl || typeof document === "undefined") return dataUrl;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = reject; el.src = dataUrl; });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = Math.round(img.naturalHeight * keep);
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

let copyStartPageNo = 1;

/** Owner, 14-Dec-2026: same boxes and alignment as the Tally e-invoice print (A4 landscape). */
function drawInvoiceCopy(doc: jsPDF, data: InvoicePdfData, copyLabel: string, logo: string) {
  const L = 8, R = 289, W = R - L, M = 140, BOTTOM = 196, B = 0.25;
  const firmName = String(data.firm.firmName || "");
  const firm = resolvePdfFirm({ firm: data.firm });
  const firmGstin = gstinOf(String(data.firm.gstDetails || firm.gstDetails || ""));
  const c = data.customer;
  const buyerGstin = gstinOf(String(c.gstNo || ""));
  const startPage = doc.getNumberOfPages();
  copyStartPageNo = startPage;
  const font = (size: number, style: "normal" | "bold" | "italic" | "bolditalic" = "normal") => { doc.setFont("helvetica", style); doc.setFontSize(size); };
  const txt = (t: string | string[], x: number, y: number, size = 7.5, style: "normal" | "bold" | "italic" | "bolditalic" = "normal", opts?: any) => { font(size, style); doc.text(t, x, y, opts); };
  const wrap = (t: string, width: number, size: number) => { font(size); return doc.splitTextToSize(String(t || ""), width) as string[]; };
  doc.setDrawColor(0); doc.setLineWidth(B); doc.setTextColor(0, 0, 0);

  // ---- Header (title, IRN on page 1, seller / parties / details grid) ----
  const drawHeader = (pageInCopy: number) => {
    txt(pageInCopy === 1 ? "Tax Invoice" : `Tax Invoice(Page ${pageInCopy})`, 120, 8, 9.5, "bold", { align: "center" });
    txt(`(${copyLabel})`, 205, 8, 7.5, "italic", { align: "center" });
    let y = 11;
    if (pageInCopy === 1) {
      const irn = String(data.eInvoiceNo || "").trim();
      if (irn) txt("e-Invoice", R - 2, 8, 8.5, "bold", { align: "right" });
      txt("IRN", L, 15, 7.5); txt(`:  ${irn}`, L + 18, 15, 7.5, "bold");
      txt("Ack No.", L, 19, 7.5); txt(`:  ${data.ackNo || ""}`, L + 18, 19, 7.5, "bold");
      txt("Ack Date", L, 23, 7.5); txt(`:  ${data.ackDate ? tallyDate(data.ackDate) : ""}`, L + 18, 23, 7.5, "bold");
      y = 26;
      // e-invoice QR (Signed QR Code) on the top right, as in Tally.
      if (data.qrImage) {
        const q = 27;
        try { doc.addImage(data.qrImage, "PNG", R - q, 11, q, q, undefined, "FAST"); y = 11 + q + 1.5; } catch { /* no QR */ }
      }
    }
    const top = y;
    // Seller: logo left, text right of it
    let sy = y + 3.4;
    const sx = L + 44;
    if (logo) { try { const p = doc.getImageProperties(logo); const h = 15, w = Math.min(30, (p.width * h) / p.height); doc.addImage(logo, "PNG", L + 3 + (36 - w) / 2, y + 1.5, w, h, undefined, "FAST"); } catch { /* no logo */ } }
    txt(firmName, sx, sy, 7.5, "bold"); sy += 3.2;
    for (const line of wrap(String(firm.address || "").trim(), M - sx - 2, 7.2)) { txt(line, sx, sy, 7.2); sy += 3.2; }
    txt(`GSTIN/UIN: ${firmGstin}`, sx, sy, 7.2); sy += 3.2;
    const fs = stateLine(firmGstin, "Assam"); if (fs) { txt(fs, sx, sy, 7.2); sy += 3.2; }
    txt("E-Mail : misdesk@lngrp.in", sx, sy, 7.2); sy += 1.6;
    doc.line(L, sy, M, sy);
    // Parties
    const party = (label: string, yy: number) => {
      txt(label, L + 1, yy + 3.2, 7.5); yy += 6.6;
      txt(c.name || "", L + 1, yy, 7.5, "bold"); yy += 3.2;
      for (const line of wrap(String(c.address || "").trim(), M - L - 4, 7.2)) { txt(line, L + 1, yy, 7.2); yy += 3.2; }
      if (c.state) { txt(String(c.state), L + 1, yy, 7.2); yy += 3.2; }
      txt("GSTIN/UIN", L + 1, yy, 7.2); txt(`:  ${buyerGstin}`, L + 40, yy, 7.2); yy += 3.2;
      const st = stateLine(buyerGstin, c.state).replace(/^State Name : /, "");
      txt("State Name", L + 1, yy, 7.2); txt(`:  ${st}`, L + 40, yy, 7.2); yy += 1.4;
      return yy;
    };
    let py = party("Consignee (Ship to)", sy);
    doc.line(L, py, M, py);
    py = party("Buyer (Bill to)", py);
    const leftBottom = py;

    // Details grid (Tally order)
    const cw = (R - M) / 2;
    const cell = (x: number, yy: number, w: number, label: string, value: string, extra?: [string, string]) => {
      txt(label, x + 1, yy + 2.8, 6.8);
      const lines = value ? wrap(value, w - 2, 7.2) : [];
      lines.forEach((ln, i) => txt(ln, x + 1, yy + 5.9 + i * 3, 7.2, "bold"));
      if (extra) { txt(extra[0], x + w - 1, yy + 2.8, 6.8, "normal", { align: "right" }); txt(extra[1], x + w - 1, yy + 5.9, 7.2, "bold", { align: "right" }); }
      return 3.6 + Math.max(1, lines.length) * 3 + 0.6;
    };
    const rows: Array<[[string, string, [string, string]?], [string, string]]> = [
      [["Invoice No.", data.tallyInvNo || data.appInvoiceNo || "", ["e-Way Bill No.", data.eWayBillNo || ""]], ["Dated", tallyDate(data.invoiceDate)]],
      [["Delivery Note", ""], ["Mode/Terms of Payment", ""]],
      [["Reference No. & Date.", ""], ["Other References", data.poNumbers || ""]],
      [["Buyer's Order No.", data.poNumbers || ""], ["Dated", data.poDates || ""]],
      [["Dispatch Doc No.", data.slipNos || ""], ["Delivery Note Date", ""]],
      [["Dispatched through", "By Road"], ["Destination", data.shipTo || c.state || ""]],
      [["Bill of Lading/LR-RR No.", ""], ["Motor Vehicle No.", data.truckNos || ""]],
    ];
    let gy = top;
    for (const [a, b2] of rows) {
      const ha = Math.max(3.6 + Math.max(1, wrap(a[1], cw - 2, 7.2).length) * 3 + 0.6, 3.6 + Math.max(1, wrap(b2[1], cw - 2, 7.2).length) * 3 + 0.6);
      cell(M, gy, cw, a[0], a[1], a[2]); cell(M + cw, gy, cw, b2[0], b2[1]);
      doc.rect(M, gy, cw, ha); doc.rect(M + cw, gy, cw, ha);
      gy += ha;
    }
    const bottom = Math.max(leftBottom, gy + 10);
    txt("Terms of Delivery", M + 1, gy + 2.8, 6.8);
    doc.rect(M, gy, R - M, bottom - gy);
    doc.rect(L, top, W, bottom - top);
    doc.line(M, top, M, bottom);
    return bottom;
  };

  // ---- Items table: column lines only, body runs down to the Total row ----
  const useIgst = data.lines.some((l) => Number(l.igst) > 0);
  const uomOf = (l: InvoicePdfLine) => { const u = String(l.uom || "PCS").trim(); return /^pcs$/i.test(u) ? "Pcs" : u; };
  const widths = useIgst
    ? [7, 86, 15, 15, 22, 14, 9, 22, 20, 11, 20, 40]
    : [7, 76, 13, 13, 21, 13, 8, 21, 20, 9, 18, 9, 18, 15];
  const scale = W / widths.reduce((x, v) => x + v, 0);
  const colW = widths.map((v) => v * scale);
  const colX = colW.reduce((acc: number[], w, i) => { acc.push((acc[i] ?? L) + w); return acc; }, [L] as number[]);
  const n = colW.length;
  const AMT = 7, RATE = 5, PER = 6, DESC = 1;
  let tTaxable = 0, tCgst = 0, tSgst = 0, tIgst = 0, tQty = 0;
  const empty = () => Array(n).fill("") as any[];
  const body: any[][] = [];
  data.lines.forEach((l, i) => {
    tTaxable += l.amount; tCgst += l.cgst; tSgst += l.sgst; tIgst += l.igst; tQty += l.qty;
    const half = Number(l.gstRate || 0) / 2;
    body.push([
      String(i + 1),
      { content: `${l.itemName}${l.packing ? `\n    ${l.packing.split("\n").join("\n    ")}` : ""}`, styles: { fontStyle: "bold" } },
      l.hsn || "", l.erp || "",
      { content: `${money(l.qty)} ${uomOf(l)}`, styles: { fontStyle: "bold" } }, money(l.rate), uomOf(l),
      { content: money(l.amount), styles: { fontStyle: "bold" } }, money(l.amount),
      ...(useIgst ? [`${Number(l.gstRate || 0).toFixed(2)}%`, money(l.igst)] : [`${half.toFixed(2)}%`, money(l.cgst), `${half.toFixed(2)}%`, money(l.sgst)]),
      money(l.amount + l.cgst + l.sgst + l.igst),
    ]);
  });
  const extraRow = (label: string, rate: string, per: string, amount: string, bold = true) => {
    const row = empty();
    row[DESC] = { content: label, styles: { halign: "right", fontStyle: "bolditalic" } };
    row[RATE] = rate; row[PER] = per;
    row[AMT] = { content: amount, styles: { fontStyle: bold ? "bold" : "normal" } };
    return row;
  };
  const taxRows: any[][] = [];
  const rates = [...new Set(data.lines.map((l) => Number(l.gstRate || 0)))];
  const pct = (r: number) => (r % 1 ? r.toFixed(2) : String(r));
  if (useIgst) rates.forEach((r) => taxRows.push(extraRow(`Tax - IGST @ ${pct(r)}%`, r.toFixed(2), "%", money(data.lines.filter((l) => Number(l.gstRate) === r).reduce((x, l) => x + l.igst, 0)))));
  else rates.forEach((r) => {
    const ls = data.lines.filter((l) => Number(l.gstRate) === r);
    taxRows.push(extraRow(`Tax - CGST @ ${pct(r / 2)}%`, (r / 2).toFixed(2), "%", money(ls.reduce((x, l) => x + l.cgst, 0))));
    taxRows.push(extraRow(`Tax - SGST @ ${pct(r / 2)}%`, (r / 2).toFixed(2), "%", money(ls.reduce((x, l) => x + l.sgst, 0))));
  });
  if (data.otherCharges) taxRows.push(extraRow("Other Charges", "", "", money(data.otherCharges + data.otherChargesTax)));
  if (data.tcsAmount) taxRows.push(extraRow("TCS ON SALE 206C", "", "", money(data.tcsAmount)));
  if (data.roundOff) {
    const row = extraRow("ROUND OFF", "", "", `${data.roundOff < 0 ? "(-)" : ""}${money(Math.abs(data.roundOff))}`);
    row[DESC] = { content: "ROUND OFF", styles: { halign: "right", fontStyle: "bold" } };
    taxRows.push(row);
  }
  const subtotal = empty(); subtotal[AMT] = { content: money(tTaxable), styles: { lineWidth: { top: B }, lineColor: [0, 0, 0] } };
  body.push(empty(), subtotal, ...taxRows);

  const head = [[
    "Sl\nNo.", "Description of Goods", "HSN/SAC", "Part No.", "Quantity", "Rate", "per", "Amount", "Taxable\nValue",
    ...(useIgst ? ["IGST\nRate", "IGST\nAmount"] : ["CGST\nRate", "CGST\nAmount", "SGST\nRate", "SGST/UTGST\nAmount"]),
    "Total\nAmount",
  ]];
  const firstHeaderBottom = drawHeader(1);
  let contHeaderBottom = 0;
  const headTops = new Map<number, number>();
  const bodyTops = new Map<number, number>();
  const num = { halign: "right" as const };
  const colStyles: any = {};
  colW.forEach((w, i) => { colStyles[i] = { cellWidth: w, ...(i >= 4 && i !== PER ? num : {}) }; });
  colStyles[0] = { cellWidth: colW[0], halign: "right" };
  autoTable(doc, {
    startY: firstHeaderBottom,
    margin: { left: L, right: 297 - R, top: 0, bottom: 210 - BOTTOM + 4 },
    head, body, theme: "plain", showHead: "everyPage",
    styles: { fontSize: 7, cellPadding: { top: 0.8, bottom: 0.8, left: 1, right: 1 }, textColor: [0, 0, 0], lineWidth: 0, valign: "top" },
    headStyles: { fontStyle: "normal", halign: "center", valign: "middle", lineWidth: B, lineColor: [0, 0, 0], fontSize: 6.8 },
    columnStyles: colStyles,
    willDrawPage: (d: any) => {
      if (d.pageNumber > 1) {
        const bottom = drawHeader(doc.getNumberOfPages() - startPage + 1);
        contHeaderBottom = bottom;
        d.cursor.y = bottom;
      }
    },
    didDrawCell: (d: any) => {
      const pg = doc.getNumberOfPages();
      if (d.section === "head") headTops.set(pg, Math.min(headTops.get(pg) ?? 999, d.cell.y));
      if (d.section === "head") bodyTops.set(pg, Math.max(bodyTops.get(pg) ?? 0, d.cell.y + d.cell.height));
    },
  });
  void contHeaderBottom;
  const endPage = doc.getNumberOfPages();
  let y = (doc as any).lastAutoTable.finalY;

  // Footer block height: total row + words + HSN table + tax words + declaration + 2 lines
  const footerH = 6 + 8 + (10 + byHsnCount(data) * 3.6 + 4) + 6 + 22 + 8;
  const totalRowY = BOTTOM - footerH;
  const drawColumnLines = (pg: number, from: number, to: number) => {
    doc.setPage(pg);
    doc.setLineWidth(B);
    colX.forEach((x) => doc.line(x, from, x, to));
  };
  // Pages before the last: column lines down to the page bottom + "continued"
  for (let pg = startPage; pg < endPage; pg++) {
    const from = bodyTops.get(pg) ?? 40;
    drawColumnLines(pg, from, BOTTOM);
    doc.line(L, BOTTOM, R, BOTTOM);
    txt(`continued to page number ${pg - startPage + 2}`, R - 2, BOTTOM + 3.5, 7, "normal", { align: "right" });
    txt("SUBJECT TO GUWAHATI JURISDICTION".replace(/.*/, /unit\s*-?\s*ii\b|unit\s*-?\s*2\b/i.test(firmName) ? "SUBJECT TO GUWAHATI JURISDICTION" : ""), 148.5, BOTTOM + 8, 7.2, "normal", { align: "center" });
    txt("This is a Computer Generated Invoice", 148.5, BOTTOM + 12, 7, "normal", { align: "center" });
  }
  doc.setPage(endPage);
  let lastPage = endPage;
  if (y > totalRowY) {
    drawColumnLines(endPage, bodyTops.get(endPage) ?? 40, BOTTOM);
    doc.line(L, BOTTOM, R, BOTTOM);
    txt(`continued to page number ${endPage - startPage + 2}`, R - 2, BOTTOM + 3.5, 7, "normal", { align: "right" });
    doc.addPage();
    lastPage = doc.getNumberOfPages();
    const hb = drawHeader(lastPage - startPage + 1);
    autoTable(doc, { startY: hb, margin: { left: L, right: 297 - R }, head, body: [empty()], theme: "plain", styles: { fontSize: 1, cellPadding: 0, minCellHeight: 0.5, textColor: [0, 0, 0] }, headStyles: { fontSize: 6.8, cellPadding: 1, fontStyle: "normal", halign: "center", valign: "middle", lineWidth: B, lineColor: [0, 0, 0] }, columnStyles: colStyles });
    bodyTops.set(lastPage, (doc as any).lastAutoTable.finalY);
    y = (doc as any).lastAutoTable.finalY;
  }
  drawColumnLines(lastPage, bodyTops.get(lastPage) ?? y, totalRowY);

  // Total row
  const tr = empty();
  tr[DESC] = { content: "Total", styles: { halign: "right" } };
  tr[4] = { content: `${money(tQty)} ${data.lines[0] ? uomOf(data.lines[0]) : ""}`, styles: { halign: "right" } };
  tr[AMT] = { content: `Rs ${money(data.grandTotal)}`, styles: { fontStyle: "bold", halign: "right" } };
  tr[8] = { content: money(tTaxable), styles: { halign: "right" } };
  if (useIgst) tr[10] = { content: money(tIgst), styles: { halign: "right" } };
  else { tr[10] = { content: money(tCgst), styles: { halign: "right" } }; tr[12] = { content: money(tSgst), styles: { halign: "right" } }; }
  autoTable(doc, {
    startY: totalRowY, margin: { left: L, right: 297 - R }, body: [tr], theme: "grid",
    styles: { fontSize: 7, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: B, textColor: [0, 0, 0] },
    columnStyles: colStyles,
  });
  y = (doc as any).lastAutoTable.finalY;

  // Amount in words
  doc.rect(L, y, W, 6);
  txt("Amount Chargeable (in words)", L + 1, y + 4, 7);
  txt(inrWords(data.grandTotal), L + 36, y + 4, 7.5, "bold");
  txt("E. & O.E", R - 1, y + 4, 7, "italic", { align: "right" });
  y += 6;

  // HSN tax analysis on the right
  const byHsn = new Map<string, { taxable: number; cgst: number; sgst: number; igst: number; rate: number }>();
  data.lines.forEach((l) => { const k = `${l.hsn || "-"}|${l.gstRate}`; const r = byHsn.get(k) || { taxable: 0, cgst: 0, sgst: 0, igst: 0, rate: Number(l.gstRate || 0) }; r.taxable += l.amount; r.cgst += l.cgst; r.sgst += l.sgst; r.igst += l.igst; byHsn.set(k, r); });
  const tBody = [...byHsn.entries()].map(([k, r]) => [k.split("|")[0], money(r.taxable), ...(useIgst ? [`${r.rate.toFixed(2)}%`, money(r.igst)] : [`${(r.rate / 2).toFixed(2)}%`, money(r.cgst), `${(r.rate / 2).toFixed(2)}%`, money(r.sgst)]), money(r.cgst + r.sgst + r.igst)]);
  const totalTax = tCgst + tSgst + tIgst;
  const hsnLeft = 150;
  doc.rect(L, y, W, 0.01);
  autoTable(doc, {
    startY: y, margin: { left: hsnLeft, right: 297 - R },
    head: [["HSN/SAC", "Taxable\nValue", ...(useIgst ? ["IGST\nRate", "IGST\nAmount"] : ["CGST\nRate", "CGST\nAmount", "SGST/UTGST\nRate", "SGST/UTGST\nAmount"]), "Total\nTax Amount"]],
    body: tBody,
    foot: [[{ content: "Total:", styles: { halign: "right" as const } }, money(tTaxable), ...(useIgst ? ["", money(tIgst)] : ["", money(tCgst), "", money(tSgst)]), money(totalTax)]],
    theme: "grid", showFoot: "lastPage",
    styles: { fontSize: 6.8, cellPadding: 0.8, lineColor: [0, 0, 0], lineWidth: B, textColor: [0, 0, 0], halign: "right" },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle" },
    footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", halign: "right" },
    columnStyles: { 0: { halign: "left" } },
  });
  const hsnEnd = (doc as any).lastAutoTable.finalY;
  doc.line(L, y, L, hsnEnd); doc.line(L, hsnEnd, hsnLeft, hsnEnd);
  y = hsnEnd;

  // Tax amount in words + declaration / signatory
  const isUnit2 = /unit\s*-?\s*ii\b|unit\s*-?\s*2\b/i.test(firmName);
  const declaration = isUnit2
    ? "Interest Shall be charged @ 24% Per Annum if bill not paid in due date."
    : "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.";
  const boxH = 6 + 20;
  doc.rect(L, y, W, boxH);
  txt("Tax Amount (in words) :", L + 1, y + 4, 7);
  txt(inrWords(totalTax), L + 30, y + 4, 7.5, "bold");
  const sigTop = y + 6;
  doc.line(M + 8, sigTop, R, sigTop);
  doc.line(M + 8, sigTop, M + 8, y + boxH);
  txt(`for ${firmName}`, R - 1, sigTop + 3.5, 7.5, "bold", { align: "right" });
  txt("Authorised Signatory", R - 1, y + boxH - 1.5, 7.2, "normal", { align: "right" });
  txt("Declaration", L + 1, y + boxH - 8, 7.2);
  doc.line(L, y + boxH - 6.6, L + 30, y + boxH - 6.6);
  txt(wrap(declaration, M - L - 2, 7)[0], L + 1, y + boxH - 3.5, 7);
  const more = wrap(declaration, M - L - 2, 7).slice(1);
  if (more.length) txt(more, L + 1, y + boxH - 0.8, 7);
  y += boxH + 4;
  if (isUnit2) { txt("SUBJECT TO GUWAHATI JURISDICTION", 148.5, y, 7.2, "normal", { align: "center" }); y += 4; }
  txt("This is a Computer Generated Invoice", 148.5, y, 7, "normal", { align: "center" });
}

function byHsnCount(data: InvoicePdfData) { return new Set(data.lines.map((l) => `${l.hsn || "-"}|${l.gstRate}`)).size; }
function copyStartPage(_doc: jsPDF) { return copyStartPageNo; }

/** Renders a full HTML page (the COA print) in a hidden frame and adds it as portrait A4 page(s). */
async function addHtmlAsPortraitPages(doc: jsPDF, html: string) {
  const { default: html2canvas } = await import("html2canvas");
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;visibility:hidden";
  document.body.appendChild(frame);
  try {
    const fdoc = frame.contentDocument!;
    fdoc.open(); fdoc.write(html.replace(/<script[\s\S]*?<\/script>/gi, "")); fdoc.close();
    // html2canvas draws text low in table cells with "normal" line height; fix the line height for the picture.
    const fix = fdoc.createElement("style");
    fix.textContent = "body{padding:0 !important}.sheet{max-width:none !important;margin:0 !important;padding:4mm} .brand-address,.brand-gst{max-width:none !important;line-height:1.4 !important;white-space:nowrap !important;display:block !important} .brand-address{font-size:10.5px !important;margin-bottom:2px !important} @page{margin:0}";
    fdoc.head.appendChild(fix);
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all(Array.from(fdoc.images).map((img) => img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })));
    // The browser draws the page itself (foreignObject), so images must be inline data.
    await Promise.all(Array.from(fdoc.images).map(async (img) => {
      if (!img.src || img.src.startsWith("data:")) return;
      try {
        const blob = await (await fetch(img.src)).blob();
        const dataUrl = await new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(blob); });
        await new Promise((r) => { img.onload = img.onerror = r; img.src = dataUrl; });
      } catch { /* keep as is */ }
    }));
    await new Promise((r) => setTimeout(r, 100));
    const body = fdoc.body;
    frame.style.height = `${Math.max(1123, fdoc.documentElement.scrollHeight)}px`;
    const canvas = await html2canvas(body, { scale: 3, backgroundColor: "#ffffff", useCORS: true, foreignObjectRendering: true, windowWidth: 794, windowHeight: Math.max(1123, fdoc.documentElement.scrollHeight) });
    // One COA = one portrait page: shrink to fit instead of cutting it across pages.
    const pageW = 210, pageH = 297, margin = 8;
    let imgW = pageW - margin * 2;
    let imgH = (canvas.height * imgW) / canvas.width;
    const maxH = pageH - margin * 2;
    if (imgH > maxH) { imgW = (imgW * maxH) / imgH; imgH = maxH; }
    doc.addPage("a4", "p");
    doc.addImage(canvas.toDataURL("image/jpeg", 0.95), "JPEG", (pageW - imgW) / 2, margin, imgW, imgH, undefined, "FAST");
  } finally {
    frame.remove();
  }
}
