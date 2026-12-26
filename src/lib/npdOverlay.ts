import { useEffect, useState } from "react";

// Owner, 26-Dec-2026 (option B): approvals, nick names and uploaded Artwork / Spec Card links kept in
// the app's own table (npd_app_overlay) while NPD APP is in trial mode. Key: KIND|refKey (ERP).
export type NpdOverlay = Map<string, Record<string, string>>;
const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
let cache: NpdOverlay | null = null;
const listeners = new Set<(m: NpdOverlay) => void>();
export async function loadNpdOverlay(): Promise<NpdOverlay> {
  const r = await fetch("/api/npd-overlay", { headers: auth() });
  const rows = r.ok ? await r.json() : [];
  const map: NpdOverlay = new Map();
  for (const row of rows as any[]) { const k = `${row.kind}|${row.refKey}`; const o = map.get(k) || {}; o[row.field] = String(row.value ?? ""); o[`${row.field}By`] = String(row.updatedBy || ""); o[`${row.field}At`] = String(row.updatedAt || ""); map.set(k, o); }
  cache = map; listeners.forEach((fn) => fn(map));
  return map;
}
export function useNpdOverlay(): NpdOverlay {
  const [map, setMap] = useState<NpdOverlay>(cache || new Map());
  useEffect(() => { listeners.add(setMap); if (!cache) void loadNpdOverlay(); return () => { listeners.delete(setMap); }; }, []);
  return map;
}
export async function saveNpdOverlay(kind: "NPD" | "PHP" | "PLATE", refKey: string, updates: Record<string, string>) {
  const r = await fetch("/api/npd-overlay", { method: "POST", headers: auth(), body: JSON.stringify({ kind, refKey, updates }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || "Could not save");
  await loadNpdOverlay();
}
export async function uploadNpdFile(refKey: string, field: "url" | "artworkUpload", file: File) {
  const base64 = await new Promise<string>((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(file); });
  const r = await fetch("/api/npd-overlay/upload", { method: "POST", headers: auth(), body: JSON.stringify({ kind: "NPD", refKey, field, name: file.name, base64 }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || "Upload failed");
  await loadNpdOverlay();
  return String(body.link || "");
}
/** NPD item with overlay values (nick name, uploaded links) laid over the sheet values. */
export function withNpdOverlay<T extends Record<string, any>>(item: T, map: NpdOverlay): T {
  const o = map.get(`NPD|${String(item?.erp || "").trim()}`);
  if (!o) return item;
  return { ...item, ...(o.nickName ? { nickName: o.nickName } : {}), ...(o.url ? { url: o.url } : {}), ...(o.artworkUpload ? { artworkUpload: o.artworkUpload } : {}) };
}
