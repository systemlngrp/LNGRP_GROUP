import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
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

  const decide = async (row: ReceiptRow, decision: "Approve" | "Reject", text: string) => {
    const remark = String(text || "").trim();
    if (decision === "Reject" && (!remark || remark === String(row.narration || "").trim())) { setError("Write the reason for rejecting in the box."); return; }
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

  const th = "border border-slate-300 bg-slate-100 px-1.5 py-1.5 text-left text-[10px] font-bold uppercase tracking-wide text-slate-700";
  const td = "border border-slate-300 p-1 align-top";
  const columns: Array<[string, number]> = [["Action", 190], ["Payer", 150], ...RECEIPT_FIELD_HEADS];
  return (
    <div className="space-y-3">
      <h2 className="border-b border-black pb-2 text-xl font-bold uppercase tracking-tight text-black">Pending Receipt Approval</h2>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}
      {loading && !rows.length ? <Spinner /> : null}
      {!loading && !rows.length ? <div className="rounded border-2 border-slate-300 p-4 text-sm font-semibold text-slate-600">No receipts waiting.</div> : null}
      {rows.length ? (
        <DragScroll>
          <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: columns.reduce((sum, [, width]) => sum + width, 0) }}>
            <colgroup>{columns.map(([label, width]) => <col key={label} style={{ width }} />)}</colgroup>
            <thead className="sticky top-0 z-10"><tr>{columns.map(([label]) => <th key={label} className={th}>{label}</th>)}</tr></thead>
            <tbody>
              {rows.map((row) => {
                const draft = drafts[row.id];
                if (!draft) return null;
                const set = (next: ReceiptDraft) => setDrafts((current) => ({ ...current, [row.id]: next }));
                const hasLines = draft.lines.length > 0;
                const span = hasLines ? 2 : 1;
                const remark = remarks[row.id] ?? row.narration ?? "";
                const checks = String(row.aiNote || "").trim();
                // No "approve"/"reject" in a title here: the app-wide action-cell CSS keys on it and would
                // force this cell onto one line.
                return (
                  <React.Fragment key={row.id}>
                    <tr className="bg-white">
                      <td className={td} rowSpan={span}>
                        <div className="flex gap-1">
                          <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Approve", remark)} className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-50 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-300 transition hover:bg-emerald-600 hover:text-white disabled:opacity-50"><Check size={15} strokeWidth={2.5} />Approve</button>
                          <button type="button" disabled={busy === row.id} onClick={() => void decide(row, "Reject", remark)} className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-white text-[11px] font-semibold text-red-600 ring-1 ring-red-300 transition hover:bg-red-600 hover:text-white disabled:opacity-50"><X size={15} strokeWidth={2.5} />Reject</button>
                        </div>
                        <textarea value={remark} onChange={(event) => setRemarks((current) => ({ ...current, [row.id]: event.target.value }))} maxLength={1000} rows={4} placeholder="Narration / reason" title="Goes to Tally as the narration on approval; the reason on rejection" className="mt-1 w-full min-w-0 resize-y rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-[11px] leading-snug focus:border-indigo-400 focus:outline-none" />
                        {checks ? <div className="mt-0.5 break-words text-[10px] leading-snug text-red-600">{checks}</div> : null}
                      </td>
                      <td className={td} rowSpan={span}>
                        {row.taskId
                          ? <a href={`#/tasks/all?task=${encodeURIComponent(row.taskId)}`} title="Open the task" className="block break-words font-bold text-indigo-800 underline">{row.companyName || row.payerText || "Customer?"}</a>
                          : <div className="break-words font-bold">{row.companyName || row.payerText || "Customer?"}</div>}
                        <button type="button" onClick={() => set({ ...draft, lines: [...draft.lines, emptyLine()] })} className="mt-0.5 text-[10px] font-semibold text-indigo-700 underline">+ Invoice line</button>
                      </td>
                      <ReceiptFieldCells draft={draft} onChange={set} firms={firms} companies={companies} cellClass={td} />
                    </tr>
                    {hasLines ? <tr className="bg-slate-50/60">
                      <td className={`${td} border-b-2 border-b-slate-400`} colSpan={columns.length - 2}><ReceiptLines draft={draft} onChange={set} hideAdd /></td>
                    </tr> : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </DragScroll>
      ) : null}
    </div>
  );
}

/**
 * The table's box (owner, 15-Dec-2026): grab and drag with the mouse to move left/right and up/down
 * (not on boxes or buttons), the wheel over the header moves sideways, and the scrollbars stay in view.
 */
function DragScroll({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("input, select, textarea, button, a, label")) return;
    const box = ref.current;
    if (!box) return;
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop };
    setDragging(true);
    const move = (e: MouseEvent) => { if (!drag.current || !ref.current) return; ref.current.scrollLeft = drag.current.left - (e.clientX - drag.current.x); ref.current.scrollTop = drag.current.top - (e.clientY - drag.current.y); };
    const up = () => { drag.current = null; setDragging(false); window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    event.preventDefault();
  };
  const onWheel = (event: React.WheelEvent) => {
    const box = ref.current;
    if (!box || !(event.target as HTMLElement).closest("thead") || event.shiftKey) return;
    box.scrollLeft += event.deltaY;
  };
  return (
    <div ref={ref} data-plain-table onMouseDown={onMouseDown} onWheel={onWheel} className={`max-h-[calc(100vh-170px)] overflow-auto rounded-lg border border-slate-300 bg-white ${dragging ? "cursor-grabbing select-none" : "cursor-grab"}`}>
      {children}
    </div>
  );
}
