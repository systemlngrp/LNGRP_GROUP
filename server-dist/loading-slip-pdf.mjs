// src/lib/loadingSlipPdf.ts
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

// src/lib/utils.ts
function formatDate(value) {
  if (!value) return "-";
  if (typeof value === "string") {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    if (dateOnly) {
      const [, year, month, day] = dateOnly;
      const localDate = new Date(Number(year), Number(month) - 1, Number(day));
      if (localDate.getFullYear() === Number(year) && localDate.getMonth() === Number(month) - 1 && localDate.getDate() === Number(day)) return `${day}-${month}-${year}`;
      return "-";
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;
}

// src/lib/serial.ts
function formatDate2(dateStr) {
  return formatDate(dateStr);
}

// src/lib/loadingSlipContext.ts
function normalizeString(value) {
  return String(value || "").trim();
}
function normalizeSource(value) {
  const normalized = normalizeString(value).toUpperCase();
  if (normalized === "PHP") return "PHP";
  if (normalized === "PLATE") return "PLATE";
  if (normalized === "MATERIAL") return "MATERIAL";
  return "FG";
}
function isDirectLoadingSlip(slip) {
  return normalizeString(slip?.loadingSource).toUpperCase() === "DIRECT";
}
var firstByIdCache = /* @__PURE__ */ new WeakMap();
function findFirstById(rows, id) {
  if (!rows) return void 0;
  let index = firstByIdCache.get(rows);
  if (!index) {
    index = /* @__PURE__ */ new Map();
    for (const row of rows) if (!index.has(row.id)) index.set(row.id, row);
    firstByIdCache.set(rows, index);
  }
  return index.get(id);
}
function resolveLoadingSlipLineContext({
  slip,
  line,
  plans,
  orders,
  companies,
  resolveOrderItem
}) {
  const plan = findFirstById(plans, line.dispatchPlanId);
  const order = findFirstById(orders, plan?.orderId);
  const fallbackOrder = line.itemId ? { itemId: line.itemId, itemSource: line.itemSource || "FG" } : void 0;
  const item = resolveOrderItem(order || fallbackOrder || null);
  const company = findFirstById(companies, order?.companyId || line.companyId || slip?.companyId);
  const itemSource = normalizeSource(line.itemSource || order?.itemSource || item?.source || "FG");
  return {
    line,
    plan,
    order,
    item,
    company,
    companyId: normalizeString(line.companyId || order?.companyId || slip?.companyId),
    companyName: normalizeString(line.companyName) || normalizeString(company?.name) || normalizeString(slip?.companyName) || normalizeString(item?.companyName),
    itemId: normalizeString(line.itemId || order?.itemId || item?.id),
    itemName: normalizeString(line.itemName) || normalizeString(item?.name),
    erpCode: normalizeString(line.erpCode || order?.erpCode || item?.erp),
    masterErp: normalizeString(line.masterErp || item?.raw?.masterItemNameErpCode),
    orderNo: normalizeString(order?.orderNo) || (isDirectLoadingSlip(slip) ? "DIRECT" : "N/A"),
    itemSource,
    rate: Number.isFinite(Number(line.rate)) ? Number(line.rate) : Number.isFinite(Number(item?.rate)) ? Number(item?.rate) : Number.isFinite(Number(order?.rate)) ? Number(order?.rate) : void 0,
    gstRate: Number.isFinite(Number(line.gstRate)) ? Number(line.gstRate) : Number.isFinite(Number(item?.gstRate)) ? Number(item?.gstRate) : void 0,
    uom: normalizeString(line.uom || item?.uom) || void 0,
    isDirect: isDirectLoadingSlip(slip) || !plan
  };
}
function summarizeLoadingSlip({
  slip,
  plans,
  orders,
  companies,
  resolveOrderItem
}) {
  const itemNames = /* @__PURE__ */ new Set();
  const companyNames = /* @__PURE__ */ new Set();
  const erpCodes = /* @__PURE__ */ new Set();
  const lineContexts = (slip.lines || []).map(
    (line) => resolveLoadingSlipLineContext({ slip, line, plans, orders, companies, resolveOrderItem })
  );
  lineContexts.forEach((ctx) => {
    if (ctx.itemName) itemNames.add(ctx.itemName);
    if (ctx.companyName) companyNames.add(ctx.companyName);
    if (ctx.erpCode) erpCodes.add(ctx.erpCode);
  });
  return {
    itemNames: Array.from(itemNames),
    companyNames: Array.from(companyNames),
    erpCodes: Array.from(erpCodes),
    lineContexts
  };
}

// src/lib/orderItems.ts
function normalizeOrderItemSource(value) {
  const normalized = String(value || "").trim().toUpperCase();
  if (normalized === "PHP") return "PHP";
  if (normalized === "PLATE") return "PLATE";
  if (normalized === "MATERIAL") return "MATERIAL";
  return "FG";
}
var toFiniteNumber = (value) => {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : void 0;
};
function normalizeOrderCatalogItem(row, source) {
  const normalizedSource = normalizeOrderItemSource(source);
  const id = String(
    row?.id || row?.npdId || row?.itemId || row?.materialId || row?.erpItemCode || row?.masterItemNameErpCode || ""
  ).trim();
  if (!id) return null;
  const name = String(
    row?.name || row?.itemName || row?.masterItemNameErpCode || row?.erpItemCode || row?.erp || row?.erpCode || ""
  ).trim();
  const erp = String(
    row?.erp ?? row?.erpCode ?? row?.erpItemCode ?? row?.masterItemNameErpCode ?? ""
  ).trim();
  const companyName = String(
    row?.customerName || row?.customer || row?.companyName || row?.company || ""
  ).trim();
  return {
    id,
    source: normalizedSource,
    name: name || erp || id,
    erp,
    companyName,
    rate: toFiniteNumber(row?.rate),
    gstRate: toFiniteNumber(row?.gstRate),
    uom: String(row?.uom || "").trim() || void 0,
    boxType: String(row?.boxType || "").trim() || void 0,
    raw: row
  };
}

// src/lib/pdfLogo.ts
function getOrganizationLogoUrl(setting) {
  const fileName = String(setting?.organizationLogo || "").trim();
  if (!fileName) return "";
  const encoded = fileName.split("/").map(encodeURIComponent).join("/");
  if (typeof window === "undefined") return `/uploads/${encoded}`;
  return new URL(`/uploads/${encoded}`, window.location.origin).toString();
}
async function loadPdfLogo(setting) {
  const logoUrl = getOrganizationLogoUrl(setting);
  if (!logoUrl) return "";
  const response = await fetch(logoUrl);
  if (!response.ok) throw new Error("Failed to load logo image.");
  const blob = await response.blob();
  const sourceUrl = URL.createObjectURL(blob);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Failed to decode logo image."));
      element.src = sourceUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || image.width;
    canvas.height = image.naturalHeight || image.height;
    if (!canvas.width || !canvas.height) throw new Error("Logo image has no dimensions.");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable for logo normalization.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

// src/lib/pdfOrganizationHeader.ts
function getActiveFirmId() {
  try {
    return String(JSON.parse(window.localStorage.getItem("activeFirm") || "{}").id || "");
  } catch {
    return "";
  }
}
function getCachedFirms() {
  try {
    const rows = JSON.parse(window.localStorage.getItem("udc_firms") || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}
function resolvePdfFirm(options = {}) {
  if (options.firm?.id) return options.firm;
  const firms = options.firms?.length ? options.firms : getCachedFirms();
  const id = String(options.firmId || getActiveFirmId() || "");
  const resolvedFirm = firms.find((firm) => firm.id === id) || null;
  if (!resolvedFirm) throw new Error("Select a firm before generating this PDF.");
  return resolvedFirm;
}
function drawOrganizationHeaderBlock(doc, block, { startY = 16, drawDivider = true, dividerStartX = 14, dividerEndX = 196 } = {}) {
  let currentY = startY;
  const organizationName = String(block.name || "").trim();
  const organizationAddress = String(block.address || "").trim();
  const organizationGstDetails = String(block.gstDetails || "").trim();
  if (block.logoDataUrl) {
    try {
      const imageDataUrl = block.logoDataUrl;
      const props = doc.getImageProperties(imageDataUrl);
      const imageFormat = imageDataUrl.match(/^data:image\/([^;]+)/i)?.[1]?.toUpperCase() || "PNG";
      const targetWidth = 32;
      const targetHeight = props.height * targetWidth / props.width;
      const x = 105 - targetWidth / 2;
      doc.setFillColor(255, 255, 255);
      doc.rect(x, currentY, targetWidth, targetHeight, "F");
      doc.addImage(imageDataUrl, imageFormat === "JPG" ? "JPEG" : imageFormat, x, currentY, targetWidth, targetHeight, void 0, "FAST");
      currentY += targetHeight + 5;
    } catch (error) {
      console.warn("[PDF] Organization logo could not be drawn:", error);
    }
  }
  if (organizationName) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(organizationName, 105, currentY, { align: "center" });
    currentY += 7;
  }
  if (organizationAddress) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(organizationAddress, 160);
    doc.text(lines, 105, currentY, { align: "center" });
    currentY += lines.length * 5;
  }
  if (organizationGstDetails) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(organizationGstDetails, 160);
    doc.text(lines, 105, currentY, { align: "center" });
    currentY += lines.length * 5;
  }
  if (drawDivider) {
    currentY += 4;
    doc.setDrawColor(0);
    doc.line(dividerStartX, currentY, dividerEndX, currentY);
    currentY += 8;
  }
  return { currentY };
}
async function renderOrganizationHeader(doc, setting, {
  startY = 16,
  requireAnyContent = false,
  drawDivider = true,
  dividerStartX = 14,
  dividerEndX = 196,
  firm,
  firmId,
  firms
} = {}) {
  const resolvedFirm = resolvePdfFirm({ firm, firmId, firms });
  const organizationName = resolvedFirm.firmName?.trim() || "";
  const organizationAddress = resolvedFirm.address?.trim() || "";
  const organizationGstDetails = resolvedFirm.gstDetails?.trim() || "";
  const organizationLogoUrl = getOrganizationLogoUrl(setting);
  const hasAnyContent = Boolean(organizationLogoUrl || organizationName || organizationAddress || organizationGstDetails);
  if (requireAnyContent && !hasAnyContent) {
    return { currentY: startY, hasAnyContent: false };
  }
  let logoDataUrl = "";
  if (organizationLogoUrl) {
    try {
      logoDataUrl = await loadPdfLogo(setting);
    } catch (error) {
      console.warn("[PDF] Organization logo could not be loaded from the deployed uploads path:", organizationLogoUrl, error);
    }
  }
  const { currentY } = drawOrganizationHeaderBlock(
    doc,
    { logoDataUrl, name: organizationName, address: organizationAddress, gstDetails: organizationGstDetails },
    { startY, drawDivider, dividerStartX, dividerEndX }
  );
  return { currentY, hasAnyContent };
}

// src/lib/loadingSlipPdf.ts
var PAGE_X = 12;
var PAGE_Y = 8;
var PAGE_W = 186;
var PAGE_H = 279;
var BLACK = [0, 0, 0];
var LIGHT = [245, 245, 245];
var TABLE_MARGIN_X = PAGE_X + 1;
var META_FONT = 9;
var TABLE_FONT = 8.5;
var TITLE_FONT = 10;
var CONTENT_W = PAGE_W - (TABLE_MARGIN_X - PAGE_X) * 2;
var PACKING_COL_WIDTHS = {
  lineNo: 20,
  bundles: 41,
  packSize: 41,
  extra: 41,
  total: 41
};
var BOX_TOP_GAP = 4;
function resolveFgItem(order, npdItems) {
  if (!order || !npdItems) return void 0;
  return npdItems.map((row) => normalizeOrderCatalogItem(row, "FG")).find((row) => row && row.id === String(order.itemId || "").trim()) || void 0;
}
function tableOptions(startY, head, body, columnStyles) {
  return {
    startY,
    margin: { left: TABLE_MARGIN_X, right: TABLE_MARGIN_X },
    head,
    body,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: TABLE_FONT,
      textColor: 0,
      halign: "center",
      cellPadding: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 },
      lineColor: BLACK,
      lineWidth: 0.2,
      overflow: "linebreak",
      valign: "middle"
    },
    headStyles: {
      fillColor: LIGHT,
      textColor: 0,
      fontStyle: "bold",
      halign: "center",
      lineColor: BLACK,
      lineWidth: 0.22
    },
    bodyStyles: {
      lineColor: BLACK,
      lineWidth: 0.2
    },
    tableLineColor: BLACK,
    tableLineWidth: 0.22,
    columnStyles
  };
}
function drawCellText(doc, text, x, y, width, align) {
  const safeText = String(text || "-");
  const lines = doc.splitTextToSize(safeText, Math.max(4, width - 3));
  const tx = align === "left" ? x + 1.2 : align === "right" ? x + width - 1.2 : x + width / 2;
  doc.text(lines, tx, y, { align });
}
function getWrappedLines(doc, text, width) {
  return doc.splitTextToSize(String(text || "-"), Math.max(4, width - 3));
}
function drawTopMeta(doc, startY, meta) {
  const leftX = TABLE_MARGIN_X;
  const totalW = CONTENT_W;
  const labelW = 26;
  const valueW = totalW - labelW;
  const x1 = leftX + labelW;
  const rows = [
    { label: "Date", value: meta.date, align: "left" },
    { label: "Customer", value: meta.company, align: "left" },
    { label: "ERP Code", value: meta.erpCode, align: "left" },
    { label: "Item Name", value: meta.itemName, align: "left" },
    ...meta.itemType ? [{ label: "Item Type", value: meta.itemType, align: "left" }] : [],
    { label: "Truck No", value: meta.truckNo, align: "left" }
  ];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(META_FONT);
  doc.text(`SL No: ${meta.slipNo || "-"}`, PAGE_X + PAGE_W - 1, startY - 1, { align: "right" });
  const rowHeights = rows.map((row) => {
    const wrapped = getWrappedLines(doc, row.value, valueW);
    const lineCount = Math.max(1, Array.isArray(wrapped) ? wrapped.length : 1);
    return Math.max(7.5, 4.8 + lineCount * 3.7);
  });
  const totalH = rowHeights.reduce((sum, height) => sum + height, 0);
  doc.setLineWidth(0.22);
  doc.roundedRect(leftX, startY, totalW, totalH, 4, 4);
  doc.line(x1, startY, x1, startY + totalH);
  let runningY = startY;
  for (let rowIndex = 0; rowIndex < rowHeights.length - 1; rowIndex += 1) {
    runningY += rowHeights[rowIndex];
    doc.line(leftX, runningY, leftX + totalW, runningY);
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(META_FONT);
  let textY = startY;
  rows.forEach((row, index) => {
    const baselineY = textY + 4.9;
    drawCellText(doc, row.label, leftX, baselineY, labelW, "left");
    drawCellText(doc, row.value, x1, baselineY, valueW, row.align);
    textY += rowHeights[index];
  });
  return startY + totalH + 3;
}
function drawSectionTitle(doc, title, startY) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(TITLE_FONT);
  doc.text(title, PAGE_X + PAGE_W / 2, startY, { align: "center" });
  return startY + 0.8;
}
function drawCenteredText(doc, text, x, y, width) {
  const safeText = String(text || "").trim();
  const lines = doc.splitTextToSize(safeText || " ", Math.max(4, width - 2));
  doc.text(lines, x + width / 2, y, { align: "center" });
}
function toPackingRows(details) {
  return (Array.isArray(details) ? details : []).map((row, index) => [
    index + 1,
    Number(row.bundles || 0).toLocaleString(),
    Number(row.packSize || 0).toLocaleString(),
    Number(row.extra || 0) ? Number(row.extra || 0).toLocaleString() : "",
    Number(row.quantity || 0).toLocaleString()
  ]);
}
function renderSamplePackingTable(doc, startY, title, rows, requiredQty, extraQty) {
  const sectionTitle = requiredQty != null ? `${title} (Required Qty = ${Number(requiredQty || 0).toLocaleString()})` : title;
  const titleY = drawSectionTitle(doc, sectionTitle, startY + BOX_TOP_GAP);
  const body = toPackingRows(rows);
  const safeBody = body.length > 0 ? body : [["", "", "", "", ""]];
  const totalBundles = (rows || []).reduce((sum, row) => sum + Number(row.bundles || 0), 0);
  const totalQty = (rows || []).reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const totalExtra = Number(extraQty || 0);
  const header = ["Line No", "Total Bundles", "Pack Size", "Extra", "Total"];
  const columns = [
    PACKING_COL_WIDTHS.lineNo,
    PACKING_COL_WIDTHS.bundles,
    PACKING_COL_WIDTHS.packSize,
    PACKING_COL_WIDTHS.extra,
    PACKING_COL_WIDTHS.total
  ];
  const leftX = TABLE_MARGIN_X;
  const topY = titleY + 1;
  const rowH = 8;
  const totalW = columns.reduce((sum, width) => sum + width, 0);
  const totalRows = 1 + safeBody.length + 1;
  const totalH = rowH * totalRows;
  doc.setLineWidth(0.22);
  doc.roundedRect(leftX, topY, totalW, totalH, 4, 4);
  let runningX = leftX;
  columns.slice(0, -1).forEach((width) => {
    runningX += width;
    doc.line(runningX, topY, runningX, topY + totalH);
  });
  for (let index = 1; index < totalRows; index += 1) {
    const y = topY + rowH * index;
    doc.line(leftX, y, leftX + totalW, y);
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(TABLE_FONT);
  let cellX = leftX;
  header.forEach((label, index) => {
    drawCenteredText(doc, label, cellX, topY + 5.4, columns[index]);
    cellX += columns[index];
  });
  safeBody.forEach((row, rowIndex) => {
    let rowX = leftX;
    row.forEach((value, cellIndex) => {
      drawCenteredText(doc, String(value || ""), rowX, topY + rowH * (rowIndex + 1) + 5.4, columns[cellIndex]);
      rowX += columns[cellIndex];
    });
  });
  const totalsRow = [
    "Totals",
    totalBundles ? totalBundles.toLocaleString() : "",
    "",
    totalExtra ? totalExtra.toLocaleString() : "",
    totalQty || totalExtra ? (totalQty + totalExtra).toLocaleString() : ""
  ];
  let totalX = leftX;
  totalsRow.forEach((value, cellIndex) => {
    drawCenteredText(doc, value, totalX, topY + rowH * (safeBody.length + 1) + 5.4, columns[cellIndex]);
    totalX += columns[cellIndex];
  });
  return topY + totalH + 2;
}
function drawTotalPhpPlate(doc, startY, totalQty) {
  autoTable(doc, tableOptions(
    startY,
    [],
    [["Total of PHP and Plate", Number(totalQty || 0).toLocaleString()]],
    {
      0: { halign: "center", fontStyle: "bold", cellWidth: PACKING_COL_WIDTHS.lineNo + PACKING_COL_WIDTHS.bundles + PACKING_COL_WIDTHS.packSize + PACKING_COL_WIDTHS.extra },
      1: { halign: "center", cellWidth: PACKING_COL_WIDTHS.total, fontStyle: "bold" }
    }
  ));
  return doc.lastAutoTable.finalY + 5;
}
function drawSignatures(doc) {
  const y = PAGE_Y + PAGE_H - 14;
  const points = [
    { x: PAGE_X + 22, label: "Security" },
    { x: PAGE_X + PAGE_W / 2, label: "Dispatch Executive" },
    { x: PAGE_X + PAGE_W - 22, label: "Driver" }
  ];
  doc.setLineWidth(0.22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(4.8);
  points.forEach((point) => {
    doc.line(point.x - 18, y, point.x + 18, y);
    doc.text(point.label, point.x, y + 4, { align: "center" });
  });
}
function drawLoadingSlipBody(doc, startY, { slip, trucks, plans, orders, npdItems, companies }) {
  let currentY = startY;
  const resolveOrderItem = (order) => resolveFgItem(order, npdItems);
  const summary = summarizeLoadingSlip({ slip, plans, orders, companies, resolveOrderItem: (order) => resolveOrderItem(order) });
  const firstContext = summary.lineContexts[0];
  const companyName = summary.companyNames[0] || firstContext?.companyName || slip.companyName || "-";
  const erpCode = summary.erpCodes[0] || firstContext?.erpCode || "-";
  const firstLine = slip.lines[0] || {};
  const itemName = summary.itemNames[0] || firstContext?.itemName || firstLine.itemName || "-";
  const sources = Array.from(new Set(slip.lines.map((line) => String(line?.itemSource || "FG").toUpperCase())));
  const mainSource = sources.length === 1 ? sources[0] : "FG";
  const itemType = mainSource === "PHP" ? "PHP" : mainSource === "PLATE" ? "Plate" : mainSource === "MATERIAL" ? "Material" : "";
  const mainTitle = mainSource === "PHP" ? "PHP Loading Details" : mainSource === "PLATE" ? "Plate Loading Details" : mainSource === "MATERIAL" ? "Material Loading Details" : "Box Loading Details";
  const truckNo = String(slip.truckNo || trucks.find((row) => row.id === slip.truckId)?.truckNo || "-").trim() || "-";
  const totalQty = slip.lines.reduce((sum, line) => sum + Number(line.loadedQty || 0), 0);
  const boxExtraQty = Number(slip.extraItemsQty || 0) || 0;
  const phpRequiredQty = (slip.phpDetails || []).reduce((sum, detail) => sum + Number(detail.requiredQty || 0), 0);
  const plateRequiredQty = (slip.plateDetails || []).reduce((sum, detail) => sum + Number(detail.requiredQty || 0), 0);
  const phpExtraQty = (slip.phpDetails || []).reduce((sum, detail) => sum + Number(detail.extraItemsQty || 0), 0);
  const plateExtraQty = (slip.plateDetails || []).reduce((sum, detail) => sum + Number(detail.extraItemsQty || 0), 0);
  currentY = drawTopMeta(doc, currentY + 2, {
    slipNo: String(slip.slipNo || "-"),
    date: formatDate2(slip.date),
    truckNo,
    erpCode,
    company: companyName === "-" ? String(firstLine.companyName || "-") : companyName,
    itemName,
    itemType
  });
  currentY = renderSamplePackingTable(doc, currentY, mainTitle, slip.packingDetails, totalQty, boxExtraQty);
  const phpPacking = slip.phpDetails?.flatMap((detail) => detail.packingDetails || []) || [];
  const platePacking = slip.plateDetails?.flatMap((detail) => detail.packingDetails || []) || [];
  const keepEmpty = mainSource === "FG";
  const hasPhp = keepEmpty || phpPacking.length > 0 || phpRequiredQty > 0 || phpExtraQty > 0;
  const hasPlate = keepEmpty || platePacking.length > 0 || plateRequiredQty > 0 || plateExtraQty > 0;
  if (hasPhp) currentY = renderSamplePackingTable(doc, currentY, "PHP Loading Details", phpPacking, phpRequiredQty || void 0, phpExtraQty);
  if (hasPlate) currentY = renderSamplePackingTable(doc, currentY, "Plate Loading Details", platePacking, plateRequiredQty || void 0, plateExtraQty);
  if (hasPhp || hasPlate) {
    const totalPhpPlate = phpPacking.reduce((sum, row) => sum + Number(row.quantity || 0), 0) + platePacking.reduce((sum, row) => sum + Number(row.quantity || 0), 0) + phpExtraQty + plateExtraQty;
    currentY = drawTotalPhpPlate(doc, currentY, totalPhpPlate);
  }
  drawSignatures(doc);
}
function buildLoadingSlipPdfBuffer(data) {
  const doc = new jsPDF("p", "mm", "a4");
  const { currentY } = drawOrganizationHeaderBlock(doc, data.header, { startY: PAGE_Y + 3, drawDivider: false });
  drawLoadingSlipBody(doc, currentY, data);
  return doc.output("arraybuffer");
}
async function downloadLoadingSlipPdf({
  slip,
  setting,
  trucks,
  plans,
  orders,
  npdItems,
  companies,
  firms
}) {
  const doc = new jsPDF("p", "mm", "a4");
  const currentY = (await renderOrganizationHeader(doc, setting, {
    startY: PAGE_Y + 3,
    drawDivider: false,
    firmId: slip.firmId,
    firms
  })).currentY;
  drawLoadingSlipBody(doc, currentY, { slip, trucks, plans, orders, npdItems, companies });
  const safeSlipNo = String(slip.slipNo || "LoadingSlip").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
  doc.save(`LoadingSlip_${safeSlipNo}_${String(slip.date || "").slice(0, 10)}.pdf`);
}
export {
  buildLoadingSlipPdfBuffer,
  downloadLoadingSlipPdf
};
