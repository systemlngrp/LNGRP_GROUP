import { useEffect, useState } from "react";
import { getDataAuthHeaders } from "../hooks/useData";

// Owner, 25-Dec-2026: ALARM text per vehicle from Vehicle Docs (same rule as that page).
const KINDS: Array<[string, string]> = [["pollution", "POLLUTION"], ["insurance", "INSURANCE"], ["permit", "PERMIT"], ["tax", "TAX"], ["fitness", "FITNESS"]];
const parseDate = (v: string) => {
  const s = String(v || "").trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
export const vehicleKey = (v: unknown) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export function vehicleDocAlarm(row: Record<string, string>, alarmDays: Record<string, number>): string {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return KINDS.map(([k, word]) => {
    const d = parseDate(row[k] || "");
    if (!d) return `${word} NO DATE`;
    const left = Math.round((d.getTime() - t.getTime()) / 86400000);
    return left < 0 ? `${word} FAILED` : left <= (alarmDays[k] ?? 15) ? `RENEW ${word}` : "";
  }).filter(Boolean).join(" ");
}
/** Map of vehicleKey → alarm text ("" = OK). */
export function useVehicleDocAlarms() {
  const [map, setMap] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    fetch("/api/vehicle-docs", { headers: getDataAuthHeaders(false) as HeadersInit })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!live || !j?.rows) return; setMap(new Map((j.rows as any[]).map((r) => [vehicleKey(r.vehicleNo), vehicleDocAlarm(r, j.alarmDays || {})]))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return map;
}
