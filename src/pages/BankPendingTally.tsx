import React, { useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { rupees } from "../components/ReceiptEditor";
import type { Firm } from "../types";
import { amount, api, BUTTON, dmy, INPUT, NUM, ReferenceCell, TD, TH, type Account, type SavedLine } from "./BankStatements";

// Pending Bank Tally Posting (owner, 28-Dec-2026), in the Receipts section: every saved bank statement transaction not yet
// in Tally. A credit is linked with its AI receipt (customer, invoices, TDS, deductions): by itself when bank account,
// UTR and amount are the same, otherwise picked here. Server: server/bankStatements.ts, server/bankReceiptLink.ts.

type Receipt = { id: string; receiptNo: string | null; companyName: string; receiptDate: string | null; tdsAmount: number; otherDeductions: number; netAmount: number; status: string; invoices: { no: string; matched: boolean; net: number }[] };
type Option = { id: string; receiptNo: string; companyName: string; date: string; reference: string; status: string; suggested: boolean };
type Line = SavedLine & { firmId: string; receipt: Receipt | null; options: Option[] };
type NoLine = { id: string; receiptNo: string; companyName: string; bankAccountId: string; date: string; reference: string; net: number };

function ReceiptCell({ line, busy, onLink, onUnlink }: { line: Line; busy: boolean; onLink: (receiptId: string) => void; onUnlink: () => void }) {
  const [picked, setPicked] = useState("");
  if (!Number(line.credit)) return <span>-</span>;
  const receipt = line.receipt;
  if (receipt) {
    const differs = Math.abs(receipt.netAmount - Number(line.credit)) > 0.004;
    return (
      <div className="space-y-0.5">
        <div className="font-bold">{receipt.companyName || "Customer not decided"}</div>
        <div>{receipt.receiptNo || "Receipt"} · <span className={receipt.status === "Approved" ? "font-bold text-emerald-800" : "font-bold text-red-700"}>{receipt.status === "Approved" ? "Approved" : "Not approved yet"}</span></div>
        {receipt.invoices.length ? <div>Inv {receipt.invoices.map((invoice) => invoice.no).filter(Boolean).join(", ")}</div> : null}
        {receipt.tdsAmount || receipt.otherDeductions ? <div>{[receipt.tdsAmount ? `TDS ${rupees(receipt.tdsAmount)}` : "", receipt.otherDeductions ? `Deductions ${rupees(receipt.otherDeductions)}` : ""].filter(Boolean).join(" · ")}</div> : null}
        {differs ? <div className="font-bold text-red-700">Receipt net is {rupees(receipt.netAmount)}, not the bank amount</div> : null}
        <button type="button" disabled={busy} onClick={onUnlink} className="font-bold text-indigo-700 underline disabled:opacity-50">Unlink</button>
      </div>
    );
  }
  if (!line.options.length) return <span className="font-bold text-red-700">No receipt found</span>;
  const chosen = picked || line.options[0].id;
  return (
    <div className="space-y-1">
      <div className="font-bold">{line.options[0].suggested ? "Suggested" : "Same amount"}</div>
      <select aria-label="Receipt" value={chosen} onChange={(event) => setPicked(event.target.value)} className="h-8 w-full max-w-[280px] rounded border border-black bg-yellow-50 px-1 text-xs text-black">
        {line.options.map((option) => <option key={option.id} value={option.id}>{[option.companyName || "Customer not decided", dmy(option.date), option.reference, option.receiptNo].filter(Boolean).join(" · ")}</option>)}
      </select>
      <button type="button" disabled={busy} onClick={() => onLink(chosen)} className="h-7 rounded border-2 border-black bg-emerald-600 px-3 text-[11px] font-black uppercase text-white disabled:opacity-50">Link</button>
    </div>
  );
}

export function BankPendingTally() {
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [noLine, setNoLine] = useState<NoLine[]>([]);
  const [totals, setTotals] = useState({ total: 0, debit: 0, credit: 0, pageSize: 100 });
  const [filter, setFilter] = useState({ accountId: "", from: "", to: "", search: "", show: "" });
  const [typed, setTyped] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  const request = useRef(0);

  const firmOf = (id: string) => { const firm = firms.find((row) => row.id === id) as any; return String(firm?.shortName || "").trim() || firm?.firmName || accounts.find((account) => account.firmId === id)?.firmName || "-"; };
  const bankOf = (id: string) => { const account = accounts.find((row) => row.id === id); return account ? `${account.bankName} ${account.masked}` : "-"; };

  // Links what is sure first, so the list opens with it.
  useEffect(() => {
    api("accounts").then((body) => setAccounts(body.accounts || [])).catch((err) => setError((err as Error).message));
    api("link-receipts", "POST", {}).then((body) => setNoLine(body.noBankLine || [])).catch((err) => setError((err as Error).message)).finally(() => setReady(true));
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { setFilter((current) => (current.search === typed.trim() ? current : { ...current, search: typed.trim() })); setPage(1); }, 400); return () => window.clearTimeout(timer); }, [typed]);
  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const body = await api(`lines?${new URLSearchParams({ ...filter, pending: "1", page: String(page) })}`);
      if (mine === request.current) { setLines(body.lines || []); setTotals({ total: body.total, debit: body.debit, credit: body.credit, pageSize: body.pageSize }); }
    } catch (err) { if (mine === request.current) setError((err as Error).message); } finally { if (mine === request.current) setLoading(false); }
  }, [filter, page]);
  useEffect(() => { if (ready) void load(); }, [load, ready]);

  const act = async (line: Line, path: string, body: unknown) => {
    setError(""); setBusy(line.id);
    try { await api(`lines/${line.id}/${path}`, "POST", body); await load(); } catch (err) { setError((err as Error).message); } finally { setBusy(0); }
  };
  const set = (patch: Partial<typeof filter>) => { setFilter((current) => ({ ...current, ...patch })); setPage(1); };
  const pages = Math.max(1, Math.ceil(totals.total / totals.pageSize));

  return (
    <div className="space-y-3">
      <div className="border-b border-black pb-3"><h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending Bank Tally Posting</h2></div>
      {error ? <div role="alert" className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      <div className="flex flex-wrap items-center gap-2">
        {[["", "All"], ["linked", "Linked"], ["unlinked", "Credits not linked"], ["debits", "Debits"]].map(([key, label]) => <button key={key} type="button" onClick={() => set({ show: key })} className={`${BUTTON} ${filter.show === key ? "bg-black text-white" : "bg-white text-black"}`}>{label}</button>)}
        <select aria-label="Bank account" value={filter.accountId} onChange={(event) => set({ accountId: event.target.value })} className={`${INPUT} max-w-full`}><option value="">All bank accounts</option>{accounts.map((account) => <option key={account.id} value={account.id}>{firmOf(account.firmId)} · {bankOf(account.id)}</option>)}</select>
        <input type="date" aria-label="From date" value={filter.from} onChange={(event) => set({ from: event.target.value })} className={INPUT} />
        <input type="date" aria-label="To date" value={filter.to} onChange={(event) => set({ to: event.target.value })} className={INPUT} />
        <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Search narration, cheque / UTR, reference, amount" className={`${INPUT} w-80 max-w-full`} />
      </div>
      <div data-plain-table className="max-h-[calc(100vh-240px)] overflow-auto rounded border-2 border-black bg-white">
        <table className="w-full min-w-[1080px] text-xs"><thead className="sticky top-0 z-10 bg-emerald-700 text-white"><tr>{["Date", "Firm / Bank", "Narration", "Cheque / UTR No."].map((head) => <th key={head} className={TH}>{head}</th>)}{["Debit", "Credit"].map((head) => <th key={head} className={`${TH} text-right`}>{head}</th>)}<th className={TH}>AI Receipt</th><th className={TH}>Reference</th></tr></thead>
          <tbody>
            {loading && !lines.length ? <tr><td colSpan={8} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!loading && !lines.length ? <tr><td colSpan={8} className="h-16 text-center font-semibold text-black">No transactions pending for Tally.</td></tr> : null}
            {lines.map((line) => <tr key={line.id}><td className={`${TD} whitespace-nowrap font-bold`}>{dmy(line.txnDate)}</td><td className={TD}><div className="font-bold">{firmOf(line.firmId)}</div>{bankOf(line.bankAccountId)}</td><td className={`${TD} max-w-xs break-words`}>{line.narration}</td><td className={`${TD} break-all`}>{line.chequeNo}</td><td className={NUM}>{amount(line.debit)}</td><td className={NUM}>{amount(line.credit)}</td>
              <td className={TD}><ReceiptCell line={line} busy={busy === line.id} onLink={(receiptId) => void act(line, "link", { receiptId })} onUnlink={() => void act(line, "unlink", {})} /></td>
              <td className={TD}><ReferenceCell line={line} onError={setError} onSaved={(id, value) => setLines((list) => list.map((row) => (row.id === id ? { ...row, reference: value } : row)))} /></td></tr>)}
          </tbody></table>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-black">
        <span>{totals.total} {totals.total === 1 ? "transaction" : "transactions"}</span><span>Debit {rupees(totals.debit)}</span><span>Credit {rupees(totals.credit)}</span>
        <span className="ml-auto flex items-center gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)} className={`${BUTTON} bg-white`}>Prev</button>Page {page} of {pages}<button type="button" disabled={page >= pages || loading} onClick={() => setPage(page + 1)} className={`${BUTTON} bg-white`}>Next</button></span>
      </div>
      {noLine.length ? (
        <details className="rounded border-2 border-amber-600 bg-amber-50 p-2 text-xs text-black">
          <summary className="cursor-pointer text-sm font-black uppercase">Approved receipts not found in the bank statement ({noLine.length})</summary>
          <ul className="mt-2 space-y-1">{noLine.map((row) => <li key={row.id} className="border-t border-black pt-1">{dmy(row.date)} · <b>{row.companyName}</b> · {rupees(row.net)} · {[row.reference, row.receiptNo, bankOf(row.bankAccountId)].filter(Boolean).join(" · ")}</li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}
