import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MasterHeader } from "../components/MasterHeader";
import { Spinner } from "../components/Spinner";
import { monthLabel, monthList, moveMonth, num, periodText, rupees, stampText, TARGET_GROUPS, targetApi, targetStyles, type Period, type TargetSettingsValue } from "../lib/companyTargets";

// Target Settings (owner, 17-Dec-2026): how Avg Sales and the Automated Target are worked out, per
// group and from a chosen month. Finished months keep the figures they were locked with.
const NUMBERS = Array.from({ length: 24 }, (_, index) => index + 1);
const sentence = (settings: TargetSettingsValue) => {
  const period = (value: Period) => (value.mode === "fixed" ? `${monthLabel(value.from)} to ${monthLabel(value.to)}` : `last ${value.months} month${value.months === 1 ? "" : "s"}`);
  return `Avg Sales ${period(settings.avg)}; Automated ${period(settings.auto)}${num(settings.increase) ? ` ${settings.increase > 0 ? "+" : ""}${settings.increase}%` : ""}; ${settings.withGst ? "with GST" : "before GST"}; credit notes ${settings.creditNotes ? "subtracted" : "ignored"}; empty months ${settings.zeroMonths === "skip" ? "left out" : "count as zero"}; ${settings.roundTo ? `rounded to ₹${settings.roundTo.toLocaleString("en-IN")}` : "no round off"}; blank manual target ${settings.whenEmpty === "auto" ? "uses Automated" : "stays zero"}; new month starts ${settings.carry === false ? "blank" : "with the last month's targets"}`;
};

export function TargetSettings() {
  const [group, setGroup] = useState<string>(TARGET_GROUPS[0][0]);
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState<TargetSettingsValue | null>(null);
  const [from, setFrom] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [log, setLog] = useState<any[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setData(null); setForm(null); setPreview(null);
    Promise.all([targetApi(`/api/company-target-settings?group=${group}`), targetApi(`/api/company-targets/log?group=${group}&kind=settings`)])
      .then(([body, changes]) => { if (!live) return; setData(body); setForm(body.settings); setFrom(body.month); setLog(changes.rows); setError(""); })
      .catch((e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [group, reload]);

  const change = (next: Partial<TargetSettingsValue>) => { setForm((current) => (current ? { ...current, ...next } : current)); setPreview(null); setMessage(""); };
  const run = async (kind: "preview" | "save") => {
    setBusy(kind);
    try {
      const body = await targetApi(`/api/company-target-settings${kind === "preview" ? "/preview" : ""}`, { group, effectiveFrom: from, settings: form });
      setError("");
      if (kind === "preview") setPreview(body);
      else { setMessage(`Saved. The new rule applies from ${monthLabel(from)}.`); setReload((count) => count + 1); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const { label: LABEL, input: INPUT, pill, th: TH, td: TD } = targetStyles;
  const NUM = `${TD} whitespace-nowrap text-right tabular-nums`;
  const months = data?.dataStart ? monthList(data.dataStart, moveMonth(data.month, 12)) : [];
  const choice = (label: string, value: string, options: [string, string][], onPick: (value: string) => void) => (
    <div><span className={LABEL}>{label}</span><select aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} className={INPUT}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>
  );
  const periodBox = (title: string, key: "avg" | "auto") => {
    const value = form![key];
    const set = (next: Partial<Period>) => change({ [key]: { ...value, ...next } });
    const monthPick = (label: string, at: "from" | "to") => <div><span className={LABEL}>{label}</span><select aria-label={`${title} ${label}`} value={value[at]} onChange={(e) => set({ [at]: e.target.value })} className={INPUT}>{!months.includes(value[at]) ? <option value={value[at]}>{monthLabel(value[at]) || "Choose"}</option> : null}{months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></div>;
    return (
      <div className="rounded border-2 border-black p-2.5">
        <div className="mb-2 text-sm font-black uppercase text-black">{title}</div>
        <div className="mb-2 flex gap-1.5">
          <button type="button" onClick={() => set({ mode: "last", months: value.months || 3 })} className={pill(value.mode === "last")}>Last months</button>
          <button type="button" onClick={() => set({ mode: "fixed", from: value.from || data.dataStart, to: value.to || moveMonth(data.month, -1) })} className={pill(value.mode === "fixed")}>Fixed From - To</button>
        </div>
        {value.mode === "last"
          ? <div><span className={LABEL}>Number of months</span><select aria-label={`${title} months`} value={value.months} onChange={(e) => set({ months: Number(e.target.value) })} className={INPUT}>{NUMBERS.map((count) => <option key={count} value={count}>Last {count} month{count === 1 ? "" : "s"}</option>)}</select></div>
          : <div className="grid grid-cols-2 gap-2">{monthPick("From", "from")}{monthPick("To", "to")}</div>}
      </div>
    );
  };

  return (
    <div className="space-y-2.5">
      <MasterHeader title="Target Settings"><Link to="/sales-analysis/targets" className={`${pill(false)} inline-flex items-center`}>Open Targets</Link></MasterHeader>
      <div className="flex flex-wrap items-center gap-1.5">{TARGET_GROUPS.map(([key, label, note]) => <button key={key} type="button" title={note} onClick={() => { setMessage(""); setGroup(key); }} className={pill(group === key)}>{label}</button>)}<span className="text-xs font-bold text-black">{TARGET_GROUPS.find(([key]) => key === group)?.[2]} {group === "LNPI" ? "" : "together"}</span></div>
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {message ? <div className="rounded border-2 border-green-700 bg-green-50 p-2.5 text-sm font-bold text-black">{message}</div> : null}
      {!form || !data ? (error ? null : <div className="flex justify-center py-10"><Spinner /></div>) : <>
        <div className="space-y-2.5 rounded border border-black bg-white p-2.5">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">{periodBox("Avg Sales", "avg")}{periodBox("Automated Target", "auto")}</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <div><span className={LABEL}>Increase on Automated Target (%)</span><input type="number" step="0.5" aria-label="Increase on Automated Target" value={Number.isNaN(form.increase) ? "" : form.increase} onChange={(e) => change({ increase: e.target.value === "" ? NaN : Number(e.target.value) })} className={INPUT} /></div>
            {choice("Round off Automated Target to", String(form.roundTo), [["0", "No round off"], ["1000", "₹1,000"], ["5000", "₹5,000"], ["10000", "₹10,000"]], (value) => change({ roundTo: Number(value) }))}
            {choice("If Manual Target is blank", form.whenEmpty, [["auto", "Use Automated Target"], ["zero", "Keep it zero"]], (value) => change({ whenEmpty: value as "auto" | "zero" }))}
            {choice("New month starts", form.carry ? "yes" : "no", [["yes", "With last month's targets"], ["no", "Blank"]], (value) => change({ carry: value === "yes" }))}
            {choice("Sales amount", form.withGst ? "gst" : "basic", [["gst", "With GST"], ["basic", "Before GST"]], (value) => change({ withGst: value === "gst" }))}
            {choice("Credit notes", form.creditNotes ? "yes" : "no", [["yes", "Subtract"], ["no", "Ignore"]], (value) => change({ creditNotes: value === "yes" }))}
            {choice("Months with no sales", form.zeroMonths, [["zero", "Count as zero"], ["skip", "Leave out of the average"]], (value) => change({ zeroMonths: value as "zero" | "skip" }))}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-black pt-2.5">
            <div className="w-44">{choice("Apply from", from, monthList(data.month, data.maxMonth).map((month) => [month, monthLabel(month)] as [string, string]), (value) => { setFrom(value); setPreview(null); })}</div>
            <button type="button" disabled={Boolean(busy)} onClick={() => void run("preview")} className={`${pill(false)} !h-[38px]`}>{busy === "preview" ? "Checking…" : "Preview"}</button>
            <button type="button" disabled={Boolean(busy) || !preview} title={preview ? "" : "Press Preview first"} onClick={() => void run("save")} className={`${pill(true)} !h-[38px]`}>{busy === "save" ? "Saving…" : "Save"}</button>
            <span className="text-xs font-bold text-black">The running month is never averaged. Sales data starts from {monthLabel(data.dataStart) || "-"}. Finished months stay locked.</span>
          </div>
        </div>

        {preview ? (
          <div className="space-y-2 rounded border-2 border-black bg-white p-2.5">
            <div className="text-sm font-black text-black">Preview for {monthLabel(from)}: {preview.targetChanged === 1 ? "1 company gets" : `${preview.targetChanged} companies get`} a different target. Manual targets do not change.</div>
            <div className="text-xs font-bold text-black">Avg Sales: {periodText(preview.avgPeriod)}. Automated Target: {periodText(preview.autoPeriod)}.</div>
            <div data-plain-table className="overflow-x-auto"><table className="w-full min-w-[420px] border-separate border-spacing-0 border-l border-t border-black">
              <thead><tr>{["Total", "Now", "New", "Difference"].map((head, index) => <th key={head} className={`${TH} ${index ? "text-right" : "text-left"}`}>{head}</th>)}</tr></thead>
              <tbody>{[["Avg Sales", "oldAvg", "newAvg"], ["Automated Target", "oldAuto", "newAuto"], ["Target", "oldTarget", "newTarget"]].map(([label, a, b]) => <tr key={label}><td className={`${TD} font-bold`}>{label}</td><td className={NUM}>{rupees(preview.totals[a])}</td><td className={`${NUM} font-bold`}>{rupees(preview.totals[b])}</td><td className={NUM}>{rupees(preview.totals[b] - preview.totals[a])}</td></tr>)}</tbody>
            </table></div>
            {preview.rows.length ? <div data-plain-table className="max-h-96 overflow-auto rounded border border-black"><table className="w-full min-w-[760px] border-separate border-spacing-0">
              <thead className="sticky top-0"><tr>{["Company", "Person", "Avg now", "Avg new", "Automated now", "Automated new", "Target now", "Target new"].map((head, index) => <th key={head} className={`${TH} ${index > 1 ? "text-right" : "text-left"}`}>{head}</th>)}</tr></thead>
              <tbody>{preview.rows.map((row: any) => <tr key={row.key}><td className={`${TD} font-bold`}>{row.company}</td><td className={TD}>{row.person || "-"}</td><td className={NUM}>{rupees(row.oldAvg)}</td><td className={NUM}>{rupees(row.newAvg)}</td><td className={NUM}>{rupees(row.oldAuto)}</td><td className={NUM}>{rupees(row.newAuto)}</td><td className={NUM}>{rupees(row.oldTarget)}</td><td className={`${NUM} font-black`}>{rupees(row.newTarget)}{row.manual !== null ? " (manual)" : ""}</td></tr>)}</tbody>
            </table></div> : null}
            {preview.changed > preview.rows.length ? <div className="text-xs font-bold text-black">Showing the {preview.rows.length} biggest changes of {preview.changed}.</div> : null}
          </div>
        ) : null}

        <div className="rounded border border-black bg-white p-2.5">
          <div className="mb-1 text-sm font-black uppercase text-black">Rules in use</div>
          {!data.versions.length || data.versions[0].effectiveFrom > data.month ? <div className="border-t border-black py-1.5 text-xs text-black"><b>Starting rule:</b> {sentence(data.settings)}.</div> : null}
          {data.versions.map((version: any) => <div key={version.effectiveFrom} className="border-t border-black py-1.5 text-xs text-black"><b>From {monthLabel(version.effectiveFrom)}:</b> {sentence(version.settings)}. <span className="font-bold">{version.updatedBy}, {stampText(version.updatedAt)}</span></div>)}
          {log.length ? <><div className="mb-1 mt-3 text-sm font-black uppercase text-black">Change record</div>{log.map((row) => <div key={row.id} className="border-t border-black py-1.5 text-xs text-black"><b>{stampText(row.at)}, {row.byUser}</b> (from {monthLabel(row.month)})<div>Old: {sentence(JSON.parse(row.oldValue))}</div><div>New: {sentence(JSON.parse(row.newValue))}</div></div>)}</> : null}
        </div>
      </>}
    </div>
  );
}
