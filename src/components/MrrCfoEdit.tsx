import { useEffect, useMemo, useState } from "react";
import { History, Pencil, X } from "lucide-react";
import { Select } from "./Select";
import { applySupplyTypeTaxRates, summarizeMaterialInLines } from "../lib/materialInTaxes";
import type { MaterialIn, MaterialLine } from "../types";
import { requestFirmChange } from "../lib/firmChange";

// Owner, 30-Dec-2026: the CFO (and super admin) may edit an MRR before Tally posting — only Date, Party,
// Invoice No and, per line, GST Rate and Item. Every change is logged and shown in Edit history.
const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
const GST_RATES = [0, 5, 12, 18, 28];

export function isCfoUser(user: any): boolean {
  const ids = [user?.userId, user?.email].map((v) => String(v || "").trim().toLowerCase());
  if (user?.role === "Admin" && (ids.includes("system.lngrp.in") || ids.includes("system@lngrp.in"))) return true;
  return String(user?.designation || "").trim().toUpperCase() === "CFO";
}

export function canCfoEditMrr(mrr: MaterialIn): boolean {
  return !String((mrr as any).tallyTimestamp || "").trim() && String(mrr.status || "") !== "Completed";
}

export function MrrCfoEditButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" title="Edit MRR (CFO)" onClick={(e) => { e.stopPropagation(); onClick(); }} className="rounded border border-indigo-700 p-1 text-indigo-700 hover:bg-indigo-50">
      <Pencil size={12} />
    </button>
  );
}

export function MrrCfoEditDialog({ mrr, suppliers, materials, firms = [], onClose, onSaved }: {
  mrr: MaterialIn;
  firms?: Array<{ id: string; name?: string; code?: string; shortName?: string }>;
  suppliers: Array<{ id: string; name: string; gstSupplyType?: string }>;
  materials: Array<{ id: string; name: string; erpCode?: unknown; type?: string }>;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [date, setDate] = useState(String(mrr.date || "").slice(0, 10));
  const [supplierId, setSupplierId] = useState(String(mrr.supplierId || ""));
  const [invoiceNo, setInvoiceNo] = useState(String(mrr.invoiceNo || ""));
  const [firmId, setFirmId] = useState(String(mrr.firmId || ""));
  const [lines, setLines] = useState<MaterialLine[]>(() => (mrr.lines || []).map((l) => ({ ...l })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const firmLabel = (id: string) => { const f = firms.find((x) => String(x.id) === String(id)); return String(f?.shortName || f?.code || f?.name || id); };
  const supplierName = (id: string) => suppliers.find((s) => String(s.id) === String(id))?.name || id;
  const supplyType = (String(suppliers.find((s) => String(s.id) === supplierId)?.gstSupplyType || "INTRA_STATE") === "INTER_STATE" ? "INTER_STATE" : "INTRA_STATE") as "INTRA_STATE" | "INTER_STATE";
  const materialOptions = useMemo(() => materials.filter((m) => m.type !== "Reel").map((m) => ({ value: String(m.id), label: `${m.name}${m.erpCode ? ` (${m.erpCode})` : ""}` })), [materials]);
  const supplierOptions = useMemo(() => suppliers.map((s) => ({ value: String(s.id), label: s.name })), [suppliers]);

  const computed = useMemo(() => {
    const taxed = lines.map((l) => applySupplyTypeTaxRates(l, supplyType, { forceFromGstRate: true, invoiceCurrency: (mrr as any).invoiceCurrency, exchangeRate: (mrr as any).exchangeRate }));
    return summarizeMaterialInLines(taxed, mrr.insurance, mrr.otherCharges, mrr.roundOff,
      { expenseCGST: (mrr as any).expenseCGST, expenseSGST: (mrr as any).expenseSGST, expenseIGST: (mrr as any).expenseIGST } as any,
      { invoiceCurrency: (mrr as any).invoiceCurrency, exchangeRate: (mrr as any).exchangeRate });
  }, [lines, supplyType, mrr]);

  const save = async () => {
    setSaving(true); setError("");
    try {
      // Firm change first: it renumbers the MRR (and its gate entry) through the existing firm-move rules.
      if (firmId && firmId !== String(mrr.firmId || "")) {
        await requestFirmChange({ materialInId: mrr.id }, firmId);
        await fetch(`/api/material-in/${encodeURIComponent(mrr.id)}/cfo-edit-log`, { method: "POST", headers: auth(), body: JSON.stringify({ field: "Firm", old: firmLabel(String(mrr.firmId || "")), new: firmLabel(firmId) }) }).catch(() => {});
      }
      const tds = Number((mrr as any).tdsAmount || 0);
      const r = await fetch(`/api/material-in/${encodeURIComponent(mrr.id)}/cfo-edit`, {
        method: "POST", headers: auth(),
        body: JSON.stringify({
          date, supplierId, invoiceNo, lines: computed.lines,
          supplierName: supplierName(supplierId), oldSupplierName: supplierName(String(mrr.supplierId || "")),
          totalInvoiceValue: computed.totalInvoiceValue, totalActualValue: computed.totalActualValue,
          totalCgst: computed.totalCgst, totalSgst: computed.totalSgst, totalIgst: computed.totalIgst,
          totalInvoiceValueAfterGst: computed.totalInvoiceValueAfterGst, totalAmount: computed.totalAmount,
          netSupplierPayable: Math.round((computed.totalAmount - tds) * 100) / 100,
        }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || `Save failed (${r.status})`);
      window.dispatchEvent(new CustomEvent("sync-data-material_in"));
      onSaved?.();
      onClose();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-3" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border-2 border-black bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b-2 border-black px-4 py-3">
          <div><div className="text-lg font-black uppercase">Edit MRR (CFO)</div><div className="text-xs font-semibold text-slate-600">{mrr.transactionNo} · only Firm, Date, Party, Invoice No, GST Rate and Item can be changed</div></div>
          <button type="button" onClick={onClose}><X size={20} /></button>
        </div>
        <div className="space-y-3 overflow-y-auto p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            {firms.length ? <label className="text-xs font-black uppercase">Firm<select value={firmId} onChange={(e) => setFirmId(e.target.value)} className="mt-1 h-10 w-full rounded border-2 border-black px-2 text-sm font-semibold normal-case">{firms.map((f) => <option key={f.id} value={f.id}>{firmLabel(f.id)}</option>)}</select></label> : null}
            <label className="text-xs font-black uppercase">MRR Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 h-10 w-full rounded border-2 border-black px-2 text-sm font-semibold normal-case" /></label>
            <div className="text-xs font-black uppercase">Party<div className="mt-1 normal-case"><Select options={supplierOptions} value={supplierId} onChange={(v: string) => setSupplierId(v || supplierId)} /></div></div>
            <label className="text-xs font-black uppercase">Invoice No<input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className="mt-1 h-10 w-full rounded border-2 border-black px-2 text-sm font-semibold normal-case" /></label>
          </div>
          <div className="overflow-x-auto rounded border border-black">
            <table className="w-full text-sm">
              <thead className="bg-slate-800 text-xs uppercase text-white"><tr><th className="px-2 py-2 text-left">#</th><th className="px-2 py-2 text-left">Item</th><th className="px-2 py-2 text-right">Qty</th><th className="px-2 py-2 text-right">Value</th><th className="px-2 py-2 text-left">GST %</th><th className="px-2 py-2 text-right">GST</th></tr></thead>
              <tbody>
                {computed.lines.map((line, i) => {
                  const editableItem = (line.lineType || "Material") === "Material" && !line.itemSource;
                  return (
                    <tr key={line.id} className="border-t border-slate-300">
                      <td className="px-2 py-1.5">{i + 1}</td>
                      <td className="min-w-[280px] px-2 py-1.5">{editableItem
                        ? <Select compact options={materialOptions} value={String(line.itemId || "")} onChange={(v: string) => { const m = materials.find((x) => String(x.id) === v); if (!m) return; setLines((prev) => prev.map((l, j) => (j === i ? { ...l, itemId: String(m.id), itemName: m.name } : l))); }} />
                        : <span className="font-semibold">{line.itemName || line.serviceName || "-"}</span>}</td>
                      <td className="px-2 py-1.5 text-right">{line.qty} {line.uom}</td>
                      <td className="px-2 py-1.5 text-right">{Number(line.invoiceValue || line.value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                      <td className="px-2 py-1.5"><select value={Number(line.gstRate || 0)} onChange={(e) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, gstRate: Number(e.target.value) } : l)))} className="h-8 rounded border border-black px-1 text-sm">{GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}</select></td>
                      <td className="px-2 py-1.5 text-right">{Number(line.gstAmount || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap justify-end gap-4 text-sm font-bold">
            <span>{supplyType === "INTER_STATE" ? `IGST ₹${computed.totalIgst.toLocaleString("en-IN")}` : `CGST ₹${computed.totalCgst.toLocaleString("en-IN")} · SGST ₹${computed.totalSgst.toLocaleString("en-IN")}`}</span>
            <span>Total ₹{computed.totalAmount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
          </div>
          {error ? <div className="rounded border-2 border-red-600 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</div> : null}
        </div>
        <div className="flex justify-end gap-2 border-t-2 border-black px-4 py-3">
          <button type="button" onClick={onClose} className="rounded border-2 border-black px-4 py-2 text-sm font-bold">Close</button>
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </div>
    </div>
  );
}

export function MrrEditHistoryButton({ mrrId, mrrNo }: { mrrId: string; mrrNo?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" title="Edit history" onClick={(e) => { e.stopPropagation(); setOpen(true); }} className="rounded border border-slate-500 p-1 text-slate-700 hover:bg-slate-100"><History size={12} /></button>
      {open ? <MrrEditHistoryDialog mrrId={mrrId} mrrNo={mrrNo} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function MrrEditHistoryDialog({ mrrId, mrrNo, onClose }: { mrrId: string; mrrNo?: string; onClose: () => void }) {
  const [logs, setLogs] = useState<any[] | null>(null);
  useEffect(() => { fetch(`/api/material-in/${encodeURIComponent(mrrId)}/edit-logs`, { headers: auth() }).then((r) => r.json()).then((b) => setLogs(Array.isArray(b) ? b : [])).catch(() => setLogs([])); }, [mrrId]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-3" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border-2 border-black bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b-2 border-black px-4 py-3"><div className="text-lg font-black uppercase">Edit history {mrrNo ? `· ${mrrNo}` : ""}</div><button type="button" onClick={onClose}><X size={20} /></button></div>
        <div className="overflow-y-auto p-4 text-sm">
          {logs === null ? "Loading…" : !logs.length ? <div className="text-slate-500">No edits recorded.</div> : logs.map((log) => (
            <div key={log.id} className="mb-3 rounded border border-slate-300 p-2">
              <div className="mb-1 text-xs font-black text-slate-700">{log.editedBy} · {new Date(log.editedAt).toLocaleString("en-IN")}</div>
              {(log.changes || []).map((c: any, i: number) => <div key={i}><b>{c.field}:</b> <span className="text-red-700 line-through">{String(c.old ?? "-")}</span> → <span className="text-emerald-700">{String(c.new ?? "-")}</span></div>)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
