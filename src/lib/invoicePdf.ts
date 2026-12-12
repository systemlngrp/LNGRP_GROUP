import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { Firm, Setting } from "../types";
import { formatDate } from "./serial";
import { resolvePdfFirm } from "./pdfOrganizationHeader";
import { loadPdfLogo } from "./pdfLogo";

export type InvoicePdfLine = {
  erp: string;
  itemName: string;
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

export async function downloadInvoicePdf(data: InvoicePdfData) {
  const doc = new jsPDF("p", "mm", "a4");
  let logo = "";
  try { logo = await cropLogoMark(await loadPdfLogo(data.setting)); } catch (error) { console.warn("[Invoice PDF] logo", error); }
  for (let copy = 0; copy < COPIES.length; copy++) {
    if (copy > 0) doc.addPage();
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
  const L = 10, R = 200, W = R - L;
  const firm = resolvePdfFirm({ firm: data.firm });
  let y = 8;
  if (logo) {
    try {
      const p = doc.getImageProperties(logo);
      const w = 26, h = (p.height * w) / p.width;
      doc.addImage(logo, "PNG", 105 - w / 2, y, w, h, undefined, "FAST");
      y += h + 7;
    } catch { /* no logo */ }
  } else y += 4;
  doc.setTextColor(0, 0, 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(firm.firmName || "", 105, y, { align: "center" });
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const addr = doc.splitTextToSize(String(firm.address || "").trim(), 170);
  if (addr.length && addr[0]) { doc.text(addr, 105, y, { align: "center" }); y += addr.length * 4.5; }
  const gst = String(firm.gstDetails || "").trim();
  if (gst) {
    doc.setFont("helvetica", "bold");
    doc.text(/gstin/i.test(gst) ? gst : `GSTIN: ${gst}`, 105, y, { align: "center" });
    y += 4.5;
  }
  y += 2;

  // Title bar
  doc.setFillColor(30, 41, 59);
  doc.rect(L, y, W, 8, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("TAX INVOICE", 105, y + 5.6, { align: "center" });
  doc.setFontSize(8);
  doc.text(copyLabel, R - 2, y + 5.4, { align: "right" });
  doc.setTextColor(0, 0, 0);
  y += 10;

  // Invoice details (two columns)
  const left: Array<[string, string]> = [
    ["Invoice No.", data.tallyInvNo || data.appInvoiceNo || "-"],
    ["Invoice Date", data.invoiceDate ? formatDate(data.invoiceDate) : "-"],
    ["E-Invoice No. (IRN)", data.eInvoiceNo || "-"],
  ];
  const right: Array<[string, string]> = [
    ["PO No.", data.poNumbers || "-"],
    ["PO Date", data.poDates || "-"],
    ["Order No.", data.orderNos || "-"],
    ["Truck No.", data.truckNos || "-"],
    ["Loading Slip", data.slipNos || "-"],
    ...(data.transporter ? [["Transporter", data.transporter] as [string, string]] : []),
  ];
  const rows: string[][] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    rows.push([left[i]?.[0] || "", left[i]?.[1] || "", right[i]?.[0] || "", right[i]?.[1] || ""]);
  }
  autoTable(doc, {
    startY: y,
    margin: { left: L, right: 210 - R },
    body: rows,
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 1.4, lineColor: [0, 0, 0], lineWidth: 0.2, textColor: [0, 0, 0], overflow: "linebreak" },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 32, fillColor: [241, 245, 249] }, 1: { cellWidth: 63 }, 2: { fontStyle: "bold", cellWidth: 26, fillColor: [241, 245, 249] }, 3: { cellWidth: 69 } },
  });
  y = (doc as any).lastAutoTable.finalY + 2;

  // Bill To / Ship To
  const c = data.customer;
  const billTo = [c.name, c.address, [c.state, c.pin].filter(Boolean).join(" - "), c.gstNo ? `GSTIN: ${c.gstNo}` : ""].filter((s) => String(s || "").trim()).join("\n");
  const shipTo = [c.name, data.shipTo || c.address || ""].filter((s) => String(s || "").trim()).join("\n");
  autoTable(doc, {
    startY: y,
    margin: { left: L, right: 210 - R },
    head: [["BILL TO", "SHIP TO"]],
    body: [[billTo || "-", shipTo || "-"]],
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 2, lineColor: [0, 0, 0], lineWidth: 0.2, textColor: [0, 0, 0] },
    headStyles: { fillColor: [226, 232, 240], textColor: [0, 0, 0], fontStyle: "bold", fontSize: 8 },
    columnStyles: { 0: { cellWidth: W / 2 }, 1: { cellWidth: W / 2 } },
  });
  y = (doc as any).lastAutoTable.finalY + 2;

  // Items
  const useIgst = data.lines.some((l) => Number(l.igst) > 0);
  const head = ["#", "Item (ERP)", "HSN", "Qty", "UOM", "Rate", "Taxable", "GST%", ...(useIgst ? ["IGST"] : ["CGST", "SGST"]), "Total"];
  let tTaxable = 0, tCgst = 0, tSgst = 0, tIgst = 0, tQty = 0;
  const body = data.lines.map((l, i) => {
    tTaxable += l.amount; tCgst += l.cgst; tSgst += l.sgst; tIgst += l.igst; tQty += l.qty;
    const total = l.amount + l.cgst + l.sgst + l.igst;
    return [
      String(i + 1),
      `${l.itemName}${l.erp ? `\n(${l.erp})` : ""}`,
      l.hsn || "-",
      Number(l.qty || 0).toLocaleString("en-IN"),
      l.uom || "PCS",
      money(l.rate),
      money(l.amount),
      `${Number(l.gstRate || 0)}%`,
      ...(useIgst ? [money(l.igst)] : [money(l.cgst), money(l.sgst)]),
      money(total),
    ];
  });
  const foot = ["", "TOTAL", "", tQty.toLocaleString("en-IN"), "", "", money(tTaxable), "", ...(useIgst ? [money(tIgst)] : [money(tCgst), money(tSgst)]), money(tTaxable + tCgst + tSgst + tIgst)];
  const num = { halign: "right" as const };
  autoTable(doc, {
    startY: y,
    margin: { left: L, right: 210 - R },
    head: [head],
    body,
    foot: [foot],
    theme: "grid",
    showFoot: "lastPage",
    styles: { fontSize: 7.5, cellPadding: 1.4, lineColor: [0, 0, 0], lineWidth: 0.2, textColor: [0, 0, 0], valign: "middle" },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: "bold", halign: "center" },
    footStyles: { fillColor: [226, 232, 240], textColor: [0, 0, 0], fontStyle: "bold" },
    columnStyles: useIgst
      ? { 0: { cellWidth: 7, halign: "center" }, 1: { cellWidth: 58 }, 2: { cellWidth: 15 }, 3: { cellWidth: 14, ...num }, 4: { cellWidth: 11 }, 5: { cellWidth: 14, ...num }, 6: { cellWidth: 20, ...num }, 7: { cellWidth: 11, ...num }, 8: { cellWidth: 18, ...num }, 9: { cellWidth: 22, ...num } }
      : { 0: { cellWidth: 7, halign: "center" }, 1: { cellWidth: 50 }, 2: { cellWidth: 14 }, 3: { cellWidth: 13, ...num }, 4: { cellWidth: 10 }, 5: { cellWidth: 13, ...num }, 6: { cellWidth: 19, ...num }, 7: { cellWidth: 10, ...num }, 8: { cellWidth: 16, ...num }, 9: { cellWidth: 16, ...num }, 10: { cellWidth: 22, ...num } },
  });
  y = (doc as any).lastAutoTable.finalY + 2;

  // Totals (right) + amount in words (left)
  const totals: Array<[string, string]> = [["Taxable Value", money(tTaxable)]];
  if (useIgst) totals.push(["IGST", money(tIgst)]);
  else { totals.push(["CGST", money(tCgst)]); totals.push(["SGST", money(tSgst)]); }
  if (data.otherCharges) totals.push(["Other Charges", money(data.otherCharges + data.otherChargesTax)]);
  if (data.tcsAmount) totals.push(["TCS", money(data.tcsAmount)]);
  if (data.roundOff) totals.push(["Round Off", money(data.roundOff)]);
  totals.push(["GRAND TOTAL", money(data.grandTotal)]);

  if (y + 45 > 285) { doc.addPage(); y = 12; }
  const boxTop = y;
  autoTable(doc, {
    startY: y,
    margin: { left: 130, right: 210 - R },
    body: totals,
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.2, textColor: [0, 0, 0] },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 32 }, 1: { halign: "right", cellWidth: 38 } },
    didParseCell: (h) => { if (h.row.index === totals.length - 1) { h.cell.styles.fillColor = [30, 41, 59]; h.cell.styles.textColor = [255, 255, 255]; h.cell.styles.fontSize = 10; h.cell.styles.fontStyle = "bold"; } },
  });
  const totalsEnd = (doc as any).lastAutoTable.finalY;
  doc.setDrawColor(0);
  doc.rect(L, boxTop, 118, totalsEnd - boxTop);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("Amount in words:", L + 2, boxTop + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(doc.splitTextToSize(amountInWords(data.grandTotal), 112), L + 2, boxTop + 10);
  y = totalsEnd + 3;

  // Bank details + signature
  const f = data.firm as Firm & { bankName?: string; bankAccountNo?: string; bankIfsc?: string; bankBranch?: string; bankAccountHolder?: string };
  const bank = [
    f.bankAccountHolder ? `A/c Name: ${f.bankAccountHolder}` : "",
    f.bankName ? `Bank: ${f.bankName}` : "",
    f.bankAccountNo ? `A/c No.: ${f.bankAccountNo}` : "",
    f.bankIfsc ? `IFSC: ${f.bankIfsc}` : "",
    f.bankBranch ? `Branch: ${f.bankBranch}` : "",
  ].filter(Boolean);
  if (y + 32 > 285) { doc.addPage(); y = 12; }
  const h = 30;
  doc.rect(L, y, 118, h);
  doc.rect(130, y, 70, h);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("Bank Details", L + 2, y + 5);
  doc.setFont("helvetica", "normal");
  doc.text(bank.length ? bank : ["-"], L + 2, y + 10);
  doc.setFont("helvetica", "bold");
  doc.text(doc.splitTextToSize(`For ${data.firm.firmName || ""}`, 66), 165, y + 5, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.text("Authorised Signatory", 165, y + h - 3, { align: "center" });
  y += h + 4;
  doc.setFontSize(7);
  doc.setTextColor(90, 90, 90);
  doc.text("This is a computer generated invoice.", 105, Math.min(y, 290), { align: "center" });
  doc.setTextColor(0, 0, 0);
}
