import React, { useMemo, useState } from "react";
import { Lock, X } from "lucide-react";
import { Select } from "./Select";

// NPD APP forms (owner, 9-Dec-2026), built from the AppSheet NPD app rules: each field can have
// an automatic formula (read only), an initial value, a show-if, a required(-if) and a valid-if.
// Saving stays off until switch-over from AppSheet (owner decision), so the form can be tried
// without the AppSheet sheet sync overwriting anything.

export type NpdRow = Record<string, any>;
export type NpdField = {
  key: string;
  label: string;
  type?: "text" | "longtext" | "number" | "email" | "enum" | "date" | "custom";
  /** type "custom": a block drawn by the page (e.g. Related PHP / Plate items), full width. */
  render?: (row: NpdRow) => React.ReactNode;
  options?: string[] | ((row: NpdRow) => string[]);
  /** Automatic value (AppSheet App Formula): shown read only. */
  formula?: (row: NpdRow) => unknown;
  /** Value for a new record (AppSheet Initial Value). */
  initial?: (row: NpdRow) => unknown;
  showIf?: (row: NpdRow) => boolean;
  required?: boolean | ((row: NpdRow) => boolean);
  /** Error text when the value is not valid, else "". */
  validIf?: (row: NpdRow) => string;
  section?: string;
};

const blank = (value: unknown) => value === null || value === undefined || String(value).trim() === "";
export const num = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
};
const show = (value: unknown) => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : "";
  return String(value);
};

/** Applies every formula (twice, so formulas that use other formulas settle). */
export function computeNpdRow(fields: NpdField[], row: NpdRow) {
  let next = { ...row };
  for (let pass = 0; pass < 3; pass += 1) {
    fields.forEach((field) => {
      if (field.formula) next = { ...next, [field.key]: field.formula(next) };
    });
  }
  return next;
}

export function NpdAppForm({
  title,
  fields,
  record,
  onClose,
  saveEnabled = false,
  prefill,
}: {
  title: string;
  fields: NpdField[];
  record: NpdRow | null;
  onClose: () => void;
  saveEnabled?: boolean;
  /** Values for a new record on top of the initial values (e.g. a PHP item added from its NPD). */
  prefill?: NpdRow;
}) {
  const isNew = !record;
  const [values, setValues] = useState<NpdRow>(() => {
    if (record) return { ...record };
    const start: NpdRow = {};
    fields.forEach((field) => { if (field.initial) start[field.key] = field.initial(start); });
    return prefill ? { ...start, ...prefill } : start;
  });
  const [tried, setTried] = useState(false);
  const row = useMemo(() => computeNpdRow(fields, values), [fields, values]);

  const visible = fields.filter((field) => !field.showIf || field.showIf(row));
  const problems = visible.flatMap((field) => {
    const required = typeof field.required === "function" ? field.required(row) : field.required;
    if (!field.formula && required && blank(row[field.key])) return [`${field.label} is required.`];
    const invalid = field.validIf ? field.validIf(row) : "";
    return invalid ? [invalid] : [];
  });

  const set = (key: string, value: unknown) => setValues((prev) => ({ ...prev, [key]: value }));
  const input = "w-full rounded-lg border px-3 py-2.5 text-base sm:py-2 sm:text-sm";

  let lastSection = "";
  return (
    <div className="fixed inset-0 z-[130] flex justify-end bg-black/40" onClick={onClose}>
      <div className="h-full w-full max-w-3xl overflow-y-auto bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-white p-4">
          <h3 className="text-lg font-black uppercase text-slate-900">{isNew ? `Add ${title}` : `Edit ${title}`}</h3>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-slate-100" aria-label="Close"><X className="h-6 w-6" /></button>
        </div>
        {!saveEnabled && (
          <div className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            Trial mode: the form, formulas and checks work, but saving opens only at switch-over from AppSheet, so nothing here is saved yet.
          </div>
        )}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 p-4 sm:grid-cols-2">
          {visible.map((field) => {
            const sectionHeader = field.section && field.section !== lastSection ? field.section : "";
            if (field.section) lastSection = field.section;
            const required = typeof field.required === "function" ? field.required(row) : field.required;
            const missing = tried && !field.formula && required && blank(row[field.key]);
            const invalid = tried && field.validIf ? field.validIf(row) : "";
            const options = typeof field.options === "function" ? field.options(row) : field.options || [];
            if (field.type === "custom") {
              return (
                <React.Fragment key={field.key}>
                  {sectionHeader && <div className="mt-2 border-b border-slate-300 pb-1 text-sm font-black uppercase text-orange-800 sm:col-span-2">{sectionHeader}</div>}
                  <div className="sm:col-span-2">
                    <span className="mb-1 block text-xs font-bold uppercase text-slate-600">{field.label}</span>
                    {field.render ? field.render(row) : null}
                    {invalid && <span className="mt-0.5 block text-xs font-bold text-red-600">{invalid}</span>}
                  </div>
                </React.Fragment>
              );
            }
            return (
              <React.Fragment key={field.key}>
                {sectionHeader && <div className="mt-2 border-b border-slate-300 pb-1 text-sm font-black uppercase text-orange-800 sm:col-span-2">{sectionHeader}</div>}
                <label className={`block ${field.type === "longtext" ? "sm:col-span-2" : ""}`}>
                  <span className="mb-1 block text-xs font-bold uppercase text-slate-600">{field.label}{required && !field.formula ? " *" : ""}{field.formula ? <span className="ml-1 font-semibold normal-case text-sky-700">(auto)</span> : null}</span>
                  {field.formula ? (
                    <div className={`${input} border-sky-200 bg-sky-50 font-semibold text-sky-900`}>{show(row[field.key]) || "—"}</div>
                  ) : field.type === "enum" ? (
                    <Select value={String(row[field.key] ?? "")} onChange={(value: string) => set(field.key, value)} options={options.map((option) => ({ value: option, label: option }))} placeholder="Select…" />
                  ) : field.type === "longtext" ? (
                    <textarea value={String(row[field.key] ?? "")} onChange={(event) => set(field.key, event.target.value)} rows={2} className={`${input} ${missing || invalid ? "border-red-500" : "border-slate-300"}`} />
                  ) : (
                    <input type={field.type === "number" ? "number" : field.type === "email" ? "email" : field.type === "date" ? "date" : "text"} value={String(row[field.key] ?? "")} onChange={(event) => set(field.key, event.target.value)} className={`${input} ${missing || invalid ? "border-red-500" : "border-slate-300"}`} />
                  )}
                  {missing && <span className="mt-0.5 block text-xs font-bold text-red-600">Required</span>}
                  {invalid && <span className="mt-0.5 block text-xs font-bold text-red-600">{invalid}</span>}
                </label>
              </React.Fragment>
            );
          })}
        </div>
        <div className="sticky bottom-0 flex flex-col gap-2 border-t bg-white p-4 sm:flex-row sm:items-center sm:justify-end">
          {tried && problems.length > 0 && <div className="text-xs font-bold text-red-600 sm:mr-auto">{problems.length} problem(s): {problems.slice(0, 3).join(" ")}</div>}
          {tried && problems.length === 0 && !saveEnabled && <div className="text-xs font-bold text-emerald-700 sm:mr-auto">All checks pass. Saving opens at switch-over.</div>}
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold">Close</button>
          <button type="button" onClick={() => setTried(true)} className="rounded-lg bg-orange-600 px-5 py-2.5 text-sm font-bold text-white">{saveEnabled ? "Save" : "Check"}</button>
        </div>
      </div>
    </div>
  );
}
