import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarPlus, HelpCircle, Link2 } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { PendingScheduleOrders } from "../components/PendingScheduleOrders";
import type { Company, Order, OrderSchedule } from "../types";
import { getOrderItemDisplayName } from "../lib/orderItems";
import { catalogItemKey, computePendingScheduleOrders, fmtQty, indiaToday, type PendingScheduleOrder } from "../lib/scheduleEntry";

const norm = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * New Schedule (owner, 8-Dec-2026): pick Company and ERP / Item, then either tap one of
 * its pending orders and add a schedule to it, or, when the order is not known, save an
 * Unlinked Schedule that Pending Schedule Linking links to an order later.
 */
export function NewSchedule() {
  const navigate = useNavigate();
  const { canOpenPage } = useAuth();
  const [orders] = useData<Order>("orders", [], { firmScope: "all" });
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const [companies] = useData<Company>("companies", []);
  const { itemsBySource, resolveOrderItem } = useOrderItemCatalog({ includeMaterials: false });

  const [companyId, setCompanyId] = useState("");
  const [itemKey, setItemKey] = useState("");
  const [mode, setMode] = useState<"order" | "unlinked">("order");
  const [orderId, setOrderId] = useState("");
  const [scheduledDate, setScheduledDate] = useState(indiaToday());
  const [qty, setQty] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const pendingAll = useMemo(
    () => computePendingScheduleOrders({ orders, schedules, companies, resolveOrderItem }),
    [companies, orders, resolveOrderItem, schedules]
  );
  const pendingByCompany = useMemo(() => {
    const map = new Map<string, number>();
    pendingAll.forEach((row) => map.set(String(row.order.companyId), (map.get(String(row.order.companyId)) || 0) + 1));
    return map;
  }, [pendingAll]);

  const companyOptions = useMemo(() => companies
    .filter((company) => company.active !== "No")
    .map((company) => {
      const count = pendingByCompany.get(String(company.id)) || 0;
      return { value: String(company.id), label: count ? `${company.name} (${count} pending)` : String(company.name || ""), count };
    })
    .sort((a, b) => (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) || a.label.localeCompare(b.label)), [companies, pendingByCompany]);

  const selectedCompany = companies.find((company) => String(company.id) === companyId);
  const companyPending = useMemo(() => pendingAll.filter((row) => String(row.order.companyId) === companyId), [companyId, pendingAll]);

  // Items of the company (FG / PHP / Plate) plus items of its pending orders (OTHER included).
  const itemChoices = useMemo(() => {
    const choices = new Map<string, { value: string; label: string; name: string; erp: string; source: string; itemId: string; count: number }>();
    if (!companyId) return [];
    const companyName = norm(selectedCompany?.name);
    (["FG", "PHP", "PLATE"] as const).forEach((source) => {
      (itemsBySource[source] || []).forEach((item) => {
        if (norm(item.companyName) !== companyName) return;
        const name = getOrderItemDisplayName(item);
        const erp = String(item.erp || "").trim();
        choices.set(catalogItemKey(item), { value: catalogItemKey(item), label: erp ? `${name} (${erp})` : name, name, erp, source, itemId: String(item.id), count: 0 });
      });
    });
    companyPending.forEach((row) => {
      const existing = choices.get(row.itemKey);
      if (existing) existing.count += 1;
      else choices.set(row.itemKey, { value: row.itemKey, label: row.erp ? `${row.itemName} (${row.erp})` : row.itemName, name: row.itemName, erp: row.erp, source: row.itemKey.startsWith("OTHER:") ? "OTHER" : String(row.order.itemSource || "FG"), itemId: String(row.order.itemId || ""), count: 1 });
    });
    return [...choices.values()]
      .map((choice) => ({ ...choice, label: choice.count ? `${choice.label} • ${choice.count} pending` : choice.label }))
      .sort((a, b) => (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) || a.label.localeCompare(b.label));
  }, [companyId, companyPending, itemsBySource, selectedCompany?.name]);
  const selectedItem = itemChoices.find((choice) => choice.value === itemKey);

  const listRows = useMemo(() => pendingAll.filter((row) => (!companyId || String(row.order.companyId) === companyId) && (!itemKey || row.itemKey === itemKey)), [companyId, itemKey, pendingAll]);
  const selectedRow = pendingAll.find((row) => row.order.id === orderId);

  const resetEntry = () => { setQty(""); setPoNumber(""); setRemarks(""); setError(""); };
  const changeCompany = (value: string) => { setCompanyId(value); setItemKey(""); setOrderId(""); setSaved(""); resetEntry(); };
  const changeItem = (value: string) => { setItemKey(value); setOrderId(""); setSaved(""); setError(""); };
  const pickOrder = (row: PendingScheduleOrder) => {
    setCompanyId(String(row.order.companyId));
    setItemKey(row.itemKey);
    setOrderId(row.order.id);
    setMode("order");
    setSaved("");
    setError("");
  };

  const today = indiaToday();
  const qtyNumber = Number(qty);
  const qtyOver = mode === "order" && selectedRow && Number.isFinite(qtyNumber) && qtyNumber > selectedRow.yetToSchedule;

  const save = async () => {
    setError("");
    setSaved("");
    if (!companyId) return setError("Select the Company.");
    if (!itemKey || !selectedItem) return setError("Select the ERP / Item.");
    if (mode === "order" && !selectedRow) return setError("Tap the order to schedule, or choose “Order not known / not found”.");
    if (!scheduledDate || scheduledDate < today) return setError("Previous date scheduling is not allowed.");
    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) return setError("Enter the Schedule Qty.");
    if (qtyOver) return setError(`Qty cannot be more than Yet to Schedule (${fmtQty(selectedRow!.yetToSchedule)}).`);
    setSaving(true);
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
      const response = mode === "order"
        ? await fetch("/api/schedule-entry", { method: "POST", headers, body: JSON.stringify({ orderId, scheduledDate, qty: qtyNumber }) })
        : await fetch("/api/unlinked-schedules", { method: "POST", headers, body: JSON.stringify({ companyId, itemSource: selectedItem.source, itemId: selectedItem.itemId, itemName: selectedItem.name, erpCode: selectedItem.erp, scheduledDate, qty: qtyNumber, poNumber: poNumber.trim(), remarks: remarks.trim() }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.error || "Could not save the schedule."); return; }
      setSaved(mode === "order"
        ? `Saved ${body.scheduleNo} on ${body.orderNo}${body.fullyScheduled ? " — order is now fully scheduled." : "."}`
        : `Saved Unlinked Schedule ${body.uschNo}. It will be linked to an order in Pending Schedule Linking.`);
      setOrderId("");
      resetEntry();
    } catch {
      setError("Could not save the schedule. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base sm:py-2 sm:text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200";
  const label = "mb-1 block text-xs font-bold uppercase tracking-wide text-slate-600";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        {canOpenPage("/orders/new-entry") && (
          <button type="button" onClick={() => navigate("/orders/new-entry")} className="mb-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">← New Entry</button>
        )}
        <h2 className="flex items-center justify-center gap-2 text-xl font-bold uppercase tracking-tight text-black"><CalendarPlus className="h-6 w-6 text-sky-600" /> New Schedule</h2>
      </div>

      <div className="space-y-4 rounded-2xl border border-sky-200 bg-gradient-to-br from-white to-sky-50 p-4 shadow-sm sm:p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className={label}>Company *</label>
            <Select value={companyId} onChange={changeCompany} options={companyOptions} placeholder="Select company..." />
          </div>
          <div>
            <label className={label}>ERP / Item *</label>
            <Select value={itemKey} onChange={changeItem} options={itemChoices} placeholder={companyId ? "Select item / ERP..." : "Select the company first"} disabled={!companyId} />
          </div>
        </div>

        {companyId && itemKey && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => { setMode("order"); setError(""); }} className={`flex items-center justify-center gap-2 rounded-lg border-2 px-3 py-3 text-sm font-bold ${mode === "order" ? "border-sky-500 bg-sky-100 text-sky-900" : "border-slate-200 bg-white text-slate-600"}`}>
              <Link2 className="h-4 w-4" /> Schedule on an order
            </button>
            <button type="button" onClick={() => { setMode("unlinked"); setOrderId(""); setError(""); }} className={`flex items-center justify-center gap-2 rounded-lg border-2 px-3 py-3 text-sm font-bold ${mode === "unlinked" ? "border-amber-500 bg-amber-100 text-amber-900" : "border-slate-200 bg-white text-slate-600"}`}>
              <HelpCircle className="h-4 w-4" /> Order not known / not found
            </button>
          </div>
        )}

        {mode === "order" && companyId && itemKey && (
          selectedRow ? (
            <div className="rounded-lg border border-sky-300 bg-white p-3 text-sm">
              <div className="font-black text-sky-900">Order {selectedRow.order.orderNo} • PO {selectedRow.order.poNumber || "-"}</div>
              <div className="text-xs text-slate-600">Yet to Schedule: <b className="text-emerald-700">{fmtQty(selectedRow.yetToSchedule)}</b> of {fmtQty(selectedRow.orderQty)}</div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-sky-300 bg-white p-3 text-center text-sm font-semibold text-sky-800">
              {listRows.length ? "Tap the order below to schedule." : "No pending order for this item. Choose “Order not known / not found”."}
            </div>
          )
        )}

        {mode === "unlinked" && companyId && itemKey && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
            This is saved as an <b>Unlinked Schedule</b>. It will not be planned or dispatched until it is linked to an order in Pending Schedule Linking.
          </div>
        )}

        {companyId && itemKey && (mode === "unlinked" || selectedRow) && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={label}>Schedule Date *</label>
              <input type="date" min={today} value={scheduledDate} onChange={(event) => setScheduledDate(event.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={label}>Schedule Qty *</label>
              <input type="number" inputMode="numeric" min={1} value={qty} onChange={(event) => setQty(event.target.value)} placeholder={selectedRow ? `Max ${fmtQty(selectedRow.yetToSchedule)}` : "Qty"} className={`${inputClass} ${qtyOver ? "border-red-500 ring-2 ring-red-200" : ""}`} />
              {qtyOver && <p className="mt-1 text-xs font-bold text-red-600">More than Yet to Schedule ({fmtQty(selectedRow!.yetToSchedule)}).</p>}
            </div>
            {mode === "unlinked" && (
              <>
                <div>
                  <label className={label}>PO Number (if known)</label>
                  <input value={poNumber} onChange={(event) => setPoNumber(event.target.value)} className={inputClass} placeholder="Optional" />
                </div>
                <div>
                  <label className={label}>Remarks</label>
                  <input value={remarks} onChange={(event) => setRemarks(event.target.value)} className={inputClass} placeholder="Optional" />
                </div>
              </>
            )}
          </div>
        )}

        {error && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</div>}
        {saved && <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">✔ {saved}</div>}

        {companyId && itemKey && (mode === "unlinked" || selectedRow) && (
          <button type="button" onClick={save} disabled={saving || Boolean(qtyOver)} className={`w-full rounded-lg px-6 py-3 text-base font-bold text-white shadow disabled:opacity-50 sm:w-auto ${mode === "unlinked" ? "bg-amber-600" : "bg-emerald-600"}`}>
            {saving ? <Spinner /> : mode === "unlinked" ? "Save Unlinked Schedule" : "Save Schedule"}
          </button>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-black uppercase tracking-wide text-slate-700">
          Orders pending scheduling {companyId ? `— ${selectedCompany?.name || ""}` : ""}{selectedItem ? ` / ${selectedItem.name}` : ""} ({listRows.length})
        </h3>
        <PendingScheduleOrders rows={listRows} selectedId={orderId} onSelect={pickOrder} showCompany={!companyId} />
      </div>
    </div>
  );
}
