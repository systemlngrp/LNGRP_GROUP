import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Spinner } from "../components/Spinner";
import { formatDate } from "../lib/serial";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";

// Pending Qty Approval (owner, 7-Dec-2026): Additional Order Qty requests from Orders
// Master wait here for Admin. Approve raises the order qty (extra goes to Pending
// Scheduling); Reject leaves the order as it is.

type QtyRequest = {
  id: string;
  orderId: string;
  orderNo?: string;
  currentQty?: number | string;
  additionalQty: number | string;
  poNumber?: string;
  poDate?: string;
  reason?: string;
  status: string;
  requestedBy?: string;
  requestedAt?: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionRemark?: string;
  oldQty?: number | string;
  newQty?: number | string;
  orderQty?: number | string;
  rate?: number | string;
  orderDate?: string;
  orderPoNumber?: string;
  erpCode?: string;
  itemDescription?: string;
  companyName?: string;
  npdItemName?: string;
};

const num = (value: unknown) => Number(value || 0);
const fmt = (value: unknown) => num(value).toLocaleString("en-IN");
const when = (iso?: string) => {
  const time = Date.parse(String(iso || ""));
  return Number.isFinite(time) ? new Date(time).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).replace(",", "") : "-";
};

export function PendingQtyApproval() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [tab, setTab] = useState<"Pending" | "Approved" | "Rejected">("Pending");
  const [rows, setRows] = useState<QtyRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/order-qty-requests?status=${encodeURIComponent(tab)}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json().catch(() => []);
      if (!response.ok) throw new Error((body as any)?.error || "Unable to load the requests.");
      setRows(Array.isArray(body) ? body : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [tab]);
  useEffect(() => { void load(); }, [load]);

  const words = searchWords(searchTerm);
  const shown = useMemo(() => rows.filter((row) => matchesTableSearch([row.orderNo, row.companyName, row.npdItemName, row.itemDescription, row.erpCode, row.reason, row.requestedBy, row.poNumber], words)), [rows, words]);

  const decide = async (row: QtyRequest, decision: "Approve" | "Reject") => {
    const remark = String(remarks[row.id] || "").trim();
    if (decision === "Reject" && !remark) { setError("Enter the remark to reject."); return; }
    setSavingId(row.id); setError(""); setMessage("");
    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await fetch(`/api/order-qty-requests/${encodeURIComponent(row.id)}/decision`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ decision, remark }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save the decision.");
      setMessage(decision === "Approve" ? `${row.orderNo}: ${num(row.additionalQty) < 0 ? "−" : "+"}${fmt(Math.abs(num(row.additionalQty)))} approved. New Order Qty ${fmt(num(row.orderQty) + num(row.additionalQty))}.` : `${row.orderNo}: request rejected.`);
      setRows((current) => current.filter((entry) => entry.id !== row.id));
      window.dispatchEvent(new Event("sync-data-orders"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingId("");
    }
  };

  const th = "px-3 py-2 border border-black whitespace-nowrap";
  const td = "px-3 py-2 border border-black";

  return (
    <div className="space-y-4">
      <div className="border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending Qty Approval</h2>
        <p className="mt-1 text-xs font-semibold text-slate-600">Additional Order Qty requests from Orders Master. Approve adds (+) or reduces (−) the order qty; extra qty goes back to Pending Scheduling. A reduction cannot go below the qty already scheduled.</p>
      </div>
      {!isAdmin ? <div className="rounded border-2 border-amber-600 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">Only Admin can approve or reject. You can see the requests.</div> : null}
      {message ? <div role="status" className="rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-900">{message}</div> : null}
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 px-4 py-2 text-sm font-bold text-red-700">{error}</div> : null}

      <div className="flex flex-wrap items-center gap-2">
        {(["Pending", "Approved", "Rejected"] as const).map((value) => (
          <button key={value} type="button" onClick={() => setTab(value)} className={`rounded border-2 px-4 py-1.5 text-sm font-bold ${tab === value ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white"}`}>{value}</button>
        ))}
        <div className="relative ml-auto w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input type="text" placeholder="Search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm" />
        </div>
      </div>

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100">
            <tr>
              <th className={th}>SL No</th>
              <th className={th}>Order No</th>
              <th className={th}>Company</th>
              <th className={th}>Item</th>
              <th className={th}>Current Qty</th>
              <th className={th}>Qty Change</th>
              <th className={th}>New Total</th>
              <th className={th}>Rate</th>
              <th className={th}>Revised PO</th>
              <th className={th}>Reason</th>
              <th className={th}>Requested</th>
              {tab === "Pending" ? <><th className={th}>Remark</th><th className={th}>Action</th></> : <><th className={th}>Decided</th><th className={th}>Remark</th></>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={13} className="h-16 text-center"><Spinner size={20} /></td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={13} className="h-16 text-center text-sm font-semibold text-slate-500">No {tab.toLowerCase()} requests.</td></tr>
            ) : shown.map((row, index) => {
              const current = tab === "Pending" ? num(row.orderQty) : num(row.oldQty ?? row.currentQty);
              const total = tab === "Approved" ? num(row.newQty) : current + num(row.additionalQty);
              return (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className={`${td} font-bold`}>{index + 1}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.orderNo || "-"}<div className="text-[11px] text-slate-500">{row.orderDate ? formatDate(row.orderDate) : ""}</div></td>
                  <td className={`${td} min-w-[180px]`}>{row.companyName || "-"}</td>
                  <td className={`${td} min-w-[200px]`}>{row.npdItemName || row.itemDescription || "-"}{row.erpCode ? <div className="text-[11px] text-slate-500">{row.erpCode}</div> : null}</td>
                  <td className={`${td} text-right`}>{fmt(current)}</td>
                  <td className={`${td} text-right font-bold ${num(row.additionalQty) < 0 ? "text-red-700" : "text-emerald-700"}`}>{num(row.additionalQty) < 0 ? "−" : "+"}{fmt(Math.abs(num(row.additionalQty)))}</td>
                  <td className={`${td} text-right font-bold`}>{fmt(total)}</td>
                  <td className={`${td} text-right`}>{num(row.rate).toFixed(2)}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.poNumber || "-"}{row.poDate ? <div className="text-[11px] text-slate-500">{formatDate(row.poDate)}</div> : null}</td>
                  <td className={`${td} min-w-[160px]`}>{row.reason || "-"}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.requestedBy || "-"}<div className="text-[11px] text-slate-500">{when(row.requestedAt)}</div></td>
                  {tab === "Pending" ? (
                    <>
                      <td className={td}><input type="text" value={remarks[row.id] || ""} onChange={(e) => setRemarks((prev) => ({ ...prev, [row.id]: e.target.value }))} placeholder="Remark (needed to reject)" maxLength={500} className="w-48 rounded border-2 border-black px-2 py-1" disabled={!isAdmin} /></td>
                      <td className={td}>
                        {isAdmin ? (
                          <div className="flex gap-2">
                            <button type="button" disabled={savingId === row.id} onClick={() => void decide(row, "Approve")} className="rounded bg-emerald-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-50">{savingId === row.id ? <Spinner size={12} className="text-white" /> : "Approve"}</button>
                            <button type="button" disabled={savingId === row.id} onClick={() => void decide(row, "Reject")} className="rounded bg-rose-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-50">Reject</button>
                          </div>
                        ) : <span className="text-xs text-slate-500">Admin only</span>}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={`${td} whitespace-nowrap`}>{row.decidedBy || "-"}<div className="text-[11px] text-slate-500">{when(row.decidedAt)}</div></td>
                      <td className={`${td} min-w-[160px]`}>{row.decisionRemark || "-"}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
