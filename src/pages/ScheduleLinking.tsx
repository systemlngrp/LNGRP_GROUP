import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Link2, Plus, X } from "lucide-react";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { Spinner } from "../components/Spinner";
import type { Company, Order, OrderSchedule } from "../types";
import { computePendingScheduleOrders, fmtDmy, fmtQty, fmtRate, indiaToday, orderItemKey, type PendingScheduleOrder } from "../lib/scheduleEntry";
import { orderScheduleTotals } from "../lib/orderCancelRule";
import { getOrderItemDisplayName } from "../lib/orderItems";

type UnlinkedSchedule = {
  id: string;
  uschNo: string;
  companyId: string;
  companyName: string;
  itemSource: string;
  itemId: string | null;
  itemName: string;
  erpCode: string | null;
  scheduledDate: string;
  qty: number;
  poNumber: string | null;
  remarks: string | null;
  status: string;
  enteredBy: string;
  enteredAt: string;
  linkedBy?: string | null;
  linkedAt?: string | null;
  rejectRemark?: string | null;
  links: Array<{ orderNo: string; scheduleNo: string; qty: number }>;
  whatsappSendStatus?: string | null;
  aiReason?: string | null;
  qtyRequestId?: string | null;
};

/** PO numbers compared loosely ("PO-4521" = "4521"); one field can hold several ("a, b" or "a/b"). */
const loosePo = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(PO|PONO|PONUMBER)(?=\d)/, "");
const splitPos = (value: unknown) => {
  const text = String(value ?? "");
  const slashParts = text.split("/");
  const list = slashParts.length > 1 && slashParts.every((part) => /^\s*\d{6,}\s*$/.test(part)) ? slashParts : text.split(/[,;&]|\band\b/i);
  return list.map(loosePo).filter(Boolean);
};
const nameKey = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const itemKeyOf = (row: UnlinkedSchedule) => (row.itemId ? `${String(row.itemSource || "FG").toUpperCase()}:${row.itemId}` : `OTHER:${String(row.itemName || "").replace(/^OTHER:\s*/i, "").trim().replace(/\s+/g, " ").toLowerCase()}`);
const dmyTime = (value: unknown) => { const date = new Date(String(value || "")); return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

/**
 * Pending Schedule Linking (owner, 8-Dec-2026): Unlinked Schedules entered from New Schedule
 * are linked here to one or more pending orders (the real SCH schedules are made then),
 * or rejected with a reason.
 */
export function ScheduleLinking() {
  const navigate = useNavigate();
  const [orders] = useData<Order>("orders", [], { firmScope: "all" });
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const [companies] = useData<Company>("companies", []);
  const { resolveOrderItem } = useOrderItemCatalog({ includeMaterials: false });

  const [tab, setTab] = useState<"Pending" | "Linked" | "Rejected">("Pending");
  const [rows, setRows] = useState<UnlinkedSchedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [splitQty, setSplitQty] = useState<Record<string, string>>({});
  const [linkDate, setLinkDate] = useState("");
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectRemark, setRejectRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [showOther, setShowOther] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/unlinked-schedules?status=${encodeURIComponent(tab)}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any).error || "Could not load.");
      setRows(Array.isArray(body) ? body : []);
    } catch (error) {
      setLoadError((error as Error).message || "Could not load the unlinked schedules.");
    } finally {
      setLoading(false);
    }
  }, [tab]);
  useEffect(() => { void load(); }, [load]);

  const pendingAll = useMemo(() => computePendingScheduleOrders({ orders, schedules, companies, resolveOrderItem }), [companies, orders, resolveOrderItem, schedules]);

  // Parties sharing this party's GSTIN (e.g. EMAMI LIMITED and EMAMI LIMITED-(PACHARIA)).
  const gstParties = useCallback((companyId: string) => {
    const gst = (id: string) => String(companies.find((company) => String(company.id) === id)?.gstNo || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
    const own = gst(companyId);
    const ids = new Set([companyId]);
    if (own.length === 15) companies.forEach((company) => { if (gst(String(company.id)) === own) ids.add(String(company.id)); });
    return ids;
  }, [companies]);

  // Orders of this party and parties with its GSTIN: same PO and item first, then same item,
  // then same PO; the party's other items are behind a toggle.
  const candidatesFor = useCallback((row: UnlinkedSchedule) => {
    const key = itemKeyOf(row);
    const parties = gstParties(String(row.companyId));
    const pos = splitPos(row.poNumber);
    const wantedName = nameKey(row.itemName);
    return pendingAll
      .filter((order) => parties.has(String(order.order.companyId)))
      .map((order) => {
        const sameItem = Boolean(order.itemKey === key || (row.erpCode && order.erp === row.erpCode) || (!row.itemId && wantedName.length >= 8 && nameKey(order.itemName).includes(wantedName)));
        const samePo = pos.some((po) => loosePo(order.order.poNumber) === po);
        const otherParty = String(order.order.companyId) !== String(row.companyId);
        return { ...order, sameItem, samePo, otherParty, rank: samePo && sameItem ? 0 : sameItem ? 1 : samePo ? 2 : 3 };
      })
      .sort((a, b) => a.rank - b.rank || b.yetToSchedule - a.yetToSchedule);
  }, [gstParties, pendingAll]);

  // Extra PO qty (owner, 9-Dec-2026): approved orders on the same PO and item (also fully
  // scheduled ones) whose qty can be raised for what this schedule needs beyond the balance.
  const raiseTargetsFor = useCallback((row: UnlinkedSchedule) => {
    const parties = gstParties(String(row.companyId));
    const pos = splitPos(row.poNumber);
    if (!pos.length) return [];
    const key = itemKeyOf(row);
    const wantedName = nameKey(row.itemName);
    return orders
      .filter((order) => (order.status === "Pending Scheduling" || order.status === "Scheduled") && parties.has(String(order.companyId)) && pos.some((po) => loosePo(order.poNumber) === po))
      .map((order) => {
        const item = resolveOrderItem(order);
        const itemName = item ? getOrderItemDisplayName(item) : String(order.itemDescription || "");
        const erp = String(item?.erp || order.erpCode || "").trim();
        const sameItem = orderItemKey(order) === key || Boolean(row.erpCode && erp === row.erpCode) || (!row.itemId && wantedName.length >= 8 && nameKey(itemName).includes(wantedName));
        const left = orderScheduleTotals(order, schedules.filter((schedule) => String(schedule.orderId) === String(order.id))).yetToSchedule;
        return { order, itemName, sameItem, left: Math.max(0, left) };
      })
      .filter((entry) => entry.sameItem && entry.left < row.qty)
      .sort((a, b) => b.left - a.left);
  }, [gstParties, orders, resolveOrderItem, schedules]);

  const raiseQty = async (row: UnlinkedSchedule, orderId: string) => {
    setBusy(true);
    setActionError("");
    try {
      const body = await post(`/api/unlinked-schedules/${encodeURIComponent(row.id)}/qty-request`, { orderId });
      setNotice(body.linked
        ? `${row.uschNo}: qty +${fmtQty(body.extra)} approved on ${body.orderNo} and linked (${body.linked}).`
        : `${row.uschNo}: qty increase of ${fmtQty(body.extra)} requested on ${body.orderNo}. It links itself once Admin approves it in Pending Qty Approval.`);
      setOpenId(null);
      await load();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openLink = (row: UnlinkedSchedule) => {
    const candidates = candidatesFor(row).filter((order) => order.sameItem);
    const preferred = candidates.find((order) => order.samePo && order.yetToSchedule >= row.qty) || (candidates.length === 1 && candidates[0].yetToSchedule >= row.qty ? candidates[0] : undefined);
    setSplitQty(preferred ? { [preferred.order.id]: String(row.qty) } : {});
    setShowOther(false);
    const today = indiaToday();
    setLinkDate(row.scheduledDate < today ? today : row.scheduledDate);
    setOpenId(row.id);
    setActionError("");
    setNotice("");
  };

  const post = async (url: string, payload: unknown) => {
    const token = window.localStorage.getItem("authToken") || "";
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Request failed.");
    return body;
  };

  const doLink = async (row: UnlinkedSchedule) => {
    const parts = Object.entries(splitQty).map(([orderId, value]) => ({ orderId, qty: Number(value) })).filter((part) => part.qty > 0);
    const total = parts.reduce((sum, part) => sum + part.qty, 0);
    if (!parts.length) return setActionError("Enter the qty on the order(s) to link.");
    if (Math.abs(total - row.qty) > 1e-9) return setActionError(`Linked qty ${fmtQty(total)} must equal ${fmtQty(row.qty)}.`);
    if (!linkDate || linkDate < indiaToday()) return setActionError("Previous date scheduling is not allowed.");
    setBusy(true);
    setActionError("");
    try {
      const body = await post(`/api/unlinked-schedules/${encodeURIComponent(row.id)}/link`, { parts, scheduledDate: linkDate });
      setNotice(`${row.uschNo} linked: ${(body.links || []).map((link: any) => `${link.scheduleNo} on ${link.orderNo} (${fmtQty(link.qty)})`).join(", ")}`);
      setOpenId(null);
      await load();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doReject = async () => {
    if (!rejectId) return;
    if (!rejectRemark.trim()) return setActionError("Enter the reason for rejecting.");
    setBusy(true);
    setActionError("");
    try {
      await post(`/api/unlinked-schedules/${encodeURIComponent(rejectId)}/reject`, { remark: rejectRemark.trim() });
      setRejectId(null);
      setRejectRemark("");
      await load();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const createOrder = (row: UnlinkedSchedule) => {
    const query = new URLSearchParams({ company: row.companyId || "" });
    if (row.itemId) { query.set("source", row.itemSource || "FG"); query.set("item", row.itemId); }
    navigate(`/orders/form?${query.toString()}`);
  };

  return (
    <div className="w-full space-y-4">
      <h2 className="flex items-center justify-center gap-2 text-xl font-bold uppercase tracking-tight text-black"><Link2 className="h-6 w-6 text-amber-600" /> Pending Schedule Linking</h2>
      <div className="flex flex-wrap justify-center gap-2">
        {(["Pending", "Linked", "Rejected"] as const).map((value) => (
          <button key={value} type="button" onClick={() => { setTab(value); setOpenId(null); }} className={`rounded-full px-4 py-2 text-sm font-bold ${tab === value ? "bg-amber-600 text-white" : "border border-slate-300 bg-white text-slate-700"}`}>{value}</button>
        ))}
      </div>
      {notice && <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">✔ {notice}</div>}
      {loadError && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-700">{loadError}</div>}
      {loading ? <div className="flex justify-center p-6"><Spinner /></div> : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm font-semibold text-slate-500">No {tab.toLowerCase()} unlinked schedules.</div>
      ) : (
        <div data-plain-table className="rounded-xl border border-slate-300 bg-white shadow-sm">
          <table className="w-full table-fixed border-collapse text-xs">
            <colgroup>
              <col className="w-[11%]" />
              <col className="w-[20%]" />
              <col className="w-[8%]" />
              <col className="w-[6%]" />
              <col className="w-[10%]" />
              <col />
              <col className={tab === "Pending" ? "w-[170px]" : "w-[18%]"} />
            </colgroup>
            <thead>
              <tr className="bg-emerald-800 text-[11px] font-black uppercase text-white">
                <th className="!text-left px-2 py-2">USCH No. / Entered</th>
                <th className="!text-left px-2 py-2">Party / Item</th>
                <th className="!text-left px-2 py-2">Sch. Date</th>
                <th className="!text-right px-2 py-2">Qty</th>
                <th className="!text-left px-2 py-2">PO No.</th>
                <th className="!text-left px-2 py-2">AI Reason</th>
                <th className={`${tab === "Pending" ? "!text-center" : "!text-left"} px-2 py-2`}>{tab === "Pending" ? "Action" : tab === "Linked" ? "Linked" : "Rejected"}</th>
              </tr>
            </thead>
            <tbody>
          {rows.map((row) => {
            const open = openId === row.id;
            const candidates = open ? candidatesFor(row) : [];
            const splitTotal = Object.values(splitQty).reduce((sum, value) => sum + (Number(value) || 0), 0);
            const colCount = 7;
            const reason = row.aiReason ? String(row.aiReason).replace(/\s*\(checked [^)]*\)\s*$/, "") : "";
            const long = reason.length > 170;
            return (
              <React.Fragment key={row.id}>
                <tr className={`border-t border-slate-200 align-top ${open ? "bg-amber-50" : "hover:bg-slate-50"}`}>
                  <td className="!text-left px-2 py-2">
                    <div className="font-black text-amber-800">{row.uschNo}</div>
                    <div className="text-[11px] font-semibold text-slate-500">{row.enteredBy} • {dmyTime(row.enteredAt)}</div>
                    {row.remarks && <div className="text-[11px] font-semibold text-slate-500">{row.remarks}</div>}
                    {row.qtyRequestId && <div className="mt-1 w-fit rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-black uppercase text-violet-800">Qty request pending</div>}
                  </td>
                  <td className="!text-left px-2 py-2">
                    <div className="font-bold text-slate-900">{row.companyName}</div>
                    <div className="break-words font-semibold text-slate-600">{row.itemName}{row.erpCode ? ` (${row.erpCode})` : ""}</div>
                  </td>
                  <td className="!text-left px-2 py-2">{fmtDmy(row.scheduledDate)}</td>
                  <td className="!text-right px-2 py-2 font-bold text-emerald-700">{fmtQty(row.qty)}</td>
                  <td className="!text-left px-2 py-2 break-all">{row.poNumber || "-"}</td>
                  <td className="!text-left px-2 py-2 font-semibold leading-snug text-violet-900" title={reason}>
                    {reason ? (
                      <>
                        <span className={long && !expanded[row.id] ? "line-clamp-3" : ""}>{reason}</span>
                        {long && <button type="button" onClick={() => setExpanded((prev) => ({ ...prev, [row.id]: !prev[row.id] }))} className="text-[11px] font-bold text-sky-700 underline">{expanded[row.id] ? "Less" : "More"}</button>}
                      </>
                    ) : "-"}
                  </td>
                  {tab === "Pending" ? (
                    <td className="!text-center px-1 py-2">
                      <div className="flex flex-wrap justify-center gap-1">
                        <button type="button" onClick={() => (open ? setOpenId(null) : openLink(row))} className="rounded-md bg-sky-600 px-2 py-1.5 text-xs font-bold text-white">{open ? "Close" : "Link"}</button>
                        <button type="button" onClick={() => createOrder(row)} className="flex items-center gap-0.5 rounded-md border border-emerald-400 bg-emerald-50 px-2 py-1.5 text-xs font-bold text-emerald-800"><Plus className="h-3.5 w-3.5" /> Order</button>
                        <button type="button" onClick={() => { setRejectId(row.id); setRejectRemark(""); setActionError(""); }} className="rounded-md border border-red-300 bg-red-50 px-2 py-1.5 text-xs font-bold text-red-700">Reject</button>
                      </div>
                    </td>
                  ) : (
                    <td className="!text-left px-2 py-2">
                      {tab === "Linked" && <div className="font-semibold">{row.links.map((link) => `${link.scheduleNo} on ${link.orderNo} (${fmtQty(link.qty)})`).join(", ") || "-"}</div>}
                      {tab === "Rejected" && <div className="font-semibold">{row.rejectRemark || "-"}</div>}
                      <div className="text-[11px] text-slate-500">{row.linkedBy || "-"} • {dmyTime(row.linkedAt)}</div>
                    </td>
                  )}
                </tr>
                {open && (
                  <tr className="bg-amber-50">
                    <td colSpan={colCount} className="!text-left px-3 pb-3">

                  <div className="mt-3 space-y-3 border-t border-slate-200 pt-3 text-left">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-bold uppercase text-slate-600">Schedule Date</label>
                        <input type="date" min={indiaToday()} value={linkDate} onChange={(event) => setLinkDate(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base sm:max-w-xs sm:text-sm" />
                        {row.scheduledDate < indiaToday() && <p className="mt-1 text-xs font-semibold text-amber-700">Entered for {fmtDmy(row.scheduledDate)}, which has passed — pick today or later.</p>}
                      </div>
                      <div className="self-end text-sm font-bold">
                        Linked qty: <span className={Math.abs(splitTotal - row.qty) < 1e-9 ? "text-emerald-700" : "text-red-600"}>{fmtQty(splitTotal)}</span> / {fmtQty(row.qty)}
                      </div>
                    </div>
                    {(() => {
                      const matches = candidates.filter((order) => order.sameItem);
                      if (!matches.length) return <div className="rounded-lg border border-amber-300 bg-amber-100 p-2 text-xs font-semibold text-amber-900">No pending order of this item{row.poNumber ? ` on PO ${row.poNumber}` : ""}. Use “+ Order” to create one, then link.</div>;
                      if (matches[0].yetToSchedule >= row.qty) return null;
                      const room = matches.reduce((sum, order) => sum + Math.max(0, order.yetToSchedule), 0);
                      return <div className="rounded-lg border border-amber-300 bg-amber-100 p-2 text-xs font-semibold text-amber-900">The matching order{matches.length === 1 ? "" : "s"} can take only {fmtQty(room)} of {fmtQty(row.qty)}.{room < row.qty ? " Use “+ Order” for the rest, or raise the order qty." : " Split the qty across them."}</div>;
                    })()}
                    {(() => {
                      if (candidates.some((order) => order.sameItem && order.yetToSchedule >= row.qty)) return null;
                      const targets = raiseTargetsFor(row);
                      if (!targets.length) return null;
                      return (
                        <div className="space-y-1 rounded-lg border border-violet-300 bg-violet-50 p-2 text-xs text-violet-900">
                          <div className="font-bold">Customer raised the PO qty? Raise it on the order; the schedule links itself once Admin approves.</div>
                          {targets.slice(0, 3).map((target) => (
                            <div key={target.order.id} className="flex flex-wrap items-center gap-2">
                              <span><b>{target.order.orderNo}</b> ({target.order.status}) • {target.itemName} • Qty {fmtQty(target.order.qty)} • {fmtQty(target.left)} left</span>
                              <button type="button" disabled={busy} onClick={() => raiseQty(row, String(target.order.id))} className="rounded-md bg-violet-600 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50">Request +{fmtQty(Math.ceil(row.qty - target.left))} on {target.order.orderNo}</button>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    {candidates.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-300 p-3 text-center text-sm font-semibold text-slate-600">No pending order of this party. Use “+ Order” to create one, then link.</div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-600">Enter the qty on the order (split across orders if one is not enough):</p>
                        <div data-plain-table className="rounded-lg border border-slate-300 bg-white">
                          <table className="w-full table-fixed text-xs">
                            <colgroup>
                              <col className="w-[18%]" />
                              <col />
                              <col className="w-[8%]" />
                              <col className="w-[8%]" />
                              <col className="w-[8%]" />
                              <col className="w-[9%]" />
                              <col className="w-[110px]" />
                            </colgroup>
                            <thead className="bg-slate-100 text-[11px] font-black uppercase text-slate-600">
                              <tr>
                                <th className="!text-left px-2 py-1.5">Order No. / Match</th>
                                <th className="!text-left px-2 py-1.5">Item (ERP) / PO / Date</th>
                                <th className="!text-right px-2 py-1.5">Rate</th>
                                <th className="!text-right px-2 py-1.5">Order Qty</th>
                                <th className="!text-right px-2 py-1.5">Scheduled</th>
                                <th className="!text-right px-2 py-1.5">Yet</th>
                                <th className="!text-left px-2 py-1.5">Link Qty</th>
                              </tr>
                            </thead>
                            <tbody>
                              {candidates.filter((order) => order.sameItem || order.samePo || showOther).map((order: PendingScheduleOrder & { sameItem: boolean; samePo: boolean; otherParty: boolean }) => (
                                <tr key={order.order.id} className={`border-t border-slate-200 align-top ${order.samePo && order.sameItem ? "bg-emerald-50" : order.sameItem ? "bg-sky-50" : "bg-white text-slate-500"}`}>
                                  <td className="!text-left px-2 py-1.5">
                                    <div className="font-black text-slate-900">{order.order.orderNo}</div>
                                    <div className="mt-0.5 flex flex-wrap gap-1">
                                      {order.samePo && <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">SAME PO</span>}
                                      {order.sameItem ? <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-bold text-white">SAME ITEM</span> : <span className="rounded bg-slate-500 px-1.5 py-0.5 text-[10px] font-bold text-white">OTHER ITEM</span>}
                                      {order.otherParty && <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{order.companyName}</span>}
                                    </div>
                                  </td>
                                  <td className="!text-left px-2 py-1.5">
                                    <div className="break-words font-semibold">{order.itemName}{order.erp ? <span className="text-slate-500"> ({order.erp})</span> : ""}</div>
                                    <div className="text-[11px] text-slate-500">PO {order.order.poNumber || "-"} • {fmtDmy((order.order as any).poDate || order.order.orderDate)}</div>
                                  </td>
                                  <td className="!text-right px-2 py-1.5">{fmtRate(order.order.rate)}</td>
                                  <td className="!text-right px-2 py-1.5">{fmtQty(order.orderQty)}</td>
                                  <td className="!text-right px-2 py-1.5">{fmtQty(order.scheduledQty)}</td>
                                  <td className="!text-right px-2 py-1.5 font-black text-emerald-700">{fmtQty(order.yetToSchedule)}</td>
                                  <td className="!text-left px-2 py-1">
                                    <input
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      max={order.yetToSchedule}
                                      value={splitQty[order.order.id] || ""}
                                      onChange={(event) => setSplitQty((prev) => ({ ...prev, [order.order.id]: event.target.value }))}
                                      placeholder="Qty"
                                      className={`w-full rounded-md border px-2 py-1.5 text-sm ${Number(splitQty[order.order.id] || 0) > order.yetToSchedule ? "border-red-500" : "border-slate-300"}`}
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {(() => {
                          const hidden = candidates.filter((order) => !order.sameItem && !order.samePo).length;
                          return hidden ? <button type="button" onClick={() => setShowOther((value) => !value)} className="text-xs font-bold text-sky-700 underline">{showOther ? "Hide" : "Show"} {hidden} other item order{hidden === 1 ? "" : "s"} of this party</button> : null;
                        })()}
                      </div>
                    )}
                    {actionError && <div className="rounded-lg border border-red-300 bg-red-50 p-2 text-sm font-semibold text-red-700">{actionError}</div>}
                    <button type="button" disabled={busy || candidates.length === 0} onClick={() => doLink(row)} className="w-full rounded-lg bg-emerald-600 px-6 py-3 text-base font-bold text-white disabled:opacity-50 sm:w-auto">{busy ? <Spinner /> : "Link and create schedule"}</button>
                  </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
            </tbody>
          </table>
        </div>
      )}

      {rejectId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl">
            <div className="flex items-center justify-between"><h3 className="text-base font-black">Reject {rows.find((row) => row.id === rejectId)?.uschNo}</h3><button type="button" onClick={() => setRejectId(null)}><X className="h-5 w-5" /></button></div>
            <textarea value={rejectRemark} onChange={(event) => setRejectRemark(event.target.value)} rows={3} placeholder="Reason (e.g. duplicate, wrong entry)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm" />
            {actionError && <div className="text-sm font-semibold text-red-700">{actionError}</div>}
            <button type="button" disabled={busy} onClick={doReject} className="w-full rounded-lg bg-red-600 px-4 py-3 font-bold text-white disabled:opacity-50">{busy ? <Spinner /> : "Reject"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
