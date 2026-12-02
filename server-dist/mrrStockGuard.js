// Owner's rule (2-Dec-2026): an item on a saved MRR can be changed (or its line removed /
// qty cut) only if the old item's stock in that firm stays at or above zero. If the
// material was already issued, it must be returned (Material Return form) first.
// Stock = firm opening (else the material's opening when no firm openings exist)
//         + MRR receipts + returns - issues, same as the Materials page with the firm selected.
const lineItemId = (line) => String(line?.itemId || line?.npdId || "").trim();
const lineQty = (line) => Number(line?.actualQty ?? line?.qty ?? line?.invoiceQty ?? 0) || 0;
const parseLines = (value) => {
    if (Array.isArray(value))
        return value;
    try {
        const parsed = JSON.parse(String(value || "[]"));
        return Array.isArray(parsed) ? parsed : [];
    }
    catch {
        return [];
    }
};
const isCancelled = (status) => /cancel/i.test(String(status || ""));
const round = (value) => Math.round(value * 1000) / 1000;
function qtyByItem(lines) {
    const map = new Map();
    lines.forEach((line) => {
        if (String(line?.lineType || "") === "Service")
            return;
        const id = lineItemId(line);
        if (id)
            map.set(id, (map.get(id) || 0) + lineQty(line));
    });
    return map;
}
export async function mrrItemChangeStockError(db, data) {
    const id = String(data?.id || "").trim();
    if (!id || !Array.isArray(data?.lines))
        return null;
    const [oldRows] = await db.query("SELECT id, firmId, mrrType, status, `lines` FROM `material_in` WHERE id = ?", [id]);
    const old = oldRows[0];
    if (!old || String(old.mrrType || "") === "Reel" || isCancelled(old.status))
        return null;
    const before = qtyByItem(parseLines(old.lines));
    const after = qtyByItem(data.lines);
    const decreases = new Map();
    before.forEach((qty, itemId) => {
        const cut = qty - (after.get(itemId) || 0);
        if (cut > 0.0001)
            decreases.set(itemId, cut);
    });
    if (!decreases.size)
        return null;
    const ids = [...decreases.keys()];
    const [materialRows] = await db.query("SELECT id, name, type, uom, openingQty FROM `materials` WHERE id IN (?)", [ids]);
    const materials = materialRows.filter((row) => String(row.type || "") !== "Reel");
    if (!materials.length)
        return null; // FG / PHP / Plate items are not store stock.
    const checkIds = materials.map((row) => String(row.id));
    const firmId = String(data.firmId || old.firmId || "");
    const [openingRows] = await db.query("SELECT materialId, firmId, openingQty FROM `material_firm_openings` WHERE materialId IN (?)", [checkIds]);
    const [receiptRows] = await db.query("SELECT id, firmId, status, `lines` FROM `material_in` WHERE firmId = ? AND COALESCE(mrrType, '') <> 'Reel'", [firmId]);
    const [issueRows] = await db.query("SELECT l.materialId, l.qty, i.issueNo, i.jobNo, i.date FROM `material_issue_lines` l JOIN `material_issues` i ON i.id = l.materialIssueId WHERE i.firmId = ? AND l.materialId IN (?)", [firmId, checkIds]);
    const [returnRows] = await db.query("SELECT l.materialId, l.qty FROM `material_return_lines` l JOIN `material_returns` r ON r.id = l.materialReturnId WHERE r.firmId = ? AND l.materialId IN (?)", [firmId, checkIds]);
    const problems = [];
    for (const material of materials) {
        const materialId = String(material.id);
        const firmOpenings = openingRows.filter((row) => String(row.materialId) === materialId);
        const opening = firmOpenings.length
            ? firmOpenings.filter((row) => String(row.firmId || "") === firmId).reduce((sum, row) => sum + (Number(row.openingQty) || 0), 0)
            : Number(material.openingQty) || 0;
        let receipts = 0;
        receiptRows.forEach((row) => {
            if (isCancelled(row.status) || String(row.id) === id)
                return; // this MRR is counted with its new lines below
            receipts += qtyByItem(parseLines(row.lines)).get(materialId) || 0;
        });
        receipts += after.get(materialId) || 0;
        const issues = issueRows.filter((row) => String(row.materialId) === materialId);
        const issued = issues.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
        const returned = returnRows.filter((row) => String(row.materialId) === materialId).reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
        const balance = opening + receipts + returned - issued;
        if (balance >= -0.0001)
            continue;
        const uom = String(material.uom || "");
        const recent = issues
            .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
            .slice(0, 3)
            .map((row) => `${row.issueNo || "issue"}${row.jobNo ? ` (Job ${row.jobNo})` : ""}: ${round(Number(row.qty) || 0)}`)
            .join(", ");
        problems.push(`${material.name}: ${round(decreases.get(materialId) || 0)} ${uom} would come off this MRR, but ${round(issued - returned)} ${uom} is already issued, so stock would go to ${round(balance)} ${uom}.`
            + (recent ? ` Latest issues: ${recent}.` : "")
            + ` Return ${round(-balance)} ${uom} with the Material Return form first.`);
    }
    return problems.length ? `Cannot change the item on this MRR.\n${problems.join("\n")}` : null;
}
