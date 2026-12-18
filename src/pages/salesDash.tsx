import { useEffect, useState, type ReactNode } from "react";
import { num, TARGET_GROUPS, targetApi } from "../lib/companyTargets";

// Shared parts of the Sales Tracker, Prime Dashboard and All Company Details views (owner, 18-Dec-2026).
// They read the Sales Report API (/api/sales-report) of one or both groups and add them up by company.

export const indiaToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const dmy = (date: string) => (date ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}` : "");
export const personOf = (row: any) => String(row.person || "").trim().toUpperCase() || "NO PERSON";
/** Full rupees, Indian style. */
export const inr = (value: unknown) => `₹${Math.round(num(value)).toLocaleString("en-IN")}`;
/** Short rupees for cards: lakh / crore. */
export const short = (value: unknown) => {
  const v = num(value); const a = Math.abs(v);
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
};
export const FY_MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
/** April = 0 … March = 11. */
export const fyIndex = (month: string) => (Number(month.slice(5, 7)) + 8) % 12;

export type GroupChoice = "BOTH" | "LNKI-LNCB" | "LNPI";
export const GROUP_CHOICES: [GroupChoice, string, string][] = [["BOTH", "All firms", "LNKI-LNCB and LNPI together"], ...TARGET_GROUPS.map(([key, label, note]) => [key, label, note] as [GroupChoice, string, string])];

const SUMMED = ["target", "monthSales", "toYesterday", "day", "lastMonth", "ytd", "colMonth", "colYtd", "dues", "notDue", "overdue", "overdue7", "onAccount"] as const;

/** Sales Report rows of one or both groups, added up by company. */
export function useSalesReport(choice: GroupChoice, date: string, reload: number) {
  const [state, setState] = useState<{ data: any; loading: boolean; error: string }>({ data: null, loading: true, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    setState((old) => ({ ...old, loading: true }));
    const groups = choice === "BOTH" ? TARGET_GROUPS.map(([key]) => key as string) : [choice];
    Promise.all(groups.map((group) => targetApi(`/api/sales-report?${new URLSearchParams({ group, date })}`, undefined, controller.signal)))
      .then((list) => {
        const rows = new Map<string, any>();
        for (const body of list) {
          for (const row of body.rows as any[]) {
            const old = rows.get(row.key);
            if (!old) { rows.set(row.key, { ...row, months: [...(row.months || new Array(12).fill(0))], groups: [body.group], terms: row.terms }); continue; }
            for (const field of SUMMED) old[field] = num(old[field]) + num(row[field]);
            old.months = old.months.map((value: number, index: number) => value + num(row.months?.[index]));
            old.groups.push(body.group);
            old.related = Boolean(old.related || row.related);
            for (const field of ["person", "ref", "contact", "phone", "email", "priority"]) if (!old[field] && row[field]) old[field] = row[field];
          }
        }
        const first = list[0];
        setState({
          loading: false, error: "",
          data: {
            date: first.date, month: first.month, days: first.days, yearStart: first.yearStart, targetsFrom: first.targetsFrom,
            withGst: list.every((body) => body.withGst), creditNotes: list.every((body) => body.creditNotes),
            dues: { ready: list.every((body) => body.dues?.ready), reason: list.find((body) => !body.dues?.ready)?.dues?.reason || "" },
            groups: list.map((body) => body.group), rows: Array.from(rows.values()),
          },
        });
      })
      .catch((e) => { if (!controller.signal.aborted) setState((old) => ({ ...old, loading: false, error: (e as Error).message })); });
    return () => controller.abort();
  }, [choice, date, reload]);
  return state;
}

// ---------- look ----------
export const ui = {
  page: "space-y-4",
  card: "rounded-2xl border border-slate-200 bg-white shadow-sm",
  label: "mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-700",
  input: "h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-200",
  th: "sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700",
  td: "border-b border-slate-100 px-3 py-2 text-sm text-slate-900 align-middle",
  num: "border-b border-slate-100 px-3 py-2 text-right text-sm tabular-nums text-slate-900 align-middle whitespace-nowrap",
};

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string, string?][]; onChange: (value: T) => void }) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-1">
      {options.map(([key, label, note]) => (
        <button key={key} type="button" title={note} onClick={() => onChange(key)}
          className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${value === key ? "bg-white text-violet-700 shadow-sm" : "text-slate-700 hover:text-slate-900"}`}>{label}</button>
      ))}
    </div>
  );
}

export function Kpi({ label, value, sub, tone = "violet", note }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "violet" | "emerald" | "amber" | "rose" | "sky" | "slate"; note?: string }) {
  const bar: Record<string, string> = { violet: "bg-violet-600", emerald: "bg-emerald-600", amber: "bg-amber-500", rose: "bg-rose-600", sky: "bg-sky-600", slate: "bg-slate-500" };
  return (
    <div className={`${ui.card} relative overflow-hidden p-4`} title={note}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${bar[tone]}`} />
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">{label}</div>
      <div className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 text-xs font-medium text-slate-700">{sub}</div> : null}
    </div>
  );
}

/** Small bar trend of up to 12 months; the last bar (running month) is lighter. */
export function Spark({ values, highlight }: { values: number[]; highlight?: [number, number] }) {
  const max = Math.max(1, ...values.map((v) => Math.max(0, v)));
  const w = 7; const gap = 2; const h = 26;
  return (
    <svg width={values.length * (w + gap)} height={h} aria-label={`Trend: ${values.map((v) => Math.round(v).toLocaleString("en-IN")).join(", ")}`}>
      {values.map((v, i) => {
        const bh = v > 0 ? Math.max(2, (v / max) * (h - 2)) : 1;
        const on = !highlight || (i >= highlight[0] && i <= highlight[1]);
        return <rect key={i} x={i * (w + gap)} y={h - bh} width={w} height={bh} rx={1.5} className={v > 0 ? (on ? "fill-violet-600" : "fill-violet-200") : "fill-slate-200"}><title>{`${FY_MONTHS[i]}: ₹${Math.round(v).toLocaleString("en-IN")}`}</title></rect>;
      })}
    </svg>
  );
}

export function Chip({ children, tone }: { children: ReactNode; tone: "good" | "ok" | "bad" | "none" }) {
  const style = { good: "bg-emerald-100 text-emerald-800", ok: "bg-amber-100 text-amber-900", bad: "bg-rose-100 text-rose-800", none: "bg-slate-100 text-slate-700" }[tone];
  return <span className={`inline-flex min-w-[56px] justify-center rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${style}`}>{children}</span>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">{children}</div>;
}
