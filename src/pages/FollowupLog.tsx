import { useEffect, useState, type ReactNode } from "react";
import { Mail, MapPin, MessageCircle, Phone, Plus, Trash2, X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../auth/AuthContext";
import { targetApi } from "../lib/companyTargets";
import { indiaToday, ui } from "./salesDash";

// Follow-up Log (owner, 18-Dec-2026): a child table of the company (companyfollowuplog), many entries per company.
// Opened from All Company Details. Newest first; only the person who logged an entry can remove it.

export type LogEntry = { id: number; followDate: string; type: string; contactPerson?: string | null; notes: string; nextDate?: string | null; loggedBy?: string; loggedAt?: string; promisedAmount?: number | string | null; promisedDate?: string | null };
export type LogSummary = { key: string; lastDate: string; lastType: string; nextDate?: string | null; entries: number; lastNotes?: string; lastBy?: string; lastAt?: string; lastContact?: string | null; promisedAmount?: number | string | null; promisedDate?: string | null };

const TYPES = ["Call", "Email", "Visit", "WhatsApp"] as const;
const typeIcon: Record<string, ReactNode> = { Call: <Phone size={13} />, Email: <Mail size={13} />, Visit: <MapPin size={13} />, WhatsApp: <MessageCircle size={13} /> };
const typeTone: Record<string, string> = { Call: "bg-sky-100 text-sky-800", Email: "bg-violet-100 text-violet-800", Visit: "bg-amber-100 text-amber-900", WhatsApp: "bg-emerald-100 text-emerald-800" };
export const showDate = (value?: string | null) => (value ? value.split("-").reverse().join("-") : "—");
/** Time an entry was saved, in India time (loggedAt is stored in UTC). */
export const showTime = (iso?: string | null) => { if (!iso) return ""; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true }); };
export const showRupees = (value: unknown) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

export function FollowupLog({ company, rowKey, contact, onClose, onChanged }: { company: string; rowKey: string; contact?: string; onClose: () => void; onChanged: () => void }) {
  const { user } = useAuth();
  const me = String(user?.name || user?.userId || user?.email || "");
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const blank = { followDate: indiaToday(), type: "Call", contactPerson: contact || "", notes: "", nextDate: "", promised: false, promisedAmount: "", promisedDate: "" };
  const [form, setForm] = useState(blank);

  function load() {
    setError("");
    targetApi(`/api/company-followup-log?${new URLSearchParams({ key: rowKey })}`)
      .then((body) => { setEntries(body.rows); if (!body.rows.length) setAdding(true); })
      .catch((e) => setError((e as Error).message));
  }
  useEffect(load, [rowKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function add() {
    setBusy(true); setError("");
    try {
      const { promised, ...rest } = form;
      await targetApi("/api/company-followup-log", { key: rowKey, company, ...rest, promisedAmount: promised ? rest.promisedAmount : "", promisedDate: promised ? rest.promisedDate : "" });
      setForm({ ...blank, contactPerson: form.contactPerson }); setAdding(false); load(); onChanged();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function remove(entry: LogEntry) {
    if (!window.confirm(`Remove the ${entry.type} entry of ${showDate(entry.followDate)}?`)) return;
    setBusy(true); setError("");
    try { await targetApi("/api/company-followup-log/delete", { id: entry.id }); load(); onChanged(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside role="dialog" aria-label={`Follow-up log of ${company}`} className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wide text-violet-700">Follow-up log</div>
            <h3 className="truncate text-lg font-extrabold text-slate-900">{company}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {error ? <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">{error}</div> : null}

          {adding ? (
            <div className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/50 p-4">
              <div className="grid grid-cols-2 gap-3">
                <label><span className={ui.label}>Date</span><input type="date" value={form.followDate} max={indiaToday()} onChange={(e) => setForm({ ...form, followDate: e.target.value })} className={ui.input} /></label>
                <label><span className={ui.label}>Person contacted</span><input type="text" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} className={ui.input} /></label>
              </div>
              <div><span className={ui.label}>Type</span>
                <div className="flex flex-wrap gap-2">{TYPES.map((t) => (
                  <button key={t} type="button" onClick={() => setForm({ ...form, type: t })}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold ${form.type === t ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>{typeIcon[t]}{t}</button>
                ))}</div>
              </div>
              <label className="block"><span className={ui.label}>What was discussed</span>
                <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-200" /></label>
              <label className="block w-1/2"><span className={ui.label}>Next follow-up</span><input type="date" value={form.nextDate} min={form.followDate} onChange={(e) => setForm({ ...form, nextDate: e.target.value })} className={ui.input} /></label>
              <div><span className={ui.label}>Payment promised?</span>
                <div className="flex gap-2">{([[false, "No"], [true, "Yes"]] as const).map(([value, label]) => (
                  <button key={label} type="button" onClick={() => setForm({ ...form, promised: value, promisedDate: value && !form.promisedDate ? form.nextDate : form.promisedDate })}
                    className={`h-9 rounded-lg border px-4 text-sm font-semibold ${form.promised === value ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>{label}</button>
                ))}</div>
              </div>
              {form.promised ? <div className="grid grid-cols-2 gap-3">
                <label><span className={ui.label}>Amount (₹)</span><input type="number" min="1" inputMode="numeric" value={form.promisedAmount} onChange={(e) => setForm({ ...form, promisedAmount: e.target.value })} className={ui.input} /></label>
                <label><span className={ui.label}>Promised for</span><input type="date" value={form.promisedDate} min={form.followDate} onChange={(e) => setForm({ ...form, promisedDate: e.target.value })} className={ui.input} /></label>
              </div> : null}
              <div className="flex justify-end gap-2">
                {entries?.length ? <button type="button" onClick={() => setAdding(false)} className="h-10 rounded-lg px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button> : null}
                <button type="button" onClick={add} disabled={busy || !form.notes.trim() || (form.promised && (!(Number(form.promisedAmount) > 0) || !form.promisedDate))} className="h-10 rounded-lg bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-40">Save follow-up</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700"><Plus size={15} /> Add follow-up</button>
          )}

          {entries === null ? <div className="flex justify-center py-10"><Spinner /></div> : !entries.length ? (
            <p className="py-6 text-center text-sm font-medium text-slate-700">No follow-ups logged yet.</p>
          ) : (
            <ol className="relative space-y-3 border-l-2 border-slate-200 pl-4">
              {entries.map((entry, index) => (
                <li key={entry.id} className="relative">
                  <span className="absolute -left-[23px] top-3 h-3 w-3 rounded-full border-2 border-white bg-violet-500" />
                  <div className="rounded-xl border border-slate-200 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${typeTone[entry.type] || "bg-slate-100 text-slate-800"}`}>{typeIcon[entry.type]}{entry.type}</span>
                        <span className="text-sm font-bold text-slate-900">{showDate(entry.followDate)}</span>
                        {index === 0 ? <span className="rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white">Last</span> : null}
                        {entry.contactPerson ? <span className="text-sm text-slate-700">with {entry.contactPerson}</span> : null}
                      </div>
                      {entry.loggedBy === me ? <button type="button" onClick={() => remove(entry)} disabled={busy} title="Remove" aria-label="Remove entry" className="text-slate-500 hover:text-rose-700"><Trash2 size={14} /></button> : null}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-900">{entry.notes}</p>
                    {entry.promisedAmount ? <div className="mt-2 inline-flex rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">Promised {showRupees(entry.promisedAmount)} by {showDate(entry.promisedDate)}</div> : null}
                    <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs font-medium text-slate-700">
                      <span>{entry.nextDate ? <>Next: <b className="text-slate-900">{showDate(entry.nextDate)}</b></> : "No next date"}</span>
                      <span>By {entry.loggedBy || "—"}{entry.loggedAt ? ` · ${showTime(entry.loggedAt)}` : ""}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
