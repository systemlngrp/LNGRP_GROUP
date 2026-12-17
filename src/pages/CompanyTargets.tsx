import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, History, Lock, RefreshCw, Upload, X } from "lucide-react";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { exportsAllowed } from "../lib/exportPolicy";
import { monthLabel, moveMonth, nameKey, num, periodText, rupees, stampText, TARGET_GROUPS, targetApi, targetStyles } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";

// Targets (owner, 17-Dec-2026): one target per company per month. Only the Manual Target is typed.
const SHOW = [["", "With sales or target"], ["all", "All companies"], ["target", "With target"], ["auto", "Auto target (not set by anyone)"], ["nosales", "Target, but no recent sales"], ["notarget", "Regular sales, but no target"]] as const;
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
  const [show, setShow] = useState("");
  const [reload, setReload] = useState(0);
  const [notFound, setNotFound] = useState<string[]>([]);
  const [history, setHistory] = useState<any[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
    setDrafts({}); setNotFound([]); setMessage(""); setHistory(null);
    next();
  };

  // The list with the typed, not yet saved, targets in it.
  const rows: any[] = useMemo(() => (data?.rows || []).map((row: any) => {
    const draft = drafts[row.key];
    if (draft === undefined) return { ...row, text: row.manual === null ? "" : num(row.manual).toLocaleString("en-IN"), bad: false, changed: false };
    const value = typed(draft);
    const manual = value === undefined ? row.manual : value;
    return { ...row, text: draft, manual, bad: value === undefined, changed: true, target: manual !== null ? manual : data.settings.whenEmpty === "auto" ? row.automated : 0 };
  }), [data, drafts]);
  const locked = Boolean(data?.locked);
  const setDraft = useCallback((key: string, text: string) => setDrafts((current) => {
    const saved = (data?.rows || []).find((row: any) => row.key === key)?.manual ?? null;
    const value = typed(text);
    const next = { ...current };
    if (value !== undefined && value === saved) delete next[key]; else next[key] = text;
    return next;
  }), [data]);

  const idle = (row: any) => !row.target && !row.sales && !row.lastMonth && !row.avgSales && !row.automated && row.manual === null && !row.changed;
  const persons = useMemo(() => Array.from(new Set<string>(rows.filter((row) => !idle(row)).map(personOf))).sort(), [rows]);
  const listed = rows.filter((row) =>
    (!search.trim() || nameKey(row.company).includes(nameKey(search)) || personOf(row).includes(search.trim().toUpperCase())) &&
    (!person || personOf(row) === person) &&
    (show === "all" || (show === "" ? !idle(row) || Boolean(search.trim()) : show === "target" ? row.target > 0 : show === "auto" ? row.manual === null && row.target > 0 : show === "nosales" ? row.noRecentSales && row.target > 0 : row.noTarget && !row.target)));
  const { sorted, sort, toggle } = useTableSort(listed, (row: any, key) => (key === "person" ? personOf(row) : key === "achieved" ? (row.target > 0 ? row.sales / row.target : -1) : key === "balance" ? row.target - row.sales : row[key]), [], { key: "sales", direction: "desc" });
  const totals = (list: any[]) => list.reduce((sum, row) => ({ lastMonth: sum.lastMonth + num(row.lastMonth), avgSales: sum.avgSales + num(row.avgSales), automated: sum.automated + num(row.automated), target: sum.target + num(row.target), sales: sum.sales + num(row.sales), toYesterday: sum.toYesterday + num(row.salesToYesterday) }), { lastMonth: 0, avgSales: 0, automated: 0, target: 0, sales: 0, toYesterday: 0 });
  const total = totals(listed);
  const days = data?.days || { total: 0, passed: 0, left: 0 };
  const noSales = rows.filter((row) => row.noRecentSales && row.target > 0).length;
  const noTarget = rows.filter((row) => row.noTarget && !row.target).length;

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
      setDrafts({}); setNotFound([]); setHistory(null); setError("");
      setMessage(`${body.saved} target(s) saved for ${monthLabel(data.month)}.`);
      setReload((count) => count + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const copyLast = () => {
    const list = rows.filter((row) => row.manual === null && !row.bad && row.previousManual !== null);
    setDrafts((current) => ({ ...current, ...Object.fromEntries(list.map((row) => [row.key, String(row.previousManual)])) }));
    setMessage(list.length ? `${list.length} target(s) copied from ${monthLabel(moveMonth(data.month, -1))}. Check them and press Save.` : `Nothing to copy: ${monthLabel(moveMonth(data.month, -1))} has no manual targets, or they are already filled here.`);
  };

  // Excel with a Company (or Company Name) and a Target column; fills the list, saves nothing.
  const importFile = async (file: File) => {
    try {
      const book = XLSX.read(await file.arrayBuffer());
      const sheet = book.Sheets[book.SheetNames.find((name) => /^target/i.test(name.trim())) || book.SheetNames[0]];
      const grid = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, raw: true, defval: "" });
      const head = (cell: unknown) => String(cell).trim().toUpperCase();
      const at = grid.findIndex((line) => line.some((cell) => ["COMPANY", "COMPANY NAME"].includes(head(cell))) && line.some((cell) => ["TARGET", "MANUAL TARGET"].includes(head(cell))));
      if (at < 0) throw new Error("The file needs a Company column and a Target column.");
      const heads = grid[at].map(head);
      const nameAt = heads.findIndex((cell) => cell === "COMPANY" || cell === "COMPANY NAME");
      const targetAt = heads.includes("TARGET") ? heads.indexOf("TARGET") : heads.indexOf("MANUAL TARGET");
      const byName = new Map(rows.map((row) => [nameKey(row.company), row]));
      const next: Record<string, string> = {};
      const missing: string[] = [];
      let read = 0;
      for (const line of grid.slice(at + 1)) {
        const name = String(line[nameAt] ?? "").trim();
        const text = String(line[targetAt] ?? "").trim();
        if (!name || !text || name.toUpperCase() === "TOTAL") continue;
        const value = typed(text);
        if (value === undefined || value === null) { missing.push(`${name}: "${text}" is not an amount`); continue; }
        const row = byName.get(nameKey(name));
        if (!row) { if (value > 0) missing.push(`${name}: ${value.toLocaleString("en-IN")}`); continue; }
        read += 1;
        const saved = data.rows.find((entry: any) => entry.key === row.key)?.manual ?? null;
        if (saved !== value) next[row.key] = String(value);
      }
      setDrafts((current) => ({ ...current, ...next }));
      setNotFound(missing);
      setError("");
      setMessage(`${read} companies read, ${Object.keys(next).length} changed. Nothing is saved until you press Save.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(sorted.map((row: any) => ({
      Company: row.company, "Dealing Person": personOf(row), "Last Month Sales": num(row.lastMonth), "Avg Sales": num(row.avgSales), "Automated Target": num(row.automated), "Manual Target": row.manual ?? "", Target: num(row.target),
      "Target Type": row.manual !== null ? "Manual" : row.target ? "Auto" : "", "Sales So Far": num(row.sales), "Achieved %": row.target > 0 ? Math.round((row.sales / row.target) * 1000) / 10 : "", Balance: Math.round((row.target - row.sales) * 100) / 100,
    })));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Targets");
    XLSX.writeFile(book, `Targets_${group}_${data.month}.xlsx`);
  };

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const FOOT = "sticky bottom-0 z-20 border-r border-t border-black bg-yellow-100 px-1.5 py-1.5 text-xs font-black text-black";
  const H = (label: string, key: string, align?: "right", cls = "", title = "") => <th title={title} className={`${TH} ${cls}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} /></th>;
  const current = data?.month || month;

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
          {locked ? <span className="inline-flex h-8 items-center gap-1 rounded-md border-2 border-black bg-slate-100 px-2 text-xs font-bold text-black"><Lock size={13} /> Month over, targets locked</span> : <>
            <button type="button" onClick={copyLast} disabled={!data} className={pill(false)}>Copy last month</button>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={!data} className={`${pill(false)} inline-flex items-center gap-1.5`}><Upload size={14} /> Fill from Excel</button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" aria-label="Targets Excel file" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importFile(file); }} />
          </>}
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" disabled={!data} onClick={() => { if (history) return setHistory(null); targetApi(`/api/company-targets/log?${new URLSearchParams({ group, month: current })}`).then((body) => setHistory(body.rows)).catch((e) => setError((e as Error).message)); }} aria-expanded={Boolean(history)} className={`${pill(Boolean(history))} inline-flex items-center gap-1.5`}><History size={14} /> Changes</button>
            <button type="button" onClick={() => setReload((count) => count + 1)} title="Refresh" aria-label="Refresh" className="flex h-8 w-8 items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div><span className={LABEL}>Search</span><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company or person" className={INPUT} /></div>
          <div><span className={LABEL}>Dealing person</span><select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={INPUT}><option value="">All</option>{persons.map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
          <div><span className={LABEL}>Show</span><select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className={INPUT}>{SHOW.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        </div>
        {data ? <div className="mt-2 text-xs font-bold text-black">Avg Sales: {locked ? "as locked" : periodText(data.avgPeriod)}. Automated Target: {locked ? "as locked" : periodText(data.autoPeriod)}{!locked && num(data.settings.increase) ? `, ${num(data.settings.increase) > 0 ? "+" : ""}${data.settings.increase}%` : ""}. Sales are {data.settings.withGst ? "with" : "before"} GST{data.settings.creditNotes ? ", minus credit notes" : ""}. <Link to="/sales-analysis/target-settings" className="text-blue-800 underline">Change settings</Link></div> : null}
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {message ? <div className="flex items-center justify-between gap-2 rounded border-2 border-green-700 bg-green-50 p-2.5 text-sm font-bold text-black"><span>{message}</span><button type="button" aria-label="Close message" onClick={() => setMessage("")}><X size={15} /></button></div> : null}
      {notFound.length ? <div className="rounded border-2 border-black bg-yellow-50 p-2.5 text-xs text-black"><div className="mb-1 flex items-center justify-between font-black"><span>{notFound.length} line(s) of the file were not used (company not found in this group's list, or not an amount)</span><button type="button" aria-label="Close list" onClick={() => setNotFound([])}><X size={15} /></button></div>{notFound.map((line) => <div key={line}>{line}</div>)}</div> : null}
      {history ? (
        <div data-plain-table className="max-h-64 overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[620px] border-separate border-spacing-0"><thead><tr>{["When", "By", "Company", "Old target", "New target"].map((head) => <th key={head} className={`${TH} sticky top-0`}>{head}</th>)}</tr></thead>
            <tbody>{history.length ? history.map((row) => <tr key={row.id}><td className={TD}>{stampText(row.at)}</td><td className={TD}>{row.byUser}</td><td className={`${TD} font-bold`}>{row.companyName}</td><td className={NUM}>{row.oldValue === null ? "blank" : num(row.oldValue).toLocaleString("en-IN")}</td><td className={`${NUM} font-bold`}>{row.newValue === null ? "blank" : num(row.newValue).toLocaleString("en-IN")}</td></tr>) : <tr><td colSpan={5} className={`${TD} py-4 text-center font-bold`}>No changes in {monthLabel(current)}.</td></tr>}</tbody></table>
        </div>
      ) : null}

      {!data ? (loading ? <div className="flex justify-center py-10"><Spinner /></div> : null) : <>
        <div data-plain-table className="overflow-x-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[820px] border-separate border-spacing-0">
            <thead><tr>{["Dealing person", "Target", "Sales so far", "Achieved", "Target / day", "Achieved / day", "Ahead / short till yesterday", "Needed / day from today"].map((head, index) => <th key={head} className={`${TH} !bg-indigo-700 ${index ? "text-right" : "text-left"}`}>{head}</th>)}</tr></thead>
            <tbody>{summary.map((line) => {
              const last = line.name === "TOTAL";
              return <tr key={line.name} className={last ? "bg-yellow-100 font-black" : ""}>
                <td className={`${TD} font-black`}>{line.name}</td><td className={NUM}>{rupees(line.target)}</td><td className={NUM}>{rupees(line.sales)}</td><td className={`${NUM} font-bold`}>{percent(line.sales, line.target)}</td><td className={NUM}>{rupees(line.perDay)}</td><td className={NUM}>{rupees(line.achievedPerDay)}</td>
                <td className={`${NUM} font-bold ${line.gap < 0 ? "bg-red-100" : line.gap > 0 ? "bg-green-100" : ""}`}>{rupees(Math.abs(line.gap))}{Math.round(line.gap) ? (line.gap < 0 ? " short" : " ahead") : ""}</td><td className={NUM}>{days.left ? rupees(line.revised) : "-"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-black">
          <span>Working days (Sundays left out): {days.total}, done {days.passed}, left {days.left} including today.</span>
          {noSales ? <button type="button" onClick={() => { setShow("nosales"); setPerson(""); setSearch(""); }} className="rounded-full border-2 border-red-700 bg-red-50 px-2.5 py-0.5 font-black text-black hover:bg-red-100">{noSales} with a target but no recent sales</button> : null}
          {noTarget ? <button type="button" onClick={() => { setShow("notarget"); setPerson(""); setSearch(""); }} className="rounded-full border-2 border-black bg-yellow-100 px-2.5 py-0.5 font-black text-black hover:bg-yellow-200">{noTarget} with regular sales but no target</button> : null}
        </div>

        <div data-plain-table className={`max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[980px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30 bg-green-700"><tr>
              {H("Company", "company")}{H("Person", "person")}{H("Last month", "lastMonth", "right")}{H("Avg Sales", "avgSales", "right", "", periodText(data.avgPeriod))}{H("Automated", "automated", "right", "", periodText(data.autoPeriod))}{H("Manual target", "manual", "right")}{H("Target", "target", "right")}{H("Sales so far", "sales", "right")}{H("Achieved", "achieved", "right")}{H("Balance", "balance", "right")}
            </tr></thead>
            <tbody>{!sorted.length ? <tr><td colSpan={10} className="px-6 py-10 text-center text-sm font-bold text-black">No companies found.</td></tr> : sorted.map((row: any, index: number) => (
              <tr key={row.key} className={row.changed ? "bg-yellow-50" : index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} min-w-[160px] max-w-[190px] font-bold`}>{row.company}{!row.inMaster ? <div className="text-[10px] font-bold text-red-700">Not in Companies Master</div> : null}</td>
                <td className={TD}>{row.person ? personOf(row) : "-"}</td>
                <td className={NUM}>{rupees(row.lastMonth)}</td><td className={NUM}>{rupees(row.avgSales)}</td><td className={NUM}>{rupees(row.automated)}</td>
                <td className={`${TD} text-right`}>{locked ? <span className="tabular-nums">{row.manual === null ? "-" : num(row.manual).toLocaleString("en-IN")}</span> : <input type="text" inputMode="decimal" aria-label={`Manual target of ${row.company}`} title={row.updatedAt ? `${row.updatedBy}, ${stampText(row.updatedAt)}` : "Not set"} value={row.text} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(row.key, e.target.value)} className={`h-7 w-24 rounded border-2 bg-white px-1.5 text-right !text-xs font-bold tabular-nums text-black ${row.bad ? "border-red-700 !bg-red-100" : row.changed ? "border-indigo-700" : "border-black"}`} />}</td>
                <td className={`${NUM} font-black`}>{row.manual === null && row.target > 0 ? <span className="mr-1 rounded border border-black bg-sky-100 px-1 text-[10px] font-black">Auto</span> : null}{rupees(row.target)}</td>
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
          <div className="flex gap-1.5"><button type="button" disabled={saving} onClick={() => { setDrafts({}); setNotFound([]); setMessage(""); }} className={pill(false)}>Undo all</button><button type="button" disabled={saving} onClick={() => void save()} className={pill(true)}>{saving ? "Saving…" : "Save"}</button></div>
        </div>
      ) : null}
    </div>
  );
}
