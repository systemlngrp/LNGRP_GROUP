import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, Pencil, Plus, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import Select from "react-select";
import { useData } from "../hooks/useData";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { formatDate } from "../lib/utils";
import { matchesTableSearch, rowSearchText, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { ORDER_APPROVAL_COLUMN_COUNT, OrderApprovalCells, OrderApprovalHeaders } from "../components/OrderApprovalColumns";
import { Company, DispatchPlan, Firm, LoadingSlip, Order, OrderSchedule, Setting, User, Supplier } from "../types";
import { cancelOrderQty, useScheduleCancels } from "../lib/scheduleCancel";
import { orderScheduleTotals, usesOrderLevelCancel } from "../lib/orderCancelRule";
import { hasSpecialPermission, PERMISSION_CANCEL_ORDER_QTY, PERMISSION_EDIT_ORDER } from "../lib/specialPermissions";
import { OrderEditModal } from "../components/OrderEditModal";

type OrderMasterRow = {
  order: Order;
  firmName: string;
  companyName: string;
  itemName: string;
  itemErp: string;
  itemKey: string;
  orderByName: string;
  canceledQty: number;
  yetToSchedule: number;
  invoicedQty: number;
  pendingQty: number;
  orderAmount: number;
};

const toNumber = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const parseOrderSerial = (orderNo?: string) => {
  const value = String(orderNo || "").trim();
  if (!value) return 0;
  const serialPart = value.split("/").pop() || value;
  const parsed = parseInt(serialPart, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatAmount = (value: number) => toNumber(value).toFixed(2);

const isWithinDateRange = (value: string, fromDate: string, toDate: string) => {
  if (!value) return false;
  if (fromDate && value < fromDate) return false;
  if (toDate && value > toDate) return false;
  return true;
};

// How the order reached us (owner, 10-Dec-2026): Email or WhatsApp for AI orders, Manual otherwise.
const orderModeLabel = (order: { orderBy?: string; orderMode?: string }) => String(order.orderMode || "").trim() || (order.orderBy === "AI" ? "" : "Manual");

export function OrdersMaster() {
  const navigate = useNavigate();
  const [orders] = useData<Order>("orders", [], { firmScope: "all" });
  // PO Type / PO Number can be changed at any stage by Admin and the users ticked in Settings.
  const { user } = useAuth();
  // Order-level Cancel Qty (owner, 8-Dec-2026): Admin and users with the Cancel Order Qty permission.
  const canCancelOrderQty = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_CANCEL_ORDER_QTY);
  const canEditOrder = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_EDIT_ORDER);
  const [orderEdit, setOrderEdit] = useState<Order | null>(null);
  const [editOverrides, setEditOverrides] = useState<Record<string, Partial<Order>>>({});
  const [orderCancel, setOrderCancel] = useState<null | { order: Order; max: number; qty: string; remark: string; error?: string }>(null);
  const [orderCancelSaving, setOrderCancelSaving] = useState(false);
  const saveOrderCancel = async () => {
    if (!orderCancel) return;
    const qty = Number(orderCancel.qty);
    if (!Number.isFinite(qty) || qty <= 0) return setOrderCancel({ ...orderCancel, error: "Enter the qty to cancel." });
    if (qty > orderCancel.max + 1e-9) return setOrderCancel({ ...orderCancel, error: `Cannot cancel more than ${orderCancel.max} not yet scheduled.` });
    if (!orderCancel.remark.trim()) return setOrderCancel({ ...orderCancel, error: "Enter the reason." });
    setOrderCancelSaving(true);
    try {
      await cancelOrderQty(orderCancel.order.id, qty, orderCancel.remark.trim(), "Orders Master");
      setOrderCancel(null);
      window.alert("Cancel request sent. The qty is cancelled once a Salesman confirms it (Orders › Pending Cancel Approval).");
      scheduleCancels.reload();
    } catch (error) {
      setOrderCancel({ ...orderCancel, error: (error as Error).message || "Could not save." });
    } finally {
      setOrderCancelSaving(false);
    }
  };
  const [poSettings] = useData<Setting>("settings", []);
  const canUpdatePo = useMemo(() => {
    if (user?.role === "Admin") return true;
    try { const parsed = JSON.parse(poSettings[0]?.orderPoUpdateUsers || "[]"); return Array.isArray(parsed) && parsed.map(String).includes(String(user?.id || "")); } catch { return false; }
  }, [poSettings, user?.id, user?.role]);
  const [poEdit, setPoEdit] = useState<{ order: Order; poType: "Verbal" | "Ref No."; poNumber: string } | null>(null);
  const [poSaving, setPoSaving] = useState(false);
  const [poError, setPoError] = useState("");
  const [showTiles, setShowTiles] = useState(() => { try { return localStorage.getItem("om-tiles") !== "0"; } catch { return true; } });
  const [showFilters, setShowFilters] = useState(() => { try { return localStorage.getItem("om-filters") !== "0"; } catch { return true; } });
  const flipView = (key: string, set: (f: (v: boolean) => boolean) => void) => set((v) => { try { localStorage.setItem(key, v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [poOverrides, setPoOverrides] = useState<Record<string, { poType: string; poNumber: string }>>({});
  // Additional Qty (owner, 7-Dec-2026): request extra qty on an open order; Admin approves
  // in Pending Qty Approval (a request by Admin is approved at once).
  const isAdmin = user?.role === "Admin";
  const [qtyEdit, setQtyEdit] = useState<{ order: Order; qty: string; reason: string; poNumber: string; poDate: string } | null>(null);
  const [qtySaving, setQtySaving] = useState(false);
  const [qtyError, setQtyError] = useState("");
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, { qty: number; orderAmount: number; status: string }>>({});
  const [pendingQtyByOrder, setPendingQtyByOrder] = useState<Record<string, number>>({});
  useEffect(() => {
    const token = localStorage.getItem("authToken") || "";
    fetch("/api/order-qty-requests?status=Pending", { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => {
        const map: Record<string, number> = {};
        (Array.isArray(rows) ? rows : []).forEach((row: any) => { map[String(row.orderId)] = Number(row.additionalQty || 0); });
        setPendingQtyByOrder(map);
      })
      .catch(() => undefined);
  }, []);
  const saveQty = async () => {
    if (!qtyEdit) return;
    const additionalQty = Number(qtyEdit.qty);
    if (!Number.isInteger(additionalQty) || additionalQty === 0) { setQtyError("Enter the qty change as a whole number: + to add, − to reduce (not 0)."); return; }
    if (toNumber(qtyEdit.order.qty) + additionalQty < 1) { setQtyError("The order qty cannot go below 1. Cancel the order instead."); return; }
    if (!qtyEdit.reason.trim()) { setQtyError("Enter the reason."); return; }
    setQtySaving(true); setQtyError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch("/api/order-qty-requests", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ orderId: qtyEdit.order.id, additionalQty, reason: qtyEdit.reason.trim(), poNumber: qtyEdit.poNumber.trim(), poDate: qtyEdit.poDate }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Unable to save the qty request.");
      const orderId = qtyEdit.order.id;
      if (payload.status === "Approved") {
        const newQty = Number(payload.newQty || 0);
        setQtyOverrides((current) => ({ ...current, [orderId]: { qty: newQty, orderAmount: Math.round(newQty * toNumber(qtyEdit.order.rate) * 100) / 100, status: "" } }));
        window.dispatchEvent(new Event("sync-data-orders"));
      } else {
        setPendingQtyByOrder((current) => ({ ...current, [orderId]: additionalQty }));
      }
      setQtyEdit(null);
    } catch (error) {
      setQtyError((error as Error).message || "Unable to save the qty request.");
    } finally {
      setQtySaving(false);
    }
  };
  const savePo = async () => {
    if (!poEdit) return;
    setPoSaving(true); setPoError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/orders/${encodeURIComponent(poEdit.order.id)}/po`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ poType: poEdit.poType, poNumber: poEdit.poNumber.trim() }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Unable to update the PO details.");
      setPoOverrides((current) => ({ ...current, [poEdit.order.id]: { poType: payload.poType, poNumber: payload.poNumber } }));
      setPoEdit(null);
      window.dispatchEvent(new Event("sync-data-orders"));
    } catch (error) {
      setPoError((error as Error).message || "Unable to update the PO details.");
    } finally {
      setPoSaving(false);
    }
  };
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", []);
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [users] = useData<User>("users", []);
  // Totals only: fetch just the columns used for cancelled / invoiced qty.
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all", fields: ["orderId", "qty", "canceledQty"] });
  const [dispatchPlans] = useData<DispatchPlan>("dispatch_plans", [], { fields: ["orderId"] });
  const [loadingSlips] = useData<LoadingSlip>("loading_slips", [], { fields: ["invoiceId", "lines"] });
  const { resolveOrderItem } = useOrderItemCatalog();

  const [searchTerm, setSearchTerm] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [orderByFilter, setOrderByFilter] = useState("");
  const [poFilter, setPoFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const companyMap = useMemo(
    () => {
      const map = new Map<string, string>();
      companies.forEach(c => map.set(c.id, c.name || ""));
      suppliers.forEach(s => {
        if (!map.has(s.id)) map.set(s.id, s.name || "");
      });
      return map;
    },
    [companies, suppliers]
  );
  const itemMap = useMemo(
    () => new Map(orders.map((order) => [order.id, resolveOrderItem(order)])),
    [orders, resolveOrderItem]
  );
  const firmMap = useMemo(
    () => new Map(firms.map((firm) => [firm.id, getFirmDisplayName(firm)])), 
    [firms]
  );
  const userMap = useMemo(
    () => new Map(users.map((user) => [user.id, user.name || ""])),
    [users]
  );

  // Cancelled Qty follows the order cancel rule (lib/orderCancelRule.ts, owner 8-Dec-2026).
  const schedulesByOrderId = useMemo(() => {
    const map = new Map<string, OrderSchedule[]>();
    schedules.forEach((schedule) => {
      const orderId = String(schedule.orderId || "");
      if (!orderId) return;
      map.set(orderId, [...(map.get(orderId) || []), schedule]);
    });
    return map;
  }, [schedules]);

  const dispatchPlanToOrderMap = useMemo(() => {
    const map = new Map<string, string>();
    dispatchPlans.forEach((plan) => {
      if (plan.id) {
        map.set(plan.id, String(plan.orderId || ""));
      }
    });
    return map;
  }, [dispatchPlans]);

  const invoicedQtyByOrderId = useMemo(() => {
    const map = new Map<string, number>();

    loadingSlips.forEach((slip) => {
      if (!slip.invoiceId || !Array.isArray(slip.lines)) return;

      slip.lines.forEach((line) => {
        const orderId = dispatchPlanToOrderMap.get(String(line.dispatchPlanId || ""));
        if (!orderId) return;
        map.set(orderId, toNumber(map.get(orderId)) + toNumber(line.loadedQty));
      });
    });

    return map;
  }, [dispatchPlanToOrderMap, loadingSlips]);

  const rows = useMemo<OrderMasterRow[]>(() => {
    return orders.map((sourceOrder) => {
      const rawOrder = editOverrides[sourceOrder.id] ? ({ ...sourceOrder, ...editOverrides[sourceOrder.id] } as Order) : sourceOrder;
      const override = qtyOverrides[rawOrder.id];
      const order = override ? { ...rawOrder, qty: override.qty, orderAmount: override.orderAmount, status: (override.status || rawOrder.status) as Order["status"] } : rawOrder;
      const totals = orderScheduleTotals(order, schedulesByOrderId.get(order.id) || []);
      const canceledQty = totals.cancelledQty;
      const invoicedQty = toNumber(invoicedQtyByOrderId.get(order.id));
      const orderAmount = toNumber(order.orderAmount) || toNumber(order.qty) * toNumber(order.rate);
      const pendingQty = Math.max(0, toNumber(order.qty) - canceledQty - invoicedQty);

      const item = itemMap.get(order.id);
      // OTHER order: the typed description until the ERP is selected.
      const itemName = String(item?.name || (order.itemId ? "" : order.itemDescription) || "").trim();
      const itemErp = String(order.erpCode || item?.erp || "").trim();
      const itemKey = itemName || itemErp ? `${itemName}::${itemErp}` : "";

      return {
        order,
        firmName: String(firmMap.get(order.firmId || "") || order.firmName || "Unassigned"),
        companyName: companyMap.get(order.companyId) || "",
        itemName,
        itemErp,
        itemKey,
        orderByName: userMap.get(order.orderBy || "") || "",
        canceledQty,
        yetToSchedule: totals.yetToSchedule,
        invoicedQty,
        pendingQty,
        orderAmount,
      };
    });
  }, [schedulesByOrderId, companyMap, firmMap, invoicedQtyByOrderId, itemMap, orders, qtyOverrides, editOverrides, userMap]);

  // Search text of each row from the table's visible columns: built only while
  // something is typed, once per row list.
  const isSearching = searchWords(searchTerm).length > 0;
  const searchTextByRow = useMemo(() => (isSearching ? new Map(rows.map((row) => [row, rowSearchText([
    row.order.orderNo,
    formatDate(row.order.orderDate),
    row.firmName,
    row.companyName,
    row.order.erpCode,
    row.itemName,
    row.order.poNumber,
    toNumber(row.order.qty),
    toNumber(row.order.rate),
    row.orderAmount,
    row.invoicedQty,
    row.canceledQty,
    row.pendingQty,
    row.orderByName,
  ])])) : new Map<OrderMasterRow, string>()), [rows, isSearching]);
  // Cancel remarks per order (Cancel Master), shown next to Canceled Qty.
  const scheduleCancels = useScheduleCancels();
  const cancelRemarksByOrderId = useMemo(() => {
    const map = new Map<string, string[]>();
    const newRuleOrderIds = new Set(orders.filter((order) => usesOrderLevelCancel(order)).map((order) => order.id));
    scheduleCancels.rows.forEach((entry) => {
      if (!entry.orderId) return;
      // New rule: only cancels from the order itself count as cancelled.
      if (newRuleOrderIds.has(entry.orderId) && entry.scheduleNo !== "ORDER") return;
      const when = entry.at ? formatDate(entry.at.slice(0, 10)) : "";
      const line = `${formatAmount(entry.qty)} – ${entry.remark}${entry.byName || when ? ` (${[entry.byName, when].filter(Boolean).join(", ")})` : ""}`;
      map.set(entry.orderId, [...(map.get(entry.orderId) || []), line]);
    });
    return map;
  }, [orders, scheduleCancels.rows]);
  const searchWordsList = useMemo(() => searchWords(searchTerm), [searchTerm]);
  const matchesSearch = (row: OrderMasterRow) => matchesTableSearch(searchTextByRow.get(row) || "", searchWordsList);

  const filteredRows = useMemo(() => {
    return rows
      .filter((row) => {
        if (companyFilter && row.companyName !== companyFilter) return false;
        if (firmFilter && String(row.order.firmId || "") !== firmFilter) return false;
        if (itemFilter && row.itemKey !== itemFilter) return false;
        if (orderByFilter && row.orderByName !== orderByFilter) return false;
        if ((dateFrom || dateTo) && !isWithinDateRange(row.order.orderDate, dateFrom, dateTo)) return false;
        if (poFilter) {
          const poNumber = String(poOverrides[row.order.id]?.poNumber ?? row.order.poNumber ?? "").trim();
          if ((poFilter === "Missing") !== !poNumber) return false;
        }

        return matchesSearch(row);
      })
      .sort((left, right) => {
        const serialDiff = parseOrderSerial(left.order.orderNo) - parseOrderSerial(right.order.orderNo);
        if (serialDiff !== 0) {
          return -serialDiff;
        }

        const orderNoCompare = String(left.order.orderNo || "").localeCompare(String(right.order.orderNo || ""));
        return -orderNoCompare;
      });
  }, [companyFilter, dateFrom, dateTo, firmFilter, itemFilter, orderByFilter, poFilter, poOverrides, rows, searchTextByRow, searchWordsList]);

  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(filteredRows, (row, key) => {
    switch (key) {
      // Order No keeps its serial-number ordering.
      case "orderNo": return parseOrderSerial(row.order.orderNo);
      case "orderDate": return row.order.orderDate;
      case "firm": return row.firmName;
      case "company": return row.companyName;
      case "erp": return row.order.erpCode;
      case "item": return row.itemName;
      case "poNumber": return row.order.poNumber;
      case "qty": return toNumber(row.order.qty);
      case "rate": return toNumber(row.order.rate);
      case "orderAmount": return row.orderAmount;
      case "invoicedQty": return row.invoicedQty;
      case "canceledQty": return row.canceledQty;
      case "pendingQty": return row.pendingQty;
      case "orderBy": return row.orderByName;
      default: return "";
    }
  });


  // Owner, 23-Dec-2026: Excel / PDF of the filtered, sorted orders.
  const exportOrders = async (kind: "xlsx" | "pdf") => {
    const head = ["SL No", "Order No", "Order Date", "Firm", "Company", "ERP", "Item", "PO Number", "PO Type", "Qty", "Rate", "Order Amount", "Invoiced Qty", "Canceled Qty", "Cancel Remarks", "Pending Qty", "Order By", "Status"];
    const body = sortedRows.map((row: any, i: number) => [
      i + 1, row.order.orderNo || "", formatDate(row.order.orderDate), row.firmName || "", row.companyName || "", row.order.erpCode || "", row.itemName || "",
      String(poOverrides[row.order.id]?.poNumber ?? row.order.poNumber ?? "").trim(), poOverrides[row.order.id]?.poType ?? row.order.poType ?? "",
      toNumber(row.order.qty), toNumber(row.order.rate), toNumber(row.orderAmount), toNumber(row.invoicedQty), toNumber(row.canceledQty),
      (cancelRemarksByOrderId.get(row.order.id) || []).join("; "), toNumber(row.pendingQty), row.orderByName || (row.order.orderBy === "AI" ? "AI" : ""), row.order.status || "",
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === "xlsx") {
      const XLSX = await import("xlsx");
      const ws = XLSX.utils.aoa_to_sheet([head, ...body]);
      ws["!cols"] = head.map((h) => ({ wch: ["Company", "Item", "Cancel Remarks"].includes(h) ? 40 : 14 }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Orders");
      XLSX.writeFile(wb, `Orders_Master_${stamp}.xlsx`);
      return;
    }
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a3" });
    doc.setFontSize(13); doc.text("ORDERS MASTER", 10, 12);
    doc.setFontSize(8); doc.text(`Printed ${new Date().toLocaleString("en-IN")}  ·  ${body.length} orders  ·  Order value ${summary.orderValue.toFixed(2)}  ·  Pending qty ${summary.pendingQuantity.toFixed(2)}  ·  Pending value ${summary.pendingValue.toFixed(2)}`, 10, 17);
    autoTable(doc, { startY: 20, head: [head], body: body.map((r) => r.map((v) => String(v))), theme: "grid", styles: { fontSize: 6.5, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: 0.1 }, headStyles: { fillColor: [77, 124, 15], textColor: 255 } });
    doc.save(`Orders_Master_${stamp}.pdf`);
  };
  const firmOptions = useMemo(() => firms.map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm) })).sort((a, b) => a.label.localeCompare(b.label)), [firms]);

  const availableCompanies = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((row) => {
      if (itemFilter && row.itemKey !== itemFilter) return;
      if (orderByFilter && row.orderByName !== orderByFilter) return;
      if ((dateFrom || dateTo) && !isWithinDateRange(row.order.orderDate, dateFrom, dateTo)) return;
      if (!matchesSearch(row)) return;
      if (row.companyName) set.add(row.companyName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows, itemFilter, orderByFilter, dateFrom, dateTo, searchTextByRow, searchWordsList]);

  const availableItems = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((row) => {
      if (companyFilter && row.companyName !== companyFilter) return;
      if (orderByFilter && row.orderByName !== orderByFilter) return;
      if ((dateFrom || dateTo) && !isWithinDateRange(row.order.orderDate, dateFrom, dateTo)) return;
      if (!matchesSearch(row)) return;
      if (row.itemKey) set.add(row.itemKey);
    });
    return Array.from(set)
      .map((key) => {
        const [name = "", erp = ""] = key.split("::");
        const label = !name ? erp : !erp || name.toLowerCase().includes(erp.toLowerCase()) ? name : `${name} - ${erp}`;
        return { value: key, label, searchText: `${name} ${erp}` };
      })
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [rows, companyFilter, orderByFilter, dateFrom, dateTo, searchTextByRow, searchWordsList]);

  const availableUsers = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((row) => {
      if (companyFilter && row.companyName !== companyFilter) return;
      if (itemFilter && row.itemKey !== itemFilter) return;
      if ((dateFrom || dateTo) && !isWithinDateRange(row.order.orderDate, dateFrom, dateTo)) return;
      if (!matchesSearch(row)) return;
      if (row.orderByName) set.add(row.orderByName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows, companyFilter, itemFilter, dateFrom, dateTo, searchTextByRow, searchWordsList]);

  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedRows,
  } = useClientPagination(sortedRows, 25);

  const summary = useMemo(() => {
    return {
      totalOrders: filteredRows.length,
      orderValue: filteredRows.reduce((sum, row) => sum + toNumber(row.orderAmount), 0),
      pendingQuantity: filteredRows.reduce((sum, row) => sum + toNumber(row.pendingQty), 0),
      pendingValue: filteredRows.reduce((sum, row) => sum + toNumber(row.pendingQty) * toNumber(row.order.rate), 0),
    };
  }, [filteredRows]);

  const hasActiveFilters = Boolean(searchTerm.trim() || firmFilter || companyFilter || itemFilter || orderByFilter || poFilter || dateFrom || dateTo);
  const clearAllFilters = () => {
    setPoFilter("");
    setFirmFilter("");
    setCompanyFilter("");
    setItemFilter("");
    setOrderByFilter("");
    setDateFrom("");
    setDateTo("");
    setSearchTerm("");
  };
  const compactSelectStyles = {
    control: (provided: any) => ({ ...provided, minHeight: 34, height: 34, borderWidth: 2, borderColor: "#000", fontSize: 12, fontWeight: 600 }),
    valueContainer: (provided: any) => ({ ...provided, padding: "0 6px" }),
    indicatorsContainer: (provided: any) => ({ ...provided, height: 30 }),
    dropdownIndicator: (provided: any) => ({ ...provided, padding: 4 }),
    clearIndicator: (provided: any) => ({ ...provided, padding: 4 }),
    menu: (provided: any) => ({ ...provided, zIndex: 9999, fontSize: 12 }),
    menuPortal: (provided: any) => ({ ...provided, zIndex: 9999 }),
  };
  const menuPortalTarget = typeof document !== "undefined" ? document.body : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div><h2 className="text-xl font-bold uppercase tracking-tight text-black">Orders Master</h2></div>
        <div className="flex w-auto flex-wrap items-center gap-2">
        <button type="button" style={{ width: "auto" }} onClick={() => flipView("om-tiles", setShowTiles)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold text-black hover:bg-slate-50">{showTiles ? <EyeOff size={15} /> : <Eye size={15} />} Tiles</button>
        <button type="button" style={{ width: "auto" }} onClick={() => flipView("om-filters", setShowFilters)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold text-black hover:bg-slate-50">{showFilters ? <EyeOff size={15} /> : <Eye size={15} />} Filters</button>
        <button type="button" style={{ width: "auto" }} onClick={() => void exportOrders("xlsx")} className="rounded border border-emerald-700 bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Excel</button>
        <button type="button" style={{ width: "auto" }} onClick={() => void exportOrders("pdf")} className="rounded border border-rose-700 bg-rose-600 px-3 py-2 text-sm font-bold text-white">PDF</button>
        <button
          style={{ width: "auto" }} onClick={() => navigate("/orders/form")}
          className="flex items-center gap-2 rounded bg-indigo-600 px-3 py-2 text-sm font-bold whitespace-nowrap text-white shadow transition hover:bg-indigo-700"
        >
          <Plus size={18} /> New Order
        </button>
        </div>
      </div>

      {showTiles && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-lg border-2 border-black bg-indigo-50 p-3 text-indigo-900">
          <div className="text-[11px] font-black uppercase">Orders</div>
          <div className="text-xl font-black tabular-nums">{Number(summary.totalOrders || 0).toLocaleString("en-IN")}</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-emerald-50 p-3 text-emerald-900">
          <div className="text-[11px] font-black uppercase">Order Value</div>
          <div className="text-xl font-black tabular-nums">₹ {Math.round(Number(summary.orderValue || 0)).toLocaleString("en-IN")}</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-rose-50 p-3 text-rose-900">
          <div className="text-[11px] font-black uppercase">Pending Order Quantity</div>
          <div className="text-xl font-black tabular-nums">{Math.round(Number(summary.pendingQuantity || 0)).toLocaleString("en-IN")}</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-purple-50 p-3 text-purple-900">
          <div className="text-[11px] font-black uppercase">Pending Order Value</div>
          <div className="text-xl font-black tabular-nums">₹ {Math.round(Number(summary.pendingValue || 0)).toLocaleString("en-IN")}</div>
        </div>
      </div>}

      {showFilters && <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Firm</span>
            <Select options={firmOptions} value={firmFilter ? { value: firmFilter, label: firmOptions.find((f) => f.value === firmFilter)?.label || firmFilter } : null} onChange={(option) => setFirmFilter(option?.value || "")} placeholder="All" isClearable
              menuPortalTarget={menuPortalTarget} menuPosition="fixed" styles={compactSelectStyles} />
          </div>
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Company</span>
            <Select
              options={availableCompanies.map((c) => ({ value: c, label: c }))}
              value={companyFilter ? { value: companyFilter, label: companyFilter } : null}
              onChange={(opt) => setCompanyFilter(opt ? (opt as any).value : "")}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div className="col-span-2 min-w-0 md:col-span-1">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Item</span>
            <Select
              options={availableItems}
              value={availableItems.find((option) => option.value === itemFilter) || null}
              onChange={(opt) => setItemFilter(opt ? (opt as any).value : "")}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Order By</span>
            <Select
              options={availableUsers.map((u) => ({ value: u, label: u }))}
              value={orderByFilter ? { value: orderByFilter, label: orderByFilter } : null}
              onChange={(opt) => setOrderByFilter(opt ? (opt as any).value : "")}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">PO Number</span>
            <Select
              options={[{ value: "Missing", label: "Missing" }, { value: "Filled", label: "Filled" }]}
              value={poFilter ? { value: poFilter, label: poFilter } : null}
              onChange={(opt) => setPoFilter(opt ? (opt as any).value : "")}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Order From Date</span><input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Order To Date</span><input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          </div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {hasActiveFilters ? (
            <button type="button" onClick={clearAllFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button>
          ) : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>}

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full border-collapse border border-black text-sm">
          <thead className="bg-slate-100">
            <tr>
              <th className="border border-black px-3 py-2"><SortHeader label="Order No" sortKey="orderNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Order Date" sortKey="orderDate" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Firm Name" sortKey="firm" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Company" sortKey="company" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Item" sortKey="item" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="PO Number" sortKey="poNumber" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Qty" sortKey="qty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Rate" sortKey="rate" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Order Amount" sortKey="orderAmount" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Invoiced Qty" sortKey="invoicedQty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Canceled Qty" sortKey="canceledQty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2">Cancel Remarks</th>
              <th className="border border-black px-3 py-2"><SortHeader label="Pending Order Qty" sortKey="pendingQty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="border border-black px-3 py-2"><SortHeader label="Order By" sortKey="orderBy" sort={sort} onToggle={toggleSort} align="center" /></th>
              <OrderApprovalHeaders thClassName="border border-black px-3 py-2 text-xs font-bold" />
            </tr>
          </thead>
          <tbody>
            {paginatedRows.length === 0 ? (
              <tr><td colSpan={15 + ORDER_APPROVAL_COLUMN_COUNT} className="h-16" aria-label="No records" /></tr>
            ) : (
              paginatedRows.map((row) => (
                <tr key={row.order.id} className="align-top">
                  <td className="border border-black px-3 py-2 font-semibold">{row.order.orderNo}</td>
                  <td className="border border-black px-3 py-2 whitespace-nowrap">{formatDate(row.order.orderDate)}</td>
                  <td className="border border-black px-3 py-2 whitespace-normal break-words font-semibold">{row.firmName}</td>
                  <td className="border border-black px-3 py-2 whitespace-normal break-words">{row.companyName}</td>
                  <td className="border border-black px-3 py-2">{row.order.erpCode}</td>
                  <td className="border border-black px-3 py-2 whitespace-normal break-words">{row.itemName}</td>
                  <td className="border border-black px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>{String(poOverrides[row.order.id]?.poNumber ?? row.order.poNumber ?? "").trim() ? <div className="whitespace-nowrap font-semibold">{poOverrides[row.order.id]?.poNumber ?? row.order.poNumber}</div> : <div className="whitespace-nowrap rounded bg-red-50 px-1 text-[11px] font-black uppercase text-red-700">PO missing</div>}<div className="text-[10px] font-bold uppercase text-slate-500">{poOverrides[row.order.id]?.poType ?? row.order.poType ?? ""}</div></div>
                      {canUpdatePo ? <button type="button" title="Update PO Type" aria-label="Update PO" onClick={() => { const current = poOverrides[row.order.id]; setPoError(""); setPoEdit({ order: row.order, poType: ((current?.poType ?? row.order.poType) === "Ref No." ? "Ref No." : "Verbal"), poNumber: String(current?.poNumber ?? row.order.poNumber ?? "") }); }} className="rounded border border-slate-400 p-1 text-slate-600 hover:bg-slate-100"><Pencil size={13} /></button> : null}
                    </div>
                  </td>
                  <td className="border border-black px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <span>{formatAmount(toNumber(row.order.qty))}</span>
                      {row.order.status !== "Cancelled" && row.order.status !== "Pending PH" && !pendingQtyByOrder[row.order.id] ? <button type="button" title="Change Qty: add or reduce (Admin approval)" aria-label="Change Qty" onClick={() => { setQtyError(""); setQtyEdit({ order: row.order, qty: "", reason: "", poNumber: "", poDate: "" }); }} className="rounded border border-slate-400 p-1 text-slate-600 hover:bg-slate-100"><Plus size={13} /></button> : null}
                    </div>
                    {pendingQtyByOrder[row.order.id] ? <div className="mt-0.5 whitespace-nowrap rounded bg-yellow-100 px-1 text-[11px] font-bold text-yellow-800">{pendingQtyByOrder[row.order.id] > 0 ? "+" : "−"}{formatAmount(Math.abs(pendingQtyByOrder[row.order.id]))} pending approval</div> : null}
                  </td>
                  <td className="border border-black px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <span>{formatAmount(toNumber(row.order.rate))}</span>
                      {canEditOrder && row.order.status !== "Cancelled" && row.invoicedQty <= 0 ? <button type="button" title="Edit Qty / PO / Rate (no qty invoiced yet)" aria-label="Edit Order" onClick={() => setOrderEdit(row.order)} className="whitespace-nowrap rounded border border-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50">Edit</button> : null}
                    </div>
                  </td>
                  <td className="border border-black px-3 py-2 text-right">{formatAmount(row.orderAmount)}</td>
                  <td className="border border-black px-3 py-2 text-right">{formatAmount(row.invoicedQty)}</td>
                  <td className="border border-black px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <span>{formatAmount(row.canceledQty)}</span>
                      {canCancelOrderQty && row.order.status !== "Cancelled" && row.order.status !== "Pending PH" && row.yetToSchedule > 0 ? <button type="button" title={`Cancel qty from the order (up to ${formatAmount(row.yetToSchedule)} not yet scheduled)`} aria-label="Cancel Qty" onClick={() => setOrderCancel({ order: row.order, max: row.yetToSchedule, qty: "", remark: "" })} className="whitespace-nowrap rounded border border-red-600 px-1.5 py-0.5 text-[11px] font-bold text-red-700 hover:bg-red-50">Cancel</button> : null}
                    </div>
                  </td>
                  <td className="min-w-[200px] max-w-[320px] border border-black px-3 py-2 text-xs whitespace-normal break-words">{(cancelRemarksByOrderId.get(row.order.id) || []).map((line, index) => <div key={index}>{line}</div>)}</td>
                  <td className="border border-black px-3 py-2 text-right">{formatAmount(row.pendingQty)}</td>
                  <td className="border border-black px-3 py-2">{row.orderByName || (row.order.orderBy === "AI" ? "AI" : "")}{orderModeLabel(row.order) ? <div className="text-[11px] font-semibold text-slate-600">Mode: {orderModeLabel(row.order)}</div> : null}</td>
                  <OrderApprovalCells order={row.order} tdClassName="border border-black px-3 py-2" />
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {qtyEdit ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!qtySaving) setQtyEdit(null); }}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black uppercase">Change Qty</h3>
            <p className="mt-1 text-sm text-slate-600">Order <span className="font-bold text-black">{qtyEdit.order.orderNo}</span> · Current qty <span className="font-bold text-black">{formatAmount(toNumber(qtyEdit.order.qty))}</span></p>
            <label className="mt-4 block text-sm font-bold">
              Qty change (+ to add, − to reduce) *
              <input type="text" inputMode="numeric" autoFocus value={qtyEdit.qty} placeholder="e.g. 500 or -500" onChange={(event) => setQtyEdit((current) => current ? { ...current, qty: event.target.value.replace(/[−–]/g, "-").replace(/[^0-9-]/g, "").replace(/(?!^)-/g, "") } : current)} className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
            </label>
            {Number(qtyEdit.qty) ? <p className={`mt-1 text-xs font-semibold ${Number(qtyEdit.qty) < 0 ? "text-red-700" : "text-slate-700"}`}>New total after approval: {formatAmount(toNumber(qtyEdit.order.qty) + Number(qtyEdit.qty))}</p> : null}
            <label className="mt-3 block text-sm font-bold">
              Reason *
              <input type="text" value={qtyEdit.reason} onChange={(event) => setQtyEdit((current) => current ? { ...current, reason: event.target.value } : current)} maxLength={500} placeholder="e.g. Client revised PO" className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="block text-sm font-bold">Revised PO No. <span className="font-normal text-slate-500">(optional)</span>
                <input type="text" value={qtyEdit.poNumber} onChange={(event) => setQtyEdit((current) => current ? { ...current, poNumber: event.target.value } : current)} maxLength={100} className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
              </label>
              <label className="block text-sm font-bold">PO Date
                <input type="date" value={qtyEdit.poDate} onChange={(event) => setQtyEdit((current) => current ? { ...current, poDate: event.target.value } : current)} className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
              </label>
            </div>
            <p className="mt-3 text-xs text-slate-600">{isAdmin ? "You are Admin: the qty is added at once." : "The qty is added only after Admin approves it in Pending Qty Approval."} The extra qty goes back to Pending Scheduling.</p>
            {qtyError ? <div className="mt-3 rounded border border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{qtyError}</div> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={qtySaving} onClick={() => setQtyEdit(null)} className="rounded border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-50">Cancel</button>
              <button type="button" disabled={qtySaving} onClick={() => void saveQty()} className="rounded bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">{qtySaving ? "Saving…" : isAdmin ? "Add Qty" : "Send for Approval"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {orderCancel ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!orderCancelSaving) setOrderCancel(null); }}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black uppercase">Cancel Qty from Order</h3>
            <p className="mt-1 text-sm text-slate-600">Order <span className="font-bold text-black">{orderCancel.order.orderNo}</span> · Not yet scheduled <span className="font-bold text-black">{formatAmount(orderCancel.max)}</span></p>
            <label className="mt-4 block text-sm font-bold">Qty to cancel *
              <input type="number" min={0} max={orderCancel.max} autoFocus value={orderCancel.qty} onChange={(event) => setOrderCancel((current) => current ? { ...current, qty: event.target.value, error: "" } : current)} placeholder={`Up to ${formatAmount(orderCancel.max)}`} className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
            </label>
            <label className="mt-3 block text-sm font-bold">Reason *
              <input type="text" value={orderCancel.remark} maxLength={500} onChange={(event) => setOrderCancel((current) => current ? { ...current, remark: event.target.value, error: "" } : current)} placeholder="e.g. Customer does not need it" className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
            </label>
            <p className="mt-3 text-xs text-slate-600">This cancels the qty from the order for good. To cancel qty already scheduled, cancel the schedule first (its qty comes back here).</p>
            {orderCancel.error ? <div className="mt-3 rounded border border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{orderCancel.error}</div> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={orderCancelSaving} onClick={() => setOrderCancel(null)} className="rounded border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-50">Close</button>
              <button type="button" disabled={orderCancelSaving} onClick={() => void saveOrderCancel()} className="rounded bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">{orderCancelSaving ? "Saving…" : "Cancel Qty"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {orderEdit ? (
        <OrderEditModal
          order={orderEdit}
          onClose={() => setOrderEdit(null)}
          onSaved={(result) => {
            const id = orderEdit.id;
            setEditOverrides((current) => ({ ...current, [id]: { qty: result.qty, rate: result.rate, orderAmount: result.orderAmount, poType: result.poType, poNumber: result.poNumber, poDate: result.poDate, status: result.status } as Partial<Order> }));
            setQtyOverrides((current) => { const next = { ...current }; delete next[id]; return next; });
            setPoOverrides((current) => { const next = { ...current }; delete next[id]; return next; });
            setOrderEdit(null);
            alert(`Order updated.${result.slipsChanged ? ` New rate applied to ${result.slipsChanged} loading slip(s) not yet invoiced.` : ""}`);
          }}
        />
      ) : null}
      {poEdit ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!poSaving) setPoEdit(null); }}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black uppercase">Update PO</h3>
            <p className="mt-1 text-sm text-slate-600">Order <span className="font-bold text-black">{poEdit.order.orderNo}</span></p>
            <div className="mt-4 text-sm font-bold">PO Type</div>
            <div className="mt-1 flex gap-2">
              {(["Verbal", "Ref No."] as const).map((type) => <button key={type} type="button" onClick={() => setPoEdit((current) => current ? { ...current, poType: type, poNumber: type === "Ref No." && current.poType === "Verbal" && current.order.poType === "Verbal" ? "" : current.poNumber } : current)} className={`rounded border-2 px-4 py-2 text-sm font-bold ${poEdit.poType === type ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white"}`}>{type}</button>)}
            </div>
            {poEdit.poType === "Ref No." ? (
              <label className="mt-4 block text-sm font-bold">
                PO Number *
                <input type="text" value={poEdit.poNumber} onChange={(event) => setPoEdit((current) => current ? { ...current, poNumber: event.target.value } : current)} placeholder="Customer PO / reference number" maxLength={100} className="mt-1 h-10 w-full rounded border-2 border-black px-3 text-sm font-semibold" />
              </label>
            ) : null}
            <p className="mt-3 text-xs text-slate-600">{poEdit.poType === "Verbal" ? (poEdit.order.poType !== "Verbal" ? "Switching to Verbal gives the order the next Verbal PO number of its financial year." : "The Verbal PO Number stays as it is.") : "Type or correct the customer's PO Number."}</p>
            {poError ? <div className="mt-3 rounded border border-red-600 bg-red-50 p-2 text-sm font-bold text-red-700">{poError}</div> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={poSaving} onClick={() => setPoEdit(null)} className="rounded border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-50">Cancel</button>
              <button type="button" disabled={poSaving} onClick={() => void savePo()} className="rounded bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">{poSaving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}

      <ClientPagination
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />
    </div>
  );
}
