import React, { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { authHeaders, draftOf, emptyLine, payloadOf, ReceiptEditor, ReceiptLines, rupees, type ReceiptDraft, type ReceiptRow } from "../components/ReceiptEditor";
import type { Company, Firm } from "../types";
import { BUTTON, dmy, INPUT, NUM, TD, TH } from "./BankStatements";

// Bank Receipt Approval, Money Not Received Yet and Pending Tally Posting (owner, 29-Dec-2026), in the Receipts section. Money received is approved
// only here, on its bank statement line, together with the payment advices (AI receipts) linked with it: one line can carry
// several. What is not set against an invoice is On Account and is set against invoices later in the On Account tab.
// Server: server/bankReceipts.ts.

type Receipt = ReceiptRow & { onAccount: number; creditNotePending: number };
type Option = { id: string; companyName: string; date: string; reference: string; net: number; suggested: boolean };
type Line = { id: number; bankAccountId: string; firmId: string; txnDate: string; credit: number; chequeNo: string | null; narration: string | null; reference: string | null; txnType: string | null; approvedBy: string | null; tallyStatus: string; tallyVoucherNo: string | null; tallyNote: string | null; tallyBy: string | null; tallyAt: string | null; receipts: Receipt[]; open: number; options: Option[] };
type Account = { id: string; firmId: string; firmName: string; bankName: string; masked: string };
type LogRow = { at: string; byName: string | null; what: string; detail: string | null };

class ApiError extends Error { constructor(message: string, readonly code: string) { super(message); } }
async function api(path: string, method = "GET", body?: unknown) {
  const response = await fetch(`/api/bank-receipts/${path}`, { method, headers: authHeaders(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(result?.error || "The server did not answer. Please try again.", result?.code || "");
  return result;
}
const when = (at: string) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const modeOfLine = (type: string | null) => (["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash"].includes(String(type)) ? String(type) : "Other");
const LINK = "font-bold text-indigo-700 underline disabled:opacity-50";
const Message = ({ error, message }: { error: string; message: string }) => <>
  {error ? <div role="alert" className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
  {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}
</>;

function useNames() {
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => { api("accounts").then((body) => setAccounts(body.accounts || [])).catch(() => undefined); }, []);
  const firmOf = (id?: string) => { const firm = firms.find((row) => row.id === id) as any; return String(firm?.shortName || "").trim() || firm?.firmName || accounts.find((account) => account.firmId === id)?.firmName || "-"; };
  const bankOf = (id?: string) => { const account = accounts.find((row) => row.id === id); return account ? `${account.bankName} ${account.masked}` : "-"; };
  return { firms, accounts, firmOf, bankOf };
}

/** Who linked, approved or changed what. */
function History({ query }: { query: string }) {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  return (
    <details onToggle={(event) => { if ((event.target as HTMLDetailsElement).open && !rows) api(`log?${query}`).then((body) => setRows(body.log || [])).catch(() => setRows([])); }} className="text-xs text-black">
      <summary className="cursor-pointer font-bold text-indigo-700 underline">History</summary>
      {rows === null ? <Spinner /> : rows.length ? <ul className="mt-1 space-y-0.5">{rows.map((row, index) => <li key={index} className="break-words">{when(row.at)} · <b>{row.what}</b> · {row.byName || "-"}{row.detail ? ` · ${row.detail}` : ""}</li>)}</ul> : <div className="mt-1">Nothing recorded yet.</div>}
    </details>
  );
}

/** What a receipt settles, in short. */
function ReceiptSummary({ receipt }: { receipt: Receipt }) {
  const invoices = receipt.lines.filter((line) => line.invoiceId && line.tallyInvNo).map((line) => line.tallyInvNo);
  return (
    <div>
      <div className="font-bold">{receipt.companyName || receipt.payerText || "Customer not decided"}</div>
      {receipt.receiptNo ? <div>{receipt.receiptNo}</div> : null}
      {invoices.length ? <div className="break-words">Inv {invoices.join(", ")}</div> : null}
      {receipt.tdsAmount || receipt.otherDeductions ? <div>{[receipt.tdsAmount ? `TDS ${rupees(receipt.tdsAmount)}` : "", receipt.otherDeductions ? `Deductions ${rupees(receipt.otherDeductions)}` : ""].filter(Boolean).join(" · ")}</div> : null}
      {receipt.lines.flatMap((line) => line.creditNotes?.items || []).filter((item) => item.key).map((item) => <div key={item.key}>Credit Note {item.no} {rupees(item.amount)}</div>)}
      {receipt.creditNotePending > 0 ? <div className="font-bold text-red-700">Credit note pending {rupees(receipt.creditNotePending)}</div> : null}
      {receipt.onAccount > 0 ? <div className="font-bold text-amber-800">On Account {rupees(receipt.onAccount)}</div> : null}
    </div>
  );
}

function useLines(status: "Pending" | "Approved", setError: (text: string) => void, tally = "") {
  const [lines, setLines] = useState<Line[]>([]);
  const [totals, setTotals] = useState({ total: 0, credit: 0, pageSize: 50 });
  const [filter, setFilter] = useState({ accountId: "", from: "", to: "", search: "" });
  const [typed, setTyped] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const request = useRef(0);
  // Links what is sure first, so the list opens with it.
  useEffect(() => { api("refresh", "POST", {}).catch((err) => setError((err as Error).message)).finally(() => setReady(true)); }, []);
  useEffect(() => { const timer = window.setTimeout(() => { setFilter((current) => (current.search === typed.trim() ? current : { ...current, search: typed.trim() })); setPage(1); }, 400); return () => window.clearTimeout(timer); }, [typed]);
  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const body = await api(`lines?${new URLSearchParams({ ...filter, status, tally, page: String(page) })}`);
      if (mine === request.current) { setLines(body.lines || []); setTotals({ total: body.total, credit: body.credit, pageSize: body.pageSize }); }
    } catch (err) { if (mine === request.current) setError((err as Error).message); } finally { if (mine === request.current) setLoading(false); }
  }, [filter, page, status, tally]);
  useEffect(() => { if (ready) void load(); }, [load, ready]);
  const set = (patch: Partial<typeof filter>) => { setFilter((current) => ({ ...current, ...patch })); setPage(1); };
  return { lines, totals, filter, set, typed, setTyped, page, setPage, loading, load };
}
type Lines = ReturnType<typeof useLines>;

/** One line on top (owner, 29-Dec-2026): the tabs, bank account, dates and search; nothing else. */
function Filters({ list, names, lead }: { list: Lines; names: ReturnType<typeof useNames>; lead?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {lead}
      <select aria-label="Bank account" value={list.filter.accountId} onChange={(event) => list.set({ accountId: event.target.value })} className={`${INPUT} w-40`}><option value="">All bank accounts</option>{names.accounts.map((account) => <option key={account.id} value={account.id}>{names.firmOf(account.firmId)} · {names.bankOf(account.id)}</option>)}</select>
      <input type="date" aria-label="From date" title="From date" value={list.filter.from} onChange={(event) => list.set({ from: event.target.value })} className={`${INPUT} w-32`} />
      <input type="date" aria-label="To date" title="To date" value={list.filter.to} onChange={(event) => list.set({ to: event.target.value })} className={`${INPUT} w-32`} />
      <input value={list.typed} onChange={(event) => list.setTyped(event.target.value)} aria-label="Search" title="Search customer, narration, UTR, amount" placeholder="Search" className={`${INPUT} min-w-0 max-w-sm flex-1 basis-28`} />
    </div>
  );
}
function Pager({ list }: { list: Lines }) {
  const pages = Math.max(1, Math.ceil(list.totals.total / list.totals.pageSize));
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-black">
      <span>{list.totals.total} bank {list.totals.total === 1 ? "line" : "lines"}</span><span>Total {rupees(list.totals.credit)}</span>
      <span className="ml-auto flex items-center gap-2"><button type="button" disabled={list.page <= 1 || list.loading} onClick={() => list.setPage(list.page - 1)} className={`${BUTTON} bg-white`}>Prev</button>Page {list.page} of {pages}<button type="button" disabled={list.page >= pages || list.loading} onClick={() => list.setPage(list.page + 1)} className={`${BUTTON} bg-white`}>Next</button></span>
    </div>
  );
}

/** One bank line opened: its advices to check and correct, or the customer to enter when no advice came. */
function ApproveBox({ line, names, companies, onClose, onChanged, onApproved }: { line: Line; names: ReturnType<typeof useNames>; companies: Company[]; onClose: () => void; onChanged: () => Promise<void>; onApproved: (text: string) => void }) {
  type Entry = { id: string; draft: ReceiptDraft; remark: string; aiNote: string; taskId: string };
  const fresh = (): Entry[] => {
    const bank = { bankAccountId: line.bankAccountId, firmId: line.firmId, receiptDate: line.txnDate };
    if (line.receipts.length) return line.receipts.map((receipt) => ({ id: receipt.id, draft: { ...draftOf(receipt), ...bank, mode: receipt.mode || modeOfLine(line.txnType), reference: receipt.reference || line.chequeNo || "" }, remark: receipt.narration || "", aiNote: receipt.aiNote || "", taskId: receipt.taskId || "" }));
    return [{ id: "", draft: { ...draftOf(), ...bank, mode: modeOfLine(line.txnType), reference: line.chequeNo || "", grossAmount: String(line.credit), netAmount: String(line.credit), lines: [emptyLine()] }, remark: "", aiNote: "", taskId: "" }];
  };
  const signature = line.receipts.map((receipt) => receipt.id).join();
  const [entries, setEntries] = useState<Entry[]>(fresh);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(false);
  useEffect(() => { setEntries(fresh()); setPicked(""); setAgain(false); }, [signature]);
  const set = (index: number, patch: Partial<Entry>) => { setAgain(false); setEntries((list) => list.map((entry, at) => (at === index ? { ...entry, ...patch } : entry))); };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(""); try { await work(); } catch (err) { setError((err as Error).message); setAgain(err instanceof ApiError && err.code === "advice-waiting"); } finally { setBusy(false); } };
  const total = entries.reduce((sum, entry) => sum + Math.round(Number(entry.draft.netAmount || 0) * 100), 0) / 100;
  const equal = Math.abs(total - line.credit) < 0.005;
  const chosen = picked || line.options[0]?.id || "";
  const approve = () => run(async () => {
    // An empty invoice line means the money stays On Account.
    const receipts = entries.map((entry) => { const payload = payloadOf(entry.draft); return { ...payload, id: entry.id, remark: entry.remark, lines: payload.lines.filter((row) => row.invoiceId || row.invoiceText || row.net || row.amount || row.deductions) }; });
    const body = await api(`lines/${line.id}/approve`, "POST", { receipts, sure: again });
    onApproved(`Approved: ${body.receiptNos.join(", ")}. It is now in Pending Tally Posting.`);
  });
  return (
    <div className="space-y-3 rounded border-2 border-emerald-700 bg-emerald-50/40 p-3 text-xs text-black">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="text-base font-black">{rupees(line.credit)} <span className="text-sm font-bold">received on {dmy(line.txnDate)}</span></div><div className="break-words">{names.firmOf(line.firmId)} · {names.bankOf(line.bankAccountId)} · {line.narration}{line.chequeNo ? ` · ${line.chequeNo}` : ""}</div></div>
        <button type="button" title="Close" aria-label="Close" onClick={onClose}><X size={18} /></button>
      </div>
      <Message error={error} message="" />
      {!line.receipts.length ? <div className="font-bold">No payment advice is linked. Link one below, or enter the customer here.</div> : null}
      {entries.map((entry, index) => (
        <div key={entry.id || "new"} className="space-y-2 rounded border-2 border-black bg-white p-2">
          {entry.id ? <div className="flex flex-wrap items-center gap-3"><b>Payment advice {entries.length > 1 ? index + 1 : ""}</b>{entry.taskId ? <a href={`#/tasks/all?task=${encodeURIComponent(entry.taskId)}`} className={LINK}>Open the mail</a> : null}<button type="button" disabled={busy} onClick={() => void run(async () => { await api(`lines/${line.id}/unlink`, "POST", { receiptId: entry.id }); await onChanged(); })} className={LINK}>Unlink</button></div> : null}
          <ReceiptEditor draft={entry.draft} onChange={(draft) => set(index, { draft })} firms={names.firms} companies={companies} hide={["Firm", "Bank", "Date"]} onAccount receiptId={entry.id} />
          <label className="flex flex-col gap-0.5"><span className="text-[10px] font-black uppercase">Narration</span><textarea value={entry.remark} onChange={(event) => set(index, { remark: event.target.value })} maxLength={1000} rows={2} placeholder="Left empty, the app writes the narration" className="w-full max-w-3xl rounded border border-black bg-yellow-50 p-1.5" /></label>
          {entry.aiNote ? <div className="break-words text-red-700">{entry.aiNote}</div> : null}
        </div>
      ))}
      {line.options.length ? (
        <div className="flex flex-wrap items-end gap-2 rounded border border-black bg-white p-2">
          <label className="flex min-w-0 flex-col gap-0.5"><span className="text-[10px] font-black uppercase">Link a payment advice ({rupees(line.open)} open)</span>
            <select value={chosen} onChange={(event) => setPicked(event.target.value)} className={`${INPUT} max-w-full`}>{line.options.map((option) => <option key={option.id} value={option.id}>{option.suggested ? "Suggested: " : ""}{[option.companyName || "Customer not decided", rupees(option.net), dmy(option.date), option.reference].filter(Boolean).join(" · ")}</option>)}</select></label>
          <button type="button" disabled={busy} onClick={() => void run(async () => { await api(`lines/${line.id}/link`, "POST", { receiptId: chosen }); await onChanged(); })} className={`${BUTTON} bg-white text-black`}>Link</button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !equal} onClick={() => void approve()} className={`${BUTTON} bg-emerald-600 text-white`}>{busy ? "Please wait…" : again ? "Approve anyway" : "Approve"}</button>
        {equal ? null : <span className="font-bold text-red-700">Net amounts are {rupees(total)}; the bank received {rupees(line.credit)}. They must be equal.</span>}
      </div>
      <History query={`lineId=${line.id}`} />
    </div>
  );
}

function ToApprove({ names, tabs }: { names: ReturnType<typeof useNames>; tabs: React.ReactNode }) {
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const [openId, setOpenId] = useState(0);
  const list = useLines("Pending", setError);
  return (
    <div className="space-y-3">
      <Message error={error} message={message} />
      <Filters list={list} names={names} lead={tabs} />
      <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="w-full min-w-[960px] text-xs"><thead className="bg-emerald-700 text-white"><tr>{["Date", "Firm", "Bank", "Narration", "Cheque or UTR No."].map((head) => <th key={head} className={TH}>{head}</th>)}<th className={`${TH} text-right`}>Amount Received</th><th className={TH}>Payment Advice</th><th className={TH}>Action</th></tr></thead>
          <tbody>
            {list.loading && !list.lines.length ? <tr><td colSpan={8} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!list.loading && !list.lines.length ? <tr><td colSpan={8} className="h-16 text-center font-semibold text-black">No money received is waiting for approval.</td></tr> : null}
            {list.lines.map((line) => <React.Fragment key={line.id}>
              <tr className={openId === line.id ? "bg-emerald-50" : ""}><td className={`${TD} whitespace-nowrap font-bold`}>{dmy(line.txnDate)}</td><td className={`${TD} font-bold`}>{names.firmOf(line.firmId)}</td><td className={TD}>{names.bankOf(line.bankAccountId)}</td><td className={`${TD} max-w-xs break-words`}>{line.narration}</td><td className={`${TD} break-all`}>{line.chequeNo}</td><td className={`${NUM} font-bold`}>{rupees(line.credit)}</td>
                <td className={TD}><div className="space-y-1">{line.receipts.map((receipt) => <React.Fragment key={receipt.id}><ReceiptSummary receipt={receipt} /></React.Fragment>)}
                  {line.receipts.length ? (Math.abs(line.open) > 0.004 ? <div className="font-bold text-red-700">{line.open > 0 ? `${rupees(line.open)} still open` : `${rupees(-line.open)} more than received`}</div> : null) : line.options[0]?.suggested ? <div className="font-bold text-amber-800">Suggested: {line.options[0].companyName || "customer not decided"}</div> : <div className="font-bold text-red-700">No advice found</div>}</div></td>
                <td className={TD}><button type="button" onClick={() => { setMessage(""); setOpenId(openId === line.id ? 0 : line.id); }} className={`${BUTTON} ${openId === line.id ? "bg-white text-black" : "bg-emerald-600 text-white"}`}>{openId === line.id ? "Close" : "Open"}</button></td></tr>
              {openId === line.id ? <tr><td colSpan={8} className="border border-black p-2"><ApproveBox line={line} names={names} companies={companies} onClose={() => setOpenId(0)} onChanged={list.load} onApproved={(text) => { setOpenId(0); setMessage(text); void list.load(); }} /></td></tr> : null}
            </React.Fragment>)}
          </tbody></table>
      </div>
      <Pager list={list} />
    </div>
  );
}

function NotReceived({ names }: { names: ReturnType<typeof useNames> }) {
  const [rows, setRows] = useState<ReceiptRow[] | null>(null);
  const [error, setError] = useState("");
  const load = () => api("refresh", "POST", {}).catch(() => undefined).then(() => api("not-received")).then((body) => setRows(body.receipts || [])).catch((err) => { setError((err as Error).message); setRows([]); });
  useEffect(() => { void load(); }, []);
  const reject = async (row: ReceiptRow) => {
    const remark = window.prompt(`Reject the payment advice of ${row.companyName || row.payerText || "this customer"} (${rupees(row.netAmount)})? Write the reason:`);
    if (!remark?.trim()) return;
    setError("");
    const response = await fetch(`/api/receipts/${encodeURIComponent(row.id)}/decision`, { method: "POST", headers: authHeaders(true), body: JSON.stringify({ decision: "Reject", remark }) });
    if (!response.ok) { setError((await response.json().catch(() => ({})))?.error || "Unable to reject."); return; }
    void load();
  };
  return (
    <div className="space-y-3">
      <Message error={error} message="" />
      <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="w-full min-w-[820px] text-xs"><thead className="bg-emerald-700 text-white"><tr>{["Date", "Customer", "Firm", "Bank", "Mode", "Cheque or UTR No."].map((head) => <th key={head} className={TH}>{head}</th>)}<th className={`${TH} text-right`}>Net</th><th className={TH}>Status</th><th className={TH}>Action</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={9} className="h-16 text-center"><Spinner /></td></tr> : rows.length ? rows.map((row) => <tr key={row.id}><td className={`${TD} whitespace-nowrap font-bold`}>{dmy(row.receiptDate)}</td><td className={TD}><div className="font-bold">{row.companyName || row.payerText || "Customer not decided"}</div>{row.taskId ? <a href={`#/tasks/all?task=${encodeURIComponent(row.taskId)}`} className={LINK}>Open the mail</a> : null}</td><td className={`${TD} font-bold`}>{row.firmId ? names.firmOf(row.firmId) : "-"}</td><td className={TD}>{row.bankAccountId ? names.bankOf(row.bankAccountId) : "Not shown"}</td><td className={TD}>{row.mode || "-"}</td><td className={`${TD} break-all`}>{row.reference || "-"}</td><td className={`${NUM} font-bold`}>{rupees(row.netAmount)}</td><td className={TD}>{row.status === "Approved" ? `Approved earlier (${row.receiptNo || "-"})` : "Money not received yet"}</td><td className={TD}>{row.status === "Pending" ? <button type="button" onClick={() => void reject(row)} className={`${BUTTON} bg-white text-red-700`}>Reject</button> : null}</td></tr>)
              : <tr><td colSpan={9} className="h-16 text-center font-semibold text-black">Every payment advice is linked with its bank line.</td></tr>}
          </tbody></table>
      </div>
    </div>
  );
}

/** Approved receipts still to be set: against invoices (On Account), or against a credit note. */
function OnAccount({ names, notes = false }: { names: ReturnType<typeof useNames>; notes?: boolean }) {
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [openId, setOpenId] = useState(""); const [draft, setDraft] = useState<ReceiptDraft | null>(null); const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const amountOf = (row: Receipt) => (notes ? row.creditNotePending : row.onAccount);
  const load = () => (notes ? api("refresh", "POST", {}).catch(() => undefined).then(() => api("credit-note-pending")) : api("on-account")).then((body) => setRows(body.receipts || [])).catch((err) => { setError((err as Error).message); setRows([]); });
  useEffect(() => { void load(); }, []);
  const open = (row: Receipt) => { setMessage(""); setError(""); setRemark(""); if (openId === row.id) { setOpenId(""); return; } const next = draftOf(row); setDraft({ ...next, lines: notes ? next.lines : [...next.lines, emptyLine()] }); setOpenId(row.id); };
  const save = async (row: Receipt) => {
    if (!draft) return;
    setBusy(true); setError("");
    try { await api(`receipts/${encodeURIComponent(row.id)}/allocate`, "POST", { remark, lines: payloadOf(draft).lines.filter((line) => line.invoiceId || line.invoiceText || line.net || line.amount || line.deductions) }); setOpenId(""); setMessage(`Saved: ${row.receiptNo || row.companyName}.`); await load(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const total = (rows || []).reduce((sum, row) => sum + amountOf(row), 0);
  return (
    <div className="space-y-3">
      <Message error={error} message={message} />
      <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="w-full min-w-[900px] text-xs"><thead className="bg-emerald-700 text-white"><tr>{["Receipt No.", "Date", "Customer", "Firm", "Bank", "UTR"].map((head) => <th key={head} className={TH}>{head}</th>)}{["Received", notes ? "Credit Note Pending" : "On Account"].map((head) => <th key={head} className={`${TH} text-right`}>{head}</th>)}<th className={TH}>Action</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={9} className="h-16 text-center"><Spinner /></td></tr> : rows.length ? rows.map((row) => <React.Fragment key={row.id}>
              <tr><td className={`${TD} font-bold`}>{row.receiptNo || "-"}</td><td className={`${TD} whitespace-nowrap`}>{dmy(row.receiptDate)}</td><td className={`${TD} font-bold`}>{row.companyName}</td><td className={`${TD} font-bold`}>{names.firmOf(row.firmId)}</td><td className={TD}>{row.bankAccountId ? names.bankOf(row.bankAccountId) : "-"}</td><td className={`${TD} break-all`}>{row.reference || "-"}</td><td className={NUM}>{rupees(row.netAmount)}</td><td className={`${NUM} font-bold`}>{rupees(amountOf(row))}</td><td className={TD}><button type="button" onClick={() => open(row)} className={`${BUTTON} ${openId === row.id ? "bg-white text-black" : "bg-emerald-600 text-white"}`}>{openId === row.id ? "Close" : notes ? "Set credit note" : "Set invoices"}</button></td></tr>
              {openId === row.id && draft ? <tr><td colSpan={9} className="space-y-2 border border-black bg-emerald-50/40 p-2 text-black">
                <ReceiptLines draft={draft} onChange={setDraft} onAccount receiptId={row.id} />
                {row.tallyStatus === "Posted" ? <div className="font-bold text-red-700">This receipt is already in Tally{row.tallyVoucherNo ? ` (voucher ${row.tallyVoucherNo})` : ""}. Saving here does not change Tally: set it against the invoices there too.</div> : null}
                <div className="flex flex-wrap gap-2"><input value={remark} onChange={(event) => setRemark(event.target.value)} maxLength={300} placeholder="Remark (optional)" className={`${INPUT} w-72 max-w-full`} /><button type="button" disabled={busy} onClick={() => void save(row)} className={`${BUTTON} bg-emerald-600 text-white`}>Save</button></div>
                <History query={`receiptId=${encodeURIComponent(row.id)}`} />
              </td></tr> : null}
            </React.Fragment>) : <tr><td colSpan={9} className="h-16 text-center font-semibold text-black">{notes ? "No credit note is pending." : "No money is on account."}</td></tr>}
          </tbody></table>
      </div>
      {rows?.length ? <div className="text-xs font-bold text-black">{rows.length} {rows.length === 1 ? "receipt" : "receipts"} · {notes ? "Credit Note Pending" : "On Account"} {rupees(total)}</div> : null}
    </div>
  );
}

const Title = ({ children }: { children: string }) => <div className="border-b border-black pb-3"><h2 className="text-xl font-bold uppercase tracking-tight text-black">{children}</h2></div>;

export function BankReceiptApproval() {
  const names = useNames();
  const [tab, setTab] = useState<"approve" | "account">("approve");
  const tabs = ([["approve", "To approve"], ["account", "On Account"]] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setTab(key)} className={`${BUTTON} ${tab === key ? "bg-black text-white" : "bg-white text-black"}`}>{label}</button>);
  return (
    <div className="space-y-3">
      <Title>Bank Receipt Approval</Title>
      {tab === "approve" ? null : <div className="flex flex-wrap gap-2">{tabs}</div>}
      {tab === "approve" ? <ToApprove names={names} tabs={tabs} /> : <OnAccount names={names} />}
    </div>
  );
}

/** Its own view (owner, 29-Dec-2026): payment advices whose money is not on any bank statement yet. */
export function BankNotReceived() {
  const names = useNames();
  return <div className="space-y-3"><Title>Money Not Received Yet</Title><NotReceived names={names} /></div>;
}

/** Its own view (owner, 29-Dec-2026): approved money whose deduction still has no credit note. */
export function BankCreditNotePending() {
  const names = useNames();
  return <div className="space-y-3"><Title>Credit Note Pending</Title><OnAccount names={names} notes /></div>;
}

/** Approved lines on their way to Tally, and in the second tab those the script leaves alone. */
export function BankPendingTally() {
  const names = useNames();
  const [tab, setTab] = useState<"" | "off">("");
  const tabs = ([["", "To post"], ["off", "Not to post"]] as const).map(([key, label]) => <button key={label} type="button" onClick={() => setTab(key)} className={`${BUTTON} ${tab === key ? "bg-black text-white" : "bg-white text-black"}`}>{label}</button>);
  return <div className="space-y-3"><Title>Pending Tally Posting</Title><TallyLines key={tab} off={tab === "off"} names={names} tabs={tabs} /></div>;
}

const TALLY_COLOUR: Record<string, string> = { Failed: "text-red-700", "Possible duplicate": "text-red-700" };
function TallyLines({ off, names, tabs }: { off: boolean; names: ReturnType<typeof useNames>; tabs: React.ReactNode }) {
  const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const [ticked, setTicked] = useState<number[]>([]);
  const [asking, setAsking] = useState(false); const [reason, setReason] = useState("Already entered by hand"); const [voucherNo, setVoucherNo] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useLines("Approved", setError, off ? "off" : "");
  // Only what is on the screen can be ticked.
  useEffect(() => { setTicked((ids) => ids.filter((id) => list.lines.some((line) => line.id === id && line.tallyStatus !== "Posting"))); }, [list.lines]);
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); setError(""); setMessage(""); try { await work(); setMessage(done); await list.load(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); } };
  const back = (line: Line) => {
    const why = window.prompt(`Send ${rupees(line.credit)} of ${dmy(line.txnDate)} back to Bank Receipt Approval? Write the reason:`);
    if (why?.trim()) void run(() => api(`lines/${line.id}/send-back`, "POST", { reason: why }), "Sent back to Bank Receipt Approval.");
  };
  const again = (line: Line) => {
    const anyway = ["Possible duplicate", "Already in Tally"].includes(line.tallyStatus);
    if (anyway && !window.confirm(`Have you checked in Tally that ${rupees(line.credit)} of ${dmy(line.txnDate)} is not entered there? It will be posted without the duplicate check.`)) return;
    void run(() => api(`lines/${line.id}/post-again`, "POST", { anyway }), "It will be posted in the next round of the Tally script.");
  };
  const mark = () => run(async () => { await api("dont-post", "POST", { lineIds: ticked, reason, voucherNo: ticked.length === 1 ? voucherNo : "" }); setTicked([]); setAsking(false); setVoucherNo(""); }, "Marked. The Tally script will leave them alone. See the tab Not to post.");
  const open = list.lines.filter((line) => line.tallyStatus !== "Posting");
  const all = open.length > 0 && open.every((line) => ticked.includes(line.id));
  const againLabel = (status: string) => (status === "Failed" ? "Try again" : status === "Not to post" ? "Put back" : ["Possible duplicate", "Already in Tally"].includes(status) ? "Post anyway" : "");
  const heads = ["Date", "Firm", "Bank", "Narration", "Cheque or UTR No.", "Reference"];
  const columns = heads.length + 5 + (off ? 0 : 1);
  return (
    <div className="space-y-3">
      <Message error={error} message={message} />
      <Filters list={list} names={names} lead={tabs} />
      {ticked.length ? (
        <div className="flex flex-wrap items-end gap-2 rounded border-2 border-black bg-white p-2 text-xs text-black">
          <b className="self-center">{ticked.length} ticked</b>
          {asking ? <>
            <label className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5"><span className="text-[10px] font-black uppercase">Reason</span><input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} className={INPUT} /></label>
            {ticked.length === 1 ? <label className="flex flex-col gap-0.5"><span className="text-[10px] font-black uppercase">Tally voucher no. (optional)</span><input value={voucherNo} onChange={(event) => setVoucherNo(event.target.value)} maxLength={100} className={`${INPUT} w-40`} /></label> : null}
            <button type="button" disabled={busy || !reason.trim()} onClick={() => void mark()} className={`${BUTTON} bg-emerald-600 text-white`}>Save</button>
            <button type="button" onClick={() => setAsking(false)} className={`${BUTTON} bg-white text-black`}>Cancel</button>
          </> : <button type="button" onClick={() => setAsking(true)} className={`${BUTTON} bg-white text-black`}>Don't post to Tally</button>}
        </div>
      ) : null}
      <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="w-full min-w-[1040px] text-xs"><thead className="bg-emerald-700 text-white"><tr>{off ? null : <th className={TH}><input type="checkbox" aria-label="Tick all" checked={all} onChange={() => setTicked(all ? [] : open.map((line) => line.id))} /></th>}{heads.map((head) => <th key={head} className={TH}>{head}</th>)}<th className={`${TH} text-right`}>Amount Received</th><th className={TH}>Receipt</th><th className={TH}>Approved by</th><th className={TH}>Tally</th><th className={TH}>Action</th></tr></thead>
          <tbody>
            {list.loading && !list.lines.length ? <tr><td colSpan={columns} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!list.loading && !list.lines.length ? <tr><td colSpan={columns} className="h-16 text-center font-semibold text-black">{off ? "Nothing is marked." : "Nothing waiting for Tally."}</td></tr> : null}
            {list.lines.map((line) => <tr key={line.id}>
              {off ? null : <td className={TD}><input type="checkbox" aria-label="Tick this line" disabled={line.tallyStatus === "Posting"} checked={ticked.includes(line.id)} onChange={() => setTicked((ids) => (ids.includes(line.id) ? ids.filter((id) => id !== line.id) : [...ids, line.id]))} /></td>}
              <td className={`${TD} whitespace-nowrap font-bold`}>{dmy(line.txnDate)}</td><td className={`${TD} font-bold`}>{names.firmOf(line.firmId)}</td><td className={TD}>{names.bankOf(line.bankAccountId)}</td><td className={`${TD} max-w-xs break-words`}>{line.narration}</td><td className={`${TD} break-all`}>{line.chequeNo}</td><td className={TD}>{line.reference}</td><td className={`${NUM} font-bold`}>{rupees(line.credit)}</td>
              <td className={TD}><div className="space-y-1">{line.receipts.map((receipt) => <React.Fragment key={receipt.id}><ReceiptSummary receipt={receipt} /></React.Fragment>)}</div></td>
              <td className={TD}>{line.approvedBy}<History query={`lineId=${line.id}`} /></td>
              <td className={`${TD} max-w-xs break-words`}><div className={`font-bold ${TALLY_COLOUR[line.tallyStatus] || ""}`}>{line.tallyStatus === "Posting" ? "Posting now" : line.tallyStatus}</div>{line.tallyNote ? <div>{line.tallyNote}</div> : null}{line.tallyVoucherNo ? <div>Voucher {line.tallyVoucherNo}</div> : null}{off && line.tallyAt ? <div>{line.tallyBy}, {when(line.tallyAt)}</div> : null}</td>
              <td className={TD}><div className="flex flex-col items-start gap-1">{againLabel(line.tallyStatus) ? <button type="button" disabled={busy} onClick={() => again(line)} className={`${BUTTON} bg-emerald-600 text-white`}>{againLabel(line.tallyStatus)}</button> : null}{off || line.tallyStatus === "Posting" ? null : <button type="button" disabled={busy} onClick={() => back(line)} className={`${BUTTON} bg-white text-black`}>Send back</button>}</div></td>
            </tr>)}
          </tbody></table>
      </div>
      <Pager list={list} />
    </div>
  );
}
