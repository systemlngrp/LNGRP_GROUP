import React, { useMemo, useRef, useState, useEffect } from "react";
import { nextOtherMaterialErp } from "../lib/otherMaterialErp";
import { isExportGstRateMaster } from "../lib/gstExport";
import { MasterHeader } from "../components/MasterHeader";
import { DateRangeFilter, ReportFilterBox, SelectFilter } from "../components/ReportFilterBox";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Edit, Plus, Trash2, Search, Upload, Download, CheckCircle, Package, Disc, Eye, EyeOff } from "lucide-react";
import { useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { LoadingSlip, Material, MaterialFirmOpening, MaterialGroup, MaterialIn, MaterialInPackingSlip, MaterialIssue, MaterialIssueLine, MaterialIssueReelLine, MaterialReturn, MaterialReturnLine, MaterialReturnReelLine, Supplier, UnitMaster, Item, ColorMaster, Setting, Firm, GstRateMaster } from "../types";
import { Spinner } from "../components/Spinner";
import { ClientPagination } from "../components/ClientPagination";
import { Select } from "../components/Select";
import * as XLSX from "xlsx";
import { useClientPagination } from "../hooks/useClientPagination";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { getNextPlainNumber } from "../lib/materialNumbering";
import { useConfirm } from "../components/ConfirmDialog";
import { OPENING_REEL_MATERIAL_IN_ID, getMaterialLoadedQtyByMaterial, isOpeningReelPackingSlip } from "../lib/materialMovement";
import { isScrapItem } from "../lib/scrapSales";
import { findUnitOneFirm } from "../lib/unitOneFirm";
import { CREATED_MATERIAL_STORAGE_KEY } from "../lib/createdMaterialSignal";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort, type SortState } from "../lib/tableSort";
import { hasSpecialPermission, PERMISSION_APPROVE_VENDOR } from "../lib/specialPermissions";
import { isApprovedVendor, parseApprovedVendors } from "../lib/approvedVendors";
import { PhotoUploadField } from "../components/PhotoUploadField";

type MaterialType = Material["type"];
type ActiveValue = NonNullable<Material["active"]>;
type MaterialSortKey = "updated" | "size" | "gsm";
type SortDirection = "asc" | "desc";
type MaterialDisplayRow = Material & { isVirtualReceiptItem?: boolean; receiptQty?: number; receiptValue?: number };
type MaterialFirmStock = { openingQty: number; openingRate: number; openingValue: number; receipts: number; receiptValue: number; issues: number; issueValue: number; returns: number; returnValue: number };
type OpeningReelDraft = {
  id: string;
  existingSlipId?: string;
  materialLineId?: string;
  isLegacyOpening?: boolean;
  supplierId?: string;
  ourReelNo: string;
  weightKg: string;
  openingRate: string;
};
type ConnectedReelRow = {
  id: string;
  ourReelNo: string;
  weightKg: number;
  openingRate?: number;
  source: string;
  isOpening: boolean;
};

const TYPE_OPTIONS = [
  { value: "Reel", label: "Reel" },
  { value: "Other", label: "Other" },
];
const ACTIVE_OPTIONS: ActiveValue[] = ["Yes", "No"];

function normalizeBulkMaterialType(value: unknown): MaterialType | "" {
  const normalizedValue = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (normalizedValue === "reel") return "Reel";
  if (normalizedValue === "other" || normalizedValue === "others") return "Other";
  return "";
}

function isBulkMaterialRowEmpty(row: Record<string, unknown>) {
  return Object.values(row).every((value) => String(value ?? "").trim() === "");
}

function normalizeText(value: string | number | undefined | null) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeMaterialErp(value: unknown) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return "";
  const numeric = Number(text);
  return Number.isSafeInteger(numeric) && numeric > 0 ? String(numeric) : "";
}

function parseNumericInput(value: string) {
  if (!value.trim()) return "";
  const numeric = Number(value);
  return Number.isNaN(numeric) ? "" : numeric;
}

function formatOptionalNumber(value?: number) {
  return value === undefined || value === null || Number.isNaN(Number(value)) ? "" : String(Number(value));
}

function round2(value: number) {
  return Number(Number(value || 0).toFixed(2));
}

function getMaterialRapcFromSize(size: string | number | undefined | null) {
  const numericSize = Number(size);
  if (!Number.isFinite(numericSize) || numericSize <= 0) return "";
  return String(numericSize * 10);
}

function getReelDisplayName(erpCode: string | number, size: number, gsm: number, bf: number, color: string) {
  return `${erpCode} - Size: ${size} CM X GSM: ${gsm} X BF: ${bf}   Color - ${color}`;
}

// New Reel ERP = highest 7-digit Reel ERP + 1 (e.g. 7220552 -> 7220553).
// Reel ERPs are 7 digits; an odd longer code (11105814, a reel number entered
// as ERP) and the start number in Settings are ignored.
function getNextNumericErpCode(materials: Material[], _startNumber: unknown = 1) {
  const highest = materials.reduce((max, material) => {
    if (material.type !== "Reel") return max;
    const erpCode = String(material.erpCode ?? "").trim();
    return /^\d{7}$/.test(erpCode) ? Math.max(max, Number(erpCode)) : max;
  }, 0);
  return highest > 0 ? String(highest + 1) : String(getNextPlainNumber([], _startNumber));
}

// Owner, 29-Dec-2026: other-material ERPs share the 8-digit range with NPD item ERPs, so skip any
// code an NPD item already uses (148 clashes were found).
function getNextOtherErpCode(materials: Material[], startNumber: unknown = 1, takenErps: Set<string> = new Set()) {
  const start = Math.max(1, Number(startNumber) || 1);
  const highest = materials.filter((material) => material.type !== "Reel").reduce((max, material) => {
    const erpCode = String(material.erpCode || "").trim();
    return /^\d{8}$/.test(erpCode) ? Math.max(max, Number(erpCode)) : max;
  }, 0);
  let next = Math.max(start, highest + 1);
  while (next <= 99_999_999 && takenErps.has(String(next).padStart(8, "0"))) next += 1;
  return next <= 99_999_999 ? String(next).padStart(8, "0") : "";
}

function createInitialFormState(materials: Material[], reelGroupId = "", reelStartNumber: unknown = 1) {
  return {
    firmId: "",
    type: "Reel" as MaterialType,
    erpCode: getNextNumericErpCode(materials, reelStartNumber),
    name: "",
    uom: "KGS",
    materialGroupId: reelGroupId,
    color: "",
    size: "",
    gsm: "",
    bf: "",
    openingQty: "",
    openingRate: "",
    openingValue: "",
    gstRate: "0",
    hsnCode: "",
    remarks: "",
    active: "Yes" as ActiveValue,
    approvalRequired: "No" as "Yes" | "No",
    approvedVendors: [] as Array<{ supplierId: string; rate: string }>,
    make: "",
    specifications: "",
    photo: "",
    drawing: "",
  };
}

const TALLY_PORTS = ["9001", "9002", "9003"];
export function Materials() {
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  // Owner's rule (2-Dec-2026): ERP code and HSN/SAC of an existing Reel material: System Admin only.
  const isSystemAdmin = user?.role === "Admin" && [user?.userId, (user as any)?.email].some((value) => String(value || "").trim().toLowerCase() === "system.lngrp.in");
  const canApproveVendors = hasSpecialPermission(user, PERMISSION_APPROVE_VENDOR);
  const [materialUploadBusy, setMaterialUploadBusy] = useState(false);
  const confirm = useConfirm();
  const navigate = useNavigate();
  const returnToRef = useRef("");
  const closeAfterSaveRef = useRef(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [firms] = useData<Firm>("firms", []);
  const [selectedFirmId, setSelectedFirmId] = useState("");
  const materialEndpoint = "/api/materials";
  const [materials, setMaterials, isMaterialsLoading] = useData<Material>("materials", [], { endpointOverride: materialEndpoint });
  const [settings] = useData<Setting>("settings", []);
  const [materialGroups, setMaterialGroups] = useData<MaterialGroup>("material-groups", []);
  const [colors] = useData<ColorMaster>("color_masters", []);
  const [units, setUnits] = useData<UnitMaster>("units", []);
  const [gstRateMasters] = useData<GstRateMaster>("gst_rate_masters", []);
  const [materialIn, setMaterialIn] = useData<MaterialIn>("material-in", []);
  const [packingSlips, setPackingSlips] = useData<MaterialInPackingSlip>("material-in-packing-slips", [], { firmScope: "all", cacheToLocalStorage: false });
  const [materialFirmOpenings, setMaterialFirmOpenings] = useData<MaterialFirmOpening>("material-firm-openings", [], { endpointOverride: "/api/material-firm-openings?firmId=all", firmScope: "all", cacheToLocalStorage: false });
  // Movement tables are read-only here (stock columns and the "reel already
  // used" check), so only the columns those calculations read are fetched.
  const [materialIssues] = useData<MaterialIssue>("material-issues", [], { fields: ["firmId", "date"] });
  const [issueLines] = useData<MaterialIssueLine>("material-issue-lines", [], { fields: ["materialIssueId", "materialId", "qty", "amount", "rate", "lastPurchaseRate", "openingRate"] });
  const [reelIssueLines] = useData<MaterialIssueReelLine>("material-issue-reel-lines", [], { fields: ["materialIssueId", "materialIssueLineId", "materialId", "weightKg", "packingSlipId"] });
  const [materialReturnsHeader] = useData<MaterialReturn>("material-returns", [], { fields: ["firmId", "date"] });
  const [returnLines] = useData<MaterialReturnLine>("material-return-lines", [], { fields: ["materialReturnId", "materialId", "qty", "amount", "rate", "lastPurchaseRate", "openingRate"] });
  const [reelReturnLines] = useData<MaterialReturnReelLine>("material-return-reel-lines", [], { fields: ["materialReturnId", "materialReturnLineId", "materialId", "weightKg", "packingSlipId"] });
  const [suppliers] = useData<Supplier>("suppliers", []);
  // Store materials loaded out on loading slips (e.g. Direct Loading Slip) reduce their stock.
  const [loadingSlipsForStock] = useData<LoadingSlip>("loading_slips", [], { firmScope: "all", fields: ["firmId", "date", "status", "lines"], storageKey: "loading-slips-material-stock" });
  const npdItems = useNpdItemsWithoutStock();
  const npdErpSet = useMemo(() => new Set((npdItems as any[]).map((item) => String(item.erp || "").trim()).filter(Boolean)), [npdItems]);
  const unitOneFirm = useMemo(() => findUnitOneFirm(firms), [firms]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const reelMaterialFileInputRef = useRef<HTMLInputElement>(null);
  const otherMaterialFileInputRef = useRef<HTMLInputElement>(null);

  const reelGroup = useMemo(
    () => materialGroups.find((group) => group.name.trim().toLowerCase() === "reel") || null,
    [materialGroups]
  );

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const reelCodesLocked = Boolean(editingId) && !isSystemAdmin && materials.find((material) => material.id === editingId)?.type === "Reel";
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState("Reel");
  const [sizeFilter, setSizeFilter] = useState("All");
  const [gsmFilter, setGsmFilter] = useState("All");
  const [colorFilter, setColorFilter] = useState("All");
  // Owner, 23-Dec-2026: Tally ID / Tally Posted / Sync Remark columns and an Already Posted / Not Posted filter.
  const [showTiles, setShowTiles] = useState(() => { try { return localStorage.getItem("mm-tiles") !== "0"; } catch { return true; } });
  const [showFilters, setShowFilters] = useState(() => { try { return localStorage.getItem("mm-filters") !== "0"; } catch { return true; } });
  const flip = (key: string, set: (f: (v: boolean) => boolean) => void) => set((v) => { try { localStorage.setItem(key, v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [tallyFilter, setTallyFilter] = useState<"All" | "Posted" | "Not Posted">("All");
  const isTallyPosted = (m: any) => Boolean(String(m?.tallyMaterialId || "").trim() || String(m?.tallyTimestamp || "").trim());
  // Owner, 23-Dec-2026: Tally status per port (9001-9004), from material_tally_sync. No row = Not checked.
  const [portSync, setPortSync] = useState<Record<string, Record<string, { status: string; remark: string; tallyItemName: string }>>>({});
  useEffect(() => {
    let cancelled = false;
    fetch("/api/material-tally-sync", { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return;
        const next: Record<string, Record<string, { status: string; remark: string; tallyItemName: string }>> = {};
        rows.forEach((row: any) => { const id = String(row?.materialId || ""); if (id) (next[id] ||= {})[String(row.port || "")] = { status: String(row.status || ""), remark: String(row.remark || ""), tallyItemName: String(row.tallyItemName || "") }; });
        setPortSync(next);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const portCat = (id: string, port: string) => {
    const c = portSync[id]?.[port];
    if (!c) return "unchecked";
    const r = c.remark.toLowerCase();
    if (c.status === "Successful") return r === "already in tally" || r === "created" || !r ? "in" : "in-diff";
    if (r.startsWith("name differs")) return "name-diff";
    if (r.includes("similar")) return "similar";
    if (c.status === "Failed") return "failed";
    return "not";
  };
  const PORT_LABEL: Record<string, string> = { in: "In Tally", "in-diff": "In Tally – differs", "name-diff": "Name differs", similar: "Similar item", failed: "Failed", not: "Not in Tally", unchecked: "Not checked" };
  const PORT_TONE: Record<string, string> = { in: "text-emerald-700", "in-diff": "text-amber-700", "name-diff": "text-orange-700", similar: "text-orange-700", failed: "text-red-700", not: "text-red-600", unchecked: "text-slate-400" };
  const [portFilter, setPortFilter] = useState("");
  const [portStatusFilter, setPortStatusFilter] = useState("");
  const matchesPort = (id: string) => !portStatusFilter || (portFilter ? [portFilter] : TALLY_PORTS).some((p) => { const c = portCat(id, p); return portStatusFilter === "any-in" ? c === "in" || c === "in-diff" : portStatusFilter === "any-not" ? c !== "in" && c !== "in-diff" : c === portStatusFilter; });
  const [groupFilter, setGroupFilter] = useState("All");
  const [sortKey, setSortKey] = useState<MaterialSortKey>("updated");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);
  const [showUnitModal, setShowUnitModal] = useState(false);
  const [newUnitName, setNewUnitName] = useState("");
  const [savingUnit, setSavingUnit] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);

  const movementSummaryMap = useMemo(() => {
    const createEmptyMovement = (): MaterialFirmStock => ({ openingQty: 0, openingRate: 0, openingValue: 0, receipts: 0, receiptValue: 0, issues: 0, issueValue: 0, returns: 0, returnValue: 0 });
    const map = new Map<string, MaterialFirmStock>();
    const materialTypeMap = new Map(materials.map(m => [m.id, m.type]));
    materialFirmOpenings.forEach((row) => {
      const key = `${row.materialId}::${row.firmId}`;
      map.set(key, { openingQty: Number(row.openingQty || 0), openingRate: Number(row.openingRate || 0), openingValue: Number(row.openingValue ?? Number(row.openingQty || 0) * Number(row.openingRate || 0)), receipts: 0, receiptValue: 0, issues: 0, issueValue: 0, returns: 0, returnValue: 0 });
    });

    const getMovement = (materialId: string, firmId?: string) => {
      const key = `${materialId}::${String(firmId || "")}`;
      const current = map.get(key) || createEmptyMovement();
      map.set(key, current);
      return current;
    };

    const getLineQty = (line: any) => Number(line.actualQty ?? line.qty ?? line.invoiceQty ?? 0);
    const getLineValue = (line: any, qty: number) => {
      const explicitValue = Number(line.actualValue ?? line.value ?? line.invoiceValue ?? 0);
      if (explicitValue > 0) return explicitValue;
      const rate = Number(line.invoiceRate ?? line.poRate ?? line.rate ?? 0);
      return qty * rate;
    };

    // 1. Receipts Filtering
    const filteredReceiptIds = new Set(
      materialIn
        .filter(r => {
          if (selectedFirmId && String(r.firmId || "") !== selectedFirmId) return false;
          const d = r.date || "";
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        })
        .map(r => r.id)
    );

    // 2. Issues Filtering
    const filteredIssueIds = new Set(
      materialIssues
        .filter(i => {
          if (selectedFirmId && String(i.firmId || "") !== selectedFirmId) return false;
          const d = i.date || "";
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        })
        .map(i => i.id)
    );

    // 3. Returns Filtering
    const filteredReturnIds = new Set(
      materialReturnsHeader
        .filter(r => {
          if (selectedFirmId && String(r.firmId || "") !== selectedFirmId) return false;
          const d = r.date || "";
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        })
        .map(r => r.id)
    );

    // Aggregate Receipts
    const receiptMap = new Map(materialIn.map((receipt) => [receipt.id, receipt]));
    packingSlips.forEach(slip => {
      if (!filteredReceiptIds.has(slip.materialInId)) return;
      const receipt = receiptMap.get(slip.materialInId);
      const line = receipt?.lines.find((entry) => entry.id === slip.materialLineId || entry.itemId === slip.materialId);
      const qty = Number(slip.weightKg || 0);
      const lineQty = getLineQty(line || {});
      const lineValue = getLineValue(line || {}, lineQty || qty);
      const rate = lineQty > 0 ? lineValue / lineQty : Number((line as any)?.invoiceRate ?? (line as any)?.poRate ?? (line as any)?.rate ?? 0);
      const current = getMovement(slip.materialId, receipt?.firmId);
      current.receipts += qty;
      current.receiptValue += qty * rate;
    });

    materialIn.forEach(receipt => {
      if (!filteredReceiptIds.has(receipt.id)) return;
      if (receipt.mrrType !== "Reel") {
        receipt.lines.forEach(line => {
          const materialId = String(line.itemId || (line as any).npdId || "").trim();
          if (!materialId || line.lineType === "Service") return;
          const qty = getLineQty(line);
          const current = getMovement(materialId, receipt.firmId);
          current.receipts += qty;
          current.receiptValue += getLineValue(line, qty);
        });
      }
    });

    // Lookup maps (first record wins, same as Array.find) instead of scanning
    // the whole header list for every line, which froze this screen.
    const firstById = <T extends { id: string }>(rows: T[]) => {
      const byId = new Map<string, T>();
      rows.forEach((row) => { if (!byId.has(row.id)) byId.set(row.id, row); });
      return byId;
    };
    const issueById = firstById(materialIssues);
    const returnHeaderById = firstById(materialReturnsHeader);

    // Aggregate Issues
    const issueLineById = new Map(issueLines.map((line) => [line.id, line]));
    reelIssueLines.forEach(l => {
      if (!filteredIssueIds.has(l.materialIssueId)) return;
      const issue = issueById.get(l.materialIssueId);
      const current = getMovement(l.materialId, issue?.firmId);
      const qty = Number(l.weightKg || 0);
      const parentLine = issueLineById.get(l.materialIssueLineId);
      const rate = Number(parentLine?.rate || parentLine?.lastPurchaseRate || parentLine?.openingRate || 0);
      current.issues += qty;
      current.issueValue += qty * rate;
    });

    issueLines.forEach(l => {
      if (!filteredIssueIds.has(l.materialIssueId)) return;
      // SKIP REELS to avoid double counting from reelIssueLines
      if (materialTypeMap.get(l.materialId) === "Reel") return;
      const issue = issueById.get(l.materialIssueId);
      const current = getMovement(l.materialId, issue?.firmId);
      const qty = Number(l.qty || 0);
      current.issues += qty;
      current.issueValue += Number(l.amount ?? qty * Number(l.rate || l.lastPurchaseRate || l.openingRate || 0));
    });

    // Loaded out on loading slips (non-reel, not scrap): counted with Issued Qty.
    getMaterialLoadedQtyByMaterial(loadingSlipsForStock, { firmId: selectedFirmId || undefined, fromDate: fromDate || undefined, toDate: toDate || undefined }).forEach((byFirm, materialId) => {
      if (materialTypeMap.get(materialId) === "Reel") return;
      const material = materials.find((entry) => String(entry.id) === materialId);
      if (isScrapItem({ erp: material?.erpCode, name: material?.name })) return;
      byFirm.forEach((qty, firmId) => {
        const current = getMovement(materialId, firmId);
        current.issues += qty;
        current.issueValue += qty * Number(material?.openingRate || 0);
      });
    });

    // Aggregate Returns
    const returnLineById = new Map(returnLines.map((line) => [line.id, line]));
    reelReturnLines.forEach(l => {
      if (!filteredReturnIds.has(l.materialReturnId)) return;
      const header = returnHeaderById.get(l.materialReturnId);
      const current = getMovement(l.materialId, header?.firmId);
      const qty = Number(l.weightKg || 0);
      const parentLine = returnLineById.get(l.materialReturnLineId);
      const rate = Number(parentLine?.rate || parentLine?.lastPurchaseRate || parentLine?.openingRate || 0);
      current.returns += qty;
      current.returnValue += qty * rate;
    });

    returnLines.forEach(l => {
      if (!filteredReturnIds.has(l.materialReturnId)) return;
      // SKIP REELS to avoid double counting from reelReturnLines
      if (materialTypeMap.get(l.materialId) === "Reel") return;
      const header = returnHeaderById.get(l.materialReturnId);
      const current = getMovement(l.materialId, header?.firmId);
      const qty = Number(l.qty || 0);
      current.returns += qty;
      current.returnValue += Number(l.amount ?? qty * Number(l.rate || l.lastPurchaseRate || l.openingRate || 0));
    });

    return map;
  }, [materials, materialFirmOpenings, packingSlips, materialIn, materialIssues, issueLines, reelIssueLines, materialReturnsHeader, returnLines, reelReturnLines, loadingSlipsForStock, fromDate, toDate, selectedFirmId]);
  const materialDisplayRows = useMemo<MaterialDisplayRow[]>(() => {
    const existingMaterialIds = new Set(materials.map((material) => String(material.id)));
    const virtualRows = new Map<string, MaterialDisplayRow>();

    materialIn.forEach((receipt) => {
      if (receipt.mrrType !== "FG Purchase" && receipt.mrrType !== "Rejection In") return;
      (receipt.lines || []).forEach((line) => {
        const itemId = String(line.itemId || line.npdId || "").trim();
        if (!itemId || existingMaterialIds.has(itemId)) return;
        const item = npdItems.find((entry) => entry.id === itemId);
        if (!item) return;

        const qty = Number(line.actualQty || line.qty || line.invoiceQty || 0);
        const lineValue = Number(line.actualValue || line.value || line.invoiceValue || 0);
        const lineRate = Number(line.rate || line.invoiceRate || (qty > 0 ? lineValue / qty : 0));
        const existing = virtualRows.get(itemId);
        const nextQty = Number(existing?.receiptQty || 0) + qty;
        const nextValue = Number(existing?.receiptValue || 0) + lineValue;
        const fallbackRate = lineRate || Number(item.rate || 0);

        virtualRows.set(itemId, {
          id: item.id,
          type: "Other",
          erpCode: item.erp,
          name: item.name,
          uom: line.uom || item.uom || "",
          openingQty: 0,
          openingRate: nextQty > 0 && nextValue > 0 ? nextValue / nextQty : fallbackRate,
          openingValue: 0,
          receiptQty: nextQty,
          receiptValue: nextValue,
          active: "Yes",
          updatedBy: "Material Receipt",
          updateTimestamp: receipt.updateTimestamp || receipt.timestamp,
          isVirtualReceiptItem: true,
        });
      });
    });

    return [...materials, ...Array.from(virtualRows.values())];
  }, [materialIn, materials, npdItems]);
  const filteredMaterialsBeforeSearch = useMemo(() => {
    const getSortNumber = (value: number | undefined | null) => {
      const numericValue = Number(value);
      return Number.isFinite(numericValue) ? numericValue : -Infinity;
    };

    return [...materialDisplayRows]
      .filter((material) => {
        const matchesType = typeFilter === "All" || material.type === typeFilter;
        const matchesSize = sizeFilter === "All" || formatOptionalNumber(material.size) === sizeFilter;
        const matchesGsm = gsmFilter === "All" || formatOptionalNumber(material.gsm) === gsmFilter;
        const normalizedColor = String(material.color || "").trim();
        const matchesColor =
          colorFilter === "All" ||
          (colorFilter === "Blank" ? normalizedColor === "" : normalizedColor === colorFilter);
        const matchesGroup = groupFilter === "All" || String(material.materialGroupId || "") === groupFilter;
        const matchesTally = (tallyFilter === "All" || (tallyFilter === "Posted" ? isTallyPosted(material) : !isTallyPosted(material))) && matchesPort(String(material.id));
        return matchesType && matchesSize && matchesGsm && matchesColor && matchesGroup && matchesTally;
      })
      .sort((a, b) => {
        let compare = 0;

        if (sortKey === "size") {
          compare =
            getSortNumber(a.size) - getSortNumber(b.size) ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        } else if (sortKey === "gsm") {
          compare =
            getSortNumber(a.gsm) - getSortNumber(b.gsm) ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        } else {
          const timeA = a.updateTimestamp ? new Date(a.updateTimestamp).getTime() : 0;
          const timeB = b.updateTimestamp ? new Date(b.updateTimestamp).getTime() : 0;
          compare = timeB - timeA || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
          return sortDirection === "asc" ? -compare : compare;
        }

        return sortDirection === "asc" ? compare : -compare;
      });
  }, [colorFilter, gsmFilter, groupFilter, materialDisplayRows, sizeFilter, sortDirection, sortKey, typeFilter, tallyFilter, portFilter, portStatusFilter, portSync]);

  const getMaterialStockValues = (material: MaterialDisplayRow, firmId?: string) => {
    const movement = movementSummaryMap.get(`${material.id}::${String(firmId || "")}`) || { openingQty: 0, openingRate: 0, openingValue: 0, receipts: 0, receiptValue: 0, issues: 0, issueValue: 0, returns: 0, returnValue: 0 };
    const openingQty = Number(movement.openingQty || (firmId ? 0 : material.openingQty || 0));
    const hasFirmOpening = Boolean(firmId) && materialFirmOpenings.some((row) => row.materialId === material.id && String(row.firmId || "") === String(firmId));
    const openingRate = hasFirmOpening ? Number(movement.openingRate || 0) : Number(material.openingRate || 0);
    const openingValue = Number(movement.openingValue || (firmId ? 0 : material.openingValue ?? (openingQty * openingRate)));
    const receiptQty = Number(movement.receipts || 0);
    const receiptValue = Number(movement.receiptValue || (receiptQty * openingRate));
    const issueQty = Number(movement.issues || 0);
    const returnQty = Number(movement.returns || 0);
    const issueValue = Number(movement.issueValue || 0);
    const returnValue = Number(movement.returnValue || 0);
    const includeReturns = material.type === "Reel";
    const displayedReturnQty = includeReturns ? returnQty : 0;
    const displayedReturnValue = includeReturns ? returnValue : 0;
    const balance = openingQty + receiptQty + displayedReturnQty - issueQty;
    const closingValue = openingValue + receiptValue + displayedReturnValue - issueValue;
    const effectiveRate = balance !== 0 ? closingValue / balance : openingRate;

    return {
      openingQty,
      openingRate,
      openingValue,
      receiptQty,
      receiptValue,
      issueQty,
      issueValue,
      returnQty: displayedReturnQty,
      balance,
      closingValue,
      effectiveRate,
    };
  };

  const visibleFirms = useMemo(() => firms.slice().sort((a, b) => a.firmName.localeCompare(b.firmName)), [firms]);
  const displayFirms = useMemo(() => typeFilter === "Reel" ? visibleFirms.filter((firm) => String(firm.id) === String(unitOneFirm?.id || "")) : visibleFirms, [typeFilter, unitOneFirm?.id, visibleFirms]);
  const showReturnsColumn = typeFilter !== "Other";
  const firmColumnCount = showReturnsColumn ? 7 : 6;
  const showGroupColumn = typeFilter !== "Reel";
  const groupNameById = useMemo(() => new Map(materialGroups.map((group) => [String(group.id), group.name])), [materialGroups]);
  // Columns before the firm blocks: SL, Type, ERP, Name, [Group], [Size, GSM, BF], GST, HSN, [Color].
  const leadingColumnCount = 6 + (showGroupColumn ? 1 : 0) + (typeFilter !== "Other" ? 4 : 0);
  const getMaterialFirmStocks = (material: MaterialDisplayRow) => {
    return visibleFirms.map((firm) => ({
      firm,
      values: material.type === "Reel" && String(firm.id) !== String(unitOneFirm?.id || "")
        ? getMaterialStockValues(material, "__reel-hidden-firm__")
        : getMaterialStockValues(material, String(firm.id)),
    }));
  };
  // Table search: only the columns the table shows (SL and Actions skipped).
  const filteredMaterials = useTableSearch(
    filteredMaterialsBeforeSearch,
    searchTerm,
    (material) => {
      const isVirtualReceiptItem = Boolean(material.isVirtualReceiptItem);
      const showSpecs = typeFilter !== "Other";
      const gstRate = Number(material.gstRate ?? 0);
      const firmValues = getMaterialFirmStocks(material)
        .filter(({ firm }) => displayFirms.some((displayFirm) => String(displayFirm.id) === String(firm.id)))
        .flatMap(({ values }) => [values.openingQty, values.openingRate, values.receiptQty, values.issueQty, ...(showReturnsColumn ? [values.returnQty] : []), values.balance, values.closingValue]);
      return [
        isVirtualReceiptItem ? "FG" : material.type,
        material.erpCode,
        material.name,
        groupNameById.get(String(material.materialGroupId || "")) || "",
        showSpecs ? material.size : "",
        showSpecs ? material.gsm : "",
        showSpecs ? material.bf : "",
        `${gstRate.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`,
        gstRate,
        material.hsnCode,
        showSpecs ? material.color : "",
        ...firmValues,
        material.uom,
      ];
    },
    [typeFilter, displayFirms, showReturnsColumn, visibleFirms, movementSummaryMap, materialFirmOpenings, unitOneFirm, groupNameById],
  );

  const metrics = useMemo(() => {
    let openingQtyTotal = 0;
    let openingValueTotal = 0;
    let receiptQtyTotal = 0;
    let receiptValueTotal = 0;
    let issueQtyTotal = 0;
    let issueValueTotal = 0;
    let returnQtyTotal = 0;
    let closingQtyTotal = 0;
    let closingValueTotal = 0;

    filteredMaterials.forEach((material) => {
      getMaterialFirmStocks(material).forEach(({ values }) => {
        openingQtyTotal += values.openingQty;
        openingValueTotal += values.openingValue;
        receiptQtyTotal += values.receiptQty;
        receiptValueTotal += values.receiptValue;
        issueQtyTotal += values.issueQty;
        issueValueTotal += values.issueValue;
        returnQtyTotal += values.returnQty;
        closingQtyTotal += values.balance;
        closingValueTotal += values.closingValue;
      });
    });

    return {
      total: filteredMaterials.length,
      active: filteredMaterials.filter((material) => material.active !== "No").length,
      openingQtyTotal,
      openingValueTotal,
      receiptQtyTotal,
      receiptValueTotal,
      issueQtyTotal,
      issueValueTotal,
      returnQtyTotal,
      closingQtyTotal,
      closingValueTotal,
    };
  }, [filteredMaterials, movementSummaryMap, unitOneFirm, visibleFirms]);
  const FIRM_STOCK_FIELDS: Record<string, keyof ReturnType<typeof getMaterialStockValues>> = {
    "Opening Qty": "openingQty",
    "Opening Rate": "openingRate",
    "Receipt Qty": "receiptQty",
    "Issued Qty": "issueQty",
    "Return Qty": "returnQty",
    "Closing Stock Qty": "balance",
    "Closing Value": "closingValue",
  };
  const { sorted: sortedMaterials, sort: columnSort, toggle: toggleColumnSort, setSort: setColumnSort } = useTableSort(filteredMaterials, (material, key) => {
    if (key.startsWith("firm::")) {
      const [, firmId, field] = key.split("::");
      const stock = getMaterialFirmStocks(material).find(({ firm }) => String(firm.id) === firmId);
      return stock ? Number(stock.values[field as keyof ReturnType<typeof getMaterialStockValues>] || 0) : null;
    }
    switch (key) {
      case "type": return material.isVirtualReceiptItem ? "FG" : material.type;
      case "gstRate": return Number(material.gstRate ?? 0);
      case "group": return groupNameById.get(String(material.materialGroupId || "")) || "";
      default: return (material as any)[key];
    }
  }, [movementSummaryMap, materialFirmOpenings, unitOneFirm, visibleFirms, groupNameById]);
  useEffect(() => { setColumnSort(null); }, [typeFilter, setColumnSort]);
  // Size / GSM keep the page's own sort (with its tie-breaks); every other column uses the table sort. Only one is active at a time.
  const materialSort: SortState = columnSort ?? (sortKey !== "updated" ? { key: sortKey, direction: sortDirection } : null);
  const toggleMaterialSort = (key: string) => {
    if (key === "size" || key === "gsm") {
      setColumnSort(null);
      handleSort(key);
      return;
    }
    if (sortKey !== "updated") {
      setSortKey("updated");
      setSortDirection("desc");
    }
    toggleColumnSort(key);
  };
  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems: paginatedMaterials } = useClientPagination(sortedMaterials, 25);

  const [formData, setFormData] = useState(() => createInitialFormState(materials, reelGroup?.id || ""));
  const [openingReels, setOpeningReels] = useState<OpeningReelDraft[]>([]);
  const [openingReelSupplierId, setOpeningReelSupplierId] = useState("");
  const [openingReelsAreFirmSpecific, setOpeningReelsAreFirmSpecific] = useState(false);
  const reelErpStartNumber = settings[0]?.reelErpStartNumber || 1;
  const otherMaterialErpStartNumber = settings[0]?.otherMaterialErpStartNumber || 1;

  useEffect(() => {
    if (searchParams.get("new") !== "1" || isFormOpen || materials.length === 0) return;
    let activeFirmId = "";
    try { activeFirmId = String(JSON.parse(window.localStorage.getItem("activeFirm") || "{}").id || ""); } catch {}
    const firmId = activeFirmId || String(firms[0]?.id || "");
    setSelectedFirmId(firmId);
    setEditingId(null);
    setFormData(createInitialFormState(materials, reelGroup?.id || "", reelErpStartNumber));
    setOpeningReels([]);
    setOpeningReelSupplierId("");
    setOpeningReelsAreFirmSpecific(false);
    if (searchParams.get("type") === "Other") {
      setFormData((current) => syncReelDefaults("Other", { ...current, type: "Other" as MaterialType, name: "", uom: current.uom || "CM", materialGroupId: "", size: "", gsm: "", bf: "" }));
    }
    // Opened from another form's + button: go back there after saving.
    const returnTo = searchParams.get("returnTo") || "";
    returnToRef.current = returnTo.startsWith("/") ? returnTo : "";
    // Opened in a new tab from the MRR form's + button: tell that tab and close after saving.
    closeAfterSaveRef.current = searchParams.get("closeAfter") === "1";
    setIsFormOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("new");
    next.delete("type");
    next.delete("returnTo");
    next.delete("closeAfter");
    setSearchParams(next, { replace: true });
  }, [firms, isFormOpen, materials, reelErpStartNumber, reelGroup, searchParams, setSearchParams]);

  useEffect(() => {
    if (openingReels.length === 0) return;
    const supplierIds = Array.from(new Set(openingReels.map((row) => String(row.supplierId || "").trim())));
    setOpeningReelSupplierId(supplierIds.length === 1 ? supplierIds[0] : "");
  }, [openingReels]);

  const unitOptions = useMemo(
    () =>
      units
        .filter((unit) => unit.active !== "No")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((unit) => ({ value: unit.name, label: unit.name })),
    [units]
  );

  const colorOptions = useMemo(
    () =>
      colors
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((color) => ({ value: color.name, label: color.name })),
    [colors]
  );

  const gstRateOptions = useMemo(
    () => gstRateMasters
      .filter((entry) => entry.active !== "No" && !isExportGstRateMaster(entry))
      .sort((a, b) => Number(a.rate || 0) - Number(b.rate || 0))
      .map((entry) => ({ value: String(Number(entry.rate || 0)), label: entry.name })),
    [gstRateMasters]
  );

  const openingReelTotals = useMemo(() => {
    const rows = openingReels
      .map((row) => {
        const weightKg = parseNumericInput(row.weightKg);
        const openingRate = parseNumericInput(row.openingRate);
        return {
          weightKg: weightKg === "" ? 0 : Number(weightKg),
          openingRate: openingRate === "" ? 0 : Number(openingRate),
        };
      })
      .filter((row) => row.weightKg > 0);
    const openingQty = round2(rows.reduce((sum, row) => sum + row.weightKg, 0));
    const openingValue = round2(rows.reduce((sum, row) => sum + row.weightKg * row.openingRate, 0));
    const openingRate = openingQty > 0 ? round2(openingValue / openingQty) : 0;
    return { openingQty, openingRate, openingValue };
  }, [openingReels]);

  const createOpeningReelDraft = (): OpeningReelDraft => ({
    id: crypto.randomUUID(),
    supplierId: openingReelSupplierId || undefined,
    ourReelNo: "",
    weightKg: "",
    openingRate: "",
  });

  const getOpeningReelsForMaterial = (material: Material, firmId: string): OpeningReelDraft[] => {
    const explicitRows = packingSlips
      .filter((slip) => slip.materialId === material.id && isOpeningReelPackingSlip(slip) && String(slip.firmId || "") === firmId)
      .sort((a, b) => String(a.ourReelNo || "").localeCompare(String(b.ourReelNo || ""), undefined, { numeric: true }))
      .map((slip) => ({
        id: slip.id,
        existingSlipId: slip.id,
        materialLineId: slip.materialLineId,
        supplierId: slip.supplierId || "",
        ourReelNo: String(slip.ourReelNo || ""),
        weightKg: formatOptionalNumber(slip.weightKg),
        openingRate: formatOptionalNumber(slip.openingRate),
      }));
    if (explicitRows.length > 0) return explicitRows;
    const opening = materialFirmOpenings.find((row) => row.materialId === material.id && String(row.firmId || "") === firmId);
    if (material.type !== "Reel" || Number(opening?.openingQty || 0) <= 0) return [];
    return [{
      id: crypto.randomUUID(),
      isLegacyOpening: true,
      ourReelNo: "",
      weightKg: formatOptionalNumber(opening?.openingQty),
      openingRate: formatOptionalNumber(opening?.openingRate),
    }];
  };

  const [firmOpeningDrafts, setFirmOpeningDrafts] = useState<Record<string, { qty: string; rate: string }>>({});
  const firmOpeningTouchedRef = useRef(false);
  const firmOpeningFormKeyRef = useRef("");
  useEffect(() => {
    if (!isFormOpen) {
      firmOpeningFormKeyRef.current = "";
      return;
    }
    const key = editingId || "new";
    if (firmOpeningFormKeyRef.current !== key) {
      firmOpeningFormKeyRef.current = key;
      firmOpeningTouchedRef.current = false;
    } else if (firmOpeningTouchedRef.current) {
      return;
    }
    const next: Record<string, { qty: string; rate: string }> = {};
    if (editingId) {
      materialFirmOpenings
        .filter((row) => row.materialId === editingId)
        .forEach((row) => {
          next[String(row.firmId)] = { qty: formatOptionalNumber(row.openingQty), rate: formatOptionalNumber(row.openingRate) };
        });
    }
    setFirmOpeningDrafts(next);
  }, [editingId, isFormOpen, materialFirmOpenings]);

  useEffect(() => {
    if (!isFormOpen || !editingId) return;
    const material = materials.find((row) => row.id === editingId);
    if (!material) return;
    const firmId = material.type === "Reel" ? String(unitOneFirm?.id || "") : String(formData.firmId || "").trim();
    if (!firmId) {
      setFormData((current) => ({ ...current, openingQty: "", openingRate: "", openingValue: "" }));
      setOpeningReels([]);
      setOpeningReelSupplierId("");
      setOpeningReelsAreFirmSpecific(false);
      return;
    }
    const opening = materialFirmOpenings.find((row) => row.materialId === editingId && String(row.firmId || "") === firmId);
    const nextOpeningReels = getOpeningReelsForMaterial(material, firmId);
    setFormData((current) => ({
      ...current,
      openingQty: formatOptionalNumber(opening?.openingQty),
      openingRate: formatOptionalNumber(opening?.openingRate),
      openingValue: formatOptionalNumber(opening?.openingValue),
    }));
    setOpeningReels(nextOpeningReels);
    setOpeningReelsAreFirmSpecific(packingSlips.some((slip) => slip.materialId === editingId && String(slip.firmId || "") === firmId && isOpeningReelPackingSlip(slip)));
    const supplierIds = Array.from(new Set(nextOpeningReels.map((row) => String(row.supplierId || "").trim()).filter(Boolean)));
    setOpeningReelSupplierId(supplierIds.length === 1 ? supplierIds[0] : "");
  }, [editingId, formData.firmId, isFormOpen, materialFirmOpenings, materials, packingSlips, unitOneFirm?.id]);

  const connectedReelsForCurrentMaterial = useMemo<ConnectedReelRow[]>(() => {
    if (formData.type !== "Reel") return [];
    const currentErpCode = normalizeMaterialErp(formData.erpCode);
    const matchingMaterialIds = new Set(
      materials
        .filter((material) =>
          material.type === "Reel" &&
          (
            (editingId && material.id === editingId) ||
            (!!currentErpCode && normalizeMaterialErp(material.erpCode) === currentErpCode)
          )
        )
        .map((material) => material.id)
    );
    if (matchingMaterialIds.size === 0) return [];
    const receiptNoById = new Map(materialIn.map((entry) => [entry.id, entry.transactionNo]));
    return packingSlips
      .filter((slip) => matchingMaterialIds.has(slip.materialId) && (!formData.firmId || slip.firmId === formData.firmId))
      .map((slip) => ({
        id: slip.id,
        ourReelNo: String(slip.ourReelNo || ""),
        weightKg: Number(slip.weightKg || 0),
        openingRate: slip.openingRate,
        source: isOpeningReelPackingSlip(slip) ? "Opening" : receiptNoById.get(slip.materialInId) || "MRR / Receipt",
        isOpening: isOpeningReelPackingSlip(slip),
      }))
      .sort((a, b) => String(a.ourReelNo || "").localeCompare(String(b.ourReelNo || ""), undefined, { numeric: true }));
  }, [editingId, formData.erpCode, formData.firmId, formData.type, materialIn, materials, packingSlips]);
  const { sorted: sortedConnectedReels, sort: reelSort, toggle: toggleReelSort } = useTableSort(connectedReelsForCurrentMaterial, (row, key) => {
    if (key === "weightKg") return round2(row.weightKg);
    if (key === "openingRate") return row.openingRate ?? null;
    return (row as any)[key];
  });

  useEffect(() => {
    setPage(1);
  }, [colorFilter, gsmFilter, groupFilter, searchTerm, setPage, sizeFilter, sortDirection, sortKey, typeFilter, tallyFilter, portFilter, portStatusFilter]);

  function resetForm(nextMaterials = materials, nextReelGroupId = reelGroup?.id || "") {
    setFormData(createInitialFormState(nextMaterials, nextReelGroupId, reelErpStartNumber));
    setOpeningReels([]);
    setOpeningReelSupplierId("");
    setOpeningReelsAreFirmSpecific(false);
    setEditingId(null);
    setIsFormOpen(false);
    setShowGroupModal(false);
    setShowUnitModal(false);
    setNewGroupName("");
    setNewUnitName("");
  }

  function syncReelDefaults(nextType: MaterialType, current = formData) {
    if (nextType === "Reel") {
      return {
        ...current,
        type: "Reel" as MaterialType,
        uom: "KGS",
        materialGroupId: reelGroup?.id || current.materialGroupId,
        color: current.color || "",
        erpCode: editingId ? current.erpCode : getNextNumericErpCode(materials, reelErpStartNumber),
      };
    }
    return {
      ...current,
      type: "Other" as MaterialType,
      uom: "CM",
      color: "",
      erpCode: editingId ? current.erpCode : nextOtherMaterialErp(materials, npdErpSet),
    };
  }

  const [isSyncing, setIsSyncing] = useState(false);

  function handleSort(key: MaterialSortKey) {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDirection(key === "updated" ? "desc" : "asc");
  }

  async function handleTallySync() {
    if (!await confirm("Do you want to start Tally synchronization now?")) return;
    setIsSyncing(true);
    try {
      const response = await fetch("/api/tally/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });
      const data = await response.json();
      if (response.ok) {
        alert("Sync process completed! Refreshing data...");
        // Reload materials to see updated sync status
        window.location.reload();
      } else {
        alert("Sync failed: " + (data.error || "Unknown error"));
      }
    } catch (error) {
      console.error("Tally Sync Error:", error);
      alert("An error occurred during sync. Check console for details.");
    } finally {
      setIsSyncing(false);
    }
  }

  function handleOpenNew() {
    setEditingId(null);
    setFormData(createInitialFormState(materials, reelGroup?.id || "", reelErpStartNumber));
    setOpeningReels([]);
    setOpeningReelSupplierId("");
    setOpeningReelsAreFirmSpecific(false);
    setIsFormOpen(true);
  }

  function handleEdit(material: Material) {
    setEditingId(material.id);
    setFormData({
      firmId: selectedFirmId,
      type: material.type,
      erpCode: String(material.erpCode ?? ""),
      name: material.type === "Other" ? material.name : "",
      uom: material.type === "Reel" ? "KGS" : material.uom || "CM",
      materialGroupId: material.materialGroupId || (material.type === "Reel" ? reelGroup?.id || "" : ""),
      color: material.color || "",
      size: formatOptionalNumber(material.size),
      gsm: formatOptionalNumber(material.gsm),
      bf: formatOptionalNumber(material.bf),
      openingQty: "",
      openingRate: "",
      openingValue: "",
      gstRate: formatOptionalNumber(material.gstRate) || "0",
      hsnCode: String(material.hsnCode || ""),
      remarks: material.remarks || "",
      active: material.active === "No" ? "No" : "Yes",
      approvalRequired: material.approvalRequired === "Yes" ? "Yes" : "No",
      approvedVendors: parseApprovedVendors(material.approvedVendors).map((entry) => ({ supplierId: entry.supplierId, rate: String(entry.rate) })),
      make: material.make || "",
      specifications: material.specifications || "",
      photo: material.photo || "",
      drawing: material.drawing || "",
    });
    setOpeningReels([]);
    setOpeningReelSupplierId("");
    setOpeningReelsAreFirmSpecific(false);
    setIsFormOpen(true);
  }

  async function handleDelete(id: string) {
    if (!await confirm("Are you sure you want to delete this item?")) return;
    setMaterials(materials.filter((material) => material.id !== id));
  }

  function handleToggleActive(material: Material) {
    const timestamp = new Date().toISOString();
    setMaterials(
      materials.map((row) =>
        row.id === material.id
          ? {
              ...row,
              active: material.active === "No" ? "Yes" : "No",
              updatedBy: "System User",
              updateTimestamp: timestamp,
            }
          : row
      )
    );
  }

  async function handleCreateGroup(event: React.FormEvent) {
    event.preventDefault();
    if (!newGroupName.trim()) return;
    const normalizedName = newGroupName.trim();
    const existing = materialGroups.find((group) => normalizeText(group.name) === normalizedName.toLowerCase());
    if (existing) {
      setFormData((prev) => ({ ...prev, materialGroupId: existing.id }));
      setShowGroupModal(false);
      setNewGroupName("");
      return;
    }
    setSavingGroup(true);
    const timestamp = new Date().toISOString();
    const nextGroup: MaterialGroup = { id: crypto.randomUUID(), name: normalizedName, updatedBy: "System User", updateTimestamp: timestamp };
    try {
      await setMaterialGroups([...materialGroups, nextGroup]);
      setFormData((prev) => ({ ...prev, materialGroupId: nextGroup.id }));
      setShowGroupModal(false);
      setNewGroupName("");
    } catch (error) {
      console.error("Failed to save material group:", error);
      alert(`Material group could not be saved: ${(error as Error)?.message || "please try again."}`);
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleCreateUnit(event: React.FormEvent) {
    event.preventDefault();
    if (!newUnitName.trim()) return;
    const normalizedName = newUnitName.trim();
    const existing = units.find((unit) => normalizeText(unit.name) === normalizedName.toLowerCase());
    if (existing) {
      setFormData((prev) => ({ ...prev, uom: existing.name }));
      setShowUnitModal(false);
      setNewUnitName("");
      return;
    }
    setSavingUnit(true);
    const timestamp = new Date().toISOString();
    const nextUnit: UnitMaster = { id: crypto.randomUUID(), name: normalizedName, active: "Yes", updatedBy: "System User", updateTimestamp: timestamp };
    try {
      await setUnits([...units, nextUnit]);
      setFormData((prev) => ({ ...prev, uom: nextUnit.name }));
      setShowUnitModal(false);
      setNewUnitName("");
    } catch (error) {
      console.error("Failed to save unit:", error);
    } finally {
      setSavingUnit(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const normalizedType = formData.type;
    // Other materials keep opening stock per firm in the Opening Stock table;
    // only Reel uses the single Unit-I firm below.
    const firmId = normalizedType === "Reel" ? String(unitOneFirm?.id || "") : "";
    const firmOpeningRows = normalizedType === "Other"
      ? visibleFirms.map((firm) => {
          const draft = firmOpeningDrafts[String(firm.id)] || { qty: "", rate: "" };
          return { firmId: String(firm.id), firmName: getFirmDisplayName(firm), qtyText: String(draft.qty || "").trim(), rateText: String(draft.rate || "").trim() };
        })
      : [];
    const badOpening = firmOpeningRows.find((row) =>
      [row.qtyText, row.rateText].some((text) => text !== "" && (!Number.isFinite(Number(text)) || Number(text) < 0))
    );
    if (badOpening) {
      alert(`Opening Qty and Opening Rate for ${badOpening.firmName} must be zero or greater.`);
      return;
    }
    if (normalizedType === "Reel" && !firmId) {
      alert("Unit-I is not configured in Firm Master. Reel opening stock cannot be saved.");
      return;
    }
    if (firmId && !firms.some((firm) => String(firm.id) === firmId)) {
      alert("The selected firm no longer exists. Please select an active firm before saving.");
      return;
    }
    const uom = normalizedType === "Reel" ? "KGS" : String(formData.uom || "").trim() || "CM";
    const timestamp = new Date().toISOString();
    const size = parseNumericInput(formData.size);
    const gsm = parseNumericInput(formData.gsm);
    const bf = parseNumericInput(formData.bf);
    const color = String(formData.color || "").trim();
    const openingQty = parseNumericInput(formData.openingQty);
    const openingRate = parseNumericInput(formData.openingRate);
    const openingValueInput = parseNumericInput(formData.openingValue);
    const gstRateInput = parseNumericInput(formData.gstRate);
    const gstRate = gstRateInput === "" ? 0 : Number(gstRateInput);
    const openingValue = openingValueInput !== "" ? Number(openingValueInput) : openingQty !== "" && openingRate !== "" ? Number(openingQty) * Number(openingRate) : undefined;
    if (firmId && normalizedType === "Other") {
      const openingInputs = [openingQty, openingRate, openingValue].filter((value) => value !== "");
      if (openingInputs.some((value) => !Number.isFinite(Number(value)) || Number(value) < 0)) {
        alert("Opening Qty, Opening Rate, and Opening Value must be valid non-negative numbers.");
        return;
      }
    }
    if (normalizedType === "Reel" && (size === "" || gsm === "" || bf === "" || !color)) {
      alert("Size, GSM, BF, and Color are required for Reel.");
      return;
    }
    if (normalizedType === "Other" && !formData.materialGroupId) {
      alert("Item Group is required for Other items.");
      return;
    }
    if (normalizedType === "Other" && !formData.name.trim()) {
      alert("Item Name is required for Other items.");
      return;
    }
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
      alert("GST Rate must be between 0 and 100.");
      return;
    }
    if (!editingId && isMaterialsLoading) {
      alert("Material list is still loading. Please try again in a moment.");
      return;
    }
    const existing = editingId ? materials.find(m => m.id === editingId) : null;
    const rawErpCode = String(formData.erpCode || "").trim();
    const erpCode = normalizedType === "Other" ? rawErpCode : normalizeMaterialErp(rawErpCode);
    if (normalizedType === "Other" && !/^\d{8}$/.test(erpCode)) {
      alert("ERP Code for Other materials must be exactly 8 digits.");
      return;
    }
    if (normalizedType !== "Other" && !erpCode) {
      alert("ERP Code is required and must be a positive whole number.");
      return;
    }
    const duplicateErp = materials.find(
      (material) =>
        material.id !== editingId &&
        (normalizedType === "Other"
          ? String(material.erpCode || "").trim() === erpCode
          : normalizeMaterialErp(material.erpCode) === erpCode)
    );
    if (duplicateErp) {
      alert(`ERP Code ${erpCode} already exists for ${duplicateErp.name || "another material"}.`);
      return;
    }

    const normalizedOpeningReels = firmId && normalizedType === "Reel"
      ? openingReels
          .map((row) => {
            const ourReelNo = String(row.ourReelNo || "").trim();
            const weightKgValue = parseNumericInput(row.weightKg);
            const openingRateValue = parseNumericInput(row.openingRate);
            const hasAnyValue = Boolean(ourReelNo || String(row.weightKg || "").trim() || String(row.openingRate || "").trim());
            return {
              ...row,
              ourReelNo,
              weightKg: weightKgValue === "" ? 0 : Number(weightKgValue),
              openingRate: openingRateValue === "" ? 0 : Number(openingRateValue),
              hasAnyValue,
            };
          })
          .filter((row) => row.hasAnyValue)
      : [];

    for (const row of normalizedOpeningReels) {
      if (!row.ourReelNo) {
        alert("Our Reel No. is required for every opening reel row.");
        return;
      }
      if (!Number.isFinite(row.weightKg) || row.weightKg <= 0) {
        alert(`Opening Stock KG for reel ${row.ourReelNo} must be greater than 0.`);
        return;
      }
      if (!Number.isFinite(row.openingRate) || row.openingRate < 0) {
        alert(`Opening Rate for reel ${row.ourReelNo} must be zero or greater.`);
        return;
      }
    }

    const duplicateDraftReel = normalizedOpeningReels.find((row, index) =>
      normalizedOpeningReels.findIndex((candidate) => normalizeText(candidate.ourReelNo) === normalizeText(row.ourReelNo)) !== index
    );
    if (duplicateDraftReel) {
      alert(`Our Reel No. ${duplicateDraftReel.ourReelNo} is duplicated in opening reel rows.`);
      return;
    }

    const materialId = editingId || crypto.randomUUID();
    const duplicatePackingSlip = normalizedOpeningReels.find((row) =>
      packingSlips.some((slip) => {
        if (normalizeText(slip.ourReelNo) !== normalizeText(row.ourReelNo)) return false;
        if (slip.id === row.existingSlipId) return false;
        return true;
      })
    );
    if (duplicatePackingSlip) {
      alert(`Our Reel No. ${duplicatePackingSlip.ourReelNo} already exists.`);
      return;
    }

    if (editingId) {
      const retainedSlipIds = new Set(normalizedOpeningReels.map((row) => row.existingSlipId).filter(Boolean));
      const removedUsedSlip = packingSlips.find((slip) =>
        slip.materialId === editingId &&
        slip.firmId === firmId &&
        isOpeningReelPackingSlip(slip) &&
        !retainedSlipIds.has(slip.id) &&
        (
          reelIssueLines.some((line) => line.packingSlipId === slip.id) ||
          reelReturnLines.some((line) => line.packingSlipId === slip.id)
        )
      );
      if (removedUsedSlip) {
        alert(`Opening reel ${removedUsedSlip.ourReelNo} is already used in movement and cannot be removed.`);
        return;
      }
    }

    const reelOpeningQty = round2(normalizedOpeningReels.reduce((sum, row) => sum + row.weightKg, 0));
    const reelOpeningValue = round2(normalizedOpeningReels.reduce((sum, row) => sum + row.weightKg * row.openingRate, 0));
    const reelOpeningRate = reelOpeningQty > 0 ? round2(reelOpeningValue / reelOpeningQty) : 0;
    const useFirmReelBalance = normalizedType === "Reel" && (openingReelsAreFirmSpecific || normalizedOpeningReels.length > 0);
    const savedOpeningQty = !firmId ? undefined : useFirmReelBalance ? reelOpeningQty : openingQty === "" ? undefined : Number(openingQty);
    const savedOpeningRate = !firmId ? undefined : useFirmReelBalance ? reelOpeningRate : openingRate === "" ? undefined : Number(openingRate);
    const savedOpeningValue = !firmId ? undefined : useFirmReelBalance ? reelOpeningValue : openingValue;

    if (materialUploadBusy) {
      alert("Please wait until the photo / drawing finishes uploading.");
      return;
    }
    if (canApproveVendors && formData.approvalRequired === "Yes") {
      const picked = formData.approvedVendors.filter((row) => row.supplierId);
      if (picked.length === 0) {
        alert("Approval Required is Yes: add at least one approved vendor with its rate.");
        return;
      }
      if (picked.some((row) => !(Number(row.rate) > 0))) {
        alert("Enter an approved rate greater than 0 for every approved vendor.");
        return;
      }
    }
    setIsSubmitting(true);
    try {
      let reelGroupId = reelGroup?.id || "";
      if (normalizedType === "Reel" && !reelGroupId) {
        const nextReelGroup: MaterialGroup = { id: crypto.randomUUID(), name: "Reel", updatedBy: "System User", updateTimestamp: timestamp };
        await setMaterialGroups([...materialGroups, nextReelGroup]);
        reelGroupId = nextReelGroup.id;
      }
      const nextMaterial: Material = {
        ...existing,
        id: materialId,
        firmId: existing?.firmId,
        type: normalizedType,
        erpCode: erpCode || undefined,
        name: normalizedType === "Reel" ? getReelDisplayName(erpCode, Number(size), Number(gsm), Number(bf), color) : formData.name.trim(),
        uom,
        materialGroupId: normalizedType === "Reel" ? reelGroupId || undefined : formData.materialGroupId || undefined,
        color: normalizedType === "Reel" ? color : null,
        size: normalizedType === "Reel" ? Number(size) : undefined,
        gsm: normalizedType === "Reel" ? Number(gsm) : undefined,
        bf: normalizedType === "Reel" ? Number(bf) : undefined,
        openingQty: existing?.openingQty,
        openingRate: existing?.openingRate,
        openingValue: existing?.openingValue,
        gstRate,
        hsnCode: String(formData.hsnCode || "").trim() || null,
        remarks: String(formData.remarks || "").trim() || undefined,
        active: formData.active,
        make: String(formData.make || "").trim() || undefined,
        specifications: String(formData.specifications || "").trim() || undefined,
        photo: formData.photo || undefined,
        drawing: formData.drawing || undefined,
        ...(canApproveVendors
          ? {
              approvalRequired: formData.approvalRequired,
              approvedVendors: formData.approvedVendors
                .filter((row) => row.supplierId)
                .map((row) => ({ supplierId: row.supplierId, rate: Math.round(Number(row.rate || 0) * 100) / 100 })),
            }
          : {}),
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };
      const nextMaterials = editingId ? materials.map((material) => (material.id === editingId ? nextMaterial : material)) : [nextMaterial, ...materials];
      await setMaterials(nextMaterials);
      if (normalizedType === "Other") {
        const changedOpenings: MaterialFirmOpening[] = [];
        firmOpeningRows.forEach((row) => {
          const existingOpening = materialFirmOpenings.find((opening) => opening.materialId === materialId && String(opening.firmId || "") === row.firmId);
          if (!existingOpening && row.qtyText === "" && row.rateText === "") return;
          const qty = row.qtyText === "" ? 0 : round2(Number(row.qtyText));
          const rate = row.rateText === "" ? 0 : round2(Number(row.rateText));
          const value = round2(qty * rate);
          if (existingOpening && Number(existingOpening.openingQty || 0) === qty && Number(existingOpening.openingRate || 0) === rate && Number(existingOpening.openingValue || 0) === value) return;
          changedOpenings.push({
            ...(existingOpening || {}),
            id: existingOpening?.id || crypto.randomUUID(),
            materialId,
            firmId: row.firmId,
            openingQty: qty,
            openingRate: rate,
            openingValue: value,
            updatedBy: "System User",
            updateTimestamp: timestamp,
          });
        });
        if (changedOpenings.length > 0) {
          const changedIds = new Set(changedOpenings.map((row) => row.id));
          await setMaterialFirmOpenings([...materialFirmOpenings.filter((row) => !changedIds.has(row.id)), ...changedOpenings]);
        }
      }
      if (firmId) {
        const existingOpening = materialFirmOpenings.find((row) => row.materialId === materialId && String(row.firmId || "") === firmId);
        const nextOpening: MaterialFirmOpening = {
          ...(existingOpening || {}),
          id: existingOpening?.id || crypto.randomUUID(),
          materialId,
          firmId,
          openingQty: savedOpeningQty === undefined ? 0 : savedOpeningQty,
          openingRate: savedOpeningRate === undefined ? 0 : savedOpeningRate,
          openingValue: savedOpeningValue === undefined ? 0 : savedOpeningValue,
          updatedBy: "System User",
          updateTimestamp: timestamp,
        };
        await setMaterialFirmOpenings([
          ...materialFirmOpenings.filter((row) => row.id !== nextOpening.id),
          nextOpening,
        ]);
      }
      if (normalizedType === "Reel" && firmId) {
        const openingSlipIds = new Set(normalizedOpeningReels.map((row) => row.existingSlipId).filter(Boolean));
        const nextPackingSlips = [
          ...packingSlips.filter((slip) => !(slip.materialId === materialId && slip.firmId === firmId && isOpeningReelPackingSlip(slip) && !openingSlipIds.has(slip.id))),
        ];
        normalizedOpeningReels.forEach((row) => {
          const existingSlipIndex = nextPackingSlips.findIndex((slip) => slip.id === row.existingSlipId);
          const slipId = row.existingSlipId || row.id || crypto.randomUUID();
          const nextSlip: MaterialInPackingSlip = {
            ...(existingSlipIndex >= 0 ? nextPackingSlips[existingSlipIndex] : {}),
            id: slipId,
            firmId,
            supplierId: row.supplierId || undefined,
            materialInId: OPENING_REEL_MATERIAL_IN_ID,
            materialLineId: row.materialLineId || slipId,
            materialId,
            ourReelNo: row.ourReelNo,
            weightKg: row.weightKg,
            openingRate: row.openingRate,
            updatedBy: "System User",
            updateTimestamp: timestamp,
          };
          if (existingSlipIndex >= 0) nextPackingSlips[existingSlipIndex] = nextSlip;
          else nextPackingSlips.push(nextSlip);
        });
        await setPackingSlips(nextPackingSlips);
      } else if (editingId && firmId) {
        await setPackingSlips(packingSlips.filter((slip) => !(slip.materialId === editingId && slip.firmId === firmId && isOpeningReelPackingSlip(slip))));
      }
      resetForm(nextMaterials, reelGroupId);
      if (closeAfterSaveRef.current && !editingId) {
        closeAfterSaveRef.current = false;
        try { window.localStorage.setItem(CREATED_MATERIAL_STORAGE_KEY, JSON.stringify({ id: materialId, at: Date.now() })); } catch { /* storage blocked */ }
        window.close();
        return;
      }
      if (returnToRef.current && !editingId) {
        const target = returnToRef.current;
        returnToRef.current = "";
        navigate(`${target}${target.includes("?") ? "&" : "?"}createdMaterialId=${encodeURIComponent(materialId)}`);
      }
    } catch (error) {
      console.error("Failed to save material:", error);
      alert(error instanceof Error ? error.message : "Failed to save material.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const sizeOptions = useMemo(() => {
    const values = Array.from(new Set(materials.map((material) => formatOptionalNumber(material.size)).filter(Boolean)));
    return values.sort((a, b) => Number(a) - Number(b));
  }, [materials]);

  const gsmOptions = useMemo(() => {
    const values = Array.from(new Set(materials.map((material) => formatOptionalNumber(material.gsm)).filter(Boolean)));
    return values.sort((a, b) => Number(a) - Number(b));
  }, [materials]);

  // Groups that have at least one material of the selected type.
  const groupFilterOptions = useMemo(() => {
    const usedGroupIds = new Set(
      materials
        .filter((material) => typeFilter === "All" || material.type === typeFilter)
        .map((material) => String(material.materialGroupId || ""))
        .filter(Boolean)
    );
    return materialGroups
      .filter((group) => usedGroupIds.has(String(group.id)))
      .map((group) => ({ value: String(group.id), label: group.name }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  }, [materialGroups, materials, typeFilter]);

  const colorFilterOptions = useMemo(() => {
    const values = Array.from(
      new Set(
        materials
          .map((material) => {
            const color = String(material.color || "").trim();
            return color || "Blank";
          })
      )
    );
    return values.sort((a, b) => {
      if (a === "Blank") return -1;
      if (b === "Blank") return 1;
      return a.localeCompare(b, undefined, { sensitivity: "base" });
    });
  }, [materials]);

  function downloadTemplate() {
    const templateData = materials
      .filter((material) => material.type === "Reel")
      .slice()
      .sort((a, b) => Number(a.erpCode || 0) - Number(b.erpCode || 0))
      .map((material) => ({
        "Our Reel No.": "",
        "ERP": material.erpCode || "",
        "Suppliers Name": "",
        "SIZE": material.size ?? "",
        "GSM": material.gsm ?? "",
        "BF": material.bf ?? "",
        "Color": material.color || "",
        "Available Weight": "",
        "Invoice Rate": material.openingRate ?? "",
        "SUPPLIER REEL": "",
        "Remarks": material.remarks || "",
        "Active": material.active || "Yes",
      }));
    if (templateData.length === 0) {
      templateData.push({
        "Our Reel No.": "",
        "ERP": "",
        "Suppliers Name": "",
        "SIZE": "",
        "GSM": "",
        "BF": "",
        "Color": "",
        "Available Weight": "",
        "Invoice Rate": "",
        "SUPPLIER REEL": "",
        "Remarks": "",
        "Active": "Yes",
      });
    }
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Opening Reels");
    XLSX.writeFile(wb, "Reel_Management_Bulk_Template.xlsx");
  }

  function downloadReelMaterialTemplate() {
    const templateData = [{
      "ERP Code": "",
      "Size": "",
      "GSM": "",
      "BF": "",
      "Color": "",
    }];
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reel Materials");
    XLSX.writeFile(wb, "Reel_Material_Bulk_Template.xlsx");
  }

  function downloadOtherMaterialTemplate() {
    const templateData = [{
      "Firm Name / Short Name": "",
      "ERP Code": "",
      "Item Name": "",
      "Item Group": "",
      "Unit": "",
      "Opening Stock": "",
      "Opening Rate": "",
      "HSN/SAC": "",
    }];
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Other Materials");
    XLSX.writeFile(wb, "Other_Material_Bulk_Template.xlsx");
  }

  function handleLegacyMaterialBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const bstr = event.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);
        if (data.length === 0) { alert("The file is empty."); return; }
        setIsUploading(true);
        const timestamp = new Date().toISOString();
        const nextGroups = [...materialGroups];
        let reelGroupId = reelGroup?.id || "";
        let nextMaterialIn = [...materialIn];
        let nextPackingSlips = [...packingSlips];
        if (!reelGroupId) {
          const nextReelGroup: MaterialGroup = { id: crypto.randomUUID(), name: "Reel", updatedBy: "System User", updateTimestamp: timestamp };
          nextGroups.push(nextReelGroup);
          reelGroupId = nextReelGroup.id;
        }
        const groupMap = new Map(nextGroups.map((group) => [normalizeText(group.name), group]));
        const supplierMap = new Map(suppliers.map((supplier) => [normalizeText(supplier.name), supplier]));
        let nextMaterials = [...materials];
        const reelOpeningQtyByErp = new Map<string, number>();
        const reelOpeningBalanceByErp = new Map<string, number>();
        const reelReceiptRows: Array<{ materialId: string; ourReelNo: string; reelQty: number; mrrNo: string; mrrDate: string; supplierId: string; }> = [];
        data.forEach((row: any) => {
          if (isBulkMaterialRowEmpty(row)) return;
          const type = normalizeBulkMaterialType(row["Type"]);
          if (type !== "Reel") return;
          const erpCode = String(row["ERP Code"] || "").trim();
          const reelQtyValue = parseNumericInput(String(row["Reel Qty"] ?? ""));
          const openingQtyValue = parseNumericInput(String(row["Opening Qty"] ?? ""));
          if (!erpCode || reelQtyValue === "") return;
          reelOpeningQtyByErp.set(erpCode, Number((reelOpeningQtyByErp.get(erpCode) || 0) + Number(reelQtyValue || 0)));
          if (openingQtyValue !== "") {
            const numericOpeningQty = Number(openingQtyValue || 0);
            if (reelOpeningBalanceByErp.has(erpCode) && reelOpeningBalanceByErp.get(erpCode) !== numericOpeningQty) throw new Error(`Reel rows for ERP ${erpCode} must use the same Opening Qty balance.`);
            reelOpeningBalanceByErp.set(erpCode, numericOpeningQty);
          }
        });
        data.forEach((row: any, index) => {
          if (isBulkMaterialRowEmpty(row)) return;
          const type = normalizeBulkMaterialType(row["Type"]);
          if (!type) throw new Error(`Row ${index + 2}: Type must be Reel or Other.`);
          const erpCode = String(row["ERP Code"] || "").trim() || (type === "Reel" ? getNextNumericErpCode(nextMaterials, reelErpStartNumber) : nextOtherMaterialErp(nextMaterials, npdErpSet));
          const itemName = String(row["Item Name"] || "").trim();
          const groupName = String(row["Item Group"] || "").trim();
          const unit = type === "Reel" ? "KGS" : String(row["Unit"] || "CM").trim() || "CM";
          const mrrNo = String(row["MRR No."] || "").trim();
          const mrrDate = String(row["MRR Date"] || "").trim();
          const supplierName = String(row["Supplier Name"] || "").trim();
          const ourReelNo = String(row["Our Reel No."] || "").trim();
          const reelQtyValue = parseNumericInput(String(row["Reel Qty"] ?? ""));
          const sizeValue = parseNumericInput(String(row["Size"] ?? ""));
          const gsmValue = parseNumericInput(String(row["GSM"] ?? ""));
          const bfValue = parseNumericInput(String(row["BF"] ?? ""));
          const colorValue = String(row["Color"] ?? "").trim();
          const openingQtyValue = parseNumericInput(String(row["Opening Qty"] ?? ""));
          const openingRateValue = parseNumericInput(String(row["Opening Rate"] ?? ""));
          const openingValueInput = parseNumericInput(String(row["Opening Value"] ?? ""));
          const remarks = String(row["Remarks"] ?? "").trim();
          const activeValue = String(row["Active"] || "Yes").trim() === "No" ? "No" : "Yes";
          if (type === "Reel" && (sizeValue === "" || gsmValue === "" || bfValue === "" || !colorValue)) throw new Error(`Row ${index + 2}: Reel rows require Size, GSM, BF, and Color.`);
          if (type === "Reel") if (!mrrNo || !mrrDate || !supplierName || !ourReelNo || reelQtyValue === "") throw new Error(`Row ${index + 2}: Reel rows require MRR No., MRR Date, Supplier Name, Our Reel No., and Reel Qty.`);
          if (type === "Other" && !itemName) throw new Error(`Row ${index + 2}: Other rows require Item Name.`);
          let materialGroupId: string | undefined = undefined;
          if (type === "Reel") materialGroupId = reelGroupId;
          else {
            if (!groupName) throw new Error(`Row ${index + 2}: Other rows require Item Group.`);
            const normalizedGroupName = normalizeText(groupName);
            let matchedGroup = groupMap.get(normalizedGroupName);
            if (!matchedGroup) { matchedGroup = { id: crypto.randomUUID(), name: groupName, updatedBy: "System User", updateTimestamp: timestamp }; nextGroups.push(matchedGroup); groupMap.set(normalizedGroupName, matchedGroup); }
            materialGroupId = matchedGroup.id;
          }
          const openingValue = openingValueInput !== "" ? Number(openingValueInput) : openingQtyValue !== "" && openingRateValue !== "" ? Number(openingQtyValue) * Number(openingRateValue) : undefined;
          const generatedName = type === "Reel" ? getReelDisplayName(erpCode, Number(sizeValue), Number(gsmValue), Number(bfValue), colorValue) : itemName;
          const existing = nextMaterials.find((material) => type === "Reel" ? normalizeText(material.erpCode) === normalizeText(erpCode) : normalizeText(material.name) === normalizeText(generatedName));
          const nextMaterial: Material = {
            id: existing?.id || crypto.randomUUID(), type, erpCode: erpCode || undefined, name: generatedName, uom: unit, materialGroupId, color: type === "Reel" ? colorValue : null, size: type === "Reel" && sizeValue !== "" ? Number(sizeValue) : undefined, gsm: type === "Reel" && gsmValue !== "" ? Number(gsmValue) : undefined, bf: type === "Reel" && bfValue !== "" ? Number(bfValue) : undefined,
            openingQty: type === "Reel" ? Number((reelOpeningQtyByErp.get(erpCode) || 0) + (reelOpeningBalanceByErp.get(erpCode) || 0)) || undefined : openingQtyValue === "" ? undefined : Number(openingQtyValue),
            openingRate: openingRateValue === "" ? undefined : Number(openingRateValue),
            openingValue: type === "Reel" ? (openingValueInput !== "" ? Number(openingValueInput) : Number((Number(reelOpeningQtyByErp.get(erpCode) || 0) + (reelOpeningBalanceByErp.get(erpCode) || 0)) * Number(openingRateValue || 0))) || undefined : openingValue,
            remarks: remarks || undefined, active: activeValue, updatedBy: "System User", updateTimestamp: timestamp
          };
          if (existing) nextMaterials = nextMaterials.map((material) => (material.id === existing.id ? nextMaterial : material));
          else nextMaterials = [nextMaterial, ...nextMaterials];
          if (type === "Reel") {
            const matchedSupplier = supplierMap.get(normalizeText(supplierName));
            if (!matchedSupplier) throw new Error(`Row ${index + 2}: Supplier Name not found.`);
            if (Number(reelQtyValue) <= 0) throw new Error(`Row ${index + 2}: Reel Qty must be greater than 0.`);
            reelReceiptRows.push({ materialId: nextMaterial.id, ourReelNo, reelQty: Number(reelQtyValue), mrrNo, mrrDate, supplierId: matchedSupplier.id });
          }
        });
        const receiptGroups = new Map<string, typeof reelReceiptRows>();
        reelReceiptRows.forEach((row) => {
          const key = `${row.mrrNo}__${row.mrrDate}__${row.supplierId}`;
          const current = receiptGroups.get(key) || [];
          current.push(row);
          receiptGroups.set(key, current);
        });
        receiptGroups.forEach((rowsForReceipt) => {
          const sample = rowsForReceipt[0];
          const existingReceipt = nextMaterialIn.find((entry) => entry.transactionNo === sample.mrrNo && entry.supplierId === sample.supplierId);
          const packingSlipsForReceipt = nextPackingSlips.filter((slip) => slip.materialInId === existingReceipt?.id);
          const existingLineByMaterial = new Map((existingReceipt?.lines || []).map((line) => [line.itemId, line]));
          const existingSlipByReelNo = new Map(packingSlipsForReceipt.map((slip) => [normalizeText(slip.ourReelNo), slip]));
          const mergedSlipMap = new Map(packingSlipsForReceipt.map((slip) => [normalizeText(slip.ourReelNo), { materialId: slip.materialId, ourReelNo: slip.ourReelNo, weightKg: Number(slip.weightKg || 0), existingSlip: slip }]));
          rowsForReceipt.forEach((row) => { mergedSlipMap.set(normalizeText(row.ourReelNo), { materialId: row.materialId, ourReelNo: row.ourReelNo, weightKg: Number(row.reelQty || 0), existingSlip: existingSlipByReelNo.get(normalizeText(row.ourReelNo)) }); });
          const aggregatedWeightByMaterial = new Map<string, number>();
          Array.from(mergedSlipMap.values()).forEach((slip) => { aggregatedWeightByMaterial.set(slip.materialId, Number((aggregatedWeightByMaterial.get(slip.materialId) || 0) + Number(slip.weightKg || 0))); });
          const nextLines = Array.from(aggregatedWeightByMaterial.entries()).map(([materialId, totalQty]) => {
            const existingLine = existingLineByMaterial.get(materialId);
            return { id: existingLine?.id || crypto.randomUUID(), itemId: materialId, qty: totalQty, uom: "KGS", invoiceQty: totalQty, invoiceRate: Number(existingLine?.invoiceRate ?? existingLine?.rate ?? 0), invoiceValue: 0, actualQty: totalQty, actualValue: 0, rate: Number(existingLine?.rate || 0), value: 0 };
          });
          const nextReceiptId = existingReceipt?.id || crypto.randomUUID();
          const nextReceipt: MaterialIn = { id: nextReceiptId, transactionNo: sample.mrrNo, mrrType: "Reel", timestamp: existingReceipt?.timestamp || timestamp, entryEmailId: existingReceipt?.entryEmailId || "system@lngrp.in", date: sample.mrrDate, invoiceNo: existingReceipt?.invoiceNo || sample.mrrNo, invDate: sample.mrrDate, supplierId: sample.supplierId, totalAmount: 0, totalInvoiceValue: 0, totalActualValue: 0, lines: nextLines, status: existingReceipt?.status || "Completed", updatedBy: "System User", updateTimestamp: timestamp };
          if (existingReceipt) nextMaterialIn = nextMaterialIn.map((entry) => (entry.id === existingReceipt.id ? nextReceipt : entry));
          else nextMaterialIn = [...nextMaterialIn, nextReceipt];
          Array.from(mergedSlipMap.values()).forEach((row) => {
            const matchingLine = nextLines.find((line) => line.itemId === row.materialId);
            const existingSlip = row.existingSlip;
            const nextSlip: MaterialInPackingSlip = { id: existingSlip?.id || crypto.randomUUID(), materialInId: nextReceiptId, materialLineId: matchingLine?.id || crypto.randomUUID(), materialId: row.materialId, ourReelNo: row.ourReelNo, weightKg: Number(row.weightKg), updatedBy: "System User", updateTimestamp: timestamp };
            if (existingSlip) nextPackingSlips = nextPackingSlips.map((slip) => (slip.id === existingSlip.id ? nextSlip : slip));
            else nextPackingSlips = [...nextPackingSlips, nextSlip];
          });
        });
        await setMaterialGroups(nextGroups); await setMaterials(nextMaterials); await setMaterialIn(nextMaterialIn); await setPackingSlips(nextPackingSlips);
        alert(`Successfully uploaded ${data.length} material rows.`);
      } catch (error) {
        console.error("Material bulk upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to parse the Excel file.");
      } finally { setIsUploading(false); e.target.value = ""; }
    };
    reader.readAsBinaryString(file);
  }

  function handleOpeningStockBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const workbook = XLSX.read(event.target?.result, { type: "binary" });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: "" })
          .map((row, index) => ({ ...row, rowNumber: index + 2 }))
          .filter((row) => String(row["ERP"] || row["ERP Code"] || "").trim() !== "" || String(row["Our Reel No."] || "").trim() !== "" || String(row["Available Weight"] || row["Opening Stock KG"] || "").trim() !== "");
        if (parsedRows.length === 0) throw new Error("Enter an ERP Code for at least one Reel material row.");

        setIsUploading(true);
        const token = window.localStorage.getItem("authToken") || "";
        const response = await fetch("/api/materials/opening-reels/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ rows: parsedRows }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Opening-stock upload failed.");

        window.dispatchEvent(new CustomEvent("sync-data-materials"));
        window.dispatchEvent(new CustomEvent("sync-data-material-in-packing-slips"));
        alert(
          `Opening-stock reels uploaded successfully. ${Number(result.insertedReels || 0)} opening reel(s) added, ${Number(result.updatedReels || 0)} opening reel(s) updated, ` +
          `${Number(result.createdMaterials || 0)} material(s) created, and ${Number(result.updatedMaterials || 0)} material(s) updated.`
        );
      } catch (error) {
        console.error("Opening-stock bulk upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to upload opening stock.");
      } finally {
        setIsUploading(false);
        e.target.value = "";
      }
    };
    reader.readAsBinaryString(file);
  }

  function handleReelMaterialBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const workbook = XLSX.read(event.target?.result, { type: "binary" });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const headerRow = (XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" })[0] || []) as unknown[];
        const allowedHeaders = new Set(["ERP Code", "Size", "GSM", "BF", "Color"]);
        const uploadedHeaders = headerRow.map((value) => String(value).trim()).filter(Boolean);
        const unsupportedHeaders = uploadedHeaders.filter((header) => !allowedHeaders.has(header));
        const missingHeaders = ["ERP Code", "Size", "GSM", "BF"].filter((header) => !uploadedHeaders.includes(header));
        if (unsupportedHeaders.length > 0 || missingHeaders.length > 0) {
          throw new Error(`Use the Reel Material template only. ${unsupportedHeaders.length ? `Unsupported column(s): ${unsupportedHeaders.join(", ")}. ` : ""}${missingHeaders.length ? `Missing column(s): ${missingHeaders.join(", ")}.` : ""}`.trim());
        }
        const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: "" })
          .map((row, index) => ({ ...row, rowNumber: index + 2 }))
          .filter((row) => String(row["ERP Code"] || "").trim() !== "");
        if (parsedRows.length === 0) throw new Error("Enter an ERP Code for at least one Reel material row.");

        setIsUploading(true);
        const token = window.localStorage.getItem("authToken") || "";
        const response = await fetch("/api/materials/reel-materials/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ rows: parsedRows }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Reel material upload failed.");

        window.dispatchEvent(new CustomEvent("sync-data-materials"));
        alert(
          `Reel materials uploaded successfully. ${Number(result.createdMaterials || 0)} material(s) created and ` +
          `${Number(result.updatedMaterials || 0)} material(s) updated.`
        );
      } catch (error) {
        console.error("Reel material bulk upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to upload Reel materials.");
      } finally {
        setIsUploading(false);
        e.target.value = "";
      }
    };
    reader.readAsBinaryString(file);
  }

  function handleOtherMaterialBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const workbook = XLSX.read(event.target?.result, { type: "binary" });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const headerRow = (XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" })[0] || []) as unknown[];
        const expectedHeaders = ["ERP Code", "Item Name", "Item Group", "Unit"];
        const optionalHeaders = ["Firm Name / Short Name", "Opening Stock", "Opening Rate", "HSN/SAC"];
        const legacyFirmHeader = "Firm Name";
        const uploadedHeaders = headerRow.map((value) => String(value).trim()).filter(Boolean);
        const unsupportedHeaders = uploadedHeaders.filter((header) => !expectedHeaders.includes(header) && !optionalHeaders.includes(header) && header !== legacyFirmHeader);
        const missingHeaders = expectedHeaders.filter((header) => !uploadedHeaders.includes(header));
        if (unsupportedHeaders.length > 0 || missingHeaders.length > 0) {
          throw new Error(`Use the Other Material template only. ${unsupportedHeaders.length ? `Unsupported column(s): ${unsupportedHeaders.join(", ")}. ` : ""}${missingHeaders.length ? `Missing column(s): ${missingHeaders.join(", ")}.` : ""}`.trim());
        }
        const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: "" })
          .map((row, index) => ({ ...row, rowNumber: index + 2 }))
          .filter((row) => [...expectedHeaders, ...optionalHeaders].some((header) => String(row[header] ?? "").trim() !== "") || String(row[legacyFirmHeader] ?? "").trim() !== "");
        if (parsedRows.length === 0) throw new Error("Enter at least one Other material row.");

        setIsUploading(true);
        const token = window.localStorage.getItem("authToken") || "";
        const response = await fetch("/api/materials/other-materials/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ rows: parsedRows }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Other material upload failed.");

        window.dispatchEvent(new CustomEvent("sync-data-materials"));
        window.dispatchEvent(new CustomEvent("sync-data-material_groups"));
        window.dispatchEvent(new CustomEvent("sync-data-material-firm-openings"));
        alert(
          `Other materials uploaded successfully. ${Number(result.createdMaterials || 0)} material(s) created, ` +
          `${Number(result.updatedMaterials || 0)} material(s) updated, and ${Number(result.updatedFirmOpenings || 0)} firm opening(s) updated.`
        );
      } catch (error) {
        console.error("Other material bulk upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to upload Other materials.");
      } finally {
        setIsUploading(false);
        e.target.value = "";
      }
    };
    reader.readAsBinaryString(file);
  }


  function downloadMaterialMasterExcel() {
    const exportRows = filteredMaterials.map((material, index) => {
      const isVirtualReceiptItem = Boolean((material as MaterialDisplayRow).isVirtualReceiptItem);
      const row: Record<string, unknown> = {
        SL: index + 1,
        Type: isVirtualReceiptItem ? "FG" : material.type,
        "ERP Code": material.erpCode || "",
        "Item Name": material.name || "",
        Group: groupNameById.get(String(material.materialGroupId || "")) || "",
        "GST Rate (%)": Number(material.gstRate ?? 0),
        "HSN/SAC": material.hsnCode || "",
        UOM: material.uom || "-",
        Active: material.active || "Yes",
        "Tally ID": String((material as any).tallyMaterialId || ""),
        "Tally Posted": isTallyPosted(material) ? "Yes" : "No",
        "Tally Posted At": String((material as any).tallyTimestamp || ""),
        "Sync Remark": String((material as any).tallySyncRemark || ""),
        ...Object.fromEntries(TALLY_PORTS.map((p) => [`Port ${p}`, PORT_LABEL[portCat(String(material.id), p)]])),
        "Created Date": String((material as any).createdAt || "").slice(0, 10),
        "Created By": String((material as any).createdBy || ""),
      };
      if (material.type === "Reel") {
        row.Size = material.size ?? "-";
        row.GSM = material.gsm ?? "-";
        row.BF = material.bf ?? "-";
        row.Color = material.color || "-";
      }
      getMaterialFirmStocks(material).forEach(({ firm, values }) => {
        const prefix = firm.firmName;
        row[`${prefix} - Opening Qty`] = Number(values.openingQty || 0);
        row[`${prefix} - Opening Rate`] = Number(values.openingRate || 0);
        row[`${prefix} - Receipt Qty`] = Number(values.receiptQty || 0);
        row[`${prefix} - Issued Qty`] = Number(values.issueQty || 0);
        if (material.type === "Reel") row[`${prefix} - Return Qty`] = Number(values.returnQty || 0);
        row[`${prefix} - Closing Stock Qty`] = Number(values.balance || 0);
        row[`${prefix} - Closing Value`] = Number(values.closingValue || 0);
      });
      return row;
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Material Master");
    XLSX.writeFile(wb, "Material_Master_Export.xlsx");
  }
  function clearFilters() {
    setSearchTerm("");
    setTypeFilter("Reel");
    setSizeFilter("All");
    setGsmFilter("All");
    setColorFilter("All");
    setGroupFilter("All");
    setFromDate("");
    setToDate("");
  }

  const groupOptions = materialGroups
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((group) => ({ value: group.id, label: group.name }));
  const hasOpeningReelRows = formData.type === "Reel" && openingReels.some((row) =>
    Boolean(String(row.ourReelNo || "").trim() || String(row.weightKg || "").trim() || String(row.openingRate || "").trim())
  );

  return (
    <div className="space-y-6">
      {isFormOpen ? (
        <div className="bg-white border border-black rounded-xl p-6 shadow-sm">
          <div className="flex justify-between items-start gap-4 mb-8">
            <h2 className="text-xl font-bold text-black uppercase tracking-tight">{editingId ? "Edit Item" : "New Item"}</h2>
            <button
              type="button"
              onClick={() => resetForm()}
              className="px-3 py-1 rounded border border-black text-xs text-black font-bold hover:bg-slate-50 transition"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-7">
            <h3 className="border-b-2 border-black pb-1 text-sm font-black uppercase tracking-wider text-indigo-700">Item Details</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">
                  Type <span className="text-red-500">*</span>
                </label>
                <select
                  value={formData.type}
                  onChange={(e) => {
                    const nextType = e.target.value as MaterialType;
                    setFormData((prev) => {
                      if (nextType === "Reel") {
                        return syncReelDefaults(nextType, {
                          ...prev,
                          type: nextType,
                          name: "",
                          size: prev.size,
                          gsm: prev.gsm,
                          bf: prev.bf,
                        });
                      }
                      return syncReelDefaults(nextType, {
                        ...prev,
                        type: nextType,
                        name: prev.type === "Reel" ? "" : prev.name,
                        uom: prev.uom || "CM",
                        materialGroupId: "",
                        size: "",
                        gsm: "",
                        bf: "",
                        openingQty: prev.openingQty,
                        openingRate: prev.openingRate,
                        openingValue: prev.openingValue,
                        remarks: prev.remarks || "",
                      });
                    });
                    if (nextType === "Other") {
                      setOpeningReels([]);
                      setOpeningReelSupplierId("");
                    }
                  }}
                  className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                >
                  {TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-blue-700 font-bold">
                  ERP Code {formData.type === "Other" ? "(8 digits)" : ""} <span className="text-red-500">*</span>
                </label>
                <input
                  type={formData.type === "Other" ? "text" : "number"}
                  inputMode="numeric"
                  min={formData.type === "Other" ? undefined : "1"}
                  step={formData.type === "Other" ? undefined : "1"}
                  maxLength={formData.type === "Other" ? 8 : undefined}
                  required
                  value={formData.erpCode}
                  readOnly={reelCodesLocked}
                  onFocus={(e) => e.currentTarget.select()}
                  title="Suggested next ERP code. You can type your own."
                  onChange={(e) => setFormData((prev) => ({
                    ...prev,
                    erpCode: prev.type === "Other" ? e.target.value.replace(/\D/g, "").slice(0, 8) : e.target.value,
                  }))}
                  className={`w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 ${reelCodesLocked ? "bg-slate-100" : "bg-yellow-50"}`}
                />
                {reelCodesLocked ? <p className="text-xs text-slate-600">Only the System Admin can change the ERP code of a Reel material.</p> : null}
              </div>

              <div className="space-y-2">
                <label className="text-blue-700 font-bold">GST Rate (%)</label>
                <Select
                  value={formData.gstRate}
                  onChange={(value) => setFormData((prev) => ({ ...prev, gstRate: value }))}
                  options={gstRateOptions}
                  placeholder="Select GST Rate"
                />
              </div>

              <div className="space-y-2">
                <label className="text-blue-700 font-bold">HSN/SAC</label>
                <input
                  value={formData.hsnCode}
                  readOnly={reelCodesLocked}
                  onChange={(e) => setFormData((prev) => ({ ...prev, hsnCode: e.target.value.slice(0, 20) }))}
                  className={`w-full rounded border-2 border-black px-4 py-3 text-black ${reelCodesLocked ? "bg-slate-100" : ""} focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600`}
                  placeholder="e.g. 32151990"
                />
              </div>

              {formData.type === "Reel" && (
                <div className="space-y-2">
                  <label className="text-blue-700 font-bold">Unit</label>
                  <input
                    value="KGS"
                    readOnly
                    className="w-full rounded border-2 border-black bg-slate-100 px-4 py-3 text-black focus:outline-none"
                  />
                </div>
              )}

              {formData.type === "Reel" ? (
                <div className="space-y-2">
                  <label className="text-blue-700 font-bold">Item Group</label>
                  <input
                    value="Reel"
                    readOnly
                    className="w-full rounded border-2 border-black bg-slate-100 px-4 py-3 text-black focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">Unit</label>
                    <Select
                      value={formData.uom}
                      onChange={(value) => setFormData((prev) => ({ ...prev, uom: value }))}
                      options={unitOptions}
                      placeholder="Select unit"
                      onAdd={() => setShowUnitModal(true)}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">
                      Item Group <span className="text-red-500">*</span>
                    </label>
                    <Select
                      value={formData.materialGroupId}
                      onChange={(value) => setFormData((prev) => ({ ...prev, materialGroupId: value }))}
                      options={groupOptions}
                      placeholder="Select group"
                      onAdd={() => setShowGroupModal(true)}
                    />
                  </div>
                </>
              )}

              {formData.type === "Reel" ? (
                <>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">
                      Size <span className="text-red-500">*</span>
                    </label>
                    <input
                      value={formData.size}
                      onChange={(e) => setFormData((prev) => ({ ...prev, size: e.target.value }))}
                      className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">
                      GSM <span className="text-red-500">*</span>
                    </label>
                    <input
                      value={formData.gsm}
                      onChange={(e) => setFormData((prev) => ({ ...prev, gsm: e.target.value }))}
                      className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">
                      BF <span className="text-red-500">*</span>
                    </label>
                    <input
                      value={formData.bf}
                      onChange={(e) => setFormData((prev) => ({ ...prev, bf: e.target.value }))}
                      className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-blue-700 font-bold">
                      Color <span className="text-red-500">*</span>
                    </label>
                    <Select
                      value={formData.color}
                      onChange={(value) => setFormData((prev) => ({ ...prev, color: value }))}
                      options={colorOptions}
                      placeholder="Select color"
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-2 md:col-span-2">
                  <label className="text-blue-700 font-bold">
                    Item Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    value={formData.name}
                    onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                    className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Remarks</label>
                <input
                  value={formData.remarks}
                  onChange={(e) => setFormData((prev) => ({ ...prev, remarks: e.target.value }))}
                  className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                />
              </div>
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">RAPC</label>
                <input
                  value={formData.type === "Reel" ? getMaterialRapcFromSize(formData.size) : ""}
                  readOnly
                  className="w-full rounded border-2 border-black bg-slate-100 px-4 py-3 text-black focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-blue-700 font-bold">Active</label>
              <select
                value={formData.active}
                onChange={(e) => setFormData((prev) => ({ ...prev, active: e.target.value as ActiveValue }))}
                className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
              >
                {ACTIVE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Make</label>
                <input
                  value={formData.make}
                  onChange={(e) => setFormData((prev) => ({ ...prev, make: e.target.value }))}
                  placeholder="Brand / manufacturer"
                  className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                />
              </div>
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Specifications</label>
                <textarea
                  value={formData.specifications}
                  onChange={(e) => setFormData((prev) => ({ ...prev, specifications: e.target.value }))}
                  rows={2}
                  className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                />
              </div>
              <PhotoUploadField label="Photo" value={formData.photo} onChange={(filename) => setFormData((prev) => ({ ...prev, photo: filename }))} onUploadingChange={setMaterialUploadBusy} />
              <PhotoUploadField allowPdf label="Drawing" value={formData.drawing} onChange={(filename) => setFormData((prev) => ({ ...prev, drawing: filename }))} onUploadingChange={setMaterialUploadBusy} />
            </div>

            <div className="space-y-3 rounded border-2 border-black p-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-blue-700 font-bold">Approval Required</label>
                  <select
                    value={formData.approvalRequired}
                    disabled={!canApproveVendors}
                    onChange={(e) => setFormData((prev) => ({ ...prev, approvalRequired: e.target.value === "Yes" ? "Yes" : "No" }))}
                    className="w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 disabled:bg-slate-100"
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                <div className="text-xs font-semibold text-slate-600 self-end">
                  When Yes, a PO for this material can use only the approved vendors below, at their approved rate.
                  {!canApproveVendors ? " Only users with Approve Vendors permission can change these." : ""}
                </div>
              </div>
              {formData.approvalRequired === "Yes" ? (
                <div className="space-y-2">
                  <h3 className="text-sm font-black uppercase tracking-wider text-indigo-700">Approved Vendors and Rates</h3>
                  <table className="w-full border-2 border-black text-sm">
                    <thead className="bg-slate-100">
                      <tr>
                        <th className="border border-black px-2 py-1 text-left">Approved Vendor</th>
                        <th className="border border-black px-2 py-1 text-right w-40">Approved Rate</th>
                        {canApproveVendors ? <th className="border border-black px-2 py-1 w-16" /> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {formData.approvedVendors.length === 0 ? (
                        <tr><td colSpan={3} className="border border-black px-2 py-2 text-center text-slate-500">No approved vendors yet.</td></tr>
                      ) : formData.approvedVendors.map((row, index) => (
                        <tr key={index}>
                          <td className="border border-black px-2 py-1">
                            {canApproveVendors ? (
                              <Select
                                value={row.supplierId}
                                onChange={(value) => setFormData((prev) => ({ ...prev, approvedVendors: prev.approvedVendors.map((entry, i) => (i === index ? { ...entry, supplierId: String(value || "") } : entry)) }))}
                                options={suppliers
                                  .filter((supplier) => (supplier.active !== "No" && isApprovedVendor(supplier)) || supplier.id === row.supplierId)
                                  .filter((supplier) => supplier.id === row.supplierId || !formData.approvedVendors.some((entry) => entry.supplierId === supplier.id))
                                  .sort((a, b) => a.name.localeCompare(b.name))
                                  .map((supplier) => ({ value: supplier.id, label: supplier.name }))}
                                placeholder="Select approved vendor"
                              />
                            ) : (suppliers.find((supplier) => supplier.id === row.supplierId)?.name || row.supplierId)}
                          </td>
                          <td className="border border-black px-2 py-1 text-right">
                            {canApproveVendors ? (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.rate}
                                onChange={(e) => setFormData((prev) => ({ ...prev, approvedVendors: prev.approvedVendors.map((entry, i) => (i === index ? { ...entry, rate: e.target.value } : entry)) }))}
                                className="w-full rounded border border-slate-300 px-2 py-1 text-right"
                              />
                            ) : Number(row.rate || 0).toFixed(2)}
                          </td>
                          {canApproveVendors ? (
                            <td className="border border-black px-2 py-1 text-center">
                              <button type="button" onClick={() => setFormData((prev) => ({ ...prev, approvedVendors: prev.approvedVendors.filter((_, i) => i !== index) }))} className="text-red-600 font-bold">Remove</button>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {canApproveVendors ? (
                    <button type="button" onClick={() => setFormData((prev) => ({ ...prev, approvedVendors: [...prev.approvedVendors, { supplierId: "", rate: "" }] }))} className="rounded border-2 border-black px-3 py-1 text-xs font-black uppercase hover:bg-indigo-50">+ Add Approved Vendor</button>
                  ) : null}
                  <div className="text-[11px] text-slate-500">Only vendors marked approved (Vendors &gt; Approved By) can be picked. Every change is kept in Approval History.</div>
                </div>
              ) : null}
            </div>

            <div className="space-y-4">
              <h3 className="border-b-2 border-black pb-1 text-sm font-black uppercase tracking-wider text-indigo-700">Opening Stock</h3>
              {formData.type === "Other" ? (
              <div className="overflow-x-auto">
                <table className="min-w-full border-2 border-black text-sm">
                  <thead className="bg-indigo-700 text-white">
                    <tr className="divide-x divide-indigo-900">
                      <th className="px-3 py-2 text-left text-[11px] font-black uppercase">Firm</th>
                      <th className="px-3 py-2 text-left text-[11px] font-black uppercase">Opening Qty{formData.uom ? ` (${formData.uom})` : ""}</th>
                      <th className="px-3 py-2 text-left text-[11px] font-black uppercase">Opening Rate</th>
                      <th className="px-3 py-2 text-right text-[11px] font-black uppercase">Opening Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black">
                    {visibleFirms.map((firm) => {
                      const draft = firmOpeningDrafts[String(firm.id)] || { qty: "", rate: "" };
                      const value = round2(Number(draft.qty || 0) * Number(draft.rate || 0));
                      const setDraft = (field: "qty" | "rate", next: string) => {
                        firmOpeningTouchedRef.current = true;
                        setFirmOpeningDrafts((current) => ({ ...current, [String(firm.id)]: { ...(current[String(firm.id)] || { qty: "", rate: "" }), [field]: next } }));
                      };
                      return (
                        <tr key={`opening-${firm.id}`} className="divide-x divide-black">
                          <td className="px-3 py-2 font-bold text-black whitespace-nowrap">{getFirmDisplayName(firm)}</td>
                          <td className="px-2 py-1.5"><input inputMode="decimal" value={draft.qty} onChange={(e) => setDraft("qty", e.target.value)} placeholder="0" className="w-full min-w-[110px] rounded border-2 border-black px-3 py-2 text-black focus:outline-none focus:border-indigo-600" /></td>
                          <td className="px-2 py-1.5"><input inputMode="decimal" value={draft.rate} onChange={(e) => setDraft("rate", e.target.value)} placeholder="0" className="w-full min-w-[110px] rounded border-2 border-black px-3 py-2 text-black focus:outline-none focus:border-indigo-600" /></td>
                          <td className="px-3 py-2 text-right font-bold text-black whitespace-nowrap">{value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-2 text-xs font-semibold text-slate-500">Leave a firm blank if it has no opening stock. Value = Qty × Rate.</p>
              </div>
              ) : unitOneFirm?.id ? (
                <>
              <p className="text-xs font-semibold text-slate-500">Reel opening stock is always posted to {unitOneFirm.firmName}.</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Opening Qty</label>
                <input
                  value={hasOpeningReelRows ? String(openingReelTotals.openingQty) : formData.openingQty}
                  readOnly={hasOpeningReelRows}
                  onChange={(e) => setFormData((prev) => ({ ...prev, openingQty: e.target.value }))}
                  className={`w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 ${hasOpeningReelRows ? "bg-slate-100" : ""}`}
                />
              </div>
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Opening Rate</label>
                <input
                  value={hasOpeningReelRows ? String(openingReelTotals.openingRate) : formData.openingRate}
                  readOnly={hasOpeningReelRows}
                  onChange={(e) => setFormData((prev) => ({ ...prev, openingRate: e.target.value }))}
                  className={`w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 ${hasOpeningReelRows ? "bg-slate-100" : ""}`}
                />
              </div>
              <div className="space-y-2">
                <label className="text-blue-700 font-bold">Opening Value</label>
                <input
                  value={hasOpeningReelRows ? String(openingReelTotals.openingValue) : formData.openingValue}
                  readOnly={hasOpeningReelRows}
                  onChange={(e) => setFormData((prev) => ({ ...prev, openingValue: e.target.value }))}
                  placeholder={
                    !hasOpeningReelRows && formData.openingQty && formData.openingRate && !formData.openingValue
                      ? String(Number(formData.openingQty || 0) * Number(formData.openingRate || 0))
                      : ""
                  }
                  className={`w-full rounded border-2 border-black px-4 py-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 ${hasOpeningReelRows ? "bg-slate-100" : ""}`}
                />
              </div>
            </div>

            {formData.type === "Reel" ? (
              <div className="rounded border-2 border-black bg-slate-50 p-4">
                <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-sm font-black uppercase text-indigo-700">Reel Opening Stock</h3>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div>
                      <label className="mb-1 block text-[10px] font-black uppercase text-slate-600">Apply Supplier to All Reels</label>
                      <select
                        value={openingReelSupplierId}
                        onChange={(e) => {
                          const supplierId = e.target.value;
                          setOpeningReelSupplierId(supplierId);
                          setOpeningReels((current) => current.map((row) => ({ ...row, supplierId: supplierId || undefined })));
                        }}
                        className="w-56 rounded border-2 border-black bg-white px-3 py-2 text-xs font-bold text-black"
                      >
                        <option value="">No supplier</option>
                        {suppliers.filter((supplier) => supplier.active !== "No" || supplier.id === openingReelSupplierId).map((supplier) => (
                          <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOpeningReelsAreFirmSpecific(true);
                        setOpeningReels((current) => [...current, createOpeningReelDraft()]);
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded border-2 border-black bg-indigo-600 px-3 py-2 text-xs font-bold uppercase text-white"
                    >
                      <Plus size={14} /> Add Reel
                    </button>
                  </div>
                </div>
                {openingReels.length === 0 ? (
                  <div className="rounded border border-dashed border-slate-400 bg-white p-4 text-center text-xs font-bold text-slate-500">
                    No opening reel rows added.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full border-collapse bg-white text-sm">
                      <thead className="bg-slate-100">
                        <tr>
                          {["Our Reel No.", "Supplier", "Opening Stock KG", "Opening Rate", "Value", ""].map((heading) => (
                            <th key={heading} className="border border-black px-3 py-2 text-left text-xs font-black uppercase">{heading}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {openingReels.map((row) => {
                          const weightKg = Number(parseNumericInput(row.weightKg) || 0);
                          const openingRate = Number(parseNumericInput(row.openingRate) || 0);
                          return (
                            <tr key={row.id}>
                              <td className="border border-black px-3 py-2">
                                <input
                                  value={row.ourReelNo}
                                  onChange={(e) => setOpeningReels((current) => current.map((entry) => entry.id === row.id ? { ...entry, ourReelNo: e.target.value } : entry))}
                                  className="w-36 rounded border border-black px-2 py-1.5 text-xs font-bold outline-none"
                                />
                              </td>
                              <td className="border border-black px-3 py-2">
                                <select
                                  value={row.supplierId || ""}
                                  onChange={(e) => {
                                    const supplierId = e.target.value;
                                    setOpeningReelSupplierId("");
                                    setOpeningReels((current) => current.map((entry) => entry.id === row.id ? { ...entry, supplierId: supplierId || undefined } : entry));
                                  }}
                                  className="w-52 rounded border border-black bg-white px-2 py-1.5 text-xs font-bold outline-none"
                                >
                                  <option value="">No supplier</option>
                                  {suppliers
                                    .filter((supplier) => supplier.active !== "No" || supplier.id === row.supplierId)
                                    .map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                                </select>
                              </td>
                              <td className="border border-black px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={row.weightKg}
                                  onChange={(e) => setOpeningReels((current) => current.map((entry) => entry.id === row.id ? { ...entry, weightKg: e.target.value } : entry))}
                                  className="w-32 rounded border border-black px-2 py-1.5 text-right text-xs font-bold outline-none"
                                />
                              </td>
                              <td className="border border-black px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={row.openingRate}
                                  onChange={(e) => setOpeningReels((current) => current.map((entry) => entry.id === row.id ? { ...entry, openingRate: e.target.value } : entry))}
                                  className="w-32 rounded border border-black px-2 py-1.5 text-right text-xs font-bold outline-none"
                                />
                              </td>
                              <td className="border border-black px-3 py-2 text-right text-xs font-black text-emerald-700">{round2(weightKg * openingRate).toFixed(2)}</td>
                              <td className="border border-black px-3 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => setOpeningReels((current) => current.filter((entry) => entry.id !== row.id))}
                                  className="inline-flex items-center justify-center rounded border border-red-700 bg-red-50 p-1.5 text-red-700"
                                  title="Remove opening reel"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {connectedReelsForCurrentMaterial.length > 0 ? (
                  <div className="mt-4 rounded border border-slate-400 bg-white p-3">
                    <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                      <div>
                        <h4 className="text-xs font-black uppercase text-slate-700">Existing Reels for this ERP</h4>
                      </div>
                      <span className="text-[11px] font-black uppercase text-indigo-700">{connectedReelsForCurrentMaterial.length} Reel(s)</span>
                    </div>
                    <div className="max-h-44 overflow-auto">
                      <table className="min-w-full border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100">
                          <tr>
                            {([["Our Reel No.", "ourReelNo"], ["KG", "weightKg"], ["Rate", "openingRate"], ["Source", "source"]] as const).map(([heading, key]) => (
                              <th key={heading} className="border border-slate-400 px-2 py-1.5 text-left font-black uppercase"><SortHeader label={heading} sortKey={key} sort={reelSort} onToggle={toggleReelSort} align="left" /></th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sortedConnectedReels.map((row) => (
                            <tr key={row.id}>
                              <td className="border border-slate-300 px-2 py-1.5 font-black">{row.ourReelNo}</td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-bold">{round2(row.weightKg).toFixed(2)}</td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-bold">{formatOptionalNumber(row.openingRate) || "-"}</td>
                              <td className="border border-slate-300 px-2 py-1.5 font-bold">
                                {row.source}
                                {row.isOpening ? <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-black uppercase text-indigo-700">Editable above</span> : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
                </>
              ) : (
                <div className="rounded border border-indigo-300 bg-indigo-50 px-4 py-3 text-sm font-semibold text-indigo-900">Unit-I firm is not configured, so reel opening stock cannot be entered.</div>
              )}
            </div>

            <div className="pt-2 flex items-center justify-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-6 py-2 rounded transition disabled:opacity-50 border border-black shadow"
              >
                {isSubmitting ? <Spinner size={20} className="text-white" /> : "Save"}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          <MasterHeader title="Material Master" addLabel="Add Item" onAdd={handleOpenNew}>
            <button type="button" onClick={downloadMaterialMasterExcel} className="inline-flex items-center gap-2 rounded border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-bold uppercase text-emerald-800 hover:bg-emerald-100">
              <Download size={14} /> Excel
            </button>
            <button type="button" onClick={() => flip("mm-tiles", setShowTiles)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-50">{showTiles ? <EyeOff size={14} /> : <Eye size={14} />} Tiles</button>
            <button type="button" onClick={() => flip("mm-filters", setShowFilters)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-50">{showFilters ? <EyeOff size={14} /> : <Eye size={14} />} Filters</button>
          </MasterHeader>

            {/* Colorful Metrics */}
            {showTiles && <div className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-4">
              <div className="bg-gradient-to-br from-indigo-500 to-indigo-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
                <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Opening</div>
                <div className="text-xl font-black md:text-3xl">{metrics.openingQtyTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                <div className="text-xs font-bold mt-1 opacity-95">Value {metrics.openingValueTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
              </div>
              <div className="bg-gradient-to-br from-emerald-500 to-emerald-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
                <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Receipts</div>
                <div className="text-xl font-black md:text-3xl">{metrics.receiptQtyTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                <div className="text-xs font-bold mt-1 opacity-95">Value {metrics.receiptValueTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
              </div>
              <div className="bg-gradient-to-br from-amber-500 to-amber-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
                <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Issues</div>
                <div className="text-xl font-black md:text-3xl">{metrics.issueQtyTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                <div className="text-xs font-bold mt-1 opacity-95">Value {metrics.issueValueTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
              </div>
              <div className="bg-gradient-to-br from-rose-500 to-rose-700 rounded-xl border-2 border-black p-3 text-white md:p-4">
                <div className="text-[10px] font-black uppercase opacity-80 tracking-widest">Closing</div>
                <div className="text-xl font-black md:text-3xl">{metrics.closingQtyTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                <div className="text-xs font-bold mt-1 opacity-95">Value {metrics.closingValueTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
              </div>
            </div>}


          {showFilters && <ReportFilterBox
            search={searchTerm}
            onSearch={setSearchTerm}
            hasFilters={Boolean(searchTerm.trim() || typeFilter !== "Reel" || sizeFilter !== "All" || gsmFilter !== "All" || colorFilter !== "All" || groupFilter !== "All" || fromDate || toDate)}
            onClear={clearFilters}
          >
            <SelectFilter label="Material Type" value={typeFilter === "All" ? "" : typeFilter} onChange={(value) => { setTypeFilter(value || "All"); setGroupFilter("All"); }} options={TYPE_OPTIONS.map((option) => ({ value: option.value, label: option.label || option.value }))} />
            {typeFilter !== "Reel" ? <SelectFilter label="Group" value={groupFilter === "All" ? "" : groupFilter} onChange={(value) => setGroupFilter(value || "All")} options={groupFilterOptions} /> : null}
            {typeFilter !== "Other" ? <SelectFilter label="Size" value={sizeFilter === "All" ? "" : sizeFilter} onChange={(value) => setSizeFilter(value || "All")} options={sizeOptions.map((value) => ({ value: String(value), label: String(value) }))} /> : null}
            {typeFilter !== "Other" ? <SelectFilter label="GSM" value={gsmFilter === "All" ? "" : gsmFilter} onChange={(value) => setGsmFilter(value || "All")} options={gsmOptions.map((value) => ({ value: String(value), label: String(value) }))} /> : null}
            <SelectFilter label="Tally Status" value={tallyFilter === "All" ? "" : tallyFilter} onChange={(value) => setTallyFilter((value || "All") as any)} options={[{ value: "Posted", label: "Already Posted" }, { value: "Not Posted", label: "Not Posted" }]} />
            <SelectFilter label="Tally Port" value={portFilter} onChange={(value) => setPortFilter(value || "")} options={TALLY_PORTS.map((p) => ({ value: p, label: `Port ${p}` }))} />
            <SelectFilter label="Port Status" value={portStatusFilter} onChange={(value) => setPortStatusFilter(value || "")} options={[{ value: "any-in", label: "In Tally (any)" }, { value: "in", label: "In Tally – exact" }, { value: "in-diff", label: "In Tally – differs" }, { value: "any-not", label: "Not in Tally (any)" }, { value: "not", label: "Not in Tally" }, { value: "name-diff", label: "Name differs" }, { value: "similar", label: "Similar item" }, { value: "failed", label: "Failed" }, { value: "unchecked", label: "Not checked" }]} />
            {typeFilter !== "Other" ? <SelectFilter label="Color" value={colorFilter === "All" ? "" : colorFilter} onChange={(value) => setColorFilter(value || "All")} options={colorFilterOptions.map((value) => ({ value: String(value), label: String(value) }))} /> : null}
            <DateRangeFilter from={fromDate} to={toDate} onFrom={setFromDate} onTo={setToDate} />
          </ReportFilterBox>}

          <div className="bg-white rounded shadow-sm border border-black overflow-x-auto">
            <div className="table-sticky-scroll">
              <table className="min-w-full border-collapse">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-indigo-700 text-white divide-x divide-indigo-800">
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">SL</th>
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="Type" sortKey="type" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="ERP Code" sortKey="erpCode" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="Item Name" sortKey="name" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    {showGroupColumn && <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="Group" sortKey="group" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>}
                    {typeFilter !== "Other" && <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">
                      <SortHeader label="Size" sortKey="size" sort={materialSort} onToggle={toggleMaterialSort} align="left" />
                    </th>}
                    {typeFilter !== "Other" && <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">
                      <SortHeader label="GSM" sortKey="gsm" sort={materialSort} onToggle={toggleMaterialSort} align="left" />
                    </th>}
                    {typeFilter !== "Other" && <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="BF" sortKey="bf" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>}
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="GST Rate (%)" sortKey="gstRate" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="HSN/SAC" sortKey="hsnCode" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    {typeFilter !== "Other" && <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="Color" sortKey="color" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>}
                    {displayFirms.map((firm) => <th key={`firm-head-${firm.id}`} colSpan={firmColumnCount} className="sticky top-0 z-20 bg-indigo-700 px-4 py-2 text-center text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">{firm.firmName}</th>)}
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap"><SortHeader label="UOM" sortKey="uom" sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>
                    {["Tally ID", "Tally Posted", "Sync Remark", ...TALLY_PORTS.map((p) => `Port ${p}`), "Created Date", "Created By"].map((h) => <th key={h} rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">{h}</th>)}
                    <th rowSpan={2} className="sticky top-0 z-20 bg-indigo-700 px-4 py-3 text-left text-[11px] font-black uppercase tracking-wider border-b-2 border-black whitespace-nowrap">Actions</th>
                  </tr>
                  <tr className="bg-indigo-600 text-white divide-x divide-indigo-800">
                    {displayFirms.map((firm) => ["Opening Qty", "Opening Rate", "Receipt Qty", "Issued Qty", ...(showReturnsColumn ? ["Return Qty"] : []), "Closing Stock Qty", "Closing Value"].map((label) => <th key={`${firm.id}-${label}`} className="px-3 py-2 text-[10px] font-black uppercase whitespace-nowrap"><SortHeader label={label} sortKey={`firm::${firm.id}::${FIRM_STOCK_FIELDS[label]}`} sort={materialSort} onToggle={toggleMaterialSort} align="left" /></th>))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black">
                  {filteredMaterials.length === 0 ? (
                    <tr>
                      <td colSpan={leadingColumnCount + 10 + displayFirms.length * firmColumnCount} className="px-6 py-10 text-center text-slate-500 font-medium italic">
                        No materials matching your search criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedMaterials.map((material, index) => {
                      const isVirtualReceiptItem = Boolean((material as MaterialDisplayRow).isVirtualReceiptItem);
                      const values = getMaterialStockValues(material);
                      return (
                        <tr key={material.id} className={`hover:bg-indigo-50/30 transition-colors divide-x divide-black ${material.active === "No" ? "opacity-50 grayscale" : ""}`}>
                          <td className="px-4 py-3 text-black font-bold text-xs">{(page - 1) * pageSize + index + 1}</td>
                          <td className="px-4 py-3 text-black text-[10px] font-bold uppercase">{isVirtualReceiptItem ? "FG" : material.type}</td>
                          <td className="px-4 py-3 text-black text-xs font-black tracking-tight">{material.erpCode || ""}</td>
                          <td className="px-4 py-3 text-black text-xs font-bold min-w-[300px]">{material.name}</td>
                          {showGroupColumn && <td className="px-4 py-3 text-black text-xs font-semibold whitespace-nowrap">{groupNameById.get(String(material.materialGroupId || "")) || "-"}</td>}
                          {typeFilter !== "Other" && <td className="px-4 py-3 text-black text-xs">{material.size ?? "-"}</td>}
                          {typeFilter !== "Other" && <td className="px-4 py-3 text-black text-xs">{material.gsm ?? "-"}</td>}
                          {typeFilter !== "Other" && <td className="px-4 py-3 text-black text-xs">{material.bf ?? "-"}</td>}
                          <td className="px-4 py-3 text-black text-xs font-semibold">{Number(material.gstRate ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}%</td>
                          <td className="px-4 py-3 text-black text-xs font-semibold">{material.hsnCode || "-"}</td>
                          {typeFilter !== "Other" && <td className="px-4 py-3 text-black text-xs font-bold">{material.color || "-"}</td>}
                          {getMaterialFirmStocks(material).filter(({ firm }) => displayFirms.some((displayFirm) => String(displayFirm.id) === String(firm.id))).map(({ firm, values: firmValues }) => <React.Fragment key={`${material.id}-${firm.id}`}>
                            {[firmValues.openingQty, firmValues.openingRate, firmValues.receiptQty, firmValues.issueQty, ...(showReturnsColumn ? [firmValues.returnQty] : []), firmValues.balance, firmValues.closingValue].map((value, fieldIndex) => <td key={fieldIndex} className={`px-4 py-3 text-xs font-bold whitespace-nowrap ${fieldIndex === 0 ? "bg-slate-50" : fieldIndex === 1 ? "text-cyan-700 bg-cyan-50/30" : fieldIndex === 2 ? "text-emerald-700 bg-emerald-50/30" : fieldIndex === 3 ? "text-rose-700 bg-rose-50/30" : fieldIndex === 4 && showReturnsColumn ? "text-indigo-700 bg-indigo-50/30" : fieldIndex === (showReturnsColumn ? 5 : 4) ? "text-slate-900 bg-amber-50/50" : "text-violet-700 bg-violet-50/30"}`}>{Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: fieldIndex === 1 || fieldIndex >= (showReturnsColumn ? 5 : 4) ? 2 : 0, maximumFractionDigits: 2 })}</td>)}
                          </React.Fragment>)}
                          <td className="px-4 py-3 text-black text-[10px] font-black uppercase">{material.uom || "-"}</td>
                          <td className="px-4 py-3 text-xs font-bold text-black whitespace-nowrap">{String((material as any).tallyMaterialId || "").trim() || "-"}</td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">{isTallyPosted(material) ? <span className="font-black text-emerald-700">Yes{(material as any).tallyTimestamp ? <span className="block text-[10px] font-semibold text-slate-500">{String((material as any).tallyTimestamp).slice(0, 16).replace("T", " ")}</span> : null}</span> : <span className="font-black text-red-600">No</span>}</td>
                          <td className={`px-4 py-3 text-xs ${String((material as any).tallySyncRemark || "").trim() ? "font-semibold text-red-700" : "text-slate-400"}`}>{String((material as any).tallySyncRemark || "").trim() || "-"}</td>
                          {TALLY_PORTS.map((p) => { const c = portCat(String(material.id), p); const remark = portSync[String(material.id)]?.[p]?.remark || ""; return <td key={p} title={remark} className={`px-4 py-3 text-xs font-bold whitespace-nowrap ${PORT_TONE[c]}`}>{PORT_LABEL[c]}</td>; })}
                          <td className="px-4 py-3 text-xs whitespace-nowrap">{(material as any).createdAt ? (() => { const v = String((material as any).createdAt); const d = v.slice(0, 10).split("-"); return `${d[2]}-${d[1]}-${d[0]}${v.length > 10 ? " " + v.slice(11, 16) : ""}`; })() : "-"}</td>
                          <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">{String((material as any).createdBy || "").trim() || "-"}</td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {isVirtualReceiptItem ? (
                              <span className="rounded border border-slate-400 bg-slate-50 px-2 py-1 text-[9px] font-black uppercase text-slate-600">
                                Receipt Item
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                {canManage ? <button
                                  onClick={() => handleEdit(material)}
                                  className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded transition border border-transparent hover:border-indigo-200"
                                  title="Edit Item"
                                >
                                  <Edit size={14} />
                                </button> : null}
                                <button
                                  onClick={() => handleToggleActive(material)}
                                  className={`p-1.5 rounded transition border border-transparent ${
                                    material.active === "No"
                                      ? "text-slate-400 hover:bg-slate-50 hover:border-slate-200"
                                      : "text-emerald-600 hover:bg-emerald-50 hover:border-emerald-200"
                                  }`}
                                  title={material.active === "No" ? "Mark Active" : "Mark Inactive"}
                                >
                                  <CheckCircle size={14} />
                                </button>
                                {canManage ? <button
                                  onClick={() => handleDelete(material.id)}
                                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded transition border border-transparent hover:border-rose-200"
                                  title="Delete Item"
                                >
                                  <Trash2 size={14} />
                                </button> : null}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <ClientPagination page={page} pageSize={pageSize} totalItems={totalItems} onPageChange={setPage} onPageSizeChange={setPageSize} />
          </div>
        </div>
      )}

      {showGroupModal ? (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-md rounded-xl border-2 border-black p-6 shadow-2xl">
            <h3 className="text-lg font-black text-black uppercase mb-4">Create Material Group</h3>
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div className="space-y-2">
                <label className="font-bold text-black">Group Name *</label>
                <input value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} autoFocus className="w-full border-2 border-black rounded p-3 text-black focus:outline-none focus:ring-1 focus:ring-indigo-600" />
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => { setShowGroupModal(false); setNewGroupName(""); }} className="px-5 py-2 border-2 border-black rounded font-bold text-black">Cancel</button>
                <button type="submit" disabled={savingGroup} className="px-5 py-2 bg-indigo-600 text-white rounded font-bold border border-black disabled:opacity-50">
                  {savingGroup ? <Spinner size={16} className="text-white" /> : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {showTemplateModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border-2 border-black bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-black pb-3"><h3 className="text-lg font-black uppercase">Templates</h3><button type="button" onClick={() => setShowTemplateModal(false)} className="rounded border border-black px-3 py-1 text-sm font-bold">Close</button></div>
            <div className="mt-4 space-y-3">
              <TemplateChoice label="Reel Management" onDownload={downloadTemplate} inputRef={fileInputRef} onUpload={handleOpeningStockBulkUpload} isUploading={isUploading} />
              <TemplateChoice label="Reel Material" onDownload={downloadReelMaterialTemplate} inputRef={reelMaterialFileInputRef} onUpload={handleReelMaterialBulkUpload} isUploading={isUploading} />
              <TemplateChoice label="Other Material" onDownload={downloadOtherMaterialTemplate} inputRef={otherMaterialFileInputRef} onUpload={handleOtherMaterialBulkUpload} isUploading={isUploading} />
            </div>
          </div>
        </div>
      ) : null}

      {showUnitModal ? (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-md rounded-xl border-2 border-black p-6 shadow-2xl">
            <h3 className="text-lg font-black text-black uppercase mb-4">Create Unit</h3>
            <form onSubmit={handleCreateUnit} className="space-y-4">
              <div className="space-y-2">
                <label className="font-bold text-black">Unit Name *</label>
                <input value={newUnitName} onChange={(e) => setNewUnitName(e.target.value)} autoFocus className="w-full border-2 border-black rounded p-3 text-black focus:outline-none focus:ring-1 focus:ring-indigo-600" />
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => { setShowUnitModal(false); setNewUnitName(""); }} className="px-5 py-2 border-2 border-black rounded font-bold text-black">Cancel</button>
                <button type="submit" disabled={savingUnit} className="px-5 py-2 bg-indigo-600 text-white rounded font-bold border border-black disabled:opacity-50">
                  {savingUnit ? <Spinner size={16} className="text-white" /> : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TemplateChoice({
  label,
  onDownload,
  inputRef,
  onUpload,
  isUploading,
}: {
  label: string;
  onDownload: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  isUploading: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded border border-slate-300 p-3">
      <span className="text-sm font-black uppercase">{label}</span>
      <div className="flex gap-2">
        <button type="button" onClick={onDownload} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-1.5 text-xs font-bold hover:bg-slate-50"><Download size={13} /> Download</button>
        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-black bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700">{isUploading ? <Spinner size={13} /> : <Upload size={13} />} Upload<input ref={inputRef} type="file" accept=".xlsx, .xls" className="hidden" onChange={onUpload} /></label>
      </div>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  compact = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  compact?: boolean;
}) {
  return (
    <div className={compact ? "space-y-1 min-w-[120px]" : "space-y-1"}>
      <div className="text-blue-700 font-bold text-sm">{label}</div>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={compact ? "w-full rounded border-2 border-black px-3 py-2 text-sm text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600" : "min-w-[160px] rounded-2xl border border-slate-300 px-5 py-4 text-lg text-black focus:outline-none focus:ring-2 focus:ring-indigo-500"}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
}
