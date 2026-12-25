import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../hooks/useData";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { 
  OrderSchedule, 
  Order, 
  Production, 
  DispatchPlan, 
  LoadingSlip, 
  Company,
  Firm,
} from "../types";
import { formatDate } from "../lib/serial";
import { Pencil, Search } from "lucide-react";
import Select from "react-select";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { rowSearchText, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { cancelScheduleQty, logScheduleCancels } from "../lib/scheduleCancel";
import { useAuth } from "../auth/AuthContext";

type SelectOption = {
  value: string;
  label: string;
  searchText?: string;
};

const formatItemOptionLabel = (item: { name?: string; erp?: string | number }) => {
  const name = String(item.name || "").trim();
  const erp = String(item.erp || "").trim();
  if (!name) return erp;
  if (!erp || name.toLowerCase().includes(erp.toLowerCase())) return name;
  return `${name} - ${erp}`;
};

type ScheduledOrdersMasterProps = {
  pendingOnly?: boolean;
  // Pending schedules against which nothing has been loaded or invoiced yet.
  neverDispatched?: boolean;
};

export function ScheduledOrdersMaster({ pendingOnly: pendingOnlyProp = false, neverDispatched = false }: ScheduledOrdersMasterProps = {}) {
  const pendingOnly = pendingOnlyProp || neverDispatched;
  // The master must show schedules created for every firm.  In particular,
  // BK migration schedules belong to Firm-II and should not disappear when
  // the active-firm selector is set to Firm-I (or another firm).
  const [schedules, setSchedules, schedulesLoading, schedulesState] = useData<OrderSchedule>("orders_schedule", [], {
    firmScope: "all",
    storageKey: "orders-schedule-all-firms",
    endpointOverride: "/api/orders-schedule?firmScope=all",
  });
  const [orders] = useData<Order>("orders", [], {
    firmScope: "all",
    storageKey: "orders-all-firms",
  });
  const [companies] = useData<Company>("companies", []);
  // Owner, 25-Dec-2026: Scheduled By / Scheduled On (last saved by / at).
  const [scheduleUsers] = useData<any>("users", [], { fields: ["id", "userId", "email", "name"] });
  const scheduledByName = (value: unknown) => {
    const v = String(value || "").trim();
    if (!v) return "-";
    const hit = scheduleUsers.find((u: any) => [u.id, u.userId, u.email, u.name].map((x) => String(x || "").trim().toLowerCase()).includes(v.toLowerCase()));
    return hit?.name || v;
  };
  const [firms] = useData<Firm>("firms", []);
  const { resolveOrderItem, itemsBySource } = useOrderItemCatalog();
  // Only the columns the totals below read (same rows, much smaller download).
  const [productions] = useData<Production>("productions", [], { fields: ["scheduleId", "status", "plannedQty", "qty", "prodFromFFG"] });
  const [plans, , plansLoading] = useData<DispatchPlan>("dispatch_plans", [], { fields: ["scheduleId"] });
  const [loadingSlips, , loadingSlipsLoading] = useData<LoadingSlip>("loading_slips", [], { fields: ["invoiceId", "lines"] });

  // Filter States
  const [searchTerm, setSearchTerm] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const autoCancelTriedRef = useRef<Set<string>>(new Set());
  const autoCancelStoppedRef = useRef(false);
  const [cancelInputs, setCancelInputs] = useState<Record<string, string>>({});
  const [cancelErrors, setCancelErrors] = useState<Record<string, string>>({});
  // Cancel Qty needs a remark (owner's rule, 3-Dec-2026); each cancel is kept for the Cancel Master.
  const [cancelRemarks, setCancelRemarks] = useState<Record<string, string>>({});
  const [savingCancelId, setSavingCancelId] = useState<string | null>(null);
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  // Owner, 21-Dec-2026: Admin edits a schedule's qty: at most the order's pending qty (order qty - other schedules),
  // at least what is already planned in jobs on it. The server checks both.
  type SchQtyLimit = { orderNo: string; orderQty: number; otherScheduled: number; pendingOrderQty: number; planned: number; canceled: number; maxQty: number; minQty: number };
  const [schQtyEdit, setSchQtyEdit] = useState<{ id: string; scheduleNo: string; current: number; limit: SchQtyLimit | null; loading: boolean; qty: string; reason: string; saving: boolean; error: string } | null>(null);
  const schAuth = (): Record<string, string> => { const t = window.localStorage.getItem("authToken") || ""; return t ? { Authorization: `Bearer ${t}` } : {}; };
  const openSchQtyEdit = async (s: { id: string; scheduleNo: string; qty?: unknown }) => {
    setSchQtyEdit({ id: s.id, scheduleNo: s.scheduleNo, current: Number(s.qty) || 0, limit: null, loading: true, qty: String(Number(s.qty) || ""), reason: "", saving: false, error: "" });
    try {
      const r = await fetch(`/api/orders-schedule/${s.id}/qty-limit`, { headers: schAuth() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not load the order limit.");
      setSchQtyEdit((e) => e && { ...e, loading: false, limit: d.limit, error: d.limit ? "" : "The order of this schedule was not found." });
    } catch (err) {
      setSchQtyEdit((e) => e && { ...e, loading: false, error: (err as Error).message });
    }
  };
  const saveSchQtyEdit = async () => {
    if (!schQtyEdit?.limit) return;
    const v = Number(schQtyEdit.qty);
    const L = schQtyEdit.limit;
    if (!(v > 0)) { setSchQtyEdit({ ...schQtyEdit, error: "Enter a schedule qty above 0." }); return; }
    if (v > L.maxQty) { setSchQtyEdit({ ...schQtyEdit, error: `Max ${L.maxQty.toLocaleString("en-IN")} – order qty ${L.orderQty.toLocaleString("en-IN")}, other schedules ${L.otherScheduled.toLocaleString("en-IN")}.` }); return; }
    if (v < L.minQty) { setSchQtyEdit({ ...schQtyEdit, error: `Min ${L.minQty.toLocaleString("en-IN")} – already planned in jobs ${L.planned.toLocaleString("en-IN")}${L.canceled ? ` + cancelled ${L.canceled.toLocaleString("en-IN")}` : ""}.` }); return; }
    if (!schQtyEdit.reason.trim()) { setSchQtyEdit({ ...schQtyEdit, error: "Enter a reason." }); return; }
    setSchQtyEdit({ ...schQtyEdit, saving: true, error: "" });
    try {
      const r = await fetch(`/api/orders-schedule/${schQtyEdit.id}/qty`, { method: "PATCH", headers: { ...schAuth(), "Content-Type": "application/json" }, body: JSON.stringify({ qty: v, reason: schQtyEdit.reason.trim() }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not save.");
      setSchQtyEdit(null);
      await schedulesState.refresh({ force: true });
    } catch (err) {
      setSchQtyEdit((e) => e && { ...e, saving: false, error: (err as Error).message });
    }
  };
  // Update Schedule Date form (prepone / postpone). Opened by clicking a Sch. Date.
  const [dateEdit, setDateEdit] = useState<null | { id: string; scheduleNo: string; orderNo: string; orderDate: string; companyName: string; itemName: string; current: string }>(null);
  const [newScheduleDate, setNewScheduleDate] = useState("");
  const [dateEditError, setDateEditError] = useState("");
  const [savingScheduleDate, setSavingScheduleDate] = useState(false);

  const firmMap = useMemo(
    () => new Map(firms.map((firm) => [firm.id, getFirmDisplayName(firm)])), 
    [firms]
  );

  const getFirmName = useCallback((schedule: OrderSchedule, order?: Order) => {
    const directFirmId = String(schedule.firmId || order?.firmId || "").trim();
    return firmMap.get(directFirmId) || (directFirmId ? "Unknown firm" : "Unassigned");
  }, [firmMap]);

  const companyOptions = useMemo<SelectOption[]>(
    () =>
      companies
        .map((company) => ({ value: company.id, label: company.name || "" }))
        .filter((option) => option.value && option.label)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" })),
    [companies]
  );

  const firmOptions = useMemo<SelectOption[]>(
    () =>
      firms
        .map((firm) => ({
          value: String(firm.id || ""),
          label: getFirmDisplayName(firm),
          searchText: `${getFirmDisplayName(firm)} ${String(firm.firmName || "")}`.trim(),
        }))
        .filter((option) => option.value && option.label)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" })),
    [firms]
  );

  const itemOptions = useMemo<SelectOption[]>(
    () =>
      Object.values(itemsBySource)
        .flat()
        .map((item) => ({
          value: item.id,
          label: formatItemOptionLabel(item),
        }))
        .filter((option) => option.value && option.label)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" })),
    [itemsBySource]
  );

  const scheduleDispatchDetails = useMemo(() => {
    // Index the related tables once instead of scanning every production,
    // plan and loading slip for each schedule (that made this screen freeze
    // and run out of memory as data grew). The totals are the same.
    const orderById = new Map(orders.map((o) => [o.id, o]));
    const companyById = new Map(companies.map((c) => [c.id, c]));
    const productionTotals = new Map<string, { plannedQty: number; producedFgQty: number; effectiveProduced: number }>();
    for (const p of productions) {
      if (!p.scheduleId || p.status === "Cancelled") continue;
      const totals = productionTotals.get(p.scheduleId) || { plannedQty: 0, producedFgQty: 0, effectiveProduced: 0 };
      totals.plannedQty += Number(p.plannedQty ?? p.qty) || 0;
      totals.producedFgQty += Number(p.prodFromFFG || 0) || 0;
      totals.effectiveProduced += Math.min(Number((p.plannedQty ?? p.qty) || 0), Number(p.prodFromFFG || 0));
      productionTotals.set(p.scheduleId, totals);
    }
    const scheduleIdByPlanId = new Map<string, string>();
    for (const plan of plans) {
      if (plan.scheduleId) scheduleIdByPlanId.set(plan.id, plan.scheduleId);
    }
    const loadTotals = new Map<string, { loaded: number; invoiced: number }>();
    for (const ls of loadingSlips) {
      for (const line of ls.lines || []) {
        const scheduleId = scheduleIdByPlanId.get(line.dispatchPlanId);
        if (!scheduleId) continue;
        const qty = Number(line.loadedQty) || 0;
        const totals = loadTotals.get(scheduleId) || { loaded: 0, invoiced: 0 };
        totals.loaded += qty;
        // Invoiced: If the loading slip has an invoiceId, it counts as invoiced
        if (ls.invoiceId) totals.invoiced += qty;
        loadTotals.set(scheduleId, totals);
      }
    }

    return schedules.map(s => {
      const order = orderById.get(s.orderId);
      const company = order?.companyId ? companyById.get(order.companyId) : undefined;
      const item = resolveOrderItem(order);

      // 1. Planned Qty / Production FFG Qty (from production jobs linked to this schedule)
      const productionTotal = productionTotals.get(s.id);
      const plannedQty = productionTotal?.plannedQty || 0;
      const producedFgQty = productionTotal?.producedFgQty || 0;
      const effectiveProducedForPlanning = productionTotal?.effectiveProduced || 0;

      // 2. Loaded / Invoiced (from loading slips via dispatch plans)
      const loadTotal = loadTotals.get(s.id);
      const loaded = loadTotal?.loaded || 0;
      const invoiced = loadTotal?.invoiced || 0;

      return {
        ...s,
        scheduleNo: s.scheduleNo || "-",
        orderNo: order?.orderNo || "-",
        orderDate: String(order?.orderDate || "").slice(0, 10),
        firmName: getFirmName(s, order),
        firmId: String(s.firmId || order?.firmId || ""),
        companyId: company?.id || "",
        companyName: company?.name || "-",
        itemId: item?.id || "",
        itemName: item?.name || "-",
        itemErp: item?.erp || "-",
        orderErp: order?.erpCode || "",
        plannedQty,
        producedFgQty,
        pendingPlanning: String((s as { linkedProductionId?: string }).linkedProductionId || "").trim() ? 0 : Math.max((Number(s.qty) || 0) - (Number(s.canceledQty) || 0) - effectiveProducedForPlanning, 0),
        loaded,
        invoiced,
        pendingInvoice: Math.max(loaded - invoiced, 0),
        pendingOrderQty: Math.max((Number(s.qty) || 0) - (Number(s.canceledQty) || 0) - invoiced, 0)
      };
    });
  }, [schedules, orders, companies, getFirmName, resolveOrderItem, productions, plans, loadingSlips]);

  // The 10% auto-cancel of small leftovers was removed (owner, 8-Dec-2026): qty is cancelled
  // only by a person, with a remark.

  // Search text of each schedule from the table's visible columns: built only
  // while something is typed, once per list.
  const isSearching = searchWords(searchTerm).length > 0;
  const searchTextById = useMemo(() => (isSearching ? new Map(scheduleDispatchDetails.map((s) => [s.id, rowSearchText([
    formatDate(s.scheduledDate),
    s.scheduledDate,
    s.scheduleNo,
    s.orderNo,
    s.firmName,
    s.companyName,
    s.itemName,
    s.itemErp,
    Number(s.qty) || 0,
    Number(s.canceledQty) || 0,
    s.plannedQty,
    s.producedFgQty,
    s.pendingPlanning,
    s.loaded,
    s.invoiced,
    s.pendingInvoice,
    s.pendingOrderQty,
  ])])) : new Map<string, string>()), [scheduleDispatchDetails, isSearching]);

  const detailedSchedules = useMemo(() => {
    const words = searchWords(searchTerm);
    return scheduleDispatchDetails
      .filter((s) => !pendingOnly || s.pendingOrderQty > 0)
      .filter((s) => !neverDispatched || (s.invoiced <= 0 && s.loaded <= 0))
      .filter(s => {
        const text = searchTextById.get(s.id) || "";
        const matchSearch = words.every((word) => text.includes(word));
        const matchCompany = !companyFilter || s.companyId === companyFilter;
        const matchFirm = !firmFilter || s.firmId === firmFilter;
        const matchItem = !itemFilter || s.itemId === itemFilter;
        const matchFromDate = !fromDate || s.scheduledDate >= fromDate;
        const matchToDate = !toDate || s.scheduledDate <= toDate;

        return matchSearch && matchFirm && matchCompany && matchItem && matchFromDate && matchToDate;
      })
      .sort((a, b) => {
        const aScheduleNo = a.scheduleNo === "-" ? "" : a.scheduleNo;
        const bScheduleNo = b.scheduleNo === "-" ? "" : b.scheduleNo;
        const comparison = aScheduleNo.localeCompare(bScheduleNo, undefined, { numeric: true, sensitivity: "base" });
        if (comparison !== 0) return -comparison;
        return b.scheduledDate.localeCompare(a.scheduledDate);
      });
  }, [scheduleDispatchDetails, searchTextById, pendingOnly, neverDispatched, searchTerm, firmFilter, companyFilter, itemFilter, fromDate, toDate]);
  const { sorted: sortedSchedules, sort, toggle } = useTableSort(detailedSchedules, (s, key) => {
    switch (key) {
      case "scheduledDate": return s.scheduledDate;
      case "scheduleNo": return s.scheduleNo;
      case "orderNo": return s.orderNo;
      case "firm": return s.firmName;
      case "company": return s.companyName;
      case "item": return s.itemName;
      case "erp": return s.itemErp;
      case "qty": return Number(s.qty) || 0;
      case "canceledQty": return Number(s.canceledQty) || 0;
      case "plannedQty": return s.plannedQty;
      case "producedFgQty": return s.producedFgQty;
      case "pendingPlanning": return s.pendingPlanning;
      case "loaded": return s.loaded;
      case "invoiced": return s.invoiced;
      case "pendingInvoice": return s.pendingInvoice;
      case "pendingOrderQty": return s.pendingOrderQty;
      default: return "";
    }
  });
  // Group by Company: companies A-Z, rows inside each company keep the chosen sort.
  const [groupByCompany, setGroupByCompany] = useState(false);
  const displaySchedules = useMemo(() => {
    if (!groupByCompany) return sortedSchedules;
    return sortedSchedules
      .map((row, index) => ({ row, index }))
      .sort((a, b) => String(a.row.companyName || "").localeCompare(String(b.row.companyName || "")) || a.index - b.index)
      .map(({ row }) => row);
  }, [groupByCompany, sortedSchedules]);
  const companyGroupTotals = useMemo(() => {
    const totals = new Map<string, { rows: number; qty: number; pending: number }>();
    sortedSchedules.forEach((row) => {
      const key = String(row.companyName || "");
      const current = totals.get(key) || { rows: 0, qty: 0, pending: 0 };
      totals.set(key, { rows: current.rows + 1, qty: current.qty + (Number(row.qty) || 0), pending: current.pending + row.pendingOrderQty });
    });
    return totals;
  }, [sortedSchedules]);

  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedSchedules,
  } = useClientPagination(displaySchedules, 25);

  const clearFilters = () => {
    setSearchTerm("");
    setCompanyFilter("");
    setItemFilter("");
    setFirmFilter("");
    setFromDate("");
    setToDate("");
  };

  const toggleSort = (key: string) => {
    toggle(key);
    setPage(1);
  };

  const openScheduleDateForm = (s: { id: string; scheduleNo: string; orderNo: string; orderDate?: string; companyName: string; itemName: string; scheduledDate: string }) => {
    const current = String(s.scheduledDate || "").slice(0, 10);
    setDateEdit({ id: s.id, scheduleNo: s.scheduleNo, orderNo: s.orderNo, orderDate: String(s.orderDate || ""), companyName: s.companyName, itemName: s.itemName, current });
    setNewScheduleDate(current);
    setDateEditError("");
  };

  const handleSaveScheduleDate = async () => {
    if (!dateEdit) return;
    const next = newScheduleDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) { setDateEditError("Select the new Scheduled Date."); return; }
    if (next === dateEdit.current) { setDateEditError("The new date is the same as the current Scheduled Date."); return; }
    if (dateEdit.orderDate && next < dateEdit.orderDate) { setDateEditError(`Scheduled Date cannot be before the Order Date ${formatDate(dateEdit.orderDate)}.`); return; }
    setSavingScheduleDate(true);
    setDateEditError("");
    try {
      const timestamp = new Date().toISOString();
      // The server checks the date rule (Order Date <= Scheduled Date, and the
      // schedule's existing jobs may be at most 2 days before it) and rejects otherwise.
      await setSchedules((prev) =>
        prev.map((schedule) =>
          schedule.id === dateEdit.id
            ? { ...schedule, scheduledDate: next, updatedBy: user?.name || user?.email || "System User", updateTimestamp: timestamp }
            : schedule,
        ),
      );
      setDateEdit(null);
    } catch (error) {
      console.error("Failed to update Scheduled Date:", error);
      setDateEditError((error as Error)?.message || "Failed to update Scheduled Date.");
    } finally {
      setSavingScheduleDate(false);
    }
  };

  const handleCancelInputChange = (scheduleId: string, value: string) => {
    setCancelInputs((prev) => ({ ...prev, [scheduleId]: value }));
    setCancelErrors((prev) => ({ ...prev, [scheduleId]: "" }));
  };

  const handleSaveCancelQty = async (scheduleId: string, pendingDispatchPlan: number) => {
    const rawValue = (cancelInputs[scheduleId] || "").trim();
    const cancelQty = Number(rawValue);

    if (!rawValue || !Number.isFinite(cancelQty) || cancelQty <= 0) {
      setCancelErrors((prev) => ({ ...prev, [scheduleId]: "Enter Cancel Qty greater than 0." }));
      return;
    }

    if (cancelQty > pendingDispatchPlan) {
      setCancelErrors((prev) => ({ ...prev, [scheduleId]: "Cancel Qty cannot be greater than Pend Dispatch." }));
      return;
    }

    const remark = String(cancelRemarks[scheduleId] || "").trim();
    if (!remark) {
      setCancelErrors((prev) => ({ ...prev, [scheduleId]: "Enter the cancel remark." }));
      return;
    }

    setSavingCancelId(scheduleId);
    try {
      await cancelScheduleQty(scheduleId, cancelQty, remark, "Scheduled Orders");
      await schedulesState.refresh({ force: true });
      setCancelRemarks((prev) => ({ ...prev, [scheduleId]: "" }));
      setCancelInputs((prev) => ({ ...prev, [scheduleId]: "" }));
      setCancelErrors((prev) => ({ ...prev, [scheduleId]: "" }));
    } catch (error) {
      console.error("Failed to save cancel quantity:", error);
      setCancelErrors((prev) => ({ ...prev, [scheduleId]: (error as Error)?.message || "Failed to save Cancel Qty." }));
    } finally {
      setSavingCancelId(null);
    }
  };

  const hasActiveFilters = Boolean(searchTerm.trim() || companyFilter || itemFilter || firmFilter || fromDate || toDate);
  const menuPortalTarget = typeof document !== "undefined" ? document.body : null;
  const compactSelectStyles = {
    control: (provided: any) => ({ ...provided, minHeight: 34, height: 34, borderWidth: 2, borderColor: "#000", borderRadius: 4, fontSize: 12, fontWeight: 600 }),
    valueContainer: (provided: any) => ({ ...provided, padding: "0 6px" }),
    indicatorsContainer: (provided: any) => ({ ...provided, height: 30 }),
    dropdownIndicator: (provided: any) => ({ ...provided, padding: 4 }),
    clearIndicator: (provided: any) => ({ ...provided, padding: 4 }),
    menu: (provided: any) => ({ ...provided, zIndex: 9999, fontSize: 12 }),
    menuPortal: (provided: any) => ({ ...provided, zIndex: 9999 }),
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">{neverDispatched ? "Scheduled But Never Dispatched" : pendingOnly ? "Scheduled But Not Dispatched" : "Scheduled Orders Master"}</h2>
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
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Firm</span>
            <Select
              options={firmOptions}
              value={firmOptions.find((option) => option.value === firmFilter) || null}
              onChange={(option) => setFirmFilter(option ? (option as SelectOption).value : "")}
              filterOption={(candidate, inputValue) => {
                const query = inputValue.trim().toLowerCase();
                if (!query) return true;
                const option = candidate.data as SelectOption;
                return String(option.searchText || option.label).toLowerCase().includes(query);
              }}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Company</span>
            <Select
              options={companyOptions}
              value={companyOptions.find((option) => option.value === companyFilter) || null}
              onChange={(option) => setCompanyFilter(option ? (option as SelectOption).value : "")}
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
              options={itemOptions}
              value={itemOptions.find((option) => option.value === itemFilter) || null}
              onChange={(option) => setItemFilter(option ? (option as SelectOption).value : "")}
              isClearable
              placeholder="All"
              menuPlacement="bottom"
              menuPortalTarget={menuPortalTarget}
              menuPosition="fixed"
              styles={compactSelectStyles}
            />
          </div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Schedule From Date</span><input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          <label className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Schedule To Date</span><input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></label>
          </div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          <label className="flex h-[34px] cursor-pointer items-center gap-2 whitespace-nowrap rounded border-2 border-black bg-white px-3 text-xs font-bold"><input type="checkbox" checked={groupByCompany} onChange={(event) => setGroupByCompany(event.target.checked)} /> Group by Company</label>
          {hasActiveFilters ? (
            <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button>
          ) : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      {schedulesState.error ? (
        <div className="flex items-center justify-between gap-4 rounded border-2 border-red-700 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
          <span>Could not load scheduled orders: {schedulesState.error}</span>
          <button
            type="button"
            onClick={() => void schedulesState.refresh({ force: true })}
            className="rounded bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800"
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded border border-black bg-white">
          <table className="min-w-full divide-y divide-black border-collapse border border-black text-xs">
            <thead className="bg-slate-100">
              <tr className="divide-x divide-black">
                <th className="px-2 py-2 border border-black text-left leading-tight">S.No</th>
                <th className="px-2 py-2 border border-black text-left leading-tight">
                  <SortHeader label={<><span className="block">Sch.</span><span className="block">Date</span></>} sortKey="scheduledDate" sort={sort} onToggle={toggleSort} align="left" />
                </th>
                <th className="px-2 py-2 border border-black text-left leading-tight">
                  <SortHeader label={<><span className="block">Schedule</span><span className="block">No</span></>} sortKey="scheduleNo" sort={sort} onToggle={toggleSort} align="left" />
                </th>
                <th className="px-2 py-2 border border-black text-left leading-tight">
                  <SortHeader label={<><span className="block">Order</span><span className="block">No</span></>} sortKey="orderNo" sort={sort} onToggle={toggleSort} align="left" />
                </th>
                <th className="px-2 py-2 border border-black text-left leading-tight"><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-2 py-2 border border-black text-left leading-tight"><SortHeader label="Company" sortKey="company" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-2 py-2 border border-black text-left leading-tight">
                  <SortHeader label={<><span className="block">Item</span><span className="block">Name</span></>} sortKey="item" sort={sort} onToggle={toggleSort} align="left" />
                </th>
                <th className="px-2 py-2 border border-black text-left leading-tight"><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-2 py-2 border border-black text-right bg-indigo-50 leading-tight">
                  <SortHeader label={<><span className="block">Sch.</span><span className="block">Qty</span></>} sortKey="qty" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-red-50 text-red-700 leading-tight">
                  <SortHeader label="Canceled" sortKey="canceledQty" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-emerald-50 leading-tight">
                  <SortHeader label={<><span className="block">Planned</span><span className="block">Qty</span></>} sortKey="plannedQty" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-lime-50 text-lime-800 leading-tight">
                  <SortHeader label={<><span className="block">Production</span><span className="block">FFG Qty</span></>} sortKey="producedFgQty" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-cyan-50 text-cyan-800 leading-tight">
                  <SortHeader label={<><span className="block">Pending</span><span className="block">FFG</span></>} sortKey="pendingPlanning" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-amber-50 leading-tight">
                  <SortHeader label="Loaded" sortKey="loaded" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-purple-50 leading-tight">
                  <SortHeader label="Invoiced" sortKey="invoiced" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right font-bold text-orange-700 leading-tight">
                  <SortHeader label={<><span className="block">Pend.</span><span className="block">Inv</span></>} sortKey="pendingInvoice" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-right bg-sky-50 text-sky-800 leading-tight">
                  <SortHeader label={<><span className="block">Pend</span><span className="block">Dispatch</span></>} sortKey="pendingOrderQty" sort={sort} onToggle={toggleSort} align="right" />
                </th>
                <th className="px-2 py-2 border border-black text-left leading-tight">Scheduled By</th>
                <th className="px-2 py-2 border border-black text-left leading-tight">Scheduled On</th>
                {pendingOnly ? (
                  <th className="px-2 py-2 border border-black text-left bg-red-50 text-red-800 leading-tight">
                    <span className="block">Cancel</span>
                    <span className="block">Qty</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-black bg-white">
              {paginatedSchedules.map((s, idx) => (
                <React.Fragment key={s.id}>
                {groupByCompany && (idx === 0 || String(paginatedSchedules[idx - 1].companyName || "") !== String(s.companyName || "")) ? (
                  <tr className="bg-indigo-50">
                    <td colSpan={pendingOnly ? 20 : 19} className="border border-black px-3 py-1.5 text-left text-sm font-black text-indigo-900">
                      {s.companyName || "No company"}
                      <span className="ml-3 text-xs font-bold text-slate-600">{companyGroupTotals.get(String(s.companyName || ""))?.rows || 0} schedules · Scheduled {(companyGroupTotals.get(String(s.companyName || ""))?.qty || 0).toLocaleString()} · Pending Order Qty {(companyGroupTotals.get(String(s.companyName || ""))?.pending || 0).toLocaleString()}</span>
                    </td>
                  </tr>
                ) : null}
                <tr className="hover:bg-slate-50 divide-x divide-black transition-colors">
                  <td className="px-3 py-2 border border-black text-slate-500">{(page - 1) * pageSize + idx + 1}</td>
                  <td className="px-3 py-2 border border-black whitespace-nowrap font-medium">
                    <button
                      type="button"
                      onClick={() => openScheduleDateForm(s)}
                      className="font-medium text-indigo-700 underline decoration-dotted underline-offset-2 hover:text-indigo-900"
                      title="Click to update the Scheduled Date (prepone / postpone)"
                    >
                      {formatDate(s.scheduledDate)}
                    </button>
                  </td>
                  <td className="px-3 py-2 border border-black whitespace-nowrap font-bold text-indigo-700">{s.scheduleNo}</td>
                  <td className="px-3 py-2 border border-black font-bold text-black">{s.orderNo}</td>
                  <td className="px-3 py-2 border border-black min-w-[130px] max-w-[200px] whitespace-normal break-words leading-snug font-semibold" title={s.firmName}>{s.firmName}</td>
                  <td className="px-3 py-2 border border-black min-w-[170px] max-w-[240px] whitespace-normal break-words leading-snug" title={s.companyName}>{s.companyName}</td>
                  <td className="px-3 py-2 border border-black min-w-[150px]">{s.itemName}</td>
                  <td className="px-3 py-2 border border-black">{s.itemErp}</td>
                  <td className="px-3 py-2 border border-black text-right font-medium bg-indigo-50/30 whitespace-nowrap">{(Number(s.qty) || 0).toLocaleString()}{isAdmin ? <button type="button" title="Edit schedule qty" onClick={() => void openSchQtyEdit(s)} className="ml-2 inline-flex rounded border border-blue-700 p-0.5 align-middle text-blue-700 hover:bg-blue-50"><Pencil className="h-3 w-3" /></button> : null}</td>
                  <td className="px-3 py-2 border border-black text-right font-medium text-red-600 bg-red-50/30">{(Number(s.canceledQty) || 0).toLocaleString()}</td>
                  <td className="px-3 py-2 border border-black text-right font-medium text-emerald-700 bg-emerald-50/30">{s.plannedQty.toLocaleString()}</td>
                  <td className="px-3 py-2 border border-black text-right font-medium text-lime-700 bg-lime-50/30">{s.producedFgQty.toLocaleString()}</td>
                  <td className={`px-3 py-2 border border-black text-right font-medium ${s.pendingPlanning > 0 ? 'text-cyan-800 bg-cyan-50/40' : 'text-slate-400 bg-cyan-50/20'}`}>
                    {s.pendingPlanning.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 border border-black text-right font-medium text-amber-700 bg-amber-50/30">{s.loaded.toLocaleString()}</td>
                  <td className="px-3 py-2 border border-black text-right font-medium text-purple-700 bg-purple-50/30">{s.invoiced.toLocaleString()}</td>
                  <td className={`px-3 py-2 border border-black text-right font-black ${s.pendingInvoice > 0 ? 'text-orange-600 bg-orange-50/50' : 'text-slate-400'}`}>
                    {s.pendingInvoice.toLocaleString()}
                  </td>
                  <td className={`px-3 py-2 border border-black text-right font-medium ${s.pendingOrderQty > 0 ? 'text-sky-800 bg-sky-50/40' : 'text-slate-400 bg-sky-50/20'}`}>
                    {s.pendingOrderQty.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 border border-black text-left text-xs font-semibold whitespace-nowrap">{scheduledByName((s as any).updatedBy)}</td>
                  <td className="px-3 py-2 border border-black text-left text-xs whitespace-nowrap">{(s as any).updateTimestamp ? new Date((s as any).updateTimestamp).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"}</td>
                  {pendingOnly ? (
                    <td className="px-3 py-2 border border-black bg-red-50/20 min-w-[330px]">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={cancelInputs[s.id] || ""}
                          onChange={(event) => handleCancelInputChange(s.id, event.target.value)}
                          className="w-24 rounded border border-black px-2 py-1 text-right text-xs font-bold focus:outline-none focus:ring-1 focus:ring-black"
                          aria-label={`Cancel Qty for ${s.scheduleNo}`}
                        />
                        <input
                          type="text"
                          value={cancelRemarks[s.id] || ""}
                          onChange={(event) => { setCancelRemarks((prev) => ({ ...prev, [s.id]: event.target.value })); setCancelErrors((prev) => ({ ...prev, [s.id]: "" })); }}
                          placeholder="Remark *"
                          className="w-36 rounded border border-black px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-black"
                          aria-label={`Cancel remark for ${s.scheduleNo}`}
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveCancelQty(s.id, s.pendingOrderQty)}
                          disabled={savingCancelId === s.id}
                          className="rounded bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {savingCancelId === s.id ? "Saving" : "Save"}
                        </button>
                      </div>
                      {cancelErrors[s.id] ? <div className="mt-1 text-[10px] font-bold text-red-700">{cancelErrors[s.id]}</div> : null}
                    </td>
                  ) : null}
                </tr>
                </React.Fragment>
              ))}
              {detailedSchedules.length === 0 && (
                <tr><td colSpan={pendingOnly ? 20 : 19} className="h-16" aria-label="No records" /></tr>
              )}
            </tbody>
            {detailedSchedules.length > 0 && (
              <tfoot className="bg-slate-100 font-bold border-t border-black">
                <tr className="divide-x divide-black">
                  <td colSpan={8} className="px-3 py-2 text-right uppercase">Filtered Totals</td>
                  <td className="px-3 py-2 text-right bg-indigo-50">
                    {detailedSchedules.reduce((sum, s) => sum + (Number(s.qty) || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-red-50 text-red-700">
                    {detailedSchedules.reduce((sum, s) => sum + (Number(s.canceledQty) || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-emerald-50 text-emerald-700">
                    {detailedSchedules.reduce((sum, s) => sum + s.plannedQty, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-lime-50 text-lime-800">
                    {detailedSchedules.reduce((sum, s) => sum + s.producedFgQty, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-cyan-50 text-cyan-800">
                    {detailedSchedules.reduce((sum, s) => sum + s.pendingPlanning, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-amber-50 text-amber-700">
                    {detailedSchedules.reduce((sum, s) => sum + s.loaded, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-purple-50 text-purple-700">
                    {detailedSchedules.reduce((sum, s) => sum + s.invoiced, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-orange-50 text-orange-700">
                    {detailedSchedules.reduce((sum, s) => sum + s.pendingInvoice, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right bg-sky-50 text-sky-800">
                    {detailedSchedules.reduce((sum, s) => sum + s.pendingOrderQty, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2" /><td className="px-3 py-2" />
                  {pendingOnly ? <td className="px-3 py-2 bg-red-50" /> : null}
                </tr>
              </tfoot>
            )}
          </table>
      </div>
      <ClientPagination
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />
      {dateEdit ? (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Update Schedule Date">
          <div className="w-full max-w-md rounded border-2 border-black bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-black px-4 py-3">
              <h3 className="text-sm font-black uppercase tracking-wide text-black">Update Schedule Date</h3>
              <button type="button" onClick={() => setDateEdit(null)} className="text-lg font-bold leading-none text-slate-500 hover:text-black" aria-label="Close">×</button>
            </div>
            <div className="space-y-3 px-4 py-4 text-sm">
              {[
                ["Schedule No", dateEdit.scheduleNo],
                ["Order No", dateEdit.orderNo],
                ["Order Date", dateEdit.orderDate ? formatDate(dateEdit.orderDate) : "-"],
                ["Customer", dateEdit.companyName],
                ["Item", dateEdit.itemName],
                ["Current Scheduled Date", dateEdit.current ? formatDate(dateEdit.current) : "-"],
              ].map(([label, value]) => (
                <label key={label} className="block">
                  <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">{label}</span>
                  <input type="text" value={value} readOnly className="w-full rounded border border-black bg-slate-100 px-2 py-1.5 text-sm text-slate-700" />
                </label>
              ))}
              <label className="block">
                <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">New Scheduled Date</span>
                <input
                  type="date"
                  value={newScheduleDate}
                  min={dateEdit.orderDate || undefined}
                  onChange={(event) => { setNewScheduleDate(event.target.value); setDateEditError(""); }}
                  className="w-full rounded border-2 border-black bg-yellow-50 px-2 py-1.5 text-sm font-bold focus:outline-none focus:ring-1 focus:ring-indigo-600"
                />
              </label>
              {newScheduleDate && dateEdit.current && newScheduleDate !== dateEdit.current ? (
                <p className="text-xs font-bold text-indigo-700">
                  {newScheduleDate < dateEdit.current ? "Preponed" : "Postponed"} from {formatDate(dateEdit.current)} to {formatDate(newScheduleDate)}.
                </p>
              ) : null}
              <p className="text-[11px] text-slate-500">The new date cannot be before the Order Date, and the schedule's existing jobs can be at most 2 days before it.</p>
              {dateEditError ? <p className="rounded border border-red-600 bg-red-50 px-2 py-1.5 text-xs font-bold text-red-700">{dateEditError}</p> : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-black px-4 py-3">
              <button type="button" onClick={() => setDateEdit(null)} disabled={savingScheduleDate} className="rounded border border-black bg-white px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-100 disabled:opacity-50">Cancel</button>
              <button type="button" onClick={() => void handleSaveScheduleDate()} disabled={savingScheduleDate} className="rounded bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-800 disabled:opacity-50">{savingScheduleDate ? "Saving..." : "Update"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {schQtyEdit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !schQtyEdit.saving && setSchQtyEdit(null)}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5" onClick={(event) => event.stopPropagation()}>
            <h2 className="mb-1 text-lg font-black uppercase">Edit Schedule Qty</h2>
            <p className="mb-3 text-xs font-bold text-slate-600">{schQtyEdit.scheduleNo}{schQtyEdit.limit ? ` · ${schQtyEdit.limit.orderNo}` : ""}</p>
            {schQtyEdit.loading ? <p className="text-sm font-bold">Loading order…</p> : schQtyEdit.limit ? (
              <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold">
                <span>Order qty</span><span className="text-right">{schQtyEdit.limit.orderQty.toLocaleString("en-IN")}</span>
                <span>Other schedules of this order</span><span className="text-right">{schQtyEdit.limit.otherScheduled.toLocaleString("en-IN")}</span>
                <span className="text-emerald-700">Max (pending order qty)</span><span className="text-right text-emerald-700">{schQtyEdit.limit.maxQty.toLocaleString("en-IN")}</span>
                <span>Planned in jobs on this schedule</span><span className="text-right">{schQtyEdit.limit.planned.toLocaleString("en-IN")}</span>
                {schQtyEdit.limit.canceled ? <><span>Cancelled on this schedule</span><span className="text-right">{schQtyEdit.limit.canceled.toLocaleString("en-IN")}</span></> : null}
                <span className="text-amber-700">Min</span><span className="text-right text-amber-700">{schQtyEdit.limit.minQty.toLocaleString("en-IN")}</span>
              </div>
            ) : null}
            {schQtyEdit.limit ? (
              <>
                <label className="mb-1 block text-xs font-black uppercase">New schedule qty (now {schQtyEdit.current.toLocaleString("en-IN")})</label>
                <input type="number" min={schQtyEdit.limit.minQty} max={schQtyEdit.limit.maxQty} className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={schQtyEdit.qty} onChange={(event) => setSchQtyEdit({ ...schQtyEdit, qty: event.target.value, error: "" })} />
                <label className="mb-1 block text-xs font-black uppercase">Reason</label>
                <input className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={schQtyEdit.reason} onChange={(event) => setSchQtyEdit({ ...schQtyEdit, reason: event.target.value, error: "" })} />
              </>
            ) : null}
            {schQtyEdit.error ? <p className="mb-3 text-sm font-bold text-red-700">{schQtyEdit.error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={schQtyEdit.saving} onClick={() => setSchQtyEdit(null)} className="rounded border border-black px-4 py-2 text-sm font-black">Cancel</button>
              {schQtyEdit.limit ? <button type="button" disabled={schQtyEdit.saving} onClick={() => void saveSchQtyEdit()} className="rounded border border-black bg-blue-700 px-4 py-2 text-sm font-black text-white disabled:opacity-60">{schQtyEdit.saving ? "Saving..." : "Save"}</button> : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PendingScheduledOrders() {
  return <ScheduledOrdersMaster pendingOnly />;
}

export function NeverDispatchedScheduledOrders() {
  return <ScheduledOrdersMaster neverDispatched />;
}
