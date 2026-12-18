import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Save } from "lucide-react";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { nameKey, num, rupees, stampText, TARGET_GROUPS, targetApi, targetStyles } from "../lib/companyTargets";

// Opening Balances (owner, 18-Dec-2026): per group and "as on" date, because a company buying from both groups has a
// separate balance in each set of books. Dues in the Sales Report start from the latest date on or before the report date.
// Server: /api/sales-openings (server/companyTargets.ts, server/salesOpenings.ts).
const dmy = (date: string) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
type Row = { key: string; company: string; opening: string; overdue: string; terms: string; updatedBy?: string; updatedAt?: string; isNew?: boolean };

export function OpeningBalances() {
  const [group, setGroup] = useState<string>(TARGET_GROUPS[0][0]);
  const [asOn, setAsOn] = useState("");
  const [data, setData] = useState<any>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [newDate, setNewDate] = useState("");
  const [newName, setNewName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const draft = useRef(""); // a new date not saved yet: nothing to load

  useEffect(() => {
    if (asOn && asOn === draft.current) return;
    draft.current = "";
    const controller = new AbortController();
    setLoading(true);
    targetApi(`/api/sales-openings?${new URLSearchParams({ group, asOn })}`, undefined, controller.signal)
      .then((body) => {
        setData(body); setError(""); setLoading(false); setChanged(new Set());
        if (!asOn && body.asOn) setAsOn(body.asOn);
        setRows((body.rows || []).map((row: any) => ({ key: row.key, company: row.company, opening: String(num(row.opening)), overdue: String(num(row.overdue)), terms: row.terms === null ? "" : String(row.terms), updatedBy: row.updatedBy, updatedAt: row.updatedAt })));
      })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [group, asOn, reload]);

  const dates: any[] = data?.dates || [];
  const edit = (key: string, field: "opening" | "overdue" | "terms", value: string) => {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
    setChanged((set) => new Set(set).add(key));
    setMessage("");
  };
  const listed = useMemo(() => rows.filter((row) => !search.trim() || nameKey(row.company).includes(nameKey(search))), [rows, search]);
  const total = (field: "opening" | "overdue") => listed.reduce((sum, row) => sum + num(row[field]), 0);

  const save = async () => {
    const list = rows.filter((row) => changed.has(row.key));
    if (!list.length || !asOn) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const result = await targetApi("/api/sales-openings", { group, asOn, rows: list.map((row) => ({ company: row.company, opening: row.opening, overdue: row.overdue, terms: row.terms })) });
      draft.current = "";
      setMessage(`Saved ${result.companies} ${result.companies === 1 ? "company" : "companies"}.`);
      setReload((count) => count + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  // A new date starts with every company of the latest date, at 0, so only the new figures need typing.
  const startDate = () => {
    if (!newDate) return;
    if (dates.some((d) => d.asOn === newDate)) { setAsOn(newDate); setNewDate(""); return; }
    const base = rows.length ? rows : [];
    setData({ ...data, asOn: newDate, dates: [...dates, { asOn: newDate, companies: 0, opening: 0 }].sort((a, b) => a.asOn.localeCompare(b.asOn)) });
    setRows(base.map((row) => ({ key: row.key, company: row.company, opening: "0", overdue: "0", terms: row.terms, isNew: true })));
    setChanged(new Set(base.map((row) => row.key)));
    draft.current = newDate;
    setAsOn(newDate); setNewDate("");
    setMessage("New date: type the balances, then Save. Nothing is saved yet.");
  };
  const addCompany = () => {
    const name = newName.trim();
    if (!name) return;
    const key = nameKey(name);
    if (rows.some((row) => row.key === key)) { setSearch(name); setNewName(""); return; }
    setRows((list) => [{ key, company: name, opening: "0", overdue: "0", terms: "", isNew: true }, ...list]);
    setChanged((set) => new Set(set).add(key));
    setNewName("");
  };

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const CELL = "h-7 w-full rounded border border-black px-1 text-right text-xs tabular-nums";

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Opening Balances">
        <button type="button" onClick={save} disabled={!changed.size || saving || !asOn} className={`${pill(true)} inline-flex items-center gap-1.5`}><Save size={14} /> {saving ? "Saving…" : `Save${changed.size ? ` (${changed.size})` : ""}`}</button>
      </MasterHeader>

      <div className="rounded border border-black bg-white p-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-black pb-2">
          {TARGET_GROUPS.map(([key, label, note]) => <button key={key} type="button" title={note} onClick={() => { if (key !== group && (!changed.size || window.confirm("Leave without saving?"))) { setData(null); setRows([]); setAsOn(""); setGroup(key); } }} className={pill(group === key)}>{label}</button>)}
          <span className="text-xs font-bold text-black">Each group keeps its own balances. Dues in the Sales Report start from the latest date on or before the report date.</span>
        </div>
        <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[200px_1fr_220px_auto_260px_auto]">
          <div><span className={LABEL}>As on</span><select aria-label="As on" value={asOn} onChange={(e) => { if (!changed.size || window.confirm("Leave without saving?")) setAsOn(e.target.value); }} className={INPUT}>
            {!dates.length ? <option value="">No date yet</option> : null}
            {dates.map((d) => <option key={d.asOn} value={d.asOn}>{dmy(d.asOn)} ({d.companies})</option>)}
          </select></div>
          <div><span className={LABEL}>Search</span><input type="text" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Company" className={INPUT} /></div>
          <div><span className={LABEL}>Add a new as-on date</span><input type="date" aria-label="New as-on date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className={INPUT} /></div>
          <button type="button" onClick={startDate} disabled={!newDate} className={`${pill(false)} inline-flex h-[38px] items-center gap-1`}><Plus size={14} /> Date</button>
          <div><span className={LABEL}>Add a company</span><input type="text" aria-label="New company" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Company name" className={INPUT} /></div>
          <button type="button" onClick={addCompany} disabled={!newName.trim() || !asOn} className={`${pill(false)} inline-flex h-[38px] items-center gap-1`}><Plus size={14} /> Company</button>
        </div>
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {message ? <div className="rounded border-2 border-green-700 bg-green-50 p-2 text-sm font-bold text-green-900">{message}</div> : null}

      {loading && !data ? <div className="flex justify-center py-10"><Spinner /></div> : (
        <div data-plain-table className="max-h-[calc(100vh-150px)] overflow-auto rounded border-2 border-black bg-white">
          <table className="w-full min-w-[760px] border-separate border-spacing-0">
            <thead className="sticky top-0 z-30 bg-green-700"><tr>
              <th className={`${TH} text-left`} title="Name as in the books of this group">Company</th>
              <th className={`${TH} text-right`} title="Balance due from the company on the as-on date (minus = advance)">Opening balance</th>
              <th className={`${TH} text-right`} title="Part of the opening balance already overdue on the as-on date">Overdue on that date</th>
              <th className={`${TH} text-right`} title="Days of credit. Blank = Payment Terms of Companies Master">Payment terms (days)</th>
              <th className={`${TH} text-left`}>Last change</th>
            </tr></thead>
            <tbody>{!listed.length ? <tr><td colSpan={5} className="px-6 py-10 text-center text-sm font-bold text-black">{asOn ? "No companies found." : "No opening balances yet. Add an as-on date to start."}</td></tr> : listed.map((row, index) => (
              <tr key={row.key} className={changed.has(row.key) ? "bg-yellow-50" : index % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} font-bold`}>{row.company}</td>
                <td className={`${TD} w-40`}><input aria-label={`${row.company} opening balance`} inputMode="decimal" value={row.opening} onChange={(e) => edit(row.key, "opening", e.target.value)} className={CELL} /></td>
                <td className={`${TD} w-40`}><input aria-label={`${row.company} overdue`} inputMode="decimal" value={row.overdue} onChange={(e) => edit(row.key, "overdue", e.target.value)} className={CELL} /></td>
                <td className={`${TD} w-32`}><input aria-label={`${row.company} payment terms`} inputMode="numeric" value={row.terms} onChange={(e) => edit(row.key, "terms", e.target.value)} className={CELL} /></td>
                <td className={`${TD} text-[11px]`}>{row.isNew ? "New" : `${row.updatedBy || ""} ${stampText(row.updatedAt || "")}`}</td>
              </tr>
            ))}</tbody>
            {listed.length ? <tfoot><tr className="sticky bottom-0 bg-yellow-100 font-black">
              <td className={`${TD} font-black`}>TOTAL ({listed.length})</td><td className={`${TD} text-right font-black tabular-nums`}>{rupees(total("opening"))}</td><td className={`${TD} text-right font-black tabular-nums`}>{rupees(total("overdue"))}</td><td className={TD} /><td className={TD} />
            </tr></tfoot> : null}
          </table>
        </div>
      )}
    </div>
  );
}
