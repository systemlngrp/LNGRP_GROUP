import React, { useEffect, useMemo, useRef, useState } from "react";
import { Columns3, Filter, Search, X } from "lucide-react";

// NPD APP (owner, 9-Dec-2026): one list page shape for Companies, NPD Item, PHP Item and
// Plate Item, modelled on the AppSheet NPD app. Step 1 is view only; Add / Edit forms follow.

export type NpdAppColumn<T> = { key: string; label: string; value?: (row: T) => unknown; render?: (row: T) => React.ReactNode };
export type NpdAppFilter<T> = { key: string; label: string; value?: (row: T) => unknown };
export type NpdAppLinked<T> = { title: string; render: (row: T) => React.ReactNode };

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
}: {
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
}) {
  const [search, setSearch] = useState("");
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<T | null>(null);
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

  // Owner, 10-Dec-2026: no pages — one long list. Rows are drawn 200 at a time as you scroll (speed).
  const [limit, setLimit] = useState(200);
  const pagination = { setPage: (_page: number) => setLimit(200), paginatedItems: visible.slice(0, limit) };
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = moreRef.current;
    if (!node || limit >= visible.length) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setLimit((value) => value + 200); }, { rootMargin: "600px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [limit, visible.length]);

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
          <div key={row.id || index} role="button" tabIndex={0} onClick={() => setOpen(row)} onKeyDown={(event) => { if (event.key === "Enter") setOpen(row); }} className="w-full cursor-pointer rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm active:bg-slate-50">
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
      <div data-disable-table-pagination="" className="hidden overflow-x-auto rounded-lg border border-black bg-white md:block">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-slate-800 text-xs uppercase text-white">
            <tr>{shownColumns.map((column) => <th key={column.key} className="border border-slate-600 px-2 py-2 text-left whitespace-nowrap">{column.label}</th>)}{onEdit && <th data-frozen-right="" rowSpan={filtersShown ? 2 : 1} style={{ position: "sticky", right: 0, zIndex: 32 }} className="w-[1%] whitespace-nowrap border border-slate-600 px-2 py-2 text-center">Edit</th>}</tr>
            {filtersShown && <tr>{shownColumns.map((column) => (
              <th key={column.key} className="border border-slate-600 bg-slate-700 p-1">
                <input value={columnFilters[column.key] || ""} onChange={(event) => { setColumnFilters((prev) => ({ ...prev, [column.key]: event.target.value })); pagination.setPage(1); }} placeholder="Filter…" className="h-7 w-full min-w-[70px] rounded border border-slate-400 bg-white px-1.5 text-xs font-normal normal-case text-slate-900" />
              </th>
            ))}</tr>}
          </thead>
          <tbody>
            {pagination.paginatedItems.map((row, index) => (
              <tr key={row.id || index} onClick={() => setOpen(row)} className="group cursor-pointer odd:bg-white even:bg-slate-50 hover:bg-sky-50">
                {shownColumns.map((column) => <td key={column.key} className="border border-slate-300 px-2 py-1.5 align-top">{column.render ? column.render(row) : cell(row, column)}</td>)}
                {onEdit && (
                  <td className="sticky right-0 z-[1] w-[1%] whitespace-nowrap border border-slate-300 bg-white px-1.5 py-1.5 text-center align-top group-odd:bg-white group-even:bg-slate-50 group-hover:bg-sky-50">
                    <button type="button" onClick={(event) => { event.stopPropagation(); onEdit(row); }} className="rounded-lg border-2 border-orange-600 bg-white px-2.5 py-0.5 text-xs font-bold text-orange-700 hover:bg-orange-50">Edit</button>
                  </td>
                )}
              </tr>
            ))}
            {!pagination.paginatedItems.length && <tr><td colSpan={Math.max(shownColumns.length + (onEdit ? 1 : 0), 1)} className="p-6 text-center text-sm text-slate-500">{loading ? "Loading…" : "No records."}</td></tr>}
          </tbody>
        </table>
      </div>

      <div ref={moreRef} className="py-2 text-center text-xs font-semibold text-black">{limit < visible.length ? `Showing ${limit} of ${visible.length} – scroll for more…` : visible.length ? `All ${visible.length} rows shown` : ""}</div>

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
