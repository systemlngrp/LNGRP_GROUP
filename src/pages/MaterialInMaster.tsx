import React, { useEffect, useMemo, useState } from "react";
import { MrrCfoEditButton, MrrCfoEditDialog, MrrEditHistoryButton, canCfoEditMrr, isCfoUser } from "../components/MrrCfoEdit";
import { useData } from "../hooks/useData";
import { Company, Firm, Material, MaterialIn, MaterialInPackingSlip, Service, Setting, Supplier } from "../types";
import { formatDate } from "../lib/serial";
import { ChevronDown, ChevronRight, Search, Trash2, Download, QrCode } from "lucide-react";
import { Select } from "../components/Select";
import { ExcelExport } from "../components/ExcelExport";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { normalizeMaterialInRecord, recalculateMaterialLine } from "../lib/materialInTaxes";
import { downloadMaterialInPdf } from "../lib/materialInPdf";
import { downloadMrrReelLabelsPdf } from "../lib/mrrReelLabelsPdf";
import { getFirmDisplayName, getFirmDisplayNameById } from "../lib/firmDisplay";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { matchesTableSearch, rowSearchText, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { mrrTypeLabel } from "../lib/materialInSubTypes";

function makeOptions(values: Array<string | number>) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
    .map((value) => ({ value, label: value }));
}
export function MaterialInMaster({ directServiceOnly = false }: { directServiceOnly?: boolean } = {}) {
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [materialIn, setMaterialIn, materialInLoading, materialInState] = useData<MaterialIn>("material-in", [], { firmScope: "all" });
  const [materials] = useData<Material>("materials", []);
  const npdItems = useNpdItemNames(); // names only: no stock calculation needed
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [services] = useData<Service>("services", []);
  // Reel details are already embedded in Reel MRR line JSON. Do not load the
  // entire packing-slip table on the master list; it can contain thousands of
  // rows and freezes the browser during initial render.
  const [packingSlips] = useData<MaterialInPackingSlip>("material-in-packing-slips", [], { enabled: false });
  const [settings] = useData<Setting>("settings", []);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cfoEditMrr, setCfoEditMrr] = useState<MaterialIn | null>(null);
  const [reelLabelMenuId, setReelLabelMenuId] = useState<string | null>(null);
  const [expandedItemRows, setExpandedItemRows] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [mrrFilter, setMrrFilter] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const statusOptions = [
    { value: "All", label: "Statuses" },
    { value: "Pending PH", label: "Pending PH" },
    { value: "Pending Accounts", label: "Pending Accounts" },
    { value: "Pending MD", label: "Pending MD" },
    { value: "Pending Tally", label: "Pending Tally" },
    { value: "Completed", label: "Completed" },
  ];
  const mrrOptions = useMemo(() => makeOptions(materialIn.map((entry) => entry.transactionNo)), [materialIn]);
  const getFirmName = (entry: MaterialIn) => getFirmDisplayNameById(entry.firmId || entry.destinationFirmId, firms, entry.firmName);
  const firmOptions = useMemo(() => firms.filter((firm) => materialIn.some((entry) => entry.firmId === firm.id || entry.destinationFirmId === firm.id)).map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm) })), [firms, materialIn]);

  const handleDelete = (id: string) => {
    if (deletingId !== id) {
      setDeletingId(id);
      setTimeout(() => setDeletingId(null), 3000);
      return;
    }
    setMaterialIn(materialIn.filter((entry) => entry.id !== id));
    setDeletingId(null);
  };

  const downloadPdf = async (mrr: MaterialIn) => {
    await downloadMaterialInPdf({
      mrr,
      materials,
      npdItems,
      services,
      suppliers,
      companies,
      setting: settings[0] || null,
      firms,
      packingSlips,
    });
  };

  const downloadReelLabelsPdf = async (mrr: MaterialIn, paperSize: "A4" | "A3" = "A4") => {
    if (mrr.mrrType !== "Reel") {
      alert("Reel Labels PDF is available only for Reel MRR.");
      return;
    }

    try {
      // The list does not load packing slips (too many rows); fetch this MRR's reels now.
      const response = await fetch(`/api/material-in/${encodeURIComponent(mrr.id)}/packing-slips`, {
        headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` },
        cache: "no-store",
      });
      const fetched = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(fetched)) throw new Error((fetched as any)?.error || `Could not load the reels of ${mrr.transactionNo}.`);
      const result = await downloadMrrReelLabelsPdf({
        mrr,
        packingSlips: fetched as MaterialInPackingSlip[],
        materials,
        suppliers,
        companies,
        setting: settings[0] || null,
        firms,
        paperSize,
      });
      if (result.warnings.length > 0) {
        alert(`Generated ${result.count} labels with ${result.warnings.length} warning(s).`);
      }
    } catch (error) {
      console.error("Failed to generate reel labels PDF", error);
      alert(error instanceof Error ? error.message : "Failed to generate reel labels PDF.");
    }
  };

  // Name lookups built once (the row loops used to search the full material,
  // NPD, supplier and company lists for every line on every render). First
  // match wins, the same as .find().
  const nameLookup = (rows: Array<{ id: string; name?: string }>) => {
    const map = new Map<string, string | undefined>();
    rows.forEach((row) => { if (!map.has(row.id)) map.set(row.id, row.name); });
    return map;
  };
  const materialNameById = useMemo(() => nameLookup(materials as any), [materials]);
  const npdNameById = useMemo(() => nameLookup(npdItems as any), [npdItems]);
  const supplierNameById = useMemo(() => nameLookup(suppliers as any), [suppliers]);
  const companyNameById = useMemo(() => nameLookup(companies as any), [companies]);
  const getItemName = (itemId: string) => materialNameById.get(itemId) || npdNameById.get(itemId);
  const getSupplierName = (id: string) =>
    supplierNameById.get(id) ||
    companyNameById.get(id) ||
    id;
  const formatMoney = (value?: number) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatText = (value?: string | number) => String(value || "").trim() || "-";
  const getGstTotal = (entry: MaterialIn) => Number(entry.totalCgst || 0) + Number(entry.totalSgst || 0) + Number(entry.totalIgst || 0);
  const getExpenseGstTotal = (entry: MaterialIn) => Number(entry.expenseCGST || 0) + Number(entry.expenseSGST || 0) + Number(entry.expenseIGST || 0);
  // Owner, 25-Dec-2026: approver name (saved by the server) + email + time.
  const getApprovalText = (timestamp?: string, user?: string, name?: string) => [timestamp ? formatDate(timestamp) : "", name && user ? `${name} (${user})` : name || user || ""].filter(Boolean).join(" / ") || "-";
  const toggleItemRow = (id: string) => {
    setExpandedItemRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getLineItemsSummary = (lines: MaterialIn["lines"] = []) => {
    const safeLines = Array.isArray(lines) ? lines : [];
    if (safeLines.length === 0) return "No items";
    const names = safeLines
      .slice(0, 2)
      .map((rawLine) => {
        const line = rawLine ? recalculateMaterialLine({ ...rawLine }) : null;
        if (!line) return "";
        return getItemName(line.itemId) || "Unknown";
      })
      .filter(Boolean);
    const suffix = safeLines.length > 2 ? ` + ${safeLines.length - 2} more` : "";
    return `${names.join(", ") || "Unknown"}${suffix}`;
  };

  const getMrrNoElement = (entry: MaterialIn, showInlineDetails = false) => {
    const isExpanded = expandedItemRows.has(entry.id);
  return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => toggleItemRow(entry.id)}
          className="inline-flex max-w-full items-center gap-2 text-left text-sm font-bold text-indigo-700 hover:text-indigo-900"
          aria-expanded={isExpanded}
          title={getLineItemsSummary(entry.lines)}
        >
          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <span className="whitespace-nowrap">{entry.transactionNo}</span>
        </button>
        {showInlineDetails && isExpanded ? getLineItemsElement(entry.lines) : null}
      </div>
    );
  };
  const getLineItemsElement = (lines: MaterialIn["lines"] = []) => {
    const safeLines = Array.isArray(lines) ? lines : [];
  return (
      <ul className="list-none space-y-1">
        {safeLines.map((rawLine, idx) => {
          if (!rawLine) return null;
          const line = recalculateMaterialLine({ ...rawLine });
          const itemName = getItemName(line.itemId);
  return (
            <li key={idx} className="border-b border-black pb-1 mb-1 last:border-0 last:pb-0 last:mb-0">
              <div className="font-medium text-black">{itemName || "Unknown"}</div>
              <div className="text-xs text-black">
                PO: {line.poNo || "-"} | PO Rate: {Number(line.poRate || 0).toFixed(2)} | Invoice: {Number(line.invoiceQty || 0).toFixed(2)} {line.uom} @ {Number(line.invoiceRate || line.rate || 0).toFixed(2)} = {Number(line.invoiceValue || 0).toFixed(2)} | Tax: CGST {Number(line.cgst || 0).toFixed(2)} / SGST {Number(line.sgst || 0).toFixed(2)} / IGST {Number(line.igst || 0).toFixed(2)} | Actual: {Number(line.actualQty || line.qty || 0).toFixed(2)} {line.uom} = {Number(line.actualValue || line.value || 0).toFixed(2)}
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  // Totals recalculated once per data change, not on every keystroke.
  const normalizedMaterialIn = useMemo(() => materialIn.map((entry) => normalizeMaterialInRecord(entry)), [materialIn]);
  // Search text of each row from the table's visible columns: built only while
  // something is typed, once per data change.
  const isSearching = searchWords(searchTerm).length > 0;
  const searchTextById = useMemo(() => {
    const map = new Map<string, string>();
    if (!isSearching) return map;
    normalizedMaterialIn.forEach((entry) => {
      map.set(entry.id, rowSearchText([
        entry.transactionNo,
        formatText(mrrTypeLabel(entry.mrrType, entry)),
        entry.date,
        getFirmName(entry),
        formatText(entry.gateEntryNo),
        getSupplierName(entry.supplierId),
        formatText(entry.invoiceNo),
        entry.invDate,
        entry.status,
        getApprovalText(entry.phTimestamp, entry.phEmailId, (entry as any).phApprovedBy),
        getApprovalText(entry.accTimestamp, entry.accEmailId, (entry as any).accApprovedBy),
        formatText(entry.accounts_remark),
        getApprovalText(entry.mdTimestamp, entry.mdEmailId, (entry as any).mdApprovedBy),
        formatText(entry.md_approval_remark),
        entry.tallyTimestamp,
        formatText(entry.tallySyncRemark),
        formatMoney(entry.totalInvoiceValue),
        formatMoney(getGstTotal(entry)),
        formatMoney(entry.totalInvoiceValueAfterGst),
        formatMoney(entry.totalActualValue || entry.totalAmount),
        formatMoney(entry.insurance),
        formatMoney(entry.otherCharges),
        formatMoney(getExpenseGstTotal(entry)),
        formatMoney(entry.roundOff),
        formatMoney(entry.totalAmount),
        formatMoney(entry.tdsAmount),
        formatMoney(entry.netSupplierPayable ?? (Number(entry.totalAmount || 0) - Number(entry.tdsAmount || 0))),
        formatText(entry.debitNote),
        entry.debitNoteDate,
        formatMoney(entry.debitNoteAmount),
        formatText(entry.updatedBy),
        entry.updateTimestamp,
      ]));
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedMaterialIn, supplierNameById, companyNameById, firms, isSearching]);

  const filteredMaterialIn = useMemo(() => {
    const words = searchWords(searchTerm);
    return normalizedMaterialIn
    .filter((entry) => {
      const matchesSearch = matchesTableSearch(searchTextById.get(entry.id) || "", words);

      if (directServiceOnly && (String(entry.mrrType || "").trim() !== "Direct Service" || String((entry as any).gateEntryId || "").trim())) return false;
      const matchesMrr = !mrrFilter || entry.transactionNo === mrrFilter;
      const matchesFirm = !firmFilter || String(entry.firmId || entry.destinationFirmId || "") === firmFilter;
      const matchesStatus = statusFilter === "All" || entry.status === statusFilter;
      const receiptDate = entry.date || "";
      const matchesFromDate = !fromDate || receiptDate >= fromDate;
      const matchesToDate = !toDate || receiptDate <= toDate;

      return matchesSearch && matchesMrr && matchesFirm && matchesStatus && matchesFromDate && matchesToDate;
    })
    .sort((a, b) => {
      const timeA = new Date(a.updateTimestamp || a.timestamp || 0).getTime();
      const timeB = new Date(b.updateTimestamp || b.timestamp || 0).getTime();
      return timeB - timeA;
    });
  }, [
      firmFilter,
      fromDate,
      mrrFilter,
      normalizedMaterialIn,
      searchTerm,
      searchTextById,
      statusFilter,
      toDate,
    ]);

  const { sorted: sortedMaterialIn, sort, toggle: toggleSort } = useTableSort(
    filteredMaterialIn,
    (entry, key) => {
      switch (key) {
        case "transactionNo": return entry.transactionNo;
        case "mrrType": return entry.mrrType;
        case "date": return entry.date;
        case "firm": return getFirmName(entry);
        case "gateEntryNo": return entry.gateEntryNo;
        case "supplier": return getSupplierName(entry.supplierId);
        case "invoiceNo": return entry.invoiceNo;
        case "invDate": return entry.invDate;
        case "status": return entry.status;
        case "ph": return getApprovalText(entry.phTimestamp, entry.phEmailId, (entry as any).phApprovedBy);
        case "accounts": return getApprovalText(entry.accTimestamp, entry.accEmailId, (entry as any).accApprovedBy);
        case "md": return getApprovalText(entry.mdTimestamp, entry.mdEmailId, (entry as any).mdApprovedBy);
        case "tally": return entry.tallyTimestamp;
        case "preGst": return Number(entry.totalInvoiceValue || 0);
        case "gst": return getGstTotal(entry);
        case "postGst": return Number(entry.totalInvoiceValueAfterGst || 0);
        case "itemValue": return Number(entry.totalActualValue || entry.totalAmount || 0);
        case "insurance": return Number(entry.insurance || 0);
        case "otherCharges": return Number(entry.otherCharges || 0);
        case "expenseGst": return getExpenseGstTotal(entry);
        case "roundOff": return Number(entry.roundOff || 0);
        case "grossTotal": return Number(entry.totalAmount || 0);
        case "tds": return Number(entry.tdsAmount || 0);
        case "netPayable": return Number(entry.netSupplierPayable ?? (Number(entry.totalAmount || 0) - Number(entry.tdsAmount || 0)));
        case "debitNote": return entry.debitNote;
        case "debitNoteDate": return entry.debitNoteDate;
        case "debitNoteAmount": return Number(entry.debitNoteAmount || 0);
        case "updatedBy": return entry.updatedBy;
        case "updatedAt": return entry.updateTimestamp;
        default: return "";
      }
    },
    [firms, supplierNameById, companyNameById]
  );

  // 25 rows per page (the table showed 25 per page already, but built every row).
  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems: pagedMaterialIn } = useClientPagination(sortedMaterialIn, 25);
  useEffect(() => { setPage(1); }, [firmFilter, fromDate, mrrFilter, searchTerm, statusFilter, toDate, setPage]);

  const metrics = useMemo(
    () => ({
      receiptCount: filteredMaterialIn.length,
      totalInvoice: filteredMaterialIn.reduce((sum, row) => sum + Number(row.totalInvoiceValue || 0), 0),
      totalInvoiceAfterGst: filteredMaterialIn.reduce((sum, row) => sum + Number(row.totalInvoiceValueAfterGst || 0), 0),
      totalActual: filteredMaterialIn.reduce((sum, row) => sum + Number(row.totalActualValue || row.totalAmount || 0), 0),
      completed: filteredMaterialIn.filter((row) => row.status === "Completed").length,
    }),
    [filteredMaterialIn]
  );

  const excelRows = useMemo(() => filteredMaterialIn.map((entry) => ({
    "MRR No": entry.transactionNo,
    "MRR Type": formatText(mrrTypeLabel(entry.mrrType, entry)),
    Date: formatDate(entry.date),
    "Gate Entry No": formatText(entry.gateEntryNo),
    Supplier: getSupplierName(entry.supplierId),
    "Invoice No": formatText(entry.invoiceNo),
    "Invoice Date": entry.invDate ? formatDate(entry.invDate) : "-",
    Status: entry.status || "-",
    PH: getApprovalText(entry.phTimestamp, entry.phEmailId, (entry as any).phApprovedBy),
    Accounts: getApprovalText(entry.accTimestamp, entry.accEmailId, (entry as any).accApprovedBy),
    MD: getApprovalText(entry.mdTimestamp, entry.mdEmailId, (entry as any).mdApprovedBy),
    Tally: entry.tallyTimestamp ? formatDate(entry.tallyTimestamp) : "-",
    "Pre-GST Invoice Value": Number(entry.totalInvoiceValue || 0),
    GST: Number(getGstTotal(entry) || 0),
    "Post-GST Invoice Value": Number(entry.totalInvoiceValueAfterGst || 0),
    "Item Value": Number(entry.totalActualValue || entry.totalAmount || 0),
    Insurance: Number(entry.insurance || 0),
    "Other Charges": Number(entry.otherCharges || 0),
    "Expense GST": Number(getExpenseGstTotal(entry) || 0),
    "Round Off": Number(entry.roundOff || 0),
    "Gross Total Amount": Number(entry.totalAmount || 0),
    TDS: Number(entry.tdsAmount || 0),
    "Net Supplier Payable": Number(entry.netSupplierPayable ?? (Number(entry.totalAmount || 0) - Number(entry.tdsAmount || 0))),
    "Debit Note No": formatText(entry.debitNote),
    "Debit Note Date": entry.debitNoteDate ? formatDate(entry.debitNoteDate) : "-",
    "Debit Amount": Number(entry.debitNoteAmount || 0),
    "Updated By": formatText(entry.updatedBy),
    "Updated At": entry.updateTimestamp ? formatDate(entry.updateTimestamp) : "-",
  })), [filteredMaterialIn, supplierNameById, companyNameById]);
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-black pb-4">
        <div className="flex items-center gap-4">
          <h2 className="text-xl font-bold text-black uppercase tracking-tight">{directServiceOnly ? "Direct Service Master" : "Material Receipt Master"}</h2>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border-2 border-black bg-indigo-50 p-3 text-indigo-900">
          <div className="text-[11px] font-black uppercase tracking-wide">Total Receipts</div>
          <div className="text-xl font-black tabular-nums">{metrics.receiptCount.toLocaleString()}</div>
          <div className="text-[11px] font-bold opacity-80">{metrics.completed.toLocaleString()} fully completed</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-emerald-50 p-3 text-emerald-900">
          <div className="text-[11px] font-black uppercase tracking-wide">Item Value</div>
          <div className="text-xl font-black tabular-nums">{metrics.totalActual.toLocaleString()}</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-amber-50 p-3 text-amber-900">
          <div className="text-[11px] font-black uppercase tracking-wide">Pre-GST Invoice Value</div>
          <div className="text-xl font-black tabular-nums">{metrics.totalInvoice.toLocaleString()}</div>
        </div>
        <div className="rounded-lg border-2 border-black bg-rose-50 p-3 text-rose-900">
          <div className="text-[11px] font-black uppercase tracking-wide">Post-GST Invoice Value</div>
          <div className="text-xl font-black tabular-nums">{metrics.totalInvoiceAfterGst.toLocaleString()}</div>
        </div>
      </div>

      <div className="bg-slate-50 p-4 border border-black rounded shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[280px]">
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-black uppercase text-slate-500">From Date</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-3 py-1.5 border border-black rounded text-xs font-bold bg-white focus:outline-none focus:ring-1 focus:ring-black" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-black uppercase text-slate-500">To Date</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-3 py-1.5 border border-black rounded text-xs font-bold bg-white focus:outline-none focus:ring-1 focus:ring-black" />
          </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-black uppercase text-slate-500">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-1.5 border border-black rounded text-xs focus:outline-none focus:ring-1 focus:ring-black bg-white font-bold uppercase">
              {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-[180px]">
            <label className="text-[10px] font-black uppercase text-slate-500">Firm</label>
            <Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="Firms" />
          </div>
          <div className="flex flex-col gap-1 min-w-[180px]">
            <label className="text-[10px] font-black uppercase text-slate-500">MRR No</label>
            <Select compact value={mrrFilter} onChange={setMrrFilter} options={mrrOptions} placeholder="MRR" />
          </div>
          <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
            <label className="text-[10px] font-black uppercase text-slate-500">Search</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pl-9 pr-4 py-1.5 border border-black rounded focus:outline-none focus:ring-1 focus:ring-black text-xs font-bold" />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2">
            {(fromDate || toDate || statusFilter !== "All" || mrrFilter || firmFilter || searchTerm) && (
              <button
                onClick={() => {
                  setFromDate("");
                  setToDate("");
                  setStatusFilter("All");
                  setMrrFilter("");
                  setFirmFilter("");
                  setSearchTerm("");
                }}
                className="text-[10px] font-black uppercase text-red-600 hover:text-red-800 underline"
              >
                Reset
              </button>
            )}
            <ExcelExport data={excelRows} fileName="Material_Receipt_Master" sheetName="MR Master" />
          </div>
        </div>
      </div>

      <div className="bg-white rounded shadow-sm overflow-hidden border border-black">
        <div className="block md:hidden space-y-4 p-2">
          {pagedMaterialIn.map((entry) => (
            <div key={entry.id} className="bg-white border-2 border-black p-4 space-y-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] rounded">
              <div className="flex justify-between items-start gap-3">
                {getMrrNoElement(entry, true)}
                <span className={`px-2 py-1 rounded text-[11px] font-bold border uppercase tracking-wider ${entry.status === "Completed" ? "bg-emerald-100 text-emerald-900 border-emerald-900" : "bg-amber-100 text-amber-900 border-amber-900"}`}>
                  {entry.status}
                </span>
              </div>
              <div className="text-xs font-black text-slate-500 uppercase">Date / Supplier</div>
              <div className="text-sm">{formatDate(entry.date)} | {getSupplierName(entry.supplierId)}</div>
              <div className="flex justify-between items-center mt-2 border-t border-slate-100 pt-2">
                <div className="text-right">
                  <div className="font-bold text-sm text-slate-500">Pre-GST Invoice: {Number(entry.totalInvoiceValue || 0).toLocaleString()}</div>
                  <div className="font-bold text-sm text-slate-500">Post-GST Invoice: {Number(entry.totalInvoiceValueAfterGst || 0).toLocaleString()}</div>
                  <div className="font-bold text-sm text-slate-500">
                    Insurance / Other: {Number(entry.insurance || 0).toLocaleString()} / {Number(entry.otherCharges || 0).toLocaleString()}
                  </div>
                  <div className="font-bold text-sm text-slate-500">
                    Expense GST: CGST {Number(entry.expenseCGST || 0).toLocaleString()} | SGST {Number(entry.expenseSGST || 0).toLocaleString()} | IGST {Number(entry.expenseIGST || 0).toLocaleString()}
                  </div>
                  <div className="font-bold text-sm text-slate-500">Actual: {Number(entry.totalActualValue || 0).toLocaleString()}</div>
                  <div className="font-bold text-lg text-indigo-700">Final Total: {Number(entry.totalAmount || 0).toLocaleString()}</div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => downloadPdf(entry)} className="text-indigo-700 hover:text-indigo-900 font-bold inline-flex items-center">
                    <Download size={16} className="mr-1" /> PDF
                  </button>
                  <div className="relative">
                    <button
                      onClick={() => setReelLabelMenuId((current) => (current === entry.id ? null : entry.id))}
                      disabled={entry.mrrType !== "Reel"}
                      className="text-indigo-700 hover:text-indigo-900 font-bold inline-flex items-center disabled:cursor-not-allowed disabled:opacity-40"
                      title={entry.mrrType === "Reel" ? "Reel Labels PDF" : "Reel Labels PDF (Reel MRR only)"}
                    >
                      <QrCode size={16} className="mr-1" /> Reel Labels
                    </button>
                    {reelLabelMenuId === entry.id ? (
                      <div className="absolute left-0 top-full z-20 mt-2 w-40 rounded border border-black bg-white shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
                        <button
                          type="button"
                          onClick={async () => {
                            setReelLabelMenuId(null);
                            await downloadReelLabelsPdf(entry, "A4");
                          }}
                          className="block w-full border-b border-black px-3 py-2 text-left text-xs font-bold uppercase hover:bg-slate-100"
                        >
                          A4
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setReelLabelMenuId(null);
                            await downloadReelLabelsPdf(entry, "A3");
                          }}
                          className="block w-full px-3 py-2 text-left text-xs font-bold uppercase hover:bg-slate-100"
                        >
                          Label 250×300
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {canManage ? <button onClick={() => handleDelete(entry.id)} className={`${deletingId === entry.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900 font-bold inline-flex items-center min-w-[80px] justify-end`}>
                    <Trash2 size={16} className="mr-1" /> {deletingId === entry.id ? "Confirm?" : "Delete"}
                  </button> : null}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="hidden md:table min-w-[3200px] divide-y divide-black border-collapse border border-black">
            <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
              <tr className="divide-x divide-black">
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="MRR No" sortKey="transactionNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="MRR Type" sortKey="mrrType" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Date" sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Gate Entry No" sortKey="gateEntryNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Supplier" sortKey="supplier" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Invoice No" sortKey="invoiceNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Invoice Date" sortKey="invDate" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Status" sortKey="status" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="PH" sortKey="ph" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Accounts" sortKey="accounts" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="MD" sortKey="md" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Tally" sortKey="tally" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Pre-GST Invoice Value" sortKey="preGst" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="GST" sortKey="gst" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Post-GST Invoice Value" sortKey="postGst" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Item Value" sortKey="itemValue" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Insurance" sortKey="insurance" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Other Charges" sortKey="otherCharges" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Expense GST" sortKey="expenseGst" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Round Off" sortKey="roundOff" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Gross Total" sortKey="grossTotal" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="TDS" sortKey="tds" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Net Payable" sortKey="netPayable" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Debit Note No" sortKey="debitNote" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Debit Note Date" sortKey="debitNoteDate" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black"><SortHeader label="Debit Amount" sortKey="debitNoteAmount" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Updated By" sortKey="updatedBy" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black"><SortHeader label="Updated At" sortKey="updatedAt" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase border border-black">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black bg-white">
              {materialInLoading ? (
                <tr><td colSpan={29} className="px-6 py-8 text-center text-indigo-700 font-medium">Loading material receipts...</td></tr>
              ) : materialInState.error ? (
                <tr><td colSpan={29} className="px-6 py-8 text-center text-red-700 font-medium">Unable to load material receipts: {materialInState.error}</td></tr>
              ) : filteredMaterialIn.length === 0 ? (
                <tr>
                  <td colSpan={29} className="px-6 py-8 text-center text-black font-medium italic">No material receipt records found.</td>
                </tr>
              ) : (
                pagedMaterialIn.map((entry) => (
                  <React.Fragment key={entry.id}>
                  <tr className="hover:bg-slate-50 divide-x divide-black transition-colors">
                    <td className="px-4 py-3 text-sm font-bold text-black border border-black whitespace-nowrap">{getMrrNoElement(entry)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatText(mrrTypeLabel(entry.mrrType, entry))}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatDate(entry.date)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{getFirmName(entry)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatText(entry.gateEntryNo)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black min-w-[180px]">{getSupplierName(entry.supplierId)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatText(entry.invoiceNo)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{entry.invDate ? formatDate(entry.invDate) : "-"}</td>
                    <td className="px-4 py-3 text-xs border border-black whitespace-nowrap">
                      <span className={`px-2 py-1 rounded text-[11px] font-bold border uppercase tracking-wider ${entry.status === "Completed" ? "bg-emerald-100 text-emerald-900 border-emerald-900" : "bg-amber-100 text-amber-900 border-amber-900"}`}>
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-black border border-black min-w-[160px]">{getApprovalText(entry.phTimestamp, entry.phEmailId, (entry as any).phApprovedBy)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black min-w-[180px]">
                      <div>{getApprovalText(entry.accTimestamp, entry.accEmailId, (entry as any).accApprovedBy)}</div>
                      <div className="text-[11px] text-slate-500">{formatText(entry.accounts_remark)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-black border border-black min-w-[180px]">
                      <div>{getApprovalText(entry.mdTimestamp, entry.mdEmailId, (entry as any).mdApprovedBy)}</div>
                      <div className="text-[11px] text-slate-500">{formatText(entry.md_approval_remark)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-black border border-black min-w-[180px]">
                      <div>{entry.tallyTimestamp ? formatDate(entry.tallyTimestamp) : "-"}</div>
                      <div className="text-[11px] text-slate-500">{formatText(entry.tallySyncRemark)}</div>
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.totalInvoiceValue)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(getGstTotal(entry))}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.totalInvoiceValueAfterGst)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.totalActualValue || entry.totalAmount)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.insurance)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.otherCharges)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(getExpenseGstTotal(entry))}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.roundOff)}</td>
                    <td className="px-4 py-3 text-right text-xs font-black text-indigo-700 border border-black whitespace-nowrap">{formatMoney(entry.totalAmount)}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-rose-700 border border-black whitespace-nowrap">{formatMoney(entry.tdsAmount)}</td>
                    <td className="px-4 py-3 text-right text-xs font-black text-emerald-700 border border-black whitespace-nowrap">{formatMoney(entry.netSupplierPayable ?? (Number(entry.totalAmount || 0) - Number(entry.tdsAmount || 0)))}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatText(entry.debitNote)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{entry.debitNoteDate ? formatDate(entry.debitNoteDate) : "-"}</td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-black border border-black whitespace-nowrap">{formatMoney(entry.debitNoteAmount)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{formatText(entry.updatedBy)}</td>
                    <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">{entry.updateTimestamp ? formatDate(entry.updateTimestamp) : "-"}</td>
                    <td className="px-4 py-3 text-right text-sm font-medium border border-black whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2">
                        {isCfoUser(user) && canCfoEditMrr(entry) ? <MrrCfoEditButton onClick={() => setCfoEditMrr(entry)} /> : null}
                        <MrrEditHistoryButton mrrId={entry.id} mrrNo={entry.transactionNo} />
                        <button onClick={() => downloadPdf(entry)} className="text-indigo-700 hover:text-indigo-900 font-bold inline-flex items-center min-w-[80px] justify-end">
                          <Download size={16} className="mr-1" /> PDF
                        </button>
                        <div className="relative">
                          <button
                            onClick={() => setReelLabelMenuId((current) => (current === entry.id ? null : entry.id))}
                            disabled={entry.mrrType !== "Reel"}
                            className="text-indigo-700 hover:text-indigo-900 font-bold inline-flex items-center min-w-[118px] justify-end disabled:cursor-not-allowed disabled:opacity-40"
                            title={entry.mrrType === "Reel" ? "Reel Labels PDF" : "Reel Labels PDF (Reel MRR only)"}
                          >
                            <QrCode size={16} className="mr-1" /> Reel Labels
                          </button>
                          {reelLabelMenuId === entry.id ? (
                            <div className="absolute right-0 top-full z-20 mt-2 w-40 rounded border border-black bg-white shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
                              <button
                                type="button"
                                onClick={async () => {
                                  setReelLabelMenuId(null);
                                  await downloadReelLabelsPdf(entry, "A4");
                                }}
                                className="block w-full border-b border-black px-3 py-2 text-left text-xs font-bold uppercase hover:bg-slate-100"
                              >
                                A4
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setReelLabelMenuId(null);
                                  await downloadReelLabelsPdf(entry, "A3");
                                }}
                                className="block w-full px-3 py-2 text-left text-xs font-bold uppercase hover:bg-slate-100"
                              >
                                Label 250×300
                              </button>
                            </div>
                          ) : null}
                        </div>
                        {canManage ? <button onClick={() => handleDelete(entry.id)} className={`${deletingId === entry.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900 font-bold inline-flex items-center min-w-[80px] justify-end`}>
                          <Trash2 size={16} className="mr-1" /> {deletingId === entry.id ? "Confirm?" : "Delete"}
                        </button> : null}
                      </div>
                    </td>
                  </tr>
                  {expandedItemRows.has(entry.id) ? (
                    <tr className="bg-slate-50">
                      <td colSpan={27} className="px-4 py-3 border border-black">
                        <div className="rounded border border-slate-300 bg-white p-3 text-xs text-black">
                          {getLineItemsElement(entry.lines)}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ClientPagination
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />
      {cfoEditMrr ? <MrrCfoEditDialog mrr={cfoEditMrr} suppliers={suppliers as any} materials={materials as any} firms={firms as any} onClose={() => setCfoEditMrr(null)} /> : null}
    </div>
  );
}

