import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Download } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { Select } from "../components/Select";
import { exportsAllowed } from "../lib/exportPolicy";
import { useAutoRefreshEffect } from "../hooks/useAutoRefresh";
import { useData } from "../hooks/useData";
import { findLinkedItemByErp } from "../lib/linkedLoading";
import { NPD_COLUMNS } from "../lib/npdCardConfig";
import { downloadNpdCardPdf } from "../lib/npdCardPdf";
import { normalizeOrderCatalogItem } from "../lib/orderItems";
import { calculateInternalRapc, calculateInternalUps } from "../lib/internalUps";
import { useAuth } from "../auth/AuthContext";
import { useTrackPageLoading } from "../components/DataLoadingBoundary";
import type { Firm, NpdFirmStock, Setting } from "../types";
import { SortHeader, applySortParams, useServerSort } from "../lib/tableSort";

type NpdRecord = {
  id: string;
  firmStocks?: Record<string, NpdFirmStock>;
  [key: string]: any;
};

type RowSaveState = {
  status: "saving" | "success" | "error";
  message: string;
};

function getHeaderLines(label: string) {
  const words = String(label || "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += 2) {
    lines.push(words.slice(i, i + 2).join(" "));
  }
  return lines;
}

function isConsumableValue(value: NpdRecord[string]) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;

  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return false;

  return new Set(["1", "true", "yes", "y", "on"]).has(normalized);
}

function formatCellValue(value: NpdRecord[string]) {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function formatStockValue(rate: NpdRecord[string], balance: NpdRecord[string]) {
  const rateNumber = Number(rate);
  const balanceNumber = Number(balance);
  if (!Number.isFinite(rateNumber) || !Number.isFinite(balanceNumber)) return "-";
  return (rateNumber * balanceNumber).toFixed(2);
}

const isInactiveRow = (row: any) => String(row?.syncStatus || "active").trim().toLowerCase() === "removed";

export function NpdMaster() {
  const { loading: authLoading, user } = useAuth();
  const isAdmin = String(user?.role || "").trim().toLowerCase() === "admin";
  const [openingDrafts, setOpeningDrafts] = useState<Record<string, string>>({});
  const [openingSaving, setOpeningSaving] = useState<Record<string, "saving" | "error">>({});
  const [rows, setRows] = useState<NpdRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  // 50 rows by default: each row draws ~140 cells and inputs; 100–500 stay selectable.
  const [pageSize, setPageSize] = useState(50);
  // Column filters (run on the server so totals and pages stay right).
  const [npdFilters, setNpdFilters] = useState<Record<string, string>>({});
  // Active / Inactive in the app (owner, 12-Dec-2026); Inactive = syncStatus "removed".
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "removed">("all");
  const [statusSaving, setStatusSaving] = useState<Record<string, boolean>>({});
  const [filterOptions, setFilterOptions] = useState<Record<string, string[]>>({});
  const [exporting, setExporting] = useState(false);
  // Column sort: the server sorts the whole filtered list before paging.
  const { sort, toggle: toggleSort } = useServerSort(() => setPage(1));
  const setNpdFilter = (key: string, value: string) => {
    setPage(1);
    setNpdFilters((prev) => ({ ...prev, [key]: value }));
  };
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [consumableDrafts, setConsumableDrafts] = useState<Record<string, boolean>>({});
  // GST Rate is edited here (the NPD sheet has no GST column); saved on Enter / leaving the box.
  const [gstDrafts, setGstDrafts] = useState<Record<string, string>>({});
  const [gstSaving, setGstSaving] = useState<Record<string, "saving" | "error" | "saved">>({});
  const [savingRowIds, setSavingRowIds] = useState<Record<string, boolean>>({});
  const [rowSaveStates, setRowSaveStates] = useState<Record<string, RowSaveState>>({});
  const [allFirms] = useData<Firm>("firms", [], { firmScope: "all" });
  const firms = useMemo(() => allFirms.filter((firm) => String((firm as any).active || "Yes").toLowerCase() !== "no"), [allFirms]);
  // PHP / Plate masters are only needed for the NPD card PDF, so they load
  // on the first "Download Card" click instead of with the page.
  const [cardDataWanted, setCardDataWanted] = useState(false);
  const [pendingCardRow, setPendingCardRow] = useState<NpdRecord | null>(null);
  const [phpRows, , phpLoading] = useData<any>("php_item_master", [], { enabled: cardDataWanted });
  const [plateRows, , plateLoading] = useData<any>("plate_item_master", [], { enabled: cardDataWanted });
  // Ready once both lists have loaded after being asked for (the loading flags
  // only turn on a moment after enabling, so remember that they did).
  const cardLoadSeenRef = React.useRef(false);
  if (cardDataWanted && (phpLoading || plateLoading)) cardLoadSeenRef.current = true;
  const cardDataReady = cardDataWanted && !phpLoading && !plateLoading
    && (cardLoadSeenRef.current || phpRows.length > 0 || plateRows.length > 0);
  const [settings] = useData<Setting>("settings", []);

  const tableColumns = useMemo(() => [...NPD_COLUMNS.filter((column) => !["opening", "receipt", "production", "invoiced", "balance", "tallyStock", "tallyTimestamp", "stockValue"].includes(column.key)), { key: "consumable", label: "Consumable" }], []);
  const firmColumnsFor = useCallback((firm: Firm) => {
    const name = String(firm.firmName || "").toLowerCase();
    const isUnit1 = name.includes("unit-i") || name.includes("unit 1") || name.endsWith("uniti");
    const isUnit2 = name.includes("unit-ii") || name.includes("unit 2") || name.endsWith("unitii");
    const columns = [
      { key: "opening", label: "Opening" },
      ...(isUnit1 ? [{ key: "corrugation", label: "Corrugation Liner" }] : []),
      { key: "receipt", label: "FG Purchase Receipt" },
      ...(isUnit2 ? [{ key: "production", label: "Printing" }] : []),
      { key: "invoiced", label: "Invoiced" },
      { key: "balance", label: "Balance" },
      { key: "value", label: "Value" },
    ] as const;
    return columns;
  }, []);
  const displayFirms = useMemo(() => {
    const knownFirmIds = new Set(firms.map((firm) => String(firm.id)));
    const orphanFirmIds = rows.flatMap((row) => Object.keys(row.firmStocks || {})).filter((id) => !knownFirmIds.has(String(id)));
    return [
      ...firms,
      ...Array.from(new Set(orphanFirmIds)).map((id) => ({ id, firmName: "Unknown Firm", active: "Yes" } as Firm)),
    ];
  }, [firms, rows]);
  const firmColumnCount = useMemo(() => displayFirms.reduce((sum, firm) => sum + firmColumnsFor(firm).length, 0), [displayFirms, firmColumnsFor]);

  const phpItems = useMemo(
    () => phpRows.map((row) => normalizeOrderCatalogItem(row, "PHP")).filter(Boolean),
    [phpRows]
  );
  const plateItems = useMemo(
    () => plateRows.map((row) => normalizeOrderCatalogItem(row, "PLATE")).filter(Boolean),
    [plateRows]
  );

  const loadRows = useCallback(
    async (showLoader = true, customSearchTerm = searchTerm) => {
      try {
        if (authLoading) {
          if (showLoader) setLoading(true);
          return;
        }
        if (showLoader) setLoading(true);
        setLoadError("");

        const token = window.localStorage.getItem("authToken") || "";
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
        });
        if (customSearchTerm) params.set("search", customSearchTerm);
        params.set("status", activeFilter);
        Object.entries(npdFilters).forEach(([key, value]) => { if (value) params.set(key, value); });
        if (!Object.keys(filterOptions).length) params.set("options", "1");
        applySortParams(params, sort);

        const response = await fetch(`/api/npd-firm-wise?${params.toString()}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) {
          const message = response.status === 401
            ? "Session unauthorized. Please login again, then refresh NPD Items."
            : "Failed to fetch NPD rows.";
          throw new Error(message);
        }
        const result = await response.json();
        const nextRows = Array.isArray(result.rows) ? result.rows : [];

        setRows(nextRows);
        setTotal(Number(result.total || 0));
        if (result.options && typeof result.options === "object") setFilterOptions(result.options);
        setConsumableDrafts((previous) => {
          const next = { ...previous };
          for (const row of nextRows) {
            if (row?.id) {
              next[String(row.id)] = isConsumableValue(row.consumable);
            }
          }
          return next;
        });
      } catch (error) {
        console.error("Failed to fetch NPD rows:", error);
        setLoadError(error instanceof Error ? error.message : "Failed to fetch NPD rows.");
        if (showLoader || !page) {
          setRows([]);
          setTotal(0);
        }
      } finally {
        if (showLoader) setLoading(false);
      }
    },
    // filterOptions is only read to ask for the choices once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authLoading, page, pageSize, searchTerm, npdFilters, sort, activeFilter]
  );

  // Excel: every row matching the search and filters, fetched page by page.
  const handleExportExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const all: NpdRecord[] = [];
      for (let next = 1; next < 500; next += 1) {
        const params = new URLSearchParams({ page: String(next), pageSize: "1000", status: activeFilter });
        if (searchTerm) params.set("search", searchTerm);
        Object.entries(npdFilters).forEach(([key, value]) => { if (value) params.set(key, value); });
        applySortParams(params, sort);
        const response = await fetch(`/api/npd-firm-wise?${params.toString()}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error("Failed to load NPD rows for Excel.");
        const result = await response.json();
        const chunk = Array.isArray(result.rows) ? result.rows : [];
        all.push(...chunk);
        if (chunk.length < 1000 || all.length >= Number(result.total || 0)) break;
      }
      if (!all.length) return;
      const XLSX = await import("xlsx");
      const data = all.map((row, index) => Object.fromEntries([
        ["SL No", index + 1],
        ["Status", isInactiveRow(row) ? "Inactive" : "Active"],
        ...tableColumns.map((column) => [column.label, row[column.key] ?? ""]),
        ...displayFirms.flatMap((firm) => firmColumnsFor(firm).map((column) => [`${firm.firmName} ${column.label}`, row.firmStocks?.[firm.id]?.[column.key] ?? ""])),
      ]));
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "NPD Items");
      XLSX.writeFile(wb, "npd-items-firm-wise.xlsx");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Excel download failed.");
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setPage(1);
      setSearchTerm(searchInput.trim());
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useTrackPageLoading(loading, loadError || null, () => void loadRows(), rows.length, total, "Loading NPD items…");

  useAutoRefreshEffect(() => {
    void loadRows(false, searchTerm);
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pageLabel = useMemo(() => {
    if (total === 0) return "0 records";
    if (totalPages <= 1) return `${rows.length} of ${total} records`;
    const start = (page - 1) * pageSize + 1;
    const end = rows.length > 0 ? start + rows.length - 1 : start;
    return `${start}-${Math.min(total, end)} of ${total}`;
  }, [page, pageSize, rows.length, total, totalPages]);

  const handleDownloadCard = async (row: NpdRecord) => {
    setDownloadingId(row.id);
    if (!cardDataReady) {
      setCardDataWanted(true);
      setPendingCardRow(row);
      return;
    }
    try {
      const normalizedNpd = normalizeOrderCatalogItem(row, "FG");
      const erpCode = normalizedNpd?.erp || String(row.erp || "").trim();
      const linkedPhp = findLinkedItemByErp(phpItems as any, erpCode);
      const linkedPlate = findLinkedItemByErp(plateItems as any, erpCode);
      await downloadNpdCardPdf({
        npdRow: row,
        phpRow: (linkedPhp?.raw as Record<string, string | number | boolean | null | undefined>) || null,
        plateRow: (linkedPlate?.raw as Record<string, string | number | boolean | null | undefined>) || null,
        setting: settings[0] || null,
      });
    } catch (error) {
      console.error("Failed to download NPD card:", error);
      alert("Failed to download NPD card. Please check console for details.");
    } finally {
      setDownloadingId(null);
    }
  };

  // Finish a card download that was waiting for the PHP / Plate masters.
  useEffect(() => {
    if (!pendingCardRow || !cardDataReady) return;
    const row = pendingCardRow;
    setPendingCardRow(null);
    void handleDownloadCard(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCardRow, cardDataReady]);

  const setConsumableDraft = (id: string, value: boolean) => {
    setConsumableDrafts((prev) => ({ ...prev, [id]: value }));
    setRowSaveStates((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      if (next[id]?.status !== "saving") delete next[id];
      return next;
    });
  };

  const saveGstRate = async (row: NpdRecord) => {
    const id = String(row.id || "").trim();
    const draft = gstDrafts[id];
    if (!id || draft === undefined) return;
    const text = draft.trim();
    const current = row.gstRate === null || row.gstRate === undefined || row.gstRate === "" ? "" : String(Number(row.gstRate));
    if (text === current) { setGstDrafts((prev) => { const next = { ...prev }; delete next[id]; return next; }); return; }
    const value = Number(text);
    if (!text || !Number.isFinite(value) || value < 0 || value > 100) {
      setGstSaving((prev) => ({ ...prev, [id]: "error" }));
      return;
    }
    setGstSaving((prev) => ({ ...prev, [id]: "saving" }));
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/npd", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ id, erp: String(row.erp || "").trim(), gstRate: value, updatedBy: "System User", updateTimestamp: new Date().toISOString() }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to save GST Rate.");
      }
      setRows((prev) => prev.map((item) => (item.id === row.id ? { ...item, gstRate: value } : item)));
      setGstDrafts((prev) => { const next = { ...prev }; delete next[id]; return next; });
      setGstSaving((prev) => ({ ...prev, [id]: "saved" }));
    } catch (error) {
      console.error("Failed to save NPD GST Rate:", error);
      setGstSaving((prev) => ({ ...prev, [id]: "error" }));
    }
  };

  const handleUpdateConsumable = async (row: NpdRecord) => {
    const id = String(row.id || "").trim();
    if (!id) return;

    const payload = {
      id,
      erp: String(row.erp || "").trim(),
      consumable: isConsumableValue(consumableDrafts[id]),
      updatedBy: "System User",
      updateTimestamp: new Date().toISOString(),
    };

    setSavingRowIds((prev) => ({ ...prev, [id]: true }));
    setRowSaveStates((prev) => ({ ...prev, [id]: { status: "saving", message: "Saving..." } }));

    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/npd", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to save consumable state.");
      }

      setRowSaveStates((prev) => ({ ...prev, [id]: { status: "success", message: "Saved" } }));
      await loadRows(false);
      setTimeout(() => {
        setRowSaveStates((current) => {
          if (current[id]?.status !== "success") return current;
          const next = { ...current };
          delete next[id];
          return next;
        });
      }, 2000);
    } catch (error) {
      console.error("Failed to save NPD consumable:", error);
      setRowSaveStates((prev) => ({ ...prev, [id]: { status: "error", message: (error as Error).message || "Failed" } }));
    } finally {
      setSavingRowIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const saveOpening = async (row: NpdRecord, firmId: string) => {
    const key = `${row.id}|${firmId}`;
    const draft = openingDrafts[key];
    if (draft === undefined) return;
    const current = Number(row.firmStocks?.[firmId]?.opening || 0);
    const qty = draft.trim() === "" ? 0 : Number(draft);
    if (!Number.isFinite(qty) || qty < 0) {
      alert("Opening must be zero or more.");
      return;
    }
    if (qty === current) {
      setOpeningDrafts((prev) => { const next = { ...prev }; delete next[key]; return next; });
      return;
    }
    setOpeningSaving((prev) => ({ ...prev, [key]: "saving" }));
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/npd-firm-openings/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ rows: [{ rowNumber: 1, firmId, npdId: row.id, openingQty: qty }] }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Failed to save opening.");
      await loadRows(false);
      setOpeningDrafts((prev) => { const next = { ...prev }; delete next[key]; return next; });
      setOpeningSaving((prev) => { const next = { ...prev }; delete next[key]; return next; });
    } catch (error) {
      setOpeningSaving((prev) => ({ ...prev, [key]: "error" }));
      alert((error as Error).message || "Failed to save opening.");
    }
  };

  const toggleActive = async (row: NpdRecord) => {
    const makeActive = isInactiveRow(row);
    if (!window.confirm(`${makeActive ? "Make Active" : "Make Inactive"}: ${row.itemName || row.erp || ""}?${makeActive ? "" : " It will no longer be offered in the Order Form or to AI orders."}`)) return;
    setStatusSaving((prev) => ({ ...prev, [row.id]: true }));
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/npd/active-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ids: [row.id], active: makeActive }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not change the status.");
      await loadRows(false);
      window.dispatchEvent(new Event("sync-data-npd"));
    } catch (error) {
      alert((error as Error).message || "Could not change the status.");
    } finally {
      setStatusSaving((prev) => { const next = { ...prev }; delete next[row.id]; return next; });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-black pb-3">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">NPD Items</h2>
        {exportsAllowed() ? (
          <button type="button" onClick={() => void handleExportExcel()} disabled={exporting} title="Download Excel" className="rounded border border-emerald-700 px-3 py-1.5 text-sm font-bold text-emerald-700 disabled:opacity-50">Excel</button>
        ) : null}
      </div>

      <div className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <div className="col-span-2 min-w-0 md:col-span-1 xl:col-span-2">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Customer</span>
            <Select compact value={npdFilters.customerName || ""} onChange={(value) => setNpdFilter("customerName", value)} options={(filterOptions.customerName || []).map((value) => ({ value, label: value }))} placeholder="All" />
          </div>
          {([["boxType", "Box Type"], ["fluteType", "Flute Type"], ["ply", "Ply"], ["uom", "UOM"]] as const).map(([key, label]) => (
            <label key={key} className="min-w-0">
              <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">{label}</span>
              <select value={npdFilters[key] || ""} onChange={(e) => setNpdFilter(key, e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold">
                <option value="">All</option>
                {(filterOptions[key] || []).map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          ))}
          <label className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Status</span>
            <select value={activeFilter} onChange={(e) => { setActiveFilter(e.target.value as any); setPage(1); }} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold">
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="removed">Inactive</option>
            </select>
          </label>
          <label className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Consumable</span>
            <select value={npdFilters.consumable || ""} onChange={(e) => setNpdFilter("consumable", e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold">
              <option value="">All</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {searchInput.trim() || Object.values(npdFilters).some(Boolean) ? (
            <button type="button" onClick={() => { setSearchInput(""); setNpdFilters({}); setPage(1); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button>
          ) : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <div className="overflow-x-auto rounded border border-black bg-white">
        <div>
          <table data-table-pagination-external="true" className="min-w-max divide-y divide-black border-collapse border border-black">
            <thead className="bg-slate-100 divide-x divide-black">
              <tr className="divide-x divide-black">
                <th rowSpan={2} className="border border-black px-3 py-3 text-right text-xs font-bold uppercase text-black align-top min-w-[72px] whitespace-nowrap">SL No</th>
                <th rowSpan={2} className="border border-black px-3 py-3 text-left text-xs font-bold uppercase text-black align-top min-w-[110px] whitespace-nowrap">Status</th>
                {tableColumns.map((column) => (
                  <th rowSpan={2} key={column.key} className="border border-black px-3 py-3 text-left text-xs font-bold uppercase text-black align-top min-w-[92px] max-w-[180px] whitespace-normal break-words">
                    {(() => {
                      const label = (
                        <span className="block leading-4">
                          {getHeaderLines(column.label).map((line, index) => (
                            <span key={`${column.key}-${index}`} className="block">
                              {line}
                            </span>
                          ))}
                        </span>
                      );
                      // Consumable is an editable checkbox and URL an Open button: no sort.
                      return column.key === "consumable" || column.key === "url"
                        ? label
                        : <SortHeader label={label} sortKey={column.key} sort={sort} onToggle={toggleSort} align="left" />;
                    })()}
                  </th>
                ))}
                {displayFirms.map((firm) => <th key={firm.id} colSpan={firmColumnsFor(firm).length} className="border border-black px-3 py-2 text-center text-xs font-bold uppercase text-black whitespace-nowrap">{firm.firmName}</th>)}
                <th rowSpan={2} className="border border-black px-3 py-3 text-left text-xs font-bold uppercase text-black align-top min-w-[180px] whitespace-nowrap">
                  Action
                </th>
              </tr>
              <tr className="divide-x divide-black">
                {displayFirms.flatMap((firm) => firmColumnsFor(firm).map((column) => {
                  // Admins edit Opening in place, so that column has no sort for them.
                  const editable = column.key === "opening" && isAdmin && !String(firm.firmName || "").includes("Unknown");
                  return (
                    <th key={`${firm.id}-${column.key}`} className="border border-black px-2 py-2 text-left text-[10px] font-bold uppercase text-black min-w-[105px] whitespace-normal">
                      {editable ? column.label : <SortHeader label={column.label} sortKey={`firm:${firm.id}:${column.key}`} sort={sort} onToggle={toggleSort} align="left" />}
                    </th>
                  );
                }))}
              </tr>
            </thead>
            <tbody className="divide-y divide-black bg-white">
              {loading ? (
                <tr>
                  <td colSpan={2 + tableColumns.length + firmColumnCount + 1} className="px-6 py-12">
                    <div className="flex items-center justify-center gap-3 text-black">
                      <span className="font-semibold">Loading NPD items...</span>
                    </div>
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={2 + tableColumns.length + firmColumnCount + 1} className="px-6 py-8 text-center font-semibold text-red-700">
                    {loadError}
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={2 + tableColumns.length + firmColumnCount + 1} className="h-16" aria-label="No records" />
                </tr>
              ) : (
                rows.map((row, index) => {
                  const hasConsumableChanges = isConsumableValue(consumableDrafts[row.id]) !== isConsumableValue(row.consumable);
                  const isSaving = Boolean(savingRowIds[row.id]);
                  const rowState = rowSaveStates[row.id];

                  return (
                    <tr key={row.id} className="divide-x divide-black transition-colors hover:bg-slate-50">
                      <td className="border border-black px-3 py-3 text-right text-sm font-bold text-black align-top whitespace-nowrap">
                        {(page - 1) * pageSize + index + 1}
                      </td>
                      <td className="border border-black px-3 py-3 text-sm align-top whitespace-nowrap">
                        <span className={`inline-block rounded px-2 py-0.5 text-xs font-black ${isInactiveRow(row) ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"}`}>{isInactiveRow(row) ? "Inactive" : "Active"}</span>
                        {isAdmin ? (
                          <button type="button" disabled={Boolean(statusSaving[row.id])} onClick={() => void toggleActive(row)} className="mt-1 block text-[11px] font-bold text-indigo-700 underline disabled:opacity-50">
                            {statusSaving[row.id] ? "Saving…" : isInactiveRow(row) ? "Make Active" : "Make Inactive"}
                          </button>
                        ) : null}
                      </td>
                      {tableColumns.map((column) => {
                        const isWrappedText = column.key === "itemName" || column.key === "customerName";
                        const rawValue =
                          column.key === "stockValue"
                            ? formatStockValue(row.rate, row.balance)
                            : column.key === "internalUps"
                              ? row.internalUps ?? calculateInternalUps(row.rapcForSingleBox)
                            : column.key === "internalRapc"
                              ? row.internalRapc ?? calculateInternalRapc(row as any)
                            : column.key === "consumable"
                              ? isConsumableValue(consumableDrafts[row.id])
                              : row[column.key];

                        return (
                          <td
                            key={column.key}
                            className={`border border-black px-3 py-3 text-sm text-black align-top ${
                              isWrappedText
                                ? "whitespace-normal break-words min-w-[240px] max-w-[320px]"
                                : "whitespace-nowrap"
                            }`}
                          >
                            {column.key === "gstRate" ? (
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="any"
                                value={gstDrafts[row.id] ?? (rawValue === null || rawValue === undefined || rawValue === "" ? "" : String(Number(rawValue)))}
                                disabled={gstSaving[row.id] === "saving"}
                                onChange={(e) => { const value = e.target.value; setGstDrafts((prev) => ({ ...prev, [row.id]: value })); setGstSaving((prev) => { const next = { ...prev }; delete next[row.id]; return next; }); }}
                                onBlur={() => void saveGstRate(row)}
                                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                className={`box-border block w-16 rounded border bg-yellow-50 px-1 py-1 text-right text-sm font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${gstSaving[row.id] === "error" ? "border-red-600" : gstSaving[row.id] === "saved" ? "border-emerald-600" : "border-black"} disabled:opacity-50`}
                                title="GST Rate %. Press Enter or click outside to save."
                              />
                            ) : column.key === "consumable" ? (
                              <label className="inline-flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={Boolean(rawValue)}
                                  onChange={(event) => setConsumableDraft(row.id, event.target.checked)}
                                />
                                <span className="text-xs font-bold">{Boolean(rawValue) ? "Yes" : "No"}</span>
                              </label>
                            ) : column.key === "url" ? (
                              rawValue ? (
                                <button
                                  type="button"
                                  onClick={() => window.open(String(rawValue), "_blank", "noopener,noreferrer")}
                                  className="rounded bg-indigo-600 px-3 py-1 font-bold text-white hover:bg-indigo-700"
                                >
                                  Open
                                </button>
                              ) : (
                                "-"
                              )
                            ) : (
                              formatCellValue(rawValue)
                            )}
                          </td>
                        );
                      })}
                      {displayFirms.flatMap((firm) => firmColumnsFor(firm).map((column) => {
                        const stock = row.firmStocks?.[firm.id];
                        const value = stock?.[column.key];
                        if (column.key === "opening" && isAdmin && !String(firm.firmName || "").includes("Unknown")) {
                          const key = `${row.id}|${firm.id}`;
                          const state = openingSaving[key];
                          return (
                            <td key={`${firm.id}-${column.key}`} className="border border-black p-1 text-right align-top min-w-[72px]">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={openingDrafts[key] ?? String(Number(value || 0))}
                                disabled={state === "saving"}
                                onChange={(e) => setOpeningDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                                onBlur={() => void saveOpening(row, String(firm.id))}
                                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                className={`box-border block w-full min-w-0 max-w-full rounded border px-1 py-1 text-right text-sm font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${state === "error" ? "border-red-600" : "border-black"} disabled:opacity-50`}
                                title="Opening stock (Admin). Press Enter or click outside to save."
                              />
                            </td>
                          );
                        }
                        return <td key={`${firm.id}-${column.key}`} className="border border-black px-2 py-3 text-right text-sm text-black align-top whitespace-nowrap">{value === null || value === undefined || value === "" ? "-" : column.key === "tallyTimestamp" ? String(value) : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>;
                      }))}
                      <td className="border border-black px-3 py-3 text-sm text-black align-top">
                        <div className="flex flex-col gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDownloadCard(row)}
                            disabled={downloadingId === row.id}
                            title="Download Card"
                            aria-label="Download Card"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border-2 border-black bg-white hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {downloadingId === row.id ? <Spinner size={14} /> : <Download size={14} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleUpdateConsumable(row)}
                            disabled={isSaving || !hasConsumableChanges}
                            className="rounded border border-black bg-black px-3 py-2 text-xs font-bold uppercase text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isSaving ? <Spinner size={12} /> : "Update"}
                          </button>
                          {rowState ? (
                            <span
                              className={`text-[11px] font-bold ${
                                rowState.status === "success"
                                  ? "text-green-700"
                                  : rowState.status === "error"
                                    ? "text-red-700"
                                    : "text-slate-500"
                              }`}
                            >
                              {rowState.message}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 text-xs font-bold">
        <span className="font-black" title="Total">{total.toLocaleString()}</span>
        <select
          value={pageSize}
          onChange={(e) => { setPage(1); setPageSize(Number(e.target.value)); }}
          disabled={loading}
          aria-label="Rows per page"
          className="rounded border border-black bg-white px-1 py-1 disabled:opacity-50"
        >
          {[50, 100, 250, 500].map((size) => <option key={size} value={size}>{size}</option>)}
        </select>
        <button type="button" onClick={() => setPage((prev) => Math.max(1, prev - 1))} disabled={loading || page <= 1} className="rounded border border-black bg-white px-3 py-1 disabled:opacity-50" aria-label="Previous page" title="Previous page">&#8249;</button>
        <span>{page} / {totalPages}</span>
        <button type="button" onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))} disabled={loading || page >= totalPages} className="rounded border border-black bg-white px-3 py-1 disabled:opacity-50" aria-label="Next page" title="Next page">&#8250;</button>
      </div>
    </div>
  );
}
