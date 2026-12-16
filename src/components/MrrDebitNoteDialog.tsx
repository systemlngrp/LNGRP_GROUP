import React, { useMemo, useState } from "react";
import type { MaterialIn } from "../types";
import { mrrDebitNoteLines, mrrShortage } from "../lib/mrrDebitNote";

type Props = {
  mrr: MaterialIn;
  itemName: (id: string) => string;
  userName: string;
  onClose: () => void;
  onSave: (patch: Partial<MaterialIn>) => Promise<void>;
};

/** Accounts creates the Debit Note for a short MRR (owner, 16-Dec-2026). */
export function MrrDebitNoteDialog({ mrr, itemName, userName, onClose, onSave }: Props) {
  const base = useMemo(() => mrrDebitNoteLines(mrr), [mrr]);
  const [rates, setRates] = useState<number[]>(base.map((l) => l.rate));
  const [no, setNo] = useState(String(mrr.debitNote || `DN-${String(mrr.transactionNo || "").split("/").pop()}`));
  const [date, setDate] = useState(String(mrr.debitNoteDate || new Date().toISOString().slice(0, 10)).slice(0, 10));
  const lineAmounts = base.map((l, i) => Math.round(l.short * Number(rates[i] || 0) * 100) / 100);
  const calc = lineAmounts.reduce((s, v) => s + v, 0);
  const [amountText, setAmountText] = useState("");
  const amount = amountText.trim() === "" ? calc : Number(amountText);
  const [remark, setRemark] = useState(String((mrr as any).debitNoteRemark || ""));
  const [busy, setBusy] = useState(false);
  const ok = no.trim() && date && remark.trim() && amount > 0;
  const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const save = async () => {
    if (!ok) return;
    setBusy(true);
    try {
      await onSave({ debitNote: no.trim(), debitNoteDate: date, debitNoteAmount: Math.round(amount * 100) / 100, debitNoteRemark: remark.trim(), debitNoteBy: userName, debitNoteAt: new Date().toISOString() } as any);
      onClose();
    } catch (e) { alert((e as Error).message || "Could not save the Debit Note."); } finally { setBusy(false); }
  };

  const C = "border border-slate-400 px-2 py-1";
  return (
    <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded border-2 border-black bg-white p-4 shadow-xl">
        <h3 className="text-lg font-black uppercase text-red-700">Create Debit Note</h3>
        <p className="mb-3 text-xs font-bold text-slate-600">{mrr.transactionNo} · Invoice {mrr.invoiceNo || "-"} · Shortage <span className="text-red-700">{mrrShortage(mrr).toLocaleString("en-IN")}</span></p>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <label className="text-[11px] font-black uppercase">Debit Note No<input value={no} onChange={(e) => setNo(e.target.value)} className="mt-0.5 w-full rounded border-2 border-black px-2 py-1.5 text-sm font-normal normal-case" /></label>
          <label className="text-[11px] font-black uppercase">Debit Note Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-0.5 w-full rounded border-2 border-black px-2 py-1.5 text-sm font-normal" /></label>
        </div>
        <table className="mb-3 w-full border-collapse text-xs">
          <thead><tr className="bg-slate-200">{["Item", "Invoice Qty", "Received", "Short", "Rate", "Amount"].map((h) => <th key={h} className={`${C} text-left font-black uppercase`}>{h}</th>)}</tr></thead>
          <tbody>{base.map((l, i) => (
            <tr key={i}>
              <td className={C}>{itemName(l.itemId)}</td>
              <td className={`${C} text-right`}>{l.invoiceQty.toLocaleString("en-IN")}</td>
              <td className={`${C} text-right`}>{l.receivedQty.toLocaleString("en-IN")}</td>
              <td className={`${C} text-right font-bold ${l.short > 0 ? "text-red-700" : ""}`}>{l.short.toLocaleString("en-IN")}</td>
              <td className={C}><input type="number" step="0.01" value={rates[i]} onChange={(e) => setRates((p) => p.map((r, j) => (j === i ? Number(e.target.value) : r)))} className="w-24 rounded border border-black px-1 py-0.5 text-right" /></td>
              <td className={`${C} text-right`}>{money(lineAmounts[i])}</td>
            </tr>
          ))}</tbody>
        </table>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <label className="text-[11px] font-black uppercase">Debit Note Amount (₹)<input type="number" step="0.01" placeholder={money(calc)} value={amountText} onChange={(e) => setAmountText(e.target.value)} className="mt-0.5 w-full rounded border-2 border-black px-2 py-1.5 text-right text-sm font-black" /><span className="text-[10px] font-normal normal-case text-slate-500">Blank = calculated {money(calc)}</span></label>
          <label className="text-[11px] font-black uppercase">Remark *<textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={2} className="mt-0.5 w-full rounded border-2 border-black px-2 py-1 text-sm font-normal normal-case" /></label>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
          <button type="button" disabled={!ok || busy} onClick={save} className="rounded border-2 border-black bg-red-600 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-40">{busy ? "Saving…" : "Save Debit Note"}</button>
        </div>
      </div>
    </div>
  );
}
