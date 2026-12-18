import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, History, Mail, Phone, RefreshCw, Search } from "lucide-react";
import { FollowupLog, showDate, type LogSummary } from "./FollowupLog";
import { Spinner } from "../components/Spinner";
import { exportsAllowed } from "../lib/exportPolicy";
import { nameKey, num, TARGET_GROUPS, targetApi } from "../lib/companyTargets";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { GROUP_CHOICES, indiaToday, inr, Kpi, personOf, Segmented, short, ui, useSalesReport, type GroupChoice } from "./salesDash";

// All Company Details (owner, 18-Dec-2026). Reference only: the old "ALL COMPANY DETAILS" tab (both groups' company
// details in one list). Terms, dues, target and contacts come from the app; the follow-up fields are kept in
// table companyfollowups (/api/company-followups); the Follow-up Log (companyfollowuplog) opens from the company name. Opening balance = latest as-on date of the Opening Balances page.

type Followup = { key: string; priority?: string | null; frequency?: string | null; autoEmail?: string | null; approval?: string | null; updatedBy?: string; updatedAt?: string };
const PRIORITY = ["High", "Medium", "Low"]; const FREQUENCY = ["Daily", "Weekly", "Fortnightly", "Monthly"]; const APPROVAL = ["Approved", "Pending", "Not needed"];
const priorityTone: Record<string, string> = { High: "bg-rose-100 text-rose-800", Medium: "bg-amber-100 text-amber-900", Low: "bg-emerald-100 text-emerald-800" };

export function CompanyDetails() {
  const [choice, setChoice] = useState<GroupChoice>("BOTH");
  const [reload, setReload] = useState(0);
  const { data, loading, error } = useSalesReport(choice, indiaToday(), reload);
  const [openings, setOpenings] = useState<Map<string, { opening: number; asOn: string }>>(new Map());
  const [followups, setFollowups] = useState<Map<string, Followup>>(new Map());
  const [saving, setSaving] = useState("");
  const [saveError, setSaveError] = useState("");
  const [person, setPerson] = useState("");
  const [priority, setPriority] = useState("");
  const [onlyActive, setOnlyActive] = useState(true);
  const [search, setSearch] = useState("");
  const [logs, setLogs] = useState<Map<string, LogSummary>>(new Map());
  const [logTick, setLogTick] = useState(0);
  const [openRow, setOpenRow] = useState<any>(null);
  const [due, setDue] = useState("");
  const today = indiaToday();

  useEffect(() => {
    const controller = new AbortController();
    const groups = choice === "BOTH" ? TARGET_GROUPS.map(([key]) => key as string) : [choice];
    Promise.all(groups.map((group) => targetApi(`/api/sales-openings?${new URLSearchParams({ group })}`, undefined, controller.signal)))
      .then((list) => {
        const out = new Map<string, { opening: number; asOn: string }>();
        for (const body of list) for (const row of body.rows) {
          const old = out.get(row.key);
          out.set(row.key, { opening: (old?.opening || 0) + num(row.opening), asOn: body.asOn });
        }
        setOpenings(out);
      }).catch(() => undefined);
    targetApi("/api/company-followups", undefined, controller.signal)
      .then((body) => setFollowups(new Map((body.rows as Followup[]).map((row) => [row.key, row])))).catch(() => undefined);
    return () => controller.abort();
  }, [choice, reload]);
  useEffect(() => {
    const controller = new AbortController();
    targetApi("/api/company-followup-log/summary", undefined, controller.signal)
      .then((body) => setLogs(new Map((body.rows as LogSummary[]).map((row) => [row.key, row])))).catch(() => undefined);
    return () => controller.abort();
  }, [reload, logTick]);

  const rows = useMemo(() => (data?.rows || []).map((row: any) => ({ ...row, opening: openings.get(nameKey(row.company).slice(0, 191))?.opening ?? null, follow: followups.get(row.key) || { key: row.key }, log: logs.get(row.key) || null, nextDue: logs.get(row.key)?.nextDate || "" })), [data, openings, followups, logs]);
  const persons = useMemo(() => Array.from(new Set<string>(rows.map(personOf))).sort(), [rows]);
  const listed = rows.filter((row: any) => (!onlyActive || num(row.ytd) || num(row.dues) || num(row.opening) || num(row.target))
    && (!due || (due === "due" ? Boolean(row.nextDue && row.nextDue <= today) : due === "none" ? !row.log : true))
    && (!person || personOf(row) === person) && (!priority || (row.follow.priority || "") === (priority === "None" ? "" : priority))
    && (!search.trim() || [row.company, row.contact, row.phone, row.email, row.ref].some((v) => nameKey(v).includes(nameKey(search)))));
  const { sorted, sort, toggle } = useTableSort(listed, (row: any, key) => (key === "person" ? personOf(row) : key === "lastDate" ? row.log?.lastDate || "" : key === "nextDue" ? row.nextDue || "9999" : ["priority", "frequency", "autoEmail", "approval"].includes(key) ? row.follow[key] : row[key]), [], { key: "dues", direction: "desc" });
  const ready = Boolean(data?.dues?.ready);
  const asOn = Array.from(openings.values())[0]?.asOn || "";

  async function save(row: any, field: keyof Followup, value: string) {
    const next: Followup = { ...row.follow, [field]: value || null };
    setSaving(`${row.key}:${field}`); setSaveError("");
    try {
      const saved = await targetApi("/api/company-followups", { key: row.key, company: row.company, priority: next.priority, frequency: next.frequency, autoEmail: next.autoEmail, approval: next.approval });
      setFollowups((old) => new Map(old).set(row.key, { ...next, ...saved }));
    } catch (e) { setSaveError(`${row.company}: ${(e as Error).message}`); }
    setSaving("");
  }

  function exportExcel() {
    const out = sorted.map((row: any) => ({
      Company: row.company, "Dealing Person": personOf(row), "Reference Person": row.ref || "", "Payment Terms": row.terms ?? "", [`Opening Balance${asOn ? ` (${asOn})` : ""}`]: row.opening ?? "",
      "Total Dues": ready ? Math.round(num(row.dues)) : "", Overdue: ready ? Math.round(num(row.overdue)) : "", "Month Target": Math.round(num(row.target)), "Sales This Year": Math.round(num(row.ytd)),
      "Contact Name": row.contact || "", "Contact No.": row.phone || "", Email: row.email || "", Priority: row.follow.priority || "", "Follow-up Frequency": row.follow.frequency || "", "Auto Email": row.follow.autoEmail || "", "Follow-up Approval": row.follow.approval || "", "Last Follow-up": row.log ? `${showDate(row.log.lastDate)} (${row.log.lastType})` : "", "Next Follow-up": showDate(row.nextDue || null).replace("—", ""),
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(out), "Company Details");
    XLSX.writeFile(book, "All Company Details.xlsx");
  }

  const H = (label: string, key: string, align?: "right") => <th className={`${ui.th} ${align === "right" ? "text-right" : ""}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={align} title="" /></th>;
  const pick = (row: any, field: keyof Followup, options: string[], tone?: Record<string, string>) => (
    <select aria-label={`${String(field)} of ${row.company}`} value={(row.follow[field] as string) || ""} disabled={saving === `${row.key}:${field}`} onChange={(e) => save(row, field, e.target.value)}
      className={`h-8 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-900 hover:border-violet-400 focus:border-violet-600 ${tone?.[row.follow[field] as string] || "bg-white"}`}>
      <option value="">—</option>{options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );

  return (
    <div className={ui.page}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">All Company Details</h2>
          <p className="text-sm font-medium text-slate-700">Every customer with terms, money owed, contacts and follow-up plan</p>
        </div>
        <div className="flex items-center gap-2">
          {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!sorted.length} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-40"><Download size={15} /> Excel</button> : null}
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
      </div>

      <div className={`${ui.card} flex flex-wrap items-end gap-3 p-3`}>
        <div><span className={ui.label}>Firms</span><Segmented value={choice} options={GROUP_CHOICES} onChange={(v) => { setChoice(v); setPerson(""); }} /></div>
        <div className="w-48"><span className={ui.label}>Dealing person</span><select aria-label="Dealing person" value={person} onChange={(e) => setPerson(e.target.value)} className={ui.input}><option value="">Everyone</option>{persons.map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
        <div className="w-36"><span className={ui.label}>Priority</span><select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} className={ui.input}><option value="">All</option>{[...PRIORITY, "None"].map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
        <div className="min-w-[220px] flex-1"><span className={ui.label}>Search</span>
          <div className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company, contact, phone or email" className={`${ui.input} pl-9`} /></div></div>
        <div className="w-44"><span className={ui.label}>Follow-up</span><select aria-label="Follow-up" value={due} onChange={(e) => setDue(e.target.value)} className={ui.input}><option value="">All</option><option value="due">Due today or late</option><option value="none">Never followed up</option></select></div>
        <label className="flex h-10 items-center gap-2 text-sm font-semibold text-slate-900"><input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} className="h-4 w-4 accent-violet-600" /> Only with business</label>
      </div>

      {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
      {saveError ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{saveError}</div> : null}
      {!data ? (loading ? <div className="flex justify-center py-16"><Spinner /></div> : null) : (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Companies" value={listed.length.toLocaleString("en-IN")} sub={`${listed.filter((r: any) => r.phone || r.email).length} with a contact`} />
            <Kpi label="Total dues" tone="sky" value={ready ? short(listed.reduce((t: number, r: any) => t + num(r.dues), 0)) : "—"} sub={ready ? "" : "Waiting for older sales"} />
            <Kpi label="Overdue" tone="rose" value={ready ? short(listed.reduce((t: number, r: any) => t + num(r.overdue), 0)) : "—"} sub={ready ? `${listed.filter((r: any) => Math.round(num(r.overdue)) > 0).length} companies` : ""} />
            <Kpi label="Follow-ups due" tone="amber" value={rows.filter((r: any) => r.nextDue && r.nextDue <= today).length} sub={`${listed.filter((r: any) => r.follow.priority === "High").length} high priority`} />
          </div>

          <div className={`${ui.card} overflow-hidden`}>
            <div data-plain-table className="max-h-[calc(100vh-200px)] overflow-auto">
              <table className="w-full min-w-[1750px] border-separate border-spacing-0">
                <thead><tr>
                  {H("Company", "company")}{H("Person", "person")}{H("Terms", "terms", "right")}{H(`Opening`, "opening", "right")}{H("Total dues", "dues", "right")}{H("Overdue", "overdue", "right")}{H("Target", "target", "right")}
                  {H("Contact", "contact")}{H("Last follow-up", "lastDate")}{H("Next due", "nextDue")}{H("Priority", "priority")}{H("Follow-up", "frequency")}{H("Auto email", "autoEmail")}{H("Approval", "approval")}
                </tr></thead>
                <tbody>{!sorted.length ? <tr><td colSpan={14} className="px-6 py-12 text-center text-sm font-semibold text-slate-700">No companies found.</td></tr> : sorted.map((row: any) => (
                  <tr key={row.key} className="hover:bg-violet-50/40">
                    <td className={`${ui.td} max-w-[280px]`}><button type="button" onClick={() => setOpenRow(row)} title="Open follow-up log" className="inline-flex items-center gap-1.5 text-left font-semibold text-slate-900 hover:text-violet-700"><History size={13} className="shrink-0 text-violet-600" />{row.company}</button><div>{row.related ? <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-800">Related party</span> : null}</div>{row.ref ? <div className="text-xs font-medium text-slate-700">Ref: {row.ref}</div> : null}</td>
                    <td className={ui.td}>{row.person ? personOf(row) : "—"}</td>
                    <td className={ui.num}>{row.terms !== undefined && row.terms !== null ? `${row.terms} d` : "—"}</td>
                    <td className={ui.num}>{row.opening !== null ? inr(row.opening) : "—"}</td>
                    <td className={`${ui.num} font-semibold`}>{ready ? inr(row.dues) : "—"}</td>
                    <td className={`${ui.num} ${Math.round(num(row.overdue)) > 0 ? "font-bold text-rose-700" : ""}`}>{ready ? (Math.round(num(row.overdue)) ? inr(row.overdue) : "—") : "—"}</td>
                    <td className={ui.num}>{num(row.target) ? inr(row.target) : "—"}</td>
                    <td className={`${ui.td} min-w-[200px]`}>
                      {row.contact ? <div className="text-sm font-medium">{row.contact}</div> : null}
                      <div className="flex flex-wrap gap-x-3 text-xs font-medium">
                        {row.phone ? <a href={`tel:${row.phone}`} className="inline-flex items-center gap-1 text-violet-700"><Phone size={11} />{row.phone}</a> : null}
                        {row.email ? <a href={`mailto:${row.email}`} className="inline-flex items-center gap-1 text-violet-700"><Mail size={11} />{row.email}</a> : null}
                        {!row.contact && !row.phone && !row.email ? <span className="text-slate-500">No contact</span> : null}
                      </div>
                    </td>
                    <td className={`${ui.td} whitespace-nowrap`}>{row.log ? <button type="button" onClick={() => setOpenRow(row)} className="text-left hover:text-violet-700"><div className="font-medium">{showDate(row.log.lastDate)}</div><div className="text-xs text-slate-700">{row.log.lastType} · {row.log.entries} in log</div></button> : <button type="button" onClick={() => setOpenRow(row)} className="text-xs font-semibold text-violet-700 hover:underline">+ Add</button>}</td>
                    <td className={`${ui.td} whitespace-nowrap`}>{row.nextDue ? <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${row.nextDue < today ? "bg-rose-100 text-rose-800" : row.nextDue === today ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-800"}`}>{row.nextDue === today ? "Today" : showDate(row.nextDue)}</span> : "—"}</td>
                    <td className={ui.td}>{pick(row, "priority", PRIORITY, priorityTone)}</td>
                    <td className={ui.td}>{pick(row, "frequency", FREQUENCY)}</td>
                    <td className={ui.td}>{pick(row, "autoEmail", ["Yes", "No"])}</td>
                    <td className={ui.td}>{pick(row, "approval", APPROVAL)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          {openRow ? <FollowupLog company={openRow.company} rowKey={openRow.key} contact={openRow.contact} onClose={() => setOpenRow(null)} onChanged={() => setLogTick((n) => n + 1)} /> : null}
          <p className="text-xs font-medium text-slate-700">Terms, contacts and dealing person from Companies Master · Opening balance as on {asOn ? asOn.split("-").reverse().join("-") : "—"} (Opening Balances page) · Target = this month (Targets page) · Priority, follow-up, auto email and approval are saved here as soon as you pick them; auto email is only recorded for now, no mail is sent · Click a company to open its follow-up log; Next due is the next date of its latest entry.</p>
        </div>
      )}
    </div>
  );
}
