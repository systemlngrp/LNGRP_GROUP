import { useEffect, useState } from "react";

// Schedule Cancel Qty with a remark, and the Cancel Master list (server/scheduleCancel.ts).

export type ScheduleCancelEntry = {
  id: string;
  at: string;
  firmId: string;
  scheduleId: string;
  scheduleNo: string;
  scheduledDate: string;
  orderId: string;
  orderNo: string;
  companyId: string;
  erpCode: string;
  qty: number;
  remark: string;
  source: string;
  byName: string;
  /** Cancelled before the log started: no remark known. */
  old: boolean;
};

const authHeaders = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });

async function send(url: string, body: unknown) {
  const response = await fetch(url, { method: "POST", headers: authHeaders(), body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || "Could not save the cancel.");
  return payload;
}

/** Adds qty to the schedule's cancelled qty and records it with the remark (one server step). */
export function cancelScheduleQty(scheduleId: string, qty: number, remark: string, source: string) {
  return send("/api/schedule-cancel", { scheduleId, qty, remark, source });
}

/** Order-level Cancel Qty (owner, 8-Dec-2026): the only way to cancel qty from an order. */
export function cancelOrderQty(orderId: string, qty: number, remark: string, source: string) {
  return send(`/api/orders/${encodeURIComponent(orderId)}/cancel-qty`, { qty, remark, source });
}

/** Records cancels already saved on the schedules (Pending Scheduling, auto-cancel). */
export function logScheduleCancels(entries: Array<{ scheduleId: string; qty: number; remark: string; source: string }>) {
  return send("/api/schedule-cancel-logs", { entries });
}

export function useScheduleCancels(enabled = true) {
  const [rows, setRows] = useState<ScheduleCancelEntry[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    fetch("/api/schedule-cancel-logs", { headers: authHeaders() })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error || "Could not load cancels.");
        if (alive) { setRows(Array.isArray(payload) ? payload : []); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [enabled, version]);
  return { rows, loading, error, reload: () => setVersion((value) => value + 1) };
}
