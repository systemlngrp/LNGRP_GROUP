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

const input = "h-9 rounded border-2 border-black bg-yellow-50 px-2 text-xs font-semibold";
type BankOption = { id: string; firmId: string; bankName: string; masked: string; isDefault: boolean; active: string };
let bankCache: Promise<BankOption[]> | null = null;
const loadBanks = () => (bankCache ||= fetch("/api/bank-accounts", { headers: authHeaders() }).then((response) => response.json()).then((body) => (Array.isArray(body?.accounts) ? body.accounts : [])).catch(() => { bankCache = null; return []; }));
const numeric = (value: string) => value.replace(/[^0-9.-]/g, "");

export function ReceiptEditor({ draft, onChange, firms, companies }: { draft: ReceiptDraft; onChange: (next: ReceiptDraft) => void; firms: Firm[]; companies: Company[] }) {
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [banks, setBanks] = useState<BankOption[]>([]);
  useEffect(() => { let live = true; void loadBanks().then((list) => { if (live) setBanks(list); }); return () => { live = false; }; }, []);
  const firmBanks = banks.filter((bank) => bank.firmId === draft.firmId && bank.active === "Yes");
  useEffect(() => {
    if (!draft.companyId) { setInvoices([]); return; }
    let live = true;
    fetch(`/api/receipts/invoices?companyId=${encodeURIComponent(draft.companyId)}`, { headers: authHeaders() })
      .then((response) => response.json()).then((body) => { if (live) setInvoices(Array.isArray(body) ? body : []); }).catch(() => { if (live) setInvoices([]); });
    return () => { live = false; };
  }, [draft.companyId]);
  const set = (patch: Partial<ReceiptDraft>) => onChange({ ...draft, ...patch });
  const setLine = (index: number, patch: Partial<ReceiptLine>) => set({ lines: draft.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)) });
  const sortedCompanies = [...companies].filter((company: any) => company.active !== "No").sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  const linesNet = draft.lines.reduce((sum, line) => sum + Number(line.net || 0), 0);
  const gap = draft.lines.length ? Number(draft.netAmount || 0) - linesNet : 0;
  const label = (text: string, field: React.ReactNode) => <label className="flex flex-col gap-0.5"><span className="text-[10px] font-black uppercase tracking-wide text-slate-600">{text}</span>{field}</label>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {label("Firm", <select value={draft.firmId} onChange={(event) => { const firmId = event.target.value; const own = banks.filter((bank) => bank.firmId === firmId && bank.active === "Yes"); set({ firmId, bankAccountId: (own.find((bank) => bank.isDefault) || (own.length === 1 ? own[0] : undefined))?.id || "" }); }} className={input}><option value="">Pick firm</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{firm.firmName}</option>)}</select>)}
        {label("Bank account", <select value={draft.bankAccountId} onChange={(event) => set({ bankAccountId: event.target.value })} className={input}><option value="">{firmBanks.length ? "Pick bank" : "No bank in Bank Master"}</option>{firmBanks.map((bank) => <option key={bank.id} value={bank.id}>{bank.bankName} {bank.masked}{bank.isDefault ? " (default)" : ""}</option>)}</select>)}
        {label("Customer", <select value={draft.companyId} onChange={(event) => set({ companyId: event.target.value, lines: draft.lines.map((line) => ({ ...line, invoiceId: "", tallyInvNo: "", matchStatus: "" })) })} className={input}><option value="">Pick customer</option>{sortedCompanies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select>)}
        {label("Receipt date", <input type="date" value={draft.receiptDate} onChange={(event) => set({ receiptDate: event.target.value })} className={input} />)}
        {label("Mode", <select value={draft.mode} onChange={(event) => set({ mode: event.target.value })} className={input}><option value="">Pick mode</option>{RECEIPT_MODES.map((mode) => <option key={mode}>{mode}</option>)}</select>)}
        {label("UTR / Cheque no.", <input value={draft.reference} onChange={(event) => set({ reference: event.target.value })} className={input} />)}
        {label("Customer's doc no.", <input value={draft.documentNo} onChange={(event) => set({ documentNo: event.target.value })} className={input} />)}
        {label("Gross", <input inputMode="decimal" value={draft.grossAmount} onChange={(event) => set({ grossAmount: numeric(event.target.value) })} className={`${input} text-right`} />)}
        {label("TDS", <input inputMode="decimal" value={draft.tdsAmount} onChange={(event) => set({ tdsAmount: numeric(event.target.value) })} className={`${input} text-right`} />)}
        {label("Other deductions", <input inputMode="decimal" value={draft.otherDeductions} onChange={(event) => set({ otherDeductions: numeric(event.target.value) })} className={`${input} text-right`} />)}
        {label("Net received", <input inputMode="decimal" value={draft.netAmount} onChange={(event) => set({ netAmount: numeric(event.target.value) })} className={`${input} text-right font-black`} />)}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-xs">
          <thead className="bg-slate-100 text-left uppercase">
            <tr>{["Invoice (as written)", "Tally Invoice No.", "Amount", "TDS", "Deductions", "Net", "Match", ""].map((head) => <th key={head} className="border border-black px-2 py-1">{head}</th>)}</tr>
          </thead>
          <tbody>
            {draft.lines.map((line, index) => (
              <tr key={index}>
                <td className="border border-black px-1 py-1"><input value={line.invoiceText} onChange={(event) => setLine(index, { invoiceText: event.target.value })} className="h-8 w-36 rounded border border-black bg-yellow-50 px-1" /></td>
                <td className="border border-black px-1 py-1">
                  <select value={line.invoiceId} onChange={(event) => { const picked = invoices.find((row) => row.id === event.target.value); setLine(index, { invoiceId: event.target.value, tallyInvNo: picked?.tallyInvNo || "", matchStatus: picked ? "Matched" : "" }); }} className={`h-8 w-48 rounded border px-1 ${line.invoiceId ? "border-black bg-yellow-50" : "border-red-600 bg-red-50"}`}>
                    <option value="">{line.matchStatus === "Check invoice" ? "Fits several: pick" : "Not matched: pick"}</option>
                    {line.invoiceId && !invoices.some((row) => row.id === line.invoiceId) ? <option value={line.invoiceId}>{line.tallyInvNo || line.invoiceId}</option> : null}
                    {invoices.map((row) => <option key={row.id} value={row.id}>{row.tallyInvNo} · {row.tallyInvDate || row.date} · {rupees(row.total)}</option>)}
                  </select>
                </td>
                {(["amount", "tds", "deductions", "net"] as const).map((field) => (
                  <td key={field} className="border border-black px-1 py-1"><input inputMode="decimal" value={line[field]} onChange={(event) => setLine(index, { [field]: numeric(event.target.value) } as Partial<ReceiptLine>)} className="h-8 w-24 rounded border border-black bg-yellow-50 px-1 text-right" /></td>
                ))}
                <td className="border border-black px-1 py-1 text-[11px]">{line.invoiceId ? "Matched" : line.matchStatus || "-"}{line.note ? <div className="text-slate-600">{line.note}</div> : null}</td>
                <td className="border border-black px-1 py-1"><button type="button" title="Remove line" onClick={() => set({ lines: draft.lines.filter((_, at) => at !== index) })} className="h-8 rounded border border-black px-2 font-bold text-red-700">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
          <button type="button" onClick={() => set({ lines: [...draft.lines, emptyLine()] })} className="font-bold text-indigo-700 underline">+ Add invoice line</button>
          {draft.lines.length ? <span className={Math.abs(gap) > 1 ? "font-bold text-amber-700" : "text-slate-600"}>Lines net {rupees(linesNet)}{Math.abs(gap) > 1 ? ` · differs from net received by ${rupees(gap)}` : ""}</span> : null}
        </div>
      </div>
    </div>
  );
}
