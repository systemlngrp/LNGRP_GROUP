import { isSecondaryLinkedJob } from "../productionScheduleQty";
import { usesOrderLevelCancel } from "../orderCancelRule";
import { n, s, isoDateText } from "./summarySheet";
import { isCorrugatedScrap, isMeghaTrading } from "../scrapSales";
import { getMaterialLoadedQtyByMaterial } from "../materialMovement";
export { isCorrugatedScrap } from "../scrapSales";
import type { SummaryRow } from "./summarySheet";

/** Local yyyy-mm-dd for a date shifted by `days`. */
export const localDayKey = (days = 0, now = new Date()) => {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
export const monthStartKey = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

export type SummaryTile = {
  id: string;
  label: string;
  /** null: not recorded in the app yet (tile shows blank). */
  value: number | null;
  format: "qty" | "money" | "percent" | "count" | "rate";
  /** Tailwind classes for the tile (colours taken from the Google Summary Sheet). */
  tone: string;
  /** Hover text (e.g. where the figure comes from). */
  note?: string;
  /** Page the tile opens when clicked (hash route, e.g. "/loading/pending"). */
  href?: string;
};

/** Figures pushed by the Sales Analysis sheet (POST /api/sales-targets). */
export type SalesTargetFigures = {
  targetPerDay: number;
  revisedTargetPerDay: number;
  achievedPerDay: number;
  shortSales: number;
  reportDate?: string;
  receivedAt?: string;
  source?: string;
};

export type SummaryTileSection = { id: string; title: string; tiles: SummaryTile[]; columns?: 4 | 5 | 6 };

const blank = (id: string, label: string, tone: string, format: SummaryTile["format"] = "qty"): SummaryTile => ({ id, label, value: null, format, tone });

/**
 * Header tiles of the Google "Summary Sheet" (rows 1-5), grouped by section.
 * Today/yesterday/tomorrow tiles use the job date (sales use the dispatch
 * date); range tiles use From-To (default: this month). Tiles the app does
 * not record yet are kept, blank, in the same place as on the sheet.
 */
export function computeSummarySheetSections(
  rows: SummaryRow[],
  cancelledJobDates: string[],
  range: { from: string; to: string },
  extras: SummarySheetExtras | null,
  filters: TileFilters = { firm: "", party: "", item: "", erp: "" },
  datesChosen = false,
  /** Jobs created but FFG not filled yet: planned qty and job count. */
  wip: { qty: number; jobs: number } | null = null,
  now = new Date(),
  /** Sales Analysis figures; when present they fill Target / Revised / Achieved / Short. */
  /** No longer shown (target / short sales tiles removed); kept for callers. */
  _salesTargets: SalesTargetFigures | null = null,
): SummaryTileSection[] {
  const today = localDayKey(0, now);
  const yesterday = localDayKey(-1, now);
  const tomorrow = localDayKey(1, now);
  const inRange = (date: string) => Boolean(date) && date >= range.from && date <= range.to;
  const sum = (list: SummaryRow[], pick: (row: SummaryRow) => number) => list.reduce((total, row) => total + pick(row), 0);
  const onDay = (day: string) => rows.filter((row) => isoDateText(row.Date) === day);
  const todayRows = onDay(today);
  const tomorrowRows = onDay(tomorrow);
  const planValue = (list: SummaryRow[]) => sum(list, (row) => n(row["Planned Qty"]) * n(row.Rate));
  const openRows = rows.filter((row) => s(row["Job Closed"]) !== "Yes");
  const rangeRows = rows.filter((row) => inRange(isoDateText(row.Date)));
  const usedRows = rangeRows.filter((row) => n(row["PPR Used"]) > 0);
  const paperRequired = sum(usedRows, (row) => n(row["PPR Rqd."]));
  const paperUsed = sum(rangeRows, (row) => n(row["PPR Used"]));
  const paperWastagePercent = paperRequired > 0 ? (sum(usedRows, (row) => n(row["Paper Wastage"])) / paperRequired) * 100 : 0;
  const boardlineWastage = sum(rangeRows, (row) => n(row.__boardlineWastageKg)); // kg (the column now shows boxes)
  const boardlineWastagePercent = paperUsed > 0 ? (boardlineWastage / paperUsed) * 100 : 0;
  // Total production (kg) = reel issued − reel returned in From–To (issue / return dates, all jobs);
  // Total wastage % = corrugated scrap sold to Megha Trading in From–To ÷ production × 100.
  const scrapKg = extras?.version === 2 && extras.scrapSales ? filterExtraRecords(extras.scrapSales, filters, range).reduce((total, record) => total + record[5], 0) : null;
  const totalProductionKg = extras?.version === 2 && extras.reelUsage ? filterExtraRecords(extras.reelUsage, filters, range).reduce((total, record) => total + record[5], 0) : null;
  const totalWastagePercent = scrapKg !== null && totalProductionKg !== null ? (totalProductionKg > 0 ? (scrapKg / totalProductionKg) * 100 : 0) : null;
  // Sales: taxable value (before GST) of customer invoices by invoice date; inter-firm
  // invoices and scrap sold to Megha Trading are left out.
  const netSales = extras?.version === 2 && extras.netSales ? filterExtraRecords(extras.netSales, filters) : null;
  const netSaleOn = (day: string) => (netSales ? netSales.filter((record) => record[0] === day).reduce((total, record) => total + record[5], 0) : null);
  const netRangeSale = netSales ? netSales.filter((record) => inRange(record[0])).reduce((total, record) => total + record[5], 0) : null;
  const netSaleNote = "Invoice value before GST, by invoice date (Megha Trading scrap included; inter-firm invoices left out)";
  const wastageTone = (value: number) => value <= 8 ? "bg-[#00ff00] text-slate-950" : value <= 10 ? "bg-[#ff9900] text-slate-950" : "bg-[#ff0000] text-white";
  const ready = extras?.version === 2;
  const total = (records: ExtraRecord[]) => records.reduce((sum, record) => sum + record[5], 0);
  const extraValue = (value: number) => (ready ? value : null);
  // Orders & Dispatch tiles are "till date" (owner, 5-Dec-2026): From / To are ignored; records
  // dated after today are left out (no date = counted).
  // Start date (owner, 5-Dec-2026): 17-11-2026 for these tiles (Missed Scheduled Value: 01-12-2026).
  const tillToday = (records: ExtraRecord[]) => records.filter(([date]) => Boolean(date) && date >= ORDERS_TILES_FROM && date <= today);
  const ordersTile = (records: ExtraRecord[] | undefined) => (ready && records ? total(tillToday(filterExtraRecords(records, filters))) : null);
  const pendingInvoicingRecords = ready && extras.pendingInvoicing ? tillToday(filterExtraRecords(extras.pendingInvoicing, filters)) : null;

  return [
    {
      id: "plan",
      title: "Production Plan",
      // Two rows of five (owner, 5-Dec-2026): Today / Tom x Plan (paper kg), Liner Meter, Total Jobs,
      // Total Box Qty (planned boxes), Plan Value.
      columns: 5,
      tiles: [
        { id: "todayPlan", label: "Today Plan", value: sum(todayRows, (row) => n(row.__pprPlan ?? row["PPR Rqd."])), format: "qty", tone: "bg-[#660000] text-white", note: "Total paper weight (kg) of jobs dated today" },
        { id: "todayMeter", label: "Today Liner Meter", value: sum(todayRows, (row) => n(row.Meter)), format: "qty", tone: "bg-[#8e7cc3] text-white", note: "Linear meter of jobs dated today" },
        { id: "todayJobs", label: "Today Total Jobs", value: todayRows.length, format: "count", tone: "bg-[#00ffff] text-[#ff0000]" },
        { id: "todayBoxQty", label: "Today Total Box Qty", value: sum(todayRows, (row) => n(row["Planned Qty"])), format: "count", tone: "bg-[#6aa84f] text-white", note: "Planned qty (boxes) of jobs dated today" },
        { id: "todayPlanValue", label: "Today Plan Value", value: planValue(todayRows), format: "money", tone: "bg-[#45818e] text-white", note: "Planned qty x rate" },
        { id: "tomorrowPlan", label: "Tom Plan", value: sum(tomorrowRows, (row) => n(row.__pprPlan ?? row["PPR Rqd."])), format: "qty", tone: "bg-[#ffe599] text-slate-950", note: "Total paper weight (kg) of jobs dated tomorrow" },
        { id: "tomorrowMeter", label: "Tom Liner Meter", value: sum(tomorrowRows, (row) => n(row.Meter)), format: "qty", tone: "bg-[#d9d2e9] text-slate-950", note: "Linear meter of jobs dated tomorrow" },
        { id: "tomorrowJobs", label: "Tom Total Jobs", value: tomorrowRows.length, format: "count", tone: "bg-[#00ffff] text-[#ff0000]" },
        { id: "tomorrowBoxQty", label: "Tom Total Box Qty", value: sum(tomorrowRows, (row) => n(row["Planned Qty"])), format: "count", tone: "bg-[#d9ead3] text-slate-950", note: "Planned qty (boxes) of jobs dated tomorrow" },
        { id: "tomorrowPlanValue", label: "Tom Plan Value", value: planValue(tomorrowRows), format: "money", tone: "bg-[#b4a7d6] text-slate-950", note: "Planned qty x rate" },
      ],
    },
    {
      id: "production",
      title: "Production Summary",
      // Today only (jobs dated today); Today WIP is the live balance of open jobs.
      columns: 4,
      tiles: [
        { id: "todayBoardline", label: "Today BoardLine", value: sum(todayRows, (row) => n(row["Boardline Prod."])), format: "qty", tone: "bg-[#9900ff] text-white", note: "Boardline production of jobs dated today" },
        { id: "todayBobst", label: "Today Bobst Printer", value: sum(todayRows, (row) => n(row.__printBobst)), format: "qty", tone: "bg-[#0000ff] text-white", note: "Printing on Bobst Printer, jobs dated today (older reports with no printer count here)" },
        { id: "todayBigPrinter", label: "Today Big Printer", value: sum(todayRows, (row) => n(row.__printBig)), format: "qty", tone: "bg-[#3d85c6] text-white", note: "Printing on Big Printer, jobs dated today" },
        { id: "todaySmallPrinter", label: "Today Small Printer", value: sum(todayRows, (row) => n(row.__printSmall)), format: "qty", tone: "bg-[#6fa8dc] text-slate-950", note: "Printing on Small Printer, jobs dated today" },
        { id: "wip", label: "Today WIP", value: sum(openRows, (row) => Math.max(0, n(row["Boardline Prod."]) - n(row["Printing prod."]))), format: "qty", tone: "bg-[#00ffff] text-slate-950", note: "Open jobs: total Boardline − total Printing" },
        { id: "todayReel", label: "Today Reel Consumption (Kg)", value: sum(todayRows, (row) => n(row["PPR Used"])), format: "qty", tone: "bg-[#00ffff] text-slate-950", note: "Reel issue − reel return of jobs dated today" },
        { id: "totalProduction", label: "Total Production (Kg)", value: totalProductionKg === null ? null : Math.round(totalProductionKg), format: "count", tone: "bg-[#274e13] text-white", note: `Reel issued − reel returned, ${range.from} to ${range.to} (by issue / return date)` },
        { id: "totalWastage", label: "Total Wastage %", value: totalWastagePercent, format: "percent", tone: totalWastagePercent === null ? "bg-white text-slate-950" : wastageTone(totalWastagePercent), note: scrapKg === null ? "Loading scrap sales…" : `Corrugated scrap sold to Megha Trading ${Math.round(scrapKg).toLocaleString("en-IN")} kg ÷ production ${Math.round(totalProductionKg || 0).toLocaleString("en-IN")} kg × 100 (${range.from} to ${range.to})`, href: `/reports/wastage-sold?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&type=corrugated` },
      ],
    },
    {
      id: "sales",
      title: "Sales",
      tiles: [
        { id: "todaySale", label: "Today's Sale (Excl. GST)", value: netSaleOn(today), format: "money", tone: "bg-[#741b47] text-white", note: netSaleNote },
        { id: "yesterdaySale", label: "Yesterday's Sale (Excl. GST)", value: netSaleOn(yesterday), format: "money", tone: "bg-[#7f6000] text-white", note: netSaleNote },
        { id: "rangeSale", label: "Total Sale (Excl. GST)", value: netRangeSale, format: "money", tone: "bg-[#00ff00] text-slate-950", note: `${netSaleNote} (${range.from} to ${range.to})` },
        { id: "spPerKg", label: "SP / KG", value: netRangeSale === null ? null : paperUsed > 0 ? netRangeSale / paperUsed : 0, format: "rate", tone: "bg-[#0c343d] text-white", note: "Total Sale (Excl. GST) ÷ paper used (kg)" },
      ],
    },
    {
      id: "orders",
      title: "Orders & Dispatch",
      tiles: [
        // Owner's tiles (5-Dec-2026); each follows the page's From / To dates when chosen.
        { id: "totalPendingPoValue", label: "Total Pending PO Value", value: ordersTile(extras?.pendingPo), format: "money", tone: "bg-[#e06666] text-white", note: "From 17-11-2026 to today. Order value not yet planned into jobs: (order qty − cancelled − qty in jobs) × rate, by order date", href: "/sales-analysis/pending-po" },
        { id: "pendingSchedulingValue", label: "Due Total Value for Scheduling", value: ordersTile(ready ? extras.pendingScheduling : undefined), format: "money", tone: "bg-[#ff0000] text-white", note: "From 17-11-2026 to today. Orders waiting for scheduling: (order qty − scheduled qty) × rate, by order date", href: "/orders/pending-scheduling" },
        { id: "missedScheduledValue", label: "Missed Scheduled Value", value: ordersTile(extras?.missedScheduled?.filter(([date]) => Boolean(date) && date >= MISSED_SCHEDULE_FROM && date < today)), format: "money", tone: "bg-[#ff0000] text-white", note: "Schedules from 01-12-2026 to yesterday with no job planned: (schedule qty − cancelled − qty in jobs) × rate, by schedule date (today and future left out)", href: "/production/pending" },
        { id: "pendingDispatchPlanValue", label: "Pending Dispatch Plan", value: ordersTile(extras?.pendingDispatchPlan), format: "money", tone: "bg-[#fce5cd] text-slate-950", note: "From 17-11-2026 to today. Not yet on a dispatch plan: (schedule qty − cancelled − already planned) × rate, by schedule date", href: "/dispatch/pending-planning" },
        { id: "pendingLoadingSlipValue", label: "Pending Loading Slip", value: ordersTile(extras?.pendingLoadingSlip), format: "money", tone: "bg-[#fce5cd] text-slate-950", note: "From 17-11-2026 to today. Dispatch planned but not loaded: (plan qty − cancelled − loaded) × rate, by dispatch plan date", href: "/loading/pending" },
        { id: "pendingInvoicingValue", label: `Pending Invoicing${pendingInvoicingRecords ? ` (${pendingInvoicingRecords.length.toLocaleString("en-IN")} slips)` : ""}`, value: pendingInvoicingRecords ? total(pendingInvoicingRecords) : null, format: "money", tone: "bg-[#ffff00] text-slate-950", note: "From 17-11-2026 to today. Loading slips not invoiced yet: loaded qty × rate, by loading slip date", href: "/billing/pending" },
      ],
    },
    {
      id: "wastage",
      title: "Wastage Analysis",
      tiles: [
        { id: "paperWastage", label: "P Wastage %", value: paperWastagePercent, format: "percent", tone: wastageTone(paperWastagePercent) },
        { id: "boardlineWastagePercent", label: "C Wastage %", value: boardlineWastagePercent, format: "percent", tone: "bg-[#ffff00] text-slate-950" },
        blank("dispatchWastage", "D Wastage %", "bg-[#ffff00] text-slate-950", "percent"),
        blank("totalWastage", "Total Wastage %", "bg-[#ff0000] text-white", "percent"),
        { id: "boardlineWastage", label: "Boardline Wastage (Kg)", value: boardlineWastage, format: "qty", tone: "bg-[#ffff00] text-slate-950" },
        { id: "printingWastage", label: "Printing Wastage", value: sum(rangeRows, (row) => n(row["Printing Wastage"])), format: "qty", tone: "bg-[#ffff00] text-slate-950" },
        blank("noHisab", "No Hisab (Kg)", "bg-[#ffff00] text-slate-950"),
        blank("gp", "GP %", "bg-[#ffff00] text-slate-950", "percent"),
        blank("lcd", "LCD", "bg-[#d9d2e9] text-slate-950", "money"),
      ],
    },
    {
      id: "stocks",
      title: "Stocks (Balance)",
      tiles: [{ id: "fgStockValue", label: "FG Stock Value", value: extraValue(ready ? total(filterExtraRecords(extras.fgStock, filters)) : 0), format: "money", tone: "bg-[#ffe599] text-slate-950" } as SummaryTile, ...STORE_STOCK_TILES.map((tile) => {
        const stock = extras?.storeStocks?.[tile.id];
        if (!stock) return blank(tile.id, tile.label, tile.tone);
        // Sheet colours: up to the low level red, between light green, above green.
        const tone = stock.qty <= tile.red ? "bg-[#ff0000] text-white" : stock.qty < tile.green ? "bg-[#b7e1cd] text-slate-950" : "bg-[#00ff00] text-slate-950";
        return { id: tile.id, label: stock.unit ? `${tile.label} (${stock.unit})` : tile.label, value: stock.qty, format: "qty" as const, tone };
      })],
    },
    {
      id: "phpPlate",
      title: "PHP & Plate",
      tiles: [
        // Owner, 5-Dec-2026: count and qty for Pending Scheduling and Pending Production (Pending Sequence removed).
        { id: "phpScheduling", label: "Pending Scheduling", value: extras?.phpPlate ? extras.phpPlate.scheduling : null, format: "count", tone: "bg-[#7f6000] text-white", note: "PHP + Plate jobs waiting on the Scheduling screen" },
        { id: "phpSchedulingQty", label: "Pending Scheduling Qty", value: extras?.phpPlate?.schedulingQty ?? null, format: "count", tone: "bg-[#bf9000] text-white", note: "Planned qty (job qty where not planned yet) of jobs waiting for scheduling" },
        { id: "phpProduction", label: "Pending Production", value: extras?.phpPlate ? extras.phpPlate.production : null, format: "count", tone: "bg-[#7f6000] text-white", note: "PHP + Plate jobs waiting on the Production screen" },
        { id: "phpProductionQty", label: "Pending Production Qty", value: extras?.phpPlate?.productionQty ?? null, format: "count", tone: "bg-[#bf9000] text-white", note: "Planned qty less output already entered, of jobs waiting for production" },
      ],
    },
  ];
}

const between = (value: number, low: number, high: number) => value >= low && value <= high;
const filled = (value: unknown) => s(value) !== "";

/** Cell colours of the Google Summary Sheet's conditional formatting, per app column. */
const DISPATCH_LOADING_FILL = /^(Dispatch (Qty|Date) [1-6]|Total Loading|Loading (No|Date|Qty) [1-6]|Vehicle [1-6]|Total Invoice Value|Invoice No\. [1-6]|Invoice Value [1-6])$/;

export function summarySheetCellClass(column: string, row: SummaryRow, now = new Date()): string {
  const value = row[column];
  const num = n(value);
  // Dispatch & Loading columns (Total Dispatch keeps its PDI colours): light green when filled,
  // the same colour as Invoice No. 1.
  if (DISPATCH_LOADING_FILL.test(column)) {
    const text = s(value);
    return text && text !== "-" && !(typeof value === "number" ? value === 0 : /^0+(\.0+)?$/.test(text)) ? "bg-[#b7e1cd]" : "";
  }
  switch (column) {
    // Job No. is coloured like Date..Planned Qty (by job date).
    case "Job No.":
    case "Date":
    case "Party Name":
    case "Item Name":
    case "ERP":
    case "Planned Qty": {
      const date = isoDateText(row.Date);
      if (!date) return "";
      const today = localDayKey(0, now);
      const yesterday = localDayKey(-1, now);
      const tomorrow = localDayKey(1, now);
      if (date === today) return "bg-[#00ffff] text-slate-950 font-bold";
      if (date === yesterday) return "bg-[#e6b8af] text-slate-950 font-bold";
      if (date < yesterday) return "bg-[#fff2cc] text-[#ff0000] font-bold";
      if (date === tomorrow) return "bg-[#9fc5e8] text-slate-950 font-bold";
      return "bg-[#134f5c] text-white font-bold";
    }
    case "Job Weight":
      return filled(value) && num !== 0 ? "bg-[#a4c2f4]" : "";
    case "Customer Complaint":
      return filled(value) ? "bg-[#ff00ff]" : "";
    case "PDI REPORT":
      return /^QC P/i.test(s(value)) ? "bg-[#93c47d]" : /^QC F/i.test(s(value)) ? "bg-[#cc0000] text-white" : "";
    case "FG Stock":
      return num > 0 ? "bg-[#6d9eeb] text-white" : num < 0 ? "bg-[#ff0000] text-white" : "";
    case "App Stock":
      return num > 0 ? "bg-[#a4c2f4]" : num < 0 ? "bg-[#ff0000] text-white" : "";
    case "Plate per box":
    case "Boardline Prod.":
    case "Printing prod.":
    case "PPR Rqd.":
    case "PPR Used":
    case "Boardline Wastage":
      return num > 0 ? "bg-[#ead1dc]" : "";
    case "Paper Wastage": {
      const required = n(row["PPR Rqd."]);
      if (!filled(value) || required <= 0) return "";
      const ratio = num / required;
      if (ratio > 0.1) return "bg-[#ff0000] text-white";
      if (ratio >= 0) return "bg-[#ead1dc]";
      return "bg-[#ffff00]";
    }
    case "Printing Wastage":
      if (!filled(value)) return "";
      return num > 50 ? "bg-[#ffff00] text-[#ff0000]" : "bg-[#b6d7a8] text-[#0000ff]";
    case "Actual Realization / kg":
      if (!filled(value) || num === 0) return "";
      if (num < 41) return "bg-[#ff0000] text-white";
      if (num < 45) return "bg-[#ea9999]";
      if (num < 50) return "bg-[#d9ead3]";
      if (between(num, 50, 55)) return "bg-[#b6d7a8]";
      return "bg-[#00ff00] text-[#0000ff]";
    case "Total Dispatch":
    case "Dispatched Qty": {
      if (!filled(value) || num === 0) return "";
      const pdi = s(row["PDI REPORT"]).toUpperCase();
      if (pdi === "QC PASS") return "bg-[#00ff00]";
      if (pdi === "QC FAIL") return "bg-[#ff0000] text-white";
      return ""; // no PDI yet
    }
    case "Dispatch Date":
    case "Vehicle No":
    case "Invoice No. 1":
    case "Rate":
      return filled(value) && value !== 0 ? "bg-[#b7e1cd]" : "";
    case "FG LEFT":
      if (!filled(value)) return "";
      if (row.__overDispatched) return "bg-[#ff0000] text-white"; // dispatched more than printed
      return num === 0 ? "bg-[#6aa84f] text-white" : num > 0 ? "bg-[#b4a7d6]" : "";
    case "FINAL FG LEFT":
      if (!filled(value)) return "";
      if (row.__overDispatched) return "bg-[#ff0000] text-white"; // dispatched more than printed
      return num <= 25 ? "bg-[#b7e1cd]" : "bg-[#ffff00] text-[#ff0000]";
    case "Remarks": {
      const text = s(value);
      if (/CANCELLED/i.test(text)) return "bg-[#ff0000] text-white";
      if (/^Riki/i.test(text)) return "bg-[#ff9900]";
      if (/system/i.test(text)) return "bg-[#ff0000]";
      return "";
    }
    default:
      return "";
  }
}

/** Missed Scheduled Value counts schedules from this date (fixed start, owner 5-Dec-2026) to yesterday. */
export const MISSED_SCHEDULE_FROM = "2026-12-01";
/** The other Orders & Dispatch tiles count records dated from this date to today. */
export const ORDERS_TILES_FROM = "2026-11-17";

/** [date, firm, party, item, erp, value] — kept small so the page can filter it. */
export type ExtraRecord = [string, string, string, string, string, number];
export type SummarySheetExtras = {
  version: 2;
  /** Pending dispatch value per schedule: (qty − cancel − loaded) × rate; date = scheduled date. */
  pendingOrders: ExtraRecord[];
  /** Orders waiting for scheduling: (order qty − scheduled qty) × rate; date = order date. */
  pendingScheduling: ExtraRecord[];
  /** Active loading slips; value 1 = invoiced, 0 = not invoiced; date = slip date. */
  loadingSlips: ExtraRecord[];
  /** Active invoices to customers (inter-firm invoices left out); value = invoice total; date = invoice date. */
  invoices: ExtraRecord[];
  /** Active inter-firm invoices (billed to one of our own firms). */
  interFirmInvoices?: ExtraRecord[];
  /** FG stock (positive balance) × latest order rate, per item; no date. */
  fgStock: ExtraRecord[];
  /** Reel paper: + kg issued (issue date), − kg returned (return date). */
  reelUsage?: ExtraRecord[];
  /** Customer invoices incl. Megha Trading scrap (not inter-firm): value before GST; date = invoice date. */
  netSales?: ExtraRecord[];
  /** Corrugated wastage scrap sold to Megha Trading: kg per invoice line; date = invoice date. */
  scrapSales?: ExtraRecord[];
  /** FG stock quantity (positive balance) per item; no date. */
  fgStockQty?: ExtraRecord[];
  /** Orders & Dispatch tiles (5-Dec-2026). Values in ₹ (qty × order rate).
   *  pendingPo: per order, order qty − cancelled − qty in jobs; date = order date. */
  pendingPo?: ExtraRecord[];
  /** Per schedule: schedule qty − cancelled − qty in jobs for it; date = schedule date. */
  missedScheduled?: ExtraRecord[];
  /** Per schedule: schedule qty − cancelled − already on dispatch plans; date = schedule date. */
  pendingDispatchPlan?: ExtraRecord[];
  /** Per dispatch plan: plan qty − cancelled − loaded; date = plan date. */
  pendingLoadingSlip?: ExtraRecord[];
  /** Per active loading slip not invoiced: loaded qty × rate; date = slip date. */
  pendingInvoicing?: ExtraRecord[];
  /** Store stock balance (opening + receipts − issues, as on the Materials page) by tile; null = no such material yet. */
  storeStocks?: Record<string, { qty: number; unit: string; materials: string[] } | null>;
  /** Live PHP + Plate job counts waiting on the Scheduling / Sequencing / Production screens. */
  phpPlate?: { scheduling: number; sequence: number; production: number; schedulingQty?: number; productionQty?: number };
};

/** Same rules as the PHP & Plate Scheduling, Sequencing and Production screens. */
function computePhpPlateCounts(lists: Record<string, any[]>) {
  const jobs = [...(lists.phpJobs || []), ...(lists.plateJobs || [])].filter((job) => job.status !== "Cancelled");
  const filled = (value: unknown) => s(value) !== "";
  const scheduling = jobs.filter((job) => !filled(job.scheduledDate) || !filled(job.shift) || !filled(job.methodology) || !(n(job.plannedQty) > 0)).length;
  const open = jobs.filter((job) => job.status !== "Completed");
  const sequence = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.methodology) && !filled(job.sequence)).length;
  const production = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.sequence) && (!filled(job.jobCompletionTimeOutput) || !(n(job.productionOutputQty) > 0))).length;
  // Qty (owner, 5-Dec-2026): planned qty (job qty until planned) of jobs waiting for scheduling;
  // planned qty less output already entered for jobs waiting for production.
  const jobQty = (job: any) => (n(job.plannedQty) > 0 ? n(job.plannedQty) : n(job.qty));
  const schedulingQty = jobs.filter((job) => !filled(job.scheduledDate) || !filled(job.shift) || !filled(job.methodology) || !(n(job.plannedQty) > 0)).reduce((sum, job) => sum + jobQty(job), 0);
  const productionQty = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.sequence) && (!filled(job.jobCompletionTimeOutput) || !(n(job.productionOutputQty) > 0))).reduce((sum, job) => sum + Math.max(0, jobQty(job) - n(job.productionOutputQty)), 0);
  return { scheduling, sequence, production, schedulingQty, productionQty };
}

/** Store stock tiles: Materials whose name contains one of the words. */
export const STORE_STOCK_TILES = [
  { id: "starch", label: "Starch", keywords: ["starch", "corrugation gum", "pasting gum"], red: 4000, green: 7000, tone: "bg-[#ffd966] text-slate-950" },
  { id: "fevicol", label: "Fevicol", keywords: ["fevicol"], red: 200, green: 400, tone: "bg-[#ffd966] text-slate-950" },
  { id: "diesel", label: "Diesel", keywords: ["diesel"], red: 500, green: 1000, tone: "bg-[#e69138] text-slate-950" },
  { id: "firewood", label: "Firewood", keywords: ["firewood", "fire wood"], red: 20000, green: 40000, tone: "bg-[#93c47d] text-slate-950" },
  { id: "strapping", label: "Strapping Roll", keywords: ["strapping"], red: 30, green: 60, tone: "bg-[#ffd966] text-slate-950" },
] as const;

/** Balance per store stock tile, same formula as the Materials page for non-reel items. */
function computeStoreStocks(lists: Record<string, any[]>) {
  const materials = (lists.materials || []).filter((material) => String(material.type || "") !== "Reel");
  const firmOpenings = new Map<string, number>();
  (lists.materialFirmOpenings || []).forEach((row) => firmOpenings.set(String(row.materialId), (firmOpenings.get(String(row.materialId)) || 0) + n(row.openingQty)));
  const receipts = new Map<string, number>();
  (lists.materialIn || []).forEach((receipt) => {
    if (receipt.mrrType === "Reel" || isCancelled(receipt)) return;
    (receipt.lines || []).forEach((line: any) => {
      const id = String(line.itemId || line.npdId || "").trim();
      if (!id || line.lineType === "Service") return;
      receipts.set(id, (receipts.get(id) || 0) + n(line.actualQty ?? line.qty ?? line.invoiceQty));
    });
  });
  const issues = new Map<string, number>();
  (lists.issueLines || []).forEach((line) => issues.set(String(line.materialId), (issues.get(String(line.materialId)) || 0) + n(line.qty)));
  // Store materials loaded out on loading slips reduce stock too (owner, 5-Dec-2026).
  getMaterialLoadedQtyByMaterial(lists.slips || []).forEach((byFirm, materialId) => {
    const loaded = [...byFirm.values()].reduce((sum, qty) => sum + qty, 0);
    issues.set(materialId, (issues.get(materialId) || 0) + loaded);
  });
  const result: Record<string, { qty: number; unit: string; materials: string[] } | null> = {};
  STORE_STOCK_TILES.forEach((tile) => {
    const matched = materials.filter((material) => {
      const name = s(material.name).toLowerCase();
      return tile.keywords.some((keyword) => name.includes(keyword));
    });
    if (!matched.length) { result[tile.id] = null; return; }
    const qty = matched.reduce((sum, material) => {
      const id = String(material.id);
      const opening = firmOpenings.has(id) ? firmOpenings.get(id) || 0 : n(material.openingQty);
      return sum + opening + (receipts.get(id) || 0) - (issues.get(id) || 0);
    }, 0);
    result[tile.id] = { qty: Math.round(qty * 100) / 100, unit: s(matched[0].unit || matched[0].uom), materials: matched.map((material) => s(material.name)) };
  });
  return result;
}

const isCancelled = (row: any) => /cancel/i.test(String(row?.status || "")) || Boolean(row?.cancelledAt);

/** Extra Summary Sheet tiles that need orders, schedules, loading slips and invoices (runs on the server). */
export function computeSummarySheetExtras(lists: Record<string, any[]>, npdItems: any[]): SummarySheetExtras {
  const firmName = new Map((lists.firms || []).map((firm) => [String(firm.id), s(firm.firmName)]));
  const companyName = new Map((lists.companies || []).map((company) => [String(company.id), s(company.name || company.companyName)]));
  const itemById = new Map(npdItems.map((item) => [String(item.id), { name: s(item.name || item.itemName), erp: s(item.erp || item.erpCode) }]));
  const orders = (lists.orders || []).filter((order) => !isCancelled(order));
  const orderById = new Map(orders.map((order) => [String(order.id), order]));
  const orderFirm = (order: any) => s(order.firmName) || firmName.get(String(order.firmId)) || "";
  const orderParty = (order: any) => s(order.companyName) || companyName.get(String(order.companyId)) || "";
  const orderItem = (order: any) => itemById.get(String(order.npdId || order.itemId)) || { name: s(order.itemName), erp: s(order.erpCode) };
  const round = (value: number) => Math.round(value * 100) / 100;

  const planScheduleById = new Map((lists.plans || []).map((plan) => [String(plan.id), String(plan.scheduleId || "")]));
  const slips = (lists.slips || []).filter((slip) => !isCancelled(slip));
  const loadedBySchedule = new Map<string, number>();
  slips.forEach((slip) => (slip.lines || []).forEach((line: any) => {
    const scheduleId = planScheduleById.get(String(line?.dispatchPlanId || "").trim());
    if (scheduleId) loadedBySchedule.set(scheduleId, (loadedBySchedule.get(scheduleId) || 0) + n(line?.loadedQty));
  }));
  const pendingOrders: ExtraRecord[] = [];
  const scheduledByOrder = new Map<string, number>();
  (lists.schedules || []).forEach((schedule) => {
    const order = orderById.get(String(schedule.orderId));
    if (!order) return;
    // Order cancel rule (8-Dec-2026): from 17-11-2026 cancelled schedule qty is free again.
    const takenQty = usesOrderLevelCancel(order) ? Math.max(n(schedule.qty) - n(schedule.canceledQty), 0) : n(schedule.qty);
    scheduledByOrder.set(String(order.id), (scheduledByOrder.get(String(order.id)) || 0) + takenQty);
    const pending = n(schedule.qty) - n(schedule.canceledQty) - (loadedBySchedule.get(String(schedule.id)) || 0);
    if (pending <= 0) return;
    const item = orderItem(order);
    pendingOrders.push([isoDateText(schedule.scheduledDate), orderFirm(order), orderParty(order), item.name, item.erp, round(pending * n(order.rate))]);
  });
  const pendingScheduling: ExtraRecord[] = orders
    .filter((order) => order.status === "Pending Scheduling")
    .map((order) => {
      const item = orderItem(order);
      return [isoDateText(order.orderDate), orderFirm(order), orderParty(order), item.name, item.erp, round(Math.max(0, n(order.qty) - (scheduledByOrder.get(String(order.id)) || 0) - n((order as any).cancelledQty)) * n(order.rate))] as ExtraRecord;
    })
    .filter((record) => record[5] > 0);

  // ---- Orders & Dispatch tiles (owner's definitions, 5-Dec-2026) ----
  const scheduleById = new Map((lists.schedules || []).map((schedule) => [String(schedule.id), schedule]));
  // Job qty per schedule: FG jobs (not cancelled) linked to the schedule directly or through
  // the PHP / Plate job they were started from (same link as Pending Dispatch Planning).
  const linkedSchedule = new Map<string, string>();
  [...(lists.phpJobs || []), ...(lists.plateJobs || [])].forEach((job) => { if (job.id && job.scheduleId) linkedSchedule.set(String(job.id).trim(), String(job.scheduleId).trim()); });
  const orderSourceById = new Map((lists.orders || []).map((order: any) => [String(order.id), String(order.itemSource || "FG")]));
  const jobQtyBySchedule = new Map<string, number>();
  const jobQtyByOrder = new Map<string, number>();
  (lists.productions || []).forEach((job) => {
    if (job.status === "Cancelled" || job.cancelTimestamp) return;
    const scheduleId = String(job.scheduleId || "").trim() || linkedSchedule.get(String(job.phpScheduledJobId || "").trim()) || linkedSchedule.get(String(job.plateScheduledJobId || "").trim()) || "";
    const orderId = String(scheduleById.get(scheduleId)?.orderId || job.orderId || "").trim();
    // A job started from a PHP / Plate job is a secondary item, not the order's main item.
    if (isSecondaryLinkedJob(job, orderSourceById.get(orderId))) return;
    if (scheduleId) jobQtyBySchedule.set(scheduleId, (jobQtyBySchedule.get(scheduleId) || 0) + n(job.qty));
    if (orderId) jobQtyByOrder.set(orderId, (jobQtyByOrder.get(orderId) || 0) + n(job.qty));
  });
  const cancelByOrder = new Map<string, number>();
  (lists.schedules || []).forEach((schedule) => cancelByOrder.set(String(schedule.orderId), (cancelByOrder.get(String(schedule.orderId)) || 0) + n(schedule.canceledQty)));
  const orderRecord = (order: any, date: string, qty: number): ExtraRecord => {
    const item = orderItem(order);
    return [date, orderFirm(order), orderParty(order), item.name, item.erp, round(qty * n(order.rate))];
  };
  // Owner, 25-Dec-2026: orders not yet approved (Pending PH, incl. AI orders awaiting approval) are left out.
  const pendingPo: ExtraRecord[] = orders.filter((order: any) => String(order.status || "") !== "Pending PH")
    .map((order) => orderRecord(order, isoDateText(order.orderDate), Math.max(0, n(order.qty) - (cancelByOrder.get(String(order.id)) || 0) - (jobQtyByOrder.get(String(order.id)) || 0))))
    .filter((record) => record[5] > 0);
  const plans = (lists.plans || []).filter((plan) => !isCancelled(plan));
  const plannedBySchedule = new Map<string, number>();
  plans.forEach((plan) => plannedBySchedule.set(String(plan.scheduleId), (plannedBySchedule.get(String(plan.scheduleId)) || 0) + Math.max(0, n(plan.plannedQty) - n(plan.canceledQty))));
  const missedScheduled: ExtraRecord[] = [];
  const pendingDispatchPlan: ExtraRecord[] = [];
  (lists.schedules || []).forEach((schedule) => {
    const order = orderById.get(String(schedule.orderId));
    if (!order) return;
    const open = n(schedule.qty) - n(schedule.canceledQty);
    const date = isoDateText(schedule.scheduledDate);
    const noJob = open - (jobQtyBySchedule.get(String(schedule.id)) || 0);
    if (noJob > 0) missedScheduled.push(orderRecord(order, date, noJob));
    const notPlanned = open - (plannedBySchedule.get(String(schedule.id)) || 0);
    if (notPlanned > 0) pendingDispatchPlan.push(orderRecord(order, date, notPlanned));
  });
  const loadedByPlan = new Map<string, number>();
  slips.forEach((slip) => (slip.lines || []).forEach((line: any) => {
    const planId = String(line?.dispatchPlanId || "").trim();
    if (planId) loadedByPlan.set(planId, (loadedByPlan.get(planId) || 0) + n(line?.loadedQty));
  }));
  const pendingLoadingSlip: ExtraRecord[] = [];
  plans.forEach((plan) => {
    const order = orderById.get(String(plan.orderId || scheduleById.get(String(plan.scheduleId))?.orderId || ""));
    if (!order) return;
    const pending = Math.max(0, n(plan.plannedQty) - n(plan.canceledQty)) - (loadedByPlan.get(String(plan.id)) || 0);
    if (pending > 0) pendingLoadingSlip.push(orderRecord(order, isoDateText(plan.date), pending));
  });
  const planById = new Map((lists.plans || []).map((plan) => [String(plan.id), plan]));

  const invoiceRows = (lists.invoices || []).filter((invoice) => !isCancelled(invoice));
  const invoiceIds = new Set(invoiceRows.map((invoice) => String(invoice.id)));
  const invoicedSlipIds = new Set((lists.invoiceLines || []).filter((line) => invoiceIds.has(String(line.invoiceId))).map((line) => String(line.loadingSlipId || "")));
  const pendingInvoicing: ExtraRecord[] = slips
    .filter((slip) => !((slip.invoiceId && invoiceIds.has(String(slip.invoiceId))) || invoicedSlipIds.has(String(slip.id))))
    .map((slip) => {
      const value = (slip.lines || []).reduce((sum: number, line: any) => {
        const plan = planById.get(String(line?.dispatchPlanId || "").trim());
        const order = orderById.get(String(line?.orderId || plan?.orderId || scheduleById.get(String(plan?.scheduleId || ""))?.orderId || ""));
        return sum + n(line?.loadedQty) * n(line?.rate || order?.rate);
      }, 0);
      return [isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", s(slip.companyName) || companyName.get(String(slip.companyId)) || "", "", "", round(value)] as ExtraRecord;
    });
  const loadingSlips: ExtraRecord[] = slips.map((slip) => {
    const invoiced = (slip.invoiceId && invoiceIds.has(String(slip.invoiceId))) || invoicedSlipIds.has(String(slip.id));
    return [isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", s(slip.companyName) || companyName.get(String(slip.companyId)) || "", "", "", invoiced ? 1 : 0];
  });
  // Inter-firm: marked inter-firm, or billed to a party with one of our firm names.
  const firmKey = (value: unknown) => s(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  const ownFirmKeys = new Set((lists.firms || []).map((firm) => firmKey(firm.firmName)).filter(Boolean));
  const isInterFirm = (invoice: any) => s(invoice.interFirmFlow).toLowerCase() === "yes"
    || ownFirmKeys.has(firmKey(s(invoice.companyName) || companyName.get(String(invoice.companyId)) || ""));
  const toInvoiceRecord = (invoice: any): ExtraRecord => [
    isoDateText(invoice.date),
    firmName.get(String(invoice.firmId)) || "",
    s(invoice.companyName) || companyName.get(String(invoice.companyId)) || "",
    "",
    "",
    round(n(invoice.totalAfterGst)),
  ];
  const invoices: ExtraRecord[] = invoiceRows.filter((invoice) => !isInterFirm(invoice)).map(toInvoiceRecord);
  const interFirmInvoices: ExtraRecord[] = invoiceRows.filter(isInterFirm).map(toInvoiceRecord);

  // Latest order rate per FG item (by order date).
  const latestRate = new Map<string, { date: string; rate: number }>();
  orders.forEach((order) => {
    const itemId = String(order.npdId || order.itemId || "");
    const rate = n(order.rate);
    if (!itemId || rate <= 0) return;
    const date = isoDateText(order.orderDate);
    const current = latestRate.get(itemId);
    if (!current || date >= current.date) latestRate.set(itemId, { date, rate });
  });
  const fgStock: ExtraRecord[] = npdItems
    .map((item) => [
      "",
      s(item.firmName),
      "",
      s(item.name || item.itemName),
      s(item.erp || item.erpCode),
      round(Math.max(0, n(item.balance)) * (latestRate.get(String(item.id))?.rate || 0)),
    ] as ExtraRecord)
    .filter((record) => record[5] > 0);
  const fgStockQty: ExtraRecord[] = npdItems
    .filter((item) => n(item.balance) > 0)
    .map((item) => ["", s(item.firmName), "", s(item.name || item.itemName), s(item.erp || item.erpCode), round(n(item.balance))] as ExtraRecord);
  // Scrap sold to Megha Trading (corrugated wastage scrap only; core pipe scrap is left out).
  // Direct Loading Slips count on the slip date (the day the load leaves); invoice lines count
  // on the invoice date only when they are not linked to a Megha slip (older loads), so no load counts twice.
  const meghaIds = new Set((lists.companies || []).filter((company) => isMeghaTrading(company.name || company.companyName)).map((company) => String(company.id)));
  const isMegha = (record: any) => meghaIds.has(String(record.companyId)) || isMeghaTrading(record.companyName);
  const meghaSlips = slips.filter(isMegha);
  const meghaSlipIds = new Set(meghaSlips.map((slip) => String(slip.id)));
  const scrapSales: ExtraRecord[] = [];
  meghaSlips.forEach((slip) => (slip.lines || []).forEach((line: any) => {
    if (!isCorrugatedScrap(line?.itemName)) return;
    scrapSales.push([isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", "", "", "", round(n(line?.loadedQty))]);
  }));
  const scrapInvoices = new Map(invoiceRows.filter(isMegha).map((invoice) => [String(invoice.id), invoice]));
  (lists.invoiceLines || []).forEach((line) => {
    const invoice = scrapInvoices.get(String(line.invoiceId));
    if (!invoice || !isCorrugatedScrap(line.itemName)) return;
    if (meghaSlipIds.has(String(line.loadingSlipId || invoice.loadingSlipId || ""))) return; // counted from its slip
    scrapSales.push([isoDateText(invoice.date), firmName.get(String(invoice.firmId)) || "", "", "", "", round(n(line.qty))]);
  });
  // Reel issue − reel return by date (kg), for Total Production.
  const reelUsage: ExtraRecord[] = [];
  const addUsage = (entries: any[] | undefined, lines: any[] | undefined, idKey: string, sign: 1 | -1) => {
    const entryById = new Map((entries || []).filter((entry) => !isCancelled(entry)).map((entry) => [String(entry.id), entry]));
    (lines || []).forEach((line) => {
      const entry = entryById.get(String(line[idKey]));
      if (!entry) return;
      reelUsage.push([isoDateText(entry.date), firmName.get(String(entry.firmId)) || "", "", "", "", round(sign * n(line.weightKg))]);
    });
  };
  addUsage(lists.reelIssues, lists.reelIssueLines, "materialIssueId", 1);
  addUsage(lists.reelReturns, lists.reelReturnLines, "materialReturnId", -1);
  // Sales include Megha Trading (scrap) invoices; inter-firm invoices are left out.
  const netSales: ExtraRecord[] = invoiceRows
    .filter((invoice) => !isInterFirm(invoice))
    .map((invoice) => [isoDateText(invoice.date), firmName.get(String(invoice.firmId || invoice.orderFirmId)) || "", s(invoice.companyName) || companyName.get(String(invoice.companyId)) || "", "", "", round(n(invoice.totalBeforeGst))] as ExtraRecord);
  return { version: 2, reelUsage, netSales, scrapSales, fgStockQty, pendingOrders, pendingScheduling, pendingPo, missedScheduled, pendingDispatchPlan, pendingLoadingSlip, pendingInvoicing, loadingSlips, invoices, interFirmInvoices, fgStock, storeStocks: computeStoreStocks(lists), phpPlate: computePhpPlateCounts(lists) };
}


/** Filters that apply to the extra records (party / item / ERP only where the record has them). */
export type TileFilters = { firm: string; party: string; item: string; erp: string };
export function filterExtraRecords(records: ExtraRecord[] | undefined, filters: TileFilters, range?: { from: string; to: string }) {
  const lower = (value: string) => value.trim().toLowerCase();
  return (records || []).filter(([date, firm, party, item, erp]) => {
    // A filter only applies where the record carries that field.
    if (filters.firm && firm && lower(firm) !== lower(filters.firm)) return false;
    if (filters.party && party && lower(party) !== lower(filters.party)) return false;
    if (filters.item && item && lower(item) !== lower(filters.item)) return false;
    if (filters.erp && erp && lower(erp) !== lower(filters.erp)) return false;
    if (range && (!date || date < range.from || date > range.to)) return false;
    return true;
  });
}

/** Owner, 23-Dec-2026: Total Pending PO page — one row per order behind the "Total Pending PO Value"
 *  tile: pending = order qty − cancelled − qty in jobs (same rule as the tile); value = pending × rate. */
export type PendingPoDetailRow = {
  orderId: string; orderNo: string; orderDate: string; firm: string; company: string; erp: string; item: string;
  poNumber: string; poType: string; qty: number; cancelled: number; inJobs: number; pending: number; rate: number; value: number;
};
export function computePendingPoDetail(lists: Record<string, any[]>, npdItems: any[]): PendingPoDetailRow[] {
  const firmName = new Map((lists.firms || []).map((firm) => [String(firm.id), s(firm.firmName)]));
  const companyName = new Map((lists.companies || []).map((company) => [String(company.id), s(company.name || company.companyName)]));
  const itemById = new Map(npdItems.map((item) => [String(item.id), { name: s(item.name || item.itemName), erp: s(item.erp || item.erpCode) }]));
  const orders = (lists.orders || []).filter((order) => !isCancelled(order));
  const scheduleById = new Map((lists.schedules || []).map((schedule) => [String(schedule.id), schedule]));
  const linkedSchedule = new Map<string, string>();
  [...(lists.phpJobs || []), ...(lists.plateJobs || [])].forEach((job) => { if (job.id && job.scheduleId) linkedSchedule.set(String(job.id).trim(), String(job.scheduleId).trim()); });
  const orderSourceById = new Map((lists.orders || []).map((order: any) => [String(order.id), String(order.itemSource || "FG")]));
  const jobQtyByOrder = new Map<string, number>();
  (lists.productions || []).forEach((job) => {
    if (job.status === "Cancelled" || job.cancelTimestamp) return;
    const scheduleId = String(job.scheduleId || "").trim() || linkedSchedule.get(String(job.phpScheduledJobId || "").trim()) || linkedSchedule.get(String(job.plateScheduledJobId || "").trim()) || "";
    const orderId = String(scheduleById.get(scheduleId)?.orderId || job.orderId || "").trim();
    if (isSecondaryLinkedJob(job, orderSourceById.get(orderId))) return;
    if (orderId) jobQtyByOrder.set(orderId, (jobQtyByOrder.get(orderId) || 0) + n(job.qty));
  });
  const cancelByOrder = new Map<string, number>();
  (lists.schedules || []).forEach((schedule) => cancelByOrder.set(String(schedule.orderId), (cancelByOrder.get(String(schedule.orderId)) || 0) + n(schedule.canceledQty)));
  const round = (value: number) => Math.round(value * 100) / 100;
  const rows: PendingPoDetailRow[] = [];
  orders.forEach((order: any) => {
    if (String(order.status || "") === "Pending PH") return; // not approved yet (owner, 25-Dec-2026)
    const id = String(order.id);
    const cancelled = cancelByOrder.get(id) || 0;
    const inJobs = jobQtyByOrder.get(id) || 0;
    const pending = Math.max(0, n(order.qty) - cancelled - inJobs);
    if (pending <= 0) return;
    const item = itemById.get(String(order.npdId || order.itemId)) || { name: s(order.itemName), erp: s(order.erpCode) };
    rows.push({
      orderId: id, orderNo: s(order.orderNo), orderDate: isoDateText(order.orderDate),
      firm: s(order.firmName) || firmName.get(String(order.firmId)) || "", company: s(order.companyName) || companyName.get(String(order.companyId)) || "",
      erp: item.erp || s(order.erpCode), item: item.name || s(order.itemName), poNumber: s(order.poNumber), poType: s(order.poType),
      qty: n(order.qty), cancelled, inJobs, pending, rate: n(order.rate), value: round(pending * n(order.rate)),
    });
  });
  return rows.sort((a, b) => b.orderDate.localeCompare(a.orderDate));
}
