import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { Download, Search } from "lucide-react";
import { useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { formatDate } from "../lib/serial";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { isCorrugatedScrap, isMeghaTrading } from "../lib/scrapSales";
import type { Company, Firm, Invoice, InvoiceLineItem, MaterialIssue, MaterialIssueReelLine, MaterialReturn, MaterialReturnReelLine } from "../types";

/**
 * Owner, 18-Dec-2026: Report › Wastage Sold – quantity invoiced to Megha Trading (all firms),
 * one row per invoice line, with invoice number, vehicle and value. Read-only.
 */
const day = (v?: string) => String(v || "").slice(0, 10);
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };
const today = () => new Date().toISOString().slice(0, 10);
const monthLabel = (ym: string) => { const [y, m] = ym.split("-"); return new Date(Number(y), Number(m) - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" }); };

type Row = { id: string; invoiceNo: string; date: string; firmId: string; firm: string; vehicle: string; slipNo: string; item: string; qty: number; rate: number; value: number; tally: string };

export function WastageSoldReport() {
  const [invoices, , loadingInv] = useData<Invoice>("invoices", [], { firmScope: "all" });
  const [lines, , loadingLines] = useData<InvoiceLineItem>("invoice_line_items", [], { firmScope: "all" });
  const [slips] = useData<any>("loading_slips", [], { firmScope: "all", fields: ["slipNo", "truckNo", "vehicleNo", "companyId", "companyName", "date", "status", "firmId"], storageKey: "wastage-sold-slips" });
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  // Owner, 18-Dec-2026: reel issued / returned in the same period, to compare with wastage sold.
  const [issues] = useData<MaterialIssue>("material-issues", [], { firmScope: "all", fields: ["date", "firmId"], storageKey: "wastage-sold-issues" });
  const [issueReels] = useData<MaterialIssueReelLine>("material-issue-reel-lines", [], { firmScope: "all", fields: ["materialIssueId", "weightKg"], storageKey: "wastage-sold-issue-reels" });
  const [returns] = useData<MaterialReturn>("material-returns", [], { firmScope: "all", fields: ["date", "firmId"], storageKey: "wastage-sold-returns" });
  const [returnReels] = useData<MaterialReturnReelLine>("material-return-reel-lines", [], { firmScope: "all", fields: ["materialReturnId", "weightKg"], storageKey: "wastage-sold-return-reels" });
  // Opened from the Summary Sheet "Total Wastage %" tile with ?from=&to=&type=corrugated.
  const [params] = useSearchParams();
  const [fromDate, setFromDate] = useState(params.get("from") || monthStart());
  const [toDate, setToDate] = useState(params.get("to") || today());
  const [firmId, setFirmId] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const wantCorrugated = params.get("type") === "corrugated";
  const [search, setSearch] = useState("");
  const [showMonths, setShowMonths] = useState(true);

  const meghaIds = useMemo(() => new Set(companies.filter((c: any) => isMeghaTrading(c.name)).map((c) => c.id)), [companies]);
  const firmName = useMemo(() => { const m = new Map(firms.map((f) => [f.id, getFirmDisplayName(f)])); return (id: string) => m.get(id) || "-"; }, [firms]);
  const slipById = useMemo(() => new Map(slips.map((s: any) => [s.id, s])), [slips]);

  const allRows = useMemo<Row[]>(() => {
    const inv = new Map(invoices.filter((i: any) => meghaIds.has(i.companyId)).map((i) => [i.id, i]));
    return lines.filter((l) => inv.has(l.invoiceId)).map((l: any) => {
      const i: any = inv.get(l.invoiceId);
      const s: any = slipById.get(l.loadingSlipId) || {};
      const fid = String(i.firmId || i.sourceFirmId || "");
      return {
        id: l.id, invoiceNo: String(i.tallyInvNo || i.invoiceNo || "-"), date: day(i.tallyInvDate) || day(i.date), firmId: fid, firm: firmName(fid),
        vehicle: String(s.truckNo || s.vehicleNo || "-"), slipNo: String(s.slipNo || "-"),
        item: String(l.itemName || l.resolvedItemName || l.name || "-"),
        qty: Number(l.qty || 0), rate: Number(l.rate || 0), value: Number(l.amount || Number(l.qty || 0) * Number(l.rate || 0)),
        tally: i.tallyTimestamp ? "Posted" : "Pending",
      };
    });
  }, [invoices, lines, meghaIds, slipById, firmName]);

  // Megha Trading loading slips not on any invoice yet (loaded, not invoiced).
  const notInvoiced = useMemo(() => {
    const billed = new Set(lines.map((l) => l.loadingSlipId));
    return slips.filter((s: any) => (meghaIds.has(s.companyId) || isMeghaTrading(s.companyName)) && String(s.status || "").toLowerCase() !== "cancelled" && !billed.has(s.id) && (!firmId || s.firmId === firmId));
  }, [slips, lines, meghaIds, firmId]);

  const reelByMonth = useMemo(() => {
    const inRange = (d: string, f: string) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate) && (!firmId || f === firmId);
    const head = (list: any[]) => new Map(list.filter((x) => inRange(day(x.date), String(x.firmId || ""))).map((x) => [x.id, day(x.date)]));
    const iss = head(issues as any[]); const ret = head(returns as any[]);
    const months = new Map<string, { issued: number; returned: number }>();
    let issued = 0, returned = 0;
    (issueReels as any[]).forEach((l) => { const d = iss.get(l.materialIssueId); if (!d) return; const w = Number(l.weightKg || 0); issued += w; const m = months.get(d.slice(0, 7)) || { issued: 0, returned: 0 }; m.issued += w; months.set(d.slice(0, 7), m); });
    (returnReels as any[]).forEach((l) => { const d = ret.get(l.materialReturnId); if (!d) return; const w = Number(l.weightKg || 0); returned += w; const m = months.get(d.slice(0, 7)) || { issued: 0, returned: 0 }; m.returned += w; months.set(d.slice(0, 7), m); });
    return { issued, returned, net: issued - returned, months };
  }, [issues, issueReels, returns, returnReels, fromDate, toDate, firmId]);

  const itemOptions = useMemo(() => [...new Set(allRows.map((r) => r.item))].sort(), [allRows]);
  // From the Summary Sheet tile: pick the corrugated wastage scrap item once the items are loaded.
  const [typeApplied, setTypeApplied] = useState(false);
  React.useEffect(() => {
    if (!wantCorrugated || typeApplied || !itemOptions.length) return;
    const hit = itemOptions.find((i) => isCorrugatedScrap(i));
    if (hit) setItemFilter(hit);
    setTypeApplied(true);
  }, [wantCorrugated, typeApplied, itemOptions]);
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allRows.filter((r) => {
      if (fromDate && r.date < fromDate) return false;
      if (toDate && r.date > toDate) return false;
      if (firmId && r.firmId !== firmId) return false;
      if (itemFilter && r.item !== itemFilter) return false;
      if (!words.length) return true;
      const t = [r.invoiceNo, r.vehicle, r.slipNo, r.item, r.firm].join(" ").toLowerCase();
      return words.every((w) => t.includes(w));
    });
  }, [allRows, fromDate, toDate, firmId, itemFilter, search]);

  const { sorted, sort, toggle } = useTableSort(filtered, (r, key) => (r as any)[key] ?? "", [], { key: "date", direction: "desc" });
  const totals = useMemo(() => {
    const kg = filtered.reduce((s, r) => s + r.qty, 0);
    const value = filtered.reduce((s, r) => s + r.value, 0);
    const byItem = new Map<string, { kg: number; value: number }>();
    filtered.forEach((r) => { const x = byItem.get(r.item) || { kg: 0, value: 0 }; x.kg += r.qty; x.value += r.value; byItem.set(r.item, x); });
    const byMonth = new Map<string, { kg: number; value: number; invoices: Set<string> }>();
    filtered.forEach((r) => { const k = r.date.slice(0, 7); const x = byMonth.get(k) || { kg: 0, value: 0, invoices: new Set<string>() }; x.kg += r.qty; x.value += r.value; x.invoices.add(r.invoiceNo); byMonth.set(k, x); });
    return { kg, value, avg: kg ? value / kg : 0, invoices: new Set(filtered.map((r) => r.invoiceNo)).size, byItem: [...byItem.entries()].sort((a, b) => b[1].kg - a[1].kg), byMonth: [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])) };
  }, [filtered]);

  const exportExcel = () => {
    const data = sorted.map((r) => ({ "Tally Invoice No": r.invoiceNo, "Tally Invoice Date": r.date, Firm: r.firm, "Vehicle No": r.vehicle, "Loading Slip No": r.slipNo, "Wastage Type": r.item, "Quantity (Kg)": r.qty, Rate: r.rate, "Sale Value": Math.round(r.value * 100) / 100, Tally: r.tally }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), "Wastage Sold");
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(totals.byMonth.map(([m, x]) => ({ Month: monthLabel(m), "Quantity (Kg)": Math.round(x.kg * 100) / 100, "Sale Value": Math.round(x.value * 100) / 100, "Avg Rate": x.kg ? Math.round((x.value / x.kg) * 100) / 100 : 0, Invoices: x.invoices.size, ...(() => { const r = reelByMonth.months.get(m) || { issued: 0, returned: 0 }; const net = r.issued - r.returned; return { "Reel Issued (Kg)": Math.round(r.issued * 100) / 100, "Reel Returned (Kg)": Math.round(r.returned * 100) / 100, "Net Reel Used (Kg)": Math.round(net * 100) / 100, "Wastage %": net > 0 ? Math.round((x.kg / net) * 10000) / 100 : "" }; })() }))), "Month-wise");
    XLSX.writeFile(book, `Wastage_Sold_${fromDate || "all"}_${toDate || "all"}.xlsx`);
  };

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-1.5 text-xs text-black";
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
  const H = (label: string, key: string, align?: "right") => <th className={TH}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;
  const loading = (loadingInv || loadingLines) && !allRows.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <div><h2 className="text-xl font-bold uppercase tracking-tight text-black">Wastage Sold</h2><p className="text-xs font-semibold text-slate-600">Quantity invoiced to Megha Trading (all firms)</p></div>
        <button type="button" onClick={exportExcel} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase hover:bg-slate-50"><Download size={14} /> Export Excel</button>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
        {[
          ["Total Sold (Kg)", qtyFmt(totals.kg), "bg-indigo-50 text-indigo-900"],
          ["Sale Value", `₹${money(totals.value)}`, "bg-green-50 text-green-800"],
          ["Avg Rate / Kg", `₹${money(totals.avg)}`, "bg-white"],
          ["Invoices", String(totals.invoices), "bg-white"],
          ["Reel Issued (Kg)", qtyFmt(reelByMonth.issued), "bg-sky-50 text-sky-900"],
          ["Reel Returned (Kg)", qtyFmt(reelByMonth.returned), "bg-white"],
          ["Net Reel Used (Kg)", qtyFmt(reelByMonth.net), "bg-white"],
          ["Wastage Sold % of Net Reel", reelByMonth.net > 0 ? `${((totals.kg / reelByMonth.net) * 100).toFixed(2)}%` : "-", "bg-rose-50 text-rose-800"],
          ["Loaded, not invoiced", `${notInvoiced.length} slip${notInvoiced.length === 1 ? "" : "s"}`, notInvoiced.length ? "bg-amber-50 text-amber-800" : "bg-white"],
        ].map(([l, v, c]) => <div key={l} className={`rounded-lg border-2 border-black p-3 ${c}`} title={l === "Loaded, not invoiced" ? notInvoiced.map((s: any) => `${s.slipNo} (${formatDate(day(s.date))})`).join(", ") : undefined}><div className="text-[11px] font-black uppercase">{l}</div><div className="text-lg font-black tabular-nums">{v}</div></div>)}
      </div>
      {totals.byItem.length ? <div className="flex flex-wrap gap-2">{totals.byItem.map(([item, x]) => <span key={item} className="rounded-full border border-black bg-white px-3 py-1 text-xs font-bold">{item}: {qtyFmt(x.kg)} kg · ₹{money(x.value)}</span>)}</div> : null}

      <div className="grid grid-cols-1 gap-2 rounded border border-black bg-white p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(130px,1fr))]">
        <label><span className={LABEL}>Search</span><div className="relative"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Invoice no, vehicle, slip no" className="w-full rounded border-2 border-black py-1.5 pl-8 pr-2 text-sm" /></div></label>
        <label><span className={LABEL}>From</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
        <label><span className={LABEL}>To</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm" /></label>
        <label><span className={LABEL}>Firm</span><select value={firmId} onChange={(e) => setFirmId(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="">All</option>{firms.map((f) => <option key={f.id} value={f.id}>{getFirmDisplayName(f)}</option>)}</select></label>
        <label><span className={LABEL}>Wastage Type</span><select value={itemFilter} onChange={(e) => setItemFilter(e.target.value)} className="w-full rounded border-2 border-black px-2 py-1.5 text-sm"><option value="">All</option>{itemOptions.map((i) => <option key={i} value={i}>{i}</option>)}</select></label>
      </div>

      <div className="rounded border border-black bg-white">
        <button type="button" onClick={() => setShowMonths((v) => !v)} className="w-full border-b border-black px-3 py-2 text-left text-xs font-black uppercase">{showMonths ? "▾" : "▸"} Month-wise summary</button>
        {showMonths ? <table className="w-full border-collapse text-xs"><thead><tr className="bg-slate-100">{["Month", "Wastage Sold (Kg)", "Sale Value", "Avg Rate / Kg", "Invoices", "Reel Issued (Kg)", "Reel Returned (Kg)", "Net Reel Used (Kg)", "Wastage %"].map((h) => <th key={h} className="border border-slate-300 px-2 py-1 text-left font-black uppercase">{h}</th>)}</tr></thead>
          <tbody>{totals.byMonth.length === 0 ? <tr><td colSpan={9} className="px-2 py-3 text-center text-slate-500">No sales in this period.</td></tr> : totals.byMonth.map(([m, x]) => <tr key={m}><td className="border border-slate-300 px-2 py-1 font-bold">{monthLabel(m)}</td><td className="border border-slate-300 px-2 py-1 text-right">{qtyFmt(x.kg)}</td><td className="border border-slate-300 px-2 py-1 text-right">₹{money(x.value)}</td><td className="border border-slate-300 px-2 py-1 text-right">₹{money(x.kg ? x.value / x.kg : 0)}</td><td className="border border-slate-300 px-2 py-1 text-right">{x.invoices.size}</td>{(() => { const r = reelByMonth.months.get(m) || { issued: 0, returned: 0 }; const net = r.issued - r.returned; return <><td className="border border-slate-300 px-2 py-1 text-right">{qtyFmt(r.issued)}</td><td className="border border-slate-300 px-2 py-1 text-right">{qtyFmt(r.returned)}</td><td className="border border-slate-300 px-2 py-1 text-right font-bold">{qtyFmt(net)}</td><td className="border border-slate-300 px-2 py-1 text-right font-bold text-rose-700">{net > 0 ? `${((x.kg / net) * 100).toFixed(2)}%` : "-"}</td></>; })()}</tr>)}</tbody></table> : null}
      </div>

      {loading ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className="overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1050px] border-collapse">
            <thead className="sticky top-0 bg-purple-800"><tr>{H("Tally Invoice No", "invoiceNo")}{H("Tally Invoice Date", "date")}{H("Firm", "firm")}{H("Vehicle No", "vehicle")}{H("Loading Slip", "slipNo")}{H("Wastage Type", "item")}{H("Quantity (Kg)", "qty", "right")}{H("Rate", "rate", "right")}{H("Sale Value", "value", "right")}{H("Tally", "tally")}</tr></thead>
            <tbody>
              {sorted.length === 0 ? <tr><td colSpan={10} className="px-6 py-10 text-center text-sm font-bold text-slate-500">No wastage sold in this period.</td></tr> : sorted.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap font-black text-blue-800`}>{r.invoiceNo}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(r.date)}</td>
                  <td className={`${TD} whitespace-nowrap font-bold`}>{r.firm}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.vehicle}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.slipNo}</td>
                  <td className={TD}>{r.item}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black`}>{qtyFmt(r.qty)}</td>
                  <td className={`${TD} whitespace-nowrap text-right`}>{r.rate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                  <td className={`${TD} whitespace-nowrap text-right font-black text-green-800`}>{money(r.value)}</td>
                  <td className={`${TD} text-center`}><span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${r.tally === "Posted" ? "border-green-300 bg-green-50 text-green-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{r.tally}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
