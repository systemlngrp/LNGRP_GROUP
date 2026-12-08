export type WhatsappComplaintRecord = {
  id?: unknown;
  dateOfComplaint?: unknown;
  lotNo?: unknown;
  partyName?: unknown;
  itemName?: unknown;
  erpCode?: unknown;
  natureOfComplaint?: unknown;
  quantity?: unknown;
  areaOfIssue?: unknown;
  issueDetails?: unknown;
  photo1?: unknown;
  photo2?: unknown;
};

export type WhatsappBoardlineRecord = {
  jobNo?: unknown;
  partyName?: unknown;
  itemName?: unknown;
  erp?: unknown;
  samplingPlanQty?: unknown;
  samplingCheckNo?: unknown;
  checkNo?: unknown;
  standard?: unknown;
  flapHeightFlapOperatorSide?: unknown;
  flapHeightFlapDriveSide?: unknown;
  cuttingSizeRequired?: unknown;
  cuttingSizeMm?: unknown;
  boardGsm?: unknown;
  typeOfFlute?: unknown;
  boardThickness?: unknown;
  moisture?: unknown;
  sheetWeightGrams?: unknown;
  boardlineRemarks?: unknown;
  qcPerson?: unknown;
  printingArtwork?: unknown;
};

export type WhatsappPrintingRecord = {
  jobNo?: unknown;
  partyName?: unknown;
  itemName?: unknown;
  erp?: unknown;
  samplingPlanQty?: unknown;
  samplingCheckNo?: unknown;
  checkNo?: unknown;
  standardBoxSize?: unknown;
  boxSizeAchieved?: unknown;
  csStandard?: unknown;
  bsStandard?: unknown;
  bsAchieved?: unknown;
  boardThicknessBefore?: unknown;
  boardThickness?: unknown;
  boxWeightGrams?: unknown;
  printingColor1Standard?: unknown;
  colour1Actual?: unknown;
  standardArtwork?: unknown;
  qcPerson?: unknown;
  operatorName?: unknown;
};

export type WhatsappSenderConfig = {
  loginId: string;
  pass: string;
  groupId: string;
  message: string;
};

export type WhatsappSendStage = "text" | "photo1" | "photo2";

export type WhatsappLoadingSlipRecord = {
  slipNo?: unknown;
  date?: unknown;
  customer?: unknown;
  companyName?: unknown;
  itemName?: unknown;
  erpCode?: unknown;
  truckNo?: unknown;
  totalQty?: unknown;
  loadingSource?: unknown;
  whatsappPdfUrl?: unknown;
};

export type WhatsappMrrRecord = {
  transactionNo?: unknown;
  date?: unknown;
  supplier?: unknown;
  invoiceNo?: unknown;
  invDate?: unknown;
  mrrType?: unknown;
  totalQty?: unknown;
  totalAmount?: unknown;
  reelCount?: unknown;
  whatsappPdfUrls?: unknown;
};

export type WhatsappReelReturnRecord = {
  returnNo?: unknown;
  date?: unknown;
  jobNo?: unknown;
  totalReels?: unknown;
  totalWeightKg?: unknown;
  remarks?: unknown;
  whatsappPdfUrl?: unknown;
};

export type WhatsappSendResult = {
  status: "Sent" | "Failed" | "Not Configured";
  error?: string;
  httpStatus?: number;
  failedStage?: WhatsappSendStage;
  sentAt?: string;
};

export const WHATSAPP_COMPLAINT_MENU = "/quality/complaints/form";
export const WHATSAPP_BOARDLINE_MENU = "/quality/boardline-qc/form";
export const WHATSAPP_PRINTING_MENU = "/quality/printing-qc/form";
export const WHATSAPP_LOADING_MENU = "/loading/master";
export const WHATSAPP_MRR_MENU = "/material-in/master";
export const WHATSAPP_REEL_RETURN_MENU = "/material-movement/reel-return";
export const WHATSAPP_GATE_ENTRY_MENU = "/gate-entry/master";
export const WHATSAPP_NEW_ORDER_MENU = "/orders/form";
/** New Order message (owner, 7-Dec-2026): sent once when a new order is saved in the Order Form. */
export const DEFAULT_NEW_ORDER_MESSAGE = `🧾 *NEW ORDER*

*Order No.:* {{orderNo}}
*Date:* {{orderDate}}
*Firm:* {{firm}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP:* {{erpCode}}
*PO No.:* {{poNumber}}
*Qty:* {{qty}}   *Rate:* ₹{{rate}}   *Value:* ₹{{value}}
*Order By:* {{orderBy}}
*Schedules:*
{{scheduleLines}}`;
/** Unlinked Schedule message (owner, 8-Dec-2026): sent to the New Order group when a
 * schedule is entered without an order. Empty label lines are left out. */
export const WHATSAPP_UNLINKED_SCHEDULE_MENU = "/orders/new-schedule";
export const DEFAULT_UNLINKED_SCHEDULE_MESSAGE = `📅 *UNLINKED SCHEDULE*
_Order not linked yet_

*No.:* {{uschNo}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP:* {{erpCode}}
*Schedule Date:* {{scheduleDate}}
*Qty:* {{qty}}
*PO No.:* {{poNumber}}
*Remarks:* {{remarks}}
*Entered By:* {{enteredBy}}`;
export const MESSAGE_AUTO_SENDER_URL = "https://app.messageautosender.com/api/v1/message/create";
export const DEFAULT_LOADING_SLIP_MESSAGE = `🚚 *LOADING SLIP*

*Slip No.:* {{slipNo}}
*Date:* {{date}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP Code:* {{erpCode}}
*Truck No.:* {{truckNo}}
*Total Quantity:* {{totalQty}}
*Loading Source:* {{loadingSource}}

📄 Loading Slip PDF attached.`;
export const DEFAULT_MRR_MESSAGE = `📦 *MATERIAL RECEIPT REPORT (MRR)*

*MRR No.:* {{transactionNo}}
*MRR Date:* {{date}}
*Supplier:* {{supplier}}
*Invoice No.:* {{invoiceNo}}
*Invoice Date:* {{invDate}}
*MRR Type:* {{mrrType}}
*Total Quantity:* {{totalQty}}
*Total Amount:* {{totalAmount}}
*Reel Count:* {{reelCount}}

📄 MRR PDF attached.
📄 QC Reel Labels A4 and A3 attached for Reel MRR.`;
export const DEFAULT_GATE_ENTRY_MESSAGE = `🚛 *GATE ENTRY*

*Gate Entry No.:* {{gateEntryNo}}
*Date:* {{date}}
*Timestamp:* {{timestamp}}
*Firm:* {{firmName}}
*Purpose:* {{purpose}}
*Supplier:* {{supplier}}
*Invoice No.:* {{invoiceNo}}
*Invoice Value:* ₹{{invoiceValue}}
*Truck No.:* {{truckNo}}
*Gate Pass No.:* {{sourceGatePassNo}}
*Photos:* {{photoCount}}

📷 Gate Entry photos attached.`;

export function resolveWhatsappGateEntryTemplate(template: string, values: Record<string, unknown>) {
  const map: Record<string, string> = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, text(value) || "-"]));
  return text(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => map[key] ?? "");
}

/** Message with the Gate Entry PDF and photos (one message, several files). */
export function sendWhatsappGateEntryMessage(
  config: WhatsappSenderConfig,
  message: string,
  fileUrls: string[],
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  const urls = fileUrls.map(text).filter(Boolean);
  return sendWhatsappPayload(config, { recipientIds: [text(config.groupId)], message: [message], ...(urls.length ? { filePathUrl: urls } : {}) }, { timeoutMs: 30_000, ...options });
}

export const DEFAULT_REEL_RETURN_MESSAGE = `🔁 *REEL RETURN*

*Return No.:* {{returnNo}}
*Date:* {{date}}
*Job No.:* {{jobNo}}
*Total Reels:* {{totalReels}}
*Total Weight:* {{totalWeightKg}} KG
*Remarks:* {{remarks}}

📄 Reel Return PDF attached.`;
export const DEFAULT_QC_COMPLAINT_MESSAGE = `🚨 *QC Complaint Alert*

*Complaint No.:* {{complaintNo}}
*Complaint Date:* {{dateOfComplaint}}
*Job / Lot No.:* {{lotNo}}
*Party:* {{partyName}}
*Item:* {{itemName}}
*ERP Code:* {{erpCode}}
*Nature:* {{natureOfComplaint}}
*Quantity:* {{quantity}}
*Area:* {{areaOfIssue}}
*Issue Details:* {{issueDetails}}
*Photos:* Attached separately.

Please review this complaint and take the necessary action.`;
export const DEFAULT_BOARDLINE_QC_MESSAGE = `📋 *BOARDLINE QC CHECK*

*Job No.:* {{jobNo}}
*Party Name:* {{partyName}}
*Item Name:* {{itemName}}
*ERP Code:* {{erp}}

*Sampling Plan Qty.:* {{samplingPlanQty}}
*Check No.:* {{samplingCheckNo}}

*Size Details*
*Standard (Flap - Height - Flap):* {{standard}}
*Actual - Operator Side:* {{flapHeightFlapOperatorSide}}
*Actual - Drive Side:* {{flapHeightFlapDriveSide}}

*Cutting Size Required:* {{cuttingSizeRequired}}
*Cutting Size Achieved:* {{cuttingSizeMm}}

*Board Details*
*B.GSM:* {{boardGsm}}
*Type of Flute:* {{typeOfFlute}}
*Board Thickness:* {{boardThickness}}
*Moisture:* {{moisture}}
*Sheet Weight:* {{sheetWeightGrams}}

*BOARDLINE REMARKS*
{{boardlineRemarks}}

*QC Person:* {{qcPerson}}

*PRINTING ARTWORK*
{{printingArtwork}}`;
export const DEFAULT_PRINTING_QC_MESSAGE = `🖨️ *PRINTING QC CHECK*

*Job No.:* {{jobNo}}
*Party Name:* {{partyName}}
*Item Name:* {{itemName}}
*ERP:* {{erp}}

*Sampling Plan Qty.:* {{samplingPlanQty}}
*Check No.:* {{samplingCheckNo}}

*Box Size Details*
*Standard Box Size (L x W x H):* {{standardBoxSize}}
*Box Size Achieved (L x W x H):* {{boxSizeAchieved}}

*CS / BS Details*
*CS (Standard):* {{csStandard}}
*BS (Standard):* {{bsStandard}}
*BS Achieved:* {{bsAchieved}}

*Board Details*
*Board Thickness (Before):* {{boardThicknessBefore}}
*Board Thickness:* {{boardThickness}}
*Box Weight (Grams):* {{boxWeightGrams}}

*Printing Colour Details*
*Printing Colour 1 (Standard):* {{printingColor1Standard}}
*Colour 1 (Actual):* {{colour1Actual}}

*STANDARD ARTWORK*
{{standardArtwork}}

*QC Person:* {{qcPerson}}
*Operator Name:* {{operatorName}}`;

const text = (value: unknown) => String(value ?? "").trim();

export function resolveWhatsappTemplate(template: string, complaint: WhatsappComplaintRecord, appPublicUrl: string) {
  const values: Record<string, string> = {
    complaintNo: text(complaint.id),
    dateOfComplaint: text(complaint.dateOfComplaint),
    lotNo: text(complaint.lotNo),
    partyName: text(complaint.partyName),
    itemName: text(complaint.itemName),
    erpCode: text(complaint.erpCode),
    natureOfComplaint: text(complaint.natureOfComplaint),
    quantity: text(complaint.quantity),
    areaOfIssue: text(complaint.areaOfIssue),
    issueDetails: text(complaint.issueDetails),
    photo1: "",
    photo2: "",
  };
  return text(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => values[key] ?? "");
}

// Sampling Plan Qty is a count of boxes: show "2", never "2.00".
export function formatSamplingPlanQty(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? String(Math.round(numeric)) : raw;
}

// Artwork may be a full link (Google Drive etc.) or an uploaded file name;
// file names become a link to the app's /uploads so the group can open it.
export function formatArtworkLink(value: unknown, appPublicUrl = process.env.APP_PUBLIC_URL || "https://system.lngrp.in") {
  const raw = text(value);
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw) || /\s/.test(raw)) return raw;
  return buildPhotoUrl(raw, appPublicUrl);
}

/** Owner, 7-Dec-2026: auto-correction warnings, CS check, last complaint and special remarks. */
export function boardlineWarningLines(record: Record<string, unknown>) {
  const lines = [1, 2, 3, 4, 5].map((index) => text(record[`systemAutoCorrection${index}`])).filter(Boolean);
  const bgsm = text(record.bgsmWarning);
  if (bgsm) lines.push(bgsm);
  const cs = text(record.csCheckWarning);
  if (cs) lines.push(cs);
  const complaint = text(record.previousCustomerComplaintWarning);
  if (complaint) lines.push(complaint);
  const remarks = text(record.specialRemarks);
  if (remarks) lines.push(`Special Remarks: ${remarks}`);
  return lines;
}

/**
 * Owner, 8-Dec-2026: fills a QC template and drops a section heading (a line like "*BOARDLINE
 * REMARKS*") when every line under it (up to the next blank template line) comes out empty;
 * a "*Label:* value" line with an empty value is left out. Extra blank lines are removed.
 */
export function fillQcTemplate(template: string, values: Record<string, string>) {
  const fill = (line: string) => line.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => values[key] ?? "");
  const isHeading = (line: string) => /^\s*\*[^*:]+\*\s*$/.test(line);
  // A value of 0 / 0.00 counts as no data (owner, 8-Dec-2026).
  const hasData = (line: string) => {
    const value = fill(line).replace(/^\s*\*[^*]*:\*\s*/, "").trim();
    return value !== "" && !/^[-+]?0+(?:\.0+)?$/.test(value);
  };
  const lines = template.split("\n");
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isHeading(line)) {
      const body: string[] = [];
      let next = index + 1;
      while (next < lines.length && lines[next].trim() !== "" && !isHeading(lines[next])) { body.push(lines[next]); next += 1; }
      if (body.length && !body.some(hasData)) { index = next - 1; continue; }
    }
    // A "*Label:* value" line whose value is empty is left out (owner, 8-Dec-2026).
    if (/^\s*\*[^*]*:\*/.test(line) && !hasData(line)) continue;
    out.push(fill(line));
  }
  return out.join("\n").replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n").trim();
}

export function resolveWhatsappBoardlineTemplate(template: string, record: WhatsappBoardlineRecord) {
  const values: Record<string, string> = Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, text(value)])
  );
  values.samplingCheckNo = text(record.samplingCheckNo) || text(record.checkNo);
  values.samplingPlanQty = formatSamplingPlanQty(record.samplingPlanQty);
  values.printingArtwork = formatArtworkLink(record.printingArtwork);
  const warnings = boardlineWarningLines(record as Record<string, unknown>);
  values.warnings = warnings.map((line) => `⚠️ ${line}`).join("\n");
  let body = text(template);
  // A template without {{warnings}} gets the WARNINGS block under the QC Person line
  // (before PRINTING ARTWORK), only when there is a warning.
  if (warnings.length && !/\{\{\s*warnings\s*\}\}/.test(body)) {
    const block = `*WARNINGS*\n{{warnings}}`;
    const artworkAt = body.search(/\*PRINTING ARTWORK\*/);
    body = artworkAt >= 0 ? `${body.slice(0, artworkAt)}${block}\n\n${body.slice(artworkAt)}` : `${body}\n\n${block}`;
  }
  return fillQcTemplate(body, values);
}

export function buildWhatsappBoardlinePayload(config: WhatsappSenderConfig, record: WhatsappBoardlineRecord) {
  return {
    recipientIds: [text(config.groupId)],
    message: [resolveWhatsappBoardlineTemplate(config.message, record)],
  };
}

export function resolveWhatsappPrintingTemplate(template: string, record: WhatsappPrintingRecord) {
  const values: Record<string, string> = Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, text(value)])
  );
  values.samplingCheckNo = text(record.samplingCheckNo) || text(record.checkNo);
  values.samplingPlanQty = formatSamplingPlanQty(record.samplingPlanQty);
  values.standardArtwork = formatArtworkLink(record.standardArtwork);
  // Owner, 7-Dec-2026: auto-correction warnings at the end, under QC Person / Operator Name.
  const raw = record as Record<string, unknown>;
  const warnings = [1, 2, 3].map((index) => text(raw[`systemAutoCorrection${index}`])).filter(Boolean);
  const complaint = text(raw.previousCustomerComplaintWarning);
  if (complaint) warnings.push(complaint);
  values.warnings = warnings.map((line) => `⚠️ ${line}`).join("\n");
  let body = text(template);
  if (warnings.length && !/\{\{\s*warnings\s*\}\}/.test(body)) {
    const block = `*WARNINGS*\n{{warnings}}`;
    body = `${body}\n\n${block}`;
  }
  return fillQcTemplate(body, values);
}

export function buildWhatsappPrintingPayload(config: WhatsappSenderConfig, record: WhatsappPrintingRecord) {
  return {
    recipientIds: [text(config.groupId)],
    message: [resolveWhatsappPrintingTemplate(config.message, record)],
  };
}

export function resolveWhatsappLoadingSlipTemplate(template: string, record: WhatsappLoadingSlipRecord) {
  const values: Record<string, string> = {
    slipNo: text(record.slipNo),
    date: text(record.date),
    customer: text(record.customer) || text(record.companyName),
    itemName: text(record.itemName),
    erpCode: text(record.erpCode),
    truckNo: text(record.truckNo),
    totalQty: text(record.totalQty),
    loadingSource: text(record.loadingSource),
  };
  return text(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => values[key] ?? "");
}

export function buildWhatsappLoadingSlipPayload(config: WhatsappSenderConfig, record: WhatsappLoadingSlipRecord) {
  const pdfUrl = text(record.whatsappPdfUrl);
  return {
    recipientIds: [text(config.groupId)],
    message: [resolveWhatsappLoadingSlipTemplate(config.message, record)],
    ...(pdfUrl ? { filePathUrl: [pdfUrl] } : {}),
  };
}

export function resolveWhatsappMrrTemplate(template: string, record: WhatsappMrrRecord) {
  const values: Record<string, string> = Object.fromEntries(Object.entries(record).map(([key, value]) => [key, text(value)]));
  return text(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => values[key] ?? "");
}

export function buildWhatsappMrrPayload(config: WhatsappSenderConfig, record: WhatsappMrrRecord) {
  const urls = Array.isArray(record.whatsappPdfUrls) ? record.whatsappPdfUrls.map(text).filter(Boolean) : [];
  return {
    recipientIds: [text(config.groupId)],
    message: [resolveWhatsappMrrTemplate(config.message, record)],
    ...(urls.length ? { filePathUrl: urls } : {}),
  };
}

export function resolveWhatsappReelReturnTemplate(template: string, record: WhatsappReelReturnRecord) {
  const values: Record<string, string> = Object.fromEntries(Object.entries(record).map(([key, value]) => [key, text(value)]));
  return text(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => values[key] ?? "");
}

export function buildWhatsappReelReturnPayload(config: WhatsappSenderConfig, record: WhatsappReelReturnRecord) {
  const pdfUrl = text(record.whatsappPdfUrl);
  return {
    recipientIds: [text(config.groupId)],
    message: [resolveWhatsappReelReturnTemplate(config.message, record)],
    ...(pdfUrl ? { filePathUrl: [pdfUrl] } : {}),
  };
}

export function buildPhotoUrl(value: unknown, appPublicUrl: string) {
  const storedValue = text(value);
  if (!storedValue) return "";
  if (/^https?:\/\//i.test(storedValue)) return storedValue;
  const publicBase = text(appPublicUrl).replace(/\/$/, "");
  // Complaint records may contain either a filename from uploaded_files,
  // an absolute /uploads path, or a relative uploads path from the PHP host.
  // Preserve the path form instead of encoding its slashes into the filename.
  const mediaFilename = storedValue.replace(/^\/?uploads\//i, "");
  return `${publicBase}/uploads/${encodeURIComponent(mediaFilename)}`;
}

export function buildWhatsappPayload(config: WhatsappSenderConfig, complaint: WhatsappComplaintRecord, appPublicUrl: string, stage: WhatsappSendStage = "text") {
  const photoUrl = stage === "photo1"
    ? buildPhotoUrl(complaint.photo1, appPublicUrl)
    : stage === "photo2"
      ? buildPhotoUrl(complaint.photo2, appPublicUrl)
      : "";
  return {
    recipientIds: [text(config.groupId)],
    message: [stage === "text" ? resolveWhatsappTemplate(config.message, complaint, appPublicUrl) : ""],
    ...(photoUrl ? { filePathUrl: [photoUrl] } : {}),
  };
}

function safeErrorMessage(value: unknown) {
  const message = text(value).replace(/authorization\s*:\s*basic\s+[^\s]+/gi, "authorization: [redacted]");
  return message.slice(0, 500) || "WhatsApp sender request failed.";
}

async function sendWhatsappPayload(
  config: WhatsappSenderConfig,
  payload: Record<string, unknown>,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<WhatsappSendResult> {
  const fetchImpl = options.fetchImpl || fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  try {
    const authorization = Buffer.from(`${config.loginId}:${config.pass}`).toString("base64");
    const response = await fetchImpl(options.endpoint || MESSAGE_AUTO_SENDER_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Basic ${authorization}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return { status: "Failed", httpStatus: response.status, error: `WhatsApp sender returned ${response.status}.` };
    return { status: "Sent", sentAt: new Date().toISOString() };
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "WhatsApp sender request timed out." : safeErrorMessage(error instanceof Error ? error.message : error);
    return { status: "Failed", error: message };
  } finally {
    clearTimeout(timeout);
  }
}

export function sendWhatsappBoardlineMessage(
  config: WhatsappSenderConfig,
  record: WhatsappBoardlineRecord,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, buildWhatsappBoardlinePayload(config, record), options);
}

export function sendWhatsappPrintingMessage(
  config: WhatsappSenderConfig,
  record: WhatsappPrintingRecord,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, buildWhatsappPrintingPayload(config, record), options);
}

export function sendWhatsappTextMessage(
  config: WhatsappSenderConfig,
  message: string,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, { recipientIds: [config.groupId], message: [message] }, options);
}

export function sendWhatsappLoadingSlipMessage(
  config: WhatsappSenderConfig,
  record: WhatsappLoadingSlipRecord,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, buildWhatsappLoadingSlipPayload(config, record), options);
}

export function sendWhatsappMrrMessage(
  config: WhatsappSenderConfig,
  record: WhatsappMrrRecord,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, buildWhatsappMrrPayload(config, record), options);
}

/** Report PDF (Production Plan / Dispatch Plan / Pending Loading) with its message. */
export function sendWhatsappReportMessage(
  config: WhatsappSenderConfig,
  message: string,
  pdfUrl: string,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, { recipientIds: [text(config.groupId)], message: [message], ...(pdfUrl ? { filePathUrl: [pdfUrl] } : {}) }, { timeoutMs: 30_000, ...options });
}

export function sendWhatsappReelReturnMessage(
  config: WhatsappSenderConfig,
  record: WhatsappReelReturnRecord,
  options: { endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return sendWhatsappPayload(config, buildWhatsappReelReturnPayload(config, record), options);
}

export async function sendWhatsappComplaintStage(
  config: WhatsappSenderConfig,
  complaint: WhatsappComplaintRecord,
  stage: WhatsappSendStage,
  options: { appPublicUrl?: string; endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<WhatsappSendResult> {
  const appPublicUrl = options.appPublicUrl || process.env.APP_PUBLIC_URL || "https://system.lngrp.in";
  if (stage !== "text" && !buildPhotoUrl(stage === "photo1" ? complaint.photo1 : complaint.photo2, appPublicUrl)) {
    return { status: "Sent", sentAt: new Date().toISOString() };
  }
  return sendWhatsappPayload(config, buildWhatsappPayload(config, complaint, appPublicUrl, stage), options);
}

export async function sendWhatsappComplaintMessage(
  config: WhatsappSenderConfig,
  complaint: WhatsappComplaintRecord,
  options: { appPublicUrl?: string; endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<WhatsappSendResult> {
  for (const stage of ["text", "photo1", "photo2"] as WhatsappSendStage[]) {
    const result = await sendWhatsappComplaintStage(config, complaint, stage, options);
    if (result.status !== "Sent") return { ...result, failedStage: stage };
  }
  return { status: "Sent", sentAt: new Date().toISOString() };
}
