import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Plus, X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { formatDate } from "../lib/serial";
import { authHeaders, draftOf, emptyLine, payloadOf, ReceiptEditor, RECEIPT_MODES, rupees, type ReceiptDraft, type ReceiptRow } from "../components/ReceiptEditor";
import type { Company, Firm } from "../types";

// AI Receipts Register (owner, 11-Dec-2026): money received from customers, approved receipts
// (read by AI or entered by hand) with their invoice lines and Tally status. New Receipt enters a
// payment advice by hand. All are approved on their bank statement line (owner, 29-Dec-2026).

export function ReceiptsRegister() {
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("Approved");
  const [firmId, setFirmId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [mode, setMode] = useState("");
  const [source, setSource] = useState("");
  const [tally, setTally] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState("");
  const [creating, setCreating] = useState<ReceiptDraft | null>(null);
  const [newRemark, setNewRemark] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/receipts?status=${encodeURIComponent(status)}`, { headers: authHeaders() });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any)?.error || "Unable to load the receipts.");
      setRows(Array.isArray(body) ? body : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [status]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => (!firmId || row.firmId === firmId) && (!companyId || row.companyId === companyId) && (!mode || row.mode === mode) && (!source || row.source === source)
      && (!tally || (row.tallyStatus || "Pending") === tally) && (!from || String(row.receiptDate || "") >= from) && (!to || String(row.receiptDate || "") <= to)
      && words.every((word) => [row.receiptNo, row.companyName, row.reference, row.documentNo, ...row.lines.map((line) => line.tallyInvNo || line.invoiceText)].join(" ").toLowerCase().includes(word)));
  }, [rows, firmId, companyId, mode, source, tally, from, to, search]);
  const totals = useMemo(() => shown.reduce((sum, row) => ({ gross: sum.gross + row.grossAmount, tds: sum.tds + row.tdsAmount, other: sum.other + row.otherDeductions, net: sum.net + row.netAmount }), { gross: 0, tds: 0, other: 0, net: 0 }), [shown]);
  const customerOptions = useMemo(() => {
    const ids = new Set(rows.map((row) => String(row.companyId || "")));
    return companies.filter((company) => ids.has(company.id)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [rows, companies]);

  const exportExcel = () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(shown.map((row) => ({
      "Receipt No.": row.receiptNo, Date: row.receiptDate, Firm: row.firmName, Customer: row.companyName, Mode: row.mode, "UTR / Cheque": row.reference, "Customer Doc No.": row.documentNo,
      Gross: row.grossAmount, TDS: row.tdsAmount, "Other Deductions": row.otherDeductions, Net: row.netAmount, Source: row.source, Status: row.status, "Approved By": row.approvedBy,
      Tally: row.tallyStatus, "Tally Voucher No.": row.tallyVoucherNo, Invoices: row.lines.map((line) => line.tallyInvNo || line.invoiceText).join(", "),
    }))), "Receipts");
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(shown.flatMap((row) => row.lines.map((line) => ({
      "Receipt No.": row.receiptNo, Customer: row.companyName, "Invoice (as written)": line.invoiceText, "Tally Invoice No.": line.tallyInvNo, "Invoice Date": line.invoiceDate,
      Amount: line.amount, TDS: line.tds, Deductions: line.deductions, Net: line.net, Match: line.matchStatus,
    })))), "Invoice Lines");
    XLSX.writeFile(book, "Receipts_Register.xlsx");
  };

  const saveNew = async () => {
    if (!creating) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/receipts", { method: "POST", headers: authHeaders(true), body: JSON.stringify({ ...payloadOf(creating), remark: newRemark }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save the receipt.");
      setMessage("Payment saved. It is approved on its bank statement line, in Bank Receipt Approval.");
      setCreating(null);
      setNewRemark("");
      void load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const select = "h-9 rounded border-2 border-black bg-yellow-50 px-2 text-xs font-semibold";
  const th = "border border-black px-2 py-2 whitespace-nowrap";
  const td = "border border-black px-2 py-1.5 align-top";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-black pb-3">
        <div className="mr-auto">
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">AI Receipts Register</h2>
          <p className="mt-1 text-xs font-semibold text-slate-700">Payments received from customers: read by AI from payment advices or entered by hand. Invoices are matched by Tally Invoice No.</p>
        </div>
        <button type="button" onClick={() => { setCreating({ ...draftOf(), receiptDate: new Date().toISOString().slice(0, 10), lines: [emptyLine()] }); setMessage(""); }} className="flex h-9 items-center gap-1 rounded border-2 border-black bg-emerald-600 px-3 text-xs font-black uppercase text-white"><Plus size={14} /> New Receipt</button>
        <button type="button" onClick={exportExcel} className="flex h-9 items-center gap-1 rounded border-2 border-black bg-white px-3 text-xs font-bold"><Download size={14} /> Excel</button>
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}
      {creating ? (
        <div className="space-y-3 rounded border-2 border-emerald-700 bg-emerald-50/40 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-black uppercase">New Receipt</span><button type="button" title="Close" onClick={() => setCreating(null)}><X size={16} /></button></div>
          <ReceiptEditor draft={creating} onChange={setCreating} firms={firms} companies={companies} />
          <div className="flex flex-wrap gap-2">
            <input value={newRemark} onChange={(event) => setNewRemark(event.target.value)} maxLength={500} placeholder="Remark (optional)" className="h-9 w-80 max-w-full rounded border-2 border-black bg-yellow-50 px-2 text-xs" />
            <button type="button" disabled={saving} onClick={() => void saveNew()} className="h-9 rounded border-2 border-black bg-emerald-600 px-4 text-xs font-black uppercase text-white disabled:opacity-50">Save receipt</button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search receipt, customer, UTR, invoice" className="h-9 w-64 rounded border-2 border-black bg-white px-2 text-xs" />
        <select value={status} onChange={(event) => setStatus(event.target.value)} className={select} aria-label="Status"><option value="Approved">Approved</option><option value="Pending">Not approved yet</option><option value="Rejected">Rejected</option><option value="All">All</option></select>
        <select value={firmId} onChange={(event) => setFirmId(event.target.value)} className={select} aria-label="Firm"><option value="">All firms</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{firm.firmName}</option>)}</select>
        <select value={companyId} onChange={(event) => setCompanyId(event.target.value)} className={`${select} max-w-[220px]`} aria-label="Customer"><option value="">All customers</option>{customerOptions.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select>
        <select value={mode} onChange={(event) => setMode(event.target.value)} className={select} aria-label="Mode"><option value="">All modes</option>{RECEIPT_MODES.map((value) => <option key={value}>{value}</option>)}</select>
        <select value={source} onChange={(event) => setSource(event.target.value)} className={select} aria-label="Source"><option value="">All sources</option>{["Email", "WhatsApp", "Manual", "Bank"].map((value) => <option key={value}>{value}</option>)}</select>
        <select value={tally} onChange={(event) => setTally(event.target.value)} className={select} aria-label="Tally"><option value="">Tally: all</option>{["Pending", "Posted", "Failed", "Possible duplicate", "Already in Tally", "Not to post"].map((value) => <option key={value}>{value}</option>)}</select>
        <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={select} aria-label="From date" />
        <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className={select} aria-label="To date" />
      </div>
      <div className="text-xs font-bold text-slate-700">{shown.length} receipts · Gross {rupees(totals.gross)} · TDS {rupees(totals.tds)} · Other {rupees(totals.other)} · Net {rupees(totals.net)}</div>
      <div className="overflow-x-auto rounded border-2 border-black">
        <table className="min-w-full border-collapse text-xs">
          <thead className="bg-[#0e7a63] text-left uppercase text-white">
            <tr>{["Receipt No.", "Date", "Firm", "Customer", "Mode", "Cheque or UTR", "Gross", "TDS", "Other", "Net", "Invoices", "Source", "Status", "Tally"].map((head) => <th key={head} className={th}>{head}</th>)}</tr>
          </thead>
          <tbody>
            {loading && !rows.length ? <tr><td colSpan={14} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!loading && !shown.length ? <tr><td colSpan={14} className="h-16 text-center font-semibold text-slate-600">No receipts.</td></tr> : null}
            {shown.map((row) => (
              <React.Fragment key={row.id}>
                <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen((value) => (value === row.id ? "" : row.id))}>
                  <td className={`${td} font-bold`}>{row.receiptNo || "-"}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.receiptDate ? formatDate(row.receiptDate) : "-"}</td>
                  <td className={td}>{row.firmName || "-"}</td>
                  <td className={`${td} font-semibold`}>{row.companyName || row.payerText || "-"}</td>
                  <td className={td}>{row.mode || "-"}</td><td className={`${td} break-all`}>{row.reference || "-"}</td>
                  <td className={`${td} text-right`}>{rupees(row.grossAmount)}</td>
                  <td className={`${td} text-right`}>{rupees(row.tdsAmount)}</td>
                  <td className={`${td} text-right`}>{rupees(row.otherDeductions)}</td>
                  <td className={`${td} text-right font-black`}>{rupees(row.netAmount)}</td>
                  <td className={td}>{row.lines.length ? `${row.lines.length} line${row.lines.length === 1 ? "" : "s"}` : "-"}</td>
                  <td className={td}>{row.source || "-"}{row.taskId ? <div><a href={`#/tasks/all?task=${encodeURIComponent(row.taskId)}`} onClick={(event) => event.stopPropagation()} className="text-indigo-700 underline">task</a></div> : null}</td>
                  <td className={td}>{row.status}<div className="text-[11px] text-slate-600">{row.approvedBy || ""}</div></td>
                  <td className={td}>{row.status === "Approved" ? (row.tallyStatus || "Pending") : "-"}<div className="text-[11px] text-slate-600">{row.tallyVoucherNo || ""}</div></td>
                </tr>
                {open === row.id ? (
                  <tr><td colSpan={14} className="border border-black bg-slate-50 px-3 py-2">
                    {row.lines.length ? (
                      <table className="text-xs">
                        <thead><tr>{["Invoice (as written)", "Tally Invoice No.", "Invoice date", "Amount", "TDS", "Deductions", "Net", "Match"].map((head) => <th key={head} className="px-2 py-1 text-left">{head}</th>)}</tr></thead>
                        <tbody>{row.lines.map((line, index) => (
                          <tr key={index}>
                            <td className="px-2 py-0.5">{line.invoiceText || "-"}</td><td className="px-2 py-0.5 font-bold">{line.tallyInvNo || "-"}</td><td className="px-2 py-0.5">{line.invoiceDate ? formatDate(line.invoiceDate) : "-"}</td>
                            <td className="px-2 py-0.5 text-right">{rupees(line.amount)}</td><td className="px-2 py-0.5 text-right">{rupees(line.tds)}</td><td className="px-2 py-0.5 text-right">{rupees(line.deductions)}</td><td className="px-2 py-0.5 text-right font-bold">{rupees(line.net)}</td>
                            <td className="px-2 py-0.5">{line.matchStatus || "-"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    ) : <span className="text-slate-600">No invoice lines.</span>}
                    {row.corrections ? <div className="mt-1 text-[11px] text-slate-700">Corrected: {row.corrections}</div> : null}
                    {row.remark ? <div className="text-[11px] text-slate-700">Remark: {row.remark}</div> : null}
                    {row.tallyError ? <div className="text-[11px] font-semibold text-red-700">Tally error: {row.tallyError}</div> : null}
                  </td></tr>
                ) : null}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
