import { displayJobNo } from "../lib/jobNumber";
import { useDeferredValue, useMemo, useState, useEffect, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { Camera, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import {
  Material,
  MaterialIn,
  MaterialInPackingSlip,
  MaterialIssue,
  MaterialIssueLine,
  MaterialIssueReelLine,
  MaterialReturnLine,
  MaterialReturn,
  MaterialReturnReelLine,
  Firm,
  MaterialFirmOpening,
  Production,
  Setting,
} from "../types";
import { generateTransactionNo } from "../lib/serial";
import { formatDate } from "../lib/utils";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";

import { useStockCorrections } from "../hooks/useStockCorrections";
import { calculateMaterialIssueAmount, getAllAvailableReelPackingSlips, getMaterialLoadedQtyByMaterial, getAvailableReelPackingSlips, getNonReelAvailableQty, resolveMaterialIssueRate, round2 } from "../lib/materialMovement";
import {
  buildProductionCorrugatedSheetUsageMap,
  buildProductionMaterialUsageMap,
  isCorrugatedSheetMaterial,
  syncProductionWorkflowFromUsage,
} from "../lib/productionMaterialUsage";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { findUnitOneFirm } from "../lib/unitOneFirm";
import { findUnitTwoFirm } from "../lib/unitTwoFirm";
import { isAutoProductionInterFirmIssue } from "../lib/materialIssueClassification";
import { ScannerTorch } from "../components/ScannerTorch";

type IssueMaterialOption = Material & { isFgPurchaseItem?: boolean; isNpdConsumableItem?: boolean; npdSourceId?: string; rate?: number };

type ParsedQrPayload = {
  reelNo: string;
  weight: number | null;
};

function parsePositiveWeight(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const match = value.trim().match(/([0-9]+(?:\.[0-9]+)?)/);
    if (!match) return null;
    const num = Number(match[1]);
    return Number.isFinite(num) && num > 0 ? round2(num) : null;
  }
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? round2(num) : null;
}

function parseQrPayload(rawValue: string): ParsedQrPayload {
  const text = String(rawValue || "").trim();
  if (!text) return { reelNo: "", weight: null };

  const reelKeys = ["reelNo", "reel", "ourReelNo", "reel_no", "reelno"];
  const weightKeys = ["weight", "physicalWeight", "availableWeight", "availableWeightKg", "weightKg", "wt", "kg"];

  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const reelNo = String(
        reelKeys.map((key) => parsed?.[key]).find((value) => typeof value === "string" && String(value).trim()) || ""
      ).trim();
      const weight = parsePositiveWeight(
        weightKeys.map((key) => parsed?.[key]).find((value) => value !== undefined && value !== null && String(value).trim() !== "")
      );
      if (reelNo) return { reelNo, weight };
    } catch {
      // Fall through to loose text parsing.
    }
  }

  const reelByLabel = text.match(/(?:reel\s*no|our\s*reel\s*no|reel_no|reelno)\s*[:=]\s*([^|,;\n]+)/i);
  const weightByLabel = text.match(/(?:weight|physical\s*weight|available\s*weight|weightkg|wt|kg)\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (reelByLabel?.[1]) return { reelNo: reelByLabel[1].trim(), weight: parsePositiveWeight(weightByLabel?.[1]) };

  const delimited = text.match(/^\s*([^|,;\n]+)\s*[|,;]\s*([0-9]+(?:\.[0-9]+)?)(?:\s*kg)?\s*$/i);
  if (delimited?.[1]) return { reelNo: delimited[1].trim(), weight: parsePositiveWeight(delimited[2]) };

  const weightByKgSuffix = text.match(/([0-9]+(?:\.[0-9]+)?)\s*kg/i);
  return { reelNo: text, weight: parsePositiveWeight(weightByKgSuffix?.[1]) };
}
type IssueLineDraft = {
  id: string;
  materialId: string;
  qty: number;
  uom: string;
  isReel: boolean;
  lastPurchaseRate?: number;
  openingRate?: number;
  rate?: number;
  amount?: number;
};

function normalizeDate(value?: string | null) {
  return String(value || "").slice(0, 10);
}

function normalizeText(value?: string | number | null) {
  return String(value || "").trim().toLowerCase();
}

function isWithoutJobIssue(issueType?: string) {
  const t = String(issueType || "").trim().toLowerCase();
  return t === "general" || t === "without job" || t === "withoutjob" || t === "without_job";
}

function isConsumableNpdItem(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;

  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return false;

  const truthyValues = new Set(["1", "true", "yes", "y", "on"]);
  return truthyValues.has(normalized);
}

function formatMoney(value?: number) {
  return Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function MaterialIssueForm() {
  const stopScanner = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const closeScanner = () => {
    stopScanner();
    setIsScannerOpen(false);
    lastScannedCodeRef.current = "";
    lastScannedAtRef.current = 0;
  };

  useEffect(() => stopScanner, []);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [materials] = useData<Material>("materials", [], { firmScope: "all" });
  const [settings] = useData<Setting>("settings", []);
  const ourReelNoStartNumber = settings[0]?.ourReelNoStartNumber || 1;
  // Read-only: receipt lines, firm, type and date (stock, rates, FG options).
  const [materialIn] = useData<MaterialIn>("material-in", [], { firmScope: "all", fields: ["lines", "firmId", "mrrType", "timestamp", "date"] });
  const [materialFirmOpenings] = useData<MaterialFirmOpening>("material-firm-openings", [], {
    endpointOverride: "/api/material-firm-openings?firmId=all",
    firmScope: "all",
    cacheToLocalStorage: false,
  });
  const [packingSlips, , packingSlipsLoading, { progress: packingSlipsProgress }] = useData<MaterialInPackingSlip>("material-in-packing-slips", [], { firmScope: "all", cacheToLocalStorage: false });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [productions, setProductions] = useData<Production>("productions", [], { firmScope: "all" });
  const [materialIssues, setMaterialIssues, , { refresh: refreshMaterialIssues }] = useData<MaterialIssue>("material-issues", [], { firmScope: "all" });
  const [materialIssueLines, setMaterialIssueLines, , { refresh: refreshMaterialIssueLines }] = useData<MaterialIssueLine>("material-issue-lines", [], { firmScope: "all" });
  const [materialIssueReelLines, setMaterialIssueReelLines, issueReelLinesLoading, { refresh: refreshMaterialIssueReelLines, progress: issueReelLinesProgress }] = useData<MaterialIssueReelLine>("material-issue-reel-lines", []);
  const [materialReturns] = useData<MaterialReturn>("material-returns", [], { firmScope: "all" });
  const [materialReturnLines] = useData<MaterialReturnLine>("material-return-lines", [], { firmScope: "all" });
  const [loadingSlipsForStock] = useData<any>("loading_slips", [], { firmScope: "all", fields: ["firmId", "date", "status", "lines"], storageKey: "loading-slips-material-stock" });
  const [materialReturnReelLines, , returnReelLinesLoading, { progress: returnReelLinesProgress }] = useData<MaterialReturnReelLine>("material-return-reel-lines", []);
  // Only id, ERP, name, UOM, rate and consumable are used here: the NPD name
  // list has them without waiting for the firm-wise stock calculation.
  const npdItems = useNpdItemNames();

  const unitOneFirm = useMemo(() => findUnitOneFirm(firms), [firms]);
  const unitTwoFirm = useMemo(() => findUnitTwoFirm(firms), [firms]);
  const requestedFirmId = String(searchParams.get("firmId") || "").trim();
  const requestedFirm = useMemo(() => firms.find((firm) => firm.id === requestedFirmId) || null, [firms, requestedFirmId]);
  const issuePackingSlips = useMemo(
    () => packingSlips.filter((slip) => String(slip.firmId || "") === String(unitOneFirm?.id || "")),
    [packingSlips, unitOneFirm?.id]
  );

  const requestedDate = normalizeDate(searchParams.get("date"));
  const lockDate = searchParams.get("lockDate") === "1";
  const lockIssueType = searchParams.get("lockIssueType") === "1";
  const requestedIssueTypeRaw = String(searchParams.get("issueType") || "").trim();
  const materialFilter = String(searchParams.get("materialFilter") || "").trim().toLowerCase();
  const isCorrugatedSheetOnly = materialFilter === "corrugated-sheet";

  const [date, setDate] = useState(() => requestedDate || new Date().toISOString().split("T")[0]);
  const requestedProductionId = searchParams.get("productionId") || "";
  const [issueType, setIssueType] = useState<MaterialIssue["issueType"]>(() => {
    if (requestedProductionId) return "Job";
    if (requestedIssueTypeRaw && isWithoutJobIssue(requestedIssueTypeRaw)) return "Without Job";
    return "Without Job";
  });
  const issueFirmId = isWithoutJobIssue(issueType)
    ? requestedFirmId || String(unitTwoFirm?.id || "")
    : String(unitTwoFirm?.id || "");
  const firmMaterialIn = useMemo(
    () => materialIn.filter((entry) => String(entry.firmId || "").trim() === issueFirmId),
    [issueFirmId, materialIn]
  );
  const firmIssueIds = useMemo(
    () => new Set(materialIssues.filter((issue) => String(issue.firmId || "").trim() === issueFirmId).map((issue) => issue.id)),
    [issueFirmId, materialIssues]
  );
  const firmReturnIds = useMemo(
    () => new Set(materialReturns.filter((entry) => String(entry.firmId || "").trim() === issueFirmId).map((entry) => entry.id)),
    [issueFirmId, materialReturns]
  );
  const firmMaterialIssueLines = useMemo(
    () => materialIssueLines.filter((line) => firmIssueIds.has(line.materialIssueId)),
    [firmIssueIds, materialIssueLines]
  );
  const firmMaterialReturnLines = useMemo(
    () => materialReturnLines.filter((line) => firmReturnIds.has(line.materialReturnId)),
    [firmReturnIds, materialReturnLines]
  );
  const [productionId, setProductionId] = useState(requestedProductionId);
  const [remarks, setRemarks] = useState("");
  const [currentMaterialId, setCurrentMaterialId] = useState("");
  const [currentQty, setCurrentQty] = useState<number | "">("");
  const [lines, setLines] = useState<IssueLineDraft[]>([]);
  const [selectedReels, setSelectedReels] = useState<Record<string, string[]>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isProcessingScan, setIsProcessingScan] = useState(false);
  const [scannerMessage, setScannerMessage] = useState("");
  const [scannerMessageType, setScannerMessageType] = useState<"success" | "error">("success");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const lastScannedCodeRef = useRef("");
  const lastScannedAtRef = useRef(0);

  const generalIssuesForDate = useMemo(() => {
    const selected = String(date || "").trim();
    const dailyFirmId = requestedFirmId || String(unitTwoFirm?.id || "");
    if (!selected) return [];
    return materialIssues
      .filter((issue) => !isAutoProductionInterFirmIssue(issue) && isWithoutJobIssue(issue.issueType) && normalizeDate(issue.date) === selected && String(issue.firmId || "") === dailyFirmId)
      .slice()
      .sort((a, b) => {
        const timeA = new Date(a.updateTimestamp || a.date || 0).getTime();
        const timeB = new Date(b.updateTimestamp || b.date || 0).getTime();
        return timeB - timeA;
      });
  }, [date, materialIssues, requestedFirmId, unitTwoFirm?.id]);

  const jobOptions = useMemo(
    () =>
      productions
        .filter((production) => production.status !== "Cancelled")
        .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
        .map((production) => ({
          value: production.id,
          label: `${displayJobNo(production.transactionNo)}${production.date ? ` | ${production.date.split("T")[0]}` : ""}`,
        })),
    [productions]
  );

  const issueMaterials = useMemo<IssueMaterialOption[]>(() => {
    const existingMaterialIds = new Set(materials.map((material) => String(material.id)));
    const existingMaterialErpKeys = new Set(
      materials
        .map((material) => String(material.erpCode || "").trim().toLowerCase())
        .filter((value) => value !== "")
    );

    const fgItems = new Map<string, IssueMaterialOption>();
    const fgErpKeys = new Set<string>();
    // First NPD item per id (same pick as the earlier list search), built once
    // instead of scanning the whole NPD list for every receipt line.
    const npdItemById = new Map<string, (typeof npdItems)[number]>();
    npdItems.forEach((entry) => {
      const key = String(entry.id);
      if (!npdItemById.has(key)) npdItemById.set(key, entry);
    });

    materialIn.forEach((receipt) => {
      if (receipt.mrrType !== "FG Purchase" && receipt.mrrType !== "Rejection In") return;

      (receipt.lines || []).forEach((line) => {
        const itemId = String(line.itemId || line.npdId || "").trim();
        if (!itemId || existingMaterialIds.has(itemId) || fgItems.has(itemId)) return;

        const npdItem = npdItemById.get(itemId);
        if (!npdItem) return;

        const erpCode = String(npdItem.erp || "").trim().toLowerCase();
        const erpKey = erpCode || `npd:${itemId}`;

        if (existingMaterialErpKeys.has(erpCode)) return;
        if (fgErpKeys.has(erpCode)) return;

        fgItems.set(itemId, {
          id: npdItem.id,
          type: "Other",
          erpCode: npdItem.erp,
          name: npdItem.name,
          uom: line.uom || npdItem.uom || "PCS",
          active: "Yes",
          isFgPurchaseItem: true,
        });
        fgErpKeys.add(erpKey);
      });
    });

    const npdConsumableItems: IssueMaterialOption[] = [];
    const npdCorrugatedSheetItems: IssueMaterialOption[] = [];
    const npdConsumableIds = new Set<string>();
    const npdCorrugatedSheetIds = new Set<string>();

    if (issueType === "Job") {
      npdItems.forEach((item) => {
        const itemId = String(item.id || "").trim();
        if (!itemId) return;

        const erpCode = String(item.erp || "").trim().toLowerCase();
        const erpKey = erpCode || `npd:${itemId}`;

        if (isCorrugatedSheetOnly && isCorrugatedSheetMaterial({ name: item.name })) {
          const syntheticId = `npd:${itemId}`;
          if (!npdCorrugatedSheetIds.has(syntheticId)) {
            npdCorrugatedSheetIds.add(syntheticId);
            npdCorrugatedSheetItems.push({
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
          }
        }

        if (!isConsumableNpdItem(item.consumable)) return;

        if (existingMaterialIds.has(itemId)) return;
        if (fgItems.has(itemId)) return;
        if (existingMaterialErpKeys.has(erpCode)) return;
        if (fgErpKeys.has(erpKey)) return;

        const syntheticId = `npd:${itemId}`;
        if (npdConsumableIds.has(syntheticId)) return;
        npdConsumableIds.add(syntheticId);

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
    }

    return [...materials, ...Array.from(fgItems.values()), ...npdConsumableItems, ...npdCorrugatedSheetItems];
  }, [isCorrugatedSheetOnly, materialIn, materials, npdItems, issueType]);

  const materialOptions = useMemo(
    () =>
      issueMaterials
        .filter((material) => material.active !== "No")
        .filter((material) => (isWithoutJobIssue(issueType) ? material.type !== "Reel" : true))
        .filter((material) => !isCorrugatedSheetOnly || (material.type !== "Reel" && isCorrugatedSheetMaterial(material)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((material) => ({
          value: material.id,
          label: `${material.name}${material.erpCode ? ` (${material.erpCode})` : ""}`,
        })),
    [isCorrugatedSheetOnly, issueMaterials, issueType]
  );

  const issueTypeOptions = [
    { value: "Job", label: "Against Job" },
    { value: "Without Job", label: "Without Job" },
  ];

  const selectedProduction = productions.find((production) => production.id === productionId);
  const showNonJobValuation = isWithoutJobIssue(issueType);
  const issueLinesTotalAmount = lines.reduce((sum, line) => sum + Number(line.amount || 0), 0);

  const getMaterial = (materialId: string) => issueMaterials.find((material) => material.id === materialId);
  // Store materials already loaded out on loading slips of this firm are not available to issue.
  const loadedByMaterial = useMemo(() => getMaterialLoadedQtyByMaterial(loadingSlipsForStock, { firmId: issueFirmId || undefined }), [loadingSlipsForStock, issueFirmId]);
  const { correctionFor } = useStockCorrections();
  const availableAfterLoading = (materialId: string) => Math.max(0, getNonReelAvailableQty(materialId, firmMaterialIn, firmMaterialIssueLines, firmMaterialReturnLines, Number(getFirmOpening(materialId)?.openingQty || 0) + correctionFor(String(materialId), issueFirmId)) - (loadedByMaterial.get(String(materialId))?.get(issueFirmId) || 0));
  const getFirmOpening = (materialId: string) =>
    materialFirmOpenings.find(
      (opening) => opening.materialId === materialId && String(opening.firmId || "").trim() === issueFirmId
    );
  const isNpdConsumableOption = (materialIdOrOption: string | IssueMaterialOption | undefined | null) => {
    if (!materialIdOrOption) return false;
    const material =
      typeof materialIdOrOption === "string" ? getMaterial(materialIdOrOption) : materialIdOrOption;
    return material?.isNpdConsumableItem === true;
  };

  // Owner, 16-Dec-2026: AI read of issue slip photos / PDFs (reels skipped -> QR Reel Issue).
  const [aiFiles, setAiFiles] = useState<Array<{ id: string; name: string; mimeType: string; base64: string }>>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPending, setAiPending] = useState<Array<{ id: string; text: string; qty: number; materialId: string }>>([]);
  const [aiReels, setAiReels] = useState<string[]>([]);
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
    let best: any; let bestScore = 0;
    pool.forEach((m) => { const mw = String(m.name).toUpperCase(); const score = words.filter((w) => mw.includes(w)).length / Math.max(words.length, 1); if (score > bestScore) { bestScore = score; best = m; } });
    return bestScore >= 0.75 ? best : undefined;
  };
  /** Adds (or adds to) a non-reel line with the same checks as the Add button. Returns an error text or "". */
  const addMaterialQty = (materialId: string, qty: number): string => {
    const material = getMaterial(materialId);
    if (!material || material.type === "Reel" || !(qty > 0)) return "not added";
    const existing = lines.find((l) => l.materialId === materialId && !l.isReel);
    const totalQty = round2(qty + Number(existing?.qty || 0));
    if (issueType === "Job" && !material.isNpdConsumableItem) {
      const availableQty = availableAfterLoading(materialId);
      if (totalQty > availableQty) return `only ${availableQty} available`;
    }
    const baseValuation = resolveMaterialIssueRate(materialId, materials, firmMaterialIn, totalQty, { useLatestRateAsOpeningRate: isWithoutJobIssue(issueType), firmId: issueFirmId, firmOpenings: materialFirmOpenings });
    const npdRate = material.isNpdConsumableItem ? round2(Number(material.rate || 0)) : 0;
    const valuation = baseValuation.rate > 0 || npdRate <= 0 ? baseValuation : { ...baseValuation, rate: npdRate, amount: calculateMaterialIssueAmount(totalQty, npdRate) };
    setLines((prev) => existing
      ? prev.map((l) => (l.id === existing.id ? { ...l, qty: totalQty, ...valuation } : l))
      : [...prev, { id: crypto.randomUUID(), materialId, qty: totalQty, uom: material.uom || "", isReel: false, ...valuation }]);
    return "";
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
      if (draft.date && /^\d{4}-\d{2}-\d{2}$/.test(String(draft.date)) && (() => { const diff = (Date.now() - new Date(`${String(draft.date)}T00:00:00`).getTime()) / 86400000; return diff >= -1 && diff <= 60; })() && !lockDate) setDate(String(draft.date));
      if (issueType === "Job" && draft.jobNo && !productionId) {
        const want = aiNorm(String(draft.jobNo).split("/").pop());
        const job = productions.find((p) => p.status !== "Cancelled" && aiNorm(String(p.transactionNo || "").split("/").pop()) === want);
        if (job) setProductionId(job.id);
      }
      if (!remarks.trim()) setRemarks(`AI read: ${aiFiles.map((f) => f.name).join(", ")}`.slice(0, 250));
      const pending: typeof aiPending = [];
      const reels: string[] = [];
      const problems: string[] = [];
      let added = 0;
      const byMaterial = new Map<string, { qty: number; text: string; name: string }>();
      (Array.isArray(draft.lines) ? draft.lines : []).forEach((row: any) => {
        const qty = Number(row?.qty || 0);
        const text = `${String(row?.itemName || "").trim()}${row?.uom ? ` (${row.uom})` : ""}`;
        if (row?.isReel) { reels.push(text); return; }
        if (!(qty > 0)) return;
        const m = aiMatch(String(row?.itemName || ""), String(row?.erpCode || ""));
        if (!m) { pending.push({ id: crypto.randomUUID(), text, qty, materialId: "" }); return; }
        if (issueType === "Job" && !productionId) { pending.push({ id: crypto.randomUUID(), text, qty, materialId: m.id }); return; }
        const cur = byMaterial.get(m.id);
        byMaterial.set(m.id, { qty: (cur?.qty || 0) + qty, text: cur ? `${cur.text}; ${text}` : text, name: m.name });
      });
      byMaterial.forEach((v, materialId) => {
        const err = addMaterialQty(materialId, v.qty);
        if (err) { problems.push(`${v.name}: ${err}`); pending.push({ id: crypto.randomUUID(), text: v.text, qty: v.qty, materialId }); } else added += 1;
      });
      setAiPending((prev) => [...prev, ...pending]);
      setAiReels(reels);
      alert(`AI read done. Added: ${added}.${pending.length ? ` Need your check: ${pending.length} (yellow box).` : ""}${reels.length ? ` Reels skipped: ${reels.length} (issue via QR Reel Issue).` : ""}${problems.length ? `\n${problems.join("\n")}` : ""}`);
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setAiBusy(false);
    }
  };

  const handleAddLine = () => {
    if (!currentMaterialId) return;
    const material = getMaterial(currentMaterialId);
    if (!material) return;

    const isReel = material.type === "Reel";
    const isNpdConsumable = Boolean(material.isNpdConsumableItem);

    if (isReel && issueType !== "Job") {
      alert("Reels can only be issued against a job.");
      return;
    }
    if (issueType === "Job" && !productionId) {
      alert("Please select a job first.");
      return;
    }

    if (!isReel) {
      const qty = Number(currentQty || 0);
      if (qty <= 0) return;
      if (issueType === "Job" && !isNpdConsumable) {
        const availableQty = availableAfterLoading(currentMaterialId);
        if (qty > availableQty) {
          alert(`Available quantity is only ${availableQty}.`);
          return;
        }
      }
      const baseValuation = resolveMaterialIssueRate(currentMaterialId, materials, firmMaterialIn, qty, {
        useLatestRateAsOpeningRate: isWithoutJobIssue(issueType),
        firmId: issueFirmId,
        firmOpenings: materialFirmOpenings,
      });
      const npdRate = isNpdConsumable ? round2(Number(material.rate || 0)) : 0;
      const valuation = baseValuation.rate > 0 || npdRate <= 0
        ? baseValuation
        : { ...baseValuation, rate: npdRate, amount: calculateMaterialIssueAmount(qty, npdRate) };
      setLines((prev) => [
        ...prev,
        { id: crypto.randomUUID(), materialId: currentMaterialId, qty, uom: material.uom || "", isReel: false, ...valuation },
      ]);
    } else {
      setLines((prev) => [...prev, { id: crypto.randomUUID(), materialId: currentMaterialId, qty: 0, uom: "KG", isReel: true }]);
    }

    setCurrentMaterialId("");
    setCurrentQty("");
  };

  const handleRemoveLine = (lineId: string) => {
    setLines((prev) => prev.filter((line) => line.id !== lineId));
    setSelectedReels((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const getSelectedReelsAcrossOtherLines = (lineId: string) =>
    new Set(
      Object.entries(selectedReels)
        .filter(([id]) => id !== lineId)
        .flatMap(([, reelIds]) => reelIds)
    );

  const getLineAvailableReels = (lineId: string, materialId: string) => {
    const selectedElsewhere = getSelectedReelsAcrossOtherLines(lineId);
    return getAvailableReelPackingSlips(materialId, issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber).filter(
      (slip) => !selectedElsewhere.has(slip.id)
    );
  };

  const updateSelectedReels = (lineId: string, materialId: string, packingSlipId: string, checked: boolean) => {
    setSelectedReels((prev) => {
      const current = new Set(prev[lineId] || []);
      if (checked) current.add(packingSlipId);
      else current.delete(packingSlipId);
      const nextIds = Array.from(current);
      const selectedElsewhere = new Set(
        Object.entries(prev)
          .filter(([id]) => id !== lineId)
          .flatMap(([, reelIds]) => reelIds)
      );
      if (checked && selectedElsewhere.has(packingSlipId)) {
        alert("This reel is already selected in another line.");
        return prev;
      }
      const totalWeight = getAvailableReelPackingSlips(materialId, issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber)
        .filter((slip) => nextIds.includes(slip.id))
        .reduce((sum, slip) => sum + Number(slip.weightKg || 0), 0);
      setLines((old) => old.map((line) => (line.id === lineId ? { ...line, qty: totalWeight } : line)));
      return { ...prev, [lineId]: nextIds };
    });
  };


  const addReelFromQr = async (rawQrValue: string) => {
    if (issueType !== "Job" || !productionId) throw new Error("Select Against Job and Job No. before scanning.");

    const parsed = parseQrPayload(rawQrValue);
    const reelNo = String(parsed.reelNo || "").trim();
    if (!reelNo) throw new Error("Reel number is required in QR.");
    // A half-loaded list gives a wrong reel balance (reel 11113752 showed 1,304 kg, owner 19-Dec-2026).
    const stillLoading = [
      [packingSlipsLoading, packingSlipsProgress],
      [issueReelLinesLoading, issueReelLinesProgress],
      [returnReelLinesLoading, returnReelLinesProgress],
    ].filter(([busy]) => busy);
    if (stillLoading.length) {
      const loaded = stillLoading.reduce((sum, [, pr]: any) => sum + Number(pr?.loaded || 0), 0);
      const total = stillLoading.reduce((sum, [, pr]: any) => sum + Number(pr?.total || 0), 0);
      throw new Error(`Reel data is still loading${total ? ` (${loaded.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")})` : ""}. Please wait a moment and scan again.`);
    }

    const originalSlip = issuePackingSlips.find((slip) => normalizeText(slip.ourReelNo) === normalizeText(reelNo));
    if (!originalSlip) throw new Error(`Reel ${reelNo} was not found in reel stock.`);

    const material = getMaterial(originalSlip.materialId);
    if (!material || material.type !== "Reel") throw new Error(`Reel material was not found for ${originalSlip.ourReelNo}.`);

    const selectedIdsAcrossDraft = new Set(Object.values(selectedReels).flat());
    if (selectedIdsAcrossDraft.has(originalSlip.id)) throw new Error(`Reel ${originalSlip.ourReelNo} is already selected.`);

    const availableSlip = getAvailableReelPackingSlips(
      originalSlip.materialId,
      issuePackingSlips,
      materialIssueReelLines,
      materialReturnReelLines,
      materials,
      ourReelNoStartNumber
    ).find((slip) => slip.id === originalSlip.id);
    if (!availableSlip || Number(availableSlip.weightKg || 0) <= 0) {
      throw new Error(`Reel ${originalSlip.ourReelNo} is not available for issue.`);
    }

    const existingLine = lines.find((line) => line.isReel && line.materialId === originalSlip.materialId);
    const lineId = existingLine?.id || crypto.randomUUID();
    const nextSelectedForLine = Array.from(new Set([...(existingLine ? selectedReels[existingLine.id] || [] : []), originalSlip.id]));
    const availableForMaterial = getAvailableReelPackingSlips(
      originalSlip.materialId,
      issuePackingSlips,
      materialIssueReelLines,
      materialReturnReelLines,
      materials,
      ourReelNoStartNumber
    );
    const totalWeight = availableForMaterial
      .filter((slip) => nextSelectedForLine.includes(slip.id))
      .reduce((sum, slip) => sum + Number(slip.weightKg || 0), 0);

    if (existingLine) {
      setSelectedReels((prev) => ({ ...prev, [existingLine.id]: nextSelectedForLine }));
      setLines((prev) => prev.map((line) => (line.id === existingLine.id ? { ...line, qty: totalWeight } : line)));
    } else {
      setLines((prev) => [
        ...prev,
        { id: lineId, materialId: originalSlip.materialId, qty: Number(availableSlip.weightKg || 0), uom: "KG", isReel: true },
      ]);
      setSelectedReels((prev) => ({ ...prev, [lineId]: [originalSlip.id] }));
    }

    setScannerMessageType("success");
    setScannerMessage(`Added reel ${originalSlip.ourReelNo} (${Number(availableSlip.weightKg || 0).toFixed(2)} KG).`);
  };

  // Find Reel: type our reel no. or supplier reel no. and add the reel
  // straight to the issue (same as Manual Reel Issue). Available reels are
  // worked out once when the data changes, not on every keystroke.
  const [reelSearch, setReelSearch] = useState("");
  const deferredReelSearch = useDeferredValue(reelSearch);
  const allAvailableReels = useMemo(
    () => (issueType === "Job" && productionId
      ? getAllAvailableReelPackingSlips(issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber)
      : []),
    [issueType, productionId, issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber]
  );
  const reelSearchResults = useMemo(() => {
    const query = deferredReelSearch.trim().toLowerCase();
    if (query.length < 2) return [];
    const selected = new Set(Object.values(selectedReels).flat());
    const results: MaterialInPackingSlip[] = [];
    for (const slip of allAvailableReels) {
      if (selected.has(slip.id)) continue;
      const ours = String(slip.ourReelNo || "").toLowerCase();
      const supplier = String(slip.supplierReelNo || "").toLowerCase();
      if (ours.includes(query) || supplier.includes(query)) results.push(slip);
    }
    return results
      .sort((a, b) => {
        const exactA = [a.ourReelNo, a.supplierReelNo].some((value) => String(value || "").toLowerCase() === query) ? 0 : 1;
        const exactB = [b.ourReelNo, b.supplierReelNo].some((value) => String(value || "").toLowerCase() === query) ? 0 : 1;
        return exactA - exactB || String(a.ourReelNo).localeCompare(String(b.ourReelNo), undefined, { numeric: true });
      })
      .slice(0, 20);
  }, [deferredReelSearch, allAvailableReels, selectedReels]);

  const addReelFromSearch = async (slip: MaterialInPackingSlip) => {
    try {
      await addReelFromQr(String(slip.ourReelNo || ""));
      setReelSearch("");
    } catch (error) {
      setScannerMessageType("error");
      setScannerMessage((error as Error).message || "Could not add this reel.");
    }
  };

  const handleOpenScanner = async () => {
    if (issueType !== "Job" || !productionId) {
      setScannerMessageType("error");
      setScannerMessage("Select Against Job and Job No. before scanning.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerMessageType("error");
      setScannerMessage("Camera access is not supported on this browser/device.");
      return;
    }
    const BarcodeDetectorCtor = (window as Window & {
      BarcodeDetector?: new (options?: { formats?: string[] }) => {
        detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
      };
    }).BarcodeDetector;
    if (!BarcodeDetectorCtor) {
      setScannerMessageType("error");
      setScannerMessage("QR scanner is not supported on this browser.");
      return;
    }

    stopScanner();
    setScannerMessage("");
    setIsScannerOpen(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const detector = new BarcodeDetectorCtor({ formats: ["qr_code"] });
      scanTimerRef.current = window.setInterval(async () => {
        if (!videoRef.current || isProcessingScan) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const scanned = codes?.[0]?.rawValue;
          if (!scanned) return;
          const now = Date.now();
          if (scanned === lastScannedCodeRef.current && now - lastScannedAtRef.current < 1500) return;
          lastScannedCodeRef.current = scanned;
          lastScannedAtRef.current = now;
          setIsProcessingScan(true);
          try {
            await addReelFromQr(scanned);
            closeScanner();
          } catch (error) {
            closeScanner();
            setScannerMessageType("error");
            setScannerMessage(error instanceof Error ? error.message : "Unable to process scanned reel.");
          } finally {
            setIsProcessingScan(false);
          }
        } catch {
          // Keep scanning if one frame fails to decode.
        }
      }, 350);
    } catch (error) {
      console.error(error);
      closeScanner();
      setScannerMessageType("error");
      setScannerMessage("Unable to open camera. Please allow camera permission and try again.");
    }
  };
  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!date || lines.length === 0) return;
    if (!unitOneFirm && lines.some((line) => line.isReel)) {
      alert("Unit-I is not configured in Firm Master. Reel operations cannot be saved.");
      return;
    }
    if (isWithoutJobIssue(issueType) && requestedFirmId && !requestedFirm) {
      alert("The selected firm was not found.");
      return;
    }
    if (issueType === "Job" && !productionId) return;

    for (const line of lines) {
      if (line.isReel) {
        const reelIds = selectedReels[line.id] || [];
        if (reelIds.length === 0) {
          alert("Please select reel serial numbers for each reel line.");
          return;
        }
      } else if (Number(line.qty || 0) <= 0) {
        alert("Issue quantity must be greater than 0.");
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const timestamp = new Date().toISOString();
      const existingDailyIssue = isWithoutJobIssue(issueType) ? generalIssuesForDate[0] : undefined;
      const issueId = existingDailyIssue?.id || crypto.randomUUID();
      const issueNo = existingDailyIssue?.issueNo || generateTransactionNo(
        "MIS",
        materialIssues.map((row) => ({ transactionNo: row.issueNo, date: row.date })),
        date
      );
      const consumptionTransactionNo = isWithoutJobIssue(issueType)
        ? existingDailyIssue?.consumptionTransactionNo
        : undefined;

      const issue: MaterialIssue = {
        ...(existingDailyIssue || {}),
        id: issueId,
        firmId: isWithoutJobIssue(issueType)
          ? (requestedFirm?.id || unitTwoFirm?.id)
          : (lines.some((line) => line.isReel) ? unitOneFirm?.id : unitTwoFirm?.id),
        firmName: isWithoutJobIssue(issueType)
          ? (requestedFirm?.firmName || unitTwoFirm?.firmName)
          : (lines.some((line) => line.isReel) ? undefined : unitTwoFirm?.firmName),
        issueNo,
        consumptionTransactionNo,
        date,
        issueType: issueType === "General" ? "Without Job" : issueType,
        productionId: issueType === "Job" ? productionId : undefined,
        jobNo: issueType === "Job" ? (selectedProduction?.transactionNo || "") : undefined,
        remarks: remarks.trim() || undefined,
        tallyPostingStatus: isWithoutJobIssue(issueType) ? "Pending" : undefined,
        notApplicable: isWithoutJobIssue(issueType) && existingDailyIssue ? "No" : existingDailyIssue?.notApplicable,
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };

      const nextLines: MaterialIssueLine[] = [];
      const nextReelLines: MaterialIssueReelLine[] = [];

      lines.forEach((line) => {
        const issueLineId = crypto.randomUUID();
        const savedQty = round2(Number(line.qty || 0));
        let savedRate = round2(Number(line.rate || 0));
        let savedAmount = calculateMaterialIssueAmount(savedQty, savedRate);
        let savedLastPurchaseRate = round2(Number(line.lastPurchaseRate || 0));
        const firmOpeningRate = getFirmOpening(line.materialId)?.openingRate;
        const savedOpeningRate = round2(Number(line.openingRate || firmOpeningRate || getMaterial(line.materialId)?.openingRate || 0));

        if (line.isReel) {
          const reelIds = selectedReels[line.id] || [];
          const reelAmount = getAvailableReelPackingSlips(line.materialId, issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber)
            .filter((slip) => reelIds.includes(slip.id))
            .reduce((sum, slip) => {
              const receipt = materialIn.find((entry) => entry.id === slip.materialInId);
              const receiptLine = receipt?.lines.find((entry) => entry.id === slip.materialLineId);
              const material = getMaterial(line.materialId);
              const rate = Number(slip.openingRate || receiptLine?.invoiceRate || receiptLine?.poRate || receiptLine?.rate || material?.openingRate || 0);
              return sum + Number(slip.weightKg || 0) * rate;
            }, 0);
          savedAmount = round2(reelAmount);
          savedRate = savedQty > 0 ? round2(savedAmount / savedQty) : 0;
          savedLastPurchaseRate = savedRate;
        }

        nextLines.push({
          id: issueLineId,
          materialIssueId: issueId,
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
          const reelIds = selectedReels[line.id] || [];
          getAvailableReelPackingSlips(line.materialId, issuePackingSlips, materialIssueReelLines, materialReturnReelLines, materials, ourReelNoStartNumber)
            .filter((slip) => reelIds.includes(slip.id))
            .forEach((slip) => {
              nextReelLines.push({
                id: crypto.randomUUID(),
                materialIssueId: issueId,
                materialIssueLineId: issueLineId,
                materialId: line.materialId,
                packingSlipId: slip.id,
                ourReelNo: slip.ourReelNo,
                weightKg: Number(slip.weightKg || 0),
                productionId,
                jobNo: selectedProduction?.transactionNo || "",
                updatedBy: "System User",
                updateTimestamp: timestamp,
              });
            });
        }
      });

      if (isWithoutJobIssue(issueType)) {
        const response = await fetch("/api/material-issues/daily-upsert", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
          body: JSON.stringify({ issue, lines: nextLines, reelLines: nextReelLines }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(String(body?.error || "Failed to save Daily Consumables."));
        }
        const result = await response.json() as { created?: boolean; issue?: MaterialIssue };
        await Promise.all([
          refreshMaterialIssues({ force: true }),
          refreshMaterialIssueLines({ force: true }),
          refreshMaterialIssueReelLines({ force: true }),
        ]);

        if (!lockDate) setDate(new Date().toISOString().split("T")[0]);
        if (!lockIssueType) setIssueType(requestedProductionId ? "Job" : "Without Job");
        setProductionId(requestedProductionId);
        setRemarks("");
        setCurrentMaterialId("");
        setCurrentQty("");
        setLines([]);
        setSelectedReels({});
        const savedIssueNo = result.issue?.issueNo || issueNo;
        const savedConsumptionNo = result.issue?.consumptionTransactionNo || consumptionTransactionNo;
        alert(`Material Issue ${result.created ? "created" : "updated"} with Issue No: ${savedIssueNo} | Consumption No: ${savedConsumptionNo}`);
        navigate("/material-movement/pending-non-job-issue");
        return;
      }

      const nextMaterialIssues = existingDailyIssue
        ? materialIssues.map((row) => (row.id === issue.id ? issue : row))
        : [issue, ...materialIssues];
      await setMaterialIssues(nextMaterialIssues);
      await setMaterialIssueLines([...materialIssueLines, ...nextLines]);
      if (nextReelLines.length > 0) {
        await setMaterialIssueReelLines([...materialIssueReelLines, ...nextReelLines]);
      }
      if (issueType === "Job" && productionId) {
        const nextIssueLines = [...materialIssueLines, ...nextLines];
        const usageMap = buildProductionMaterialUsageMap(
          nextMaterialIssues,
          nextIssueLines,
          materialReturns,
          materialReturnLines,
          [...materialIssueReelLines, ...nextReelLines],
          materialReturnReelLines
        );
        const corrugatedSheetUsageMap = buildProductionCorrugatedSheetUsageMap(
          materials,
          nextMaterialIssues,
          nextIssueLines,
          materialReturns,
          materialReturnLines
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

      if (!lockDate) setDate(new Date().toISOString().split("T")[0]);
      if (!lockIssueType) setIssueType(requestedProductionId ? "Job" : "Without Job");
      setProductionId(requestedProductionId);
      setRemarks("");
      setCurrentMaterialId("");
      setCurrentQty("");
      setLines([]);
      setSelectedReels({});
      alert(
        isWithoutJobIssue(issueType) && consumptionTransactionNo
          ? `Material Issue ${existingDailyIssue ? "updated" : "created"} with Issue No: ${issueNo} | Consumption No: ${consumptionTransactionNo}`
          : `Material Issue ${existingDailyIssue ? "updated" : "created"} with Issue No: ${issueNo}`
      );

      // Redirect back to relevant pending view
      if (isWithoutJobIssue(issueType)) {
        navigate("/material-movement/pending-non-job-issue");
      } else {
        navigate("/production/pending-consumption");
      }
    } catch (error) {
      console.error("Failed to save material issue:", error);
      alert(error instanceof Error ? error.message : "Failed to save material issue.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className={issueType === "Job" ? "hidden md:block" : ""}>
      </div>

      <div className="bg-white p-3 md:p-6 rounded shadow-sm border border-black text-black">
      <div className="mb-4 border-b border-black pb-2 md:mb-6">
        <h2 className="text-lg md:text-xl font-bold uppercase tracking-tight text-black">Material Issue Form</h2>
      </div>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Date" required className={issueType === "Job" ? "hidden md:block" : ""}>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              disabled={lockDate}
              className="w-full border-2 border-black rounded p-2 disabled:bg-slate-50 disabled:opacity-80"
            />
          </Field>
          <Field label="Issue Type" required>
            {/* Issue type as buttons so the selected type is clear. */}
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Issue Type">
              {issueTypeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={issueType === option.value}
                  disabled={lockIssueType && issueType !== option.value}
                  onClick={() => { if (issueType !== option.value) setIssueType(option.value === "Job" ? "Job" : "Without Job"); }}
                  className={`rounded border-2 px-4 py-2 text-sm font-bold transition disabled:opacity-40 ${
                    issueType === option.value
                      ? "border-indigo-700 bg-indigo-700 text-white"
                      : "border-black bg-white text-black hover:bg-slate-50"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </Field>
          {!(lockIssueType && issueType === "Without Job") && (
            <div className={`${issueType === "Job" ? "hidden md:block" : ""} md:col-span-2 rounded border border-black bg-slate-50 p-3`}>
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div className="text-sm font-bold text-black">
                  Without Job issues on {date}: {generalIssuesForDate.length}
                </div>
                {issueType === "Job" && generalIssuesForDate.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIssueType("Without Job");
                      setProductionId("");
                      setLines([]);
                      setSelectedReels({});
                    }}
                    className="rounded border border-black bg-white px-4 py-2 text-xs font-bold uppercase hover:bg-slate-100"
                  >
                    Create Without Job Issue
                  </button>
                ) : null}
              </div>
              {generalIssuesForDate.length > 0 && (
                <div className="mt-2 grid gap-2 md:grid-cols-2 lg:grid-cols-3">
                  {generalIssuesForDate.slice(0, 6).map((issue) => (
                    <div key={issue.id} className="rounded border border-black bg-white px-3 py-2 text-xs">
                      <div className="font-black text-black">{issue.issueNo}</div>
                      <div className="text-slate-600">{issue.remarks || "-"}</div>
                      <div className="mt-1 text-[10px] font-semibold text-slate-500">
                        {issue.updatedBy || "-"} | {formatDate(issue.updateTimestamp || issue.date)}
                      </div>
                    </div>
                  ))}
                  {generalIssuesForDate.length > 6 ? (
                    <div className="text-xs font-bold text-slate-600 self-center">+{generalIssuesForDate.length - 6} more</div>
                  ) : null}
                </div>
              )}
            </div>
          )}
          {issueType === "Job" ? (
            <Field label="Job No." required>
              <Select options={jobOptions} value={productionId} onChange={setProductionId} required placeholder="Select Job..." />
            </Field>
          ) : null}
          {issueType === "Job" && productionId ? (
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void handleOpenScanner()}
                disabled={isProcessingScan || isSubmitting}
                className="inline-flex h-[42px] w-full items-center justify-center gap-2 rounded border border-emerald-700 bg-emerald-50 px-4 text-sm font-bold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
              >
                <Camera size={16} />
                Scan Reel QR
              </button>
            </div>
          ) : null}
          {issueType === "Job" && productionId ? (
            <div className="md:col-span-2 rounded border border-black bg-slate-50 p-3">
              <label className="text-sm font-bold">Find Reel</label>
              <input
                type="text"
                value={reelSearch}
                onChange={(e) => setReelSearch(e.target.value)}
                placeholder="Type our reel no. or supplier reel no."
                className="mt-1 w-full border-2 border-black rounded p-2"
              />
              {reelSearch.trim().length >= 2 ? (
                reelSearchResults.length === 0 ? (
                  <div className="mt-2 text-xs font-semibold text-slate-600">No available reel matches "{reelSearch.trim()}".</div>
                ) : (
                  <div className="mt-2 overflow-x-auto rounded border border-slate-300 bg-white">
                    <table className="min-w-full border-collapse text-sm">
                      <thead className="bg-black text-white">
                        <tr>{["Our Reel No.", "Supplier Reel No.", "Material", "Available KG", ""].map((heading) => <th key={heading} className="px-3 py-2 text-left text-[11px] font-black uppercase">{heading}</th>)}</tr>
                      </thead>
                      <tbody>
                        {reelSearchResults.map((slip) => (
                          <tr key={slip.id} className="border-t border-slate-200">
                            <td className="px-3 py-2 font-bold">{slip.ourReelNo}</td>
                            <td className="px-3 py-2">{slip.supplierReelNo || "-"}</td>
                            <td className="px-3 py-2 text-xs">{getMaterial(slip.materialId)?.name || ""}</td>
                            <td className="px-3 py-2 font-semibold text-emerald-700">{Number(slip.weightKg || 0).toFixed(2)}</td>
                            <td className="px-3 py-2 text-right">
                              <button type="button" onClick={() => void addReelFromSearch(slip)} disabled={isSubmitting} className="rounded bg-black px-3 py-1 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50">Add</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
            </div>
          ) : null}
          {scannerMessage ? (
            <div className={`md:col-span-2 rounded border p-3 text-sm font-bold ${scannerMessageType === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-rose-300 bg-rose-50 text-rose-800"}`}>
              {scannerMessage}
            </div>
          ) : null}
          <Field label="Remarks" className={issueType === "Job" ? "hidden md:block md:col-span-2" : "md:col-span-2"}>
            <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full border-2 border-black rounded p-2" />
          </Field>
        </div>

        <div className="border-t border-black pt-4 space-y-4">
          <h3 className="hidden text-lg font-bold uppercase md:block">Items</h3>
          {issueType === "Job" ? <h3 className="text-base font-black uppercase md:hidden">Scanned Reels</h3> : null}
          {/* Owner, 16-Dec-2026: AI read of issue slip photos / PDFs. */}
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
          {aiPending.length ? (
            <div className="space-y-2 rounded border-2 border-amber-500 bg-yellow-50 p-3">
              <div className="text-xs font-black uppercase text-amber-900">AI items to check – pick the material and Add</div>
              {aiPending.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-[180px] text-xs font-bold">AI read: "{p.text}" – qty {p.qty}</span>
                  <div className="w-72"><Select options={materialOptions} value={p.materialId} onChange={(v) => setAiPending((prev) => prev.map((x) => (x.id === p.id ? { ...x, materialId: v } : x)))} placeholder="Select Material..." /></div>
                  <button type="button" onClick={() => { if (issueType === "Job" && !productionId) { alert("Please select a job first."); return; } if (!p.materialId) { alert("Pick the material."); return; } const err = addMaterialQty(p.materialId, p.qty); if (err) { alert(err); return; } setAiPending((prev) => prev.filter((x) => x.id !== p.id)); }} className="rounded bg-black px-3 py-1.5 text-xs font-black uppercase text-white">Add</button>
                  <button type="button" onClick={() => setAiPending((prev) => prev.filter((x) => x.id !== p.id))} className="text-xs font-bold text-red-600">Skip</button>
                </div>
              ))}
            </div>
          ) : null}
          {aiReels.length ? <div className="rounded border border-slate-400 bg-slate-50 p-2 text-xs font-bold text-slate-700">Reels on the slip (not added – issue through QR Reel Issue): {aiReels.join(", ")}</div> : null}

          <div className={`${issueType === "Job" ? "hidden md:flex" : "flex"} flex-wrap gap-4 items-end bg-slate-50 p-4 rounded border border-black`}>
            <div className="w-full md:w-80 space-y-1">
              <label className="text-sm font-bold">Material</label>
              <Select options={materialOptions} value={currentMaterialId} onChange={setCurrentMaterialId} placeholder={isCorrugatedSheetOnly ? "Select Corrugated Sheet..." : "Select Material..."} />
            </div>
            {currentMaterialId && getMaterial(currentMaterialId)?.type !== "Reel" ? (
              <div className="w-full md:w-24 space-y-1">
                <label className="text-sm font-bold">Qty</label>
                <input type="number" value={currentQty} onChange={(e) => setCurrentQty(e.target.value === "" ? "" : parseFloat(e.target.value))} className="w-full border-2 border-black rounded p-[6px]" />
              </div>
            ) : null}
            <div className="flex w-full justify-center md:w-auto">
              <button type="button" onClick={handleAddLine} title="Add line" aria-label="Add line" className="indent-line-action rounded bg-black p-[10px] text-white transition hover:bg-slate-800">
                <Plus size={20} />
              </button>
            </div>
          </div>

          {lines.length === 0 ? null : (
            <>
              {issueType === "Job" ? (
                <div className="space-y-3 md:hidden">
                  {lines.flatMap((line) => {
                    const material = getMaterial(line.materialId);
                    const selectedIds = selectedReels[line.id] || [];
                    return selectedIds.map((slipId) => {
                      const slip = issuePackingSlips.find((entry) => entry.id === slipId);
                      return (
                        <div key={`${line.id}-${slipId}`} className="rounded border-2 border-black bg-white p-3 shadow-sm">
                          <div className="flex items-start justify-between gap-3 border-b border-black pb-2">
                            <div className="min-w-0">
                              <div className="text-[10px] font-black uppercase text-slate-500">Reel No</div>
                              <div className="break-words text-xl font-black text-black">{slip?.ourReelNo || "-"}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => updateSelectedReels(line.id, line.materialId, slipId, false)}
                              className="shrink-0 rounded border border-red-200 bg-red-50 p-2 text-red-700"
                              title="Remove Reel"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                          <div className="mt-3 grid gap-2">
                            <div className="rounded border border-slate-300 p-2">
                              <div className="text-[10px] font-black uppercase text-slate-500">Material</div>
                              <div className="break-words text-sm font-black text-black">{material?.name || "Unknown Material"}</div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="rounded border border-slate-300 p-2">
                                <div className="text-[10px] font-black uppercase text-slate-500">ERP/Code</div>
                                <div className="break-words text-sm font-black text-black">{material?.erpCode || "-"}</div>
                              </div>
                              <div className="rounded border border-emerald-300 bg-emerald-50 p-2 text-right">
                                <div className="text-[10px] font-black uppercase text-emerald-700">Issue Weight</div>
                                <div className="text-sm font-black text-emerald-900">{Number(slip?.weightKg || 0).toFixed(2)} KG</div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })}
                </div>
              ) : null}
              {issueType !== "Job" ? (
                <div className="space-y-3 md:hidden">
                  {lines.map((line, index) => {
                    const material = getMaterial(line.materialId);
                    const availableQty = !line.isReel
                      ? availableAfterLoading(line.materialId)
                      : null;
                    const isConsumableNpdMaterial = isNpdConsumableOption(material);
                    const availableReels = line.isReel ? getLineAvailableReels(line.id, line.materialId) : [];
                    const selectedIds = selectedReels[line.id] || [];
                    return (
                      <div key={line.id} className="rounded-md border-2 border-black bg-white p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-black"><span className="mr-1 text-slate-500">{index + 1}.</span>{material?.name || "Unknown Material"}</div>
                            <div className="text-xs font-semibold text-slate-500">ERP: {material?.erpCode || "-"} · {line.uom}</div>
                          </div>
                          <button type="button" onClick={() => handleRemoveLine(line.id)} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-2 border-red-600 bg-white text-red-600" title="Remove Line" aria-label="Remove Line">
                            <Trash2 size={15} />
                          </button>
                        </div>
                        <div className="mt-2 flex items-baseline justify-between gap-2 rounded bg-slate-50 px-2 py-1.5">
                          <span className="text-[11px] font-bold uppercase text-slate-500">Qty</span>
                          <span className="text-right">
                            <span className="text-sm font-black text-indigo-700">{line.isReel ? `${Number(line.qty || 0).toFixed(2)} KG` : `${line.qty} ${line.uom}`}</span>
                            {!line.isReel && !isWithoutJobIssue(issueType) && !isConsumableNpdMaterial ? (
                              <span className="ml-2 text-[11px] font-bold text-slate-500">Avail {availableQty}</span>
                            ) : null}
                          </span>
                        </div>
                        {showNonJobValuation ? (
                          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                            <div className="text-slate-500">Last Purchase Rate</div><div className="text-right font-bold tabular-nums">{formatMoney(line.lastPurchaseRate)}</div>
                            <div className="text-slate-500">Opening Rate</div><div className="text-right font-bold tabular-nums">{formatMoney(line.openingRate)}</div>
                            <div className="text-slate-500">Rate</div><div className="text-right font-black tabular-nums text-indigo-700">{formatMoney(line.rate)}</div>
                            <div className="font-bold text-slate-700">Amount</div><div className="text-right text-sm font-black tabular-nums text-emerald-700">{formatMoney(line.amount)}</div>
                          </div>
                        ) : null}
                        {line.isReel ? (
                          <div className="mt-2 max-h-56 overflow-y-auto rounded border border-slate-300">
                            {availableReels.length === 0 ? <div className="px-2 py-3 text-center text-xs text-slate-400">No reels available</div> : availableReels.map((slip) => (
                              <label key={slip.id} className="flex items-center gap-2 border-b border-slate-200 px-2 py-1.5 text-xs last:border-b-0">
                                <input type="checkbox" checked={selectedIds.includes(slip.id)} onChange={(e) => updateSelectedReels(line.id, line.materialId, slip.id, e.target.checked)} className="h-4 w-4" />
                                <span className="flex-1 font-bold">{slip.ourReelNo}</span>
                                <span className="font-black tabular-nums">{Number(slip.weightKg || 0).toFixed(2)}</span>
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full border-collapse border border-black">
                <thead className="sticky top-0 z-30 bg-slate-100">
                  <tr className="divide-x divide-black border-b border-black">
                    <th className="px-4 py-3 text-left text-xs font-black uppercase w-16">Sl No</th>
                    <th className="px-4 py-3 text-left text-xs font-black uppercase min-w-[200px]">Material Details</th>
                    <th className="px-4 py-3 text-right text-xs font-black uppercase w-48">Qty / Availability</th>
                    {showNonJobValuation ? (
                      <>
                        <th className="px-4 py-3 text-right text-xs font-black uppercase w-36">Last Purchase Rate</th>
                        <th className="px-4 py-3 text-right text-xs font-black uppercase w-32">Opening Rate</th>
                        <th className="px-4 py-3 text-right text-xs font-black uppercase w-32">Rate</th>
                        <th className="px-4 py-3 text-right text-xs font-black uppercase w-36">Amount</th>
                      </>
                    ) : null}
                    <th className="px-4 py-3 text-center text-xs font-black uppercase w-20">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black">
                  {lines.map((line, index) => {
                    const material = getMaterial(line.materialId);
                    const availableQty = !line.isReel
                      ? availableAfterLoading(line.materialId)
                      : null;
                    const isConsumableNpdMaterial = isNpdConsumableOption(material);
                    const availableReels = line.isReel ? getLineAvailableReels(line.id, line.materialId) : [];
                    const selectedIds = selectedReels[line.id] || [];

                    return (
                      <tr key={line.id} className="divide-x divide-black align-top hover:bg-slate-50">
                        <td className="px-4 py-4 text-sm font-black text-center">{index + 1}</td>
                        <td className="px-4 py-4 space-y-2">
                          <div className="text-sm font-black">{material?.name || 'Unknown Material'}</div>
                          <div className="text-xs text-slate-500">ERP: {material?.erpCode || "-"} | UOM: {line.uom}</div>

                          {line.isReel && (
                            <div className="mt-2 rounded border border-black overflow-hidden bg-white">
                              <table className="min-w-full border-collapse">
                                <thead className="sticky top-0 z-30 bg-slate-50 border-b border-black">
                                  <tr>
                                     { ["", "Our Reel", "Weight"].map((h) => (
                                      <th key={h} className="px-2 py-1.5 text-left text-[10px] font-black uppercase text-slate-600">{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200">
                                  {availableReels.length === 0 ? (
                                    <tr>
                                      <td colSpan={3} className="px-2 py-4 text-center text-[10px] font-bold text-slate-400 italic">No reels available</td>
                                    </tr>
                                  ) : (
                                    availableReels.map((slip) => (
                                      <tr key={slip.id} className="hover:bg-indigo-50/30">
                                        <td className="px-2 py-1 text-center">
                                          <input
                                            type="checkbox"
                                            checked={selectedIds.includes(slip.id)}
                                            onChange={(e) => updateSelectedReels(line.id, line.materialId, slip.id, e.target.checked)}
                                            className="h-3 w-3"
                                          />
                                        </td>
                                        <td className="px-2 py-1 text-[10px] font-bold">{slip.ourReelNo}</td>
                                        <td className="px-2 py-1 text-[10px] font-black text-right">{Number(slip.weightKg || 0).toFixed(2)}</td>
                                      </tr>
                                    ))
                                  )}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4 text-right space-y-1">
                          <div className="text-sm font-black text-indigo-700">
                            {line.isReel ? `${Number(line.qty || 0).toFixed(2)} KG` : `${line.qty} ${line.uom}`}
                          </div>
                          {!line.isReel && !isWithoutJobIssue(issueType) && !isConsumableNpdMaterial ? (
                            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-tighter bg-slate-100 p-1 rounded inline-block">
                              Avail: {availableQty} {line.uom}
                            </div>
                          ) : null}
                        </td>
                        {showNonJobValuation ? (
                          <>
                            <td className="px-4 py-4 text-right text-sm font-bold text-slate-800">
                              {formatMoney(line.lastPurchaseRate)}
                            </td>
                            <td className="px-4 py-4 text-right text-sm font-bold text-slate-800">
                              {formatMoney(line.openingRate)}
                            </td>
                            <td className="px-4 py-4 text-right text-sm font-black text-indigo-700">
                              {formatMoney(line.rate)}
                            </td>
                            <td className="px-4 py-4 text-right text-sm font-black text-emerald-700">
                              {formatMoney(line.amount)}
                            </td>
                          </>
                        ) : null}
                        <td className="px-4 py-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveLine(line.id)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded border border-transparent hover:border-red-200 transition"
                            title="Remove Line"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {showNonJobValuation ? (
              <div className={`${issueType === "Job" ? "hidden md:flex" : "flex"} justify-end`}>
                <div className="w-full rounded border-2 border-black bg-emerald-50 px-4 py-3 text-right md:w-auto md:min-w-[260px]">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-600">Total Amount</div>
                  <div className="mt-1 text-lg font-black text-emerald-800">{formatMoney(issueLinesTotalAmount)}</div>
                </div>
              </div>
            ) : null}
            </>
          )}
        </div>

        <div className="flex justify-end pt-4 border-t border-black">
          <button
            type="submit"
            disabled={isSubmitting || lines.length === 0}
            className="w-full bg-black text-white px-8 py-3 rounded font-black uppercase tracking-widest text-sm hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed shadow-md transition-all active:scale-95 md:w-auto md:min-w-[160px]"
          >
            {isSubmitting ? (
              <div className="flex items-center gap-2">
                <Spinner size={16} className="text-white border-white" />
                <span>Saving...</span>
              </div>
            ) : "Save"}
          </button>
        </div>
      </form>
      {isScannerOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded border-2 border-black bg-white p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-sm font-black uppercase text-black">Scan Reel QR</div>
              <button
                type="button"
                onClick={closeScanner}
                className="inline-flex items-center justify-center rounded border border-black bg-white p-1.5 text-black hover:bg-slate-50"
                aria-label="Close scanner"
              >
                <X size={14} />
              </button>
            </div>
            <video ref={videoRef} className="h-[320px] w-full rounded border border-black object-cover" autoPlay muted playsInline />
            <ScannerTorch streamRef={streamRef} videoRef={videoRef} />
            {isProcessingScan ? <div className="mt-2 text-center text-sm font-black text-emerald-800">Adding scanned reel...</div> : null}
          </div>
        </div>
      ) : null}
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




