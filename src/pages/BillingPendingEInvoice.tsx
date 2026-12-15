import React, { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Search } from "lucide-react";
import { useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import { FirmTabs, countByFirm } from "../components/FirmTabs";
import { getInvoiceGrandTotal } from "../lib/gatePasses";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import type { Company, Firm, Invoice } from "../types";

/**
 * Owner, 15-Dec-2026: Pending E-Invoice — Tally-posted invoices still missing
 * IRN or Ack No (any value), or e-Way Bill No (value above Rs 50,000).
 */
const EWAY_LIMIT = 50000;
const START_DATE = "2026-11-17";

const blank = (v: unknown) => !String(v ?? "").trim();
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayIso = () => new Date().toISOString().slice(0, 10);

export function BillingPendingEInvoice() {
  const [invoices, , loading] = useData<Invoice>("invoices", []);
  const [firms] = useData<Firm>("firms", []);
  const [companies] = useData<Company>("companies", []);
  const [firmTab, setFirmTab] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const companyName = useMemo(() => {
    const map = new Map(companies.map((c) => [c.id, c.name]));
    return (id: string) => map.get(id) || "";
  }, [companies]);
  const firmName = useMemo(() => {
    const map = new Map(firms.map((f) => [f.id, (f as any).shortName || f.firmName]));
    return (id?: string) => map.get(String(id || "")) || "";
  }, [firms]);

  const rows = useMemo(() => invoices
    .filter((inv: any) => String(inv.status || "").toLowerCase() !== "cancelled")
    .filter((inv) => !blank(inv.tallyInvNo))
    .filter((inv) => String(inv.date || "").slice(0, 10) >= START_DATE)
    .map((inv: any) => {
      const total = getInvoiceGrandTotal(inv);
      const irnPending = blank(inv.tallyEInvoiceNo);
      const ackPending = blank(inv.tallyAckNo);
      const ewayPending = total > EWAY_LIMIT && blank(inv.tallyEwayBillNo);
      const pending = [irnPending && "IRN", ackPending && "Ack", ewayPending && "e-Way"].filter(Boolean).join(", ");
      const days = Math.max(0, Math.floor((Date.now() - new Date(`${String(inv.date).slice(0, 10)}T00:00:00`).getTime()) / 86400000));
      return { inv, total, irnPending, ackPending, ewayPending, pending, days, customer: companyName(inv.companyId) };
    })
    .filter((row) => row.pending), [invoices, companyName]);

  const firmCounts = useMemo(() => countByFirm(rows, (row) => row.inv.firmId), [rows]);
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (firmTab && row.inv.firmId !== firmTab) return false;
      const d = String(row.inv.date || "").slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      if (!words.length) return true;
      const text = [row.inv.tallyInvNo, row.inv.invoiceNo, row.customer, firmName(row.inv.firmId), row.pending].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [rows, firmTab, search, fromDate, toDate, firmName]);

  const { sorted, sort, toggle } = useTableSort(filtered, (row, key) => {
    switch (key) {
      case "date": return String(row.inv.date || "");
      case "tallyInvNo": return String(row.inv.tallyInvNo || "");
      case "customer": return row.customer;
      case "total": return row.total;
      case "days": return row.days;
      case "firm": return firmName(row.inv.firmId);
      default: return "";
    }
  }, [firmName], { key: "date", direction: "desc" });

  const tiles = [
    { label: "IRN pending", value: filtered.filter((r) => r.irnPending).length, cls: "bg-red-600 text-white" },
    { label: "Ack pending", value: filtered.filter((r) => r.ackPending).length, cls: "bg-orange-500 text-white" },
    { label: "e-Way pending (> ₹50,000)", value: filtered.filter((r) => r.ewayPending).length, cls: "bg-amber-300 text-black" },
    { label: "Invoices", value: filtered.length, cls: "bg-indigo-700 text-white" },
  ];

  const exportExcel = () => {
    const data = sorted.map((r) => ({
      Firm: firmName(r.inv.firmId),
      "Invoice Date": String(r.inv.date || "").slice(0, 10),
      "Tally Invoice No": r.inv.tallyInvNo || "",
      "App Invoice No": r.inv.invoiceNo || "",
      Customer: r.customer,
      "Total Amount": Math.round(r.total * 100) / 100,
      IRN: (r.inv as any).tallyEInvoiceNo || "PENDING",
      "Ack No": (r.inv as any).tallyAckNo || "PENDING",
      "e-Way Bill No": r.total > EWAY_LIMIT ? ((r.inv as any).tallyEwayBillNo || "PENDING") : "Not needed",
      Pending: r.pending,
      "Days Pending": r.days,
    }));
    const sheet = XLSX.utils.json_to_sheet(data);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Pending E-Invoice");
    XLSX.writeFile(book, `Pending_E_Invoice_${todayIso()}.xlsx`);
  };

  const PENDING = <span className="inline-block rounded bg-red-600 px-2 py-0.5 text-[10px] font-black uppercase text-white">Pending</span>;
  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-2 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending E-Invoice</h2>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>
      <p className="text-xs font-semibold text-slate-600">Tally-posted invoices from 17-11-2026 still missing IRN or Ack No, or the e-Way Bill No when the value is above ₹50,000.</p>

      <FirmTabs firms={firms} counts={firmCounts} value={firmTab} onChange={setFirmTab} />

      <div className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none" /></div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div><span className={LABEL}>From Date</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
          <div><span className={LABEL}>To Date</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {tiles.map((t) => <div key={t.label} className={`rounded border-2 border-black p-3 text-center ${t.cls}`}><div className="text-[11px] font-black uppercase">{t.label}</div><div className="text-2xl font-black">{t.value}</div></div>)}
      </div>

      {loading ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="min-w-[1200px] w-full border-collapse">
            <thead className="sticky top-0 bg-indigo-700">
              <tr>
                <th className={TH}><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Invoice Date" sortKey="date" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Tally Invoice No" sortKey="tallyInvNo" sort={sort} onToggle={toggle} /></th>
                <th className={TH}>App Invoice No</th>
                <th className={TH}><SortHeader label="Customer" sortKey="customer" sort={sort} onToggle={toggle} /></th>
                <th className={TH}><SortHeader label="Total Amount" sortKey="total" sort={sort} onToggle={toggle} align="right" /></th>
                <th className={TH}>IRN</th>
                <th className={TH}>Ack No</th>
                <th className={TH}>e-Way Bill No</th>
                <th className={TH}>Pending</th>
                <th className={TH}><SortHeader label="Days" sortKey="days" sort={sort} onToggle={toggle} align="right" /></th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr><td colSpan={11} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No pending e-invoice. 🎉</td></tr>
              ) : sorted.map((r) => (
                <tr key={r.inv.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap font-bold`}>{firmName(r.inv.firmId)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(String(r.inv.date || "").slice(0, 10))}</td>
                  <td className={`${TD} whitespace-nowrap font-black text-blue-800`}>{r.inv.tallyInvNo}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.inv.invoiceNo}</td>
                  <td className={`${TD} uppercase`}>{r.customer}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black`}>{money(r.total)}</td>
                  <td className={`${TD} max-w-[160px] break-all`}>{r.irnPending ? PENDING : (r.inv as any).tallyEInvoiceNo}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.ackPending ? PENDING : (r.inv as any).tallyAckNo}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.ewayPending ? PENDING : r.total > EWAY_LIMIT ? (r.inv as any).tallyEwayBillNo : <span className="text-slate-500">Not needed</span>}</td>
                  <td className={`${TD} whitespace-nowrap font-bold text-red-700`}>{r.pending}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black ${r.days >= 1 ? "bg-red-600 text-white" : ""}`}>{r.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
