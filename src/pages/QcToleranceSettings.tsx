import React, { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { Spinner } from "../components/Spinner";
import {
  BOARDLINE_PARAMS,
  DEFAULT_QC_TOLERANCES,
  PLY_GROUPS,
  PRINTING_PARAMS,
  fetchQcTolerances,
  saveQcTolerances,
  type QcTolerances,
} from "../lib/qcTolerances";

// Boardline QC Settings / Printing QC Settings (owner, 7-Dec-2026): the ± tolerance behind each
// System Auto-Correction warning. Admin changes them; everyone else sees them read-only.
// A blank box means no warning for that case.

type Kind = "boardline" | "printing";

const PLY_LABEL: Record<string, string> = { "3": "3 Ply", "5": "5 Ply", "7+": "7 Ply & above" };

function ToleranceInput({ value, disabled, onChange }: { value: number | null; disabled: boolean; onChange: (value: number | null) => void }) {
  return (
    <div className="flex items-center justify-center gap-1">
      <span className="font-bold text-slate-500">±</span>
      <input
        type="number"
        min={0}
        step="0.1"
        value={value === null ? "" : value}
        disabled={disabled}
        placeholder="No check"
        onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
        className="w-24 rounded border-2 border-black bg-yellow-50 px-2 py-1 text-center text-sm font-bold disabled:border-slate-300 disabled:bg-slate-100"
      />
    </div>
  );
}

function QcToleranceSettings({ kind }: { kind: Kind }) {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [values, setValues] = useState<QcTolerances>(DEFAULT_QC_TOLERANCES);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetchQcTolerances().then(setValues).catch((err) => setError((err as Error).message)).finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true); setError(""); setMessage("");
    try {
      setValues(await saveQcTolerances(values));
      setMessage("Saved. New QC checks use these tolerances.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const title = kind === "boardline" ? "Boardline QC Settings" : "Printing QC Settings";
  const th = "border border-black px-3 py-2 text-xs font-black uppercase";
  const td = "border border-black px-3 py-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="rounded bg-blue-900 px-4 py-3 text-white">
        <h2 className="text-xl font-bold uppercase tracking-tight">{title}</h2>
        <p className="mt-1 text-xs font-semibold text-blue-100">± tolerance for each System Auto-Correction warning. A blank box = no warning for that case.</p>
      </div>
      {!isAdmin ? <div className="rounded border-2 border-amber-600 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">Only Admin can change these settings.</div> : null}
      {message ? <div role="status" className="rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-900">{message}</div> : null}
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 px-4 py-2 text-sm font-bold text-red-700">{error}</div> : null}

      {loading ? <div className="flex h-24 items-center justify-center"><Spinner size={22} /></div> : (
        <div className="overflow-x-auto rounded border border-black bg-white">
          {kind === "boardline" ? (
            <table className="min-w-full border-collapse">
              <thead className="bg-blue-700 text-white">
                <tr>
                  <th className={th}>Parameter</th>
                  <th className={th}>Checks</th>
                  {PLY_GROUPS.map((group) => <th key={group} className={th}>{PLY_LABEL[group]}</th>)}
                </tr>
              </thead>
              <tbody>
                {BOARDLINE_PARAMS.map((param) => (
                  <tr key={param.key} className="odd:bg-white even:bg-slate-50">
                    <td className={`${td} font-bold`}>{param.label}{param.unit ? <span className="font-normal text-slate-500"> ({param.unit})</span> : null}</td>
                    <td className={`${td} text-slate-600`}>{param.note}</td>
                    {PLY_GROUPS.map((group) => (
                      <td key={group} className={td}>
                        <ToleranceInput
                          value={values.boardline[param.key]?.[group] ?? null}
                          disabled={!isAdmin || saving}
                          onChange={(value) => setValues((prev) => ({ ...prev, boardline: { ...prev.boardline, [param.key]: { ...prev.boardline[param.key], [group]: value } } }))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="min-w-full border-collapse">
              <thead className="bg-blue-700 text-white">
                <tr>
                  <th className={th}>Parameter</th>
                  <th className={th}>Checks</th>
                  <th className={th}>Tolerance (all items)</th>
                </tr>
              </thead>
              <tbody>
                {PRINTING_PARAMS.map((param) => (
                  <tr key={param.key} className="odd:bg-white even:bg-slate-50">
                    <td className={`${td} font-bold`}>{param.label}{param.unit ? <span className="font-normal text-slate-500"> ({param.unit})</span> : null}</td>
                    <td className={`${td} text-slate-600`}>{param.note}</td>
                    <td className={td}>
                      <ToleranceInput
                        value={values.printing[param.key] ?? null}
                        disabled={!isAdmin || saving}
                        onChange={(value) => setValues((prev) => ({ ...prev, printing: { ...prev.printing, [param.key]: value } }))}
                      />
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50">
                  <td className={`${td} font-bold`}>Printing Colour 1 / 2</td>
                  <td className={`${td} text-slate-600`} colSpan={2}>Exact match with the standard colour (no tolerance).</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      {isAdmin ? (
        <div className="flex justify-end">
          <button type="button" disabled={saving || loading} onClick={() => void save()} className="inline-flex items-center gap-2 rounded bg-emerald-600 px-6 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? <Spinner size={14} className="text-white" /> : null} Save</button>
        </div>
      ) : null}
    </div>
  );
}

export function BoardlineQcSettings() {
  return <QcToleranceSettings kind="boardline" />;
}

export function PrintingQcSettings() {
  return <QcToleranceSettings kind="printing" />;
}
