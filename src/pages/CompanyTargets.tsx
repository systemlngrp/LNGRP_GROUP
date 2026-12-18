import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, History, Lock, RefreshCw, X } from "lucide-react";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { exportsAllowed } from "../lib/exportPolicy";
import { monthLabel, moveMonth, nameKey, num, periodText, rupees, stampText, TARGET_GROUPS, targetApi, targetStyles } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";

// Targets (owner, 17-Dec-2026): one target per company per month. Only the Manual Target is typed.
const personOf = (row: any) => String(row.person || "").trim().toUpperCase() || "NO PERSON";
const percent = (value: number, of: number) => (of > 0 ? `${((value / of) * 100).toFixed(1)}%` : "-");
/** "" = blank; undefined = not a number. */
const typed = (text: string): number | null | undefined => {
  const clean = text.replace(/[₹,\s]/g, "");
  if (!clean) return null;
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Number(clean) : undefined;
};

export function CompanyTargets() {
  const [group, setGroup] = useState<string>(TARGET_GROUPS[0][0]);
  const [month, setMonth] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState("");
  const [reload, setReload] = useState(0);
  const [history, setHistory] = useState<any[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    targetApi(`/api/company-targets?${new URLSearchParams({ group, ...(month ? { month } : {}) })}`, undefined, controller.signal)
      .then((body) => { setData(body); setError(""); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [group, month, reload]);

  const draftCount = Object.keys(drafts).length;
  useEffect(() => {
    if (!draftCount) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draftCount]);

  const leave = (next: () => void) => {
    if (draftCount && !window.confirm(`${draftCount} target(s) are not saved. Leave without saving?`)) return;
    setDrafts({}); setMessage(""); setHistory(null);
    next();
  };

  // The list with the typed, not yet saved, targets in it.
  const rows: any[] = useMemo(() => (data?.rows || []).map((row: any) => {
    const draft = drafts[row.key];
    if (draft === undefined) return { ...row, text: row.manual === null ? "" : num(row.manual).toLocaleString("en-IN"), bad: false, changed: false };
    const value = typed(draft);
    const manual = value === undefined ? row.manual : value;
    return { ...row, text: draft, manual, carriedFrom: "", bad: value === undefined, changed: true, target: manual !== null ? manual : data.settings.whenEmpty === "auto" ? row.automated : 0 };
  }), [data, drafts]);
  const locked = Boolean(data?.locked);
  const setDraft = useCallback((key: string, text: string) => setDrafts((current) => {
    const saved = (data?.rows || []).find((row: any) => row.key === key)?.manual ?? null;
    const value = typed(text);
    const next = { ...current };
    if (value !== undefined && value === saved) delete next[key]; else next[key] = text;
    return next;
  }), [data]);

  const persons = useMemo(() => Array.from(new Set<string>(rows.map(personOf))).sort(), [rows]);
  const listed = rows.filter((row) =>
    (!search.trim() || nameKey(row.company).includes(nameKey(search)) || personOf(row).includes(search.trim().toUpperCase())) &&
    (!person || personOf(row) === person));
  // Rows that are equal in the sorted column: bigger target first, then last month's sales, then the name.
  const ordered = [...listed].sort((a, b) => b.target - a.target || b.lastMonth - a.lastMonth || a.company.localeCompare(b.company));
  const { sorted, sort, toggle } = useTableSort(ordered, (row: any, key) => (key === "person" ? personOf(row) : key === "achieved" ? (row.target > 0 ? row.sales / row.target : -1) : key === "balance" ? row.target - row.sales : row[key]), [], { key: "sales", direction: "desc" });
  const totals = (list: any[]) => list.reduce((sum, row) => ({ lastMonth: sum.lastMonth + num(row.lastMonth), avgSales: sum.avgSales + num(row.avgSales), automated: sum.automated + num(row.automated), target: sum.target + num(row.target), sales: sum.sales + num(row.sales), toYesterday: sum.toYesterday + num(row.salesToYesterday) }), { lastMonth: 0, avgSales: 0, automated: 0, target: 0, sales: 0, toYesterday: 0 });
  const total = totals(listed);
  const days = data?.days || { total: 0, passed: 0, left: 0 };
  const summary = useMemo(() => {
    const line = (name: string, list: any[]) => {
      const sum = totals(list);
      const perDay = days.total ? sum.target / days.total : 0;
      return { name, target: sum.target, sales: sum.sales, perDay, achievedPerDay: days.passed ? sum.toYesterday / days.passed : 0, gap: sum.toYesterday - perDay * days.passed, revised: days.left ? Math.max(0, sum.target - sum.toYesterday) / days.left : 0 };
    };
    const lines = persons.map((name) => line(name, rows.filter((row) => personOf(row) === name))).filter((entry) => entry.target || entry.sales).sort((a, b) => b.target - a.target || b.sales - a.sales);
    return [...lines, line("TOTAL", rows)];
  }, [rows, persons, days.total, days.passed, days.left]);

  const save = async () => {
    if (rows.some((row) => row.bad)) return setError("Some targets are not valid amounts. They are marked in red.");
    setSaving(true);
    try {
      const body = await targetApi("/api/company-targets", { group, month: data.month, rows: Object.entries(drafts).map(([key, text]) => ({ key, manual: typed(text as string) })) });
      setDrafts({}); setHistory(null); setError("");
      setMessage(`${body.saved} target(s) saved for ${monthLabel(data.month)}.`);
      setReload((count) => count + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(sorted.map((row: any) => ({
      Company: row.company, "Dealing Person": personOf(row), "Last Month Sales": num(row.lastMonth), "Avg Sales": num(row.avgSales), "Automated Target": num(row.automated), "Manual Target": row.manual ?? "", Target: num(row.target),
      "Target Type": row.manual !== null ? (row.carriedFrom ? `From ${monthLabel(row.carriedFrom)}` : "Manual") : row.target ? "Auto" : "", "Sales So Far": num(row.sales), "Achieved %": row.target > 0 ? Math.round((row.sales / row.target) * 1000) / 10 : "", Balance: Math.round((row.target - row.sales) * 100) / 100,
    })));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Targets");
    XLSX.writeFile(book, `Targets_${group}_${data.month}.xlsx`);
  };

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const FOOT = "sticky bottom-0 z-20 border-r border-t border-black bg-yellow-100 px-1.5 py-1.5 text-xs font-black text-black";
  const current = data?.month || month;

  // How every column is worked out, shown when the mouse is on its heading (owner, 17-Dec-2026).
  const basis = data ? `Sales are ${data.settings.withGst ? "with" : "before"} GST${data.settings.creditNotes ? ", minus credit notes" : ""}.` : "";
  const averaged = (period: any) => (locked ? "Locked when the month ended." : `Sales of ${periodText(period)}, added up and divided by ${data?.settings.zeroMonths === "skip" ? "the months that had sales" : `${period?.months.length || 0} months (a month without sales counts as zero)`}.`);
  const all = summary[summary.length - 1];
  const R = (value: number) => Math.round(value).toLocaleString("en-IN");
  const inMonth = `${days.total} working days in ${monthLabel(current)} (Sundays left out)`;
  const NOTES: Record<string, string[]> = {
    sPerson: ["Sales Person of the company in Companies Master. NO PERSON = blank there, or the party is not in the master."],
    sTarget: ["Targets of all companies of this person, added up."],
    sSales: [`Sales of ${monthLabel(current)} up to now, all companies of this person.`, basis],
    sAchieved: ["Sales so far ÷ Target × 100", `Total: ${R(all.sales)} ÷ ${R(all.target)} = ${percent(all.sales, all.target)}`],
    sPerDay: ["Target ÷ working days of the month", `${inMonth}.`, `Total: ${R(all.target)} ÷ ${days.total} = ${R(all.perDay)}`],
    sAchievedDay: ["Sales till yesterday ÷ working days done", days.passed ? `Total: ${R(all.achievedPerDay * days.passed)} ÷ ${days.passed} = ${R(all.achievedPerDay)}` : "No working day is over yet."],
    sGap: ["Sales till yesterday − (Target / day × working days done)", "Minus = short, plus = ahead. Today is left out because it is not over.", days.passed ? `Total: ${R(all.achievedPerDay * days.passed)} − (${R(all.perDay)} × ${days.passed}) = ${R(all.gap)}` : "No working day is over yet."],
    sNeeded: ["(Target − Sales till yesterday) ÷ working days left, today included", days.left ? `Total: (${R(all.target)} − ${R(all.achievedPerDay * days.passed)}) ÷ ${days.left} = ${R(all.revised)}` : "The month is over."],
    company: ["Every company of Companies Master, and parties that are only in Tally. The group's own firms are left out."],
    person: ["Sales Person of the company in Companies Master."],
    lastMonth: [`Sales of ${current ? monthLabel(moveMonth(current, -1)) : ""}.`, basis],
    avgSales: [averaged(data?.avgPeriod), basis, "The months can be changed in Target Settings."],
    automated: [averaged(data?.autoPeriod), ...(!locked && num(data?.settings.increase) ? [`Then ${num(data.settings.increase) > 0 ? "+" : ""}${data.settings.increase}%.`] : []), ...(!locked && data?.settings.roundTo ? [`Rounded to ₹${R(data.settings.roundTo)}.`] : []), basis, "The rule can be changed in Target Settings."],
    manual: ["Typed by you.", data?.settings.carry ? "A new month starts with the last month's figure." : "A new month starts blank.", "0 = no target. Blank = the rule of Target Settings decides."],
    target: [`Manual Target if filled, otherwise ${data?.settings.whenEmpty === "auto" ? "the Automated Target (marked Auto)" : "zero"}.`, "\"From Dec\" = carried forward from that month, not changed since."],
    sales: [`Sales of ${monthLabel(current)} up to now.`, basis],
    achieved: ["Sales so far ÷ Target × 100"],
    balance: ["Target − Sales so far", "Done = the target is reached."],
  };
  const H = (label: string, key: string, align?: "right") => <HeadNote className={TH} lines={NOTES[key]}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></HeadNote>;

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Targets">
        {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!data || !sorted.length} className={`${pill(false)} inline-flex items-center gap-1.5`}><Download size={14} /> Excel</button> : null}
      </MasterHeader>

      <div className="rounded border border-black bg-white p-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-black pb-2">
          {TARGET_GROUPS.map(([key, label, note]) => <button key={key} type="button" title={note} onClick={() => key !== group && leave(() => setGroup(key))} className={pill(group === key)}>{label}</button>)}
          <span className="mx-1 hidden h-6 border-l-2 border-black sm:block" />
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Previous month" disabled={!data || current <= data.firstMonth} onClick={() => leave(() => setMonth(moveMonth(current, -1)))} className={pill(false)}><ChevronLeft size={14} /></button>
            <span className="min-w-[84px] text-center text-sm font-black text-black">{monthLabel(current) || "…"}</span>
            <button type="button" aria-label="Next month" disabled={!data || current >= data.maxMonth} onClick={() => leave(() => setMonth(moveMonth(current, 1)))} className={pill(false)}><ChevronRight size={14} /></button>
          </div>
          {locked ? <span className="inline-flex h-8 items-center gap-1 rounded-md border-2 border-black bg-slate-100 px-2 text-xs font-bold text-black"><Lock size={13} /> Month over, targets locked</span> : null}
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" disabled={!data} onClick={() => { if (history) return setHistory(null); targetApi(`/api/company-targets/log?${new URLSearchParams({ group, month: current })}`).then((body) => setHistory(body.rows)).catch((e) => setError((e as Error).message)); }} aria-expanded={Boolean(history)} className={`${pill(Boolean(history))} inline-flex items-center gap-1.5`}><History size={14} /> Changes</button>
            <button type="button" onClick={() => setReload((count) => count + 1)} title="Refresh" aria-label="Refresh" className="flex h-8 w-8 items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div><span className={LABEL}>Search</span><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company or person" className={INPUT} /></div>
          <div><span className={LABEL}>Dealing person</span><select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={INPUT}><option value="">All</option>{persons.map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
        </div>
        {data ? <div className="mt-2 text-xs font-bold text-black">Avg Sales: {locked ? "as locked" : periodText(data.avgPeriod)}. Automated Target: {locked ? "as locked" : periodText(data.autoPeriod)}{!locked && num(data.settings.increase) ? `, ${num(data.settings.increase) > 0 ? "+" : ""}${data.settings.increase}%` : ""}. Sales are {data.settings.withGst ? "with" : "before"} GST{data.settings.creditNotes ? ", minus credit notes" : ""}. <Link to="/sales-analysis/target-settings" className="text-blue-800 underline">Change settings</Link></div> : null}
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {message ? <div className="flex items-center justify-between gap-2 rounded border-2 border-green-700 bg-green-50 p-2.5 text-sm font-bold text-black"><span>{message}</span><button type="button" aria-label="Close message" onClick={() => setMessage("")}><X size={15} /></button></div> : null}
      {history ? (
        <div data-plain-table className="max-h-64 overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[620px] border-separate border-spacing-0"><thead><tr>{["When", "By", "Company", "Old target", "New target"].map((head) => <th key={head} className={`${TH} sticky top-0`}>{head}</th>)}</tr></thead>
            <tbody>{history.length ? history.map((row) => <tr key={row.id}><td className={TD}>{stampText(row.at)}</td><td className={TD}>{row.byUser}</td><td className={`${TD} font-bold`}>{row.companyName}</td><td className={NUM}>{row.oldValue === null ? "blank" : num(row.oldValue).toLocaleString("en-IN")}</td><td className={`${NUM} font-bold`}>{row.newValue === null ? "blank" : num(row.newValue).toLocaleString("en-IN")}</td></tr>) : <tr><td colSpan={5} className={`${TD} py-4 text-center font-bold`}>No changes in {monthLabel(current)}.</td></tr>}</tbody></table>
        </div>
      ) : null}

      {!data ? (loading ? <div className="flex justify-center py-10"><Spinner /></div> : null) : <>
        <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[820px] border-separate border-spacing-0">
            <thead><tr>{[["Dealing person", "sPerson"], ["Target", "sTarget"], ["Sales so far", "sSales"], ["Achieved", "sAchieved"], ["Target / day", "sPerDay"], ["Achieved / day", "sAchievedDay"], ["Ahead / short till yesterday", "sGap"], ["Needed / day from today", "sNeeded"]].map(([head, key], index) => <HeadNote key={key} className={`${TH} !bg-indigo-700 ${index ? "text-right" : "text-left"}`} lines={NOTES[key]}>{head}</HeadNote>)}</tr></thead>
            <tbody>{summary.map((line) => {
              const last = line.name === "TOTAL";
              return <tr key={line.name} className={last ? "bg-yellow-100 font-black" : ""}>
                <td className={`${TD} font-black`}>{line.name}</td><td className={NUM}>{rupees(line.target)}</td><td className={NUM}>{rupees(line.sales)}</td><td className={`${NUM} font-bold`}>{percent(line.sales, line.target)}</td><td className={NUM}>{rupees(line.perDay)}</td><td className={NUM}>{rupees(line.achievedPerDay)}</td>
                <td className={`${NUM} font-bold ${line.gap < 0 ? "bg-red-100" : line.gap > 0 ? "bg-green-100" : ""}`}>{rupees(Math.abs(line.gap))}{Math.round(line.gap) ? (line.gap < 0 ? " short" : " ahead") : ""}</td><td className={NUM}>{days.left ? rupees(line.revised) : "-"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div data-plain-table className={`max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[980px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30 bg-green-700"><tr>
              {H("Company", "company")}{H("Person", "person")}{H("Last month", "lastMonth", "right")}{H("Avg Sales", "avgSales", "right")}{H("Automated", "automated", "right")}{H("Manual target", "manual", "right")}{H("Target", "target", "right")}{H("Sales so far", "sales", "right")}{H("Achieved", "achieved", "right")}{H("Balance", "balance", "right")}
            </tr></thead>
            <tbody>{!sorted.length ? <tr><td colSpan={10} className="px-6 py-10 text-center text-sm font-bold text-black">No companies found.</td></tr> : sorted.map((row: any, index: number) => (
              <tr key={row.key} className={row.changed ? "bg-yellow-50" : index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} min-w-[160px] max-w-[190px] font-bold`}>{row.company}{!row.inMaster ? <div className="text-[10px] font-bold text-red-700">Not in Companies Master</div> : null}</td>
                <td className={TD}>{row.person ? personOf(row) : "-"}</td>
                <td className={NUM}>{rupees(row.lastMonth)}</td><td className={NUM}>{rupees(row.avgSales)}</td><td className={NUM}>{rupees(row.automated)}</td>
                <td className={`${TD} text-right`}>{locked ? <span className="tabular-nums">{row.manual === null ? "-" : num(row.manual).toLocaleString("en-IN")}</span> : <input type="text" inputMode="decimal" aria-label={`Manual target of ${row.company}`} title={row.updatedAt ? `${row.updatedBy}, ${stampText(row.updatedAt)}` : "Not set"} value={row.text} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(row.key, e.target.value)} className={`h-7 w-24 rounded border-2 bg-white px-1.5 text-right !text-xs font-bold tabular-nums text-black ${row.bad ? "border-red-700 !bg-red-100" : row.changed ? "border-indigo-700" : "border-black"}`} />}</td>
                <td className={`${NUM} font-black`}>{row.manual === null && row.target > 0 ? <span className="mr-1 rounded border border-black bg-sky-100 px-1 text-[10px] font-black">Auto</span> : null}{row.carriedFrom && row.target > 0 ? <span title="Carried forward, not changed this month" className="mr-1 rounded border border-black bg-yellow-100 px-1 text-[10px] font-black">From {monthLabel(row.carriedFrom).slice(0, 3)}</span> : null}{rupees(row.target)}</td>
                <td className={`${NUM} font-bold`}>{rupees(row.sales)}</td><td className={NUM}>{percent(row.sales, row.target)}</td>
                <td className={NUM}>{row.target > 0 ? (row.target > row.sales ? rupees(row.target - row.sales) : "Done") : "-"}</td>
              </tr>
            ))}</tbody>
            {sorted.length ? <tfoot><tr><td className={FOOT}>TOTAL ({listed.length})</td><td className={FOOT} />{[rupees(total.lastMonth), rupees(total.avgSales), rupees(total.automated), "", rupees(total.target), rupees(total.sales), percent(total.sales, total.target), total.target > total.sales ? rupees(total.target - total.sales) : total.target ? "Done" : "-"].map((value, index) => <td key={index} className={`${FOOT} whitespace-nowrap text-right tabular-nums`}>{value}</td>)}</tr></tfoot> : null}
          </table>
        </div>
      </>}

      {draftCount ? (
        <div className="sticky bottom-2 z-40 flex flex-wrap items-center justify-between gap-2 rounded border-2 border-black bg-yellow-100 p-2.5 shadow-lg">
          <span className="text-sm font-black text-black">{draftCount} target(s) not saved for {monthLabel(current)}</span>
          <div className="flex gap-1.5"><button type="button" disabled={saving} onClick={() => { setDrafts({}); setMessage(""); }} className={pill(false)}>Undo all</button><button type="button" disabled={saving} onClick={() => void save()} className={pill(true)}>{saving ? "Saving…" : "Save"}</button></div>
        </div>
      ) : null}
    </div>
  );
}

/** Table heading with a note on how the column is worked out: on mouse over, keyboard focus or tap. */
export function HeadNote({ lines, className, children }: { lines: string[]; className: string; children: ReactNode }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const hide = () => setAt(null);
  useEffect(() => {
    if (!at) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [at]);
  const show = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    setAt({ left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), top: box.bottom + 4 });
  };
  return (
    <th className={`${className} cursor-help`} onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={hide} onFocus={(e) => show(e.currentTarget)} onBlur={hide}>
      {children}
      {at ? createPortal(<div role="tooltip" style={{ left: at.left, top: at.top, width: Math.min(320, window.innerWidth - 16) }} className="pointer-events-none fixed z-[950] space-y-1 rounded border-2 border-black bg-white p-2.5 text-left text-xs font-medium normal-case text-black shadow-lg">{lines.filter(Boolean).map((line, index) => <div key={index} className={index === 0 ? "font-black" : ""}>{line}</div>)}</div>, document.body) : null}
    </th>
  );
}
