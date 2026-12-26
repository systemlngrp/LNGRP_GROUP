// Owner, 26-Dec-2026: an NPD item is Incomplete when any of these is blank or 0:
// Box Type, RAPC, PS-L1, PS L2, PS L3 (5 ply only), Length / Breadth / Height (ID) and (OD).
const blank = (v: unknown) => { const t = String(v ?? "").trim(); return !t || Number(t) === 0; };
const CHECKS: Array<[string, string]> = [
  ["boxType", "Box Type"], ["rapc", "RAPC"], ["psL1", "PS-L1"], ["psL2", "PS L2"],
  ["lengthId", "Length (ID)"], ["breadthId", "Breadth (ID)"], ["heightId", "Height (ID)"],
  ["lengthOd", "Length (OD)"], ["breadthOd", "Breadth (OD)"], ["heightOd", "Height (OD)"],
];
export function npdMissingFields(row: any): string[] {
  const missing = CHECKS.filter(([key]) => (key === "boxType" ? !String(row?.boxType ?? "").trim() : blank(row?.[key]))).map(([, label]) => label);
  if (Number(row?.ply) === 5 && blank(row?.psL3)) missing.splice(4, 0, "PS L3");
  return missing;
}
export const isIncompleteNpd = (row: any) => npdMissingFields(row).length > 0;
