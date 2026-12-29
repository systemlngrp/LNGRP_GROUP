import { displayJobNo } from "../lib/jobNumber";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { useMemo, useState, useEffect } from "react";
import { Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { getDataAuthHeaders } from "../hooks/useData";
import { useData } from "../hooks/useData";
import {
  Item,
  Material,
  MaterialIn,
  MaterialInPackingSlip,
  MaterialIssue,
  MaterialIssueLine,
  MaterialIssueReelLine,
  MaterialReturn,
  MaterialReturnLine,
  MaterialReturnReelLine,
  Production,
  Firm,
  MaterialFirmOpening,
} from "../types";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useAuth } from "../auth/AuthContext";
import { generateTransactionNo } from "../lib/serial";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";

import { calculateMaterialIssueAmount, getMaterialLoadedQtyByMaterial, getNonReelAvailableQty, getReturnableReelLinesForJob, resolveMaterialIssueRate, round2 } from "../lib/materialMovement";
import {
  buildProductionCorrugatedSheetUsageMap,
  buildProductionMaterialUsageMap,
  syncProductionWorkflowFromUsage,
} from "../lib/productionMaterialUsage";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { findUnitOneFirm } from "../lib/unitOneFirm";

type ReturnMaterialOption = Material & { isNpdConsumableItem?: boolean; npdSourceId?: string; rate?: number };
type ReturnLineDraft = { id: string; materialId: string; qty: number; uom: string; isReel: boolean; firmId?: string; lastPurchaseRate?: number; openingRate?: number; rate?: number; amount?: number };

function isConsumableNpdItem(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  const normalized = String(value || "").trim().toLowerCase();
  return new Set(["1", "true", "yes", "y", "on"]).has(normalized);
}

export function MaterialReturnForm() {

  const [materials, setMaterials] = useData<Material>("materials", []);
  const [materialGroups] = useData<any>("material-groups", []);
  const [units] = useData<any>("units", []);
  const [settingsRows] = useData<any>("settings", []);
  const { canOpenPage } = useAuth();
  const canAddMaterial = canOpenPage("/masters/materials");
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  // Read-only: receipt lines, firm and date (reel rate, latest purchase rate).
  const [materialIn] = useData<MaterialIn>("material-in", [], { fields: ["lines", "firmId", "timestamp", "date"] });
  const [packingSlips] = useData<MaterialInPackingSlip>("material-in-packing-slips", []);
  const npdItems = useNpdItemsWithoutStock();
  const [productions, setProductions] = useData<Production>("productions", []);
  const [materialIssues] = useData<MaterialIssue>("material-issues", []);
  const [materialIssueLines] = useData<MaterialIssueLine>("material-issue-lines", []);
  const [materialIssueReelLines] = useData<MaterialIssueReelLine>("material-issue-reel-lines", []);
  const [materialReturns, setMaterialReturns] = useData<MaterialReturn>("material-returns", []);
  const [materialReturnLines, setMaterialReturnLines] = useData<MaterialReturnLine>("material-return-lines", []);
  const [materialReturnReelLines, setMaterialReturnReelLines] = useData<MaterialReturnReelLine>("material-return-reel-lines", []);

  const [date, setDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [returnType, setReturnType] = useState<"Job" | "General">("General");
  const [productionId, setProductionId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [currentMaterialId, setCurrentMaterialId] = useState("");
  const [currentQty, setCurrentQty] = useState<number | "">("");
  // Owner, 16-Dec-2026: editable rows like the Daily Consumption Form.
  const blankLine = (firmId = ""): ReturnLineDraft => ({ id: crypto.randomUUID(), materialId: "", qty: 0, uom: "", isReel: false, firmId });
  const [materialFirmOpenings] = useData<MaterialFirmOpening>("material-firm-openings", [], { endpointOverride: "/api/material-firm-openings?firmId=all", firmScope: "all", cacheToLocalStorage: false });
  const [loadingSlipsForStock] = useData<any>("loading_slips", [], { firmScope: "all", fields: ["firmId", "date", "status", "lines"], storageKey: "loading-slips-material-stock" });
  const [lines, setLines] = useState<ReturnLineDraft[]>(() => [blankLine()]);
  const [returnQtyDrafts, setReturnQtyDrafts] = useState<Record<string, Record<string, string>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const unitOneFirm = useMemo(() => findUnitOneFirm(firms), [firms]);

  const jobOptions = useMemo(
    () =>
      productions
        .filter((production) => production.status !== "Cancelled")
        .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
        .map((production) => ({
          value: production.id,
          label: production.transactionNo,
          searchText: `${production.transactionNo} ${displayJobNo(production.transactionNo)} ${production.date ? production.date.split("T")[0] : ""}`,
        })),
    [productions]
  );

  const returnMaterials = useMemo<ReturnMaterialOption[]>(() => {
    if (returnType !== "Job") return materials;

    const existingMaterialIds = new Set(materials.map((material) => String(material.id)));
    const existingMaterialErpKeys = new Set(
      materials
        .map((material) => String(material.erpCode || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const npdConsumableItems: ReturnMaterialOption[] = [];

    npdItems.forEach((item: Item) => {
      if (!isConsumableNpdItem(item.consumable)) return;
      const itemId = String(item.id || "").trim();
      if (!itemId || existingMaterialIds.has(itemId)) return;
      const erpCode = String(item.erp || "").trim().toLowerCase();
      if (erpCode && existingMaterialErpKeys.has(erpCode)) return;
      const syntheticId = `npd:${itemId}`;
      if (npdConsumableItems.some((entry) => String(entry.id) === syntheticId)) return;
      npdConsumableItems.push({
        id: syntheticId,
        type: "Other",
        erpCode: item.erp,
        name: item.name,
        uom: item.uom || "PCS",
        rate: Number(item.rate || 0),
        active: "Yes",
        isNpdConsumableItem: true,
        npdSourceId: itemId,
      });
    });

    return [...materials, ...npdConsumableItems];
  }, [materials, npdItems, returnType]);

  const materialOptions = useMemo(
    () =>
      returnMaterials
        .filter((material) => material.active !== "No")
        .filter((material) => (returnType === "General" ? material.type !== "Reel" : true))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((material) => ({
          value: material.id,
          label: `${material.name}${material.erpCode ? ` (${material.erpCode})` : ""}`,
        })),
    [returnMaterials, returnType]
  );
  const typeOptions = [
    { value: "Job", label: "Against Job" },
    { value: "General", label: "Without Job" },
  ];

  const selectedProduction = productions.find((production) => production.id === productionId);
  const getMaterial = (materialId: string) => returnMaterials.find((material) => material.id === materialId);

  const handleAddLine = () => {
    if (!currentMaterialId) return;
    const material = getMaterial(currentMaterialId);
    if (!material) return;
    const isReel = material.type === "Reel";
    if (isReel && returnType !== "Job") {
      alert("Reels can only be returned against a job.");
      return;
    }
    if (returnType === "Job" && !productionId) {
      alert("Please select a job first.");
      return;
    }

    if (!isReel) {
      const qty = Number(currentQty || 0);
      if (qty <= 0) return;
      const valuation = resolveReturnLineValuation(currentMaterialId, qty);
      setLines((prev) => [...prev, { id: crypto.randomUUID(), materialId: currentMaterialId, qty, uom: material.uom || "", isReel: false, ...valuation }]);
    } else {
      setLines((prev) => [...prev, { id: crypto.randomUUID(), materialId: currentMaterialId, qty: 0, uom: "KG", isReel: true }]);
    }

    setCurrentMaterialId("");
    setCurrentQty("");
  };

  const handleRemoveLine = (lineId: string) => {
    setLines((prev) => prev.filter((line) => line.id !== lineId));
    setReturnQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const getReturnableReels = (materialId: string) =>
    productionId ? getReturnableReelLinesForJob(materialId, productionId, materialIssueReelLines, materialReturnReelLines) : [];

  const getReelInvoiceRate = (packingSlipId: string) => {
    const slip = packingSlips.find((row) => row.id === packingSlipId);
    if (!slip) return 0;
    const receipt = materialIn.find((row) => row.id === slip.materialInId);
    const receiptLine = receipt?.lines.find((row) => row.id === slip.materialLineId);
    const material = getMaterial(slip.materialId);
    return Number(
      slip.openingRate ?? receiptLine?.invoiceRate ?? receiptLine?.poRate ?? receiptLine?.rate ?? material?.openingRate ?? 0
    );
  };

  const resolveReturnLineValuation = (materialId: string, qty: number) => {
    const material = getMaterial(materialId);
    const production = selectedProduction;
    const jobIssueIds = new Set(
      materialIssues
        .filter((issue) => {
          if (returnType !== "Job") return false;
          const issueProductionId = String(issue.productionId || "").trim();
          if (issueProductionId) return issueProductionId === productionId;
          return String(issue.jobNo || "").trim() === String(production?.transactionNo || "").trim();
        })
        .map((issue) => issue.id)
    );
    const issuedLines = materialIssueLines.filter(
      (issueLine) => jobIssueIds.has(issueLine.materialIssueId) && issueLine.materialId === materialId
    );
    const issuedQty = issuedLines.reduce((sum, issueLine) => sum + Number(issueLine.qty || 0), 0);
    const issuedAmount = issuedLines.reduce((sum, issueLine) => {
      const amount = Number(issueLine.amount || 0);
      if (amount > 0) return sum + amount;
      const rate = Number(issueLine.rate || 0);
      return sum + Number(issueLine.qty || 0) * rate;
    }, 0);
    const issueRate = issuedQty > 0 && issuedAmount > 0 ? round2(issuedAmount / issuedQty) : 0;
    if (issueRate > 0) {
      return {
        lastPurchaseRate: issueRate,
        openingRate: round2(Number(material?.openingRate || 0)),
        rate: issueRate,
        amount: calculateMaterialIssueAmount(qty, issueRate),
      };
    }

    const baseValuation = resolveMaterialIssueRate(materialId, materials, materialIn, qty);
    const npdRate = material?.isNpdConsumableItem ? round2(Number(material.rate || 0)) : 0;
    return baseValuation.rate > 0 || npdRate <= 0
      ? baseValuation
      : { ...baseValuation, rate: npdRate, amount: calculateMaterialIssueAmount(qty, npdRate) };
  };

  const updateReturnQty = (lineId: string, materialId: string, packingSlipId: string, value: string) => {
    setReturnQtyDrafts((prev) => {
      const next = {
        ...prev,
        [lineId]: {
          ...(prev[lineId] || {}),
          [packingSlipId]: value,
        },
      };
      const returnableMap = new Map(
        getReturnableReels(materialId).map((line) => [line.packingSlipId, Number(line.weightKg || 0)])
      );
      const totalWeight = Object.entries(next[lineId] || {}).reduce((sum, [id, qty]) => {
        const enteredQty = Number(qty || 0);
        const maxQty = returnableMap.get(id) || 0;
        return sum + Math.min(Math.max(enteredQty, 0), maxQty);
      }, 0);
      setLines((old) => old.map((line) => (line.id === lineId ? { ...line, qty: totalWeight } : line)));
      return next;
    });
  };

  const addRow = () => setLines((prev) => [...prev, blankLine(prev[prev.length - 1]?.firmId || "")]);
  // Current stock of a material in a firm (opening + receipts - issues + returns - loaded).
  const stockFor = (materialId: string, firmId: string) => {
    if (!materialId || !firmId) return null;
    const fIn = materialIn.filter((e) => String(e.firmId || "").trim() === firmId);
    const issueIds = new Set(materialIssues.filter((i) => String(i.firmId || "").trim() === firmId).map((i) => i.id));
    const retIds = new Set(materialReturns.filter((r) => String(r.firmId || "").trim() === firmId).map((r) => r.id));
    const opening = materialFirmOpenings.find((o) => o.materialId === materialId && String(o.firmId || "").trim() === firmId)?.openingQty;
    const loaded = getMaterialLoadedQtyByMaterial(loadingSlipsForStock, { firmId }).get(String(materialId))?.get(firmId) || 0;
    return round2(Math.max(0, getNonReelAvailableQty(materialId, fIn, materialIssueLines.filter((l) => issueIds.has(l.materialIssueId)), materialReturnLines.filter((l) => retIds.has(l.materialReturnId)), opening) - loaded));
  };
  // Owner, 15-Dec-2026: "+" next to Material creates a new (Other) material in Material Master and selects it.
  const [newMat, setNewMat] = useState<null | { lineId: string; name: string; groupId: string; uom: string; hsn: string; saving: boolean }>(null);
  const npdNameItems = useNpdItemNames();
  const npdErpSet = useMemo(() => new Set((npdNameItems as any[]).map((item) => String(item.erp || "").trim()).filter(Boolean)), [npdNameItems]);
  const nextOtherErp = () => {
    const start = Math.max(1, Number(settingsRows[0]?.otherMaterialErpStartNumber) || 1);
    const highest = materials.filter((m) => m.type !== "Reel").reduce((max, m) => (/^\d{8}$/.test(String(m.erpCode || "").trim()) ? Math.max(max, Number(m.erpCode)) : max), 0);
    // Owner, 29-Dec-2026: skip ERPs an NPD item already uses (same 8-digit range).
    let next = Math.max(start, highest + 1);
    while (npdErpSet.has(String(next).padStart(8, "0"))) next += 1;
    return String(next).padStart(8, "0");
  };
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
      setLines((prev) => prev.map((l) => (l.id === newMat.lineId ? { ...l, materialId: id, uom: newMat.uom, isReel: false } : l)));
      setNewMat(null);
    } catch (error) {
      alert(`Could not save the material: ${(error as Error).message}`);
      setNewMat((cur) => (cur ? { ...cur, saving: false } : cur));
    }
  };
  const pickRowMaterial = (lineId: string, materialId: string) => {
    const material = getMaterial(materialId);
    if (material?.type === "Reel") {
      if (returnType !== "Job") { alert("Reels can only be returned against a job."); return; }
      if (!productionId) { alert("Please select a job first."); return; }
      setLines((prev) => prev.map((l) => (l.id === lineId ? { ...l, materialId, qty: 0, uom: "KG", isReel: true, firmId: unitOneFirm?.id || l.firmId } : l)));
      return;
    }
    setLines((prev) => prev.map((l) => (l.id === lineId ? { ...l, materialId, uom: material?.uom || "", isReel: false } : l)));
  };
  const setRowQty = (lineId: string, qty: number) => setLines((prev) => prev.map((l) => (l.id === lineId ? { ...l, qty } : l)));
  const removeRow = (lineId: string) => setLines((prev) => { const next = prev.filter((l) => l.id !== lineId); return next.length ? next : [blankLine()]; });

  // AI read of return slip photos / PDFs (reels skipped).
  const [aiFiles, setAiFiles] = useState<Array<{ id: string; name: string; mimeType: string; base64: string }>>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<Record<string, string>>({});
  const aiDateOk = (d: unknown) => { const v = String(d || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const diff = (Date.now() - new Date(`${v}T00:00:00`).getTime()) / 86400000; return diff >= -1 && diff <= 60; };
  const aiNorm = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const aiReadFiles = (files?: FileList | null) => {
    Array.from(files || []).slice(0, Math.max(0, 8 - aiFiles.length)).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => setAiFiles((prev) => [...prev, { id: crypto.randomUUID(), name: file.name, mimeType: file.type || "application/octet-stream", base64: String(reader.result || "") }].slice(0, 8));
      reader.readAsDataURL(file);
    });
  };
  const aiMatch = (name: string, erp: string) => {
    const allowed = new Set(materialOptions.map((o: any) => String(o.value)));
    const pool = materials.filter((m) => allowed.has(String(m.id)) && m.type !== "Reel");
    if (erp) { const byErp = pool.find((m) => aiNorm(m.erpCode) === aiNorm(erp)); if (byErp) return byErp; }
    const n = aiNorm(name);
    if (!n) return undefined;
    const exact = pool.find((m) => aiNorm(m.name) === n);
    if (exact) return exact;
    const contains = pool.filter((m) => { const mn = aiNorm(m.name); return mn && (mn.includes(n) || n.includes(mn)); });
    if (contains.length === 1) return contains[0];
    const words = String(name).toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 1);
    let best: Material | undefined; let bestScore = 0;
    pool.forEach((m) => { const mw = String(m.name).toUpperCase(); const score = words.filter((w) => mw.includes(w)).length / Math.max(words.length, 1); if (score > bestScore) { bestScore = score; best = m; } });
    return bestScore >= 0.75 ? best : undefined;
  };
  const runAiRead = async () => {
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
      if (aiDateOk(draft.date)) setDate(String(draft.date));
      if (returnType === "Job" && draft.jobNo && !productionId) {
        const want = aiNorm(String(draft.jobNo).split("/").pop());
        const job = productions.find((p) => aiNorm(String(p.transactionNo || "").split("/").pop()) === want);
        if (job) setProductionId(job.id);
      }
      if (!remarks.trim()) setRemarks(`AI read: ${aiFiles.map((f) => f.name).join(", ")}`.slice(0, 250));
      const notes: Record<string, string> = {};
      let added = 0; let unmatched = 0; let reels = 0;
      setLines((prev) => {
        const next = prev.filter((l) => l.materialId || Number(l.qty || 0) > 0).map((l) => ({ ...l }));
        const aiFirm = prev[prev.length - 1]?.firmId || "";
        (Array.isArray(draft.lines) ? draft.lines : []).forEach((row: any) => {
          const qty = Number(row?.qty || 0);
          if (row?.isReel) { reels += 1; return; }
          if (!(qty > 0)) return;
          const m = aiMatch(String(row?.itemName || ""), String(row?.erpCode || ""));
          if (m) {
            const same = next.find((l) => l.materialId === m.id && !l.isReel);
            if (same) same.qty = round2(Number(same.qty || 0) + qty); else next.push({ id: crypto.randomUUID(), materialId: m.id, qty, uom: m.uom || "", isReel: false, firmId: aiFirm });
            added += 1;
          } else {
            const id = crypto.randomUUID();
            notes[id] = `AI read: "${String(row?.itemName || "").trim()}"${row?.uom ? ` (${row.uom})` : ""} – pick the material`;
            next.push({ id, materialId: "", qty, uom: "", isReel: false, firmId: aiFirm });
            unmatched += 1;
          }
        });
        return next.length ? next : [blankLine()];
      });
      setAiNote((prev) => ({ ...prev, ...notes }));
      window.setTimeout(() => alert(`AI read done. Added: ${added}.${unmatched ? ` ${unmatched} need a material picked (yellow rows).` : ""}${reels ? ` Reels skipped: ${reels} (return reels by picking the reel material against the job).` : ""}`), 0);
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setAiBusy(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const half = lines.filter((l) => !l.isReel && ((l.materialId && !(Number(l.qty || 0) > 0)) || (!l.materialId && Number(l.qty || 0) > 0)));
    if (half.length) { alert("Every row needs both Material and Qty (or remove the row)."); return; }
    const filled = lines.filter((l) => l.materialId && (l.isReel || Number(l.qty || 0) > 0));
    const ids = filled.map((l) => `${l.isReel ? "reel" : l.firmId}|${l.materialId}`);
    const dupAt = ids.findIndex((id, i) => ids.indexOf(id) !== i);
    if (dupAt >= 0) { alert(`${getMaterial(filled[dupAt].materialId)?.name || "A material"} is added twice for the same firm. Put it in one row.`); return; }
    if (!filled.length) { alert("Add at least one item."); return; }
    if (filled.some((l) => !l.isReel && !l.firmId)) { alert("Pick the Firm in every row."); return; }
    // value non-reel rows now (qty may have been typed in the row)
    const lines_ = filled.map((l) => (l.isReel ? l : { ...l, uom: l.uom || getMaterial(l.materialId)?.uom || "", ...resolveReturnLineValuation(l.materialId, Number(l.qty || 0)) }));
    return submitLines(lines_);
  };
  const submitLines = async (lines: ReturnLineDraft[]) => {
    if (!date || lines.length === 0) return;
    if (returnType === "Job" && !productionId) return;

    for (const line of lines) {
      if (line.isReel) {
        const drafts = returnQtyDrafts[line.id] || {};
        const selectedEntries = Object.entries(drafts).filter(([, qty]) => Number(qty || 0) > 0);
        if (selectedEntries.length === 0) {
          alert("Please enter return quantity for at least one issued reel in each reel return line.");
          return;
        }
        const issuedMap = new Map(getReturnableReels(line.materialId).map((row) => [row.packingSlipId, Number(row.weightKg || 0)]));
        const invalidQty = selectedEntries.find(([packingSlipId, qty]) => {
          const returnQty = Number(qty || 0);
          const issuedQty = issuedMap.get(packingSlipId) || 0;
          return returnQty <= 0 || returnQty > issuedQty;
        });
        if (invalidQty) {
          alert("Return quantity cannot be more than issued weight for a reel.");
          return;
        }
      } else if (Number(line.qty || 0) <= 0) {
        alert("Return quantity must be greater than 0.");
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (lines.some((line) => line.isReel) && !unitOneFirm) {
        alert("Unit-I is not configured in Firm Master. Reel returns cannot be saved.");
        return;
      }
      const timestamp = new Date().toISOString();
      // Owner, 16-Dec-2026: one return per firm (reels always Unit-I).
      const firmOf = (line: ReturnLineDraft) => (line.isReel ? String(unitOneFirm?.id || "") : String(line.firmId || ""));
      const firmGroups = [...new Set(lines.map(firmOf))];
      const knownNos = materialReturns.map((row) => ({ transactionNo: row.returnNo, date: row.date }));
      const entries: MaterialReturn[] = [];
      const entryIdByFirm = new Map<string, string>();
      firmGroups.forEach((fid) => {
        const returnNo = generateTransactionNo("MRT", knownNos, date);
        knownNos.push({ transactionNo: returnNo, date });
        const id = crypto.randomUUID();
        entryIdByFirm.set(fid, id);
        entries.push({
          id, firmId: fid || undefined, firmName: undefined, returnNo, date, returnType,
          productionId: returnType === "Job" ? productionId : undefined,
          jobNo: returnType === "Job" ? (selectedProduction?.transactionNo || "") : undefined,
          remarks: remarks.trim() || undefined, updatedBy: "System User", updateTimestamp: timestamp,
        });
      });
      const entry = entries[0];

      const nextLines: MaterialReturnLine[] = [];
      const nextReelLines: MaterialReturnReelLine[] = [];

      lines.forEach((line) => {
        const returnId = entryIdByFirm.get(firmOf(line)) || entry.id;
        const returnLineId = crypto.randomUUID();
        const savedQty = round2(Number(line.qty || 0));
        let savedRate = round2(Number(line.rate || 0));
        let savedAmount = calculateMaterialIssueAmount(savedQty, savedRate);
        let savedLastPurchaseRate = round2(Number(line.lastPurchaseRate || 0));
        const savedOpeningRate = round2(Number(line.openingRate || getMaterial(line.materialId)?.openingRate || 0));

        if (line.isReel) {
          const drafts = returnQtyDrafts[line.id] || {};
          const reelAmount = getReturnableReels(line.materialId)
            .filter((reelLine) => Number(drafts[reelLine.packingSlipId] || 0) > 0)
            .reduce(
              (sum, reelLine) =>
                sum + Number(drafts[reelLine.packingSlipId] || 0) * getReelInvoiceRate(reelLine.packingSlipId),
              0
            );
          savedAmount = round2(reelAmount);
          savedRate = savedQty > 0 ? round2(savedAmount / savedQty) : 0;
          savedLastPurchaseRate = savedRate;
        }

        nextLines.push({
          id: returnLineId,
          materialReturnId: returnId,
          materialId: line.materialId,
          qty: savedQty,
          uom: line.uom,
          lastPurchaseRate: savedLastPurchaseRate,
          openingRate: savedOpeningRate,
          rate: savedRate,
          amount: savedAmount,
          updatedBy: "System User",
          updateTimestamp: timestamp,
        });

        if (line.isReel) {
          const drafts = returnQtyDrafts[line.id] || {};
          getReturnableReels(line.materialId)
            .filter((reelLine) => Number(drafts[reelLine.packingSlipId] || 0) > 0)
            .forEach((reelLine) => {
              nextReelLines.push({
                id: crypto.randomUUID(),
                materialReturnId: returnId,
                materialReturnLineId: returnLineId,
                materialId: line.materialId,
                packingSlipId: reelLine.packingSlipId,
                ourReelNo: reelLine.ourReelNo,
                weightKg: Number(drafts[reelLine.packingSlipId] || 0),
                productionId,
                jobNo: selectedProduction?.transactionNo || "",
                updatedBy: "System User",
                updateTimestamp: timestamp,
              });
            });
        }
      });

      await setMaterialReturns([...entries, ...materialReturns]);
      await setMaterialReturnLines([...materialReturnLines, ...nextLines]);
      if (nextReelLines.length > 0) {
        await setMaterialReturnReelLines([...materialReturnReelLines, ...nextReelLines]);
      }
      if (returnType === "Job" && productionId) {
        const nextMaterialReturns = [...entries, ...materialReturns];
        const nextReturnLines = [...materialReturnLines, ...nextLines];
        const usageMap = buildProductionMaterialUsageMap(
          materialIssues,
          materialIssueLines,
          nextMaterialReturns,
          nextReturnLines,
          materialIssueReelLines,
          [...materialReturnReelLines, ...nextReelLines]
        );
        const corrugatedSheetUsageMap = buildProductionCorrugatedSheetUsageMap(
          materials,
          materialIssues,
          materialIssueLines,
          nextMaterialReturns,
          nextReturnLines
        );
        const netUsage = usageMap.get(productionId) || 0;
        const hasCorrugatedSheetUsage = Number(corrugatedSheetUsageMap.get(productionId) || 0) > 0;
        await setProductions((prev) =>
          prev.map((production) =>
            production.id === productionId
              ? syncProductionWorkflowFromUsage(production, netUsage, timestamp, hasCorrugatedSheetUsage)
              : production
          )
        );
      }

      setDate(new Date().toISOString().split("T")[0]);
      setReturnType("General");
      setProductionId("");
      setRemarks("");
      setLines([blankLine()]);
      setAiNote({});
      setLines([]);
      setReturnQtyDrafts({});
      alert(`Material Return saved: ${entries.map((e) => `${e.returnNo} (${firms.find((f) => f.id === e.firmId)?.firmName || "-"})`).join(", ")}`);
    } catch (error) {
      console.error("Failed to save material return:", error);
      alert("Failed to save material return.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>

      <div className="bg-white p-4 md:p-6 rounded shadow-sm border border-black text-black">
      <div className="mb-4 border-b border-black pb-2"><h2 className="text-xl font-bold uppercase tracking-tight text-black">Material Return Form</h2></div>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[200px_auto_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="Date" required>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="w-full border-2 border-black rounded p-2" />
          </Field>
          <Field label="Return Type" required>
            <div className="flex flex-wrap gap-2">
              {typeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setReturnType(option.value === "Job" ? "Job" : "General")}
                  className={`rounded-md border-2 px-3 py-2 text-sm font-bold ${returnType === option.value ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black"}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </Field>
          {returnType === "Job" ? (
            <Field label="Job No." required>
              <Select options={jobOptions} value={productionId} onChange={setProductionId} required placeholder="Select Job..." />
            </Field>
          ) : null}
          <Field label="Remarks">
            <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full border-2 border-black rounded p-2" />
          </Field>
        </div>

        <div className="border-t border-black pt-4 space-y-4">
          <h3 className="text-lg font-bold uppercase">Items</h3>
          <div className="flex flex-wrap items-center gap-2 rounded border border-black bg-violet-50 p-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded border-2 border-black bg-white px-3 py-2 text-xs font-black uppercase hover:bg-slate-50">
              <Upload size={14} /> Upload PDF / Photo
              <input type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { aiReadFiles(e.target.files); e.target.value = ""; }} />
            </label>
            {aiFiles.map((f) => (
              <span key={f.id} className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-xs font-bold">{f.name}<button type="button" onClick={() => setAiFiles((prev) => prev.filter((x) => x.id !== f.id))} className="text-red-600">×</button></span>
            ))}
            <button type="button" onClick={() => void runAiRead()} disabled={aiBusy || !aiFiles.length} className="inline-flex items-center gap-2 rounded border-2 border-black bg-violet-700 px-3 py-2 text-xs font-black uppercase text-white hover:bg-violet-800 disabled:opacity-50">
              <Sparkles size={14} /> {aiBusy ? "Reading…" : "Read with AI"}
            </button>
          </div>
          <div className="rounded border-2 border-black">
            <table className="w-full table-fixed border-collapse text-sm">
              <thead className="bg-slate-100">
                <tr>
                  <th className="w-[4%] border border-black px-2 py-2 text-left text-xs font-black uppercase">Sl</th>
                  <th className="w-[11%] border border-black px-2 py-2 text-left text-xs font-black uppercase">Firm *</th>
                  <th className="w-[35%] border border-black px-2 py-2 text-left text-xs font-black uppercase">Material *</th>
                  <th className="w-[9%] border border-black px-2 py-2 text-left text-xs font-black uppercase">ERP</th>
                  <th className="w-[9%] border border-black px-2 py-2 text-right text-xs font-black uppercase">Stock</th>
                  <th className="w-[11%] border border-black px-2 py-2 text-right text-xs font-black uppercase">Qty *</th>
                  <th className="w-[6%] border border-black px-2 py-2 text-left text-xs font-black uppercase">Unit</th>
                  <th className="w-[10%] border border-black px-2 py-2 text-right text-xs font-black uppercase">Rate</th>
                  <th className="w-[5%] border border-black px-2 py-2 text-center text-xs font-black uppercase">Del</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const material = getMaterial(line.materialId);
                  return (
                    <tr key={line.id} className={!line.materialId && aiNote[line.id] ? "bg-yellow-100" : ""}>
                      <td className="border border-black px-2 py-1">{index + 1}</td>
                      <td className="border border-black px-1 py-1">
                        {line.isReel ? <span className="text-xs font-bold">{unitOneFirm ? getFirmDisplayName(unitOneFirm) : "Unit-I"}</span> : (
                          <select value={line.firmId || ""} onChange={(e) => setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, firmId: e.target.value } : l)))} className={`w-full rounded border-2 p-[6px] text-xs font-bold ${line.firmId ? "border-black bg-white" : "border-red-600 bg-red-50"}`}>
                            <option value="">Firm…</option>
                            {firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="border border-black px-1 py-1">
                        <div className="w-full min-w-0 text-left [&_*]:!text-left"><Select wrapLabels options={materialOptions} value={line.materialId} onChange={(v) => pickRowMaterial(line.id, v)} placeholder="Select Material..." onAdd={canAddMaterial ? () => openNewMaterial(line.id) : undefined} /></div>
                        {!line.materialId && aiNote[line.id] ? <div className="mt-1 text-[11px] font-bold text-amber-800">{aiNote[line.id]}</div> : null}
                      </td>
                      <td className="border border-black px-2 py-1 whitespace-nowrap">{String(material?.erpCode ?? "") || "-"}</td>
                      <td className="border border-black px-2 py-1 text-right font-bold">{(() => { if (line.isReel || !line.materialId || !line.firmId) return "-"; const st = stockFor(line.materialId, line.firmId); return st == null ? "-" : st.toLocaleString("en-IN"); })()}</td>
                      <td className="border border-black px-1 py-1">
                        {line.isReel ? <span className="block text-right text-xs font-bold text-slate-600">{line.qty.toFixed(2)} KG (reels below)</span> : (
                          <input type="number" min={0} step="any" value={line.qty ? line.qty : ""} onChange={(e) => setRowQty(line.id, e.target.value === "" ? 0 : parseFloat(e.target.value))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (index === lines.length - 1) addRow(); } }} className="w-full rounded border-2 border-black p-[6px] text-right" />
                        )}
                      </td>
                      <td className="border border-black px-2 py-1">{line.isReel ? "KG" : (material?.uom || "-")}</td>
                      <td className="border border-black px-2 py-1 text-right">{(() => { if (line.isReel || !line.materialId) return "-"; const v = resolveReturnLineValuation(line.materialId, Number(line.qty || 0) || 1); const amt = round2(Number(line.qty || 0) * Number(v.rate || 0)); return <><div className="font-bold">{Number(v.rate || 0).toFixed(2)}</div>{line.qty ? <div className="text-[10px] text-slate-500">₹{amt.toLocaleString("en-IN")}</div> : null}</>; })()}</td>
                      <td className="border border-black px-2 py-1 text-center">
                        <button type="button" onClick={() => removeRow(line.id)} className="text-red-600 hover:text-red-800" title="Remove row"><Trash2 size={16} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={addRow} className="inline-flex items-center gap-2 rounded bg-black px-4 py-2 text-sm font-bold uppercase text-white hover:bg-slate-800"><Plus size={18} /> Add Row</button>
          </div>

          {lines.filter((l) => l.isReel && l.materialId).length === 0 ? null : (
            <div className="space-y-4">
              {lines.filter((l) => l.isReel && l.materialId).map((line) => {
                const material = getMaterial(line.materialId);
                const returnableReels = line.isReel ? getReturnableReels(line.materialId) : [];
                const draftQtys = returnQtyDrafts[line.id] || {};
                return (
                  <div key={line.id} className="rounded-md border-2 border-black p-3 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-black">{material?.name || 'Unknown Material'}</div>
                        <div className="text-xs text-slate-500">{line.isReel ? `Selected Weight: ${line.qty.toFixed(2)} KG` : `Return Qty: ${line.qty} ${line.uom}`}</div>
                      </div>
                      <div>
                        <button type="button" onClick={() => handleRemoveLine(line.id)} title="Remove Line" aria-label="Remove Line" className="inline-flex h-8 w-8 items-center justify-center rounded-md border-2 border-red-600 bg-white text-red-600">
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    {line.isReel ? (
                      <div className="overflow-x-auto">
                        <table className="min-w-full border-collapse border border-black">
                          <thead className="sticky top-0 z-30 bg-slate-100">
                            <tr>
                              {["Our Reel No.", "Issued Weight KG", "Return Qty KG"].map((heading) => (
                                <th key={heading} className="border border-black px-3 py-2 text-left text-xs font-bold uppercase">{heading}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {returnableReels.length === 0 ? (
                              <tr>
                                <td colSpan={3} className="h-12 border border-black" aria-label="No records" />
                              </tr>
                            ) : (
                              returnableReels.map((reelLine) => (
                                <tr key={`${reelLine.packingSlipId}-${reelLine.productionId}`}>
                                  <td className="border border-black px-3 py-2 text-sm">{reelLine.ourReelNo}</td>
                                  <td className="border border-black px-3 py-2 text-right text-sm">{Number(Number(reelLine.weightKg || 0).toFixed(2)).toLocaleString()}</td>
                                  <td className="border border-black px-3 py-2 text-sm">
                                    <input
                                      type="number"
                                      min="0"
                                      max={Number(reelLine.weightKg || 0)}
                                      step="0.01"
                                      value={draftQtys[reelLine.packingSlipId] || ""}
                                      onChange={(e) => updateReturnQty(line.id, line.materialId, reelLine.packingSlipId, e.target.value)}
                                      className="w-28 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                                    />
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={isSubmitting} className="w-full bg-black text-white px-6 py-3 rounded font-black uppercase tracking-widest text-sm hover:bg-slate-800 disabled:opacity-30 md:w-auto md:min-w-[150px]">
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
    </>
  );
}

function Field({ label, children, required = false, className = "" }: { label: string; children: React.ReactNode; required?: boolean; className?: string }) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label className="font-bold text-black">
        {label} {required ? <span className="text-red-500">*</span> : null}
      </label>
      {children}
    </div>
  );
}

