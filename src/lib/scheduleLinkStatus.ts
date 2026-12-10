// Pending Schedule Linking groups (owner, 8-Dec-2026), shared by the page and the Orders
// Dashboard so both count alike: one short status per pending row, read from its AI Reason.
export const loosePo = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(PO|PONO|PONUMBER)(?=\d)/, "");
export const splitPos = (value: unknown) => {
  const text = String(value ?? "");
  const slashParts = text.split("/");
  const list = slashParts.length > 1 && slashParts.every((part) => /^\s*\d{6,}\s*$/.test(part)) ? slashParts : text.split(/[,;&]|\band\b/i);
  return list.map(loosePo).filter(Boolean);
};
export const STATUSES = [
  { key: "Waiting Admin qty approval", tile: "bg-violet-600", badge: "bg-violet-100 text-violet-900 border-violet-400" },
  { key: "Party mismatch", tile: "bg-fuchsia-600", badge: "bg-fuchsia-100 text-fuchsia-900 border-fuchsia-400" },
  { key: "Item not matched", tile: "bg-orange-600", badge: "bg-orange-100 text-orange-900 border-orange-400" },
  { key: "No order / new PO", tile: "bg-red-600", badge: "bg-red-100 text-red-900 border-red-400" },
  { key: "Short balance", tile: "bg-amber-500", badge: "bg-amber-100 text-amber-900 border-amber-400" },
  { key: "Multiple orders", tile: "bg-sky-600", badge: "bg-sky-100 text-sky-900 border-sky-400" },
  { key: "Can link now", tile: "bg-emerald-600", badge: "bg-emerald-100 text-emerald-900 border-emerald-400" },
  { key: "Multi-PO", tile: "bg-teal-600", badge: "bg-teal-100 text-teal-900 border-teal-400" },
  { key: "Check manually", tile: "bg-slate-700", badge: "bg-white text-black border-black" },
] as const;
export type LinkStatus = (typeof STATUSES)[number]["key"];
// One short status per pending row, read from the AI Reason, so the tiles show where things are stuck.
export const statusOf = (row: { qtyRequestId?: string | null; aiReason?: string | null; poNumber?: string | null }): LinkStatus => {
  const reason = String(row.aiReason || "");
  if (row.qtyRequestId || /^Qty increase of/i.test(reason)) return "Waiting Admin qty approval";
  if (/^Party (mismatch|not matched)/i.test(reason)) return "Party mismatch";
  if (/was not matched to (an|its) ERP item/i.test(reason)) return "Item not matched";
  if (/No order found for|has orders for other items|No PO number in the mail/i.test(reason)) return "No order / new PO";
  if (/orders could take it/i.test(reason)) return "Multiple orders";
  if (/can take it now|enough for this/i.test(reason)) return "Can link now";
  if (/left to schedule; this schedule asks|can take \S+\.|A new order \(\+ Order\) is needed/i.test(reason)) return "Short balance";
  if (splitPos(row.poNumber).length > 1) return "Multi-PO";
  return "Check manually";
};
