import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Select } from "../components/Select";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { exportsAllowed } from "../lib/exportPolicy";
import { formatDate } from "../lib/serial";
import { parseTallySalesRegister, registerCodeFromFileName, TALLY_SALES_REGISTER_CODES } from "../lib/tallySalesRegister";

// Last Billing (owner, 9-Dec-2026): the last rate, invoice no. and date each party was
// billed for each item, per firm. History comes from the Tally Itemized Sales Registers
// (9001 Unit-I, 9002 Unit-II, 9003 LNKI, 9004 LNPI) that an Admin imports here; the app's
// own invoices are added on top automatically. The newest bill wins.

type LastBill = { firmId: string; firm: string; party: string; item: string; erp: string; rate: number; unit: string; qty: number | null; invoiceNo: string; date: string; source: "Tally" | "App" };
type RegisterInfo = { code: string; firmName: string; rows: number; fromDate: string; toDate: string; importedAt: string; importedBy: string };

const authHeaders = (): Record<string, string> => {
  const token = window.localStorage.getItem("authToken") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
};
const shortFirm = (name: string) => {
  const upper = String(name || "").toUpperCase();
  if (upper.includes("UNIT-II") || upper.includes("UNIT II")) return "LNCB-2";
  if (upper.includes("UNIT-I") || upper.includes("UNIT I")) return "LNCB-1";
  if (upper.includes("KRAFT")) return "LNKI";
  if (upper.includes("PACKAGING")) return "LNPI";
  return name || "-";
};
const money = (value: number) => (Number.isFinite(value) ? value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : "-");
const qtyText = (value: number | null) => (value == null || !Number.isFinite(value) ? "-" : value.toLocaleString("en-IN", { maximumFractionDigits: 3 }));
const label = "mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600";
const th = "px-2 py-2 !text-left text-[11px] font-bold text-black uppercase border border-black whitespace-nowrap align-middle";
const td = "px-2 py-1.5 !text-left text-xs text-black border border-black align-middle";

export function LastBilling() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [rows, setRows] = useState<LastBill[]>([]);
  const [registers, setRegisters] = useState<RegisterInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [showImport, setShowImport] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/last-billing", { headers: authHeaders() });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || response.statusText);
      setRows(Array.isArray(body.rows) ? body.rows : []);
      setRegisters(Array.isArray(body.registers) ? body.registers : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Last Billing.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const words = searchWords(search);
  // A lookup, not a long list (owner, 9-Dec-2026): rows show only once a filter is chosen or a search typed.
  const hasFilters = Boolean(search.trim() || firmFilter || partyFilter || itemFilter || erpFilter || sourceFilter || fromDate || toDate);
  const filtered = useMemo(
    () => (!hasFilters ? [] : rows.filter((row) =>
      (!firmFilter || shortFirm(row.firm) === firmFilter) &&
      (!partyFilter || row.party === partyFilter) &&
      (!itemFilter || row.item === itemFilter) &&
      (!erpFilter || row.erp === erpFilter) &&
      (!sourceFilter || row.source === sourceFilter) &&
      (!fromDate || row.date >= fromDate) &&
      (!toDate || row.date <= toDate) &&
      matchesTableSearch([shortFirm(row.firm), row.party, row.item, row.erp, row.invoiceNo, formatDate(row.date), row.rate], words))),
    [rows, hasFilters, firmFilter, partyFilter, itemFilter, erpFilter, sourceFilter, fromDate, toDate, words.join(" ")]
  );
  const answer = partyFilter && itemFilter && filtered.length ? [...filtered].sort((a, b) => (a.date < b.date ? 1 : -1))[0] : null;
  const { sorted, sort, toggle } = useTableSort(filtered, (row, key) => {
    switch (key) {
      case "firm": return shortFirm(row.firm);
      case "rate": return row.rate;
      case "qty": return row.qty ?? 0;
      case "date": return row.date;
      default: return (row as any)[key] ?? "";
    }
  }, [], { key: "date", direction: "desc" });
  const pagination = useClientPagination(sorted, 50);

  const options = (values: string[]) => [{ value: "", label: "All" }, ...[...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }))];
  const firmOptions = useMemo(() => options(rows.map((row) => shortFirm(row.firm))), [rows]);
  const partyOptions = useMemo(() => options(rows.filter((row) => !firmFilter || shortFirm(row.firm) === firmFilter).map((row) => row.party)), [rows, firmFilter]);
  const itemOptions = useMemo(() => options(rows.filter((row) => (!firmFilter || shortFirm(row.firm) === firmFilter) && (!partyFilter || row.party === partyFilter)).map((row) => row.item)), [rows, firmFilter, partyFilter]);
  const erpOptions = useMemo(() => options(rows.filter((row) => (!firmFilter || shortFirm(row.firm) === firmFilter) && (!partyFilter || row.party === partyFilter)).map((row) => row.erp)), [rows, firmFilter, partyFilter]);
  const sourceOptions = [{ value: "", label: "All" }, { value: "Tally", label: "Tally" }, { value: "App", label: "App" }];
  const clearFilters = () => { setSearch(""); setFirmFilter(""); setPartyFilter(""); setItemFilter(""); setErpFilter(""); setSourceFilter(""); setFromDate(""); setToDate(""); };

  const exportExcel = () => {
    const data = sorted.map((row) => ({
      Firm: shortFirm(row.firm), Party: row.party, Item: row.item, ERP: row.erp, "Last Rate": row.rate, Unit: row.unit,
      "Last Qty": row.qty ?? "", "Last Invoice No.": row.invoiceNo, "Last Invoice Date": formatDate(row.date), Source: row.source,
    }));
    const sheet = XLSX.utils.json_to_sheet(data);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Last Billing");
    XLSX.writeFile(book, `Last Billing ${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Last Billing</h2>
        {isAdmin ? (
          <button type="button" onClick={() => setShowImport((value) => !value)} className="inline-flex items-center gap-1 whitespace-nowrap rounded border-2 border-black bg-white px-3 py-2 text-xs font-bold text-black hover:bg-slate-100">
            {showImport ? "Close Import" : "Import Tally Register"}
          </button>
        ) : null}
      </div>

      {isAdmin && showImport ? <ImportPanel registers={registers} onImported={load} /> : null}

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input type="text" placeholder="Search party, item, ERP, invoice no." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600" />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
          <div className="min-w-0"><span className={label}>Firm</span><Select compact value={firmFilter} onChange={(value) => { setFirmFilter(value); setPartyFilter(""); setItemFilter(""); setErpFilter(""); }} options={firmOptions} placeholder="All" /></div>
          <div className="col-span-2 min-w-0"><span className={label}>Party</span><Select compact value={partyFilter} onChange={(value) => { setPartyFilter(value); setItemFilter(""); setErpFilter(""); }} options={partyOptions} placeholder="All" /></div>
          <div className="col-span-2 min-w-0"><span className={label}>Item</span><Select compact value={itemFilter} onChange={setItemFilter} options={itemOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={label}>ERP</span><Select compact value={erpFilter} onChange={setErpFilter} options={erpOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={label}>Source</span><Select compact value={sourceFilter} onChange={setSourceFilter} options={sourceOptions} placeholder="All" /></div>
          <div className="min-w-0"><span className={label}>From Date</span><input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></div>
          <div className="min-w-0"><span className={label}>To Date</span><input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black bg-white px-2 text-xs font-semibold" /></div>
          <div data-mf-actions="true" className="col-span-2 flex min-w-0 items-end justify-end gap-2 md:col-span-3 xl:col-span-7">
            {hasFilters ? <button type="button" onClick={clearFilters} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button> : null}
            {exportsAllowed() ? <button type="button" onClick={exportExcel} disabled={!sorted.length} className="h-[34px] rounded border-2 border-black bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">Excel</button> : null}
          </div>
        </div>
      </div>

      {error ? <div className="rounded border-2 border-red-700 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div> : null}

      {answer ? (
        <div className="grid grid-cols-2 gap-3 rounded border-2 border-black bg-[#e8f5e9] p-3 md:grid-cols-4">
          <div><span className={label}>Last Rate</span><div className="text-2xl font-black text-black">₹{money(answer.rate)}<span className="ml-1 text-xs font-bold">/ {answer.unit || "unit"}</span></div></div>
          <div><span className={label}>Last Invoice No.</span><div className="text-base font-bold text-black">{answer.invoiceNo || "-"}</div></div>
          <div><span className={label}>Last Invoice Date</span><div className="text-base font-bold text-black">{formatDate(answer.date)}</div></div>
          <div><span className={label}>Qty on that bill</span><div className="text-base font-bold text-black">{qtyText(answer.qty)}</div></div>
        </div>
      ) : null}

      {!hasFilters ? (
        <div className="rounded border border-dashed border-black bg-white p-6 text-center text-sm font-bold text-black">
          {loading ? "Loading…" : "Choose a Party, Item or ERP, or type in Search, to see the last billing."}
        </div>
      ) : (
      <div className="overflow-x-auto border border-black bg-white">
        <table className="w-full border-collapse">
          <thead className="bg-slate-100">
            <tr>
              <th className={th}><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="Party" sortKey="party" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="Item" sortKey="item" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="Last Rate" sortKey="rate" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}>Unit</th>
              <th className={th}><SortHeader label="Last Qty" sortKey="qty" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="Last Invoice No." sortKey="invoiceNo" sort={sort} onToggle={toggle} align="left" /></th>
              <th className={th}><SortHeader label="Last Invoice Date" sortKey="date" sort={sort} onToggle={toggle} align="left" /></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} className={`${td} py-6 text-center font-bold`}>Loading…</td></tr>
            ) : pagination.paginatedItems.length === 0 ? (
              <tr><td colSpan={9} className={`${td} py-6 text-center font-bold`}>No bills match these filters.</td></tr>
            ) : (
              pagination.paginatedItems.map((row) => (
                <tr key={`${row.firmId}|${row.party}|${row.item}`} className="hover:bg-slate-50">
                  <td className={`${td} whitespace-nowrap font-semibold`}>{shortFirm(row.firm)}</td>
                  <td className={`${td} min-w-[160px]`}>{row.party}</td>
                  <td className={`${td} min-w-[200px]`}>{row.item}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.erp || "-"}</td>
                  <td className={`${td} whitespace-nowrap !text-right font-bold`}>₹{money(row.rate)}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.unit || "-"}</td>
                  <td className={`${td} whitespace-nowrap !text-right`}>{qtyText(row.qty)}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.invoiceNo || "-"}</td>
                  <td className={`${td} whitespace-nowrap`}>{formatDate(row.date)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      )}
      {hasFilters ?       <ClientPagination page={pagination.page} pageSize={pagination.pageSize} totalItems={pagination.totalItems} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} pageSizeOptions={[50, 100, 250, 500]} /> : null}
    </div>
  );
}

function ImportPanel({ registers, onImported }: { registers: RegisterInfo[]; onImported: () => void | Promise<void> }) {
  const [registerCode, setRegisterCode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const upload = async () => {
    if (!registerCode) return setMessage("Choose which register this file is (9001, 9002, 9003 or 9004).");
    if (!file) return setMessage("Choose the register file (Excel or CSV).");
    setBusy(true);
    setMessage("");
    try {
      const isText = /\.(csv|txt)$/i.test(file.name) || !/\.(xlsx|xls)$/i.test(file.name);
      const book = isText ? XLSX.read(await file.text(), { type: "string", raw: true }) : XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheetName = book.SheetNames.find((name) => name.trim().toLowerCase() === "itemized register") || book.SheetNames[0];
      const grid = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheetName], { header: 1, raw: false, defval: "" });
      const salesRows = parseTallySalesRegister(grid);
      if (!salesRows.length) throw new Error('No sales lines found. Use the "Itemized Register" tab of the Tally sales register.');
      const response = await fetch("/api/last-billing/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ registerCode, rows: salesRows }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || response.statusText);
      setMessage(`Imported ${body.imported} sales lines into ${registerCode}. The earlier ${registerCode} data was replaced.`);
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      await onImported();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded border-2 border-black bg-[#fffde7] p-3">
      <p className="text-xs font-semibold text-black">Download a Tally sales register (its "Itemized Register" tab) as Excel or CSV and upload it. Each upload replaces that register's earlier data. Credit notes are skipped.</p>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse bg-white">
          <thead className="bg-slate-100"><tr><th className={th}>Register</th><th className={th}>Firm</th><th className={th}>Lines</th><th className={th}>Bills From</th><th className={th}>Bills To</th><th className={th}>Imported</th></tr></thead>
          <tbody>
            {registers.map((register) => (
              <tr key={register.code}>
                <td className={`${td} font-bold`}>{register.code}</td>
                <td className={td}>{register.firmName}</td>
                <td className={`${td} text-right`}>{register.rows || "-"}</td>
                <td className={td}>{register.fromDate ? formatDate(register.fromDate) : "-"}</td>
                <td className={td}>{register.toDate ? formatDate(register.toDate) : "-"}</td>
                <td className={td}>{register.importedAt ? `${new Date(register.importedAt).toLocaleString("en-IN")}${register.importedBy ? ` by ${register.importedBy}` : ""}` : "Not imported"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[180px_minmax(0,1fr)_auto] md:items-end">
        <div><span className={label}>Register</span><Select compact value={registerCode} onChange={setRegisterCode} options={TALLY_SALES_REGISTER_CODES.map((code) => ({ value: code, label: `${code} – ${registers.find((register) => register.code === code)?.firmName || ""}` }))} placeholder="Choose" /></div>
        <label className="min-w-0"><span className={label}>File</span>
          <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv,.txt" onChange={(e) => { const chosen = e.target.files?.[0] || null; setFile(chosen); const guess = registerCodeFromFileName(chosen?.name || ""); if (guess) setRegisterCode(guess); }} className="block h-[34px] w-full rounded border-2 border-black bg-white px-2 py-1 text-xs" />
        </label>
        <button type="button" onClick={() => void upload()} disabled={busy} className="h-[34px] rounded border-2 border-black bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Importing…" : "Import"}</button>
      </div>
      {message ? <div className="text-sm font-bold text-black">{message}</div> : null}
    </div>
  );
}
