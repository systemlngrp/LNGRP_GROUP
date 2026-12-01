import { randomUUID } from "crypto";
const names = (value) => String(value ?? "").split(",").map((v) => v.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
const yesNo = (value) => (String(value ?? "").trim().toLowerCase() === "yes" ? "Yes" : "No");
export function parseApprovedVendors(value) {
    let raw = value;
    if (typeof raw === "string") {
        try {
            raw = JSON.parse(raw);
        }
        catch {
            raw = [];
        }
    }
    if (!Array.isArray(raw))
        return [];
    const seen = new Set();
    const list = [];
    for (const entry of raw) {
        const supplierId = String(entry?.supplierId || "").trim();
        if (!supplierId || seen.has(supplierId))
            continue;
        seen.add(supplierId);
        list.push({ supplierId, rate: Math.round(Number(entry?.rate || 0) * 100) / 100 });
    }
    return list;
}
const money = (n) => n.toFixed(2);
/** Changes the incoming rows make to approval fields, compared with what is stored. */
export async function computeApprovalChanges(db, tableName, rows) {
    const changes = [];
    if (tableName === "suppliers") {
        const touching = rows.filter((row) => row && "approvedBy" in row);
        if (!touching.length)
            return changes;
        const ids = touching.map((row) => String(row?.id || "").trim()).filter(Boolean);
        const [stored] = ids.length ? await db.query("SELECT id, name, approvedBy FROM `suppliers` WHERE id IN (?)", [ids]) : [[]];
        const byId = new Map(stored.map((row) => [String(row.id), row]));
        for (const row of touching) {
            const before = names(byId.get(String(row?.id || "").trim())?.approvedBy);
            const after = names(row.approvedBy);
            if (before.join(",") === after.join(","))
                continue;
            changes.push({
                entity: "Vendor",
                recordId: String(row.id || ""),
                recordName: String(row.name || byId.get(String(row.id))?.name || ""),
                field: "Approved By",
                oldValue: before.join(", "),
                newValue: after.join(", "),
            });
        }
        return changes;
    }
    if (tableName === "materials") {
        const touching = rows.filter((row) => row && ("approvalRequired" in row || "approvedVendors" in row));
        if (!touching.length)
            return changes;
        const ids = touching.map((row) => String(row?.id || "").trim()).filter(Boolean);
        const [stored] = ids.length ? await db.query("SELECT id, name, erpCode, approvalRequired, approvedVendors FROM `materials` WHERE id IN (?)", [ids]) : [[]];
        const byId = new Map(stored.map((row) => [String(row.id), row]));
        const pending = [];
        const supplierIds = new Set();
        for (const row of touching) {
            const prev = byId.get(String(row?.id || "").trim());
            const recordName = [row.erpCode || prev?.erpCode, row.name || prev?.name].filter(Boolean).join(" - ");
            if ("approvalRequired" in row && yesNo(prev?.approvalRequired) !== yesNo(row.approvalRequired)) {
                changes.push({ entity: "Material", recordId: String(row.id || ""), recordName, field: "Approval Required", oldValue: yesNo(prev?.approvalRequired), newValue: yesNo(row.approvalRequired) });
            }
            if ("approvedVendors" in row) {
                const old = parseApprovedVendors(prev?.approvedVendors);
                const next = parseApprovedVendors(row.approvedVendors);
                old.concat(next).forEach((entry) => supplierIds.add(entry.supplierId));
                pending.push({ row: { ...row, recordName }, old, next });
            }
        }
        if (!pending.length)
            return changes;
        const [supplierRows] = supplierIds.size ? await db.query("SELECT id, name FROM `suppliers` WHERE id IN (?)", [[...supplierIds]]) : [[]];
        const supplierName = new Map(supplierRows.map((row) => [String(row.id), String(row.name || "")]));
        const label = (id) => supplierName.get(id) || id;
        for (const { row, old, next } of pending) {
            const oldById = new Map(old.map((entry) => [entry.supplierId, entry]));
            const nextById = new Map(next.map((entry) => [entry.supplierId, entry]));
            const base = { entity: "Material", recordId: String(row.id || ""), recordName: row.recordName };
            for (const entry of next) {
                const before = oldById.get(entry.supplierId);
                if (!before)
                    changes.push({ ...base, field: `Approved vendor added: ${label(entry.supplierId)}`, oldValue: "", newValue: `Rate ${money(entry.rate)}` });
                else if (before.rate !== entry.rate)
                    changes.push({ ...base, field: `Approved rate: ${label(entry.supplierId)}`, oldValue: money(before.rate), newValue: money(entry.rate) });
            }
            for (const entry of old) {
                if (!nextById.has(entry.supplierId))
                    changes.push({ ...base, field: `Approved vendor removed: ${label(entry.supplierId)}`, oldValue: `Rate ${money(entry.rate)}`, newValue: "" });
            }
        }
    }
    return changes;
}
let tableReady = false;
async function ensureTable(db) {
    if (tableReady)
        return;
    await db.query(`CREATE TABLE IF NOT EXISTS \`approval_logs\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`at\` VARCHAR(40) NOT NULL,
    \`byName\` VARCHAR(255),
    \`byUserId\` VARCHAR(255),
    \`entity\` VARCHAR(30),
    \`recordId\` VARCHAR(36),
    \`recordName\` VARCHAR(500),
    \`field\` VARCHAR(500),
    \`oldValue\` TEXT,
    \`newValue\` TEXT,
    INDEX idx_approval_logs_record (\`recordId\`)
  )`);
    tableReady = true;
}
export async function insertApprovalLogs(db, changes, user) {
    if (!changes.length)
        return;
    await ensureTable(db);
    const at = new Date().toISOString();
    const byName = String(user?.name || user?.userId || user?.email || "").trim();
    const byUserId = String(user?.userId || user?.email || "").trim();
    const values = changes.map((change) => [randomUUID(), at, byName, byUserId, change.entity, change.recordId, change.recordName.slice(0, 500), change.field.slice(0, 500), change.oldValue, change.newValue]);
    await db.query("INSERT INTO `approval_logs` (id, at, byName, byUserId, entity, recordId, recordName, field, oldValue, newValue) VALUES ?", [values]);
}
export async function listApprovalLogs(db) {
    await ensureTable(db);
    const [rows] = await db.query("SELECT * FROM `approval_logs` ORDER BY `at` DESC LIMIT 5000");
    return rows;
}
