import React, { useEffect, useMemo, useRef, useState } from "react";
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
  /** Label that changes with the row, as AppSheet's Display name expression (11-Dec-2026). */
  labelFor?: (row: NpdRow) => string;
  type?: "text" | "longtext" | "number" | "email" | "enum" | "date" | "custom";
  /** type "custom": a block drawn by the page (e.g. Related PHP / Plate items), full width. */
  render?: (row: NpdRow) => React.ReactNode;
  options?: string[] | ((row: NpdRow) => string[]);
  /** Automatic value (AppSheet App Formula): shown read only. */
  formula?: (row: NpdRow) => unknown;
  /** Editable field whose value follows this formula until the user types in it (owner, 9-Dec-2026). */
  suggest?: (row: NpdRow) => unknown;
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
      // Option A (owner, 12-Dec-2026): a saved item keeps the values it was saved with (old rules)
      // until something on it is changed; then everything follows today's formulas.
      if (field.formula && row.__keepSaved && !blank(row[field.key])) next = { ...next, [field.key]: row[field.key] };
      else if (field.formula) next = { ...next, [field.key]: field.formula(next) };
      // A typed value wins; emptying the box goes back to the formula.
      else if (field.suggest && !(Array.isArray(next.__typed) && next.__typed.includes(field.key) && !blank(next[field.key]))) next = { ...next, [field.key]: field.suggest(next) };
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
  onAccept,
  acceptLabel = "Add",
  onSave,
  asPage = false,
}: {
  /** Owner, 02-Jan-2027: show as a full page form instead of a pop-up box. */
  asPage?: boolean;
  title: string;
  fields: NpdField[];
  record: NpdRow | null;
  onClose: () => void;
  saveEnabled?: boolean;
  /** Values for a new record on top of the initial values (e.g. a PHP item added from its NPD). */
  prefill?: NpdRow;
  /** Child line mode: when the checks pass, hands the row back (e.g. a PHP line added to its NPD). */
  onAccept?: (row: NpdRow) => void;
  acceptLabel?: string;
  /** Owner, 28-Dec-2026 (switch-over): saves the checked row; the form closes when it resolves. */
  onSave?: (row: NpdRow) => Promise<void>;
}) {
  const isNew = !record;
  const [values, setValues] = useState<NpdRow>(() => {
    // A saved record (or a child line reopened) keeps the values it has: they count as typed.
    if (record) return { ...record, __keepSaved: true, __typed: Object.keys(record).filter((key) => !blank(record[key])) };
    const start: NpdRow = {};
    fields.forEach((field) => { if (field.initial) start[field.key] = field.initial(start); });
    return prefill ? { ...start, ...prefill } : start;
  });
  // Fields the user typed in (or that were prefilled) keep their value; the other initial values
  // (e.g. the next ERP) are worked out again once the full item list has loaded (owner, 9-Dec-2026).
  const touched = useRef<Set<string>>(new Set(Object.keys(prefill || {})));
  useEffect(() => {
    if (!isNew) return;
    setValues((prev) => {
      let changed = false;
      const next = { ...prev };
      fields.forEach((field) => {
        if (!field.initial || touched.current.has(field.key)) return;
        const value = field.initial(next);
        if (String(value ?? "") !== String(next[field.key] ?? "")) { next[field.key] = value; changed = true; }
      });
      return changed ? next : prev;
    });
  }, [fields, isNew]);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const row = useMemo(() => computeNpdRow(fields, values), [fields, values]);

  const visible = fields.filter((field) => !field.showIf || field.showIf(row));
  const fieldProblem = (field: NpdField) => {
    const required = typeof field.required === "function" ? field.required(row) : field.required;
    if (field.type !== "custom" && !field.formula && required && blank(row[field.key])) return `${field.label} is required.`;
    // Owner, 26-Dec-2026: an Inactive NPD item saves directly (no other checks).
    if (String((row as any).status || "").toLowerCase() === "inactive" && fields.some((f) => f.key === "lengthId")) return "";
    return field.validIf ? field.validIf(row) : "";
  };
  const problems = visible.map(fieldProblem).filter(Boolean);

  const set = (key: string, value: unknown) => {
    touched.current.add(key);
    setValues((prev) => ({ ...prev, __keepSaved: false, [key]: value, __typed: [...new Set([...(Array.isArray(prev.__typed) ? prev.__typed : []), key])] }));
  };
  const bodyRef = useRef<HTMLDivElement>(null);
  const check = () => {
    setTried(true);
    const first = visible.find((field) => fieldProblem(field));
    if (!first && onAccept) { onAccept(row); return; }
    if (!first && saveEnabled && onSave) {
      if (saving) return;
      setSaving(true); setSaveError("");
      onSave(row).then(() => onClose()).catch((e) => setSaveError((e as Error).message || "Could not save")).finally(() => setSaving(false));
      return;
    }
    if (first) window.setTimeout(() => bodyRef.current?.querySelector(`[data-field="${first.key}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };

  // Group the visible fields into their sections (one bordered box each).
  const groups: Array<{ title: string; fields: NpdField[] }> = [];
  visible.forEach((field) => {
    const title = field.section || "";
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.fields.push(field);
    else groups.push({ title, fields: [field] });
  });

  const box = "w-full rounded-lg border-2 px-3 py-2.5 text-base font-semibold text-black sm:py-2 sm:text-sm";
  const renderField = (field: NpdField) => {
    const required = typeof field.required === "function" ? field.required(row) : field.required;
    const problem = tried ? fieldProblem(field) : "";
    const missing = Boolean(problem) && problem === `${field.label} is required.`;
    const options = typeof field.options === "function" ? field.options(row) : field.options || [];
    const edge = problem ? "border-red-600 ring-2 ring-red-200" : "border-slate-400";
    if (field.type === "custom") {
      return (
        <div key={field.key} data-field={field.key} className="sm:col-span-2">
          <span className="mb-1 block text-sm font-bold text-black">{field.labelFor ? field.labelFor(row) : field.label}</span>
          {field.render ? field.render(row) : null}
          {problem && <span className="mt-1 block text-sm font-bold text-red-700">{problem}</span>}
        </div>
      );
    }
    return (
      <label key={field.key} data-field={field.key} className={`block ${field.type === "longtext" ? "sm:col-span-2" : ""}`}>
        <span className="mb-1 block text-sm font-bold text-black">
          {field.labelFor ? field.labelFor(row) : field.label}{required && !field.formula ? <span className="text-red-700"> *</span> : null}
          {field.formula ? <span className="ml-1 text-xs font-bold text-black">(auto)</span> : null}
        </span>
        {field.formula ? (
          <div className={`${box} min-h-[42px] border-slate-300 bg-slate-200`}>{show(row[field.key]) || "—"}</div>
        ) : field.type === "enum" ? (
          <div className={`rounded-lg ${problem ? "ring-2 ring-red-300" : ""}`}>
            <Select background="#fefce8" value={String(row[field.key] ?? "")} onChange={(value: string) => set(field.key, value)} options={options.map((option) => ({ value: option, label: option }))} placeholder="Select…" />
          </div>
        ) : field.type === "longtext" ? (
          <textarea value={String(row[field.key] ?? "")} onChange={(event) => set(field.key, event.target.value)} rows={2} className={`${box} bg-yellow-50 ${edge}`} />
        ) : (
          <input
            type={field.type === "number" ? "number" : field.type === "email" ? "email" : field.type === "date" ? "date" : "text"}
            value={String(row[field.key] ?? "")}
            onChange={(event) => set(field.key, event.target.value)}
            onWheel={(event) => (event.target as HTMLInputElement).blur()}
            className={`${box} bg-yellow-50 ${edge}`}
          />
        )}
        {problem && <span className="mt-1 block text-sm font-bold text-red-700">{missing ? "Required" : problem}</span>}
      </label>
    );
  };

  return (
    <div className={asPage ? "w-full" : "fixed inset-0 z-[130] flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4"} onClick={asPage ? undefined : onClose}>
      <div className={asPage ? "flex w-full flex-col rounded-lg border border-slate-300 bg-white" : "flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl sm:h-auto sm:max-h-[90vh] sm:max-w-[900px] sm:rounded-xl"} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b-2 border-slate-300 px-5 py-3">
          <div>
            <h3 className="text-xl font-black uppercase text-black">{isNew ? `Add ${title}` : `Edit ${title}`}</h3>
            {!saveEnabled && <div className="mt-0.5 flex items-center gap-1 text-xs font-bold text-amber-800"><Lock className="h-3.5 w-3.5" /> Trial mode – nothing is saved until switch-over from AppSheet.</div>}
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-black hover:bg-slate-100" aria-label="Close"><X className="h-6 w-6" /></button>
        </div>
        <div ref={bodyRef} className="flex-1 space-y-4 overflow-y-auto bg-slate-50 p-4 sm:p-5">
          {groups.map((group, index) => (
            <section key={`${group.title}-${index}`} className="rounded-xl border-2 border-slate-300 bg-white p-4">
              {group.title && <h4 className="mb-3 border-b-2 border-orange-500 pb-1 text-base font-black uppercase text-black">{group.title}</h4>}
              <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">{group.fields.map(renderField)}</div>
            </section>
          ))}
        </div>
        <div className={`flex flex-col gap-2 border-t-2 border-slate-300 bg-white px-5 py-3 sm:flex-row sm:items-center sm:justify-end ${asPage ? "sticky bottom-0 z-10 rounded-b-lg" : ""}`}>
          {tried && problems.length > 0 && <div className="text-sm font-bold text-red-700 sm:mr-auto">{problems.length} problem(s): {problems.slice(0, 2).join(" ")}</div>}
          {saveError && <div className="text-sm font-bold text-red-700 sm:mr-auto">{saveError}</div>}
          {tried && problems.length === 0 && !saveEnabled && !onAccept && <div className="text-sm font-bold text-emerald-800 sm:mr-auto">All checks pass. Saving opens at switch-over.</div>}
          <button type="button" onClick={onClose} className="rounded-lg border-2 border-black px-5 py-2.5 text-sm font-bold text-black">Close</button>
          <button type="button" onClick={check} className="rounded-lg bg-orange-600 px-6 py-2.5 text-sm font-bold text-white">{onAccept ? acceptLabel : saveEnabled ? (saving ? "Saving…" : "Save") : "Check"}</button>
        </div>
      </div>
    </div>
  );
}
