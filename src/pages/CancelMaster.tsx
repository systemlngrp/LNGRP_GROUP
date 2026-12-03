import React, { useEffect, useMemo, useState } from "react";

import { Select } from "../components/Select";
import { ExcelExport } from "../components/ExcelExport";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { ReportFilterBox, DateRangeFilter, FILTER_LABEL } from "../components/ReportFilterBox";
import { useData } from "../hooks/useData";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { Firm, Order } from "../types";
import { formatDate } from "../lib/utils";
import { getFirmDisplayNameById } from "../lib/firmDisplay";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { useScheduleCancels } from "../lib/scheduleCancel";

// Cancel Master (owner's rule, 3-Dec-2026): every cancel of order-schedule qty, with its remark,
// screen and user. Cancels saved before the log started show once per schedule as
// "Old cancel – no remark".

const dateOf = (at: string) => String(at || "").slice(0, 10);
const timeOf = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) || !String(at).includes("T") ? "" : date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
};

export function CancelMaster() {
  const cancels = useScheduleCancels();
  const [orders] = useData<Order>("orders", [], { firmScope: "all" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [companies] = useData<any>("companies", [], { firmScope: "all" });
  const { resolveOrderItem } = useOrderItemCatalog();

  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");

  const rows = useMemo(() => {
    const orderById = new Map(orders.map((order) => [order.id, order]));
    const companyById = new Map((companies as any[]).map((company) => [String(company.id), String(company.name || "")]));
    return cancels.rows.map((entry) => {
      const order = orderById.get(entry.orderId);
      const item = order ? resolveOrderItem(order) : null;
      return {
        ...entry,
        date: dateOf(entry.at),
        time: timeOf(entry.at),
        orderNo: entry.orderNo || order?.orderNo || "",
        firm: getFirmDisplayNameById(entry.firmId || order?.firmId, firms, order?.firmName),
        party: companyById.get(entry.companyId || String(order?.companyId || "")) || "",
        item: item?.name || "",
        erp: String(entry.erpCode || item?.erp || order?.erpCode || ""),
      };
    });
  }, [cancels.rows, companies, firms, orders, resolveOrderItem]);

  const optionsOf = (pick: (row: (typeof rows)[number]) => string) =>
    Array.from(new Set(rows.map(pick).filter(Boolean))).sort().map((value) => ({ value, label: value }));
  const firmOptions = useMemo(() => optionsOf((row) => row.firm), [rows]);
  const partyOptions = useMemo(() => optionsOf((row) => row.party), [rows]);
  const itemOptions = useMemo(() => optionsOf((row) => row.item), [rows]);
  const sourceOptions = useMemo(() => optionsOf((row) => row.source), [rows]);
  const userOptions = useMemo(() => optionsOf((row) => row.byName), [rows]);

  const filtered = useMemo(() => {
    const words = searchWords(search);
    return rows.filter((row) => {
      if (dateFrom && row.date < dateFrom) return false;
      if (dateTo && row.date > dateTo) return false;
      if (firmFilter && row.firm !== firmFilter) return false;
      if (partyFilter && row.party !== partyFilter) return false;
      if (itemFilter && row.item !== itemFilter) return false;
      if (sourceFilter && row.source !== sourceFilter) return false;
      if (userFilter && row.byName !== userFilter) return false;
      return matchesTableSearch([formatDate(row.date), row.orderNo, row.scheduleNo, formatDate(row.scheduledDate), row.firm, row.party, row.item, row.erp, row.qty, row.remark, row.source, row.byName], words);
    });
  }, [dateFrom, dateTo, firmFilter, itemFilter, partyFilter, rows, search, sourceFilter, userFilter]);

  const { sorted, sort, toggle } = useTableSort(filtered, (row, key) => {
    if (key === "qty") return row.qty;
    if (key === "date") return row.at;
    return String((row as any)[key] || "");
  }, [], { key: "date", direction: "desc" });
  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems } = useClientPagination(sorted, 50);
  useEffect(() => setPage(1), [dateFrom, dateTo, firmFilter, itemFilter, partyFilter, search, sourceFilter, userFilter, setPage]);

  const totalQty = filtered.reduce((sum, row) => sum + row.qty, 0);
  const excelRows = useMemo(() => sorted.map((row) => ({
    "Cancel Date": formatDate(row.date),
    Time: row.time,
    "Order No.": row.orderNo,
    "Schedule No.": row.scheduleNo,
    "Schedule Date": formatDate(row.scheduledDate),
    Firm: row.firm,
    Party: row.party,
    Item: row.item,
    ERP: row.erp,
    "Cancel Qty": row.qty,
    Remark: row.remark,
    Screen: row.source,
    "Cancelled By": row.byName,
  })), [sorted]);

  const hasFilters = Boolean(search.trim() || dateFrom || dateTo || firmFilter || partyFilter || itemFilter || sourceFilter || userFilter);
  const clear = () => { setSearch(""); setDateFrom(""); setDateTo(""); setFirmFilter(""); setPartyFilter(""); setItemFilter(""); setSourceFilter(""); setUserFilter(""); };
  const headers: Array<[string, string, boolean?]> = [
    ["Cancel Date", "date"], ["Order No.", "orderNo"], ["Schedule No.", "scheduleNo"], ["Schedule Date", "scheduledDate"], ["Firm", "firm"],
    ["Party", "party"], ["Item", "item"], ["ERP", "erp"], ["Cancel Qty", "qty", true], ["Remark", "remark"], ["Screen", "source"], ["Cancelled By", "byName"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Cancel Master</h2>
        <ExcelExport data={excelRows} fileName="Cancel_Master" sheetName="Cancels" />
      </div>

      <ReportFilterBox search={search} onSearch={setSearch} hasFilters={hasFilters} onClear={clear}>
        <DateRangeFilter from={dateFrom} to={dateTo} onFrom={setDateFrom} onTo={setDateTo} fromLabel="Cancel From" toLabel="Cancel To" />
        <div className="min-w-0"><span className={FILTER_LABEL}>Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className={FILTER_LABEL}>Party</span><Select compact value={partyFilter} onChange={setPartyFilter} options={partyOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className={FILTER_LABEL}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className={FILTER_LABEL}>Screen</span><Select compact value={sourceFilter} onChange={setSourceFilter} options={sourceOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className={FILTER_LABEL}>Cancelled By</span><Select compact value={userFilter} onChange={setUserFilter} options={userOptions} placeholder="All" /></div>
      </ReportFilterBox>

      <div className="text-xs font-bold text-slate-700">
        {cancels.loading ? "Loading…" : cancels.error ? <span className="text-red-700">{cancels.error}</span> : `${filtered.length.toLocaleString("en-IN")} cancels · ${totalQty.toLocaleString("en-IN")} qty`}
      </div>

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full border-collapse border border-black text-sm">
          <thead className="bg-slate-100">
            <tr>
              {headers.map(([label, key, right]) => (
                <th key={key} className={`border border-black px-2 py-1.5 ${right ? "text-right" : ""}`}><SortHeader label={label} sortKey={key} sort={sort} onToggle={toggle} align={right ? "right" : "center"} /></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paginatedItems.length === 0 ? (
              <tr><td colSpan={headers.length} className="h-16 text-center text-sm text-slate-500">{cancels.loading ? "Loading…" : "No cancels match the filters."}</td></tr>
            ) : paginatedItems.map((row) => (
              <tr key={row.id} className={`align-top hover:bg-slate-50 ${row.old ? "text-slate-600" : ""}`}>
                <td className="whitespace-nowrap border border-black px-2 py-1.5">{formatDate(row.date)}{row.time ? <div className="text-[10px] text-slate-500">{row.time}</div> : null}</td>
                <td className="whitespace-nowrap border border-black px-2 py-1.5 font-semibold">{row.orderNo}</td>
                <td className="whitespace-nowrap border border-black px-2 py-1.5">{row.scheduleNo}</td>
                <td className="whitespace-nowrap border border-black px-2 py-1.5">{formatDate(row.scheduledDate)}</td>
                <td className="border border-black px-2 py-1.5">{row.firm}</td>
                <td className="border border-black px-2 py-1.5">{row.party}</td>
                <td className="border border-black px-2 py-1.5">{row.item || "-"}</td>
                <td className="border border-black px-2 py-1.5">{row.erp}</td>
                <td className="border border-black px-2 py-1.5 text-right font-bold tabular-nums">{row.qty.toLocaleString("en-IN")}</td>
                <td className={`min-w-[220px] border border-black px-2 py-1.5 ${row.old ? "italic" : ""}`}>{row.remark}</td>
                <td className="border border-black px-2 py-1.5 text-xs">{row.source}</td>
                <td className="border border-black px-2 py-1.5">{row.byName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ClientPagination page={page} pageSize={pageSize} totalItems={totalItems} onPageChange={setPage} onPageSizeChange={setPageSize} pageSizeOptions={[50, 100, 250]} />
    </div>
  );
}
