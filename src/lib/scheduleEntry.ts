// Orders still to be scheduled, as the New Schedule form and Pending Schedule Linking
// show them (owner, 8-Dec-2026). Same numbers as Pending Scheduling:
//   Yet to Schedule = Order Qty - all schedule rows (cancelled lines included)
//   Already Scheduled = schedule rows - cancelled qty
import type { Company, Order, OrderSchedule } from "../types";
import type { OrderCatalogItem } from "./orderItems";
import { getOrderItemDisplayName, normalizeOrderItemSource } from "./orderItems";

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
  const grossByOrder = new Map<string, number>();
  const cancelByOrder = new Map<string, number>();
  args.schedules.forEach((schedule) => {
    const key = String(schedule.orderId || "");
    grossByOrder.set(key, (grossByOrder.get(key) || 0) + (Number(schedule.qty) || 0));
    cancelByOrder.set(key, (cancelByOrder.get(key) || 0) + (Number(schedule.canceledQty) || 0));
  });
  const companyName = new Map(args.companies.map((company) => [String(company.id), String(company.name || "")]));
  return args.orders
    .filter((order) => order.status === "Pending Scheduling")
    .map((order) => {
      const gross = grossByOrder.get(String(order.id)) || 0;
      const item = args.resolveOrderItem(order);
      const description = String(order.itemDescription || "").trim();
      return {
        order,
        companyName: companyName.get(String(order.companyId)) || "",
        itemKey: orderItemKey(order),
        itemName: item ? getOrderItemDisplayName(item) : description ? `OTHER: ${description}` : "",
        erp: String(item?.erp || order.erpCode || "").trim(),
        orderQty: Number(order.qty || 0),
        scheduledQty: Math.max(0, gross - (cancelByOrder.get(String(order.id)) || 0)),
        yetToSchedule: Number(order.qty || 0) - gross,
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
