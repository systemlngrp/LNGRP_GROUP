import { getDataAuthHeaders } from "../hooks/useData";

export type PartyChangeResult = { oldPartyName: string; newPartyName: string; gateEntryNo?: string; mrrNos: string[]; packingSlips: number };

/** Changes the party of a gate entry (with its MRRs) or an MRR (with its gate entry). Rules live on the server. */
export async function requestPartyChange(target: { gateEntryId?: string; materialInId?: string }, newPartyId: string) {
  const response = await fetch("/api/party-change", {
    method: "POST",
    headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, newPartyId }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || `Party change failed (${response.status})`);
  return body as PartyChangeResult;
}

export function partyChangeMessage(result: PartyChangeResult) {
  const parts = [
    result.gateEntryNo ? `Gate entry: ${result.gateEntryNo}` : "",
    ...result.mrrNos.map((no) => `MRR: ${no}`),
    result.packingSlips ? `Reel packing slips: ${result.packingSlips}` : "",
  ].filter(Boolean);
  return `Party changed from ${result.oldPartyName} to ${result.newPartyName}.\n${parts.join("\n")}`;
}
