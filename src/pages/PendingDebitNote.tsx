import { useMemo, useState } from "react";
import { useData } from "../hooks/useData";
import { Company, Firm, Material, MaterialIn, Supplier } from "../types";
import { formatDate } from "../lib/serial";
import { MaterialReceiptFilters } from "../components/MaterialReceiptFilters";
import { CheckCircle } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../auth/AuthContext";
import { useConfirm } from "../components/ConfirmDialog";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";

export function PendingDebitNote() {
  const confirm = useConfirm();
  const { user } = useAuth();
  // Only receipts this screen can list (all columns, so posting is unchanged);
  // the screen still applies its own filter below.
  const [materialIn, setMaterialIn, isLoading] = useData<MaterialIn>("material-in", [], {
    firmScope: "all", // all firms, like Pending MRR Tally Posting (owner, 21-Dec-2026)
    endpointOverride: "/api/material-in?notBlank=debitNote&blank=debitTallySync",
    storageKey: "material-in-pending-debit-note",
  });
  // Owner, 17-Dec-2026: MRR wastage Debit Notes (wastage kg × highest invoice rate).
  const [wastageMrrs, setWastageMrrs] = useData<MaterialIn>("material-in", [], {
    firmScope: "all", // all firms, like Pending MRR Tally Posting (owner, 21-Dec-2026)
    endpointOverride: "/api/material-in?notBlank=wastageDebitNote&blank=wastageDebitTallySync",
    storageKey: "material-in-pending-wastage-debit-note",
  });
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", [], { cacheToLocalStorage: false });
  const [materials] = useData<Material>("materials", []);
  const npdItems = useNpdItemNames(); // names only: no stock calculation needed
  
  const [firmFilter, setFirmFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [mrrFilter, setMrrFilter] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [processingId, setProcessingId] = useState<string | null>(null);
  const currentUserEmail = String(user?.email || "").trim().toLowerCase();
  const canPostDebitNote = currentUserEmail === "pankaj@bizskilledu.com";
  const columnCount = canPostDebitNote ? 8 : 7;

  function getSupplierName(id: string) {
    return suppliers.find(s => s.id === id)?.name || companies.find(c => c.id === id)?.name || id;
  }
  function getFirmName(mrr: MaterialIn) {
    return getFirmDisplayName(firms.find((firm) => firm.id === mrr.firmId || firm.id === mrr.destinationFirmId) || (mrr.firmName ? { firmName: mrr.firmName } : null));
  }
  function getItemNames(mrr: MaterialIn) {
    return mrr.lines.map((line) => materials.find((item) => item.id === line.itemId)?.name || npdItems.find((item) => item.id === line.itemId)?.name || "Unknown").join(" ");
  }

  type DnRow = { key: string; m: MaterialIn; kind: "Shortage" | "Wastage"; dnNo: string; date: string; amount: number; remark: string };
  const debitNoteList = useMemo(() => {
    const words = searchWords(searchTerm);
    const rows: DnRow[] = [
      ...materialIn.filter((m) => m.debitNote && !m.debitTallySync).map((m) => ({ key: `s-${m.id}`, m, kind: "Shortage" as const, dnNo: String(m.debitNote || ""), date: String(m.debitNoteDate || ""), amount: Number(m.debitNoteAmount || 0), remark: String(m.debitRemarkTally || "") })),
      ...wastageMrrs.filter((m: any) => m.wastageDebitNote && !m.wastageDebitTallySync && Number(m.wastageKg || 0) > 0).map((m: any) => ({ key: `w-${m.id}`, m, kind: "Wastage" as const, dnNo: `DN-W-${String(m.transactionNo || "").split("/").pop()}`, date: String(m.date || ""), amount: Number(m.wastageValue || 0), remark: `Wastage ${Number(m.wastageKg).toLocaleString("en-IN")} kg × ₹${Number(m.wastageRate || 0).toLocaleString("en-IN")}` })),
    ];
    return rows
      .filter(({ m, dnNo }) => {
        const supplierName = getSupplierName(m.supplierId);
        const searchStr = `${m.transactionNo} ${dnNo} ${supplierName} ${m.invoiceNo}`.toLowerCase();
        return (!firmFilter || getFirmName(m) === firmFilter) && (!itemFilter || getItemNames(m).toLowerCase().includes(itemFilter.trim().toLowerCase())) && (!supplierFilter || supplierName === supplierFilter) && (!mrrFilter || searchStr.includes(mrrFilter.trim().toLowerCase()));
      })
      .filter((r) => !words.length || matchesTableSearch([r.m.transactionNo, r.dnNo, r.kind, r.m.invoiceNo ? `INV: ${r.m.invoiceNo}` : "INV:", r.m.invoiceNo, getFirmName(r.m), getSupplierName(r.m.supplierId), r.date || "-", r.amount.toFixed(2), r.remark || "-"], words))
      .sort((a, b) => new Date(b.m.updateTimestamp || b.m.timestamp).getTime() - new Date(a.m.updateTimestamp || a.m.timestamp).getTime());
  }, [firmFilter, itemFilter, materialIn, wastageMrrs, mrrFilter, searchTerm, supplierFilter, suppliers, companies]);

  const { sorted: sortedDebitNotes, sort, toggle: toggleSort } = useTableSort(debitNoteList, (r: DnRow, key) => {
    switch (key) {
      case "mrr": return r.m.transactionNo;
      case "type": return r.kind;
      case "firm": return getFirmName(r.m);
      case "party": return getSupplierName(r.m.supplierId);
      case "date": return r.date;
      case "amount": return r.amount;
      case "remark": return r.remark;
      default: return "";
    }
  }, [firms, suppliers, companies]);

  const handleMarkPosted = async (mrrId: string, kind: "Shortage" | "Wastage" = "Shortage") => {
    if (kind === "Wastage") {
      if (!await confirm("Mark this Wastage Debit Note as Posted/Cleared?")) return;
      setProcessingId(`w-${mrrId}`);
      try {
        const timestamp = new Date().toISOString();
        await setWastageMrrs((prev) => prev.map((m) => (m.id === mrrId ? ({ ...m, wastageDebitTallySync: timestamp, updatedBy: "System User", updateTimestamp: timestamp } as any) : m)));
      } catch { alert("Failed to update status."); } finally { setProcessingId(null); }
      return;
    }
    if (!await confirm("Are you sure you want to mark this Debit Note as Posted/Cleared?")) return;
    
    setProcessingId(mrrId);
    try {
      const timestamp = new Date().toISOString();
      await setMaterialIn(prev => prev.map(m => m.id === mrrId ? { 
        ...m, 
        debitTallySync: timestamp,
        debitRemarkTally: `Debit Note manually marked posted at ${timestamp}`,
        updatedBy: "System User",
        updateTimestamp: timestamp
      } : m));
    } catch (err) {
      alert("Failed to update status.");
    } finally {
      setProcessingId(null);
    }
  };

  const firmOptions = Array.from(new Set(debitNoteList.map((r) => getFirmName(r.m)))).sort();
  const supplierOptions = Array.from(new Set(debitNoteList.map((r) => getSupplierName(r.m.supplierId)))).sort();

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center pb-4 border-b border-black">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">Pending Debit Note Tally Posting</h2>
      </div>

      <MaterialReceiptFilters searchTerm={searchTerm} onSearchChange={setSearchTerm} firmFilter={firmFilter} onFirmChange={setFirmFilter} itemFilter={itemFilter} onItemChange={setItemFilter} supplierFilter={supplierFilter} onSupplierChange={setSupplierFilter} mrrFilter={mrrFilter} onMrrChange={setMrrFilter} firms={firmOptions} suppliers={supplierOptions} />

      <div className="bg-white border border-black rounded shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] overflow-hidden">
        <div className="max-h-[calc(100vh-300px)] overflow-auto">
          <table className="min-w-[950px] divide-y divide-black border-collapse">
            <thead className="sticky top-0 z-30 bg-slate-100">
              <tr className="divide-x divide-black">
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="MRR Details" sortKey="mrr" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="Type / DN No" sortKey="type" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="Party" sortKey="party" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="Date" sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-4 py-3 text-right text-xs font-bold text-black uppercase"><SortHeader label="Amount" sortKey="amount" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase"><SortHeader label="Sync Remark" sortKey="remark" sort={sort} onToggle={toggleSort} align="left" /></th>
                {canPostDebitNote ? (
                  <th className="px-4 py-3 text-center text-xs font-bold text-black uppercase">Action</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-black bg-white">
              {debitNoteList.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="px-4 py-20 text-center font-bold text-slate-400 uppercase tracking-widest text-sm">
                    {isLoading ? "Loading…" : "No pending debit notes found"}
                  </td>
                </tr>
              ) : (
                sortedDebitNotes.map(({ key, m, kind, dnNo, date, amount, remark }) => (
                  <tr key={key} className="divide-x divide-black hover:bg-slate-50 transition-colors text-sm text-black">
                    <td className="px-4 py-4">
                      <div className="font-bold">{m.transactionNo}</div>
                      <div className="text-[10px] text-slate-500">INV: {m.invoiceNo}</div>
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${kind === "Wastage" ? "border-amber-400 bg-amber-50 text-amber-800" : "border-indigo-300 bg-indigo-50 text-indigo-800"}`}>{kind}</span><div className="mt-1 text-xs font-bold">{dnNo}</div></td>
                    <td className="px-4 py-4 max-w-[130px] break-words">{getFirmName(m)}</td>
                    <td className="px-4 py-4">{getSupplierName(m.supplierId)}</td>
                    <td className="px-4 py-4">{date ? formatDate(date) : "-"}</td>
                    <td className="px-4 py-4 text-right font-black text-indigo-700">{amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="px-4 py-4">{remark || "-"}</td>
                    {canPostDebitNote ? (
                      <td className="px-4 py-4 text-center">
                        <button 
                          disabled={!!processingId}
                          onClick={() => handleMarkPosted(m.id, kind)}
                          className="bg-emerald-600 text-white px-4 py-1.5 rounded text-xs font-black uppercase hover:bg-emerald-700 flex items-center gap-2 mx-auto"
                        >
                          {processingId === (kind === "Wastage" ? `w-${m.id}` : m.id) ? <Spinner size={12} /> : <><CheckCircle size={14} /> Post</>}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
