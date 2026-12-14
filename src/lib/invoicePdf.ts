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
  for (let copy = 0; copy < COPIES.length; copy++) {
    if (copy > 0) doc.addPage();
    copyStartPageNo = doc.getNumberOfPages();
    drawInvoiceCopy(doc, data, COPIES[copy], logo);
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

function drawInvoiceCopy(doc: jsPDF, data: InvoicePdfData, copyLabel: string, logo: string) {
  // Owner, 14-Dec-2026: same layout as the Tally e-invoice print (LNCB2 / LNKI samples).
  const L = 8, R = 289, W = R - L, M = 148.5, CX = 148.5, K = W / 194, BOTTOM = 206;
  const firm = resolvePdfFirm({ firm: data.firm });
  const firmName = String(data.firm.firmName || firm.firmName || "");
  const firmGstin = gstinOf(String(data.firm.gstDetails || firm.gstDetails || ""));
  const B = 0.25;
  doc.setDrawColor(0); doc.setLineWidth(B); doc.setTextColor(0, 0, 0);
  const txt = (t: string | string[], x: number, y: number, size = 8, bold = false, opts?: any) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); doc.text(t, x, y, opts); };

  // Title
  txt(`Tax Invoice`, CX, 9, 11, true, { align: "center" });
  txt(`(${copyLabel})`, R, 9, 7.5, false, { align: "right" });
  let y = 11;

  // Seller (left) + IRN block (right)
  const top = y;
  let ly = y + 4;
  let lx = L + 2;
  if (logo) {
    try { const p = doc.getImageProperties(logo); const w = 14, h = (p.height * w) / p.width; doc.addImage(logo, "PNG", L + 2, y + 2, w, h, undefined, "FAST"); lx = L + 18; } catch { /* no logo */ }
  }
  txt(firmName, lx, ly, 9.5, true); ly += 4;
  const addr = doc.splitTextToSize(String(firm.address || "").trim(), M - lx - 2) as string[];
  if (addr[0]) { txt(addr, lx, ly, 7.5); ly += addr.length * 3.4; }
  txt(`GSTIN/UIN: ${firmGstin || "-"}`, lx, ly, 7.5); ly += 3.4;
  const sl = stateLine(firmGstin, "Assam"); if (sl) { txt(sl, lx, ly, 7.5); ly += 3.4; }
  txt("E-Mail : misdesk@lngrp.in", lx, ly, 7.5); ly += 2;
  // IRN block
  let ry = y + 4;
  const irn = String(data.eInvoiceNo || "").trim();
  txt("IRN", M + 2, ry, 7.5, true);
  doc.setFontSize(6.8);
  const irnLines = doc.splitTextToSize(`: ${irn || "-"}`, R - M - 20) as string[];
  txt(irnLines, M + 16, ry, 6.8); ry += 3 * irnLines.length + 1;
  txt("Ack No.", M + 2, ry, 7.5, true); txt(`: ${data.ackNo || "-"}`, M + 16, ry, 7.5); ry += 4;
  txt("Ack Date", M + 2, ry, 7.5, true); txt(`: ${data.ackDate ? tallyDate(data.ackDate) : "-"}`, M + 16, ry, 7.5); ry += 4;
  if (irn) { txt("e-Invoice", R - 2, ry, 8, true, { align: "right" }); ry += 2; }
  y = Math.max(ly, ry) + 1;
  doc.rect(L, top, W, y - top);
  doc.line(M, top, M, y);

  // Consignee + Buyer (left) | details grid (right)
  const c = data.customer;
  const partyBlock = (label: string, name: string, addressText: string) => {
    const g = gstinOf(String(c.gstNo || ""));
    return { label, lines: [name, ...(doc.splitTextToSize([addressText, [c.state, c.pin].filter(Boolean).join(" - ")].filter((v) => String(v || "").trim()).join(", "), M - L - 4) as string[]), g ? `GSTIN/UIN : ${g}` : "", stateLine(g, c.state)].filter(Boolean) };
  };
  const blocks = [partyBlock("Consignee (Ship to)", c.name, data.shipTo && data.shipTo !== c.address ? `${c.address || ""}`.trim() || data.shipTo : String(c.address || "")), partyBlock("Buyer (Bill to)", c.name, String(c.address || ""))];
  const gridTop = y;
  let by = y + 3.5;
  blocks.forEach((b, i) => {
    if (i) { doc.line(L, by - 2.5, M, by - 2.5); by += 1; }
    txt(b.label, L + 2, by, 7); by += 3.6;
    b.lines.forEach((line, k) => { txt(line, L + 2, by, k === 0 ? 8 : 7.5, k === 0); by += 3.5; });
    by += 1.5;
  });
  const cells: Array<[string, string]> = [
    ["Invoice No.", data.tallyInvNo || data.appInvoiceNo || ""], ["Dated", tallyDate(data.invoiceDate)],
    ["e-Way Bill No.", data.eWayBillNo || ""], ["Mode/Terms of Payment", ""],
    ["Delivery Note", ""], ["Reference No. & Date.", ""],
    ["Buyer's Order No.", data.poNumbers || ""], ["Dated", data.poDates || ""],
    ["Dispatch Doc No.", data.slipNos || ""], ["Delivery Note Date", ""],
    ["Dispatched through", "By Road"], ["Destination", data.shipTo || c.state || ""],
    ["Bill of Lading/LR-RR No.", ""], ["Motor Vehicle No.", data.truckNos || ""],
    ["Other References", data.poNumbers || ""], ["Terms of Delivery", ""],
  ];
  const cw = (R - M) / 2;
  let gy = gridTop;
  for (let i = 0; i < cells.length; i += 2) {
    const rowCells = [cells[i], cells[i + 1]];
    const wrapped = rowCells.map(([, v]) => doc.setFontSize(7.5) && (doc.splitTextToSize(String(v || ""), cw - 3) as string[]));
    const h = 3.6 + Math.max(1, ...wrapped.map((w) => w.length)) * 3.3 + 0.8;
    rowCells.forEach(([label], k) => {
      const x = M + k * cw;
      doc.rect(x, gy, cw, h);
      txt(label, x + 1.5, gy + 3, 6.8);
      txt(wrapped[k], x + 1.5, gy + 6.4, 7.5, true);
    });
    gy += h;
  }
  y = Math.max(by, gy);
  doc.rect(L, gridTop, M - L, y - gridTop);
  if (gy < y) doc.rect(M, gy, R - M, y - gy);

  // Items
  const useIgst = data.lines.some((l) => Number(l.igst) > 0);
  let tTaxable = 0, tCgst = 0, tSgst = 0, tIgst = 0, tQty = 0;
  const uomOf = (l: InvoicePdfLine) => { const u = String(l.uom || "PCS").trim(); return /^pcs$/i.test(u) ? "Pcs" : u; };
  const body: any[] = [];
  data.lines.forEach((l, i) => {
    tTaxable += l.amount; tCgst += l.cgst; tSgst += l.sgst; tIgst += l.igst; tQty += l.qty;
    const half = Number(l.gstRate || 0) / 2;
    body.push([
      String(i + 1),
      { content: `${l.itemName}${l.packing ? `\n${l.packing}` : ""}`, styles: { fontStyle: "bold" } },
      l.hsn || "", l.erp || "",
      `${money(l.qty)} ${uomOf(l)}`, money(l.rate), uomOf(l), money(l.amount), money(l.amount),
      ...(useIgst ? [`${Number(l.gstRate || 0).toFixed(2)}%`, money(l.igst)] : [`${half.toFixed(2)}%`, money(l.cgst), `${half.toFixed(2)}%`, money(l.sgst)]),
      money(l.amount + l.cgst + l.sgst + l.igst),
    ]);
  });
  const colsN = useIgst ? 12 : 14;
  const span = (label: string, amount: string) => [{ content: label, colSpan: 7, styles: { halign: "right", fontStyle: "bold" } }, { content: amount, styles: { halign: "right" } }, ...Array(colsN - 8).fill("")];
  const rates = [...new Set(data.lines.map((l) => Number(l.gstRate || 0)))];
  const rateText = (r: number) => `${(r % 1 ? r.toFixed(2) : String(r))}%`;
  if (useIgst) body.push(span(`Tax - IGST @ ${rates.map(rateText).join(", ")}`, money(tIgst)));
  else {
    const half = rates.map((r) => rateText(r / 2)).join(", ");
    body.push(span(`Tax - CGST @ ${half}`, money(tCgst)));
    body.push(span(`Tax - SGST @ ${half}`, money(tSgst)));
  }
  if (data.otherCharges) body.push(span("Other Charges", money(data.otherCharges + data.otherChargesTax)));
  if (data.tcsAmount) body.push(span("TCS ON SALE 206C", money(data.tcsAmount)));
  if (data.roundOff) body.push(span(`Less : ROUND OFF`, `${data.roundOff < 0 ? "(-)" : ""}${money(Math.abs(data.roundOff))}`));
  const head = [[
    { content: "Sl\nNo.", rowSpan: 2 }, { content: "Description of Goods", rowSpan: 2 }, { content: "HSN/SAC", rowSpan: 2 }, { content: "Part No.", rowSpan: 2 },
    { content: "Quantity", rowSpan: 2 }, { content: "Rate", rowSpan: 2 }, { content: "per", rowSpan: 2 }, { content: "Amount", rowSpan: 2 }, { content: "Taxable\nValue", rowSpan: 2 },
    ...(useIgst ? [{ content: "IGST", colSpan: 2 }] : [{ content: "CGST", colSpan: 2 }, { content: "SGST/UTGST", colSpan: 2 }]),
    { content: "Total\nAmount", rowSpan: 2 },
  ], useIgst ? ["Rate", "Amount"] : ["Rate", "Amount", "Rate", "Amount"]];
  const foot: any[] = [[
    "", { content: "Total", styles: { halign: "right" } }, "", "", `${money(tQty)} ${data.lines[0] ? uomOf(data.lines[0]) : ""}`, "", "", { content: `Rs ${money(data.grandTotal)}`, styles: { halign: "right" } }, money(tTaxable),
    ...(useIgst ? ["", money(tIgst)] : ["", money(tCgst), "", money(tSgst)]), "",
  ]];
  const num = { halign: "right" as const };
  autoTable(doc, {
      startY: y, margin: { left: L, right: 297 - R, top: 12, bottom: 14 }, head, body, foot, theme: "grid", showFoot: "lastPage", showHead: "everyPage",
    styles: { fontSize: 6.8, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: B, textColor: [0, 0, 0], valign: "top" },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle" },
    footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", ...num },
    columnStyles: useIgst
      ? { 0: { cellWidth: 6 * K, halign: "center" }, 1: { cellWidth: 46 * K }, 2: { cellWidth: 14 * K }, 3: { cellWidth: 14 * K }, 4: { cellWidth: 17 * K, ...num }, 5: { cellWidth: 11 * K, ...num }, 6: { cellWidth: 7 * K }, 7: { cellWidth: 17 * K, ...num }, 8: { cellWidth: 17 * K, ...num }, 9: { cellWidth: 10 * K, ...num }, 10: { cellWidth: 15 * K, ...num }, 11: { cellWidth: 20 * K, ...num } }
      : { 0: { cellWidth: 6 * K, halign: "center" }, 1: { cellWidth: 40 * K }, 2: { cellWidth: 13 * K }, 3: { cellWidth: 13 * K }, 4: { cellWidth: 16 * K, ...num }, 5: { cellWidth: 10 * K, ...num }, 6: { cellWidth: 7 * K }, 7: { cellWidth: 16 * K, ...num }, 8: { cellWidth: 16 * K, ...num }, 9: { cellWidth: 9 * K, ...num }, 10: { cellWidth: 12 * K, ...num }, 11: { cellWidth: 9 * K, ...num }, 12: { cellWidth: 12 * K, ...num }, 13: { cellWidth: 15 * K, ...num } },
  });
  y = (doc as any).lastAutoTable.finalY;

  // Amount in words
  const ensure = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 12; } };
  ensure(10);
  doc.rect(L, y, W, 9);
  txt("Amount Chargeable (in words)", L + 2, y + 3.4, 7);
  txt("E. & O.E", R - 2, y + 3.4, 7, false, { align: "right" });
  txt(inrWords(data.grandTotal), L + 2, y + 7.3, 8.5, true);
  y += 9;

  // HSN tax analysis
  const byHsn = new Map<string, { taxable: number; cgst: number; sgst: number; igst: number; rate: number }>();
  data.lines.forEach((l) => { const k = `${l.hsn || "-"}|${l.gstRate}`; const r = byHsn.get(k) || { taxable: 0, cgst: 0, sgst: 0, igst: 0, rate: Number(l.gstRate || 0) }; r.taxable += l.amount; r.cgst += l.cgst; r.sgst += l.sgst; r.igst += l.igst; byHsn.set(k, r); });
  const tBody = [...byHsn.entries()].map(([k, r]) => [k.split("|")[0], money(r.taxable), ...(useIgst ? [`${r.rate.toFixed(2)}%`, money(r.igst)] : [`${(r.rate / 2).toFixed(2)}%`, money(r.cgst), `${(r.rate / 2).toFixed(2)}%`, money(r.sgst)]), money(r.cgst + r.sgst + r.igst)]);
  const totalTax = tCgst + tSgst + tIgst;
  autoTable(doc, {
    startY: y, margin: { left: L, right: 297 - R, top: 12, bottom: 14 },
    head: [[{ content: "HSN/SAC", rowSpan: 2 }, { content: "Taxable\nValue", rowSpan: 2 }, ...(useIgst ? [{ content: "IGST", colSpan: 2 }] : [{ content: "CGST", colSpan: 2 }, { content: "SGST/UTGST", colSpan: 2 }]), { content: "Total\nTax Amount", rowSpan: 2 }], useIgst ? ["Rate", "Amount"] : ["Rate", "Amount", "Rate", "Amount"]],
    body: tBody,
    foot: [[{ content: "Total:", styles: { halign: "right" as const } }, money(tTaxable), ...(useIgst ? ["", money(tIgst)] : ["", money(tCgst), "", money(tSgst)]), money(totalTax)]],
    theme: "grid", showFoot: "lastPage",
    styles: { fontSize: 7, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: B, textColor: [0, 0, 0], halign: "right" },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle" },
    footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", halign: "right" },
    columnStyles: { 0: { halign: "left" } },
  });
  y = (doc as any).lastAutoTable.finalY;
  ensure(24);
  txt(`Tax Amount (in words) : `, L + 2, y + 4, 7.5);
  txt(inrWords(totalTax), L + 33, y + 4, 7.5, true);
  y += 5.5;

  // Declaration + signatory
  const isUnit2 = /unit\s*-?\s*ii\b|unit\s*-?\s*2\b/i.test(firmName);
  const declaration = isUnit2
    ? "Interest Shall be charged @ 24% Per Annum if bill not paid in due date."
    : "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.";
  const h = 13;
  doc.rect(L, y, W, h);
  doc.line(M, y, M, y + h);
  txt("Declaration", L + 2, y + 4, 7.5, true);
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.2);
  doc.text(doc.splitTextToSize(declaration, M - L - 4) as string[], L + 2, y + 8);
  txt(`for ${firmName}`, R - 2, y + 4, 7.5, true, { align: "right" });
  txt("Authorised Signatory", R - 2, y + h - 2.5, 7.5, false, { align: "right" });
  y += h + 3;
  if (isUnit2) { txt("SUBJECT TO GUWAHATI JURISDICTION", CX, y, 7.5, true, { align: "center" }); y += 3.5; }
  txt("This is a Computer Generated Invoice", CX, y, 7, false, { align: "center" });

  // "continued to page number N" on pages of this copy except its last
  const pages = doc.getNumberOfPages();
  for (let pg = copyStartPage(doc); pg < pages; pg++) {
    doc.setPage(pg);
    txt(`continued to page number ${pg - copyStartPage(doc) + 2}`, R, 205, 7, false, { align: "right" });
    if (pg > copyStartPage(doc)) {/* header handled by autoTable repeat */}
  }
  doc.setPage(pages);
}

let copyStartPageNo = 1;
function copyStartPage(_doc: jsPDF) { return copyStartPageNo; }
