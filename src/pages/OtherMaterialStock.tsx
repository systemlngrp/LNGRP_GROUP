import { useMemo, useState } from "react";
import { History, Pencil, RefreshCw, Search } from "lucide-react";
import { useStockCorrections } from "../hooks/useStockCorrections";
import { useData, getDataAuthHeaders } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { ExcelExport } from "../components/ExcelExport";
import { getFirmDisplayName } from "../lib/firmDisplay";
import type { Firm, Material, MaterialFirmOpening, MaterialIn, MaterialIssue, MaterialIssueLine, MaterialReturn, MaterialReturnLine } from "../types";
import { getMaterialLoadedQtyByMaterial, resolveMaterialIssueRate, round2 } from "../lib/materialMovement";

// Owner, 31-Dec-2026: Report › Stock › Live Other Material Stock — every non-reel material (ELECTRIC 1 / 2
// included), stock per firm: Opening + Received − Issued + Returned − Loaded. Opening can be edited here.

const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase";
const TD = "border border-black px-2 py-1.5 text-xs text-black";
const fmt = (n: number) => (Number.isFinite(n) && n !== 0 ? round2(n).toLocaleString("en-IN") : "-");

export function OtherMaterialStock() {
  const { canOpenPage, user } = useAuth();
  const isAdmin = String((user as any)?.role || "") === "Admin";
  const { corrections, correctionFor } = useStockCorrections();
  const [correcting, setCorrecting] = useState<{ materialId: string; firmId: string; stock: number; value: string; reason: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const canEditOpening = canOpenPage("/masters/materials");
  const [materials] = useData<Material>("materials", []);
  const [groups] = useData<any>("material-groups", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [materialIn] = useData<MaterialIn>("material-in", [], { fields: ["lines", "firmId", "timestamp", "date"], firmScope: "all" });
  const [issues] = useData<MaterialIssue>("material-issues", [], { firmScope: "all" });
  const [issueLines] = useData<MaterialIssueLine>("material-issue-lines", [], { firmScope: "all" });
  const [returns] = useData<MaterialReturn>("material-returns", [], { firmScope: "all" });
  const [returnLines] = useData<MaterialReturnLine>("material-return-lines", [], { firmScope: "all" });
  const [openings] = useData<MaterialFirmOpening>("material-firm-openings", [], { endpointOverride: "/api/material-firm-openings?firmId=all", firmScope: "all", cacheToLocalStorage: false });
  const [slips] = useData<any>("loading_slips", [], { firmScope: "all", fields: ["firmId", "date", "status", "lines"], storageKey: "loading-slips-material-stock" });

  const [search, setSearch] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [onlyStock, setOnlyStock] = useState(false);
  const [editing, setEditing] = useState<{ materialId: string; firmId: string; qty: string; rate: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const shownFirms = useMemo(() => firms.filter((f) => !firmFilter || f.id === firmFilter), [firms, firmFilter]);
  const groupName = useMemo(() => new Map(groups.map((g: any) => [String(g.id), String(g.name || "")])), [groups]);

  const rows = useMemo(() => {
    const issueFirm = new Map(issues.map((i) => [i.id, String(i.firmId || "")]));
    const returnFirm = new Map(returns.map((r) => [r.id, String(r.firmId || "")]));
    const add = (map: Map<string, number>, k: string, v: number) => map.set(k, (map.get(k) || 0) + v);
    const received = new Map<string, number>(), issued = new Map<string, number>(), returned = new Map<string, number>();
    materialIn.forEach((e) => (e.lines || []).forEach((l: any) => { if (l.lineType !== "Service" && l.itemId) add(received, `${l.itemId}|${e.firmId}`, Number(l.qty || 0)); }));
    issueLines.forEach((l) => add(issued, `${l.materialId}|${issueFirm.get(l.materialIssueId) || ""}`, Number(l.qty || 0)));
    returnLines.forEach((l) => add(returned, `${l.materialId}|${returnFirm.get(l.materialReturnId) || ""}`, Number(l.qty || 0)));
    const opening = new Map(openings.map((o) => [`${o.materialId}|${o.firmId}`, o]));
    const loadedAll = getMaterialLoadedQtyByMaterial(slips, {});
    const q = search.trim().toLowerCase();
    return materials
      .filter((m) => String(m.type || "").toLowerCase() !== "reel")
      .filter((m) => !groupFilter || String((m as any).materialGroupId || "") === groupFilter)
      .filter((m) => !q || `${m.erpCode} ${m.name}`.toLowerCase().includes(q))
      .map((m) => {
        const perFirm = shownFirms.map((f) => {
          const k = `${m.id}|${f.id}`;
          const op = Number(opening.get(k)?.openingQty || 0);
          const rec = received.get(k) || 0, iss = issued.get(k) || 0, ret = returned.get(k) || 0;
          const loaded = loadedAll.get(String(m.id))?.get(f.id) || 0;
          const corr = correctionFor(String(m.id), f.id);
          const stock = round2(op + rec - iss + ret - loaded + corr);
          return { firmId: f.id, corr, opening: op, openingRate: Number(opening.get(k)?.openingRate || 0), received: rec, issued: iss + loaded, returned: ret, stock };
        });
        const total = perFirm.reduce((s, x) => s + x.stock, 0);
        const firmForRate = perFirm.find((x) => x.stock > 0)?.firmId || shownFirms[0]?.id;
        const rate = firmForRate ? resolveMaterialIssueRate(m.id, materials, materialIn, 1, { useLatestRateAsOpeningRate: true, firmId: firmForRate, firmOpenings: openings }).rate || 0 : 0;
        return { m, perFirm, total: round2(total), rate, value: round2(total * rate) };
      })
      .filter((r) => !onlyStock || r.total !== 0)
      .sort((a, b) => String(a.m.name || "").localeCompare(String(b.m.name || "")));
  }, [materials, materialIn, issues, issueLines, returns, returnLines, openings, slips, shownFirms, search, groupFilter, onlyStock, corrections]);

  const totalValue = rows.reduce((s, r) => s + r.value, 0);

  const saveOpening = async () => {
    if (!editing) return;
    const qty = Number(editing.qty || 0), rate = Number(editing.rate || 0);
    if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(rate) || rate < 0) { alert("Opening qty and rate must be 0 or more."); return; }
    setSaving(true);
    try {
      const r = await fetch("/api/material-firm-openings", {
        method: "POST",
        headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json", "x-firm-id": editing.firmId },
        body: JSON.stringify({ materialId: editing.materialId, firmId: editing.firmId, openingQty: qty, openingRate: rate, openingValue: round2(qty * rate) }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Error ${r.status}`);
      window.dispatchEvent(new CustomEvent("sync-data-material-firm-openings"));
      setEditing(null);
    } catch (e) {
      alert(`Could not save opening: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const saveCorrection = async () => {
    if (!correcting) return;
    const value = Number(correcting.value);
    if (correcting.value === "" || !Number.isFinite(value) || value < 0) { alert("Enter the live stock (0 or more)."); return; }
    if (!correcting.reason.trim()) { alert("Enter a reason."); return; }
    setSaving(true);
    try {
      const r = await fetch("/api/material-stock-corrections", { method: "POST", headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" }, body: JSON.stringify({ materialId: correcting.materialId, firmId: correcting.firmId, oldStock: correcting.stock, newStock: value, reason: correcting.reason.trim() }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Error ${r.status}`);
      window.dispatchEvent(new CustomEvent("sync-data-material_stock_corrections"));
      setCorrecting(null);
    } catch (e) {
      alert(`Could not save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };
  const refreshAll = () => ["materials", "material-in", "material-issues", "material-issue-lines", "material-returns", "material-return-lines", "material-firm-openings", "loading_slips", "material_stock_corrections"].forEach((k) => window.dispatchEvent(new CustomEvent(`sync-data-${k}`)));
  const matName = (id: string) => { const m = materials.find((x) => x.id === id); return m ? `${m.erpCode || ""} ${m.name || ""}`.trim() : id; };
  const firmName = (id: string) => { const f = firms.find((x) => x.id === id); return f ? getFirmDisplayName(f) : id; };
  const historyRows = corrections.filter((c) => !historySearch.trim() || `${matName(c.materialId)} ${firmName(c.firmId)} ${c.createdBy} ${c.reason}`.toLowerCase().includes(historySearch.trim().toLowerCase()));
  const fmtTime = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

  const excelRows = rows.map((r) => {
    const row: Record<string, unknown> = { ERP: r.m.erpCode, Material: r.m.name, Group: groupName.get(String((r.m as any).materialGroupId || "")) || "", Unit: r.m.uom };
    r.perFirm.forEach((x) => {
      const f = getFirmDisplayName(firms.find((ff) => ff.id === x.firmId) as Firm);
      row[`${f} Opening`] = x.opening; row[`${f} Received`] = x.received; row[`${f} Issued`] = x.issued; row[`${f} Returned`] = x.returned; row[`${f} Stock`] = x.stock;
    });
    row["Total Stock"] = r.total; row.Rate = r.rate; row.Value = r.value;
    return row;
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-black pb-3">
        <h2 className="text-xl font-bold uppercase tracking-tight text-black">Live Other Material Stock</h2>
        <div className="flex items-center gap-2">
          <button type="button" onClick={refreshAll} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase"><RefreshCw size={14} /> Refresh</button>
          <button type="button" onClick={() => setShowHistory(true)} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase"><History size={14} /> Correction History</button>
          <ExcelExport data={excelRows} fileName={`Other_Material_Stock_${new Date().toISOString().slice(0, 10)}`} sheetName="Stock" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_200px_220px_auto]">
        <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ERP or material" className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm" /></div>
        <select value={firmFilter} onChange={(e) => setFirmFilter(e.target.value)} className="rounded border-2 border-black px-2 py-2 text-sm font-bold"><option value="">All firms</option>{firms.map((f) => <option key={f.id} value={f.id}>{getFirmDisplayName(f)}</option>)}</select>
        <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} className="rounded border-2 border-black px-2 py-2 text-sm font-bold"><option value="">All groups</option>{groups.filter((g: any) => String(g.name || "").toLowerCase() !== "reel").map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={onlyStock} onChange={(e) => setOnlyStock(e.target.checked)} /> Only with stock</label>
      </div>
      <div className="text-sm font-bold">{rows.length} materials · Stock value ₹{round2(totalValue).toLocaleString("en-IN")}{canEditOpening ? <span className="ml-2 text-xs font-semibold text-slate-500">(click an Opening figure to change it)</span> : null}</div>
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-blue-700 text-white">
            <tr>
              <th className={TH} rowSpan={2}>ERP</th><th className={TH} rowSpan={2}>Material</th><th className={TH} rowSpan={2}>Group</th><th className={TH} rowSpan={2}>Unit</th>
              {shownFirms.map((f) => <th key={f.id} className={TH} colSpan={5}>{getFirmDisplayName(f)}</th>)}
              <th className={TH} rowSpan={2}>Total Stock</th><th className={TH} rowSpan={2}>Rate</th><th className={TH} rowSpan={2}>Value</th>
            </tr>
            <tr>{shownFirms.flatMap((f) => ["Opening", "Received", "Issued", "Returned", "Stock"].map((h) => <th key={`${f.id}-${h}`} className={TH}>{h}</th>))}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={7 + shownFirms.length * 5} className="p-6 text-center text-sm font-bold text-slate-500">No materials.</td></tr> : null}
            {rows.map((r) => (
              <tr key={r.m.id} className="hover:bg-blue-50">
                <td className={`${TD} whitespace-nowrap`}>{r.m.erpCode}</td>
                <td className={`${TD} font-bold`}>{r.m.name}</td>
                <td className={TD}>{groupName.get(String((r.m as any).materialGroupId || "")) || "-"}</td>
                <td className={TD}>{r.m.uom}</td>
                {r.perFirm.flatMap((x) => [
                  <td key={`${x.firmId}-o`} className={`${TD} text-right ${canEditOpening ? "cursor-pointer underline decoration-dotted" : ""}`} onClick={() => canEditOpening && setEditing({ materialId: r.m.id, firmId: x.firmId, qty: String(x.opening || ""), rate: String(x.openingRate || "") })}>{canEditOpening && !x.opening ? <span className="text-slate-400">set</span> : fmt(x.opening)}</td>,
                  <td key={`${x.firmId}-r`} className={`${TD} text-right`}>{fmt(x.received)}</td>,
                  <td key={`${x.firmId}-i`} className={`${TD} text-right`}>{fmt(x.issued)}</td>,
                  <td key={`${x.firmId}-t`} className={`${TD} text-right`}>{fmt(x.returned)}</td>,
                  <td key={`${x.firmId}-s`} className={`${TD} text-right font-black ${x.stock < 0 ? "bg-red-100 text-red-700" : ""}`} title={x.corr ? `Includes correction ${round2(x.corr)}` : undefined}><span className="inline-flex items-center justify-end gap-1">{fmt(x.stock)}{x.corr ? <span className="text-[10px] text-amber-600">*</span> : null}{isAdmin ? <button type="button" title="Correct live stock (Admin)" onClick={() => setCorrecting({ materialId: r.m.id, firmId: x.firmId, stock: x.stock, value: String(x.stock), reason: "" })} className="rounded border border-black p-0.5 hover:bg-amber-100"><Pencil size={11} /></button> : null}</span></td>,
                ])}
                <td className={`${TD} text-right font-black ${r.total < 0 ? "bg-red-100 text-red-700" : ""}`}>{fmt(r.total)}</td>
                <td className={`${TD} text-right`}>{fmt(r.rate)}</td>
                <td className={`${TD} text-right font-bold`}>{fmt(r.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {correcting ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="border-b-2 border-black bg-amber-500 px-4 py-3 text-sm font-black uppercase text-black">Correct live stock — {matName(correcting.materialId)} · {firmName(correcting.firmId)}</div>
            <div className="space-y-3 p-4">
              <div className="text-sm font-bold">Current stock: {round2(correcting.stock)}</div>
              <label className="block space-y-1"><span className="text-xs font-black uppercase">Live stock (actual)</span><input type="number" min={0} step="any" value={correcting.value} onChange={(e) => setCorrecting({ ...correcting, value: e.target.value })} className="w-full rounded border-2 border-black p-2 text-right" autoFocus /></label>
              <div className="text-xs font-bold text-slate-600">Difference: {correcting.value === "" ? "-" : round2(Number(correcting.value) - correcting.stock)}</div>
              <label className="block space-y-1"><span className="text-xs font-black uppercase">Reason</span><input value={correcting.reason} onChange={(e) => setCorrecting({ ...correcting, reason: e.target.value })} className="w-full rounded border-2 border-black p-2" placeholder="e.g. physical count" /></label>
            </div>
            <div className="flex justify-end gap-2 border-t-2 border-black p-3">
              <button type="button" onClick={() => setCorrecting(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={saving} onClick={() => void saveCorrection()} className="rounded border-2 border-black bg-amber-500 px-4 py-2 text-sm font-black uppercase disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {showHistory ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-5xl flex-col rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-blue-700 px-4 py-3 text-white">
              <span className="text-sm font-black uppercase">Live Stock Correction History ({historyRows.length})</span>
              <div className="flex items-center gap-2">
                <ExcelExport data={historyRows.map((c) => ({ "Date & Time": fmtTime(c.createdAt), Material: matName(c.materialId), Firm: firmName(c.firmId), "Old Stock": c.oldStock, "New Stock": c.newStock, Difference: c.qty, Reason: c.reason, "Edited By": c.createdBy }))} fileName="Live_Stock_Correction_History" sheetName="History" />
                <button type="button" onClick={() => setShowHistory(false)} className="rounded border-2 border-white px-3 py-1 text-xs font-black uppercase">Close</button>
              </div>
            </div>
            <div className="p-3"><input value={historySearch} onChange={(e) => setHistorySearch(e.target.value)} placeholder="Search material, firm, user, reason" className="w-full rounded border-2 border-black px-3 py-2 text-sm" /></div>
            <div className="overflow-auto px-3 pb-3">
              <table className="w-full border-collapse">
                <thead className="sticky top-0 bg-slate-100"><tr>{["Date & Time", "Material", "Firm", "Old Stock", "New Stock", "Difference", "Reason", "Edited By"].map((h) => <th key={h} className="border border-black px-2 py-2 text-[11px] font-black uppercase">{h}</th>)}</tr></thead>
                <tbody>
                  {historyRows.length === 0 ? <tr><td colSpan={8} className="p-4 text-center text-sm font-bold text-slate-500">No corrections yet.</td></tr> : historyRows.map((c) => (
                    <tr key={c.id}>
                      <td className={`${TD} whitespace-nowrap`}>{fmtTime(c.createdAt)}</td><td className={TD}>{matName(c.materialId)}</td><td className={TD}>{firmName(c.firmId)}</td>
                      <td className={`${TD} text-right`}>{round2(c.oldStock)}</td><td className={`${TD} text-right`}>{round2(c.newStock)}</td>
                      <td className={`${TD} text-right font-bold ${c.qty < 0 ? "text-red-700" : "text-green-700"}`}>{c.qty > 0 ? "+" : ""}{round2(c.qty)}</td>
                      <td className={TD}>{c.reason}</td><td className={TD}>{c.createdBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
      {editing ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="border-b-2 border-black bg-blue-700 px-4 py-3 text-sm font-black uppercase text-white">Opening stock — {materials.find((m) => m.id === editing.materialId)?.name} · {getFirmDisplayName(firms.find((f) => f.id === editing.firmId) as Firm)}</div>
            <div className="space-y-3 p-4">
              <label className="block space-y-1"><span className="text-xs font-black uppercase">Opening Qty</span><input type="number" min={0} step="any" value={editing.qty} onChange={(e) => setEditing({ ...editing, qty: e.target.value })} className="w-full rounded border-2 border-black p-2 text-right" autoFocus /></label>
              <label className="block space-y-1"><span className="text-xs font-black uppercase">Opening Rate</span><input type="number" min={0} step="any" value={editing.rate} onChange={(e) => setEditing({ ...editing, rate: e.target.value })} className="w-full rounded border-2 border-black p-2 text-right" /></label>
              <div className="text-xs font-bold text-slate-600">Value: ₹{round2(Number(editing.qty || 0) * Number(editing.rate || 0)).toLocaleString("en-IN")}</div>
            </div>
            <div className="flex justify-end gap-2 border-t-2 border-black p-3">
              <button type="button" onClick={() => setEditing(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={saving} onClick={() => void saveOpening()} className="rounded border-2 border-black bg-blue-700 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
