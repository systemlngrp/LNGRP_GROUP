import { getDataAuthHeaders } from "../hooks/useData";

/** Moves a gate entry (with its MRRs), or an MRR (with its gate entry), to another firm. Rules live on the server. */
export async function requestFirmChange(target: { gateEntryId?: string; materialInId?: string }, newFirmId: string) {
  const response = await fetch("/api/firm-change", {
    method: "POST",
    headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, newFirmId }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || `Firm change failed (${response.status})`);
  return body as { gateEntryNo?: string; mrrNos: { id: string; transactionNo: string }[]; newFirmName: string };
}

export function firmChangeMessage(result: { gateEntryNo?: string; mrrNos: { transactionNo: string }[]; newFirmName: string }) {
  const parts = [result.gateEntryNo ? `Gate entry: ${result.gateEntryNo}` : "", ...result.mrrNos.map((row) => `MRR: ${row.transactionNo}`)].filter(Boolean);
  return `Moved to ${result.newFirmName}.\n${parts.join("\n")}\nThe old numbers are kept as a note.`;
}
