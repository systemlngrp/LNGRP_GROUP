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
      <MasterHeader title="Tasks Dashboard" />
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      {data?.ai?.stopped ? (
        <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-800">
          AI tagging has stopped: {data.ai.stopped} {data.ai.waiting} task{data.ai.waiting === 1 ? " is" : "s are"} waiting. It starts again by itself within 10 minutes of the problem being fixed.
        </div>
      ) : data?.ai?.waiting ? (
        <div className="text-xs font-bold text-black">AI is reading: {data.ai.waiting} task{data.ai.waiting === 1 ? "" : "s"} waiting for tags.</div>
      ) : null}
      {data?.ai?.usage?.length ? (
        <div className="text-xs text-black">
          <span className="font-bold">AI use: </span>
          {data.ai.usage.map((day) => `${day.day.slice(8)}/${day.day.slice(5, 7)}: ${day.calls} reads, ${(day.promptTokens / 1000).toFixed(0)}k in, ${((day.outputTokens + day.thoughtTokens) / 1000).toFixed(0)}k out (of which ${(day.thoughtTokens / 1000).toFixed(0)}k thinking)`).join("  ·  ")}
        </div>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row">
        <CountTable title="Tag wise" first="Tag" rows={data?.tags || []} open={(row, status) => setParams({ tag: row.id, status, name: row.name })} />
        <CountTable title="Assignee wise" first="Assignee" rows={data?.assignees || []} open={(row, status) => setParams({ assignee: row.id, status, name: row.name })} />
      </div>
    </div>
  );
}
