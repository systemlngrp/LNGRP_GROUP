const t = (v) => String(v ?? "").trim();
const k = (v) => t(v).toLowerCase();
const num = (v) => { const n = Number(t(v)); return Number.isFinite(n) ? n : 0; };
export function latestPerItem(rows) {
    const map = new Map();
    for (const r of rows) {
        const key = k(r.npdId) || k(r.erpNo);
        if (!key)
            continue;
        const cur = map.get(key);
        if (!cur || t(r.updateTimestamp || r.updateDate) > t(cur.updateTimestamp || cur.updateDate))
            map.set(key, r);
    }
    return map;
}
/** Returns the numbers to save and notes for any number that had to move. */
export function assignQcNumbers(rows, item, wanted) {
    const latest = latestPerItem(rows);
    const self = k(item.npdId) || k(item.erpNo);
    const others = [...latest.entries()].filter(([key, r]) => key !== self && !(item.erpNo && k(r.erpNo) === k(item.erpNo))).map(([, r]) => r);
    const out = { ...wanted };
    const notes = [];
    const pick = (group, field, label) => {
        const g = t(out[group]);
        if (!g)
            return;
        const inGroup = others.filter((r) => k(r[group]) === k(g));
        const taken = new Set(inGroup.map((r) => k(r[field])).filter(Boolean));
        const next = String(Math.max(0, ...inGroup.map((r) => num(r[field]))) + 1);
        const cur = t(out[field]);
        if (!cur)
            out[field] = next;
        else if (taken.has(k(cur))) {
            notes.push(`${label} ${cur} in ${g} was already used, saved as ${next}.`);
            out[field] = next;
        }
    };
    pick("fileNo", "indexNo", "Index No.");
    pick("zoneNo", "sampleNo", "Sample No.");
    return { numbers: out, notes };
}
/** Items that share the same File No. + Index No. today (latest record per item). */
export function duplicateFileIndex(rows) {
    const groups = new Map();
    for (const r of latestPerItem(rows).values()) {
        if (!t(r.fileNo) || !t(r.indexNo))
            continue;
        const key = `${k(r.fileNo)}|${k(r.indexNo)}`;
        groups.set(key, [...(groups.get(key) || []), r]);
    }
    return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ fileNo: t(g[0].fileNo), indexNo: t(g[0].indexNo), items: g.map((r) => ({ npdId: t(r.npdId), erpNo: t(r.erpNo) })) }));
}
