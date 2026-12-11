import type { Company, Order, OrderSchedule } from "../types";
import { normalizeOrderItemSource } from "./orderItems";

// Pending PO & ERP Selection (owner, 7-Dec-2026): open orders that are missing
//  - the PO: PO Number blank, or a Verbal PO for a company marked PO Applicable = Yes, and/or
//  - the ERP: an OTHER order (typed Item Description, no item selected yet).
// One row per open schedule (qty − cancelled > 0); an order with no open
// schedule shows as one row without a schedule.

export type PendingPoReason = "PO missing" | "Verbal PO";
export type PendingFor = "PO" | "ERP" | "PO + ERP";

export type PendingPoRow = {
  key: string;
  order: Order;
  schedule?: OrderSchedule;
  company?: Company;
  /** Why the PO is pending (null when only the ERP is pending). */
  reason: PendingPoReason | null;
  erpPending: boolean;
  pendingFor: PendingFor;
};

const isClosedOrder = (order: Order) => /cancel|reject|close/i.test(String(order.status || ""));

/** OTHER order whose actual item is not selected yet. */
export function isErpPending(order?: Order | null) {
  return Boolean(order) && !String(order?.itemId || "").trim() && Boolean(String(order?.itemDescription || "").trim());
}

/** The PO is checked only on orders dated from this day (owner, 10-Dec-2026); older ones were marked Verbal. */
export const PO_REQUIRED_FROM = "2026-12-08";
export const poRequiredFor = (order: Order) => String(order.orderDate || "").slice(0, 10) >= PO_REQUIRED_FROM;

export function pendingPoReason(order: Order, poApplicableCompanyIds: Set<string>): PendingPoReason | null {
  if (isClosedOrder(order)) return null;
  if (!poRequiredFor(order)) return null;
  if (!String(order.poNumber || "").trim()) return "PO missing";
  if (String(order.poType || "").trim() === "Verbal" && poApplicableCompanyIds.has(String(order.companyId || ""))) return "Verbal PO";
  return null;
}

export function poApplicableCompanyIds(companies: Company[]) {
  return new Set(companies.filter((company) => company.poApplicable === "Yes").map((company) => String(company.id)));
}

/** What still blocks production planning for an order: [] when nothing. */
export function orderPlanningBlocks(order: Order | undefined | null, poApplicable: Set<string>): Array<"PO" | "ERP"> {
  if (!order || isClosedOrder(order)) return [];
  const blocks: Array<"PO" | "ERP"> = [];
  if (pendingPoReason(order, poApplicable)) blocks.push("PO");
  if (isErpPending(order)) blocks.push("ERP");
  return blocks;
}

export function computePendingPoRows(args: { orders: Order[]; schedules: OrderSchedule[]; companies: Company[] }): PendingPoRow[] {
  const companyById = new Map(args.companies.map((company) => [String(company.id), company]));
  const poApplicable = poApplicableCompanyIds(args.companies);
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
    if (isClosedOrder(order)) return;
    const reason = pendingPoReason(order, poApplicable);
    const erpPending = isErpPending(order);
    if (!reason && !erpPending) return;
    const pendingFor: PendingFor = reason && erpPending ? "PO + ERP" : reason ? "PO" : "ERP";
    const company = companyById.get(String(order.companyId || ""));
    const schedules = openSchedulesByOrder.get(String(order.id)) || [];
    if (!schedules.length) {
      rows.push({ key: `order-${order.id}`, order, company, reason, erpPending, pendingFor });
      return;
    }
    schedules.forEach((schedule) => rows.push({ key: `schedule-${schedule.id}`, order, schedule, company, reason, erpPending, pendingFor }));
  });
  return rows;
}

/**
 * Pending Production Plan shows only schedules that can be planned now (owner, 11-Dec-2026):
 * FG order, PO and ERP not pending, Box Type filled in the NPD. Others wait in
 * Pending Schedule Linking (no order), Pending PO & ERP Selection or Pending NPD.
 * Without resolveOrderItem the Box Type is not checked.
 */
export function isPlannableProductionOrder(
  order: Order | undefined | null,
  poApplicable: Set<string>,
  resolveOrderItem?: (order?: Order) => unknown
) {
  if (!order) return false;
  if (normalizeOrderItemSource(order.itemSource) !== "FG") return false;
  if (orderPlanningBlocks(order, poApplicable).length) return false;
  if (resolveOrderItem) {
    const item = resolveOrderItem(order) as { boxType?: string; raw?: { boxType?: string } } | undefined;
    if (!String(item?.boxType || item?.raw?.boxType || "").trim()) return false;
  }
  return true;
}
