export const MATERIAL_IN_SUB_TYPES = ["Other RM", "Spare parts", "Others"] as const;

export type MaterialInSubType = (typeof MATERIAL_IN_SUB_TYPES)[number];

export const MATERIAL_IN_SUB_TYPE_LEDGER: Record<MaterialInSubType, string> = {
  "Other RM": "PURCHASE - OTHER RM",
  "Spare parts": "PURCHASE - SPARE PARTS",
  Others: "PURCHASE - OTHERS",
};

export function normalizeMaterialInSubType(value: unknown): string {
  return String(value ?? "").trim();
}

export function isValidMaterialInSubType(value: unknown): value is MaterialInSubType {
  return MATERIAL_IN_SUB_TYPES.includes(normalizeMaterialInSubType(value) as MaterialInSubType);
}

export function getMaterialInSubTypeLedger(value: unknown): string {
  const normalized = normalizeMaterialInSubType(value) as MaterialInSubType;
  return MATERIAL_IN_SUB_TYPE_LEDGER[normalized] || MATERIAL_IN_SUB_TYPE_LEDGER["Other RM"];
}

/** Display name of an MRR type: "Direct Service" MRRs are shown as "Expense" (stored value unchanged). */
// Owner, 25-Dec-2026: a Direct Service MRR made without a gate entry shows as "Direct Service".
export function mrrTypeLabel(mrrType?: string | null, entry?: { gateEntryId?: string | null } | null): string {
  const value = String(mrrType || "").trim();
  if (value !== "Direct Service") return value;
  return entry && !String(entry.gateEntryId || "").trim() ? "Direct Service" : "Expense";
}
