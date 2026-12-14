import React, { useState, useEffect, useMemo, useRef } from "react";
import { useData } from "../hooks/useData";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { Plus, Edit, Trash2, Upload, Download } from "lucide-react";
import { Order, Company, Firm, OrderItemSource, OrderSchedule } from "../types";
import { Spinner } from "../components/Spinner";
import { formatDate } from "../lib/utils";
import { Select } from "../components/Select";
import { useLocation, useNavigate } from "react-router-dom";
import { User } from "../types";
import * as XLSX from "xlsx";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { useAuth } from "../auth/AuthContext";
import {
  getOrderItemDisplayName,
  getOrderItemSourceLabel,
  normalizeOrderItemSource,
  normalizeOrderRecord,
  OrderCatalogItem,
} from "../lib/orderItems";

function todayIso() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function OrderForm() {
  const [searchTerm, setSearchTerm] = useState("");

  useEffect(() => {
    const q = searchTerm.trim().toLowerCase();
    const rows = document.querySelectorAll("table tbody tr");
    rows.forEach((row) => {
      const txt = (row.textContent || "").toLowerCase();
      (row as HTMLElement).style.display = q && !txt.includes(q) ? "none" : "";
    });
  }, [searchTerm]);

  const navigate = useNavigate();
  const [orders, setOrders] = useData<Order>("orders", []);
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", []);
  // Delivery schedule rows entered with the order (owner, 7-Dec-2026): saved as normal schedules.
  const [schedules, setSchedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const [scheduleRows, setScheduleRows] = useState<Array<{ key: string; scheduledDate: string; qty: string }>>([]);
  const [users] = useData<User>("users", []);
  const { itemsBySource, fgItems, resolveOrderItem } = useOrderItemCatalog();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isFormOpen, setIsFormOpen] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [orderDate, setOrderDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [isUniversal, setIsUniversal] = useState(false);
  const [firmId, setFirmId] = useState("");
  const [bulkUploadFirmId, setBulkUploadFirmId] = useState("");
  const [isBulkFirmDialogOpen, setIsBulkFirmDialogOpen] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [poType, setPoType] = useState<"Verbal" | "Ref No.">("Verbal");
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState("");
  const [itemSource, setItemSource] = useState<OrderItemSource>("FG");
  // OTHER (owner, 7-Dec-2026): the actual item is not known yet; a typed description is saved
  // and the ERP is selected later in Pending PO & ERP Selection.
  const [otherMode, setOtherMode] = useState(false);
  const [itemDescription, setItemDescription] = useState("");
  const [itemId, setItemId] = useState("");
  const [erpCode, setErpCode] = useState<string>("");
  const [qty, setQty] = useState<string>("");
  const [rate, setRate] = useState<string>("");
  const orderAmount = (() => {
    const qtyNumber = Number(qty || 0);
    const rateNumber = Number(rate || 0);
    return Number.isFinite(qtyNumber) && Number.isFinite(rateNumber) ? qtyNumber * rateNumber : 0;
  })();
  // Order By is always the logged-in user (an edited order keeps its original Order By).
  const { user: currentUser, canOpenPage } = useAuth();
  // Owner, 7-Dec-2026: after Save the user stays here (no jump to Orders Master, which some
  // users cannot open). Editing an order opened from Orders Master returns there if allowed.
  const canOpenOrdersMaster = canOpenPage("/orders/master");
  const [savedMessage, setSavedMessage] = useState("");
  // Last billing rate of the selected item (any customer) — reference only (owner, 8-Dec-2026).
  const [lastBilling, setLastBilling] = useState<{ found: boolean; rate?: number; invoiceNo?: string; date?: string; firm?: string; otherFirm?: boolean; party?: string } | null>(null);
  const [orderBy, setOrderBy] = useState("");
  useEffect(() => {
    if (!editingId && currentUser?.id) setOrderBy(String(currentUser.id));
  }, [currentUser?.id, editingId]);
  const [remarks, setRemarks] = useState("");
  const location = useLocation();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const currentSourceItems = itemsBySource[itemSource] || [];

  // "Create Order" from Pending Schedule Linking (owner, 8-Dec-2026) opens this form with
  // the unlinked schedule's company and item filled: ?company=&source=&item=.
  const prefillDoneRef = useRef(false);
  useEffect(() => {
    if (prefillDoneRef.current) return;
    const query = new URLSearchParams(location.search);
    const prefillCompany = query.get("company") || "";
    if (!prefillCompany) { prefillDoneRef.current = true; return; }
    const prefillSource = normalizeOrderItemSource(query.get("source") || "FG");
    const prefillItem = query.get("item") || "";
    const sourceItems = itemsBySource[prefillSource] || [];
    if (!companies.length || (prefillItem && !sourceItems.length)) return;
    prefillDoneRef.current = true;
    setCompanyId(prefillCompany);
    setItemSource(prefillSource);
    const item = prefillItem ? sourceItems.find((entry) => entry.id === prefillItem) : undefined;
    if (item) {
      setItemId(item.id);
      setErpCode(item.erp || "");
      if (typeof item.rate !== "undefined") setRate(String(item.rate ?? ""));
    }
  }, [companies.length, itemsBySource, location.search]);

  // PO rules (owner, 5-Dec-2026): Verbal PO = VERBAL-DD/MM/YY-ERP; no PO Number (Ref No. or Verbal)
  // may be on two active orders anywhere. Cancelled orders do not count. Spaces / case ignored.
  const verbalPoNumber = (date: string, erp: string) => {
    const [yyyy, mm, dd] = String(date || "").slice(0, 10).split("-");
    return yyyy && mm && dd && String(erp || "").trim() ? `VERBAL-${dd}/${mm}/${yyyy.slice(-2)}-${String(erp).trim()}` : "";
  };
  const poKey = (value: unknown) => String(value ?? "").replace(/\s+/g, "").toUpperCase();
  // Duplicate = same PO Number + same Company + same Item on another active order (owner, 5-Dec-2026).
  const activePoOwner = (value: string, company: string, item: string, ignoreOrderId?: string | null) => {
    const key = poKey(value);
    if (!key || !company || !item) return undefined;
    return orders.find((order) => order.id !== ignoreOrderId && order.status !== "Cancelled" && poKey(order.poNumber) === key && String(order.companyId) === String(company) && String(order.itemId) === String(item));
  };
  const livePoOwner = useMemo(() => (poNumber.trim() ? activePoOwner(poNumber, companyId, itemId, editingId) : undefined), [poNumber, companyId, itemId, editingId, orders]);
  const poOwnerText = (order: Order) => `${order.orderNo || "another order"} (${companies.find((company) => company.id === order.companyId)?.name || "company"})`;

  const normalizeOrderDate = (value: unknown) => {
    if (value instanceof Date && !isNaN(value.getTime())) {
      const yyyy = value.getFullYear();
      const mm = String(value.getMonth() + 1).padStart(2, "0");
      const dd = String(value.getDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      const parsed = XLSX.SSF.parse_date_code(value);
      if (parsed) {
        const yyyy = parsed.y;
        const mm = String(parsed.m).padStart(2, "0");
        const dd = String(parsed.d).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
      }
    }

    const text = String(value || "").trim();
    if (!text) return "";

    const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

    const dayFirstMatch = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dayFirstMatch) {
      const [, day, month, year] = dayFirstMatch;
      const parsed = new Date(Number(year), Number(month) - 1, Number(day));
      if (parsed.getFullYear() === Number(year) && parsed.getMonth() === Number(month) - 1 && parsed.getDate() === Number(day)) {
        return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
      }
      return "";
    }

    const parsed = new Date(text);
    if (!isNaN(parsed.getTime())) {
      const yyyy = parsed.getFullYear();
      const mm = String(parsed.getMonth() + 1).padStart(2, "0");
      const dd = String(parsed.getDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }

    return text;
  };

  const poOptions = [
    { value: "Verbal", label: "Verbal" },
    { value: "Ref No.", label: "Ref No." },
  ];

  const itemSourceOptions = (["FG", "PHP", "PLATE"] as OrderItemSource[]).map((source) => ({
    value: source,
    label: getOrderItemSourceLabel(source),
  }));

  const isCompanyActive = (company: Company) => company.active !== "No";

  const firmOptions = useMemo(() => {
    return firms
      .filter((firm) => firm.id && firm.firmName)
      .slice()
      .sort((a, b) => (a.firmName || "").localeCompare(b.firmName || ""))
      .map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm) }));
  }, [firms]);

  const getFirmName = (id: string) => firms.find((firm) => firm.id === id)?.firmName || "";

  // LNKI takes orders only for customers whose Allowed Firm is LNKI (owner's rule, 3-Dec-2026).
  const isLnkiSelected = useMemo(() => {
    const firm: any = firms.find((entry) => entry.id === firmId);
    const short = String(firm?.shortName || firm?.code || "").trim().toUpperCase();
    return short === "LNKI" || String(firm?.firmName || "").toLowerCase().replace(/[^a-z0-9]+/g, "") === "laxminarayankraftindustries";
  }, [firms, firmId]);

  const companyOptions = useMemo(() => {
    return companies
      .filter((company) => isCompanyActive(company) || (editingId && company.id === companyId))
      // A customer locked to one firm is offered only for that firm; LNKI shows only its own customers.
      .filter((company) => (isLnkiSelected ? company.orderFirmId === firmId : !company.orderFirmId || !firmId || company.orderFirmId === firmId) || (editingId && company.id === companyId))
      .slice()
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
      .map((company) => ({
        value: company.id,
        label: `${company.name}${isCompanyActive(company) ? "" : " (Inactive)"}`,
      }));
  }, [companies, companyId, editingId, firmId, isLnkiSelected]);

  const normalizeCompanyName = (value: string | null | undefined) =>
    String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  const normalizeText = (value: string | null | undefined) =>
    String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

  const resolveItemCompanyId = (item: OrderCatalogItem | undefined) => {
    if (!item) return "";
    const companyName = normalizeCompanyName(item.companyName);
    if (!companyName) return "";
    return companies.find((company) => normalizeCompanyName(company.name) === companyName && isCompanyActive(company))?.id || "";
  };

  const itemOptions = useMemo(() => {
    const selectedCompanyName = normalizeCompanyName(companies.find((company) => company.id === companyId)?.name);
    return currentSourceItems
      // Only active NPD items are offered (owner, 12-Dec-2026); an order being edited keeps its own item.
      .filter((item) => itemSource !== "FG" || String(item.raw?.syncStatus || "active").trim().toLowerCase() !== "removed" || item.id === itemId)
      .filter((item) => {
        if (isUniversal || !companyId) return true;
        const itemCompanyName = normalizeCompanyName(item.companyName);
        if (!itemCompanyName) return true;
        return itemCompanyName === selectedCompanyName;
      })
      .slice()
      .sort((a, b) => getOrderItemDisplayName(a).localeCompare(getOrderItemDisplayName(b)))
      .map((item) => {
        const itemDisplayName = getOrderItemDisplayName(item);
        const itemErp = String(item.erp || "").trim();
        const label = itemErp ? `${itemDisplayName} (${itemErp})` : itemDisplayName;
        return {
          value: item.id,
          label,
          searchText: [itemDisplayName, itemErp, label].filter(Boolean).join(" "),
        };
      });
  }, [companyId, companies, currentSourceItems, isUniversal, itemSource, itemId]);

  const userOptions = users
    .slice()
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
    .map((user) => ({ value: user.id, label: user.name }));

  const downloadTemplate = () => {
    const headers = ["Order Id", "Order Date", "Company Name", "PO Number", "ERP Code", "Item", "Qty", "Rate", "Scheduled Date"];
    const ws = XLSX.utils.aoa_to_sheet([headers, ["6040", "2026-10-31", "NAMHAH MARKETING", "26-27/1", "94960072", "", 200, 32.5, "2026-11-01"]]);
    ws["!cols"] = [{ wch: 14 }, { wch: 16 }, { wch: 32 }, { wch: 20 }, { wch: 16 }, { wch: 40 }, { wch: 12 }, { wch: 12 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Orders");
    XLSX.writeFile(wb, "Orders_Schedules_Bulk_Upload_Template.csv", { bookType: "csv" });
  };

  const handleBulkUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setBulkUploadFirmId("");
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const bstr = event.target?.result;
        const wb = XLSX.read(bstr, { type: "binary", cellDates: true });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { raw: true });

        // The CSV order/schedule format uses the currently selected firm and is
        // handled atomically by the server. Keep the legacy XLSX format below
        // for compatibility with existing users.
        if (file.name.toLowerCase().endsWith(".csv")) {
          if (!bulkUploadFirmId) {
            alert("Select a firm before uploading the CSV.");
            return;
          }
          const seen = new Set<string>();
          const errors: string[] = [];
          const csvItemMap = new Map<string, OrderCatalogItem>();
          fgItems.forEach((item) => {
            [item.name, item.erp].map((value) => normalizeText(value)).filter(Boolean).forEach((key) => {
              if (!csvItemMap.has(key)) csvItemMap.set(key, item);
            });
          });
          const rows = data.map((row, index) => {
            const rowNumber = index + 2;
            const orderNo = String(row["Order Id"] ?? "").trim();
            const orderDateValue = normalizeOrderDate(row["Order Date"]);
            const scheduledDateValue = normalizeOrderDate(row["Scheduled Date"]);
            const qtyValue = Number(row["Qty"] ?? 0);
            const rateValue = Number(row["Rate"] ?? 0);
            const erpValue = String(row["ERP Code"] ?? "").trim();
            const itemValue = String(row["Item"] ?? "").trim();
            const companyValue = String(row["Company Name"] ?? "").trim();
            const key = orderNo.toLowerCase();
            if (!orderNo) errors.push(`Row ${rowNumber}: Order Id is required.`);
            else if (seen.has(key)) errors.push(`Row ${rowNumber}: Order Id ${orderNo} appears more than once in this CSV.`);
            else seen.add(key);
            if (!orderDateValue) errors.push(`Row ${rowNumber}: Order Date is required.`);
            if (!scheduledDateValue) errors.push(`Row ${rowNumber}: Scheduled Date is required.`);
            if (!companyValue) errors.push(`Row ${rowNumber}: Company Name is required.`);
            if (!Number.isFinite(qtyValue) || qtyValue <= 0) errors.push(`Row ${rowNumber}: Qty must be greater than 0.`);
            if (!Number.isFinite(rateValue) || rateValue < 0) errors.push(`Row ${rowNumber}: Rate must be a valid non-negative number.`);
            const matchedItem = csvItemMap.get(normalizeText(erpValue || itemValue));
            if (!matchedItem) errors.push(`Row ${rowNumber}: ERP Code or Item was not found (${erpValue || itemValue}).`);
            const matchedCompany = companies.find((company) => normalizeCompanyName(company.name) === normalizeCompanyName(companyValue));
            if (!matchedCompany) errors.push(`Row ${rowNumber}: Company not found (${companyValue}).`);
            return {
              rowNumber, orderNo, orderDate: orderDateValue, companyId: matchedCompany?.id || "",
              poNumber: String(row["PO Number"] ?? "").trim(), erpCode: matchedItem?.erp || erpValue,
              itemId: matchedItem?.id || "", itemSource: matchedItem?.source || "FG", npdId: matchedItem?.source === "FG" ? matchedItem.id : "",
              qty: qtyValue, rate: rateValue, scheduledDate: scheduledDateValue,
            };
          });
          if (errors.length) {
            alert(`CSV upload blocked.\n\n${errors.join("\n")}`);
            return;
          }
          setIsSubmitting(true);
          try {
            const token = window.localStorage.getItem("authToken") || "";
            const response = await fetch("/api/orders/bulk-upload", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
              body: JSON.stringify({ firmId: bulkUploadFirmId, rows }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || "Bulk order upload failed.");
            window.dispatchEvent(new CustomEvent("sync-data-orders"));
            alert(`Successfully uploaded ${rows.length} orders and schedules.`);
          } finally {
            setIsSubmitting(false);
            setBulkUploadFirmId("");
            if (fileInputRef.current) fileInputRef.current.value = "";
          }
          return;
        }
        const orderRows = data
          .map((row, index) => ({ row, rowNumber: index + 2 }))
          .filter(({ row }) => Object.entries(row).some(([key, value]) =>
            key !== "Firm Name" && key !== "Firm" && String(value ?? "").trim() !== ""));

        if (orderRows.length === 0) {
          alert("No completed order rows found. Fill in the order details beside a firm name.");
          return;
        }

        setIsSubmitting(true);

        const bulkSource: OrderItemSource = "FG";
        const bulkItems = fgItems;
        const itemMap = new Map<string, OrderCatalogItem>();
        bulkItems.forEach((item) => {
          const keys = [item.name, item.erp]
            .map((value) => normalizeText(value))
            .filter(Boolean);
          keys.forEach((key) => {
            if (key && !itemMap.has(key)) itemMap.set(key, item);
          });
        });

        const firmMap = new Map<string, Firm>();
        firms.forEach((firm) => {
          const firmNameKey = normalizeText(firm.firmName);
          if (firmNameKey && !firmMap.has(firmNameKey)) firmMap.set(firmNameKey, firm);
        });

        const userMap = new Map<string, User>();
        users.forEach((user) => {
          const nameKey = normalizeText(user.name);
          const userIdKey = normalizeText(user.userId);
          if (nameKey && !userMap.has(nameKey)) userMap.set(nameKey, user);
          if (userIdKey && !userMap.has(userIdKey)) userMap.set(userIdKey, user);
        });

        const validationErrors: string[] = [];
        const missingItems: string[] = [];
        const selectedUser = users.find((user) => user.id === orderBy);
        const selectedFirm = firms.find((firm) => firm.id === firmId);
        const audit = { updatedBy: "System User", updateTimestamp: new Date().toISOString() } as const;
        const filePoKeys = new Map<string, number>();

        const newOrders: Order[] = orderRows.map(({ row, rowNumber }) => {
          const firmNameValue = String(row["Firm Name"] || row["Firm"] || selectedFirm?.firmName || "").trim();
          const orderDateValue = normalizeOrderDate(row["Order Date"]);
          const poTypeValue = String(row["PO Type"] || (row["PO Number"] ? "Ref No." : "Verbal")).trim();
          const poNumberValue = String(row["PO Number"] || "").trim();
          const itemNameValue = String(row["Item"] || row["Item Name"] || "").trim();
          const erpValue = String(row["ERP Code"] || "").trim();
          const companyNameValue = String(row["Company Name"] || "").trim();
          const qtyValue = String(row["Qty"] ?? "").trim();
          const rateValue = String(row["Rate"] ?? "").trim();
          const orderByValue = String(row["Order By"] || selectedUser?.name || "").trim();
          const remarksValue = String(row["Remarks"] || "").trim();

          const rowIssues: string[] = [];

          if (!firmNameValue) rowIssues.push("Firm Name is required");
          const matchedFirm = firmMap.get(normalizeText(firmNameValue));
          if (firmNameValue && !matchedFirm) rowIssues.push(`Firm not found: ${firmNameValue}`);

          if (!orderDateValue) rowIssues.push("Order Date is required");

          const normalizedPoType = poTypeValue.toLowerCase();
          const poType =
            normalizedPoType === "verbal"
              ? "Verbal"
              : normalizedPoType === "ref no." || normalizedPoType === "ref no"
                ? "Ref No."
                : "";
          if (!poType) rowIssues.push("PO Type must be Verbal or Ref No.");
          if (poType === "Ref No." && !poNumberValue) rowIssues.push("PO Number is required for Ref No.");

          if (!erpValue && !itemNameValue) rowIssues.push("ERP Code or Item is required");
          const matchedItem = itemMap.get(normalizeText(erpValue || itemNameValue));
          if ((erpValue || itemNameValue) && !matchedItem) {
            rowIssues.push(erpValue ? `ERP Code not found: ${erpValue}` : `Item not found: ${itemNameValue}`);
            missingItems.push(`Row ${rowNumber}: ${erpValue || itemNameValue}`);
          }

          const companyId = resolveItemCompanyId(matchedItem);
          if (companyNameValue) {
            const matchedCompany = companies.find((company) => normalizeCompanyName(company.name) === normalizeCompanyName(companyNameValue));
            if (!matchedCompany) rowIssues.push(`Company not found: ${companyNameValue}`);
            else if (matchedItem && companyId !== matchedCompany.id) rowIssues.push(`ERP ${erpValue || itemNameValue} does not belong to ${companyNameValue}`);
          } else {
            rowIssues.push("Company Name is required");
          }

          if (!qtyValue) {
            rowIssues.push("Qty is required");
          } else if (!/^[0-9]+$/.test(qtyValue)) {
            rowIssues.push("Qty must be a whole number");
          }

          const rateNumber = Number(rateValue);
          if (!rateValue) {
            rowIssues.push("Rate is required");
          } else if (!Number.isFinite(rateNumber) || rateNumber <= 0) {
            rowIssues.push("Rate must be greater than 0");
          }

          if (!orderByValue) {
            rowIssues.push("Order By is required");
          }
          const matchedUser = userMap.get(normalizeText(orderByValue));
          if (orderByValue && !matchedUser) {
            rowIssues.push(`Order By user not found: ${orderByValue}`);
          }

          if (rowIssues.length > 0) {
            validationErrors.push(`Row ${rowNumber}: ${rowIssues.join(", ")}`);
          }

          const resolvedPoNumber = poType === "Verbal" ? verbalPoNumber(orderDateValue, matchedItem?.erp || "") : poNumberValue;
          if (resolvedPoNumber) {
            const owner = activePoOwner(resolvedPoNumber, companyId, matchedItem?.id || "");
            const key = `${poKey(resolvedPoNumber)}|${companyId}|${matchedItem?.id || ""}`;
            if (owner) validationErrors.push(`Row ${rowNumber}: PO Number ${resolvedPoNumber} with this item is already on ${poOwnerText(owner)}`);
            else if (filePoKeys.has(key)) validationErrors.push(`Row ${rowNumber}: same PO Number, company and item as row ${filePoKeys.get(key)} in this file`);
            else filePoKeys.set(key, rowNumber);
          }

          return {
            id: crypto.randomUUID(),
            firmId: matchedFirm?.id || "",
            firmName: matchedFirm?.firmName || firmNameValue,
            orderDate: orderDateValue,
            companyId,
            poNumber: poType === "Ref No." ? poNumberValue : resolvedPoNumber,
            erpCode: matchedItem?.erp || "",
            itemId: matchedItem?.id || "",
            itemSource: bulkSource,
            npdId: matchedItem?.source === "FG" ? matchedItem.id : undefined,
            qty: /^[0-9]+$/.test(qtyValue) ? parseInt(qtyValue, 10) : 0,
            rate: Number.isFinite(rateNumber) ? rateNumber : 0,
            orderAmount: /^[0-9]+$/.test(qtyValue) && Number.isFinite(rateNumber) ? parseInt(qtyValue, 10) * rateNumber : 0,
            orderBy: matchedUser?.id || "",
            poType: (poType || "Verbal") as "Verbal" | "Ref No.",
            remarks: remarksValue,
            status: "Pending PH",
            ...audit,
          };
        });

        if (validationErrors.length > 0) {
          const uniqueMissingItems = Array.from(new Set(missingItems));
          const missingSection = uniqueMissingItems.length
            ? `\n\nMissing Items:\n${uniqueMissingItems.join("\n")}`
            : "";
          alert(`Bulk upload blocked.\n\n${validationErrors.join("\n")}${missingSection}`);
          return;
        }

        const token = window.localStorage.getItem("authToken") || "";
        const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

        for (let index = 0; index < newOrders.length; index += 1) {
          const order = newOrders[index];
          const response = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders },
            body: JSON.stringify(order),
          });

          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            const message = errData.error || `Failed to save row ${orderRows[index].rowNumber}.`;
            throw new Error(message);
          }
        }

        window.dispatchEvent(new CustomEvent("sync-data-orders"));
        alert(`Successfully uploaded ${newOrders.length} orders to DB.`);
      } catch (error) {
        console.error("Bulk order upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to parse or upload the Excel file.");
      } finally {
        setIsSubmitting(false);
        setBulkUploadFirmId("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleDelete = (id: string) => {
    if (deletingId !== id) {
      setDeletingId(id);
      setTimeout(() => setDeletingId(null), 3000);
      return;
    }
    setOrders(orders.filter((order) => order.id !== id));
    setDeletingId(null);
  };

  const loadOrderIntoForm = (order: Order) => {
    const normalizedOrder = normalizeOrderRecord(order);
    setIsUniversal(false);
    setEditingId(order.id);
    setFirmId(order.firmId || "");
    setOrderDate(order.orderDate || "");
    setCompanyId(order.companyId || "");
    setPoType(order.poType || "Verbal");
    setPoNumber(order.poNumber || "");
    setPoDate(String(order.poDate || "").slice(0, 10));
    setScheduleRows([]);
    setItemSource(normalizedOrder.itemSource);
    setItemId(order.itemId || "");
    setErpCode((order.erpCode || "").toString());
    setOtherMode(!String(order.itemId || "").trim() && Boolean(String(order.itemDescription || "").trim()));
    setItemDescription(String(order.itemDescription || ""));
    setQty(order.qty?.toString() || "");
    setRate(order.rate?.toString() || "");
    setOrderBy(order.orderBy || "");
    setRemarks(order.remarks || "");
    setIsFormOpen(true);
  };

  const handleEdit = (order: Order) => {
    loadOrderIntoForm(order);
  };

  const resetForm = () => {
    setIsUniversal(false);
    setEditingId(null);
    setFirmId("");
    setOrderDate(new Date().toISOString().slice(0, 10));
    setCompanyId("");
    setPoType("Verbal");
    setPoNumber("");
    setPoDate("");
    setScheduleRows([]);
    setItemSource("FG");
    setItemId("");
    setErpCode("");
    setOtherMode(false);
    setItemDescription("");
    setQty("");
    setRate("");
    setOrderBy(currentUser?.id ? String(currentUser.id) : "");
    setRemarks("");
  };

  // Verbal: the PO Number is always VERBAL-DD/MM/YY-ERP (or -OTHER), rebuilt when they change.
  useEffect(() => {
    if (poType === "Verbal") setPoNumber(verbalPoNumber(orderDate, otherMode ? "OTHER" : erpCode));
  }, [poType, orderDate, erpCode, otherMode]);
  // Ref No.: the typed PO Number stays when Item / Date / OTHER change (owner, 7-Dec-2026). It is
  // set only when the PO Type switches to Ref No. (blank, or the saved one when editing).
  const previousPoTypeRef = useRef(poType);
  useEffect(() => {
    const previous = previousPoTypeRef.current;
    previousPoTypeRef.current = poType;
    if (poType !== "Ref No." || previous === "Ref No.") return;
    const editingOrder = editingId ? orders.find((order) => order.id === editingId) : undefined;
    setPoNumber(editingOrder?.poType === "Ref No." ? editingOrder.poNumber || "" : "");
  }, [poType, editingId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!firmId) {
      alert("Firm is mandatory.");
      return;
    }
    if (orderDate && orderDate.slice(0, 10) > todayIso()) {
      alert("Order Date cannot be a future date.");
      return;
    }
    if (!companyId || !qty) return;
    if (otherMode ? !itemDescription.trim() : !itemId) {
      alert(otherMode ? "Type the Item Description for OTHER." : "Select the Item.");
      return;
    }
    const lockedFirmId = String(companies.find((company) => company.id === companyId)?.orderFirmId || "");
    const editingOrder = editingId ? orders.find((order) => order.id === editingId) : undefined;
    const unchangedOrder = editingOrder && editingOrder.firmId === firmId && editingOrder.companyId === companyId;
    if (lockedFirmId && lockedFirmId !== firmId && !unchangedOrder) {
      alert(`Orders for this customer can be taken only by ${getFirmName(lockedFirmId) || "its assigned firm"}.`);
      return;
    }
    if (isLnkiSelected && lockedFirmId !== firmId && !unchangedOrder) {
      alert("LNKI takes orders only for customers with Allowed Firm = LNKI in Companies Master.");
      return;
    }
    if (!orderBy) {
      alert("Order By is mandatory.");
      return;
    }
    if (poType === "Ref No." && !poNumber.trim()) {
      alert("PO Number is required for Ref No.");
      return;
    }
    const finalPoNumber = poType === "Verbal" ? verbalPoNumber(orderDate, otherMode ? "OTHER" : erpCode) : poNumber.trim();
    if (!finalPoNumber) {
      alert("Select the Order Date and Item first: the Verbal PO Number is made from them.");
      return;
    }
    const poOwner = activePoOwner(finalPoNumber, companyId, itemId, editingId);
    if (poOwner) {
      alert(`PO Number ${finalPoNumber} with this item is already on ${poOwnerText(poOwner)} for this company.${poType === "Verbal" ? " A Verbal order for this item on this date already exists." : ""}`);
      return;
    }

    if (!/^[0-9]+$/.test(qty)) {
      alert("Qty must be a whole number (no decimals) or enter integer value.");
      return;
    }

    const rateNumber = Number(rate);
    if (!Number.isFinite(rateNumber) || rateNumber <= 0) {
      alert("Rate must be greater than 0.");
      return;
    }

    // Delivery schedule rows: date not before the Order Date, qty > 0, total within the order qty.
    const filledScheduleRows = scheduleRows.filter((row) => row.scheduledDate || row.qty);
    if (filledScheduleRows.some((row) => !row.scheduledDate || !(Number(row.qty) > 0))) {
      alert("Each Delivery Schedule row needs a date and a qty greater than 0 (or remove the row).");
      return;
    }
    if (filledScheduleRows.some((row) => row.scheduledDate < orderDate)) {
      alert("A Delivery Schedule date cannot be before the Order Date.");
      return;
    }
    const alreadyScheduled = editingId ? schedules.filter((row) => row.orderId === editingId).reduce((sum, row) => sum + Number(row.qty || 0), 0) : 0;
    const newScheduleTotal = filledScheduleRows.reduce((sum, row) => sum + Number(row.qty || 0), 0);
    if (alreadyScheduled + newScheduleTotal > parseInt(qty, 10)) {
      alert(`Scheduled qty (${(alreadyScheduled + newScheduleTotal).toLocaleString("en-IN")}) cannot be more than the Order Qty (${parseInt(qty, 10).toLocaleString("en-IN")}).`);
      return;
    }

    setIsSubmitting(true);
    setTimeout(() => {
      const audit = { updatedBy: "System User", updateTimestamp: new Date().toISOString() } as const;
      const payload: Order = {
        id: editingId || crypto.randomUUID(),
        ...(editingId ? { orderNo: orders.find((order) => order.id === editingId)?.orderNo } : {}),
        firmId,
        firmName: getFirmName(firmId),
        orderDate,
        companyId,
        poNumber: finalPoNumber,
        poDate: poDate || undefined,
        erpCode: otherMode ? "" : erpCode,
        itemId: otherMode ? "" : itemId,
        itemSource: otherMode ? "FG" : itemSource,
        npdId: !otherMode && itemSource === "FG" ? itemId : undefined,
        itemDescription: otherMode ? itemDescription.trim() : (editingId ? orders.find((order) => order.id === editingId)?.itemDescription : undefined),
        qty: parseInt(qty, 10),
        rate: rateNumber,
        orderAmount,
        orderBy,
        poType,
        remarks,
        status: editingId ? orders.find((order) => order.id === editingId)?.status || "Pending PH" : "Pending PH",
        // New order: the server sends the New Order WhatsApp once (WhatsApp Master → Order Form).
        ...(editingId ? {} : { whatsappSendStatus: "Pending" }),
        ...audit,
      } as Order;

      if (editingId) {
        setOrders(orders.map((order) => (order.id === editingId ? { ...order, ...payload } : order)));
      } else {
        setOrders([...orders, payload]);
      }
      if (filledScheduleRows.length) {
        const firmNameForSchedule = getFirmName(firmId);
        setSchedules((prev) => [...prev, ...filledScheduleRows.map((row) => ({
          id: crypto.randomUUID(), orderId: payload.id, firmId, firmName: firmNameForSchedule, scheduledDate: row.scheduledDate,
          qty: Number(row.qty), producedQty: 0, canceledQty: 0, updatedBy: "System User", updateTimestamp: new Date().toISOString(),
        } as any))]);
      }

      const wasEditing = Boolean(editingId);
      const savedCompany = companies.find((company) => company.id === companyId)?.name || "";
      const savedItem = otherMode ? itemDescription.trim() : (itemOptions.find((option) => option.value === itemId)?.label || erpCode);
      resetForm();
      setIsSubmitting(false);
      if (wasEditing && canOpenOrdersMaster) {
        setIsFormOpen(false);
        navigate("/orders/master");
        return;
      }
      setIsFormOpen(true);
      setSavedMessage(`Order ${wasEditing ? "updated" : "saved"}: ${savedCompany}${savedItem ? ` – ${savedItem}` : ""}, Qty ${Number(payload.qty || 0).toLocaleString("en-IN")}${filledScheduleRows.length ? ` · Delivery Schedule saved (${filledScheduleRows.length} row${filledScheduleRows.length > 1 ? "s" : ""})` : ""}.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }, 500);
  };

  const handleItemChange = (id: string) => {
    if (id === itemId) return;
    if (!id) {
      setItemId("");
      setErpCode("");
      setRate("");
      return;
    }
    setItemId(id);
    const item = currentSourceItems.find((entry) => entry.id === id);
    const linkedCompanyId = resolveItemCompanyId(item);
    if (!isUniversal && !companyId && linkedCompanyId) {
      setCompanyId(linkedCompanyId);
    }
    setErpCode(item?.erp || "");
    if (typeof item?.rate !== "undefined") {
      setRate(String(item.rate ?? ""));
    }
  };

  const handleItemSourceChange = (value: string) => {
    const nextSource = normalizeOrderItemSource(value);
    if (nextSource === itemSource) return;
    setItemSource(nextSource);
    setItemId("");
    setErpCode("");
    setRate("");
  };

  const handleCompanyChange = (id: string) => {
    setCompanyId(id);
    if (!id) {
      if (!isUniversal) {
        setItemId("");
        setErpCode("");
        setRate("");
      }
      return;
    }
    if (isUniversal || !itemId) return;
    const selectedItem = currentSourceItems.find((item) => item.id === itemId);
    const resolvedCompanyId = resolveItemCompanyId(selectedItem);
    if (resolvedCompanyId && resolvedCompanyId !== id) {
      setItemId("");
      setErpCode("");
      setRate("");
    }
  };

  useEffect(() => {
    if (isUniversal || !companyId || !itemId) return;
    const selectedItem = currentSourceItems.find((item) => item.id === itemId);
    const resolvedCompanyId = resolveItemCompanyId(selectedItem);
    if (resolvedCompanyId && resolvedCompanyId !== companyId) {
      setItemId("");
      setErpCode("");
      setRate("");
    }
  }, [companyId, currentSourceItems, isUniversal, itemId]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const editId = params.get("edit");
    if (!editId) return;
    const order = orders.find((entry) => entry.id === editId);
    if (order) loadOrderIntoForm(order);
  }, [location.search, orders]);

  // Delivery Schedule totals (saved schedules of this order + new rows) vs Order Qty.
  const existingSchedules = editingId ? schedules.filter((row) => row.orderId === editingId) : [];
  const scheduleOrderQty = parseInt(qty || "0", 10) || 0;
  const scheduleTotal = existingSchedules.reduce((sum, row) => sum + Number(row.qty || 0), 0)
    + scheduleRows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  const scheduleBalance = scheduleOrderQty - scheduleTotal;
  const scheduleOver = Math.max(0, -scheduleBalance);

  useEffect(() => {
    if (otherMode || !itemId) { setLastBilling(null); return; }
    let active = true;
    setLastBilling(null);
    const token = localStorage.getItem("authToken") || "";
    fetch(`/api/orders/last-billing?itemId=${encodeURIComponent(itemId)}&companyId=${encodeURIComponent(companyId)}&firmId=${encodeURIComponent(firmId)}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (active && body) setLastBilling(body); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [itemId, companyId, firmId, otherMode]);

  // Save / Cancel, shown at the top and the bottom of the form.
  const formActions = (
    <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
      <button type="button" onClick={() => { const wasEditing = Boolean(editingId); resetForm(); setSavedMessage(""); if (wasEditing && canOpenOrdersMaster) { setIsFormOpen(false); navigate("/orders/master"); } else { setIsFormOpen(true); } }} className="bg-white text-black border border-slate-300 px-6 py-3 sm:py-2.5 rounded-md font-semibold">Cancel</button>
      <button type="submit" disabled={isSubmitting || scheduleOver > 0} title={scheduleOver > 0 ? "Delivery Schedule total is more than the Order Qty" : undefined} className="bg-emerald-600 text-white px-6 py-3 sm:py-2.5 rounded-md font-semibold shadow disabled:opacity-50">{isSubmitting ? <Spinner /> : "Save"}</button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        {canOpenPage("/orders/new-entry") && (
          <button type="button" onClick={() => navigate("/orders/new-entry")} className="mb-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">← New Entry</button>
        )}
        <h2 className="text-center text-xl font-bold text-black uppercase tracking-tight">Order Form</h2>
        <div className="hidden">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleBulkUpload}
            accept=".csv, .xlsx, .xls"
            className="hidden"
          />
          {isBulkFirmDialogOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="w-full max-w-md rounded-lg border-2 border-black bg-white p-6 shadow-2xl">
                <h3 className="mb-2 text-lg font-bold uppercase">Select Firm for Bulk Upload</h3>
                <Select
                  value={bulkUploadFirmId}
                  onChange={setBulkUploadFirmId}
                  options={firmOptions}
                  placeholder="Select Firm..."
                />
                <div className="mt-6 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setBulkUploadFirmId("");
                      setIsBulkFirmDialogOpen(false);
                    }}
                    className="rounded border-2 border-slate-400 px-4 py-2 font-bold text-slate-700 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!bulkUploadFirmId}
                    onClick={() => {
                      setIsBulkFirmDialogOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="rounded bg-indigo-600 px-4 py-2 font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Continue to Upload
                  </button>
                </div>
              </div>
            </div>
          )}
          {!isFormOpen && (
            <button onClick={() => setIsFormOpen(true)} className="flex items-center gap-2 bg-indigo-600 text-white px-4 py-2 rounded font-bold hover:bg-indigo-700 transition shadow">
              <Plus size={18} /> New Order
            </button>
          )}
        </div>
      </div>

      {isFormOpen && (
        <form onSubmit={handleSubmit} className="bg-white p-3 sm:p-6 rounded shadow-lg border border-slate-200 space-y-6 max-w-4xl mx-auto">
          {savedMessage ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-3 text-sm font-bold text-emerald-900">
              <span>{savedMessage}</span>
              {canOpenOrdersMaster ? <button type="button" onClick={() => navigate("/orders/master")} className="rounded border border-emerald-700 bg-white px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-50">Go to Orders Master</button> : null}
            </div>
          ) : null}
          {formActions}
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Firm <span className="text-red-500">*</span></label>
              <div className="w-full">
                <Select
                  value={firmId}
                  onChange={setFirmId}
                  options={firmOptions}
                  placeholder="Select Firm..."
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Order Date</label>
              <input type="date" value={orderDate} max={todayIso()} onChange={(e) => setOrderDate(e.target.value)} className="w-full border border-slate-300 rounded-md p-3 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-400" />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Company Name</label>
              <div className="app-select-wrap w-full">
                <Select
                  value={companyId}
                  onChange={handleCompanyChange}
                  options={companyOptions}
                  placeholder="Select Company..."
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">PO Type</label>
              <div className="w-full">
                <Select value={poType} onChange={(value: any) => setPoType(value)} options={poOptions} />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">PO Number</label>
              <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} aria-invalid={Boolean(livePoOwner)} className={`w-full border rounded-md p-3 ${livePoOwner ? "border-2 border-red-600 bg-red-50 text-red-800" : poType === "Verbal" ? "bg-slate-100 border-slate-200 text-slate-600" : "border-slate-300 text-slate-900"}`} disabled={poType === "Verbal"} />
              {livePoOwner ? <p role="alert" className="mt-1 text-sm font-bold text-red-600">⚠ PO {poNumber.trim()} with this item is already on {poOwnerText(livePoOwner)} for this company.</p> : null}
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">PO Date</label>
              <input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} className="w-full border border-slate-300 rounded-md p-3 text-slate-900" />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">Item Source</label>
              {/* ALL shows every item (not only the company's); FG / PHP / PLATE pick the item source. */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsUniversal((current) => !current)}
                  className={`rounded-md border-2 px-3 py-2 text-sm font-bold ${isUniversal ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black"}`}
                >
                  ALL
                </button>
                {itemSourceOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleItemSourceChange(option.value)}
                    className={`rounded-md border-2 px-3 py-2 text-sm font-bold ${itemSource === option.value ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black"}`}
                  >
                    {option.value}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setOtherMode((current) => {
                      const next = !current;
                      if (next) { setItemId(""); setErpCode(""); }
                      return next;
                    });
                  }}
                  className={`rounded-md border-2 px-3 py-2 text-sm font-bold ${otherMode ? "border-amber-600 bg-amber-500 text-white" : "border-black bg-white text-black"}`}
                >
                  OTHER
                </button>
              </div>
            </div>

            {otherMode ? (
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Item Description <span className="text-red-500">*</span></label>
                <textarea value={itemDescription} onChange={(e) => setItemDescription(e.target.value)} maxLength={500} rows={2} placeholder="Type the item name / details" className="w-full border border-amber-400 rounded-md p-3 bg-amber-50" />
                <p className="mt-1 text-xs font-semibold text-amber-700">The ERP is selected later in Pending PO &amp; ERP Selection. Production planning waits until then.</p>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Item Name (ERP)</label>
                  <div className="app-select-wrap w-full">
                    <Select value={itemId} onChange={handleItemChange} options={itemOptions} placeholder="Select Item Name / ERP..." />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">ERP Code</label>
                  <input value={erpCode} onChange={(e) => setErpCode(e.target.value)} className="w-full border border-slate-300 rounded-md p-3 bg-slate-50 text-slate-700" readOnly />
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Qty</label>
              <input value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))} className="w-full border border-slate-300 rounded-md p-3" />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Rate</label>
              <input
                value={rate}
                onChange={(e) => {
                  const raw = e.target.value;
                  const cleaned = raw.replace(/[^0-9.]/g, "");
                  const parts = cleaned.split(".");
                  const normalized = parts.length <= 2 ? cleaned : `${parts[0]}.${parts.slice(1).join("")}`;
                  setRate(normalized);
                }}
                type="number"
                min={0.01}
                step={0.01}
                className="w-full border border-slate-300 rounded-md p-3"
              />
              {!otherMode && itemId ? (
                lastBilling === null ? null : lastBilling.found ? (
                  <div className={`mt-1 rounded px-2 py-1 text-xs font-semibold ${rate && Math.abs(Number(rate) - Number(lastBilling.rate)) >= 0.0001 ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>
                    Last Billing Rate: ₹{Number(lastBilling.rate).toFixed(2)}
                    {lastBilling.date ? ` · ${lastBilling.date.split("-").reverse().join("-")}` : ""}
                    {lastBilling.invoiceNo ? ` · Invoice ${lastBilling.invoiceNo}` : ""}
                    {lastBilling.otherFirm && lastBilling.firm ? ` · billed by ${lastBilling.firm}` : ""}
                    {lastBilling.party ? ` · to ${lastBilling.party} (choose Company for its own rate)` : ""}
                    {rate && Math.abs(Number(rate) - Number(lastBilling.rate)) >= 0.0001 ? " — Rate differs from last billing; the order will go to Pending Salesman Approval." : ""}
                  </div>
                ) : (
                  <div className="mt-1 rounded bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">No billing yet for this item.</div>
                )
              ) : null}
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Order Amount</label>
              <input value={orderAmount.toFixed(2)} className="w-full border border-slate-300 rounded-md p-3 bg-slate-50 text-slate-700" readOnly />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Order By <span className="text-red-500">*</span></label>
              <div className="w-full">
                <input
                  value={users.find((entry) => entry.id === orderBy)?.name || (orderBy && orderBy === String(currentUser?.id || "") ? currentUser?.name || "" : "") || (orderBy ? "—" : "")}
                  readOnly
                  className="w-full border border-slate-300 rounded-md p-3 bg-slate-50 text-slate-700"
                  title="Filled with the logged-in user"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Remarks</label>
              <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full border border-slate-300 rounded-md p-3" />
            </div>

            {/* Delivery Schedule (optional): each row becomes a schedule when the order is saved.
                Total (saved + new rows) cannot be more than the Order Qty. Phones: cards; wider: table. */}
            <div className="rounded-md border border-slate-300 p-3">
              <div className="mb-2 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <span className="text-sm font-semibold text-slate-700">Delivery Schedule</span>
                <button
                  type="button"
                  disabled={scheduleBalance <= 0}
                  title={scheduleBalance <= 0 ? (scheduleOrderQty > 0 ? "Nothing left to schedule" : "Enter the Qty first") : undefined}
                  onClick={() => setScheduleRows((rows) => [...rows, { key: crypto.randomUUID(), scheduledDate: "", qty: "" }])}
                  className="inline-flex w-full items-center justify-center gap-1 rounded border border-slate-400 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 lg:w-auto lg:py-1.5"
                ><Plus size={14} /> Add Schedule Row</button>
              </div>
              {/* Phones: one card per row */}
              <div className="space-y-2 lg:hidden">
                {existingSchedules.map((row, index) => (
                  <div key={row.id} className="rounded border border-slate-200 bg-slate-50 p-2 text-sm text-slate-600">
                    <div className="flex items-center justify-between font-semibold"><span>#{index + 1} · {(row as any).scheduleNo || "saved"}</span><span>{Number(row.qty || 0).toLocaleString("en-IN")}</span></div>
                    <div className="text-xs">{formatDate(row.scheduledDate)} · saved (change in Pending Scheduling)</div>
                  </div>
                ))}
                {scheduleRows.map((row, index) => (
                  <div key={row.key} className={`rounded border p-2 ${scheduleOver > 0 ? "border-red-500 bg-red-50" : "border-slate-300"}`}>
                    <div className="mb-1 flex items-center justify-between text-sm font-semibold text-slate-700">
                      <span>#{existingSchedules.length + index + 1}</span>
                      <button type="button" title="Remove row" aria-label="Remove row" onClick={() => setScheduleRows((rows) => rows.filter((entry) => entry.key !== row.key))} className="rounded p-1.5 text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="min-w-0 text-xs font-semibold text-slate-600">Schedule Date
                        <input type="date" min={orderDate} value={row.scheduledDate} onChange={(e) => setScheduleRows((rows) => rows.map((entry) => entry.key === row.key ? { ...entry, scheduledDate: e.target.value } : entry))} className="mt-0.5 w-full min-w-0 rounded border border-slate-300 p-2 text-sm" />
                      </label>
                      <label className="min-w-0 text-xs font-semibold text-slate-600">Qty
                        <input type="number" inputMode="numeric" min={1} value={row.qty} onChange={(e) => setScheduleRows((rows) => rows.map((entry) => entry.key === row.key ? { ...entry, qty: e.target.value } : entry))} className={`mt-0.5 w-full min-w-0 rounded border p-2 text-sm ${scheduleOver > 0 ? "border-red-500" : "border-slate-300"}`} />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              {/* Wider screens: simple grid (not a <table>, so the app's table tools leave it alone) */}
              <div className="hidden overflow-hidden rounded border border-slate-300 text-sm lg:block">
                <div className="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_3rem] bg-slate-100 font-semibold text-slate-700">
                  <div className="border-r border-slate-300 px-2 py-1.5">#</div>
                  <div className="border-r border-slate-300 px-2 py-1.5">Schedule Date</div>
                  <div className="border-r border-slate-300 px-2 py-1.5">Qty</div>
                  <div className="px-2 py-1.5"></div>
                </div>
                {existingSchedules.map((row, index) => (
                  <div key={row.id} className="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_3rem] border-t border-slate-300 bg-slate-50 text-slate-600">
                    <div className="border-r border-slate-300 px-2 py-1.5">{index + 1}</div>
                    <div className="border-r border-slate-300 px-2 py-1.5">{formatDate(row.scheduledDate)} <span className="text-xs">({(row as any).scheduleNo || "saved"})</span></div>
                    <div className="border-r border-slate-300 px-2 py-1.5">{Number(row.qty || 0).toLocaleString("en-IN")}</div>
                    <div className="px-2 py-1.5 text-xs" title="Change saved schedules in Pending Scheduling">saved</div>
                  </div>
                ))}
                {scheduleRows.map((row, index) => (
                  <div key={row.key} className="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_3rem] border-t border-slate-300">
                    <div className="border-r border-slate-300 px-2 py-1.5">{existingSchedules.length + index + 1}</div>
                    <div className="border-r border-slate-300 px-1 py-1"><input type="date" min={orderDate} value={row.scheduledDate} onChange={(e) => setScheduleRows((rows) => rows.map((entry) => entry.key === row.key ? { ...entry, scheduledDate: e.target.value } : entry))} className="w-full rounded border border-slate-300 p-1.5" /></div>
                    <div className="border-r border-slate-300 px-1 py-1"><input type="number" min={1} value={row.qty} onChange={(e) => setScheduleRows((rows) => rows.map((entry) => entry.key === row.key ? { ...entry, qty: e.target.value } : entry))} className={`w-full rounded border p-1.5 ${scheduleOver > 0 ? "border-red-500 bg-red-50" : "border-slate-300"}`} /></div>
                    <div className="flex items-center justify-center px-1 py-1"><button type="button" title="Remove row" onClick={() => setScheduleRows((rows) => rows.filter((entry) => entry.key !== row.key))} className="rounded p-1 text-red-600 hover:bg-red-50"><Trash2 size={14} /></button></div>
                  </div>
                ))}
              </div>
              <div className={`mt-2 flex flex-wrap gap-x-2 text-sm font-semibold ${scheduleOver > 0 ? "text-red-600" : "text-slate-700"}`}>
                <span>Scheduled Total: {scheduleTotal.toLocaleString("en-IN")}</span>
                <span>· Balance: {scheduleBalance.toLocaleString("en-IN")}</span>
                {scheduleOver > 0 ? <span className="w-full">More than Order Qty by {scheduleOver.toLocaleString("en-IN")}. Reduce the schedule qty to save.</span> : null}
              </div>
            </div>
          </div>

          {formActions}
        </form>
      )}

      {!isFormOpen && <div className="bg-white rounded shadow-sm overflow-hidden border border-black">
        <table className="min-w-full divide-y divide-black border-collapse border border-black text-sm">
          <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
            <tr className="divide-x divide-black">
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">Firm</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">Order No.</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">Order Date</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">Company</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">PO Number</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">ERP Code</th>
              <th className="px-4 py-2 text-left font-bold text-black uppercase border border-black">Item</th>
              <th className="px-4 py-2 text-right font-bold text-black uppercase border border-black">Qty</th>
              <th className="px-4 py-2 text-right font-bold text-black uppercase border border-black">Rate</th>
              <th className="px-4 py-2 text-right font-bold text-black uppercase border border-black">Order By</th>
              <th className="px-4 py-2 text-right font-bold text-black uppercase border border-black">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-black">
            {orders.map((order) => {
              const resolvedItem = resolveOrderItem(order);
              return (
                <tr key={order.id} className="divide-x divide-black hover:bg-slate-50">
                  <td className="px-4 py-2 border border-black">{order.firmName || getFirmName(order.firmId || "") || "Unassigned"}</td>
                  <td className="px-4 py-2 border border-black">{order.orderNo}</td>
                  <td className="px-4 py-2 border border-black">{formatDate(order.orderDate)}</td>
                  <td className="px-4 py-2 border border-black">{companies.find((company) => company.id === order.companyId)?.name}</td>
                  <td className="px-4 py-2 border border-black">{order.poNumber}</td>
                  <td className="px-4 py-2 border border-black">{resolvedItem?.erp || order.erpCode}</td>
                  <td className="px-4 py-2 border border-black">{getOrderItemDisplayName(resolvedItem)}</td>
                  <td className="px-4 py-2 text-right border border-black">{order.qty}</td>
                  <td className="px-4 py-2 text-right border border-black">{order.rate}</td>
                  <td className="px-4 py-2 text-right border border-black">{users.find((user) => user.id === order.orderBy)?.name}</td>
                  <td className="px-4 py-2 text-right border border-black">
                    <button title="Edit" aria-label="Edit" onClick={() => handleEdit(order)} className="text-indigo-600 hover:text-indigo-900 mr-4"><Edit size={16} /></button>
                    <button title={deletingId === order.id ? "Confirm cancel" : "Cancel"} aria-label={deletingId === order.id ? "Confirm cancel" : "Cancel"} onClick={() => handleDelete(order.id)} className={`${deletingId === order.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900`}><Trash2 size={16} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
    </div>
  );
}

