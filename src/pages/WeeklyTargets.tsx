import { useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { monthLabel, moveMonth, num, rupees, targetApi, targetStyles } from "../lib/companyTargets";
import { HeadNote } from "./CompanyTargets";

// Weekly Targets (owner, 18-Dec-2026; old "Weekly Target Sheet" tab): LNKI-LNCB and LNPI together, by ticked dealing
// persons. Server: /api/weekly-targets in server/companyTargets.ts.
const WEEKS = ["Week 1 (1-7)", "Week 2 (8-14)", "Week 3 (15-21)", "Week 4 (22-end)"];
const indiaMonth = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
const MAIN = ["BIKRAM", "BHASKAR", "BANJIT"];

export function WeeklyTargets() {
  const [month, setMonth] = useState(indiaMonth());
  const [chosen, setChosen] = useState<string[]>(MAIN);
  const [data, setData] = useState<any>(null);
  const [typed, setTyped] = useState<string[]>(["", "", "", ""]);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const query = new URLSearchParams({ month });
    chosen.forEach((person) => query.append("person", person));
    targetApi(`/api/weekly-targets?${query}`, undefined, controller.signal)
      .then((body) => { setData(body); setTyped(body.collectionTargets.map((v: number) => String(num(v)))); setDirty(false); setError(""); setLoading(false); })
      .catch((e) => { if (!controller.signal.aborted) { setError((e as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [month, chosen, reload]);

  const save = async () => {
    setSaving(true); setError("");
    try { await targetApi("/api/weekly-targets", { month, collectionTargets: typed }); setReload((n) => n + 1); }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  const toggle = (person: string) => setChosen((list) => { const next = list.includes(person) ? list.filter((p) => p !== person) : [...list, person]; return next.length ? next : list; });

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const persons: string[] = data ? Array.from(new Set([...MAIN, ...data.persons])) : MAIN;
  const basis = "Gross sales with GST, credit notes not taken off (as the old sheet), all four firms; dealing person of the company in Companies Master.";
  const notes: Record<string, string[]> = {
    colTarget: ["Typed for each week (Save). A new month starts with the latest month's figures."],
    colWeek: ["This week's collection target + what earlier weeks fell short.", "Same as the old sheet's AUTOMATIC REFLECT."],
    colDone: ["Money received in the week, LNKI-LNCB and LNPI receipt tabs.", "By the DEALING PERSON column of the receipt tab. As the old sheet: SUSPENSE and LNPI's GST REFUNDABLE always count; LNKI-LNCB's GST REFUNDABLE counts under its dealing person."],
    gap: ["Achieved − Target of the week. Minus = short; the shortfall is added to next week's target.", "Blank until the week has started."],
    salesTarget: ["Month target of the ticked dealing persons (Targets page, both groups) ÷ 4 + what earlier weeks fell short.", data && month < data.targetsFrom ? `Targets are kept from ${monthLabel(data.targetsFrom)}.` : ""],
    salesDone: ["Sales in the week of the ticked dealing persons.", basis],
  };
  const total = (list: any[], key: string) => list.reduce((sum, row) => sum + num(row[key]), 0);
  const gapCell = (gap: number, started: boolean) => <td className={`${NUM} font-bold ${!started ? "" : gap < 0 ? "bg-red-100" : "bg-green-100"}`}>{started ? `${rupees(Math.abs(gap))}${Math.round(gap) ? (gap < 0 ? " short" : " ahead") : ""}` : "-"}</td>;
  const day = data && data.month === data.today.slice(0, 7) ? Number(data.today.slice(8, 10)) : 31;
  const started = [1, 8, 15, 22].map((first) => day >= first);

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Weekly Targets">
        <button type="button" onClick={save} disabled={!dirty || saving} className={`${pill(true)} inline-flex items-center gap-1.5`}><Save size={14} /> {saving ? "Saving…" : "Save collection targets"}</button>
      </MasterHeader>

      <div className="rounded border border-black bg-white p-2.5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44"><span className={LABEL}>Month</span>
            <div className="flex gap-1"><button type="button" className={pill(false)} onClick={() => setMonth(moveMonth(month, -1))} disabled={month <= "2025-04"}>‹</button>
              <input type="month" aria-label="Month" value={month} min="2025-04" max={indiaMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} className={INPUT} />
              <button type="button" className={pill(false)} onClick={() => setMonth(moveMonth(month, 1))} disabled={month >= indiaMonth()}>›</button></div>
          </div>
          <div><span className={LABEL}>Dealing person</span>
            <div className="flex flex-wrap gap-1.5">{persons.map((person) => <button key={person} type="button" onClick={() => toggle(person)} className={pill(chosen.includes(person))}>{chosen.includes(person) ? "✓ " : ""}{person}</button>)}</div>
          </div>
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="ml-auto flex h-[38px] w-[38px] items-center justify-center rounded-md border-2 border-black bg-white text-black hover:bg-slate-100"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
        </div>
        <p className="mt-2 text-xs font-bold text-black">LNKI-LNCB and LNPI together. Month target of the ticked persons: {data ? rupees(data.monthTarget) : "-"}.{data?.collectionFrom && data.collectionFrom !== month ? ` Collection targets taken from ${monthLabel(data.collectionFrom)}; Save to keep them for ${monthLabel(month)}.` : ""}</p>
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}

      {!data ? (loading ? <div className="flex justify-center py-10"><Spinner /></div> : null) : (
        <div data-plain-table className={`overflow-x-auto rounded border-2 border-black bg-white ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[1100px] border-separate border-spacing-0">
            <thead><tr>
              <th className={`${TH} text-left`}>Week</th>
              <HeadNote className={`${TH} !bg-sky-700 text-right`} lines={notes.colTarget}>Collection target</HeadNote>
              <HeadNote className={`${TH} !bg-sky-700 text-right`} lines={notes.colWeek}>Target with carry</HeadNote>
              <HeadNote className={`${TH} !bg-sky-700 text-right`} lines={notes.colDone}>Collected</HeadNote>
              <HeadNote className={`${TH} !bg-sky-700 text-right`} lines={notes.gap}>Ahead / short</HeadNote>
              <HeadNote className={`${TH} text-right`} lines={notes.salesTarget}>Sales target</HeadNote>
              <HeadNote className={`${TH} text-right`} lines={notes.salesDone}>Sales</HeadNote>
              <HeadNote className={`${TH} text-right`} lines={notes.gap}>Ahead / short</HeadNote>
            </tr></thead>
            <tbody>{WEEKS.map((name, week) => (
              <tr key={name} className={week % 2 ? "bg-slate-100" : "bg-white"}>
                <td className={`${TD} font-black`}>{name}</td>
                <td className={`${TD} w-40`}><input aria-label={`${name} collection target`} inputMode="decimal" value={typed[week]} onChange={(e) => { const next = [...typed]; next[week] = e.target.value; setTyped(next); setDirty(true); }} className="h-7 w-full rounded border border-black px-1 text-right text-xs tabular-nums" /></td>
                <td className={`${NUM} font-bold`}>{rupees(data.collection[week].target)}</td><td className={`${NUM} bg-sky-50 font-bold`}>{rupees(data.collection[week].done)}</td>{gapCell(data.collection[week].gap, started[week])}
                <td className={`${NUM} font-bold`}>{rupees(data.sales[week].target)}</td><td className={`${NUM} font-bold`}>{rupees(data.sales[week].done)}</td>{gapCell(data.sales[week].gap, started[week])}
              </tr>
            ))}</tbody>
            <tfoot>
              <tr className="bg-yellow-100 font-black"><td className={`${TD} font-black`}>GROSS TOTAL</td><td className={NUM}>{rupees(typed.reduce((s, v) => s + num(v), 0))}</td><td className={TD} /><td className={`${NUM} font-black`}>{rupees(total(data.collection, "done"))}</td><td className={TD} /><td className={NUM}>{rupees(data.monthTarget)}</td><td className={`${NUM} font-black`}>{rupees(total(data.sales, "done"))}</td><td className={TD} /></tr>
              <tr><td className={`${TD} font-bold`}>GST REFUNDABLE</td><td className={TD} /><td className={TD} /><td className={NUM}>{rupees(data.gstRefundable)}</td><td className={TD} colSpan={4} /></tr>
              <tr className="bg-yellow-100"><td className={`${TD} font-black`}>NET TOTAL</td><td className={TD} /><td className={TD} /><td className={`${NUM} font-black`} title="Gross total + the GST REFUNDABLE not already inside the weeks (the old sheet added it twice)">{rupees(total(data.collection, "done") + data.gstRefundable - data.gstInWeeks)}</td><td className={TD} colSpan={4} /></tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
