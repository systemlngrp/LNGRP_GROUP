import { useEffect, useState } from "react";

// QC auto-correction tolerances (owner, 7-Dec-2026). Edited by Admin on Boardline QC Settings /
// Printing QC Settings; the QC forms read them. A blank tolerance = no warning for that case.
// Values are per ply (3 / 5 / 7 and above) for Boardline and Printing.

export type PlyGroup = "3" | "5" | "7+";
export const PLY_GROUPS: PlyGroup[] = ["3", "5", "7+"];
export type ToleranceValue = number | null;
export type PlyTolerance = Record<PlyGroup, ToleranceValue>;

export type QcToleranceParam = { key: string; label: string; unit: string; note: string };

export const BOARDLINE_PARAMS: QcToleranceParam[] = [
  { key: "flapOs", label: "Flap – Operator Side", unit: "mm", note: "Achieved flap vs standard flap" },
  { key: "flapDs", label: "Flap – Drive Side", unit: "mm", note: "Achieved flap vs standard flap" },
  { key: "heightOs", label: "Height – Operator Side", unit: "mm", note: "Achieved height vs Height OD" },
  { key: "heightDs", label: "Height – Drive Side", unit: "mm", note: "Achieved height vs Height OD" },
  { key: "cuttingSize", label: "Cutting Size", unit: "mm", note: "Achieved vs required cutting size" },
];

export const PRINTING_PARAMS: QcToleranceParam[] = [
  { key: "length", label: "Box Length", unit: "mm", note: "Achieved vs spec length" },
  { key: "width", label: "Box Width", unit: "mm", note: "Achieved vs spec width" },
  { key: "height", label: "Box Height", unit: "mm", note: "Achieved vs spec height" },
  { key: "cs", label: "CS (Compression Strength)", unit: "", note: "Achieved vs CS standard" },
  { key: "bs", label: "BS (Bursting Strength)", unit: "", note: "Achieved vs BS standard" },
];

export type QcTolerances = {
  boardline: Record<string, PlyTolerance>;
  printing: Record<string, PlyTolerance>;
};

const all = (value: ToleranceValue): PlyTolerance => ({ "3": value, "5": value, "7+": value });

/** The values the forms used before this page existed, plus the owner's Drive Side flap rule. */
export const DEFAULT_QC_TOLERANCES: QcTolerances = {
  boardline: {
    flapOs: all(1),
    flapDs: { "3": 1.5, "5": 2, "7+": null },
    heightOs: all(2),
    heightDs: { "3": 2, "5": 4, "7+": 2 },
    cuttingSize: all(5),
  },
  printing: { length: all(2), width: all(2), height: all(2), cs: all(5), bs: all(5) },
};

const toValue = (value: unknown): ToleranceValue => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

export function normalizeQcTolerances(raw: unknown): QcTolerances {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<QcTolerances>;
  const boardline: Record<string, PlyTolerance> = {};
  BOARDLINE_PARAMS.forEach(({ key }) => {
    const saved = (source.boardline || {})[key] as Partial<Record<PlyGroup, unknown>> | undefined;
    const base = DEFAULT_QC_TOLERANCES.boardline[key];
    boardline[key] = saved
      ? { "3": "3" in saved ? toValue(saved["3"]) : base["3"], "5": "5" in saved ? toValue(saved["5"]) : base["5"], "7+": "7+" in saved ? toValue(saved["7+"]) : base["7+"] }
      : { ...base };
  });
  const printing: Record<string, PlyTolerance> = {};
  PRINTING_PARAMS.forEach(({ key }) => {
    const saved = (source.printing || {}) as Record<string, unknown>;
    const base = DEFAULT_QC_TOLERANCES.printing[key];
    const value = saved[key];
    if (value && typeof value === "object") {
      const ply = value as Partial<Record<PlyGroup, unknown>>;
      printing[key] = { "3": "3" in ply ? toValue(ply["3"]) : base["3"], "5": "5" in ply ? toValue(ply["5"]) : base["5"], "7+": "7+" in ply ? toValue(ply["7+"]) : base["7+"] };
    } else if (key in saved) {
      printing[key] = all(toValue(value)); // older single value: same for every ply
    } else {
      printing[key] = { ...base };
    }
  });
  return { boardline, printing };
}

export function plyGroupOf(ply: unknown): PlyGroup | null {
  const number = Number(ply);
  if (!Number.isFinite(number) || number <= 0) return null;
  if (number <= 3) return "3";
  if (number <= 5) return "5";
  return "7+";
}

/** Boardline tolerance for a parameter and ply; null = no warning. Unknown ply uses the 3-ply value. */
export function boardlineTolerance(tolerances: QcTolerances, key: string, ply: unknown): ToleranceValue {
  const group = plyGroupOf(ply) || "3";
  return tolerances.boardline[key]?.[group] ?? null;
}

/** Printing tolerance for a parameter and ply; null = no warning. Unknown ply uses the 3-ply value. */
export function printingTolerance(tolerances: QcTolerances, key: string, ply: unknown): ToleranceValue {
  const group = plyGroupOf(ply) || "3";
  return tolerances.printing[key]?.[group] ?? null;
}

// Loaded once per page; the QC form calculations read the latest values.
let currentTolerances: QcTolerances = DEFAULT_QC_TOLERANCES;
export function getQcTolerances() {
  return currentTolerances;
}

export async function fetchQcTolerances(): Promise<QcTolerances> {
  const token = localStorage.getItem("authToken") || "";
  const response = await fetch("/api/qc-tolerances", { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || "Unable to load the QC settings.");
  currentTolerances = normalizeQcTolerances(body?.data);
  return currentTolerances;
}

export async function saveQcTolerances(next: QcTolerances): Promise<QcTolerances> {
  const token = localStorage.getItem("authToken") || "";
  const response = await fetch("/api/qc-tolerances", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ data: next }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || "Unable to save the QC settings.");
  currentTolerances = normalizeQcTolerances(body?.data ?? next);
  return currentTolerances;
}

/** Loads the saved tolerances for a QC form; returns them (defaults until loaded). */
export function useQcTolerances() {
  const [tolerances, setTolerances] = useState<QcTolerances>(currentTolerances);
  useEffect(() => {
    let active = true;
    fetchQcTolerances().then((value) => { if (active) setTolerances(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return tolerances;
}
