import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";
import { MasterHeader } from "../components/MasterHeader";
import { useAuth } from "../auth/AuthContext";

// Tasks View: every mail collected from the staff mailboxes is a task here.
// "my" = I am an assignee (I was in To), "tracking" = I am a tracker (CC, BCC, or I reassigned it),
// "unmatched" = Admin only, mails that could not be matched to any app user,
// "all" = System Admin only, every task.
export type TasksViewKind = "my" | "tracking" | "unmatched" | "all" | "untagged" | "dashboard";

type TaskRow = {
  id: string; title: string; status: string; statusByName?: string; sender?: string;
  lastMailAt?: string; createdAt?: string; lastUpdateAt?: string; lastUpdateBy?: string;
  attachmentCount: number; mailCount?: number; channel?: string; assignees: string[]; trackers: string[];
  summary?: string; noAction?: boolean; tags?: TagRef[];
};
type TagRef = { id: string; name: string };
type TagMaster = { id: string; name: string; description?: string };
type TaskDetail = {
  task: TaskRow & { reassigned?: number };
  myRole: "assignee" | "tracker" | null;
  canManage?: boolean;
  held?: boolean;
  /** May ask the AI to punch the order of this task (Pending AI Approval access). */
  canAiPunch?: boolean;
  people: { userId: string; userName: string; role: string }[];
  remarks: { id: string; userName: string; kind: string; remark: string; createdAt: string }[];
  mails: { id: string; sender: string; toList: string; ccList: string; subject: string; bodyText: string; receivedAt: string }[];
  attachments: { id: string; mailId: string; filename: string; mimeType?: string; sizeBytes: number; onServer: boolean; driveUrl?: string }[];
  tags?: TagRef[];
  ai?: { summary: string; noAction: boolean; references: Record<string, string>; read: boolean; suggestDone?: boolean } | null;
};
const MAX_TAGS = 3;
const REFERENCE_LABELS: Record<string, string> = { customer: "Customer", poNumber: "PO Number", poDate: "PO Date", invoiceNumber: "Invoice Number", item: "Item", quantity: "Quantity", dueDate: "Due Date" };
type UserOption = { id: string; name: string; designation?: string };

const STATUSES = ["Assigned", "In Progress", "Done"] as const;
// Every cell has a border; long text (subject, summary) reads from the left.
const TH = "border border-slate-500 px-2 py-2 text-black";
const TD = "border border-slate-400 px-2 py-2 align-top text-black";
const LONG_TEXT = { textAlign: "left" as const, color: "#000" };
// PDFs and pictures open in a new browser tab; other files are downloaded.
const OPENS_IN_BROWSER = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/i;
const TITLES: Record<TasksViewKind, string> = { my: "My Tasks", tracking: "Tracking", unmatched: "Unmatched Mails", all: "All Tasks", untagged: "Untagged Tasks", dashboard: "Tasks" };

const fmtDateTime = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
const fmtSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const senderName = (sender?: string) => String(sender || "").replace(/<[^>]*>/g, "").replace(/"/g, "").trim() || String(sender || "");

function statusClass(status: string) {
  if (status === "Done") return "bg-green-100 text-green-800 border-green-700";
  if (status === "In Progress") return "bg-amber-100 text-amber-900 border-amber-700";
  return "bg-indigo-100 text-indigo-900 border-indigo-700";
}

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

// dashboardFilter: the list behind a Dashboard number (one tag or one assignee, one status).
export function TasksView({ view, dashboardFilter }: { view: TasksViewKind; dashboardFilter?: { tag?: string; assignee?: string; taskStatus?: string; title?: string } }) {
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"open" | "done" | "noaction" | "all">("open");
  const [tag, setTag] = useState(dashboardFilter?.tag || "");
  const [tagOptions, setTagOptions] = useState<TagMaster[]>([]);
  const [search, setSearch] = useState("");
  // A link such as #/tasks/all?task=<id> (from Pending AI Approval) opens that task.
  const [openId, setOpenId] = useState(() => {
    const query = String(window.location.hash || "").split("?")[1] || "";
    return new URLSearchParams(query).get("task") || "";
  });
  // The server sends one page at a time, with the true number of tasks in the list.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  // Small tiles on top of My Tasks and Tracking: how many of these tasks are with each assignee.
  const showTiles = view === "my" || view === "tracking";
  const [tiles, setTiles] = useState<{ userId: string; name: string; count: number }[]>([]);
  const [who, setWho] = useState("");
  // Bulk status: only where the user may change a status (own tasks; all tasks for the System Admin).
  // In My Tasks a tile can show another person's tasks (ones I track): no ticks on those.
  const { user: me } = useAuth();
  const canBulk = view === "all" || (view === "my" && (!who || who === String(me?.id || "")));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkRemark, setBulkRemark] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const requestNo = useRef(0);
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    const mine = ++requestNo.current;
    try {
      const query = new URLSearchParams({ view, status, search: search.trim(), tag });
      if (dashboardFilter?.assignee || who) query.set("assignee", dashboardFilter?.assignee || who);
      // My Tasks with a tile chosen: that person's tasks among everything I am on (mine or tracked).
      if (view === "my" && who) query.set("any", "1");
      if (dashboardFilter?.taskStatus) query.set("taskStatus", dashboardFilter.taskStatus);
      query.set("page", String(page));
      query.set("pageSize", String(pageSize));
      const response = await fetch(`/api/tasks?${query.toString()}`, { headers: getDataAuthHeaders(false) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((data as any)?.error || `Request failed (${response.status})`);
      // A newer request has gone out since (page or filter changed): drop this answer.
      if (mine !== requestNo.current) return;
      const list = Array.isArray(data) ? (data as TaskRow[]) : [];
      const count = Number(response.headers.get("X-Total-Count"));
      const all = Number.isFinite(count) && response.headers.get("X-Total-Count") !== null ? count : list.length;
      // The list got shorter (tasks done or moved): step back to the last page that exists.
      if (!list.length && all > 0 && page > 1) { setPage(Math.max(1, Math.ceil(all / pageSize))); return; }
      setRows(list);
      setTotal(all);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [view, status, search, tag, who, page, pageSize, dashboardFilter?.assignee, dashboardFilter?.taskStatus]);

  // A different list (status, tag, search, assignee): start again from its first page.
  useEffect(() => { setPage(1); }, [view, status, search, tag, who, pageSize, dashboardFilter?.assignee, dashboardFilter?.taskStatus]);
  // Ticks belong to the rows on screen.
  useEffect(() => { setPicked(new Set()); }, [view, status, search, tag, who, page, pageSize]);

  const loadTiles = useCallback(async () => {
    if (!showTiles) return;
    try {
      const query = new URLSearchParams({ view, status, search: search.trim(), tag, counts: "assignees" });
      // My Tasks shows the same tiles as Tracking (plus my own), even when I have no task of my own.
      if (view === "my") query.set("any", "1");
      const list = await api<{ userId: string; name: string; count: number }[]>(`/api/tasks?${query.toString()}`);
      setTiles(Array.isArray(list) ? list : []);
    } catch { /* the list itself shows the error */ }
  }, [showTiles, view, status, search, tag]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTiles(); }, search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [loadTiles, search]);
  // The chosen assignee has no tasks left in this list: back to everybody.
  useEffect(() => { if (who && tiles.length && !tiles.some((tile) => tile.userId === who)) setWho(""); }, [tiles, who]);

  const bulk = async (next: "In Progress" | "Done") => {
    if (!picked.size || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await api<{ changed: number; skipped: number }>("/api/tasks/bulk-status", { ids: [...picked], status: next, remark: bulkRemark.trim() });
      setNotice(`${result.changed} task${result.changed === 1 ? "" : "s"} set to ${next}.${result.skipped ? ` ${result.skipped} left as they were (not yours to change).` : ""}`);
      setPicked(new Set());
      setBulkRemark("");
      setError("");
      await load(true);
      void loadTiles();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const loadTags = useCallback(() => {
    api<{ tags: TagMaster[] }>("/api/task-tags").then((data) => setTagOptions(data.tags || [])).catch(() => undefined);
  }, []);
  useEffect(() => { loadTags(); }, [loadTags]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, search ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  // New mails arrive all day: refresh quietly every minute while the list is open.
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) { void load(true); void loadTiles(); } }, 60_000);
    return () => window.clearInterval(timer);
  }, [load, loadTiles]);

  return (
    <div className="space-y-4">
      <MasterHeader title={dashboardFilter?.title || TITLES[view]}>
        <span className="whitespace-nowrap text-xs font-bold text-black">{total.toLocaleString("en-IN")} task{total === 1 ? "" : "s"}</span>
      </MasterHeader>

      <div className="flex flex-wrap items-center gap-2">
        {(["open", "done", "noaction", "all"] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatus(key)}
            className={`rounded border-2 border-black px-3 py-1 text-xs font-black uppercase ${status === key ? "bg-indigo-600 text-white" : "bg-white text-black hover:bg-slate-100"}`}
          >
            {key === "open" ? "Open" : key === "done" ? "Done" : key === "noaction" ? "No action" : "All"}
          </button>
        ))}
        {tagOptions.length ? (
          <select value={tag} onChange={(event) => setTag(event.target.value)} className="h-8 rounded border-2 border-black bg-yellow-50 px-2 text-sm">
            <option value="">All tags</option>
            {tagOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        ) : null}
        {/* Search sits in the same line as the filters. */}
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search subject, mail text, files, remarks"
          className="h-8 w-64 min-w-0 max-w-full flex-1 rounded border-2 border-black bg-yellow-50 px-2 text-sm sm:flex-none"
        />
      </div>

      {showTiles && tiles.length ? (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => setWho("")} className={`rounded border border-black px-2 py-0.5 text-[11px] font-bold ${who ? "bg-white text-black hover:bg-slate-100" : "bg-indigo-600 text-white"}`}>{view === "my" ? "Mine" : "All"}</button>
          {tiles.map((tile) => (
            <button
              key={tile.userId}
              type="button"
              onClick={() => setWho(who === tile.userId ? "" : tile.userId)}
              title={who === tile.userId ? "Show everybody" : `Show only tasks with ${tile.name}`}
              className={`flex items-center gap-1 rounded border border-black px-2 py-0.5 text-[11px] font-bold ${who === tile.userId ? "bg-indigo-600 text-white" : "bg-white text-black hover:bg-indigo-50"}`}
            >
              <span>{tile.name}</span>
              <span className={`rounded px-1 font-black ${who === tile.userId ? "bg-white text-indigo-800" : "bg-slate-200 text-black"}`}>{tile.count.toLocaleString("en-IN")}</span>
            </button>
          ))}
        </div>
      ) : null}

      {canBulk && picked.size ? (
        <div className="flex flex-wrap items-center gap-2 rounded border-2 border-black bg-indigo-50 p-2">
          <span className="text-xs font-black text-black">{picked.size} ticked</span>
          <input value={bulkRemark} onChange={(event) => setBulkRemark(event.target.value)} placeholder="Remark for all (optional)" className="h-8 w-64 max-w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
          <button type="button" disabled={bulkBusy} onClick={() => void bulk("In Progress")} className="h-8 rounded border-2 border-black bg-amber-200 px-3 text-xs font-black uppercase text-black disabled:opacity-50">In Progress</button>
          <button type="button" disabled={bulkBusy} onClick={() => void bulk("Done")} className="h-8 rounded border-2 border-black bg-emerald-600 px-3 text-xs font-black uppercase text-white disabled:opacity-50">Done</button>
          <button type="button" disabled={bulkBusy} onClick={() => setPicked(new Set())} className="h-8 rounded border-2 border-black bg-white px-3 text-xs font-black uppercase text-black">Clear</button>
        </div>
      ) : null}
      {notice ? <div className="flex items-center justify-between gap-2 rounded border-2 border-emerald-700 bg-emerald-50 p-2 text-sm font-bold text-emerald-900"><span>{notice}</span><button type="button" onClick={() => setNotice("")} className="font-black" title="Close">×</button></div> : null}

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}

      {/* Bordered cells, wrapped text; the app's table handling adds the sideways scroll and column resizing. */}
      {/* Pages come from the server, so the app's own table pager is switched off here. */}
      <div data-disable-table-pagination className="overflow-x-auto border-2 border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100 text-xs font-black uppercase">
            <tr>
              {canBulk ? (
                <th className={TH}>
                  <input
                    type="checkbox"
                    title="Tick all on this page"
                    checked={rows.length > 0 && rows.every((row) => picked.has(row.id))}
                    onChange={(event) => setPicked(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())}
                    className="h-4 w-4 cursor-pointer"
                  />
                </th>
              ) : null}
              <th className={TH}>Received</th>
              <th className={TH}>Subject</th>
              <th className={TH}>AI Summary</th>
              <th className={TH}>Tags</th>
              <th className={TH}>From</th>
              <th className={TH}>Assigned To</th>
              {view === "all" ? <th className={TH}>Trackers</th> : null}
              <th className={TH}>Status</th>
              <th className={TH}>Last Update</th>
              <th className={TH}>Files</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} onClick={() => setOpenId(row.id)} className="cursor-pointer hover:bg-indigo-50">
                {canBulk ? (
                  <td className={TD} onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={picked.has(row.id)}
                      onChange={(event) => {
                        const next = new Set(picked);
                        if (event.target.checked) next.add(row.id); else next.delete(row.id);
                        setPicked(next);
                      }}
                      className="h-4 w-4 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td className={TD}>{fmtDateTime(row.lastMailAt)}</td>
                <td className={TD} style={LONG_TEXT}>{row.channel === "whatsapp" ? <span className="mr-2 whitespace-nowrap rounded border border-emerald-800 bg-emerald-100 px-1 text-[11px] font-black text-emerald-900">WhatsApp</span> : null}{row.title}{Number(row.mailCount || 0) > 1 ? <span className="ml-2 whitespace-nowrap rounded border border-black px-1 text-[11px] font-black">{row.mailCount} mails</span> : null}</td>
                <td className={TD} style={{ ...LONG_TEXT, fontWeight: 400 }}>{row.summary || ""}</td>
                <td className={TD}>
                  <div className="flex flex-wrap justify-center gap-1">
                    {(row.tags || []).map((entry) => (
                      // A span, not a button: the app's table handling treats a column of buttons as
                      // a narrow, unwrapped "action" column, and the tags then spill over "From".
                      <span
                        key={entry.id}
                        title="Show only tasks with this tag"
                        onClick={(event) => { event.stopPropagation(); setTag(entry.id); }}
                        className="max-w-full cursor-pointer whitespace-normal break-words rounded border border-slate-500 bg-slate-100 px-1.5 text-center text-[11px] font-bold hover:bg-indigo-100"
                      >
                        {entry.name}
                      </span>
                    ))}
                    {row.noAction ? <span className="rounded border border-slate-400 bg-white px-1.5 text-[11px] font-bold text-black">No action</span> : null}
                  </div>
                </td>
                <td className={TD} title={row.sender} style={{ overflowWrap: "anywhere" }}>{senderName(row.sender)}</td>
                <td className={TD}>{row.assignees.join(", ") || <span className="text-black">Nobody matched</span>}</td>
                {view === "all" ? <td className={TD}>{row.trackers.join(", ")}</td> : null}
                <td className={TD}>
                  <span className={`inline-block rounded border px-2 py-0.5 text-xs font-black ${statusClass(row.status)}`}>{row.status}</span>
                  {row.status !== "Assigned" && row.statusByName ? <div className="text-xs font-normal text-black">by {row.statusByName}</div> : null}
                </td>
                <td className={TD}>
                  {fmtDateTime(row.lastUpdateAt)}
                  {row.lastUpdateBy && row.lastUpdateBy !== "System" ? <div className="text-xs font-normal text-black">{row.lastUpdateBy}</div> : null}
                </td>
                <td className={TD}>{row.attachmentCount || ""}</td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td colSpan={(view === "all" ? 10 : 9) + (canBulk ? 1 : 0)} className="border border-slate-400 px-3 py-8 text-center text-sm font-bold text-black">{loading ? "Loading…" : "No tasks here."}</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-2 text-xs font-bold text-black">
          <span>{((page - 1) * pageSize + 1).toLocaleString("en-IN")}–{Math.min(total, page * pageSize).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
          <label className="flex items-center gap-1">
            Rows
            <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value) || 25)} className="h-8 rounded border-2 border-black bg-yellow-50 px-1 text-xs font-bold">
              {[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
          <button type="button" disabled={page <= 1} onClick={() => setPage(1)} className="h-8 rounded border-2 border-black bg-white px-2 font-black disabled:opacity-40" title="First page">«</button>
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="h-8 rounded border-2 border-black bg-white px-3 font-black disabled:opacity-40">Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="h-8 rounded border-2 border-black bg-white px-3 font-black disabled:opacity-40">Next</button>
          <button type="button" disabled={page >= pages} onClick={() => setPage(pages)} className="h-8 rounded border-2 border-black bg-white px-2 font-black disabled:opacity-40" title="Last page">»</button>
        </div>
      ) : null}

      {openId ? <TaskPanel id={openId} tagOptions={tagOptions} onClose={() => setOpenId("")} onChanged={() => { void load(true); void loadTiles(); loadTags(); }} /> : null}
    </div>
  );
}

function TaskPanel({ id, tagOptions, onClose, onChanged }: { id: string; tagOptions: TagMaster[]; onClose: () => void; onChanged: () => void }) {
  const [editTags, setEditTags] = useState<string[] | null>(null);
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [punchNote, setPunchNote] = useState("");
  const punchByAi = async () => {
    setBusy(true);
    setPunchNote("");
    try {
      const result = await api<{ queued: number }>(`/api/tasks/${encodeURIComponent(id)}/ai-punch`, {});
      setPunchNote(`Sent to the AI (${result.queued} mail${result.queued === 1 ? "" : "s"}). The result comes as a remark within a minute or two.`);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const [remark, setRemark] = useState("");
  const [users, setUsers] = useState<UserOption[]>([]);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignTo, setReassignTo] = useState("");
  const [reassignRemark, setReassignRemark] = useState("");
  // Join into another task, and move chosen mails to a new task.
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinSearch, setJoinSearch] = useState("");
  const [joinList, setJoinList] = useState<{ id: string; title: string; sender: string; lastMailAt: string }[]>([]);
  const [joinInto, setJoinInto] = useState("");
  const [moving, setMoving] = useState<string[]>([]);
  useEffect(() => {
    if (!joinOpen) return;
    const timer = window.setTimeout(() => {
      api<{ id: string; title: string; sender: string; lastMailAt: string }[]>(`/api/tasks/${encodeURIComponent(id)}/merge-candidates?search=${encodeURIComponent(joinSearch.trim())}`).then(setJoinList).catch((e) => setError((e as Error).message));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [joinOpen, joinSearch, id]);
  const join = async () => {
    setBusy(true);
    try {
      await api(`/api/tasks/${encodeURIComponent(id)}/merge`, { intoId: joinInto });
      // This task no longer exists: it is now part of the other one.
      onChanged();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      setDetail(await api<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const act = async (url: string, body: unknown, after?: () => void) => {
    setBusy(true);
    try {
      await api(url, body);
      after?.();
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openReassign = async () => {
    setReassignOpen(true);
    if (!users.length) {
      try { setUsers(await api<UserOption[]>("/api/tasks/users")); } catch (e) { setError((e as Error).message); }
    }
  };

  const download = async (fileId: string, filename: string, mimeType = "") => {
    // Open the tab at once (browsers block tabs opened later), then point it at the file.
    const tab = OPENS_IN_BROWSER.test(mimeType) ? window.open("", "_blank") : null;
    try {
      const response = await fetch(`/api/tasks/attachments/${encodeURIComponent(fileId)}`, { headers: getDataAuthHeaders(false) });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error((data as any)?.error || `Could not open the file (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(mimeType && blob.type !== mimeType ? blob.slice(0, blob.size, mimeType) : blob);
      if (tab) {
        tab.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
        return;
      }
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  };

  // The System Admin can act on any task, like an assignee.
  const isAssignee = detail?.myRole === "assignee" || Boolean(detail?.canManage);
  const canRemark = Boolean(detail?.myRole) || Boolean(detail?.canManage);
  const assignees = useMemo(() => (detail?.people || []).filter((person) => person.role === "assignee"), [detail]);
  const trackers = useMemo(() => (detail?.people || []).filter((person) => person.role === "tracker"), [detail]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <div className="flex h-full w-full max-w-3xl flex-col overflow-hidden border-l-2 border-black bg-white" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b-2 border-black bg-slate-100 px-4 py-3">
          <div className="min-w-0">
            <div className="text-xs font-black uppercase text-black">Task</div>
            <h3 className="break-words text-base font-black">{detail?.task.title || "Loading…"}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded border-2 border-black bg-white p-1 hover:bg-slate-200"><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
          {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-2 text-sm font-bold text-red-800">{error}</div> : null}

          {detail ? (
            <>
              {detail.held ? (
                <div className="rounded border-2 border-black bg-amber-100 p-2 text-xs font-bold text-black">
                  Held back: nobody has this task yet. It goes to its people as soon as it carries a tag that has an Assignee in the Task Tags Master. Set its tags below, or map the tag in Unmapped Tags.
                </div>
              ) : null}
              <section className="space-y-2 rounded border-2 border-black p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-black uppercase">Status</span>
                  {STATUSES.map((value) => (
                    <button
                      key={value}
                      type="button"
                      disabled={!isAssignee || busy || detail.task.status === value}
                      onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/status`, { status: value })}
                      className={`rounded border-2 px-3 py-1 text-xs font-black ${detail.task.status === value ? statusClass(value) + " border-2" : "border-black bg-white hover:bg-slate-100"} disabled:cursor-default ${!isAssignee && detail.task.status !== value ? "opacity-40" : ""}`}
                    >
                      {value}
                    </button>
                  ))}
                  {detail.task.statusByName && detail.task.statusByName !== "System" ? <span className="text-xs text-black">by {detail.task.statusByName}</span> : null}
                </div>
                <div className="text-xs text-black">
                  <span className="font-black">Last update:</span> {fmtDateTime(detail.task.lastUpdateAt)}{detail.task.lastUpdateBy ? ` · ${detail.task.lastUpdateBy}` : ""}
                </div>
                <div><span className="text-xs font-black uppercase">Assigned to: </span>{assignees.map((person) => person.userName).join(", ") || "Nobody matched"}</div>
                <div><span className="text-xs font-black uppercase">Trackers: </span>{trackers.map((person) => person.userName).join(", ") || "None"}</div>
                {!detail.myRole ? <div className="text-xs font-bold text-black">{detail.canManage ? "You are not on this task. As System Admin you can change its status, add remarks and reassign it." : "You are viewing this task only. Assignees and trackers can act on it."}</div> : null}
                {detail.myRole === "tracker" ? <div className="text-xs font-bold text-black">You are tracking this task. You can add remarks.</div> : null}
                {detail.canAiPunch ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void punchByAi()}
                      title="The AI reads this task's mails and punches the order (or schedule) if it is not in the app yet"
                      className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Punch order by AI
                    </button>
                    {punchNote ? <span className="text-xs font-bold text-black">{punchNote}</span> : null}
                  </div>
                ) : null}

                {isAssignee && detail.task.status !== "Done" ? (
                  reassignOpen ? (
                    <div className="space-y-2 rounded border border-slate-400 bg-slate-50 p-2">
                      <div className="text-xs font-black uppercase">Reassign to</div>
                      <select value={reassignTo} onChange={(event) => setReassignTo(event.target.value)} className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm">
                        <option value="">Choose a user…</option>
                        {users.map((user) => <option key={user.id} value={user.id}>{user.name}{user.designation ? ` — ${user.designation}` : ""}</option>)}
                      </select>
                      <input value={reassignRemark} onChange={(event) => setReassignRemark(event.target.value)} placeholder="Remark (optional)" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
                      <div className="text-xs text-black">The chosen user becomes the only assignee. Everyone assigned now becomes a tracker.</div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={!reassignTo || busy}
                          onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/reassign`, { userId: reassignTo, remark: reassignRemark }, () => { setReassignOpen(false); setReassignTo(""); setReassignRemark(""); })}
                          className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          Reassign
                        </button>
                        <button type="button" onClick={() => setReassignOpen(false)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={() => void openReassign()} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Reassign</button>
                  )
                ) : null}
                {isAssignee ? (
                  joinOpen ? (
                    <div className="space-y-2 rounded border-2 border-black bg-slate-50 p-2">
                      <div className="text-xs font-black uppercase">Join this task into</div>
                      <input value={joinSearch} onChange={(event) => { setJoinSearch(event.target.value); setJoinInto(""); }} placeholder="Search subject, mail text, files, remarks" className="h-9 w-full rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
                      <div className="max-h-48 overflow-y-auto border border-slate-400 bg-white">
                        {joinList.map((task) => (
                          <button key={task.id} type="button" onClick={() => setJoinInto(task.id)} className={`block w-full border-b border-slate-200 px-2 py-1.5 text-left text-xs ${joinInto === task.id ? "bg-indigo-600 text-white" : "text-black hover:bg-indigo-50"}`}>
                            <span className="font-black">{task.title}</span>
                            <span className="block">{task.sender} · {fmtDateTime(task.lastMailAt)}</span>
                          </button>
                        ))}
                        {!joinList.length ? <div className="p-2 text-xs font-bold text-black">No other open task found.</div> : null}
                      </div>
                      <div className="text-[11px] text-black">All mails, files and remarks of this task move into the chosen one, and this task is removed. This cannot be undone.</div>
                      <div className="flex gap-2">
                        <button type="button" disabled={busy || !joinInto} onClick={() => void join()} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Join</button>
                        <button type="button" onClick={() => { setJoinOpen(false); setJoinInto(""); }} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setJoinOpen(true)} className="ml-2 rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Join into another task</button>
                  )
                ) : null}
              </section>

              <section className="space-y-2 rounded border-2 border-black p-3">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-xs font-black uppercase">Tags</span>
                  {editTags === null ? (
                    <>
                      {(detail.tags || []).map((entry) => <span key={entry.id} className="rounded border border-slate-500 bg-slate-100 px-1.5 text-xs font-bold">{entry.name}</span>)}
                      {!detail.tags?.length ? <span className="text-xs text-black">{detail.ai?.read ? "None" : "Not read by AI yet"}</span> : null}
                      {isAssignee && tagOptions.length ? <button type="button" onClick={() => setEditTags((detail.tags || []).map((entry) => entry.id))} className="ml-1 text-xs font-black text-indigo-700 underline">Change</button> : null}
                    </>
                  ) : (
                    <div className="w-full space-y-2">
                      <div className="flex flex-wrap gap-1">
                        {tagOptions.map((option) => {
                          const on = editTags.includes(option.id);
                          return (
                            <button
                              key={option.id}
                              type="button"
                              title={option.description || ""}
                              onClick={() => setEditTags(on ? editTags.filter((value) => value !== option.id) : editTags.length >= MAX_TAGS ? editTags : [...editTags, option.id])}
                              className={`rounded border-2 px-2 py-0.5 text-xs font-bold ${on ? "border-black bg-indigo-600 text-white" : "border-slate-400 bg-white hover:bg-slate-100"}`}
                            >
                              {option.name}
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-xs text-black">Choose up to {MAX_TAGS}. New tags are added in the Task Tags Master.</div>
                      <div className="flex gap-2">
                        <button type="button" disabled={busy} onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/tags`, { tagIds: editTags }, () => setEditTags(null))} className="rounded border-2 border-black bg-indigo-600 px-3 py-1 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50">Save tags</button>
                        <button type="button" onClick={() => setEditTags(null)} className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100">Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
                {detail.ai?.summary ? <div><span className="text-xs font-black uppercase">Summary: </span>{detail.ai.summary}</div> : null}
                {detail.ai && Object.keys(detail.ai.references || {}).length ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
                    {Object.entries(detail.ai.references).map(([key, value]) => <span key={key}><span className="font-black">{REFERENCE_LABELS[key] || key}:</span> {value}</span>)}
                  </div>
                ) : null}
                {detail.ai?.suggestDone ? (
                  <div className="flex flex-wrap items-center gap-2 rounded border-2 border-black bg-emerald-50 px-2 py-1 text-xs font-bold text-black">
                    <span>AI reading of the conversation: nothing more seems to be needed.</span>
                    {isAssignee ? <button type="button" disabled={busy} onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/status`, { status: "Done" })} className="rounded border-2 border-black bg-emerald-600 px-2 py-0.5 text-xs font-black uppercase text-white hover:bg-emerald-700 disabled:opacity-50">Mark Done</button> : null}
                  </div>
                ) : null}
                {detail.ai?.summary || detail.tags?.length ? <div className="text-[11px] text-black">Tags, summary and details are read by AI and can be wrong. Check the mail before acting.</div> : null}
                {isAssignee ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/no-action`, { noAction: !detail.ai?.noAction })}
                    className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100 disabled:opacity-50"
                  >
                    {detail.ai?.noAction ? "This needs action" : "Mark as no action"}
                  </button>
                ) : detail.ai?.noAction ? <div className="text-xs font-bold text-black">Marked as no action needed.</div> : null}
              </section>

              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black uppercase">Mail{detail.mails.length === 1 ? "" : `s (${detail.mails.length})`}</div>
                  {isAssignee && detail.mails.length > 1 ? (
                    <button
                      type="button"
                      disabled={busy || !moving.length || moving.length >= detail.mails.length}
                      onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/split`, { mailIds: moving }, () => setMoving([]))}
                      className="rounded border-2 border-black bg-white px-3 py-1 text-xs font-black uppercase hover:bg-slate-100 disabled:opacity-50"
                      title="Tick the mails that belong to a different matter, then click here"
                    >
                      Move ticked to a new task{moving.length ? ` (${moving.length})` : ""}
                    </button>
                  ) : null}
                </div>
                {detail.mails.map((mail) => {
                  const files = detail.attachments.filter((file) => file.mailId === mail.id);
                  const long = mail.bodyText.length > 1500;
                  const shown = long && !expanded[mail.id] ? mail.bodyText.slice(0, 1500) + "…" : mail.bodyText;
                  return (
                    <div key={mail.id} className="rounded border-2 border-black">
                      <div className="space-y-0.5 border-b border-slate-300 bg-slate-50 px-3 py-2 text-xs">
                        <div className="flex flex-wrap justify-between gap-2">
                          <span className="font-black">
                            {isAssignee && detail.mails.length > 1 ? <input type="checkbox" aria-label={`Move ${mail.subject} to a new task`} checked={moving.includes(mail.id)} onChange={() => setMoving((list) => (list.includes(mail.id) ? list.filter((entry) => entry !== mail.id) : [...list, mail.id]))} className="mr-2 align-middle" /> : null}
                            {mail.sender}
                          </span>
                          <span>{fmtDateTime(mail.receivedAt)}</span>
                        </div>
                        {mail.toList ? <div className="break-words"><span className="font-black">To:</span> {mail.toList}</div> : null}
                        {mail.ccList ? <div className="break-words"><span className="font-black">CC:</span> {mail.ccList}</div> : null}
                        <div className="break-words"><span className="font-black">Subject:</span> {mail.subject}</div>
                      </div>
                      <div className="whitespace-pre-wrap break-words px-3 py-2 text-sm">{shown || <span className="text-black">(no text)</span>}</div>
                      {long ? (
                        <button type="button" onClick={() => setExpanded((current) => ({ ...current, [mail.id]: !current[mail.id] }))} className="px-3 pb-2 text-xs font-black text-indigo-700 underline">
                          {expanded[mail.id] ? "Show less" : "Show full mail"}
                        </button>
                      ) : null}
                      {files.length ? (
                        <div className="flex flex-wrap gap-2 border-t border-slate-300 px-3 py-2">
                          {files.map((file) => (
                            <span key={file.id} className="inline-flex items-stretch">
                              <button
                                type="button"
                                onClick={() => void download(file.id, file.filename, file.mimeType)}
                                title={file.onServer ? (OPENS_IN_BROWSER.test(file.mimeType || "") ? "Open in a new tab" : "Download") : "The working copy is no longer on the server; use the Drive link"}
                                className={`rounded-l border-2 border-black px-2 py-1 text-xs font-bold text-black hover:bg-slate-100 ${file.onServer ? "bg-white" : "bg-slate-100"} ${file.driveUrl ? "" : "rounded-r"}`}
                              >
                                {file.filename} <span className="font-normal">({fmtSize(file.sizeBytes)})</span>
                              </button>
                              {file.driveUrl ? (
                                <a
                                  href={file.driveUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open the permanent copy in Google Drive (needs access to the Drive folder)"
                                  className="rounded-r border-2 border-l-0 border-black bg-white px-2 py-1 text-xs font-black text-indigo-700 underline hover:bg-slate-100"
                                >
                                  Drive
                                </a>
                              ) : null}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>

              <section className="space-y-2">
                <div className="text-xs font-black uppercase">Remarks and history</div>
                <div className="space-y-1">
                  {detail.remarks.map((entry) => (
                    <div key={entry.id} className={`rounded border px-3 py-1.5 ${entry.kind === "system" ? "border-slate-200 bg-slate-50 text-xs text-black" : "border-slate-400 bg-white"}`}>
                      <span className="font-black">{entry.userName}</span> <span className="text-xs text-black">· {fmtDateTime(entry.createdAt)}</span>
                      <div className="whitespace-pre-wrap break-words">{entry.remark}</div>
                    </div>
                  ))}
                  {!detail.remarks.length ? <div className="text-xs text-black">No remarks yet.</div> : null}
                </div>
                {canRemark ? (
                  <div className="flex gap-2">
                    <textarea value={remark} onChange={(event) => setRemark(event.target.value)} rows={2} placeholder="Add a remark" className="flex-1 rounded border-2 border-black bg-yellow-50 px-2 py-1 text-sm" />
                    <button
                      type="button"
                      disabled={!remark.trim() || busy}
                      onClick={() => void act(`/api/tasks/${encodeURIComponent(id)}/remarks`, { remark }, () => setRemark(""))}
                      className="self-end rounded border-2 border-black bg-indigo-600 px-3 py-2 text-xs font-black uppercase text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Add
                    </button>
                  </div>
                ) : null}
              </section>
            </>
          ) : !error ? <div className="text-sm font-bold text-black">Loading…</div> : null}
        </div>
      </div>
    </div>
  );
}
