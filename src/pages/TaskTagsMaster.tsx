import { useCallback, useEffect, useState } from "react";
import { getDataAuthHeaders } from "../hooks/useData";
import { MasterHeader } from "../components/MasterHeader";

// Task Tags Master: the tags the AI chooses from when it reads a mail. The AI adds a tag
// only when none fits; the System Admin can rename, describe and merge them.
type Tag = { id: string; name: string; description: string; otherNames: string[]; createdBy: string; createdReason: string; isNew: boolean; createdAt: string; usedIn: number };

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

export function TaskTagsMaster() {
  const [tags, setTags] = useState<Tag[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [aiOn, setAiOn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; name: string; description: string; otherNames: string } | null>(null);
  const [merge, setMerge] = useState<{ id: string; intoId: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ tags: Tag[]; canManage: boolean; aiOn: boolean }>("/api/task-tags");
      setTags(data.tags || []);
      setCanManage(Boolean(data.canManage));
      setAiOn(Boolean(data.aiOn));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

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
      <MasterHeader title="Task Tags Master">
        <span className="text-xs font-bold text-slate-600">{tags.length} tag{tags.length === 1 ? "" : "s"} · AI tagging is {aiOn ? "on" : "off"}</span>
      </MasterHeader>
      <div className="text-xs text-slate-700">
        The AI picks tags from this list for every new task and adds a tag only when none fits by meaning.
        {canManage ? " Rename a tag, or merge two that mean the same; the old name is kept as an other name so the AI keeps recognising it." : " Only the System Admin can change this list."}
      </div>
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}

      <div className="overflow-x-auto rounded border-2 border-black bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-100 text-xs font-black uppercase">
            <tr>
              <th className="border-b-2 border-black px-3 py-2">Tag</th>
              <th className="border-b-2 border-black px-3 py-2">Description</th>
              <th className="border-b-2 border-black px-3 py-2">Other names</th>
              <th className="border-b-2 border-black px-3 py-2">Created</th>
              <th className="border-b-2 border-black px-3 py-2 text-right">Used in</th>
              {canManage ? <th className="border-b-2 border-black px-3 py-2">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {tags.map((tag) => (
              <tr key={tag.id} className="border-b border-slate-200 align-top">
                <td className="px-3 py-2 font-bold">
                  {tag.name}
                  {tag.isNew ? <span className="ml-2 rounded border border-amber-700 bg-amber-100 px-1.5 text-[11px] font-black text-amber-900">New</span> : null}
                </td>
                <td className="max-w-sm px-3 py-2">
                  {tag.description}
                  {tag.isNew && tag.createdReason ? <div className="text-xs text-slate-500">Why new: {tag.createdReason}</div> : null}
                </td>
                <td className="max-w-xs px-3 py-2 text-xs">{tag.otherNames.join(", ")}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{tag.createdBy} · {fmtDate(tag.createdAt)}</td>
                <td className="px-3 py-2 text-right">{tag.usedIn}</td>
                {canManage ? (
                  <td className="whitespace-nowrap px-3 py-2">
                    <button type="button" onClick={() => { setMerge(null); setEdit({ id: tag.id, name: tag.name, description: tag.description || "", otherNames: tag.otherNames.join(", ") }); }} className="mr-2 text-xs font-black text-indigo-700 underline">Edit</button>
                    <button type="button" disabled={tags.length < 2} onClick={() => { setEdit(null); setMerge({ id: tag.id, intoId: "" }); }} className="text-xs font-black text-indigo-700 underline disabled:text-slate-400">Merge</button>
                  </td>
                ) : null}
              </tr>
            ))}
            {!tags.length ? (
              <tr><td colSpan={canManage ? 6 : 5} className="px-3 py-8 text-center text-sm font-bold text-slate-500">{loading ? "Loading…" : "No tags yet. The AI adds them as it reads mails."}</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {edit ? (
        <div className="max-w-xl space-y-2 rounded border-2 border-black bg-white p-3">
          <div className="text-xs font-black uppercase">Edit tag</div>
          <input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} placeholder="Tag name (1 to 4 words, no numbers)" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <input value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} placeholder="When should this tag be used?" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <input value={edit.otherNames} onChange={(event) => setEdit({ ...edit, otherNames: event.target.value })} placeholder="Other names, separated by commas" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <div className="flex gap-2">
            <button type="button" disabled={busy || !edit.name.trim()} onClick={() => void act(`/api/task-tags/${encodeURIComponent(edit.id)}`, { name: edit.name, description: edit.description, otherNames: edit.otherNames.split(",").map((value) => value.trim()).filter(Boolean) }, () => setEdit(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Save</button>
            <button type="button" onClick={() => setEdit(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
          </div>
        </div>
      ) : null}

      {merge ? (
        <div className="max-w-xl space-y-2 rounded border-2 border-black bg-white p-3">
          <div className="text-xs font-black uppercase">Merge "{tags.find((tag) => tag.id === merge.id)?.name}" into</div>
          <select value={merge.intoId} onChange={(event) => setMerge({ ...merge, intoId: event.target.value })} className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm">
            <option value="">Choose the tag to keep…</option>
            {tags.filter((tag) => tag.id !== merge.id).map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
          </select>
          <div className="text-xs text-slate-600">Every task with the first tag gets the chosen tag, and the first tag is removed. This cannot be undone.</div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || !merge.intoId} onClick={() => void act(`/api/task-tags/${encodeURIComponent(merge.id)}/merge`, { intoId: merge.intoId }, () => setMerge(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Merge</button>
            <button type="button" onClick={() => setMerge(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
