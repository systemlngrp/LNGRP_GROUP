import { boardlineTolerance, getQcTolerances, useQcTolerances } from "../lib/qcTolerances";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Edit, Search } from "lucide-react";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { BoardLineQcCheck, Production, Setting, User } from "../types";
import { formatDate, formatTime } from "../lib/utils";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { normalizeProductionJobNumber } from "../lib/jobNumber";
import { calculateSamplingPlanQty } from "../lib/samplingPlanQty";
import { boardlineWhatsappSaveMessage } from "../lib/boardlineWhatsappFeedback";
import { loadNpdFullRecord } from "../lib/npdFullRecord";
import { createQcGroupKey, getChunkFilledFields, getChunkTimestamp, getQcGroupKey, nextQcChunkNo, type QcChunkStatus } from "../lib/qcChunks";
// ?param= from the URL (HashRouter: the query sits after "#/path?").
const hashParam = (name: string) => { try { return new URLSearchParams(window.location.hash.split("?")[1] || "").get(name) || ""; } catch { return ""; } };

type FieldType = "text" | "number" | "textarea" | "datetime-local";

type FieldConfig = {
  key: keyof BoardLineQcCheck;
  label: string;
  type?: FieldType;
  required?: boolean;
  wide?: boolean;
  readOnly?: boolean;
};

type FieldSection = {
  title: string;
  fields: FieldConfig[];
};

const CHECK_NO_OPTIONS = ["1", "2", "3", "4", "5"].map((value) => ({ value, label: value }));

const numberFields = new Set<keyof BoardLineQcCheck>([
  "cuttingSizeRequired",
  "cuttingSizeMm",
  "boardGsm",
  "boardThickness",
  "moisture",
  "sheetWeightGrams",
  "heightOd",
  "flap",
  "ply",
  "width",
  "length",
  "flapMinDs",
  "flapMaxDs",
  "flapAchievedOs",
  "heightAchievedOs",
  "flapLAchievedOs",
  "flapAchievedDs",
  "heightAchievedDs",
  "flapLAchievedDs",
  "planQty",
  "samplingPlanQty",
]);

const sections: FieldSection[] = [
  {
    title: "Job Details",
    fields: [
      { key: "timestamp", label: "Timestamp", type: "datetime-local" },
      { key: "bqcNo", label: "BQC No", readOnly: true },
      { key: "jobNo", label: "Job No.", required: true },
      { key: "partyName", label: "Company", readOnly: true },
      { key: "itemName", label: "Item Name", wide: true, readOnly: true },
      { key: "checkNo", label: "Check No." },
      { key: "standard", label: "Standard", readOnly: true },
      { key: "qcPerson", label: "QC Person" },
      { key: "erp", label: "ERP", readOnly: true },
    ],
  },
  {
    title: "Specification",
    fields: [
      { key: "flapHeightFlapOperatorSide", label: "Flap - Height - Flap (Operator Side)" },
      { key: "flapHeightFlapDriveSide", label: "Flap - Height - Flap (Drive Side)" },
      { key: "cuttingSizeRequired", label: "Cutting Size (Req.)", type: "number", readOnly: true },
      { key: "cuttingSizeMm", label: "Cutting Size (mm)", type: "number" },
      { key: "boardGsm", label: "B.GSM", type: "number" },
      { key: "bgsmAchieved", label: "B.GSM Achieved", type: "number" },
      { key: "typeOfFlute", label: "Type of Flute" },
      { key: "boardThickness", label: "Board Thickness", type: "number" },
      { key: "moisture", label: "Moisture", type: "number" },
      { key: "sheetWeightGrams", label: "Sheet Weight (Grams)", type: "number" },
    ],
  },
  {
    title: "Size Details",
    fields: [
      { key: "heightOd", label: "HEIGHT (OD)", type: "number", readOnly: true },
      { key: "flap", label: "FLAP", type: "number", readOnly: true },
      { key: "ply", label: "PLY", type: "number", readOnly: true },
      { key: "width", label: "WIDTH", type: "number", readOnly: true },
      { key: "length", label: "LENGTH", type: "number", readOnly: true },
      { key: "part", label: "PART", readOnly: true },
      { key: "flapMinDs", label: "Flap MIN (ds)", type: "number", readOnly: true },
      { key: "flapMaxDs", label: "Flap Max (ds)", type: "number", readOnly: true },
    ],
  },
  {
    title: "System Auto-Correction",
    fields: [
      { key: "systemAutoCorrection1", label: "System Auto-Correction:", readOnly: true },
      { key: "systemAutoCorrection2", label: "System Auto-Correction :", readOnly: true },
      { key: "systemAutoCorrection3", label: "System Auto-Correction:-", readOnly: true },
      { key: "systemAutoCorrection4", label: "System Auto-Correction:--", readOnly: true },
      { key: "systemAutoCorrection5", label: "System Auto-Correction -", readOnly: true },
      { key: "csCheckWarning", label: "CS Check", readOnly: true },
      { key: "bgsmWarning", label: "B.GSM Check", readOnly: true },
    ],
  },
  {
    title: "Achieved Values",
    fields: [
      { key: "flapAchievedOs", label: "Flap (Achieved) OS", type: "number", readOnly: true },
      { key: "heightAchievedOs", label: "Height (Achieved) OS", type: "number", readOnly: true },
      { key: "flapLAchievedOs", label: "Flap L (Achieved) OS", type: "number", readOnly: true },
      { key: "flapAchievedDs", label: "Flap (Achieved) DS", type: "number", readOnly: true },
      { key: "heightAchievedDs", label: "Height (Achieved) DS", type: "number", readOnly: true },
      { key: "flapLAchievedDs", label: "Flap L (Achieved) DS", type: "number", readOnly: true },
    ],
  },
  {
    title: "Remarks And References",
    fields: [
      { key: "previousCustomerComplaintWarning", label: "WARNING - (Previous Customer Complained)", type: "textarea", wide: true },
      { key: "specialRemarks", label: "SPECIAL REMARKS", type: "textarea", wide: true, readOnly: true },
      { key: "boardlineRemarks", label: "BOARDLINE REMARKS", type: "textarea", wide: true },
      { key: "photo", label: "PHOTO", type: "textarea", wide: true },
      { key: "printingArtwork", label: "PRINTING ARTWORK", type: "textarea", wide: true, readOnly: true },
      { key: "planQty", label: "Plan Qty", type: "number", readOnly: true },
      { key: "samplingPlanQty", label: "Sampling Plan Qty", type: "number", readOnly: true },
      { key: "samplingCheckNo", label: "Check No", readOnly: true },
    ],
  },
];

const allFields = sections.flatMap((section) => section.fields);
const formSections: FieldSection[] = [
  {
    title: "Job Details",
    fields: [
      { key: "jobNo", label: "Job No.", required: true },
      { key: "checkNo", label: "Check No.", required: true },
      { key: "qcPerson", label: "QC Person" },
    ],
  },
  {
    title: "Specification",
    fields: [
      { key: "flapHeightFlapOperatorSide", label: "Flap - Height - Flap (Operator Side)" },
      { key: "flapHeightFlapDriveSide", label: "Flap - Height - Flap (Drive Side)" },
      { key: "cuttingSizeMm", label: "Cutting Size (mm)", type: "number" },
      { key: "boardGsm", label: "B.GSM", type: "number" },
      { key: "bgsmAchieved", label: "B.GSM Achieved", type: "number" },
      { key: "typeOfFlute", label: "Type of Flute" },
      { key: "boardThickness", label: "Board Thickness", type: "number" },
      { key: "moisture", label: "Moisture", type: "number" },
      { key: "sheetWeightGrams", label: "Sheet Weight (Grams)", type: "number" },
    ],
  },
  {
    title: "Remarks And References",
    fields: [{ key: "boardlineRemarks", label: "BOARDLINE REMARKS", type: "textarea", wide: true }],
  },
];

// Owner, 9-Dec-2026: OD sizes from the full NPD record (the item catalog has no sizes).
const npdOdSizes = (full: any, plyFallback: unknown) => {
  const num = (...values: unknown[]) => { for (const value of values) { const n = Number(value); if (value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(n) && n > 0) return n; } return undefined; };
  const ply = num(plyFallback, full?.ply, full?.noOfPly);
  const pick = (od: unknown[], id: unknown[]) => num(...od) ?? (num(...id) !== undefined && ply !== undefined ? (num(...id) as number) + ply : undefined);
  return {
    ply,
    heightOd: pick([full?.hOd, full?.heightOd], [full?.heightId, full?.hId]),
    width: pick([full?.wOd, full?.breadthOd, full?.widthOd], [full?.breadthId, full?.widthId, full?.wId]),
    length: pick([full?.lOd, full?.lengthOd], [full?.lengthId, full?.lId]),
  };
};
// Required B.GSM (owner, 17-Dec-2026): NPD Standard B GSM; if blank or 0, NPD Calculated B GSM.
// Never the job's GSM. Blank when NPD has neither (then no B.GSM warning).
export const npdRequiredBoardGsm = (...sources: any[]): number | "" => {
  const positive = (value: unknown) => { const n = Number(value); return value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined; };
  for (const key of ["standardBGsm", "calculatedBGsm"]) {
    for (const source of sources) {
      const value = positive(source?.[key]) ?? positive(source?.raw?.[key]);
      if (value !== undefined) return value;
    }
  }
  return "";
};
const withNpdBoardGsm = <T extends Record<string, any>>(prev: T, full: any): T => {
  const boardGsm = npdRequiredBoardGsm(full);
  return boardGsm === "" ? prev : ({ ...prev, boardGsm } as T);
};
const withNpdOd = <T extends Record<string, any>>(prev: T, full: any): T => {
  const sizes = npdOdSizes(full, prev.ply);
  const next: any = { ...prev };
  if (sizes.heightOd !== undefined) next.heightOd = sizes.heightOd;
  if (sizes.width !== undefined) next.width = sizes.width;
  if (sizes.length !== undefined) next.length = sizes.length;
  if ((next.ply === "" || next.ply === undefined || next.ply === null) && sizes.ply !== undefined) next.ply = sizes.ply;
  return next;
};

const BOARDLINE_CHUNK_FIELD_KEYS = [
  "flapHeightFlapOperatorSide",
  "flapHeightFlapDriveSide",
  "cuttingSizeMm",
  "boardThickness",
  "moisture",
  "sheetWeightGrams",
  "boardlineRemarks",
] as const;


const FLUTE_OPTIONS = ["A", "C", "B", "E", "B+A", "B+C", "B+B"].map((value) => ({ value, label: value }));

function hasFormValue(value: unknown) {
  return value !== null && value !== undefined && String(value).trim() !== "";
}


function toLocalDatetimeInput(date: Date) {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function createInitialForm(): Partial<BoardLineQcCheck> {
  return {
    timestamp: toLocalDatetimeInput(new Date()),
    jobNo: "",
    partyName: "",
    itemName: "",
    checkNo: "",
    qcPerson: "",
    bqcNo: "",
  };
}

function currentUserDisplayName(user: { name?: string; email?: string; userId?: string } | null | undefined) {
  return String(user?.name || user?.email || user?.userId || "System User").trim();
}

function nextQcNo<T extends Record<string, unknown>>(rows: T[], key: keyof T, prefix: string) {
  const highest = rows.reduce((max, row) => {
    const match = String(row[key] || "").match(new RegExp(`^${prefix}-(\\d+)$`, "i"));
    return match ? Math.max(max, Number(match[1]) || 0) : max;
  }, 0);
  return `${prefix}-${String(highest + 1).padStart(6, "0")}`;
}

function hasAnyWarning(values: Array<unknown>) {
  return values.some((value) => String(value ?? "").trim() !== "");
}

function qcLocalDateKey(value: unknown) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function uniqueOptions(values: Array<unknown>) {
  return [...new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function toOptionalNumber(...values: unknown[]) {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return "";
}

function toFiniteNumber(value: unknown): number | "" {
  if (value === null || value === undefined || value === "") return "";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : "";
}

function parseFlapHeightFlap(value: unknown): [number | "", number | "", number | ""] {
  const parts = String(value || "")
    .split("-")
    .map((part) => toFiniteNumber(part.trim()));
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""];
}

function blankIfMissing(...values: unknown[]) {
  return values.some((value) => value === "" || value === null || value === undefined);
}

function isNumber(value: number | ""): value is number {
  return typeof value === "number";
}
function firstText(...values: unknown[]) {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

// Owner, 7-Dec-2026: CS check line, last complaint of the same item, and its special remarks,
// filled when the job's item (ERP) / party is known. A complaint text typed by hand is kept.
const COMPLAINT_PREFIX = "Previous Complaint:";
function formatComplaintDate(value: unknown) {
  const text = String(value || "").slice(0, 10);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value || "");
}
async function loadBoardlineContext(erp: string, party: string) {
  const token = localStorage.getItem("authToken") || "";
  const params = new URLSearchParams({ erp, party });
  const response = await fetch(`/api/boardline-qc/context?${params.toString()}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) return null;
  return response.json().catch(() => null) as Promise<{ csCheck?: boolean; lastComplaint?: any; specialRemarks?: string[] } | null>;
}
function applyBoardlineContext(form: Partial<BoardLineQcCheck>, context: { csCheck?: boolean; lastComplaint?: any; specialRemarks?: string[] } | null): Partial<BoardLineQcCheck> {
  if (!context) return form;
  const complaint = context.lastComplaint;
  const complaintText = complaint
    ? `${COMPLAINT_PREFIX} On ${formatComplaintDate(complaint.dateOfComplaint)}, Lot No. ${String(complaint.lotNo || "-")}, Qty ${Number(complaint.quantity || 0).toLocaleString("en-IN")} – ${String(complaint.natureOfComplaint || "").trim() || "Complaint"}: ${String(complaint.issueDetails || "").trim() || "-"}`
    : "";
  const current = String(form.previousCustomerComplaintWarning || "").trim();
  const keepTyped = current !== "" && !current.startsWith(COMPLAINT_PREFIX);
  return {
    ...form,
    csCheckWarning: context.csCheck ? "QC Team please check before CS" : "",
    specialRemarks: (context.specialRemarks || []).join(" | "),
    previousCustomerComplaintWarning: keepTyped ? current : complaintText,
  };
}
function useBoardlineContext(form: Partial<BoardLineQcCheck>, setForm: React.Dispatch<React.SetStateAction<Partial<BoardLineQcCheck>>>) {
  const erp = String(form.erp || "").trim();
  const party = String(form.partyName || "").trim();
  useEffect(() => {
    if (!erp && !party) return;
    let active = true;
    loadBoardlineContext(erp, party).then((context) => { if (active && context) setForm((prev) => applyBoardlineContext(prev, context)); }).catch(() => undefined);
    return () => { active = false; };
  }, [erp, party]);
}

function calculateBoardLineForm(form: Partial<BoardLineQcCheck>, settings?: Setting): Partial<BoardLineQcCheck> {
  const heightOd = toFiniteNumber(form.heightOd);
  const ply = toFiniteNumber(form.ply);
  const width = toFiniteNumber(form.width);
  const length = toFiniteNumber(form.length);
  const part = toFiniteNumber(form.part);
  const cuttingSizeMm = toFiniteNumber(form.cuttingSizeMm);
  const planQty = toFiniteNumber(form.planQty);
  const qcPerson = String(form.qcPerson || "").trim();
  const [flapAchievedOs, heightAchievedOs, flapLAchievedOs] = parseFlapHeightFlap(form.flapHeightFlapOperatorSide);
  const [flapAchievedDs, heightAchievedDs, flapLAchievedDs] = parseFlapHeightFlap(form.flapHeightFlapDriveSide);
  // Flap rounded UP to a whole number, same as NPD Flap Size (owner, 21-Dec-2026).
  const flap = isNumber(ply) && isNumber(width) ? (ply === 3 ? Math.ceil(width / 2) : Math.ceil(width / 2 + 1)) : "";
  // Flap MIN / MAX (DS) shown on the form follow the Drive Side tolerance in Boardline QC Settings.
  const dsFlapTolerance = boardlineTolerance(getQcTolerances(), "flapDs", ply);
  const flapMinDs = flap === "" || dsFlapTolerance === null ? "" : flap - dsFlapTolerance;
  const flapMaxDs = flap === "" || dsFlapTolerance === null ? "" : flap + dsFlapTolerance;
  const cuttingSizeRequired =
    isNumber(part) && isNumber(width) && isNumber(length) ? (part === 1 ? (length + width) * 2 + 30 : length + width + 30) : "";
  const standard = blankIfMissing(heightOd, flap) ? "" : `${flap} - ${heightOd} - ${flap}`;
  const samplingPlanQty = calculateSamplingPlanQty(planQty, settings);
  const samplingCheckNo = String(form.checkNo || "").trim() && samplingPlanQty !== "" ? `${String(form.checkNo).trim()} / ${samplingPlanQty}` : "";
  const hasOsFlapInputs = isNumber(flapAchievedOs) && isNumber(flap) && qcPerson !== "";
  const hasOsHeightInputs = isNumber(heightAchievedOs) && isNumber(heightOd) && qcPerson !== "";
  const hasDsFlapInputs = isNumber(flapAchievedDs) && isNumber(flap) && qcPerson !== "";
  const hasDsHeightInputs = isNumber(heightAchievedDs) && isNumber(heightOd) && qcPerson !== "";
  const hasCuttingSizeInputs = isNumber(cuttingSizeMm) && isNumber(cuttingSizeRequired) && qcPerson !== "";
  // Tolerances from Boardline QC Settings (per ply; blank = no warning).
  const tolerances = getQcTolerances();
  const tol = (key: string) => boardlineTolerance(tolerances, key, ply);
  const outside = (value: number, target: number, tolerance: number | null) => tolerance !== null && (value < target - tolerance || value > target + tolerance);
  const flapTarget = isNumber(flap) ? flap : 0;
  // Message wording (owner, 7-Dec-2026): "<QC person> - Flap High on Operator Side"; cutting size
  // "<QC person> - Cutting Size Higher by 7 mm (Required 1200 - Actual 1207)".
  const highLow = (value: number, target: number) => (value > target ? "High" : "Low");
  // B.GSM Achieved (owner, 8-Dec-2026): the board sample's measured GSM against the required
  // B.GSM ± the B.GSM tolerance in Settings (default 5%, owner 17-Dec-2026). Required B.GSM is
  // NPD Standard B GSM, else NPD Calculated B GSM (npdRequiredBoardGsm).
  const boardGsmRequired = toFiniteNumber(form.boardGsm);
  const bgsmAchieved = toFiniteNumber(form.bgsmAchieved);
  const bgsmTolerancePercent = Number.isFinite(Number(settings?.qcBgsmTolerancePercent)) && Number(settings?.qcBgsmTolerancePercent) >= 0 ? Number(settings?.qcBgsmTolerancePercent) : 5;
  const bgsmOutside = isNumber(boardGsmRequired) && boardGsmRequired > 0 && isNumber(bgsmAchieved) && bgsmAchieved > 0 && qcPerson !== ""
    && Math.abs(bgsmAchieved - boardGsmRequired) > boardGsmRequired * bgsmTolerancePercent / 100 + 1e-9;
  const mm = (value: number) => Number(Math.abs(value).toFixed(2)).toString();

  return {
    ...form,
    standard,
    cuttingSizeRequired,
    flap,
    flapMinDs,
    flapMaxDs,
    flapAchievedOs,
    heightAchievedOs,
    flapLAchievedOs,
    flapAchievedDs,
    heightAchievedDs,
    flapLAchievedDs,
    samplingPlanQty,
    samplingCheckNo,
    bgsmWarning: bgsmOutside
      ? `${qcPerson} - B.GSM ${(bgsmAchieved as number) > (boardGsmRequired as number) ? "Higher" : "Lower"} by ${mm((bgsmAchieved as number) - (boardGsmRequired as number))} (Required ${mm(boardGsmRequired as number)} - Actual ${mm(bgsmAchieved as number)})`
      : "",
    systemAutoCorrection1:
      !hasOsFlapInputs || !outside(flapAchievedOs as number, flapTarget, tol("flapOs"))
        ? ""
        : `${qcPerson} - Flap ${highLow(flapAchievedOs as number, flapTarget)} on Operator Side`,
    systemAutoCorrection2:
      !hasOsHeightInputs || !outside(heightAchievedOs as number, heightOd as number, tol("heightOs"))
        ? ""
        : `${qcPerson} - Height ${highLow(heightAchievedOs as number, heightOd as number)} on Operator Side`,
    systemAutoCorrection3:
      !hasDsFlapInputs || !outside(flapAchievedDs as number, flapTarget, tol("flapDs"))
        ? ""
        : `${qcPerson} - Flap ${highLow(flapAchievedDs as number, flapTarget)} on Drive Side`,
    systemAutoCorrection4:
      !hasDsHeightInputs || !outside(heightAchievedDs as number, heightOd as number, tol("heightDs"))
        ? ""
        : `${qcPerson} - Height ${highLow(heightAchievedDs as number, heightOd as number)} on Drive Side`,
    systemAutoCorrection5:
      !hasCuttingSizeInputs || !outside(cuttingSizeMm as number, cuttingSizeRequired as number, tol("cuttingSize"))
        ? ""
        : `${qcPerson} - Cutting Size ${(cuttingSizeMm as number) > (cuttingSizeRequired as number) ? "Higher" : "Lower"} by ${mm((cuttingSizeMm as number) - (cuttingSizeRequired as number))} mm (Required ${mm(cuttingSizeRequired as number)} - Actual ${mm(cuttingSizeMm as number)})`,
  };
}

function displayValue(value: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function buildFlapHeightValue(flap: number | "", height: number | "") {
  if (flap === "" || height === "") return "";
  return `${flap}-${height}-${flap}`;
}

function buildPayload(form: Partial<BoardLineQcCheck>, updatedBy: string, setting?: Setting, existingId?: string): BoardLineQcCheck {
  const calculatedForm = calculateBoardLineForm(form, setting);
  const timestampInput = String(form.timestamp || "").trim();
  const timestamp = timestampInput ? new Date(timestampInput).toISOString() : new Date().toISOString();
  const payload: Record<string, unknown> = {
    id: existingId || crypto.randomUUID(),
    timestamp,
    jobNo: normalizeProductionJobNumber(calculatedForm.jobNo),
    partyName: String(calculatedForm.partyName || "").trim(),
    itemName: String(calculatedForm.itemName || "").trim(),
    checkNo: String(calculatedForm.checkNo || "").trim(),
    qcPerson: String(calculatedForm.qcPerson || "").trim(),
    updatedBy,
    updateTimestamp: new Date().toISOString(),
  };

  ["qcFormType", "groupKey", "chunkNo", "chunkStatus", "filledFields", "createdBy", "createdTimestamp"].forEach((key) => {
    const value = (calculatedForm as Record<string, unknown>)[key];
    if (value !== undefined && value !== null && value !== "") payload[key] = value;
  });

  allFields.forEach((field) => {
    if (["timestamp", "jobNo", "partyName", "itemName", "checkNo", "qcPerson"].includes(String(field.key))) return;
    const raw = calculatedForm[field.key];
    if (raw === undefined || raw === null || raw === "") return;
    if (numberFields.has(field.key)) {
      const value = Number(raw);
      if (Number.isFinite(value)) payload[field.key] = value;
      return;
    }
    payload[field.key] = String(raw).trim();
  });

  return payload as unknown as BoardLineQcCheck;
}

function FieldInput({
  field,
  value,
  onChange,
  readOnly = false,
}: {
  field: FieldConfig;
  value: unknown;
  onChange: (key: keyof BoardLineQcCheck, value: string | number | "") => void;
  readOnly?: boolean;
}) {
  const isReadOnly = field.readOnly || readOnly;
  const commonClass =
    "border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full read-only:bg-gray-400 read-only:text-gray-900";
  const stringValue = value === undefined || value === null ? "" : String(value);

  return (
    <div className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
      <label className="font-bold text-black text-sm">
        {field.label} {field.required ? <span className="text-red-600">*</span> : null}
      </label>
      {field.type === "textarea" ? (
        <textarea
          value={stringValue}
          onChange={(event) => onChange(field.key, event.target.value)}
          readOnly={isReadOnly}
          required={field.required}
          rows={3}
          className={`${commonClass} min-h-[88px] resize-y`} style={isReadOnly ? { backgroundColor: "#9ca3af", color: "#111827" } : undefined}
        />
      ) : (
        <input
          type={field.type || "text"}
          value={stringValue}
          onChange={(event) => onChange(field.key, field.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value)}
          readOnly={isReadOnly}
          required={field.required}
          step={field.type === "number" ? "any" : undefined}
          className={commonClass} style={isReadOnly ? { backgroundColor: "#9ca3af", color: "#111827" } : undefined}
        />
      )}
    </div>
  );
}

export function BoardLineQcForm() {
  useQcTolerances(); // saved QC auto-correction tolerances for the calculations
  const [checks, , , checksApi] = useData<BoardLineQcCheck>("boardline_qc_checks", []);
  const [settings] = useData<Setting>("settings", []);
  const [productions] = useData<Production>("productions", []);
  const [users] = useData<User>("users", []);
  const { findItemAcrossSources } = useOrderItemCatalog();
  const { user } = useAuth();
  const [form, setForm] = useState<Partial<BoardLineQcCheck>>(createInitialForm);
  useBoardlineContext(form, setForm); // CS check, last complaint, special remarks for the item
  const [selectedProductionId, setSelectedProductionId] = useState("");
  const [editedChunkFields, setEditedChunkFields] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const qcPersonName = currentUserDisplayName(user);
  const existingGroup = useMemo(() => {
    if (!hasFormValue(form.jobNo) || !hasFormValue(form.checkNo)) return null;
    const groupKey = createQcGroupKey("boardline", form.jobNo, form.checkNo);
    return groupBoardLineChecks(checks).find((group) => group.groupKey === groupKey) || null;
  }, [checks, form.jobNo, form.checkNo]);
  const lockedChunkFields = useMemo(() => {
    const fields = new Set<string>();
    BOARDLINE_CHUNK_FIELD_KEYS.forEach((field) => {
      const value = existingGroup?.[field];
      if (value === undefined || value === null || value === "") return;
      const numericValue = numberFields.has(field as keyof BoardLineQcCheck);
      if (numericValue ? Number(value) > 0 : String(value).trim() !== "") fields.add(field);
    });
    return fields;
  }, [existingGroup]);
  const displayedForm = useMemo(() => {
    if (!existingGroup) return form;
    const merged = { ...form } as Partial<BoardLineQcCheck>;
    BOARDLINE_CHUNK_FIELD_KEYS.forEach((field) => {
      if (editedChunkFields.has(field)) return;
      const key = field as keyof BoardLineQcCheck;
      if (existingGroup[key] !== undefined && existingGroup[key] !== null && existingGroup[key] !== "") merged[key] = existingGroup[key] as never;
    });
    return merged;
  }, [existingGroup, form, editedChunkFields]);
  const nextBqcNo = useMemo(() => nextQcNo(checks, "bqcNo", "BQC"), [checks]);
  const qcPersonOptions = useMemo(() => {
    const active = users.filter((row) => row.status !== "Inactive" && row.name.trim()).map((row) => ({ value: row.name, label: row.name }));
    const current = String(form.qcPerson || "").trim();
    if (current && !active.some((option) => option.value === current)) active.unshift({ value: current, label: `${current} (Inactive)` });
    return active.sort((a, b) => a.label.localeCompare(b.label));
  }, [form.qcPerson, users]);

  useEffect(() => {
    setForm((prev) => calculateBoardLineForm({ ...prev, qcPerson: qcPersonName, bqcNo: nextBqcNo }, settings[0]));
  }, [qcPersonName, nextBqcNo]);

  const productionById = useMemo(() => {
    const map = new Map<string, Production>();
    productions.forEach((production) => {
      if (production.id) map.set(String(production.id), production);
    });
    return map;
  }, [productions]);

  const jobOptions = useMemo(
    () =>
      [...productions]
        .sort((a, b) =>
          String(b.date || b.updateTimestamp || b.transactionNo || "").localeCompare(
            String(a.date || a.updateTimestamp || a.transactionNo || "")
          )
        )
        .map((production) => {
          const item = findItemAcrossSources(
            String(production.itemId || production.npdId || ""),
            production.itemSource,
            production.erpCode || production.masterErp
          );
          const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo || production.id);
          const itemName = String((production as any).itemName || item?.name || production.itemId || "").trim();
          const partyName = String(production.companyName || item?.companyName || "").trim();
          const erp = String(production.erpCode || production.masterErp || item?.erp || "").trim();
          const labelParts = [jobNo, partyName, itemName, erp].filter(Boolean);
          return {
            value: String(production.id),
            label: labelParts.join(" | "),
            searchText: labelParts.join(" "),
          };
        }),
    [findItemAcrossSources, productions]
  );

  const setField = (key: keyof BoardLineQcCheck, value: string | number | "") => {
    if (key === "checkNo") setEditedChunkFields(new Set());
    if (BOARDLINE_CHUNK_FIELD_KEYS.includes(key as typeof BOARDLINE_CHUNK_FIELD_KEYS[number])) {
      setEditedChunkFields((prev) => new Set(prev).add(String(key)));
    }
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "checkNo" && String(prev.checkNo || "") !== String(value || "")) {
        BOARDLINE_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
      }
      return calculateBoardLineForm(next, settings[0]);
    });
  };

  // ?productionId= from the Summary Sheet ("Add") opens the form with that job selected.
  const presetJobDone = useRef(false);
  useEffect(() => {
    const preset = hashParam("productionId");
    if (presetJobDone.current || !preset || !productionById.has(preset)) return;
    presetJobDone.current = true;
    handleJobSelect(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productionById]);
  const handleJobSelect = (productionId: string) => {
    setSelectedProductionId(productionId);
    const production = productionById.get(productionId);
    if (!production) {
      setForm((prev) => {
        const next = { ...prev, jobNo: "", checkNo: "" };
        BOARDLINE_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
        return next;
      });
      setEditedChunkFields(new Set());
      return;
    }

    const item = findItemAcrossSources(
      String(production.itemId || production.npdId || ""),
      production.itemSource,
      production.erpCode || production.masterErp
    );
    const rawItem = item?.raw || {};
    const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo);
    const partyName = firstText(production.companyName, item?.companyName, rawItem.customerName, rawItem.customer);
    const itemName = firstText((production as any).itemName, item?.name, rawItem.itemName, rawItem.name);
    const erp = firstText(production.erpCode, production.masterErp, item?.erp, rawItem.erp, rawItem.erpCode);
    const ply = toOptionalNumber(production.ply, rawItem.ply, rawItem.noOfPly);
    const heightId = toOptionalNumber(rawItem.heightId, rawItem.hId, rawItem.height);
    const widthId = toOptionalNumber(rawItem.breadthId, rawItem.widthId, rawItem.wId, rawItem.width, rawItem.breadth);
    const lengthId = toOptionalNumber(rawItem.lengthId, rawItem.lId, rawItem.length);
    // Owner, 8-Dec-2026: Standard, flap and cutting size use the item's OD (NPD); only an item
    // without OD falls back to ID + ply.
    const odOr = (od: number | "", id: number | "", fallback: number | "") => (isNumber(od) && od > 0 ? od : isNumber(id) && isNumber(ply) ? id + ply : fallback);
    const height = odOr(toOptionalNumber(rawItem.hOd, rawItem.heightOd), heightId, toOptionalNumber(production.height));
    const width = odOr(toOptionalNumber(rawItem.wOd, rawItem.widthOd), widthId, toOptionalNumber(production.breadth));
    const length = odOr(toOptionalNumber(rawItem.lOd, rawItem.lengthOd), lengthId, toOptionalNumber(production.length));
    const part = firstText(rawItem.part, rawItem.noOfParts, production.noOfParts);
    const boardGsm = npdRequiredBoardGsm(rawItem);

    setForm((prev) => {
      const next = {
        ...prev,
        jobNo,
        checkNo: String(prev.checkNo || ""),
        partyName,
        itemName,
        erp,
        heightOd: height,
        width,
        length,
        ply,
        part,
        typeOfFlute: firstText(production.flute, production.fluteType, rawItem.flute),
        boardGsm,
        sheetWeightGrams: toOptionalNumber(production.sheetWeight, rawItem.sheetWeightGrams, rawItem.calculatedWeightPerBox),
        planQty: toOptionalNumber(production.plannedQty, production.qty, rawItem.planQty, rawItem.orderQuantity),
        printingArtwork: firstText(rawItem.artwork, rawItem.artworkUpload, prev.printingArtwork),
      };
      BOARDLINE_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
      return calculateBoardLineForm(next, settings[0]);
    });
    setEditedChunkFields(new Set());
    loadNpdFullRecord(erp).then((full) => {
      if (!full) return;
      setForm((prev) => (normalizeProductionJobNumber(prev.jobNo) === jobNo ? calculateBoardLineForm(withNpdBoardGsm(withNpdOd(prev, full), full), settings[0]) : prev));
    });
  };

  const canSubmit =
    hasFormValue(form.jobNo) &&
    hasFormValue(form.checkNo) &&
    getChunkFilledFields(form as Record<string, unknown>, [...BOARDLINE_CHUNK_FIELD_KEYS]).length > 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      alert("Select a Job No. and Check No., then enter at least one QC field before saving.");
      return;
    }

    setIsSubmitting(true);
    try {
      const updatedBy = qcPersonName;
      if (qcPersonName) form.qcPerson = qcPersonName; // Owner 11-Dec-2026: always the logged-in user
      const normalizedJobNo = normalizeProductionJobNumber(form.jobNo);
      const normalizedCheckNo = String(form.checkNo || "").trim();
      const groupKey = createQcGroupKey("boardline", normalizedJobNo, normalizedCheckNo);
      const chunkForm = { ...form } as Partial<BoardLineQcCheck>;
      lockedChunkFields.forEach((field) => { chunkForm[field as keyof BoardLineQcCheck] = ""; });
      const filledFields = getChunkFilledFields(chunkForm as Record<string, unknown>, [...BOARDLINE_CHUNK_FIELD_KEYS]);
      if (existingGroup?.groupStatus === "Complete" && !canManageMasterRecords(user?.role)) {
        alert("This QC group is complete. Ask an Admin or QC Manager to reopen it.");
        return;
      }
      const now = new Date().toISOString();
      const payload = buildPayload({
        ...chunkForm,
        jobNo: normalizedJobNo,
        checkNo: normalizedCheckNo,
        qcPerson: String(form.qcPerson || "").trim(),
        bqcNo: nextBqcNo,
        qcFormType: "boardline",
        groupKey,
        chunkNo: nextQcChunkNo(checks, groupKey),
        chunkStatus: "Draft",
        filledFields,
        createdBy: updatedBy,
        createdTimestamp: now,
      }, updatedBy, settings[0]);
      const result = await checksApi.addItem(payload) as { whatsapp?: { status?: string; error?: string } };
      setSelectedProductionId("");
      setForm(createInitialForm());
      setEditedChunkFields(new Set());
      alert(boardlineWhatsappSaveMessage(result?.whatsapp));
    } catch (error) {
      console.error("Failed to save Board Line QC check:", error);
      alert((error as Error).message || "Failed to save Board Line QC check.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded shadow-sm border border-black text-black">
      <h2 className="text-xl font-bold text-black mb-6 uppercase tracking-tight border-b border-black pb-2">
        Board Line QC Form
      </h2>

      <form onSubmit={handleSubmit} className="space-y-6">
        {formSections.map((section) => (
          <section key={section.title} className="space-y-3">
            <h3 className="text-sm font-black uppercase tracking-wide text-black border-b border-black pb-1">
              {section.title}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {section.fields.map((field) =>
                field.key === "jobNo" ? (
                  <div key={String(field.key)} className="flex flex-col space-y-1">
                    <label className="font-bold text-black text-sm">
                      {field.label} <span className="text-red-600">*</span>
                    </label>
                    <Select
                      options={jobOptions}
                      value={selectedProductionId}
                      onChange={handleJobSelect}
                      required
                      placeholder="Search and select job no..."
                      wrapLabels
                    />
                  </div>
                ) : field.key === "typeOfFlute" ? (
                  <div key={String(field.key)} className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
                    <label className="font-bold text-black text-sm">
                      {field.label} {field.required ? <span className="text-red-600">*</span> : null}
                    </label>
                    <Select
                      options={FLUTE_OPTIONS}
                      value={String(displayedForm[field.key] || "")}
                      onChange={(value) => setField(field.key, value)}
                      required={field.required}
                      disabled={lockedChunkFields.has(String(field.key))}
                      placeholder="Choose"
                    />
                  </div>
                ) : field.key === "qcPerson" ? (
                  // Owner 11-Dec-2026: QC Person is the logged-in user, no dropdown.
                  <div key={String(field.key)} className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
                    <label className="font-bold text-black text-sm">{field.label}</label>
                    <input readOnly value={qcPersonName} className="w-full rounded border-2 border-slate-300 bg-slate-100 px-3 py-2 text-sm font-semibold text-black" title="QC Person is the logged-in user" />
                  </div>
                ) : field.key === "checkNo" ? (
                  <div key={String(field.key)} className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
                    <label className="font-bold text-black text-sm">
                      {field.label} {field.required ? <span className="text-red-600">*</span> : null}
                    </label>
                    <Select
                      options={field.key === "checkNo" ? CHECK_NO_OPTIONS : qcPersonOptions}
                      value={String(displayedForm[field.key] || "")}
                      onChange={(value) => setField(field.key, value)}
                      required={field.required}
                      disabled={lockedChunkFields.has(String(field.key))}
                      placeholder="Choose"
                    />
                  </div>
                ) : (
                  <FieldInput key={String(field.key)} field={field} value={field.key === "bqcNo" ? nextBqcNo : displayedForm[field.key]} onChange={setField} readOnly={lockedChunkFields.has(String(field.key))} />
                )
              )}
            </div>
          </section>
        ))}

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting || !canSubmit}
            className="flex min-w-[180px] items-center justify-center rounded bg-indigo-600 px-6 py-3 font-bold text-white transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {isSubmitting ? <Spinner size={24} className="text-white" /> : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

type BoardLineQcGroup = BoardLineQcCheck & {
  groupKey: string;
  chunks: BoardLineQcCheck[];
  chunkCount: number;
  qcPeople: string[];
  groupStatus: QcChunkStatus;
};

function groupBoardLineChecks(checks: BoardLineQcCheck[]): BoardLineQcGroup[] {
  const grouped = new Map<string, BoardLineQcCheck[]>();
  checks.forEach((row) => {
    const key = getQcGroupKey(row, "boardline");
    grouped.set(key, [...(grouped.get(key) || []), row]);
  });

  return Array.from(grouped.entries()).map(([groupKey, rawChunks]) => {
    const chunks = [...rawChunks].sort((a, b) => getChunkTimestamp(a) - getChunkTimestamp(b));
    const merged: Record<string, unknown> = { ...(chunks[0] || {}) };
    chunks.forEach((chunk) => {
      allFields.forEach((field) => {
        const value = chunk[field.key];
        if (value !== undefined && value !== null && String(value).trim() !== "") merged[field.key] = value;
      });
    });
    const qcPeople = uniqueOptions(chunks.map((chunk) => chunk.qcPerson));
    const groupStatus: QcChunkStatus = chunks.length > 0 && chunks.every((chunk) => chunk.chunkStatus === "Complete") ? "Complete" : "Draft";
    return {
      ...(merged as unknown as BoardLineQcCheck),
      id: `group:${groupKey}`,
      groupKey,
      chunks,
      chunkCount: chunks.length,
      qcPeople,
      groupStatus,
    };
  });
}

const masterColumns: FieldConfig[] = [
  { key: "timestamp", label: "Timestamp" },
  { key: "bqcNo", label: "BQC No" },
  { key: "jobNo", label: "Job No." },
  { key: "partyName", label: "Party Name" },
  { key: "itemName", label: "Item Name" },
  { key: "checkNo", label: "Check No." },
  { key: "standard", label: "Standard" },
  { key: "qcPerson", label: "QC Person" },
  { key: "erp", label: "ERP", readOnly: true },
  { key: "boardlineRemarks", label: "Remarks" },
  ...allFields.filter(
    (field) =>
      ![
        "timestamp",
        "bqcNo",
        "jobNo",
        "partyName",
        "itemName",
        "checkNo",
        "standard",
        "qcPerson",
        "erp",
        "boardlineRemarks",
        "whatsapp",
        "column19",
        "column20",
      ].includes(String(field.key))
  ),
];
const unsortedMasterColumnKeys = new Set<keyof BoardLineQcCheck>(["photo", "printingArtwork"]);
const compactMasterColumnKeys = new Set<keyof BoardLineQcCheck>([
  "timestamp",
  "bqcNo",
  "jobNo",
  "checkNo",
  "qcPerson",
  "erp",
]);

const wideMasterColumnKeys = new Set<keyof BoardLineQcCheck>([
  "partyName",
  "itemName",
  "standard",
  "boardlineRemarks",
  "systemAutoCorrection1",
  "systemAutoCorrection2",
  "systemAutoCorrection3",
  "systemAutoCorrection4",
  "systemAutoCorrection5",
  "csCheckWarning",
  "bgsmWarning",
  "previousCustomerComplaintWarning",
  "specialRemarks",
  "photo",
  "printingArtwork",
]);

function parseSortTime(value: unknown) {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function masterHeaderClass(key: keyof BoardLineQcCheck) {
  const base = "border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top";
  if (compactMasterColumnKeys.has(key)) return `${base} min-w-[96px] whitespace-nowrap`;
  if (wideMasterColumnKeys.has(key)) return `${base} min-w-[220px] max-w-[360px] whitespace-normal break-words leading-snug`;
  return `${base} min-w-[120px] whitespace-nowrap`;
}

function masterCellClass(key: keyof BoardLineQcCheck) {
  const base = "border border-black px-3 py-2 text-sm text-black align-top";
  if (compactMasterColumnKeys.has(key)) return `${base} min-w-[96px] whitespace-nowrap`;
  if (wideMasterColumnKeys.has(key)) return `${base} min-w-[220px] max-w-[360px] whitespace-normal break-words leading-snug`;
  return `${base} min-w-[120px] whitespace-nowrap`;
}

export function BoardLineQcMaster() {
  useQcTolerances(); // saved QC auto-correction tolerances for the calculations
  const [checks, setChecks, loading] = useData<BoardLineQcCheck>("boardline_qc_checks", []);
  const [settings] = useData<Setting>("settings", []);
  const [users] = useData<User>("users", []);
  const [productions] = useData<Production>("productions", []);
  const { findItemAcrossSources } = useOrderItemCatalog();
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [searchTerm, setSearchTerm] = useState("");
  const [jobFilter, setJobFilter] = useState(() => hashParam("job")); // ?job= from the Summary Sheet
  const [partyFilter, setPartyFilter] = useState("");
  const [qcPersonFilter, setQcPersonFilter] = useState("");
  const [warningFilter, setWarningFilter] = useState("All");
  const [itemFilter, setItemFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fromDateFilter, setFromDateFilter] = useState("");
  const [toDateFilter, setToDateFilter] = useState("");
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [editingRow, setEditingRow] = useState<BoardLineQcCheck | null>(null);
  const [editForm, setEditForm] = useState<Partial<BoardLineQcCheck>>({});
  useBoardlineContext(editForm, setEditForm); // CS check, last complaint, special remarks for the item
  const [editSelectedProductionId, setEditSelectedProductionId] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [historyGroup, setHistoryGroup] = useState<BoardLineQcGroup | null>(null);

  const editJobOptions = useMemo(
    () =>
      [...productions]
        .sort((a, b) => String(b.date || b.updateTimestamp || b.transactionNo || "").localeCompare(String(a.date || a.updateTimestamp || a.transactionNo || "")))
        .map((production) => {
          const item = findItemAcrossSources(String(production.itemId || production.npdId || ""), production.itemSource, production.erpCode || production.masterErp);
          const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo || production.id);
          const itemName = String((production as any).itemName || item?.name || production.itemId || "").trim();
          const partyName = String(production.companyName || item?.companyName || "").trim();
          const erp = String(production.erpCode || production.masterErp || item?.erp || "").trim();
          const labelParts = [jobNo, partyName, itemName, erp].filter(Boolean);
          return { value: String(production.id), label: labelParts.join(" | "), searchText: labelParts.join(" ") };
        }),
    [findItemAcrossSources, productions]
  );
  const editProductionById = useMemo(() => new Map(productions.map((production) => [String(production.id), production])), [productions]);

  const editQcPersonOptions = useMemo(() => {
    const active = users.filter((row) => row.status !== "Inactive" && row.name.trim()).map((row) => ({ value: row.name, label: row.name }));
    const current = String(editForm.qcPerson || "").trim();
    if (current && !active.some((option) => option.value === current)) active.unshift({ value: current, label: `${current} (Inactive)` });
    return active.sort((a, b) => a.label.localeCompare(b.label));
  }, [editForm.qcPerson, users]);

  const openEditToken = useRef(0);
  const openEdit = (row: BoardLineQcCheck, full?: any) => {
    const token = full ? openEditToken.current : ++openEditToken.current;
    setEditingRow(row);
    const selected = productions.find((production) => normalizeProductionJobNumber(production.transactionNo || production.jobCardNo) === normalizeProductionJobNumber(row.jobNo));
    setEditSelectedProductionId(String(selected?.id || ""));
    // Owner, 8-Dec-2026: an edited check is re-judged with the current Boardline QC Settings
    // and wording (and gets the CS / complaint / special-remarks lines below).
    // Only the warning texts are taken from the recalculation; every saved value stays as it is.
    // Old (migrated) checks whose achieved values cannot be rebuilt keep their old texts.
    const base: Partial<BoardLineQcCheck> = { ...row, timestamp: row.timestamp ? toLocalDatetimeInput(new Date(row.timestamp)) : "" };
    // Standard uses the item's OD (owner, 8-Dec-2026): refresh Height / Width / Length from NPD OD.
    if (selected) {
      const item = findItemAcrossSources(String(selected.itemId || selected.npdId || ""), selected.itemSource, selected.erpCode || selected.masterErp);
      const rawItem: any = item?.raw || {};
      const od = (...values: unknown[]) => { const value = toOptionalNumber(...values); return isNumber(value) && value > 0 ? value : ""; };
      const hOd = od(rawItem.hOd, rawItem.heightOd);
      const wOd = od(rawItem.wOd, rawItem.widthOd);
      const lOd = od(rawItem.lOd, rawItem.lengthOd);
      if (hOd !== "") base.heightOd = hOd;
      if (wOd !== "") base.width = wOd;
      if (lOd !== "") base.length = lOd;
    }
    if (full) Object.assign(base, withNpdOd(base as Record<string, any>, full));
    const recalculated = calculateBoardLineForm(base, settings[0]);
    const rebuilt = (["flapAchievedOs", "heightAchievedOs", "flapAchievedDs", "heightAchievedDs"] as const).every((key) => {
      const saved = (row as any)[key];
      return saved === undefined || saved === null || saved === "" || Number((recalculated as any)[key]) === Number(saved);
    });
    setEditForm(rebuilt ? {
      ...base,
      systemAutoCorrection1: recalculated.systemAutoCorrection1,
      systemAutoCorrection2: recalculated.systemAutoCorrection2,
      systemAutoCorrection3: recalculated.systemAutoCorrection3,
      systemAutoCorrection4: recalculated.systemAutoCorrection4,
      systemAutoCorrection5: recalculated.systemAutoCorrection5,
      bgsmWarning: recalculated.bgsmWarning,
      flapMinDs: recalculated.flapMinDs,
      flapMaxDs: recalculated.flapMaxDs,
      standard: recalculated.standard,
      flap: recalculated.flap,
      cuttingSizeRequired: recalculated.cuttingSizeRequired,
    } : { ...row, timestamp: base.timestamp });
    if (!full) {
      loadNpdFullRecord(row.erp || selected?.erpCode || selected?.masterErp).then((record) => {
        if (record && openEditToken.current === token) openEdit(row, record);
      });
    }
  };

  const handleEditJobSelect = (productionId: string) => {
    setEditSelectedProductionId(productionId);
    const production = editProductionById.get(productionId);
    if (!production) return;
    const item = findItemAcrossSources(String(production.itemId || production.npdId || ""), production.itemSource, production.erpCode || production.masterErp);
    const rawItem = item?.raw || {};
    const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo);
    const partyName = firstText(production.companyName, item?.companyName, rawItem.customerName, rawItem.customer);
    const itemName = firstText((production as any).itemName, item?.name, rawItem.itemName, rawItem.name);
    const erp = firstText(production.erpCode, production.masterErp, item?.erp, rawItem.erp, rawItem.erpCode);
    const ply = toOptionalNumber(production.ply, rawItem.ply, rawItem.noOfPly);
    const heightId = toOptionalNumber(rawItem.heightId, rawItem.hId, rawItem.height);
    const widthId = toOptionalNumber(rawItem.breadthId, rawItem.widthId, rawItem.wId, rawItem.width, rawItem.breadth);
    const lengthId = toOptionalNumber(rawItem.lengthId, rawItem.lId, rawItem.length);
    // Owner, 8-Dec-2026: Standard, flap and cutting size use the item's OD (NPD); only an item
    // without OD falls back to ID + ply.
    const odOr = (od: number | "", id: number | "", fallback: number | "") => (isNumber(od) && od > 0 ? od : isNumber(id) && isNumber(ply) ? id + ply : fallback);
    const height = odOr(toOptionalNumber(rawItem.hOd, rawItem.heightOd), heightId, toOptionalNumber(production.height));
    const width = odOr(toOptionalNumber(rawItem.wOd, rawItem.widthOd), widthId, toOptionalNumber(production.breadth));
    const length = odOr(toOptionalNumber(rawItem.lOd, rawItem.lengthOd), lengthId, toOptionalNumber(production.length));
    const part = firstText(rawItem.part, rawItem.noOfParts, production.noOfParts);
    const boardGsm = npdRequiredBoardGsm(rawItem);
    setEditForm((prev) => calculateBoardLineForm({ ...prev, jobNo, partyName, itemName, erp, heightOd: height, width, length, ply, part, typeOfFlute: firstText(production.flute, production.fluteType, rawItem.flute), boardGsm, sheetWeightGrams: toOptionalNumber(production.sheetWeight, rawItem.sheetWeightGrams, rawItem.calculatedWeightPerBox), planQty: toOptionalNumber(production.plannedQty, production.qty, rawItem.planQty, rawItem.orderQuantity), printingArtwork: firstText(rawItem.artwork, rawItem.artworkUpload, prev.printingArtwork) }, settings[0]));
    loadNpdFullRecord(erp).then((full) => {
      if (!full) return;
      setEditForm((prev) => (normalizeProductionJobNumber(prev.jobNo) === jobNo ? calculateBoardLineForm(withNpdOd(prev, full), settings[0]) : prev));
    });
  };

  const updateEditField = (key: keyof BoardLineQcCheck, value: string | number | "") => {
    setEditForm((prev) => calculateBoardLineForm({ ...prev, [key]: value }, settings[0]));
  };

  const saveEdit = async () => {
    const filledFields = getChunkFilledFields(editForm as Record<string, unknown>, [...BOARDLINE_CHUNK_FIELD_KEYS]);
    if (!editingRow || !hasFormValue(editForm.jobNo) || !hasFormValue(editForm.checkNo) || filledFields.length === 0) {
      alert("Job No., Check No., and at least one QC field are required.");
      return;
    }
    setIsSaving(true);
    try {
      const updatedBy = currentUserDisplayName(user);
      const updated = buildPayload({
        ...editForm,
        checkNo: String(editForm.checkNo || "").trim(),
        qcPerson: String(editForm.qcPerson || "").trim(),
        qcFormType: editForm.qcFormType || "boardline",
        groupKey: editForm.groupKey || createQcGroupKey("boardline", editForm.jobNo, editForm.checkNo),
        chunkNo: editForm.chunkNo || 1,
        chunkStatus: editForm.chunkStatus || "Draft",
        filledFields,
        createdBy: editForm.createdBy || updatedBy,
        createdTimestamp: editForm.createdTimestamp || new Date().toISOString(),
      }, updatedBy, settings[0], editingRow.id);
      await setChecks((prev) => prev.map((row) => (row.id === editingRow.id ? updated : row)));
      setEditingRow(null);
      setEditForm({});
      setEditSelectedProductionId("");
    } finally {
      setIsSaving(false);
    }
  };

  const toggleGroupStatus = async (group: BoardLineQcGroup) => {
    if (!canManage) return;
    const nextStatus: QcChunkStatus = group.groupStatus === "Complete" ? "Draft" : "Complete";
    const updatedBy = currentUserDisplayName(user);
    const updateTimestamp = new Date().toISOString();
    await setChecks((prev) => prev.map((row) => getQcGroupKey(row, "boardline") === group.groupKey ? { ...row, chunkStatus: nextStatus, updatedBy, updateTimestamp } : row));
  };

  useEffect(() => {
    setPage(1);
  }, [searchTerm, jobFilter, partyFilter, qcPersonFilter, warningFilter, itemFilter, erpFilter, statusFilter, fromDateFilter, toDateFilter, pageSize]);

  const filterOptions = useMemo(
    () => ({
      jobs: uniqueOptions(checks.map((row) => row.jobNo)),
      parties: uniqueOptions(checks.map((row) => row.partyName)),
      qcPeople: uniqueOptions(checks.map((row) => row.qcPerson)),
      items: uniqueOptions(checks.map((row) => row.itemName)),
      erps: uniqueOptions(checks.map((row) => row.erp)),
    }),
    [checks]
  );

  const filteredGroups = useMemo(() => {
    const filteredChunks = [...checks]
      .sort((a, b) => {
        const timeA = new Date(a.timestamp || "").getTime() || 0;
        const timeB = new Date(b.timestamp || "").getTime() || 0;
        return timeB - timeA;
      })
      .filter((row) => {
        const warning = hasAnyWarning([
          row.systemAutoCorrection1,
          row.systemAutoCorrection2,
          row.systemAutoCorrection3,
          row.systemAutoCorrection4,
          row.systemAutoCorrection5,
        ]);
        if (jobFilter && String(row.jobNo) !== jobFilter) return false;
        if (partyFilter && String(row.partyName) !== partyFilter) return false;
        if (qcPersonFilter && String(row.qcPerson) !== qcPersonFilter) return false;
        if (itemFilter && String(row.itemName) !== itemFilter) return false;
        if (erpFilter && String(row.erp) !== erpFilter) return false;
        if (fromDateFilter || toDateFilter) {
          const day = qcLocalDateKey(row.timestamp);
          if (!day) return false;
          if (fromDateFilter && day < fromDateFilter) return false;
          if (toDateFilter && day > toDateFilter) return false;
        }
        if (warningFilter === "With Warning" && !warning) return false;
        if (warningFilter === "No Warning" && warning) return false;
        return true;
      });
    const groups = groupBoardLineChecks(filteredChunks);
    return statusFilter ? groups.filter((group) => group.groupStatus === statusFilter) : groups;
  }, [checks, jobFilter, partyFilter, qcPersonFilter, warningFilter, itemFilter, erpFilter, statusFilter, fromDateFilter, toDateFilter]);
  // Search: only the table columns, as shown (Date, master columns, Chunks, Status, QC People).
  const rows = useTableSearch(filteredGroups, searchTerm, (row) => [
    formatDate(row.timestamp),
    ...masterColumns.map((column) => (column.key === "timestamp" ? formatTime(row.timestamp) : displayValue(row[column.key]))),
    row.chunkCount,
    row.groupStatus,
    row.qcPeople.join(", ") || "-",
  ]);

  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(rows, (row, key) => {
    if (key === "__date") return row.timestamp;
    if (key === "timestamp") return parseSortTime(row.timestamp);
    if (key === "__chunks") return row.chunkCount;
    if (key === "__status") return row.groupStatus;
    if (key === "__qcPeople") return row.qcPeople.join(", ") || "-";
    return displayValue((row as any)[key]);
  });

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6 text-black">
      <div className="border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Board Line QC Master</h2>
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Job No</span><Select compact value={jobFilter} onChange={setJobFilter} options={filterOptions.jobs.map((value) => ({ value, label: value }))} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Party</span><Select compact value={partyFilter} onChange={setPartyFilter} options={filterOptions.parties.map((value) => ({ value, label: value }))} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={filterOptions.items.map((value) => ({ value, label: value }))} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">ERP</span><Select compact value={erpFilter} onChange={setErpFilter} options={filterOptions.erps.map((value) => ({ value, label: value }))} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">QC Person</span><Select compact value={qcPersonFilter} onChange={setQcPersonFilter} options={filterOptions.qcPeople.map((value) => ({ value, label: value }))} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Warning</span><Select compact value={warningFilter === "All" ? "" : warningFilter} onChange={(value) => setWarningFilter(value || "All")} options={[{ value: "With Warning", label: "With Warning" }, { value: "No Warning", label: "No Warning" }]} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Status</span><Select compact value={statusFilter} onChange={setStatusFilter} options={[{ value: "Draft", label: "Draft" }, { value: "Complete", label: "Complete" }]} placeholder="All" /></div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2"><label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">From Date</span><input type="date" value={fromDateFilter} max={toDateFilter || undefined} onChange={(e) => setFromDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label><label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">To Date</span><input type="date" value={toDateFilter} min={fromDateFilter || undefined} onChange={(e) => setToDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label></div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">{(searchTerm.trim() || jobFilter || partyFilter || qcPersonFilter || warningFilter !== "All" || itemFilter || erpFilter || statusFilter || fromDateFilter || toDateFilter) ? <button type="button" onClick={() => { setSearchTerm(""); setJobFilter(""); setPartyFilter(""); setQcPersonFilter(""); setWarningFilter("All"); setItemFilter(""); setErpFilter(""); setStatusFilter(""); setFromDateFilter(""); setToDateFilter(""); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}<button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button></div>
      </div>

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table data-table-pagination-external="true" className="min-w-full border-collapse divide-y divide-black border border-black">
          <thead className="bg-slate-100">
            <tr>
              <th className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top min-w-[110px] whitespace-nowrap"><SortHeader label="Date" sortKey="__date" sort={sort} onToggle={toggleSort} align="left" /></th>
              {masterColumns.map((column) => (
                <th key={String(column.key)} className={masterHeaderClass(column.key)}>
                  {unsortedMasterColumnKeys.has(column.key) ? column.label : <SortHeader label={column.label} sortKey={String(column.key)} sort={sort} onToggle={toggleSort} align="left" />}
                </th>
              ))}
              <th className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top whitespace-nowrap"><SortHeader label="Chunks" sortKey="__chunks" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top whitespace-nowrap"><SortHeader label="Status" sortKey="__status" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top min-w-[160px]"><SortHeader label="QC People" sortKey="__qcPeople" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black bg-white">
            {loading ? (
              <tr><td colSpan={masterColumns.length + 5} className="px-6 py-8 text-center text-black">Loading QC checks...</td></tr>
            ) : pagedRows.length === 0 ? (
              <tr><td colSpan={masterColumns.length + 5} className="h-16" aria-label="No records" /></tr>
            ) : (
              pagedRows.map((row) => (
                <tr key={row.id} className="divide-x divide-black transition-colors hover:bg-slate-50">
                  <td className="border border-black px-3 py-2 text-sm text-black align-top min-w-[110px] whitespace-nowrap">{formatDate(row.timestamp)}</td>
                  {masterColumns.map((column) => (
                    <td key={String(column.key)} className={masterCellClass(column.key)}>
                      {column.key === "timestamp" ? formatTime(row.timestamp) : displayValue(row[column.key])}
                    </td>
                  ))}
                  <td className="border border-black px-3 py-2 text-sm text-black align-top">{row.chunkCount}</td>
                  <td className="border border-black px-3 py-2 text-sm font-bold text-black align-top">{row.groupStatus}</td>
                  <td className="border border-black px-3 py-2 text-sm text-black align-top">{row.qcPeople.join(", ") || "-"}</td>
                  <td className="border border-black px-3 py-2 text-sm text-black align-top whitespace-nowrap">
                    <div className="flex flex-wrap gap-1">
                      <button type="button" onClick={() => setHistoryGroup(row)} className="rounded border border-black px-2 py-1 font-bold">History</button>
                      {canManage ? <button type="button" onClick={() => openEdit(row.chunks[row.chunks.length - 1])} className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 font-bold text-white"><Edit size={14} />Edit</button> : null}
                      {canManage ? <button type="button" onClick={() => void toggleGroupStatus(row)} className="rounded bg-emerald-700 px-2 py-1 font-bold text-white">{row.groupStatus === "Complete" ? "Reopen" : "Complete"}</button> : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 p-1 text-sm">
        <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))} aria-label="Rows per page" className="rounded border border-black p-1 text-sm">
          {[10, 25, 50, 100].map((value) => <option key={value} value={value}>{value} / page</option>)}
        </select>
        <span className="font-black" title="Total">{rows.length}</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage <= 1} className="rounded border border-black px-3 py-1 font-bold disabled:opacity-50" aria-label="Previous page" title="Previous page">&#8249;</button>
          <span>{currentPage} / {totalPages}</span>
          <button type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={currentPage >= totalPages} className="rounded border border-black px-3 py-1 font-bold disabled:opacity-50" aria-label="Next page" title="Next page">&#8250;</button>
        </div>
      </div>
      {editingRow ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Edit Board Line QC">
          <div className="max-h-[90vh] w-full max-w-6xl overflow-y-auto rounded border-2 border-black bg-white p-5 text-black shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-black pb-3">
              <h3 className="text-lg font-black uppercase">Edit Board Line QC</h3>
              <button type="button" onClick={() => setEditingRow(null)} className="rounded border border-black px-3 py-1 font-bold">Close</button>
            </div>
            {formSections.map((section) => (
              <section key={section.title} className="mb-6 space-y-3">
                <h4 className="border-b border-black pb-1 text-sm font-black uppercase tracking-wide">{section.title}</h4>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {section.fields.map((field) => {
                    const label = <label className="font-bold text-black text-sm">{field.label} {field.required ? <span className="text-red-600">*</span> : null}</label>;
                    if (field.key === "jobNo") return <div key={String(field.key)} className="flex flex-col space-y-1">{label}<Select options={[...editJobOptions, ...(editForm.jobNo && (!editSelectedProductionId || !editJobOptions.some((option) => option.value === editSelectedProductionId)) ? [{ value: editSelectedProductionId || "__legacy__", label: String(editForm.jobNo) }] : [])]} value={editSelectedProductionId || (editForm.jobNo ? "__legacy__" : "")} onChange={handleEditJobSelect} required placeholder="Search and select job no..." wrapLabels /></div>;
                    if (field.key === "qcPerson") return <div key={String(field.key)} className="flex flex-col space-y-1">{label}<input readOnly value={String(editForm.qcPerson || "")} className="w-full rounded border-2 border-slate-300 bg-slate-100 px-3 py-2 text-sm font-semibold text-black" title="QC Person is the logged-in user" /></div>;
                    if (field.key === "checkNo" || field.key === "typeOfFlute") return <div key={String(field.key)} className="flex flex-col space-y-1">{label}<Select options={field.key === "checkNo" ? [...CHECK_NO_OPTIONS, ...(editForm.checkNo && !CHECK_NO_OPTIONS.some((option) => option.value === String(editForm.checkNo)) ? [{ value: String(editForm.checkNo), label: `${editForm.checkNo} (Legacy)` }] : [])] : field.key === "typeOfFlute" ? FLUTE_OPTIONS : editQcPersonOptions} value={String(editForm[field.key] || "")} onChange={(value) => updateEditField(field.key, value)} required={field.required} placeholder="Choose" /></div>;
                    return <FieldInput key={String(field.key)} field={field} value={editForm[field.key]} onChange={updateEditField} />;
                  })}
                </div>
              </section>
            ))}
            <div className="mt-5 flex justify-end gap-2 border-t border-black pt-4">
              <button type="button" onClick={() => setEditingRow(null)} className="rounded border border-black px-4 py-2 font-bold">Cancel</button>
              <button type="button" onClick={saveEdit} disabled={isSaving || !hasFormValue(editForm.jobNo) || !hasFormValue(editForm.checkNo) || getChunkFilledFields(editForm as Record<string, unknown>, [...BOARDLINE_CHUNK_FIELD_KEYS]).length === 0} className="rounded bg-indigo-600 px-4 py-2 font-bold text-white disabled:opacity-50">{isSaving ? "Saving..." : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {historyGroup ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Board Line QC chunk history">
          <div className="max-h-[85vh] w-full max-w-5xl overflow-y-auto rounded border-2 border-black bg-white p-5 text-black shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-black pb-3">
              <h3 className="text-lg font-black uppercase">Chunk History · Job {displayValue(historyGroup.jobNo)} · Check {displayValue(historyGroup.checkNo)}</h3>
              <button type="button" onClick={() => setHistoryGroup(null)} className="rounded border border-black px-3 py-1 font-bold">Close</button>
            </div>
            <div className="space-y-3">
              {historyGroup.chunks.map((chunk) => (
                <div key={chunk.id} className="rounded border border-black p-3">
                  <div className="flex flex-wrap justify-between gap-2 font-bold">
                    <span>Chunk {chunk.chunkNo || "Legacy"} · {chunk.qcPerson || "-"}</span>
                    <span>{chunk.chunkStatus || "Draft"} · {formatDate(chunk.updateTimestamp || chunk.timestamp)}</span>
                  </div>
                  <div className="mt-2 text-sm">Fields: {chunk.filledFields?.join(", ") || "Legacy record / fields not tagged"}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}





