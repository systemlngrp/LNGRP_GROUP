import React, { useEffect, useMemo, useRef, useState } from "react";
import { Columns3, Filter, Search, X } from "lucide-react";

// NPD APP (owner, 9-Dec-2026): one list page shape for Companies, NPD Item, PHP Item and
// Plate Item, modelled on the AppSheet NPD app. Step 1 is view only; Add / Edit forms follow.

export type NpdAppColumn<T> = { key: string; label: string; value?: (row: T) => unknown; render?: (row: T) => React.ReactNode; sortValue?: (row: T) => string | number };
export type NpdAppFilter<T> = { key: string; label: string; value?: (row: T) => unknown };
export type NpdAppLinked<T> = { title: string; render: (row: T) => React.ReactNode };

// Owner, 26-Dec-2026: big pages (1000+ rows × many columns) froze the page; max 500, default 50.
const PAGE_SIZES = [50, 100, 200, 500];

const text = (value: unknown) => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return "";
  return String(value).trim();
};

export function NpdAppList<T extends { id?: string }>({
  title,
  subtitle,
  rows,
  loading,
  columns,
  detailColumns,
  filters = [],
  searchPlaceholder,
  titleOf,
  linked = [],
  onAdd,
  onEdit,
  onRowClick,
  onRowDoubleClick,
  initialSort,
}: {
  /** Owner, 31-Dec-2026: sort the list opens with (e.g. Time, newest first). */
  initialSort?: { key: string; dir: 1 | -1 };
  title: string;
  subtitle?: string;
  rows: T[];
  loading?: boolean;
  columns: NpdAppColumn<T>[];
  detailColumns: NpdAppColumn<T>[];
  filters?: NpdAppFilter<T>[];
  searchPlaceholder?: string;
  titleOf: (row: T) => string;
  linked?: NpdAppLinked<T>[];
  onAdd?: () => void;
  onEdit?: (row: T) => void;
  /** When set, clicking a row calls this instead of opening the details panel (owner, 12-Dec-2026). */
  onRowClick?: (row: T) => void;
  /** Double-click on a row (owner, 12-Dec-2026: Parameters page opens the edit form). */
  onRowDoubleClick?: (row: T) => void;
}) {
  const [search, setSearch] = useState("");
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<T | null>(null);
  // With a double-click action, a single click waits briefly so a double-click does not open the details too.
  const clickTimer = React.useRef<number | null>(null);
  const clickRow = (row: T) => {
    if (onRowClick) { onRowClick(row); return; }
    if (!onRowDoubleClick) { setOpen(row); return; }
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => { clickTimer.current = null; setOpen(row); }, 280);
  };
  const doubleClickRow = (row: T) => {
    if (clickTimer.current) { window.clearTimeout(clickTimer.current); clickTimer.current = null; }
    onRowDoubleClick?.(row);
  };
  // Owner, 9-Dec-2026: hide columns (remembered per table in this browser) and a filter box per column.
  const storageKey = `npd-app-hidden-columns:${title}`;
  const [hidden, setHidden] = useState<string[]>(() => {
    try { const saved = JSON.parse(window.localStorage.getItem(storageKey) || "[]"); return Array.isArray(saved) ? saved : []; } catch { return []; }
  });
  useEffect(() => { try { window.localStorage.setItem(storageKey, JSON.stringify(hidden)); } catch { /* storage unavailable */ } }, [hidden, storageKey]);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Owner, 9-Dec-2026: Filters button shows / hides the filter boxes (hidden at first, remembered per table).
  const filtersKey = `npd-app-filters-shown:${title}`;
  const [filtersShown, setFiltersShown] = useState<boolean>(() => { try { return window.localStorage.getItem(filtersKey) === "1"; } catch { return false; } });
  useEffect(() => { try { window.localStorage.setItem(filtersKey, filtersShown ? "1" : "0"); } catch { /* storage unavailable */ } }, [filtersShown, filtersKey]);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const shownColumns = useMemo(() => columns.filter((column) => !hidden.includes(column.key)), [columns, hidden]);
  const activeColumnFilters = shownColumns.filter((column) => (columnFilters[column.key] || "").trim());

  const cell = (row: T, column: NpdAppColumn<T>) => text(column.value ? column.value(row) : (row as any)[column.key]);
  const filterValue = (row: T, filter: NpdAppFilter<T>) => text(filter.value ? filter.value(row) : (row as any)[filter.key]);

  const filterOptions = useMemo(() => filters.map((filter) => ({
    ...filter,
    options: [...new Set(rows.map((row) => filterValue(row, filter)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  })), [filters, rows]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filters.some((filter) => filterValues[filter.key] && filterValue(row, filter) !== filterValues[filter.key])) return false;
      if (activeColumnFilters.some((column) => !cell(row, column).toLowerCase().includes(columnFilters[column.key].trim().toLowerCase()))) return false;
      if (!term) return true;
      return columns.some((column) => cell(row, column).toLowerCase().includes(term));
    });
  }, [columns, filterValues, filters, rows, search, columnFilters, hidden]);

  // Owner, 29-Dec-2026: click a column header to sort (again to reverse, a third time to clear).
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(initialSort || null);
  const toggleSort = (key: string) => setSort((cur) => (!cur || cur.key !== key ? { key, dir: 1 } : cur.dir === 1 ? { key, dir: -1 } : null));
  const sortedVisible = useMemo(() => {
    if (!sort) return visible;
    const column = columns.find((c) => c.key === sort.key);
    if (!column) return visible;
    const val = (row: T) => (column.sortValue ? column.sortValue(row) : cell(row, column));
    return [...visible].sort((a, b) => {
      const x = val(a), y = val(b);
      const nx = typeof x === "number" ? x : Number(String(x).replace(/,/g, "")), ny = typeof y === "number" ? y : Number(String(y).replace(/,/g, ""));
      const bothNum = String(x).trim() !== "" && String(y).trim() !== "" && Number.isFinite(nx) && Number.isFinite(ny);
      if (String(x).trim() === "" && String(y).trim() !== "") return 1;
      if (String(y).trim() === "" && String(x).trim() !== "") return -1;
      return (bothNum ? nx - ny : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" })) * sort.dir;
    });
  }, [visible, sort, columns]);

  // Owner, 10-Dec-2026: pages of 100 / 500 / 1000 / 2000 / 3000 rows (default 100, remembered per table).
  const sizeKey = `npd-app-page-size:${title}`;
  const [pageSize, setPageSize] = useState<number>(() => { try { const saved = Number(window.localStorage.getItem(sizeKey)); return PAGE_SIZES.includes(saved) ? saved : 50; } catch { return 50; } });
  useEffect(() => { try { window.localStorage.setItem(sizeKey, String(pageSize)); } catch { /* storage unavailable */ } }, [pageSize, sizeKey]);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(sortedVisible.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagination = { setPage, paginatedItems: sortedVisible.slice((safePage - 1) * pageSize, safePage * pageSize) };
  const pager = (compact = false) => (
    <div className={`flex flex-wrap items-center gap-2 text-sm font-semibold text-black ${compact ? "" : "justify-end rounded-lg border border-slate-300 bg-white px-3 py-2"}`}>
      <span>{visible.length} rows</span>
      <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="h-9 rounded-lg border border-slate-400 bg-white px-2 text-sm font-semibold" aria-label="Rows per page">
        {PAGE_SIZES.map((size) => <option key={size} value={size}>{size} / page</option>)}
      </select>
      <button type="button" disabled={safePage <= 1} onClick={() => { setPage(safePage - 1); window.scrollTo({ top: 0 }); }} className="h-9 rounded-lg border border-slate-400 bg-white px-3 disabled:opacity-40" aria-label="Previous page">‹</button>
      <span>Page {safePage} / {totalPages}</span>
      <button type="button" disabled={safePage >= totalPages} onClick={() => { setPage(safePage + 1); window.scrollTo({ top: 0 }); }} className="h-9 rounded-lg border border-slate-400 bg-white px-3 disabled:opacity-40" aria-label="Next page">›</button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-black uppercase tracking-tight text-black">{title}</h2>
          {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
        </div>
        {onAdd && <button type="button" onClick={onAdd} className="shrink-0 rounded-lg bg-orange-600 px-4 py-2 text-sm font-bold text-white shadow">+ Add</button>}
      </div>

      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        <div className="relative md:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(event) => { setSearch(event.target.value); pagination.setPage(1); }} placeholder={searchPlaceholder || "Search..."} className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm" />
        </div>
        {filterOptions.map((filter) => (
          <select key={filter.key} value={filterValues[filter.key] || ""} onChange={(event) => { setFilterValues((prev) => ({ ...prev, [filter.key]: event.target.value })); pagination.setPage(1); }} className="h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm md:max-w-[220px]">
            <option value="">{filter.label}: All</option>
            {filter.options.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        ))}
        <div className="relative">
          <button type="button" onClick={() => setPickerOpen((value) => !value)} className="flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700">
            <Columns3 className="h-4 w-4" /> Columns{hidden.length ? ` (${hidden.length} hidden)` : ""}
          </button>
          {pickerOpen && (
            <>
              <div className="fixed inset-0 z-[60]" onClick={() => setPickerOpen(false)} />
              <div className="absolute left-0 z-[61] mt-1 max-h-96 w-72 overflow-y-auto rounded-lg border border-slate-300 bg-white p-2 shadow-xl">
                <div className="mb-1 flex items-center justify-between border-b pb-1">
                  <span className="text-xs font-bold uppercase text-slate-500">Show columns</span>
                  <button type="button" onClick={() => setHidden([])} className="text-xs font-bold text-orange-700">Show all</button>
                </div>
                {columns.map((column) => (
                  <label key={column.key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50">
                    <input type="checkbox" checked={!hidden.includes(column.key)} onChange={(event) => setHidden((prev) => event.target.checked ? prev.filter((key) => key !== column.key) : [...prev, column.key])} />
                    {column.label}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
        <button type="button" onClick={() => setFiltersShown((value) => !value)} className={`hidden h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold md:flex ${filtersShown ? "border-orange-600 bg-orange-50 text-orange-800" : "border-slate-300 bg-white text-slate-700"}`}>
          <Filter className="h-4 w-4" /> {filtersShown ? "Hide Filters" : "Filters"}{activeColumnFilters.length ? ` (${activeColumnFilters.length})` : ""}
        </button>
        {activeColumnFilters.length > 0 && <button type="button" onClick={() => { setColumnFilters({}); pagination.setPage(1); }} className="h-10 rounded-lg border border-red-300 bg-red-50 px-3 text-sm font-semibold text-red-700">Clear filters ({activeColumnFilters.length})</button>}
        <span className="text-xs font-semibold text-slate-600">{loading ? "Loading…" : `${visible.length} of ${rows.length}`}</span>
      </div>

      {/* Phone: cards */}
      <div className="space-y-2 md:hidden">
        {pagination.paginatedItems.map((row, index) => (
          <div key={row.id || index} role="button" tabIndex={0} onClick={() => clickRow(row)} onDoubleClick={onRowDoubleClick ? () => doubleClickRow(row) : undefined} onKeyDown={(event) => { if (event.key === "Enter") (onRowClick ? onRowClick(row) : setOpen(row)); }} className="w-full cursor-pointer rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm active:bg-slate-50">
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-black text-slate-900">{titleOf(row) || "-"}</div>
              {onEdit && <button type="button" onClick={(event) => { event.stopPropagation(); onEdit(row); }} className="shrink-0 rounded-lg border-2 border-orange-600 bg-white px-3 py-1 text-xs font-bold text-orange-700">Edit</button>}
            </div>
            <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
              {shownColumns.slice(0, 6).map((column) => (
                <React.Fragment key={column.key}>
                  <span className="text-slate-500">{column.label}</span>
                  <span className="truncate text-right font-semibold text-slate-800">{column.render ? column.render(row) : cell(row, column) || "-"}</span>
                </React.Fragment>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Wider screens: table */}
      {/* Owner, 31-Dec-2026: scroll the table sideways with the keyboard (← → Home End, after a click or hover)
          and the mouse (Shift + wheel anywhere, plain wheel over the header row). */}
      <div data-disable-table-pagination="" tabIndex={0}
        onMouseEnter={(event) => { const active = document.activeElement as HTMLElement | null; if (!active || active === document.body) event.currentTarget.focus({ preventScroll: true }); }}
        onKeyDown={(event) => {
          const box = event.currentTarget;
          if ((event.target as HTMLElement).closest("input, textarea, select")) return;
          const step = event.key === "ArrowRight" ? 160 : event.key === "ArrowLeft" ? -160 : 0;
          if (step) { box.scrollBy({ left: step, behavior: "smooth" }); event.preventDefault(); }
          else if (event.key === "Home") { box.scrollTo({ left: 0, behavior: "smooth" }); event.preventDefault(); }
          else if (event.key === "End") { box.scrollTo({ left: box.scrollWidth, behavior: "smooth" }); event.preventDefault(); }
        }}
        onWheel={(event) => {
          const box = event.currentTarget;
          if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
          if (!(event.target as HTMLElement).closest("thead")) return;
          if (box.scrollWidth <= box.clientWidth) return;
          box.scrollLeft += event.deltaY;
          event.preventDefault();
        }}
        className="hidden overflow-x-auto rounded-lg border border-black bg-white outline-none focus-visible:ring-2 focus-visible:ring-orange-500 md:block">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-slate-800 text-xs uppercase text-white">
            <tr>{shownColumns.map((column) => <th key={column.key} title={`${column.label} — click to sort`} style={{ height: 40 }} onClick={() => { toggleSort(column.key); setPage(1); }} className="cursor-pointer select-none border border-slate-600 px-2 py-1 text-left align-middle text-[10px] leading-tight hover:bg-slate-700"><span className="flex min-w-[70px] max-w-[170px] items-center gap-1"><span className="line-clamp-2">{column.label}</span><span className="shrink-0 text-[11px]">{sort?.key === column.key ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span></span></th>)}{onEdit && <th rowSpan={filtersShown ? 2 : 1} className="w-[1%] whitespace-nowrap border border-slate-600 px-2 py-2 text-center">Edit</th>}</tr>
            {filtersShown && <tr>{shownColumns.map((column) => (
              <th key={column.key} className="border border-slate-600 bg-slate-700 p-1">
                <input value={columnFilters[column.key] || ""} onChange={(event) => { setColumnFilters((prev) => ({ ...prev, [column.key]: event.target.value })); pagination.setPage(1); }} placeholder="Filter…" className="h-7 w-full min-w-[70px] rounded border border-slate-400 bg-white px-1.5 text-xs font-normal normal-case text-slate-900" />
              </th>
            ))}</tr>}
          </thead>
          <tbody>
            {pagination.paginatedItems.map((row, index) => (
              <tr key={row.id || index} onClick={() => clickRow(row)} onDoubleClick={onRowDoubleClick ? () => doubleClickRow(row) : undefined} className="group cursor-pointer odd:bg-white even:bg-slate-50 hover:bg-sky-50">
                {shownColumns.map((column) => <td key={column.key} className="border border-slate-300 px-2 py-1.5 align-top">{column.render ? column.render(row) : cell(row, column)}</td>)}
                {onEdit && (
                  <td className="w-[1%] whitespace-nowrap border border-slate-300 px-1.5 py-1.5 text-center align-top">
                    <button type="button" onClick={(event) => { event.stopPropagation(); onEdit(row); }} className="rounded-lg border-2 border-orange-600 bg-white px-2.5 py-0.5 text-xs font-bold text-orange-700 hover:bg-orange-50">Edit</button>
                  </td>
                )}
              </tr>
            ))}
            {!pagination.paginatedItems.length && <tr><td colSpan={Math.max(shownColumns.length + (onEdit ? 1 : 0), 1)} className="p-6 text-center text-sm text-slate-500">{loading ? "Loading…" : "No records."}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="mt-2">{pager()}</div>

      {open && (
        <div className="fixed inset-0 z-[120] flex justify-end bg-black/40" onClick={() => setOpen(null)}>
          <div className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-white p-4">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase text-slate-500">{title}</div>
                <h3 className="text-lg font-black text-slate-900 break-words">{titleOf(open) || "-"}</h3>
              </div>
              <div className="flex items-center gap-2">
                {onEdit && <button type="button" onClick={() => { const row = open; setOpen(null); onEdit(row); }} className="rounded-lg border border-orange-500 px-3 py-1.5 text-sm font-bold text-orange-700">Edit</button>}
                <button type="button" onClick={() => setOpen(null)} className="rounded-full p-1 hover:bg-slate-100" aria-label="Close"><X className="h-6 w-6" /></button>
              </div>
            </div>
            <div className="space-y-5 p-4">
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]">
                {detailColumns.map((column) => (
                  <React.Fragment key={column.key}>
                    <dt className="pt-1 text-xs font-bold uppercase text-slate-500">{column.label}</dt>
                    <dd className="border-b border-slate-100 pb-1 font-semibold text-slate-900 break-words">{cell(open, column) || <span className="text-slate-300">—</span>}</dd>
                  </React.Fragment>
                ))}
              </dl>
              {linked.map((section) => (
                <div key={section.title}>
                  <h4 className="mb-2 text-sm font-black uppercase text-slate-700">{section.title}</h4>
                  {section.render(open)}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Small list of linked records inside a detail panel. */
export function NpdAppLinkedList({ rows, empty, label }: { rows: any[]; empty: string; label: (row: any) => React.ReactNode }) {
  if (!rows.length) return <div className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">{empty}</div>;
  return (
    <ul className="divide-y rounded-lg border border-slate-200">
      {rows.map((row, index) => <li key={row.id || index} className="px-3 py-2 text-sm">{label(row)}</li>)}
    </ul>
  );
}
