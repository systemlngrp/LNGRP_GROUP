// Owner, 02-Jan-2027: GST Supply Type from the GST number's state code — 18 (Assam, our state) = Intra-State
// (CGST + SGST), any other state = Inter-State (IGST). No / invalid GST number = leave the manual choice.
export const HOME_GST_STATE = "18";
export type GstSupply = "INTRA_STATE" | "INTER_STATE";
export function gstStateCode(gstNo: unknown) {
  const g = String(gstNo ?? "").replace(/\s+/g, "").toUpperCase();
  return /^\d{2}[A-Z0-9]{13}$/.test(g) ? g.slice(0, 2) : "";
}
export function supplyFromGst(gstNo: unknown): GstSupply | "" {
  const code = gstStateCode(gstNo);
  if (!code) return "";
  return code === HOME_GST_STATE ? "INTRA_STATE" : "INTER_STATE";
}
