import { parseJobConfirmations, slipFgJobs, slipJobWastage, slipUnderWastageRule } from "../lib/loadingWastageConfirmation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../components/ConfirmDialog";
import { useData } from "../hooks/useData";
import { 
  LoadingSlip, 
  LoadingSlipAllocation,
  ProductionProcessing,
  Truck, 
  DispatchPlan,
  Order,
  Company,
  Firm,
  Invoice,
  InvoiceLineItem,
  Setting
} from "../types";
import { 
  Search, 
  FileText, 
  ChevronDown,
  ChevronRight,
  Download
} from "lucide-react";
import { Spinner } from "../components/Spinner";
import { Select } from "../components/Select";
import { formatDate } from "../lib/serial";
import { matchesTableSearch, rowSearchText, searchWords } from "../lib/tableSearch";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { buildLinkedLoadingDetailsFromSlip } from "../lib/linkedLoading";
import { upsertFgLinkedChildSlip } from "../lib/linkedLoadingSlipSync";
import { downloadLoadingSlipPdf } from "../lib/loadingSlipPdf";
import { checkLiveStock, fetchPurchaseLots, type PurchaseLot } from "../lib/liveStockCheck";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { isDirectLoadingSlip, resolveLoadingSlipLineContext, summarizeLoadingSlip } from "../lib/loadingSlipContext";
import { getJobLoadingSlipLimitError } from "../lib/loadingValidation";
import { useQtyAtJobWorker } from "../hooks/useQtyAtJobWorker";
import { getFirmDisplayNameById } from "../lib/firmDisplay";
import { usePhpPlateReceipts } from "../hooks/usePhpPlateReceipts";

function getSlipNoSortValue(slipNo: string) {
  const value = String(slipNo || "").trim();
  const match = value.match(/(\d+)(?!.*\d)/);
  return match ? Number(match[1]) : 0;
}

/**
 * focusSlipId: show only that slip, opened for editing (used by "Adjust Loading"
 * in Pending Invoicing, where everyone who can open the page may adjust it).
 */
/** Loading wastage / Pending FG confirmations of a slip (who, when, figures). */
function renderWastageConfirmations(slip: LoadingSlip) {
  if (!slipUnderWastageRule(slip)) return null;
  const confirmations = parseJobConfirmations(slip);
  const jobs = slipFgJobs(slip);
  const fmt = (value?: string) => (value ? new Date(value).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  return (
    <div className="mt-3 rounded border border-black p-2">
      <div className="mb-1 text-xs font-black uppercase tracking-wide text-indigo-800">Loading Wastage Confirmation</div>
      <table className="min-w-full text-xs">
        <thead><tr className="text-left"><th className="px-2 py-1">Job No</th><th className="px-2 py-1">Printing at loading</th><th className="px-2 py-1 text-right">Wastage</th><th className="px-2 py-1 text-right">Pending FG</th><th className="px-2 py-1">Confirmed by</th></tr></thead>
        <tbody>
          {jobs.map((job) => {
            const row = confirmations.find((entry) => String(entry.jobId) === String(job.jobId));
            const done = Boolean(row?.confirmedAt);
            return (
              <tr key={job.jobId} className="border-t border-slate-200">
                <td className="px-2 py-1 font-bold">{job.jobNo || row?.jobNo || job.jobId}</td>
                <td className="px-2 py-1">{row?.printingCompleteAtLoading ? "Complete" : row ? "In Progress" : "-"}</td>
                <td className="px-2 py-1 text-right">{done ? Number(row?.wastage || 0).toLocaleString() : "-"}</td>
                <td className="px-2 py-1 text-right">{done ? Number(row?.pendingFg || 0).toLocaleString() : "-"}</td>
                <td className="px-2 py-1">{done ? `${row?.confirmedBy || "-"}, ${fmt(row?.confirmedAt)}` : <span className="font-bold text-amber-700">Pending (Pending Loading Wastage)</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Per FG job: loaded qty and loading wastage, to see whether an edit changed them. */
function jobFiguresSignature(slip: LoadingSlip) {
  return slipFgJobs(slip)
    .map((job) => `${job.jobId}:${job.loadedQty}:${slipJobWastage(slip, job.jobId)}`)
    .concat((slip.jobWastage || []).filter((row) => Number(row.qty || 0) > 0).map((row) => `w:${row.jobId}:${Number(row.qty || 0)}`))
    .sort()
    .join("|");
}

export function LoadingMaster({ focusSlipId, onFocusDone, onFocusSaved }: { focusSlipId?: string; onFocusDone?: () => void; onFocusSaved?: (before: LoadingSlip, after: LoadingSlip) => void } = {}) {
  // Jobs with qty still at a job worker: their loaded qty may not be raised here.
  const atJobWorkerByJobId = useQtyAtJobWorker();
  const phpPlateReceipts = usePhpPlateReceipts();
  const { user } = useAuth();
  const canManage = Boolean(focusSlipId) || canManageMasterRecords(user?.role);
  const confirm = useConfirm();
  // Owner, 29-Dec-2026 (speed): last 3 months of loading slips by default; "Load older" brings all.
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [loadingSlips, setLoadingSlips] = useData<LoadingSlip>("loading_slips", [], { firmScope: "all", endpointOverride: showAllHistory ? "/api/loading-slips" : "/api/loading-slips?sinceDays=92", storageKey: showAllHistory ? "loading-slips-all-firms" : "loading-slips-recent" });
  const [trucks] = useData<Truck>("trucks", []);
  const [plans, setPlans] = useData<DispatchPlan>("dispatch_plans", [], { firmScope: "all", storageKey: "dispatch-plans-all-firms" });
  const [orders] = useData<Order>("orders", [], { firmScope: "all", storageKey: "orders-all-firms" });
  const npdItems = useNpdItemsWithoutStock();
  const { resolveOrderItem, itemsBySource, allItems } = useOrderItemCatalog();
  const [companies] = useData<Company>("companies", [], { firmScope: "all", storageKey: "companies-all-firms" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all", storageKey: "firms-all" });
  const [invoices, setInvoices] = useData<Invoice>("invoices", [], { firmScope: "all", storageKey: "invoices-all-firms" });
  const [invoiceLineItems, setInvoiceLineItems] = useData<InvoiceLineItem>("invoice_line_items", [], { firmScope: "all", storageKey: "invoice-lines-all-firms" });
  const [phpJobs] = useData<any>("php_job_master", []);
  const [plateJobs] = useData<any>("plate_job_master", []);
  const [phpItemMaster] = useData<any>("php_item_master", []);
  const [plateItemMaster] = useData<any>("plate_item_master", []);
  const [phpLoadingSlips, setPhpLoadingSlips] = useData<LoadingSlip>("php_loading_slips", []);
  const [plateLoadingSlips, setPlateLoadingSlips] = useData<LoadingSlip>("plate_loading_slips", []);
  const [settings] = useData<Setting>("settings", []);

  const [searchTerm, setSearchTerm] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [expandedSlipIds, setExpandedSlipIds] = useState<Set<string>>(new Set());
  const [editingSlipIds, setEditingSlipIds] = useState<Set<string>>(new Set());
  const [focusSaved, setFocusSaved] = useState(false);
  // Printing totals per FG job: once Printing is Complete, loaded + loading
  // wastage of a job cannot go above what was printed.
  const [processingRows] = useData<ProductionProcessing>("production_processing", [], { firmScope: "all", storageKey: "production-processing-all-firms", fields: ["id", "productionId", "machineName", "qty", "completionStatus"] });
  const printingByJobId = useMemo(() => {
    const map = new Map<string, { printed: number; complete: boolean }>();
    processingRows.forEach((entry) => {
      if (String(entry.machineName || "").trim().toLowerCase() !== "printing") return;
      const jobId = String(entry.productionId || "").trim();
      if (!jobId) return;
      const current = map.get(jobId) || { printed: 0, complete: false };
      const status = String(entry.completionStatus || "").trim().toLowerCase();
      map.set(jobId, { printed: current.printed + (Number(entry.qty) || 0), complete: current.complete || !status || status === "full" });
    });
    return map;
  }, [processingRows]);
  const focusStartedRef = useRef(false);
  const [draftBySlipId, setDraftBySlipId] = useState<Record<string, LoadingSlip>>({});
  // FG Purchase lots (one per FG Purchase MRR): shown as boxes on Adjust Loading, like FG Stock.
  const [purchaseLots, setPurchaseLots] = useState<PurchaseLot[]>([]);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const getTruckNo = (slip: LoadingSlip) => String(slip.truckNo || trucks.find((truck) => truck.id === slip.truckId)?.truckNo || "-").trim() || "-";

  // Each slip's summary worked out once and shared by the filters and the list.
  const summaryBySlip = useMemo(() => {
    const map = new Map<LoadingSlip, ReturnType<typeof summarizeLoadingSlip>>();
    loadingSlips.forEach((slip) => map.set(slip, summarizeLoadingSlip({ slip, plans, orders, companies, resolveOrderItem })));
    return map;
  }, [loadingSlips, plans, orders, companies, resolveOrderItem]);
  const getSummary = (slip: LoadingSlip) => summaryBySlip.get(slip) || summarizeLoadingSlip({ slip, plans, orders, companies, resolveOrderItem });

  const companyOptions = useMemo(() => {
    const names = new Set<string>();
    loadingSlips.forEach((slip) => {
      getSummary(slip).companyNames.forEach((name) => {
        if (name) names.add(name);
      });
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).map((name) => ({ value: name, label: name }));
  }, [loadingSlips, summaryBySlip]);

  const erpOptions = useMemo(() => {
    const codes = new Set<string>();
    loadingSlips.forEach((slip) => {
      getSummary(slip).erpCodes.forEach((code) => {
        if (code) codes.add(code);
      });
    });
    return Array.from(codes).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).map((code) => ({ value: code, label: code }));
  }, [loadingSlips, summaryBySlip]);

  const itemOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; searchText: string }>();
    loadingSlips.forEach((slip) => {
      getSummary(slip).lineContexts.forEach((ctx) => {
        const itemName = String(ctx.itemName || "").trim();
        const erp = String(ctx.erpCode || "").trim();
        const key = itemName || erp ? `${itemName}::${erp}` : "";
        if (!key || map.has(key)) return;
        const label = !itemName ? erp : !erp || itemName.toLowerCase().includes(erp.toLowerCase()) ? itemName : `${itemName} - ${erp}`;
        map.set(key, { value: key, label, searchText: `${itemName} ${erp}` });
      });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [loadingSlips, summaryBySlip]);
  // Slip rows with their search text (visible columns: Slip No, Source, Status,
  // Date, Truck, Firm, Company, Item, ERP, Job No / Load Qty, Total Qty), built
  // once per data change.
  const slipRows = useMemo(() => {
    const orderById = new Map(orders.map((order) => [order.id, order]));
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    return loadingSlips.map((slip) => {
      const totalQty = slip.lines.reduce((sum, line) => sum + Number(line.loadedQty || 0), 0);
      const summary = getSummary(slip);
      const linkedPlan = slip.lines.map((line) => planById.get(String(line.dispatchPlanId || ""))).find(Boolean);
      const orderFirmId = linkedPlan ? String(orderById.get(linkedPlan.orderId)?.firmId || "").trim() : "";
      return {
        ...slip,
        totalQty,
        itemNames: summary.itemNames.join(", "),
        companyNames: summary.companyNames.join(", "),
        firmId: String(orderFirmId || slip.orderFirmId || slip.firmId || linkedPlan?.orderFirmId || linkedPlan?.firmId || ""),
        erpCodes: summary.erpCodes.join(", "),
        itemKeys: summary.lineContexts.map((ctx) => `${ctx.itemName || ""}::${ctx.erpCode || ""}`),
        loadingSourceLabel: isDirectLoadingSlip(slip) ? "Direct" : "Dispatch Plan",
        truckNo: getTruckNo(slip),
      };
    }).map((slip) => {
      const jobAllocations = slip.lines.flatMap((line) => line.allocations || []).filter((allocation) => allocation.sourceType === "job");
      const searchText = rowSearchText([
        slip.slipNo,
        slip.loadingSourceLabel,
        slip.status === "Cancelled" ? "Cancelled" : slip.invoiceId ? "Invoiced" : "Not Invoiced",
        formatDate(slip.date),
        slip.truckNo || "-",
        getFirmDisplayNameById(slip.firmId, firms),
        slip.companyNames,
        slip.itemNames,
        slip.erpCodes,
        isDirectLoadingSlip(slip) ? "Direct Loading" : jobAllocations.map((allocation) => [`Job No: ${allocation.jobNo || allocation.jobId || "-"}`, allocation.jobNo || allocation.jobId, Number(allocation.qty || 0)]),
        slip.totalQty,
      ]);
      const statusLabel = slip.status === "Cancelled" ? "Cancelled" : slip.invoiceId ? "Invoiced" : "Not Invoiced";
      const when = new Date(String(slip.date || ""));
      const day = isNaN(when.getTime()) ? "" : `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
      return { ...slip, searchText, statusLabel, day };
    });
  }, [loadingSlips, plans, orders, firms, summaryBySlip, trucks]);

  const processedSlips = useMemo(() => {
    const words = searchWords(searchTerm);
    return slipRows.filter(slip => {
      const matchesSearch = matchesTableSearch(slip.searchText, words);
      const matchesCompany = !companyFilter || slip.companyNames.includes(companyFilter);
      const matchesErp = !erpFilter || slip.erpCodes.includes(erpFilter);
      const matchesItem = !itemFilter || slip.itemKeys.includes(itemFilter);
      const matchesFirm = !firmFilter || slip.firmId === firmFilter;
      const matchesSource = !sourceFilter || slip.loadingSourceLabel === sourceFilter;
      const matchesStatus = !statusFilter || slip.statusLabel === statusFilter;
      const matchesFrom = !fromDate || (Boolean(slip.day) && slip.day >= fromDate);
      const matchesTo = !toDate || (Boolean(slip.day) && slip.day <= toDate);

      return matchesSearch && matchesCompany && matchesErp && matchesItem && matchesFirm && matchesSource && matchesStatus && matchesFrom && matchesTo;
    }).sort((a, b) => {
      const slipNoDiff = getSlipNoSortValue(b.slipNo) - getSlipNoSortValue(a.slipNo);
      if (slipNoDiff !== 0) return slipNoDiff;

      const textDiff = String(b.slipNo || "").localeCompare(String(a.slipNo || ""), undefined, {
        numeric: true,
        sensitivity: "base",
      });
      if (textDiff !== 0) return textDiff;

      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });
  }, [slipRows, searchTerm, companyFilter, erpFilter, itemFilter, firmFilter, sourceFilter, statusFilter, fromDate, toDate]);

  const { sorted: sortedSlips, sort, toggle: toggleSort } = useTableSort(processedSlips, (slip, key) => {
    switch (key) {
      case "slipNo": return slip.slipNo || "";
      case "source": return slip.loadingSourceLabel;
      case "status": return slip.status === "Cancelled" ? "Cancelled" : slip.invoiceId ? "Invoiced" : "Not Invoiced";
      case "date": return slip.date || "";
      case "truckNo": return slip.truckNo || "";
      case "firmName": return getFirmDisplayNameById(slip.firmId, firms) || "";
      case "companyNames": return slip.companyNames;
      case "itemNames": return slip.itemNames;
      case "erpCodes": return slip.erpCodes;
      case "totalQty": return slip.totalQty;
      default: return "";
    }
  }, [firms]);

  // Totals of every slip matching the current filters (all pages); cancelled slips are not counted in the qty.
  const filterTotals = useMemo(() => {
    const totals = { slips: 0, qty: 0, invoicedQty: 0, notInvoicedQty: 0, cancelled: 0 };
    sortedSlips.forEach((slip) => {
      if (slip.status === "Cancelled") { totals.cancelled += 1; return; }
      const qty = Number(slip.totalQty || 0);
      totals.slips += 1;
      totals.qty += qty;
      if (slip.invoiceId) totals.invoicedQty += qty; else totals.notInvoicedQty += qty;
    });
    return totals;
  }, [sortedSlips]);

  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedSlips,
  } = useClientPagination(sortedSlips, 25);

  const handleDownloadPdf = async (slip: LoadingSlip) => {
    setIsDownloading(slip.id);
    try {
      const orgSetting = settings[0];
      await downloadLoadingSlipPdf({
        slip,
        setting: orgSetting,
        trucks,
        plans,
        orders,
        npdItems,
        companies
      });
      // An edited slip reaches Pending Invoicing only after its PDF is downloaded again.
      const stored = loadingSlips.find((row) => row.id === slip.id);
      if (stored?.pdfRedownloadRequired === "Yes") {
        await setLoadingSlips((prev) => prev.map((row) => row.id === slip.id ? { ...row, pdfRedownloadRequired: "No" } : row));
      }
    } catch (err) {
      console.error("Failed to download PDF:", err);
      alert("Failed to generate PDF. Please check console for details.");
    } finally {
      setIsDownloading(null);
    }
  };

  const stockSourceRef = (source?: string): "FG Stock" | "PHP Stock" | "PLATE Stock" | "MATERIAL Stock" => {
    const value = String(source || "FG").toUpperCase();
    return value === "PHP" ? "PHP Stock" : value === "PLATE" ? "PLATE Stock" : value === "MATERIAL" ? "MATERIAL Stock" : "FG Stock";
  };

  const getSlipLines = (slip: LoadingSlip) =>
    slip.lines.map((line) => {
      const context = resolveLoadingSlipLineContext({ slip, line, plans, orders, companies, resolveOrderItem });
      const plannedQty = Number(context.plan?.plannedQty || 0);
      const cancelledQty = Number(context.plan?.canceledQty || 0);
      const maxAllowed = context.isDirect ? Number.MAX_SAFE_INTEGER : Math.max(0, plannedQty - cancelledQty);
      return {
        ...line,
        ...context,
        plannedQty,
        maxAllowed,
      };
    });

  const toggleSlip = (id: string) => {
    setExpandedSlipIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startEdit = (slip: LoadingSlip) => {
    if (slip.status === "Cancelled") {
      alert("Cancelled slip cannot be edited.");
      return;
    }
    if (slip.invoiceId) {
      alert("Invoiced loading slips cannot be edited.");
      return;
    }
    setEditingSlipIds((prev) => new Set(prev).add(slip.id));
    const draft: LoadingSlip = JSON.parse(JSON.stringify(slip));
    // Give every dispatch-plan line an FG Stock box (0 = not used; dropped on save).
    if (!isDirectLoadingSlip(draft)) {
      draft.lines = (draft.lines || []).map((line) => {
        if ((line.allocations || []).some((a) => a.sourceType === "opening_stock")) return line;
        // Plans may still be loading here, so only the line itself decides; the firm is filled on save.
        if (!String(line.dispatchPlanId || "").trim()) return line;
        const sourceRef = stockSourceRef(line.itemSource);
        return { ...line, allocations: [...(line.allocations || []), { sourceType: "opening_stock", sourceRef, qty: 0 }] };
      });
    }
    setDraftBySlipId((prev) => ({ ...prev, [slip.id]: draft }));
    setExpandedSlipIds((prev) => new Set(prev).add(slip.id));
    // Add a 0 box for each FG Purchase lot of the line's item with stock left (dropped on save if 0).
    if (!isDirectLoadingSlip(draft)) {
      void fetchPurchaseLots().then((lots) => {
        setPurchaseLots(lots);
        const slipFirm = String(slip.firmId || (slip as any).orderFirmId || "").trim();
        setDraftBySlipId((prev) => {
          const current = prev[slip.id];
          if (!current) return prev;
          const lines = (current.lines || []).map((line) => {
            if (String(line.itemSource || "FG").toUpperCase() !== "FG" || !String(line.dispatchPlanId || "").trim()) return line;
            const erp = String(line.erpCode || "").trim();
            const have = new Set((line.allocations || []).filter((a) => a.sourceType === "purchase").map((a: any) => String(a.mrrNo)));
            const extra = lots
              .filter((lot) => lot.erp === erp && lot.balance > 0.0001 && !have.has(lot.mrrNo) && (!lot.firmId || !slipFirm || lot.firmId === slipFirm))
              .map((lot) => ({ sourceType: "purchase" as const, mrrId: lot.mrrId, mrrNo: lot.mrrNo, sourceRef: `Purchase ${lot.mrrNo}`, qty: 0, sourceFirmId: lot.firmId || undefined }));
            return extra.length ? { ...line, allocations: [...(line.allocations || []), ...extra] } : line;
          });
          return { ...prev, [slip.id]: { ...current, lines } };
        });
      });
    }
  };

  const cancelEdit = (slipId: string) => {
    setEditingSlipIds((prev) => {
      const next = new Set(prev);
      next.delete(slipId);
      return next;
    });
    setDraftBySlipId((prev) => {
      const next = { ...prev };
      delete next[slipId];
      return next;
    });
  };

  const getAllocationTotal = (allocations?: LoadingSlipAllocation[]) =>
    (allocations || []).reduce((sum, a) => sum + Number(a.qty || 0), 0);

  const validateSlipDraft = (draft: LoadingSlip) => {
    const errors: string[] = [];
    const lines = getSlipLines(draft);
    const allocationLimitError = getJobLoadingSlipLimitError(lines.flatMap((line) => line.allocations || []), loadingSlips, draft.id);
    if (allocationLimitError) errors.push(allocationLimitError);
    const original = loadingSlips.find((slip) => slip.id === draft.id);
    const jobTotals = (slipLines: Array<{ allocations?: LoadingSlipAllocation[] }>) => {
      const totals = new Map<string, { qty: number; jobNo: string }>();
      slipLines.flatMap((line) => line.allocations || []).forEach((allocation) => {
        if (allocation.sourceType !== "job") return;
        const current = totals.get(allocation.jobId) || { qty: 0, jobNo: allocation.jobNo };
        totals.set(allocation.jobId, { qty: current.qty + Number(allocation.qty || 0), jobNo: allocation.jobNo });
      });
      return totals;
    };
    const before = jobTotals(original?.lines || []);
    jobTotals(lines).forEach(({ qty, jobNo }, jobId) => {
      const atWorker = atJobWorkerByJobId.get(jobId) || 0;
      if (atWorker > 0 && qty > (before.get(jobId)?.qty || 0) + 0.0001) {
        errors.push(`Job ${jobNo}: ${atWorker.toLocaleString()} pcs are at the job worker (Job Work gate pass). Loaded qty for this job cannot be increased until they return.`);
      }
    });
    (draft.jobWastage || []).forEach((row) => {
      if (Number(row.qty || 0) < 0) errors.push(`Job ${row.jobNo}: Loading wastage cannot be negative.`);
    });
    // Printing Complete: this slip's load + wastage, plus every other active
    // slip's, cannot exceed the job's printed quantity.
    const slipJobTotals = new Map<string, { jobNo: string; qty: number }>();
    lines.flatMap((line) => line.allocations || []).forEach((allocation: any) => {
      if (allocation.sourceType !== "job" || !allocation.jobId) return;
      const current = slipJobTotals.get(allocation.jobId) || { jobNo: allocation.jobNo, qty: 0 };
      slipJobTotals.set(allocation.jobId, { jobNo: current.jobNo, qty: current.qty + Number(allocation.qty || 0) });
    });
    (draft.jobWastage || []).forEach((row) => {
      const current = slipJobTotals.get(row.jobId) || { jobNo: row.jobNo, qty: 0 };
      slipJobTotals.set(row.jobId, { jobNo: current.jobNo, qty: current.qty + Number(row.qty || 0) });
    });
    slipJobTotals.forEach(({ jobNo, qty }, jobId) => {
      const printing = printingByJobId.get(String(jobId).trim());
      if (!printing?.complete) return;
      let others = 0;
      loadingSlips.forEach((other) => {
        if (other.id === draft.id || String(other.status || "").toLowerCase() === "cancelled") return;
        (other.lines || []).forEach((line) => (line.allocations || []).forEach((allocation: any) => {
          if (allocation.sourceType === "job" && allocation.jobId === jobId) others += Number(allocation.qty || 0);
        }));
        (other.jobWastage || []).forEach((row) => { if (row.jobId === jobId) others += Number(row.qty || 0); });
      });
      if (others + qty > printing.printed + 0.0001) {
        errors.push(`Job ${jobNo}: Printing is Complete. Printed ${printing.printed.toLocaleString()}, on other slips (loaded + wastage) ${others.toLocaleString()}, so this slip can have at most ${Math.max(0, printing.printed - others).toLocaleString()} loaded + wastage. You entered ${qty.toLocaleString()}.`);
      }
    });
    lines.forEach((line, index) => {
      const loadedQty = Number(line.loadedQty || 0);
      if (loadedQty < 0) errors.push(`Line ${index + 1}: Loaded qty cannot be negative.`);
      if (!line.isDirect && loadedQty > line.maxAllowed) errors.push(`Line ${index + 1}: Loaded qty cannot exceed ${line.maxAllowed}.`);
      if (!line.isDirect) {
        const allocTotal = getAllocationTotal(line.allocations);
        if (Math.abs(allocTotal - loadedQty) > 0.0001) errors.push(`Line ${index + 1}: Allocations must equal Loaded qty.`);
        (line.allocations || []).forEach((a) => {
          if (Number(a.qty || 0) < 0) errors.push(`Line ${index + 1}: Allocation qty cannot be negative.`);
        });
      }
    });
    return errors;
  };

  const saveEdit = async (slipId: string) => {
    const original = loadingSlips.find((s) => s.id === slipId);
    const draft = draftBySlipId[slipId];
    if (!original || !draft) return;
    if (original.status === "Cancelled") {
      alert("Cancelled slip cannot be edited.");
      return;
    }

    const errors = validateSlipDraft(draft);
    if (errors.length > 0) {
      alert(errors[0]);
      return;
    }

    const now = new Date().toISOString();
    const direct = isDirectLoadingSlip(original);

    if (original.invoiceId && !direct) {
      const invoice = invoices.find((inv) => inv.id === original.invoiceId);
      if (!invoice) {
        alert("Linked invoice not found. Cannot save changes.");
        return;
      }
    }

    const originalByPlan = new Map(original.lines.map((l) => [l.dispatchPlanId, Number(l.loadedQty || 0)]));
    const draftByPlan = new Map(draft.lines.map((l) => [l.dispatchPlanId, Number(l.loadedQty || 0)]));
    const allPlanIds = new Set<string>([...originalByPlan.keys(), ...draftByPlan.keys()]);
    const phpDetails = buildLinkedLoadingDetailsFromSlip({
      slip: draft,
      source: "PHP",
      plans,
      orders,
      resolveOrderItem,
      sourceItems: itemsBySource.PHP || [],
      existingDetails: draft.phpDetails,
    });
    const plateDetails = buildLinkedLoadingDetailsFromSlip({
      slip: draft,
      source: "PLATE",
      plans,
      orders,
      resolveOrderItem,
      sourceItems: itemsBySource.PLATE || [],
      existingDetails: draft.plateDetails,
    });
    const syncedDraft: LoadingSlip = {
      ...draft,
      // An FG Stock box left at 0 is not saved as an allocation.
      lines: draft.lines.map((l) => {
        const context = resolveLoadingSlipLineContext({ slip: draft, line: l, plans, orders, companies, resolveOrderItem });
        const sourceRef = stockSourceRef(context.itemSource);
        const firmId = String((context.order as any)?.firmId || "");
        const firm = firms.find((f) => f.id === firmId);
        return {
          ...l,
          allocations: (l.allocations || [])
            .filter((a) => (a.sourceType !== "opening_stock" && a.sourceType !== "purchase") || Number(a.qty || 0) > 0)
            .map((a) => {
              if (a.sourceType !== "opening_stock" || a.sourceFirmId) return a;
              return { ...a, sourceRef, ...(sourceRef === "FG Stock" && firmId ? { sourceFirmId: firmId, sourceFirmName: firm?.firmName } : {}) };
            }),
        };
      }),
      phpDetails,
      plateDetails,
      jobWastage: (draft.jobWastage || []).filter((row) => Number(row.qty || 0) > 0),
      // Not invoiced yet: the corrected PDF must be downloaded before invoicing.
      ...(!original.invoiceId && !direct ? { pdfRedownloadRequired: "Yes" } : {}),
      // A change to job qty or loading wastage undoes the wastage / Pending FG
      // ticks: the slip goes back to Pending Loading Wastage.
      ...(!original.invoiceId && jobFiguresSignature(original) !== jobFiguresSignature(draft)
        ? { jobConfirmations: parseJobConfirmations(original).map((row) => ({ jobId: row.jobId, jobNo: row.jobNo, printingCompleteAtLoading: row.printingCompleteAtLoading })) }
        : {}),
    };
    // Stock (physical count + movements since) cannot go below zero, FG and linked PHP / Plate.
    const stockMessage = await checkLiveStock("loading_slips", [syncedDraft]);
    if (stockMessage) {
      alert(stockMessage);
      return;
    }

    if (!direct) {
      await setPlans((prev) =>
        prev.map((plan) => {
          if (!allPlanIds.has(plan.id)) return plan;
          const delta = (draftByPlan.get(plan.id) || 0) - (originalByPlan.get(plan.id) || 0);
          if (Math.abs(delta) < 0.0001) return plan;
          return { ...plan, loadedQty: Math.max(0, Number(plan.loadedQty || 0) + delta), updateTimestamp: now, updatedBy: "System User" };
        })
      );
    }

    await setLoadingSlips((prev) =>
      prev.map((s) =>
        s.id === slipId ? { ...syncedDraft, updatedBy: "System User", updateTimestamp: now } : s
      )
    );
    // The FG slip is already saved here. If its linked PHP / Plate slip fails, say so
    // plainly and carry on: the FG slip must not be reported as not saved.
    try {
      await setPhpLoadingSlips((prev) => upsertFgLinkedChildSlip({ prevSlips: prev, parentSlip: syncedDraft, details: phpDetails, source: "PHP" }));
      await setPlateLoadingSlips((prev) => upsertFgLinkedChildSlip({ prevSlips: prev, parentSlip: syncedDraft, details: plateDetails, source: "PLATE" }));
    } catch (linkedErr) {
      console.error("Linked PHP / Plate slip save failed:", linkedErr);
      alert(`Loading slip was saved, but its linked PHP / Plate slip could not be saved.${linkedErr instanceof Error && linkedErr.message ? `\n\n${linkedErr.message}` : ""}\n\nPlease tell Admin.`);
    }

    if (original.invoiceId && !direct) {
      const invoiceId = original.invoiceId;
      const invoice = invoices.find((inv) => inv.id === invoiceId);
      if (!invoice) return;

      const isInterState = (companies.find((c) => c.id === invoice.companyId)?.gstSupplyType || "INTRA_STATE") === "INTER_STATE";

      const qtyByItemId = new Map<string, number>();
      draft.lines.forEach((line) => {
        const plan = plans.find((p) => p.id === line.dispatchPlanId);
        const order = orders.find((o) => o.id === plan?.orderId);
        if (!order?.itemId) return;
        qtyByItemId.set(order.itemId, (qtyByItemId.get(order.itemId) || 0) + Number(line.loadedQty || 0));
      });

      const hadSlipLineItems = invoiceLineItems.some((li) => li.invoiceId === invoiceId && li.loadingSlipId === slipId);

      const nextInvoiceLineItems = invoiceLineItems
        .map((li) => {
          if (li.invoiceId !== invoiceId || li.loadingSlipId !== slipId) return li;
          const nextQty = Number(qtyByItemId.get(li.itemId) || 0);
          const nextAmount = nextQty * Number(li.rate || 0);
          const taxAmount = (nextAmount * Number(li.gstRate || 0)) / 100;
          return {
            ...li,
            qty: nextQty,
            amount: nextAmount,
            cgst: isInterState ? 0 : taxAmount / 2,
            sgst: isInterState ? 0 : taxAmount / 2,
            igst: isInterState ? taxAmount : 0,
          };
        })
        .filter((li) => !(li.invoiceId === invoiceId && li.loadingSlipId === slipId && Number(li.qty || 0) <= 0));

      await setInvoiceLineItems(nextInvoiceLineItems);

      const allForInvoice = nextInvoiceLineItems.filter((li) => li.invoiceId === invoiceId);
      const totals = allForInvoice.reduce(
        (acc, li) => {
          acc.totalBeforeGst += Number(li.amount || 0);
          acc.cgst += Number(li.cgst || 0);
          acc.sgst += Number(li.sgst || 0);
          acc.igst += Number(li.igst || 0);
          return acc;
        },
        { totalBeforeGst: 0, cgst: 0, sgst: 0, igst: 0 }
      );

      const roundOff = Number(invoice.roundOff || 0);
      const otherCharges = Number(invoice.otherCharges || 0);
      const nextTotalAfterGst = totals.totalBeforeGst + totals.cgst + totals.sgst + totals.igst;

      await setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoiceId
            ? {
                ...inv,
                totalBeforeGst: totals.totalBeforeGst,
                cgst: totals.cgst,
                sgst: totals.sgst,
                igst: totals.igst,
                totalAfterGst: nextTotalAfterGst,
                otherCharges,
                roundOff,
                updatedBy: "System User",
                updateTimestamp: now,
              }
            : inv
        )
      );

      if (!hadSlipLineItems) {
        alert("Saved. Note: no existing invoice line items were found for this slip; invoice totals were recomputed from remaining items.");
      }
    }

    cancelEdit(slipId);
    setFocusSaved(true);
    onFocusSaved?.(original, syncedDraft);
  };

  const cancelSlip = async (slip: LoadingSlip) => {
    if (slip.invoiceId) {
      alert("Cannot cancel a slip after invoice is created.");
      return;
    }
    if (slip.status === "Cancelled") return;

    const reason = window.prompt("Cancel reason (optional)") || "";
    const confirmed = await confirm(isDirectLoadingSlip(slip) ? "Cancel this direct loading slip? Linked PHP/Plate child slips will also be cancelled." : "Cancel this loading slip? This will reverse loaded qty from dispatch plans.");
    if (!confirmed) return;

    const now = new Date().toISOString();
    if (!isDirectLoadingSlip(slip)) {
      const byPlan = new Map(slip.lines.map((l) => [l.dispatchPlanId, Number(l.loadedQty || 0)]));
      await setPlans((prev) =>
        prev.map((plan) => {
          if (!byPlan.has(plan.id)) return plan;
          const qty = byPlan.get(plan.id) || 0;
          return { ...plan, loadedQty: Math.max(0, Number(plan.loadedQty || 0) - qty), updateTimestamp: now, updatedBy: "System User" };
        })
      );
    }

    await setLoadingSlips((prev) =>
      prev.map((row) =>
        row.id === slip.id
          ? { ...row, status: "Cancelled" as const, cancelReason: reason, cancelledAt: now, cancelledBy: "System User", updatedBy: "System User", updateTimestamp: now }
          : row
      )
    );
    await setPhpLoadingSlips((prev) =>
      prev.map((row) =>
        String(row.fgLoadingId || "").trim() === slip.id
          ? { ...row, status: "Cancelled" as const, cancelReason: reason || "Cancelled from parent FG loading slip", cancelledAt: now, cancelledBy: "System User", updatedBy: "System User", updateTimestamp: now }
          : row
      )
    );
    await setPlateLoadingSlips((prev) =>
      prev.map((row) =>
        String(row.fgLoadingId || "").trim() === slip.id
          ? { ...row, status: "Cancelled" as const, cancelReason: reason || "Cancelled from parent FG loading slip", cancelledAt: now, cancelledBy: "System User", updatedBy: "System User", updateTimestamp: now }
          : row
      )
    );
  };



  const renderSlipDetails = (slip: (typeof paginatedSlips)[number]) => {
    const draft = draftBySlipId[slip.id] || slip;
    const isEditing = editingSlipIds.has(slip.id);
    const lines = getSlipLines(draft);
    return (
    <div className="rounded border border-black overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-3 border-b border-black">
        <div className="text-sm font-bold text-black">
          Slip {slip.slipNo} - Date {formatDate(slip.date)}
          {slip.pdfRedownloadRequired === "Yes" && !slip.invoiceId ? (
            <span className="ml-2 rounded bg-amber-200 px-2 py-0.5 text-[11px] font-black text-amber-900" title="The slip was edited. Download the PDF again; until then it does not appear in Pending Invoicing.">Edited: download PDF again before invoicing</span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {canManage && slip.status !== "Cancelled" ? (
            isEditing ? (
              <>
                {canManage ? <button
                  type="button"
                  onClick={() => void saveEdit(slip.id).catch((err) => alert(`Loading slip was not saved.${err instanceof Error && err.message ? `\n\n${err.message}` : ""}`))}
                  className="px-3 py-1.5 text-xs font-bold border border-black rounded bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Save
                </button> : null}
                <button
                  type="button"
                  onClick={() => cancelEdit(slip.id)}
                  className="px-3 py-1.5 text-xs font-bold border border-black rounded bg-white hover:bg-slate-100"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => startEdit(slip)}
                  className="px-3 py-1.5 text-xs font-bold border border-black rounded bg-white hover:bg-slate-100"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void cancelSlip(slip)}
                  className="px-3 py-1.5 text-xs font-bold border border-red-700 rounded bg-red-100 text-red-800 hover:bg-red-200"
                >
                  Cancel Slip
                </button>
              </>
            )
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-black border-collapse">
          <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
            <tr className="divide-x divide-black">
              <th className="px-4 py-2 text-left text-xs font-bold uppercase border border-black">Company</th>
              <th className="px-4 py-2 text-left text-xs font-bold uppercase border border-black">Order No</th>
              <th className="px-4 py-2 text-left text-xs font-bold uppercase border border-black">Item</th>
              <th className="px-4 py-2 text-right text-xs font-bold uppercase border border-black">Planned</th>
              <th className="px-4 py-2 text-right text-xs font-bold uppercase border border-black">Loaded</th>
              <th className="px-4 py-2 text-left text-xs font-bold uppercase border border-black">Job No / Load Qty</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black bg-white">
            {lines.map((line, idx) => {
              const loadedValue = Number(line.loadedQty || 0);
              const allocTotal = getAllocationTotal(line.allocations);
              const balanced = line.isDirect || Math.abs(allocTotal - loadedValue) < 0.0001;
              return (
                <tr key={`${slip.id}-${idx}`} className="divide-x divide-black">
                  <td className="px-4 py-3 text-xs border border-black">{line.companyName}</td>
                  <td className="px-4 py-3 text-xs border border-black">{line.orderNo}</td>
                  <td className="px-4 py-3 text-xs border border-black">{line.itemName}</td>
                  <td className="px-4 py-3 text-xs text-right border border-black">{line.isDirect ? "-" : Number(line.plannedQty || 0).toLocaleString()}</td>
                  <td className="px-4 py-3 text-xs text-right border border-black" style={{ minWidth: "8.5rem" }}>
                    {isEditing ? (
                      <input
                        type="number"
                        min={0}
                        max={line.maxAllowed}
                        value={loadedValue}
                        onChange={(e) => {
                          const next = e.target.value === "" ? 0 : Math.max(0, Math.min(Number(e.target.value), line.maxAllowed));
                          setDraftBySlipId((prev) => {
                            const draftSlip = prev[slip.id];
                            if (!draftSlip) return prev;
                            const nextSlip: LoadingSlip = JSON.parse(JSON.stringify(draftSlip));
                            const lineToUpdate = nextSlip.lines.find((l) => l.dispatchPlanId === line.dispatchPlanId);
                            if (lineToUpdate) lineToUpdate.loadedQty = next;
                            return { ...prev, [slip.id]: nextSlip };
                          });
                        }}
                        className="w-24 rounded border border-black bg-yellow-200 px-2 py-1 text-xs text-right font-bold"
                      />
                    ) : (
                      <span className="font-bold text-indigo-700">{loadedValue.toLocaleString()}</span>
                    )}
                    {!balanced ? <div className="text-[10px] font-bold text-red-600">Alloc != Loaded</div> : null}
                  </td>
                  <td className="px-4 py-3 text-xs border border-black">
                    {line.isDirect ? (
                      <span className="font-bold text-sky-700">Direct Loading</span>
                    ) : Array.isArray(line.allocations) && line.allocations.length > 0 ? (
                      <div style={{ display: "grid", gridTemplateColumns: "max-content 6.5rem", columnGap: "0.75rem", rowGap: "0.35rem", alignItems: "center", minWidth: "17rem", textAlign: "left", justifyItems: "stretch" }}>
                        {line.allocations.map((a, aidx) => (
                          <React.Fragment key={aidx}>
                            <span style={{ whiteSpace: "nowrap", textAlign: "left", justifySelf: "start" }} className={a.sourceType === "job" ? "font-bold" : a.sourceType === "purchase" ? "font-bold text-violet-800" : "font-bold text-emerald-800"}>{a.sourceType === "job" ? `Job No: ${a.jobNo}` : (a as any).sourceRef}{a.sourceType === "purchase" && isEditing ? (() => { const lot = purchaseLots.find((row) => row.mrrNo === (a as any).mrrNo && row.erp === String(line.erpCode || "").trim()); return lot ? <span className="ml-1 text-[10px] font-semibold text-slate-500">({lot.balance.toLocaleString()} left)</span> : null; })() : null}</span>
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                placeholder="0"
                                value={(a.sourceType === "opening_stock" || a.sourceType === "purchase") && !Number(a.qty || 0) ? "" : Number(a.qty || 0)}
                                onChange={(e) => {
                                  const rawQty = e.target.value === "" ? 0 : Math.max(0, Number(e.target.value));
                                  const nextQty = rawQty;
                                  setDraftBySlipId((prev) => {
                                    const draftSlip = prev[slip.id];
                                    if (!draftSlip) return prev;
                                    const nextSlip: LoadingSlip = JSON.parse(JSON.stringify(draftSlip));
                                    const lineToUpdate = nextSlip.lines.find((l) => l.dispatchPlanId === line.dispatchPlanId);
                                    if (lineToUpdate?.allocations?.[aidx]) lineToUpdate.allocations[aidx].qty = nextQty as any;
                                    return { ...prev, [slip.id]: nextSlip };
                                  });
                                }}
                                className={`w-full rounded border px-2 py-1 text-xs text-right font-bold ${a.sourceType === "opening_stock" ? "border-emerald-600 bg-emerald-50" : a.sourceType === "purchase" ? "border-violet-600 bg-violet-50" : "border-black bg-yellow-200"}`}
                              />
                            ) : (
                              <span className="text-slate-700">Load Qty: {Number(a.qty || 0).toLocaleString()}</span>
                            )}
                          </React.Fragment>
                        ))}
                        {isEditing ? (
                          <>
                            <span style={{ textAlign: "left" }} className={`border-t border-black pt-1 font-black ${balanced ? "text-slate-700" : "text-red-700"}`}>Total (Loaded {loadedValue.toLocaleString()})</span>
                            <span style={{ textAlign: "right" }} className={`border-t border-black pt-1 text-right font-black ${balanced ? "text-slate-700" : "text-red-700"}`}>{allocTotal.toLocaleString()}</span>
                          </>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-slate-500">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {(() => {
        // Loading wastage per FG job on this slip.
        const jobsOnSlip = new Map<string, string>();
        lines.forEach((line) => (line.allocations || []).forEach((a: any) => {
          if (a.sourceType === "job" && a.jobId) jobsOnSlip.set(String(a.jobId), String(a.jobNo || a.jobId));
        }));
        (draft.jobWastage || []).forEach((row) => jobsOnSlip.set(row.jobId, row.jobNo));
        if (!jobsOnSlip.size) return null;
        const wastageFor = (jobId: string) => Number((draft.jobWastage || []).find((row) => row.jobId === jobId)?.qty || 0);
        const totalWastage = Array.from(jobsOnSlip.keys()).reduce((sum, jobId) => sum + wastageFor(jobId), 0);
        if (!isEditing && totalWastage <= 0) return null;
        return (
          <div className="border-t border-black bg-rose-50/40 px-4 py-3">
            <div className="mb-2 text-xs font-black uppercase tracking-wide text-rose-800">Loading Wastage</div>
            <div className="flex flex-wrap gap-4">
              {Array.from(jobsOnSlip.entries()).map(([jobId, jobNo]) => (
                <label key={jobId} className="flex items-center gap-2 text-xs font-bold text-black">
                  Job No: {jobNo}
                  {isEditing ? (
                    <input
                      type="number"
                      min={0}
                      value={wastageFor(jobId) || ""}
                      onChange={(e) => {
                        const nextQty = e.target.value === "" ? 0 : Math.max(0, Number(e.target.value) || 0);
                        setDraftBySlipId((prev) => {
                          const draftSlip = prev[slip.id];
                          if (!draftSlip) return prev;
                          const nextSlip: LoadingSlip = JSON.parse(JSON.stringify(draftSlip));
                          const rows = (nextSlip.jobWastage || []).filter((row) => row.jobId !== jobId);
                          if (nextQty > 0) rows.push({ jobId, jobNo, qty: nextQty });
                          nextSlip.jobWastage = rows;
                          return { ...prev, [slip.id]: nextSlip };
                        });
                      }}
                      className="w-20 rounded border border-rose-400 bg-white px-2 py-1 text-right text-xs font-bold"
                    />
                  ) : (
                    <span className="text-rose-800">{wastageFor(jobId).toLocaleString()}</span>
                  )}
                </label>
              ))}
            </div>
          </div>
        );
      })()}

      {slip.status !== "Cancelled" && isEditing ? (
        <div className="flex justify-end gap-3 border-t border-black bg-slate-50 px-4 py-3">
          <button
            type="button"
            onClick={() => cancelEdit(slip.id)}
            className="px-3 py-1.5 text-xs font-bold border border-black rounded bg-white hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void saveEdit(slip.id).catch((err) => alert(`Loading slip was not saved.${err instanceof Error && err.message ? `\n\n${err.message}` : ""}`))}
            className="px-3 py-1.5 text-xs font-bold border border-black rounded bg-emerald-600 text-white hover:bg-emerald-700"
          >
            Save
          </button>
        </div>
      ) : null}
    </div>
    );
  };

  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const DATE_INPUT = "h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold";
  const hasFilters = Boolean(searchTerm.trim() || companyFilter || erpFilter || itemFilter || firmFilter || sourceFilter || statusFilter || fromDate || toDate);
  const clearFilters = () => { setSearchTerm(""); setCompanyFilter(""); setErpFilter(""); setItemFilter(""); setFirmFilter(""); setSourceFilter(""); setStatusFilter(""); setFromDate(""); setToDate(""); };
  const firmOptions = Array.from(new Set(slipRows.map((slip) => slip.firmId).filter(Boolean)))
    .map((id) => ({ value: id, label: getFirmDisplayNameById(id, firms) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const STATUS_OPTIONS = ["Invoiced", "Not Invoiced", "Cancelled"].map((value) => ({ value, label: value }));
  const SOURCE_OPTIONS = ["Dispatch Plan", "Direct"].map((value) => ({ value, label: value }));
  const statusBadge = (slip: (typeof paginatedSlips)[number]) => (
    <span className={`whitespace-nowrap rounded border px-2 py-0.5 text-[10px] font-black uppercase ${slip.statusLabel === "Cancelled" ? "border-red-700 bg-red-100 text-red-800" : slip.statusLabel === "Invoiced" ? "border-emerald-700 bg-emerald-100 text-emerald-800" : "border-slate-300 bg-slate-100 text-slate-700"}`}>{slip.statusLabel}</span>
  );

  const focusSlip = focusSlipId ? slipRows.find((row) => row.id === focusSlipId) : undefined;
  useEffect(() => {
    if (!focusSlip || focusStartedRef.current) return;
    focusStartedRef.current = true;
    if (!focusSlip.invoiceId && focusSlip.status !== "Cancelled") startEdit(focusSlip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSlip?.id]);

  if (focusSlipId) {
    if (!focusSlip) return <div className="p-6 text-sm text-slate-600">Loading slip…</div>;
    const stored = loadingSlips.find((row) => row.id === focusSlip.id);
    const needsPdf = stored?.pdfRedownloadRequired === "Yes" && !stored?.invoiceId;
    return (
      <div className="space-y-3">
        {renderSlipDetails(focusSlip)}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {needsPdf ? <span className="text-xs font-black text-amber-800">Download the updated PDF; until then this slip cannot be invoiced.</span> : focusSaved ? <span className="text-xs font-black text-emerald-700">Saved.</span> : null}
          <button type="button" onClick={() => void handleDownloadPdf(focusSlip)} disabled={isDownloading === focusSlip.id} className="flex items-center gap-2 rounded border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-xs font-bold uppercase text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
            {isDownloading === focusSlip.id ? <Spinner size={14} /> : <Download size={14} />} PDF
          </button>
          {!editingSlipIds.has(focusSlip.id) ? <button type="button" onClick={() => onFocusDone?.()} className="rounded border-2 border-black bg-white px-4 py-1.5 text-xs font-bold hover:bg-slate-100">Close</button> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="border-b border-black pb-3">
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold uppercase tracking-tight text-black">Loading Master</h2>
          <button type="button" onClick={() => setShowAllHistory((v) => !v)} className="rounded border border-black bg-white px-2 py-1 text-[11px] font-bold">{showAllHistory ? "Showing all · Last 3 months only" : "Last 3 months · Load older"}</button></div>
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className={LABEL}>Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Status</span><Select compact value={statusFilter} onChange={setStatusFilter} options={STATUS_OPTIONS} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>Source</span><Select compact value={sourceFilter} onChange={setSourceFilter} options={SOURCE_OPTIONS} placeholder="All" /></div>
          <div className="min-w-0"><span className={LABEL}>ERP</span><Select compact value={erpFilter} onChange={setErpFilter} options={erpOptions} placeholder="All" /></div>
          <div className="col-span-2 min-w-0 md:col-span-1"><span className={LABEL}>Company</span><Select compact value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder="All" /></div>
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

      {!focusSlipId ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded border-2 border-black bg-indigo-50 px-4 py-2 text-xs font-bold text-slate-700">
          <span>Slips: <span className="text-sm font-black text-black">{filterTotals.slips.toLocaleString()}</span></span>
          <span>Total Qty: <span className="text-sm font-black text-indigo-700">{filterTotals.qty.toLocaleString()}</span></span>
          <span>Invoiced: <span className="text-sm font-black text-emerald-700">{filterTotals.invoicedQty.toLocaleString()}</span></span>
          <span>Not Invoiced: <span className="text-sm font-black text-amber-700">{filterTotals.notInvoicedQty.toLocaleString()}</span></span>
          {filterTotals.cancelled ? <span className="text-slate-500">Cancelled slips (not counted): {filterTotals.cancelled}</span> : null}
        </div>
      ) : null}

      {/* Phones: one card per slip; Details opens the lines with Job No / Load Qty. */}
      <div className="space-y-2 md:hidden">
        {paginatedSlips.length === 0 ? (
          <div className="rounded border border-black bg-white p-6 text-center text-sm italic text-slate-500">No loading slips found.</div>
        ) : paginatedSlips.map((slip) => {
          const open = expandedSlipIds.has(slip.id);
          return (
            <div key={slip.id} className="rounded-lg border-2 border-black bg-white p-3 text-black">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-black">{slip.slipNo || "-"}</span>
                {statusBadge(slip)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-slate-700">
                <span>{formatDate(slip.date)}</span><span>·</span><span className="uppercase">{slip.truckNo || "-"}</span><span>·</span><span>{getFirmDisplayNameById(slip.firmId, firms) || "-"}</span>
                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-black uppercase ${isDirectLoadingSlip(slip) ? "border-sky-700 bg-sky-100 text-sky-800" : "border-violet-700 bg-violet-100 text-violet-800"}`}>{slip.loadingSourceLabel}</span>
              </div>
              <div className="mt-1 break-words text-xs font-bold">{slip.companyNames || "-"}</div>
              <div className="break-words text-xs">{slip.itemNames || "-"}{slip.erpCodes ? <span className="text-slate-500"> · {slip.erpCodes}</span> : null}</div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600">Total <span className="text-sm font-black text-indigo-700">{slip.totalQty.toLocaleString()}</span></span>
                <span className="flex items-center gap-2">
                  <button type="button" onClick={() => handleDownloadPdf(slip)} disabled={isDownloading === slip.id} className="flex items-center gap-1 rounded border border-indigo-600 bg-indigo-50 px-2 py-1 text-[11px] font-bold uppercase text-indigo-700 disabled:opacity-50" title="Download PDF">
                    {isDownloading === slip.id ? <Spinner size={12} /> : <Download size={12} />} PDF
                  </button>
                  <button type="button" onClick={() => toggleSlip(slip.id)} className="flex items-center gap-1 rounded border border-black bg-white px-2 py-1 text-[11px] font-bold uppercase">
                    {open ? "Hide" : "Details"} {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                </span>
              </div>
              {open ? <div className="mt-2">{renderSlipDetails(slip)}</div> : null}
            </div>
          );
        })}
      </div>

      <div className="hidden md:block bg-white border-2 border-black rounded shadow-sm table-frozen-scroll">
        <table className="min-w-full border-collapse">
          <thead className="sticky top-0 z-30 bg-slate-100">
            <tr className="divide-x divide-black">
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Slip No"} sortKey="slipNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Source"} sortKey="source" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Status"} sortKey="status" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Date"} sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Truck"} sortKey="truckNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Firm"} sortKey="firmName" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Company"} sortKey="companyNames" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Item"} sortKey="itemNames" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"ERP"} sortKey="erpCodes" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider border-b border-black"><SortHeader label={"Total Qty"} sortKey="totalQty" sort={sort} onToggle={toggleSort} align="right" /></th>
              <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider border-b border-black">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-black">
            {paginatedSlips.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-6 py-12 text-center text-slate-500 italic">No loading slips found.</td>
              </tr>
) : paginatedSlips.map((slip) => (
              <React.Fragment key={slip.id}>
              <tr className="hover:bg-slate-50 transition-colors divide-x divide-black">
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="flex items-center">
                    <FileText size={16} className="text-indigo-600 mr-2" />
                    <span className="font-bold text-sm">{slip.slipNo}</span>
                  </div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase ${isDirectLoadingSlip(slip) ? "border-sky-700 bg-sky-100 text-sky-800" : "border-violet-700 bg-violet-100 text-violet-800"}`}>
                    {slip.loadingSourceLabel}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  {slip.status === "Cancelled" ? (
                    <span className="rounded border border-red-700 bg-red-100 px-2 py-0.5 text-[10px] font-black uppercase text-red-800">
                      Cancelled
                    </span>
                  ) : slip.invoiceId ? (
                    <span className="rounded border border-emerald-700 bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-800">
                      Invoiced
                    </span>
                  ) : (
                    <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-black uppercase text-slate-700">
                      Not Invoiced
                    </span>
                  )}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm">
                  {formatDate(slip.date)}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm font-bold uppercase text-black">
                  {slip.truckNo || "-"}
                </td>
                <td className="px-6 py-4 text-sm text-black align-top">{getFirmDisplayNameById(slip.firmId, firms) || "-"}</td>
                <td className="px-6 py-4 text-sm text-black align-top">
                  <div className="max-w-[240px] whitespace-normal break-words font-medium leading-5" title={slip.companyNames}>
                    {slip.companyNames || "-"}
                  </div>
                </td>
                <td className="px-6 py-4 text-sm text-slate-600 align-top">
                  <div className="max-w-[280px] whitespace-normal break-words leading-5" title={slip.itemNames}>
                    {slip.itemNames || "-"}
                  </div>
                </td>
                <td className="px-6 py-4 text-sm text-slate-600">
                  <div className="max-w-[100px] truncate font-bold uppercase tracking-tight" title={slip.erpCodes}>
                    {slip.erpCodes || "-"}
                  </div>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-bold text-indigo-600">
                  {slip.totalQty.toLocaleString()}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm">
                  <div className="flex justify-end items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(slip)}
                      disabled={isDownloading === slip.id}
                      className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold border border-indigo-600 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors uppercase disabled:opacity-50"
                      title="Download PDF"
                    >
                      {isDownloading === slip.id ? <Spinner size={14} /> : <Download size={14} />}
                      PDF
                    </button>
                    {canManage && slip.status !== "Cancelled" ? (
                      <button
                        type="button"
                        onClick={() => startEdit(slip)}
                        disabled={!!slip.invoiceId}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold border border-black rounded bg-white hover:bg-slate-50 transition-colors uppercase disabled:opacity-50 disabled:cursor-not-allowed disabled:text-slate-400"
                        title={slip.invoiceId ? "Invoiced slip cannot be edited" : "Edit loading slip"}
                      >
                        Edit
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleSlip(slip.id)}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold border border-black rounded bg-white hover:bg-slate-50 transition-colors uppercase"
                        title="Open slip details"
                      >
                        Open
                      </button>
                    )}
                    <button 
                      type="button"
                      onClick={() => toggleSlip(slip.id)}
                      className="text-indigo-600 hover:text-indigo-900 font-bold uppercase flex items-center justify-end gap-1"
                    >
                      {expandedSlipIds.has(slip.id) ? "Hide" : "Details"}{" "}
                      {expandedSlipIds.has(slip.id) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                  </div>
                </td>
              </tr>
              {expandedSlipIds.has(slip.id) ? (
                <tr className="bg-white">
                  <td colSpan={11} className="border-t border-black px-3 pb-4 pt-2">{renderSlipDetails(slip)}{renderWastageConfirmations(slip)}</td>
                </tr>
              ) : null}
              </React.Fragment>
            ))}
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

    </div>
  );
}
