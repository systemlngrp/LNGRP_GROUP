import React, { useEffect, useState } from "react";
import type { Order } from "../types";

// Owner, 9-Dec-2026: Orders Master "Edit" for an order with invoiced qty 0 (Admin and users
// with the Edit Order permission). Qty, PO Type / No / Date and Rate; reason required.
type HistoryRow = { at: string; reason: string; byName: string; changes: Array<{ field: string; from: unknown; to: unknown }> };
export type OrderEditResult = { qty: number; rate: number; orderAmount: number; poType: string; poNumber: string; poDate: string; status: string; slipsChanged: number };

const token = () => { try { return window.localStorage.getItem("authToken") || ""; } catch { return ""; } };
const fmtAt = (value: string) => { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

export function OrderEditModal({ order, onClose, onSaved }: { order: Order; onClose: () => void; onSaved: (result: OrderEditResult) => void }) {
  const o = order as any;
  const [qty, setQty] = useState(String(Number(o.qty) || ""));
  const [rate, setRate] = useState(String(Number(o.rate) || ""));
  const [poType, setPoType] = useState<"Verbal" | "Ref No.">(o.poType === "Ref No." ? "Ref No." : "Verbal");
  const [poNumber, setPoNumber] = useState(String(o.poNumber || ""));
  const [poDate, setPoDate] = useState(String(o.poDate || "").slice(0, 10));
  const [reason, setReason] = useState("");
  const [info, setInfo] = useState<{ invoiced: number; loaded: number; minQty: number; history: HistoryRow[] } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/orders/${encodeURIComponent(order.id)}/edit-info`, { headers: { Authorization: `Bearer ${token()}` } })
      .then(async (response) => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || "Unable to load the order."); return body; })
      .then((body) => { if (active) setInfo(body); })
      .catch((err) => { if (active) setError((err as Error).message); });
    return () => { active = false; };
  }, [order.id]);

  const blocked = Boolean(info && info.invoiced > 0);
  const save = async () => {
    setError("");
    if (!reason.trim()) { setError("Enter the reason for the edit."); return; }
    setSaving(true);
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.id)}/edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ qty: Number(qty), rate: Number(rate), poType, poNumber: poNumber.trim(), poDate, reason: reason.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to edit the order.");
      onSaved(body);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const amount = Math.round((Number(qty) || 0) * (Number(rate) || 0) * 100) / 100;
  const input = "mt-1 h-10 w-full rounded border-2 border-black bg-yellow-50 px-3 text-sm font-semibold";
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => { if (!saving) onClose(); }}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded border-2 border-black bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h3 className="text-lg font-black uppercase">Edit Order</h3>
        <p className="mt-1 text-sm text-slate-700">Order <span className="font-bold text-black">{o.orderNo}</span> · ERP {o.erpCode}</p>
        {info && <p className="mt-1 text-xs font-semibold text-slate-700">Invoiced {info.invoiced} · Loaded {info.loaded} · Qty can't go below {info.minQty}</p>}
        {blocked && <p className="mt-2 rounded bg-red-50 px-2 py-1 text-sm font-bold text-red-700">This order already has qty invoiced, so it can't be edited.</p>}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-sm font-bold">Order Qty<input type="number" min={1} step={1} value={qty} onChange={(event) => setQty(event.target.value)} onWheel={(event) => (event.target as HTMLInputElement).blur()} className={input} /></label>
          <label className="text-sm font-bold">Rate<input type="number" min={0} step="0.01" value={rate} onChange={(event) => setRate(event.target.value)} onWheel={(event) => (event.target as HTMLInputElement).blur()} className={input} /></label>
        </div>
        <p className="mt-1 text-xs font-semibold text-slate-700">Order Amount: ₹{amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
        <div className="mt-3 text-sm font-bold">PO Type</div>
        <div className="mt-1 flex gap-2">
          {(["Verbal", "Ref No."] as const).map((type) => <button key={type} type="button" onClick={() => setPoType(type)} className={`rounded border-2 px-4 py-2 text-sm font-bold ${poType === type ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white"}`}>{type}</button>)}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="text-sm font-bold">PO No{poType === "Verbal" ? <div className="mt-1 h-10 rounded border-2 border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold">Made automatically</div> : <input type="text" value={poNumber} maxLength={100} onChange={(event) => setPoNumber(event.target.value)} className={input} />}</label>
          <label className="text-sm font-bold">PO Date<input type="date" value={poDate} onChange={(event) => setPoDate(event.target.value)} className={input} /></label>
        </div>
        <label className="mt-3 block text-sm font-bold">Reason<input type="text" value={reason} maxLength={500} placeholder="e.g. Customer sent new PO 4800002773" onChange={(event) => setReason(event.target.value)} className={input} /></label>
        <p className="mt-2 text-xs text-slate-700">A new rate is also applied to this order's loading slips that are not invoiced yet.</p>
        {error && <p className="mt-2 text-sm font-bold text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="rounded border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-50">Close</button>
          <button type="button" disabled={saving || blocked || !info} onClick={save} className="rounded bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
        </div>
        <div className="mt-5 border-t pt-3">
          <div className="text-sm font-black uppercase">Edit History</div>
          {!info ? <p className="text-xs text-slate-600">Loading…</p> : !info.history.length ? <p className="text-xs text-slate-600">No edits yet.</p> : (
            <ul className="mt-1 space-y-2">
              {info.history.map((row, index) => (
                <li key={index} className="rounded border border-slate-300 p-2 text-xs text-black">
                  <div className="font-bold">{fmtAt(row.at)} · {row.byName}</div>
                  {row.changes.map((change, i) => <div key={i}>{change.field}: {String(change.from ?? "") || "-"} → {String(change.to ?? "") || "-"}</div>)}
                  <div className="italic">Reason: {row.reason}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
