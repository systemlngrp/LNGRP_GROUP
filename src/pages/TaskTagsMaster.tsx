import { useCallback, useEffect, useState } from "react";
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

  // On the Unmapped Tags page, tags whose tasks are waiting come first.
  const tags = unmappedOnly
    ? allTags.filter((tag) => !(tag.assignees || []).length).sort((a, b) => Number(b.waiting || 0) - Number(a.waiting || 0) || a.name.localeCompare(b.name))
    : allTags;
  const hasActions = canManage || canMap;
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
      {canMap ? <button type="button" onClick={() => openMap(tag)} className={`${BTN_MAIN} ${grow ? "flex-1 py-3" : ""}`}>Map</button> : null}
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
        {unmappedOnly && untagged ? <a href="#/tasks/untagged" className="text-xs font-black text-indigo-700 underline">{untagged} untagged task{untagged === 1 ? "" : "s"}</a> : null}
      </MasterHeader>
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {unmappedOnly && !tagRouting && !loading ? <div className="rounded border-2 border-black bg-amber-100 p-2 text-xs font-bold text-black">Assigning by tag is switched off on the server.</div> : null}

      {/* Phone: one card per tag, with large buttons. */}
      <div className="space-y-2 md:hidden">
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

      {/* Computer: a plain table. */}
      <div className="hidden overflow-x-auto border-2 border-black bg-white md:block">
        <table className="min-w-full border-collapse text-sm text-black">
          <thead className="bg-slate-100 text-xs font-black uppercase">
            <tr>
              <th className={TH}>Tag</th>
              <th className={TH}>Description</th>
              <th className={TH}>Assignees</th>
              <th className={TH}>Trackers</th>
              {unmappedOnly ? <th className={TH}>Tasks waiting</th> : null}
              {hasActions ? <th className={TH}>Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {tags.map((tag) => (
              <tr key={tag.id}>
                <td className={TD}>{tag.name}</td>
                <td className={TD} style={{ textAlign: "left", fontWeight: 400 }}>{tag.description}</td>
                <td className={TD}>{assigneeCell(tag)}</td>
                <td className={TD} style={{ fontWeight: 400 }}>{names(tag.trackers)}</td>
                {unmappedOnly ? <td className={TD}>{tag.waiting || ""}</td> : null}
                {hasActions ? <td className={TD}>{actionButtons(tag)}</td> : null}
              </tr>
            ))}
            {!tags.length ? <tr><td colSpan={4 + (unmappedOnly ? 1 : 0) + (hasActions ? 1 : 0)} className="border border-slate-400 px-3 py-8 text-center text-sm font-bold text-black">{empty}</td></tr> : null}
          </tbody>
        </table>
      </div>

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
