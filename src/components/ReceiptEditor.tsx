import React, { useEffect, useState } from "react";
import type { Company, Firm } from "../types";

// One receipt's fields and invoice lines, used in Bank Receipt Approval and New Receipt
// (owner, 11-Dec-2026). Invoice lines are matched by the customer's Tally Invoice No. only.

export const RECEIPT_MODES = ["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash", "Other"];

export type NoteItem = { key: string; no: string; written: string; amount: number };
export type LineNotes = { items: NoteItem[]; none: boolean };
type CreditNote = { key: string; firm: string; no: string; date: string; reference: string; originalInvoiceNo: string; total: number; open: number };
export type ReceiptLine = { creditNotes?: LineNotes; invoiceText: string; invoiceId: string; tallyInvNo?: string; invoiceDate?: string; amount: string; tds: string; deductions: string; net: string; matchStatus?: string; note?: string; deductionReason?: string };
export type ReceiptDraft = {
  bankAccountId: string; firmId: string; companyId: string; receiptDate: string; mode: string; reference: string; documentNo: string;
  grossAmount: string; tdsAmount: string; otherDeductions: string; netAmount: string; lines: ReceiptLine[];
};
export type ReceiptRow = {
  id: string; receiptNo?: string; bankAccountId?: string; firmId?: string; firmName?: string; companyId?: string; companyName?: string; payerText?: string;
  receiptDate?: string; mode?: string; reference?: string; documentNo?: string; grossAmount: number; tdsAmount: number; otherDeductions: number; netAmount: number;
  source?: string; taskId?: string; aiNote?: string; narration?: string; status: string; createdBy?: string; approvedBy?: string; approvedAt?: string; remark?: string; corrections?: string;
  tallyStatus?: string; tallyVoucherNo?: string; tallyVoucherId?: string; tallyPostedAt?: string; tallyError?: string;
  lines: { creditNotes?: LineNotes; invoiceText?: string; invoiceId?: string; tallyInvNo?: string; invoiceDate?: string; amount: number; tds: number; deductions: number; net: number; matchStatus?: string; note?: string; deductionReason?: string }[];
};
type InvoiceOption = { id: string; tallyInvNo: string; tallyInvDate: string; date: string; total: number };

export const rupees = (value: unknown) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const authHeaders = (json = false) => ({ ...(json ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const amt = (value: unknown) => (Number(value || 0) ? String(Number(value)) : "");
export const emptyLine = (): ReceiptLine => ({ invoiceText: "", invoiceId: "", amount: "", tds: "", deductions: "", net: "" });

export function draftOf(row?: ReceiptRow): ReceiptDraft {
  return {
    bankAccountId: str(row?.bankAccountId), firmId: str(row?.firmId), companyId: str(row?.companyId), receiptDate: str(row?.receiptDate), mode: str(row?.mode), reference: str(row?.reference), documentNo: str(row?.documentNo),
    grossAmount: amt(row?.grossAmount), tdsAmount: amt(row?.tdsAmount), otherDeductions: amt(row?.otherDeductions), netAmount: amt(row?.netAmount),
    lines: (row?.lines || []).map((line) => ({ invoiceText: str(line.invoiceText), invoiceId: str(line.invoiceId), tallyInvNo: str(line.tallyInvNo), invoiceDate: str(line.invoiceDate), amount: amt(line.amount), tds: amt(line.tds), deductions: amt(line.deductions), net: amt(line.net), matchStatus: str(line.matchStatus), note: str(line.note), deductionReason: str(line.deductionReason), creditNotes: line.creditNotes })),
  };
}

export function payloadOf(draft: ReceiptDraft) {
  return {
    ...draft,
    grossAmount: Number(draft.grossAmount || 0), tdsAmount: Number(draft.tdsAmount || 0), otherDeductions: Number(draft.otherDeductions || 0), netAmount: Number(draft.netAmount || 0),
    lines: draft.lines.map((line) => ({ invoiceText: line.invoiceText, invoiceId: line.invoiceId, amount: Number(line.amount || 0), tds: Number(line.tds || 0), deductions: Number(line.deductions || 0), net: Number(line.net || 0), note: line.note || "", deductionReason: line.deductionReason || "", creditNotes: line.creditNotes })),
  };
}

type BankOption = { id: string; firmId: string; bankName: string; masked: string; active: string };
let bankCache: Promise<BankOption[]> | null = null;
const loadBanks = () => (bankCache ||= fetch("/api/bank-accounts", { headers: authHeaders() }).then((response) => response.json()).then((body) => (Array.isArray(body?.accounts) ? body.accounts : [])).catch(() => { bankCache = null; return []; }));
const numeric = (value: string) => value.replace(/[^0-9.-]/g, "");

function useReceiptOptions(draft: ReceiptDraft) {
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [banks, setBanks] = useState<BankOption[]>([]);
  useEffect(() => { let live = true; void loadBanks().then((list) => { if (live) setBanks(list); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (!draft.companyId) { setInvoices([]); return; }
    let live = true;
    fetch(`/api/receipts/invoices?companyId=${encodeURIComponent(draft.companyId)}`, { headers: authHeaders() })
      .then((response) => response.json()).then((body) => { if (live) setInvoices(Array.isArray(body) ? body : []); }).catch(() => { if (live) setInvoices([]); });
    return () => { live = false; };
  }, [draft.companyId]);
  return { invoices, banks, firmBanks: banks.filter((bank) => bank.firmId === draft.firmId && bank.active === "Yes") };
}

const box = "h-8 w-full min-w-0 rounded border border-slate-400 bg-yellow-50 px-1.5 text-[11px] font-semibold";
const missing = "!border-red-500 !bg-red-50";

/**
 * A dropdown whose chosen value wraps onto more lines, so long names (customer, bank) are seen in
 * full (owner, 15-Dec-2026). The real select sits invisibly on top and opens the list on click.
 */
export function WrapSelect({ value, onChange, options, placeholder, invalid = false, title }: { value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }>; placeholder: string; invalid?: boolean; title?: string }) {
  const chosen = options.find((option) => option.value === value);
  return (
    <div title={title || chosen?.label || placeholder} className={`relative min-h-8 w-full min-w-0 rounded border px-1.5 py-1 pr-5 text-[11px] font-semibold leading-tight ${invalid ? "border-red-500 bg-red-50 text-red-700" : "border-slate-400 bg-yellow-50 text-black"}`}>
      <span className="block break-words">{chosen?.label || placeholder}</span>
      <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[9px] text-slate-500">▼</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}
const firmShort = (firm: Firm) => String((firm as any).shortName || "").trim() || firm.firmName;

/** The receipt's fields, each with its label and width (owner, 12-Dec-2026). */
export const RECEIPT_FIELD_HEADS: Array<[string, number]> = [["Customer", 200], ["Firm", 78], ["Bank", 150], ["Date", 112], ["Mode", 70], ["Cheque or UTR", 140], ["Doc no.", 100], ["Gross", 84], ["TDS", 62], ["Deductions", 76], ["Net", 86]];

function receiptFields(draft: ReceiptDraft, onChange: (next: ReceiptDraft) => void, firms: Firm[], companies: Company[], banks: BankOption[], firmBanks: BankOption[]): React.ReactNode[] {
  const set = (patch: Partial<ReceiptDraft>) => onChange({ ...draft, ...patch });
  const sortedCompanies = [...companies].filter((company: any) => company.active !== "No").sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  return [
    <WrapSelect value={draft.companyId} onChange={(companyId) => set({ companyId, lines: draft.lines.map((line) => ({ ...line, invoiceId: "", tallyInvNo: "", matchStatus: "" })) })} options={sortedCompanies.map((company) => ({ value: company.id, label: company.name }))} placeholder="Pick customer" invalid={!draft.companyId} />,
    <WrapSelect value={draft.firmId} onChange={(firmId) => set({ firmId, bankAccountId: banks.some((bank) => bank.id === draft.bankAccountId && bank.firmId === firmId) ? draft.bankAccountId : "" })} options={firms.map((firm) => ({ value: firm.id, label: firmShort(firm) }))} placeholder="Pick firm" invalid={!draft.firmId} title={firms.find((firm) => firm.id === draft.firmId)?.firmName} />,
    <WrapSelect value={draft.bankAccountId} onChange={(bankAccountId) => set({ bankAccountId })} options={firmBanks.map((bank) => ({ value: bank.id, label: `${bank.bankName} ${bank.masked}` }))} placeholder={firmBanks.length ? "Pick bank" : "No bank"} invalid={Boolean(firmBanks.length) && !draft.bankAccountId} />,
    <input type="date" value={draft.receiptDate} onChange={(event) => set({ receiptDate: event.target.value })} className={box} />,
    <select value={draft.mode} onChange={(event) => set({ mode: event.target.value })} className={box}><option value="">-</option>{RECEIPT_MODES.map((mode) => <option key={mode}>{mode}</option>)}</select>,
    <input value={draft.reference} onChange={(event) => set({ reference: event.target.value })} className={box} />,
    <input value={draft.documentNo} onChange={(event) => set({ documentNo: event.target.value })} className={box} />,
    <input inputMode="decimal" value={draft.grossAmount} onChange={(event) => set({ grossAmount: numeric(event.target.value) })} className={`${box} text-right`} />,
    <input inputMode="decimal" value={draft.tdsAmount} onChange={(event) => set({ tdsAmount: numeric(event.target.value) })} className={`${box} text-right`} />,
    <input inputMode="decimal" value={draft.otherDeductions} onChange={(event) => set({ otherDeductions: numeric(event.target.value) })} className={`${box} text-right`} />,
    <input inputMode="decimal" value={draft.netAmount} onChange={(event) => set({ netAmount: numeric(event.target.value) })} className={`${box} text-right font-black`} />,
  ];
}

/** The invoice lines of a receipt, with "+ Invoice line". */
export const onAccountOf = (draft: Pick<ReceiptDraft, "netAmount" | "lines">) => Math.round((Number(draft.netAmount || 0) - draft.lines.reduce((sum, line) => sum + (line.invoiceId || Number(line.net || 0) < 0 ? Number(line.net || 0) : 0), 0)) * 100) / 100;
const paid = (notes?: LineNotes) => Math.round((notes?.items || []).reduce((sum, item) => sum + (item.key ? item.amount : 0), 0) * 100) / 100;
const looseNo = (value?: string) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The credit notes of one line's deduction (owner, 29-Dec-2026): linked ones, what is pending, and picking one from Tally. */
function CreditNotes({ line, notes, usedHere, onChange }: { line: ReceiptLine; notes: CreditNote[]; usedHere: (key: string) => number; onChange: (next: LineNotes) => void }) {
  const value = line.creditNotes || { items: [], none: false };
  const rest = Math.round((Number(line.deductions || 0) - paid(value)) * 100) / 100;
  const named = (written: string) => notes.filter((note) => looseNo(note.no) === looseNo(written) || looseNo(note.reference) === looseNo(written));
  const written = value.items.filter((item) => !item.key);
  const rank = (note: CreditNote) => (written.some((item) => named(item.written).includes(note)) ? 0 : Math.abs(note.open - rest) < 0.01 ? 1 : line.tallyInvNo && looseNo(note.originalInvoiceNo) === looseNo(line.tallyInvNo) ? 2 : 3);
  const options = notes.map((note) => ({ note, open: Math.round((note.open - usedHere(note.key)) * 100) / 100 })).filter((entry) => entry.open > 0).sort((a, b) => rank(a.note) - rank(b.note));
  const pick = (key: string) => {
    const found = options.find((entry) => entry.note.key === key);
    if (!found) return;
    // The number on the advice that this pick answers is taken with it.
    const mine = written.find((item) => named(item.written).includes(found.note)) || (written.length === 1 ? written[0] : undefined);
    onChange({ none: false, items: [...value.items.filter((item) => item !== mine), { key, no: found.note.no, written: mine?.written || "", amount: Math.min(found.open, rest) }] });
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-black">
      <b>Credit note</b>
      {/* No "credit" in a button's label: it contains "edit", which the app-wide action-cell CSS keys on. */}
      {value.items.filter((item) => item.key).map((item) => <span key={item.key} className="rounded border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-bold">{item.no} {rupees(item.amount)} <button type="button" title="Take off" aria-label={`Take off note ${item.no}`} onClick={() => onChange({ ...value, items: value.items.filter((other) => other !== item) })} className="ml-1 text-red-700">✕</button></span>)}
      {rest > 0.004 && !value.none ? <>
        <span className="font-bold text-red-700">Pending {rupees(rest)}{written.map((item) => { const hit = named(item.written)[0]; return <React.Fragment key={item.written}>. Advice says {item.written}{hit ? `, which is ${rupees(hit.total)}${hit.open < hit.total ? ` with ${rupees(hit.open)} left` : ""} in Tally` : ", not found in Tally"}</React.Fragment>; })}</span>
        <select aria-label="Pick a credit note" value="" onChange={(event) => pick(event.target.value)} className="h-7 max-w-full rounded border border-slate-500 bg-yellow-50 px-1">
          <option value="">{options.length ? "Pick a credit note" : "No open credit note of this customer"}</option>
          {options.map(({ note, open }) => <option key={note.key} value={note.key}>{rank(note) < 3 ? "Suggested: " : ""}{[note.no, rupees(open), note.date.split("-").reverse().join("-"), note.firm, note.originalInvoiceNo ? `Inv ${note.originalInvoiceNo}` : ""].filter(Boolean).join(" · ")}</option>)}
        </select>
      </> : null}
      {rest > 0.004 ? <label className="flex items-center gap-1"><input type="checkbox" checked={value.none} onChange={(event) => onChange({ ...value, none: event.target.checked })} /> No credit note needed</label> : null}
      {rest < -0.004 ? <span className="font-bold text-red-700">Credit notes are {rupees(-rest)} more than the deduction</span> : null}
    </div>
  );
}

export function ReceiptLines({ draft, onChange, hideAdd = false, onAccount = false, receiptId = "" }: { receiptId?: string; draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; hideAdd?: boolean; onAccount?: boolean }) {
  const { invoices } = useReceiptOptions(draft);
  const set = (patch: Partial<ReceiptDraft>) => onChange({ ...draft, ...patch });
  const setLine = (index: number, patch: Partial<ReceiptLine>) => set({ lines: draft.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)) });
  const linesNet = draft.lines.reduce((sum, line) => sum + Number(line.net || 0), 0);
  const [notes, setNotes] = useState<CreditNote[]>([]);
  const wantNotes = onAccount && draft.lines.some((line) => Number(line.deductions || 0) > 0);
  useEffect(() => {
    if (!wantNotes || !draft.companyId) { setNotes([]); return; }
    let live = true;
    fetch(`/api/receipts/credit-notes?${new URLSearchParams({ companyId: draft.companyId, receiptId })}`, { headers: authHeaders() })
      .then((response) => response.json()).then((body) => { if (live) setNotes(Array.isArray(body) ? body : []); }).catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [wantNotes, draft.companyId, receiptId]);
  const usedHere = (key: string) => draft.lines.reduce((sum, line) => sum + (line.creditNotes?.items || []).reduce((part, item) => part + (item.key === key ? item.amount : 0), 0), 0);
  const gap = draft.lines.length ? Number(draft.netAmount || 0) - linesNet : 0;
  return (
    <div className="space-y-1">
      {draft.lines.length ? (
        <div data-plain-table className="overflow-x-auto">
          <table className="w-full max-w-[860px] table-fixed border-collapse text-[11px]">
            <colgroup><col style={{ width: 140 }} /><col style={{ width: 190 }} /><col style={{ width: 92 }} /><col style={{ width: 70 }} /><col style={{ width: 240 }} /><col style={{ width: 92 }} /><col style={{ width: 30 }} /></colgroup>
            <thead className="bg-slate-100 text-[9px] font-black uppercase text-slate-600">
              <tr>{["Invoice (as written)", "Our Tally Inv No.", "Amount", "TDS", "Deductions and reason", "Net", ""].map((head) => <th key={head} className="border border-slate-400 px-1 py-0.5 text-left">{head}</th>)}</tr>
            </thead>
            <tbody>
              {draft.lines.map((line, index) => (
                <React.Fragment key={index}><tr>
                  <td className="border border-slate-400 p-0.5"><input value={line.invoiceText} onChange={(event) => setLine(index, { invoiceText: event.target.value })} className="h-7 w-full min-w-0 rounded border border-slate-500 bg-yellow-50 px-1" /></td>
                  <td className="border border-slate-400 p-0.5">
                    <select value={line.invoiceId} onChange={(event) => { const picked = invoices.find((row) => row.id === event.target.value); 
                      // Money on account: an empty line takes what is still open, up to the invoice's total.
                      const open = onAccountOf(draft);
                      const fill = onAccount && picked && !Number(line.net || 0) && !Number(line.amount || 0) && open > 0 ? String(Math.min(open, Number(picked.total) || open)) : "";
                      setLine(index, { invoiceId: event.target.value, tallyInvNo: picked?.tallyInvNo || "", matchStatus: picked ? "Matched" : "", ...(fill ? { invoiceText: line.invoiceText || picked!.tallyInvNo, amount: fill, net: fill } : {}) }); }} className={`h-7 w-full min-w-0 truncate rounded border px-1 ${line.invoiceId ? "border-slate-500 bg-yellow-50" : "border-red-600 bg-red-50"}`}>
                      <option value="">{line.matchStatus === "Check invoice" ? "Fits several: pick" : "Not found: pick"}</option>
                      {line.invoiceId && !invoices.some((row) => row.id === line.invoiceId) ? <option value={line.invoiceId}>{line.tallyInvNo || line.invoiceId}</option> : null}
                      {invoices.map((row) => <option key={row.id} value={row.id}>{row.tallyInvNo} · {row.tallyInvDate || row.date} · {rupees(row.total)}</option>)}
                    </select>
                  </td>
                  {(["amount", "tds", "deductions", "net"] as const).map((field) => (
                    <td key={field} className="border border-slate-400 p-0.5 align-top">
                      {field === "deductions" ? (
                        <div className="flex gap-0.5">
                          <input inputMode="decimal" value={line.deductions} onChange={(event) => setLine(index, { deductions: numeric(event.target.value) })} className="h-7 w-20 shrink-0 rounded border border-slate-500 bg-yellow-50 px-1 text-right" />
                          <input value={line.deductionReason || ""} onChange={(event) => setLine(index, { deductionReason: event.target.value })} placeholder={Number(line.deductions || 0) > 0 ? "Reason not given" : "Reason"} className={`h-7 min-w-0 flex-1 rounded border px-1 ${Number(line.deductions || 0) > 0 && !String(line.deductionReason || "").trim() ? "border-amber-500 bg-amber-50 placeholder:text-amber-700" : "border-slate-400 bg-white"}`} />
                        </div>
                      ) : <input inputMode="decimal" value={line[field]} onChange={(event) => setLine(index, { [field]: numeric(event.target.value) } as Partial<ReceiptLine>)} className="h-7 w-full min-w-0 rounded border border-slate-500 bg-yellow-50 px-1 text-right" />}
                    </td>
                  ))}
                  <td className="border border-slate-400 p-0.5 text-center"><button type="button" title="Remove line" onClick={() => set({ lines: draft.lines.filter((_, at) => at !== index) })} className="font-bold text-red-700">✕</button></td>
                </tr>
                {onAccount && Number(line.deductions || 0) > 0 ? <tr><td colSpan={7} className="border border-slate-400 bg-white p-1"><CreditNotes line={line} notes={notes} usedHere={usedHere} onChange={(creditNotes) => setLine(index, { creditNotes })} /></td></tr> : null}</React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {!hideAdd || (draft.lines.length && Math.abs(gap) > 1) ? <div className="flex flex-wrap items-center gap-3 text-[11px]">
        {hideAdd ? null : <button type="button" onClick={() => set({ lines: [...draft.lines, emptyLine()] })} className="font-bold text-indigo-700 underline">+ Invoice line</button>}
        {onAccount ? <span className={`font-bold ${onAccountOf(draft) < -1 ? "text-red-700" : "text-black"}`}>{onAccountOf(draft) < -1 ? `Invoices are ${rupees(-onAccountOf(draft))} more than the net` : `On Account ${rupees(Math.max(0, onAccountOf(draft)))}`}</span> : null}
        {!onAccount && draft.lines.length && Math.abs(gap) > 1 ? <span className="font-bold text-amber-700">Lines {rupees(linesNet)} ≠ net</span> : null}
      </div> : null}
    </div>
  );
}

/** The receipt as a form (New Receipt in the AI Receipts Register, and Bank Receipt Approval, which hides what the bank line gives). */
export function ReceiptEditor({ draft, onChange, firms, companies, hide = [], onAccount = false, receiptId = "" }: { receiptId?: string; hide?: string[]; onAccount?: boolean; draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; firms: Firm[]; companies: Company[] }) {
  const { banks, firmBanks } = useReceiptOptions(draft);
  const fields = receiptFields(draft, onChange, firms, companies, banks, firmBanks);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-x-1.5 gap-y-1.5">
        {RECEIPT_FIELD_HEADS.map(([text, width], index) => hide.includes(text) ? null : (
          <label key={text} style={{ width }} className="flex min-w-0 shrink-0 flex-col gap-0.5"><span className="text-[9px] font-black uppercase tracking-wide text-slate-500">{text}</span>{fields[index]}</label>
        ))}
      </div>
      <ReceiptLines draft={draft} onChange={onChange} onAccount={onAccount} receiptId={receiptId} />
    </div>
  );
}
