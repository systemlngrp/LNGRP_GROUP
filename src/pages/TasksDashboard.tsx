import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getDataAuthHeaders } from "../hooks/useData";
import { MasterHeader } from "../components/MasterHeader";
import { TasksView } from "./TasksView";

// Tasks Dashboard: how many tasks each tag and each assignee has, by status. A number opens
// the list of those tasks. Done counts the current month; "no action" tasks are left out.
type Row = { id: string; name: string; assigned: number; inProgress: number; done: number };
const TH = "border border-slate-500 px-2 py-2 text-black";
const TD = "border border-slate-400 px-2 py-2 text-center text-black";

function CountTable({ title, first, rows, open }: { title: string; first: string; rows: Row[]; open: (row: Row, status: "Assigned" | "In Progress") => void }) {
  const sum = (key: "assigned" | "inProgress" | "done") => rows.reduce((total, row) => total + row[key], 0);
  const number = (row: Row, value: number, status: "Assigned" | "In Progress") =>
    value ? <button type="button" onClick={() => open(row, status)} className="min-w-[2.5rem] rounded px-2 py-1 font-black text-indigo-700 underline hover:bg-indigo-50">{value}</button> : null;
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 text-sm font-black uppercase text-black">{title}</div>
      <div className="overflow-x-auto border-2 border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100 text-xs font-black uppercase">
            <tr><th className={TH}>{first}</th><th className={TH}>Assigned</th><th className={TH}>In Progress</th><th className={TH}>Open</th><th className={TH}>Done</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={TD} style={{ textAlign: "left", fontWeight: 700 }}>{row.name}</td>
                <td className={TD}>{number(row, row.assigned, "Assigned")}</td>
                <td className={TD}>{number(row, row.inProgress, "In Progress")}</td>
                <td className={TD} style={{ fontWeight: 900 }}>{row.assigned + row.inProgress || ""}</td>
                <td className={TD} style={{ fontWeight: 400 }}>{row.done || ""}</td>
              </tr>
            ))}
            {rows.length ? (
              <tr className="bg-slate-100">
                {["TOTAL", sum("assigned"), sum("inProgress"), sum("assigned") + sum("inProgress"), sum("done")].map((value, index) => (
                  <td key={index} className={TD} style={{ fontWeight: 900, textAlign: index ? "center" : "left" }}>{value}</td>
                ))}
              </tr>
            ) : (
              <tr><td colSpan={5} className="border border-slate-400 px-3 py-6 text-center text-sm font-bold text-black">Nothing yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function TasksDashboard() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<{ tags: Row[]; assignees: Row[]; ai?: { waiting: number; stopped: string; usage?: { day: string; calls: number; promptTokens: number; outputTokens: number; thoughtTokens: number }[] } | null } | null>(null);
  const [error, setError] = useState("");
  // Search on top narrows both tables by name.
  const [search, setSearch] = useState("");
  const hit = (row: Row) => !search.trim() || row.name.toLowerCase().includes(search.trim().toLowerCase());
  const tag = params.get("tag") || "";
  const assignee = params.get("assignee") || "";
  const taskStatus = params.get("status") || "";
  const listing = Boolean(tag || assignee);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/tasks/dashboard", { headers: getDataAuthHeaders(false) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((body as any)?.error || `Request failed (${response.status})`);
      setData(body as { tags: Row[]; assignees: Row[]; ai?: { waiting: number; stopped: string; usage?: { day: string; calls: number; promptTokens: number; outputTokens: number; thoughtTokens: number }[] } | null });
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { if (!listing) void load(); }, [load, listing]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden && !listing) void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load, listing]);

  const wa = (data as any)?.whatsapp as null | { calls: number; lastCallAt: string; badSignature: number; lastBadSignatureAt: string; otherNumber: number; lastOtherNumberId: string; lastError: string; lastErrorAt: string; missing: string[]; phoneNumberId: string; waiting: number; made: number; lastMessageAt: string };
  const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
  // The first thing that stops WhatsApp messages from becoming tasks, in plain words.
  const waProblem = !wa ? "" : wa.missing.length ? `not ready. Missing in the server settings: ${wa.missing.join(", ")}.`
    : wa.badSignature ? `Meta's calls are being refused (${wa.badSignature} since the last restart, last ${when(wa.lastBadSignatureAt)}): the App Secret in the server setting WA_APP_SECRET does not match the Meta app.`
    : wa.otherNumber ? `messages are arriving for a different number. Meta sends Phone Number ID ${wa.lastOtherNumberId}, but the server setting WA_PHONE_NUMBER_ID is ${wa.phoneNumberId}.`
    : wa.lastError ? `a message could not be processed (${when(wa.lastErrorAt)}): ${wa.lastError}`
    : "";

  if (listing) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setParams({})} className="rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase text-black hover:bg-slate-100">← Dashboard</button>
        <TasksView key={`${tag}|${assignee}|${taskStatus}`} view="dashboard" dashboardFilter={{ tag, assignee, taskStatus, title: `${params.get("name") || "Tasks"}${taskStatus ? " · " + taskStatus : ""}` }} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <MasterHeader title="Tasks Dashboard">
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search tag or assignee" className="h-8 w-64 max-w-[45vw] rounded border-2 border-black bg-yellow-50 px-2 text-sm" />
      </MasterHeader>
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {data?.ai?.stopped ? (
        <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">
          AI tagging has stopped: {data.ai.stopped} {data.ai.waiting} task{data.ai.waiting === 1 ? " is" : "s are"} waiting. It starts again by itself within 10 minutes of the problem being fixed.
        </div>
      ) : data?.ai?.waiting ? (
        <div className="text-xs font-bold text-black">AI is reading: {data.ai.waiting} task{data.ai.waiting === 1 ? "" : "s"} waiting for tags.</div>
      ) : null}
      {wa ? (
        <div className={`rounded border-2 p-2 text-xs font-bold ${waProblem ? "border-red-700 bg-red-50 text-red-800" : "border-black bg-white text-black"}`}>
          WhatsApp intake: {waProblem || (wa.made || wa.waiting ? `working. ${wa.made} message${wa.made === 1 ? "" : "s"} made into tasks, ${wa.waiting} waiting to be sorted. Last message ${when(wa.lastMessageAt)}.` : `switched on, but no message has reached the app yet${wa.calls ? ` (${wa.calls} call${wa.calls === 1 ? "" : "s"} from Meta since the last restart, none with a message)` : " (no call from Meta since the last restart)"}.`)}
        </div>
      ) : null}
      {data?.ai?.usage?.length ? (
        <div className="text-xs text-black">
          <span className="font-bold">AI use: </span>
          {data.ai.usage.map((day) => `${day.day.slice(8)}/${day.day.slice(5, 7)}: ${day.calls} reads, ${(day.promptTokens / 1000).toFixed(0)}k in, ${((day.outputTokens + day.thoughtTokens) / 1000).toFixed(0)}k out (of which ${(day.thoughtTokens / 1000).toFixed(0)}k thinking)`).join("  ·  ")}
        </div>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row">
        <CountTable title="Tag wise" first="Tag" rows={(data?.tags || []).filter(hit)} open={(row, status) => setParams({ tag: row.id, status, name: row.name })} />
        <CountTable title="Assignee wise" first="Assignee" rows={(data?.assignees || []).filter(hit)} open={(row, status) => setParams({ assignee: row.id, status, name: row.name })} />
      </div>
    </div>
  );
}
