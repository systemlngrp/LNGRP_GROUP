import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { computePendingPoRows } from "../lib/pendingPo";
import { getPendingProductionPlanSchedules } from "../lib/pendingTaskCounts";
import { orderScheduleTotals } from "../lib/orderCancelRule";
import { formatDate } from "../lib/serial";
import type { Company, DispatchPlan, Firm, LoadingSlip, Order, OrderSchedule, Production } from "../types";

// Orders Dashboard (owner, 10-Dec-2026): what is pending on orders and schedules at one glance.
// One tile per pending stage (count and qty, same rules as the stage's own page); a tap opens
// that page. Last tile: open order tasks that are in no stage yet (not punched). Filters: Firm,
// Party and Mode (Email, WhatsApp or Manual). For Admin and users given this page in Users.

type Extra = {
  qtyRequests: { orderId: string; orderNo: string; qty: number }[];
  unlinked: { id: string; companyId: string; qty: number; mode: string }[];
  orderTasks: { id: string; title: string; status: string; lastMailAt: string; mode: string }[];
};

const fmt = (value: unknown) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const modeOf = (order: Order) => String((order as any).orderMode || "").trim() || (order.orderBy === "AI" ? "" : "Manual");
const MODES = ["Email", "WhatsApp", "Manual"];

export function OrdersDashboard() {
  const navigate = useNavigate();
  const scope = { firmScope: "all" as const };
  const [orders, , ordersLoading] = useData<Order>("orders", [], scope);
  const [schedules, , schedulesLoading] = useData<OrderSchedule>("orders_schedule", [], scope);
  const [companies] = useData<Company>("companies", [], scope);
  const [firms] = useData<Firm>("firms", [], scope);
  const [productions, , productionsLoading] = useData<Production>("productions", [], scope);
  const [phpJobs] = useData<Production>("php_job_master", [], scope);
  const [plateJobs] = useData<Production>("plate_job_master", [], scope);
  const [dispatchPlans] = useData<DispatchPlan>("dispatch_plans", [], scope);
  const [loadingSlips] = useData<LoadingSlip>("loading_slips", [], scope);
  const [extra, setExtra] = useState<Extra>({ qtyRequests: [], unlinked: [], orderTasks: [] });
  const [extraError, setExtraError] = useState("");
  const [firmId, setFirmId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [mode, setMode] = useState("");
  const [showTasks, setShowTasks] = useState(false);

  const loadExtra = useCallback(async () => {
    setExtraError("");
    try {
      const response = await fetch("/api/orders/dashboard-extra", { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || `Could not load (${response.status})`);
      setExtra({ qtyRequests: body.qtyRequests || [], unlinked: body.unlinked || [], orderTasks: body.orderTasks || [] });
    } catch (error) {
      setExtraError((error as Error).message);
    }
  }, []);
  useEffect(() => { void loadExtra(); }, [loadExtra]);

  const companyName = useMemo(() => new Map(companies.map((company) => [String(company.id), String(company.name || "")])), [companies]);
  const partyOptions = useMemo(() => {
    const ids = new Set(orders.filter((order) => order.status !== "Cancelled").map((order) => String(order.companyId || "")));
    return [...ids].filter(Boolean).map((id) => ({ id, name: companyName.get(id) || id })).sort((a, b) => a.name.localeCompare(b.name));
  }, [orders, companyName]);

  const filteredOrders = useMemo(() => orders.filter((order) =>
    (!firmId || String(order.firmId || "") === firmId)
    && (!companyId || String(order.companyId || "") === companyId)
    && (!mode || modeOf(order) === mode)), [orders, firmId, companyId, mode]);
  const orderIds = useMemo(() => new Set(filteredOrders.map((order) => String(order.id))), [filteredOrders]);
  const filteredSchedules = useMemo(() => schedules.filter((schedule) => orderIds.has(String(schedule.orderId || ""))), [schedules, orderIds]);

  const tiles = useMemo(() => {
    const live = filteredOrders.filter((order) => order.status !== "Cancelled");
    const aiPending = live.filter((order) => String((order as any).aiApproval || "") === "Pending");
    const salesman = filteredOrders.filter((order) => (!order.status || order.status === "Pending PH") && String((order as any).aiApproval || "") !== "Pending");
    const qtyRequests = extra.qtyRequests.filter((row) => orderIds.has(row.orderId));
    const pendingPo = computePendingPoRows({ orders: filteredOrders, schedules: filteredSchedules, companies });
    const byOrder = new Map<string, OrderSchedule[]>();
    filteredSchedules.forEach((schedule) => byOrder.set(String(schedule.orderId), [...(byOrder.get(String(schedule.orderId)) || []), schedule]));
    const scheduling = filteredOrders
      .filter((order) => order.status === "Pending Scheduling")
      .map((order) => orderScheduleTotals(order, byOrder.get(String(order.id)) || []).yetToSchedule)
      .filter((qty) => qty > 0);
    // Unlinked schedules have no firm: only the Party and Mode filters apply.
    const unlinked = extra.unlinked.filter((row) => (!companyId || row.companyId === companyId) && (!mode || row.mode === mode));
    const production = getPendingProductionPlanSchedules(filteredSchedules, productions, phpJobs, plateJobs, dispatchPlans, loadingSlips, orders);
    const sum = (values: number[]) => values.reduce((total, value) => total + Number(value || 0), 0);
    return [
      { name: "Pending AI Approval", href: "/orders/pending-ai-approval", count: aiPending.length, qty: sum(aiPending.map((order) => Number(order.qty || 0))) },
      { name: "Pending Salesman Approval", href: "/orders/pending-ph", count: salesman.length, qty: sum(salesman.map((order) => Number(order.qty || 0))) },
      { name: "Pending Qty Approval", href: "/orders/pending-qty-approval", count: qtyRequests.length, qty: sum(qtyRequests.map((row) => row.qty)), signed: true },
      { name: "Pending PO & ERP Selection", href: "/production/pending-po", count: pendingPo.length, qty: sum(pendingPo.map((row) => row.schedule ? Number(row.schedule.qty || 0) - Number(row.schedule.canceledQty || 0) : Number(row.order.qty || 0))) },
      { name: "Pending Scheduling", href: "/orders/pending-scheduling", count: scheduling.length, qty: sum(scheduling) },
      { name: "Pending Schedule Linking", href: "/orders/schedule-linking", count: unlinked.length, qty: sum(unlinked.map((row) => row.qty)), note: firmId ? "Not by firm" : "" },
      { name: "Pending Production Plan", href: "/production/pending", count: production.length, qty: sum(production.map((row) => row.pendingQty)) },
    ];
  }, [filteredOrders, filteredSchedules, extra, orderIds, companies, companyId, mode, firmId, productions, phpJobs, plateJobs, dispatchPlans, loadingSlips, orders]);

  // Open order tasks in no stage: only the Mode filter applies (a task has no party yet).
  const orderTasks = useMemo(() => extra.orderTasks.filter((task) => !mode || task.mode === mode), [extra.orderTasks, mode]);
  const loading = ordersLoading || schedulesLoading || productionsLoading;
  const select = "h-9 rounded border-2 border-black bg-yellow-50 px-2 text-xs font-semibold";

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-black text-black">Orders Dashboard</h1>
        <select value={firmId} onChange={(event) => setFirmId(event.target.value)} className={select} aria-label="Firm">
          <option value="">All firms</option>
          {firms.map((firm) => <option key={firm.id} value={firm.id}>{(firm as any).shortName || firm.firmName}</option>)}
        </select>
        <select value={companyId} onChange={(event) => setCompanyId(event.target.value)} className={`${select} max-w-[240px]`} aria-label="Party">
          <option value="">All parties</option>
          {partyOptions.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
        </select>
        <select value={mode} onChange={(event) => setMode(event.target.value)} className={select} aria-label="Mode">
          <option value="">All modes</option>
          {MODES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <button type="button" onClick={() => void loadExtra()} className="flex h-9 items-center gap-1 rounded border-2 border-black bg-white px-3 text-xs font-bold hover:bg-slate-100"><RefreshCw size={14} /> Refresh</button>
      </div>
      {extraError ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{extraError}</div> : null}
      {loading ? <div className="flex items-center gap-2 text-sm text-slate-700"><Spinner /> Loading orders and schedules…</div> : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <button
            key={tile.name}
            type="button"
            onClick={() => navigate(tile.href)}
            className={`rounded border-2 p-3 text-left transition hover:shadow ${tile.count ? "border-black bg-white" : "border-slate-300 bg-slate-50"}`}
          >
            <div className="text-xs font-black uppercase tracking-wide text-slate-700">{tile.name}</div>
            <div className={`mt-1 text-3xl font-black ${tile.count ? "text-indigo-800" : "text-slate-400"}`}>{loading ? "…" : tile.count}</div>
            <div className="text-xs font-semibold text-slate-700">Qty {tile.signed && tile.qty > 0 ? "+" : ""}{fmt(tile.qty)}{tile.note ? <span className="ml-1 text-amber-700">({tile.note})</span> : null}</div>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowTasks((value) => !value)}
          className={`rounded border-2 p-3 text-left transition hover:shadow ${orderTasks.length ? "border-red-600 bg-red-50" : "border-slate-300 bg-slate-50"}`}
        >
          <div className="text-xs font-black uppercase tracking-wide text-slate-700">Order tasks not in any stage</div>
          <div className={`mt-1 text-3xl font-black ${orderTasks.length ? "text-red-700" : "text-slate-400"}`}>{orderTasks.length}</div>
          <div className="text-xs font-semibold text-slate-700">Open order / schedule tasks with nothing punched{firmId || companyId ? <span className="ml-1 text-amber-700">(not by firm or party)</span> : null}</div>
        </button>
      </div>
      {showTasks ? (
        <div className="rounded border-2 border-black bg-white">
          <div className="border-b-2 border-black bg-slate-100 px-3 py-2 text-xs font-black uppercase">Order tasks not in any stage ({orderTasks.length})</div>
          {orderTasks.length ? (
            <ul className="divide-y divide-slate-200">
              {orderTasks.map((task) => (
                <li key={task.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <a href={`#/tasks/all?task=${encodeURIComponent(task.id)}`} className="font-semibold text-indigo-700 underline">{task.title || "(no subject)"}</a>
                  <span className="text-xs text-slate-600">{task.mode} · {task.status} · {task.lastMailAt ? formatDate(task.lastMailAt.slice(0, 10)) : ""}</span>
                </li>
              ))}
            </ul>
          ) : <div className="px-3 py-2 text-sm text-slate-600">None.</div>}
        </div>
      ) : null}
    </div>
  );
}
