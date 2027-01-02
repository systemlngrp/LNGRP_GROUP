// Owner, 02-Jan-2027: Block Orders (NPD App) + vendor portal — pure rules, unit tested.
export const BLOCK_STAGES = ["New", "Order Placed", "Accepted", "Query", "Dispatched", "Received", "Closed", "Cancelled"] as const;
export type BlockStage = (typeof BLOCK_STAGES)[number];

/** Which stage may follow which, and who may move it. */
const NEXT: Record<string, { to: BlockStage; by: "erp" | "vendor" }[]> = {
  New: [{ to: "Order Placed", by: "erp" }, { to: "Cancelled", by: "erp" }],
  "Order Placed": [{ to: "Accepted", by: "vendor" }, { to: "Query", by: "vendor" }, { to: "Cancelled", by: "erp" }],
  Query: [{ to: "Order Placed", by: "erp" }, { to: "Accepted", by: "vendor" }, { to: "Cancelled", by: "erp" }],
  Accepted: [{ to: "Dispatched", by: "vendor" }, { to: "Cancelled", by: "erp" }],
  Dispatched: [{ to: "Received", by: "erp" }],
  Received: [{ to: "Closed", by: "erp" }],
  Closed: [],
  Cancelled: [],
};
export function canMove(from: string, to: string, by: "erp" | "vendor") {
  return (NEXT[from] || []).some((step) => step.to === to && step.by === by);
}

/** BO/26-27/0001 — financial year from the order date, next number in that year. */
export function financialYear(date: string) {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00`);
  const y = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
  const m = Number.isNaN(d.getTime()) ? new Date().getMonth() + 1 : d.getMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
export function nextBlockOrderNo(existing: string[], date: string) {
  const fy = financialYear(date);
  const prefix = `BO/${fy}/`;
  const max = Math.max(0, ...existing.filter((no) => String(no).startsWith(prefix)).map((no) => Number(String(no).slice(prefix.length)) || 0));
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

/** Late = placed but not dispatched within the allowed days. */
export function isLate(order: { stage?: string; placedAt?: string | null }, lateDays: number, now = new Date()) {
  if (!order.placedAt || !["Order Placed", "Accepted", "Query"].includes(String(order.stage))) return false;
  const placed = new Date(order.placedAt);
  if (Number.isNaN(placed.getTime())) return false;
  return (now.getTime() - placed.getTime()) / 86400000 > lateDays;
}

/** Fields a vendor may see — never our price or other suppliers' data. */
export function vendorView(order: Record<string, any>) {
  const keep = ["id", "orderNo", "orderDate", "dueDate", "erp", "itemName", "partyName", "ply", "flute", "artworkUrl", "blockThickness", "blockType", "quantity", "remarks", "stage", "poNo", "dispatchDate", "courier", "docketNo", "docketPhoto", "vendorNote", "receivedAt", "mrrNo"];
  return Object.fromEntries(keep.map((k) => [k, order[k] ?? null]));
}

/** Name of the Other material that stands for an NPD item's printing block. */
export function blockMaterialName(npdItemName: string) {
  return `${String(npdItemName || "").trim()} (PRINTING BLOCK)`;
}
/** Next 6-series Other-material ERP: highest 6xxxxxxx + 1, skipping any code already used anywhere. */
export function nextOtherMaterialErp(materialCodes: unknown[], takenCodes: Iterable<unknown> = []) {
  const taken = new Set([...materialCodes, ...takenCodes].map((c) => String(c ?? "").trim()).filter(Boolean));
  const six = [...taken].filter((c) => /^6\d{7}$/.test(c)).map(Number);
  let next = Math.max(60000000, ...six) + 1;
  while (taken.has(String(next))) next += 1;
  return String(next);
}
