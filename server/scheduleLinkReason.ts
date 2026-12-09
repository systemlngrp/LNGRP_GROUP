// AI Reason on Pending Schedule Linking (owner, 9-Dec-2026): one plain line on why a
// schedule saved by the AI from a mail was not added to an order, e.g. "Order X on PO P
// has only 60 left to schedule; this schedule asks 2,000."
import { orderScheduleUse } from "./orderCancelRule.js";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };

export type ReasonOrder = {
  id: string;
  orderNo: string;
  status: string;
  companyId: string;
  companyName: string;
  itemId: string;
  itemName?: string;
  poNumber: string;
  /** Yet to Schedule qty (order qty less schedules and order-level cancels). */
  left: number;
};

export type ReasonInput = {
  companyId: string;
  companyName: string;
  itemId: string;
  itemName: string;
  poNumber: string;
  qty: number;
  /** The mail's total for this item over all its dates, when more than this one date. */
  mailTotal?: number;
};

const loosePo = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(PO|PONO|PONUMBER)(?=\d)/, "");
const samePo = (a: unknown, b: unknown) => Boolean(loosePo(a)) && loosePo(a) === loosePo(b);
const showQty = (value: number) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const nameKey = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const num = (value: unknown) => { const n = Number(String(value ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };

/** The POs named in one PO field: "4500879276,4500879974" is two POs. */
export function splitPoNumbers(value: unknown) {
  return String(value || "").split(/[,;&]|\band\b/i).map((part) => part.trim()).filter((part) => loosePo(part));
}

const statusText = (order: ReasonOrder) => {
  if (order.status === "Scheduled") return "already fully scheduled";
  if (order.status === "Pending Scheduling") return `in Pending Scheduling with ${showQty(Math.max(0, order.left))} left to schedule`;
  return `in ${order.status || "no status"}, not yet in Pending Scheduling`;
};

/** The reason line, from the orders of this PO and of this party + item. */
export function scheduleLinkReason(input: ReasonInput, candidates: ReasonOrder[]): string {
  const pos = splitPoNumbers(input.poNumber);
  const qty = showQty(input.qty);
  const notes: string[] = [];
  const multi = pos.length > 1 ? `The PO field has ${pos.length} POs (${pos.join(", ")}); a schedule is matched to one PO only.` : "";
  const finish = () => [...notes, multi].filter(Boolean).join(" ");
  const active = candidates.filter((order) => order.status !== "Cancelled");
  const onAnyPo = (order: ReasonOrder) => pos.some((po) => samePo(order.poNumber, po));
  const poLabel = pos.length ? `PO ${pos.join(" / ")}` : "";

  if (!input.itemId) {
    // The item was not matched: find it among the orders on this PO by its name.
    const poOrders = pos.length ? active.filter(onAnyPo) : [];
    const wanted = nameKey(input.itemName);
    const byName = wanted.length >= 8 ? poOrders.filter((order) => nameKey(order.itemName).startsWith(wanted) || nameKey(order.itemName).includes(wanted)) : [];
    const itemIds = [...new Set(byName.map((order) => order.itemId).filter(Boolean))];
    if (itemIds.length === 1) {
      const found = byName.find((order) => order.itemId === itemIds[0])!;
      if (found.companyId !== input.companyId) {
        notes.push(`Party mismatch: the AI read the party as "${input.companyName}", but ${poLabel} and this item are under "${found.companyName}", so the item was looked for in the wrong party's items.`);
      } else {
        notes.push(`The item "${input.itemName}" was not matched to its ERP item by the AI, though ${poLabel} has it (${found.itemName}).`);
      }
      const rest = scheduleLinkReason({ ...input, companyId: found.companyId, companyName: found.companyName, itemId: found.itemId, poNumber: input.poNumber }, candidates);
      return [...notes, rest.replace(multi, "").trim(), multi].filter(Boolean).join(" ");
    }
    const otherParty = poOrders.filter((order) => order.companyId !== input.companyId);
    if (otherParty.length && !poOrders.some((order) => order.companyId === input.companyId)) {
      notes.push(`Party mismatch: the AI read the party as "${input.companyName}", but the orders on ${poLabel} are under "${otherParty[0].companyName}", so the item was looked for in the wrong party's items.`);
      notes.push(`No order on this PO has an item named like "${input.itemName}".`);
    } else if (poOrders.length) {
      notes.push(`The item "${input.itemName}" was not matched to an ERP item, and no order on ${poLabel} has an item named like it.`);
    } else {
      notes.push(`The item "${input.itemName}" was not matched to an ERP item${pos.length ? `, and no order found for ${poLabel}` : ""}.`);
    }
    return finish();
  }
  const sameItem = active.filter((order) => order.companyId === input.companyId && order.itemId === input.itemId);
  const onPo = pos.length ? sameItem.filter(onAnyPo) : sameItem;

  if (!onPo.length) {
    const poOrders = pos.length ? active.filter(onAnyPo) : [];
    const otherParty = poOrders.filter((order) => order.itemId === input.itemId && order.companyId !== input.companyId);
    if (otherParty.length) {
      const order = otherParty[0];
      notes.push(`Party not matched: order ${order.orderNo} for ${poLabel} and this item is under "${order.companyName}", but the AI read the party as "${input.companyName}".`);
    } else if (poOrders.some((order) => order.companyId === input.companyId)) {
      notes.push(`${poLabel} has orders for other items, but none for this item.`);
    } else if (pos.length) {
      notes.push(`No order found for ${poLabel}.`);
    } else {
      notes.push("No PO number in the mail, and no order found for this party and item.");
    }
    const elsewhere = sameItem.filter((order) => order.status === "Pending Scheduling" && order.left >= input.qty - 1e-9);
    if (elsewhere.length) notes.push(`Open on other POs for this item: ${elsewhere.slice(0, 3).map((order) => `${order.orderNo} (PO ${order.poNumber || "-"}, ${showQty(order.left)} left)`).join(", ")}.`);
    return finish();
  }

  const pending = onPo.filter((order) => order.status === "Pending Scheduling");
  const fits = pending.filter((order) => order.left >= input.qty - 1e-9);
  if (fits.length > 1) {
    notes.push(`${fits.length} orders could take it (${fits.slice(0, 4).map((order) => `${order.orderNo}: ${showQty(order.left)} left`).join(", ")}), so the AI did not choose; pick one with Link.`);
  } else if (fits.length === 1) {
    const order = fits[0];
    if (input.mailTotal && input.mailTotal > order.left + 1e-9) notes.push(`Order ${order.orderNo} has ${showQty(order.left)} left to schedule: enough for this ${qty}, but not for the mail's total of ${showQty(input.mailTotal)} for this item, so the AI did not split it.`);
    else notes.push(`Order ${order.orderNo} can take it now (${showQty(order.left)} left to schedule); use Link.`);
  } else if (pending.length) {
    notes.push(`${pending.slice(0, 3).map((order) => `Order ${order.orderNo} on PO ${order.poNumber || "-"} has only ${showQty(Math.max(0, order.left))} left to schedule`).join("; ")}; this schedule asks ${qty}.`);
    const top = pending[0];
    if (pos.length) notes.push(`If the customer raised the PO qty, open Link and request +${showQty(Math.ceil(input.qty - Math.max(0, top.left)))} on ${top.orderNo}; it links itself once approved. Otherwise use + Order.`);
  } else {
    const list = onPo.slice(0, 3).map((order) => `Order ${order.orderNo} on PO ${order.poNumber || "-"} is ${statusText(order)}`).join("; ");
    notes.push(`${list}. No order on this PO can take ${qty}.`);
    const raisable = onPo.find((order) => order.status === "Scheduled");
    notes.push(raisable && pos.length ? `If the customer raised the PO qty, open Link and request +${qty} on ${raisable.orderNo}; it links itself once approved. Otherwise use + Order.` : "A new order (+ Order) is needed.");
  }
  return finish();
}

/** Loads the orders the reason needs: this party + item, and every order on the PO(s). */
export async function loadReasonOrders(db: Db, input: Pick<ReasonInput, "companyId" | "itemId" | "poNumber">): Promise<ReasonOrder[]> {
  const pos = splitPoNumbers(input.poNumber);
  const where: string[] = [];
  const params: any[] = [];
  if (input.companyId && input.itemId) { where.push("(o.`companyId` = ? AND o.`itemId` = ?)"); params.push(input.companyId, input.itemId); }
  for (const po of pos) {
    const digits = loosePo(po);
    if (digits.length < 4) continue;
    where.push("REPLACE(REPLACE(o.`poNumber`, ' ', ''), '-', '') LIKE ?");
    params.push(`%${digits}%`);
  }
  if (!where.length) return [];
  const [rows] = await db.query(`SELECT o.\`id\`, o.\`orderNo\`, o.\`orderDate\`, o.\`status\`, o.\`companyId\`, o.\`itemId\`, o.\`itemDescription\`, o.\`qty\`, o.\`cancelledQty\`, o.\`poNumber\` FROM \`orders\` o WHERE ${where.join(" OR ")} LIMIT 300`, params);
  const orders = rows as any[];
  if (!orders.length) return [];
  const ids = orders.map((row) => String(row.id));
  const [scheduleRows] = await db.query("SELECT `orderId`, `qty`, `canceledQty` FROM `orders_schedule` WHERE `orderId` IN (?)", [ids]);
  const byOrder = new Map<string, any[]>();
  for (const row of scheduleRows as any[]) {
    const list = byOrder.get(String(row.orderId)) || [];
    list.push(row);
    byOrder.set(String(row.orderId), list);
  }
  const itemIds = [...new Set(orders.map((row) => String(row.itemId || "")).filter(Boolean))];
  const itemNames = new Map<string, string>();
  if (itemIds.length) {
    const [npdRows] = await db.query("SELECT `id`, `itemName` FROM `npd` WHERE `id` IN (?)", [itemIds]).catch(() => [[]]);
    for (const row of npdRows as any[]) itemNames.set(String(row.id), String(row.itemName || ""));
  }
  const companyIds = [...new Set(orders.map((row) => String(row.companyId || "")).filter(Boolean))];
  const names = new Map<string, string>();
  if (companyIds.length) {
    const [companyRows] = await db.query("SELECT `id`, `name` FROM `companies` WHERE `id` IN (?)", [companyIds]).catch(() => [[]]);
    for (const row of companyRows as any[]) names.set(String(row.id), String(row.name || ""));
  }
  return orders.map((row) => ({
    id: String(row.id),
    orderNo: String(row.orderNo || ""),
    status: String(row.status || ""),
    companyId: String(row.companyId || ""),
    companyName: names.get(String(row.companyId || "")) || "",
    itemId: String(row.itemId || ""),
    itemName: itemNames.get(String(row.itemId || "")) || String(row.itemDescription || ""),
    poNumber: String(row.poNumber || ""),
    left: orderScheduleUse({ qty: num(row.qty), orderDate: row.orderDate, cancelledQty: row.cancelledQty }, byOrder.get(String(row.id)) || []).yetToSchedule,
  }));
}

/** The reason for one schedule, or "" when it cannot be worked out. */
export async function explainUnlinkedSchedule(db: Db, input: ReasonInput): Promise<string> {
  try {
    return scheduleLinkReason(input, await loadReasonOrders(db, input)).slice(0, 1000);
  } catch (error) {
    console.warn("[schedule-link-reason] failed", (error as Error).message);
    return "";
  }
}
