// Owner, 21-Dec-2026: spec card formulas copied from the "NEW SPEC SHEET" tab.
// Every number used by a formula is a parameter kept in Masters → Spec Card Parameters.
export type SpecParams = Record<string, number>;

export const SPEC_PARAM_DEFS: Array<{ key: string; label: string; def: number; usedIn: string }> = [
  { key: "odAdd3", label: "OD addition, 3 ply (mm)", def: 3, usedIn: "OD = ID + this (3 ply)" },
  { key: "odAddOther", label: "OD addition, 5/7 ply (mm)", def: 5, usedIn: "OD = ID + this (5/7 ply)" },
  { key: "flapExtraOther", label: "Flap extra, 5/7 ply (mm)", def: 1, usedIn: "Flap = OD width ÷ 2 (+ this for 5/7 ply)" },
  { key: "cuttingAllowance", label: "Cutting length allowance (mm)", def: 30, usedIn: "Cutting length = 2 × (OD length + OD width) + this" },
  { key: "trimming", label: "Trimming (mm)", def: 18, usedIn: "Reel deckle (mm) = (2 × flap + OD height) × ups + this; sheet weight" },
  { key: "takeA1", label: "Flute take-up A – fluting 1", def: 0.5, usedIn: "Cal. B.GSM" },
  { key: "takeA2", label: "Flute take-up A – fluting 2", def: 0.5, usedIn: "Cal. B.GSM" },
  { key: "takeC1", label: "Flute take-up C – fluting 1", def: 0.45, usedIn: "Cal. B.GSM" },
  { key: "takeC2", label: "Flute take-up C – fluting 2", def: 0.45, usedIn: "Cal. B.GSM" },
  { key: "takeE1", label: "Flute take-up E – fluting 1", def: 0.28, usedIn: "Cal. B.GSM" },
  { key: "takeE2", label: "Flute take-up E – fluting 2", def: 0.28, usedIn: "Cal. B.GSM" },
  { key: "takeBC1", label: "Flute take-up B+C – fluting 1", def: 0.45, usedIn: "Cal. B.GSM" },
  { key: "takeBC2", label: "Flute take-up B+C – fluting 2", def: 0.36, usedIn: "Cal. B.GSM" },
  { key: "takeOther1", label: "Flute take-up other (B etc.) – fluting 1", def: 0.36, usedIn: "Cal. B.GSM" },
  { key: "takeOther2", label: "Flute take-up other (B etc.) – fluting 2", def: 0.36, usedIn: "Cal. B.GSM" },
  { key: "bsLinerDiv", label: "BS divisor – liners", def: 1000, usedIn: "Cal. BS = Σ liner GSM×BF ÷ this + Σ flute GSM×BF ÷ flute divisor" },
  { key: "bsFluteDiv", label: "BS divisor – flutes", def: 2000, usedIn: "Cal. BS" },
  { key: "boxWtReducePct", label: "Box weight reduction %", def: 4, usedIn: "Cal. box weight = sheet weight − this %" },
  { key: "targetCsFactor", label: "Target CS factor", def: 1.2, usedIn: "Target CS = required CS × this" },
];

export const DEFAULT_SPEC_PARAMS: SpecParams = Object.fromEntries(SPEC_PARAM_DEFS.map((d) => [d.key, d.def]));

const n = (v: unknown) => { const x = Number(String(v ?? "").trim()); return Number.isFinite(x) ? x : 0; };

export function computeSpec(row: Record<string, any>, p0?: Partial<SpecParams>) {
  const p = { ...DEFAULT_SPEC_PARAMS, ...(p0 || {}) } as SpecParams;
  const ply = n(row.ply);
  const add = ply === 3 ? p.odAdd3 : p.odAddOther;
  const L = n(row.lengthId), B = n(row.breadthId), H = n(row.heightId);
  const lo = L ? L + add : 0, bo = B ? B + add : 0, ho = H ? H + add : 0;
  // Flap gap (manual): positive gap reduces the flap, negative adds (sheet: flap − gap/2).
  const flap = (ply === 3 ? bo / 2 : bo / 2 + p.flapExtraOther) - n(row.flapGap) / 2;
  const ups = n(row.ups || row.noOfUps);
  const reelInch = ((flap * 2 + ho) * ups + p.trimming) / 25.4;
  const reelCm = reelInch * 2.54;
  const cutting = 2 * (lo + bo) + p.cuttingAllowance;
  const g = [row.psL1, row.psF1, row.psL2, row.psF2, row.psL3].map(n);
  const bf = [row.psL1Bf, row.psF1Bf, row.psL2Bf, row.psF2Bf, row.psL3Bf].map(n);
  const calBs = (g[0] * bf[0] + g[2] * bf[2] + g[4] * bf[4]) / p.bsLinerDiv + (g[1] * bf[1] + g[3] * bf[3]) / p.bsFluteDiv;
  const fl = String(row.fluteType || row.flute || "").trim().toUpperCase();
  const [t1, t2] = fl === "A" ? [p.takeA1, p.takeA2] : fl === "C" ? [p.takeC1, p.takeC2] : fl === "E" ? [p.takeE1, p.takeE2] : fl === "B+C" ? [p.takeBC1, p.takeBC2] : [p.takeOther1, p.takeOther2];
  const calBgsm = g.reduce((a, b) => a + b, 0) + g[1] * t1 + g[3] * t2;
  const sheetWt = ups ? ((reelCm * 10 - p.trimming) / ups) * cutting * calBgsm / 1e9 : 0;
  const boxWt = sheetWt - sheetWt * p.boxWtReducePct / 100;
  const reqCs = n(row.csKgStd);
  return { lo, bo, ho, flap, ups, reelInch, reelCm, cutting, calBs, calBgsm, sheetWt, boxWt, reqBoxWt: n(row.standardWeightGms) / 1000, targetCs: reqCs * p.targetCsFactor };
}

const authHeaders = (): Record<string, string> => { const t = window.localStorage.getItem("authToken") || ""; return t ? { Authorization: `Bearer ${t}` } : {}; };
export async function loadSpecParams(): Promise<{ params: SpecParams; rows: any[]; log: any[] }> {
  const r = await fetch("/api/spec-card-parameters", { headers: authHeaders() });
  if (!r.ok) return { params: { ...DEFAULT_SPEC_PARAMS }, rows: [], log: [] };
  const j = await r.json();
  const params = { ...DEFAULT_SPEC_PARAMS };
  for (const row of j.rows || []) if (row.paramKey in params) params[row.paramKey] = Number(row.paramValue);
  return { params, rows: j.rows || [], log: j.log || [] };
}
export async function saveSpecParams(values: SpecParams) {
  const r = await fetch("/api/spec-card-parameters", { method: "PUT", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ values }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Save failed");
  return j;
}
