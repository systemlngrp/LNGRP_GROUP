import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarPlus, ClipboardList } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

/**
 * One link for salesmen (owner, 8-Dec-2026): New Order or New Schedule. A user with
 * only one of the two pages goes straight into it.
 */
export function NewEntry() {
  const navigate = useNavigate();
  const { canOpenPage } = useAuth();
  const canOrder = canOpenPage("/orders/form");
  const canSchedule = canOpenPage("/orders/new-schedule");

  useEffect(() => {
    if (canOrder && !canSchedule) navigate("/orders/form", { replace: true });
    else if (canSchedule && !canOrder) navigate("/orders/new-schedule", { replace: true });
  }, [canOrder, canSchedule, navigate]);

  if (!canOrder && !canSchedule) {
    return <div className="p-6 text-center text-sm font-semibold text-slate-600">You do not have access to New Order or New Schedule.</div>;
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 py-4">
      <h2 className="text-center text-xl font-bold uppercase tracking-tight text-black">New Entry</h2>
      <p className="text-center text-sm text-slate-600">What do you want to enter?</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {canOrder && (
          <button
            type="button"
            onClick={() => navigate("/orders/form")}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 to-emerald-100 px-6 py-8 text-emerald-900 shadow-sm transition hover:shadow-md active:scale-[0.98]"
          >
            <ClipboardList className="h-12 w-12" />
            <span className="text-xl font-black">New Order</span>
            <span className="text-xs font-semibold text-emerald-700">Punch a new order with PO, item, qty and rate</span>
          </button>
        )}
        {canSchedule && (
          <button
            type="button"
            onClick={() => navigate("/orders/new-schedule")}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-sky-300 bg-gradient-to-br from-sky-50 to-sky-100 px-6 py-8 text-sky-900 shadow-sm transition hover:shadow-md active:scale-[0.98]"
          >
            <CalendarPlus className="h-12 w-12" />
            <span className="text-xl font-black">New Schedule</span>
            <span className="text-xs font-semibold text-sky-700">Add a delivery schedule to an order</span>
          </button>
        )}
      </div>
    </div>
  );
}
