import React, { useCallback, useEffect, useState } from "react";
import { Spinner } from "../components/Spinner";
import { formatDate } from "../lib/serial";
import { authHeaders, rupees, type ReceiptRow } from "../components/ReceiptEditor";

// Pending Tally Posting (owner, 11-Dec-2026): approved receipts not yet in Tally. The Tally
// script on the office PC fetches them and reports back the voucher no. (or the error); a
// failed receipt can be sent again once the cause is fixed.

export function ReceiptsPendingTally() {
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/receipts?tally=Open", { headers: authHeaders() });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any)?.error || "Unable to load the receipts.");
      setRows(Array.isArray(body) ? body : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const retry = async (row: ReceiptRow) => {
    const response = await fetch(`/api/receipts/${encodeURIComponent(row.id)}/tally-retry`, { method: "POST", headers: authHeaders(true) });
    if (!response.ok) { setError("Unable to send it again."); return; }
    void load();
  };

  const th = "border border-black px-2 py-2 whitespace-nowrap";
  const td = "border border-black px-2 py-1.5 align-top";
  return (
    <div className="space-y-4">
      <div className="border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending Tally Posting</h2>
        <p className="mt-1 text-xs font-semibold text-slate-700">Approved receipts waiting to be posted to Tally by the Tally script on the office PC. A failed one shows Tally's error; fix the cause, then send it again.</p>
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      <div className="overflow-x-auto rounded border-2 border-black">
        <table className="min-w-full border-collapse text-xs">
          <thead className="bg-[#0e7a63] text-left uppercase text-white">
            <tr>{["Receipt No.", "Date", "Firm", "Customer", "Mode / Ref", "TDS", "Net", "Bills (Tally Inv. No.)", "Status", "Action"].map((head) => <th key={head} className={th}>{head}</th>)}</tr>
          </thead>
          <tbody>
            {loading && !rows.length ? <tr><td colSpan={10} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!loading && !rows.length ? <tr><td colSpan={10} className="h-16 text-center font-semibold text-slate-600">Nothing waiting for Tally.</td></tr> : null}
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-bold`}>{row.receiptNo || "-"}</td>
                <td className={`${td} whitespace-nowrap`}>{row.receiptDate ? formatDate(row.receiptDate) : "-"}</td>
                <td className={td}>{row.firmName || "-"}</td>
                <td className={`${td} font-semibold`}>{row.companyName || "-"}</td>
                <td className={td}>{row.mode || "-"}<div className="text-[11px] text-slate-600">{row.reference || ""}</div></td>
                <td className={`${td} text-right`}>{rupees(row.tdsAmount)}</td>
                <td className={`${td} text-right font-black`}>{rupees(row.netAmount)}</td>
                <td className={td}>{row.lines.filter((line) => line.tallyInvNo).map((line) => line.tallyInvNo).join(", ") || "-"}{row.lines.some((line) => !line.tallyInvNo) ? <div className="text-[11px] font-semibold text-amber-700">{row.lines.filter((line) => !line.tallyInvNo).length} line(s) without a Tally Invoice No. (on account)</div> : null}</td>
                <td className={td}>{row.tallyStatus || "Pending"}{row.tallyError ? <div className="max-w-[260px] text-[11px] font-semibold text-red-700">{row.tallyError}</div> : null}</td>
                <td className={td}>{row.tallyStatus === "Failed" ? <button type="button" onClick={() => void retry(row)} className="h-8 rounded border-2 border-black bg-white px-3 text-[11px] font-black uppercase">Send again</button> : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
