// Special (button-level) permissions, stored in the user's menuAccess list beside
// the menu routes. Owner's rule (30-Nov-2026): who may cancel order qty is chosen
// per user in Users Master, for every role (Admins too).
export const PERMISSION_CANCEL_ORDER_QTY = "permission:orders-cancel-qty";

export const SPECIAL_PERMISSIONS: Array<{ key: string; label: string }> = [
  { key: PERMISSION_CANCEL_ORDER_QTY, label: "Cancel Qty on Pending Scheduling" },
];

export const isSpecialPermissionKey = (key: string) => String(key || "").startsWith("permission:");

export function hasSpecialPermission(user: { menuAccess?: unknown; status?: unknown } | null | undefined, key: string) {
  if (!user || (user.status && user.status !== "Active")) return false;
  const list = Array.isArray(user.menuAccess) ? user.menuAccess : [];
  return list.includes(key);
}
