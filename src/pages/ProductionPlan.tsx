import { FilterBox } from "../components/FilterBox";
import { displayJobNo } from "../lib/jobNumber";
import React, { useState, useMemo } from "react";
import { useData } from "../hooks/useData";
import { Production, OrderSchedule, Order, Company, SampleRequest, Setting, FluteMaster } from "../types";
import { formatDate } from "../lib/serial";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { Download, FileText, Pencil } from "lucide-react";
import { exportsAllowed } from "../lib/exportPolicy";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { resolveProductionPlanCompany } from "../lib/productionPlanCompany";
import { MultiSelect } from "../components/MultiSelect";
import { buildReportPdf, computeProductionPlanRows, productionPlanPdfSpec } from "../lib/reports/whatsappReports";
import { SendReportWhatsappButton } from "../components/SendReportWhatsappButton";
import { useAuth } from "../auth/AuthContext";
import { useServerReport } from "../hooks/useServerReport";

export function ProductionPlan() {
  const { activeFirm, user } = useAuth();
  const isAdmin = user?.role === "Admin";
  // Owner, 21-Dec-2026: Admin edits a job's plan qty, never above what its schedule allows (checked on the server too).
  const [qtyEdit, setQtyEdit] = useState<{ job: Production; limit: { scheduleNo: string; scheduleQty: number; otherQty: number; maxQty: number; candidates?: Array<{ id: string; scheduleNo: string; scheduledDate: string; qty: number; linked: boolean }> } | null; linkSel: string[]; loading: boolean; qty: string; reason: string; saving: boolean; error: string } | null>(null);
  const authHeaders = (): Record<string, string> => { const t = window.localStorage.getItem("authToken") || ""; return t ? { Authorization: `Bearer ${t}` } : {}; };
  const openQtyEdit = async (job: Production) => {
    setQtyEdit({ job, limit: null, linkSel: [], loading: true, qty: String(job.qty ?? ""), reason: "", saving: false, error: "" });
    try {
      const r = await fetch(`/api/productions/${job.id}/plan-qty-limit`, { headers: authHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not load the schedule limit.");
      setQtyEdit((e) => e && { ...e, loading: false, limit: d.limit, linkSel: (d.limit?.candidates || []).filter((c: { linked: boolean }) => c.linked).map((c: { id: string }) => String(c.id)), error: d.limit ? "" : "This job has no schedule, so its qty can't be edited here." });
    } catch (err) {
      setQtyEdit((e) => e && { ...e, loading: false, error: (err as Error).message });
    }
  };
  const editMax = (e: NonNullable<typeof qtyEdit>) => {
    if (!e.limit) return 0;
    const added = (e.limit.candidates || []).filter((c) => e.linkSel.includes(String(c.id))).reduce((sum, c) => sum + c.qty, 0);
    return Math.max(0, e.limit.scheduleQty + added - e.limit.otherQty);
  };
  const saveQtyEdit = async () => {
    if (!qtyEdit) return;
    const qty = Number(qtyEdit.qty);
    if (!(qty > 0)) { setQtyEdit({ ...qtyEdit, error: "Enter a plan qty above 0." }); return; }
    if (qtyEdit.limit && qty > editMax(qtyEdit)) { setQtyEdit({ ...qtyEdit, error: `Max ${editMax(qtyEdit).toLocaleString("en-IN")} – schedule qty ${qtyEdit.limit.scheduleQty.toLocaleString("en-IN")}, other jobs ${qtyEdit.limit.otherQty.toLocaleString("en-IN")}.` }); return; }
    if (!qtyEdit.reason.trim()) { setQtyEdit({ ...qtyEdit, error: "Enter a reason." }); return; }
    setQtyEdit({ ...qtyEdit, saving: true, error: "" });
    try {
      const r = await fetch(`/api/productions/${qtyEdit.job.id}/plan-qty`, { method: "PATCH", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ qty, reason: qtyEdit.reason.trim(), linkScheduleIds: qtyEdit.linkSel }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not save.");
      setQtyEdit(null);
      await refreshProductions();
    } catch (err) {
      setQtyEdit((e) => e && { ...e, saving: false, error: (err as Error).message });
    }
  };
  const [productions, setProductions, productionsLoading, { refresh: refreshProductions }] = useData<Production>("productions", []);
  const [schedules, , schedulesLoading] = useData<OrderSchedule>("orders_schedule", []);
  const [orders, , ordersLoading] = useData<Order>("orders", []);
  const [companies, , companiesLoading] = useData<Company>("companies", []);
  const [sampleRequests, , sampleRequestsLoading] = useData<SampleRequest>("sample_requests", []);
  const [settings, , settingsLoading] = useData<Setting>("settings", []);
  const [fluteMasters, , fluteMastersLoading] = useData<FluteMaster>("flute_masters", []);
  // Only item names are shown here, so the light NPD catalog is enough. The
  // firm-wise stock list (~9 MB) reloaded on every save anywhere in the app.
  const npdItems = useNpdItemNames();

  const todayStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, []);

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [searchTerm, setSearchTerm] = useState("");
  const [companyFilter, setCompanyFilter] = useState<string[]>([]);
  const [itemFilter, setItemFilter] = useState("");
  const allowExports = exportsAllowed();
  const isLoading =
    productionsLoading ||
    schedulesLoading ||
    ordersLoading ||
    companiesLoading ||
    sampleRequestsLoading ||
    settingsLoading ||
    fluteMastersLoading;

  const normalizeDate = (dStr: string) => {
    if (!dStr) return "";
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };

  const format2 = (value: unknown) => {
    if (value === "" || value === null || value === undefined) return "-";
    const num = Number(value);
    return Number.isFinite(num) ? num.toFixed(2) : "-";
  };

  // Rows for the date (plan order + statuses): same code as the WhatsApp PDF the server sends.
  const baseStatusRows = useMemo(
    () => computeProductionPlanRows({ productions, schedules, orders, companies, sampleRequests, settings, fluteMasters, npdItems }, selectedDate, { companies: companyFilter, item: itemFilter }),
    [productions, schedules, orders, companies, sampleRequests, settings, fluteMasters, npdItems, selectedDate, companyFilter, itemFilter]
  );
  // Table search: matches the shown columns as displayed (Sr. No. and the
  // Sr. No. skipped). Order of the sorted list is kept.
  const statusRows = useTableSearch(baseStatusRows, searchTerm, (p) => [
    p.transactionNo, p.productionPlanCompanyName, p.itemName || "-", p.erpCode || "-",
    format2(p.ups), format2(p.qty), format2(p.reelAsPerCalc), format2(p.reelActualWithTrimming), format2(p.cuttingWithTrimming),
    format2(p.ply), p.flute || "-", format2(p.l1), format2(p.f1), format2(p.l2), format2(p.f2), format2(p.l3), format2(p.gsm),
    format2(p.totalPaperWeight), format2(p.plannedProductionInMeter), p.remarks || "-", format2(p.realizationPerKg),
    format2(p.sheetWeight), format2(p.leastGsm), p.fluteBatches || "-", formatDate(p.date), format2(p.rate),
    format2((Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0)), p.isSample ? "Yes" : "No",
  ]);
  // Job stage, reel consumed, loaded and invoiced qty (screen only: not in the PDF / Excel / WhatsApp).
  type JobProgress = { id: string; status: string; consumed: number; loading: number; invoice: number };
  const progressReport = useServerReport<JobProgress[]>("production-plan-status", {}, ["productions", "production_processing", "orders", "orders_schedule", "dispatch_plans", "loading_slips", "invoices", "invoice_line_items"], true, { minRefreshMs: 60_000 });
  const progressById = useMemo(() => new Map((progressReport.result || []).map((row) => [row.id, row])), [progressReport.result]);
  const progressOf = (id: string) => progressById.get(String(id));
  const consumedOf = (p: any) => Number(progressOf(p.id)?.consumed ?? p.actualPaperUsed ?? 0) || 0;
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const statusOptions = useMemo(() => ["Pending Material Issue", "Pending Corrugation", "Pending Printing", "Printed but Not Loaded", "Printed but Never Dispatched", "Pending Loading", "Pending Job Closure", "Job Closed"]
    .filter((stage) => statusRows.some((row) => progressOf(row.id)?.status === stage))
    .map((stage) => ({ value: stage, label: stage })), [statusRows, progressById]);
  // Status filter applies to the table, tiles and downloads (columns of the downloads unchanged).
  const filteredRows = useMemo(() => (statusFilter.length ? statusRows.filter((row) => statusFilter.includes(progressOf(row.id)?.status || "")) : statusRows), [statusRows, statusFilter, progressById]);
  const sortedList = filteredRows;

  // Company list = every company planned on the selected date (not narrowed by the company filter itself).
  const companyOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();
    productions.filter((p) => normalizeDate(p.date) === selectedDate).forEach((p) => {
      const schedule = schedules.find((s) => s.id === p.scheduleId);
      const order = orders.find((o) => o.id === schedule?.orderId);
      const company = resolveProductionPlanCompany(p, schedule, order, companies);
      const value = company.companyId || company.name;
      if (value && company.name && company.name !== "-") map.set(value, { value, label: company.name });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [productions, selectedDate, schedules, orders, companies]);
  const itemOptions = useMemo(() => Array.from(new Map(statusRows.map((row) => { const item = npdItems.find((i) => i.id === String(row.itemId || "").trim()); const erp = String(row.erpCode || ""); const name = item?.name || ""; const key = item?.id || `${name}::${erp}`; return [key, { value: key, label: erp && name && !name.toLowerCase().includes(erp.toLowerCase()) ? `${name} - ${erp}` : name || erp, searchText: `${name} ${erp}` }]; })).values()).filter((option) => option.value && option.label).sort((a, b) => a.label.localeCompare(b.label)), [statusRows, npdItems]);
  // Column sort over every searched row before paging; no sort keeps the plan's own order.
  const { sorted: columnSortedRows, sort, toggle: toggleSort } = useTableSort(filteredRows, (p, key) => {
    switch (key) {
      case "jobStatus": return progressOf(p.id)?.status || "";
      case "consumed": return consumedOf(p);
      case "loading": return Number(progressOf(p.id)?.loading || 0);
      case "invoice": return Number(progressOf(p.id)?.invoice || 0);
      case "transactionNo": return p.transactionNo;
      case "company": return p.productionPlanCompanyName;
      case "itemName": return p.itemName || "";
      case "erpCode": return p.erpCode || "";
      case "flute": return p.flute || "";
      case "remarks": return p.remarks || "";
      case "fluteBatches": return Number(p.fluteBatches) || Number.MAX_SAFE_INTEGER;
      case "date": return p.date;
      case "value": return (Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0);
      case "isSample": return p.isSample ? "Yes" : "No";
      default: return Number((p as any)[key] || 0);
    }
  });
  // No pagination on the Production Plan: every row is shown on one page.
  const paginatedList = columnSortedRows;
  // TOTAL row under the table: same totals as the PDF / Excel downloads.
  const viewTotals = useMemo(() => columnSortedRows.reduce(
    (sum, p) => ({
      paperWeight: sum.paperWeight + (Number(p.totalPaperWeight || 0) || 0),
      value: sum.value + (Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0),
      planQty: sum.planQty + (Number(p.qty || 0) || 0),
      consumed: sum.consumed + consumedOf(p),
      loading: sum.loading + Number(progressOf(p.id)?.loading || 0),
      invoice: sum.invoice + Number(progressOf(p.id)?.invoice || 0),
    }),
    { paperWeight: 0, value: 0, planQty: 0, consumed: 0, loading: 0, invoice: 0 }
  ), [columnSortedRows, progressById]);

  // Excel uses the same columns as the printed plan sheet / PDF, numbers as numbers.
  const getExportData = (data: Production[]) => {
    const toNum = (value: unknown) => {
      if (value === "" || value === null || value === undefined) return "";
      const num = Number(value);
      return Number.isFinite(num) ? Math.round(num * 100) / 100 : String(value);
    };
    return data.map((p) => {
      const schedule = schedules.find(s => s.id === p.scheduleId);
      const order = orders.find(o => o.id === schedule?.orderId);
      const company = resolveProductionPlanCompany(p, schedule, order, companies);
      const item = npdItems.find(i => i.id === String(p.itemId || "").trim());
      const jobText = String(p.transactionNo || p.jobCardNo || "").trim();
      const value = (Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0);
      return {
        "Job No": jobText.match(/(\d+)\s*$/)?.[1] || jobText || "",
        "Company Name": company.name || "",
        "Item Name": item?.name || "",
        "ERP CODE": p.erpCode || "",
        "UPS": toNum(p.ups),
        "Plan QTY": toNum(p.qty),
        "Reel As Per Calculation": toNum(p.reelAsPerCalc),
        "REEL Actual with TRIMMING": toNum(p.reelActualWithTrimming),
        "CUTTING with TRIMMING": toNum(p.cuttingWithTrimming),
        "PLY": toNum(p.ply),
        "FLUTE": p.flute || "",
        "L1": toNum(p.l1), "F1": toNum(p.f1), "L2": toNum(p.l2), "F2": toNum(p.f2), "L3": toNum(p.l3),
        "GSM": toNum(p.gsm),
        "TOTAL Paper WEIGHT": toNum(p.totalPaperWeight),
        "Planned Production in Meter": toNum(p.plannedProductionInMeter),
        "REALIZATION PER KG": toNum(p.realizationPerKg),
        "SHEET WEIGHT": toNum(p.sheetWeight),
        "Rate": toNum(p.rate),
        "Value": Math.round(value * 100) / 100,
        "Sample": (p as any).isSample ? "YES" : "",
        "Remark": p.remarks || "",
      } as Record<string, string | number>;
    });
  };

  const handleExportExcel = async () => {
    if (filteredRows.length === 0) return;
    const XLSX = await import("xlsx-js-style");
    const rows = getExportData(filteredRows);
    const headers = Object.keys(rows[0]);
    const lastCol = headers.length - 1;
    const valueCol = headers.indexOf("Value");
    const thin = { style: "thin", color: { rgb: "000000" } };
    const border = { top: thin, bottom: thin, left: thin, right: thin };
    const cellStyle = (bold: boolean, fill?: string) => ({
      font: { name: "Arial", sz: 9, bold },
      alignment: { horizontal: "center", vertical: "center", wrapText: true },
      border,
      ...(fill ? { fill: { patternType: "solid", fgColor: { rgb: fill } } } : {}),
    });
    const total = rows.reduce((sum, row) => sum + Number(row.Value || 0), 0);
    const paperWeightCol = headers.indexOf("TOTAL Paper WEIGHT");
    const totalPaperWeight = rows.reduce((sum, row) => sum + Number(row["TOTAL Paper WEIGHT"] || 0), 0);
    const aoa: (string | number)[][] = [
      ["Production Plan"],
      [`Date: ${formatDate(selectedDate)}`],
      headers,
      ...rows.map((row) => headers.map((header) => row[header] ?? "")),
      headers.map((_, index) => (index === 0 ? "TOTAL" : index === valueCol ? Math.round(total * 100) / 100 : index === paperWeightCol ? Math.round(totalPaperWeight * 100) / 100 : "")),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }, { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } }];
    ws["!cols"] = headers.map((header) => ({ wch: header === "Item Name" ? 34 : header === "Company Name" ? 28 : header === "Remark" ? 26 : Math.max(7, Math.min(14, header.length)) }));
    ws["!freeze"] = { xSplit: 0, ySplit: 3 };
    const setStyle = (r: number, c: number, style: any) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: "s", v: "" };
      ws[ref].s = style;
    };
    setStyle(0, 0, { font: { name: "Arial", sz: 14, bold: true }, alignment: { horizontal: "center" } });
    setStyle(1, 0, { font: { name: "Arial", sz: 10, bold: true }, alignment: { horizontal: "center" } });
    for (let c = 0; c <= lastCol; c += 1) setStyle(2, c, cellStyle(true));
    filteredRows.forEach((production, index) => {
      // Same colour as on screen: realization below 98% of the target and not a sample.
      const fill = production.shouldHighlight ? "FF9999" : undefined;
      for (let c = 0; c <= lastCol; c += 1) setStyle(3 + index, c, cellStyle(false, fill));
    });
    for (let c = 0; c <= lastCol; c += 1) setStyle(3 + filteredRows.length, c, cellStyle(true));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Production Plan");
    XLSX.writeFile(wb, `Production_Plan_${selectedDate}.xlsx`);
  };

  const handleExportPDF = () => {
    if (filteredRows.length === 0) return;
    buildReportPdf(productionPlanPdfSpec(filteredRows, selectedDate)).save(`Production_Plan_${selectedDate}.pdf`);
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center pb-2 border-b border-black">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">Production Plan</h2>
        <div data-header-action="true" className="flex flex-wrap items-center justify-end gap-3">
          <div className="flex items-center gap-2">
            <label className="text-sm font-bold text-black uppercase">Plan Date:</label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="border-2 border-black rounded p-1 text-sm focus:outline-none focus:border-indigo-600"
            />
          </div>
          {allowExports ? (
            <>
              <button
                type="button"
                data-export="excel"
                onClick={() => void handleExportExcel()}
                disabled={filteredRows.length === 0}
                title="Download Excel"
                className="inline-flex items-center gap-2 rounded border border-emerald-700 px-3 py-1.5 text-sm font-bold uppercase tracking-tight text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-40"
              >
                <Download size={16} />
                <span>Excel</span>
              </button>
              <button
                type="button"
                data-export="pdf"
                onClick={handleExportPDF}
                disabled={filteredRows.length === 0}
                title="Download PDF"
                className="inline-flex items-center gap-2 rounded border border-red-700 px-3 py-1.5 text-sm font-bold uppercase tracking-tight text-red-700 transition-colors hover:bg-red-50 disabled:opacity-40"
              >
                <FileText size={16} />
                <span>PDF</span>
              </button>
            </>
          ) : null}
          <SendReportWhatsappButton report="production-plan" title="Production Plan" loading={isLoading} disabled={filteredRows.length === 0} buildRequest={() => ({ date: selectedDate, filters: { companies: companyFilter, item: itemFilter }, label: `${formatDate(selectedDate)}${activeFirm?.firmName ? `, ${activeFirm.firmName}` : ""}` })} />
        </div>
      </div>

      {/* Total tiles (same totals as the TOTAL row and downloads). */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5 md:gap-4">
        <div className="bg-gradient-to-br from-indigo-500 to-indigo-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
          <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Jobs</div>
          <div className="text-xl font-black md:text-3xl">{columnSortedRows.length}</div>
        </div>
        <div className="bg-gradient-to-br from-sky-500 to-sky-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
          <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Plan Qty</div>
          <div className="text-xl font-black md:text-3xl">{viewTotals.planQty.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
        </div>
        <div className="bg-gradient-to-br from-emerald-500 to-emerald-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
          <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Total Paper Weight</div>
          <div className="text-xl font-black md:text-3xl">{viewTotals.paperWeight.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
        </div>
        <div className="bg-gradient-to-br from-amber-500 to-orange-600 rounded-xl border-2 border-black p-3 text-white md:p-4">
          <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Total Value</div>
          <div className="text-xl font-black md:text-3xl">{viewTotals.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
        </div>
        <div className="bg-gradient-to-br from-rose-500 to-rose-700 rounded-xl border-2 border-black p-3 text-white md:p-4" title="Reel issued − reel returned (kg) for these jobs">
          <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Consumed Weight</div>
          <div className="text-xl font-black md:text-3xl">{viewTotals.consumed.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
        </div>
      </div>

      {/* On phones the filters fold behind the filter icon (FilterBox). */}
      <FilterBox
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        active={Boolean(searchTerm || companyFilter.length || itemFilter || statusFilter.length)}
        onClear={() => { setSearchTerm(""); setCompanyFilter([]); setItemFilter(""); setStatusFilter([]); }}
        columns="grid-cols-1 md:grid-cols-3"
      >
        <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Company</span><MultiSelect value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
        <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Status</span><MultiSelect value={statusFilter} onChange={setStatusFilter} options={statusOptions} placeholder="All" /></div>
      </FilterBox>

      <div className="bg-white rounded shadow-sm overflow-hidden border border-black">
        {isLoading ? (
          <div className="flex min-h-[220px] items-center justify-center px-6 py-12">
            {/* The centred loading card comes from the page loading boundary. */}
          </div>
        ) : (
        <div className="overflow-x-auto max-h-[70vh]">
          <table data-disable-table-pagination="true" className="min-w-full divide-y divide-black border-collapse border border-black">
            <thead className="bg-slate-100 sticky top-0 z-10">
              <tr className="divide-x divide-black">
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap">Sr. No.</th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Job No" sortKey="transactionNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Company Name" sortKey="company" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Item Name" sortKey="itemName" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="ERP CODE" sortKey="erpCode" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="UPS" sortKey="ups" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Plan QTY" sortKey="qty" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap bg-sky-50"><SortHeader label="Status" sortKey="jobStatus" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap bg-sky-50"><SortHeader label="Consumed Weight" sortKey="consumed" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap bg-sky-50"><SortHeader label="Loading" sortKey="loading" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap bg-sky-50"><SortHeader label="Invoice" sortKey="invoice" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Reel As Per Calculation" sortKey="reelAsPerCalc" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="REEL Actual with TRIMMING" sortKey="reelActualWithTrimming" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="CUTTING with TRIMMING" sortKey="cuttingWithTrimming" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-center text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="PLY" sortKey="ply" sort={sort} onToggle={toggleSort} align="center" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="FLUTE" sortKey="flute" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="L1" sortKey="l1" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="F1" sortKey="f1" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="L2" sortKey="l2" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="F2" sortKey="f2" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="L3" sortKey="l3" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="GSM" sortKey="gsm" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="TOTAL Paper WEIGHT" sortKey="totalPaperWeight" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Planned Production in Meter" sortKey="plannedProductionInMeter" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="REALIZATION PER KG" sortKey="realizationPerKg" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="SHEET WEIGHT" sortKey="sheetWeight" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Least Sheet Weight" sortKey="leastGsm" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Flute Batch" sortKey="fluteBatches" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Date" sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Rate" sortKey="rate" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-right text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Value" sortKey="value" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-center text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="Sample" sortKey="isSample" sort={sort} onToggle={toggleSort} align="center" /></th>
                <th className="px-4 py-3 text-left text-[10px] font-bold text-black uppercase border border-black whitespace-nowrap"><SortHeader label="REMARK" sortKey="remarks" sort={sort} onToggle={toggleSort} align="left" /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black bg-white">
              {sortedList.length === 0 ? (
                <tr>
                  <td colSpan={34} className="px-6 py-8 text-center text-black font-medium">No productions found for this date.</td>
                </tr>
              ) : (
                paginatedList.map((p, index) => {
                  const schedule = schedules.find(s => s.id === p.scheduleId);
                  const order = orders.find(o => o.id === schedule?.orderId);
                  const company = resolveProductionPlanCompany(p, schedule, order, companies);
                  const item = npdItems.find(i => i.id === String(p.itemId || "").trim());
                  const isSample = Boolean(p.isSample);
                  const value = (Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0);
                  const highlightRow = Boolean(p.shouldHighlight);

                  return (
                    <tr
                      key={p.id}
                      className={`divide-x divide-black transition-colors ${highlightRow ? "hover:bg-[#FF9999]" : "hover:bg-slate-50"}`}
                      style={highlightRow ? { backgroundColor: "#FF9999" } : undefined}
                    >
                      <td className="px-4 py-3 text-right text-[11px] font-bold text-black border border-black whitespace-nowrap">{index + 1}</td>
                      <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap">{displayJobNo(p.transactionNo)}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-normal break-words min-w-[220px] max-w-[220px]" title={company.name}>{company.name}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-normal break-words min-w-[320px] max-w-[320px]" title={item?.name}>{item?.name || "-"}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-nowrap">{p.erpCode || "-"}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.ups)}</td>
                      <td className="px-4 py-3 text-right text-[11px] font-bold text-emerald-700 border border-black whitespace-nowrap">{format2(p.qty)}{isAdmin ? <button type="button" title="Edit plan qty" onClick={() => void openQtyEdit(p)} className="ml-2 inline-flex rounded border border-blue-700 p-0.5 align-middle text-blue-700 hover:bg-blue-50"><Pencil className="h-3 w-3" /></button> : null}</td>
                      <td className="px-4 py-3 text-[11px] font-semibold text-black border border-black whitespace-nowrap">{progressOf(p.id)?.status || (progressReport.result ? "-" : "…")}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(consumedOf(p))}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{progressOf(p.id) ? format2(progressOf(p.id)!.loading) : "-"}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{progressOf(p.id) ? format2(progressOf(p.id)!.invoice) : "-"}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.reelAsPerCalc)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.reelActualWithTrimming)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.cuttingWithTrimming)}</td>
                      <td className="px-4 py-3 text-center text-[11px] text-black border border-black whitespace-nowrap">{format2(p.ply)}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-nowrap">{p.flute || "-"}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.l1)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.f1)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.l2)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.f2)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.l3)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.gsm)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.totalPaperWeight)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.plannedProductionInMeter)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.realizationPerKg)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.sheetWeight)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.leastGsm)}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-nowrap">{p.fluteBatches || "-"}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-nowrap">{formatDate(p.date)}</td>
                      <td className="px-4 py-3 text-right text-[11px] text-black border border-black whitespace-nowrap">{format2(p.rate)}</td>
                      <td className="px-4 py-3 text-right text-[11px] font-bold text-black border border-black whitespace-nowrap">{format2(value)}</td>
                      <td className="px-4 py-3 text-center text-[11px] text-black border border-black whitespace-nowrap">{isSample ? "Yes" : "No"}</td>
                      <td className="px-4 py-3 text-[11px] text-black border border-black whitespace-normal break-words min-w-[220px] max-w-[220px]">{p.remarks || "-"}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {paginatedList.length > 0 ? (
              <tfoot className="bg-slate-100">
                <tr>
                  <td colSpan={6} className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-left">TOTAL</td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.planQty.toFixed(2)}</td>
                  <td className="px-4 py-3 border border-black"></td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.consumed.toFixed(2)}</td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.loading.toFixed(2)}</td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.invoice.toFixed(2)}</td>
                  <td colSpan={11} className="px-4 py-3 border border-black"></td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.paperWeight.toFixed(2)}</td>
                  <td colSpan={7} className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap"></td>
                  <td className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap text-right">{viewTotals.value.toFixed(2)}</td>
                  <td colSpan={2} className="px-4 py-3 text-[11px] font-bold text-black border border-black whitespace-nowrap"></td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
        )}
      </div>
      {qtyEdit ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !qtyEdit.saving && setQtyEdit(null)}>
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-5" onClick={(event) => event.stopPropagation()}>
            <h2 className="mb-1 text-lg font-black uppercase">Edit Plan Qty</h2>
            <p className="mb-3 text-xs font-bold text-slate-600">{displayJobNo(qtyEdit.job.transactionNo)} · {qtyEdit.job.erpCode || ""}</p>
            {qtyEdit.loading ? <p className="text-sm font-bold">Loading schedule…</p> : qtyEdit.limit ? (
              <div className="mb-3 grid grid-cols-2 gap-1 rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold">
                <span>Schedule</span><span className="text-right">{qtyEdit.limit.scheduleNo || "-"}</span>
                <span>Schedule qty</span><span className="text-right">{qtyEdit.limit.scheduleQty.toLocaleString("en-IN")}</span>
                <span>Other jobs on schedule</span><span className="text-right">{qtyEdit.limit.otherQty.toLocaleString("en-IN")}</span>
                <span className="text-emerald-700">Max for this job</span><span className="text-right text-emerald-700">{editMax(qtyEdit).toLocaleString("en-IN")}</span>
              </div>
            ) : null}
            {qtyEdit.limit ? (
              <div className="mb-3 rounded border border-slate-300 p-2 text-xs">
                <p className="mb-1 font-black uppercase">Add schedules of this order without a job</p>
                {(qtyEdit.limit.candidates || []).length === 0 ? <p className="text-slate-500">No other schedule of this order without a job.</p> : (
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {(qtyEdit.limit.candidates || []).map((c) => (
                      <label key={c.id} className="flex items-center gap-2 font-bold">
                        <input type="checkbox" checked={qtyEdit.linkSel.includes(String(c.id))} onChange={(event) => setQtyEdit({ ...qtyEdit, error: "", linkSel: event.target.checked ? [...qtyEdit.linkSel, String(c.id)] : qtyEdit.linkSel.filter((x) => x !== String(c.id)) })} />
                        <span className="flex-1">{c.scheduleNo} · {c.scheduledDate ? c.scheduledDate.split("-").reverse().join("-") : "-"}</span>
                        <span>{c.qty.toLocaleString("en-IN")}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            {qtyEdit.limit ? (
              <>
                <label className="mb-1 block text-xs font-black uppercase">New plan qty (now {format2(qtyEdit.job.qty)})</label>
                <input type="number" min={1} max={editMax(qtyEdit)} className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={qtyEdit.qty} onChange={(event) => setQtyEdit({ ...qtyEdit, qty: event.target.value, error: "" })} />
                <label className="mb-1 block text-xs font-black uppercase">Reason</label>
                <input className="mb-3 w-full rounded border border-black px-2 py-2 text-sm font-bold" value={qtyEdit.reason} onChange={(event) => setQtyEdit({ ...qtyEdit, reason: event.target.value, error: "" })} />
                <p className="mb-3 text-[11px] text-slate-600">Paper weight, planned meters and value change in the same ratio.</p>
              </>
            ) : null}
            {qtyEdit.error ? <p className="mb-3 text-sm font-bold text-red-700">{qtyEdit.error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={qtyEdit.saving} onClick={() => setQtyEdit(null)} className="rounded border border-black px-4 py-2 text-sm font-black">Cancel</button>
              {qtyEdit.limit ? <button type="button" disabled={qtyEdit.saving} onClick={() => void saveQtyEdit()} className="rounded border border-black bg-blue-700 px-4 py-2 text-sm font-black text-white disabled:opacity-60">{qtyEdit.saving ? "Saving..." : "Save"}</button> : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
