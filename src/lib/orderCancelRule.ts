// Order cancel rule (owner, 8-Dec-2026), for orders dated 17-11-2026 or later:
//  - a schedule cancel only frees that schedule's qty: it goes back to the order's
//    Yet to Schedule, so a new schedule is needed to produce it;
//  - an order is cancelled only through the order's own Cancelled Qty (Cancel Qty in
//    Orders Master or Pending Scheduling).
// Older orders keep the old rule: a schedule cancel also cancels it from the order.
// server/orderCancelRule.ts holds the same rule for the server.

export const ORDER_CANCEL_RULE_FROM = "2026-11-17";

type OrderLike = { qty?: unknown; orderDate?: unknown; cancelledQty?: unknown };
type ScheduleLike = { qty?: unknown; canceledQty?: unknown };

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function usesOrderLevelCancel(order: OrderLike | null | undefined) {
  return String(order?.orderDate || "").slice(0, 10) >= ORDER_CANCEL_RULE_FROM;
}

/** Order-level figures used by Pending Scheduling, Orders Master and the schedule forms. */
export function orderScheduleTotals(order: OrderLike | null | undefined, schedules: ScheduleLike[]) {
  const grossScheduled = schedules.reduce((sum, row) => sum + num(row.qty), 0);
  const scheduleCancelled = schedules.reduce((sum, row) => sum + num(row.canceledQty), 0);
  const activeScheduled = schedules.reduce((sum, row) => sum + Math.max(num(row.qty) - num(row.canceledQty), 0), 0);
  const newRule = usesOrderLevelCancel(order);
  const orderCancelled = num(order?.cancelledQty);
  // Qty of the order taken by its schedules (new rule: cancelled schedule qty is free again).
  const usedBySchedules = newRule ? activeScheduled : grossScheduled;
  return {
    newRule,
    grossScheduled,
    activeScheduled,
    scheduleCancelled,
    orderCancelled,
    usedBySchedules,
    /** Cancelled Qty shown for the order (Orders Master). */
    cancelledQty: newRule ? orderCancelled : scheduleCancelled + orderCancelled,
    yetToSchedule: num(order?.qty) - usedBySchedules - orderCancelled,
  };
}
