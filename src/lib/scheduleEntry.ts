// Orders still to be scheduled, as the New Schedule form and Pending Schedule Linking
// show them (owner, 8-Dec-2026). Same numbers as Pending Scheduling:
//   Yet to Schedule and Already Scheduled follow lib/orderCancelRule.ts.
import type { Company, Order, OrderSchedule } from "../types";
import type { OrderCatalogItem } from "./orderItems";
import { getOrderItemDisplayName, normalizeOrderItemSource } from "./orderItems";
import { orderScheduleTotals } from "./orderCancelRule";

export type PendingScheduleOrder = {
  order: Order;
  companyName: string;
  itemKey: string;
  itemName: string;
  erp: string;
  orderQty: number;
  scheduledQty: number;
  yetToSchedule: number;
};

const norm = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Item key used by the forms' ERP / Item dropdown: "FG:<id>", or "OTHER:<description>". */
export function orderItemKey(order: Pick<Order, "itemId" | "itemSource" | "itemDescription">) {
  const id = String(order.itemId || "").trim();
  if (id) return `${normalizeOrderItemSource(order.itemSource)}:${id}`;
  return `OTHER:${norm(order.itemDescription)}`;
}

export function catalogItemKey(item: Pick<OrderCatalogItem, "id" | "source">) {
  return `${normalizeOrderItemSource(item.source)}:${String(item.id || "").trim()}`;
}

export function computePendingScheduleOrders(args: {
  orders: Order[];
  schedules: OrderSchedule[];
  companies: Company[];
  resolveOrderItem: (order: Order) => OrderCatalogItem | null | undefined;
}): PendingScheduleOrder[] {
  const schedulesByOrder = new Map<string, OrderSchedule[]>();
  args.schedules.forEach((schedule) => {
    const key = String(schedule.orderId || "");
    const list = schedulesByOrder.get(key) || [];
    list.push(schedule);
    schedulesByOrder.set(key, list);
  });
  const companyName = new Map(args.companies.map((company) => [String(company.id), String(company.name || "")]));
  return args.orders
    .filter((order) => order.status === "Pending Scheduling")
    .map((order) => {
      const totals = orderScheduleTotals(order, schedulesByOrder.get(String(order.id)) || []);
      const item = args.resolveOrderItem(order);
      const description = String(order.itemDescription || "").trim();
      return {
        order,
        companyName: companyName.get(String(order.companyId)) || "",
        itemKey: orderItemKey(order),
        itemName: item ? getOrderItemDisplayName(item) : description ? `OTHER: ${description}` : "",
        erp: String(item?.erp || order.erpCode || "").trim(),
        orderQty: Number(order.qty || 0),
        scheduledQty: totals.activeScheduled,
        yetToSchedule: totals.yetToSchedule,
      };
    })
    .filter((row) => row.yetToSchedule > 0)
    .sort((a, b) => String(a.order.orderDate || "").localeCompare(String(b.order.orderDate || "")) || String(a.order.orderNo || "").localeCompare(String(b.order.orderNo || ""), undefined, { numeric: true }));
}

export const fmtQty = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : String(value ?? "");
};
export const fmtRate = (value: unknown) => (value === null || value === undefined || value === "" ? "-" : `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const fmtDmy = (value: unknown) => {
  const [y, m, d] = String(value || "").slice(0, 10).split("-");
  return y && m && d ? `${d}-${m}-${y}` : String(value || "") || "-";
};
/** Today in India as YYYY-MM-DD. */
export const indiaToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
