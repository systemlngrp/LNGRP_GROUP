// Owner, 9-Dec-2026: the shared item catalog (/api/npd/catalog) is a short list without sizes,
// so QC forms fetch the full NPD record (ID, OD, ply, flap) for the job's ERP when needed.
const cache = new Map<string, Promise<any | null>>();

export function loadNpdFullRecord(erp: unknown): Promise<any | null> {
  const key = String(erp ?? "").trim();
  if (!key) return Promise.resolve(null);
  const hit = cache.get(key.toLowerCase());
  if (hit) return hit;
  const token = (() => { try { return window.localStorage.getItem("authToken") || ""; } catch { return ""; } })();
  const request = fetch(`/api/npd-firm-wise?status=all&page=1&search=${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${token}` } })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      const rows: any[] = Array.isArray(body) ? body : (body?.rows || body?.data || body?.items || []);
      return rows.find((row) => String(row?.erp ?? row?.erpCode ?? "").trim().toLowerCase() === key.toLowerCase()) || null;
    })
    .catch(() => null);
  cache.set(key.toLowerCase(), request);
  request.then((row) => { if (!row) cache.delete(key.toLowerCase()); });
  return request;
}
