// Special (button-level) permissions, stored in the user's menuAccess list beside
// the menu routes. Owner's rule (30-Nov-2026): who may cancel order qty is chosen
// per user in Users Master, for every role (Admins too).
export const PERMISSION_CANCEL_ORDER_QTY = "permission:orders-cancel-qty";

// Owner's rule (1-Dec-2026): only users given this permission appear in a vendor's
// Approved By list and may change it.
export const PERMISSION_APPROVE_VENDOR = "permission:vendor-approve";

// Owner's rule (3-Dec-2026): besides Admin, users given this permission may edit the values
// the COA Form fetches (ERP, Item, Invoice No./Qty, Batch No., locked parameter cells).
// Managed only from COA menu > COA Edit Rights (not listed in Users).
export const PERMISSION_COA_EDIT_FETCHED = "permission:coa-edit-fetched";

export const SPECIAL_PERMISSIONS: Array<{ key: string; label: string }> = [
  { key: PERMISSION_CANCEL_ORDER_QTY, label: "Cancel Order Qty (Orders Master / Pending Scheduling)" },
  { key: PERMISSION_APPROVE_VENDOR, label: "Approve Vendors (Approved By)" },
];

export const isSpecialPermissionKey = (key: string) => String(key || "").startsWith("permission:");

export function hasSpecialPermission(user: { menuAccess?: unknown; status?: unknown } | null | undefined, key: string) {
  if (!user || (user.status && user.status !== "Active")) return false;
  const list = Array.isArray(user.menuAccess) ? user.menuAccess : [];
  return list.includes(key);
}
