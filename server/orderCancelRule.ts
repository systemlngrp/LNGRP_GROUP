// Same rule as src/lib/orderCancelRule.ts (owner, 8-Dec-2026): for orders dated 17-11-2026 or
// later a schedule cancel frees the qty back to the order; only the order's own cancelledQty
// cancels qty from the order. Older orders keep the old rule.
export const ORDER_CANCEL_RULE_FROM = "2026-11-17";
const num = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };
export function usesOrderLevelCancel(orderDate: unknown) {
  return String(orderDate || "").slice(0, 10) >= ORDER_CANCEL_RULE_FROM;
}
/** Qty of the order taken by schedules, and the Yet to Schedule balance. */
export function orderScheduleUse(order: { qty?: unknown; orderDate?: unknown; cancelledQty?: unknown }, schedules: Array<{ qty?: unknown; canceledQty?: unknown }>) {
  const gross = schedules.reduce((sum, row) => sum + num(row.qty), 0);
  const active = schedules.reduce((sum, row) => sum + Math.max(num(row.qty) - num(row.canceledQty), 0), 0);
  const used = usesOrderLevelCancel(order.orderDate) ? active : gross;
  const orderCancelled = num(order.cancelledQty);
  return { used, orderCancelled, yetToSchedule: num(order.qty) - used - orderCancelled };
}
