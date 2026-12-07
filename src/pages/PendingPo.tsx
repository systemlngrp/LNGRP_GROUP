import React, { useMemo, useState } from "react";
import { Download, FileText, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { useClientPagination } from "../hooks/useClientPagination";
import { ClientPagination } from "../components/ClientPagination";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { formatDate } from "../lib/serial";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { computePendingPoRows } from "../lib/pendingPo";
import { getOrderItemDisplayName } from "../lib/orderItems";
import type { OrderItemSource } from "../types";
import { downloadSummaryExcel, downloadSummaryPdf } from "../lib/summarySheetExport";
import type { Company, Firm, Order, OrderSchedule, Setting } from "../types";

// Pending PO & ERP Selection (owner, 7-Dec-2026): every open order / schedule whose
// customer PO is not in yet (PO Number blank, or a Verbal PO for a company marked
// PO Applicable = Yes) and/or whose item is still OTHER (typed description, no ERP).
// Update PO saves PO Number + PO Date (PO Type → Ref No.); Select ERP sets the item.

const todayYmd = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const daysSince = (ymd?: string) => {
  const match = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const from = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  const [y, m, d] = todayYmd().split("-").map(Number);
  return Math.max(0, Math.round((new Date(y, m - 1, d).getTime() - from) / 86400000));
};

const COLUMNS = ["Pending For", "Order No", "Order Date", "Schedule No", "Schedule Date", "Company", "Firm", "ERP", "Item", "Order Qty", "Schedule Qty", "PO Type", "PO Number", "Days Pending"];
const NUMERIC = new Set(["Order Qty", "Schedule Qty", "Days Pending"]);

const labelCls = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
const dateCls = "h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold";

export function PendingPo() {
  const { user } = useAuth();
  const [orders, , ordersLoading, ordersState] = useData<Order>("orders", [], { firmScope: "all" });
  const [schedules, , schedulesLoading] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", []);
  const [settings] = useData<Setting>("settings", []);
  const { resolveOrderItem, itemsBySource } = useOrderItemCatalog();

  // Same rule as Orders Master: Admin and the users ticked in Settings.
  const canUpdatePo = useMemo(() => {
    if (user?.role === "Admin") return true;
    try { const parsed = JSON.parse(settings[0]?.orderPoUpdateUsers || "[]"); return Array.isArray(parsed) && parsed.map(String).includes(String(user?.id || "")); } catch { return false; }
  }, [settings, user?.id, user?.role]);

  const canSelectErp = useMemo(() => {
    if (user?.role === "Admin") return true;
    try { const parsed = JSON.parse(settings[0]?.orderErpSelectUsers || "[]"); return Array.isArray(parsed) && parsed.map(String).includes(String(user?.id || "")); } catch { return false; }
  }, [settings, user?.id, user?.role]);

  const firmNameById = useMemo(() => new Map(firms.map((firm) => [String(firm.id), getFirmDisplayName(firm)])), [firms]);

  // Orders updated on this page drop off at once (before the list reloads).
  const [donePo, setDonePo] = useState<Set<string>>(new Set());
  const [doneErp, setDoneErp] = useState<Set<string>>(new Set());

  const baseRows = useMemo(() => computePendingPoRows({ orders, schedules, companies })
    .map((row) => {
      const id = String(row.order.id);
      const poPending = Boolean(row.reason) && !donePo.has(id);
      const erpPending = row.erpPending && !doneErp.has(id);
      return { ...row, reason: poPending ? row.reason : null, erpPending, pendingFor: (poPending && erpPending ? "PO + ERP" : poPending ? "PO" : "ERP") as typeof row.pendingFor, open: poPending || erpPending };
    })
    .filter((row) => row.open)
    .map((row) => {
      const item = resolveOrderItem(row.order);
      const firmId = String(row.schedule?.firmId || (row.order as Order & { orderFirmId?: string }).orderFirmId || row.order.firmId || "").trim();
      const erp = String((item as any)?.erp || row.order.erpCode || "").trim();
      return {
        ...row,
        firmId,
        firm: firmId ? firmNameById.get(firmId) || row.order.firmName || "-" : row.order.firmName || "-",
        itemName: String((item as any)?.name || row.order.itemDescription || ""),
        erp,
        companyName: String(row.company?.name || ""),
        days: daysSince(row.order.orderDate),
      };
    }), [orders, schedules, companies, donePo, doneErp, resolveOrderItem, firmNameById]);

  const [searchTerm, setSearchTerm] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [poTypeFilter, setPoTypeFilter] = useState("");
  const [orderFrom, setOrderFrom] = useState("");
  const [orderTo, setOrderTo] = useState("");
  const [scheduleFrom, setScheduleFrom] = useState("");
  const [scheduleTo, setScheduleTo] = useState("");

  const optionsOf = (pairs: [string, string][]) => Array.from(new Map(pairs.filter(([value, label]) => value && label)).entries())
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const firmOptions = useMemo(() => optionsOf(baseRows.map((row) => [row.firmId, row.firm])), [baseRows]);
  const companyOptions = useMemo(() => optionsOf(baseRows.map((row) => [String(row.order.companyId || ""), row.companyName])), [baseRows]);
  const itemOptions = useMemo(() => optionsOf(baseRows.map((row) => [row.itemName, row.itemName])), [baseRows]);
  const poTypeOptions = [{ value: "PO missing", label: "PO missing" }, { value: "Verbal PO", label: "Verbal PO" }];
  const pendingForOptions = [{ value: "PO", label: "PO" }, { value: "ERP", label: "ERP" }, { value: "PO + ERP", label: "PO + ERP" }];
  const [pendingForFilter, setPendingForFilter] = useState("");

  const words = searchWords(searchTerm);
  const filteredRows = useMemo(() => baseRows.filter((row) => {
    const orderDate = String(row.order.orderDate || "").slice(0, 10);
    const scheduleDate = String(row.schedule?.scheduledDate || "").slice(0, 10);
    if (firmFilter && row.firmId !== firmFilter) return false;
    if (companyFilter && String(row.order.companyId || "") !== companyFilter) return false;
    if (itemFilter && row.itemName !== itemFilter) return false;
    if (poTypeFilter && row.reason !== poTypeFilter) return false;
    if (pendingForFilter && row.pendingFor !== pendingForFilter) return false;
    if (orderFrom && (!orderDate || orderDate < orderFrom)) return false;
    if (orderTo && (!orderDate || orderDate > orderTo)) return false;
    if (scheduleFrom && (!scheduleDate || scheduleDate < scheduleFrom)) return false;
    if (scheduleTo && (!scheduleDate || scheduleDate > scheduleTo)) return false;
    return matchesTableSearch([row.order.orderNo, row.schedule?.scheduleNo, row.companyName, row.firm, row.erp, row.itemName, row.order.poNumber, row.order.poType], words);
  }), [baseRows, firmFilter, companyFilter, itemFilter, poTypeFilter, pendingForFilter, orderFrom, orderTo, scheduleFrom, scheduleTo, words]);

  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(filteredRows, (row, key) => {
    switch (key) {
      case "pendingFor": return row.pendingFor;
      case "orderNo": return row.order.orderNo;
      case "orderDate": return row.order.orderDate;
      case "scheduleNo": return row.schedule?.scheduleNo;
      case "scheduledDate": return row.schedule?.scheduledDate;
      case "company": return row.companyName;
      case "firm": return row.firm;
      case "erp": return row.erp;
      case "item": return row.itemName;
      case "orderQty": return Number(row.order.qty || 0);
      case "scheduleQty": return row.schedule ? Number(row.schedule.qty || 0) : null;
      case "poType": return row.order.poType;
      case "poNumber": return row.order.poNumber;
      case "days": return row.days;
      default: return "";
    }
  });

  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems } = useClientPagination(sortedRows, 25);

  const hasFilters = Boolean(searchTerm.trim() || pendingForFilter || firmFilter || companyFilter || itemFilter || poTypeFilter || orderFrom || orderTo || scheduleFrom || scheduleTo);
  const clearFilters = () => { setPendingForFilter(""); setSearchTerm(""); setFirmFilter(""); setCompanyFilter(""); setItemFilter(""); setPoTypeFilter(""); setOrderFrom(""); setOrderTo(""); setScheduleFrom(""); setScheduleTo(""); };

  const displayValue = (row: (typeof sortedRows)[number], column: string): string => {
    switch (column) {
      case "Pending For": return row.pendingFor;
      case "Order No": return String(row.order.orderNo || "");
      case "Order Date": return row.order.orderDate ? formatDate(row.order.orderDate) : "";
      case "Schedule No": return String(row.schedule?.scheduleNo || "");
      case "Schedule Date": return row.schedule?.scheduledDate ? formatDate(row.schedule.scheduledDate) : "";
      case "Company": return row.companyName;
      case "Firm": return row.firm;
      case "ERP": return row.erp;
      case "Item": return row.itemName;
      case "Order Qty": return String(Number(row.order.qty || 0));
      case "Schedule Qty": return row.schedule ? String(Number(row.schedule.qty || 0)) : "";
      case "PO Type": return String(row.order.poType || "");
      case "PO Number": return String(row.order.poNumber || "").trim() || "PO missing";
      case "Days Pending": return row.days === null ? "" : String(row.days);
      default: return "";
    }
  };

  const exportInput = () => {
    const subtitle = [
      `Rows: ${sortedRows.length}`,
      orderFrom || orderTo ? `Order date: ${orderFrom ? formatDate(orderFrom) : "…"} to ${orderTo ? formatDate(orderTo) : "…"}` : "",
      scheduleFrom || scheduleTo ? `Schedule date: ${scheduleFrom ? formatDate(scheduleFrom) : "…"} to ${scheduleTo ? formatDate(scheduleTo) : "…"}` : "",
    ].filter(Boolean);
    return {
      title: "Pending PO & ERP Selection",
      fileLabel: formatDate(todayYmd()).replace(/\//g, "-"),
      subtitle,
      columns: COLUMNS,
      sections: [{ label: "", columns: COLUMNS }],
      rowCount: sortedRows.length,
      displayValue: (index: number, column: string) => displayValue(sortedRows[index], column),
      numericValue: (index: number, column: string) => {
        const text = displayValue(sortedRows[index], column);
        return NUMERIC.has(column) && text !== "" ? Number(text) : null;
      },
      cellClass: () => "",
      totalColumns: new Set(["Order Qty", "Schedule Qty"]),
      numericColumns: NUMERIC,
    };
  };

  // Update PO box
  const [poEdit, setPoEdit] = useState<{ order: Order; poNumber: string; poDate: string } | null>(null);
  const [poSaving, setPoSaving] = useState(false);
  const [poError, setPoError] = useState("");
  const [message, setMessage] = useState("");
  const savePo = async () => {
    if (!poEdit) return;
    const poNumber = poEdit.poNumber.trim();
    if (!poNumber) { setPoError("Enter the PO Number."); return; }
    if (!poEdit.poDate) { setPoError("Enter the PO Date."); return; }
    setPoSaving(true); setPoError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/orders/${encodeURIComponent(poEdit.order.id)}/po`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ poType: "Ref No.", poNumber, poDate: poEdit.poDate }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Unable to update the PO details.");
      setDonePo((current) => new Set(current).add(String(poEdit.order.id)));
      setMessage(`PO ${payload.poNumber || poNumber} saved on ${poEdit.order.orderNo || "the order"}.`);
      setPoEdit(null);
      window.dispatchEvent(new Event("sync-data-orders"));
      void ordersState.refresh({ background: true, force: true });
    } catch (error) {
      setPoError((error as Error).message || "Unable to update the PO details.");
    } finally {
      setPoSaving(false);
    }
  };

  // Select ERP box: pick the actual item for an OTHER order. Saved through the normal
  // order save, so the duplicate PO check and the approval rule run as usual.
  const [erpEdit, setErpEdit] = useState<{ order: Order; source: OrderItemSource; itemId: string } | null>(null);
  const [erpSaving, setErpSaving] = useState(false);
  const [erpError, setErpError] = useState("");
  const erpItemOptions = useMemo(() => {
    if (!erpEdit) return [];
    return ((itemsBySource as any)?.[erpEdit.source] || [])
      .slice()
      .sort((a: any, b: any) => getOrderItemDisplayName(a).localeCompare(getOrderItemDisplayName(b)))
      .map((item: any) => ({ value: String(item.id), label: item.erp ? `${getOrderItemDisplayName(item)} (${item.erp})` : getOrderItemDisplayName(item) }));
  }, [erpEdit?.source, itemsBySource]);
  const saveErp = async () => {
    if (!erpEdit) return;
    const item = ((itemsBySource as any)?.[erpEdit.source] || []).find((entry: any) => String(entry.id) === erpEdit.itemId);
    if (!item) { setErpError("Select the item."); return; }
    const erp = String(item.erp || "").trim();
    const order = erpEdit.order;
    let poNumber = String(order.poNumber || "");
    if (String(order.poType || "") === "Verbal") {
      const [yyyy, mm, dd] = String(order.orderDate || "").slice(0, 10).split("-");
      if (yyyy && mm && dd && erp) poNumber = `VERBAL-${dd}/${mm}/${yyyy.slice(-2)}-${erp}`;
    }
    setErpSaving(true); setErpError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const payload = {
        ...order,
        itemSource: erpEdit.source,
        itemId: String(item.id),
        npdId: erpEdit.source === "FG" ? String(item.id) : undefined,
        erpCode: erp,
        poNumber,
        updatedBy: String(user?.name || "User"),
        updateTimestamp: new Date().toISOString(),
      };
      const response = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save the item.");
      setDoneErp((current) => new Set(current).add(String(order.id)));
      setMessage(`${getOrderItemDisplayName(item)}${erp ? ` (${erp})` : ""} selected on ${order.orderNo || "the order"}.`);
      setErpEdit(null);
      window.dispatchEvent(new Event("sync-data-orders"));
      void ordersState.refresh({ background: true, force: true });
    } catch (error) {
      setErpError((error as Error).message || "Unable to save the item.");
    } finally {
      setErpSaving(false);
    }
  };

  const loading = (ordersLoading || schedulesLoading) && orders.length === 0;
  const th = "px-3 py-2 border border-black";

  return (
    <div className="space-y-6">
      <div className="border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending PO &amp; ERP Selection</h2>
        <p className="mt-1 text-xs font-semibold text-slate-600">Open orders with no PO (blank, or Verbal for a PO Applicable company) and/or an OTHER item still to be selected. Production planning waits for both.</p>
      </div>
      {message && <div role="status" className="rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-3 text-sm font-bold text-emerald-900">{message}</div>}

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600" />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-5">
          <div className="min-w-0"><span className={labelCls}>Pending For</span><Select compact value={pendingForFilter} onChange={setPendingForFilter} options={pendingForOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={labelCls}>Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={labelCls}>Company</span><Select compact value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={labelCls}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={labelCls}>PO Status</span><Select compact value={poTypeFilter} onChange={setPoTypeFilter} options={poTypeOptions} placeholder="All" /></div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className={labelCls}>Order From Date</span><input type="date" value={orderFrom} max={orderTo || undefined} onChange={(e) => setOrderFrom(e.target.value)} className={dateCls} /></label>
            <label className="min-w-0"><span className={labelCls}>Order To Date</span><input type="date" value={orderTo} min={orderFrom || undefined} onChange={(e) => setOrderTo(e.target.value)} className={dateCls} /></label>
          </div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[260px]">
            <label className="min-w-0"><span className={labelCls}>Schedule From Date</span><input type="date" value={scheduleFrom} max={scheduleTo || undefined} onChange={(e) => setScheduleFrom(e.target.value)} className={dateCls} /></label>
            <label className="min-w-0"><span className={labelCls}>Schedule To Date</span><input type="date" value={scheduleTo} min={scheduleFrom || undefined} onChange={(e) => setScheduleTo(e.target.value)} className={dateCls} /></label>
          </div>
        </div>
        <div data-mf-actions="true" className="flex flex-wrap justify-end gap-2">
          {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
          <button type="button" disabled={!sortedRows.length} onClick={() => void downloadSummaryExcel(exportInput())} className="inline-flex h-[34px] items-center gap-1 rounded border-2 border-emerald-700 bg-emerald-700 px-3 text-xs font-bold text-white disabled:opacity-50"><Download size={14} /> Excel</button>
          <button type="button" disabled={!sortedRows.length} onClick={() => void downloadSummaryPdf(exportInput())} className="inline-flex h-[34px] items-center gap-1 rounded border-2 border-rose-700 bg-rose-700 px-3 text-xs font-bold text-white disabled:opacity-50"><FileText size={14} /> PDF</button>
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div className="text-xs font-bold text-slate-700">{sortedRows.length} rows · {new Set(sortedRows.map((row) => String(row.order.id))).size} orders</div>

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full divide-y divide-black border-collapse border border-black text-sm">
          <thead className="bg-slate-100">
            <tr>
              <th className={th}>SL No</th>
              <th className={th}><SortHeader label="Pending For" sortKey="pendingFor" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Order No" sortKey="orderNo" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Order Date" sortKey="orderDate" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Schedule No" sortKey="scheduleNo" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Schedule Date" sortKey="scheduledDate" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Company" sortKey="company" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Item" sortKey="item" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Order Qty" sortKey="orderQty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Schedule Qty" sortKey="scheduleQty" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="PO Type" sortKey="poType" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="PO Number" sortKey="poNumber" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}><SortHeader label="Days Pending" sortKey="days" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className={th}>Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={16} className="h-16 text-center"><Spinner size={20} /></td></tr>
            ) : paginatedItems.length === 0 ? (
              <tr><td colSpan={16} className="h-16 text-center text-sm font-semibold text-slate-500">Nothing pending.</td></tr>
            ) : paginatedItems.map((row, index) => (
              <tr key={row.key} className="hover:bg-slate-50">
                <td className="px-3 py-2 border border-black font-bold">{(page - 1) * pageSize + index + 1}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap"><span className={`rounded px-1.5 py-0.5 text-[11px] font-black uppercase ${row.pendingFor === "PO" ? "bg-red-50 text-red-700" : row.pendingFor === "ERP" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"}`}>{row.pendingFor}</span></td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">{row.order.orderNo || "-"}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">{row.order.orderDate ? formatDate(row.order.orderDate) : "-"}</td>
                <td className="px-3 py-2 border border-black font-bold text-indigo-700 whitespace-nowrap">{row.schedule?.scheduleNo || "-"}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">{row.schedule?.scheduledDate ? formatDate(row.schedule.scheduledDate) : "-"}</td>
                <td className="w-[220px] max-w-[220px] px-3 py-2 align-top border border-black" title={row.companyName}><div className="line-clamp-2 break-words leading-5">{row.companyName || "-"}</div></td>
                <td className="px-3 py-2 border border-black">{row.firm}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">{row.erp || "-"}</td>
                <td className="w-[240px] max-w-[240px] px-3 py-2 align-top border border-black" title={row.itemName}><div className={`line-clamp-2 break-words leading-5 ${row.erpPending ? "italic font-semibold text-red-700" : ""}`}>{row.itemName || "-"}</div></td>
                <td className="px-3 py-2 border border-black text-right">{Number(row.order.qty || 0)}</td>
                <td className="px-3 py-2 border border-black text-right">{row.schedule ? Number(row.schedule.qty || 0) : "-"}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">{row.order.poType || "-"}</td>
                <td className="px-3 py-2 border border-black whitespace-nowrap">
                  {String(row.order.poNumber || "").trim()
                    ? <span className="font-semibold">{row.order.poNumber}</span>
                    : <span className="rounded bg-red-50 px-1 text-[11px] font-black uppercase text-red-700">PO missing</span>}
                </td>
                <td className={`px-3 py-2 border border-black text-right font-bold ${row.days !== null && row.days > 7 ? "text-red-700" : ""}`}>{row.days ?? "-"}</td>
                <td className="px-3 py-2 border border-black">
                  <div className="flex flex-col gap-1">
                    {row.reason ? (canUpdatePo ? (
                      <button type="button" onClick={() => { setPoError(""); setMessage(""); setPoEdit({ order: row.order, poNumber: row.order.poType === "Ref No." ? String(row.order.poNumber || "") : "", poDate: String(row.order.poDate || "").slice(0, 10) }); }} className="whitespace-nowrap rounded bg-indigo-700 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-800">Update PO</button>
                    ) : <span className="text-xs text-slate-500">PO: no access</span>) : null}
                    {row.erpPending ? (canSelectErp ? (
                      <button type="button" onClick={() => { setErpError(""); setMessage(""); setErpEdit({ order: row.order, source: "FG", itemId: "" }); }} className="whitespace-nowrap rounded bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700">Select ERP</button>
                    ) : <span className="text-xs text-slate-500">ERP: no access</span>) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ClientPagination page={page} pageSize={pageSize} totalItems={totalItems} onPageChange={setPage} onPageSizeChange={setPageSize} />

      {erpEdit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !erpSaving && setErpEdit(null)}>
          <div className="w-full max-w-lg space-y-3 rounded border-2 border-black bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold uppercase text-black">Select ERP</h3>
            <div className="text-xs font-semibold text-slate-700">{erpEdit.order.orderNo} · {companies.find((c) => String(c.id) === String(erpEdit.order.companyId))?.name || ""}</div>
            <div className="rounded border border-amber-400 bg-amber-50 p-2 text-sm"><span className="font-bold">Typed description:</span> {erpEdit.order.itemDescription || "-"}</div>
            <div>
              <span className="text-sm font-bold text-black">Item Source</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {(["FG", "PHP", "PLATE"] as OrderItemSource[]).map((source) => (
                  <button key={source} type="button" onClick={() => setErpEdit({ ...erpEdit, source, itemId: "" })} className={`rounded border-2 px-4 py-1.5 text-sm font-bold ${erpEdit.source === source ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white"}`}>{source}</button>
                ))}
              </div>
            </div>
            <label className="block"><span className="text-sm font-bold text-black">Item Name (ERP) *</span>
              <div className="mt-1"><Select value={erpEdit.itemId} onChange={(value) => setErpEdit({ ...erpEdit, itemId: value })} options={erpItemOptions} placeholder="Select Item Name / ERP..." /></div>
            </label>
            {String(erpEdit.order.poType || "") === "Verbal" ? <div className="text-xs text-slate-600">The Verbal PO Number will be made from the new ERP.</div> : null}
            {erpError ? <div className="rounded border border-red-600 bg-red-50 px-2 py-1 text-sm font-bold text-red-700">{erpError}</div> : null}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={erpSaving} onClick={() => setErpEdit(null)} className="rounded border-2 border-black bg-white px-4 py-1.5 text-sm font-bold">Cancel</button>
              <button type="button" disabled={erpSaving || !erpEdit.itemId} onClick={() => void saveErp()} className="inline-flex items-center gap-2 rounded bg-amber-600 px-4 py-1.5 text-sm font-bold text-white disabled:opacity-50">{erpSaving ? <Spinner size={14} className="text-white" /> : null} Save</button>
            </div>
          </div>
        </div>
      ) : null}

      {poEdit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !poSaving && setPoEdit(null)}>
          <div className="w-full max-w-md space-y-3 rounded border-2 border-black bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold uppercase text-black">Update PO</h3>
            <div className="text-xs font-semibold text-slate-700">{poEdit.order.orderNo} · {companies.find((c) => String(c.id) === String(poEdit.order.companyId))?.name || ""}</div>
            <label className="block"><span className="text-sm font-bold text-black">PO Number *</span>
              <input autoFocus type="text" value={poEdit.poNumber} onChange={(e) => setPoEdit({ ...poEdit, poNumber: e.target.value })} className="mt-1 w-full rounded border-2 border-black p-2 text-sm" />
            </label>
            <label className="block"><span className="text-sm font-bold text-black">PO Date *</span>
              <input type="date" value={poEdit.poDate} max={todayYmd()} onChange={(e) => setPoEdit({ ...poEdit, poDate: e.target.value })} className="mt-1 w-full rounded border-2 border-black p-2 text-sm" />
            </label>
            <div className="text-xs text-slate-600">PO Type will be saved as Ref No.</div>
            {poError ? <div className="rounded border border-red-600 bg-red-50 px-2 py-1 text-sm font-bold text-red-700">{poError}</div> : null}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={poSaving} onClick={() => setPoEdit(null)} className="rounded border-2 border-black bg-white px-4 py-1.5 text-sm font-bold">Cancel</button>
              <button type="button" disabled={poSaving} onClick={() => void savePo()} className="inline-flex items-center gap-2 rounded bg-indigo-700 px-4 py-1.5 text-sm font-bold text-white disabled:opacity-50">{poSaving ? <Spinner size={14} className="text-white" /> : null} Save</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
