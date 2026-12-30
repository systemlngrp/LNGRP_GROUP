import React, { useEffect, useMemo, useState } from "react";
import { useData } from "../hooks/useData";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { UndoInvoiceDialog, UndoneInvoicesDialog } from "../components/UndoInvoiceDialog";
import { UndoTallyPostingDialog } from "../components/UndoTallyPostingDialog";
import { canManageMasterRecords } from "../lib/masterPermissions";
import {
  Invoice,
  InvoiceLineItem,
  GatePass,
  Company,
  LoadingSlip,
  Truck,
  DispatchPlan,
  Order,
  Setting,
  Material,
} from "../types";
import {
  Search,
  Receipt,
  ChevronRight,
  ChevronDown,
  X,
  FileText,
  Truck as TruckIcon,
  Pencil,
  Undo2,
} from "lucide-react";
import { formatDate } from "../lib/serial";
import { useTableSearch } from "../lib/tableSearch";
import { ClientPagination } from "../components/ClientPagination";
import { Select } from "../components/Select";
import { FirmTabs, countByFirm } from "../components/FirmTabs";
import { useClientPagination } from "../hooks/useClientPagination";
import { SortHeader, useTableSort } from "../lib/tableSort";
import * as XLSX from "xlsx";
import { downloadInvoicePdf } from "../lib/invoicePdf";
import { buildCoaPrintHtml, coaPrintBlockers, printCoaRecord } from "../lib/coaPrint";
import { mergeCoaParameters, type CoaParameterRecord } from "../lib/coaParameters";
import { getOrganizationLogoUrl } from "../lib/pdfLogo";
import type { Firm } from "../types";

const tallyNum = (value: unknown): number | null => {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const tallyMoney = (value: unknown) => {
  const n = tallyNum(value);
  return n === null ? "-" : n.toLocaleString(undefined, { minimumFractionDigits: 2 });
};

type InvoiceDetailRow = {
  id: string;
  itemId: string;
  itemName: string;
  erp: string;
  slipNo: string;
  truckNo: string;
  qty: number;
  rate: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  amount: number;
  tallyItemAmount: number | null;
  hsn: string;
  uom: string;
  poNumber: string;
  poDate: string;
  orderNo: string;
  packing?: string;
};

function getInvoiceSortValue(invoiceNo: string) {
  const raw = String(invoiceNo || "").trim();
  if (!raw) return { prefix: "", numeric: -1, raw: "" };
  const match = raw.match(/^(.*?)(\d+)$/);
  if (!match) {
    return { prefix: raw.toLowerCase(), numeric: -1, raw: raw.toLowerCase() };
  }
  return {
    prefix: String(match[1] || "").toLowerCase(),
    numeric: Number(match[2] || 0),
    raw: raw.toLowerCase(),
  };
}

// yyyy-mm-dd (local) of an invoice date, for the date filters.
function invoiceDayKey(value: unknown) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function InvoicesMaster() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // Admin: Undo Invoicing (loading slips back to Pending Invoicing) and the Undone Invoices log.
  const isAdminUser = user?.role === "Admin";
  const [undoInvoiceId, setUndoInvoiceId] = useState<string | null>(null);
  // System Admin login only: Undo Tally Posting (invoice back to Pending Tally Posting, on hold).
  const isSystemAdmin = user?.role === "Admin" && [user?.userId, user?.email].some((value) => String(value || "").trim().toLowerCase() === "system.lngrp.in");
  const [undoTallyId, setUndoTallyId] = useState<string | null>(null);
  const [showUndoneInvoices, setShowUndoneInvoices] = useState(false);
  const [undoNotice, setUndoNotice] = useState("");
  const canManage = canManageMasterRecords(user?.role);
  // Owner, 29-Dec-2026 (speed): last 3 months by default; "Load older" brings all.
  const [showAllHistory, setShowAllHistory] = useState(false);
  const recent = showAllHistory ? "" : "?sinceDays=92";
  const [invoices, setInvoices] = useData<Invoice>("invoices", [], { endpointOverride: `/api/invoices${recent}`, storageKey: showAllHistory ? undefined : "invoices-recent" });
  const [settings] = useData<Setting>("settings", []);
  const [coaParameterRecords] = useData<CoaParameterRecord>("coa_parameters", [], { firmScope: "all" });
  const coaParameters = useMemo(() => mergeCoaParameters(coaParameterRecords), [coaParameterRecords]);
  const [lineItems] = useData<InvoiceLineItem>("invoice_line_items", [], { endpointOverride: `/api/invoice-line-items${recent}`, storageKey: showAllHistory ? undefined : "invoice-lines-recent" });
  const [gatePasses] = useData<GatePass>("gate_passes", [], { endpointOverride: `/api/gate-passes${recent}`, storageKey: showAllHistory ? undefined : "gate-passes-recent" });
  const [companies] = useData<Company>("companies", []);
  const npdItems = useNpdItemsWithoutStock();
  const [slips] = useData<LoadingSlip>("loading_slips", []);
  const [trucks] = useData<Truck>("trucks", []);
  const [dispatchPlans] = useData<DispatchPlan>("dispatch_plans", []);
  const [orders] = useData<Order>("orders", []);
  const [materials] = useData<Material>("materials", []);

  const [searchTerm, setSearchTerm] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [tallyFilter, setTallyFilter] = useState("");
  const [firmTab, setFirmTab] = useState("");
  const [firms] = useData<{ id: string; firmName?: string; shortName?: string }>("firms", [], { firmScope: "all", storageKey: "firms-all" });
  const firmTabCounts = useMemo(() => countByFirm(invoices, (invoice) => invoice.firmId), [invoices]);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ invoiceNo: "", tallyInvNo: "" });
  const [savingEditId, setSavingEditId] = useState<string | null>(null);

  const currentSetting = settings[0];
  const currentUserEmail = String(user?.email || "").trim().toLowerCase();
  const isPankajUser = currentUserEmail === "pankaj@bizskilledu.com";
  const allowedInvoiceEditUsers = useMemo(() => {
    if (!currentSetting?.allowInvoiceTallyEditUsers) return [] as string[];
    try {
      const parsed = JSON.parse(currentSetting.allowInvoiceTallyEditUsers);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((value) => String(value || "").trim().toLowerCase()).filter(Boolean);
    } catch {
      return [];
    }
  }, [currentSetting?.allowInvoiceTallyEditUsers]);
  const canEditInvoiceFields =
    canManage && currentSetting?.allowInvoiceTallyEdit === "Yes" &&
    Boolean(currentUserEmail) &&
    allowedInvoiceEditUsers.includes(currentUserEmail);
  // Invoice No / Tally Inv No inline edit: also never for invoices before 17-Nov-2026.
  const canInlineEditInvoice = (invoice: Invoice | null | undefined) =>
    canEditInvoiceFields && String(invoice?.date || "").slice(0, 10) >= "2026-11-17";
  // Invoices from before the app went live (17-Nov-2026) can never be edited, by anyone.
  const canFullEditInvoice = (invoice: Invoice | null | undefined) =>
    Boolean(canManage && invoice) &&
    String(invoice?.date || "").slice(0, 10) >= "2026-11-17" &&
    (isPankajUser || !invoice?.tallyTimestamp);

  const toggleRow = (id: string) => {
    const next = new Set(expandedRows);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedRows(next);
  };

  const getRoundOff = (invoice: Invoice) => Number(invoice.roundOff || 0);
  const getOtherCharges = (invoice: Invoice) => Number(invoice.otherCharges || 0);
  const getOtherChargesGstRate = (invoice: Invoice) => Number(invoice.otherChargesGstRate || 0);
  const hasTaxableOtherCharges = (invoice: Invoice) => getOtherCharges(invoice) !== 0 && getOtherChargesGstRate(invoice) > 0;
  const getOtherChargesGstTotal = (invoice: Invoice) =>
    Number(invoice.otherChargesCgst || 0) + Number(invoice.otherChargesSgst || 0) + Number(invoice.otherChargesIgst || 0);
  const getGstTotal = (invoice: Invoice) =>
    Number(invoice.cgst || 0) + Number(invoice.sgst || 0) + Number(invoice.igst || 0);
  const getGrandTotal = (invoice: Invoice) =>
    Number(invoice.totalAfterGst || 0) + (hasTaxableOtherCharges(invoice) ? 0 : getOtherCharges(invoice)) + Number(invoice.tcsAmount || 0) + getRoundOff(invoice);

  // Lookups built once per data change (first record per id; per-invoice
  // lists keep their original order), so each invoice does not scan every list.
  const lookup = useMemo(() => {
    const firstById = <T extends { id: string }>(rows: T[]) => {
      const map = new Map<string, T>();
      rows.forEach((row) => { if (!map.has(row.id)) map.set(row.id, row); });
      return map;
    };
    const groupBy = <T,>(rows: T[], keyOf: (row: T) => string) => {
      const map = new Map<string, T[]>();
      rows.forEach((row) => {
        const key = keyOf(row);
        const list = map.get(key);
        if (list) list.push(row);
        else map.set(key, [row]);
      });
      return map;
    };
    return {
      activeSlipsByInvoice: groupBy(slips.filter((slip) => slip.status !== "Cancelled"), (slip) => slip.invoiceId as string),
      linesByInvoice: groupBy(lineItems, (line) => line.invoiceId as string),
      slipById: firstById(slips),
      truckById: firstById(trucks),
      planById: firstById(dispatchPlans),
      orderById: firstById(orders),
      npdById: firstById(npdItems as Array<{ id: string }>),
      materialById: firstById(materials),
      companyById: firstById(companies),
    };
  }, [slips, lineItems, trucks, dispatchPlans, orders, npdItems, materials, companies]);

  const getInvoiceSlips = (invoiceId: string) => lookup.activeSlipsByInvoice.get(invoiceId) || [];

  const resolveInvoiceLineItemMasterId = (line: InvoiceLineItem) =>
    String(line.npdId || line.itemId || "").trim();

  const buildInvoiceDetails = (invoice: Invoice): InvoiceDetailRow[] => {
    const invLines = lookup.linesByInvoice.get(invoice.id) || [];
    const invoiceSlips = getInvoiceSlips(invoice.id);

    const storedLineQueues = new Map<string, InvoiceLineItem[]>();
    const storedSlipQueues = new Map<string, InvoiceLineItem[]>();

    invLines.forEach((line) => {
      const masterId = resolveInvoiceLineItemMasterId(line);
      const exactKey = `${String(line.loadingSlipId || "").trim()}__${masterId}`;
      if (!storedLineQueues.has(exactKey)) storedLineQueues.set(exactKey, []);
      storedLineQueues.get(exactKey)!.push(line);

      const slipKey = String(line.loadingSlipId || "").trim();
      if (!storedSlipQueues.has(slipKey)) storedSlipQueues.set(slipKey, []);
      storedSlipQueues.get(slipKey)!.push(line);
    });

    if (invoiceSlips.length > 0) {
      const derivedRows = invoiceSlips.flatMap((slip) => {
        const truck = lookup.truckById.get(slip.truckId as string);
        return (slip.lines || []).map((slipLine: any, index: number) => {
          const plan = lookup.planById.get(slipLine.dispatchPlanId);
          const order = lookup.orderById.get(plan?.orderId as string);
          let masterId = String(order?.itemId || slipLine.itemId || "").trim();

          const exactKey = `${slip.id}__${masterId}`;
          let storedLine = masterId ? storedLineQueues.get(exactKey)?.shift() : undefined;
          if (!storedLine) {
            storedLine = storedSlipQueues.get(slip.id)?.shift();
            if (storedLine && !masterId) masterId = resolveInvoiceLineItemMasterId(storedLine);
          }

          const poOrder = order || lookup.orderById.get(String(storedLine?.orderId || slipLine.orderId || "")) ;
          const item = lookup.npdById.get(masterId) as (typeof npdItems)[number] | undefined;
          // Owner, 24-Dec-2026: show the qty billed on this invoice (saved line), not the whole slip —
          // a slip can be split over two invoices (e.g. 620 + 100 of a 720 slip).
          const qty = Number(storedLine?.qty) > 0 ? Number(storedLine?.qty) : Number(slipLine.loadedQty || 0);
          const rate = Number(storedLine?.rate ?? order?.rate ?? 0);
          const amountFromLine = Number(storedLine?.amount || 0);
          const amount = amountFromLine > 0 ? amountFromLine : qty * rate;

          return {
            id: storedLine?.id || `${slip.id}-${index}-${masterId || "line"}`,
            itemId: masterId,
            itemName: item?.name || slipLine.itemName || order?.poNumber || "Unknown",
            erp: String(order?.erpCode || slipLine.erpCode || (item as any)?.erp || "").trim(),
            slipNo: slip.slipNo || `Slip ${index + 1}`,
            truckNo: slip.truckNo || truck?.truckNo || "N/A",
            qty,
            rate,
            gstRate: Number(storedLine?.gstRate ?? invoice.gstRate ?? 0),
            cgst: Number(storedLine?.cgst || 0),
            sgst: Number(storedLine?.sgst || 0),
            igst: Number(storedLine?.igst || 0),
            amount,
            tallyItemAmount: tallyNum((storedLine as any)?.tallyItemAmount),
            hsn: String((item as any)?.hsnCode || (item as any)?.hsn || "").trim(),
            uom: String((item as any)?.uom || "PCS").trim(),
            poNumber: String(poOrder?.poNumber || "").trim(),
            poDate: String(poOrder?.poDate || "").trim(),
            orderNo: String(poOrder?.orderNo || "").trim(),
            packing: (Array.isArray(slipLine.packingDetails) ? slipLine.packingDetails : [])
              .filter((p: any) => Number(p?.bundles) > 0 && Number(p?.packSize) > 0)
              .map((p: any) => `${Number(p.bundles)} BUNDLES X ${Number(p.packSize)} PACK`).join("\n"),
          };
        });
      });

      if (derivedRows.length > 0) return derivedRows;
    }

    return invLines.map((line, index) => {
      const masterId = resolveInvoiceLineItemMasterId(line);
      const material = String(line.itemSource || "").toUpperCase() === "MATERIAL"
        ? lookup.materialById.get(line.itemId as string)
        : undefined;
      const item = material
        ? ({ name: material.name, erp: material.erpCode } as any)
        : (lookup.npdById.get(masterId) as (typeof npdItems)[number] | undefined);
      const slip = lookup.slipById.get(line.loadingSlipId as string);
      const truck = lookup.truckById.get(slip?.truckId as string);
      return {
        id: line.id || `${invoice.id}-${index}`,
        itemId: masterId,
        itemName: item?.name || "Unknown",
        erp: String((item as any)?.erp || "").trim(),
        slipNo: slip?.slipNo || "N/A",
        truckNo: slip?.truckNo || truck?.truckNo || "N/A",
        qty: Number(line.qty || 0),
        rate: Number(line.rate || 0),
        gstRate: Number(line.gstRate || invoice.gstRate || 0),
        cgst: Number(line.cgst || 0),
        sgst: Number(line.sgst || 0),
        igst: Number(line.igst || 0),
        amount: Number(line.amount || 0),
        tallyItemAmount: tallyNum((line as any).tallyItemAmount),
        hsn: String((item as any)?.hsnCode || (item as any)?.hsn || "").trim(),
        uom: String((item as any)?.uom || material?.uom || "PCS").trim(),
        poNumber: String(lookup.orderById.get(line.orderId as string)?.poNumber || "").trim(),
        poDate: String(lookup.orderById.get(line.orderId as string)?.poDate || "").trim(),
        orderNo: String(lookup.orderById.get(line.orderId as string)?.orderNo || "").trim(),
      };
    });
  };

  const openGatePass = (invoiceId: string) => {
    const existingGatePass = gatePasses.find((gatePass) => gatePass.invoiceId === invoiceId);
    navigate(existingGatePass ? `/gate-pass/form?id=${existingGatePass.id}` : `/gate-pass/form?invoiceId=${invoiceId}`);
  };

  const openInvoiceEditor = (invoiceId: string) => {
    const invoice = invoices.find((row) => row.id === invoiceId);
    if (!canFullEditInvoice(invoice)) return;
    navigate(`/billing/pending?editInvoiceId=${encodeURIComponent(invoiceId)}`);
  };

  const startInlineEdit = (invoice: Invoice) => {
    if (!canInlineEditInvoice(invoice)) return;
    setEditingInvoiceId(invoice.id);
    setEditDraft({
      invoiceNo: String(invoice.invoiceNo || ""),
      tallyInvNo: String(invoice.tallyInvNo || ""),
    });
  };

  const cancelInlineEdit = () => {
    setEditingInvoiceId(null);
    setEditDraft({ invoiceNo: "", tallyInvNo: "" });
    setSavingEditId(null);
  };

  const saveInlineEdit = async (invoice: Invoice) => {
    if (!canInlineEditInvoice(invoice)) return;
    const nextInvoiceNo = editDraft.invoiceNo.trim();
    const nextTallyInvNo = editDraft.tallyInvNo.trim();
    const baseInvoice = invoices.find((row) => row.id === invoice.id) || invoice;

    if (!nextInvoiceNo) {
      alert("Invoice number cannot be blank.");
      return;
    }

    const duplicateInvoice = invoices.some(
      (row) => row.id !== invoice.id && String(row.invoiceNo || "").trim().toLowerCase() === nextInvoiceNo.toLowerCase()
    );
    if (duplicateInvoice) {
      alert("This invoice number already exists.");
      return;
    }

    setSavingEditId(invoice.id);
    try {
      const timestamp = new Date().toISOString();
      const updatedBy = user?.name || user?.email || "System User";
      const updatedInvoice: Invoice = {
        ...baseInvoice,
        invoiceNo: nextInvoiceNo,
        tallyInvNo: nextTallyInvNo,
        updatedBy,
        updateTimestamp: timestamp,
      };

      await setInvoices((prev) => prev.map((row) => (row.id === invoice.id ? updatedInvoice : row)));
      setSelectedInvoice((prev) => (prev?.id === invoice.id ? updatedInvoice : prev));
      cancelInlineEdit();
    } catch (error) {
      console.error("Failed to update invoice fields:", error);
      alert("Failed to update invoice details.");
      setSavingEditId(null);
    }
  };

  // Each invoice's detail lines worked out once and shared by the list and
  // the item filter options.
  const detailsByInvoice = useMemo(() => {
    const map = new WeakMap<Invoice, InvoiceDetailRow[]>();
    invoices.forEach((invoice) => map.set(invoice, buildInvoiceDetails(invoice)));
    return map;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, lookup]);

  const invoiceRows = useMemo(() => {
    return invoices
      .map((invoice) => {
        const company = lookup.companyById.get(invoice.companyId);
        const details = detailsByInvoice.get(invoice) || buildInvoiceDetails(invoice);
        const itemSummary =
          Array.from(
            new Set(
              details
                .map((line) => String(line.itemName || "").trim())
                .filter(Boolean)
            )
          ).join(", ") || "-";
        const erpSummary = Array.from(new Set(details.map((line) => String(line.erp || "").trim()).filter(Boolean))).join(", ");
        const itemKeys = details.map((line) => `${String(line.itemName || "").trim()}::${String(line.erp || "").trim()}`);

        return {
          ...invoice,
          companyName: company?.name || "Unknown",
          address: company?.address || "",
          gstNo: company?.gstNo || "N/A",
          itemSummary,
          erpSummary,
          itemKeys,
          roundOff: getRoundOff(invoice),
          grandTotal: getGrandTotal(invoice),
          details,
        };
      })
      .filter((invoice) => {
        if (firmTab && String(invoice.firmId || "") !== firmTab) return false;
        if (companyFilter && invoice.companyName !== companyFilter) return false;
        if (itemFilter && !invoice.itemKeys.includes(itemFilter)) return false;
        if (tallyFilter === "posted" && !invoice.tallyTimestamp) return false;
        if (tallyFilter === "pending" && invoice.tallyTimestamp) return false;
        const day = invoiceDayKey(invoice.date);
        if (fromDate && (!day || day < fromDate)) return false;
        if (toDate && (!day || day > toDate)) return false;
        return true;
      })
      .sort((a, b) => {
        const aSort = getInvoiceSortValue(a.invoiceNo);
        const bSort = getInvoiceSortValue(b.invoiceNo);
        const prefixCompare = bSort.prefix.localeCompare(aSort.prefix, undefined, { sensitivity: "base" });
        if (prefixCompare !== 0) return prefixCompare;
        if (bSort.numeric !== aSort.numeric) return bSort.numeric - aSort.numeric;
        return bSort.raw.localeCompare(aSort.raw, undefined, { sensitivity: "base" });
      });
  }, [invoices, companies, companyFilter, itemFilter, tallyFilter, firmTab, fromDate, toDate, lineItems, npdItems, slips, trucks, dispatchPlans, orders, materials, lookup, detailsByInvoice]);

  // Table search: only the columns the table shows.
  const processedInvoices = useTableSearch(invoiceRows, searchTerm, (invoice) => [
    invoice.invoiceNo,
    invoice.companyName,
    formatDate(invoice.date),
    invoice.tallyInvNo,
    String((invoice as any).tallyEInvoiceNo || ""),
    String((invoice as any).tallyAckNo || ""),
    String((invoice as any).tallyEwayBillNo || ""),
    invoice.tallyInvDate ? formatDate(invoice.tallyInvDate) : "",
    invoice.tallyTimestamp ? formatDate(invoice.tallyTimestamp) : "",
    invoice.tallyBy,
    invoice.tallySyncRemark,
    invoice.tallyInvId,
    invoice.itemSummary,
    Number(invoice.totalBeforeGst || 0),
    getGstTotal(invoice),
    getGrandTotal(invoice),
  ]);

  const billingSummary = useMemo(
    () => ({
      beforeGst: processedInvoices.reduce((sum, invoice) => sum + Number(invoice.totalBeforeGst || 0), 0),
      gst: processedInvoices.reduce((sum, invoice) => sum + getGstTotal(invoice), 0),
      total: processedInvoices.reduce((sum, invoice) => sum + getGrandTotal(invoice), 0),
    }),
    [processedInvoices]
  );

  const companyOptions = useMemo(() => {
    const names = Array.from(new Set(invoices.map((invoice) => lookup.companyById.get(invoice.companyId)?.name || "").filter(Boolean)));
    return names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).map((name) => ({ value: name, label: name }));
  }, [companies, invoices, lookup]);

  const itemOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; searchText: string }>();
    invoices.forEach((invoice) => {
      (detailsByInvoice.get(invoice) || buildInvoiceDetails(invoice)).forEach((line) => {
        const itemName = String(line.itemName || "").trim();
        const erp = String(line.erp || "").trim();
        const key = itemName || erp ? `${itemName}::${erp}` : "";
        if (!key || map.has(key)) return;
        const label = !itemName ? erp : !erp || itemName.toLowerCase().includes(erp.toLowerCase()) ? itemName : `${itemName} - ${erp}`;
        map.set(key, { value: key, label, searchText: `${itemName} ${erp}` });
      });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [invoices, lineItems, npdItems, slips, trucks, dispatchPlans, orders, materials, detailsByInvoice]);

  const { sorted: sortedInvoices, sort, toggle: toggleSort } = useTableSort(processedInvoices, (invoice, key) => {
    switch (key) {
      case "invoiceNo": return invoice.invoiceNo || "";
      case "companyName": return invoice.companyName;
      case "date": return invoice.date || "";
      case "tallyInvNo": return invoice.tallyInvNo || "";
      case "tallyInvDate": return invoice.tallyInvDate || "";
      case "tallyInvoiceValue": return tallyNum((invoice as any).tallyInvoiceValue) ?? -Infinity;
      case "tallyEInvoiceNo": return String((invoice as any).tallyEInvoiceNo || "");
      case "tallyAckNo": return String((invoice as any).tallyAckNo || "");
      case "tallyAckDate": return String((invoice as any).tallyAckDate || "");
      case "tallyEwayBillNo": return String((invoice as any).tallyEwayBillNo || "");
      case "tallySignedQr": return String((invoice as any).tallySignedQr || "").trim() ? "1" : "0";
      case "tallyTimestamp": return invoice.tallyTimestamp || "";
      case "tallyBy": return invoice.tallyBy || "";
      case "tallySyncRemark": return invoice.tallySyncRemark || "";
      case "tallyInvId": return invoice.tallyInvId || "";
      case "itemSummary": return invoice.itemSummary;
      case "totalBeforeGst": return Number(invoice.totalBeforeGst || 0);
      case "gst": return getGstTotal(invoice);
      case "grandTotal": return getGrandTotal(invoice);
      default: return "";
    }
  }, [], { key: "date", direction: "desc" }); // opens newest invoice date first

  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedInvoices,
  } = useClientPagination(sortedInvoices, 25);

  const invoiceDetails = useMemo(() => {
    if (!selectedInvoice) return [];
    return buildInvoiceDetails(selectedInvoice);
  }, [selectedInvoice, lineItems, npdItems, slips, trucks, dispatchPlans, orders, materials]);

  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const DATE_INPUT = "h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold";
  const TALLY_OPTIONS = [{ value: "posted", label: "Posted" }, { value: "pending", label: "Pending" }];
  const hasFilters = Boolean(searchTerm.trim() || companyFilter || itemFilter || tallyFilter || fromDate || toDate);
  // Excel export at item level: one row per invoice line, for the invoices the
  // current tab, filters and search show (all pages). Invoice-level figures
  // (other charges, round off, grand total) are on the invoice's first row only.
  const [pdfBusyId, setPdfBusyId] = useState("");
  const downloadPdf = async (invoice: (typeof sortedInvoices)[number]) => {
    const firm = (firms as Firm[]).find((row) => row.id === invoice.firmId);
    if (!firm) { alert("Firm not found for this invoice."); return; }
    const company = lookup.companyById.get(invoice.companyId) as any;
    const uniq = (values: string[]) => Array.from(new Set(values.map((v) => String(v || "").trim()).filter(Boolean))).join(", ");
    const details = invoice.details;
    setPdfBusyId(invoice.id);
    try {
      // Owner, 14-Dec-2026: the invoice's COA(s) go in the same PDF as portrait pages after the invoice.
      let coa = { htmls: [] as string[], skipped: [] as string[] };
      try { coa = await invoiceCoaHtmls(invoice); } catch { coa.skipped.push("COAs could not be loaded"); }
      await downloadInvoicePdf({
        coaHtmls: coa.htmls,
        firm,
        setting: settings[0],
        tallyInvNo: String(invoice.tallyInvNo || "").trim(),
        appInvoiceNo: String(invoice.invoiceNo || "").trim(),
        invoiceDate: String(invoice.tallyInvDate || invoice.date || ""),
        eInvoiceNo: String((invoice as any).tallyEInvoiceNo || "").trim(),
        ackNo: String((invoice as any).tallyAckNo || "").trim(),
        ackDate: String((invoice as any).tallyAckDate || "").trim(),
        eWayBillNo: String((invoice as any).tallyEwayBillNo || "").trim(),
        signedQr: await (async () => {
          // Owner, 28-Dec-2026: the list carries only a QR marker; read the real signed QR for this invoice.
          try {
            const r = await fetch(`/api/invoices?eq_id=${encodeURIComponent(String(invoice.id))}&withQr=1&firmScope=all`, { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } });
            const b = await r.json(); const row = (Array.isArray(b) ? b : b?.rows || [])[0];
            return String(row?.tallySignedQr || "").trim();
          } catch { return ""; }
        })(),
        poNumbers: uniq(details.map((d) => d.poNumber)),
        poDates: uniq(details.map((d) => (d.poDate ? formatDate(d.poDate) : ""))),
        orderNos: uniq(details.map((d) => d.orderNo)),
        truckNos: uniq(details.map((d) => (d.truckNo === "N/A" ? "" : d.truckNo))),
        slipNos: uniq(details.map((d) => (d.slipNo === "N/A" ? "" : d.slipNo))),
        transporter: String(invoice.transporter || "").trim(),
        customer: { name: invoice.companyName || company?.name || "", address: company?.address, gstNo: invoice.gstNo === "N/A" ? "" : invoice.gstNo || company?.gstNo, state: company?.state, pin: company?.pin },
        shipTo: String(invoice.destination || "").trim(),
        lines: details.map((d) => ({ erp: d.erp, itemName: d.itemName, packing: d.packing, hsn: d.hsn, qty: d.qty, uom: d.uom, rate: d.rate, amount: d.amount, gstRate: d.gstRate, cgst: d.cgst, sgst: d.sgst, igst: d.igst })),
        otherCharges: getOtherCharges(invoice),
        otherChargesTax: hasTaxableOtherCharges(invoice) ? getOtherChargesGstTotal(invoice) : 0,
        tcsAmount: Number(invoice.tcsAmount || 0),
        roundOff: getRoundOff(invoice),
        grandTotal: getGrandTotal(invoice),
      });
      if (coa.skipped.length) alert(`COA not added to the PDF:\n${coa.skipped.join("\n")}`);
    } catch (error) {
      alert(`Could not make the PDF: ${(error as Error).message}`);
    } finally {
      setPdfBusyId("");
    }
  };
  // Owner, 14-Dec-2026: with the invoice PDF, open the COA(s) made for this invoice (Final ones) to print / save.
  const [coaBusyId, setCoaBusyId] = useState("");
  // Owner, 14-Dec-2026: COA button green when the invoice has a COA, red when not.
  const [coaKeys, setCoaKeys] = useState<Set<string>>(new Set());
  const coaKey = (v: unknown) => String(v || "").toUpperCase().replace(/\s+/g, "");
  const loadCoaKeys = async () => {
    try {
      const response = await fetch("/api/coa-records", { headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` } });
      const body = await response.json().catch(() => []);
      const list: any[] = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
      const keys = new Set<string>();
      list.forEach((r) => {
        if (String(r.status || "").toLowerCase() === "cancelled") return;
        const id = String(r.headerData?.invoiceId || r.invoiceId || "");
        if (id) keys.add(`id:${id}`);
        const no = coaKey(r.invoiceNo ?? r.headerData?.invoiceNo);
        if (no) keys.add(`no:${no}`);
      });
      setCoaKeys(keys);
    } catch { /* keep colours as they are */ }
  };
  useEffect(() => { void loadCoaKeys(); }, []);
  const hasCoa = (invoice: { id: string; tallyInvNo?: string; invoiceNo?: string }) =>
    coaKeys.has(`id:${invoice.id}`) || coaKeys.has(`no:${coaKey(invoice.tallyInvNo)}`) || coaKeys.has(`no:${coaKey(invoice.invoiceNo)}`);
  const downloadCoa = async (invoice: (typeof sortedInvoices)[number]) => {
    // A tab opened right at the click is not blocked; the first COA is shown in it (closed if none).
    const firstWindow = window.open("", "_blank");
    if (firstWindow) firstWindow.document.write("<p style='font-family:sans-serif'>Looking for COA…</p>");
    setCoaBusyId(invoice.id);
    try {
      const found = await openInvoiceCoas(invoice, firstWindow);
      if (!found) alert("No COA for this invoice.");
    } finally {
      void loadCoaKeys();
      if (firstWindow && !firstWindow.closed && !(firstWindow as any).__coaShown) firstWindow.close();
      setCoaBusyId("");
    }
  };
  /** COA print HTML for every printable COA of the invoice (for the invoice PDF). */
  const invoiceCoaHtmls = async (invoice: (typeof sortedInvoices)[number]) => {
    const key = (v: unknown) => String(v || "").toUpperCase().replace(/\s+/g, "");
    const numbers = new Set([key(invoice.tallyInvNo), key(invoice.invoiceNo)].filter(Boolean));
    const response = await fetch("/api/coa-records", { headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` } });
    const body = await response.json().catch(() => []);
    const records: any[] = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    const htmls: string[] = [];
    const skipped: string[] = [];
    records.filter((record) => {
      if (String(record.status || "").toLowerCase() === "cancelled") return false;
      const invoiceId = String(record.headerData?.invoiceId || record.invoiceId || "");
      return invoiceId === invoice.id || numbers.has(key(record.invoiceNo ?? record.headerData?.invoiceNo));
    }).forEach((record) => {
      const blockers = coaPrintBlockers(record, coaParameters);
      if (blockers.labels.length) { skipped.push(`${record.coaNo} (${blockers.labels.slice(0, 4).join(", ")}${blockers.labels.length > 4 ? "…" : ""})`); return; }
      // Owner, 30-Dec-2026: PDF firm = COA's own choice, else the template's "Firm Name (on COA)", else the job firm.
    const pdfFirmId = String(record.headerData?.pdfFirmId || (record as any).templateSnapshot?.pdfFirmId || "");
      const firm = (firms as Firm[]).find((value) => value.id === (pdfFirmId || record.firmId)) || (firms as Firm[]).find((value) => value.firmName === (record.headerData?.pdfFirmName || (record as any).templateSnapshot?.pdfFirmName || record.firmName));
      htmls.push(buildCoaPrintHtml(record, { name: firm?.firmName || record.headerData?.pdfFirmName || record.firmName || "", address: firm?.address || "", gst: firm?.gstDetails || "", logo: getOrganizationLogoUrl(settings[0]) }, { forPdf: true }));
    });
    return { htmls, skipped };
  };
  const openInvoiceCoas = async (invoice: (typeof sortedInvoices)[number], firstWindow: Window | null) => {
    const key = (v: unknown) => String(v || "").toUpperCase().replace(/\s+/g, "");
    const numbers = new Set([key(invoice.tallyInvNo), key(invoice.invoiceNo)].filter(Boolean));
    let records: any[] = [];
    try {
      const response = await fetch("/api/coa-records", { headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` } });
      const body = await response.json().catch(() => []);
      records = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    } catch { alert("Could not load COAs."); return true; }
    const coas = records.filter((record) => {
      if (String(record.status || "").toLowerCase() === "cancelled") return false;
      const invoiceId = String(record.headerData?.invoiceId || record.invoiceId || "");
      return invoiceId === invoice.id || numbers.has(key(record.invoiceNo ?? record.headerData?.invoiceNo));
    });
    if (!coas.length) return false;
    const notReady: string[] = [];
    for (const record of coas) {
      // Same rule as COA Master's Print: Final prints as it is; a Draft must have no missing fields.
      const blockers = coaPrintBlockers(record, coaParameters);
      if (blockers.labels.length) { notReady.push(`${record.coaNo} (${blockers.labels.slice(0, 4).join(", ")}${blockers.labels.length > 4 ? "…" : ""})`); continue; }
      // Owner, 30-Dec-2026: PDF firm = COA's own choice, else the template's "Firm Name (on COA)", else the job firm.
    const pdfFirmId = String(record.headerData?.pdfFirmId || (record as any).templateSnapshot?.pdfFirmId || "");
      const firm = (firms as Firm[]).find((value) => value.id === (pdfFirmId || record.firmId)) || (firms as Firm[]).find((value) => value.firmName === (record.headerData?.pdfFirmName || (record as any).templateSnapshot?.pdfFirmName || record.firmName));
      const issuerInfo = { name: firm?.firmName || record.headerData?.pdfFirmName || record.firmName || "", address: firm?.address || "", gst: firm?.gstDetails || "", logo: getOrganizationLogoUrl(settings[0]) };
      let opened = false;
      if (firstWindow && !firstWindow.closed && !(firstWindow as any).__coaShown) {
        (firstWindow as any).__coaShown = true;
        firstWindow.document.open(); firstWindow.document.write(buildCoaPrintHtml(record, issuerInfo)); firstWindow.document.close();
        firstWindow.focus(); window.setTimeout(() => firstWindow.print(), 300);
        opened = true;
      } else opened = printCoaRecord(record, issuerInfo);
      if (!opened) notReady.push(`${record.coaNo} (pop-up blocked – allow pop-ups for this site)`);
    }
    if (notReady.length) alert(`COA not opened:\n${notReady.join("\n")}`);
    return true;
  };

  const exportItemLevel = () => {
    const firmName = new Map(firms.map((firm) => [firm.id, firm.firmName || firm.shortName || ""]));
    const rows: Record<string, string | number>[] = [];
    for (const invoice of sortedInvoices) {
      const details = invoice.details.length ? invoice.details : [null];
      details.forEach((line, index) => {
        const first = index === 0;
        rows.push({
          "Invoice No.": invoice.invoiceNo || "",
          "Tally Inv No.": invoice.tallyInvNo || "",
          "Invoice Date": invoiceDayKey(invoice.date),
          Firm: firmName.get(String(invoice.firmId || "")) || "",
          Customer: invoice.companyName || "",
          "Customer GSTIN": invoice.gstNo === "N/A" ? "" : invoice.gstNo || "",
          Destination: invoice.destination || "",
          "Loading Slip": line?.slipNo || "",
          "Truck No.": line?.truckNo || "",
          ERP: line?.erp || "",
          Item: line?.itemName || "",
          Qty: line ? line.qty : "",
          Rate: line ? line.rate : "",
          "Taxable Amount": line ? Math.round(line.amount * 100) / 100 : "",
          "GST %": line ? line.gstRate : "",
          CGST: line ? line.cgst : "",
          SGST: line ? line.sgst : "",
          IGST: line ? line.igst : "",
          "Line Total": line ? Math.round((line.amount + line.cgst + line.sgst + line.igst) * 100) / 100 : "",
          "Tally Item Amount": line && line.tallyItemAmount !== null ? line.tallyItemAmount : "",
          "Other Charges": first ? getOtherCharges(invoice) : "",
          "Round Off": first ? getRoundOff(invoice) : "",
          "Invoice Total": first ? invoice.grandTotal : "",
          "Tally Invoice Value": first && tallyNum((invoice as any).tallyInvoiceValue) !== null ? tallyNum((invoice as any).tallyInvoiceValue)! : "",
          "Tally E-Invoice No": first ? String((invoice as any).tallyEInvoiceNo || "") : "",
          "Tally Ack No": first ? String((invoice as any).tallyAckNo || "") : "",
          "Tally Ack Date": first ? String((invoice as any).tallyAckDate || "") : "",
          "e-Way Bill No": first ? String((invoice as any).tallyEwayBillNo || "") : "",
          "Tally Posted": invoice.tallyTimestamp ? "Yes" : "No",
        });
      });
    }
    if (!rows.length) {
      alert("No invoices to export for the current filters.");
      return;
    }
    const sheet = XLSX.utils.json_to_sheet(rows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Billing (item level)");
    XLSX.writeFile(book, `Billing_Master_Item_Level_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const clearFilters = () => { setSearchTerm(""); setCompanyFilter(""); setItemFilter(""); setTallyFilter(""); setFromDate(""); setToDate(""); };
  const money = (value: number) => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold uppercase tracking-tight text-black">Billing Master</h2>
          <button type="button" onClick={() => setShowAllHistory((v) => !v)} className="rounded border border-black bg-white px-2 py-1 text-[11px] font-bold">{showAllHistory ? "Showing all · Last 3 months only" : "Last 3 months · Load older"}</button></div>
        <div data-header-action="true" className="flex items-center gap-2">
          <button type="button" onClick={exportItemLevel} title="Excel, one row per invoice item, for the invoices shown by the current filters" className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold hover:bg-slate-100">Export Excel (Item Level)</button>
          {isAdminUser ? (
            <button type="button" onClick={() => setShowUndoneInvoices(true)} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold hover:bg-slate-100">Undone Invoices</button>
          ) : null}
        </div>
      </div>
      {undoNotice ? (
        <div role="status" className="flex items-center justify-between gap-3 rounded border-2 border-emerald-600 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800">
          <span>{undoNotice}</span>
          <button type="button" onClick={() => setUndoNotice("")} aria-label="Dismiss" className="text-emerald-800">×</button>
        </div>
      ) : null}
      {undoInvoiceId ? (() => {
        const invoice = invoices.find((entry) => entry.id === undoInvoiceId);
        if (!invoice) return null;
        return (
          <UndoInvoiceDialog
            target={{
              id: invoice.id,
              invoiceNo: invoice.invoiceNo,
              tallyInvNo: invoice.tallyInvNo,
              date: invoice.date,
              companyName: lookup.companyById.get(invoice.companyId)?.name || "",
              total: getGrandTotal(invoice),
              slipNos: slips.filter((slip) => slip.invoiceId === invoice.id).map((slip) => String(slip.slipNo || slip.id)),
            }}
            onClose={() => setUndoInvoiceId(null)}
            onDone={(message) => { setUndoInvoiceId(null); setUndoNotice(message); }}
          />
        );
      })() : null}
      {undoTallyId ? (() => {
        const invoice = invoices.find((entry) => entry.id === undoTallyId);
        if (!invoice) return null;
        return (
          <UndoTallyPostingDialog
            target={{ id: invoice.id, invoiceNo: invoice.invoiceNo, tallyInvNo: invoice.tallyInvNo, tallyInvDate: invoice.tallyInvDate ? formatDate(invoice.tallyInvDate) : "", companyName: lookup.companyById.get(invoice.companyId)?.name || "" }}
            onClose={() => setUndoTallyId(null)}
            onDone={(message) => { setUndoTallyId(null); setUndoNotice(message); }}
          />
        );
      })() : null}
      {showUndoneInvoices ? <UndoneInvoicesDialog onClose={() => setShowUndoneInvoices(false)} /> : null}

      <FirmTabs firms={firms} counts={firmTabCounts} value={firmTab} onChange={setFirmTab} />

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className={LABEL}>Tally</span><Select compact value={tallyFilter} onChange={setTallyFilter} options={TALLY_OPTIONS} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Company</span><Select compact value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder="All" /></div>
          <div className="col-span-2 min-w-0 md:col-span-1"><span className={LABEL}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[280px]">
            <label className="min-w-0"><span className={LABEL}>From Date</span><input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className={DATE_INPUT} /></label>
            <label className="min-w-0"><span className={LABEL}>To Date</span><input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className={DATE_INPUT} /></label>
          </div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-black bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
        <span>{processedInvoices.length.toLocaleString()} {processedInvoices.length === 1 ? "invoice" : "invoices"}</span>
        <span>Before GST <span className="text-black">{money(billingSummary.beforeGst)}</span></span>
        <span>GST <span className="text-black">{money(billingSummary.gst)}</span></span>
        <span>Total <span className="text-indigo-700">{money(billingSummary.total)}</span></span>
      </div>

      {/* Phones: one card per invoice. */}
      <div className="space-y-2 md:hidden">
        {paginatedInvoices.length === 0 ? (
          <div className="rounded border border-black bg-white p-6 text-center text-sm italic text-slate-500">No invoices found.</div>
        ) : paginatedInvoices.map((invoice) => (
          <div key={invoice.id} className="rounded-lg border-2 border-black bg-white p-3 text-black">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-black">{invoice.invoiceNo}</span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-black uppercase ${invoice.tallyTimestamp ? "border-emerald-700 bg-emerald-50 text-emerald-800" : "border-amber-700 bg-amber-50 text-amber-800"}`}>{invoice.tallyTimestamp ? "Tally Posted" : "Tally Pending"}</span>
            </div>
            <div className="mt-0.5 text-[11px] font-semibold text-slate-700">{formatDate(invoice.date)}{invoice.tallyInvNo ? ` · Tally ${invoice.tallyInvNo}` : ""}</div>
            <div className="mt-1 break-words text-xs font-bold">{invoice.companyName}</div>
            <div className="break-words text-xs uppercase text-slate-700">{invoice.itemSummary}</div>
            {invoice.tallySyncRemark ? <div className="mt-1 break-words text-[11px] font-semibold text-amber-800">{invoice.tallySyncRemark}</div> : null}
            <div className="mt-2 grid grid-cols-3 gap-1 text-center">
              {([["Before GST", Number(invoice.totalBeforeGst || 0)], ["GST", getGstTotal(invoice)], ["Total", getGrandTotal(invoice)]] as const).map(([label, value]) => (
                <div key={label} className="rounded border border-slate-300 bg-slate-50 px-1 py-1">
                  <div className="text-[9px] font-black uppercase text-slate-500">{label}</div>
                  <div className={`text-xs font-black ${label === "Total" ? "text-indigo-700" : ""}`}>{money(value)}</div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setSelectedInvoice(invoice)} className="flex items-center gap-1 rounded border border-indigo-600 bg-indigo-50 px-2 py-1 text-[11px] font-bold uppercase text-indigo-700"><FileText size={14} /> Details</button>
              {canFullEditInvoice(invoice) ? <button type="button" onClick={() => openInvoiceEditor(invoice.id)} className="flex items-center gap-1 rounded border border-amber-700 bg-amber-50 px-2 py-1 text-[11px] font-bold uppercase text-amber-800"><Pencil size={14} /> Edit</button> : null}
              <button type="button" onClick={() => openGatePass(invoice.id)} className="flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-bold uppercase text-emerald-800"><TruckIcon size={14} /> Gate Pass</button>
            </div>
          </div>
        ))}
      </div>

      <div className="hidden bg-white border border-black rounded shadow-sm overflow-x-auto overflow-y-hidden md:block">
        <table className="min-w-[1800px] divide-y divide-black border-collapse">
          <thead className="sticky top-0 z-30 bg-slate-100">
            <tr className="divide-x divide-black">
              <th className="w-10 px-4 py-3"></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Invoice"} sortKey="invoiceNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Company"} sortKey="companyName" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Inv Date"} sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally No"} sortKey="tallyInvNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally Date"} sortKey="tallyInvDate" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Posted At"} sortKey="tallyTimestamp" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Posted By"} sortKey="tallyBy" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Remark"} sortKey="tallySyncRemark" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally Id"} sortKey="tallyInvId" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Item Summary"} sortKey="itemSummary" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Amount Before GST"} sortKey="totalBeforeGst" sort={sort} onToggle={toggleSort} align="right" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"GST"} sortKey="gst" sort={sort} onToggle={toggleSort} align="right" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Total Amount"} sortKey="grandTotal" sort={sort} onToggle={toggleSort} align="right" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally Invoice Value"} sortKey="tallyInvoiceValue" sort={sort} onToggle={toggleSort} align="right" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally E-Invoice No"} sortKey="tallyEInvoiceNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally Ack No"} sortKey="tallyAckNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"Tally Ack Date"} sortKey="tallyAckDate" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"e-Way Bill No"} sortKey="tallyEwayBillNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-4 py-3 text-center text-xs font-bold text-black uppercase tracking-wider"><SortHeader label={"QR"} sortKey="tallySignedQr" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="px-6 py-3 text-center text-xs font-bold text-black uppercase tracking-wider">Action</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-black">
            {paginatedInvoices.length === 0 ? (
              <tr>
                <td colSpan={21} className="px-6 py-12 text-center text-slate-500 italic">
                  No invoices found.
                </td>
              </tr>
            ) : (
              paginatedInvoices.map((invoice) => (
                <React.Fragment key={invoice.id}>
                  <tr className="hover:bg-slate-50 transition-colors divide-x divide-black">
                    <td className="px-4 py-4 text-center">
                      <button
                        onClick={() => toggleRow(invoice.id)}
                        className="p-1 hover:bg-slate-200 rounded transition"
                      >
                        {expandedRows.has(invoice.id) ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                      </button>
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap">
                      {canInlineEditInvoice(invoice) && editingInvoiceId === invoice.id ? (
                        <div className="space-y-1">
                          <div className="flex items-center">
                            <Receipt size={14} className="text-indigo-600 mr-2" />
                            <input
                              type="text"
                              value={editDraft.invoiceNo}
                              onChange={(e) => setEditDraft((prev) => ({ ...prev, invoiceNo: e.target.value }))}
                              className="w-full min-w-[170px] rounded border border-black px-2 py-1 text-sm font-bold outline-none"
                            />
                          </div>
                          <div className="text-[10px] text-slate-500 uppercase">Editing invoice no.</div>
                        </div>
                      ) : (
                        <div className="flex items-center">
                          <Receipt size={14} className="text-indigo-600 mr-2" />
                          <span className="font-bold text-sm">{invoice.invoiceNo}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4 text-sm font-medium">{invoice.companyName}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs text-slate-600">{formatDate(invoice.date)}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs">
                      {canInlineEditInvoice(invoice) && editingInvoiceId === invoice.id ? (
                        <input
                          type="text"
                          value={editDraft.tallyInvNo}
                          onChange={(e) => setEditDraft((prev) => ({ ...prev, tallyInvNo: e.target.value }))}
                          className="w-full min-w-[140px] rounded border border-black px-2 py-1 text-xs outline-none"
                          placeholder="Tally No"
                        />
                      ) : (
                        invoice.tallyInvNo || "-"
                      )}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs">
                      {invoice.tallyInvDate ? formatDate(invoice.tallyInvDate) : "-"}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs">
                      {invoice.tallyTimestamp ? formatDate(invoice.tallyTimestamp) : "-"}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs">{invoice.tallyBy || "-"}</td>
                    <td className="px-4 py-4 text-xs">
                      <div className="max-w-[220px] whitespace-normal break-words">{invoice.tallySyncRemark || "-"}</div>
                    </td>
                    <td className="px-4 py-4 text-[10px] font-mono max-w-[200px]">
                      <div className="truncate" title={invoice.tallyInvId || ""}>
                        {invoice.tallyInvId || "-"}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="text-xs text-slate-600 line-clamp-2 max-w-xs uppercase font-medium">
                        {invoice.itemSummary}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900">
                      {Number(invoice.totalBeforeGst || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900">
                      {getGstTotal(invoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-indigo-700">
                      {getGrandTotal(invoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-slate-900">
                      {tallyMoney((invoice as any).tallyInvoiceValue)}
                    </td>
                    <td className="px-4 py-4 text-xs font-bold text-slate-900 break-all max-w-[220px]">
                      {String((invoice as any).tallyEInvoiceNo || "").trim() || "-"}
                    </td>
                    <td className="px-4 py-4 text-xs font-bold text-slate-900 break-all max-w-[180px]">
                      {String((invoice as any).tallyAckNo || "").trim() || "-"}
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-xs font-bold text-slate-900">
                      {String((invoice as any).tallyAckDate || "").trim() ? formatDate(String((invoice as any).tallyAckDate)) : "-"}
                    </td>
                    <td className="px-4 py-4 text-xs font-bold text-slate-900 break-all max-w-[160px]">
                      {String((invoice as any).tallyEwayBillNo || "").trim() || "-"}
                    </td>
                    <td className="px-4 py-4 text-center text-sm font-black">
                      {String((invoice as any).tallySignedQr || "").trim() ? <span className="text-emerald-700">✓</span> : "-"}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <div className="flex justify-center gap-2">
                        {canInlineEditInvoice(invoice) && (
                          editingInvoiceId === invoice.id ? (
                            <>
                              <button
                                onClick={() => void saveInlineEdit(invoice)}
                                disabled={savingEditId === invoice.id}
                                className="rounded border border-emerald-700 px-2 py-1 text-[10px] font-black uppercase text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
                                title="Save Invoice / Tally No"
                              >
                                Save
                              </button>
                              <button
                                onClick={cancelInlineEdit}
                                disabled={savingEditId === invoice.id}
                                className="rounded border border-slate-700 px-2 py-1 text-[10px] font-black uppercase text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                                title="Cancel Edit"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => startInlineEdit(invoice)}
                              className="p-1.5 text-slate-700 hover:bg-slate-100 rounded"
                              title="Edit Invoice No / Tally No"
                            >
                              <Pencil size={18} />
                            </button>
                          )
                        )}
                        <button
                          onClick={() => setSelectedInvoice(invoice)}
                          className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded"
                          title="View Full Details"
                        >
                          <FileText size={18} />
                        </button>
                        <button
                          onClick={() => void downloadPdf(invoice)}
                          disabled={pdfBusyId === invoice.id}
                          className="rounded border border-rose-700 px-2 py-1 text-[10px] font-black uppercase text-rose-800 hover:bg-rose-50 disabled:opacity-60"
                          title="Download Invoice PDF"
                        >
                          {pdfBusyId === invoice.id ? "..." : "PDF"}
                        </button>
                        <button
                          onClick={() => void downloadCoa(invoice)}
                          disabled={coaBusyId === invoice.id}
                          className={`rounded border px-2 py-1 text-[10px] font-black uppercase text-white disabled:opacity-60 ${hasCoa(invoice) ? "border-emerald-700 bg-emerald-600 hover:bg-emerald-700" : "border-red-700 bg-red-600 hover:bg-red-700"}`}
                          title={hasCoa(invoice) ? "Open COA of this invoice" : "No COA for this invoice"}
                        >
                          {coaBusyId === invoice.id ? "..." : "COA"}
                        </button>
                        {canFullEditInvoice(invoice) && (
                          <button
                            onClick={() => openInvoiceEditor(invoice.id)}
                            className="p-1.5 text-amber-700 hover:bg-amber-50 rounded"
                            title="Edit Pending Invoice"
                          >
                            <Pencil size={18} />
                          </button>
                        )}
                        <button
                          onClick={() => openGatePass(invoice.id)}
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                          title={gatePasses.some((gatePass) => gatePass.invoiceId === invoice.id) ? "Open Gate Pass" : "Create Gate Pass"}
                        >
                          <TruckIcon size={18} />
                        </button>
                        {isSystemAdmin && invoice.tallyTimestamp ? (
                          <button
                            onClick={() => setUndoTallyId(invoice.id)}
                            className="rounded border border-red-700 px-1.5 py-1 text-[10px] font-black uppercase leading-tight text-red-700 hover:bg-red-50"
                            title="Undo Tally Posting (back to Pending Tally Posting, on hold, so it can be edited)"
                          >
                            Undo Tally
                          </button>
                        ) : null}
                        {isAdminUser ? (
                          <button
                            onClick={() => setUndoInvoiceId(invoice.id)}
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded"
                            title="Undo Invoicing (loading slips back to Pending Invoicing)"
                          >
                            <Undo2 size={18} />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {expandedRows.has(invoice.id) && (
                    <tr className="bg-slate-50">
                      <td colSpan={21} className="px-4 py-3">
                        <div className="border-2 border-black rounded overflow-x-auto overflow-y-hidden shadow-sm">
                          <table className="min-w-[1100px] divide-y divide-black">
                            <thead className="sticky top-0 z-30 bg-slate-200">
                              <tr className="divide-x divide-black">
                                <th className="px-3 py-2 text-left text-[10px] font-black uppercase">ERP</th>
                                <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Item Name</th>
                                <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Slip No</th>
                                <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Truck No</th>
                                <th className="px-3 py-2 text-right text-[10px] font-black uppercase w-24">Qty</th>
                                <th className="px-3 py-2 text-right text-[10px] font-black uppercase w-24">Rate</th>
                                <th className="px-3 py-2 text-right text-[10px] font-black uppercase w-20">GST %</th>
                                <th className="px-3 py-2 text-right text-[10px] font-black uppercase w-32">Total</th>
                                <th className="px-3 py-2 text-right text-[10px] font-black uppercase w-32">Tally Item Amount</th>
                              </tr>
                            </thead>
                            <tbody className="bg-white divide-y divide-black">
                              {invoice.details.length === 0 ? (
                                <tr>
                                  <td colSpan={9} className="px-3 py-4 text-center text-xs text-slate-500 italic">
                                    No item breakup found for this invoice.
                                  </td>
                                </tr>
                              ) : (
                                invoice.details.map((line, index) => {
                                  const amount = Number(line.amount) || 0;
                                  const tax =
                                    (Number(line.cgst) || 0) +
                                    (Number(line.sgst) || 0) +
                                    (Number(line.igst) || 0);
                                  const total = amount + tax;
                                  return (
                                    <tr key={line.id || index} className="divide-x divide-black">
                                      <td className="px-3 py-2 text-xs font-bold text-slate-700">{line.erp || "-"}</td>
                                      <td className="px-3 py-2 text-xs font-bold uppercase">{line.itemName}</td>
                                      <td className="px-3 py-2 text-xs">{line.slipNo}</td>
                                      <td className="px-3 py-2 text-xs font-bold text-indigo-700">{line.truckNo}</td>
                                      <td className="px-3 py-2 text-xs text-right">{Number(line.qty || 0).toLocaleString()}</td>
                                      <td className="px-3 py-2 text-xs text-right">{Number(line.rate || 0).toFixed(2)}</td>
                                      <td className="px-3 py-2 text-xs text-right">{Number(line.gstRate || 0)}%</td>
                                      <td className="px-3 py-2 text-xs text-right font-bold">
                                        {total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                      </td>
                                      <td className="px-3 py-2 text-xs text-right font-bold">{tallyMoney(line.tallyItemAmount)}</td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ClientPagination
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      {selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white w-full max-w-4xl border-2 border-black rounded shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] overflow-hidden">
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between border-b-2 border-black">
              <div className="flex items-center gap-3">
                <Receipt size={20} />
                <h3 className="font-bold uppercase tracking-tight">Invoice: {selectedInvoice.invoiceNo}</h3>
              </div>
              <button onClick={() => setSelectedInvoice(null)} className="hover:text-slate-300 transition">
                <X size={24} />
              </button>
            </div>

            <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 bg-slate-50 p-4 border border-black rounded">
                <div>
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Company</div>
                  <div className="font-bold">{companies.find((row) => row.id === selectedInvoice.companyId)?.name}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Date</div>
                  <div className="font-bold">{formatDate(selectedInvoice.date)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Status</div>
                  <div className="font-bold text-emerald-600 uppercase text-xs">Generated</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Grand Total</div>
                  <div className="font-bold text-indigo-700 text-lg">
                    {getGrandTotal(selectedInvoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                </div>
              </div>

              {(selectedInvoice.tallyTimestamp || selectedInvoice.tallyInvNo || selectedInvoice.tallyInvId || selectedInvoice.tallySyncRemark) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-emerald-50 p-4 border border-emerald-200 rounded">
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally Inv No</div>
                    <div className="font-bold text-emerald-900">{selectedInvoice.tallyInvNo || "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally Inv Date</div>
                    <div className="font-bold text-emerald-900">
                      {selectedInvoice.tallyInvDate ? formatDate(selectedInvoice.tallyInvDate) : "-"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally Inv Id</div>
                    <div className="font-mono text-[10px] break-all text-emerald-800">{selectedInvoice.tallyInvId || "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally Timestamp</div>
                    <div className="font-bold text-emerald-900">
                      {selectedInvoice.tallyTimestamp ? formatDate(selectedInvoice.tallyTimestamp) : "-"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally By</div>
                    <div className="font-bold text-emerald-900">{selectedInvoice.tallyBy || "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600 uppercase font-bold">Tally Remark</div>
                    <div className="text-[11px] text-emerald-900 break-words">{selectedInvoice.tallySyncRemark || "-"}</div>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <div className="flex gap-3">
                  {canFullEditInvoice(selectedInvoice) && (
                    <button
                      type="button"
                      onClick={() => openInvoiceEditor(selectedInvoice.id)}
                      className="inline-flex items-center gap-2 rounded border-2 border-amber-700 px-4 py-2 text-xs font-black uppercase text-amber-800 hover:bg-amber-50"
                    >
                      <Pencil size={16} />
                      Edit Invoice
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openGatePass(selectedInvoice.id)}
                    className="inline-flex items-center gap-2 rounded border-2 border-black px-4 py-2 text-xs font-black uppercase hover:bg-slate-50"
                  >
                    <TruckIcon size={16} />
                    {gatePasses.some((gatePass) => gatePass.invoiceId === selectedInvoice.id) ? "Open Gate Pass" : "Create Gate Pass"}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-black">
                <table className="min-w-full divide-y divide-black border-collapse">
                  <thead className="sticky top-0 z-30 bg-slate-100">
                    <tr className="divide-x divide-black">
                      <th className="px-4 py-3 text-left text-xs font-bold uppercase">Item / Slip</th>
                      <th className="px-4 py-3 text-right text-xs font-bold uppercase">Qty</th>
                      <th className="px-4 py-3 text-right text-xs font-bold uppercase">Rate</th>
                      <th className="px-4 py-3 text-right text-xs font-bold uppercase">GST %</th>
                      <th className="px-4 py-3 text-right text-xs font-bold uppercase">Tax</th>
                      <th className="px-4 py-3 text-right text-xs font-bold uppercase">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black bg-white">
                    {invoiceDetails.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500 italic">
                          No item breakup found for this invoice.
                        </td>
                      </tr>
                    ) : (
                      invoiceDetails.map((line, index) => {
                        const amount = Number(line.amount) || 0;
                        const tax =
                          (Number(line.cgst) || 0) +
                          (Number(line.sgst) || 0) +
                          (Number(line.igst) || 0);
                        const total = amount + tax;
                        return (
                          <tr key={line.id || index} className="divide-x divide-black">
                            <td className="px-4 py-3">
                              <div className="font-bold text-sm uppercase">{line.itemName}</div>
                              <div className="flex gap-2">
                                <div className="text-[10px] text-slate-500 font-bold">Slip: {line.slipNo}</div>
                                <div className="text-[10px] text-indigo-500 font-black">Truck: {line.truckNo}</div>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right text-sm">{Number(line.qty || 0).toLocaleString()}</td>
                            <td className="px-4 py-3 text-right text-sm">{Number(line.rate || 0).toFixed(2)}</td>
                            <td className="px-4 py-3 text-right text-sm">{Number(line.gstRate || 0)}%</td>
                            <td className="px-4 py-3 text-right text-sm">
                              {tax.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 text-right text-sm font-medium">
                              {total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold border-t border-black divide-y divide-black">
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-xs uppercase">Before GST</td>
                      <td className="px-4 py-2 text-right text-xs">
                        {selectedInvoice.totalBeforeGst.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">CGST</td>
                      <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                        {selectedInvoice.cgst.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">SGST</td>
                      <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                        {selectedInvoice.sgst.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">IGST</td>
                      <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                        {selectedInvoice.igst.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black bg-indigo-600 text-white">
                      <td colSpan={5} className="px-4 py-3 text-right text-sm uppercase tracking-wider">
                        Total Amount After GST
                      </td>
                      <td className="px-4 py-3 text-right text-lg font-bold">
                        {selectedInvoice.totalAfterGst.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">
                        Other Charges{hasTaxableOtherCharges(selectedInvoice) ? ` @ ${getOtherChargesGstRate(selectedInvoice)}% GST` : ""}
                      </td>
                      <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                        {getOtherCharges(selectedInvoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    {getOtherChargesGstTotal(selectedInvoice) !== 0 && (
                      <tr className="divide-x divide-black">
                        <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">Other Charges GST</td>
                        <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                          {getOtherChargesGstTotal(selectedInvoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    )}
                    {Number(selectedInvoice.tcsAmount || 0) !== 0 && (
                      <tr className="divide-x divide-black">
                        <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">
                          TCS u/s 206C{Number(selectedInvoice.tcsRate || 0) > 0 ? ` @ ${Number(selectedInvoice.tcsRate)}%` : ""}
                        </td>
                        <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                          {Number(selectedInvoice.tcsAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    )}
                    <tr className="divide-x divide-black">
                      <td colSpan={5} className="px-4 py-2 text-right text-[10px] uppercase text-slate-500">Round Off</td>
                      <td className="px-4 py-2 text-right text-[10px] text-slate-500">
                        {getRoundOff(selectedInvoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="divide-x divide-black bg-emerald-700 text-white border-t-2 border-black">
                      <td colSpan={5} className="px-4 py-3 text-right text-sm uppercase tracking-wider">Grand Total</td>
                      <td className="px-4 py-3 text-right text-lg font-black">
                        {getGrandTotal(selectedInvoice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  onClick={() => setSelectedInvoice(null)}
                  className="px-8 py-2 bg-slate-900 text-white border-2 border-black font-bold uppercase text-sm shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:bg-black transition active:shadow-none active:translate-x-1 active:translate-y-1"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
