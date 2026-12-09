import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen } from "lucide-react";
import { useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import type { Company } from "../types";

// AI Knowledge Base (owner, 9-Dec-2026): staff notes the AI follows when it reads order,
// schedule and revised-PO mails. Open to Admin and to users given this menu.

type Note = { id: string; companyId: string; partyName: string; topic: string; note: string; active: string; addedBy: string; addedAt: string; updatedBy: string; updatedAt: string };
type Draft = { companyId: string; topic: string; note: string; active: string };

const blank: Draft = { companyId: "", topic: "", note: "", active: "Yes" };
const token = () => localStorage.getItem("authToken") || "";
const when = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

export function AiKnowledgeBase() {
  const [companies] = useData<Company>("companies", []);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<Draft>(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");

  const parties = useMemo(() => [...companies].filter((company) => String((company as any).active || "Yes") !== "No").sort((a, b) => String(a.name).localeCompare(String(b.name))), [companies]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/ai-knowledge", { headers: { Authorization: `Bearer ${token()}` } });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Unable to load the notes.");
      setNotes(Array.isArray(data) ? data : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft.note.trim()) return setError("Write the note.");
    setBusy(true);
    setError("");
    try {
      const response = await fetch(editId ? `/api/ai-knowledge/${encodeURIComponent(editId)}` : "/api/ai-knowledge", { method: editId ? "PUT" : "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` }, body: JSON.stringify(draft) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Unable to save the note.");
      setMessage(editId ? "Note updated." : "Note added. The AI follows it from the next mail.");
      setDraft(blank);
      setEditId(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (note: Note) => {
    if (!window.confirm(`Delete this note?\n\n${note.note.slice(0, 200)}`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/ai-knowledge/${encodeURIComponent(note.id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) throw new Error("Unable to delete the note.");
      setMessage("Note deleted.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return notes.filter((note) => words.every((word) => `${note.partyName} ${note.topic} ${note.note}`.toLowerCase().includes(word)));
  }, [notes, search]);

  // Bullet notes, grouped by party ("All parties" first). Edit opens the note in place.
  const groups = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const note of shown) {
      const key = note.partyName || "";
      map.set(key, [...(map.get(key) || []), note]);
    }
    return [...map.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  }, [shown]);

  const toggle = async (note: Note) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/ai-knowledge/${encodeURIComponent(note.id)}`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` }, body: JSON.stringify({ companyId: note.companyId, topic: note.topic, note: note.note, active: note.active === "Yes" ? "No" : "Yes" }) });
      if (!response.ok) throw new Error("Unable to change the note.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const partySelect = (value: string, onChange: (value: string) => void) => (
    <label className="flex items-center gap-2 text-sm font-bold text-black">
      Party (optional)
      <select value={value} onChange={(event) => onChange(event.target.value)} className="rounded border-2 border-black bg-white px-2 py-1.5 text-sm font-semibold">
      <option value="">No party (applies to all)</option>
      {parties.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select>
    </label>
  );
  const editor = (
    <div className="space-y-2">
      <textarea autoFocus value={draft.note} onChange={(event) => setDraft((prev) => ({ ...prev, note: event.target.value }))} rows={2} maxLength={4000} placeholder="Write a note the AI must follow, e.g. Delivery at Pacharia = EMAMI LIMITED-(PACHARIA)" className="block w-full rounded border-2 border-black bg-white px-2 py-1.5 text-sm font-semibold" />
      <div className="flex flex-wrap items-center gap-2">
        {partySelect(draft.companyId, (companyId) => setDraft((prev) => ({ ...prev, companyId })))}
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded bg-rose-700 px-4 py-1.5 text-sm font-bold text-white disabled:opacity-50">{busy ? <Spinner size={14} className="text-white" /> : editId ? "Save" : "Add note"}</button>
        {editId ? <button type="button" onClick={() => { setEditId(null); setDraft(blank); }} className="rounded border-2 border-black bg-white px-3 py-1 text-sm font-bold">Cancel</button> : null}
      </div>
    </div>
  );

  return (
    <div className="w-full max-w-5xl space-y-4">
      <div className="border-b border-black pb-3">
        <h2 className="flex items-center gap-2 text-xl font-bold uppercase tracking-tight text-black"><BookOpen className="h-6 w-6 text-rose-700" /> AI Knowledge Base</h2>
        <p className="mt-1 text-xs font-semibold text-black">Notes the AI reads before it punches orders, schedules and revised POs from mail and WhatsApp. Choosing a party is optional: a note with no party applies to every party. Switch a note off to pause it.</p>
      </div>
      {message ? <div role="status" className="rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-900">{message}</div> : null}
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 px-4 py-2 text-sm font-bold text-red-700">{error}</div> : null}

      {!editId && <div className="rounded border-2 border-rose-700 bg-rose-50 p-3">{editor}</div>}

      {notes.length > 5 && <input type="text" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search notes" className="w-full rounded border-2 border-black bg-white px-3 py-2 text-sm sm:w-72" />}

      {loading ? <div className="flex justify-center p-6"><Spinner size={20} /></div> : groups.length === 0 ? (
        <div className="rounded border border-dashed border-black bg-white p-6 text-center text-sm font-semibold text-black">No notes yet. Add the first one above.</div>
      ) : (
        <div className="space-y-4">
          {groups.map(([party, list]) => (
            <section key={party || "all"}>
              <h3 className="mb-1 text-sm font-black uppercase text-rose-800">{party || "All parties"}</h3>
              <ul className="list-disc space-y-1.5 pl-6 marker:text-rose-700">
                {list.map((note) => (
                  <li key={note.id} className="text-sm text-black">
                    {editId === note.id ? <div className="rounded border-2 border-sky-600 bg-sky-50 p-2">{editor}</div> : (
                      <div className="flex flex-wrap items-start gap-2">
                        <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words font-semibold ${note.active === "Yes" ? "" : "text-black/50 line-through"}`}>{note.topic ? <b>{note.topic}: </b> : null}{note.note}</span>
                        <span className="text-[10px] font-semibold text-black/70">{note.updatedBy || note.addedBy} • {when(note.updatedAt || note.addedAt)}</span>
                        <button type="button" role="switch" aria-checked={note.active === "Yes"} title={note.active === "Yes" ? "On: the AI follows it" : "Off: the AI ignores it"} disabled={busy} onClick={() => void toggle(note)} className={`relative h-5 w-9 shrink-0 rounded-full transition ${note.active === "Yes" ? "bg-emerald-600" : "bg-red-300"}`}>
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${note.active === "Yes" ? "left-[18px]" : "left-0.5"}`} />
                        </button>
                        <button type="button" onClick={() => { setEditId(note.id); setDraft({ companyId: note.companyId, topic: note.topic, note: note.note, active: note.active }); setMessage(""); }} className="text-[11px] font-bold text-sky-700 underline">Edit</button>
                        <button type="button" disabled={busy} onClick={() => void remove(note)} className="text-[11px] font-bold text-red-700 underline disabled:opacity-50">Delete</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
