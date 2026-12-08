import React from "react";
import { CheckCircle2 } from "lucide-react";
import type { PendingScheduleOrder } from "../lib/scheduleEntry";
import { fmtDmy, fmtQty, fmtRate } from "../lib/scheduleEntry";

/**
 * Orders still to be scheduled: cards on a phone, a table on a wider screen
 * (owner, 8-Dec-2026). Tapping a row picks the order when onSelect is given.
 */
export function PendingScheduleOrders({
  rows,
  selectedId,
  onSelect,
  showCompany = true,
  emptyText = "No orders pending scheduling.",
}: {
  rows: PendingScheduleOrder[];
  selectedId?: string;
  onSelect?: (row: PendingScheduleOrder) => void;
  showCompany?: boolean;
  emptyText?: string;
}) {
  if (!rows.length) return <div className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-sm font-semibold text-slate-500">{emptyText}</div>;
  const pick = (row: PendingScheduleOrder) => onSelect?.(row);
  return (
    <>
      <div className="space-y-3 md:hidden">
        {rows.map((row) => {
          const selected = row.order.id === selectedId;
          return (
            <button
              key={row.order.id}
              type="button"
              onClick={() => pick(row)}
              disabled={!onSelect}
              className={`w-full rounded-xl border-2 p-3 text-left shadow-sm transition ${selected ? "border-sky-500 bg-sky-50 ring-2 ring-sky-200" : "border-slate-200 bg-white active:bg-slate-50"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-black text-slate-900">{row.order.orderNo}</div>
                  {showCompany && <div className="truncate text-xs font-semibold text-slate-600">{row.companyName}</div>}
                  <div className="text-xs text-slate-600">{row.itemName}{row.erp ? ` (${row.erp})` : ""}</div>
                </div>
                {selected && <CheckCircle2 className="h-6 w-6 shrink-0 text-sky-600" />}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <span className="text-slate-500">PO No.</span><span className="text-right font-semibold text-slate-800 break-all">{row.order.poNumber || "-"}</span>
                <span className="text-slate-500">PO Date</span><span className="text-right font-semibold text-slate-800">{fmtDmy((row.order as any).poDate || row.order.orderDate)}</span>
                <span className="text-slate-500">PO Rate</span><span className="text-right font-semibold text-slate-800">{fmtRate(row.order.rate)}</span>
                <span className="text-slate-500">Original PO Qty</span><span className="text-right font-semibold text-slate-800">{fmtQty(row.orderQty)}</span>
                <span className="text-slate-500">Already Scheduled</span><span className="text-right font-semibold text-slate-800">{fmtQty(row.scheduledQty)}</span>
                <span className="font-bold text-emerald-700">Yet to Schedule</span><span className="text-right text-sm font-black text-emerald-700">{fmtQty(row.yetToSchedule)}</span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border border-slate-300 bg-white md:block">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-slate-100 text-xs uppercase text-slate-700">
            <tr>
              <th className="border border-slate-300 px-2 py-2 text-left">Order No</th>
              {showCompany && <th className="border border-slate-300 px-2 py-2 text-left">Company</th>}
              <th className="border border-slate-300 px-2 py-2 text-left">Item (ERP)</th>
              <th className="border border-slate-300 px-2 py-2 text-left">PO No.</th>
              <th className="border border-slate-300 px-2 py-2 text-left">PO Date</th>
              <th className="border border-slate-300 px-2 py-2 text-right">PO Rate</th>
              <th className="border border-slate-300 px-2 py-2 text-right">Original PO Qty</th>
              <th className="border border-slate-300 px-2 py-2 text-right">Already Scheduled</th>
              <th className="border border-slate-300 px-2 py-2 text-right">Yet to Schedule</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const selected = row.order.id === selectedId;
              return (
                <tr key={row.order.id} onClick={() => pick(row)} className={`${onSelect ? "cursor-pointer hover:bg-sky-50" : ""} ${selected ? "bg-sky-100 font-semibold" : ""}`}>
                  <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{selected ? "✔ " : ""}{row.order.orderNo}</td>
                  {showCompany && <td className="border border-slate-300 px-2 py-1.5">{row.companyName}</td>}
                  <td className="border border-slate-300 px-2 py-1.5">{row.itemName}{row.erp ? ` (${row.erp})` : ""}</td>
                  <td className="border border-slate-300 px-2 py-1.5">{row.order.poNumber || "-"}</td>
                  <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{fmtDmy((row.order as any).poDate || row.order.orderDate)}</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right whitespace-nowrap">{fmtRate(row.order.rate)}</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right">{fmtQty(row.orderQty)}</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right">{fmtQty(row.scheduledQty)}</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right font-bold text-emerald-700">{fmtQty(row.yetToSchedule)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
