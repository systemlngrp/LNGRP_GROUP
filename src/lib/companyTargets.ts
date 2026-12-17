import { getDataAuthHeaders } from "../hooks/useData";

// Shared by the Targets and Target Settings pages (owner, 17-Dec-2026). Server: server/companyTargets.ts.
export const TARGET_GROUPS = [["LNKI-LNCB", "LNKI-LNCB", "Unit-I, Unit-II and LNKI"], ["LNPI", "LNPI", "LNPI"]] as const;
export type Period = { mode: "last" | "fixed"; months: number; from: string; to: string };
export type TargetSettingsValue = { avg: Period; auto: Period; increase: number; withGst: boolean; creditNotes: boolean; zeroMonths: "zero" | "skip"; roundTo: number; whenEmpty: "auto" | "zero"; carry: boolean };
export type PeriodResult = { months: string[]; asked: number };

export const num = (value: unknown) => Number(value || 0);
/** Whole rupees in Indian style; a dash for zero. */
export const rupees = (value: unknown) => (Math.round(num(value)) ? Math.round(num(value)).toLocaleString("en-IN") : "-");
export const monthLabel = (month: string) => (month ? new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }) : "");
export const moveMonth = (month: string, count: number) => {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
};
export const monthList = (from: string, to: string) => { const out: string[] = []; for (let m = from; m <= to && out.length < 120; m = moveMonth(m, 1)) out.push(m); return out; };
export const periodText = (period?: PeriodResult) => {
  if (!period?.months.length) return "no sales data yet";
  const range = period.months.length === 1 ? monthLabel(period.months[0]) : `${monthLabel(period.months[0])} to ${monthLabel(period.months[period.months.length - 1])}`;
  return `${range}, ${period.months.length} month${period.months.length === 1 ? "" : "s"}${period.months.length < period.asked ? ` (only ${period.months.length} of ${period.asked} available)` : ""}`;
};
export const stampText = (value: string) => (value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "2-digit", hour: "numeric", minute: "2-digit" }) : "");
/** Same rule as the server: letters and digits only. */
export const nameKey = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

export async function targetApi(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { ...getDataAuthHeaders(false), ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, signal, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Could not load (${response.status}).`);
  return result;
}

export const targetStyles = {
  label: "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-black",
  input: "h-[38px] w-full rounded border-2 border-black bg-white px-2 text-sm text-black",
  pill: (on: boolean) => `h-8 whitespace-nowrap rounded-md border-2 px-2.5 text-xs font-bold disabled:opacity-40 ${on ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black hover:bg-slate-100"}`,
  th: "border-b border-r border-black bg-green-700 [&_.app-sort-header]:!text-[11px] px-1.5 py-2 text-[11px] font-black uppercase text-white",
  td: "border-b border-r border-black px-1.5 py-1 text-xs text-black align-middle",
};
