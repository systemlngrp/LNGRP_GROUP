import { Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { nextOtherMaterialErp } from "../lib/otherMaterialErp";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { Firm, Material } from "../types";
import type { MaterialFirmOpening, MaterialIn, MaterialIssue, MaterialIssueLine, MaterialReturn, MaterialReturnLine } from "../types";
import { getMaterialLoadedQtyByMaterial, getNonReelAvailableQty, resolveMaterialIssueRate, round2 } from "../lib/materialMovement";
import { useAuth } from "../auth/AuthContext";
import { useStockCorrections } from "../hooks/useStockCorrections";

type ConsumptionLine = {
  id: string;
  materialId: string;
  qty: number;
  firmId?: string;
  /** Owner, 31-Dec-2026: electric meter rows — last saved reading (fetched) and today's reading. */
  lastReading?: number | null;
  reading?: number | "";
};
/** ELECTRIC 1 (LNCB-1), ELECTRIC 2 (LNCB-2): qty = today's reading − last reading. */
const isMeterMaterial = (material: any) => /^electric\s*\d+$/i.test(String(material?.name || "").trim());

export function DailyConsumptionIssueForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [materials, setMaterials] = useData<Material>("materials", []);
  const [materialGroups] = useData<any>("material-groups", []);
  const [units] = useData<any>("units", []);
  const [settingsRows] = useData<any>("settings", []);
  const { canOpenPage } = useAuth();
  const canAddMaterial = canOpenPage("/masters/materials");
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  // Owner, 17-Dec-2026: Stock and Rate per row (same stock rule as Material Return; rate = last purchase rate of that firm, else opening rate).
  const [stockMaterialIn] = useData<MaterialIn>("material-in", [], { fields: ["lines", "firmId", "timestamp", "date"] });
  const [stockIssues] = useData<MaterialIssue>("material-issues", []);
  const [stockIssueLines] = useData<MaterialIssueLine>("material-issue-lines", []);
  const [stockReturns] = useData<MaterialReturn>("material-returns", []);
  const [stockReturnLines] = useData<MaterialReturnLine>("material-return-lines", []);
  const [stockOpenings] = useData<MaterialFirmOpening>("material-firm-openings", [], { endpointOverride: "/api/material-firm-openings?firmId=all", firmScope: "all", cacheToLocalStorage: false });
  const [stockSlips] = useData<any>("loading_slips", [], { firmScope: "all", fields: ["firmId", "date", "status", "lines"], storageKey: "loading-slips-material-stock" });
  const { correctionFor } = useStockCorrections();
  const stockFor = (materialId: string, firmId: string) => {
    if (!materialId || !firmId) return null;
    const fIn = stockMaterialIn.filter((e) => String(e.firmId || "").trim() === firmId);
    const issueIds = new Set(stockIssues.filter((i) => String(i.firmId || "").trim() === firmId).map((i) => i.id));
    const retIds = new Set(stockReturns.filter((r) => String(r.firmId || "").trim() === firmId).map((r) => r.id));
    const opening = stockOpenings.find((o) => o.materialId === materialId && String(o.firmId || "").trim() === firmId)?.openingQty;
    const loaded = getMaterialLoadedQtyByMaterial(stockSlips, { firmId }).get(String(materialId))?.get(firmId) || 0;
    return round2(Math.max(0, getNonReelAvailableQty(materialId, fIn, stockIssueLines.filter((l) => issueIds.has(l.materialIssueId)), stockReturnLines.filter((l) => retIds.has(l.materialReturnId)), Number(opening || 0) + correctionFor(String(materialId), firmId)) - loaded));
  };
  const rateFor = (materialId: string, firmId: string) => {
    if (!materialId || !firmId) return 0;
    return resolveMaterialIssueRate(materialId, materials, stockMaterialIn, 1, { useLatestRateAsOpeningRate: true, firmId, firmOpenings: stockOpenings }).rate || 0;
  };

  const requestedDate = String(searchParams.get("date") || "").trim();
  // Owner, 15-Dec-2026: ?edit=<id> opens an existing (Tally-pending) issue for Admin edit.
  const editId = String(searchParams.get("edit") || "").trim();
  const [editInfo, setEditInfo] = useState<null | { issueNo: string; firmId: string; firmName: string; consumptionNo: string }>(null);
  const requestedFirmId = String(searchParams.get("firmId") || "").trim();
  const [date, setDate] = useState(() => requestedDate || new Date().toISOString().split("T")[0]);
  const [firmId, setFirmId] = useState(requestedFirmId);
  const [remarks, setRemarks] = useState("");
  const [currentMaterialId, setCurrentMaterialId] = useState("");
  const [currentQty, setCurrentQty] = useState<number | "">("");
  // Owner, 15-Dec-2026: editable rows — "+" adds a blank row; pick material and type qty in the row.
  // Owner, 15-Dec-2026: firm is chosen per row; a new row takes the firm of the row above.
  const blankLine = (firm = requestedFirmId): ConsumptionLine => ({ id: crypto.randomUUID(), materialId: "", qty: 0, firmId: firm } as ConsumptionLine);
  const [lines, setLines] = useState<ConsumptionLine[]>(() => [blankLine()]);
  // Electric meter rows: fetch the last saved reading for that material and firm.
  const meterKey = lines.map((l) => `${l.id}:${l.materialId}:${l.firmId}:${l.lastReading === undefined ? "?" : "ok"}`).join("|");
  useEffect(() => {
    lines.forEach((line) => {
      if (line.lastReading !== undefined || !line.materialId || !line.firmId) return;
      if (!isMeterMaterial(materials.find((m) => m.id === line.materialId))) return;
      fetch(`/api/meter-last-reading?${new URLSearchParams({ materialId: line.materialId, firmId: line.firmId, excludeId: editId || "" }).toString()}`, { headers: getDataAuthHeaders(false) })
        .then((r) => r.json()).then((j) => setLines((prev) => prev.map((l) => {
          if (l.id !== line.id) return l;
          const lastReading = j?.lastReading == null ? null : Number(j.lastReading);
          const qty = l.reading === "" || l.reading == null ? 0 : Math.max(0, Number((Number(l.reading) - (lastReading == null ? Number(l.reading) : lastReading)).toFixed(2)));
          return { ...l, lastReading, qty };
        }))).catch(() => undefined);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meterKey, materials.length]);
  useEffect(() => {
    if (!editId) return;
    (async () => {
      try {
        const h = getDataAuthHeaders(false);
        const head = await fetch(`/api/daily-consumptions?${new URLSearchParams({ page: "1", pageSize: "250", search: "" }).toString()}`, { headers: h }).then((r) => r.json());
        const row = (Array.isArray(head?.rows) ? head.rows : []).find((r: any) => r.id === editId);
        const body = await fetch(`/api/daily-consumptions/${encodeURIComponent(editId)}/lines`, { headers: h }).then((r) => r.json());
        const rows: any[] = Array.isArray(body?.rows) ? body.rows : [];
        if (row) {
          setDate(String(row.date || "").slice(0, 10));
          setRemarks(String(row.remarks || ""));
          setEditInfo({ issueNo: row.issueNo, firmId: row.firmId, firmName: row.firmName || "", consumptionNo: row.consumptionTransactionNo || "" });
        }
        setLines(rows.length ? rows.map((r) => ({ id: crypto.randomUUID(), materialId: r.materialId, qty: Number(r.qty || 0), firmId: row?.firmId || "", lastReading: r.meterLastReading == null ? undefined : Number(r.meterLastReading), reading: r.meterReading == null ? "" : Number(r.meterReading) } as ConsumptionLine)) : [blankLine(row?.firmId || "")]);
      } catch (error) {
        alert(`Could not open the issue for editing: ${(error as Error).message}`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);
  const updateLine = (lineId: string, patch: Partial<ConsumptionLine>) => setLines((prev) => prev.map((line) => {
    if (line.id !== lineId) return line;
    // A new material or firm needs its own last meter reading.
    const reset = ("materialId" in patch && patch.materialId !== line.materialId) || ("firmId" in patch && patch.firmId !== line.firmId);
    return { ...line, ...(reset ? { lastReading: undefined, reading: "" as const } : {}), ...patch };
  }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [existingCount, setExistingCount] = useState(0);

  useEffect(() => {
    if (!firmId || !date) { setExistingCount(0); return; }
    const controller = new AbortController();
    const params = new URLSearchParams({ page: "1", pageSize: "1", date, firmId });
    fetch(`/api/daily-consumptions?${params.toString()}`, { headers: getDataAuthHeaders(false), signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(String(body?.error || response.statusText));
        setExistingCount(Number(body.total) || 0);
      })
      .catch((error) => { if ((error as Error).name !== "AbortError") setExistingCount(0); });
    return () => controller.abort();
  }, [date, firmId]);

  const materialOptions = useMemo(
    () =>
      materials
        .filter((material) => material.active !== "No" && material.type !== "Reel")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((material) => ({
          value: material.id,
          label: `${material.name}${material.erpCode ? ` (${material.erpCode})` : ""}`,
        })),
    [materials]
  );

  const getMaterial = (materialId: string) => materials.find((material) => material.id === materialId);
  const selectedFirm = firms.find((firm) => firm.id === firmId);

  const handleAddLine = () => {
    if (!currentMaterialId) return;
    const qty = Number(currentQty || 0);
    if (qty <= 0) return;

    setLines((prev) => [...prev, { id: crypto.randomUUID(), materialId: currentMaterialId, qty }]);
    setCurrentMaterialId("");
    setCurrentQty("");
  };

  const handleRemoveLine = (lineId: string) => setLines((prev) => { const next = prev.filter((line) => line.id !== lineId); return next.length ? next : [blankLine(prev[0]?.firmId || requestedFirmId)]; });
  const addRow = () => setLines((prev) => [...prev, blankLine(prev[prev.length - 1]?.firmId || requestedFirmId)]);

  // Owner, 15-Dec-2026: "+" next to Material creates a new (Other) material in Material Master and selects it.
  const [newMat, setNewMat] = useState<null | { lineId: string; name: string; groupId: string; uom: string; hsn: string; saving: boolean }>(null);
  const npdNameItems = useNpdItemNames();
  const npdErpSet = useMemo(() => new Set((npdNameItems as any[]).map((item) => String(item.erp || "").trim()).filter(Boolean)), [npdNameItems]);
  const nextOtherErp = () => nextOtherMaterialErp(materials as any[], npdErpSet);

  const openNewMaterial = (lineId: string) => {
    const note = aiNote[lineId] || "";
    const fromAi = note.match(/AI read: "([^"]*)"/)?.[1] || "";
    setNewMat({ lineId, name: fromAi, groupId: "", uom: "", hsn: "", saving: false });
  };
  const saveNewMaterial = async () => {
    if (!newMat) return;
    const name = newMat.name.trim();
    if (!name) { alert("Item Name is required."); return; }
    if (!newMat.groupId) { alert("Item Group is required."); return; }
    if (!newMat.uom) { alert("UOM is required."); return; }
    const key = name.toUpperCase().replace(/\s+/g, " ");
    const dup = materials.find((m) => String(m.name || "").toUpperCase().replace(/\s+/g, " ") === key);
    if (dup) { alert(`"${dup.name}" already exists (ERP ${dup.erpCode || "-"}). Pick it from the list.`); return; }
    const erpCode = nextOtherErp();
    if (materials.some((m) => String(m.erpCode || "") === erpCode)) { alert("Could not make a new ERP code. Try again."); return; }
    setNewMat({ ...newMat, saving: true });
    const id = crypto.randomUUID();
    const material = { id, type: "Other", erpCode, name, uom: newMat.uom, materialGroupId: newMat.groupId, hsnCode: newMat.hsn.trim() || null, active: "Yes", updatedBy: "System User", updateTimestamp: new Date().toISOString() } as unknown as Material;
    try {
      await setMaterials([material, ...materials]);
      updateLine(newMat.lineId, { materialId: id });
      setNewMat(null);
    } catch (error) {
      alert(`Could not save the material: ${(error as Error).message}`);
      setNewMat((cur) => (cur ? { ...cur, saving: false } : cur));
    }
  };

  // Owner, 15-Dec-2026: AI read of consumption register / slip (photos or PDF).
  const [aiFiles, setAiFiles] = useState<Array<{ id: string; name: string; mimeType: string; base64: string }>>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<Record<string, string>>({});
  const readFiles = (files?: FileList | null) => {
    Array.from(files || []).slice(0, Math.max(0, 8 - aiFiles.length)).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => setAiFiles((prev) => [...prev, { id: crypto.randomUUID(), name: file.name, mimeType: file.type || "application/octet-stream", base64: String(reader.result || "") }].slice(0, 8));
      reader.readAsDataURL(file);
    });
  };
  const norm = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const matchMaterial = (name: string, erp: string) => {
    const pool = materials.filter((m) => m.active !== "No" && m.type !== "Reel");
    if (erp) { const byErp = pool.find((m) => norm(m.erpCode) === norm(erp)); if (byErp) return byErp; }
    const n = norm(name);
    if (!n) return undefined;
    const exact = pool.find((m) => norm(m.name) === n);
    if (exact) return exact;
    const contains = pool.filter((m) => { const mn = norm(m.name); return mn && (mn.includes(n) || n.includes(mn)); });
    if (contains.length === 1) return contains[0];
    // best word overlap
    const words = String(name).toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 1);
    let best: Material | undefined; let bestScore = 0;
    pool.forEach((m) => { const mw = String(m.name).toUpperCase(); const score = words.filter((w) => mw.includes(w)).length / Math.max(words.length, 1); if (score > bestScore) { bestScore = score; best = m; } });
    return bestScore >= 0.75 ? best : undefined;
  };
  const runAi = async () => {
    if (!aiFiles.length) { alert("Upload at least one photo or PDF."); return; }
    setAiBusy(true);
    try {
      const response = await fetch("/api/daily-consumption/ai-fetch", {
        method: "POST",
        headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
        body: JSON.stringify({ photos: aiFiles.map(({ name, mimeType, base64 }) => ({ name, mimeType, base64 })) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(body?.error || "AI read failed."));
      const draft = body.draft || {};
      const aiLines: any[] = Array.isArray(draft.lines) ? draft.lines : [];
      const notes: Record<string, string> = {};
      setLines((prev) => {
        const next = prev.filter((l) => l.materialId || Number(l.qty || 0) > 0).map((l) => ({ ...l }));
        const aiFirm = prev[prev.length - 1]?.firmId || requestedFirmId;
        let unmatched = 0;
        aiLines.forEach((row) => {
          const qty = Number(row?.qty || 0);
          if (!(qty > 0) || row?.isReel) return;
          const m = matchMaterial(String(row?.itemName || ""), String(row?.erpCode || ""));
          if (m) {
            const same = next.find((l) => l.materialId === m.id && (l.firmId || "") === aiFirm);
            if (same) { same.qty = Number(same.qty || 0) + qty; return; }
            next.push({ id: crypto.randomUUID(), materialId: m.id, qty, firmId: aiFirm } as ConsumptionLine);
          } else {
            const id = crypto.randomUUID();
            notes[id] = `AI read: "${String(row?.itemName || "").trim()}"${row?.uom ? ` (${row.uom})` : ""} – pick the material`;
            next.push({ id, materialId: "", qty, firmId: aiFirm } as ConsumptionLine);
            unmatched += 1;
          }
        });
        window.setTimeout(() => alert(`AI read ${aiLines.length} item(s).${unmatched ? ` ${unmatched} need a material picked (yellow rows).` : ""} Check and Submit.`), 0);
        return next.length ? next : [blankLine()];
      });
      setAiNote((prev) => ({ ...prev, ...notes }));
      if (draft.date && /^\d{4}-\d{2}-\d{2}$/.test(String(draft.date)) && (() => { const diff = (Date.now() - new Date(`${String(draft.date)}T00:00:00`).getTime()) / 86400000; return diff >= -1 && diff <= 60; })() && !requestedDate) setDate(String(draft.date));
      if (!remarks.trim()) setRemarks(`AI read: ${aiFiles.map((f) => f.name).join(", ")}`.slice(0, 250));
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setAiBusy(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const meterOk = (line: ConsumptionLine) => isMeterMaterial(getMaterial(line.materialId)) && line.reading !== "" && line.reading != null;
    const badMeter = lines.find((line) => meterOk(line) && line.lastReading != null && Number(line.reading) < Number(line.lastReading));
    if (badMeter) { alert(`${getMaterial(badMeter.materialId)?.name}: today's reading ${badMeter.reading} is lower than the last reading ${badMeter.lastReading}.`); return; }
    const filledLines = lines.filter((line) => line.materialId && (Number(line.qty || 0) > 0 || meterOk(line)));
    const halfFilled = lines.filter((line) => (line.materialId && !(Number(line.qty || 0) > 0) && !meterOk(line)) || (!line.materialId && Number(line.qty || 0) > 0));
    if (halfFilled.length) { alert("Every row needs both Material and Qty (or remove the row)."); return; }
    if (editId && editInfo) {
      const dupeIds = filledLines.map((l) => l.materialId);
      const d = dupeIds.findIndex((m, i) => dupeIds.indexOf(m) !== i);
      if (d >= 0) { alert(`${getMaterial(dupeIds[d])?.name || "A material"} is added twice. Put it in one row.`); return; }
      if (!filledLines.length) { alert("Add at least one item."); return; }
      setIsSubmitting(true);
      try {
        const response = await fetch(`/api/daily-consumptions/${encodeURIComponent(editId)}/edit`, {
          method: "PUT",
          headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
          body: JSON.stringify({ remarks: remarks.trim(), lines: filledLines.map((l) => ({ materialId: l.materialId, qty: Number(Number(l.qty || 0).toFixed(2)), uom: getMaterial(l.materialId)?.uom || "", ...(isMeterMaterial(getMaterial(l.materialId)) ? { meterLastReading: l.lastReading ?? null, meterReading: l.reading === "" ? null : l.reading } : {}) })) }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(String(result?.error || response.statusText));
        alert(`${editInfo.issueNo} updated.`);
        navigate("/material-movement/non-job-issue-master", { replace: true });
      } catch (error) {
        alert(`Could not update: ${(error as Error).message}`);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }
    const noFirm = filledLines.filter((l) => !l.firmId);
    if (noFirm.length) { alert("Pick the Firm in every row."); return; }
    const dupeKey = filledLines.map((l) => `${l.firmId}|${l.materialId}`);
    const dupeAt = dupeKey.findIndex((k, i) => dupeKey.indexOf(k) !== i);
    if (dupeAt >= 0) { alert(`${getMaterial(filledLines[dupeAt].materialId)?.name || "A material"} is added twice for the same firm. Put it in one row.`); return; }
    if (!date || filledLines.length === 0) { if (!filledLines.length) alert("Add at least one item."); return; }
    const firmIds = [...new Set(filledLines.map((l) => String(l.firmId)))];
    const firmLabel = (id: string) => { const f = firms.find((x) => x.id === id); return f ? getFirmDisplayName(f) : id; };

    setIsSubmitting(true);
    try {
      // One issue per firm per date: block firms that already have one.
      const already: string[] = [];
      for (const fid of firmIds) {
        const params = new URLSearchParams({ page: "1", pageSize: "1", date, firmId: fid });
        const r = await fetch(`/api/daily-consumptions?${params.toString()}`, { headers: getDataAuthHeaders(false) });
        const b = await r.json().catch(() => ({}));
        if (Number(b?.total) > 0) already.push(firmLabel(fid));
      }
      if (already.length) { alert(`Daily Consumption already exists on ${date} for: ${already.join(", ")}. Remove those rows or change the date.`); return; }

      const saved: string[] = [];
      for (const fid of firmIds) {
        const response = await fetch("/api/material-issues/daily-upsert", {
          method: "POST",
          headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
          body: JSON.stringify({
            issue: { id: crypto.randomUUID(), firmId: fid, date, issueType: "General", remarks: remarks.trim(), tallyPostingStatus: "Pending", updatedBy: "System User" },
            lines: filledLines.filter((l) => l.firmId === fid).map((line) => {
              const material = getMaterial(line.materialId);
              return { id: crypto.randomUUID(), materialId: line.materialId, qty: Number(Number(line.qty || 0).toFixed(2)), uom: material?.uom || "", updatedBy: "System User", updateTimestamp: new Date().toISOString(), ...(isMeterMaterial(material) ? { meterLastReading: line.lastReading ?? null, meterReading: line.reading === "" ? null : line.reading } : {}) };
            }),
            reelLines: [],
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(`${firmLabel(fid)}: ${String(result?.error || response.statusText || "save failed")}${saved.length ? `\n(Already saved: ${saved.join("; ")})` : ""}`);
        const savedIssue = result?.issue || {};
        saved.push(`${firmLabel(fid)} – Issue No ${savedIssue.issueNo || "-"} / Consumption No ${savedIssue.consumptionTransactionNo || "-"}`);
      }
      setRemarks("");
      setLines([blankLine()]);
      alert(`Daily Consumption saved:\n${saved.join("\n")}`);
      navigate("/material-movement/pending-non-job-issue", { replace: true });
    } catch (error) {
      console.error("Failed to save daily consumption issue:", error);
      alert(`Failed to save daily consumption.\n${(error as Error).message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full min-w-0 max-w-full overflow-hidden bg-white p-6 rounded shadow-sm border border-black text-black">
      <h2 className="text-xl font-bold text-black mb-6 uppercase tracking-tight border-b border-black pb-2">Daily Consumption Form{editInfo ? <span className="ml-2 rounded bg-amber-300 px-2 py-0.5 text-sm">Editing {editInfo.issueNo} · {editInfo.consumptionNo}</span> : null}</h2>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Owner, 15-Dec-2026: Date, Firm, Remarks in one row; Issue No comes on Submit. */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
          <Field label="Date" required>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required disabled={Boolean(editId)} className="w-full border-2 border-black rounded p-2 disabled:bg-slate-100" />
          </Field>

          <Field label="Remarks">
            <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full border-2 border-black rounded p-2" />
          </Field>
        </div>

        <div className="border-t border-black pt-4 space-y-4">
          <h3 className="text-lg font-bold uppercase">Items</h3>
          <div className="flex flex-wrap items-center gap-2 rounded border border-black bg-violet-50 p-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase hover:bg-slate-50">
              <Upload size={14} /> Upload PDF / Photo
              <input type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { readFiles(e.target.files); e.target.value = ""; }} />
            </label>
            {aiFiles.map((f) => (
              <span key={f.id} className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-xs font-bold">
                {f.name}
                <button type="button" onClick={() => setAiFiles((prev) => prev.filter((x) => x.id !== f.id))} className="text-red-600">×</button>
              </span>
            ))}
            <button type="button" onClick={() => void runAi()} disabled={aiBusy || !aiFiles.length} className="inline-flex items-center gap-2 rounded border-2 border-black bg-violet-700 px-3 py-2 text-xs font-black uppercase text-white hover:bg-violet-800 disabled:opacity-50">
              <Sparkles size={14} /> {aiBusy ? "Reading…" : "Read with AI"}
            </button>
          </div>
          <div data-plain-table className="w-full min-w-0 max-w-full overflow-x-auto rounded border-2 border-black">
            <table className="w-full min-w-[860px] table-fixed border-collapse text-sm [&_td_*]:!min-w-0">
              <colgroup>{[4, 10, 33, 9, 9, 10, 6, 7, 8, 4].map((w, k) => <col key={k} style={{ width: `${w}%` }} />)}</colgroup>
              <thead className="bg-slate-100">
                <tr>
                  <th className="border border-black px-2 py-2 text-left text-xs font-black uppercase">Sl</th>
                  <th className="border border-black px-2 py-2 text-left text-xs font-black uppercase">Firm *</th>
                  <th className="border border-black px-2 py-2 text-left text-xs font-black uppercase">Material *</th>
                  <th className="border border-black px-2 py-2 text-left text-xs font-black uppercase">ERP</th>
                  <th className="border border-black px-2 py-2 text-right text-xs font-black uppercase">Stock</th>
                  <th className="border border-black px-2 py-2 text-right text-xs font-black uppercase">Qty *</th>
                  <th className="border border-black px-2 py-2 text-left text-xs font-black uppercase">Unit</th>
                  <th className="border border-black px-2 py-2 text-right text-xs font-black uppercase">Rate</th>
                  <th className="border border-black px-2 py-2 text-right text-xs font-black uppercase">Value</th>
                  <th className="border border-black px-2 py-2 text-center text-xs font-black uppercase">Del</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const material = getMaterial(line.materialId);
                  return (
                    <tr key={line.id} className={!line.materialId && aiNote[line.id] ? "bg-yellow-100" : ""}>
                      <td className="border border-black px-2 py-1">{index + 1}</td>
                      <td className="border border-black px-1 py-1">
                        <select value={line.firmId || ""} disabled={Boolean(editId)} onChange={(e) => updateLine(line.id, { firmId: e.target.value })} className={`w-full rounded border-2 p-[6px] text-xs font-bold ${line.firmId ? "border-black bg-white" : "border-red-600 bg-red-50"}`}>
                          <option value="">Firm…</option>
                          {firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
                        </select>
                      </td>
                      <td className="border border-black px-1 py-1">
                        <div className="w-full min-w-0 max-w-full overflow-hidden break-all text-left [&_*]:!text-left [&_*]:break-all"><Select wrapLabels options={materialOptions} value={line.materialId} onChange={(value) => updateLine(line.id, { materialId: value })} placeholder="Select Material..." onAdd={canAddMaterial ? () => openNewMaterial(line.id) : undefined} /></div>
                        {!line.materialId && aiNote[line.id] ? <div className="mt-1 text-[11px] font-bold text-amber-800">{aiNote[line.id]}</div> : null}
                      </td>
                      <td className="border border-black px-2 py-1 whitespace-nowrap">{String(material?.erpCode ?? "") || "-"}</td>
                      <td className={`border border-black px-2 py-1 text-right font-bold whitespace-nowrap ${(() => { const st = stockFor(line.materialId, line.firmId || ""); return st != null && Number(line.qty || 0) > st ? "bg-red-100 text-red-700" : ""; })()}`} title="Current stock in this firm">{(() => { const st = stockFor(line.materialId, line.firmId || ""); return st == null ? "-" : st.toLocaleString("en-IN"); })()}</td>
                      <td className="border border-black px-1 py-1">
                        {isMeterMaterial(material) ? (
                          <div className="min-w-[150px] space-y-1 text-xs">
                            <div className="font-bold text-slate-600">Last: {line.lastReading == null ? (line.lastReading === null ? "none (first entry)" : "…") : line.lastReading}</div>
                            <input type="number" min={0} step="any" placeholder="Today reading" value={line.reading ?? ""}
                              onChange={(e) => { const reading = e.target.value === "" ? "" as const : parseFloat(e.target.value); const last = Number(line.lastReading ?? reading ?? 0); updateLine(line.id, { reading, qty: reading === "" ? 0 : Math.max(0, Number((Number(reading) - (line.lastReading == null ? Number(reading) : last)).toFixed(2))) }); }}
                              className={`w-full rounded border-2 p-[6px] text-right ${line.reading !== "" && line.reading != null && line.lastReading != null && Number(line.reading) < Number(line.lastReading) ? "border-red-600 bg-red-50" : "border-black"}`} />
                            <div className="font-black">Consumed: {Number(line.qty || 0).toLocaleString("en-IN")}</div>
                          </div>
                        ) : (
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={line.qty ? line.qty : ""}
                          onChange={(e) => updateLine(line.id, { qty: e.target.value === "" ? 0 : parseFloat(e.target.value) })}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (index === lines.length - 1) addRow(); } }}
                          className="w-full rounded border-2 border-black p-[6px] text-right"
                        />
                        )}
                      </td>
                      <td className="border border-black px-2 py-1">{material?.uom || "-"}</td>
                      <td className="border border-black px-2 py-1 text-right whitespace-nowrap" title="Last purchase rate (else opening rate)">{line.materialId && line.firmId ? rateFor(line.materialId, line.firmId).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "-"}</td>
                      <td className="border border-black px-2 py-1 text-right font-bold whitespace-nowrap">{line.materialId && line.firmId && line.qty ? (Number(line.qty) * rateFor(line.materialId, line.firmId)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-"}</td>
                      <td className="border border-black px-2 py-1 text-center">
                        <button type="button" onClick={() => handleRemoveLine(line.id)} className="text-red-600 hover:text-red-800" title="Remove row">
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addRow} className="inline-flex items-center gap-2 rounded bg-black px-4 py-2 text-sm font-bold uppercase text-white hover:bg-slate-800">
            <Plus size={18} /> Add Row
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting || lines.length === 0}
            className="min-w-[180px] bg-indigo-600 text-white px-6 py-3 rounded font-bold hover:bg-indigo-700 disabled:opacity-50"
          >
            {isSubmitting ? <Spinner size={22} className="text-white" /> : "Save"}
          </button>
        </div>
      {newMat ? (
        <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
            <div className="border-b-2 border-black bg-indigo-700 px-4 py-3 text-lg font-black uppercase text-white">New Material</div>
            <div className="space-y-3 p-4">
              <label className="block space-y-1"><span className="text-xs font-black uppercase">Item Name *</span>
                <input value={newMat.name} onChange={(e) => setNewMat({ ...newMat, name: e.target.value })} className="w-full rounded border-2 border-black p-2 uppercase" autoFocus /></label>
              <div className="space-y-1"><span className="text-xs font-black uppercase">Item Group *</span>
                <Select options={materialGroups.filter((g: any) => String(g.name || "").toLowerCase() !== "reel").map((g: any) => ({ value: g.id, label: g.name })).sort((a: any, b: any) => a.label.localeCompare(b.label))} value={newMat.groupId} onChange={(v) => setNewMat({ ...newMat, groupId: v })} placeholder="Select group" /></div>
              <div className="space-y-1"><span className="text-xs font-black uppercase">UOM *</span>
                <Select options={units.filter((u: any) => u.active !== "No").map((u: any) => ({ value: u.name, label: u.name })).sort((a: any, b: any) => a.label.localeCompare(b.label))} value={newMat.uom} onChange={(v) => setNewMat({ ...newMat, uom: v })} placeholder="Select UOM" /></div>
              <label className="block space-y-1"><span className="text-xs font-black uppercase">HSN Code</span>
                <input value={newMat.hsn} onChange={(e) => setNewMat({ ...newMat, hsn: e.target.value })} className="w-full rounded border-2 border-black p-2" /></label>
              <div className="text-xs font-bold text-slate-600">ERP Code (auto): {nextOtherErp()} · Type: Others</div>
            </div>
            <div className="flex justify-end gap-2 border-t-2 border-black p-3">
              <button type="button" onClick={() => setNewMat(null)} className="rounded border-2 border-black bg-white px-4 py-2 text-sm font-black uppercase">Cancel</button>
              <button type="button" disabled={newMat.saving} onClick={() => void saveNewMaterial()} className="rounded border-2 border-black bg-indigo-700 px-4 py-2 text-sm font-black uppercase text-white disabled:opacity-50">{newMat.saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}
      </form>
    </div>
  );
}

function Field({
  label,
  children,
  required = false,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label className="font-bold text-black">
        {label} {required ? <span className="text-red-500">*</span> : null}
      </label>
      {children}
    </div>
  );
}

