// Owner, 02-Jan-2027: File No. + Index No. and Zone + Control Sample No. must never be shared by two items.
// Numbers in use = each item's latest QC update. A taken number is moved to the next free one (highest + 1).
export type QcNumRow = { npdId?: unknown; erpNo?: unknown; fileNo?: unknown; indexNo?: unknown; zoneNo?: unknown; sampleNo?: unknown; updateTimestamp?: unknown; updateDate?: unknown };
const t = (v: unknown) => String(v ?? "").trim();
const k = (v: unknown) => t(v).toLowerCase();
const num = (v: unknown) => { const n = Number(t(v)); return Number.isFinite(n) ? n : 0; };

export function latestPerItem(rows: QcNumRow[]) {
  const map = new Map<string, QcNumRow>();
  for (const r of rows) {
    const key = k(r.npdId) || k(r.erpNo);
    if (!key) continue;
    const cur = map.get(key);
    if (!cur || t(r.updateTimestamp || r.updateDate) > t(cur.updateTimestamp || cur.updateDate)) map.set(key, r);
  }
  return map;
}

/** Returns the numbers to save and notes for any number that had to move. */
export function assignQcNumbers(rows: QcNumRow[], item: { npdId: string; erpNo?: string }, wanted: { fileNo: string; indexNo: string; zoneNo: string; sampleNo: string }) {
  const latest = latestPerItem(rows);
  const self = k(item.npdId) || k(item.erpNo);
  const others = [...latest.entries()].filter(([key, r]) => key !== self && !(item.erpNo && k(r.erpNo) === k(item.erpNo))).map(([, r]) => r);
  const out = { ...wanted };
  const notes: string[] = [];
  const pick = (group: "fileNo" | "zoneNo", field: "indexNo" | "sampleNo", label: string) => {
    const g = t(out[group]);
    if (!g) return;
    const inGroup = others.filter((r) => k(r[group]) === k(g));
    const taken = new Set(inGroup.map((r) => k(r[field])).filter(Boolean));
    const next = String(Math.max(0, ...inGroup.map((r) => num(r[field]))) + 1);
    const cur = t(out[field]);
    if (!cur) out[field] = next;
    else if (taken.has(k(cur))) { notes.push(`${label} ${cur} in ${g} was already used, saved as ${next}.`); out[field] = next; }
  };
  pick("fileNo", "indexNo", "Index No.");
  pick("zoneNo", "sampleNo", "Sample No.");
  return { numbers: out, notes };
}

/** Items that share the same File No. + Index No. today (latest record per item). */
export function duplicateFileIndex(rows: QcNumRow[]) {
  const groups = new Map<string, QcNumRow[]>();
  for (const r of latestPerItem(rows).values()) {
    if (!t(r.fileNo) || !t(r.indexNo)) continue;
    const key = `${k(r.fileNo)}|${k(r.indexNo)}`;
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ fileNo: t(g[0].fileNo), indexNo: t(g[0].indexNo), items: g.map((r) => ({ npdId: t(r.npdId), erpNo: t(r.erpNo) })) }));
}
