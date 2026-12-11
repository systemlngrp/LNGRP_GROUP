import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { formatDate } from "../lib/serial";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import type { Company, Firm } from "../types";

// Pending AI Approval (owner, 8-Dec-2026): orders punched by the AI from customers' mails wait
// here. The approver may correct the firm and the party, then Approve (the order goes on to the
// normal approval: rate rule or Pending Salesman Approval) or Reject (the order is cancelled).
// For Admin and users given this page in Users.

type AiOrder = {
  id: string;
  orderNo?: string;
  orderDate?: string;
  firmId?: string;
  firmName?: string;
  companyId?: string;
  companyName?: string;
  itemId?: string;
  erpCode?: string;
  itemDescription?: string;
  itemName?: string;
  qty: number;
  rate: number;
  orderAmount: number;
  poNumber?: string;
  poDate?: string;
  status?: string;
  aiTaskId?: string;
  orderMode?: string;
  aiNote?: string;
  remarks?: string;
  taskTitle?: string;
  whatsappSendStatus?: string;
  schedules: { id?: string; date: string; qty: number }[];
};
type ScheduleEdit = { id?: string; date: string; qty: string };
type RowEdit = { firmId?: string; companyId?: string; remark?: string; rate?: string; itemId?: string; qty?: string; schedules?: ScheduleEdit[] };
type PartyItem = { id: string; erp: string; name: string; source: string };

const fmt = (value: unknown) => Number(value || 0).toLocaleString("en-IN");
const authHeaders = (json = false) => {
  const token = localStorage.getItem("authToken") || "";
  return { ...(json ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}` };
};

export function OrdersPendingAiApproval() {
  const [companies] = useData<Company>("companies", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [rows, setRows] = useState<AiOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  // The items of each party, for correcting the item (loaded when a row is opened for editing).
  const [partyItems, setPartyItems] = useState<Record<string, PartyItem[]>>({});
  const loadItems = useCallback(async (companyId: string) => {
    if (!companyId || partyItems[companyId]) return;
    try {
      const response = await fetch(`/api/ai-orders/items?companyId=${encodeURIComponent(companyId)}`, { headers: authHeaders() });
      const body = await response.json().catch(() => []);
      setPartyItems((current) => ({ ...current, [companyId]: Array.isArray(body) ? body : [] }));
    } catch {
      setPartyItems((current) => ({ ...current, [companyId]: [] }));
    }
  }, [partyItems]);
  const [savingId, setSavingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/ai-orders?status=Pending", { headers: authHeaders() });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any)?.error || "Unable to load the AI orders.");
      setRows(Array.isArray(body) ? body : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const activeCompanies = useMemo(() => [...companies].filter((company: any) => company.active !== "No").sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))), [companies]);
  const words = searchWords(searchTerm);
  const shown = useMemo(() => rows.filter((row) => matchesTableSearch([row.orderNo, row.companyName, row.itemName, row.itemDescription, row.erpCode, row.poNumber, row.firmName, row.taskTitle], words)), [rows, words]);
  const setEdit = (id: string, patch: RowEdit) => setEdits((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  const schedulesOf = (row: AiOrder): ScheduleEdit[] => edits[row.id]?.schedules ?? row.schedules.map((entry) => ({ id: entry.id, date: entry.date, qty: String(entry.qty) }));
  const setSchedule = (row: AiOrder, index: number, patch: Partial<ScheduleEdit>) => setEdit(row.id, { schedules: schedulesOf(row).map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  // Any correction (firm, party, item, qty, schedule) needs a remark; filling a missing rate does not.
  const corrected = (row: AiOrder) => {
    const edit = edits[row.id] || {};
    const sameSchedules = !edit.schedules || (edit.schedules.length === row.schedules.length && edit.schedules.every((entry, at) => entry.id === row.schedules[at]?.id && entry.date === row.schedules[at]?.date && Number(entry.qty) === row.schedules[at]?.qty));
    return Boolean((edit.firmId && edit.firmId !== row.firmId) || (edit.companyId && edit.companyId !== row.companyId) || (edit.itemId && edit.itemId !== row.itemId)
      || (edit.qty !== undefined && Number(edit.qty) !== row.qty) || (row.rate > 0 && edit.rate !== undefined && Number(edit.rate) !== row.rate) || !sameSchedules);
  };

  const decide = async (row: AiOrder, decision: "Approve" | "Reject") => {
    const edit = edits[row.id] || {};
    const remark = String(edit.remark || "").trim();
    if (decision === "Reject" && !remark) { setError("Enter the remark to reject."); return; }
    const rate = Number(edit.rate ?? row.rate);
    if (decision === "Approve" && !(rate > 0)) { setError(`${row.orderNo}: enter the rate before approving.`); return; }
    if (decision === "Approve" && corrected(row) && !remark) { setError(`${row.orderNo}: enter a remark for the corrections before approving.`); return; }
    setSavingId(row.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/ai-orders/${encodeURIComponent(row.id)}/decision`, {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          decision, remark, rate: decision === "Approve" ? rate : undefined, firmId: edit.firmId || row.firmId, companyId: edit.companyId || row.companyId,
          ...(decision === "Approve" && edit.itemId ? { itemId: edit.itemId } : {}),
          ...(decision === "Approve" && edit.qty !== undefined ? { qty: Number(edit.qty) } : {}),
          ...(decision === "Approve" && edit.schedules ? { schedules: edit.schedules.map((entry) => ({ id: entry.id || "", date: entry.date, qty: Number(entry.qty) })) } : {}),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save the decision.");
      setMessage(decision === "Approve"
        ? `${body.orderNo || row.orderNo}: approved.${body.status === "Pending PH" ? " Now in Pending Salesman Approval." : ` Status: ${body.status}.`}`
        : `${row.orderNo}: rejected and cancelled.`);
      setRows((current) => current.filter((entry) => entry.id !== row.id));
      window.dispatchEvent(new Event("sync-data-orders"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingId("");
    }
  };

  const th = "px-3 py-2 border border-black whitespace-nowrap";
  const td = "px-3 py-2 border border-black align-top";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <div>
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending AI Approval</h2>
          <p className="mt-1 text-xs font-semibold text-slate-700">Orders punched by AI from customers' mails. Check and correct the firm, party, item, qty, rate and schedule (a correction needs a remark), then approve; or reject with a remark.</p>
        </div>
        <div className="relative w-72 max-w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input type="text" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search order, party, item, PO" className="h-9 w-full rounded border-2 border-black bg-yellow-50 pl-9 pr-3 text-sm" />
        </div>
      </div>

      {message ? <div className="rounded border-2 border-emerald-700 bg-emerald-50 p-2 text-sm font-bold text-emerald-900">{message}</div> : null}
      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-2 text-sm font-bold text-red-800">{error}</div> : null}

      <div className="overflow-x-auto border-2 border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100 text-xs font-black uppercase text-black">
            <tr>
              <th className={th}>Order</th>
              <th className={th}>Firm</th>
              <th className={th}>Party</th>
              <th className={th}>Item</th>
              <th className={th}>PO</th>
              <th className={th}>Qty</th>
              <th className={th}>Rate</th>
              <th className={th}>Schedule</th>
              <th className={th}>Mode</th>
              <th className={th}>From mail</th>
              <th className={th}>Remark</th>
              <th className={th}>Action</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr><td colSpan={11} className="h-16 text-center"><Spinner /></td></tr>
            ) : !shown.length ? (
              <tr><td colSpan={11} className="h-16 text-center text-sm font-semibold text-slate-600">No AI orders waiting.</td></tr>
            ) : shown.map((row) => {
              const edit = edits[row.id] || {};
              const firmId = edit.firmId ?? row.firmId ?? "";
              const companyId = edit.companyId ?? row.companyId ?? "";
              const busy = savingId === row.id;
              return (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className={`${td} whitespace-nowrap font-bold`}>{row.orderNo || "-"}<div className="text-[11px] font-normal text-slate-600">{row.orderDate ? formatDate(row.orderDate) : ""}</div></td>
                  <td className={td}>
                    <select value={firmId} onChange={(event) => setEdit(row.id, { firmId: event.target.value })} className="h-9 min-w-[150px] rounded border-2 border-black bg-yellow-50 px-1 text-xs font-semibold">
                      {firms.map((firm) => <option key={firm.id} value={firm.id}>{firm.firmName}</option>)}
                    </select>
                  </td>
                  <td className={td}>
                    <select value={companyId} onChange={(event) => setEdit(row.id, { companyId: event.target.value })} className="h-9 min-w-[200px] max-w-[260px] rounded border-2 border-black bg-yellow-50 px-1 text-xs font-semibold">
                      {!activeCompanies.some((company) => company.id === companyId) && companyId ? <option value={companyId}>{row.companyName || companyId}</option> : null}
                      {activeCompanies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                    </select>
                  </td>
                  <td className={`${td} min-w-[220px]`}>
                    {row.itemId ? <>{row.itemName || "-"}{row.erpCode ? <div className="text-[11px] text-slate-600">ERP {row.erpCode}</div> : null}</> : <span className="font-semibold">{row.itemDescription || "-"}</span>}
                    {edit.itemId === undefined ? (
                      <button type="button" onClick={() => { setEdit(row.id, { itemId: row.itemId || "" }); void loadItems(companyId); }} className="mt-1 block text-[11px] font-bold text-indigo-700 underline">Change item</button>
                    ) : (
                      <select value={edit.itemId} onFocus={() => void loadItems(companyId)} onChange={(event) => setEdit(row.id, { itemId: event.target.value })} className="mt-1 h-9 w-full max-w-[280px] rounded border-2 border-black bg-yellow-50 px-1 text-xs font-semibold">
                        <option value="">{partyItems[companyId] ? "Pick the item" : "Loading items…"}</option>
                        {(partyItems[companyId] || []).map((item) => <option key={item.id} value={item.id}>{item.name} (ERP {item.erp})</option>)}
                      </select>
                    )}
                    {row.aiNote ? <div className={`mt-1 text-[11px] ${/Rate not/.test(row.aiNote) ? "font-bold text-amber-800" : "text-slate-600"}`}>{row.aiNote}</div> : null}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{row.poNumber || "-"}{row.poDate ? <div className="text-[11px] text-slate-600">{formatDate(row.poDate)}</div> : null}</td>
                  <td className={td}>
                    <input type="text" inputMode="decimal" value={edit.qty ?? String(row.qty)} onChange={(event) => setEdit(row.id, { qty: event.target.value.replace(/[^0-9.]/g, "") })} className="h-9 w-24 rounded border-2 border-black bg-yellow-50 px-2 text-right text-xs font-bold" />
                  </td>
                  <td className={td}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={edit.rate ?? (row.rate > 0 ? String(row.rate) : "")}
                      onChange={(event) => setEdit(row.id, { rate: event.target.value.replace(/[^0-9.]/g, "") })}
                      placeholder="Enter rate"
                      className={`h-9 w-24 rounded border-2 px-2 text-right text-xs font-bold ${Number(edit.rate ?? row.rate) > 0 ? "border-black bg-yellow-50" : "border-red-600 bg-red-50"}`}
                    />
                  </td>
                  <td className={`${td} whitespace-nowrap text-xs`}>
                    {schedulesOf(row).map((entry, index) => (
                      <div key={`${entry.id || "new"}-${index}`} className="mb-1 flex items-center gap-1">
                        <input type="date" value={entry.date} onChange={(event) => setSchedule(row, index, { date: event.target.value })} className="h-8 rounded border border-black bg-yellow-50 px-1 text-[11px]" />
                        <input type="text" inputMode="decimal" value={entry.qty} onChange={(event) => setSchedule(row, index, { qty: event.target.value.replace(/[^0-9.]/g, "") })} className="h-8 w-20 rounded border border-black bg-yellow-50 px-1 text-right text-[11px] font-bold" />
                        <button type="button" title="Remove this schedule row" onClick={() => setEdit(row.id, { schedules: schedulesOf(row).filter((_, at) => at !== index) })} className="h-8 rounded border border-black px-1.5 text-[11px] font-bold text-red-700">✕</button>
                      </div>
                    ))}
                    <button type="button" onClick={() => setEdit(row.id, { schedules: [...schedulesOf(row), { date: "", qty: "" }] })} className="text-[11px] font-bold text-indigo-700 underline">+ Add date</button>
                  </td>
                  <td className={`${td} whitespace-nowrap text-xs font-bold`}>{row.orderMode || "-"}</td>
                  <td className={`${td} min-w-[180px] text-xs`}>{row.aiTaskId ? <a href={`#/tasks/all?task=${encodeURIComponent(row.aiTaskId)}`} className="font-semibold text-indigo-700 underline">{row.taskTitle || "Open task"}</a> : "-"}</td>
                  <td className={td}><input type="text" value={edit.remark || ""} onChange={(event) => setEdit(row.id, { remark: event.target.value })} maxLength={500} placeholder={corrected(row) ? "Needed: why corrected" : "Needed to reject"} className={`h-9 w-44 rounded border-2 px-2 text-xs ${corrected(row) && !String(edit.remark || "").trim() ? "border-red-600 bg-red-50" : "border-black bg-yellow-50"}`} /></td>
                  <td className={`${td} whitespace-nowrap`}>
                    <div className="flex gap-1">
                      <button type="button" disabled={busy} onClick={() => void decide(row, "Approve")} className="h-9 rounded border-2 border-black bg-emerald-600 px-3 text-xs font-black uppercase text-white disabled:opacity-50">Approve</button>
                      <button type="button" disabled={busy} onClick={() => void decide(row, "Reject")} className="h-9 rounded border-2 border-black bg-white px-3 text-xs font-black uppercase text-red-700 disabled:opacity-50">Reject</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
