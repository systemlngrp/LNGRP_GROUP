import type { CoaTemplate } from "../types";

// Owner, 30-Dec-2026: which firm heads a COA PDF. Order: the COA's own "PDF Firm Name" → the CURRENT
// template's "Firm Name (on COA)" (latest version of the COA's template, so a later template change also
// applies to COAs saved earlier) → the firm saved in the COA's template copy → the job firm.
export function coaPdfFirm(record: any, templates: CoaTemplate[] = []): { id: string; name: string } {
  const own = { id: String(record?.headerData?.pdfFirmId || ""), name: String(record?.headerData?.pdfFirmName || "") };
  if (own.id || own.name) return own;
  const used = templates.find((t) => String(t.id) === String(record?.templateId));
  const key = String(used?.templateKey || "");
  const candidates = templates.filter((t) => (key ? String(t.templateKey) === key : String(t.companyId) === String(record?.companyId)) && String(t.status || "") !== "Inactive");
  const latest = candidates.sort((a, b) => Number(String(b.status) === "Active") - Number(String(a.status) === "Active") || Number(b.version || 0) - Number(a.version || 0))[0];
  const fromTemplate = { id: String((latest?.layout as any)?.pdfFirmId || ""), name: String((latest?.layout as any)?.pdfFirmName || "") };
  if (fromTemplate.id || fromTemplate.name) return fromTemplate;
  const snap = { id: String(record?.templateSnapshot?.pdfFirmId || ""), name: String(record?.templateSnapshot?.pdfFirmName || "") };
  if (snap.id || snap.name) return snap;
  return { id: String(record?.firmId || ""), name: String(record?.firmName || "") };
}
