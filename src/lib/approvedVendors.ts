import type { Material, Supplier } from "../types";

// Material approval (owner's rule, 1-Dec-2026): a material marked Approval Required
// can be bought only from its approved vendors, at the vendor's approved rate kept in
// Material Master. The rate is changed in Material Master, never on the PO.
export type ApprovedVendorEntry = { supplierId: string; rate: number };

export function parseApprovedVendors(value: unknown): ApprovedVendorEntry[] {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = []; }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: ApprovedVendorEntry[] = [];
  for (const entry of raw as any[]) {
    const supplierId = String(entry?.supplierId || "").trim();
    if (!supplierId || seen.has(supplierId)) continue;
    seen.add(supplierId);
    list.push({ supplierId, rate: Math.round(Number(entry?.rate || 0) * 100) / 100 });
  }
  return list;
}

export const isApprovalRequired = (material?: Pick<Material, "approvalRequired"> | null) =>
  String(material?.approvalRequired || "").trim().toLowerCase() === "yes";

export const isApprovedVendor = (supplier?: Pick<Supplier, "approvedBy"> | null) =>
  String(supplier?.approvedBy || "").split(",").some((name) => name.trim());

export function approvedRateFor(material: Material | undefined | null, supplierId: string): number | null {
  if (!material || !isApprovalRequired(material)) return null;
  const entry = parseApprovedVendors(material.approvedVendors).find((row) => row.supplierId === supplierId);
  return entry ? entry.rate : null;
}

/** Error for a PO line, or "" when the line is fine. */
export function poLineApprovalError(material: Material | undefined | null, supplierId: string, rate: number, supplierName = ""): string {
  if (!material || !isApprovalRequired(material) || !supplierId) return "";
  const entries = parseApprovedVendors(material.approvedVendors);
  const entry = entries.find((row) => row.supplierId === supplierId);
  const label = `${material.erpCode ? `${material.erpCode} - ` : ""}${material.name}`;
  if (!entry) return `${label} needs approval: ${supplierName || "this supplier"} is not one of its approved vendors in Material Master.`;
  if (Math.abs(Number(rate || 0) - entry.rate) > 0.004) return `${label}: the approved rate for ${supplierName || "this supplier"} is ${entry.rate.toFixed(2)}. Change the rate in Material Master first.`;
  return "";
}
