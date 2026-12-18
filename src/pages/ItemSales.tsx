import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, RefreshCw } from "lucide-react";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { exportsAllowed } from "../lib/exportPolicy";
import { monthLabel, nameKey, num, rupees, TARGET_GROUPS, targetApi, targetStyles } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { HeadNote } from "./CompanyTargets";
import { FirmPicker } from "./SalesAnalysis";

// Item-wise Sales (owner, 18-Dec-2026; old "ITEM WISE SALES" tabs): every company's items this month against the average
// of the 3 full months before. Server: /api/sales-items in server/companyTargets.ts.
const indiaToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const dmy = (date: string) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
const personOf = (row: any) => String(row.person || "").trim().toUpperCase() || "NO PERSON";
const qtyText = (value: unknown) => (Math.round(num(value)) ? Math.round(num(value)).toLocaleString("en-IN") : "-");

export function ItemSales() {
  const [group, setGroup] = useState<string>(TARGET_GROUPS[0][0]);
  const [date, setDate] = useState(indiaToday());
  const [firms, setFirms] = useState<string[]>([]);
  const [person, setPerson] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const query = new URLSearchParams({ group, date });
    firms.forEach((firm) => query.append("firm", firm));
    targetApi(`/api/sales-items?${query}`, undefined, controller.signal)
      .then((body) => { setData(body); setError(""); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [group, date, firms, reload]);

  const rows: any[] = data?.rows || [];
  const day = Number((data?.date || date).slice(8, 10));
  const month = data?.month || date.slice(0, 7);
  const monthDays = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  // Pace on quantity (owner, 18-Dec-2026, as the old ITEM WISE SALES tabs): this month's qty so far
  // against the average qty for the same share of a month. The Rs columns stay for reference only.
  const statusOf = (row: any) => {
    if (num(row.avgQty) <= 0) return num(row.qty) > 0 ? "New" : "-";
    if (num(row.qty) <= 0) return "Not sold";
    const pace = num(row.qty) / ((num(row.avgQty) / monthDays) * day);
    return pace >= 1.1 ? "Up" : pace >= 0.9 ? "On average" : "Down";
  };
  const persons = useMemo(() => Array.from(new Set<string>(rows.map(personOf))).sort(), [rows]);
  const listed = rows.filter((row) => (!person || personOf(row) === person) && (!status || statusOf(row) === status)
    && (!search.trim() || nameKey(row.company).includes(nameKey(search)) || nameKey(row.item).includes(nameKey(search))));
  const { sorted, sort, toggle } = useTableSort(listed, (row: any, key) => (key === "person" ? personOf(row) : key === "status" ? statusOf(row) : row[key]), [], { key: "value", direction: "desc" });
  const sum = (key: string) => listed.reduce((total, row) => total + num(row[key]), 0);

  const avgText = data ? data.avgMonths.map(monthLabel).join(", ") : "";
  const basis = data ? `Item value before GST (item lines carry no GST)${data.creditNotes ? ", minus credit notes" : ""}, of ${data.firms.join(", ")}.` : "";
  const NOTES: Record<string, string[]> = {
    company: ["Company, as in Companies Master; parties only in Tally by their Tally name. Own firms left out."],
    person: ["Sales Person of the company in Companies Master."], ref: ["REFF. PERSON in Companies Master."], item: ["Item name as in the Tally register."],
    qty: [`Billed quantity from 01-${month.slice(5, 7)}-${month.slice(0, 4)} to ${dmy(data?.date || date)}.`], value: [`Sales from 01-${month.slice(5, 7)}-${month.slice(0, 4)} to ${dmy(data?.date || date)}.`, basis],
    avgQty: [`Average quantity a month of ${avgText}.`], avgValue: [`Average sales a month of ${avgText}.`, basis],
    lastValue: [`Sales of ${data ? monthLabel(data.previous) : ""}.`, basis], ytdQty: [`Quantity from ${dmy(data?.yearStart || "")}.`], ytdValue: [`Sales from ${dmy(data?.yearStart || "")}.`, basis],
    status: ["Quantity this month so far against the average quantity for the same part of a month (sales in Rs are not used):", "Up = 110% or more, On average = 90-110%, Down = below 90%, Not sold = nothing yet this month, New = no sales in the average months."],
  };

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(sorted.map((row: any) => ({
      Company: row.company, "Dealing Person": personOf(row), "Reference Person": row.ref || "", Item: row.item, Unit: row.unit, "Qty This Month": num(row.qty), "Sales This Month": num(row.value),
      "Avg Qty": num(row.avgQty), "Avg Sales": num(row.avgValue), "Last Month": num(row.lastValue), "Year Qty": num(row.ytdQty), "Year Sales": num(row.ytdValue), Status: statusOf(row),
    })));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, `${data.group} Items`);
    XLSX.writeFile(book, `${data.group}_Item_Sales_${data.date}.xlsx`);
  };

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const FOOT = "sticky bottom-0 z-20 border-r border-t border-black bg-yellow-100 px-1.5 py-1.5 text-xs font-black text-black whitespace-nowrap text-right tabular-nums";
  const H = (label: string, key: string, align?: "right") => <HeadNote className={TH} lines={NOTES[key] || []}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></HeadNote>;
  const tone: Record<string, string> = { Up: "bg-green-100", Down: "bg-red-100", "Not sold": "bg-red-200", New: "bg-sky-100" };
  const shown = sorted.slice(0, 1500);

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Item-wise Sales">
        {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!data || !sorted.length} aria-label="Excel" className={`${pill(false)} inline-flex items-center gap-1.5`}><Download size={14} /> Excel</button> : null}
      </MasterHeader>
      <div className="rounded border border-black bg-white p-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-black pb-2">
          {TARGET_GROUPS.map(([key, label, note]) => <button key={key} type="button" title={note} onClick={() => { if (key !== group) { setFirms([]); setPerson(""); setData(null); setGroup(key); } }} className={pill(group === key)}>{label}</button>)}
        </div>
        <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[150px_200px_1fr_160px_1fr_auto]">
          <div><span className={LABEL}>Date</span><input type="date" aria-label="Date" value={date} min="2025-04-01" max={indiaToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className={INPUT} /></div>
          {group === "LNKI-LNCB" ? <div><span className={LABEL}>Firm</span><FirmPicker value={firms} onChange={(next) => setFirms(next.length === 3 ? [] : next)} options={["Unit-I", "Unit-II", "LNKI"]} /></div> : <div />}
          <div><span className={LABEL}>Dealing person</span><select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={INPUT}><option value="">All</option>{persons.map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
          <div><span className={LABEL}>Status</span><select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={INPUT}><option value="">All</option>{["Up", "On average", "Down", "Not sold", "New"].map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
          <div><span className={LABEL}>Search</span><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company or item" className={INPUT} /></div>
          <button type="button" onClick={() => setReload((count) => count + 1)} title="Refresh" aria-label="Refresh" className="flex h-[38px] w-[38px] items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
      </div>
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {!data ? (loading ? <div className="flex justify-center py-10"><Spinner /></div> : null) : (
        <div data-plain-table className={`max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[1400px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30 bg-green-700"><tr>
              {H("Company", "company")}{H("Person", "person")}{H("Item", "item")}{H("Qty this month", "qty", "right")}{H("Sales this month", "value", "right")}{H("Avg qty", "avgQty", "right")}{H("Avg sales", "avgValue", "right")}{H("Last month", "lastValue", "right")}{H("Year qty", "ytdQty", "right")}{H("Year sales", "ytdValue", "right")}{H("Status", "status")}
            </tr></thead>
            <tbody>{!shown.length ? <tr><td colSpan={11} className="px-6 py-10 text-center text-sm font-bold text-black">No items found.</td></tr> : shown.map((row: any, index: number) => (
              <tr key={row.key} className={index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} min-w-[160px] max-w-[220px] font-bold`}>{row.company}</td><td className={TD}>{row.person ? personOf(row) : "-"}</td>
                <td className={`${TD} min-w-[220px] max-w-[340px]`}>{row.item}{row.unit ? <span className="text-[10px] text-slate-600"> ({row.unit})</span> : null}</td>
                <td className={NUM}>{qtyText(row.qty)}</td><td className={`${NUM} font-bold`}>{rupees(row.value)}</td><td className={NUM}>{qtyText(row.avgQty)}</td><td className={NUM}>{rupees(row.avgValue)}</td>
                <td className={NUM}>{rupees(row.lastValue)}</td><td className={NUM}>{qtyText(row.ytdQty)}</td><td className={NUM}>{rupees(row.ytdValue)}</td>
                <td className={`${TD} font-bold ${tone[statusOf(row)] || ""}`}>{statusOf(row)}</td>
              </tr>
            ))}</tbody>
            {shown.length ? <tfoot><tr><td className={`${FOOT} text-left`}>TOTAL ({listed.length}{listed.length > shown.length ? `, first ${shown.length} shown; use Search or Excel` : ""})</td><td className={FOOT} /><td className={FOOT} />
              <td className={FOOT} /><td className={FOOT}>{rupees(sum("value"))}</td><td className={FOOT} /><td className={FOOT}>{rupees(sum("avgValue"))}</td><td className={FOOT}>{rupees(sum("lastValue"))}</td><td className={FOOT} /><td className={FOOT}>{rupees(sum("ytdValue"))}</td><td className={FOOT} /></tr></tfoot> : null}
          </table>
        </div>
      )}
    </div>
  );
}
