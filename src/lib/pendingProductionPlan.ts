// Which schedules show in Production → Pending (Pending Production Plan). Shared by that page and
// the Orders Dashboard tile (owner, 11-Dec-2026) so both always count the same schedules.
import type { Order, OrderSchedule } from "../types";
import { isPlannableProductionOrder } from "./pendingPo";

export function getPendingProductionQty(schedule: OrderSchedule, consumedQty: number) {
  // Owner, 21-Dec-2026: a schedule added to another job (Edit Plan Qty) is planned there.
  if (String(schedule.linkedProductionId || "").trim()) return 0;
  return Math.max(Number(schedule.qty || 0) - Number(consumedQty || 0) - Number(schedule.canceledQty || 0), 0);
}

export function parseLocalYmd(dateStr?: string) {
  if (!dateStr) return null;
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

/** End of the day two days from now: schedules due up to then can be planned. */
export function pendingProductionCutoff(now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() + 2);
  cutoff.setHours(23, 59, 59, 999);
  return cutoff;
}

export function isPendingProductionPlanSchedule(args: {
  schedule: OrderSchedule;
  order?: Order;
  consumedQty: number;
  poApplicable: Set<string>;
  resolveOrderItem?: (order?: Order) => unknown;
  cutoff: Date;
}) {
  if (getPendingProductionQty(args.schedule, args.consumedQty) <= 0) return false;
  if (!isPlannableProductionOrder(args.order, args.poApplicable, args.resolveOrderItem)) return false;
  const scheduledDate = parseLocalYmd(args.schedule.scheduledDate);
  if (!scheduledDate) return false;
  return scheduledDate.getTime() <= args.cutoff.getTime();
}
