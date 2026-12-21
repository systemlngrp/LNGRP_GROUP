import { poLineApprovalError } from "../lib/approvedVendors";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import { poTermsForOrder, type PoTerms } from "../lib/poTerms";
import autoTable from "jspdf-autotable";
import Select from "react-select";
import { Select as FirmSelect } from "../components/Select";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Pencil,
  Save,
  Search,
  X,
} from "lucide-react";
import { Spinner } from "../components/Spinner";
import { ClientPagination } from "../components/ClientPagination";
import { PageHeader } from "../components/PageHeader";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useClientPagination } from "../hooks/useClientPagination";
import { computePurchaseOrderTaxes, summarizePurchaseOrderLines } from "../lib/purchaseOrderTaxes";
import { renderOrganizationHeader } from "../lib/pdfOrganizationHeader";
import { amountInWords } from "../lib/invoicePdf";
import { formatDate } from "../lib/serial";
import { cn } from "../lib/utils";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import type {
  Indent,
  IndentLine,
  Material,
  MaterialIn,
  PurchaseOrder,
  PurchaseOrderLine,
  Firm,
  Setting,
  Supplier,
} from "../types";

type Mode = "pending-approval" | "approved" | "rejected" | "all" | "item-not-received" | "item-cancelled";

type SelectOption = {
  value: string;
  label: string;
};

interface PurchaseOrderListProps {
  mode?: Mode;
}

type EditingHeader = {
  poDate: string;
  requiredDate: string;
  roundOff: string;
  supplierId: string;
};

type EditingLineDraft = {
  qty: string;
  rate: string;
  gstRate: string;
  targetDeliveryDate: string;
};

type IndentReference = {
  indentNo: string;
  indentDate: string;
};

type NotReceivedItemRow = {
  order: PurchaseOrder;
  line: PurchaseOrderLine;
  indentReference: IndentReference;
  supplierName: string;
  itemLabel: string;
  itemType: string;
  erpCode: string | number;
  receivedQty: number;
  cancelledQty: number;
  pendingQty: number;
};

type NotReceivedCancelRequest = {
  row: NotReceivedItemRow;
  cancelQty: number;
};

export function PurchaseOrderAll() {
  return <PurchaseOrderList mode="all" />;
}

export function PurchaseOrderPendingApproval() {
  return <PurchaseOrderList mode="pending-approval" />;
}

export function PurchaseOrderApproved() {
  return <PurchaseOrderList mode="approved" />;
}

export function PurchaseOrderRejected() {
  return <PurchaseOrderList mode="rejected" />;
}

export function PurchaseOrderItemNotReceived() {
  return <PurchaseOrderList mode="item-not-received" />;
}

export function PurchaseOrderItemCancelled() {
  return <PurchaseOrderList mode="item-cancelled" />;
}

const formatMoney = (value: number) =>
  Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PurchaseOrderList({ mode = "all" }: PurchaseOrderListProps) {
  // Purchase approval is a company-wide control. Loading only the active
  // firm made valid pending POs disappear before the firm filter could apply.
  const [purchaseOrders, setPurchaseOrders] = useData<PurchaseOrder>("purchase-orders", [], { firmScope: "all" });
  const [orderLines, setPurchaseOrderLines] = useData<PurchaseOrderLine>("purchase-order-lines", []);
  // Only used for received qty per PO line.
  const [materialIn] = useData<MaterialIn>("material-in", [], { firmScope: "all", fields: ["lines"] });
  const [materials] = useData<Material>("materials", [], { firmScope: "all" });
  const [suppliers] = useData<Supplier>("suppliers", [], { firmScope: "all" });
  const [indents, setIndents] = useData<Indent>("indents", [], { firmScope: "all" });
  const [indentLines, setIndentLines] = useData<IndentLine>("indent-lines", []);
  const [settings] = useData<Setting>("settings", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });

  const [searchTerm, setSearchTerm] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [poNumberFilter, setPoNumberFilter] = useState("");
  const [fromDateFilter, setFromDateFilter] = useState("");
  const [toDateFilter, setToDateFilter] = useState("");
  const [itemTypeFilter, setItemTypeFilter] = useState("");
  const [indentNoFilter, setIndentNoFilter] = useState("");
  const [indentFromDateFilter, setIndentFromDateFilter] = useState("");
  const [indentToDateFilter, setIndentToDateFilter] = useState("");
  const [itemLabelFilter, setItemLabelFilter] = useState("");
  const [cancelQtyByLineId, setCancelQtyByLineId] = useState<Record<string, string>>({});
  const [cancelRequest, setCancelRequest] = useState<NotReceivedCancelRequest | null>(null);
  const [cancelReasonDraft, setCancelReasonDraft] = useState("");
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState("");
  const [pdfOrderId, setPdfOrderId] = useState<string | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editingHeader, setEditingHeader] = useState<EditingHeader | null>(null);
  const [editingLines, setEditingLines] = useState<Record<string, EditingLineDraft>>({});

  // Admin: edit Qty / Rate of one PO item line (owner, 21-Dec-2026).
  const [lineEdit, setLineEdit] = useState<null | { order: PurchaseOrder; line: PurchaseOrderLine; qty: string; rate: string; remark: string; received: number; cancelled: number; error: string; saving: boolean }>(null);

  const currentSetting = settings[0];
  // Changing the supplier: users picked in Settings > Edit Settings, and the System Admin.
  const { user: authUser } = useAuth();
  const isAdminUser = authUser?.role === "Admin";
  const canEditPoSupplier = useMemo(() => {
    const email = String((authUser as any)?.email || authUser?.userId || "").trim().toLowerCase();
    const isSystemAdmin = authUser?.role === "Admin" && [authUser?.userId, (authUser as any)?.email].some((value) => String(value || "").trim().toLowerCase() === "system.lngrp.in");
    if (isSystemAdmin) return true;
    try {
      const parsed = JSON.parse(currentSetting?.allowPoSupplierEditUsers || "[]");
      return Array.isArray(parsed) && parsed.map((value) => String(value || "").trim().toLowerCase()).includes(email);
    } catch {
      return false;
    }
  }, [authUser, currentSetting?.allowPoSupplierEditUsers]);
  const materialMap = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials]);
  const [poTerms] = useData<PoTerms>("po-terms", [], { firmScope: "all" });
  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const supplierNameMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);
  const resolvePurchaseFirmName = useCallback((order: PurchaseOrder) => {
    const storedFirmName = String(order.firmName || "").trim();
    const firm = firms.find((item) => item.id === order.firmId);
    if (firm) return getFirmDisplayName(firm);
    return storedFirmName ? getFirmDisplayName({ firmName: storedFirmName }) : "-";
  }, [firms]);
  // Firm short code as the Firm column shows it (also used by the table search).
  const getFirmShortName = useCallback((order: PurchaseOrder) => {
    const firmId = String(order.firmId || "");
    const firm = firms.find((item) => String(item.id) === firmId);
    return firm ? getFirmDisplayName(firm) : (firmId ? "Unknown firm" : "Unassigned");
  }, [firms]);

  const renderFirm = useCallback((order: PurchaseOrder) => {
    const firmId = String(order.firmId || "");
    const firm = firms.find((item) => String(item.id) === firmId);
    const shortName = firm ? getFirmDisplayName(firm) : (firmId ? "Unknown firm" : "Unassigned");

    return (
      <div className="min-w-[90px] font-bold uppercase leading-tight text-black">{shortName}</div>
    );
  }, [firms]);
  const indentMap = useMemo(() => new Map(indents.map((indent) => [indent.id, indent])), [indents]);
  const indentLineMap = useMemo(() => new Map(indentLines.map((line) => [line.id, line])), [indentLines]);
  const resolveIndentReference = useCallback((order: PurchaseOrder, line: PurchaseOrderLine): IndentReference => {
    const headerIndent = order.indentId ? indentMap.get(order.indentId) : undefined;
    const lineIndentId = indentLineMap.get(line.indentLineId)?.indentId;
    const indent = headerIndent || (lineIndentId ? indentMap.get(lineIndentId) : undefined);

    if (!indent) {
      return { indentNo: "Manual PO", indentDate: "" };
    }

    return {
      indentNo: String(indent.indentNo || "Manual PO"),
      indentDate: String(indent.requisitionDate || ""),
    };
  }, [indentLineMap, indentMap]);
  const receivedQtyByPoLineId = useMemo(() => {
    const map = new Map<string, number>();
    materialIn.forEach((entry) => {
      if (!Array.isArray(entry.lines)) return;
      entry.lines.forEach((line) => {
        const poLineId = String(line?.poLineId || "").trim();
        if (!poLineId) return;
        const qty = Number(line.actualQty ?? line.qty ?? line.invoiceQty ?? 0);
        if (!Number.isFinite(qty) || qty <= 0) return;
        map.set(poLineId, (map.get(poLineId) || 0) + qty);
      });
    });
    return map;
  }, [materialIn]);

  const getLineReceivedQty = useCallback((lineId: string) => Number(receivedQtyByPoLineId.get(lineId) || 0), [receivedQtyByPoLineId]);
  const getLineCancelledQty = useCallback((line: PurchaseOrderLine) => Math.max(0, Number(line.cancelledQty || 0)), []);
  const getLinePendingQty = useCallback((line: PurchaseOrderLine) => {
    return Math.max(0, Number(line.qty || 0) - getLineReceivedQty(line.id) - getLineCancelledQty(line));
  }, [getLineCancelledQty, getLineReceivedQty]);

  const getOrderQtySummary = useCallback((lines: PurchaseOrderLine[]) => {
    return lines.reduce(
      (summary, line) => {
        const totalQty = Number(line.qty || 0);
        const receivedQty = getLineReceivedQty(line.id);
        const cancelledQty = getLineCancelledQty(line);
        const yetToReceive = Math.max(0, totalQty - receivedQty - cancelledQty);
        return {
          totalQty: summary.totalQty + totalQty,
          totalReceived: summary.totalReceived + receivedQty,
          totalCancel: summary.totalCancel + cancelledQty,
          totalYetToReceive: summary.totalYetToReceive + yetToReceive,
        };
      },
      { totalQty: 0, totalReceived: 0, totalCancel: 0, totalYetToReceive: 0 },
    );
  }, [getLineCancelledQty, getLineReceivedQty]);

  const getActiveLineForTotals = useCallback((order: PurchaseOrder, line: PurchaseOrderLine): PurchaseOrderLine => {
    const activeQty = Math.max(0, Number(line.qty || 0) - getLineCancelledQty(line));
    const taxes = computePurchaseOrderTaxes(activeQty, Number(line.rate || 0), Number(line.gstRate || 0), supplierMap.get(order.supplierId)?.gstSupplyType);
    return {
      ...line,
      qty: activeQty,
      amount: taxes.amount,
      gstRate: taxes.gstRate,
      cgst: taxes.cgst,
      sgst: taxes.sgst,
      igst: taxes.igst,
      lineTotal: taxes.lineTotal,
    };
  }, [getLineCancelledQty, supplierMap]);

  const getLinesForTotals = useCallback(
    (order: PurchaseOrder, lines: PurchaseOrderLine[]) => lines.map((line) => getActiveLineForTotals(order, line)),
    [getActiveLineForTotals],
  );

  const getOrderIndentRefs = useCallback((order: PurchaseOrder, lines: PurchaseOrderLine[]) => {
    const refs = new Set<string>();
    if (order.indentId) {
      const indentNo = indentMap.get(order.indentId)?.indentNo;
      if (indentNo) refs.add(indentNo);
    }
    for (const line of lines) {
      const indentId = indentLineMap.get(line.indentLineId)?.indentId;
      const indentNo = indentId ? indentMap.get(indentId)?.indentNo : "";
      if (indentNo) refs.add(indentNo);
    }
    return Array.from(refs);
  }, [indentLineMap, indentMap]);

  const getItemType = useCallback((line: PurchaseOrderLine) => {
    return String(materialMap.get(line.materialId)?.type || "Others");
  }, [materialMap]);

  const lineMatchesDetailFilters = useCallback((order: PurchaseOrder, line: PurchaseOrderLine) => {
    const indentReference = resolveIndentReference(order, line);
    const item = materialMap.get(line.materialId);
    const itemLabel = String(item?.name || "Unknown").toLowerCase();
    const itemType = getItemType(line);
    return (!itemTypeFilter || itemType === itemTypeFilter)
      && (!indentNoFilter || indentReference.indentNo === indentNoFilter)
      && (!indentFromDateFilter || String(indentReference.indentDate || "") >= indentFromDateFilter)
      && (!indentToDateFilter || String(indentReference.indentDate || "") <= indentToDateFilter)
      && (!itemLabelFilter || itemLabel.includes(itemLabelFilter.toLowerCase()));
  }, [getItemType, indentFromDateFilter, indentNoFilter, indentToDateFilter, itemLabelFilter, itemTypeFilter, materialMap, resolveIndentReference]);

  const isFlatItemMode = mode === "item-not-received" || mode === "item-cancelled";
  const isLineMode = isFlatItemMode;

  const getModeLines = useCallback((lines: PurchaseOrderLine[]) => {
    if (mode === "item-not-received") return lines.filter((line) => getLinePendingQty(line) > 0);
    if (mode === "item-cancelled") return lines.filter((line) => getLineCancelledQty(line) > 0);
    return lines;
  }, [getLineCancelledQty, getLinePendingQty, mode]);

  const filteredOrders = useMemo(() => {
    const words = searchWords(searchTerm);
    return purchaseOrders
      .filter((po) => {
        if (mode === "pending-approval") return po.status === "Pending Approval";
        if (mode === "approved") return po.status === "Approved";
        if (mode === "rejected") return po.status === "Rejected";
        return true;
      })
      .filter((po) => !supplierFilter || po.supplierId === supplierFilter)
      .filter((po) => !firmFilter || String(po.firmId || "") === firmFilter)
      .filter((po) => !fromDateFilter || String(po.poDate || "") >= fromDateFilter)
      .filter((po) => !toDateFilter || String(po.poDate || "") <= toDateFilter)
      .filter((po) => {
        const lines = orderLines.filter((line) => line.purchaseOrderId === po.id);
        const modeLines = getModeLines(lines);
        if (isLineMode && modeLines.length === 0) return false;
        if (!modeLines.some((line) => lineMatchesDetailFilters(po, line))) return false;

        if (!words.length) return true;
        // Visible columns of the PO table (line items sit in the expandable row, not searched).
        const qtySummary = getOrderQtySummary(modeLines);
        const totals = summarizePurchaseOrderLines(getLinesForTotals(po, modeLines));
        const grandTotal = Number((totals.grandTotal + Number(po.roundOff || 0)).toFixed(2));
        return matchesTableSearch([
          po.poNo || "DRAFT",
          po.poDate,
          getFirmShortName(po),
          po.requiredDate,
          supplierNameMap.get(po.supplierId) || "Unknown",
          qtySummary.totalQty,
          qtySummary.totalReceived,
          qtySummary.totalCancel,
          qtySummary.totalYetToReceive,
          grandTotal,
          mode === "rejected" ? po.rejectedRemarks : "",
        ], words);
      })
      .sort(
        (a, b) =>
          new Date(b.updateTimestamp || b.poDate || 0).getTime() -
          new Date(a.updateTimestamp || a.poDate || 0).getTime(),
      );
  }, [firmFilter, fromDateFilter, getFirmShortName, getLinesForTotals, getModeLines, getOrderQtySummary, isLineMode, lineMatchesDetailFilters, mode, orderLines, purchaseOrders, searchTerm, supplierFilter, supplierNameMap, toDateFilter]);
  const filteredQtySummary = useMemo(() => {
    return filteredOrders.reduce(
      (summary, order) => {
        const lines = getModeLines(orderLines.filter((line) => line.purchaseOrderId === order.id));
        const orderSummary = getOrderQtySummary(lines);
        return {
          totalQty: summary.totalQty + orderSummary.totalQty,
          totalReceived: summary.totalReceived + orderSummary.totalReceived,
          totalCancel: summary.totalCancel + orderSummary.totalCancel,
          totalYetToReceive: summary.totalYetToReceive + orderSummary.totalYetToReceive,
        };
      },
      { totalQty: 0, totalReceived: 0, totalCancel: 0, totalYetToReceive: 0 },
    );
  }, [filteredOrders, getModeLines, getOrderQtySummary, orderLines]);

  const supplierOptions = useMemo(() => {
    return suppliers
      .filter((supplier) => purchaseOrders.some((order) => order.supplierId === supplier.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [purchaseOrders, suppliers]);

  const supplierSelectOptions = useMemo<SelectOption[]>(() =>
    supplierOptions.map((supplier) => ({
      value: supplier.id,
      label: supplier.name || supplier.id,
    })),
    [supplierOptions],
  );

  const baseFlatItemRows = useMemo<NotReceivedItemRow[]>(() => {
    const words = searchWords(searchTerm);
    return purchaseOrders
      .filter((order) => !supplierFilter || order.supplierId === supplierFilter)
      .filter((order) => !firmFilter || String(order.firmId || "") === firmFilter)
      .filter((order) => !fromDateFilter || String(order.poDate || "") >= fromDateFilter)
      .filter((order) => !toDateFilter || String(order.poDate || "") <= toDateFilter)
      .flatMap((order) => {
        const supplierName = supplierNameMap.get(order.supplierId) || "Unknown";
        return orderLines
          .filter((line) => line.purchaseOrderId === order.id)
          .map((line) => {
            const indentReference = resolveIndentReference(order, line);
            const item = materialMap.get(line.materialId);
            const receivedQty = getLineReceivedQty(line.id);
            const cancelledQty = getLineCancelledQty(line);
            const pendingQty = getLinePendingQty(line);
            return {
              order,
              line,
              indentReference,
              supplierName,
              itemLabel: item?.name || "Unknown",
              itemType: getItemType(line),
              erpCode: line.erpCode || item?.erpCode || "",
              receivedQty,
              cancelledQty,
              pendingQty,
            };
          });
      })
      .filter((row) => (mode === "item-cancelled" ? row.cancelledQty > 0 : row.pendingQty > 0))
      .filter((row) => lineMatchesDetailFilters(row.order, row.line))
      .filter((row) => {
        if (!words.length) return true;
        // Visible columns of the PO item table (Cancel Qty input / Action skipped).
        return matchesTableSearch([
          row.order.poNo || "DRAFT",
          row.order.poDate,
          getFirmShortName(row.order),
          row.indentReference.indentNo,
          row.indentReference.indentDate,
          row.supplierName,
          row.erpCode,
          row.itemLabel,
          row.itemType,
          Number(row.line.qty || 0),
          row.receivedQty,
          row.cancelledQty,
          ...(mode === "item-cancelled" ? [row.line.cancelledBy || "-", row.line.cancelReason || "-"] : []),
          row.pendingQty,
          row.line.targetDeliveryDate,
        ], words);
      })
      .sort(
        (a, b) =>
          new Date(b.order.updateTimestamp || b.order.poDate || 0).getTime() -
            new Date(a.order.updateTimestamp || a.order.poDate || 0).getTime() ||
          String(a.order.poNo || "").localeCompare(String(b.order.poNo || "")) ||
          String(a.itemLabel || "").localeCompare(String(b.itemLabel || "")),
      );
  }, [firmFilter, fromDateFilter, getFirmShortName, getItemType, getLineCancelledQty, getLinePendingQty, getLineReceivedQty, lineMatchesDetailFilters, materialMap, orderLines, purchaseOrders, resolveIndentReference, searchTerm, mode, supplierFilter, supplierNameMap, toDateFilter]);

  const itemTypeOptions = useMemo<SelectOption[]>(() => Array.from(new Set(
    orderLines.map((line) => getItemType(line)).filter(Boolean),
  )).sort().map((value) => ({ value, label: value })), [getItemType, orderLines]);

  const indentNoOptions = useMemo<SelectOption[]>(() => Array.from(new Set(
    purchaseOrders.flatMap((order) => orderLines
      .filter((line) => line.purchaseOrderId === order.id)
      .map((line) => resolveIndentReference(order, line).indentNo)
      .filter((value) => value && value !== "Manual PO")),
  )).sort().map((value) => ({ value, label: value })), [orderLines, purchaseOrders, resolveIndentReference]);

  const firmOptions = useMemo(() => firms.filter((firm) => purchaseOrders.some((order) => order.firmId === firm.id)).map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm), searchText: `${getFirmDisplayName(firm)} ${firm.firmName || ""}` })), [firms, purchaseOrders]);

  const poNumberOptions = useMemo(() => {
    const byId = new Map<string, string>();
    baseFlatItemRows.forEach((row) => {
      if (!byId.has(row.order.id)) byId.set(row.order.id, row.order.poNo || "DRAFT");
    });
    return Array.from(byId.entries())
      .map(([id, poNo]) => ({ id, poNo }))
      .sort((a, b) => a.poNo.localeCompare(b.poNo));
  }, [baseFlatItemRows]);

  const filteredFlatItemRows = useMemo(() => {
    return baseFlatItemRows.filter((row) => !poNumberFilter || row.order.id === poNumberFilter);
  }, [baseFlatItemRows, poNumberFilter]);

  const filteredNotReceivedQtySummary = useMemo(() => {
    return filteredFlatItemRows.reduce(
      (summary, row) => ({
        totalQty: summary.totalQty + Number(row.line.qty || 0),
        totalReceived: summary.totalReceived + row.receivedQty,
        totalCancel: summary.totalCancel + row.cancelledQty,
        totalYetToReceive: summary.totalYetToReceive + row.pendingQty,
      }),
      { totalQty: 0, totalReceived: 0, totalCancel: 0, totalYetToReceive: 0 },
    );
  }, [filteredFlatItemRows]);

  const displayQtySummary = isFlatItemMode ? filteredNotReceivedQtySummary : filteredQtySummary;

  const { sorted: sortedOrders, sort: orderSort, toggle: toggleOrderSort, setSort: setOrderSort } = useTableSort(
    filteredOrders,
    (order, key) => {
      if (key === "poNo") return order.poNo || "DRAFT";
      if (key === "poDate") return order.poDate;
      if (key === "firm") return getFirmShortName(order);
      if (key === "requiredDate") return order.requiredDate;
      if (key === "supplier") return supplierNameMap.get(order.supplierId) || "Unknown";
      if (key === "rejectedRemarks") return order.rejectedRemarks;
      const modeLines = getModeLines(orderLines.filter((line) => line.purchaseOrderId === order.id));
      if (key === "totalAmount") {
        const totals = summarizePurchaseOrderLines(getLinesForTotals(order, modeLines));
        return Number((totals.grandTotal + Number(order.roundOff || 0)).toFixed(2));
      }
      const qtySummary = getOrderQtySummary(modeLines);
      if (key === "totalQty" || key === "totalReceived" || key === "totalCancel" || key === "totalYetToReceive") return qtySummary[key];
      return "";
    },
    [getFirmShortName, supplierNameMap, getModeLines, orderLines, getLinesForTotals, getOrderQtySummary],
  );

  const { sorted: sortedFlatItemRows, sort: itemSort, toggle: toggleItemSort, setSort: setItemSort } = useTableSort(
    filteredFlatItemRows,
    (row, key) => {
      if (key === "poNo") return row.order.poNo || "DRAFT";
      if (key === "poDate") return row.order.poDate;
      if (key === "firm") return getFirmShortName(row.order);
      if (key === "indentNo") return row.indentReference.indentNo;
      if (key === "indentDate") return row.indentReference.indentDate;
      if (key === "supplier") return row.supplierName;
      if (key === "erp") return row.erpCode;
      if (key === "itemLabel") return row.itemLabel;
      if (key === "itemType") return row.itemType;
      if (key === "orderedQty") return Number(row.line.qty || 0);
      if (key === "received") return row.receivedQty;
      if (key === "cancelled") return row.cancelledQty;
      if (key === "cancelBy") return row.line.cancelledBy;
      if (key === "cancelReason") return row.line.cancelReason;
      if (key === "notReceived") return row.pendingQty;
      if (key === "targetDelivery") return row.line.targetDeliveryDate;
      return "";
    },
    [getFirmShortName],
  );

  useEffect(() => {
    setOrderSort(null);
    setItemSort(null);
  }, [mode, setOrderSort, setItemSort]);

  const {
    page: orderPage,
    setPage: setOrderPage,
    pageSize: orderPageSize,
    setPageSize: setOrderPageSize,
    totalItems: totalOrderItems,
    paginatedItems: paginatedOrders,
  } = useClientPagination(sortedOrders, 25);

  const {
    page: itemPage,
    setPage: setItemPage,
    pageSize: itemPageSize,
    setPageSize: setItemPageSize,
    totalItems: totalNotReceivedItems,
    paginatedItems: paginatedFlatItemRows,
  } = useClientPagination(sortedFlatItemRows, 25);

  const page = isFlatItemMode ? itemPage : orderPage;
  const setPage = isFlatItemMode ? setItemPage : setOrderPage;
  const pageSize = isFlatItemMode ? itemPageSize : orderPageSize;
  const setPageSize = isFlatItemMode ? setItemPageSize : setOrderPageSize;
  const totalItems = isFlatItemMode ? totalNotReceivedItems : totalOrderItems;

  const handleToggleRow = (id: string) => {
    const next = new Set(expandedRows);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedRows(next);
  };

  const cancelEditing = useCallback(() => {
    setEditingOrderId(null);
    setEditingHeader(null);
    setEditingLines({});
  }, []);

  const startEditing = useCallback((order: PurchaseOrder, lines: PurchaseOrderLine[]) => {
    setEditingOrderId(order.id);
    setEditingHeader({
      poDate: order.poDate || "",
      requiredDate: order.requiredDate || "",
      roundOff: String(Number(order.roundOff || 0)),
      supplierId: order.supplierId || "",
    });
    setEditingLines(
      Object.fromEntries(
        lines.map((line) => [
          line.id,
          {
            qty: String(Number(line.qty || 0)),
            rate: String(Number(line.rate || 0)),
            gstRate: String(Number(line.gstRate || 0)),
            targetDeliveryDate: line.targetDeliveryDate || "",
          },
        ]),
      ),
    );
    setRejectingId(null);
    setConfirmId(null);
    setRemarks("");
    setExpandedRows((prev) => new Set(prev).add(order.id));
  }, []);

  const getRenderedLines = useCallback((order: PurchaseOrder, lines: PurchaseOrderLine[]) => {
    if (editingOrderId !== order.id) return lines;
    const supplyType = supplierMap.get(editingHeader?.supplierId || order.supplierId)?.gstSupplyType;

    return lines.map((line) => {
      const draft = editingLines[line.id];
      if (!draft) return line;

      const orderedQty = Number(draft.qty || 0);
      const activeQty = Math.max(0, orderedQty - getLineCancelledQty(line));
      const taxes = computePurchaseOrderTaxes(
        activeQty,
        Number(draft.rate || 0),
        Number(draft.gstRate || 0),
        supplyType,
      );

      return {
        ...line,
        qty: orderedQty,
        rate: Number(draft.rate || 0),
        gstRate: taxes.gstRate,
        amount: taxes.amount,
        cgst: taxes.cgst,
        sgst: taxes.sgst,
        igst: taxes.igst,
        lineTotal: taxes.lineTotal,
        targetDeliveryDate: draft.targetDeliveryDate || undefined,
      };
    });
  }, [editingLines, editingOrderId, editingHeader?.supplierId, getLineCancelledQty, supplierMap]);

  const getRenderedTotals = useCallback((order: PurchaseOrder, lines: PurchaseOrderLine[]) => {
    const previewLines = getLinesForTotals(order, getRenderedLines(order, lines));
    const totals = summarizePurchaseOrderLines(previewLines);
    const roundOff = editingOrderId === order.id
      ? Number(editingHeader?.roundOff || 0)
      : Number(order.roundOff || 0);

    return {
      ...totals,
      roundOff,
      grandTotal: Number((totals.grandTotal + roundOff).toFixed(2)),
    };
  }, [editingHeader?.roundOff, editingOrderId, getLinesForTotals, getRenderedLines]);

  const handleSaveEdit = async (order: PurchaseOrder, lines: PurchaseOrderLine[]) => {
    if (editingOrderId !== order.id || !editingHeader) return;

    const roundOff = Number(editingHeader.roundOff || 0);
    if (!Number.isFinite(roundOff)) {
      alert("Please enter a valid round off value.");
      return;
    }

    const timestamp = new Date().toISOString();
    const nextSupplierId = String(editingHeader.supplierId || order.supplierId || "");
    const supplierChanged = nextSupplierId !== String(order.supplierId || "");
    if (supplierChanged) {
      if (!canEditPoSupplier) {
        alert("You are not allowed to change the supplier on a PO.");
        return;
      }
      const received = lines.reduce((sum, line) => sum + getLineReceivedQty(line.id), 0);
      if (received > 0) {
        alert("Supplier cannot be changed: material is already received against this PO.");
        return;
      }
    }
    const supplyType = supplierMap.get(nextSupplierId)?.gstSupplyType;

    try {
      const updatedLines = lines.map((line) => {
        const draft = editingLines[line.id];
        const itemName = materialMap.get(line.materialId)?.name || "the item";
        const qty = Number(draft?.qty || 0);
        const rate = Number(draft?.rate || 0);
        const gstRate = Number(draft?.gstRate || 0);

        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error(`Please enter a valid qty for ${itemName}.`);
        }
        const closedQty = getLineReceivedQty(line.id) + getLineCancelledQty(line);
        if (qty + 0.0001 < closedQty) {
          throw new Error(`Qty for ${itemName} cannot be less than received plus cancelled qty.`);
        }
        if (!Number.isFinite(rate) || rate < 0) {
          throw new Error(`Please enter a valid rate for ${itemName}.`);
        }
        if (!Number.isFinite(gstRate) || gstRate < 0) {
          throw new Error(`Please enter a valid GST Rate for ${itemName}.`);
        }
        // Approval Required materials: approved vendor and approved rate only (checked when
        // the supplier or rate changes, so older POs can still be edited otherwise).
        if (supplierChanged || Math.abs(rate - Number(line.rate || 0)) > 0.004) {
          const approvalError = poLineApprovalError(materialMap.get(line.materialId), nextSupplierId, rate, supplierMap.get(nextSupplierId)?.name);
          if (approvalError) throw new Error(approvalError);
        }

        const activeQty = Math.max(0, qty - getLineCancelledQty(line));
        const taxes = computePurchaseOrderTaxes(activeQty, rate, gstRate, supplyType);

        return {
          ...line,
          qty,
          rate,
          amount: taxes.amount,
          gstRate: taxes.gstRate,
          cgst: taxes.cgst,
          sgst: taxes.sgst,
          igst: taxes.igst,
          lineTotal: taxes.lineTotal,
          targetDeliveryDate: draft?.targetDeliveryDate || undefined,
          updatedBy: "System User",
          updateTimestamp: timestamp,
        };
      });

      const totals = summarizePurchaseOrderLines(updatedLines.map((line) => getActiveLineForTotals(order, line)));
      const updatedOrder: PurchaseOrder = {
        ...order,
        poDate: editingHeader.poDate || order.poDate,
        requiredDate: editingHeader.requiredDate || order.requiredDate,
        supplierId: nextSupplierId || order.supplierId,
        totalQty: totals.totalQty,
        totalAmount: totals.taxableAmount,
        taxableAmount: totals.taxableAmount,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        roundOff,
        grandTotal: Number((totals.grandTotal + roundOff).toFixed(2)),
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };

      await setPurchaseOrderLines((prev) =>
        prev.map((row) => updatedLines.find((line) => line.id === row.id) || row),
      );
      await setPurchaseOrders((prev) =>
        prev.map((row) => (row.id === order.id ? updatedOrder : row)),
      );
      cancelEditing();
    } catch (error) {
      console.error("Failed to save purchase order:", error);
      alert((error as Error).message || "Failed to save purchase order.");
    }
  };

  const handleCancelPoLine = async (order: PurchaseOrder, line: PurchaseOrderLine, requestedCancelQty?: number, requestedReason?: string) => {
    const pendingQty = getLinePendingQty(line);
    if (pendingQty <= 0) {
      alert("This PO item has no not-received quantity available to cancel.");
      return false;
    }

    const rawQty =
      requestedCancelQty === undefined
        ? window.prompt(`Enter cancel qty for ${materialMap.get(line.materialId)?.name || "this item"}. Pending: ${pendingQty.toLocaleString()}`, String(pendingQty))
        : String(requestedCancelQty);
    if (rawQty === null) return false;
    const cancelQty = Number(rawQty);
    if (!Number.isFinite(cancelQty) || cancelQty <= 0 || cancelQty > pendingQty + 0.0001) {
      alert("Cancel qty must be greater than 0 and cannot exceed not-received qty.");
      return false;
    }

    const reason = requestedReason === undefined ? window.prompt("Enter cancellation reason:") : requestedReason;
    if (reason === null) return false;
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      alert("Cancellation reason is required.");
      return false;
    }

    const timestamp = new Date().toISOString();
    const activeQty = Math.max(0, Number(line.qty || 0) - Number(line.cancelledQty || 0) - cancelQty);
    const taxes = computePurchaseOrderTaxes(activeQty, Number(line.rate || 0), Number(line.gstRate || 0), supplierMap.get(order.supplierId)?.gstSupplyType);
    const updatedLine: PurchaseOrderLine = {
      ...line,
      amount: taxes.amount,
      gstRate: taxes.gstRate,
      cgst: taxes.cgst,
      sgst: taxes.sgst,
      igst: taxes.igst,
      lineTotal: taxes.lineTotal,
      cancelledQty: Number(line.cancelledQty || 0) + cancelQty,
      cancelReason: trimmedReason,
      cancelledAt: timestamp,
      cancelledBy: "System User",
      updatedBy: "System User",
      updateTimestamp: timestamp,
    };

    const nextOrderLines = orderLines.map((row) => (row.id === line.id ? updatedLine : row));
    const orderLinesForOrder = nextOrderLines.filter((row) => row.purchaseOrderId === order.id);
    const totals = summarizePurchaseOrderLines(orderLinesForOrder.map((row) => getActiveLineForTotals(order, row)));
    const updatedOrder: PurchaseOrder = {
      ...order,
      totalQty: totals.totalQty,
      totalAmount: totals.taxableAmount,
      taxableAmount: totals.taxableAmount,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      grandTotal: Number((totals.grandTotal + Number(order.roundOff || 0)).toFixed(2)),
      updatedBy: "System User",
      updateTimestamp: timestamp,
    };

    const nextIndentLines = indentLines.map((indentLine) => {
      if (indentLine.id !== line.indentLineId) return indentLine;
      const orderedQty = Math.max(0, Number(indentLine.orderedQty || 0) - cancelQty);
      const cancelledQty = Number(indentLine.cancelledQty || 0) + cancelQty;
      const balanceQty = Math.max(0, Number(indentLine.qty || 0) - orderedQty - cancelledQty);
      return {
        ...indentLine,
        orderedQty,
        cancelledQty,
        balanceQty,
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };
    });

    const nextIndents = indents.map((indent) => {
      if (indent.id !== order.indentId) return indent;
      const lines = nextIndentLines.filter((row) => row.indentId === indent.id);
      const totalIndentQty = lines.reduce((sum, row) => sum + Number(row.qty || 0), 0);
      const totalOrderedQty = lines.reduce((sum, row) => sum + Number(row.orderedQty || 0), 0);
      const totalCancelledQty = lines.reduce((sum, row) => sum + Number(row.cancelledQty || 0), 0);
      const totalBalanceQty = lines.reduce((sum, row) => sum + Number(row.balanceQty || 0), 0);
      return {
        ...indent,
        totalIndentQty,
        totalOrderedQty,
        totalCancelledQty,
        totalBalanceQty,
        status: (totalBalanceQty <= 0 ? "Completed" : "Approved") as Indent["status"],
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };
    });

    try {
      await setPurchaseOrderLines(nextOrderLines);
      await setPurchaseOrders((prev) => prev.map((row) => (row.id === order.id ? updatedOrder : row)));
      await setIndentLines(nextIndentLines);
      await setIndents(nextIndents);
      return true;
    } catch (error) {
      console.error("Failed to cancel PO item:", error);
      alert("Failed to cancel PO item.");
      return false;
    }
  };

  const handleCancelNotReceivedRow = (row: NotReceivedItemRow) => {
    const rawQty = cancelQtyByLineId[row.line.id] || "";
    const cancelQty = Number(rawQty);
    if (!Number.isFinite(cancelQty) || cancelQty <= 0 || cancelQty > row.pendingQty + 0.0001) {
      alert("Cancel qty must be greater than 0 and cannot exceed not-received qty.");
      return;
    }

    setCancelRequest({ row, cancelQty });
    setCancelReasonDraft("");
  };

  const closeCancelReasonModal = () => {
    setCancelRequest(null);
    setCancelReasonDraft("");
  };

  const confirmCancelNotReceivedRow = async () => {
    if (!cancelRequest) return;
    const reason = cancelReasonDraft.trim();
    if (!reason) {
      alert("Cancellation reason is required.");
      return;
    }

    const didCancel = await handleCancelPoLine(cancelRequest.row.order, cancelRequest.row.line, cancelRequest.cancelQty, reason);
    if (!didCancel) return;
    setCancelQtyByLineId((prev) => {
      const next = { ...prev };
      delete next[cancelRequest.row.line.id];
      return next;
    });
    closeCancelReasonModal();
  };

  const handleApprove = async (order: PurchaseOrder) => {
    if (editingOrderId) {
      alert("Please save or cancel the current edit before approving a purchase order.");
      return;
    }

    if (confirmId !== order.id) {
      setConfirmId(order.id);
      setRejectingId(null);
      setTimeout(() => setConfirmId(null), 3000);
      return;
    }

    setSubmittingId(order.id);
    try {
      const timestamp = new Date().toISOString();
      await setPurchaseOrders((prev) =>
        prev.map((row) =>
          row.id === order.id
            ? {
                ...row,
                status: "Approved",
                approvedBy: "System User",
                approvedTimestamp: timestamp,
                updatedBy: "System User",
                updateTimestamp: timestamp,
              }
            : row,
        ),
      );
      setConfirmId(null);
    } catch (error) {
      console.error("Failed to approve purchase order:", error);
      alert("Failed to approve purchase order.");
    } finally {
      setSubmittingId(null);
    }
  };

  const handleReject = async (order: PurchaseOrder) => {
    if (editingOrderId && editingOrderId !== order.id) {
      alert("Please save or cancel the current edit before rejecting another purchase order.");
      return;
    }

    if (rejectingId !== order.id) {
      setRejectingId(order.id);
      setConfirmId(null);
      setRemarks("");
      return;
    }

    if (!remarks.trim()) {
      alert("Please enter rejection remarks.");
      return;
    }

    setSubmittingId(order.id);
    try {
      const timestamp = new Date().toISOString();
      await setPurchaseOrders((prev) =>
        prev.map((row) =>
          row.id === order.id
            ? {
                ...row,
                status: "Rejected",
                rejectedBy: "System User",
                rejectedTimestamp: timestamp,
                rejectedRemarks: remarks.trim(),
                updatedBy: "System User",
                updateTimestamp: timestamp,
              }
            : row,
        ),
      );
      setConfirmId(null);
      cancelEditing();
    } catch (error) {
      console.error("Failed to reject purchase order:", error);
      alert("Failed to reject purchase order.");
    } finally {
      setSubmittingId(null);
    }
  };

  const getTitle = (m: Mode) => {
    switch (m) {
      case "pending-approval":
        return "Pending PO Approval";
      case "approved":
        return "Approved PO";
      case "rejected":
        return "Rejected PO";
      case "item-not-received":
        return "PO Item Not Received";
      case "item-cancelled":
        return "PO Item Cancelled";
      default:
        return "Purchase Order Master";
    }
  };

  const handleExportPdf = () => {
    const doc = new jsPDF("l", "mm", "a4");
    doc.setTextColor(0);
    doc.setFontSize(16);
    doc.text(getTitle(mode), 14, 16);
    doc.setFontSize(10);
    doc.text(`Search: ${searchTerm || "All"} | Total POs: ${filteredOrders.length}`, 14, 24);

    if (isFlatItemMode) {
      doc.text(`Total Items: ${filteredFlatItemRows.length}`, 14, 28);
      autoTable(doc, {
        head: [[
          "PO Number",
          "PO Date",
          "Firm",
          "Indent Number",
          "Indent Date",
          "Supplier",
          "ERP",
          "Item Label",
          "Item Type",
          "Ordered Qty",
          "Received",
          "Cancelled",
          ...(mode === "item-cancelled" ? ["Cancel By", "Cancel Reason"] : []),
          "Not Received",
          "Target Delivery",
          ...(mode === "item-not-received" ? ["Cancel Qty"] : []),
        ]],
        body: filteredFlatItemRows.map((row) => [
          row.order.poNo || "DRAFT",
          formatDate(row.order.poDate),
          resolvePurchaseFirmName(row.order),
          row.indentReference.indentNo,
          row.indentReference.indentDate ? formatDate(row.indentReference.indentDate) : "-",
          row.supplierName,
          row.erpCode,
          row.itemLabel,
          row.itemType,
          Number(row.line.qty || 0).toLocaleString(),
          row.receivedQty.toLocaleString(),
          row.cancelledQty.toLocaleString(),
          ...(mode === "item-cancelled" ? [row.line.cancelledBy || "-", row.line.cancelReason || "-"] : []),
          row.pendingQty.toLocaleString(),
          row.line.targetDeliveryDate ? formatDate(row.line.targetDeliveryDate) : "-",
          ...(mode === "item-not-received" ? [cancelQtyByLineId[row.line.id] || ""] : []),
        ]),
        startY: 34,
        theme: "grid",
        styles: { fontSize: 7, cellPadding: 1.8, textColor: 0, fontStyle: "normal" },
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
      });

      doc.save(`${getTitle(mode).replace(/\s+/g, "_")}.pdf`);
      return;
    }

    autoTable(doc, {
      head: [[
        "PO No",
        "Date",
        "Firm",
        "Supplier",
        "Total Qty",
        "Total Received",
        "Total Cancel",
        "Total Yet To Receive",
        "Total Amount",
        ...(mode === "rejected" ? ["Rejection Reason"] : []),
      ]],
      body: filteredOrders.map((order) => {
        const lines = getModeLines(orderLines.filter((line) => line.purchaseOrderId === order.id));
        const qtySummary = getOrderQtySummary(lines);

        return [
          order.poNo || "DRAFT",
          formatDate(order.poDate),
          resolvePurchaseFirmName(order),
          supplierNameMap.get(order.supplierId) || "Unknown",
          qtySummary.totalQty.toLocaleString(),
          qtySummary.totalReceived.toLocaleString(),
          qtySummary.totalCancel.toLocaleString(),
          qtySummary.totalYetToReceive.toLocaleString(),
          Number(order.grandTotal ?? order.totalAmount ?? 0).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }),
          ...(mode === "rejected" ? [order.rejectedRemarks || ""] : []),
        ];
      }),
      startY: 30,
      theme: "grid",
      styles: { fontSize: 8, cellPadding: 2, textColor: 0, fontStyle: "normal" },
      headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
      columnStyles: {},
    });

    doc.save(`${getTitle(mode).replace(/\s+/g, "_")}.pdf`);
  };

  const handleRowPdf = async (order: PurchaseOrder) => {
    const lines = getModeLines(orderLines.filter((line) => line.purchaseOrderId === order.id));
    const indentRefs = getOrderIndentRefs(order, lines);
    const indentNo = indentRefs.join(", ") || "Manual PO";
    const supplierName = supplierNameMap.get(order.supplierId) || "Unknown";
    const showIntegratedTax = Number(order.igst || 0) > 0 && Number(order.cgst || 0) === 0 && Number(order.sgst || 0) === 0;
    const doc = new jsPDF("p", "mm", "a4");
    setPdfOrderId(order.id);

    try {
      const { currentY } = await renderOrganizationHeader(doc, currentSetting, {
        startY: 12,
        firmId: order.firmId,
        firms,
      });
      let y = currentY;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.setTextColor(0);
      doc.text("Purchase Order", 105, y, { align: "center" });
      y += 10;

      doc.setFontSize(10);
      const drawMeta = (label: string, value: string, x: number, rowY: number) => {
        const labelText = `${label}:`;
        doc.setFont("helvetica", "bold");
        doc.setTextColor(0);
        doc.text(labelText, x, rowY);
        const labelWidth = doc.getTextWidth(`${labelText} `);
        doc.setFont("helvetica", "normal");
        doc.text(value || "-", x + labelWidth, rowY);
      };

      drawMeta("PO No", order.poNo || "DRAFT", 14, y);
      drawMeta("Indent No", indentNo, 140, y);
      y += 6;
      drawMeta("Supplier", supplierName, 14, y);
      drawMeta("Required Date", formatDate(order.requiredDate), 140, y);
      y += 6;
      drawMeta("PO Date", formatDate(order.poDate), 14, y);
      drawMeta("Grand Total", formatMoney(Number(order.grandTotal ?? order.totalAmount ?? 0)), 140, y);
      y += 6;
      drawMeta("Total Qty", Number(order.totalQty || 0).toLocaleString(), 14, y);
      y += 8;

      if (order.rejectedRemarks?.trim()) {
        const labelText = "Rejection Reason:";
        doc.setFont("helvetica", "bold");
        doc.setTextColor(0);
        doc.text(labelText, 14, y);
        const labelWidth = doc.getTextWidth(`${labelText} `);
        doc.setFont("helvetica", "normal");
        const noteLines = doc.splitTextToSize(order.rejectedRemarks.trim(), 180 - labelWidth);
        doc.text(noteLines, 14 + labelWidth, y);
        y += noteLines.length * 5 + 2;
      }

      autoTable(doc, {
        startY: y,
        theme: "grid",
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
        styles: { fontSize: 8, cellPadding: 2, textColor: 0, fontStyle: "normal" },
        head: [[
          "ERP",
          "Item",
          "Qty",
          "UOM",
          "Rate",
          "GST Rate",
          ...(showIntegratedTax ? ["IGST"] : ["CGST", "SGST"]),
          "Amount",
          "Amount after GST",
          "Target Delivery",
        ]],
        body: lines.map((line) => [
          line.erpCode || materialMap.get(line.materialId)?.erpCode || "",
          materialMap.get(line.materialId)?.name || "Unknown",
          Number(line.qty || 0).toLocaleString(),
          line.uom || "",
          formatMoney(Number(line.rate || 0)),
          `${Number(line.gstRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`,
          ...(showIntegratedTax
            ? [formatMoney(Number(line.igst || 0))]
            : [formatMoney(Number(line.cgst || 0)), formatMoney(Number(line.sgst || 0))]),
          formatMoney(Number(line.amount || line.qty * line.rate || 0)),
          formatMoney(Number(line.lineTotal ?? (Number(line.amount || 0) + Number(line.cgst || 0) + Number(line.sgst || 0) + Number(line.igst || 0)))),
          line.targetDeliveryDate ? formatDate(line.targetDeliveryDate) : "-",
        ]),
      });

      const finalY = (doc as any).lastAutoTable?.finalY || y;
      const taxableAmount = Number(order.taxableAmount ?? order.totalAmount ?? 0);
      const cgst = Number(order.cgst || 0);
      const sgst = Number(order.sgst || 0);
      const igst = Number(order.igst || 0);
      const roundOff = Number(order.roundOff || 0);
      const grandTotal = Number(order.grandTotal ?? order.totalAmount ?? 0);
      const pageHeight = doc.internal.pageSize.getHeight();
      // Summary needs about 36 mm; start a new page only when it does not fit.
      let summaryY = finalY + 8;
      if (summaryY + 48 > pageHeight - 12) { doc.addPage(); summaryY = 16; }

      // Owner, 15-Dec-2026: Summary as a bordered table, amounts right-aligned, ending at the item table's right edge.
      const pageWidth = doc.internal.pageSize.getWidth();
      const summaryWidth = 72;
      const summaryLeft = pageWidth - 14 - summaryWidth;
      const summaryRows: any[] = [["Taxable Amount", formatMoney(taxableAmount)]];
      if (showIntegratedTax) summaryRows.push(["IGST", formatMoney(igst)]);
      else summaryRows.push(["CGST", formatMoney(cgst)], ["SGST", formatMoney(sgst)]);
      summaryRows.push(["Round Off", formatMoney(roundOff)]);
      summaryRows.push([{ content: "Grand Total", styles: { fontStyle: "bold", fillColor: [229, 231, 235] } }, { content: formatMoney(grandTotal), styles: { fontStyle: "bold", fillColor: [229, 231, 235] } }]);
      autoTable(doc, {
        startY: summaryY - 4,
        margin: { left: summaryLeft, right: 14 },
        tableWidth: summaryWidth,
        theme: "grid",
        head: [[{ content: "Summary", colSpan: 2, styles: { halign: "left" } }]],
        body: summaryRows,
        headStyles: { fillColor: [229, 231, 235], textColor: 0, fontStyle: "bold", lineColor: [0, 0, 0], lineWidth: 0.2 },
        styles: { fontSize: 9, cellPadding: 1.8, textColor: 0, lineColor: [0, 0, 0], lineWidth: 0.2 },
        columnStyles: { 0: { cellWidth: 34, fontStyle: "bold" }, 1: { cellWidth: summaryWidth - 34, halign: "right" } },
      });
      const summaryEnd = (doc as any).lastAutoTable?.finalY || summaryY + 30;
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      const words = doc.splitTextToSize(amountInWords(grandTotal).replace(/^Rupees /, "INR "), summaryWidth) as string[];
      doc.text(words, summaryLeft, summaryEnd + 4);
      doc.setFont("helvetica", "normal");

      // PO Terms of the first item's material group (PO Terms view), in the space left of the
      // Summary (x 14 to about 132 mm) so they stay on the same page; long terms continue on
      // the next page.
      const terms = poTermsForOrder(lines, materialMap as any, poTerms);
      if (terms.text) {
        let termsY = summaryY;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(0);
        doc.text("Terms & Conditions", 14, termsY);
        termsY += 5.5;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        const termLines: string[] = doc.splitTextToSize(terms.text, summaryLeft - 14 - 6);
        termLines.forEach((textLine) => {
          if (termsY > pageHeight - 12) { doc.addPage(); termsY = 16; }
          doc.text(textLine, 14, termsY);
          termsY += 3.8;
        });
        doc.setFontSize(10);
      }

      doc.save(`PO_${order.poNo || order.id}.pdf`);
    } finally {
      setPdfOrderId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">{getTitle(mode)}</h2>
        <button type="button" onClick={handleExportPdf} title="Download PDF" className="rounded border border-rose-700 px-3 py-1.5 text-sm font-bold text-rose-700">PDF</button>
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-5">
          {isFlatItemMode ? (
            <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">PO No</span><FirmSelect compact value={poNumberFilter} onChange={setPoNumberFilter} options={poNumberOptions.map((option) => ({ value: option.id, label: option.poNo }))} placeholder="All" /></div>
          ) : null}
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Firm</span><FirmSelect compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
          <div className="col-span-2 min-w-0 md:col-span-1"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Supplier</span><FirmSelect compact value={supplierFilter} onChange={setSupplierFilter} options={supplierSelectOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Item Type</span><FirmSelect compact value={itemTypeFilter} onChange={setItemTypeFilter} options={itemTypeOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Indent No</span><FirmSelect compact value={indentNoFilter} onChange={setIndentNoFilter} options={indentNoOptions} placeholder="All" /></div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">PO From Date</span><input type="date" value={fromDateFilter} max={toDateFilter || undefined} onChange={(e) => setFromDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">PO To Date</span><input type="date" value={toDateFilter} min={fromDateFilter || undefined} onChange={(e) => setToDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          </div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Indent From Date</span><input type="date" value={indentFromDateFilter} onChange={(e) => setIndentFromDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Indent To Date</span><input type="date" value={indentToDateFilter} onChange={(e) => setIndentToDateFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          </div>
          <label className="col-span-2 min-w-0 md:col-span-1"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Item Label</span><input type="text" value={itemLabelFilter} onChange={(e) => setItemLabelFilter(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {searchTerm.trim() || supplierFilter || firmFilter || poNumberFilter || fromDateFilter || toDateFilter || itemTypeFilter || indentNoFilter || indentFromDateFilter || indentToDateFilter || itemLabelFilter ? (
            <button type="button" onClick={() => { setSearchTerm(""); setSupplierFilter(""); setFirmFilter(""); setPoNumberFilter(""); setFromDateFilter(""); setToDateFilter(""); setItemTypeFilter(""); setIndentNoFilter(""); setIndentFromDateFilter(""); setIndentToDateFilter(""); setItemLabelFilter(""); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button>
          ) : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        {[
          { label: "Total Qty", value: displayQtySummary.totalQty, className: "bg-indigo-50 text-indigo-800" },
          { label: "Total Received", value: displayQtySummary.totalReceived, className: "bg-emerald-50 text-emerald-800" },
          { label: "Total Cancel", value: displayQtySummary.totalCancel, className: "bg-red-50 text-red-800" },
          { label: "Total Yet To Receive", value: displayQtySummary.totalYetToReceive, className: "bg-amber-50 text-amber-800" },
        ].map((tile) => (
          <div key={tile.label} className={cn("rounded border border-black px-4 py-3", tile.className)}>
            <div className="text-[10px] font-black uppercase tracking-wide opacity-80">{tile.label}</div>
            <div className="mt-1 text-2xl font-black">{tile.value.toLocaleString()}</div>
          </div>
        ))}
      </div>
      {isFlatItemMode ? (
        <div className="w-full min-w-0 overflow-x-auto rounded border border-black bg-white">
          <table className="min-w-max w-full border-collapse">
            <thead className="bg-slate-100">
              <tr className="divide-x divide-black border-b border-black">
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="PO Number" sortKey="poNo" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="PO Date" sortKey="poDate" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Firm" sortKey="firm" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Indent Number" sortKey="indentNo" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Indent Date" sortKey="indentDate" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Supplier" sortKey="supplier" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="ERP" sortKey="erp" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Item Label" sortKey="itemLabel" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Item Type" sortKey="itemType" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Ordered Qty" sortKey="orderedQty" sort={itemSort} onToggle={toggleItemSort} align="right" /></th>
                <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Received" sortKey="received" sort={itemSort} onToggle={toggleItemSort} align="right" /></th>
                <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Cancelled" sortKey="cancelled" sort={itemSort} onToggle={toggleItemSort} align="right" /></th>
                {mode === "item-cancelled" ? (
                  <>
                    <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Cancel By" sortKey="cancelBy" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                    <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Cancel Reason" sortKey="cancelReason" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                  </>
                ) : null}
                <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Not Received" sortKey="notReceived" sort={itemSort} onToggle={toggleItemSort} align="right" /></th>
                <th className="px-3 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Target Delivery" sortKey="targetDelivery" sort={itemSort} onToggle={toggleItemSort} align="left" /></th>
                {mode === "item-not-received" ? (
                  <>
                    <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black">Cancel Qty</th>
                    <th className="px-3 py-3 text-right text-xs font-bold uppercase text-black">Action</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-black">
              {paginatedFlatItemRows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-12 text-center text-slate-500 italic">
                    No PO items found.
                  </td>
                </tr>
              ) : (
                paginatedFlatItemRows.map((row) => (
                  <tr key={row.line.id} className="divide-x divide-black text-[10px] font-bold hover:bg-slate-50">
                    <td className="px-3 py-3 text-black uppercase">{row.order.poNo || "DRAFT"}</td>
                    <td className="px-3 py-3 text-black">{formatDate(row.order.poDate)}</td>
                    <td className="px-3 py-3 text-black">{renderFirm(row.order)}</td>
                    <td className="px-3 py-3 text-black uppercase">{row.indentReference.indentNo}</td>
                    <td className="px-3 py-3 text-black">{row.indentReference.indentDate ? formatDate(row.indentReference.indentDate) : "-"}</td>
                    <td className="px-3 py-3 text-black uppercase">{row.supplierName}</td>
                    <td className="px-3 py-3 text-black">{row.erpCode}</td>
                    <td className="px-3 py-3 text-black uppercase min-w-[220px]">{row.itemLabel}</td>
                    <td className="px-3 py-3 text-black">{row.itemType}</td>
                    <td className="px-3 py-3 text-right text-black">{Number(row.line.qty || 0).toLocaleString()}</td>
                    <td className="px-3 py-3 text-right text-emerald-700">{row.receivedQty.toLocaleString()}</td>
                    <td className="px-3 py-3 text-right text-red-700">{row.cancelledQty.toLocaleString()}</td>
                    {mode === "item-cancelled" ? (
                      <>
                        <td className="px-3 py-3 text-black uppercase">{row.line.cancelledBy || "-"}</td>
                        <td className="px-3 py-3 text-black min-w-[180px]">{row.line.cancelReason || "-"}</td>
                      </>
                    ) : null}
                    <td className="px-3 py-3 text-right text-amber-700">{row.pendingQty.toLocaleString()}</td>
                    <td className="px-3 py-3 text-black">{row.line.targetDeliveryDate ? formatDate(row.line.targetDeliveryDate) : "-"}</td>
                    {mode === "item-not-received" ? (
                      <>
                        <td className="px-3 py-3 text-right">
                          <input
                            type="number"
                            min="0"
                            max={row.pendingQty}
                            step="0.01"
                            value={cancelQtyByLineId[row.line.id] || ""}
                            onChange={(e) =>
                              setCancelQtyByLineId((prev) => ({
                                ...prev,
                                [row.line.id]: e.target.value,
                              }))
                            }
                            disabled={row.order.status === "Rejected" || row.pendingQty <= 0}
                            className="w-24 rounded border border-black px-2 py-1 text-right text-xs font-bold disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-3 py-3 text-right">
                          {row.order.status !== "Rejected" && row.pendingQty > 0 ? (
                            <button
                              type="button"
                              onClick={() => void handleCancelNotReceivedRow(row)}
                              className="inline-flex items-center gap-1 rounded border border-red-700 bg-red-50 px-2 py-1 text-[9px] font-black uppercase text-red-700 hover:bg-red-100"
                            >
                              <X size={12} /> Cancel
                            </button>
                          ) : (
                            "-"
                          )}
                        </td>
                      </>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full border-collapse">
          <thead className="bg-slate-100">
            <tr className="divide-x divide-black border-b border-black">
              <th className="w-10 px-4 py-3"></th>
              <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="PO Number" sortKey="poNo" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="PO Date" sortKey="poDate" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Firm" sortKey="firm" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Required Date" sortKey="requiredDate" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Supplier" sortKey="supplier" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Total Qty" sortKey="totalQty" sort={orderSort} onToggle={toggleOrderSort} align="right" /></th>
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Total Received" sortKey="totalReceived" sort={orderSort} onToggle={toggleOrderSort} align="right" /></th>
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Total Cancel" sortKey="totalCancel" sort={orderSort} onToggle={toggleOrderSort} align="right" /></th>
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Total Yet To Receive" sortKey="totalYetToReceive" sort={orderSort} onToggle={toggleOrderSort} align="right" /></th>
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black"><SortHeader label="Total Amount" sortKey="totalAmount" sort={orderSort} onToggle={toggleOrderSort} align="right" /></th>
              {mode === "rejected" ? (
                <th className="px-4 py-3 text-left text-xs font-bold uppercase text-black"><SortHeader label="Rejection Reason" sortKey="rejectedRemarks" sort={orderSort} onToggle={toggleOrderSort} align="left" /></th>
              ) : null}
              <th className="px-4 py-3 text-right text-xs font-bold uppercase text-black">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black">
            {paginatedOrders.length === 0 ? (
              <tr>
                <td colSpan={mode === "rejected" ? 13 : 12} className="px-4 py-12 text-center text-slate-500 italic">
                  No purchase orders found.
                </td>
              </tr>
            ) : (
              paginatedOrders.map((order) => {
                const isExpanded = isLineMode || expandedRows.has(order.id);
                const lines = orderLines.filter((line) => line.purchaseOrderId === order.id);
                const visibleLines = getModeLines(lines);
                const renderedLines = getRenderedLines(order, visibleLines);
                const renderedTotals = getRenderedTotals(order, visibleLines);
                const qtySummary = getOrderQtySummary(visibleLines);
                const indentRefs = getOrderIndentRefs(order, visibleLines);
                const showIntegratedTax = Number(renderedTotals.igst || 0) > 0 && Number(renderedTotals.cgst || 0) === 0 && Number(renderedTotals.sgst || 0) === 0;
                const isEditing = editingOrderId === order.id;
                const isAnotherOrderEditing = Boolean(editingOrderId && editingOrderId !== order.id);

                return (
                  <React.Fragment key={order.id}>
                    <tr className={cn("hover:bg-slate-50 transition-colors divide-x divide-black", isExpanded && "bg-slate-50/50")}>
                      <td className="px-4 py-4 text-center">
                        <button
                          onClick={() => !isLineMode && handleToggleRow(order.id)}
                          disabled={isLineMode}
                          className="p-1 hover:bg-slate-200 rounded transition disabled:cursor-default disabled:hover:bg-transparent"
                        >
                          {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                        </button>
                      </td>
                      <td className="px-4 py-4 font-bold text-sm text-black uppercase">{order.poNo || "DRAFT"}</td>
                      <td className="px-4 py-4 text-sm text-black font-medium whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="date"
                            value={editingHeader?.poDate || ""}
                            onChange={(e) => setEditingHeader((prev) => (prev ? { ...prev, poDate: e.target.value } : prev))}
                            className="w-32 rounded border border-black px-2 py-1 text-xs font-bold"
                          />
                        ) : (
                          formatDate(order.poDate)
                        )}
                      </td>
                      <td className="px-4 py-4 text-sm text-black font-medium">{renderFirm(order)}</td>
                      <td className="px-4 py-4 text-sm text-black font-medium whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="date"
                            value={editingHeader?.requiredDate || ""}
                            onChange={(e) => setEditingHeader((prev) => (prev ? { ...prev, requiredDate: e.target.value } : prev))}
                            className="w-32 rounded border border-black px-2 py-1 text-xs font-bold"
                          />
                        ) : (
                          formatDate(order.requiredDate)
                        )}
                      </td>
                      <td className="px-4 py-4 text-sm text-black font-medium">
                        {isEditing && canEditPoSupplier ? (
                          qtySummary.totalReceived > 0 ? (
                            <span title="Material is received against this PO, so its supplier cannot be changed.">{supplierNameMap.get(order.supplierId) || "Unknown"}</span>
                          ) : (
                            <div className="min-w-[220px]">
                              <FirmSelect
                                compact
                                value={editingHeader?.supplierId || order.supplierId || ""}
                                onChange={(value) => setEditingHeader((prev) => (prev ? { ...prev, supplierId: String(value || "") } : prev))}
                                options={[...suppliers].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))).map((supplier) => ({ value: supplier.id, label: supplier.name || supplier.id }))}
                                placeholder="Select supplier"
                              />
                            </div>
                          )
                        ) : (
                          supplierNameMap.get(order.supplierId) || "Unknown"
                        )}
                      </td>
                      <td className="px-4 py-4 text-sm text-black text-right font-bold">
                        {qtySummary.totalQty.toLocaleString()}
                      </td>
                      <td className="px-4 py-4 text-sm text-emerald-700 text-right font-bold">
                        {qtySummary.totalReceived.toLocaleString()}
                      </td>
                      <td className="px-4 py-4 text-sm text-red-700 text-right font-bold">
                        {qtySummary.totalCancel.toLocaleString()}
                      </td>
                      <td className="px-4 py-4 text-sm text-amber-700 text-right font-bold">
                        {qtySummary.totalYetToReceive.toLocaleString()}
                      </td>
                      <td className="px-4 py-4 text-sm text-black text-right font-mono font-bold">
                        {formatMoney(Number(renderedTotals.grandTotal || 0))}
                      </td>
                      {mode === "rejected" ? (
                        <td className="px-4 py-4 text-sm text-red-700 italic">{order.rejectedRemarks || ""}</td>
                      ) : null}
                      <td className="px-4 py-4 text-right">
                        <div className="flex flex-col items-end gap-2">
                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => void handleRowPdf(order)}
                              disabled={pdfOrderId === order.id}
                              className="inline-flex h-8 w-8 items-center justify-center rounded border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 transition disabled:opacity-50"
                              title="Download PO PDF"
                              aria-label="Download PO PDF"
                            >
                              {pdfOrderId === order.id ? <Spinner size={12} /> : <FileText size={14} />}
                            </button>
                            {mode === "pending-approval" ? (
                              <>
                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveEdit(order, visibleLines)}
                                      disabled={submittingId === order.id}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700 transition disabled:opacity-50"
                                      title="Save changes"
                                      aria-label="Save changes"
                                    >
                                      <Save size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={cancelEditing}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-400 bg-white text-slate-700 hover:bg-slate-100 transition"
                                      title="Cancel edit"
                                      aria-label="Cancel edit"
                                    >
                                      <X size={14} />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startEditing(order, visibleLines)}
                                    disabled={isAnotherOrderEditing || submittingId === order.id}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-blue-700 bg-blue-50 text-blue-700 hover:bg-blue-100 transition disabled:cursor-not-allowed disabled:opacity-50"
                                    title={isAnotherOrderEditing ? "Save or cancel the current edit first" : "Edit PO"}
                                    aria-label="Edit PO"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleApprove(order)}
                                  disabled={submittingId === order.id || isAnotherOrderEditing || isEditing}
                                  className={cn(
                                    "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded border px-2 text-[10px] font-black uppercase transition disabled:cursor-not-allowed disabled:opacity-50",
                                    confirmId === order.id
                                      ? "border-emerald-800 bg-emerald-700 text-white hover:bg-emerald-800"
                                      : "border-emerald-700 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
                                  )}
                                  title={confirmId === order.id ? "Confirm approve" : "Approve"}
                                  aria-label={confirmId === order.id ? "Confirm approve" : "Approve"}
                                >
                                  <Check size={14} />
                                  {confirmId === order.id ? "Confirm" : ""}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleReject(order)}
                                  disabled={submittingId === order.id || isAnotherOrderEditing || isEditing}
                                  className={cn(
                                    "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded border px-2 text-[10px] font-black uppercase transition disabled:cursor-not-allowed disabled:opacity-50",
                                    rejectingId === order.id
                                      ? "border-red-800 bg-red-700 text-white hover:bg-red-800"
                                      : "border-red-700 bg-red-50 text-red-700 hover:bg-red-100",
                                  )}
                                  title={rejectingId === order.id ? "Confirm reject" : "Reject"}
                                  aria-label={rejectingId === order.id ? "Confirm reject" : "Reject"}
                                >
                                  <X size={14} />
                                  {rejectingId === order.id ? "Reject" : ""}
                                </button>
                              </>
                            ) : null}
                          </div>
                          {rejectingId === order.id ? (
                            <input
                              type="text"
                              value={remarks}
                              onChange={(e) => setRemarks(e.target.value)}
                              placeholder="Rejection remarks"
                              className="w-52 rounded border border-red-700 px-2 py-1 text-xs font-bold text-black placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-red-700"
                              autoFocus
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/50">
                        <td colSpan={mode === "rejected" ? 12 : 11} className="px-12 py-4">
                          <div className="overflow-hidden rounded border-2 border-black shadow-sm">
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-3 border-b-2 border-black bg-white p-3">
                                <label className="flex items-center gap-2 text-[10px] font-black uppercase text-slate-600">
                                  Round Off
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={editingHeader?.roundOff || "0"}
                                    onChange={(e) => setEditingHeader((prev) => (prev ? { ...prev, roundOff: e.target.value } : prev))}
                                    className="w-28 rounded border border-black px-2 py-1 text-right text-xs font-bold text-black"
                                  />
                                </label>
                              </div>
                            ) : null}
                            <table className="min-w-full divide-y divide-black">
                              <thead className="sticky top-0 z-30 bg-slate-100">
                                <tr className="divide-x divide-black text-[9px] font-black uppercase text-slate-500">
                                  <th className="px-3 py-2 text-left">ERP</th>
                                  <th className="px-3 py-2 text-left">Item Name</th>
                                  <th className="px-3 py-2 text-left">Item Type</th>
                                  <th className="px-3 py-2 text-left">Indent No</th>
                                  <th className="px-3 py-2 text-left">Indent Date</th>
                                  <th className="px-3 py-2 text-right">Ordered Qty</th>
                                  <th className="px-3 py-2 text-right">Received</th>
                                  <th className="px-3 py-2 text-right">Cancelled</th>
                                  <th className="px-3 py-2 text-right">Not Received</th>
                                  <th className="px-3 py-2 text-center">UOM</th>
                                  <th className="px-3 py-2 text-right">Rate</th>
                                  <th className="px-3 py-2 text-right">GST Rate</th>
                                  {showIntegratedTax ? (
                                    <th className="px-3 py-2 text-right">IGST</th>
                                  ) : (
                                    <>
                                      <th className="px-3 py-2 text-right">CGST</th>
                                      <th className="px-3 py-2 text-right">SGST</th>
                                    </>
                                  )}
                                  <th className="px-3 py-2 text-right">Amount</th>
                                  <th className="px-3 py-2 text-right">Amount after GST</th>
                                  <th className="px-3 py-2 text-left">Target Delivery</th>
                                  {isAdminUser && !isEditing && order.status !== "Rejected" ? <th className="px-3 py-2 text-center">Edit</th> : null}
                                </tr>
                              </thead>
                              <tbody className="bg-white divide-y divide-black">
                                {renderedLines.map((line) => {
                                  const activeLine = getActiveLineForTotals(order, line);
                                  const receivedQty = getLineReceivedQty(line.id);
                                  const cancelledQty = getLineCancelledQty(line);
                                  const pendingQty = getLinePendingQty(line);
                                  return (
                                    <tr key={line.id} className="divide-x divide-black text-[10px] font-bold">
                                      <td className="px-3 py-2 text-black">{line.erpCode || materialMap.get(line.materialId)?.erpCode || ""}</td>
                                      <td className="px-3 py-2 text-black uppercase">{materialMap.get(line.materialId)?.name || "Unknown"}</td>
                                      <td className="px-3 py-2 text-black">{getItemType(line)}</td>
                                      <td className="px-3 py-2 text-black uppercase">{resolveIndentReference(order, line).indentNo}</td>
                                      <td className="px-3 py-2 text-black">{resolveIndentReference(order, line).indentDate ? formatDate(resolveIndentReference(order, line).indentDate) : "-"}</td>
                                      <td className="px-3 py-2 text-right">
                                        {isEditing ? (
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={editingLines[line.id]?.qty || ""}
                                            onChange={(e) =>
                                              setEditingLines((prev) => ({
                                                ...prev,
                                                [line.id]: { ...prev[line.id], qty: e.target.value },
                                              }))
                                            }
                                            className="w-24 rounded border border-black px-2 py-1 text-right text-xs font-bold"
                                          />
                                        ) : (
                                          Number(line.qty || 0).toLocaleString()
                                        )}
                                      </td>
                                      <td className="px-3 py-2 text-right text-emerald-700">{receivedQty.toLocaleString()}</td>
                                      <td className="px-3 py-2 text-right text-red-700">{cancelledQty.toLocaleString()}</td>
                                      <td className="px-3 py-2 text-right text-amber-700">{pendingQty.toLocaleString()}</td>
                                      <td className="px-3 py-2 text-center">{line.uom}</td>
                                      <td className="px-3 py-2 text-right">
                                        {isEditing ? (
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={editingLines[line.id]?.rate || ""}
                                            onChange={(e) =>
                                              setEditingLines((prev) => ({
                                                ...prev,
                                                [line.id]: { ...prev[line.id], rate: e.target.value },
                                              }))
                                            }
                                            className="w-24 rounded border border-black px-2 py-1 text-right text-xs font-bold"
                                          />
                                        ) : (
                                          formatMoney(Number(line.rate || 0))
                                        )}
                                      </td>
                                      <td className="px-3 py-2 text-right">
                                        {isEditing ? (
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={editingLines[line.id]?.gstRate || ""}
                                            onChange={(e) =>
                                              setEditingLines((prev) => ({
                                                ...prev,
                                                [line.id]: { ...prev[line.id], gstRate: e.target.value },
                                              }))
                                            }
                                            className="w-20 rounded border border-black px-2 py-1 text-right text-xs font-bold"
                                          />
                                        ) : (
                                          `${Number(line.gstRate || 0).toLocaleString(undefined, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}%`
                                        )}
                                      </td>
                                      {showIntegratedTax ? (
                                        <td className="px-3 py-2 text-right">{formatMoney(Number(activeLine.igst || 0))}</td>
                                      ) : (
                                        <>
                                          <td className="px-3 py-2 text-right">{formatMoney(Number(activeLine.cgst || 0))}</td>
                                          <td className="px-3 py-2 text-right">{formatMoney(Number(activeLine.sgst || 0))}</td>
                                        </>
                                      )}
                                      <td className="px-3 py-2 text-right">{formatMoney(Number(activeLine.amount || 0))}</td>
                                      <td className="px-3 py-2 text-right">
                                        {formatMoney(Number(activeLine.lineTotal ?? (Number(activeLine.amount || 0) + Number(activeLine.cgst || 0) + Number(activeLine.sgst || 0) + Number(activeLine.igst || 0))))}
                                      </td>
                                      <td className="px-3 py-2 text-left">
                                        {isEditing ? (
                                          <input
                                            type="date"
                                            value={editingLines[line.id]?.targetDeliveryDate || ""}
                                            onChange={(e) =>
                                              setEditingLines((prev) => ({
                                                ...prev,
                                                [line.id]: { ...prev[line.id], targetDeliveryDate: e.target.value },
                                              }))
                                            }
                                            className="w-32 rounded border border-black px-2 py-1 text-xs font-bold"
                                          />
                                        ) : (
                                          line.targetDeliveryDate ? formatDate(line.targetDeliveryDate) : "-"
                                        )}
                                      </td>
                                      {isAdminUser && !isEditing && order.status !== "Rejected" ? (
                                        <td className="px-3 py-2 text-center">
                                          <button
                                            type="button"
                                            onClick={() => setLineEdit({ order, line, qty: String(line.qty ?? ""), rate: String(line.rate ?? ""), remark: "", received: receivedQty, cancelled: cancelledQty, error: "", saving: false })}
                                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-blue-700 bg-blue-50 text-blue-700 hover:bg-blue-100"
                                            title="Edit Qty / Rate (Admin)"
                                            aria-label="Edit Qty / Rate"
                                          >
                                            <Pencil size={12} />
                                          </button>
                                        </td>
                                      ) : null}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      )}

      {lineEdit ? (() => {
        const qty = Number(lineEdit.qty);
        const rate = Number(lineEdit.rate);
        const gstRate = Number(lineEdit.line.gstRate || 0);
        const amount = Number.isFinite(qty * rate) ? Math.round(qty * rate * 100) / 100 : 0;
        const gst = Math.round(amount * gstRate) / 100;
        const minQty = lineEdit.received + lineEdit.cancelled;
        const rateLocked = lineEdit.received > 0;
        const save = async () => {
          if (!(qty > 0) || !(rate > 0)) return setLineEdit((prev) => (prev ? { ...prev, error: "Enter Qty and Rate greater than 0." } : prev));
          if (qty + 1e-9 < minQty) return setLineEdit((prev) => (prev ? { ...prev, error: `Qty can't be less than received + cancelled (${minQty}).` } : prev));
          if (!lineEdit.remark.trim()) return setLineEdit((prev) => (prev ? { ...prev, error: "Remark is required." } : prev));
          setLineEdit((prev) => (prev ? { ...prev, saving: true, error: "" } : prev));
          try {
            const response = await fetch(`/api/purchase-orders/${encodeURIComponent(lineEdit.order.id)}/lines/${encodeURIComponent(lineEdit.line.id)}/edit`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
              body: JSON.stringify({ qty, rate, remark: lineEdit.remark.trim() }),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
            setLineEdit(null);
          } catch (saveError) {
            setLineEdit((prev) => (prev ? { ...prev, saving: false, error: (saveError as Error).message } : prev));
          }
        };
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !lineEdit.saving && setLineEdit(null)}>
            <div className="w-full max-w-md rounded-lg border-2 border-black bg-white p-4" onClick={(event) => event.stopPropagation()}>
              <h3 className="text-base font-black uppercase">Edit PO Item — {lineEdit.order.poNo}</h3>
              <p className="mt-1 text-xs font-bold text-slate-700">
                {lineEdit.line.erpCode || materialMap.get(lineEdit.line.materialId)?.erpCode || ""} · {materialMap.get(lineEdit.line.materialId)?.name || ""} ({lineEdit.line.uom})
              </p>
              <p className="mt-1 text-[11px] font-semibold text-slate-600">Received {lineEdit.received} · Cancelled {lineEdit.cancelled} · GST {gstRate}%</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="text-[11px] font-black uppercase text-slate-700">
                  Ordered Qty
                  <input type="number" min={minQty} step="0.01" value={lineEdit.qty} onChange={(event) => setLineEdit((prev) => (prev ? { ...prev, qty: event.target.value } : prev))} className="mt-1 w-full rounded border-2 border-black bg-yellow-50 px-2 py-1.5 text-right text-sm font-bold" />
                </label>
                <label className="text-[11px] font-black uppercase text-slate-700">
                  Rate
                  <input type="number" min="0" step="0.01" value={lineEdit.rate} disabled={rateLocked} onChange={(event) => setLineEdit((prev) => (prev ? { ...prev, rate: event.target.value } : prev))} className={cn("mt-1 w-full rounded border-2 border-black px-2 py-1.5 text-right text-sm font-bold", rateLocked ? "bg-slate-200" : "bg-yellow-50")} />
                </label>
              </div>
              {rateLocked ? <p className="mt-1 text-[11px] font-bold text-amber-800">Rate locked: material already received on this line.</p> : null}
              <label className="mt-3 block text-[11px] font-black uppercase text-slate-700">
                Remark *
                <textarea value={lineEdit.remark} onChange={(event) => setLineEdit((prev) => (prev ? { ...prev, remark: event.target.value } : prev))} rows={2} className="mt-1 w-full rounded border-2 border-black bg-yellow-50 px-2 py-1 text-sm" />
              </label>
              <div className="mt-3 rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold">
                Amount {formatMoney(amount)} + GST {formatMoney(gst)} = <span className="font-black">{formatMoney(Math.round((amount + gst) * 100) / 100)}</span>
                <span className="ml-1 text-slate-500">(was {formatMoney(Number(lineEdit.line.lineTotal || 0))})</span>
              </div>
              {lineEdit.error ? <div className="mt-2 rounded border border-red-800 bg-red-50 px-2 py-1 text-xs font-bold text-red-800">{lineEdit.error}</div> : null}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={() => setLineEdit(null)} disabled={lineEdit.saving} className="rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase">Cancel</button>
                <button type="button" onClick={() => void save()} disabled={lineEdit.saving} className="rounded border-2 border-black bg-blue-700 px-3 py-1.5 text-xs font-black uppercase text-white disabled:opacity-60">{lineEdit.saving ? "Saving…" : "Save"}</button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {cancelRequest ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-4 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-black pb-3">
              <div>
                <h3 className="text-sm font-black uppercase text-black">Cancel Reason</h3>
                <p className="mt-1 text-xs font-bold text-slate-600">
                  {cancelRequest.row.order.poNo || "DRAFT"} | {cancelRequest.row.itemLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={closeCancelReasonModal}
                className="rounded border border-black px-2 py-1 text-xs font-black uppercase text-black hover:bg-slate-100"
              >
                <X size={14} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 py-3 text-xs font-bold text-black">
              <div className="rounded border border-slate-300 bg-slate-50 p-2">
                <div className="text-[10px] font-black uppercase text-slate-500">Pending Qty</div>
                <div className="mt-1 text-sm font-black">{cancelRequest.row.pendingQty.toLocaleString()}</div>
              </div>
              <div className="rounded border border-red-300 bg-red-50 p-2">
                <div className="text-[10px] font-black uppercase text-red-600">Cancel Qty</div>
                <div className="mt-1 text-sm font-black text-red-700">{cancelRequest.cancelQty.toLocaleString()}</div>
              </div>
            </div>
            <label className="block text-xs font-black uppercase text-slate-600">
              Reason
              <textarea
                value={cancelReasonDraft}
                onChange={(e) => setCancelReasonDraft(e.target.value)}
                className="mt-1 w-full rounded border-2 border-black p-2 text-sm font-semibold text-black focus:outline-none focus:ring-1 focus:ring-black"
                rows={4}
                autoFocus
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeCancelReasonModal}
                className="rounded border border-black bg-white px-3 py-2 text-xs font-black uppercase text-black hover:bg-slate-100"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void confirmCancelNotReceivedRow()}
                className="rounded border border-red-700 bg-red-600 px-3 py-2 text-xs font-black uppercase text-white hover:bg-red-700"
              >
                Confirm Cancel
              </button>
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
