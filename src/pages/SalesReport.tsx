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
import { FollowupLog, showDate, showRupees, showTime, type LogSummary } from "./FollowupLog";

// Sales Report (owner, 18-Dec-2026): LNKI-LNCB or LNPI, every company's target, sales and collections as on
// a date, with a total strip and a dealing person summary on top. Server: /api/sales-report in server/companyTargets.ts.
const personOf = (row: any) => String(row.person || "").trim().toUpperCase() || "NO PERSON";
const percent = (value: number, of: number) => (of > 0 ? `${((value / of) * 100).toFixed(1)}%` : "-");
const dmy = (date: string) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
const indiaToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const R = (value: number) => Math.round(value).toLocaleString("en-IN");

type Line = { name: string; target: number; monthSales: number; toYesterday: number; day: number; lastMonth: number; ytd: number; total: number; colDay: number; colMonth: number; colYtd: number; colTotal: number; avgSales: number; dues: number; notDue: number; overdue: number; overdue7: number; onAccount: number; perDay: number; achievedPerDay: number; gap: number; needed: number };

export type ReportView = "report" | "performance" | "top30" | "overdue";
const TITLES: Record<ReportView, string> = { report: "Sales Report", performance: "Sales Performance", top30: "Top 30 Companies", overdue: "Overdue List" };
export const SalesPerformance = () => <SalesReport view="performance" />;
export const TopCompanies = () => <SalesReport view="top30" />;
export const OverdueList = () => <SalesReport view="overdue" />;

export function SalesReport({ view = "report" }: { view?: ReportView }) {
  const [group, setGroup] = useState<string>(TARGET_GROUPS[0][0]);
  const [date, setDate] = useState(indiaToday());
  const [firms, setFirms] = useState<string[]>([]);
  const [person, setPerson] = useState("");
  const [search, setSearch] = useState("");
  // Overdue List filters (owner, 18-Dec-2026): which dues to show, and a minimum amount of that kind.
  const [show, setShow] = useState<"overdue" | "notDue" | "dues">("overdue");
  const [minAmount, setMinAmount] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  // Follow up button of the Dues List (owner, 18-Dec-2026): last follow-up of each company and the log panel.
  const [logs, setLogs] = useState<Map<string, LogSummary>>(new Map());
  const [logTick, setLogTick] = useState(0);
  const [openRow, setOpenRow] = useState<any>(null);
  useEffect(() => {
    if (view !== "overdue") return;
    const controller = new AbortController();
    targetApi("/api/company-followup-log/summary", undefined, controller.signal)
      .then((body) => setLogs(new Map((body.rows as LogSummary[]).map((row) => [row.key, row])))).catch(() => undefined);
    return () => controller.abort();
  }, [view, reload, logTick]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const query = new URLSearchParams({ group, date });
    firms.forEach((firm) => query.append("firm", firm));
    targetApi(`/api/sales-report?${query}`, undefined, controller.signal)
      .then((body) => { setData(body); setError(""); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [group, date, firms, reload]);

  const rows: any[] = data?.rows || [];
  const days = data?.days || { total: 0, passed: 0, left: 0 };
  const line = (name: string, list: any[]): Line => {
    const sum = (key: string) => list.reduce((total, row) => total + num(row[key]), 0);
    const target = sum("target"); const toYesterday = sum("toYesterday");
    const perDay = days.total ? target / days.total : 0;
    return {
      name, target, monthSales: sum("monthSales"), toYesterday, day: sum("day"), lastMonth: sum("lastMonth"), ytd: sum("ytd"), total: sum("total"), colDay: sum("colDay"), colMonth: sum("colMonth"), colYtd: sum("colYtd"), colTotal: sum("colTotal"), avgSales: sum("avgSales"), dues: sum("dues"), notDue: sum("notDue"), overdue: sum("overdue"), overdue7: sum("overdue7"), onAccount: sum("onAccount"), perDay,
      achievedPerDay: days.passed ? toYesterday / days.passed : 0, gap: toYesterday - perDay * days.passed, needed: days.left ? Math.max(0, target - toYesterday) / days.left : 0,
    };
  };
  const persons = useMemo(() => Array.from(new Set<string>(rows.map(personOf))).sort(), [rows]);
  const summary = useMemo(() => {
    const lines = persons.map((name) => line(name, rows.filter((row) => personOf(row) === name))).filter((entry) => entry.target || entry.monthSales || entry.lastMonth || entry.ytd || entry.colYtd).sort((a, b) => b.target - a.target || b.monthSales - a.monthSales);
    return [...lines, line("TOTAL", rows)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, persons, days.total, days.passed, days.left]);
  const listed = rows.filter((row) => (!person || personOf(row) === person) && (!search.trim() || nameKey(row.company).includes(nameKey(search)) || nameKey(row.ref).includes(nameKey(search))));
  const strip = line("", listed);
  const ordered = useMemo(() => [...listed].sort((a, b) => b.target - a.target || b.lastMonth - a.lastMonth || String(a.company).localeCompare(b.company)), [listed]);
  const { sorted, sort, toggle } = useTableSort(ordered, (row: any, key) => (key === "person" ? personOf(row) : key === "achieved" ? (row.target > 0 ? row.monthSales / row.target : -1) : key === "balance" ? row.target - row.monthSales : row[key]), [], { key: "monthSales", direction: "desc" });

  const month = data?.month || date.slice(0, 7);
  const day = dmy(data?.date || date);
  const basis = data ? `Sales are ${data.withGst ? "with" : "before"} GST${data.creditNotes ? ", minus credit notes" : ""}, of ${data.firms.length === data.allFirms.length ? data.allFirms.join(", ") : data.firms.join(", ")}.` : "";
  const targetNote = data ? (month < data.targetsFrom ? `Targets are kept from ${monthLabel(data.targetsFrom)}, so there is none for this month.` : `Target of the month from the Targets page${data.allFirms.length > 1 ? `, for ${data.allFirms.join(", ")} together (also when fewer firms are ticked)` : ""}.`) : "";
  const all = summary[summary.length - 1];
  const colBasis = data ? `COLLECTION column of the ${data.group} RECEIPT tab (old Sales Analysis sheet)${data.allFirms.length > 1 ? ", all firms together" : ""}${data.receiptsUpTo ? `; receipts there go up to ${dmy(data.receiptsUpTo)}` : "; no receipts received yet"}.` : "";
  const inMonth = `${days.total} working days in ${monthLabel(month)} (Sundays left out); ${days.passed} done before ${day}, ${days.left} left with ${day}.`;
  const NOTES: Record<string, string[]> = {
    target: ["Month target", targetNote],
    monthSales: [`Invoices from 01-${month.slice(5, 7)}-${month.slice(0, 4)} to ${day}, each less the credit notes that name it (as the old report). A credit note on account comes off only the total.`, basis],
    achieved: ["Sales this month ÷ Target × 100", all ? `Total: ${R(all.monthSales)} ÷ ${R(all.target)} = ${percent(all.monthSales, all.target)}` : ""],
    day: [`Sales on ${day}.`, basis],
    perDay: ["Target ÷ working days of the month", inMonth, all ? `Total: ${R(all.target)} ÷ ${days.total} = ${R(all.perDay)}` : ""],
    achievedPerDay: [`Sales before ${day} ÷ working days done`, days.passed && all ? `Total: ${R(all.toYesterday)} ÷ ${days.passed} = ${R(all.achievedPerDay)}` : "No working day is done yet."],
    gap: [`Sales before ${day} − (Target / day × working days done)`, "Minus = short, plus = ahead.", days.passed && all ? `Total: ${R(all.toYesterday)} − (${R(all.perDay)} × ${days.passed}) = ${R(all.gap)}` : ""],
    needed: [`(Target − Sales before ${day}) ÷ working days left, ${day} included`, days.left && all ? `Total: (${R(all.target)} − ${R(all.toYesterday)}) ÷ ${days.left} = ${R(all.needed)}` : "The month is over."],
    lastMonth: [`Sales of ${data ? monthLabel(data.previous) : ""}, the whole month.`, basis],
    total: [`All sales from 01-04-2025 to ${day}, less every credit note (as the old report).`, basis],
    company: ["Every company of Companies Master, and parties that are only in Tally. The group's own firms are left out."],
    person: ["Sales Person of the company in Companies Master. NO PERSON = blank there, or the party is not in the master."],
    ref: ["REFF. PERSON of the company in Companies Master."],
    balance: ["Target − Sales this month", "Done = the target is reached."],
    colDay: [`Money received on ${day}.`, colBasis],
    colMonth: [`Money received from 01-${month.slice(5, 7)}-${month.slice(0, 4)} to ${day}.`, colBasis],
    dues: ["Opening balance + Sales − Collections, both counted from the opening balance date", `Sales with GST, minus credit notes, all firms of the group. Opening balances: Opening Balances page${data?.dues?.openingDate ? `, as on ${dmy(data.dues.openingDate)}` : ""}.`],
    notDue: [`What is still open on invoices dated within the payment terms (on or after ${day} − terms)`, "Invoice − its credit notes − receipts against it (matched by invoice number and company)."],
    overdue: ["Total dues − Not due (never below 0)", "Payment terms: Opening Balances page, else Companies Master."],
    overdue7: ["What will be overdue 7 days from this date if nothing more is paid", "Total dues − what is open on invoices within (terms − 7) days."],
    avgSales: ["Avg Sales of the company on the Targets page (Target Settings decide the months)."],
    vsAvg: ["Sales this month ÷ (Avg Sales ÷ days in the month × day of the month) × 100", "100 = on pace with the average. As the old Run Rate tab."],
    vsTarget: ["Sales this month ÷ (Target ÷ days in the month × day of the month) × 100", "100 = on pace for the target. As the old Run Rate tab."],
    colVsOverdue: ["Collected this month ÷ Overdue × 100", "Above 100 = more came in this month than is overdue now."],
    colVsUpcoming: ["Collected this month ÷ Overdue in 7 days × 100"],
    top: [`Net sales of each month of the financial year from ${dmy(data?.yearStart || "")} to ${day}`, basis, "Top 30 companies by the year's total, of the companies listed (filters apply). Share = company total ÷ total of all listed companies."],
    contact: ["Contact Person of the company in Companies Master."], phone: ["Contact Number in Companies Master. Tap to call."], email: ["Email in Companies Master."], terms: ["Payment terms in days: Opening Balances page, else Companies Master."],
    onAccount: ["Receipts without an invoice number (\"-\" or ON A/C) + credit notes without an original invoice", "From the opening balance date."],
    colTotal: [`Money received from 01-04-2025 to ${day}.`, colBasis],
  };

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(sorted.map((row: any) => ({
      Company: row.company, "Dealing Person": personOf(row), "Reference Person": row.ref || "", Target: num(row.target), "Sales This Month": num(row.monthSales),
      "Achieved %": row.target > 0 ? Math.round((row.monthSales / row.target) * 1000) / 10 : "", Balance: Math.round((row.target - row.monthSales) * 100) / 100,
      [`Sales On ${day}`]: num(row.day), "Last Month": num(row.lastMonth), "Total Since 01-04-2025": num(row.total),
      [`Collected On ${day}`]: num(row.colDay), "Collected This Month": num(row.colMonth), "Collected Since 01-04-2025": num(row.colTotal),
      ...(dueReady ? { "Payment Terms": row.terms ?? "", "Total Dues": num(row.dues), "Not Due": num(row.notDue), Overdue: num(row.overdue), "Overdue In 7 Days": num(row.overdue7), "On Account": num(row.onAccount) } : {}),
    })));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, `${data.group} Report`);
    XLSX.writeFile(book, `${data.group}_Report_${data.date}.xlsx`);
  };

  const dueReady = Boolean(data?.dues?.ready) && (view === "performance" || view === "overdue");
  const dueBoxes: [string, string, string, string][] = [["Total dues", rupees(strip.dues), "dues", "bg-white"], ["Not due", rupees(strip.notDue), "notDue", "bg-white"], ["Overdue", rupees(strip.overdue), "overdue", "bg-red-100"], ["Overdue in 7 days", rupees(strip.overdue7), "overdue7", "bg-orange-50"], ["On account", rupees(strip.onAccount), "onAccount", "bg-white"]];
  const dayOfMonth = Number((data?.date || date).slice(8, 10));
  const monthDays = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const pace = (value: number, of: number) => (of > 0 ? `${((value / ((of / monthDays) * dayOfMonth)) * 100).toFixed(1)}%` : "-");
  const FY_MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
  const yearTotal = (row: any) => (row.months || []).reduce((sum: number, value: number) => sum + num(value), 0);
  const allYear = listed.filter((row) => !row.related).reduce((sum, row) => sum + yearTotal(row), 0);
  // Related parties left out (old sheet: customer sales only).
  const top30 = [...listed].filter((row) => !row.related).map((row) => ({ row, total: yearTotal(row) })).filter((entry) => entry.total > 0).sort((a, b) => b.total - a.total).slice(0, 30);
  const shownMonths = data ? (((Number(month.slice(5, 7)) + 8) % 12) + 1) : 12;
  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const FOOT = "sticky bottom-0 z-20 border-r border-t border-black bg-yellow-100 px-1.5 py-1.5 text-xs font-black text-black";
  const H = (label: string, key: string, align?: "right") => <HeadNote className={TH} lines={NOTES[key] || []}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></HeadNote>;
  const gapText = (gap: number) => `${rupees(Math.abs(gap))}${Math.round(gap) ? (gap < 0 ? " short" : " ahead") : ""}`;
  const boxes: [string, string, string, string?][] = [
    ["Month target", rupees(strip.target), "target"], ["Sales this month", rupees(strip.monthSales), "monthSales"], ["Achieved", percent(strip.monthSales, strip.target), "achieved", strip.target && strip.monthSales >= strip.target ? "bg-green-100" : ""],
    [`Sales on ${day.slice(0, 5)}`, rupees(strip.day), "day"], ["Target / day", rupees(strip.perDay), "perDay"], ["Needed / day", days.left ? rupees(strip.needed) : "-", "needed"],
    ["Last month", rupees(strip.lastMonth), "lastMonth"], ["Total since 01-04-2025", rupees(strip.total), "total"],
  ];
  const colBoxes: [string, string, string][] = [[`Collected on ${day.slice(0, 5)}`, rupees(strip.colDay), "colDay"], ["Collected this month", rupees(strip.colMonth), "colMonth"], ["Collected since 01-04-2025", rupees(strip.colTotal), "colTotal"]];

  return (
    <div className="space-y-2.5">
      <MasterHeader title={TITLES[view]}>
        {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!data || !sorted.length} aria-label="Excel" className={`${pill(false)} inline-flex items-center gap-1.5`}><Download size={14} /> Excel</button> : null}
      </MasterHeader>

      <div className="rounded border border-black bg-white p-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-black pb-2">
          {TARGET_GROUPS.map(([key, label, note]) => <button key={key} type="button" title={note} onClick={() => { if (key !== group) { setFirms([]); setPerson(""); setData(null); setGroup(key); } }} className={pill(group === key)}>{label}</button>)}
          {group === "LNKI-LNCB" ? <span className="text-xs font-bold text-black">Unit-I, Unit-II and LNKI</span> : null}
        </div>
        <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[150px_200px_1fr_1fr_auto]">
          <div><span className={LABEL}>Date</span><input type="date" aria-label="Date" value={date} min="2025-04-01" max={indiaToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className={INPUT} /></div>
          {group === "LNKI-LNCB" ? <div><span className={LABEL}>Firm</span><FirmPicker value={firms} onChange={(next) => setFirms(next.length === 3 ? [] : next)} options={["Unit-I", "Unit-II", "LNKI"]} /></div> : <div />}
          <div><span className={LABEL}>Dealing person</span><select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={INPUT}><option value="">All</option>{persons.map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
          <div><span className={LABEL}>Search</span><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company or reference person" className={INPUT} /></div>
          <button type="button" onClick={() => setReload((count) => count + 1)} title="Refresh" aria-label="Refresh" className="flex h-[38px] w-[38px] items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
        {view === "overdue" ? <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-black pt-2">
          <div><span className={LABEL}>Show</span><div className="flex gap-1.5">{([["overdue", "Overdue"], ["notDue", "Not yet due"], ["dues", "All dues"]] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setShow(key)} className={pill(show === key)}>{label}</button>)}</div></div>
          <div className="w-44"><span className={LABEL}>Minimum {show === "dues" ? "dues" : show === "notDue" ? "not due" : "overdue"} (₹)</span><input type="number" min="0" inputMode="numeric" aria-label="Minimum amount" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="Any" className={INPUT} /></div>
        </div> : null}
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}

      {!data ? (loading ? <div className="flex justify-center py-10"><Spinner /></div> : null) : <div className={`space-y-2.5 ${loading ? "opacity-60" : ""}`}>
        {view === "report" ? <>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-8">
          {boxes.map(([label, value, key, tone]) => (
            <div key={key} title={(NOTES[key] || []).filter(Boolean).join("\n")} className={`cursor-help rounded border-2 border-black p-2 ${tone || "bg-white"}`}>
              <div className="text-[10px] font-black uppercase text-black">{label}</div>
              <div className="text-base font-black tabular-nums text-black">{value}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {colBoxes.map(([label, value, key]) => (
            <div key={key} title={(NOTES[key] || []).filter(Boolean).join("\n")} className="cursor-help rounded border-2 border-black bg-sky-50 p-2">
              <div className="text-[10px] font-black uppercase text-black">{label}</div>
              <div className="text-base font-black tabular-nums text-black">{value}</div>
            </div>
          ))}
          <div className="col-span-2 flex items-center rounded border-2 border-dashed border-black p-2 text-xs font-bold text-black sm:col-span-1">{data.receiptsUpTo ? `Receipts up to ${dmy(data.receiptsUpTo)}` : "No receipts received yet"}</div>
        </div>

        </> : null}
        {view === "performance" || view === "overdue" ? (dueReady ? <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
          {dueBoxes.map(([label, value, key, tone]) => (
            <div key={key} title={(NOTES[key] || []).filter(Boolean).join("\n")} className={`cursor-help rounded border-2 border-black p-2 ${tone}`}>
              <div className="text-[10px] font-black uppercase text-black">{label}</div>
              <div className="text-base font-black tabular-nums text-black">{value}</div>
            </div>
          ))}
        </div> : <div className="rounded border-2 border-dashed border-black bg-amber-50 p-2 text-xs font-bold text-black">Dues and overdues: {data.dues?.reason || "not available."}</div>) : null}

        {view === "report" ? <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1400px] border-separate border-spacing-0">
            <thead><tr>{[["Dealing person", "person"], ["Target", "target"], ["Sales this month", "monthSales"], ["Achieved", "achieved"], [`Sales on ${day.slice(0, 5)}`, "day"], ["Target / day", "perDay"], ["Achieved / day", "achievedPerDay"], ["Ahead / short", "gap"], ["Needed / day", "needed"], ["Last month", "lastMonth"], ["Total since 01-04-2025", "total"], [`Collected on ${day.slice(0, 5)}`, "colDay"], ["Collected this month", "colMonth"], ["Collected since 01-04-2025", "colTotal"]].map(([head, key], index) => <HeadNote key={key} className={`${TH} !bg-indigo-700 ${index ? "text-right" : "text-left"}`} lines={NOTES[key] || []}>{head}</HeadNote>)}</tr></thead>
            <tbody>{summary.map((entry) => (
              <tr key={entry.name} className={entry.name === "TOTAL" ? "bg-yellow-100 font-black" : ""}>
                <td className={`${TD} font-black`}>{entry.name}</td><td className={NUM}>{rupees(entry.target)}</td><td className={`${NUM} font-bold`}>{rupees(entry.monthSales)}</td><td className={`${NUM} font-bold`}>{percent(entry.monthSales, entry.target)}</td>
                <td className={NUM}>{rupees(entry.day)}</td><td className={NUM}>{rupees(entry.perDay)}</td><td className={NUM}>{rupees(entry.achievedPerDay)}</td>
                <td className={`${NUM} font-bold ${entry.gap < 0 && entry.target ? "bg-red-100" : entry.gap > 0 && entry.target ? "bg-green-100" : ""}`}>{entry.target ? gapText(entry.gap) : "-"}</td>
                <td className={NUM}>{days.left && entry.target ? rupees(entry.needed) : "-"}</td><td className={NUM}>{rupees(entry.lastMonth)}</td><td className={NUM}>{rupees(entry.total)}</td><td className={`${NUM} bg-sky-50`}>{rupees(entry.colDay)}</td><td className={`${NUM} bg-sky-50 font-bold`}>{rupees(entry.colMonth)}</td><td className={`${NUM} bg-sky-50`}>{rupees(entry.colTotal)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div> : null}

        {view === "performance" ? <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <div className="border-b-2 border-black bg-indigo-50 px-2 py-1 text-xs font-black uppercase text-black">Dealing person: run rate{dueReady ? " and dues" : ""}</div>
          <table className="w-full min-w-[1100px] border-separate border-spacing-0">
            <thead><tr>{([["Dealing person", "person"], ["Avg sales", "avgSales"], ["Sales this month", "monthSales"], ["Sales vs avg", "vsAvg"], ["Sales vs target", "vsTarget"], ["Collected this month", "colMonth"],
              ...(dueReady ? [["Total dues", "dues"], ["Not due", "notDue"], ["Overdue", "overdue"], ["Overdue in 7 days", "overdue7"], ["On account", "onAccount"], ["Collected vs overdue", "colVsOverdue"], ["Collected vs 7 days", "colVsUpcoming"]] : [])] as string[][]).map(([head, key], index) => <HeadNote key={key} className={`${TH} !bg-indigo-700 ${index ? "text-right" : "text-left"}`} lines={NOTES[key] || []}>{head}</HeadNote>)}</tr></thead>
            <tbody>{summary.map((entry) => (
              <tr key={entry.name} className={entry.name === "TOTAL" ? "bg-yellow-100 font-black" : ""}>
                <td className={`${TD} font-black`}>{entry.name}</td><td className={NUM}>{rupees(entry.avgSales)}</td><td className={`${NUM} font-bold`}>{rupees(entry.monthSales)}</td>
                <td className={`${NUM} font-bold`}>{pace(entry.monthSales, entry.avgSales)}</td><td className={`${NUM} font-bold`}>{pace(entry.monthSales, entry.target)}</td><td className={`${NUM} bg-sky-50`}>{rupees(entry.colMonth)}</td>
                {dueReady ? <><td className={`${NUM} font-bold`}>{rupees(entry.dues)}</td><td className={NUM}>{rupees(entry.notDue)}</td><td className={`${NUM} font-bold ${entry.overdue > 0 ? "bg-red-100" : ""}`}>{rupees(entry.overdue)}</td><td className={NUM}>{rupees(entry.overdue7)}</td><td className={NUM}>{rupees(entry.onAccount)}</td>
                  <td className={NUM}>{percent(entry.colMonth, entry.overdue)}</td><td className={NUM}>{percent(entry.colMonth, entry.overdue7)}</td></> : null}
              </tr>
            ))}</tbody>
          </table>
        </div> : null}

        {view === "report" || view === "performance" ? <div data-plain-table className="max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1380px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30 bg-green-700"><tr>
              {H("Company", "company")}{H("Person", "person")}{H("Reference", "ref")}{H("Target", "target", "right")}{H("Sales this month", "monthSales", "right")}{H("Achieved", "achieved", "right")}{H("Balance", "balance", "right")}{H(`On ${day.slice(0, 5)}`, "day", "right")}{H("Last month", "lastMonth", "right")}{H("Total since 01-04-25", "total", "right")}{H(`Collected ${day.slice(0, 5)}`, "colDay", "right")}{H("Collected month", "colMonth", "right")}{H("Collected since 01-04-25", "colTotal", "right")}{dueReady ? <>{H("Total dues", "dues", "right")}{H("Overdue", "overdue", "right")}{H("Overdue in 7 days", "overdue7", "right")}{H("On account", "onAccount", "right")}</> : null}
            </tr></thead>
            <tbody>{!sorted.length ? <tr><td colSpan={dueReady ? 17 : 13} className="px-6 py-10 text-center text-sm font-bold text-black">No companies found.</td></tr> : sorted.map((row: any, index: number) => (
              <tr key={row.key} className={index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} min-w-[160px] max-w-[220px] font-bold`}>{row.company}{row.related ? <span className="ml-1 rounded bg-slate-200 px-1 text-[10px] font-bold text-black">Related party</span> : null}{!row.inMaster ? <div className="text-[10px] font-bold text-red-700">Not in Companies Master</div> : null}</td>
                <td className={TD}>{row.person ? personOf(row) : "-"}</td><td className={TD}>{row.ref || "-"}</td>
                <td className={`${NUM} font-black`}>{rupees(row.target)}</td><td className={`${NUM} font-bold`}>{rupees(row.monthSales)}</td><td className={NUM}>{percent(row.monthSales, row.target)}</td>
                <td className={NUM}>{row.target > 0 ? (row.target > row.monthSales ? rupees(row.target - row.monthSales) : "Done") : "-"}</td>
                <td className={NUM}>{rupees(row.day)}</td><td className={NUM}>{rupees(row.lastMonth)}</td><td className={NUM}>{rupees(row.total)}</td><td className={NUM}>{rupees(row.colDay)}</td><td className={`${NUM} font-bold`}>{rupees(row.colMonth)}</td><td className={NUM}>{rupees(row.colTotal)}</td>
                {dueReady ? <><td className={`${NUM} font-bold`} title={row.terms !== undefined ? `Payment terms ${row.terms} days` : ""}>{rupees(row.dues)}</td><td className={`${NUM} font-bold ${num(row.overdue) > 0 ? "bg-red-100" : ""}`}>{rupees(row.overdue)}</td><td className={NUM}>{rupees(row.overdue7)}</td><td className={NUM}>{rupees(row.onAccount)}</td></> : null}
              </tr>
            ))}</tbody>
            {sorted.length ? <tfoot><tr><td className={FOOT}>TOTAL ({listed.length})</td><td className={FOOT} /><td className={FOOT} />{[rupees(strip.target), rupees(strip.monthSales), percent(strip.monthSales, strip.target), strip.target > strip.monthSales ? rupees(strip.target - strip.monthSales) : strip.target ? "Done" : "-", rupees(strip.day), rupees(strip.lastMonth), rupees(strip.total), rupees(strip.colDay), rupees(strip.colMonth), rupees(strip.colTotal), ...(dueReady ? [rupees(strip.dues), rupees(strip.overdue), rupees(strip.overdue7), rupees(strip.onAccount)] : [])].map((value, index) => <td key={index} className={`${FOOT} whitespace-nowrap text-right tabular-nums`}>{value}</td>)}</tr></tfoot> : null}
          </table>
        </div> : null}
        {view === "overdue" && dueReady ? <div data-plain-table className="max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[1200px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30"><tr>{([["Company", "company"], ["Dealing person", "person"], ["Terms", "terms"], ["Total dues", "dues"], ["Not yet due", "notDue"], ["Overdue", "overdue"], ["Overdue in 7 days", "overdue7"], ["Collected this month", "colMonth"], ["Contact", "contact"], ["Phone", "phone"], ["Email", "email"], ["Follow-up", "followup"]] as string[][]).map(([head, key], index) => <HeadNote key={key} className={`${TH} !bg-red-700 ${index >= 2 && index <= 7 ? "text-right" : "text-left"}`} lines={NOTES[key] || []}>{head}</HeadNote>)}</tr></thead>
            <tbody>{(() => { const least = Number(minAmount) || 0; const amountOf = (row: any) => Math.round(num(row[show])); const list = listed.filter((row: any) => (show === "overdue" ? Math.round(num(row.overdue)) > 0 || Math.round(num(row.overdue7)) > 0 : amountOf(row) > 0) && (!least || amountOf(row) >= least)).sort((a: any, b: any) => amountOf(b) - amountOf(a) || num(b.overdue7) - num(a.overdue7)); return !list.length ? <tr><td colSpan={12} className="px-6 py-10 text-center text-sm font-bold text-black">{show === "overdue" ? "Nothing overdue." : show === "notDue" ? "Nothing pending within terms." : "No dues."}</td></tr> : list.map((row: any, index: number) => (
              <tr key={row.key} className={index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} min-w-[200px] font-bold`}>{row.company}{row.related ? <span className="ml-1 rounded bg-slate-200 px-1 text-[10px] font-bold text-black">Related party</span> : null}</td><td className={TD}>{row.person ? personOf(row) : "-"}</td><td className={NUM}>{row.terms ?? "-"}</td>
                <td className={NUM}>{rupees(row.dues)}</td><td className={NUM}>{rupees(row.notDue)}</td><td className={`${NUM} bg-red-100 font-black`}>{rupees(row.overdue)}</td><td className={NUM}>{rupees(row.overdue7)}</td><td className={`${NUM} bg-sky-50`}>{rupees(row.colMonth)}</td>
                <td className={TD}>{row.contact || "-"}</td><td className={`${TD} whitespace-nowrap`}>{row.phone ? <a className="font-bold text-blue-800 underline" href={`tel:${String(row.phone).split(/[\/,]/)[0].trim()}`}>{row.phone}</a> : "-"}</td><td className={`${TD} max-w-[220px] break-all`}>{row.email ? <a className="text-blue-800 underline" href={`mailto:${String(row.email).split(/[\/,;]/)[0].trim()}`}>{row.email}</a> : "-"}</td><td className={`${TD} min-w-[230px]`}>{(() => { const log = logs.get(row.key); return <>
                  <button type="button" onClick={() => setOpenRow(row)} className="h-7 rounded-md border-2 border-black bg-indigo-700 px-2.5 text-xs font-bold text-white hover:bg-indigo-800">Follow up</button>
                  {log ? <div className="mt-1 text-[11px] leading-snug text-black">
                    <div className="font-bold">Last: {showDate(log.lastDate)}{log.lastAt ? `, ${showTime(log.lastAt)}` : ""} · {log.lastType}</div>
                    {log.lastNotes ? <div className="line-clamp-2" title={log.lastNotes}>{log.lastNotes}</div> : null}
                    {log.promisedAmount ? <div className="font-bold text-emerald-800">Promised {showRupees(log.promisedAmount)} by {showDate(log.promisedDate)}</div> : null}
                    {log.nextDate ? <div className={log.nextDate <= indiaToday() ? "font-bold text-red-700" : ""}>Next: {showDate(log.nextDate)}</div> : null}
                  </div> : <div className="mt-1 text-[11px] text-slate-600">Not followed up yet</div>}
                </>; })()}</td>
              </tr>)); })()}</tbody>
          </table>
        </div> : null}

        {openRow ? <FollowupLog company={openRow.company} rowKey={openRow.key} contact={openRow.contact} onClose={() => setOpenRow(null)} onChanged={() => setLogTick((n) => n + 1)} /> : null}

        {view === "top30" ? <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <HeadNote className="block border-b-2 border-black bg-teal-50 px-2 py-1 text-xs font-black uppercase text-black" lines={NOTES.top}>Top 30 companies: month on month, {data.yearStart.slice(0, 4)}-{Number(data.yearStart.slice(0, 4)) + 1}</HeadNote>
          <table className="w-full min-w-[1300px] border-separate border-spacing-0">
            <thead><tr>
              <th className={`${TH} !bg-teal-700 text-right`}>Share</th><th className={`${TH} !bg-teal-700 text-left`}>Company</th>
              {FY_MONTHS.slice(0, shownMonths).map((name) => <th key={name} className={`${TH} !bg-teal-700 text-right`}>{name}</th>)}<th className={`${TH} !bg-teal-700 text-right`}>Year total</th>
            </tr></thead>
            <tbody>{!top30.length ? <tr><td colSpan={shownMonths + 3} className="px-6 py-6 text-center text-sm font-bold text-black">No sales this year.</td></tr> : top30.map(({ row, total }, index) => (
              <tr key={row.key} className={index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={NUM}>{percent(total, allYear)}</td><td className={`${TD} min-w-[200px] font-bold`}>{row.company}</td>
                {row.months.slice(0, shownMonths).map((value: number, i: number) => <td key={i} className={NUM}>{rupees(value)}</td>)}<td className={`${NUM} font-black`}>{rupees(total)}</td>
              </tr>
            ))}</tbody>
            {top30.length ? <tfoot><tr><td className={FOOT} /><td className={FOOT}>TOP 30 TOTAL</td>{FY_MONTHS.slice(0, shownMonths).map((name, i) => <td key={name} className={`${FOOT} text-right tabular-nums`}>{rupees(top30.reduce((sum, e) => sum + num(e.row.months[i]), 0))}</td>)}<td className={`${FOOT} text-right tabular-nums`}>{rupees(top30.reduce((sum, e) => sum + e.total, 0))}</td></tr></tfoot> : null}
          </table>
        </div> : null}
      </div>}
    </div>
  );
}
