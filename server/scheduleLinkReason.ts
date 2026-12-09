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

/** The POs named in one PO field: "4500879276,4500879974" is two POs; so is "6500676276/6500671997". */
export function splitPoNumbers(value: unknown) {
  return String(value || "").split(/[,;&]|\band\b/i).flatMap((part) => {
    const slashed = part.split("/").map((piece) => piece.trim());
    // "/" separates POs only when every piece is a long number; "PO/26-27/15" stays one PO.
    return slashed.length > 1 && slashed.every((piece) => /^\d{6,}$/.test(piece)) ? slashed : [part.trim()];
  }).filter((part) => loosePo(part));
}

export type PartyFixRow = { companyId: string; itemId: string; itemName: string };
export type PartyFixCompany = { id: string; name: string };
export type PartyFixItem = { id: string; erp: string; itemName: string; companyId: string; source?: string };
/**
 * For a schedule saved under the wrong one of parties sharing a GSTIN (owner, 9-Dec-2026):
 * the party the PO's orders are under, else the one party that has this item; and that
 * party's item with the same name (exact, else the one item starting with it).
 */
export function fixScheduleParty(row: PartyFixRow, siblings: PartyFixCompany[], poOwnerIds: string[], items: PartyFixItem[]): { company: PartyFixCompany; item?: PartyFixItem; why: string } | null {
  const byId = new Map(siblings.map((company) => [company.id, company]));
  const key = nameKey(row.itemName);
  const sameName = (party: string) => {
    const own = items.filter((item) => item.companyId === party);
    const exact = own.filter((item) => nameKey(item.itemName) === key);
    if (exact.length === 1) return exact[0];
    const starts = key.length >= 10 ? own.filter((item) => nameKey(item.itemName).startsWith(key) || key.startsWith(nameKey(item.itemName))) : [];
    return starts.length === 1 ? starts[0] : undefined;
  };
  if (siblings.length < 2) {
    // One party: only an unmatched item is looked for again (e.g. a liner in the Plate Item Master).
    const own = byId.get(row.companyId);
    const item = own && !row.itemId ? sameName(own.id) : undefined;
    return own && item ? { company: own, item, why: "" } : null;
  }
  const owners = [...new Set(poOwnerIds)].filter((id) => byId.has(id));
  let target = owners.length === 1 ? owners[0] : "";
  let why = target && target !== row.companyId ? "the PO's orders are under this party" : "";
  if (!target && !row.itemId) {
    const holders = siblings.filter((company) => sameName(company.id));
    if (holders.length === 1) { target = holders[0].id; why = holders[0].id !== row.companyId ? "this item is under this party" : ""; }
  }
  if (!target) return null;
  const item = !row.itemId || target !== row.companyId ? sameName(target) : undefined;
  if (target === row.companyId && !item) return null;
  return { company: byId.get(target)!, item, why };
}

// Masters read by the recheck are kept for a minute, so one list load does not read them once per row.
const masterCache = new Map<string, { at: number; rows: any[] }>();
async function cached(key: string, load: () => Promise<any[]>): Promise<any[]> {
  const hit = masterCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.rows;
  const rows = (await load()) || [];
  masterCache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Loads what fixScheduleParty needs and applies it to the row in the database. Returns a note, or "". */
export async function recheckScheduleParty(db: Db, row: { id: string; companyId: string; companyName: string; itemId: string; itemName: string; poNumber: string }): Promise<string> {
  const companyRows = await cached("companies", () => db.query("SELECT `id`, `name`, `gstNo`, `active` FROM `companies`").then(([rows]: any) => rows));
  const gstOf = (value: unknown) => String(value || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
  const own = (companyRows as any[]).find((company) => String(company.id) === row.companyId);
  if (!own) return "";
  const gst = gstOf(own.gstNo);
  const siblings = gst.length === 15 ? (companyRows as any[]).filter((company) => gstOf(company.gstNo) === gst && String(company.active || "") !== "No").map((company) => ({ id: String(company.id), name: String(company.name || "") })) : [];
  if (!siblings.some((company) => company.id === row.companyId)) siblings.push({ id: String(own.id), name: String(own.name || "") });
  if (siblings.length < 2 && row.itemId) return "";
  const ids = siblings.map((company) => company.id);
  const pos = splitPoNumbers(row.poNumber).map(loosePo).filter((po) => po.length >= 4);
  let owners: string[] = [];
  if (pos.length) {
    const [orderRows] = await db.query(`SELECT \`companyId\`, \`poNumber\` FROM \`orders\` WHERE COALESCE(\`status\`, '') <> 'Cancelled' AND \`companyId\` IN (?) AND (${pos.map(() => "REPLACE(REPLACE(`poNumber`, ' ', ''), '-', '') LIKE ?").join(" OR ")})`, [ids, ...pos.map((po) => `%${po}%`)]);
    owners = (orderRows as any[]).filter((order) => splitPoNumbers(order.poNumber).some((po) => pos.includes(loosePo(po)))).map((order) => String(order.companyId));
  }
  const [itemRows] = await db.query("SELECT `id`, `erp`, `itemName`, `companyId` FROM `npd` WHERE `companyId` IN (?)", [ids]);
  const items: PartyFixItem[] = (itemRows as any[]).map((item) => ({ id: String(item.id), erp: String(item.erp || ""), itemName: String(item.itemName || ""), companyId: String(item.companyId || ""), source: "FG" }));
  // PHP and Plate Item Masters name the party in "company", not by id.
  const partyKey = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const [table, source] of [["php_item_master", "PHP"], ["plate_item_master", "PLATE"]] as const) {
    const extra = await cached(table, () => db.query(`SELECT \`id\`, \`erpItemCode\`, \`itemName\`, \`company\`, \`syncStatus\` FROM \`${table}\``).then(([rows]: any) => rows).catch(() => []));
    for (const item of extra as any[]) {
      if (["inactive", "removed", "deleted"].includes(String(item.syncStatus || "").toLowerCase())) continue;
      const party = siblings.find((company) => partyKey(company.name) && partyKey(company.name) === partyKey(item.company));
      if (party) items.push({ id: String(item.id), erp: String(item.erpItemCode || ""), itemName: String(item.itemName || ""), companyId: party.id, source });
    }
  }
  const fix = fixScheduleParty(row, siblings, owners, items);
  if (!fix) return "";
  const moved = fix.company.id !== row.companyId;
  await db.query("UPDATE `unlinked_schedules` SET companyId = ?, companyName = ?, itemSource = ?, itemId = ?, itemName = ?, erpCode = ? WHERE id = ?", [
    fix.company.id, fix.company.name, fix.item?.source || "FG", fix.item ? fix.item.id : (moved ? null : row.itemId || null), fix.item ? fix.item.itemName : row.itemName, fix.item ? fix.item.erp : null, row.id,
  ]);
  return [moved ? `Party corrected to "${fix.company.name}" (${fix.why}).` : "", fix.item ? `Item matched to ${fix.item.itemName}${fix.item.erp ? ` (${fix.item.erp})` : ""}.` : ""].filter(Boolean).join(" ");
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
    if (pos.length) notes.push(`To raise ${top.orderNo} by ${showQty(Math.ceil(input.qty - Math.max(0, top.left)))}, enter ${qty} in Link; it links itself once Admin approves. For a new lot, use + Order.`);
  } else {
    const list = onPo.slice(0, 3).map((order) => `Order ${order.orderNo} on PO ${order.poNumber || "-"} is ${statusText(order)}`).join("; ");
    notes.push(`${list}. No order on this PO can take ${qty}.`);
    const raisable = onPo.find((order) => order.status === "Scheduled");
    notes.push(raisable && pos.length ? `To raise ${raisable.orderNo} by ${qty}, enter ${qty} in Link; it links itself once Admin approves. For a new lot, use + Order.` : "A new order (+ Order) is needed.");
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
