import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useData } from "../hooks/useData";
import type { Company, Firm } from "../types";

// Owner, 26-Dec-2026: order Cancel Qty requests wait here for a Salesman to confirm or reject.
type Req = { id: string; orderId: string; orderNo: string; firmId: string; companyId: string; erpCode: string; orderQty: number; qty: number; remark: string; source: string; status: string; requestedBy: string; requestedAt: string; decidedBy?: string; decidedAt?: string; rejectReason?: string };
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
const when = (v?: string) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");

export function PendingCancelApproval() {
  const [tab, setTab] = useState<"Pending" | "Confirmed" | "Rejected">("Pending");
  const [rows, setRows] = useState<Req[]>([]);
  const [canDecide, setCanDecide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [companies] = useData<Company>("companies", [], { fields: ["id", "name"] } as any);
  const [firms] = useData<Firm>("firms", []);
  const companyName = useMemo(() => new Map(companies.map((c: any) => [String(c.id), String(c.name || "")])), [companies]);
  const firmName = useMemo(() => new Map(firms.map((f: any) => [String(f.id), String(f.shortName || f.name || "")])), [firms]);

  const load = async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch(`/api/order-cancel-requests?status=${tab}`, { headers: headers() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not load");
      setRows(j.rows || []); setCanDecide(Boolean(j.canDecide));
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [tab]);

  const decide = async (req: Req, action: "confirm" | "reject") => {
    let reason = "";
    if (action === "reject") { reason = window.prompt(`Reason for rejecting the cancel of ${req.qty} on ${req.orderNo}?`) || ""; if (!reason.trim()) return; }
    else if (!window.confirm(`Cancel ${req.qty} from order ${req.orderNo}? This cancels the qty on the order.`)) return;
    setBusy(req.id); setError("");
    try {
      const r = await fetch(`/api/order-cancel-requests/${req.id}/decide`, { method: "POST", headers: headers(), body: JSON.stringify({ action, reason }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not save");
      await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };

  const TH = "border border-black px-2 py-2 text-left text-xs font-black uppercase";
  const TD = "border border-black px-2 py-2 text-sm";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3">
        <div><h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending Cancel Approval</h2></div>
        <button type="button" style={{ width: "auto" }} onClick={() => void load()} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-2 text-sm font-bold"><RefreshCw size={15} /> Refresh</button>
      </div>
      <div className="flex gap-2">
        {(["Pending", "Confirmed", "Rejected"] as const).map((t) => (
          <button key={t} type="button" style={{ width: "auto" }} onClick={() => setTab(t)} className={`rounded-full border-2 px-4 py-1.5 text-sm font-black ${tab === t ? "border-indigo-700 bg-indigo-700 text-white" : "border-slate-400 bg-white text-slate-800"}`}>{t}</button>
        ))}
      </div>
      {!canDecide && tab === "Pending" ? <div className="rounded border border-amber-400 bg-amber-50 p-2 text-xs font-bold text-amber-900">Only a Salesman can confirm or reject these requests.</div> : null}
      {error ? <div className="rounded border-2 border-red-500 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</div> : null}
      <div className="overflow-x-auto rounded border border-black">
        <table className="min-w-full border-collapse">
          <thead className="bg-indigo-700 text-white">
            <tr>
              {["Order No", "Firm", "Company", "ERP", "Order Qty", "Cancel Qty", "Remark", "Asked By", "Asked On", ...(tab === "Pending" ? ["Action"] : ["Decided By", "Decided On", ...(tab === "Rejected" ? ["Reject Reason"] : [])])].map((h) => <th key={h} className={TH}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={12} className="px-3 py-8 text-center font-bold text-slate-500">Loading…</td></tr> : rows.length === 0 ? <tr><td colSpan={12} className="px-3 py-8 text-center font-bold text-slate-500">No {tab.toLowerCase()} requests.</td></tr> : rows.map((r) => (
              <tr key={r.id} className="odd:bg-white even:bg-slate-50">
                <td className={`${TD} font-black text-indigo-800 whitespace-nowrap`}>{r.orderNo}</td>
                <td className={TD}>{firmName.get(String(r.firmId)) || "-"}</td>
                <td className={TD}>{companyName.get(String(r.companyId)) || "-"}</td>
                <td className={TD}>{r.erpCode || "-"}</td>
                <td className={`${TD} text-right tabular-nums`}>{Number(r.orderQty || 0).toLocaleString("en-IN")}</td>
                <td className={`${TD} text-right font-black text-red-700 tabular-nums`}>{Number(r.qty || 0).toLocaleString("en-IN")}</td>
                <td className={TD}>{r.remark}</td>
                <td className={TD}>{r.requestedBy}</td>
                <td className={`${TD} whitespace-nowrap`}>{when(r.requestedAt)}</td>
                {tab === "Pending" ? (
                  <td className={`${TD} whitespace-nowrap`}>
                    {canDecide ? (
                      <div className="flex gap-1">
                        <button type="button" style={{ width: "auto" }} disabled={busy === r.id} onClick={() => void decide(r, "confirm")} className="rounded bg-emerald-600 px-3 py-1 text-xs font-black text-white disabled:opacity-50">Confirm</button>
                        <button type="button" style={{ width: "auto" }} disabled={busy === r.id} onClick={() => void decide(r, "reject")} className="rounded bg-red-600 px-3 py-1 text-xs font-black text-white disabled:opacity-50">Reject</button>
                      </div>
                    ) : <span className="text-xs font-bold text-slate-500">Waiting for Salesman</span>}
                  </td>
                ) : (
                  <>
                    <td className={TD}>{r.decidedBy || "-"}</td>
                    <td className={`${TD} whitespace-nowrap`}>{when(r.decidedAt)}</td>
                    {tab === "Rejected" ? <td className={TD}>{r.rejectReason || "-"}</td> : null}
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
