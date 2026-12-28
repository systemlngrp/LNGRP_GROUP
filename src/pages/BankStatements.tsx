import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { authHeaders, rupees } from "../components/ReceiptEditor";
import type { Firm } from "../types";

// Bank Statements (owner, 28-Dec-2026), in the Receipts section: upload the daily statement of a Bank Master account
// (Excel, CSV or PDF), check it on screen, and save its lines. Reference is a free text box on every line.
// Server: server/bankStatements.ts.

export type Account = { id: string; firmId: string; firmName: string; bankName: string; masked: string; active: string; lastDate: string; lastBalance: number | null };
type Gap = { bankAccountId: string; afterDate: string; beforeDate: string; closing: number; opening: number };
type Line = { date: string; valueDate: string; narration: string; chequeNo: string; debit: number; credit: number; balance: number; type: string; isNew: boolean };
export type SavedLine = { id: number; bankAccountId: string; txnDate: string; valueDate: string | null; narration: string | null; chequeNo: string | null; debit: string; credit: string; balance: string; reference: string | null; txnType: string | null };
type UploadRow = { id: string; bankAccountId: string; fromDate: string; toDate: string; openingBalance: string; closingBalance: string; totalDebit: string; totalCredit: string; lineCount: number; addedCount: number; skippedCount: number; fileName: string; uploadedBy: string; uploadedAt: string };
type WaitingRow = { id: string; bankAccountId: string; fileName: string; note: string | null; uploadedAt: string; sender: string | null; subject: string | null };
type Choose = { rows: (string | number)[][]; mapping: { headerRow: number; columns: Record<string, number | undefined> }; message: string };
type Preview = { draftId: string; choose?: Choose | null; fromDate: string; toDate: string; opening: number; closing: number; totalDebit: number; totalCredit: number; added: number; skipped: number; accountNote: string; gap: string; lines: Line[] };

const FIELDS: [string, string][] = [["date", "Date"], ["valueDate", "Value Date"], ["narration", "Narration"], ["chequeNo", "Cheque / UTR No."], ["debit", "Debit"], ["credit", "Credit"], ["amount", "Amount (one column)"], ["drcr", "Dr / Cr of amount"], ["balance", "Balance"], ["balanceDrcr", "Dr / Cr of balance"]];
export const dmy = (date?: string | null) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
export const amount = (value: number | string) => (Number(value) ? Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "");
export const balanceText = (value: number | string) => Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const columnName = (index: number) => (index < 26 ? String.fromCharCode(65 + index) : `${String.fromCharCode(64 + Math.floor(index / 26))}${String.fromCharCode(65 + (index % 26))}`);

export async function api(path: string, method = "GET", body?: unknown) {
  const response = await fetch(`/api/bank-statements/${path}`, { method, headers: authHeaders(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error || "The server did not answer. Please try again.");
  return result;
}
const readFile = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ""));
  reader.onerror = () => reject(new Error("The file could not be read."));
  reader.readAsDataURL(file);
});

export const TH = "border border-black px-2 py-2 whitespace-nowrap text-left";
export const TD = "border border-black px-2 py-1.5 align-top text-black";
export const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
export const INPUT = "h-9 rounded border-2 border-black bg-yellow-50 px-2 text-xs font-semibold text-black";
export const BUTTON = "flex h-9 items-center gap-1 rounded border-2 border-black px-3 text-xs font-black uppercase disabled:opacity-50";
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="flex flex-col gap-0.5"><span className="text-[10px] font-black uppercase tracking-wide text-black">{label}</span>{children}</label>;

export function ReferenceCell({ line, onSaved, onError }: { line: SavedLine; onSaved: (id: number, value: string) => void; onError: (message: string) => void }) {
  const [value, setValue] = useState(line.reference || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(line.reference || ""), [line.reference]);
  const save = async () => {
    if (value.trim() === (line.reference || "")) return;
    setSaving(true);
    try { onSaved(line.id, (await api(`lines/${line.id}/reference`, "PUT", { reference: value })).reference); } catch (error) { onError(`Reference not saved: ${(error as Error).message}`); } finally { setSaving(false); }
  };
  return <input aria-label="Reference" value={value} maxLength={255} disabled={saving} onChange={(event) => setValue(event.target.value)} onBlur={() => void save()} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} className="h-7 w-32 rounded border border-black bg-yellow-50 px-1.5 text-xs text-black" />;
}

export function BankStatements() {
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const firmShort = (id: string, name: string) => String((firms.find((firm) => firm.id === id) as any)?.shortName || "").trim() || name;
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [tab, setTab] = useState<"lines" | "uploads">("lines");
  const [lines, setLines] = useState<SavedLine[]>([]);
  const [totals, setTotals] = useState({ total: 0, debit: 0, credit: 0, pageSize: 100 });
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [filter, setFilter] = useState({ accountId: "", from: "", to: "", search: "" });
  const [typed, setTyped] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadAccount, setUploadAccount] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choose, setChoose] = useState<Choose | null>(null);
  const [allowGap, setAllowGap] = useState(false);
  const [waiting, setWaiting] = useState<WaitingRow[]>([]);
  const [opened, setOpened] = useState<WaitingRow | null>(null); // a statement from an email being checked
  const [reload, setReload] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  const accountLabel = (id: string) => { const account = accounts.find((row) => row.id === id); return account ? `${firmShort(account.firmId, account.firmName)} · ${account.bankName} ${account.masked}` : "-"; };

  useEffect(() => {
    api("accounts").then((body) => { setAccounts(body.accounts || []); setGaps(body.gaps || []); }).catch((err) => setError((err as Error).message));
    api("waiting").then((body) => setWaiting(body.waiting || [])).catch((err) => setError((err as Error).message));
  }, [reload]);
  useEffect(() => { const timer = window.setTimeout(() => { setFilter((current) => (current.search === typed.trim() ? current : { ...current, search: typed.trim() })); setPage(1); }, 400); return () => window.clearTimeout(timer); }, [typed]);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      if (tab === "uploads") {
        const body = await api(`uploads?${new URLSearchParams({ accountId: filter.accountId })}`);
        if (mine === request.current) setUploads(body.uploads || []);
      } else {
        const body = await api(`lines?${new URLSearchParams({ ...filter, page: String(page) })}`);
        if (mine === request.current) { setLines(body.lines || []); setTotals({ total: body.total, debit: body.debit, credit: body.credit, pageSize: body.pageSize }); }
      }
    } catch (err) { if (mine === request.current) setError((err as Error).message); } finally { if (mine === request.current) setLoading(false); }
  }, [tab, filter, page]);
  useEffect(() => { void load(); }, [load, reload]);

  const show = (body: Preview) => { setAllowGap(false); if (body.choose) { setChoose(body.choose); setPreview(body); } else { setChoose(null); setPreview(body); } };
  const closeUpload = () => { setUploading(false); setOpened(null); setPreview(null); setChoose(null); setAllowGap(false); if (fileInput.current) fileInput.current.value = ""; };
  const pickFile = async (file?: File) => {
    if (!file) return;
    setError(""); setMessage(""); setPreview(null); setChoose(null);
    if (file.size > 5 * 1024 * 1024) { setError("The file is bigger than 5 MB. Upload a shorter period."); return; }
    setBusy("Reading the statement…");
    try { show(await api("preview", "POST", { accountId: uploadAccount, fileName: file.name, base64: await readFile(file) })); } catch (err) { setError((err as Error).message); } finally { setBusy(""); if (fileInput.current) fileInput.current.value = ""; }
  };
  const readWaiting = async (row: WaitingRow, accountId: string) => {
    setError(""); setMessage(""); setPreview(null); setChoose(null);
    if (!accountId) return;
    setBusy("Reading the statement…");
    try { show(await api("preview", "POST", { draftId: row.id, accountId })); } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  };
  const openWaiting = (row: WaitingRow) => { setOpened(row); setUploading(true); setUploadAccount(row.bankAccountId || ""); void readWaiting(row, row.bankAccountId || ""); };
  const ignore = async (row: WaitingRow) => {
    if (!window.confirm(`Ignore "${row.fileName}"? It will not be saved.`)) return;
    setError("");
    try { await api(`${row.id}/ignore`, "POST", {}); if (opened?.id === row.id) closeUpload(); setReload((count) => count + 1); } catch (err) { setError((err as Error).message); }
  };
  const applyMapping = async () => {
    if (!preview || !choose) return;
    setError(""); setBusy("Reading the statement…");
    try { show(await api("preview", "POST", { draftId: preview.draftId, accountId: uploadAccount, mapping: choose.mapping })); } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  };
  const save = async () => {
    if (!preview) return;
    setError(""); setBusy("Saving…");
    try {
      const body = await api(`${preview.draftId}/save`, "POST", { allowGap });
      setMessage(`Saved ${body.added} ${body.added === 1 ? "line" : "lines"}.${body.skipped ? ` ${body.skipped} already saved, skipped.` : ""}`);
      closeUpload(); setPage(1); setReload((count) => count + 1);
    } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  };
  const download = async (upload: UploadRow) => {
    setError("");
    try {
      const response = await fetch(`/api/bank-statements/${upload.id}/file`, { headers: authHeaders() });
      if (!response.ok) throw new Error("The file could not be downloaded.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url; link.download = upload.fileName || "statement"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) { setError((err as Error).message); }
  };
  const setFilterValue = (patch: Partial<typeof filter>) => { setFilter((current) => ({ ...current, ...patch })); setPage(1); };
  const pages = Math.max(1, Math.ceil(totals.total / totals.pageSize));
  const shownGaps = gaps.filter((gap) => !filter.accountId || gap.bankAccountId === filter.accountId);
  const width = choose ? Math.max(...choose.rows.map((row) => row.length), 1) : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 border-b border-black pb-3">
        <div className="mr-auto"><h2 className="text-xl font-bold uppercase tracking-tight text-black">Bank Statements</h2></div>
        {!uploading ? <button type="button" onClick={() => { setUploading(true); setMessage(""); setError(""); setUploadAccount(filter.accountId); }} className={`${BUTTON} bg-emerald-600 text-white`}><Upload size={14} /> Upload Statement</button> : null}
      </div>
      {error ? <div role="alert" className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}

      {uploading ? (
        <div className="space-y-3 rounded border-2 border-emerald-700 bg-emerald-50/40 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-black uppercase text-black">{opened ? "Check Statement From Email" : "Upload Statement"}</span><button type="button" title="Close" aria-label="Close" onClick={closeUpload} disabled={Boolean(busy)}><X size={18} /></button></div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Bank account"><select value={uploadAccount} disabled={Boolean(busy)} onChange={(event) => { setUploadAccount(event.target.value); setPreview(null); setChoose(null); if (opened) void readWaiting(opened, event.target.value); }} className={`${INPUT} max-w-full`}>
              <option value="">Select bank account</option>
              {accounts.filter((account) => account.active === "Yes").map((account) => <option key={account.id} value={account.id}>{accountLabel(account.id)}{account.lastDate ? ` (saved up to ${dmy(account.lastDate)})` : ""}</option>)}
            </select></Field>
            {opened ? <Field label="File"><span className="flex h-9 items-center text-xs font-bold text-black">{opened.fileName}</span></Field> : <Field label="Statement file (Excel, CSV or PDF)"><input ref={fileInput} type="file" accept=".xlsx,.xls,.csv,.txt,.pdf" disabled={!uploadAccount || Boolean(busy)} onChange={(event) => void pickFile(event.target.files?.[0])} className="h-9 max-w-full rounded border-2 border-black bg-yellow-50 p-1 text-xs font-semibold text-black disabled:bg-slate-200" /></Field>}
            {busy ? <span className="flex h-9 items-center gap-2 text-xs font-bold text-black"><Spinner /> {busy}</span> : null}
          </div>

          {choose ? (
            <div className="space-y-2">
              <p className="text-sm font-bold text-black">{choose.message}</p>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Heading row"><select value={choose.mapping.headerRow} onChange={(event) => setChoose({ ...choose, mapping: { ...choose.mapping, headerRow: Number(event.target.value) } })} className={INPUT}>{choose.rows.map((_, index) => <option key={index} value={index}>Row {index + 1}</option>)}</select></Field>
                {FIELDS.map(([field, label]) => (
                  <Field key={field} label={label}><select value={choose.mapping.columns[field] ?? ""} onChange={(event) => setChoose({ ...choose, mapping: { ...choose.mapping, columns: { ...choose.mapping.columns, [field]: event.target.value === "" ? undefined : Number(event.target.value) } } })} className={`${INPUT} max-w-[170px]`}>
                    <option value="">-</option>
                    {Array.from({ length: width }, (_, index) => <option key={index} value={index}>{columnName(index)}: {String(choose.rows[choose.mapping.headerRow]?.[index] ?? "").slice(0, 30)}</option>)}
                  </select></Field>
                ))}
                <button type="button" disabled={Boolean(busy)} onClick={() => void applyMapping()} className={`${BUTTON} bg-emerald-600 text-white`}>Use these columns</button>
              </div>
              <div data-plain-table className="max-h-80 overflow-auto rounded border-2 border-black bg-white">
                <table className="text-xs"><thead className="sticky top-0 bg-slate-200"><tr><th className={TH}>Row</th>{Array.from({ length: width }, (_, index) => <th key={index} className={TH}>{columnName(index)}</th>)}</tr></thead>
                  <tbody>{choose.rows.map((row, index) => <tr key={index} className={index === choose.mapping.headerRow ? "bg-yellow-100 font-bold" : ""}><td className={TD}>{index + 1}</td>{Array.from({ length: width }, (_, col) => <td key={col} className={`${TD} max-w-xs break-words`}>{String(row[col] ?? "")}</td>)}</tr>)}</tbody></table>
              </div>
            </div>
          ) : null}

          {preview && !choose ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                {[["Period", preview.fromDate === preview.toDate ? dmy(preview.fromDate) : `${dmy(preview.fromDate)} to ${dmy(preview.toDate)}`], ["Opening", rupees(preview.opening)], ["Total debit", rupees(preview.totalDebit)], ["Total credit", rupees(preview.totalCredit)], ["Closing", rupees(preview.closing)], ["New lines", `${preview.added}${preview.skipped ? ` (${preview.skipped} already saved)` : ""}`]].map(([label, value]) => (
                  <div key={label} className="rounded border-2 border-black bg-white p-2"><div className="text-[10px] font-black uppercase text-black">{label}</div><div className="text-sm font-bold tabular-nums text-black">{value}</div></div>
                ))}
              </div>
              {preview.accountNote ? <div className="rounded border-2 border-amber-600 bg-amber-50 p-2 text-sm font-semibold text-black">{preview.accountNote}</div> : null}
              {preview.gap ? <div className="rounded border-2 border-amber-600 bg-amber-50 p-2 text-sm font-semibold text-black">{preview.gap}<label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={allowGap} onChange={(event) => setAllowGap(event.target.checked)} /> Save anyway, the missing statement will be uploaded later</label></div> : null}
              <div data-plain-table className="max-h-96 overflow-auto rounded border-2 border-black bg-white">
                <table className="w-full min-w-[860px] text-xs"><thead className="sticky top-0 bg-emerald-700 text-white"><tr>{["Date", "Narration", "Cheque / UTR No.", "Type"].map((head) => <th key={head} className={TH}>{head}</th>)}{["Debit", "Credit", "Balance"].map((head) => <th key={head} className={`${TH} text-right`}>{head}</th>)}<th className={TH}>Status</th></tr></thead>
                  <tbody>{preview.lines.slice(0, 500).map((line, index) => <tr key={index} className={line.isNew ? "" : "bg-slate-200"}><td className={`${TD} whitespace-nowrap`}>{dmy(line.date)}</td><td className={`${TD} max-w-md break-words`}>{line.narration}</td><td className={`${TD} break-all`}>{line.chequeNo}</td><td className={TD}>{line.type}</td><td className={NUM}>{amount(line.debit)}</td><td className={NUM}>{amount(line.credit)}</td><td className={NUM}>{balanceText(line.balance)}</td><td className={`${TD} whitespace-nowrap font-bold`}>{line.isNew ? "New" : "Already saved"}</td></tr>)}</tbody></table>
              </div>
              {preview.lines.length > 500 ? <p className="text-xs font-bold text-black">Showing the first 500 of {preview.lines.length} lines. All are saved.</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={Boolean(busy) || !preview.added || (Boolean(preview.gap) && !allowGap)} onClick={() => void save()} className={`${BUTTON} bg-emerald-600 text-white`}>{preview.added ? `Save ${preview.added} ${preview.added === 1 ? "line" : "lines"}` : "All lines already saved"}</button>
                <button type="button" disabled={Boolean(busy)} onClick={closeUpload} className={`${BUTTON} bg-white text-black`}>Cancel</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {waiting.length && !uploading ? (
        <div className="space-y-2 rounded border-2 border-amber-600 bg-amber-50 p-2">
          <div className="text-sm font-black uppercase text-black">From email, waiting for your check ({waiting.length})</div>
          {waiting.map((row) => (
            <div key={row.id} className="flex flex-wrap items-center gap-2 rounded border border-black bg-white p-2 text-xs text-black">
              <div className="min-w-0 flex-1 basis-64 break-words"><div className="font-bold">{row.fileName}{row.bankAccountId ? ` · ${accountLabel(row.bankAccountId)}` : ""}</div><div>{[row.sender, row.subject].filter(Boolean).join(" · ")}</div>{row.note ? <div className="font-bold text-red-700">{row.note}</div> : null}</div>
              <button type="button" onClick={() => openWaiting(row)} className={`${BUTTON} bg-emerald-600 text-white`}>Open</button>
              <button type="button" onClick={() => void ignore(row)} className={`${BUTTON} bg-white text-black`}>Ignore</button>
            </div>
          ))}
        </div>
      ) : null}

      {shownGaps.length ? (
        <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-800">
          <div className="font-black uppercase">Statement missing</div>
          <ul className="max-h-32 list-disc overflow-auto pl-5">{shownGaps.map((gap, index) => <li key={index}>{accountLabel(gap.bankAccountId)}: between {dmy(gap.afterDate)} (balance {rupees(gap.closing)}) and {dmy(gap.beforeDate)} (opening {rupees(gap.opening)})</li>)}</ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {([["lines", "Transactions"], ["uploads", "Uploads"]] as const).map(([key, label]) => <button key={key} type="button" onClick={() => { setTab(key); setPage(1); }} className={`${BUTTON} ${tab === key ? "bg-black text-white" : "bg-white text-black"}`}>{label}</button>)}
        <select aria-label="Bank account" value={filter.accountId} onChange={(event) => setFilterValue({ accountId: event.target.value })} className={`${INPUT} max-w-full bg-white`}><option value="">All bank accounts</option>{accounts.map((account) => <option key={account.id} value={account.id}>{accountLabel(account.id)}</option>)}</select>
        {tab === "lines" ? <>
          <input type="date" aria-label="From date" value={filter.from} onChange={(event) => setFilterValue({ from: event.target.value })} className={`${INPUT} bg-white`} />
          <input type="date" aria-label="To date" value={filter.to} onChange={(event) => setFilterValue({ to: event.target.value })} className={`${INPUT} bg-white`} />
          <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Search narration, cheque / UTR, reference, amount" className={`${INPUT} w-80 max-w-full bg-white`} />
        </> : null}
      </div>

      {tab === "lines" ? <>
        <div data-plain-table className="max-h-[calc(100vh-240px)] overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1040px] text-xs"><thead className="sticky top-0 z-10 bg-emerald-700 text-white"><tr>{["Date", "Bank Account", "Narration", "Cheque / UTR No.", "Type"].map((head) => <th key={head} className={TH}>{head}</th>)}{["Debit", "Credit", "Balance"].map((head) => <th key={head} className={`${TH} text-right`}>{head}</th>)}<th className={TH}>Reference</th></tr></thead>
            <tbody>
              {loading && !lines.length ? <tr><td colSpan={9} className="h-16 text-center"><Spinner /></td></tr> : null}
              {!loading && !lines.length ? <tr><td colSpan={9} className="h-16 text-center font-semibold text-black">No bank transactions found.</td></tr> : null}
              {lines.map((line) => <tr key={line.id}><td className={`${TD} whitespace-nowrap font-bold`} title={line.valueDate ? `Value date ${dmy(line.valueDate)}` : undefined}>{dmy(line.txnDate)}</td><td className={TD}>{accountLabel(line.bankAccountId)}</td><td className={`${TD} max-w-md break-words`}>{line.narration}</td><td className={`${TD} break-all`}>{line.chequeNo}</td><td className={TD}>{line.txnType}</td><td className={NUM}>{amount(line.debit)}</td><td className={NUM}>{amount(line.credit)}</td><td className={NUM}>{balanceText(line.balance)}</td>
                <td className={TD}><ReferenceCell line={line} onError={setError} onSaved={(id, value) => setLines((list) => list.map((row) => (row.id === id ? { ...row, reference: value } : row)))} /></td></tr>)}
            </tbody></table>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-black">
          <span>{totals.total} {totals.total === 1 ? "line" : "lines"}</span><span>Debit {rupees(totals.debit)}</span><span>Credit {rupees(totals.credit)}</span>
          <span className="ml-auto flex items-center gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)} className={`${BUTTON} bg-white`}>Prev</button>Page {page} of {pages}<button type="button" disabled={page >= pages || loading} onClick={() => setPage(page + 1)} className={`${BUTTON} bg-white`}>Next</button></span>
        </div>
      </> : (
        <div data-plain-table className="max-h-[calc(100vh-240px)] overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1100px] text-xs"><thead className="sticky top-0 z-10 bg-emerald-700 text-white"><tr>{["Bank Account", "From", "To"].map((head) => <th key={head} className={TH}>{head}</th>)}{["Opening", "Debit", "Credit", "Closing", "New lines", "Skipped"].map((head) => <th key={head} className={`${TH} text-right`}>{head}</th>)}{["Uploaded by", "Uploaded at", "File"].map((head) => <th key={head} className={TH}>{head}</th>)}</tr></thead>
            <tbody>
              {loading && !uploads.length ? <tr><td colSpan={12} className="h-16 text-center"><Spinner /></td></tr> : null}
              {!loading && !uploads.length ? <tr><td colSpan={12} className="h-16 text-center font-semibold text-black">No statements uploaded yet.</td></tr> : null}
              {uploads.map((row) => <tr key={row.id}><td className={`${TD} font-bold`}>{accountLabel(row.bankAccountId)}</td><td className={`${TD} whitespace-nowrap`}>{dmy(row.fromDate)}</td><td className={`${TD} whitespace-nowrap`}>{dmy(row.toDate)}</td><td className={NUM}>{balanceText(row.openingBalance)}</td><td className={NUM}>{balanceText(row.totalDebit)}</td><td className={NUM}>{balanceText(row.totalCredit)}</td><td className={NUM}>{balanceText(row.closingBalance)}</td><td className={NUM}>{row.addedCount}</td><td className={NUM}>{row.skippedCount}</td><td className={TD}>{row.uploadedBy}</td><td className={`${TD} whitespace-nowrap`}>{new Date(row.uploadedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</td><td className={TD}><button type="button" onClick={() => void download(row)} className="flex items-center gap-1 text-left font-bold text-indigo-700 underline"><Download size={12} /> {row.fileName}</button></td></tr>)}
            </tbody></table>
        </div>
      )}
    </div>
  );
}
