// Owner, 02-Jan-2027: File No. / Index No. / Zone / Sample No. editable in the NPD Item Form too (same records as the
// QC Update Form). Next numbers = highest in that file / zone + 1, not counting this item.
export type QcRec = { npdId?: unknown; erpNo?: unknown; fileNo?: unknown; indexNo?: unknown; zoneNo?: unknown; sampleNo?: unknown; location?: unknown; remarks?: unknown; updateTimestamp?: unknown; updateDate?: unknown };
const t = (v: unknown) => String(v ?? "").trim();
const k = (v: unknown) => t(v).toLowerCase();
const num = (v: unknown) => { const n = Number(t(v)); return Number.isFinite(n) ? n : 0; };
export const QC_ZONES = Array.from({ length: 15 }, (_, i) => `Z${i + 1}`);

export function latestQcFor(records: QcRec[], npdId: unknown, erp: unknown) {
  return records.filter((r) => (t(npdId) && t(r.npdId) === t(npdId)) || (t(erp) && k(r.erpNo) === k(erp)))
    .sort((a, b) => t(b.updateTimestamp || b.updateDate).localeCompare(t(a.updateTimestamp || a.updateDate)))[0] || null;
}
function latestOthers(records: QcRec[], npdId: unknown, erp: unknown) {
  const map = new Map<string, QcRec>();
  for (const r of records) {
    if ((t(npdId) && t(r.npdId) === t(npdId)) || (t(erp) && k(r.erpNo) === k(erp))) continue;
    const key = k(r.npdId) || k(r.erpNo);
    if (!key) continue;
    const cur = map.get(key);
    if (!cur || t(r.updateTimestamp || r.updateDate) > t(cur.updateTimestamp || cur.updateDate)) map.set(key, r);
  }
  return [...map.values()];
}
export function nextIndex(records: QcRec[], fileNo: unknown, npdId: unknown, erp: unknown) {
  if (!t(fileNo)) return "";
  return String(Math.max(0, ...latestOthers(records, npdId, erp).filter((r) => k(r.fileNo) === k(fileNo)).map((r) => num(r.indexNo))) + 1);
}
export function nextSample(records: QcRec[], zoneNo: unknown, npdId: unknown, erp: unknown) {
  if (!t(zoneNo)) return "";
  return String(Math.max(0, ...latestOthers(records, npdId, erp).filter((r) => k(r.zoneNo) === k(zoneNo)).map((r) => num(r.sampleNo))) + 1);
}
/** Index No. shown in the form: the item's own number while its File No. is unchanged, else the next free one. */
export function indexFor(records: QcRec[], row: Record<string, any>) {
  const own = latestQcFor(records, row.id, row.erp);
  if (own && k(own.fileNo) === k(row.qcFileNo) && t(own.indexNo)) return t(own.indexNo);
  return nextIndex(records, row.qcFileNo, row.id, row.erp);
}
export function sampleFor(records: QcRec[], row: Record<string, any>) {
  const own = latestQcFor(records, row.id, row.erp);
  if (own && k(own.zoneNo) === k(row.qcZoneNo) && t(own.sampleNo)) return t(own.sampleNo);
  return nextSample(records, row.qcZoneNo, row.id, row.erp);
}
