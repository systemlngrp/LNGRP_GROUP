import { Fragment, useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, ExternalLink, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { getDataAuthHeaders } from "../hooks/useData";
import { Select } from "../components/Select";
import { useData } from "../hooks/useData";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { useClientPagination } from "../hooks/useClientPagination";
import { ClientPagination } from "../components/ClientPagination";
import { ExcelExport } from "../components/ExcelExport";
import { rowSearchText, matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import type { BoardLineQcCheck, Company, Order, PrintingQcCheck, QcUpdateRecord } from "../types";

const COLUMNS = ["ERP", "Party Name", "Item Name", "Artwork", "Spec", "Block No.", "Block Location", "Status", "File No.", "Index No", "ZONE NO.", "Sample No.", "Printing Colour 1", "Printing colour 2", "Composite GSM (+-3%) g", "Individual Layer GSM", "CS", "BS", "STACK NORMS", "WEIGHT & PACK DETAILS", "BOX WEIGHT", "BF", "PHP", "BS (PHP)", "ITEM STATUS", "Remarks", "COLOUR 1", "COLOUR 2", "TOTAL NO. OF COLOURS", "Ply", "Flute", "D1", "110"] as const;
const text = (value: unknown) => String(value ?? "").trim();
const LABEL = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
const optionList = (values: unknown[]) => [...new Set(values.map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })).map((value) => ({ value, label: value }));
const UNSORTED_COLUMNS = new Set<string>(["Sl No.", "sL.nO.", "Artwork"]);
const uploadHref = (value: unknown) => { const raw = text(value); if (!raw) return ""; if (/^(https?:)?\/\//i.test(raw) || /^blob:/i.test(raw)) return raw; return `/uploads/${raw.replace(/^\/?uploads\//i, "").split("/").map(encodeURIComponent).join("/")}`; };
type Source = "NPD" | "Orders / Company" | "Boardline QC" | "Printing QC" | "QC Update" | "Derived" | "Empty / Not Available";
type Candidate = [unknown, Source];
type MasterRow = Record<string, string | number> & { __id?: string; __isPreview?: boolean; __source: Partial<Record<string, Source>> };

const sourceValue = (...candidates: Candidate[]) => { const selected = candidates.find(([value]) => text(value)); return selected ? { value: text(selected[0]), source: selected[1] } : { value: "", source: "Empty / Not Available" as Source }; };
const sourceFill = (source: Source) => ({ NPD: "#dbeafe", "Orders / Company": "#fef3c7", "Boardline QC": "#ffedd5", "Printing QC": "#ede9fe", "QC Update": "#dcfce7", Derived: "#e5e7eb", "Empty / Not Available": undefined }[source]);
const sourceText = (source: Source) => source === "Empty / Not Available" ? "Not available" : source;

const columnBand = (column: string, header = false) => {
  if (column === "ITEM STATUS") return header ? "bg-[#24165f] text-white" : "bg-white";
  if (["ERP", "Party Name", "Item Name", "Artwork", "Spec", "Block No.", "Block Location"].includes(column)) return header ? "bg-[#0b4773] text-white" : "bg-white";
  if (["File No.", "Index No", "ZONE NO.", "Sample No."].includes(column)) return header ? "bg-[#0b4773] text-white" : "bg-white";
  if (["Composite GSM (+-3%) g", "Individual Layer GSM"].includes(column)) return header ? "bg-[#7eafd1] text-black" : "bg-white";
  if (["Printing Colour 1", "Printing colour 2", "COLOUR 1", "COLOUR 2", "TOTAL NO. OF COLOURS", "Ply", "Flute", "D1", "110"].includes(column)) return header ? "bg-[#8f82c4] text-black" : "bg-white";
  if (["BS", "STACK NORMS", "WEIGHT & PACK DETAILS", "BOX WEIGHT", "BF", "PHP", "BS (PHP)"].includes(column)) return header ? "bg-[#8f82c4] text-black" : "bg-white";
  if (column === "Remarks") return header ? "bg-[#8f82c4] text-black" : "bg-white";
  return header ? "bg-[#8f82c4] text-black" : "bg-white";
};
const columnSizing = (column: string) => {
  if (column === "Sl No.") return "w-[54px] min-w-[54px]";
  if (["Party Name", "Item Name"].includes(column)) return "w-[145px] min-w-[145px] max-w-[145px]";
  if (["Artwork", "Spec"].includes(column)) return "w-[155px] min-w-[155px] max-w-[155px]";
  if (["STACK NORMS", "WEIGHT & PACK DETAILS", "Remarks", "Individual Layer GSM"].includes(column)) return "w-[180px] min-w-[180px] max-w-[180px]";
  if (["Printing Colour 1", "Printing colour 2"].includes(column)) return "w-[112px] min-w-[112px]";
  return "w-[86px] min-w-[86px]";
};
const printingPill = (value: unknown) => { const label = text(value); if (!label) return null; const normalized = label.toLowerCase(); const styles = normalized.includes("red") ? "bg-[#c00000] text-white" : normalized.includes("blue") ? "bg-[#075aaa] text-white" : normalized.includes("black") ? "bg-[#3f3f3f] text-white" : normalized.includes("green") ? "bg-[#8bc34a] text-black" : normalized.includes("brown") ? "bg-[#8a4b08] text-white" : "bg-[#d9dde2] text-black"; return <span title={label} aria-label={`Printing colour: ${label}`} className={`inline-flex max-w-full items-center justify-center rounded-full px-3 py-0.5 text-[10px] font-extrabold uppercase leading-none shadow-sm ${styles}`}>{label}</span>; };

export function QcMasterData() {
  const items = useNpdItemsWithoutStock();
  const [orders] = useData<Order>("orders", [], { firmScope: "all", storageKey: "qc-master-orders-lite", fields: ["id", "erpCode", "itemId", "npdId", "companyId", "orderDate", "status", "remarks", "updateTimestamp", "timestamp"], realtimeGapMs: 60_000 });
  const [companies] = useData<Company>("companies", [], { firmScope: "all", realtimeGapMs: 60_000 });
  const [boardChecks] = useData<BoardLineQcCheck>("boardline_qc_checks", [], { firmScope: "all", storageKey: "qc-master-board-checks", realtimeGapMs: 60_000 });
  const [printingChecks] = useData<PrintingQcCheck>("printing_qc_checks", [], { firmScope: "all", storageKey: "qc-master-printing-checks", realtimeGapMs: 60_000 });
  const [qcUpdates] = useData<QcUpdateRecord>("qc_update_records", [], { firmScope: "all", storageKey: "qc-master-updates", realtimeGapMs: 60_000 });
  const [search, setSearch] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fluteFilter, setFluteFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [plyFilter, setPlyFilter] = useState("");
  // Owner, 24-Dec-2026: tiles + show/hide, File No / Active filters, Admin edit of File No + Index (no duplicates).
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [fileFilter, setFileFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [showTiles, setShowTiles] = useState(() => { try { return localStorage.getItem("qcm-tiles") !== "0"; } catch { return true; } });
  const [showFilters, setShowFilters] = useState(() => { try { return localStorage.getItem("qcm-filters") !== "0"; } catch { return true; } });
  const flipView = (key: string, set: (f: (v: boolean) => boolean) => void) => set((v) => { try { localStorage.setItem(key, v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [edits, setEdits] = useState<Record<string, { fileNo: string; indexNo: string }>>({});
  const [saved, setSaved] = useState<Record<string, { fileNo: string; indexNo: string }>>({});
  const [rowMsg, setRowMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [savingRow, setSavingRow] = useState("");

  const allRows = useMemo<MasterRow[]>(() => {
    const companyById = new Map(companies.map((company) => [company.id, company.name]));
    const newest = (a: any, b: any) => text(b.updatedAt || b.updateTimestamp || b.timestamp || b.orderDate).localeCompare(text(a.updatedAt || a.updateTimestamp || a.timestamp || a.orderDate));
    // Owner, 24-Dec-2026: index each list once (newest record per ERP and per item id) instead of
    // scanning every list for every item — that was millions of checks on each refresh.
    const newestIndex = (list: any[], erpOf: (row: any) => string, idOf: (row: any) => string) => {
      const byErp = new Map<string, any>(), byId = new Map<string, any>();
      const keep = (map: Map<string, any>, key: string, row: any) => { if (!key) return; const prev = map.get(key); if (!prev || newest(row, prev) < 0) map.set(key, row); };
      for (const row of list) { keep(byErp, erpOf(row), row); keep(byId, idOf(row), row); }
      return (erp: string, id: string) => { const a = erp ? byErp.get(erp) : undefined, b = id ? byId.get(id) : undefined; return a && b ? (newest(a, b) <= 0 ? a : b) : a || b; };
    };
    const orderOf = newestIndex(orders as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const boardOf = newestIndex(boardChecks as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const printingOf = newestIndex(printingChecks as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const updateOf = newestIndex(qcUpdates as any[], (row) => text(row.erpNo).toLowerCase(), (row) => text(row.npdId));
    const result = items.map((item: any) => {
      const erp = text(item.erp);
      const id = text(item.id);
      const order = orderOf(erp, id);
      const board = boardOf(erp, id);
      const printing = printingOf(erp, id);
      const latestUpdate = updateOf(erp.toLowerCase(), id);
      const cells: Record<string, string | number> = {};
      const sources: Partial<Record<string, Source>> = {};
      const put = (column: string, selected: { value: string; source: Source }) => { cells[column] = selected.value; sources[column] = selected.source; };
      put("ERP", sourceValue([item.erp, "NPD"]));
      put("Party Name", sourceValue([order && companyById.get(order.companyId), "Orders / Company"], [item.customer, "NPD"]));
      put("Item Name", sourceValue([item.name, "NPD"]));
      put("Artwork", sourceValue([item.artwork, "NPD"], [printing?.standardArtwork, "Printing QC"], [board?.printingArtwork, "Boardline QC"]));
      put("Spec", sourceValue([item.url || item.spec, "NPD"], [printing?.standardBoxSize, "Printing QC"], [board?.standard, "Boardline QC"]));
      put("Block No.", sourceValue());
      put("Block Location", sourceValue());
      const status = /^(no|inactive|removed|false|0)$/i.test(text(item.status ?? item.active)) || /removed|inactive/i.test(text(item.syncStatus)) ? "Inactive" : "Active";
      put("Status", { value: status, source: "NPD" });
      put("File No.", sourceValue([latestUpdate?.fileNo, "QC Update"]));
      put("Index No", sourceValue([latestUpdate?.indexNo, "QC Update"]));
      put("ZONE NO.", sourceValue([latestUpdate?.zoneNo, "QC Update"]));
      put("Sample No.", sourceValue([latestUpdate?.sampleNo, "QC Update"], [printing?.samplingCheckNo, "Printing QC"], [board?.samplingCheckNo, "Boardline QC"]));
      put("Printing Colour 1", sourceValue([item.printingColour1, "NPD"], [printing?.printingColor1Standard, "Printing QC"], [printing?.colour1Actual, "Printing QC"]));
      put("Printing colour 2", sourceValue([item.printingColour2, "NPD"], [printing?.printingColour2Standard, "Printing QC"], [printing?.colour2Actual, "Printing QC"]));
      put("Composite GSM (+-3%) g", sourceValue([item.gsmLeastCost || item.gsm, "NPD"]));
      put("Individual Layer GSM", sourceValue([[item.l1, item.f1, item.l2, item.f2, item.l3, item.f3].filter((value: unknown) => text(value)).join(" / "), "NPD"]));
      put("CS", sourceValue([printing?.qcMasterCsSpec || printing?.csStandard, "Printing QC"], [item.cuttingSize, "NPD"]));
      put("BS", sourceValue([printing?.qcMasterBsSpec || printing?.bsStandard, "Printing QC"], [item.breadth, "NPD"]));
      put("STACK NORMS", sourceValue([item.stackHeight, "NPD"]));
      put("WEIGHT & PACK DETAILS", sourceValue([item.weightPackDetails, "NPD"], [item.weightAndPackDetails, "NPD"], [item.weightAndPackingDetails, "NPD"], [item.calculatedWeightPerBox, "NPD"], [item.standardWeightGms, "NPD"], [item.materialWeightInsideInOneBox, "NPD"]));
      put("BOX WEIGHT", sourceValue([printing?.boxWeightGrams, "Printing QC"], [item.plateWeight, "NPD"]));
      put("BF", sourceValue([item.bf || item.b3, "NPD"]));
      put("PHP", sourceValue());
      put("BS (PHP)", sourceValue());
      put("ITEM STATUS", sourceValue([item.status || item.active, "NPD"], [order?.status, "Orders / Company"]));
      put("Remarks", sourceValue([item.remarks, "NPD"], [order?.remarks, "Orders / Company"], [board?.boardlineRemarks, "Boardline QC"], [printing?.column40, "Printing QC"]));
      put("sL.nO.", sourceValue());
      put("COLOUR 1", sourceValue([printing?.colour1Actual, "Printing QC"], [item.printingColour1, "NPD"]));
      put("COLOUR 2", sourceValue([printing?.colour2Actual, "Printing QC"], [item.printingColour2, "NPD"]));
      const colourCount = cells["Printing Colour 1"] && cells["Printing colour 2"] ? 2 : cells["Printing Colour 1"] ? 1 : "";
      put("TOTAL NO. OF COLOURS", { value: String(colourCount), source: colourCount ? "Derived" : "Empty / Not Available" });
      put("Ply", sourceValue([item.ply, "NPD"]));
      put("Flute", sourceValue([item.flute, "NPD"]));
      put("D1", sourceValue());
      put("110", sourceValue());
      return { __id: text(item.id), __erp: erp, __name: text(item.name), __isPreview: Boolean(order || board || printing || latestUpdate), ...cells, __source: sources } as unknown as MasterRow;
    });
    return result;
  }, [items, orders, companies, boardChecks, printingChecks, qcUpdates]);
  // Visible table columns as shown: Sl No. and the Artwork view button are skipped, Spec links show as an Open button.
  const searchIndex = useMemo(() => new Map(allRows.map((row) => [row, rowSearchText(COLUMNS.filter((column) => column !== "Sl No." && column !== "Artwork").map((column) => column === "Spec" && /^https?:\/\//i.test(text(row[column])) ? "" : row[column]))])), [allRows]);
  const rows = useMemo<MasterRow[]>(() => {
    const words = searchWords(search);
    return allRows.map((row) => { const o = saved[String(row.__id)]; return (o ? { ...row, "File No.": o.fileNo, "Index No": o.indexNo } : row) as MasterRow; }).filter((row) => (!fileFilter || text(row["File No."]) === fileFilter) && (!activeFilter || text(row.Status) === activeFilter) && (!erpFilter || text(row.ERP) === erpFilter) && (!partyFilter || text(row["Party Name"]) === partyFilter) && (!itemFilter || text(row["Item Name"]) === itemFilter) && (!statusFilter || text(row["ITEM STATUS"]) === statusFilter) && (!plyFilter || text(row.Ply) === plyFilter) && (!fluteFilter || text(row.Flute) === fluteFilter) && matchesTableSearch(searchIndex.get(row) || "", words));
  }, [allRows, searchIndex, search, erpFilter, partyFilter, itemFilter, statusFilter, plyFilter, fluteFilter, fileFilter, activeFilter, saved]);
  // File No sorted, then Index No (as numbers); rows without a File No go last. A column sort overrides it.
  const numKey = (v: unknown) => { const t = text(v); const m = t.match(/\d+(\.\d+)?/); return t ? (m ? Number(m[0]) : Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER; };
  const fileSorted = useMemo(() => [...rows].sort((a, b) => numKey(a["File No."]) - numKey(b["File No."]) || text(a["File No."]).localeCompare(text(b["File No."])) || numKey(a["Index No"]) - numKey(b["Index No"])), [rows]);
  const tiles = useMemo(() => {
    const list = allRows;
    return [
      { label: "Total Items", value: list.length, tone: "bg-indigo-50 text-indigo-900" },
      { label: "Active", value: list.filter((r) => r.Status === "Active").length, tone: "bg-emerald-50 text-emerald-900" },
      { label: "Inactive", value: list.filter((r) => r.Status === "Inactive").length, tone: "bg-rose-50 text-rose-900" },
      { label: "With File No", value: list.filter((r) => text(saved[String(r.__id)]?.fileNo ?? r["File No."])).length, tone: "bg-sky-50 text-sky-900" },
      { label: "Without File No", value: list.filter((r) => !text(saved[String(r.__id)]?.fileNo ?? r["File No."])).length, tone: "bg-amber-50 text-amber-900" },
    ];
  }, [allRows, saved]);
  const saveFileIndex = async (row: MasterRow) => {
    const id = String(row.__id);
    const draft = edits[id] || { fileNo: text(row["File No."]), indexNo: text(row["Index No"]) };
    const fileNo = draft.fileNo.trim(), indexNo = draft.indexNo.trim();
    const norm = (v: string) => v.trim().toLowerCase().replace(/^0+(?=\d)/, "");
    if (fileNo && indexNo) {
      const clash = allRows.find((other) => String(other.__id) !== id && norm(text(saved[String(other.__id)]?.fileNo ?? other["File No."])) === norm(fileNo) && norm(text(saved[String(other.__id)]?.indexNo ?? other["Index No"])) === norm(indexNo));
      if (clash) { setRowMsg((m) => ({ ...m, [id]: { ok: false, text: `Not saved: File ${fileNo} – Index ${indexNo} is already used by ERP ${text(clash.ERP)} (${text(clash["Party Name"])} – ${text(clash["Item Name"])}).` } })); return; }
    }
    setSavingRow(id);
    try {
      const response = await fetch("/api/qc-master/file-index", { method: "POST", headers: { "Content-Type": "application/json", ...(getDataAuthHeaders(false) as Record<string, string>) }, body: JSON.stringify({ npdId: id, erpNo: (row as any).__erp, itemName: (row as any).__name, fileNo, indexNo }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body?.error || "Save failed."));
      setSaved((m) => ({ ...m, [id]: { fileNo, indexNo } }));
      setEdits((m) => { const next = { ...m }; delete next[id]; return next; });
      setRowMsg((m) => ({ ...m, [id]: { ok: true, text: `Saved File ${fileNo || "-"} – Index ${indexNo || "-"}.` } }));
    } catch (error) {
      setRowMsg((m) => ({ ...m, [id]: { ok: false, text: `Not saved: ${error instanceof Error ? error.message : "error"}` } }));
    } finally { setSavingRow(""); }
  };
  const { sorted: sortedRows, sort, toggle: toggleSort } = useTableSort(fileSorted, (row, key) => key === "Spec" && /^https?:\/\//i.test(text(row[key])) ? "" : row[key]);
  const options = useMemo(() => ({ erps: optionList(allRows.map((r) => r.ERP)), parties: optionList(allRows.map((r) => r["Party Name"])), items: optionList(allRows.map((r) => r["Item Name"])), statuses: optionList(allRows.map((r) => r["ITEM STATUS"])), plies: optionList(allRows.map((r) => r.Ply)), flutes: optionList(allRows.map((r) => r.Flute)), files: optionList(allRows.map((r) => saved[String(r.__id)]?.fileNo ?? r["File No."])).sort((a: any, b: any) => numKey(a?.value ?? a) - numKey(b?.value ?? b)) }), [allRows, saved]);
  const hasFilters = Boolean(search.trim() || fileFilter || activeFilter || erpFilter || partyFilter || itemFilter || statusFilter || plyFilter || fluteFilter);
  const clearFilters = () => { setFileFilter(""); setActiveFilter(""); setSearch(""); setErpFilter(""); setPartyFilter(""); setItemFilter(""); setStatusFilter(""); setPlyFilter(""); setFluteFilter(""); };
  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems } = useClientPagination(sortedRows, 25);
  useEffect(() => setPage(1), [search, fileFilter, activeFilter, erpFilter, partyFilter, itemFilter, statusFilter, plyFilter, fluteFilter, setPage]);
  const exportRows = rows.map((row) => Object.fromEntries(COLUMNS.map((column) => [column, column === "Sl No." ? "" : row[column] ?? ""])));

  return <div className="space-y-4 text-black"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-black pb-3"><div><h2 className="text-xl font-bold uppercase tracking-tight text-black">QC Master Data</h2></div><div className="flex w-auto flex-nowrap items-center gap-2"><button type="button" onClick={() => flipView("qcm-tiles", setShowTiles)} className="inline-flex w-auto shrink-0 items-center gap-1 whitespace-nowrap rounded border border-black bg-white px-3 py-2 text-sm font-bold">{showTiles ? <EyeOff size={15} /> : <Eye size={15} />} Tiles</button><button type="button" onClick={() => flipView("qcm-filters", setShowFilters)} className="inline-flex w-auto shrink-0 items-center gap-1 whitespace-nowrap rounded border border-black bg-white px-3 py-2 text-sm font-bold">{showFilters ? <EyeOff size={15} /> : <Eye size={15} />} Filters</button><ExcelExport data={exportRows} fileName="QC_Master_Data" /></div></div>
    {showTiles && <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{tiles.map((tile) => <div key={tile.label} className={`rounded-lg border-2 border-black p-3 ${tile.tone}`}><div className="text-[11px] font-black uppercase">{tile.label}</div><div className="text-xl font-black tabular-nums">{tile.value.toLocaleString("en-IN")}</div></div>)}</div>}
    {showFilters && <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
      <div className="relative w-full"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input type="text" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600" /></div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        <div className="min-w-0"><span className={LABEL}>ERP</span><Select compact value={erpFilter} onChange={setErpFilter} options={options.erps} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Party</span><Select compact value={partyFilter} onChange={setPartyFilter} options={options.parties} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={options.items} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Item Status</span><Select compact value={statusFilter} onChange={setStatusFilter} options={options.statuses} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Ply</span><Select compact value={plyFilter} onChange={setPlyFilter} options={options.plies} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Flute</span><Select compact value={fluteFilter} onChange={setFluteFilter} options={options.flutes} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>File No</span><Select compact value={fileFilter} onChange={setFileFilter} options={options.files} placeholder="All" /></div>
        <div className="min-w-0"><span className={LABEL}>Active / Inactive</span><Select compact value={activeFilter} onChange={setActiveFilter} options={[{ value: "Active", label: "Active" }, { value: "Inactive", label: "Inactive" }] as any} placeholder="All" /></div>
      </div>
      <div data-mf-actions="true" className="flex justify-end gap-2">
        {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
        <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
      </div>
    </div>}
    <div className="overflow-x-auto rounded border border-black bg-white"><table className="min-w-max border-collapse text-[10px] leading-tight"><thead><tr>{COLUMNS.map((column) => <th key={column} className={columnBand(column, true) + " " + columnSizing(column) + " border border-black px-2 py-2 text-center align-middle text-[10px] font-extrabold uppercase tracking-tight"}>{UNSORTED_COLUMNS.has(column) ? column : <SortHeader label={column} sortKey={column} sort={sort} onToggle={toggleSort} align="center" />}</th>)}</tr></thead><tbody>{paginatedItems.map((row, index) => <Fragment key={String(row.__id || index)}><tr className={row.__isPreview ? "text-gray-700" : ""}>{COLUMNS.map((column) => { const isPrintingColour = column === "Printing Colour 1" || column === "Printing colour 2"; const value = row[column]; const source: Source = column === "Sl No." ? "Derived" : row.__source[column] || "Empty / Not Available"; const fill = sourceFill(source); const label = column === "Sl No." ? String((page - 1) * pageSize + index + 1) : text(value) || "Not available"; const metadata = `${column}: ${label} | Source: ${sourceText(source)}`; return <td key={column} title={metadata} aria-label={metadata} style={fill ? { backgroundColor: fill } : undefined} className={columnBand(column) + " " + columnSizing(column) + " border border-black px-2 py-2 align-middle text-center font-semibold " + (["Party Name", "Item Name", "Spec", "Remarks", "Individual Layer GSM", "STACK NORMS", "WEIGHT & PACK DETAILS"].includes(column) ? "whitespace-normal break-words" : "whitespace-nowrap")}>{column === "Sl No." ? (page - 1) * pageSize + index + 1 : isPrintingColour ? printingPill(value) : column === "Artwork" && uploadHref(value) ? <button type="button" onClick={() => window.open(uploadHref(value), "_blank", "noopener,noreferrer")} title="View" aria-label="View" className="inline-flex items-center gap-1 rounded bg-[#075aaa] px-2 py-1 text-[10px] font-extrabold text-white"><Eye size={12} /></button> : column === "Spec" && /^https?:\/\//i.test(text(value)) ? <button type="button" onClick={() => window.open(text(value), "_blank", "noopener,noreferrer")} className="inline-flex items-center gap-1 rounded bg-[#075aaa] px-2 py-1 text-[10px] font-extrabold text-white"><ExternalLink size={12} />Open</button> : column === "Status" ? <span className={`rounded px-2 py-0.5 font-extrabold ${value === "Inactive" ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>{value}</span> : isAdmin && (column === "File No." || column === "Index No") ? (() => { const id = String(row.__id); const draft = edits[id] || { fileNo: text(row["File No."]), indexNo: text(row["Index No"]) }; const key = column === "File No." ? "fileNo" : "indexNo"; const dirty = Boolean(edits[id]); return <div className="flex items-center gap-1"><input value={draft[key]} onChange={(event) => setEdits((m) => ({ ...m, [id]: { ...draft, [key]: event.target.value } }))} onKeyDown={(event) => { if (event.key === "Enter") void saveFileIndex(row); }} className="h-7 w-16 rounded border border-black px-1 text-center text-[11px]" />{column === "Index No" && dirty ? <button type="button" style={{ width: "auto" }} disabled={savingRow === id} onClick={() => void saveFileIndex(row)} className="rounded bg-indigo-600 px-1.5 py-1 text-[10px] font-bold text-white disabled:bg-slate-400">{savingRow === id ? "…" : "Save"}</button> : null}</div>; })() : value ?? ""}</td>; })}</tr>{rowMsg[String(row.__id)] ? <tr><td colSpan={COLUMNS.length} className={`border border-black px-3 py-1.5 text-left text-xs font-bold ${rowMsg[String(row.__id)].ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{rowMsg[String(row.__id)].text}</td></tr> : null}</Fragment>)}{paginatedItems.length === 0 && <tr><td colSpan={COLUMNS.length} className="h-16" aria-label="No records" /></tr>}</tbody></table></div><ClientPagination page={page} pageSize={pageSize} totalItems={totalItems} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>;
}