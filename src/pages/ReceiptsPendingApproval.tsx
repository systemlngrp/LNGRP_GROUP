import React, { useCallback, useEffect, useState } from "react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { formatDate } from "../lib/serial";
import { authHeaders, draftOf, emptyLine, payloadOf, RECEIPT_FIELD_HEADS, ReceiptFieldCells, ReceiptLines, rupees, type ReceiptDraft, type ReceiptRow } from "../components/ReceiptEditor";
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

  const th = "border border-black px-1.5 py-1 text-left text-[10px] font-black uppercase text-black";
  const td = "border border-black p-1 align-top";
  const columns: Array<[string, number]> = [["Payment", 200], ...RECEIPT_FIELD_HEADS, ["Remark", 170], ["Action", 150]];
  return (
    <div className="space-y-3">
      <h2 className="border-b border-black pb-2 text-xl font-bold uppercase tracking-tight text-black">Pending Receipt Approval</h2>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}
      {loading && !rows.length ? <Spinner /> : null}
      {!loading && !rows.length ? <div className="rounded border-2 border-slate-300 p-4 text-sm font-semibold text-slate-600">No receipts waiting.</div> : null}
      {rows.length ? (
        <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: columns.reduce((sum, [, width]) => sum + width, 0) }}>
            <colgroup>{columns.map(([label, width]) => <col key={label} style={{ width }} />)}</colgroup>
            <thead className="bg-slate-100"><tr>{columns.map(([label]) => <th key={label} className={th}>{label}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, index) => {
                const draft = drafts[row.id];
                if (!draft) return null;
                const set = (next: ReceiptDraft) => setDrafts((current) => ({ ...current, [row.id]: next }));
                const shade = index % 2 ? "bg-slate-50" : "bg-white";
                return (
                  <React.Fragment key={row.id}>
                    <tr className={shade}>
                      <td className={td}>
                        <div className="truncate font-black" title={row.companyName || row.payerText || ""}>{row.companyName || row.payerText || "Customer?"}</div>
                        <div className="font-black text-indigo-800">{rupees(row.netAmount)}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                          <span>{row.source || "AI"}</span>
                          {row.aiNote ? <span title={row.aiNote} className="cursor-help rounded bg-amber-100 px-1 font-bold text-amber-800">AI note</span> : null}
                          {row.taskId ? <a href={`#/tasks/all?task=${encodeURIComponent(row.taskId)}`} className="font-semibold text-indigo-700 underline">Task</a> : null}
                          {!draft.lines.length ? <button type="button" onClick={() => set({ ...draft, lines: [emptyLine()] })} className="font-semibold text-indigo-700 underline">+ Invoice</button> : null}
                        </div>
                      </td>
                      <ReceiptFieldCells draft={draft} onChange={set} firms={firms} companies={companies} cellClass={td} />
                      <td className={td}><input value={remarks[row.id] || ""} onChange={(event) => setRemarks((current) => ({ ...current, [row.id]: event.target.value }))} maxLength={500} placeholder="Remark" className="h-8 w-full min-w-0 rounded border border-black bg-yellow-50 px-1.5 text-[11px]" /></td>
                      <td className={td}>
                        <div className="flex gap-1">
                          <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Approve")} className="h-8 flex-1 rounded border-2 border-black bg-emerald-600 text-[10px] font-black uppercase text-white disabled:opacity-50">Approve</button>
                          <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Reject")} className="h-8 flex-1 rounded border-2 border-black bg-white text-[10px] font-black uppercase text-red-700 disabled:opacity-50">Reject</button>
                        </div>
                      </td>
                    </tr>
                    {draft.lines.length ? <tr className={shade}>
                      <td className={`${td} border-t-0`} />
                      <td className={`${td} border-t-0`} colSpan={columns.length - 1}><ReceiptLines draft={draft} onChange={set} /></td>
                    </tr> : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
