import type { Company, Order, OrderSchedule } from "../types";

// Pending PO (owner, 7-Dec-2026): open orders whose customer PO is not in yet.
//  a) PO Number blank, or
//  b) PO Type Verbal for a company marked PO Applicable = Yes.
// One row per open schedule (qty − cancelled > 0); an order with no open
// schedule shows as one row without a schedule.

export type PendingPoReason = "PO missing" | "Verbal PO";

export type PendingPoRow = {
  key: string;
  order: Order;
  schedule?: OrderSchedule;
  company?: Company;
  reason: PendingPoReason;
};

const isClosedOrder = (order: Order) => /cancel|reject|close/i.test(String(order.status || ""));

export function pendingPoReason(order: Order, poApplicableCompanyIds: Set<string>): PendingPoReason | null {
  if (isClosedOrder(order)) return null;
  if (!String(order.poNumber || "").trim()) return "PO missing";
  if (String(order.poType || "").trim() === "Verbal" && poApplicableCompanyIds.has(String(order.companyId || ""))) return "Verbal PO";
  return null;
}

export function computePendingPoRows(args: { orders: Order[]; schedules: OrderSchedule[]; companies: Company[] }): PendingPoRow[] {
  const companyById = new Map(args.companies.map((company) => [String(company.id), company]));
  const poApplicable = new Set(args.companies.filter((company) => company.poApplicable === "Yes").map((company) => String(company.id)));
  const openSchedulesByOrder = new Map<string, OrderSchedule[]>();
  args.schedules.forEach((schedule) => {
    if (Number(schedule.qty || 0) - Number(schedule.canceledQty || 0) <= 0) return;
    const orderId = String(schedule.orderId || "");
    const list = openSchedulesByOrder.get(orderId) || [];
    list.push(schedule);
    openSchedulesByOrder.set(orderId, list);
  });
  const rows: PendingPoRow[] = [];
  args.orders.forEach((order) => {
    const reason = pendingPoReason(order, poApplicable);
    if (!reason) return;
    const company = companyById.get(String(order.companyId || ""));
    const schedules = openSchedulesByOrder.get(String(order.id)) || [];
    if (!schedules.length) {
      rows.push({ key: `order-${order.id}`, order, company, reason });
      return;
    }
    schedules.forEach((schedule) => rows.push({ key: `schedule-${schedule.id}`, order, schedule, company, reason }));
  });
  return rows;
}
