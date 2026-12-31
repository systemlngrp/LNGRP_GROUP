import { getQcTolerances, printingTolerance, useQcTolerances } from "../lib/qcTolerances";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Edit, Search } from "lucide-react";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { ColorMaster, PrintingQcCheck, Production, Setting, User } from "../types";
import { formatDate, formatTime } from "../lib/utils";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { normalizeProductionJobNumber } from "../lib/jobNumber";
import { calculateSamplingPlanQty } from "../lib/samplingPlanQty";
import { createQcGroupKey, getChunkFilledFields, getChunkTimestamp, getQcGroupKey, nextQcChunkNo, type QcChunkStatus } from "../lib/qcChunks";
// ?param= from the URL (HashRouter: the query sits after "#/path?").
const hashParam = (name: string) => { try { return new URLSearchParams(window.location.hash.split("?")[1] || "").get(name) || ""; } catch { return ""; } };

type FieldType = "text" | "number" | "textarea" | "datetime-local";

type FieldConfig = {
  key: keyof PrintingQcCheck;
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

const numberFields = new Set<keyof PrintingQcCheck>([
  "lengthId",
  "widthId",
  "heightId",
  "boardThicknessBefore",
  "boardThickness",
  "csStandard",
  "csAchieved",
  "bsStandard",
  "bsAchieved",
  "boxWeightGrams",
  "lengthSpec",
  "widthSpec",
  "heightSpec",
  "qcMasterCsSpec",
  "npdSheetCsSpec",
  "qcMasterBsSpec",
  "npdSheetBsSpec",
  "planQty",
  "samplingPlanQty",
]);

const sections: FieldSection[] = [
  {
    title: "Job Details",
    fields: [
      { key: "timestamp", label: "Timestamp", type: "datetime-local" },
      { key: "pqcNo", label: "PQC No", readOnly: true },
      { key: "jobNo", label: "Job No.", required: true },
      { key: "partyName", label: "Party Name" },
      { key: "itemName", label: "Item Name", wide: true },
      { key: "erp", label: "ERP", readOnly: true },
      { key: "checkNo", label: "Check No.", required: true },
      { key: "qcPerson", label: "QC Person" },
    ],
  },
  {
    title: "Box Size",
    fields: [
      { key: "standardBoxSize", label: "Standard Box Size (L x W x H)", readOnly: true },
      { key: "ply", label: "Ply", readOnly: true },
      { key: "boxSizeAchieved", label: "Box Size Achieved (L x W x H)" },
      { key: "lengthId", label: "LENGTH (ID)", type: "number" },
      { key: "widthId", label: "WIDTH (ID)", type: "number" },
      { key: "heightId", label: "HEIGHT (ID)", type: "number" },
      { key: "lengthSpec", label: "LENGTH (spec)", type: "number", readOnly: true },
      { key: "widthSpec", label: "WIDTH (spec)", type: "number", readOnly: true },
      { key: "heightSpec", label: "HEIGHT (spec)", type: "number", readOnly: true },
    ],
  },
  {
    title: "Strength And Weight",
    fields: [
      { key: "boardThicknessBefore", label: "Board Thickness (Before)", type: "number" },
      { key: "boardThickness", label: "Board Thickness", type: "number" },
      { key: "csStandard", label: "CS (Standard)", type: "number" },
      { key: "csAchieved", label: "CS Achieved", type: "number" },
      { key: "bsStandard", label: "BS (Standard)", type: "number" },
      { key: "bsAchieved", label: "BS Achieved", type: "number" },
      { key: "boxWeightGrams", label: "Box weight (Grams)", type: "number" },
      { key: "operatorName", label: "Operator Name" },
      { key: "qcMasterCsSpec", label: "QC Master CS (spec)", type: "number" },
      { key: "npdSheetCsSpec", label: "NPD Sheet CS (spec)", type: "number" },
      { key: "qcMasterBsSpec", label: "QC Master BS (spec)", type: "number" },
      { key: "npdSheetBsSpec", label: "NPD Sheet BS (spec)", type: "number" },
    ],
  },
  {
    title: "Printing",
    fields: [
      { key: "printingColor1Standard", label: "Printing Color 1 (Standard)", readOnly: true },
      { key: "colour1Actual", label: "Colour 1 (Actual)" },
      { key: "printingColour2Standard", label: "Printing Colour 2 (Standard)", readOnly: true },
      { key: "colour2Actual", label: "Colour 2 (Actual)" },
      { key: "printingColour3Standard", label: "Printing Colour 3 (Standard)", readOnly: true },
      { key: "colour3Actual", label: "Colour 3 (Actual)" },
      { key: "lotNoPrinted", label: "Lot No Printed" },
      { key: "standardArtwork", label: "STANDARD ARTWORK", type: "textarea", wide: true, readOnly: true },
    ],
  },
  {
    title: "System Auto-Correction",
    fields: [
      { key: "systemAutoCorrection1", label: "System Auto-Correction:", readOnly: true },
      { key: "systemAutoCorrection2", label: "System Auto-Correction:-", readOnly: true },
      { key: "systemAutoCorrection3", label: "System Auto-Correction:--", readOnly: true },
    ],
  },
  {
    title: "Remarks And References",
    fields: [
      { key: "previousCustomerComplaintWarning", label: "WARNING - (Previous Customer Complained)", type: "textarea", wide: true },
      { key: "photo", label: "PHOTO", type: "textarea", wide: true },
      { key: "planQty", label: "Plan Qty", type: "number", readOnly: true },
      { key: "samplingPlanQty", label: "Sampling Plan Qty", type: "number", readOnly: true },
      { key: "samplingCheckNo", label: "Check No", readOnly: true },
    ],
  },
];

const PRINTING_CHUNK_FIELD_KEYS = [
  "lengthId",
  "widthId",
  "heightId",
  "boardThickness",
  "csAchieved",
  "bsAchieved",
  "boxWeightGrams",
  "colour1Actual",
  "colour2Actual",
  "colour3Actual",
  "operatorName",
  "lotNoPrinted",
] as const;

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
    title: "Box Size",
    fields: [
      { key: "lengthId", label: "LENGTH (ID)", type: "number" },
      { key: "widthId", label: "WIDTH (ID)", type: "number" },
      { key: "heightId", label: "HEIGHT (ID)", type: "number" },
    ],
  },
  {
    title: "Printing Details",
    fields: [
      { key: "boardThickness", label: "Board Thickness", type: "number" },
      { key: "csAchieved", label: "CS Achieved", type: "number" },
      { key: "bsAchieved", label: "BS Achieved", type: "number" },
      { key: "boxWeightGrams", label: "Box weight (Grams)", type: "number" },
      { key: "colour1Actual", label: "Colour 1 (Actual)" },
      { key: "colour2Actual", label: "Colour 2 (Actual)" },
      { key: "colour3Actual", label: "Colour 3 (Actual)" },
      { key: "operatorName", label: "Operator Name" },
      { key: "lotNoPrinted", label: "Lot No Printed" },
    ],
  },
];

function hasFormValue(value: unknown) {
  return value !== null && value !== undefined && String(value).trim() !== "";
}


function toLocalDatetimeInput(date: Date) {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function createInitialForm(): Partial<PrintingQcCheck> {
  return {
    timestamp: toLocalDatetimeInput(new Date()),
    jobNo: "",
    partyName: "",
    itemName: "",
    checkNo: "",
    qcPerson: "",
    pqcNo: "",
  };
}

function currentUserDisplayName(user: { name?: string; email?: string; userId?: string } | null | undefined) {
  return String(user?.name || user?.email || user?.userId || "System User").trim();
}

function nextQcNo<T extends object>(rows: T[], key: keyof T, prefix: string) {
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

function toFiniteNumber(value: unknown): number | "" {
  if (value === null || value === undefined || value === "") return "";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : "";
}

function toOptionalNumber(...values: unknown[]) {
  for (const value of values) {
    const parsed = toFiniteNumber(value);
    if (parsed !== "") return parsed;
  }
  return "";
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

function buildBoxSize(length: number | "", width: number | "", height: number | "") {
  if (!isNumber(length) || !isNumber(width) || !isNumber(height)) return "";
  return `${length} x ${width} x ${height}`;
}

function parseBoxSize(value: unknown): [number | "", number | "", number | ""] {
  const parts = String(value || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .split("x")
    .map((part) => toFiniteNumber(part));
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""];
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function displayValue(value: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function calculatePrintingQcForm(form: Partial<PrintingQcCheck>, settings?: Setting): Partial<PrintingQcCheck> {
  const qcPerson = String(form.qcPerson || "").trim();
  const lengthId = toFiniteNumber(form.lengthId);
  const widthId = toFiniteNumber(form.widthId);
  const heightId = toFiniteNumber(form.heightId);
  const lengthSpec = toFiniteNumber(form.lengthSpec);
  const widthSpec = toFiniteNumber(form.widthSpec);
  const heightSpec = toFiniteNumber(form.heightSpec);
  const csAchieved = toFiniteNumber(form.csAchieved);
  const bsAchieved = toFiniteNumber(form.bsAchieved);
  const csStandard = toFiniteNumber(form.csStandard);
  const bsStandard = toFiniteNumber(form.bsStandard);
  const planQty = toFiniteNumber(form.planQty);
  const samplingPlanQty = calculateSamplingPlanQty(planQty, settings);
  const samplingCheckNo = String(form.checkNo || "").trim() && samplingPlanQty !== "" ? `${String(form.checkNo).trim()} / ${samplingPlanQty}` : "";
  const colour1Expected = normalizeText(form.printingColor1Standard);
  const colour1Actual = normalizeText(form.colour1Actual);
  const colour2Expected = normalizeText(form.printingColour2Standard);
  const colour2Actual = normalizeText(form.colour2Actual);
  const colour3Expected = normalizeText((form as any).printingColour3Standard);
  const colour3Actual = normalizeText((form as any).colour3Actual);
  const hasBoxInputs =
    qcPerson !== "" &&
    isNumber(lengthId) &&
    isNumber(widthId) &&
    isNumber(heightId) &&
    isNumber(lengthSpec) &&
    isNumber(widthSpec) &&
    isNumber(heightSpec);
  const hasStrengthInputs = qcPerson !== "" && isNumber(csAchieved) && isNumber(bsAchieved) && isNumber(csStandard) && isNumber(bsStandard);
  // Tolerances from Printing QC Settings (blank = no warning).
  const tolerances = getQcTolerances();
  const ptolOf = (key: string) => printingTolerance(tolerances, key, form.ply);
  const ptol = { length: ptolOf("length"), width: ptolOf("width"), height: ptolOf("height"), cs: ptolOf("cs"), bs: ptolOf("bs") };
  const outside = (value: number, target: number, tolerance: number | null) => tolerance !== null && (value < target - tolerance || value > target + tolerance);
  const colourWarnings = [
    qcPerson !== "" && colour1Expected !== "" && colour1Actual !== "" && colour1Expected !== colour1Actual ? `${qcPerson} - Wrong Printing Colour 1` : "",
    qcPerson !== "" && colour2Expected !== "" && colour2Actual !== "" && colour2Expected !== colour2Actual ? `${qcPerson} - Wrong Printing Colour 2` : "",
    qcPerson !== "" && colour3Expected !== "" && colour3Actual !== "" && colour3Expected !== colour3Actual ? `${qcPerson} - Wrong Printing Colour 3` : "",
  ].filter(Boolean);

  return {
    ...form,
    lengthId,
    widthId,
    heightId,
    standardBoxSize: buildBoxSize(lengthSpec, widthSpec, heightSpec) || String(form.standardBoxSize || ""),
    boxSizeAchieved: buildBoxSize(lengthId, widthId, heightId),
    samplingPlanQty,
    samplingCheckNo,
    // Owner, 7-Dec-2026: same wording as Boardline QC — "<QC person> - Length High, Height Low";
    // "<QC person> - CS Lower by 12 (Required 200 - Actual 188)".
    systemAutoCorrection1: (() => {
      if (!hasBoxInputs) return "";
      const parts = ([["Length", lengthId, lengthSpec, ptol.length], ["Width", widthId, widthSpec, ptol.width], ["Height", heightId, heightSpec, ptol.height]] as const)
        .filter(([, actual, target, tolerance]) => outside(actual as number, target as number, tolerance))
        .map(([label, actual, target]) => `${label} ${(actual as number) > (target as number) ? "High" : "Low"}`);
      return parts.length ? `${qcPerson} - ${parts.join(", ")}` : "";
    })(),
    systemAutoCorrection2: (() => {
      if (!hasStrengthInputs) return "";
      const fmt = (value: number) => Number(Math.abs(value).toFixed(2)).toString();
      const parts = ([["CS", csAchieved, csStandard, ptol.cs], ["BS", bsAchieved, bsStandard, ptol.bs]] as const)
        .filter(([, actual, target, tolerance]) => outside(actual as number, target as number, tolerance))
        .map(([label, actual, target]) => `${label} ${(actual as number) > (target as number) ? "Higher" : "Lower"} by ${fmt((actual as number) - (target as number))} (Required ${fmt(target as number)} - Actual ${fmt(actual as number)})`);
      return parts.length ? `${qcPerson} - ${parts.join(" | ")}` : "";
    })(),
    systemAutoCorrection3: colourWarnings.join(" | "),
  };
}

function buildPayload(form: Partial<PrintingQcCheck>, updatedBy: string, setting?: Setting, existingId?: string): PrintingQcCheck {
  const calculatedForm = calculatePrintingQcForm(form, setting);
  const timestampInput = String(calculatedForm.timestamp || "").trim();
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

  return payload as unknown as PrintingQcCheck;
}

function FieldInput({
  field,
  value,
  onChange,
  readOnly = false,
}: {
  field: FieldConfig;
  value: unknown;
  onChange: (key: keyof PrintingQcCheck, value: string | number | "") => void;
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

// Owner 12-Dec-2026: Operator Name = active users with Role "Operator". A saved name that no longer
// qualifies (edit) is kept and marked, so old records keep their operator.
function operatorUserOptions(users: Array<{ name: string; role?: string; status?: string }>, current = "") {
  const options = users
    .filter((row) => row.status !== "Inactive" && String(row.role || "").trim().toLowerCase() === "operator" && row.name.trim())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => ({ value: row.name, label: row.name }));
  const saved = current.trim();
  if (saved && !options.some((option) => option.value === saved)) {
    const user = users.find((row) => row.name === saved);
    options.unshift({ value: saved, label: `${saved} (${user && user.status !== "Inactive" ? "Not Operator" : "Inactive"})` });
  }
  return options;
}

export function PrintingQcForm() {
  useQcTolerances(); // saved QC auto-correction tolerances for the calculations
  const [checks, , , checksApi] = useData<PrintingQcCheck>("printing_qc_checks", []);
  const [settings] = useData<Setting>("settings", []);
  const [productions] = useData<Production>("productions", []);
  const [colors] = useData<ColorMaster>("printing_color_masters", []); // NPD Printing Colour Master
  const [users] = useData<User>("users", []);
  const { findItemAcrossSources } = useOrderItemCatalog();
  const { user } = useAuth();
  const [form, setForm] = useState<Partial<PrintingQcCheck>>(createInitialForm);
  const [selectedProductionId, setSelectedProductionId] = useState("");
  const [editedChunkFields, setEditedChunkFields] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const qcPersonName = currentUserDisplayName(user);
  const existingGroup = useMemo(() => {
    if (!hasFormValue(form.jobNo) || !hasFormValue(form.checkNo)) return null;
    const groupKey = createQcGroupKey("printing", form.jobNo, form.checkNo);
    return groupPrintingChecks(checks).find((group) => group.groupKey === groupKey) || null;
  }, [checks, form.jobNo, form.checkNo]);
  const lockedChunkFields = useMemo(() => {
    const fields = new Set<string>();
    PRINTING_CHUNK_FIELD_KEYS.forEach((field) => {
      const value = existingGroup?.[field];
      if (value === undefined || value === null || value === "") return;
      const numericValue = numberFields.has(field as keyof PrintingQcCheck);
      if (numericValue ? Number(value) > 0 : String(value).trim() !== "") fields.add(field);
    });
    return fields;
  }, [existingGroup]);
  const displayedForm = useMemo(() => {
    if (!existingGroup) return form;
    const merged = { ...form } as Partial<PrintingQcCheck>;
    PRINTING_CHUNK_FIELD_KEYS.forEach((field) => {
      if (editedChunkFields.has(field)) return;
      const key = field as keyof PrintingQcCheck;
      if (existingGroup[key] !== undefined && existingGroup[key] !== null && existingGroup[key] !== "") merged[key] = existingGroup[key] as never;
    });
    return merged;
  }, [existingGroup, form, editedChunkFields]);
  const nextPqcNo = useMemo(() => nextQcNo(checks, "pqcNo", "PQC"), [checks]);
  const qcPersonOptions = useMemo(() => {
    const active = users.filter((row) => row.status !== "Inactive" && row.name.trim()).map((row) => ({ value: row.name, label: row.name }));
    const current = String(form.qcPerson || "").trim();
    if (current && !active.some((option) => option.value === current)) active.unshift({ value: current, label: `${current} (Inactive)` });
    return active.sort((a, b) => a.label.localeCompare(b.label));
  }, [form.qcPerson, users]);
  const colorOptions = useMemo(
    () => uniqueOptions([...colors.map((color) => color.name), String(form.printingColor1Standard || ""), String(form.printingColour2Standard || ""), String((form as any).printingColour3Standard || "")]).map((name) => ({ value: name, label: name })),
    [colors, form.printingColor1Standard, form.printingColour2Standard, (form as any).printingColour3Standard]
  );
  // Owner 12-Dec-2026: Operator Name lists only active users with Role = Operator.
  const operatorOptions = useMemo(() => operatorUserOptions(users), [users]);

  useEffect(() => {
    setForm((prev) => calculatePrintingQcForm({ ...prev, qcPerson: qcPersonName, pqcNo: nextPqcNo }, settings[0]));
  }, [qcPersonName, nextPqcNo]);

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
        .filter((production) => production.status !== "Cancelled" && production.status !== "Completed" && String(production.closeBy || "").trim().toLowerCase() !== "yes" && !production.closeDate && !production.cancelTimestamp)
        .sort((a, b) =>
          String(b.date || b.updateTimestamp || b.transactionNo || "").localeCompare(String(a.date || a.updateTimestamp || a.transactionNo || ""))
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

  const setField = (key: keyof PrintingQcCheck, value: string | number | "") => {
    if (key === "checkNo") setEditedChunkFields(new Set());
    if (PRINTING_CHUNK_FIELD_KEYS.includes(key as typeof PRINTING_CHUNK_FIELD_KEYS[number])) {
      setEditedChunkFields((prev) => new Set(prev).add(String(key)));
    }
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "checkNo" && String(prev.checkNo || "") !== String(value || "")) {
        PRINTING_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
      }
      return calculatePrintingQcForm(next, settings[0]);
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
        PRINTING_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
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
    const lengthSpec = toOptionalNumber(production.length, rawItem.lOd, rawItem.length);
    const widthSpec = toOptionalNumber(production.breadth, rawItem.wOd, rawItem.width, rawItem.breadth);
    const heightSpec = toOptionalNumber(production.height, rawItem.hOd, rawItem.height);
    const csSpec = toOptionalNumber(rawItem.cs, rawItem.compressionStrength, rawItem.csStandard);
    const bsSpec = toOptionalNumber(production.brustingStrengthReq, rawItem.bs, rawItem.burstingStrength, rawItem.bsStandard);
    const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo);
    const partyName = firstText(production.companyName, item?.companyName, rawItem.customerName, rawItem.customer);
    const itemName = firstText((production as any).itemName, item?.name, rawItem.itemName, rawItem.name);
    const erp = firstText(production.erpCode, production.masterErp, item?.erp, rawItem.erp, rawItem.erpCode);
    const color1 = firstText(production.color1, rawItem.printingColour1, rawItem.color1);
    const color2 = firstText(production.color2, rawItem.printingColour2, rawItem.color2);
    const color3 = firstText((production as any).color3, rawItem.printingColour3, rawItem.color3);

    setForm((prev) => {
      const next = {
        ...prev,
        jobNo,
        checkNo: String(prev.checkNo || ""),
        partyName,
        itemName,
        erp,
        lengthSpec,
        widthSpec,
        heightSpec,
        standardBoxSize: buildBoxSize(lengthSpec, widthSpec, heightSpec),
        ply: toOptionalNumber(production.ply, rawItem.ply, rawItem.noOfPly),
        csStandard: csSpec,
        bsStandard: bsSpec,
        qcMasterCsSpec: csSpec,
        npdSheetCsSpec: csSpec,
        qcMasterBsSpec: bsSpec,
        npdSheetBsSpec: bsSpec,
        boxWeightGrams: toOptionalNumber(production.weightPerPcSetReq, production.sheetWeight, rawItem.boxWeightGrams),
        printingColor1Standard: color1,
        printingColour2Standard: color2,
        printingColour3Standard: color3,
        standardArtwork: firstText(rawItem.artwork, rawItem.artworkUpload, rawItem.standardArtwork),
        planQty: toOptionalNumber(production.plannedQty, production.qty),
      };
      PRINTING_CHUNK_FIELD_KEYS.forEach((field) => { next[field] = ""; });
      return calculatePrintingQcForm(next, settings[0]);
    });
    setEditedChunkFields(new Set());
  };

  const canSubmit =
    hasFormValue(form.jobNo) &&
    hasFormValue(form.checkNo) &&
    getChunkFilledFields(form as Record<string, unknown>, [...PRINTING_CHUNK_FIELD_KEYS]).length > 0;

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
      const groupKey = createQcGroupKey("printing", normalizedJobNo, normalizedCheckNo);
      const chunkForm = { ...form } as Partial<PrintingQcCheck>;
      lockedChunkFields.forEach((field) => { chunkForm[field as keyof PrintingQcCheck] = ""; });
      const filledFields = getChunkFilledFields(chunkForm as Record<string, unknown>, [...PRINTING_CHUNK_FIELD_KEYS]);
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
        pqcNo: nextPqcNo,
        qcFormType: "printing",
        groupKey,
        chunkNo: nextQcChunkNo(checks, groupKey),
        chunkStatus: "Draft",
        filledFields,
        createdBy: updatedBy,
        createdTimestamp: now,
      }, updatedBy, settings[0]);
      const response = await checksApi.addItem(payload);
      setSelectedProductionId("");
      setForm(createInitialForm());
      setEditedChunkFields(new Set());
      const delivery = response?.whatsapp;
      if (delivery?.status === "Sent") {
        alert("Printing QC check saved and WhatsApp message sent.");
      } else if (delivery?.status === "Not Configured") {
        alert("Printing QC check saved, but no active Printing QC WhatsApp configuration was found.");
      } else if (delivery?.status === "Failed") {
        alert("Printing QC check saved, but WhatsApp message could not be sent. It will retry automatically after 60 seconds.");
      } else if (delivery?.status === "Already Sent") {
        alert("Printing QC check saved. WhatsApp message was already sent.");
      } else {
        alert("Printing QC check saved successfully.");
      }
    } catch (error) {
      console.error("Failed to save Printing QC check:", error);
      alert((error as Error).message || "Failed to save Printing QC check.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded shadow-sm border border-black text-black">
      <h2 className="text-xl font-bold text-black mb-6 uppercase tracking-tight border-b border-black pb-2">
        Printing QC Form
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
                ) : field.key === "colour1Actual" || field.key === "colour2Actual" || field.key === "colour3Actual" ? (
                  <div key={String(field.key)} className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
                    <label className="font-bold text-black text-sm">
                      {field.label} {field.required ? <span className="text-red-600">*</span> : null}
                    </label>
                    <Select
                      options={colorOptions}
                      value={String(displayedForm[field.key] || "")}
                      onChange={(value) => setField(field.key, value)}
                      required={field.required}
                      disabled={lockedChunkFields.has(String(field.key))}
                      placeholder="Choose"
                      wrapLabels
                    />
                  </div>
                ) : field.key === "operatorName" ? (
                  <div key={String(field.key)} className={`flex flex-col space-y-1 ${field.wide ? "md:col-span-2 xl:col-span-3" : ""}`}>
                    <label className="font-bold text-black text-sm">
                      {field.label} {field.required ? <span className="text-red-600">*</span> : null}
                    </label>
                    <Select
                      options={operatorOptions}
                      value={String(displayedForm.operatorName || "")}
                      onChange={(value) => setField("operatorName", value)}
                      required={field.required}
                      disabled={lockedChunkFields.has(String(field.key))}
                      placeholder="Choose"
                      wrapLabels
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
                  <FieldInput key={String(field.key)} field={field} value={field.key === "pqcNo" ? nextPqcNo : displayedForm[field.key]} onChange={setField} readOnly={lockedChunkFields.has(String(field.key))} />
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

type PrintingQcGroup = PrintingQcCheck & {
  groupKey: string;
  chunks: PrintingQcCheck[];
  chunkCount: number;
  qcPeople: string[];
  groupStatus: QcChunkStatus;
};

function groupPrintingChecks(checks: PrintingQcCheck[]): PrintingQcGroup[] {
  const grouped = new Map<string, PrintingQcCheck[]>();
  checks.forEach((row) => {
    const key = getQcGroupKey(row, "printing");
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
      ...(merged as unknown as PrintingQcCheck),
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
  { key: "pqcNo", label: "PQC No" },
  { key: "jobNo", label: "Job No." },
  { key: "partyName", label: "Party Name" },
  { key: "itemName", label: "Item Name" },
  { key: "erp", label: "ERP", readOnly: true },
  { key: "checkNo", label: "Check No." },
  { key: "lotNoPrinted", label: "Lot No Printed" },
  ...allFields.filter(
    (field) =>
      ![
        "timestamp",
        "pqcNo",
        "jobNo",
        "partyName",
        "itemName",
        "erp",
        "checkNo",
        "lotNoPrinted",
        "whatsapp",
        "column40",
        "column41",
        "column42",
        "column43",
      ].includes(String(field.key))
  ),
];
const unsortedMasterColumnKeys = new Set<keyof PrintingQcCheck>(["photo", "standardArtwork"]);
const compactMasterColumnKeys = new Set<keyof PrintingQcCheck>([
  "timestamp",
  "pqcNo",
  "jobNo",
  "erp",
  "checkNo",
  "qcPerson",
]);

const wideMasterColumnKeys = new Set<keyof PrintingQcCheck>([
  "partyName",
  "itemName",
  "standardBoxSize",
  "boxSizeAchieved",
  "printingColor1Standard",
  "printingColour2Standard",
  "printingColour3Standard",
  "standardArtwork",
  "previousCustomerComplaintWarning",
  "photo",
  "systemAutoCorrection1",
  "systemAutoCorrection2",
  "systemAutoCorrection3",
]);

function parseSortTime(value: unknown) {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function masterHeaderClass(key: keyof PrintingQcCheck) {
  const base = "border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black align-top";
  if (compactMasterColumnKeys.has(key)) return `${base} min-w-[96px] whitespace-nowrap`;
  if (wideMasterColumnKeys.has(key)) return `${base} min-w-[220px] max-w-[360px] whitespace-normal break-words leading-snug`;
  return `${base} min-w-[120px] whitespace-nowrap`;
}

function masterCellClass(key: keyof PrintingQcCheck) {
  const base = "border border-black px-3 py-2 text-sm text-black align-top";
  if (compactMasterColumnKeys.has(key)) return `${base} min-w-[96px] whitespace-nowrap`;
  if (wideMasterColumnKeys.has(key)) return `${base} min-w-[220px] max-w-[360px] whitespace-normal break-words leading-snug`;
  return `${base} min-w-[120px] whitespace-nowrap`;
}

export function PrintingQcMaster() {
  useQcTolerances(); // saved QC auto-correction tolerances for the calculations
  const [checks, setChecks, loading] = useData<PrintingQcCheck>("printing_qc_checks", []);
  const [settings] = useData<Setting>("settings", []);
  const [productions] = useData<Production>("productions", []);
  const [users] = useData<User>("users", []);
  const [colors] = useData<ColorMaster>("printing_color_masters", []); // NPD Printing Colour Master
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
  const [editingRow, setEditingRow] = useState<PrintingQcCheck | null>(null);
  const [editForm, setEditForm] = useState<Partial<PrintingQcCheck>>({});
  const [editSelectedProductionId, setEditSelectedProductionId] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [historyGroup, setHistoryGroup] = useState<PrintingQcGroup | null>(null);

  const editJobOptions = useMemo(
    () =>
      [...productions]
        .filter((production) => production.status !== "Cancelled" && production.status !== "Completed" && String(production.closeBy || "").trim().toLowerCase() !== "yes" && !production.closeDate && !production.cancelTimestamp)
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

  const colorOptions = useMemo(() => uniqueOptions([...colors.map((color) => color.name), String(editForm.printingColor1Standard || ""), String(editForm.printingColour2Standard || ""), String((editForm as any).printingColour3Standard || "")]).map((name) => ({ value: name, label: name })), [colors, editForm.printingColor1Standard, editForm.printingColour2Standard, (editForm as any).printingColour3Standard]);
  const operatorOptions = useMemo(() => operatorUserOptions(users, String(editForm.operatorName || "")), [users, editForm.operatorName]);

  const editQcPersonOptions = useMemo(() => {
    const active = users.filter((row) => row.status !== "Inactive" && row.name.trim()).map((row) => ({ value: row.name, label: row.name }));
    const current = String(editForm.qcPerson || "").trim();
    if (current && !active.some((option) => option.value === current)) active.unshift({ value: current, label: `${current} (Inactive)` });
    return active.sort((a, b) => a.label.localeCompare(b.label));
  }, [editForm.qcPerson, users]);

  const openEdit = (row: PrintingQcCheck) => {
    setEditingRow(row);
    const selected = productions.find((production) => normalizeProductionJobNumber(production.transactionNo || production.jobCardNo) === normalizeProductionJobNumber(row.jobNo));
    setEditSelectedProductionId(String(selected?.id || ""));
    // Owner, 8-Dec-2026: an edited check is re-judged with the current Printing QC Settings
    // (per ply) and wording; an old check without Ply takes it from the job's item.
    let ply = (row as any).ply;
    if ((ply === undefined || ply === null || ply === "") && selected) {
      const item = findItemAcrossSources(String(selected.itemId || selected.npdId || ""), selected.itemSource, selected.erpCode || selected.masterErp);
      const rawItem: any = item?.raw || {};
      ply = toOptionalNumber(selected.ply, rawItem.ply, rawItem.noOfPly);
    }
    // Only the warning texts (and Ply) are taken from the recalculation; saved values stay as they are.
    const base: Partial<PrintingQcCheck> = { ...row, ply, timestamp: row.timestamp ? toLocalDatetimeInput(new Date(row.timestamp)) : "" };
    const recalculated = calculatePrintingQcForm(base, settings[0]);
    setEditForm({
      ...base,
      systemAutoCorrection1: recalculated.systemAutoCorrection1,
      systemAutoCorrection2: recalculated.systemAutoCorrection2,
      systemAutoCorrection3: recalculated.systemAutoCorrection3,
    });
  };

  const handleEditJobSelect = (productionId: string) => {
    setEditSelectedProductionId(productionId);
    const production = editProductionById.get(productionId);
    if (!production) return;
    const item = findItemAcrossSources(String(production.itemId || production.npdId || ""), production.itemSource, production.erpCode || production.masterErp);
    const rawItem = item?.raw || {};
    const lengthSpec = toOptionalNumber(production.length, rawItem.lOd, rawItem.length);
    const widthSpec = toOptionalNumber(production.breadth, rawItem.wOd, rawItem.width, rawItem.breadth);
    const heightSpec = toOptionalNumber(production.height, rawItem.hOd, rawItem.height);
    const csSpec = toOptionalNumber(rawItem.cs, rawItem.compressionStrength, rawItem.csStandard);
    const bsSpec = toOptionalNumber(production.brustingStrengthReq, rawItem.bs, rawItem.burstingStrength, rawItem.bsStandard);
    const jobNo = normalizeProductionJobNumber(production.transactionNo || production.jobCardNo);
    const partyName = firstText(production.companyName, item?.companyName, rawItem.customerName, rawItem.customer);
    const itemName = firstText((production as any).itemName, item?.name, rawItem.itemName, rawItem.name);
    const erp = firstText(production.erpCode, production.masterErp, item?.erp, rawItem.erp, rawItem.erpCode);
    const color1 = firstText(production.color1, rawItem.printingColour1, rawItem.color1);
    const color2 = firstText(production.color2, rawItem.printingColour2, rawItem.color2);
    const color3 = firstText((production as any).color3, rawItem.printingColour3, rawItem.color3);
    setEditForm((prev) => calculatePrintingQcForm({ ...prev, jobNo, partyName, itemName, erp, lengthSpec, widthSpec, heightSpec, standardBoxSize: buildBoxSize(lengthSpec, widthSpec, heightSpec), ply: toOptionalNumber(production.ply, rawItem.ply, rawItem.noOfPly), csStandard: csSpec, bsStandard: bsSpec, qcMasterCsSpec: csSpec, npdSheetCsSpec: csSpec, qcMasterBsSpec: bsSpec, npdSheetBsSpec: bsSpec, boxWeightGrams: toOptionalNumber(production.weightPerPcSetReq, production.sheetWeight, rawItem.boxWeightGrams), printingColor1Standard: color1, printingColour2Standard: color2, printingColour3Standard: color3, standardArtwork: firstText(rawItem.artwork, rawItem.artworkUpload, rawItem.standardArtwork), planQty: toOptionalNumber(production.plannedQty, production.qty) }, settings[0]));
  };

  const updateEditField = (key: keyof PrintingQcCheck, value: string | number | "") => {
    setEditForm((prev) => calculatePrintingQcForm({ ...prev, [key]: value }, settings[0]));
  };

  const saveEdit = async () => {
    const filledFields = getChunkFilledFields(editForm as Record<string, unknown>, [...PRINTING_CHUNK_FIELD_KEYS]);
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
        qcFormType: editForm.qcFormType || "printing",
        groupKey: editForm.groupKey || createQcGroupKey("printing", editForm.jobNo, editForm.checkNo),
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

  const toggleGroupStatus = async (group: PrintingQcGroup) => {
    if (!canManage) return;
    const nextStatus: QcChunkStatus = group.groupStatus === "Complete" ? "Draft" : "Complete";
    const updatedBy = currentUserDisplayName(user);
    const updateTimestamp = new Date().toISOString();
    await setChecks((prev) => prev.map((row) => getQcGroupKey(row, "printing") === group.groupKey ? { ...row, chunkStatus: nextStatus, updatedBy, updateTimestamp } : row));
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
        const warning = hasAnyWarning([row.systemAutoCorrection1, row.systemAutoCorrection2, row.systemAutoCorrection3]);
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
    const groups = groupPrintingChecks(filteredChunks);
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
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Printing QC Master</h2>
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
              <tr><td colSpan={masterColumns.length + 5} className="px-6 py-8 text-center text-black">Loading Printing QC checks...</td></tr>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Edit Printing QC">
          <div className="max-h-[90vh] w-full max-w-6xl overflow-y-auto rounded border-2 border-black bg-white p-5 text-black shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-black pb-3">
              <h3 className="text-lg font-black uppercase">Edit Printing QC</h3>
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
                    if (field.key === "checkNo" || field.key === "colour1Actual" || field.key === "colour2Actual" || field.key === "colour3Actual" || field.key === "operatorName") return <div key={String(field.key)} className="flex flex-col space-y-1">{label}<Select options={field.key === "checkNo" ? [...CHECK_NO_OPTIONS, ...(editForm.checkNo && !CHECK_NO_OPTIONS.some((option) => option.value === String(editForm.checkNo)) ? [{ value: String(editForm.checkNo), label: `${editForm.checkNo} (Legacy)` }] : [])] : field.key === "operatorName" ? operatorOptions : colorOptions} value={String(editForm[field.key] || "")} onChange={(value) => updateEditField(field.key, value)} required={field.required} placeholder="Choose" wrapLabels /></div>;
                    return <FieldInput key={String(field.key)} field={field} value={editForm[field.key]} onChange={updateEditField} />;
                  })}
                </div>
              </section>
            ))}
            <div className="mt-5 flex justify-end gap-2 border-t border-black pt-4">
              <button type="button" onClick={() => setEditingRow(null)} className="rounded border border-black px-4 py-2 font-bold">Cancel</button>
              <button type="button" onClick={saveEdit} disabled={isSaving || !hasFormValue(editForm.jobNo) || !hasFormValue(editForm.checkNo) || getChunkFilledFields(editForm as Record<string, unknown>, [...PRINTING_CHUNK_FIELD_KEYS]).length === 0} className="rounded bg-indigo-600 px-4 py-2 font-bold text-white disabled:opacity-50">{isSaving ? "Saving..." : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {historyGroup ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Printing QC chunk history">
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





