import { useCallback, useEffect, useState } from "react";
import { getDataAuthHeaders } from "../hooks/useData";
import { MasterHeader } from "../components/MasterHeader";

// Task Tags Master: the tags the AI chooses from when it reads a mail. The AI adds a tag
// only when none fits; the System Admin can rename, describe and merge them.
type AiStatus = { total: number; read: number; failed: number; waiting: number; lastReadAt: string | null; lastError: string; lastErrorAt: string | null; from: string | null; perMinute: number };
const TH = "border border-slate-500 px-2 py-2";
const TD = "border border-slate-400 px-2 py-2 align-top";
const fmtDateTime = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
type Person = { id: string; name: string };
type Tag = { id: string; name: string; description: string; otherNames: string[]; createdBy: string; createdReason: string; isNew: boolean; createdAt: string; usedIn: number; assignees?: Person[]; trackers?: Person[]; mappedBy?: string; waiting?: number; oldestWaiting?: string };
type UserOption = { id: string; name: string; designation?: string };

const fmtDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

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

// unmappedOnly: the "Unmapped Tags" page, listing only tags that have no assignee yet.
export function TaskTagsMaster({ unmappedOnly = false }: { unmappedOnly?: boolean }) {
  const [allTags, setTags] = useState<Tag[]>([]);
  const [canMap, setCanMap] = useState(false);
  const [tagRouting, setTagRouting] = useState(false);
  const [untagged, setUntagged] = useState(0);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [people, setPeople] = useState<{ id: string; assigneeIds: string[]; trackerIds: string[]; find: string } | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [aiOn, setAiOn] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; name: string; description: string; otherNames: string } | null>(null);
  const [merge, setMerge] = useState<{ id: string; intoId: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ tags: Tag[]; canManage: boolean; canMap?: boolean; tagRouting?: boolean; untagged?: number; mappingError?: string; aiOn: boolean; aiStatus: AiStatus | null }>("/api/task-tags");
      setCanMap(Boolean(data.canMap));
      if (data.mappingError) setError(`Assignees and Trackers could not be loaded: ${data.mappingError}`);
      setTagRouting(Boolean(data.tagRouting));
      setUntagged(Number(data.untagged || 0));
      setAiStatus(data.aiStatus || null);
      setTags(data.tags || []);
      setCanManage(Boolean(data.canManage));
      setAiOn(Boolean(data.aiOn));
      if (!data.mappingError) setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // The AI works through tasks every minute: keep the numbers fresh while this page is open.
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (canMap && !users.length) api<UserOption[]>("/api/tasks/users").then(setUsers).catch(() => undefined);
  }, [canMap, users.length]);
  // Tags whose tasks are waiting come first on the Unmapped Tags page.
  const tags = unmappedOnly
    ? allTags.filter((tag) => !(tag.assignees || []).length).sort((a, b) => Number(b.waiting || 0) - Number(a.waiting || 0) || a.name.localeCompare(b.name))
    : allTags;
  const showPeople = tagRouting || allTags.some((tag) => (tag.assignees || []).length);
  const columns = 4 + (showPeople ? 3 : 0) + (canManage || canMap ? 1 : 0);
  const togglePerson = (list: "assigneeIds" | "trackerIds", userId: string) => {
    if (!people) return;
    const other = list === "assigneeIds" ? "trackerIds" : "assigneeIds";
    const has = people[list].includes(userId);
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

  return (
    <div className="space-y-4">
      <MasterHeader title={unmappedOnly ? "Unmapped Tags" : "Task Tags Master"}>
        <span className="text-xs font-bold text-black">{tags.length} tag{tags.length === 1 ? "" : "s"}{aiStatus ? "" : ` · AI tagging is ${aiOn ? "on" : "off"}`}</span>
      </MasterHeader>
      {unmappedOnly ? (
        <div className="text-xs text-black">
          These tags have no Assignee yet, so their tasks are held back and nobody sees them. Click Map, choose who gets the work, and the waiting tasks go to those people at once.
          {untagged ? <> <a href="/tasks/untagged" className="font-black text-indigo-700 underline">{untagged} untagged task{untagged === 1 ? "" : "s"}</a> also need a tag.</> : null}
        </div>
      ) : (
        <div className="text-xs text-black">
          The AI picks tags from this list for every new task and adds a tag only when none fits by meaning.
          {tagRouting ? " A task goes to the Assignees and Trackers of its tags, not to whoever received the mail." : ""}
          {canManage ? " Rename a tag, or merge two that mean the same; the old name is kept as an other name so the AI keeps recognising it." : " Only the System Admin can rename or merge tags."}
        </div>
      )}
      {!tagRouting && unmappedOnly && !loading ? <div className="rounded border-2 border-black bg-amber-100 p-2 text-xs font-bold text-black">Assigning by tag is switched off on the server (it needs AI tagging on).</div> : null}
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}

      {aiStatus ? (
        <div className="space-y-1 border-2 border-black bg-white p-3 text-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span><span className="font-black">AI tagging:</span> {aiOn ? "On" : "Off"}</span>
            <span><span className="font-black">Read:</span> {aiStatus.read} of {aiStatus.total} tasks</span>
            <span><span className="font-black">Waiting:</span> {aiStatus.waiting}</span>
            <span><span className="font-black">Failed:</span> {aiStatus.failed}</span>
            <span><span className="font-black">Last read:</span> {fmtDateTime(aiStatus.lastReadAt) || "Not yet"}</span>
            <span><span className="font-black">Speed:</span> up to {aiStatus.perMinute} a minute</span>
            {aiStatus.from ? <span><span className="font-black">Mails from:</span> {fmtDate(aiStatus.from)}</span> : null}
          </div>
          {aiStatus.lastError ? <div className="text-xs font-bold text-red-800">Last problem ({fmtDateTime(aiStatus.lastErrorAt)}): {aiStatus.lastError}</div> : null}
          {!aiOn ? <div className="text-xs text-black">AI tagging is switched off on the server (MAIL_AI).</div> : null}
        </div>
      ) : null}

      <div className="overflow-x-auto border-2 border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100 text-xs font-black uppercase">
            <tr>
              <th className={TH}>Tag</th>
              {showPeople ? <th className={TH}>Assignees</th> : null}
              {showPeople ? <th className={TH}>Trackers</th> : null}
              {showPeople ? <th className={TH}>Tasks waiting</th> : null}
              <th className={TH}>Other names</th>
              <th className={TH}>Created</th>
              <th className={TH}>Used in</th>
              {canManage || canMap ? <th className={TH}>Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {tags.map((tag) => (
              <tr key={tag.id}>
                <td className={TD}>
                  {tag.name}
                  {tag.isNew ? <span className="ml-2 rounded border border-amber-700 bg-amber-100 px-1.5 text-[11px] font-black text-amber-900">New</span> : null}
                </td>
                {showPeople ? (
                  <td className={TD}>
                    {(tag.assignees || []).map((person) => person.name).join(", ") || <span className="rounded border border-red-700 bg-red-50 px-1.5 text-[11px] font-black text-red-800">Not mapped</span>}
                    {tag.mappedBy === "AI" ? <div><span className="rounded border border-amber-700 bg-amber-100 px-1.5 text-[11px] font-black text-amber-900">Mapped by AI · please check</span></div> : null}
                  </td>
                ) : null}
                {showPeople ? <td className={TD} style={{ fontWeight: 400 }}>{(tag.trackers || []).map((person) => person.name).join(", ")}</td> : null}
                {showPeople ? <td className={TD}>{tag.waiting ? <>{tag.waiting}<div className="text-[11px] font-normal">oldest {fmtDate(tag.oldestWaiting)}</div></> : ""}</td> : null}
                <td className={TD} style={{ fontWeight: 400 }}>{tag.otherNames.join(", ")}</td>
                <td className={TD} style={{ fontWeight: 400 }}>{tag.createdBy} · {fmtDate(tag.createdAt)}</td>
                <td className={TD}>{tag.usedIn}</td>
                {canManage || canMap ? (
                  <td className={TD}>
                    {canMap ? <button type="button" onClick={() => { setMerge(null); setEdit(null); setPeople({ id: tag.id, assigneeIds: (tag.assignees || []).map((person) => person.id), trackerIds: (tag.trackers || []).map((person) => person.id), find: "" }); }} className="mr-2 text-xs font-black text-indigo-700 underline">Map</button> : null}
                    {canManage ? <>
                    <button type="button" onClick={() => { setMerge(null); setPeople(null); setEdit({ id: tag.id, name: tag.name, description: tag.description || "", otherNames: tag.otherNames.join(", ") }); }} className="mr-2 text-xs font-black text-indigo-700 underline">Edit</button>
                    <button type="button" disabled={allTags.length < 2} onClick={() => { setEdit(null); setPeople(null); setMerge({ id: tag.id, intoId: "" }); }} className="text-xs font-black text-indigo-700 underline disabled:text-black">Merge</button>
                    </> : null}
                  </td>
                ) : null}
              </tr>
            ))}
            {!tags.length ? (
              <tr><td colSpan={columns} className="border border-slate-400 px-3 py-8 text-center text-sm font-bold text-black">{loading ? "Loading…" : unmappedOnly ? "Every tag has an Assignee. Nothing is waiting." : "No tags yet. The AI adds them as it reads mails."}</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {people ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => { setPeople(null); setEdit(null); setMerge(null); }}>
        <div className="max-h-full w-full max-w-3xl space-y-2 overflow-y-auto rounded border-2 border-black bg-white p-3" onClick={(event) => event.stopPropagation()}>
          <div className="text-xs font-black uppercase">Who gets the tasks tagged "{allTags.find((tag) => tag.id === people.id)?.name}"</div>
          <div className="text-xs text-black">Assignees do the work and can change the status. Trackers can see the task and add remarks. A person can be one or the other.</div>
          <input value={people.find} onChange={(event) => setPeople({ ...people, find: event.target.value })} placeholder="Find a user…" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <div className="max-h-72 overflow-y-auto border border-slate-400">
            <table className="min-w-full border-collapse text-sm">
              <thead className="bg-slate-100 text-xs font-black uppercase"><tr><th className={TH}>User</th><th className={TH}>Assignee</th><th className={TH}>Tracker</th></tr></thead>
              <tbody>
                {users
                  .filter((user) => people.assigneeIds.includes(user.id) || people.trackerIds.includes(user.id) || !people.find.trim() || `${user.name} ${user.designation || ""}`.toLowerCase().includes(people.find.trim().toLowerCase()))
                  .map((user) => (
                    <tr key={user.id}>
                      <td className={TD} style={{ textAlign: "left" }}>{user.name}{user.designation ? <span className="font-normal"> · {user.designation}</span> : null}</td>
                      <td className={TD}><input type="checkbox" aria-label={`${user.name} assignee`} checked={people.assigneeIds.includes(user.id)} onChange={() => togglePerson("assigneeIds", user.id)} /></td>
                      <td className={TD}><input type="checkbox" aria-label={`${user.name} tracker`} checked={people.trackerIds.includes(user.id)} onChange={() => togglePerson("trackerIds", user.id)} /></td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="text-xs text-black">{people.assigneeIds.length} assignee{people.assigneeIds.length === 1 ? "" : "s"}, {people.trackerIds.length} tracker{people.trackerIds.length === 1 ? "" : "s"}. Tasks waiting on this tag go to them when you save. Tasks already with people are not changed.</div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || (!people.assigneeIds.length && people.trackerIds.length > 0)} onClick={() => void act(`/api/task-tags/${encodeURIComponent(people.id)}/people`, { assigneeIds: people.assigneeIds, trackerIds: people.trackerIds }, () => setPeople(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Save</button>
            <button type="button" onClick={() => setPeople(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
          </div>
        </div>
        </div>
      ) : null}

      {edit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => { setPeople(null); setEdit(null); setMerge(null); }}>
        <div className="w-full max-w-xl space-y-2 rounded border-2 border-black bg-white p-3" onClick={(event) => event.stopPropagation()}>
          <div className="text-xs font-black uppercase">Edit tag</div>
          <input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} placeholder="Tag name (1 to 4 words, no numbers)" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <input value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} placeholder="When should this tag be used?" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <input value={edit.otherNames} onChange={(event) => setEdit({ ...edit, otherNames: event.target.value })} placeholder="Other names, separated by commas" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <div className="flex gap-2">
            <button type="button" disabled={busy || !edit.name.trim()} onClick={() => void act(`/api/task-tags/${encodeURIComponent(edit.id)}`, { name: edit.name, description: edit.description, otherNames: edit.otherNames.split(",").map((value) => value.trim()).filter(Boolean) }, () => setEdit(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Save</button>
            <button type="button" onClick={() => setEdit(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
          </div>
        </div>
        </div>
      ) : null}

      {merge ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => { setPeople(null); setEdit(null); setMerge(null); }}>
        <div className="w-full max-w-xl space-y-2 rounded border-2 border-black bg-white p-3" onClick={(event) => event.stopPropagation()}>
          <div className="text-xs font-black uppercase">Merge "{allTags.find((tag) => tag.id === merge.id)?.name}" into</div>
          <select value={merge.intoId} onChange={(event) => setMerge({ ...merge, intoId: event.target.value })} className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm">
            <option value="">Choose the tag to keep…</option>
            {allTags.filter((tag) => tag.id !== merge.id).map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
          </select>
          <div className="text-xs text-black">Every task with the first tag gets the chosen tag, and the first tag is removed. This cannot be undone.</div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || !merge.intoId} onClick={() => void act(`/api/task-tags/${encodeURIComponent(merge.id)}/merge`, { intoId: merge.intoId }, () => setMerge(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Merge</button>
            <button type="button" onClick={() => setMerge(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
          </div>
        </div>
        </div>
      ) : null}
    </div>
  );
}
