import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { ChevronDown, Download, Filter, RefreshCw, Search, X } from "lucide-react";
import { ClientPagination } from "../components/ClientPagination";
import { MasterHeader } from "../components/MasterHeader";
import { MultiSelect } from "../components/MultiSelect";
import { Spinner } from "../components/Spinner";
import { getDataAuthHeaders } from "../hooks/useData";
import { exportsAllowed } from "../lib/exportPolicy";
import { indiaToday } from "../lib/scheduleEntry";
import { formatDate } from "../lib/serial";
import { applySortParams, SortHeader, useServerSort } from "../lib/tableSort";

// Sales Analysis (owner, 17-Dec-2026): Sales Register and Credit Note of the four firms, from
// table `salesanalysis` (filled from the Tally registers in Google Sheets). Read-only.
const FIRMS = ["Unit-I", "Unit-II", "LNKI", "LNPI"];
const TABS = [["Sale", "Sales Register"], ["Credit Note", "Credit Note"]] as const;
const OWN = [["", "All sales"], ["outside", "Only outside parties"], ["own", "Only own firms"]] as const;
const MAX_PICKS = 50;
type EntryType = (typeof TABS)[number][0];
type Filters = { firm: string[]; from: string; to: string; party: string[]; item: string[]; group: string[]; state: string[]; own: string; search: string };

const n = (value: unknown) => Number(value || 0);
const money = (value: unknown) => n(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (value: unknown) => (n(value) ? money(value) : "-");
const qty = (value: unknown) => n(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const whole = (value: unknown) => n(value).toLocaleString("en-IN");
const stamp = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" });

/** Date ranges of the quick buttons (India date; the year is April to March). */
export function salesPeriods(today = indiaToday()): { label: string; from: string; to: string }[] {
  const [y, m, d] = today.split("-").map(Number);
  const iso = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
  const fy = m >= 4 ? y : y - 1;
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: iso(y, m, d - 1), to: iso(y, m, d - 1) },
    { label: "This Month", from: iso(y, m, 1), to: iso(y, m + 1, 0) },
    { label: "Last Month", from: iso(y, m - 1, 1), to: iso(y, m, 0) },
    { label: "This Year", from: iso(fy, 4, 1), to: iso(fy + 1, 3, 31) },
  ];
}
const startFilters = (): Filters => {
  const month = salesPeriods()[2];
  return { firm: [], from: month.from, to: month.to, party: [], item: [], group: [], state: [], own: "", search: "" };
};

async function get(path: string, signal?: AbortSignal) {
  const response = await fetch(`/api/sales-analysis${path}`, { headers: getDataAuthHeaders(false), signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Could not load (${response.status}).`);
  return body;
}

export function SalesAnalysis() {
  const [type, setType] = useState<EntryType>("Sale");
  const [filters, setFilters] = useState<Filters>(startFilters);
  const [searchText, setSearchText] = useState("");
  const [showFilters, setShowFilters] = useState(false); // phones only
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const { sort, toggle, setSort } = useServerSort(() => setPage(1));
  const [data, setData] = useState<any>(null);
  const [options, setOptions] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [reload, setReload] = useState(0);
  const [openVoucher, setOpenVoucher] = useState<any>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const change = useCallback((next: Partial<Filters>) => { setFilters((current) => ({ ...current, ...next })); setPage(1); }, []);

  useEffect(() => {
    const value = searchText.trim();
    if (value === filters.search) return;
    const timer = window.setTimeout(() => change({ search: value }), 400);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.search, change]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ type });
    Object.entries(filters).forEach(([key, value]) => (Array.isArray(value) ? value : value ? [value] : []).forEach((entry) => params.append(key, entry)));
    return applySortParams(params, sort).toString();
  }, [type, filters, sort]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    get(`?${query}&page=${page}&pageSize=${pageSize}`, controller.signal)
      .then((body) => { setData(body); setError(""); setLoading(false); scrollRef.current?.scrollTo(0, 0); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [query, page, pageSize, reload]);

  useEffect(() => { get("/options").then(setOptions).catch((e) => setError((e as Error).message)); }, [reload]);

  const totalOf = (entryType: EntryType) => {
    const row = (data?.totals || []).find((entry: any) => entry.entryType === entryType) || {};
    return { vouchers: n(row.vouchers), itemValue: n(row.itemValue), gst: n(row.gst), other: n(row.other), total: n(row.total) };
  };
  const sale = totalOf("Sale");
  const credit = totalOf("Credit Note");
  const isCredit = type === "Credit Note";
  const current = isCredit ? credit : sale;
  const byLine = Boolean(data?.byLine);
  const vouchers: any[] = data?.vouchers || [];
  const periods = salesPeriods();
  const period = periods.find((entry) => entry.from === filters.from && entry.to === filters.to)?.label || "";

  // Sync state: late when a firm was not checked for over 2 hours 15 minutes, or its last check failed.
  const sync = FIRMS.map((firm) => {
    const check = (options?.checks || []).find((row: any) => row.firm === firm);
    const updated = (options?.updated || []).find((row: any) => row.firm === firm)?.syncedAt || "";
    return { firm, updated, checked: check?.checkedAt || "", failed: Boolean(check && !Number(check.ok)), late: Boolean(check) && Date.now() - Date.parse(check.checkedAt) > 135 * 60_000, message: check?.message || "", tally: check?.tallySync || "" };
  });
  const syncProblem = sync.some((row) => row.failed || row.late);
  const lastChecked = sync.map((row) => row.checked || row.updated).filter(Boolean).sort()[0] || "";

  const clear = () => { setFilters({ ...startFilters() }); setSearchText(""); setPage(1); };
  const tags: { text: string; remove: () => void }[] = [
    ...(filters.from || filters.to ? [{ text: period || `${filters.from ? formatDate(filters.from) : "Start"} to ${filters.to ? formatDate(filters.to) : "today"}`, remove: () => change({ from: "", to: "" }) }] : []),
    ...(["firm", "party", "item", "group", "state"] as const).flatMap((key) => (key === "firm" && filters.firm.length === FIRMS.length ? [] : filters[key]).map((value) => ({ text: value, remove: () => change({ [key]: filters[key].filter((entry) => entry !== value) }) }))),
    ...(filters.own ? [{ text: OWN.find(([key]) => key === filters.own)![1], remove: () => change({ own: "" }) }] : []),
    ...(filters.search ? [{ text: `Search: ${filters.search}`, remove: () => { setSearchText(""); change({ search: "" }); } }] : []),
  ];

  const exportExcel = async () => {
    setExporting(true);
    try {
      const body = await get(`?${query}&all=1`);
      const sheet = XLSX.utils.json_to_sheet(body.rows.map((r: any) => ({
        Firm: r.firm, Date: formatDate(r.voucherDate), [isCredit ? "Credit Note No" : "Invoice No"]: r.voucherNo, "Voucher Type": r.voucherType || "",
        ...(isCredit ? { "Original Invoice No": r.originalInvoiceNo || "", "Original Invoice Date": r.originalInvoiceDate ? formatDate(r.originalInvoiceDate) : "" } : {}),
        Party: r.party || "", GSTIN: r.gstin || "", "Place of Supply": r.placeOfSupply || "", Item: r.itemName || "", "Bundle Breakup": r.bundleBreakup || "", "Stock Group": r.stockGroup || "", HSN: r.hsn || "",
        "Actual Qty": n(r.actualQty), "Billed Qty": n(r.billedQty), Unit: r.unit || "", Rate: n(r.rate), "Item Value": n(r.itemValue), "Sales Ledger": r.salesLedger || "",
        // Known per voucher only, so left out when the list is cut down to single items.
        ...(body.byLine ? {} : { CGST: n(r.cgst), SGST: n(r.sgst), IGST: n(r.igst), TCS: n(r.tcs), "Round Off": n(r.roundOff), "Other Charges": n(r.otherCharges), Total: n(r.voucherTotal) }),
        Narration: r.narration || "", Month: r.month, "Financial Year": r.financialYear,
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, isCredit ? "Credit Note" : "Sales Register");
      XLSX.writeFile(book, `${isCredit ? "Credit_Note" : "Sales_Register"}${filters.from ? `_${filters.from}` : ""}${filters.to ? `_${filters.to}` : ""}.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const tiles = [
    { label: "Sales", value: money(sale.itemValue), note: `${whole(sale.vouchers)} invoices · before GST`, cls: "bg-green-700 text-white" },
    { label: "Credit Notes", value: money(credit.itemValue), note: `${whole(credit.vouchers)} credit notes · before GST`, cls: "bg-red-700 text-white" },
    { label: "Net Sales", value: money(sale.itemValue - credit.itemValue), note: "Sales − Credit Notes · before GST", cls: "bg-indigo-700 text-white" },
    { label: "Net Total with GST", value: byLine ? "-" : money(sale.total - credit.total), note: byLine ? "Not available for single items" : "Sales − Credit Notes", cls: "bg-white text-black" },
  ];

  const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-black";
  const INPUT = "h-[38px] w-full rounded border-2 border-black bg-white px-2 text-sm text-black";
  const pill = (on: boolean) => `h-8 whitespace-nowrap rounded-md border-2 px-2.5 text-xs font-bold ${on ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black hover:bg-slate-100"}`;
  const TH = "border-b border-r border-black bg-green-700 [&_.app-sort-header]:!text-[11px] px-1.5 py-2 text-[11px] font-black uppercase text-white";
  const TD = "border-b border-r border-black px-1.5 py-1 text-xs text-black align-middle";
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const FOOT = "sticky bottom-0 z-20 border-r border-t border-black bg-yellow-100 px-2 py-1.5 text-xs font-black text-black";
  const H = (label: string, key: string, align?: "right", cls = "") => <th className={`${TH} ${cls}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;
  const pickList = (label: string, key: "party" | "item" | "group" | "state", values: string[]) => (
    <div><span className={LABEL}>{label}</span><MultiSelect options={(values || []).map((value) => ({ value, label: value }))} value={filters[key]} onChange={(next) => {
      // Everything ticked is the same as no filter; a very long list does not fit in one request.
      if (next.length && next.length === values.length) return change({ [key]: [] });
      if (next.length > MAX_PICKS) return setError(`${label}: please choose up to ${MAX_PICKS} at a time.`);
      setError("");
      change({ [key]: next });
    }} /></div>
  );

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Sales Analysis">
          {exportsAllowed() ? <button type="button" onClick={() => void exportExcel()} disabled={exporting || !current.vouchers} className="inline-flex h-8 items-center gap-1.5 rounded-md border-2 border-black bg-white px-2.5 text-xs font-bold text-black hover:bg-slate-100 disabled:opacity-40"><Download size={14} /> {exporting ? "Preparing…" : "Excel"}</button> : null}
      </MasterHeader>

      <div className="rounded border border-black bg-white p-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-black pb-2">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => { setType(key); setSort(null); setPage(1); }} className={pill(type === key)}>
              {label} <span className="ml-1 rounded bg-white px-1.5 text-[10px] font-black text-black">{whole((key === "Sale" ? sale : credit).vouchers)}</span>
            </button>
          ))}
            <span className="mx-1 hidden h-6 border-l-2 border-black sm:block" />
            <FirmPicker value={filters.firm} onChange={(firm) => change({ firm })} />
          <button type="button" onClick={() => setShowFilters((open) => !open)} aria-expanded={showFilters} className={`${pill(showFilters)} inline-flex items-center gap-1.5 md:!hidden`}><Filter size={14} /> Filters ({tags.length})</button>
          <div className="ml-auto flex items-center gap-1.5">
          {lastChecked ? <button type="button" onClick={() => setShowSync((open) => !open)} aria-expanded={showSync} className={`h-8 whitespace-nowrap rounded-md border-2 px-2.5 text-xs font-bold ${syncProblem ? "border-red-700 bg-red-600 text-white" : "border-green-700 bg-green-50 text-black"}`}>{syncProblem ? "Sync problem" : "Updated"} {stamp(lastChecked)}</button> : null}
          <button type="button" onClick={() => setReload((count) => count + 1)} title="Refresh" aria-label="Refresh" className="flex h-8 w-8 items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
          </div>
        </div>
          {showSync ? (
            <div data-plain-table className="mb-2 overflow-x-auto border-b border-black pb-2">
              <table className="w-full min-w-[520px] border-separate border-spacing-0 border-l border-t border-black"><thead><tr>{["Firm", "Last checked", "Last change", "Tally to sheet", "Result"].map((head) => <th key={head} className={TH}>{head}</th>)}</tr></thead>
                <tbody>{sync.map((row) => <tr key={row.firm} className={row.failed || row.late ? "bg-red-50" : ""}><td className={`${TD} font-bold`}>{row.firm}</td><td className={TD}>{row.checked ? stamp(row.checked) : "-"}</td><td className={TD}>{row.updated ? stamp(row.updated) : "-"}</td><td className={TD}>{row.tally || "-"}</td><td className={`${TD} font-bold`}>{row.failed ? row.message || "Failed" : row.late ? "Hourly sync is late" : "OK"}</td></tr>)}</tbody></table>
            </div>
          ) : null}
        <div className={`${showFilters ? "mt-2 block" : "hidden"} space-y-2 md:mt-0 md:block`}>
          <div className="flex flex-wrap items-center gap-1.5">
            {periods.map((entry) => <button key={entry.label} type="button" onClick={() => change({ from: entry.from, to: entry.to })} className={pill(period === entry.label)}>{entry.label}</button>)}
            <input type="date" aria-label="From date" value={filters.from} onChange={(e) => change({ from: e.target.value })} className="h-8 rounded-md border-2 border-black bg-white px-2 text-xs text-black" />
            <span className="text-xs font-bold text-black">to</span>
            <input type="date" aria-label="To date" value={filters.to} onChange={(e) => change({ to: e.target.value })} className="h-8 rounded-md border-2 border-black bg-white px-2 text-xs text-black" />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div><span className={LABEL}>Search</span><div className="relative"><Search className="absolute left-2 top-1/2 -translate-y-1/2 text-black" size={15} /><input type="text" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Voucher, party, item" className={`${INPUT} pl-8`} /></div></div>
            {pickList("Party", "party", options?.parties)}
            {pickList("Item", "item", options?.items)}
            {pickList("Stock Group", "group", options?.groups)}
            {pickList("State", "state", options?.states)}
            <div><span className={LABEL}>Own-firm sales</span><select aria-label="Own-firm sales" value={filters.own} onChange={(e) => change({ own: e.target.value })} className={INPUT}>{OWN.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
          </div>
        </div>
        {tags.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tags.map((tag, index) => <button key={`${tag.text}-${index}`} type="button" onClick={tag.remove} title="Remove this filter" className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-700 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-black hover:bg-indigo-100"><span className="truncate">{tag.text}</span><X size={12} className="shrink-0" /></button>)}
            <button type="button" onClick={clear} className="rounded-full border border-red-700 bg-white px-2.5 py-0.5 text-[11px] font-black text-red-700 hover:bg-red-50">Clear Filters</button>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {tiles.map((tile) => <div key={tile.label} className={`rounded border-2 border-black px-3 py-1.5 ${tile.cls}`}><div className="text-[11px] font-black uppercase">{tile.label}</div><div className="text-base font-black tabular-nums sm:text-lg">{tile.value === "-" ? "-" : `₹${tile.value}`}</div><div className="!text-[10px] font-bold !leading-tight">{tile.note}</div></div>)}
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {byLine ? <div className="text-xs font-bold text-black">Only the chosen items are listed. GST, Other and Total are of the whole voucher, so they are not added up.</div> : null}

      {loading && !data ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div ref={scrollRef} data-plain-table className={`max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[940px] border-separate border-spacing-0">
            <thead className="bg-green-700"><tr>
              {H(isCredit ? "Credit Note No" : "Invoice No", "voucherNo", undefined, "!left-0 !z-40")}{H("Date", "date")}{H("Firm", "firm")}{H("Party", "party")}
              {isCredit ? H("Original Invoice", "originalNo") : null}
              <th className={TH}>Item</th><th className={`${TH} text-right`}>Qty</th><th className={`${TH} text-right`}>Rate</th>{H("Value", "itemValue", "right")}{byLine ? <><th className={`${TH} text-right`}>GST</th><th className={`${TH} text-right`}>Other</th><th className={`${TH} text-right`}>Total</th></> : <>{H("GST", "gst", "right")}<th className={`${TH} text-right`}>Other</th>{H("Total", "total", "right")}</>}
            </tr></thead>
            <tbody>
              {!vouchers.length ? <tr><td colSpan={isCredit ? 12 : 11} className="px-6 py-10 text-center text-sm font-bold text-black">No {isCredit ? "credit notes" : "sales"} found for these filters.</td></tr> : vouchers.flatMap((v, index) => v.lines.map((line: any, at: number) => {
                const band = index % 2 ? "bg-slate-100" : "bg-white";
                const span = v.lines.length;
                return (
                  <tr key={line.id} className={band}>
                    {at === 0 ? <>
                      <td rowSpan={span} className={`${TD} ${band} sticky left-0 z-10 whitespace-nowrap`}><button type="button" onClick={() => setOpenVoucher(v)} title="Open full voucher" className="!text-xs font-black text-blue-800 underline">{v.voucherNo}</button></td>
                      <td rowSpan={span} className={`${TD} whitespace-nowrap`}>{formatDate(v.voucherDate)}</td>
                      <td rowSpan={span} className={`${TD} whitespace-nowrap font-bold`}>{v.firm}</td>
                      <td rowSpan={span} className={`${TD} min-w-[120px] font-bold`}>{v.party}</td>
                      {isCredit ? <td rowSpan={span} className={`${TD} whitespace-nowrap`}>{v.originalInvoiceNo || "-"}{v.originalInvoiceDate ? <div>{formatDate(v.originalInvoiceDate)}</div> : null}</td> : null}
                    </> : null}
                    <td className={`${TD} min-w-[150px]`}>{line.itemName || "-"}</td>
                    <td className={NUM}>{n(line.billedQty) ? `${qty(line.billedQty)} ${line.unit || ""}` : "-"}</td>
                    <td className={NUM}>{amount(line.rate)}</td>
                    <td className={`${NUM} font-bold`}>{amount(line.itemValue)}</td>
                    {at === 0 ? <>
                      <td rowSpan={span} className={NUM} title={`CGST ${money(v.cgst)} · SGST ${money(v.sgst)} · IGST ${money(v.igst)}`}>{amount(n(v.cgst) + n(v.sgst) + n(v.igst))}</td>
                      <td rowSpan={span} className={NUM} title={`TCS ${money(v.tcs)} · Round Off ${money(v.roundOff)} · Other Charges ${money(v.otherCharges)}`}>{amount(n(v.tcs) + n(v.roundOff) + n(v.otherCharges))}</td>
                      <td rowSpan={span} className={`${NUM} font-black`}>{money(v.total)}</td>
                    </> : null}
                  </tr>
                );
              }))}
            </tbody>
            {vouchers.length ? <tfoot><tr>
              <td className={`${FOOT} left-0 !z-30 whitespace-nowrap`}>TOTAL ({whole(current.vouchers)})</td>
              <td colSpan={isCredit ? 7 : 6} className={FOOT} />
              {[money(current.itemValue), byLine ? "-" : money(current.gst), byLine ? "-" : money(current.other), byLine ? "-" : money(current.total)].map((value, index) => <td key={index} className={`${FOOT} whitespace-nowrap text-right tabular-nums`}>{value}</td>)}
            </tr></tfoot> : null}
          </table>
        </div>
      )}
      <ClientPagination page={page} pageSize={pageSize} totalItems={current.vouchers} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
      {openVoucher ? <VoucherPopup voucher={openVoucher} onClose={() => setOpenVoucher(null)} /> : null}
    </div>
  );
}

/** Firm dropdown with checkboxes; nothing ticked or everything ticked = all firms. Each tick applies at once. */
export function FirmPicker({ value, onChange, options = FIRMS }: { value: string[]; onChange: (firms: string[]) => void; options?: string[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const all = value.length === options.length;
  const row = "flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-bold text-black hover:bg-indigo-50";
  const tick = "h-4 w-4 shrink-0 accent-indigo-700";
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((now) => !now)} aria-expanded={open} aria-label="Firm" className="inline-flex h-8 min-w-[150px] items-center justify-between gap-2 whitespace-nowrap rounded-md border-2 border-black bg-white px-2.5 text-xs font-bold text-black hover:bg-slate-100">
        <span>{!value.length || all ? "All Firms" : value.join(", ")}</span><ChevronDown size={14} className={open ? "rotate-180" : ""} />
      </button>
      {open ? (
        <div role="group" aria-label="Choose firms" className="absolute left-0 top-9 z-50 w-48 rounded border-2 border-black bg-white shadow-lg">
          <label className={`${row} border-b-2 border-black`}><input type="checkbox" className={tick} checked={all} ref={(el) => { if (el) el.indeterminate = value.length > 0 && !all; }} onChange={() => onChange(all ? [] : [...options])} />All Firms</label>
          {options.map((firm) => <label key={firm} className={row}><input type="checkbox" className={tick} checked={value.includes(firm)} onChange={() => onChange(options.filter((entry) => (entry === firm ? !value.includes(firm) : value.includes(entry))))} />{firm}</label>)}
        </div>
      ) : null}
    </div>
  );
}

function VoucherPopup({ voucher, onClose }: { voucher: any; onClose: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    get(`/voucher?${new URLSearchParams({ firm: voucher.firm, type: voucher.entryType, year: voucher.financialYear, no: voucher.voucherNo })}`).then((body) => setRows(body.rows)).catch((e) => setError((e as Error).message));
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [voucher, onClose]);
  const first = rows?.[0];
  const sum = (key: string) => (rows || []).reduce((total, row) => total + n(row[key]), 0);
  const TD = "border border-black px-2 py-1 text-xs text-black";
  const info = first ? [["Firm", first.firm], ["Date", formatDate(first.voucherDate)], ["Voucher Type", first.voucherType], ["Party", first.party], ["GSTIN", first.gstin], ["Place of Supply", first.placeOfSupply], ["Sales Ledger", first.salesLedger], ...(first.originalInvoiceNo ? [["Original Invoice", `${first.originalInvoiceNo}${first.originalInvoiceDate ? `, ${formatDate(first.originalInvoiceDate)}` : ""}`]] : [])] : [];
  const charges = [["Item Value", "itemValue"], ["CGST", "cgst"], ["SGST", "sgst"], ["IGST", "igst"], ["TCS", "tcs"], ["Round Off", "roundOff"], ["Other Charges", "otherCharges"]].filter(([, key], index) => index === 0 || sum(key));
  return (
    <div role="dialog" aria-modal="true" aria-label={`Voucher ${voucher.voucherNo}`} onClick={onClose} className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-3">
      <div data-plain-table onClick={(event) => event.stopPropagation()} className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded border-2 border-black bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-black pb-2"><h3 className="text-lg font-black text-black">{voucher.entryType === "Sale" ? "Invoice" : "Credit Note"} {voucher.voucherNo}</h3><button type="button" onClick={onClose} aria-label="Close" className="rounded border-2 border-black bg-white p-1 text-black hover:bg-slate-100"><X size={16} /></button></div>
        {error ? <div className="text-sm font-bold text-red-800">{error}</div> : !rows ? <div className="flex justify-center py-8"><Spinner /></div> : <>
          <div className="mb-3 grid grid-cols-1 gap-x-6 gap-y-1 text-sm text-black sm:grid-cols-2">{info.map(([label, value]) => <div key={label}><span className="font-bold">{label}:</span> {value || "-"}</div>)}</div>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
            <thead><tr>{["Item", "Stock Group", "HSN", "Qty", "Rate", "Value"].map((head) => <th key={head} className="border border-black bg-green-700 px-2 py-1.5 text-[11px] font-black uppercase text-white">{head}</th>)}</tr></thead>
            <tbody>{rows.map((row) => <tr key={row.id}><td className={TD}><div className="font-bold">{row.itemName || "-"}</div>{row.bundleBreakup ? <div>Bundles: {row.bundleBreakup}</div> : null}</td><td className={TD}>{row.stockGroup || "-"}</td><td className={TD}>{row.hsn || "-"}</td><td className={`${TD} whitespace-nowrap text-right`}>{qty(row.billedQty)} {row.unit}</td><td className={`${TD} text-right`}>{amount(row.rate)}</td><td className={`${TD} text-right font-bold`}>{amount(row.itemValue)}</td></tr>)}</tbody>
            <tfoot>
              {charges.map(([label, key]) => <tr key={key}><td colSpan={5} className={`${TD} text-right font-bold`}>{label}</td><td className={`${TD} text-right tabular-nums`}>{money(sum(key))}</td></tr>)}
              <tr className="bg-yellow-100"><td colSpan={5} className={`${TD} text-right font-black`}>Total</td><td className={`${TD} text-right font-black tabular-nums`}>{money(sum("voucherTotal"))}</td></tr>
            </tfoot>
          </table></div>
          {first?.narration ? <div className="mt-3 text-sm text-black"><span className="font-bold">Narration:</span> {first.narration}</div> : null}
        </>}
      </div>
    </div>
  );
}
