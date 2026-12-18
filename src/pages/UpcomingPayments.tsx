import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { nameKey, targetApi } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { FollowupLog, showDate, showRupees, showTime } from "./FollowupLog";
import { Kpi, short, ui } from "./salesDash";

// Upcoming Payments (owner, 18-Dec-2026): payments clients promised during follow-ups (Follow up button of the Dues
// List, or the company's follow-up log). Received = Tally receipts since that follow-up cover the promise; Missed = the
// promised date has passed without it; Replaced = a newer promise of the same company was taken (/api/company-promises).

type Promise = { id: number; key: string; company: string; followDate: string; type: string; contactPerson?: string | null; notes: string; loggedBy?: string; loggedAt?: string; promisedAmount: number; promisedDate: string; received: number; status: string };
const OPEN = ["Missed", "Due today", "Upcoming"];
const FILTERS: [string, string][] = [["open", "Pending"], ["Due today", "Due today"], ["Missed", "Missed"], ["Upcoming", "Upcoming"], ["Received", "Received"], ["all", "All"]];
const tone: Record<string, string> = { Missed: "bg-rose-100 text-rose-800", "Due today": "bg-amber-100 text-amber-900", Upcoming: "bg-sky-100 text-sky-800", Received: "bg-emerald-100 text-emerald-800", Replaced: "bg-slate-100 text-slate-700" };

export function UpcomingPayments() {
  const [rows, setRows] = useState<Promise[] | null>(null);
  const [today, setToday] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [openRow, setOpenRow] = useState<Promise | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    targetApi("/api/company-promises", undefined, controller.signal)
      .then((body) => { setRows(body.rows); setToday(body.today); })
      .catch((e) => { if ((e as Error).name !== "AbortError") setError((e as Error).message); });
    return () => controller.abort();
  }, [reload]);

  const all = rows || [];
  const listed = useMemo(() => all.filter((row) => (filter === "all" ? true : filter === "open" ? OPEN.includes(row.status) : row.status === filter)
    && (!search.trim() || [row.company, row.contactPerson, row.loggedBy].some((v) => nameKey(v).includes(nameKey(search))))), [all, filter, search]);
  const { sorted, sort, toggle } = useTableSort(listed, (row: any, key) => (key === "balance" ? row.promisedAmount - row.received : row[key]), [], { key: "promisedDate", direction: "asc" });
  const sum = (list: Promise[]) => list.reduce((t, r) => t + Math.max(0, r.promisedAmount - r.received), 0);
  const week = today ? new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10) : "";
  const H = (label: string, key: string, align?: "right") => <th className={`${ui.th} ${align === "right" ? "text-right" : ""}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></th>;

  return (
    <div className={ui.page}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Upcoming Payments</h2>
          <p className="text-sm font-medium text-slate-700">Payments clients promised during follow-ups, checked against Tally receipts</p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"><RefreshCw size={15} /></button>
      </div>

      {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
      {rows === null ? (error ? null : <div className="flex justify-center py-16"><Spinner /></div>) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Due today" tone="amber" value={short(sum(all.filter((r) => r.status === "Due today")))} sub={`${all.filter((r) => r.status === "Due today").length} promises`} />
            <Kpi label="Missed" tone="rose" value={short(sum(all.filter((r) => r.status === "Missed")))} sub={`${all.filter((r) => r.status === "Missed").length} promises`} />
            <Kpi label="Next 7 days" tone="sky" value={short(sum(all.filter((r) => r.status === "Upcoming" && r.promisedDate <= week)))} sub={`${all.filter((r) => r.status === "Upcoming" && r.promisedDate <= week).length} promises`} />
            <Kpi label="Received" value={short(all.filter((r) => r.status === "Received").reduce((t, r) => t + r.promisedAmount, 0))} sub={`${all.filter((r) => r.status === "Received").length} promises kept`} />
          </div>

          <div className={`${ui.card} flex flex-wrap items-end gap-3 p-3`}>
            <div><span className={ui.label}>Show</span>
              <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1">{FILTERS.map(([key, label]) => (
                <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${filter === key ? "bg-white text-violet-700 shadow-sm" : "text-slate-700 hover:text-slate-900"}`}>{label}</button>
              ))}</div>
            </div>
            <div className="min-w-[220px] flex-1"><span className={ui.label}>Search</span>
              <div className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company, person promised or taken by" className={`${ui.input} pl-9`} /></div></div>
          </div>

          <div className={`${ui.card} overflow-hidden`}>
            <div data-plain-table className="max-h-[calc(100vh-200px)] overflow-auto">
              <table className="w-full min-w-[1200px] border-separate border-spacing-0">
                <thead><tr>{H("Promised for", "promisedDate")}{H("Company", "company")}{H("Promised", "promisedAmount", "right")}{H("Received since", "received", "right")}{H("Balance", "balance", "right")}{H("Status", "status")}{H("Promised by", "contactPerson")}{H("Taken by", "loggedBy")}<th className={ui.th}>Remarks</th><th className={ui.th} /></tr></thead>
                <tbody>{!sorted.length ? <tr><td colSpan={10} className="px-6 py-12 text-center text-sm font-semibold text-slate-700">No promised payments here. They are added with Payment promised = Yes in a follow-up.</td></tr> : sorted.map((row) => (
                  <tr key={row.id} className="hover:bg-violet-50/40">
                    <td className={`${ui.td} whitespace-nowrap font-semibold`}>{row.promisedDate === today ? "Today" : showDate(row.promisedDate)}</td>
                    <td className={`${ui.td} max-w-[260px] font-semibold`}>{row.company}</td>
                    <td className={`${ui.num} font-semibold`}>{showRupees(row.promisedAmount)}</td>
                    <td className={ui.num}>{row.received ? showRupees(row.received) : "—"}</td>
                    <td className={`${ui.num} font-bold`}>{row.status === "Received" ? "—" : showRupees(Math.max(0, row.promisedAmount - row.received))}</td>
                    <td className={ui.td}><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone[row.status] || ""}`}>{row.status}</span></td>
                    <td className={ui.td}>{row.contactPerson || "—"}</td>
                    <td className={`${ui.td} whitespace-nowrap`}><div>{row.loggedBy || "—"}</div><div className="text-xs text-slate-700">{showDate(row.followDate)}{row.loggedAt ? `, ${showTime(row.loggedAt)}` : ""}</div></td>
                    <td className={`${ui.td} max-w-[300px]`}><div className="line-clamp-2 text-sm" title={row.notes}>{row.notes}</div></td>
                    <td className={ui.td}><button type="button" onClick={() => setOpenRow(row)} className="h-8 whitespace-nowrap rounded-lg bg-violet-600 px-3 text-xs font-bold text-white hover:bg-violet-700">Follow up</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          <p className="text-xs font-medium text-slate-700">Received since = Tally receipts of the company (both groups) from the follow-up date. A newer promise of the same company replaces an older unpaid one.</p>
        </>
      )}
      {openRow ? <FollowupLog company={openRow.company} rowKey={openRow.key} contact={openRow.contactPerson || undefined} onClose={() => setOpenRow(null)} onChanged={() => setReload((n) => n + 1)} /> : null}
    </div>
  );
}
