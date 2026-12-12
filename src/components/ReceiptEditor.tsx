import React, { useEffect, useState } from "react";
import type { Company, Firm } from "../types";

// One receipt's fields and invoice lines, used in Pending Receipt Approval and New Receipt
// (owner, 11-Dec-2026). Invoice lines are matched by the customer's Tally Invoice No. only.

export const RECEIPT_MODES = ["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash", "Other"];

export type ReceiptLine = { invoiceText: string; invoiceId: string; tallyInvNo?: string; invoiceDate?: string; amount: string; tds: string; deductions: string; net: string; matchStatus?: string; note?: string };
export type ReceiptDraft = {
  bankAccountId: string; firmId: string; companyId: string; receiptDate: string; mode: string; reference: string; documentNo: string;
  grossAmount: string; tdsAmount: string; otherDeductions: string; netAmount: string; lines: ReceiptLine[];
};
export type ReceiptRow = {
  id: string; receiptNo?: string; bankAccountId?: string; firmId?: string; firmName?: string; companyId?: string; companyName?: string; payerText?: string;
  receiptDate?: string; mode?: string; reference?: string; documentNo?: string; grossAmount: number; tdsAmount: number; otherDeductions: number; netAmount: number;
  source?: string; taskId?: string; aiNote?: string; status: string; createdBy?: string; approvedBy?: string; approvedAt?: string; remark?: string; corrections?: string;
  tallyStatus?: string; tallyVoucherNo?: string; tallyVoucherId?: string; tallyPostedAt?: string; tallyError?: string;
  lines: { invoiceText?: string; invoiceId?: string; tallyInvNo?: string; invoiceDate?: string; amount: number; tds: number; deductions: number; net: number; matchStatus?: string; note?: string }[];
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
    lines: (row?.lines || []).map((line) => ({ invoiceText: str(line.invoiceText), invoiceId: str(line.invoiceId), tallyInvNo: str(line.tallyInvNo), invoiceDate: str(line.invoiceDate), amount: amt(line.amount), tds: amt(line.tds), deductions: amt(line.deductions), net: amt(line.net), matchStatus: str(line.matchStatus), note: str(line.note) })),
  };
}

export function payloadOf(draft: ReceiptDraft) {
  return {
    ...draft,
    grossAmount: Number(draft.grossAmount || 0), tdsAmount: Number(draft.tdsAmount || 0), otherDeductions: Number(draft.otherDeductions || 0), netAmount: Number(draft.netAmount || 0),
    lines: draft.lines.map((line) => ({ invoiceText: line.invoiceText, invoiceId: line.invoiceId, amount: Number(line.amount || 0), tds: Number(line.tds || 0), deductions: Number(line.deductions || 0), net: Number(line.net || 0), note: line.note || "" })),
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

const box = "h-8 w-full min-w-0 rounded border border-black bg-yellow-50 px-1.5 text-[11px] font-semibold";
const missing = "!border-red-600 !bg-red-50";

/** The receipt's fields, each with its label and width (owner, 12-Dec-2026). */
export const RECEIPT_FIELD_HEADS: Array<[string, number]> = [["Customer", 230], ["Firm", 160], ["Bank", 130], ["Date", 118], ["Mode", 74], ["UTR / Cheque", 160], ["Doc no.", 110], ["Gross", 86], ["TDS", 70], ["Deductions", 80], ["Net", 90]];

function receiptFields(draft: ReceiptDraft, onChange: (next: ReceiptDraft) => void, firms: Firm[], companies: Company[], banks: BankOption[], firmBanks: BankOption[]): React.ReactNode[] {
  const set = (patch: Partial<ReceiptDraft>) => onChange({ ...draft, ...patch });
  const sortedCompanies = [...companies].filter((company: any) => company.active !== "No").sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  return [
    <select value={draft.companyId} title={sortedCompanies.find((company) => company.id === draft.companyId)?.name || ""} onChange={(event) => set({ companyId: event.target.value, lines: draft.lines.map((line) => ({ ...line, invoiceId: "", tallyInvNo: "", matchStatus: "" })) })} className={`${box} truncate ${draft.companyId ? "" : missing}`}><option value="">Pick customer</option>{sortedCompanies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select>,
    <select value={draft.firmId} onChange={(event) => { const firmId = event.target.value; set({ firmId, bankAccountId: banks.some((bank) => bank.id === draft.bankAccountId && bank.firmId === firmId) ? draft.bankAccountId : "" }); }} className={`${box} truncate ${draft.firmId ? "" : missing}`}><option value="">Pick firm</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{firm.firmName}</option>)}</select>,
    <select value={draft.bankAccountId} onChange={(event) => set({ bankAccountId: event.target.value })} className={`${box} truncate ${firmBanks.length && !draft.bankAccountId ? missing : ""}`}><option value="">{firmBanks.length ? "Pick bank" : "No bank"}</option>{firmBanks.map((bank) => <option key={bank.id} value={bank.id}>{bank.bankName} {bank.masked}</option>)}</select>,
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

/** The receipt's fields as table cells, for the Pending Receipt Approval table. */
export function ReceiptFieldCells({ draft, onChange, firms, companies, cellClass }: { draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; firms: Firm[]; companies: Company[]; cellClass: string }) {
  const { banks, firmBanks } = useReceiptOptions(draft);
  return <>{receiptFields(draft, onChange, firms, companies, banks, firmBanks).map((field, index) => <td key={index} className={cellClass}>{field}</td>)}</>;
}

/** The invoice lines of a receipt, with "+ Invoice line". */
export function ReceiptLines({ draft, onChange, hideAdd = false }: { draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; hideAdd?: boolean }) {
  const { invoices } = useReceiptOptions(draft);
  const set = (patch: Partial<ReceiptDraft>) => onChange({ ...draft, ...patch });
  const setLine = (index: number, patch: Partial<ReceiptLine>) => set({ lines: draft.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)) });
  const linesNet = draft.lines.reduce((sum, line) => sum + Number(line.net || 0), 0);
  const gap = draft.lines.length ? Number(draft.netAmount || 0) - linesNet : 0;
  return (
    <div className="space-y-1">
      {draft.lines.length ? (
        <div data-plain-table className="overflow-x-auto">
          <table className="w-full max-w-[760px] table-fixed border-collapse text-[11px]">
            <colgroup><col style={{ width: 130 }} /><col style={{ width: 170 }} /><col style={{ width: 90 }} /><col style={{ width: 70 }} /><col style={{ width: 80 }} /><col style={{ width: 90 }} /><col style={{ width: 70 }} /><col style={{ width: 34 }} /></colgroup>
            <thead className="bg-slate-100 text-[9px] font-black uppercase text-slate-600">
              <tr>{["Invoice", "Tally Inv No.", "Amount", "TDS", "Deductions", "Net", "Match", ""].map((head) => <th key={head} className="border border-slate-400 px-1 py-0.5 text-left">{head}</th>)}</tr>
            </thead>
            <tbody>
              {draft.lines.map((line, index) => (
                <tr key={index}>
                  <td className="border border-slate-400 p-0.5"><input value={line.invoiceText} onChange={(event) => setLine(index, { invoiceText: event.target.value })} className="h-7 w-full min-w-0 rounded border border-slate-500 bg-yellow-50 px-1" /></td>
                  <td className="border border-slate-400 p-0.5">
                    <select value={line.invoiceId} onChange={(event) => { const picked = invoices.find((row) => row.id === event.target.value); setLine(index, { invoiceId: event.target.value, tallyInvNo: picked?.tallyInvNo || "", matchStatus: picked ? "Matched" : "" }); }} className={`h-7 w-full min-w-0 truncate rounded border px-1 ${line.invoiceId ? "border-slate-500 bg-yellow-50" : "border-red-600 bg-red-50"}`}>
                      <option value="">Pick</option>
                      {line.invoiceId && !invoices.some((row) => row.id === line.invoiceId) ? <option value={line.invoiceId}>{line.tallyInvNo || line.invoiceId}</option> : null}
                      {invoices.map((row) => <option key={row.id} value={row.id}>{row.tallyInvNo} · {row.tallyInvDate || row.date} · {rupees(row.total)}</option>)}
                    </select>
                  </td>
                  {(["amount", "tds", "deductions", "net"] as const).map((field) => (
                    <td key={field} className="border border-slate-400 p-0.5"><input inputMode="decimal" value={line[field]} onChange={(event) => setLine(index, { [field]: numeric(event.target.value) } as Partial<ReceiptLine>)} className="h-7 w-full min-w-0 rounded border border-slate-500 bg-yellow-50 px-1 text-right" /></td>
                  ))}
                  <td className="border border-slate-400 px-1 text-center" title={line.note || ""}>{line.invoiceId ? <span className="font-black text-emerald-700">✓</span> : <span className="font-bold text-red-700">{line.matchStatus === "Check invoice" ? "Check" : "No"}</span>}</td>
                  <td className="border border-slate-400 p-0.5 text-center"><button type="button" title="Remove line" onClick={() => set({ lines: draft.lines.filter((_, at) => at !== index) })} className="font-bold text-red-700">✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {!hideAdd || (draft.lines.length && Math.abs(gap) > 1) ? <div className="flex flex-wrap items-center gap-3 text-[11px]">
        {hideAdd ? null : <button type="button" onClick={() => set({ lines: [...draft.lines, emptyLine()] })} className="font-bold text-indigo-700 underline">+ Invoice line</button>}
        {draft.lines.length && Math.abs(gap) > 1 ? <span className="font-bold text-amber-700">Lines {rupees(linesNet)} ≠ net</span> : null}
      </div> : null}
    </div>
  );
}

/** The receipt as a form (New Receipt in the AI Receipts Register). */
export function ReceiptEditor({ draft, onChange, firms, companies }: { draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; firms: Firm[]; companies: Company[] }) {
  const { banks, firmBanks } = useReceiptOptions(draft);
  const fields = receiptFields(draft, onChange, firms, companies, banks, firmBanks);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-x-1.5 gap-y-1.5">
        {RECEIPT_FIELD_HEADS.map(([text, width], index) => (
          <label key={text} style={{ width }} className="flex min-w-0 shrink-0 flex-col gap-0.5"><span className="text-[9px] font-black uppercase tracking-wide text-slate-500">{text}</span>{fields[index]}</label>
        ))}
      </div>
      <ReceiptLines draft={draft} onChange={onChange} />
    </div>
  );
}
