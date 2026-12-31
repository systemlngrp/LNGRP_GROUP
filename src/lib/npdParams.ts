// NPD APP fixed numbers, editable by Admin on the Parameters page (owner, 12-Dec-2026). Saved in
// settings.npdParams (JSON); the NPD / PHP / Plate formulas read them through getNpdParams().
import { useEffect, useState } from "react";
import { useData } from "../hooks/useData";
import { compileForFields } from "./npdExpr";

export type FormulaOverride = { formula?: string; showIf?: string; required?: string; options?: string; hidden?: string };

export type NpdParams = {
  takeUp: Record<string, number>;
  idToOd3: number; idToOd5: number;
  odAdd3: number; odAdd5: number;
  reelWidth: number;
  rapcAdd: number; singleBoxAdd: number; reelAdd: number; trimAdd: number; nonConvAdd: number;
  partRapcWidth: number; partCutWidth: number; partPlyAdd3: number; partPlyAdd5: number; partMaxUps: number; partRapcAdd: number;
  /** Owner, 31-Dec-2026: HSN Code for each Box Type (NPD items take it from their box type). */
  hsnByBoxType: Record<string, string>;
  /** Admin-edited formulas, keyed "NPD.fieldKey" / "PHP.fieldKey" / "PLATE.fieldKey". */
  formulas?: Record<string, FormulaOverride>;
};

export const DEFAULT_NPD_PARAMS: NpdParams = {
  takeUp: { A: 1.5, B: 1.35, C: 1.42, E: 1.26, "B+C": 1.33, "B+E": 1.3, "B+B": 1.38 },
  idToOd3: 40, idToOd5: 50,
  odAdd3: 3, odAdd5: 5,
  reelWidth: 2230,
  rapcAdd: 40, singleBoxAdd: 16, reelAdd: 16, trimAdd: 40, nonConvAdd: 50,
  partRapcWidth: 2100, partCutWidth: 1200, partPlyAdd3: 1, partPlyAdd5: 3, partMaxUps: 5, partRapcAdd: 16,
  hsnByBoxType: { RSC: "", "DIE CUT": "", "NON - CONVENTIONAL": "", "ONE SIDE FLAP": "", "2 PLY ROLL": "", "SEPARATOR PLATE": "" },
};

export const NPD_PARAM_LABELS: Array<[keyof Omit<NpdParams, "takeUp" | "hsnByBoxType">, string, "NPD" | "PART"]> = [
  ["idToOd3", "Id to Od 2 – 3 ply", "NPD"], ["idToOd5", "Id to Od 2 – 5 ply", "NPD"],
  ["odAdd3", "OD allowance – 3 ply (mm)", "NPD"], ["odAdd5", "OD allowance – 5 ply (mm)", "NPD"],
  ["reelWidth", "Reel width for UPS", "NPD"],
  ["rapcAdd", "RAPC / Cutting Size allowance (+)", "NPD"], ["singleBoxAdd", "RAPC single box allowance (+)", "NPD"],
  ["reelAdd", "Reel / multi-up RAPC allowance (+)", "NPD"], ["trimAdd", "Cutting with Trimming allowance (+)", "NPD"],
  ["nonConvAdd", "NON - CONVENTIONAL allowance (+)", "NPD"],
  ["partRapcWidth", "PHP / Plate RAPC width", "PART"], ["partCutWidth", "PHP cutting width", "PART"],
  ["partPlyAdd3", "PHP / Plate ply add – 3 ply", "PART"], ["partPlyAdd5", "PHP / Plate ply add – 5 ply", "PART"],
  ["partMaxUps", "PHP / Plate max ups", "PART"], ["partRapcAdd", "PHP / Plate RAPC allowance (+)", "PART"],
];

let current: NpdParams = DEFAULT_NPD_PARAMS;
export const getNpdParams = () => current;

export function parseNpdParams(raw: unknown): NpdParams {
  let value: any = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = null; } }
  const params = value?.params || value;
  if (!params || typeof params !== "object") return DEFAULT_NPD_PARAMS;
  const out: any = { ...DEFAULT_NPD_PARAMS, takeUp: { ...DEFAULT_NPD_PARAMS.takeUp }, hsnByBoxType: { ...DEFAULT_NPD_PARAMS.hsnByBoxType } };
  Object.entries(params.hsnByBoxType || {}).forEach(([boxType, v]) => { out.hsnByBoxType[boxType] = String(v ?? "").trim(); });
  Object.keys(DEFAULT_NPD_PARAMS).forEach((key) => {
    if (key === "formulas" || key === "hsnByBoxType") return;
    if (key === "takeUp") {
      Object.entries(params.takeUp || {}).forEach(([flute, v]) => { if (Number.isFinite(Number(v)) && Number(v) > 0) out.takeUp[flute] = Number(v); });
    } else if (params[key] !== undefined && params[key] !== "" && Number.isFinite(Number(params[key]))) out[key] = Number(params[key]);
  });
  if (params.formulas && typeof params.formulas === "object") {
    out.formulas = {};
    Object.entries(params.formulas).forEach(([key, value]: [string, any]) => {
      const clean: FormulaOverride = {};
      (["formula", "showIf", "required", "options", "hidden"] as const).forEach((part) => { if (typeof value?.[part] === "string" && value[part].trim()) clean[part] = value[part].trim(); });
      if (Object.keys(clean).length) out.formulas[key] = clean;
    });
  }
  return out;
}

/** Swaps in Admin-edited formulas / show if / required if. A formula that no longer compiles is skipped. */
export function applyFormulaOverrides<F extends { key: string; label: string; formula?: any; suggest?: any; showIf?: any; required?: any; options?: any }>(kind: "NPD" | "PHP" | "PLATE", fields: F[]): F[] {
  const overrides = current.formulas || {};
  if (!Object.keys(overrides).length) return fields;
  return fields.map((field) => {
    const o = overrides[`${kind}.${field.key}`];
    if (!o) return field;
    const next: any = { ...field, adminOverride: o };
    const compile = (src?: string) => { if (!src) return null; try { return compileForFields(src, fields); } catch { return null; } };
    const f = compile(o.formula);
    if (f) { if (field.suggest && !field.formula) next.suggest = f; else next.formula = f; }
    const sh = compile(o.showIf);
    if (sh) next.showIf = (row: any) => Boolean(sh(row));
    // Dropdown list (one option per line) for fixed lists only.
    if (o.options && Array.isArray(field.options)) next.options = o.options.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const rq = compile(o.required);
    if (rq) next.required = (row: any) => Boolean(rq(row));
    // Owner, 26-Dec-2026: "Show in Form = No" hides the field from the form.
    if (o.hidden === "Yes") { next.showIf = () => false; next.required = false; }
    return next as F;
  });
}

export function npdParamsHistory(raw: unknown): Array<{ at: string; by: string; changes: string }> {
  try { const value = typeof raw === "string" ? JSON.parse(raw) : raw; return Array.isArray(value?.history) ? value.history : []; } catch { return []; }
}

/** Loads the saved numbers once settings arrive; returns a version string for useMemo deps. */
export function useNpdParams() {
  const [settings] = useData<any>("settings", [], { cacheToLocalStorage: false });
  const raw = settings[0]?.npdParams;
  const [version, setVersion] = useState("default");
  useEffect(() => {
    current = parseNpdParams(raw);
    setVersion(JSON.stringify(current));
  }, [raw]);
  return version;
}
