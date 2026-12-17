import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Search } from "lucide-react";
import { ClientPagination } from "../components/ClientPagination";
import { MasterHeader } from "../components/MasterHeader";
import { MultiSelect } from "../components/MultiSelect";
import { Spinner } from "../components/Spinner";
import { getDataAuthHeaders } from "../hooks/useData";
import { exportsAllowed } from "../lib/exportPolicy";
import { formatDate } from "../lib/serial";
import { applySortParams, SortHeader, useServerSort } from "../lib/tableSort";

// Sales Analysis (owner, 17-Dec-2026): Sales Register and Credit Note of the four firms, from
// table `salesanalysis` (filled from the Tally registers in Google Sheets). Read-only.
const FIRMS = ["Unit-I", "Unit-II", "LNKI", "LNPI"];
const TABS = [["Sale", "Sales Register"], ["Credit Note", "Credit Note"]] as const;
type EntryType = (typeof TABS)[number][0];
type Total = { lines: number; vouchers: number; itemValue: number; gst: number; total: number };

const n = (value: unknown) => Number(value || 0);
const money = (value: unknown) => n(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (value: unknown) => n(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const amount = (value: unknown) => (n(value) ? money(value) : "");

export function SalesAnalysis() {
  const [type, setType] = useState<EntryType>("Sale");
  const [firm, setFirm] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [parties, setParties] = useState<string[]>([]);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const { sort, toggle, setSort } = useServerSort(() => setPage(1));
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchText.trim()); setPage(1); }, 400);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const filterParams = useMemo(() => {
    const params = new URLSearchParams({ type });
    if (firm) params.set("firm", firm);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (search) params.set("search", search);
    parties.forEach((party) => params.append("party", party));
    return applySortParams(params, sort).toString();
  }, [type, firm, from, to, search, parties, sort]);

  const load = async (query: string, signal?: AbortSignal) => {
    const response = await fetch(`/api/sales-analysis?${query}`, { headers: getDataAuthHeaders(false), signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Could not load (${response.status}).`);
    return body;
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    load(`${filterParams}&page=${page}&pageSize=${pageSize}`, controller.signal)
      .then((body) => { setData(body); setError(""); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [filterParams, page, pageSize]);

  const totalOf = (entryType: EntryType): Total => {
    const row = (data?.totals || []).find((entry: any) => entry.entryType === entryType) || {};
    return { lines: n(row.lines), vouchers: n(row.vouchers), itemValue: n(row.itemValue), gst: n(row.gst), total: n(row.total) };
  };
  const sale = totalOf("Sale");
  const credit = totalOf("Credit Note");
  const isCredit = type === "Credit Note";
  const rows: any[] = data?.rows || [];
  const synced: any[] = data?.synced || [];
  const changed = (apply: () => void) => { apply(); setPage(1); };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const body = await load(`${filterParams}&all=1`);
      const sheet = XLSX.utils.json_to_sheet(body.rows.map((r: any) => ({
        Firm: r.firm, Date: formatDate(r.voucherDate), [isCredit ? "Credit Note No" : "Invoice No"]: r.voucherNo, "Voucher Type": r.voucherType || "",
        ...(isCredit ? { "Original Invoice No": r.originalInvoiceNo || "", "Original Invoice Date": r.originalInvoiceDate ? formatDate(r.originalInvoiceDate) : "" } : {}),
        Party: r.party || "", GSTIN: r.gstin || "", "Place of Supply": r.placeOfSupply || "", Item: r.itemName || "", "Bundle Breakup": r.bundleBreakup || "", "Stock Group": r.stockGroup || "", HSN: r.hsn || "",
        "Actual Qty": n(r.actualQty), "Billed Qty": n(r.billedQty), Unit: r.unit || "", Rate: n(r.rate), "Item Value": n(r.itemValue), "Sales Ledger": r.salesLedger || "",
        CGST: n(r.cgst), SGST: n(r.sgst), IGST: n(r.igst), TCS: n(r.tcs), "Round Off": n(r.roundOff), "Other Charges": n(r.otherCharges), Total: n(r.voucherTotal),
        Narration: r.narration || "", Month: r.month, "Financial Year": r.financialYear,
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, isCredit ? "Credit Note" : "Sales Register");
      XLSX.writeFile(book, `${isCredit ? "Credit_Note" : "Sales_Register"}${firm ? `_${firm}` : ""}.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const tiles = [
    { label: "Sales (before GST)", value: sale.itemValue, note: `${sale.vouchers.toLocaleString("en-IN")} invoices`, cls: "bg-green-700 text-white" },
    { label: "Credit Notes (before GST)", value: credit.itemValue, note: `${credit.vouchers.toLocaleString("en-IN")} credit notes`, cls: "bg-red-700 text-white" },
    { label: "Net Sales (before GST)", value: sale.itemValue - credit.itemValue, note: "Sales − Credit Notes", cls: "bg-indigo-700 text-white" },
    { label: "Net Total (with GST)", value: sale.total - credit.total, note: `Sales ${money(sale.total)} − CN ${money(credit.total)}`, cls: "bg-white text-black" },
  ];

  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border border-black px-2 py-1.5 text-xs text-black align-top";
  const NUM = `${TD} whitespace-nowrap text-right`;
  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-black";
  const INPUT = "w-full rounded border-2 border-black bg-white px-2 py-1.5 text-sm";
  const H = (label: string, key: string, align?: "right") => <th className={TH}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;
  const columns = isCredit ? 17 : 15;
  const tabTotal = isCredit ? credit : sale;

  return (
    <div className="space-y-3">
      <MasterHeader title="Sales Analysis">
        {exportsAllowed() ? (
          <button type="button" onClick={() => void exportExcel()} disabled={exporting || !tabTotal.lines} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-1.5 text-xs font-black uppercase text-black hover:bg-slate-50 disabled:opacity-40"><Download size={14} /> {exporting ? "Preparing…" : "Export Excel"}</button>
        ) : null}
      </MasterHeader>

      <div className="flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" onClick={() => { setType(key); setSort(null); setPage(1); }} className={`rounded-md border-2 px-3 py-1.5 text-xs font-black uppercase ${type === key ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black"}`}>
            {label} <span className="ml-1 rounded bg-white px-1.5 text-[10px] text-black">{(key === "Sale" ? sale : credit).lines.toLocaleString("en-IN")}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 rounded border border-black bg-white p-3 lg:grid-cols-6">
        <div className="col-span-2"><span className={LABEL}>Search</span><div className="relative"><Search className="absolute left-2 top-1/2 -translate-y-1/2 text-black" size={15} /><input type="text" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Voucher no, party, item" className={`${INPUT} pl-8`} /></div></div>
        <div><span className={LABEL}>Firm</span><select value={firm} onChange={(e) => changed(() => setFirm(e.target.value))} className={INPUT}><option value="">All</option>{FIRMS.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select></div>
        <div><span className={LABEL}>From Date</span><input type="date" value={from} onChange={(e) => changed(() => setFrom(e.target.value))} className={INPUT} /></div>
        <div><span className={LABEL}>To Date</span><input type="date" value={to} onChange={(e) => changed(() => setTo(e.target.value))} className={INPUT} /></div>
        <div className="col-span-2 lg:col-span-1"><span className={LABEL}>Party</span><MultiSelect options={(data?.parties || []).map((party: string) => ({ value: party, label: party }))} value={parties} onChange={(values) => changed(() => setParties(values))} /></div>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {tiles.map((tile) => <div key={tile.label} className={`rounded border-2 border-black p-2 text-center ${tile.cls}`}><div className="text-[11px] font-black uppercase">{tile.label}</div><div className="text-lg font-black">₹{money(tile.value)}</div><div className="text-[11px] font-bold">{tile.note}</div></div>)}
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {synced.length ? <div className="text-xs font-bold text-black">Last updated: {synced.map((entry) => `${entry.firm} ${new Date(entry.syncedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`).join("  ·  ")}</div> : null}

      {loading && !data ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div className={`overflow-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table key={type} className="w-full min-w-[1500px] border-collapse">
            <thead className="sticky top-0 bg-green-700"><tr>
              {H("Firm", "firm")}{H("Date", "date")}{H(isCredit ? "Credit Note No" : "Invoice No", "voucherNo")}
              {isCredit ? <>{H("Original Inv No", "originalNo")}{H("Original Inv Date", "originalDate")}</> : null}
              {H("Party", "party")}{H("Item", "item")}{H("Qty", "qty", "right")}{H("Unit", "unit")}{H("Rate", "rate", "right")}{H("Item Value", "itemValue", "right")}
              {H("CGST", "cgst", "right")}{H("SGST", "sgst", "right")}{H("IGST", "igst", "right")}{H("Other", "other", "right")}{H("Total", "total", "right")}<th className={TH}>Narration</th>
            </tr></thead>
            <tbody>
              {rows.length === 0 ? <tr><td colSpan={columns} className="px-6 py-10 text-center text-sm font-bold text-black">{synced.length || error ? "No records found." : "No data yet. It will come after the first sync from Google Sheets."}</td></tr> : rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap font-bold`}>{r.firm}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(r.voucherDate)}</td>
                  <td className={`${TD} whitespace-nowrap font-black text-blue-800`}>{r.voucherNo}</td>
                  {isCredit ? <><td className={`${TD} whitespace-nowrap`}>{r.originalInvoiceNo || "-"}</td><td className={`${TD} whitespace-nowrap`}>{r.originalInvoiceDate ? formatDate(r.originalInvoiceDate) : "-"}</td></> : null}
                  <td className={TD}>{r.party}</td>
                  <td className={TD}>{r.itemName || "-"}</td>
                  <td className={NUM}>{qty(r.billedQty)}</td>
                  <td className={TD}>{r.unit}</td>
                  <td className={NUM}>{money(r.rate)}</td>
                  <td className={`${NUM} font-bold`}>{money(r.itemValue)}</td>
                  <td className={NUM}>{amount(r.cgst)}</td>
                  <td className={NUM}>{amount(r.sgst)}</td>
                  <td className={NUM}>{amount(r.igst)}</td>
                  <td className={NUM}>{amount(n(r.tcs) + n(r.roundOff) + n(r.otherCharges))}</td>
                  <td className={`${NUM} font-black`}>{amount(r.voucherTotal)}</td>
                  <td className={`${TD} max-w-[240px] break-words`}>{r.narration}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ClientPagination page={page} pageSize={pageSize} totalItems={tabTotal.lines} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
    </div>
  );
}
