import { useCallback, useEffect, useState } from "react";
import { ClipboardPaste, Copy, X } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";
import { MasterHeader } from "../components/MasterHeader";

// Task Tags Master: the tags the AI chooses from, and who gets the tasks of each tag
// (Assignees and Trackers). Kept deliberately bare: tag, people and three buttons, usable
// on a phone. "Unmapped Tags" is the same page, listing only tags without an assignee.
const TH = "border border-slate-500 px-2 py-2";
const TD = "border border-slate-400 px-2 py-2 align-middle";
const BTN = "rounded border-2 border-black px-3 py-2 text-xs font-black uppercase";
const BTN_MAIN = `${BTN} bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50`;
const BTN_PLAIN = `${BTN} bg-white text-black hover:bg-slate-100 disabled:opacity-50`;
type Person = { id: string; name: string };
type Tag = { id: string; name: string; description: string; otherNames: string[]; assignees?: Person[]; trackers?: Person[]; mappedBy?: string; waiting?: number };
type UserOption = { id: string; name: string; designation?: string };

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...getDataAuthHeaders(false), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as any)?.error || `Request failed (${response.status})`);
  return data as T;
}

const names = (list?: Person[]) => (list || []).map((person) => person.name).join(", ");
const plain = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

/** Finds the users named in pasted text (names separated by commas, semicolons, tabs or new lines). */
export function usersFromText(text: string, users: UserOption[]): { found: UserOption[]; unknown: string[] } {
  const found: UserOption[] = [];
  const unknown: string[] = [];
  for (const piece of text.split(/[,;\t\n\r]+/).map((part) => part.trim()).filter(Boolean)) {
    const wanted = plain(piece);
    const exact = users.filter((user) => plain(user.name) === wanted);
    const starts = users.filter((user) => plain(user.name).startsWith(wanted));
    const holds = users.filter((user) => plain(user.name).includes(wanted));
    // A partial name counts only when it points to one person.
    const match = exact[0] || (starts.length === 1 ? starts[0] : null) || (holds.length === 1 ? holds[0] : null);
    if (!match) unknown.push(piece);
    else if (!found.some((user) => user.id === match.id)) found.push(match);
  }
  return { found, unknown };
}

/**
 * One Assignees or Trackers cell, edited in place: type a name to add, click the cross to
 * remove, copy the names, or paste names copied from another cell or from a sheet.
 */
function PeopleCell({ label, people, users, onChange }: { label: string; people: Person[]; users: UserOption[]; onChange: (next: Person[]) => void }) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [note, setNote] = useState("");
  const chosen = new Set(people.map((person) => person.id));
  const matches = users.filter((user) => !chosen.has(user.id) && (!text.trim() || plain(`${user.name} ${user.designation || ""}`).includes(plain(text)))).slice(0, text.trim() ? 8 : 60);
  const add = (list: UserOption[]) => {
    const fresh = list.filter((user) => !chosen.has(user.id)).map((user) => ({ id: user.id, name: user.name }));
    if (fresh.length) onChange([...people, ...fresh]);
  };
  const pasteText = (value: string) => {
    const { found, unknown } = usersFromText(value, users);
    add(found);
    setText("");
    setNote(unknown.length ? `Not found: ${unknown.join(", ")}` : "");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(names(people)); setNote("Copied"); } catch { setNote("Copy is blocked by the browser"); }
    window.setTimeout(() => setNote(""), 1500);
  };
  const pasteFromClipboard = async () => {
    try { pasteText(await navigator.clipboard.readText()); } catch { setNote("Click in the box and press Ctrl+V"); }
  };
  return (
    // Fits whatever width the column has: names wrap above, then one line with the box and two buttons.
    <div className="w-full min-w-0 text-left">
      {people.length ? (
        <div className="mb-1 flex flex-wrap gap-1">
          {people.map((person) => (
            <span key={person.id} className="inline-flex max-w-full items-center gap-1 rounded border border-black bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-black">
              <span className="min-w-0 break-words">{person.name}</span>
              <button type="button" aria-label={`Remove ${person.name} from ${label}`} onClick={() => onChange(people.filter((entry) => entry.id !== person.id))} className="shrink-0 text-black hover:text-red-700"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex w-full min-w-0 items-center gap-1">
        <input
          value={text}
          aria-label={`Add ${label}`}
          placeholder="Add name"
          onChange={(event) => { setText(event.target.value); setNote(""); }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            window.setTimeout(() => setFocused(false), 150);
            // A name left typed in the box is not saved by itself: take it if it points to
            // one person, otherwise say so, so it is never mistaken for a saved name.
            if (!text.trim()) return;
            const { found } = usersFromText(text, users);
            if (found.length) { add(found); setText(""); setNote(""); }
            else setNote(`No user "${text.trim()}". Pick from the list.`);
          }}
          onPaste={(event) => {
            const value = event.clipboardData.getData("text");
            // Several names, or one complete name, are added straight away.
            if (/[,;\t\n]/.test(value) || usersFromText(value, users).found.length) { event.preventDefault(); pasteText(value); }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && text.trim() && matches.length) { event.preventDefault(); add([matches[0]]); setText(""); }
            if (event.key === "Backspace" && !text && people.length) onChange(people.slice(0, -1));
          }}
          className={`h-8 w-0 min-w-0 flex-1 rounded border px-1.5 text-xs text-black ${note.startsWith("No user") ? "border-red-700 bg-red-50" : "border-slate-400 bg-yellow-50"}`}
        />
        <button type="button" title="Copy these names" aria-label={`Copy ${label}`} disabled={!people.length} onClick={() => void copy()} className="shrink-0 rounded border border-black bg-white p-1.5 text-black hover:bg-slate-100 disabled:opacity-30"><Copy className="h-3.5 w-3.5" /></button>
        <button type="button" title="Paste copied names here" aria-label={`Paste ${label}`} onClick={() => void pasteFromClipboard()} className="shrink-0 rounded border border-black bg-white p-1.5 text-black hover:bg-slate-100"><ClipboardPaste className="h-3.5 w-3.5" /></button>
      </div>
      {focused && matches.length ? (
        <div className="mt-1 flex max-h-48 flex-col overflow-y-auto rounded border border-black bg-white">
          {matches.map((user) => (
            <button key={user.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { add([user]); setText(""); }} className="px-2 py-1 text-left text-xs text-black hover:bg-indigo-100">
              <span className="font-bold">{user.name}</span>{user.designation ? ` · ${user.designation}` : ""}
            </button>
          ))}
        </div>
      ) : null}
      {note ? <div className="mt-0.5 text-[11px] font-bold text-red-800">{note}</div> : null}
    </div>
  );
}

export function TaskTagsMaster({ unmappedOnly = false }: { unmappedOnly?: boolean }) {
  const [allTags, setTags] = useState<Tag[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canMap, setCanMap] = useState(false);
  const [tagRouting, setTagRouting] = useState(false);
  const [untagged, setUntagged] = useState(0);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<{ id: string; assigneeIds: string[]; trackerIds: string[]; find: string } | null>(null);
  const [edit, setEdit] = useState<{ id: string; name: string; description: string; otherNames: string } | null>(null);
  const [merge, setMerge] = useState<{ id: string; intoId: string } | null>(null);
  // Tags mapped during this visit stay on the Unmapped Tags page until it is opened again.
  const [touched, setTouched] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const data = await api<{ tags: Tag[]; canManage: boolean; canMap?: boolean; tagRouting?: boolean; untagged?: number; mappingError?: string }>("/api/task-tags");
      setTags(data.tags || []);
      setCanManage(Boolean(data.canManage));
      setCanMap(Boolean(data.canMap));
      setTagRouting(Boolean(data.tagRouting));
      setUntagged(Number(data.untagged || 0));
      setError(data.mappingError ? `Assignees and Trackers could not be loaded: ${data.mappingError}` : "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (canMap && !users.length) api<UserOption[]>("/api/tasks/users").then(setUsers).catch(() => undefined);
  }, [canMap, users.length]);

  // On the Unmapped Tags page, tags whose tasks are waiting come first. The order is fixed
  // when the page opens, so rows do not jump while they are being mapped.
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => {
    if (!unmappedOnly || order.length || !allTags.length) return;
    setOrder([...allTags].sort((a, b) => Number(b.waiting || 0) - Number(a.waiting || 0) || a.name.localeCompare(b.name)).map((tag) => tag.id));
  }, [unmappedOnly, order.length, allTags]);
  const place = (id: string) => { const index = order.indexOf(id); return index < 0 ? order.length : index; };
  // Search on top: tag, description, assignee or tracker name.
  const [search, setSearch] = useState("");
  const wantedText = search.trim().toLowerCase();
  const hit = (tag: Tag) => !wantedText || [tag.name, tag.description || "", ...(tag.assignees || []).map((person) => person.name), ...(tag.trackers || []).map((person) => person.name)].join(" ").toLowerCase().includes(wantedText);
  const tags = (unmappedOnly
    ? allTags.filter((tag) => !(tag.assignees || []).length || touched.includes(tag.id)).sort((a, b) => place(a.id) - place(b.id) || a.name.localeCompare(b.name))
    : allTags).filter(hit);
  // Cards with large buttons on any touch screen (a phone also when it asks for the
  // "desktop site") and on narrow windows; the table elsewhere.
  const [cards, setCards] = useState(() => typeof window !== "undefined" && (window.innerWidth < 768 || window.matchMedia?.("(pointer: coarse)").matches));
  useEffect(() => {
    const update = () => setCards(window.innerWidth < 768 || Boolean(window.matchMedia?.("(pointer: coarse)").matches));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const hasActions = canManage || canMap;
  // On a computer the Assignees and Trackers cells are edited in place, so the Action
  // column is only for Edit and Merge (System Admin).
  const tableActions = canManage;
  const closeAll = () => { setPeople(null); setEdit(null); setMerge(null); };
  const openMap = (tag: Tag) => { closeAll(); setPeople({ id: tag.id, assigneeIds: (tag.assignees || []).map((person) => person.id), trackerIds: (tag.trackers || []).map((person) => person.id), find: "" }); };
  const openEdit = (tag: Tag) => { closeAll(); setEdit({ id: tag.id, name: tag.name, description: tag.description || "", otherNames: (tag.otherNames || []).join(", ") }); };
  const openMerge = (tag: Tag) => { closeAll(); setMerge({ id: tag.id, intoId: "" }); };
  const setRole = (userId: string, role: "assignee" | "tracker") => {
    if (!people) return;
    const list = role === "assignee" ? "assigneeIds" : "trackerIds";
    const other = role === "assignee" ? "trackerIds" : "assigneeIds";
    const has = people[list].includes(userId);
    // Tapping the chosen role again clears it; a person is one or the other.
    setPeople({ ...people, [list]: has ? people[list].filter((id) => id !== userId) : [...people[list], userId], [other]: people[other].filter((id) => id !== userId) });
  };

  // Mapping straight in the table: shown at once, then saved; a failed save reloads the truth.
  const savePeople = async (tag: Tag, assignees: Person[], trackers: Person[]) => {
    const cleanTrackers = trackers.filter((person) => !assignees.some((entry) => entry.id === person.id));
    setTouched((list) => (list.includes(tag.id) ? list : [...list, tag.id]));
    setTags((list) => list.map((entry) => (entry.id === tag.id ? { ...entry, assignees, trackers: cleanTrackers, mappedBy: "" } : entry)));
    try {
      await api(`/api/task-tags/${encodeURIComponent(tag.id)}/people`, { assigneeIds: assignees.map((person) => person.id), trackerIds: cleanTrackers.map((person) => person.id) });
      setError("");
      if (unmappedOnly) await load();
    } catch (e) {
      setError((e as Error).message);
      await load();
    }
  };

  const act = async (url: string, body: unknown, after: () => void) => {
    setBusy(true);
    try {
      await api(url, body);
      after();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const assigneeCell = (tag: Tag) => (
    <>
      {names(tag.assignees)}
      {tag.mappedBy === "AI" && (tag.assignees || []).length ? <span title="Mapped by the AI. Open Map and save to confirm." className="ml-1.5 rounded border border-amber-700 bg-amber-100 px-1 text-[10px] font-black text-amber-900">AI</span> : null}
    </>
  );
  const actionButtons = (tag: Tag, grow = false) => (
    <div className={`flex gap-2 ${grow ? "" : "justify-center"}`}>
      {canMap && grow ? <button type="button" onClick={() => openMap(tag)} className={`${BTN_MAIN} ${grow ? "flex-1 py-3" : ""}`}>Map</button> : null}
      {canManage ? <button type="button" onClick={() => openEdit(tag)} className={`${BTN_PLAIN} ${grow ? "flex-1 py-3" : ""}`}>Edit</button> : null}
      {canManage ? <button type="button" disabled={allTags.length < 2} onClick={() => openMerge(tag)} className={`${BTN_PLAIN} ${grow ? "flex-1 py-3" : ""}`}>Merge</button> : null}
    </div>
  );
  const shownUsers = people
    ? users.filter((user) => people.assigneeIds.includes(user.id) || people.trackerIds.includes(user.id) || !people.find.trim() || `${user.name} ${user.designation || ""}`.toLowerCase().includes(people.find.trim().toLowerCase()))
    : [];
  const empty = loading ? "Loading…" : unmappedOnly ? "Every tag has an Assignee." : "No tags yet.";
  // A window over the page: full screen on a phone, a centred box on a computer.
  const WINDOW = "fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 sm:items-center sm:p-4";
  const BOX = "flex max-h-full w-full flex-col gap-3 overflow-hidden bg-white p-3 sm:rounded sm:border-2 sm:border-black";
  const INPUT = "h-11 w-full rounded border-2 border-black bg-yellow-50 px-2 text-base sm:h-9 sm:text-sm";

  return (
    <div className="space-y-3">
      <MasterHeader title={unmappedOnly ? "Unmapped Tags" : "Task Tags Master"}>
        {unmappedOnly && untagged ? <a href="#/tasks/untagged" className="hidden whitespace-nowrap text-xs font-black text-indigo-700 underline sm:inline">{untagged} untagged task{untagged === 1 ? "" : "s"}</a> : null}
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search tag or person" className="h-8 w-64 max-w-[45vw] rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
      </MasterHeader>
      {unmappedOnly && untagged ? <a href="#/tasks/untagged" className="text-xs font-black text-indigo-700 underline sm:hidden">{untagged} untagged task{untagged === 1 ? "" : "s"}</a> : null}
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {unmappedOnly && !tagRouting && !loading ? <div className="rounded border-2 border-black bg-amber-100 p-2 text-xs font-bold text-black">Assigning by tag is switched off on the server.</div> : null}

      {/* Phone: one card per tag, with large buttons. */}
      {cards ? (
      <div className="space-y-2">
        {tags.map((tag) => (
          <div key={tag.id} className="space-y-2 rounded border-2 border-black bg-white p-3 text-sm text-black">
            <div className="flex items-start justify-between gap-2">
              <div className="break-words text-base font-black">{tag.name}</div>
              {unmappedOnly && tag.waiting ? <span className="shrink-0 rounded border border-black px-1.5 text-xs font-black">{tag.waiting} waiting</span> : null}
            </div>
            {tag.description ? <div className="break-words text-sm">{tag.description}</div> : null}
            <div><span className="text-xs font-black uppercase">Assignees: </span>{assigneeCell(tag)}</div>
            <div><span className="text-xs font-black uppercase">Trackers: </span>{names(tag.trackers)}</div>
            {hasActions ? actionButtons(tag, true) : null}
          </div>
        ))}
        {!tags.length ? <div className="rounded border-2 border-black bg-white p-6 text-center text-sm font-bold text-black">{empty}</div> : null}
      </div>

      ) : (
      // Built from plain boxes, not a <table>: the app's shared table handling squeezes
      // columns that hold input boxes onto one line, which broke typing names here.
      <div className="overflow-x-auto border-2 border-black bg-white">
        <div role="table" className="grid min-w-[58rem] text-sm text-black" style={{ gridTemplateColumns: `minmax(8rem, 1fr) minmax(12rem, 2fr) minmax(15rem, 2fr) minmax(15rem, 2fr)${unmappedOnly ? " 6rem" : ""}${tableActions ? " 11rem" : ""}` }}>
          <div role="row" className="contents text-xs font-black uppercase">
            {["Tag", "Description", "Assignees", "Trackers", ...(unmappedOnly ? ["Tasks waiting"] : []), ...(tableActions ? ["Action"] : [])].map((heading) => (
              <div key={heading} role="columnheader" className={`${TH} flex items-center justify-center bg-slate-100 text-center`}>{heading}</div>
            ))}
          </div>
          {tags.map((tag) => (
            <div key={tag.id} role="row" className="contents">
              <div role="cell" className={`${TD} flex items-center justify-center text-center font-bold`}>{tag.name}</div>
              <div role="cell" className={`${TD} flex items-center`}>{tag.description}</div>
              <div role="cell" className={`${TD} min-w-0`}>
                {canMap ? (
                  <>
                    <PeopleCell label={`assignees of ${tag.name}`} people={tag.assignees || []} users={users} onChange={(next) => void savePeople(tag, next, (tag.trackers || []).filter((person) => !next.some((entry) => entry.id === person.id)))} />
                    {tag.mappedBy === "AI" && (tag.assignees || []).length ? <div className="mt-1"><span title="Mapped by the AI. Change anything here to confirm." className="rounded border border-amber-700 bg-amber-100 px-1 text-[10px] font-black text-amber-900">AI</span></div> : null}
                  </>
                ) : <span className="font-bold">{assigneeCell(tag)}</span>}
              </div>
              <div role="cell" className={`${TD} min-w-0`}>
                {canMap ? <PeopleCell label={`trackers of ${tag.name}`} people={tag.trackers || []} users={users} onChange={(next) => void savePeople(tag, (tag.assignees || []).filter((person) => !next.some((entry) => entry.id === person.id)), next)} /> : names(tag.trackers)}
              </div>
              {unmappedOnly ? <div role="cell" className={`${TD} flex items-center justify-center font-bold`}>{tag.waiting || ""}</div> : null}
              {tableActions ? <div role="cell" className={`${TD} flex items-center justify-center`}>{actionButtons(tag)}</div> : null}
            </div>
          ))}
          {!tags.length ? <div className="col-span-full px-3 py-8 text-center text-sm font-bold text-black">{empty}</div> : null}
        </div>
      </div>
      )}

      {people ? (
        <div className={WINDOW} onClick={closeAll}>
          <div className={`${BOX} sm:max-w-2xl`} onClick={(event) => event.stopPropagation()}>
            <div className="break-words text-sm font-black uppercase text-black">{allTags.find((tag) => tag.id === people.id)?.name}</div>
            {allTags.find((tag) => tag.id === people.id)?.description ? <div className="break-words text-sm text-black">{allTags.find((tag) => tag.id === people.id)?.description}</div> : null}
            <input value={people.find} onChange={(event) => setPeople({ ...people, find: event.target.value })} placeholder="Find a user…" className={INPUT} />
            <div className="min-h-0 flex-1 divide-y divide-slate-300 overflow-y-auto border border-slate-400">
              {shownUsers.map((user) => {
                const isAssignee = people.assigneeIds.includes(user.id);
                const isTracker = people.trackerIds.includes(user.id);
                return (
                  <div key={user.id} className="flex items-center gap-2 px-2 py-2 text-black">
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-sm font-bold">{user.name}</div>
                      {user.designation ? <div className="break-words text-xs">{user.designation}</div> : null}
                    </div>
                    <button type="button" aria-pressed={isAssignee} onClick={() => setRole(user.id, "assignee")} className={`${BTN} min-w-[5.5rem] py-3 sm:py-2 ${isAssignee ? "bg-indigo-600 text-white" : "bg-white text-black"}`}>Assignee</button>
                    <button type="button" aria-pressed={isTracker} onClick={() => setRole(user.id, "tracker")} className={`${BTN} min-w-[5.5rem] py-3 sm:py-2 ${isTracker ? "bg-emerald-600 text-white" : "bg-white text-black"}`}>Tracker</button>
                  </div>
                );
              })}
              {!shownUsers.length ? <div className="p-4 text-center text-sm font-bold text-black">{users.length ? "No user found." : "Loading users…"}</div> : null}
            </div>
            <div className="text-xs font-bold text-black">{people.assigneeIds.length} assignee{people.assigneeIds.length === 1 ? "" : "s"} · {people.trackerIds.length} tracker{people.trackerIds.length === 1 ? "" : "s"}{!people.assigneeIds.length && people.trackerIds.length ? " · choose at least one assignee" : ""}</div>
            <div className="flex gap-2">
              <button type="button" disabled={busy || (!people.assigneeIds.length && people.trackerIds.length > 0)} onClick={() => void act(`/api/task-tags/${encodeURIComponent(people.id)}/people`, { assigneeIds: people.assigneeIds, trackerIds: people.trackerIds }, closeAll)} className={`${BTN_MAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Save</button>
              <button type="button" onClick={closeAll} className={`${BTN_PLAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}

      {edit ? (
        <div className={WINDOW} onClick={closeAll}>
          <div className={`${BOX} sm:max-w-xl`} onClick={(event) => event.stopPropagation()}>
            <div className="text-sm font-black uppercase text-black">Edit tag</div>
            <input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} placeholder="Tag name (1 to 4 words, no numbers)" className={INPUT} />
            <input value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} placeholder="When should this tag be used?" className={INPUT} />
            <input value={edit.otherNames} onChange={(event) => setEdit({ ...edit, otherNames: event.target.value })} placeholder="Other names, separated by commas" className={INPUT} />
            <div className="flex gap-2">
              <button type="button" disabled={busy || !edit.name.trim()} onClick={() => void act(`/api/task-tags/${encodeURIComponent(edit.id)}`, { name: edit.name, description: edit.description, otherNames: edit.otherNames.split(",").map((value) => value.trim()).filter(Boolean) }, closeAll)} className={`${BTN_MAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Save</button>
              <button type="button" onClick={closeAll} className={`${BTN_PLAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}

      {merge ? (
        <div className={WINDOW} onClick={closeAll}>
          <div className={`${BOX} sm:max-w-xl`} onClick={(event) => event.stopPropagation()}>
            <div className="break-words text-sm font-black uppercase text-black">Merge "{allTags.find((tag) => tag.id === merge.id)?.name}" into</div>
            <select value={merge.intoId} onChange={(event) => setMerge({ ...merge, intoId: event.target.value })} className={INPUT}>
              <option value="">Choose the tag to keep…</option>
              {allTags.filter((tag) => tag.id !== merge.id).map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </select>
            <div className="text-xs text-black">Its tasks move to the chosen tag and this tag is removed. This cannot be undone.</div>
            <div className="flex gap-2">
              <button type="button" disabled={busy || !merge.intoId} onClick={() => void act(`/api/task-tags/${encodeURIComponent(merge.id)}/merge`, { intoId: merge.intoId }, closeAll)} className={`${BTN_MAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Merge</button>
              <button type="button" onClick={closeAll} className={`${BTN_PLAIN} flex-1 py-3 sm:flex-none sm:py-2`}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
