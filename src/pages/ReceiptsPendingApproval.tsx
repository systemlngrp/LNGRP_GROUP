import React, { useCallback, useEffect, useState } from "react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { formatDate } from "../lib/serial";
import { authHeaders, draftOf, payloadOf, ReceiptEditor, rupees, type ReceiptDraft, type ReceiptRow } from "../components/ReceiptEditor";
import type { Company, Firm } from "../types";

// Pending Receipt Approval (owner, 11-Dec-2026): payments read by the AI from customers'
// payment advices. The accountant checks and corrects them (a remark for every correction),
// then approves (the firm's Receipt No.; on to Pending Tally Posting) or rejects.

export function ReceiptsPendingApproval() {
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ReceiptDraft>>({});
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/receipts?status=Pending", { headers: authHeaders() });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any)?.error || "Unable to load the receipts.");
      const list: ReceiptRow[] = Array.isArray(body) ? body : [];
      setRows(list);
      setDrafts(Object.fromEntries(list.map((row) => [row.id, draftOf(row)])));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const decide = async (row: ReceiptRow, decision: "Approve" | "Reject") => {
    const remark = String(remarks[row.id] || "").trim();
    if (decision === "Reject" && !remark) { setError("Enter the remark to reject."); return; }
    setBusy(row.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(row.id)}/decision`, { method: "POST", headers: authHeaders(true), body: JSON.stringify({ decision, remark, ...(decision === "Approve" ? payloadOf(drafts[row.id]) : {}) }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save the decision.");
      setMessage(decision === "Approve" ? `Receipt ${body.receiptNo} approved; it is now in Pending Tally Posting.` : "Receipt rejected.");
      setRows((current) => current.filter((entry) => entry.id !== row.id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending Receipt Approval</h2>
        <p className="mt-1 text-xs font-semibold text-slate-700">Payments read by AI from customers' payment advices. Check and correct them (a correction needs a remark), then approve or reject with a remark.</p>
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}
      {loading && !rows.length ? <Spinner /> : null}
      {!loading && !rows.length ? <div className="rounded border-2 border-slate-300 p-4 text-sm font-semibold text-slate-600">No receipts waiting.</div> : null}
      {rows.map((row) => (
        <div key={row.id} className="space-y-3 rounded border-2 border-black bg-white p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-black">{row.companyName || row.payerText || "Customer?"}</span>
            <span className="font-black text-indigo-800">{rupees(row.netAmount)}</span>
            <span className="text-xs text-slate-600">{row.receiptDate ? formatDate(row.receiptDate) : "no date"} · {row.mode || "-"} {row.reference || ""} · {row.source || "AI"}</span>
            {row.taskId ? <a href={`#/tasks/all?task=${encodeURIComponent(row.taskId)}`} className="text-xs font-semibold text-indigo-700 underline">Open task</a> : null}
          </div>
          {row.aiNote ? <div className="text-xs font-semibold text-amber-800">{row.aiNote}</div> : null}
          {drafts[row.id] ? <ReceiptEditor draft={drafts[row.id]} onChange={(next) => setDrafts((current) => ({ ...current, [row.id]: next }))} firms={firms} companies={companies} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <input value={remarks[row.id] || ""} onChange={(event) => setRemarks((current) => ({ ...current, [row.id]: event.target.value }))} maxLength={500} placeholder="Remark (needed for a correction or to reject)" className="h-9 w-80 max-w-full rounded border-2 border-black bg-yellow-50 px-2 text-xs" />
            <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Approve")} className="h-9 rounded border-2 border-black bg-emerald-600 px-4 text-xs font-black uppercase text-white disabled:opacity-50">Approve</button>
            <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Reject")} className="h-9 rounded border-2 border-black bg-white px-4 text-xs font-black uppercase text-red-700 disabled:opacity-50">Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}
