// Owner, 9-Dec-2026: Orders Master "Edit" — Admin and users with permission:orders-edit-uninvoiced
// may change Qty, PO Type / No / Date and Rate of an order whose invoiced qty is 0.
// Qty may not go below what schedules / the order cancel use, nor below the loaded qty.
// A new rate is copied to the order's loading slips not yet invoiced (same rule as the
// generic order save). Every edit is logged in order_edit_logs with old -> new values.
import crypto from "node:crypto";
import { orderScheduleUse } from "./orderCancelRule.js";
export const PERMISSION_EDIT_ORDER = "permission:orders-edit-uninvoiced";
let tableReady = false;
export async function ensureOrderEditLogTable(db) {
    if (tableReady)
        return;
    await db.query(`CREATE TABLE IF NOT EXISTS \`order_edit_logs\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`at\` VARCHAR(40) NOT NULL,
    \`orderId\` VARCHAR(36) NOT NULL,
    \`orderNo\` VARCHAR(80),
    \`changes\` TEXT,
    \`reason\` TEXT,
    \`byName\` VARCHAR(150),
    \`byUserId\` VARCHAR(36),
    INDEX \`idx_order_edit_logs_order\` (\`orderId\`)
  )`);
    tableReady = true;
}
export class OrderEditError extends Error {
    status;
    constructor(message, status = 400) { super(message); this.status = status; }
}
const num = (value) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };
const parseLines = (value) => {
    try {
        const lines = typeof value === "string" ? JSON.parse(value || "[]") : value;
        return Array.isArray(lines) ? lines : [];
    }
    catch {
        return [];
    }
};
/** Loaded and invoiced qty of an order, from its dispatch plans' loading slips. */
export async function orderLoadAndInvoice(conn, orderId) {
    const [planRows] = await conn.query("SELECT id FROM `dispatch_plans` WHERE orderId = ?", [orderId]);
    const planIds = new Set(planRows.map((row) => String(row.id)));
    const result = { planIds, loaded: 0, invoiced: 0, slips: [] };
    if (!planIds.size)
        return result;
    const [slipRows] = await conn.query("SELECT id, invoiceId, `lines`, loadingSource FROM `loading_slips` WHERE COALESCE(loadingSource, '') <> 'DIRECT'");
    const slips = slipRows
        .map((row) => ({ id: String(row.id), invoiceId: String(row.invoiceId || "").trim(), lines: parseLines(row.lines) }))
        .filter((slip) => slip.lines.some((line) => planIds.has(String(line?.dispatchPlanId || ""))));
    let invoicedIds = new Set();
    if (slips.length) {
        const [invRows] = await conn.query("SELECT DISTINCT loadingSlipId FROM `invoice_line_items` WHERE loadingSlipId IN (?)", [slips.map((slip) => slip.id)]);
        invoicedIds = new Set(invRows.map((row) => String(row.loadingSlipId)));
    }
    for (const slip of slips) {
        const invoiced = Boolean(slip.invoiceId) || invoicedIds.has(slip.id);
        const qty = slip.lines.filter((line) => planIds.has(String(line?.dispatchPlanId || ""))).reduce((sum, line) => sum + num(line?.loadedQty), 0);
        result.loaded += qty;
        if (invoiced)
            result.invoiced += qty;
        result.slips.push({ id: slip.id, lines: slip.lines, invoiced });
    }
    return result;
}
export async function editUninvoicedOrder(conn, orderId, input, who, userId) {
    const [orderRows] = await conn.query("SELECT * FROM `orders` WHERE id = ? LIMIT 1 FOR UPDATE", [orderId]);
    const order = orderRows[0];
    if (!order)
        throw new OrderEditError("Order not found.", 404);
    if (String(order.status || "") === "Cancelled")
        throw new OrderEditError("A cancelled order cannot be edited.");
    const reason = String(input.reason || "").trim().slice(0, 1000);
    if (!reason)
        throw new OrderEditError("Enter the reason for the edit.");
    const usage = await orderLoadAndInvoice(conn, orderId);
    if (usage.invoiced > 0)
        throw new OrderEditError(`This order already has ${usage.invoiced} invoiced. Only orders with invoiced qty 0 can be edited.`);
    const qty = Number(input.qty);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty))
        throw new OrderEditError("Order Qty must be a whole number above 0.");
    const rate = Number(input.rate);
    if (!Number.isFinite(rate) || rate <= 0)
        throw new OrderEditError("Rate must be above 0.");
    const poType = String(input.poType || "").trim();
    if (poType !== "Verbal" && poType !== "Ref No.")
        throw new OrderEditError("PO Type must be Verbal or Ref No.");
    let poNumber = String(input.poNumber || "").trim();
    const poDate = String(input.poDate || "").trim();
    if (poDate && !/^\d{4}-\d{2}-\d{2}$/.test(poDate))
        throw new OrderEditError("PO Date must be a valid date.");
    if (poType === "Ref No.") {
        if (!poNumber)
            throw new OrderEditError("Enter the PO Number for a Ref No. order.");
        if (poNumber.length > 100)
            throw new OrderEditError("PO Number is too long (max 100 characters).");
    }
    else {
        const [yyyy, mm, dd] = String(order.orderDate || "").slice(0, 10).split("-");
        if (!yyyy || !mm || !dd || !String(order.erpCode || "").trim())
            throw new OrderEditError("The order needs an Order Date and ERP to make its Verbal PO Number.");
        poNumber = `VERBAL-${dd}/${mm}/${yyyy.slice(-2)}-${String(order.erpCode).trim()}`;
    }
    const poKey = poNumber.replace(/\s+/g, "").toUpperCase();
    // Owner, 9-Dec-2026: putting back a PO this order itself had before (its Edit History) is
    // allowed even when other orders share it (old sheet orders often share one PO).
    const [historyRows] = await conn.query("SELECT changes FROM `order_edit_logs` WHERE orderId = ?", [orderId]);
    const earlierPos = new Set();
    for (const row of historyRows) {
        let list = [];
        try {
            list = JSON.parse(String(row.changes || "[]"));
        }
        catch {
            list = [];
        }
        for (const change of list)
            if (change?.field === "PO No")
                earlierPos.add(String(change.from || "").replace(/\s+/g, "").toUpperCase());
    }
    const unchangedPo = String(order.poNumber || "").replace(/\s+/g, "").toUpperCase() === poKey;
    const [dupRows] = unchangedPo || earlierPos.has(poKey) ? [[]] : await conn.query("SELECT orderNo FROM `orders` WHERE id <> ? AND COALESCE(status, '') <> 'Cancelled' AND UPPER(REPLACE(COALESCE(poNumber, ''), ' ', '')) = ? AND companyId = ? AND itemId = ? LIMIT 1", [orderId, poKey, String(order.companyId || ""), String(order.itemId || "")]);
    if (dupRows[0])
        throw new OrderEditError(`PO Number ${poNumber} with this item is already on ${dupRows[0].orderNo || "another order"} for this company.`);
    const [scheduleRows] = await conn.query("SELECT qty, canceledQty FROM `orders_schedule` WHERE orderId = ?", [orderId]);
    const use = orderScheduleUse({ ...order, qty }, scheduleRows);
    if (use.yetToSchedule < -1e-9) {
        throw new OrderEditError(`Order Qty cannot be less than ${use.used + use.orderCancelled} (scheduled ${use.used}${use.orderCancelled ? ` + cancelled ${use.orderCancelled}` : ""}). Cancel schedule qty first to go lower.`);
    }
    if (qty + 1e-9 < usage.loaded)
        throw new OrderEditError(`Order Qty cannot be less than the ${usage.loaded} already loaded.`);
    const oldPoDate = String(order.poDate || "").slice(0, 10);
    const changes = [];
    const track = (field, from, to, same) => { if (!same)
        changes.push({ field, from, to }); };
    track("Order Qty", num(order.qty), qty, Math.abs(num(order.qty) - qty) < 1e-9);
    track("Rate", num(order.rate), rate, Math.abs(num(order.rate) - rate) < 1e-4);
    track("PO Type", order.poType || "", poType, String(order.poType || "") === poType);
    track("PO No", order.poNumber || "", poNumber, String(order.poNumber || "") === poNumber);
    track("PO Date", oldPoDate, poDate, oldPoDate === poDate);
    if (!changes.length)
        throw new OrderEditError("Nothing changed.");
    let status = String(order.status || "");
    if (status === "Scheduled" && use.yetToSchedule > 1e-9)
        status = "Pending Scheduling";
    else if (status === "Pending Scheduling" && use.yetToSchedule <= 1e-9)
        status = "Scheduled";
    const at = new Date().toISOString();
    const orderAmount = Math.round(qty * rate * 100) / 100;
    const summary = changes.map((change) => `${change.field} ${change.from || "-"} → ${change.to || "-"}`).join(", ");
    const remarks = [String(order.remarks || "").trim(), `Edited on ${at.slice(0, 10).split("-").reverse().join("-")} by ${who}: ${summary} (${reason})`].filter(Boolean).join(" | ");
    await conn.query("UPDATE `orders` SET qty = ?, rate = ?, orderAmount = ?, poType = ?, poNumber = ?, poDate = ?, status = ?, remarks = ?, updatedBy = ?, updateTimestamp = ? WHERE id = ?", [qty, rate, orderAmount, poType, poNumber, poDate || null, status, remarks, who, at, orderId]);
    // New rate -> the order's loading slips not yet invoiced (and the FG item's order rate).
    let slipsChanged = 0;
    if (changes.some((change) => change.field === "Rate")) {
        if (String(order.itemSource || "") === "FG" && order.itemId) {
            await conn.query("UPDATE `npd` SET `orderRate` = ?, `updatedBy` = ?, `updateTimestamp` = ? WHERE id = ?", [rate, who, at, order.itemId]);
        }
        for (const slip of usage.slips) {
            if (slip.invoiced)
                continue;
            let changed = false;
            const nextLines = slip.lines.map((line) => {
                if (!usage.planIds.has(String(line?.dispatchPlanId || "")))
                    return line;
                if (Math.abs(num(line?.rate) - rate) <= 0.0001)
                    return line;
                changed = true;
                return { ...line, rate };
            });
            if (changed) {
                await conn.query("UPDATE `loading_slips` SET `lines` = ?, `updatedBy` = ?, `updateTimestamp` = ? WHERE id = ?", [JSON.stringify(nextLines), who, at, slip.id]);
                slipsChanged += 1;
            }
        }
    }
    await conn.query("INSERT INTO `order_edit_logs` (id, at, orderId, orderNo, changes, reason, byName, byUserId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), at, orderId, order.orderNo || null, JSON.stringify(changes), reason, who, userId || null]);
    return { qty, rate, orderAmount, poType, poNumber, poDate, status, changes, slipsChanged };
}
