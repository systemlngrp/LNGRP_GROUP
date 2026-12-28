import { useEffect, useMemo, useState } from "react";
import { optimizeImageForUpload } from "../lib/imageOptimize";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useData } from "../hooks/useData";
import { Firm, Machine, OrderItemSource, Setting, User } from "../types";
import { PRODUCTION_FORM_COLUMN_OPTIONS, parseProductionFormVisibleColumns } from "../lib/productionFormColumns";
import { Spinner } from "../components/Spinner";

import { normalizeMachineName } from "../lib/productionMachineNames";
import { parseMandatoryMachinesByType } from "../lib/mandatoryMachines";
import { getFinancialYear } from "../lib/serial";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { PO_MANDATORY_MRR_TYPES, parsePoMandatoryMrrTypes } from "../lib/materialInPoMandatory";
import { DEFAULT_PDI_CS_MARGIN_PERCENT, parsePdiCsMarginPercent } from "../lib/pdiResult";
import { useConfirm } from "../components/ConfirmDialog";
import { useAuth } from "../auth/AuthContext";
import { ApiKeySettings } from "../components/ApiKeySettings";
import { parseRealizationTargets } from "../lib/realizationTargets";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { getOrderItemSourceLabel, OrderCatalogItem } from "../lib/orderItems";
import { DEFAULT_SYSTEM_ROLES, normalizeSystemRoles, parseSystemRoles, RESERVED_ROLE, ROLE_NAME_MAX_LENGTH, SystemRole } from "../lib/userRoles";
import { GripVertical, X } from "lucide-react";
import { parsePdiPlyTolerances } from "../lib/pdiReportData";

const FLAP_FORMULA_OPTIONS = [
  {
    value: "current-logic",
    label: "Current Logic",
    description:
      "If W (OD) is blank, keep FLAP blank. If PLY = 3, FLAP = half of Width (OD). Otherwise FLAP = half of Width (OD) + 1. Always rounded UP to a whole number (150.5 → 151).",
  },
  {
    value: "type-based",
    label: "TYPE Based Logic",
    description:
      "If TYPE is VERTICAL PLATE, HORIZONTAL PLATE, or DIE CUT SHEET, keep FLAP blank. Otherwise calculate FLAP from Width (OD) based on Ply: for 3 Ply use half of Width (OD), for 5 Ply use half of Width (OD) + 1, for 7 Ply use half of Width (OD) + 2, and for 9 Ply use half of Width (OD) + 3. Always rounded UP to a whole number (150.5 → 151).",
  },
];

const GLOBAL_ITEM_RENAME_ALLOWED_EMAIL = "pankaj@bizskilledu.com";
const MATERIAL_NUMBERING_MAX = 2_147_483_647;
const MATERIAL_NUMBERING_FIELDS = [
  ["reelErpStartNumber", "Reel Material ERP Starting Series"],
  ["ourReelNoStartNumber", "Our Reel No. Starting Series"],
  ["otherMaterialErpStartNumber", "Other Material ERP Starting Series (8 Digits)"],
] as const;
type MaterialNumberingKey = (typeof MATERIAL_NUMBERING_FIELDS)[number][0];
const GLOBAL_ITEM_RENAME_SYNC_EVENTS = [
  "sync-data-npd",
  "sync-data-php_item_master",
  "sync-data-plate_item_master",
  "sync-data-materials",
];
const GLOBAL_ITEM_RENAME_CACHE_KEYS = [
  "udc_npd",
  "udc_npd_order_catalog",
  "udc_php_item_master",
  "udc_plate_item_master",
  "udc_materials",
];
const GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS = [
  { key: "orders", label: "Orders" },
  { key: "plans", label: "Plans / Scheduling" },
  { key: "dispatch", label: "Dispatch" },
  { key: "loading", label: "Loading" },
  { key: "billing", label: "Billing" },
] as const;
const GLOBAL_ITEM_TRANSFER_SYNC_EVENTS = [
  ...GLOBAL_ITEM_RENAME_SYNC_EVENTS,
  "sync-data-orders",
  "sync-data-orders_schedule",
  "sync-data-productions",
  "sync-data-dispatch_plans",
  "sync-data-loading_slips",
  "sync-data-php_loading_slips",
  "sync-data-plate_loading_slips",
  "sync-data-invoice_line_items",
];
const GLOBAL_ITEM_TRANSFER_CACHE_KEYS = [
  ...GLOBAL_ITEM_RENAME_CACHE_KEYS,
  "udc_orders",
  "udc_orders_schedule",
  "udc_productions",
  "udc_dispatch_plans",
  "udc_loading_slips",
  "udc_php_loading_slips",
  "udc_plate_loading_slips",
  "udc_invoice_line_items",
];

type GlobalItemTransferModule = (typeof GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS)[number]["key"];
type GlobalItemTransferDetailRow = Record<string, string | number | undefined>;
type GlobalItemTransferOption = {
  key: string;
  label: string;
  searchText: string;
  item: OrderCatalogItem;
};

type GlobalItemTransferDetails = {
  orders?: GlobalItemTransferDetailRow[];
  plans?: { schedules?: number; productions?: number; rows?: GlobalItemTransferDetailRow[] };
  dispatch?: GlobalItemTransferDetailRow[];
  loading?: { records?: number; lines?: number; rows?: GlobalItemTransferDetailRow[] };
  billing?: GlobalItemTransferDetailRow[];
};

const GLOBAL_ITEM_TRANSFER_DETAIL_COLUMNS: Record<GlobalItemTransferModule, Array<{ key: string; label: string }>> = {
  orders: [
    { key: "orderNo", label: "Order No" },
    { key: "date", label: "Date" },
    { key: "qty", label: "Qty" },
    { key: "status", label: "Status" },
  ],
  plans: [
    { key: "type", label: "Type" },
    { key: "scheduleNo", label: "Schedule No" },
    { key: "scheduledDate", label: "Date" },
    { key: "orderNo", label: "Order No" },
    { key: "jobNo", label: "Job No" },
    { key: "qty", label: "Qty" },
    { key: "status", label: "Status" },
  ],
  dispatch: [
    { key: "planNo", label: "Plan No" },
    { key: "date", label: "Date" },
    { key: "orderNo", label: "Order No" },
    { key: "jobNo", label: "Job No" },
    { key: "plannedQty", label: "Planned Qty" },
    { key: "loadedQty", label: "Loaded Qty" },
    { key: "status", label: "Status" },
  ],
  loading: [
    { key: "slipNo", label: "Slip No" },
    { key: "date", label: "Date" },
    { key: "itemName", label: "Line Item" },
    { key: "erpCode", label: "ERP" },
    { key: "loadedQty", label: "Loaded Qty" },
    { key: "jobNos", label: "Job Nos" },
    { key: "invoiceNo", label: "Invoice No" },
  ],
  billing: [
    { key: "invoiceNo", label: "Invoice No" },
    { key: "invoiceDate", label: "Invoice Date" },
    { key: "loadingSlipNo", label: "Loading Slip" },
    { key: "qty", label: "Qty" },
    { key: "rate", label: "Rate" },
    { key: "amount", label: "Amount" },
  ],
};

type GlobalItemTransferPreview = {
  counts: Record<GlobalItemTransferModule, number>;
  details?: GlobalItemTransferDetails;
  fromItem?: { id: string; source: OrderItemSource; name: string; erp?: string };
  toItem?: { id: string; source: OrderItemSource; name: string; erp?: string };
};

function getGlobalItemRenameKey(item: Pick<OrderCatalogItem, "source" | "id">) {
  return `${item.source}::${item.id}`;
}
function GlobalItemTransferSelector({
  id,
  label,
  value,
  options,
  selectedItem,
  disabled,
  placeholder,
  onInputChange,
  onSelect,
}: {
  id: string;
  label: string;
  value: string;
  options: GlobalItemTransferOption[];
  selectedItem?: OrderCatalogItem;
  disabled?: boolean;
  placeholder: string;
  onInputChange: (value: string) => void;
  onSelect: (option: GlobalItemTransferOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const filteredOptions = useMemo(() => {
    const needle = value.trim().toLowerCase();
    const rows = needle
      ? options.filter((option) => option.searchText.includes(needle))
      : options;
    return rows.slice(0, 80);
  }, [options, value]);

  return (
    <div className="relative flex flex-col space-y-2">
      <label htmlFor={id} className="text-xs font-black uppercase tracking-wide text-black">{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          onInputChange(event.target.value);
          setOpen(true);
        }}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 shadow-sm bg-white"
      />
      {open && !disabled && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded border-2 border-black bg-white shadow-lg">
          {filteredOptions.length === 0 ? (
            <div className="px-3 py-3 text-sm font-semibold text-slate-500">No item found.</div>
          ) : (
            filteredOptions.map((option) => (
              <button
                key={option.key}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onSelect(option);
                  setOpen(false);
                }}
                className={`block w-full border-b border-black px-3 py-2 text-left text-sm hover:bg-indigo-50 ${selectedItem?.id === option.item.id && selectedItem?.source === option.item.source ? "bg-indigo-50" : "bg-white"}`}
              >
                <div className="font-black text-black">{option.item.name}</div>
                <div className="mt-0.5 text-xs font-bold uppercase tracking-wide text-slate-600">
                  {getOrderItemSourceLabel(option.item.source)} / {option.item.erp || "-"}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-500">{option.item.id}</div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
const DEFAULT_ITEM_TYPES = [
  "2 PLY LINER",
  "2 PLY ROLL",
  "DIE CUT SHEET",
  "HORIZONTAL PLATE",
  "PARTITION",
  "Paper",
  "ROTARY TRAY",
  "RSC",
  "U/C PLATE",
  "VERTICAL PLATE",
];


type RealizationDraftRow = {
  dateFrom: string;
  dateTo: string;
  value: number | "";
};

function toDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getDefaultBenchmarkRange() {
  const today = new Date();
  return {
    dateFrom: toDateInput(today),
    dateTo: toDateInput(today),
    value: "" as const,
  };
}

type InvoiceSeriesRow = {
  fy: string;
  firmId: string;
  prefix: string;
  startingNumber: number | "";
  paddingLength: number | "";
  separator: string;
  active: "Yes" | "No";
};

type InterFirmPairRate = { fromFirmId: string; toFirmId: string; rate: number };

function parseInterFirmPairRates(raw?: string): InterFirmPairRate[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((row) => ({
      fromFirmId: String(row?.fromFirmId || ""), toFirmId: String(row?.toFirmId || ""), rate: Number(row?.rate),
    })).filter((row) => row.fromFirmId && row.toFirmId && Number.isFinite(row.rate) && row.rate >= 0 && row.rate <= 100) : [];
  } catch { return []; }
}

function normalizeInvoiceSeriesPrefix(value: unknown) {
  const prefix = String(value || "").trim().toUpperCase();
  return prefix === "LNPI" ? "LNGRP" : prefix;
}

function parseInvoiceNumberSeries(raw?: string): InvoiceSeriesRow[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        fy: String(row?.fy || "").trim(),
        firmId: String(row?.firmId || "").trim(),
        prefix: normalizeInvoiceSeriesPrefix(row?.prefix),
        startingNumber: Number(row?.startingNumber || 1),
        paddingLength: Number(row?.paddingLength || 5),
        separator: String(row?.separator || "/") || "/",
        active: (String(row?.active || "Yes").trim() === "No" ? "No" : "Yes") as "Yes" | "No",
      }))
      .filter((row) => row.fy.length > 0 || row.prefix.length > 0);
  } catch {
    return [];
  }
}

export function SettingsPage() {
  const confirm = useConfirm();
  const { user } = useAuth();

  const [settings, setSettings, loading] = useData<Setting>("settings", []);
  const [firms] = useData<Firm>("firms", []);
  const [users] = useData<User>("users", []);
  const [machines] = useData<Machine>("machines", []);
  const npdItems = useNpdItemsWithoutStock();
  const { allItems: globalRenameItems } = useOrderItemCatalog();
  const [saving, setSaving] = useState(false);
  const [coreResetConfirmation, setCoreResetConfirmation] = useState("");
  const [coreResetting, setCoreResetting] = useState(false);
  const [coreResetResult, setCoreResetResult] = useState("");
  const [transactionalResetDialogOpen, setTransactionalResetDialogOpen] = useState(false);
  const [transactionalResetConfirmation, setTransactionalResetConfirmation] = useState("");
  const [transactionalResetting, setTransactionalResetting] = useState(false);
  const [transactionalResetResult, setTransactionalResetResult] = useState("");
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [designationDraft, setDesignationDraft] = useState<string[]>([]);
  const [newDesignation, setNewDesignation] = useState("");
  const [roleDraft, setRoleDraft] = useState<SystemRole[]>([...DEFAULT_SYSTEM_ROLES]);
  const [newRole, setNewRole] = useState("");
  const [interFirmRateDraft, setInterFirmRateDraft] = useState("100");
  const [interFirmPairRatesDraft, setInterFirmPairRatesDraft] = useState<InterFirmPairRate[]>([]);
  const [pairFromFirmId, setPairFromFirmId] = useState("");
  const [pairToFirmId, setPairToFirmId] = useState("");
  const [pairRate, setPairRate] = useState("100");
  const [organizationDraft, setOrganizationDraft] = useState({
    organizationLogo: "",
  });
  const [invoiceSeriesDraft, setInvoiceSeriesDraft] = useState<InvoiceSeriesRow[]>([]);
  const [poMandatoryDraft, setPoMandatoryDraft] = useState<string[]>([]);
  const [transferFromInput, setTransferFromInput] = useState("");
  const [transferToInput, setTransferToInput] = useState("");
  const [transferModules, setTransferModules] = useState<Record<GlobalItemTransferModule, boolean>>({
    orders: true,
    plans: true,
    dispatch: true,
    loading: true,
    billing: true,
  });
  const [transferPreview, setTransferPreview] = useState<GlobalItemTransferPreview | null>(null);
  const [transferSaving, setTransferSaving] = useState(false);
  const [transferStatus, setTransferStatus] = useState("");
  const [materialNumberingDraft, setMaterialNumberingDraft] = useState<Record<MaterialNumberingKey, string>>({
    reelErpStartNumber: "1",
    ourReelNoStartNumber: "1",
    otherMaterialErpStartNumber: "00000001",
  });
  const [materialNumberingErrors, setMaterialNumberingErrors] = useState<Partial<Record<MaterialNumberingKey, string>>>({});
  const [samplingPlanQtyDraft, setSamplingPlanQtyDraft] = useState({ divisor: "2000", minimum: "2", maximum: "4" });
  const [samplingPlanQtyError, setSamplingPlanQtyError] = useState("");
  const [qcBgsmToleranceDraft, setQcBgsmToleranceDraft] = useState("3");
  const [pdiCsMarginDraft, setPdiCsMarginDraft] = useState(String(DEFAULT_PDI_CS_MARGIN_PERCENT));
  const [minPrintedDraft, setMinPrintedDraft] = useState("90");
  const [minPrintedError, setMinPrintedError] = useState("");
  const [pdiCsMarginError, setPdiCsMarginError] = useState("");
  const [qcBgsmToleranceError, setQcBgsmToleranceError] = useState("");

  const currentSetting = settings[0];

  useEffect(() => { setSamplingPlanQtyDraft({ divisor: String(currentSetting?.samplingPlanQtyDivisor || 2000), minimum: String(currentSetting?.samplingPlanQtyMin || 2), maximum: String(currentSetting?.samplingPlanQtyMax || 4) }); }, [currentSetting?.samplingPlanQtyDivisor, currentSetting?.samplingPlanQtyMin, currentSetting?.samplingPlanQtyMax]);
  useEffect(() => { setQcBgsmToleranceDraft(String(currentSetting?.qcBgsmTolerancePercent ?? 5)); }, [currentSetting?.qcBgsmTolerancePercent]);
  useEffect(() => { setPdiCsMarginDraft(String(parsePdiCsMarginPercent(currentSetting))); }, [currentSetting?.pdiCsMarginPercent]);
  useEffect(() => {
    const raw = currentSetting?.minPrintedPercentOfCorrugated;
    setMinPrintedDraft(raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? "90" : String(Number(raw)));
  }, [currentSetting?.minPrintedPercentOfCorrugated]);
  // PDI dimension tolerance (mm) per ply: Achieved L/W/H green inside Required ± tolerance, red outside.
  const [plyToleranceDraft, setPlyToleranceDraft] = useState<Array<{ ply: string; tolerance: string }>>([]);
  const [plyToleranceError, setPlyToleranceError] = useState("");
  useEffect(() => {
    const map = parsePdiPlyTolerances(currentSetting);
    setPlyToleranceDraft(Array.from(map.entries()).sort((a, b) => a[0] - b[0]).map(([ply, tolerance]) => ({ ply: String(ply), tolerance: String(tolerance) })));
  }, [currentSetting?.pdiPlyTolerance]);
  const savePlyTolerance = async () => {
    const value: Record<string, number> = {};
    for (const row of plyToleranceDraft) {
      if (!row.ply.trim() && !row.tolerance.trim()) continue;
      const ply = Number(row.ply); const tolerance = Number(row.tolerance);
      if (!Number.isInteger(ply) || ply <= 0) return setPlyToleranceError("Ply must be a whole number, e.g. 3, 5 or 7.");
      if (!Number.isFinite(tolerance) || tolerance < 0) return setPlyToleranceError("Tolerance must be zero or more.");
      if (String(ply) in value) return setPlyToleranceError(`${ply} Ply is listed twice.`);
      value[String(ply)] = tolerance;
    }
    setPlyToleranceError("");
    await handleChange({ pdiPlyTolerance: JSON.stringify(value) });
  };
  const saveMinPrinted = async () => {
    const raw = minPrintedDraft.trim();
    const value = Number(raw);
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || !Number.isFinite(value) || value > 100) return setMinPrintedError("Enter a percentage from 0 to 100 (up to 2 decimals).");
    setMinPrintedError("");
    await handleChange({ minPrintedPercentOfCorrugated: value });
  };
  const savePdiCsMargin = async () => {
    const raw = pdiCsMarginDraft.trim();
    const value = Number(raw);
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || !Number.isFinite(value) || value > 100) return setPdiCsMarginError("Enter a percentage from 0 to 100 (up to 2 decimals).");
    setPdiCsMarginError("");
    await handleChange({ pdiCsMarginPercent: value });
  };
  const saveSamplingPlanQty = async () => { const divisor=Number(samplingPlanQtyDraft.divisor), minimum=Number(samplingPlanQtyDraft.minimum), maximum=Number(samplingPlanQtyDraft.maximum); if (!Number.isFinite(divisor)||divisor<=0) return setSamplingPlanQtyError("Divisor must be greater than zero."); if (!Number.isInteger(minimum)||minimum<=0) return setSamplingPlanQtyError("Minimum must be a positive whole number."); if (!Number.isInteger(maximum)||maximum<minimum) return setSamplingPlanQtyError("Maximum must be a whole number greater than or equal to minimum."); setSamplingPlanQtyError(""); await handleChange({ samplingPlanQtyDivisor: divisor, samplingPlanQtyMin: minimum, samplingPlanQtyMax: maximum }); };
  const saveQcBgsmTolerance = async () => { const value = Number(qcBgsmToleranceDraft); if (!Number.isFinite(value) || value < 0) return setQcBgsmToleranceError("Tolerance must be zero or greater."); setQcBgsmToleranceError(""); await handleChange({ qcBgsmTolerancePercent: value }); };
  const isPankajUser = String(user?.email || "").trim().toLowerCase() === GLOBAL_ITEM_RENAME_ALLOWED_EMAIL;
  // Edit Settings: shown only to the System Admin (and the developer account).
  const isSystemAdminUser = isPankajUser || (user?.role === "Admin" && [user?.userId, user?.email].some((value) => String(value || "").trim().toLowerCase() === "system.lngrp.in"));
  const allowedPoSupplierEditUsers = useMemo(() => {
    try {
      const parsed = JSON.parse(currentSetting?.allowPoSupplierEditUsers || "[]");
      return Array.isArray(parsed) ? Array.from(new Set(parsed.map((value) => String(value || "").trim().toLowerCase()).filter(Boolean))) : [];
    } catch {
      return [] as string[];
    }
  }, [currentSetting?.allowPoSupplierEditUsers]);
  const allowInvoiceTallyEdit = currentSetting?.allowInvoiceTallyEdit === "Yes";

  useEffect(() => {
    setMaterialNumberingDraft({
      reelErpStartNumber: String(currentSetting?.reelErpStartNumber || 1),
      ourReelNoStartNumber: String(currentSetting?.ourReelNoStartNumber || 1),
      otherMaterialErpStartNumber: String(currentSetting?.otherMaterialErpStartNumber || 1).padStart(8, "0"),
    });
  }, [
    currentSetting?.reelErpStartNumber,
    currentSetting?.ourReelNoStartNumber,
    currentSetting?.otherMaterialErpStartNumber,
  ]);

  const allowedInvoiceEditUsers = useMemo(() => {
    if (!currentSetting?.allowInvoiceTallyEditUsers) return [] as string[];
    try {
      const parsed = JSON.parse(currentSetting.allowInvoiceTallyEditUsers);
      if (!Array.isArray(parsed)) return [];
      return Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean)));
    } catch {
      return [];
    }
  }, [currentSetting?.allowInvoiceTallyEditUsers]);

  const allowedTableResizeUsers = useMemo(() => {
    if (!currentSetting?.tableColumnResizeUsers) return [] as string[];
    try {
      const parsed = JSON.parse(currentSetting.tableColumnResizeUsers);
      return Array.isArray(parsed)
        ? Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean)))
        : [];
    } catch {
      return [];
    }
  }, [currentSetting?.tableColumnResizeUsers]);

  const allowedPoUpdateUsers = useMemo(() => {
    try {
      const parsed = JSON.parse(currentSetting?.orderPoUpdateUsers || "[]");
      return Array.isArray(parsed) ? Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean))) : [];
    } catch {
      return [] as string[];
    }
  }, [currentSetting?.orderPoUpdateUsers]);
  const allowedErpSelectUsers = useMemo(() => {
    try {
      const parsed = JSON.parse(currentSetting?.orderErpSelectUsers || "[]");
      return Array.isArray(parsed) ? Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean))) : [];
    } catch {
      return [] as string[];
    }
  }, [currentSetting?.orderErpSelectUsers]);
  const selectableTableResizeUsers = useMemo(() => users
    .filter((row) => String(row.status || "Active") !== "Inactive")
    .sort((a, b) => String(a.name || a.userId || "").localeCompare(String(b.name || b.userId || ""))), [users]);

  const selectableInvoiceEditUsers = useMemo(() => {
    return users
      .filter((row) => String(row.email || "").trim())
      .sort((a, b) => {
        const nameCompare = String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" });
        if (nameCompare !== 0) return nameCompare;
        return String(a.email || "").localeCompare(String(b.email || ""), undefined, { sensitivity: "base" });
      });
  }, [users]);

  const typeNames = useMemo(() => {
    const fromItems = npdItems.map((item) => String(item.typeName || "").trim()).filter(Boolean);
    const fromSetting = Object.keys(parseMandatoryMachinesByType(currentSetting));
    const uniqueByCase = new Map<string, string>();
    [...DEFAULT_ITEM_TYPES, ...fromItems, ...fromSetting].forEach((value) => {
      const typeName = String(value || "").trim();
      if (typeName && !uniqueByCase.has(typeName.toUpperCase())) {
        uniqueByCase.set(typeName.toUpperCase(), typeName);
      }
    });
    return Array.from(uniqueByCase.values())
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [currentSetting, npdItems]);

  const machineNames = useMemo(() => {
    return Array.from(new Set(machines.map((m) => normalizeMachineName(m.name)).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [machines]);

  const [mandatoryDraft, setMandatoryDraft] = useState<Record<string, string[]>>({});
  const [draggedMachine, setDraggedMachine] = useState<{ typeName: string; machineName: string } | null>(null);
  const [dragOverMachine, setDragOverMachine] = useState<{ typeName: string; machineName: string } | null>(null);

  useEffect(() => {
    const parsed = parseMandatoryMachinesByType(currentSetting);
    const normalized: Record<string, string[]> = {};
    Object.entries(parsed).forEach(([storedTypeName, storedMachines]) => {
      const canonicalTypeName = typeNames.find(
        (typeName) => typeName.toUpperCase() === storedTypeName.toUpperCase()
      ) || storedTypeName;
      normalized[canonicalTypeName] = Array.from(
        new Set([...(normalized[canonicalTypeName] || []), ...storedMachines])
      );
    });
    setMandatoryDraft(normalized);
  }, [currentSetting?.mandatoryMachinesByType, typeNames]);

  useEffect(() => {
    if (!currentSetting?.designations) {
      setDesignationDraft([]);
      return;
    }
    try {
      const parsed = JSON.parse(currentSetting.designations);
      setDesignationDraft(
        Array.isArray(parsed)
          ? parsed.map((value) => String(value || "").trim()).filter(Boolean)
          : []
      );
    } catch {
      setDesignationDraft([]);
    }
  }, [currentSetting?.designations]);

  useEffect(() => {
    setRoleDraft(parseSystemRoles(currentSetting?.roles));
  }, [currentSetting?.roles]);

  const realizationTargets = useMemo(
    () => parseRealizationTargets(currentSetting?.realizationPerKgTargets),
    [currentSetting?.realizationPerKgTargets]
  );

  const [realizationDraft, setRealizationDraft] = useState<RealizationDraftRow[]>([]);

  useEffect(() => {
    setRealizationDraft(
      realizationTargets.map((row) => ({
        dateFrom: row.dateFrom,
        dateTo: row.dateTo,
        value: Number(row.value || 0),
      }))
    );
  }, [realizationTargets]);

  useEffect(() => {
    setInvoiceSeriesDraft(parseInvoiceNumberSeries(currentSetting?.invoiceNumberSeries));
  }, [currentSetting?.invoiceNumberSeries]);

  useEffect(() => {
    setPoMandatoryDraft(parsePoMandatoryMrrTypes(currentSetting));
  }, [currentSetting?.poMandatoryMrrTypes]);

  useEffect(() => {
    setInterFirmRateDraft(String(currentSetting?.interFirmRatePercent ?? 100));
  }, [currentSetting?.interFirmRatePercent]);

  useEffect(() => setInterFirmPairRatesDraft(parseInterFirmPairRates(currentSetting?.interFirmPairRates)), [currentSetting?.interFirmPairRates]);

  const selectedFlapFormula = currentSetting?.flapAsPerCalculation || FLAP_FORMULA_OPTIONS[0].value;
  const selectedFlapOption = useMemo(
    () => FLAP_FORMULA_OPTIONS.find((option) => option.value === selectedFlapFormula) || FLAP_FORMULA_OPTIONS[0],
    [selectedFlapFormula]
  );
  const selectedProductionFormColumns = useMemo(
    () => parseProductionFormVisibleColumns(currentSetting?.productionFormVisibleColumns),
    [currentSetting?.productionFormVisibleColumns]
  );
  const organizationLogoUrl = useMemo(() => {
    if (!organizationDraft.organizationLogo) return "";
    const encoded = organizationDraft.organizationLogo.split("/").map(encodeURIComponent).join("/");
    if (typeof window === "undefined") return `/uploads/${encoded}`;
    return new URL(`/uploads/${encoded}`, window.location.origin).toString();
  }, [organizationDraft.organizationLogo]);
  const organizationValues = useMemo(
    () => ({
      organizationLogo: currentSetting?.organizationLogo || "",
    }),
    [currentSetting?.organizationLogo]
  );

  useEffect(() => {
    setOrganizationDraft(organizationValues);
  }, [organizationValues]);

  const hasOrganizationChanges = useMemo(
    () =>
      organizationDraft.organizationLogo !== organizationValues.organizationLogo,
    [organizationDraft, organizationValues]
  );

  const globalRenameOptions = useMemo<GlobalItemTransferOption[]>(() => {
    return globalRenameItems.map((item) => {
      const labelParts = [
        `[${getOrderItemSourceLabel(item.source)}]`,
        item.erp ? `${item.erp} -` : "",
        item.name,
        `(${item.id})`,
      ].filter(Boolean);
      const label = labelParts.join(" ");

      return {
        key: getGlobalItemRenameKey(item),
        label,
        searchText: [label, item.name, item.erp, item.source, item.id].join(" ").toLowerCase(),
        item,
      };
    });
  }, [globalRenameItems]);

  const selectedTransferFromOption = useMemo(
    () => globalRenameOptions.find((option) => option.label === transferFromInput || option.key === transferFromInput),
    [globalRenameOptions, transferFromInput]
  );
  const selectedTransferToOption = useMemo(
    () => globalRenameOptions.find((option) => option.label === transferToInput || option.key === transferToInput),
    [globalRenameOptions, transferToInput]
  );
  const selectedTransferFromItem = selectedTransferFromOption?.item;
  const selectedTransferToItem = selectedTransferToOption?.item;
  const selectedTransferModules = useMemo(
    () => GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS.filter((option) => transferModules[option.key]).map((option) => option.key),
    [transferModules]
  );
  const transferSameSource = Boolean(
    selectedTransferFromItem && selectedTransferToItem && selectedTransferFromItem.source === selectedTransferToItem.source
  );
  const transferReady = Boolean(
    selectedTransferFromItem &&
      selectedTransferToItem &&
      selectedTransferFromItem.id !== selectedTransferToItem.id &&
      transferSameSource &&
      selectedTransferModules.length > 0
  );

  const getTransferDetailRows = (moduleName: GlobalItemTransferModule): GlobalItemTransferDetailRow[] => {
    const details = transferPreview?.details;
    if (!details) return [];
    if (moduleName === "plans") return details.plans?.rows || [];
    if (moduleName === "loading") return details.loading?.rows || [];
    const rows = details[moduleName];
    return Array.isArray(rows) ? rows : [];
  };

  const formatTransferCell = (value: string | number | undefined) => {
    if (value === undefined || value === null || value === "") return "-";
    if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("en-IN") : "-";
    return value;
  };
  const resetGlobalItemTransferPreview = () => {
    setTransferPreview(null);
    setTransferStatus("");
  };

  const buildGlobalItemTransferPayload = () => ({
    fromSource: selectedTransferFromItem?.source as OrderItemSource | undefined,
    fromItemId: selectedTransferFromItem?.id || "",
    toSource: selectedTransferToItem?.source as OrderItemSource | undefined,
    toItemId: selectedTransferToItem?.id || "",
    modules: selectedTransferModules,
  });

  const refreshGlobalItemTransferCaches = () => {
    GLOBAL_ITEM_TRANSFER_CACHE_KEYS.forEach((key) => window.localStorage.removeItem(key));
    GLOBAL_ITEM_TRANSFER_SYNC_EVENTS.forEach((eventName) => window.dispatchEvent(new CustomEvent(eventName)));
  };

  const handleGlobalItemTransferPreview = async () => {
    if (!isPankajUser) {
      alert("You are not allowed to transfer item usage.");
      return;
    }
    if (!transferReady) {
      alert("Select From Item, To Item of the same source, and at least one module.");
      return;
    }

    setTransferSaving(true);
    setTransferStatus("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/settings/item-transfer/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildGlobalItemTransferPayload()),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "Failed to preview item transfer.");
      setTransferPreview(result as GlobalItemTransferPreview);
      setTransferStatus("Preview ready. Review the counts before applying.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to preview item transfer.";
      setTransferPreview(null);
      setTransferStatus(message);
      alert(message);
    } finally {
      setTransferSaving(false);
    }
  };

  const handleGlobalItemTransferApply = async () => {
    if (!transferReady || !transferPreview || !selectedTransferFromItem || !selectedTransferToItem) {
      alert("Run preview before applying the transfer.");
      return;
    }

    const countSummary = GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS
      .filter((option) => selectedTransferModules.includes(option.key))
      .map((option) => `${option.label}: ${transferPreview.counts?.[option.key] || 0}`)
      .join("\n");
    const confirmed = await confirm(
      `Transfer linked usage?\n\nFrom: ${selectedTransferFromItem.name}\nTo: ${selectedTransferToItem.name}\n\n${countSummary}`
    );
    if (!confirmed) return;

    setTransferSaving(true);
    setTransferStatus("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/settings/item-transfer/apply", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildGlobalItemTransferPayload()),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "Failed to apply item transfer.");

      refreshGlobalItemTransferCaches();
      setTransferPreview(result as GlobalItemTransferPreview);
      setTransferStatus("Transfer completed. Linked screens will refresh with the target item.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to apply item transfer.";
      setTransferStatus(message);
      alert(message);
    } finally {
      setTransferSaving(false);
    }
  };

  const handleChange = async (patch: Partial<Setting>) => {
    setSaving(true);
    try {
      const timestamp = new Date().toISOString();
      const nextRow: Setting = {
        id: currentSetting?.id || crypto.randomUUID(),
        reelTransferWindowHours: Number(currentSetting?.reelTransferWindowHours || 12),
        interFirmRatePercent: Number(currentSetting?.interFirmRatePercent ?? 100),
        interFirmPairRates: currentSetting?.interFirmPairRates || JSON.stringify([]),
        reelErpStartNumber: Number(currentSetting?.reelErpStartNumber || 1),
        ourReelNoStartNumber: Number(currentSetting?.ourReelNoStartNumber || 1),
        otherMaterialErpStartNumber: Number(currentSetting?.otherMaterialErpStartNumber || 1),
        flapAsPerCalculation: currentSetting?.flapAsPerCalculation || FLAP_FORMULA_OPTIONS[0].value,
        allowInvoiceTallyEdit: currentSetting?.allowInvoiceTallyEdit || "No",
        allowInvoiceTallyEditUsers: currentSetting?.allowInvoiceTallyEditUsers || JSON.stringify([]),
        tableColumnWidths: currentSetting?.tableColumnWidths || JSON.stringify({}),
        tableColumnResizeUsers: currentSetting?.tableColumnResizeUsers || JSON.stringify([]),
        productionFormVisibleColumns: currentSetting?.productionFormVisibleColumns || JSON.stringify(PRODUCTION_FORM_COLUMN_OPTIONS),
        poMandatoryMrrTypes: currentSetting?.poMandatoryMrrTypes || JSON.stringify(["Reel"]),
        realizationPerKgTargets: currentSetting?.realizationPerKgTargets || JSON.stringify([]),
        invoiceNumberSeries: currentSetting?.invoiceNumberSeries || JSON.stringify([]),
        mandatoryMachinesByType: currentSetting?.mandatoryMachinesByType || JSON.stringify({}),
        designations: currentSetting?.designations || JSON.stringify([]),
        roles: currentSetting?.roles || JSON.stringify(DEFAULT_SYSTEM_ROLES),
        samplingPlanQtyDivisor: Number(currentSetting?.samplingPlanQtyDivisor || 2000),
        samplingPlanQtyMin: Number(currentSetting?.samplingPlanQtyMin || 2),
        samplingPlanQtyMax: Number(currentSetting?.samplingPlanQtyMax || 4),
        qcBgsmTolerancePercent: Number(currentSetting?.qcBgsmTolerancePercent ?? 5),
        pdiCsMarginPercent: parsePdiCsMarginPercent(currentSetting),
        organizationLogo: currentSetting?.organizationLogo || "",
        updatedBy: "System User",
        updateTimestamp: timestamp,
        ...patch,
      };

      await setSettings(currentSetting ? [nextRow, ...settings.slice(1)] : [nextRow]);
    } catch (error) {
      console.error("Failed to save setting:", error);
    } finally {
      setSaving(false);
    }
  };

  const saveMaterialNumbering = async (key: MaterialNumberingKey) => {
    const rawValue = materialNumberingDraft[key].trim();
    const value = Number(rawValue);
    const max = key === "otherMaterialErpStartNumber" ? 99_999_999 : MATERIAL_NUMBERING_MAX;
    const validOtherMaterialSeries = key !== "otherMaterialErpStartNumber" || /^\d{1,8}$/.test(rawValue);
    if (!validOtherMaterialSeries || !/^\d+$/.test(rawValue) || !Number.isSafeInteger(value) || value < 1 || value > max) {
      setMaterialNumberingErrors((current) => ({
        ...current,
        [key]: key === "otherMaterialErpStartNumber"
          ? "Enter an 8-digit series from 00000001 to 99999999."
          : `Enter a whole number from 1 to ${MATERIAL_NUMBERING_MAX.toLocaleString("en-IN")}.`,
      }));
      return;
    }

    setMaterialNumberingErrors((current) => ({ ...current, [key]: undefined }));
    if (Number(currentSetting?.[key] || 1) === value) return;
    await handleChange({ [key]: value });
  };

  const saveInterFirmRate = async () => {
    const rawValue = interFirmRateDraft.trim();
    const value = Number(rawValue);
    if (!/^\d+(\.\d{1,2})?$/.test(rawValue) || !Number.isFinite(value) || value < 0 || value > 100) {
      alert("Inter-firm transaction rate must be between 0 and 100 with up to 2 decimal places.");
      return;
    }
    await handleChange({ interFirmRatePercent: value });
  };

  const saveInterFirmPairRate = async () => {
    const value = Number(pairRate);
    if (!pairFromFirmId || !pairToFirmId || pairFromFirmId === pairToFirmId || !/^\d+(\.\d{1,2})?$/.test(pairRate) || value < 0 || value > 100) {
      alert("Select different From/To Units and enter a rate from 0 to 100 with up to 2 decimals."); return;
    }
    const next = [...interFirmPairRatesDraft.filter((row) => !(row.fromFirmId === pairFromFirmId && row.toFirmId === pairToFirmId)), { fromFirmId: pairFromFirmId, toFirmId: pairToFirmId, rate: value }];
    await handleChange({ interFirmPairRates: JSON.stringify(next) });
    setPairFromFirmId(""); setPairToFirmId(""); setPairRate("100");
  };

  const deleteInterFirmPairRate = async (row: InterFirmPairRate) => {
    await handleChange({ interFirmPairRates: JSON.stringify(interFirmPairRatesDraft.filter((item) => item.fromFirmId !== row.fromFirmId || item.toFirmId !== row.toFirmId)) });
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      alert("File size exceeds 10MB. Please upload a smaller logo.");
      return;
    }

    setUploadingLogo(true);
    // Very large logos are shrunk (longest side 800 px) and kept as PNG so transparency stays.
    const optimizedLogo = await optimizeImageForUpload(file, 800, 0.92, "png");
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = optimizedLogo.dataUrl;
        const token = window.localStorage.getItem("authToken");
        const response = await fetch("/api/upload-artwork", {
          method: "POST",
          headers: { 
            "Content-Type": "application/json",
            ...(token ? { "Authorization": `Bearer ${token}` } : {})
          },
          body: JSON.stringify({ base64, filename: optimizedLogo.filename }),
        });

        if (!response.ok) {
          throw new Error("Upload failed");
        }

        const result = await response.json();
        setOrganizationDraft((prev) => ({ ...prev, organizationLogo: result.filename }));
      } catch (error) {
        console.error("Failed to upload organization logo:", error);
        alert("Failed to upload logo.");
      } finally {
        setUploadingLogo(false);
        event.target.value = "";
      }
    };

    reader.readAsDataURL(file);
  };

  const handleOrganizationSave = async () => {
    if (!hasOrganizationChanges) return;
    await handleChange({
      organizationLogo: organizationDraft.organizationLogo,
    });
  };

  const clearCoreJobData = async () => {
    if (coreResetConfirmation !== "CLEAR CORE JOB DATA") return;
    setCoreResetting(true);
    setCoreResetResult("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/settings/clear-core-job-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ confirmation: coreResetConfirmation }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error || "Failed to clear core job data.");
      const entities = ["orders", "orders_schedule", "productions", "production_processing", "consumptions", "material_issues", "material_issue_lines", "material_issue_reel_lines", "material_returns", "material_return_lines", "material_return_reel_lines", "boardline_qc_checks", "printing_qc_checks", "php_job_master", "plate_job_master", "invoices", "invoice_line_items", "inter_firm_pending_invoices", "gate_entries", "gate_entry_photos", "material_in", "material_in_packing_slips"];
      entities.forEach((entity) => {
        window.localStorage.removeItem(`udc_${entity}`);
        window.dispatchEvent(new Event(`sync-data-${entity}`));
      });
      setCoreResetConfirmation("");
      setCoreResetResult(`Cleared ${Number(result.total || 0).toLocaleString()} rows. Backup: ${result.backupStamp}.`);
    } catch (error) {
      setCoreResetResult(error instanceof Error ? error.message : "Failed to clear core job data.");
    } finally {
      setCoreResetting(false);
    }
  };

  const clearAllTransactionalData = async () => {
    if (transactionalResetConfirmation !== "CLEAR ALL TRANSACTIONAL DATA") return;
    setTransactionalResetting(true);
    setTransactionalResetResult("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/settings/clear-transactional-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ confirmation: transactionalResetConfirmation }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error || "Failed to clear transactional data.");
      const entities = [
        "orders", "orders_schedule", "indents", "indent_lines", "purchase_orders", "purchase_order_lines",
        "productions", "production_processing", "consumptions", "material_issues", "material_issue_lines",
        "material_issue_reel_lines", "material_returns", "material_return_lines", "material_return_reel_lines",
        "daily_consumptions", "daily_consumption_items", "reel_transfers", "reel_transfer_lines",
        "dispatch_plans", "loading_slips", "php_loading_slips", "plate_loading_slips", "gate_entries",
        "gate_entry_photos", "gate_passes", "material_in", "material_in_packing_slips", "invoices",
        "invoice_line_items", "inter_firm_pending_invoices", "boardline_qc_checks", "printing_qc_checks",
        "qc_printing_wastage_records", "quality_complaints", "pre_dispatch_inspections", "qc_update_records",
        "qc_update_audit_logs", "special_remark_records", "printing_stereo_records", "control_records",
        "sample_requests", "php_plate_in_out_records", "php_job_master", "plate_job_master", "material_visit",
        "physical_stock_sessions", "reel_stock_taker_logs", "audit_dashboard_snapshots", "tally_change_log",
        "fixed_monthly_expenses", "fixed_daily_expenses",
      ];
      entities.forEach((entity) => {
        window.localStorage.removeItem(`udc_${entity}`);
        window.dispatchEvent(new Event(`sync-data-${entity}`));
      });
      setTransactionalResetConfirmation("");
      setTransactionalResetDialogOpen(false);
      setTransactionalResetResult(`Deleted ${Number(result.total || 0).toLocaleString()} transactional rows.`);
    } catch (error) {
      setTransactionalResetResult(error instanceof Error ? error.message : "Failed to clear transactional data.");
    } finally {
      setTransactionalResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center pb-4 border-b border-black">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">Settings</h2>
      </div>


      {user?.role === "Admin" ? <ApiKeySettings /> : null}

      <div id="role-setup" className="space-y-4 border-b border-dashed border-black pb-5">
        <div>
          <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Role Setup</h3>
          <p className="text-sm text-black leading-6">
            Maintain the system and custom roles available in the Users form. TruckDriver remains reserved for the truck-driver workflow.
          </p>
        </div>

        <div className="flex flex-col gap-3 md:flex-row">
          <input
            type="text"
            value={newRole}
            onChange={(event) => setNewRole(event.target.value)}
            disabled={loading || saving}
            maxLength={ROLE_NAME_MAX_LENGTH}
            className="flex-1 rounded border-2 border-black p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
          />
          <button
            type="button"
            onClick={() => {
              const trimmed = newRole.trim();
              if (!trimmed) {
                alert("Role name is required.");
                return;
              }
              if (trimmed.length > ROLE_NAME_MAX_LENGTH) {
                alert(`Role name must be ${ROLE_NAME_MAX_LENGTH} characters or less.`);
                return;
              }
              if (trimmed.toLowerCase() === RESERVED_ROLE.toLowerCase()) {
                alert(`${RESERVED_ROLE} is reserved and cannot be added here.`);
                return;
              }
              if (roleDraft.some((role) => role.toLowerCase() === trimmed.toLowerCase())) {
                alert("Role already exists.");
                return;
              }
              setRoleDraft((prev) => normalizeSystemRoles([...prev, trimmed]));
              setNewRole("");
            }}
            disabled={loading || saving}
            className="rounded border-2 border-black bg-white px-4 py-2 font-bold text-black hover:bg-slate-50 disabled:opacity-50"
          >
            Add Role
          </button>
          <button
            type="button"
            onClick={() => {
              setRoleDraft([...DEFAULT_SYSTEM_ROLES]);
              setNewRole("");
              void handleChange({ roles: JSON.stringify(DEFAULT_SYSTEM_ROLES) });
            }}
            disabled={loading || saving}
            className="rounded border-2 border-black bg-white px-4 py-2 font-bold text-black hover:bg-slate-50 disabled:opacity-50"
          >
            Restore Defaults
          </button>
        </div>

        <div className="table-sticky-scroll rounded border border-black">
          <table className="min-w-full border-collapse border border-black">
            <thead className="sticky top-0 z-30 bg-slate-100">
              <tr className="divide-x divide-black">
                <th className="border border-black px-4 py-2 text-left text-xs font-bold uppercase text-black">Role</th>
                <th className="border border-black px-4 py-2 text-right text-xs font-bold uppercase text-black">Action</th>
              </tr>
            </thead>
            <tbody>
              {roleDraft.map((role) => (
                <tr key={role} className="divide-x divide-black">
                  <td className="border border-black px-4 py-2">{role}</td>
                  <td className="border border-black px-4 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        if (roleDraft.length <= 1) {
                          alert("At least one role must remain configured.");
                          return;
                        }
                        setRoleDraft((prev) => prev.filter((value) => value !== role));
                      }}
                      disabled={loading || saving}
                      className="rounded border border-black bg-white px-3 py-1 text-xs font-bold text-black hover:bg-slate-50 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              const cleaned = normalizeSystemRoles(roleDraft);
              if (cleaned.length === 0) {
                alert("At least one role must be configured.");
                return;
              }
              setRoleDraft(cleaned);
              void handleChange({ roles: JSON.stringify(cleaned) });
            }}
            disabled={loading || saving}
            className="bg-indigo-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all disabled:opacity-50"
          >
            {saving ? <Spinner size={18} className="text-white" /> : "Save"}
          </button>
        </div>
      </div>

      {user?.role === "Admin" && (
        <div className="max-w-3xl space-y-4 rounded border-2 border-indigo-700 bg-indigo-50 p-6">
          <div>
            <h3 className="text-sm font-black uppercase text-indigo-900">Global Table Resize Access</h3>
            <p className="mt-1 text-sm leading-6 text-black">
              Selected users (and Admins) set the shared default column widths that every user sees. All other users can still resize columns for themselves only; double-clicking a column edge takes them back to the shared widths.
            </p>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-black bg-white p-3">
            {selectableTableResizeUsers.length === 0 ? (
              <div className="text-sm text-slate-500">No active users found.</div>
            ) : selectableTableResizeUsers.map((row) => {
              const checked = allowedTableResizeUsers.includes(String(row.id));
              return (
                <label key={row.id} className="flex items-center gap-3 text-sm text-black">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={loading || saving}
                    onChange={(event) => {
                      const id = String(row.id);
                      const next = event.target.checked
                        ? Array.from(new Set([...allowedTableResizeUsers, id]))
                        : allowedTableResizeUsers.filter((value) => value !== id);
                      void handleChange({ tableColumnResizeUsers: JSON.stringify(next) });
                    }}
                    className="h-4 w-4 border-black"
                  />
                  <span className="font-semibold">{row.name || row.userId}</span>
                  <span className="text-slate-500">({row.userId})</span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">Selected users: {allowedTableResizeUsers.length}</p>
        </div>
      )}

      {user?.role === "Admin" && (
        <div className="max-w-3xl space-y-4 rounded border-2 border-indigo-700 bg-indigo-50 p-6">
          <div>
            <h3 className="text-sm font-black uppercase text-indigo-900">Order PO Update Access</h3>
            <p className="mt-1 text-sm leading-6 text-black">
              Selected users (and Admins) can change an order's <span className="font-bold">PO Type</span> (Verbal / Ref No.) from Orders Master at any stage. The PO Number is not edited; switching to Verbal gives the next Verbal number of the order's financial year.
            </p>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-black bg-white p-3">
            {selectableTableResizeUsers.length === 0 ? (
              <div className="text-sm text-slate-500">No active users found.</div>
            ) : selectableTableResizeUsers.map((row) => {
              const checked = allowedPoUpdateUsers.includes(String(row.id));
              return (
                <label key={row.id} className="flex items-center gap-3 text-sm text-black">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={loading || saving}
                    onChange={(event) => {
                      const id = String(row.id);
                      const next = event.target.checked ? Array.from(new Set([...allowedPoUpdateUsers, id])) : allowedPoUpdateUsers.filter((value) => value !== id);
                      void handleChange({ orderPoUpdateUsers: JSON.stringify(next) });
                    }}
                    className="h-4 w-4 border-black"
                  />
                  <span className="font-semibold">{row.name || row.userId}</span>
                  <span className="text-slate-500">({row.userId})</span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">Selected users: {allowedPoUpdateUsers.length}</p>
        </div>
      )}

      {user?.role === "Admin" && (
        <div className="max-w-3xl space-y-4 rounded border-2 border-amber-600 bg-amber-50 p-6">
          <div>
            <h3 className="text-sm font-black uppercase text-amber-900">Order ERP Selection Access</h3>
            <p className="mt-1 text-sm leading-6 text-black">
              Selected users (and Admins) can <span className="font-bold">Select ERP</span> for OTHER orders (typed item description) in Pending PO &amp; ERP Selection.
            </p>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-black bg-white p-3">
            {selectableTableResizeUsers.length === 0 ? (
              <div className="text-sm text-slate-500">No active users found.</div>
            ) : selectableTableResizeUsers.map((row) => {
              const checked = allowedErpSelectUsers.includes(String(row.id));
              return (
                <label key={row.id} className="flex items-center gap-3 text-sm text-black">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={loading || saving}
                    onChange={(event) => {
                      const id = String(row.id);
                      const next = event.target.checked ? Array.from(new Set([...allowedErpSelectUsers, id])) : allowedErpSelectUsers.filter((value) => value !== id);
                      void handleChange({ orderErpSelectUsers: JSON.stringify(next) });
                    }}
                    className="h-4 w-4 border-black"
                  />
                  <span className="font-semibold">{row.name || row.userId}</span>
                  <span className="text-slate-500">({row.userId})</span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">Selected users: {allowedErpSelectUsers.length}</p>
        </div>
      )}

      {/* The "Clear Core Job Data" and "Delete All Transactional Data" tools were
          removed from the live app on 18-Nov-2026 (their server routes are off too). */}

      {isSystemAdminUser && (
        <div className="bg-white p-6 rounded shadow-sm border border-black max-w-3xl space-y-4">
          <div>
            <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Edit Settings</h3>
            <p className="text-sm text-black leading-6">
              Visible to the System Admin only. Choose who may <span className="font-bold">change the supplier on a Purchase Order</span> (in the PO's Edit). A supplier can never be changed once material is received against the PO.
            </p>
          </div>
          <div className="space-y-3">
            <div className="text-xs font-black uppercase tracking-wide text-slate-600">Users allowed to edit PO supplier</div>
            <div className="rounded border border-black bg-slate-50 p-3 max-h-56 overflow-y-auto space-y-2">
              {selectableInvoiceEditUsers.length === 0 ? (
                <div className="text-sm text-slate-500">No users with email found.</div>
              ) : (
                selectableInvoiceEditUsers.map((row) => {
                  const email = String(row.email || "").trim().toLowerCase();
                  const checked = allowedPoSupplierEditUsers.includes(email);
                  return (
                    <label key={row.id} className="flex items-center gap-3 text-sm text-black">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={loading || saving}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...allowedPoSupplierEditUsers, email]))
                            : allowedPoSupplierEditUsers.filter((value) => value !== email);
                          void handleChange({ allowPoSupplierEditUsers: JSON.stringify(next) });
                        }}
                        className="h-4 w-4 border-black"
                      />
                      <span className="font-semibold">{row.name}</span>
                      <span className="text-slate-500">({email})</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500">Allowed users: {allowedPoSupplierEditUsers.length}. The System Admin can always change it.</p>
        </div>
      )}

      {isPankajUser && (
        <div className="bg-white p-6 rounded shadow-sm border border-black max-w-3xl space-y-4">
          <div>
            <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Billing Master Edit Control</h3>
            <p className="text-sm text-black leading-6">
              Temporarily allow editing of the <span className="font-bold">INVOICE</span> and <span className="font-bold">TALLY NO.</span> columns in Billing Master.
            </p>
          </div>
          <label className="flex items-center gap-3 text-sm font-semibold text-black">
            <input
              type="checkbox"
              checked={allowInvoiceTallyEdit}
              onChange={(e) => void handleChange({ allowInvoiceTallyEdit: e.target.checked ? "Yes" : "No" })}
              disabled={loading || saving}
              className="h-4 w-4 border-black"
            />
            <span>Allow Edit Invoice &amp; Tally No.</span>
          </label>
          <div className="space-y-3">
            <div className="text-xs font-black uppercase tracking-wide text-slate-600">Users Allowed To Edit</div>
            <div className="rounded border border-black bg-slate-50 p-3 max-h-56 overflow-y-auto space-y-2">
              {selectableInvoiceEditUsers.length === 0 ? (
                <div className="text-sm text-slate-500">No users with email found.</div>
              ) : (
                selectableInvoiceEditUsers.map((row) => {
                  const email = String(row.email || "").trim();
                  const checked = allowedInvoiceEditUsers.includes(email);
                  return (
                    <label key={row.id} className="flex items-center gap-3 text-sm text-black">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={loading || saving}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...allowedInvoiceEditUsers, email]))
                            : allowedInvoiceEditUsers.filter((value) => value !== email);
                          void handleChange({ allowInvoiceTallyEditUsers: JSON.stringify(next) });
                        }}
                        className="h-4 w-4 border-black"
                      />
                      <span className="font-semibold">{row.name}</span>
                      <span className="text-slate-500">({email})</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Status: {allowInvoiceTallyEdit ? "Enabled temporarily" : "Disabled"} | Allowed users: {allowedInvoiceEditUsers.length}
          </p>
        </div>
      )}

      {isPankajUser && (
        <>
          <div className="bg-white p-6 rounded shadow-sm border border-black max-w-3xl space-y-4">
            <div>
              <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Global Item Transfer</h3>
              <p className="text-sm text-black leading-6">
                Transfer linked usage from one item to another item of the same source. Selected modules are updated in backend records, including completed history.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <GlobalItemTransferSelector
                id="globalItemTransferFrom"
                label="From Item"
                value={transferFromInput}
                options={globalRenameOptions}
                selectedItem={selectedTransferFromItem}
                disabled={transferSaving}
                placeholder="Search source item"
                onInputChange={(value) => {
                  setTransferFromInput(value);
                  resetGlobalItemTransferPreview();
                }}
                onSelect={(option) => {
                  setTransferFromInput(option.label);
                  resetGlobalItemTransferPreview();
                }}
              />

              <GlobalItemTransferSelector
                id="globalItemTransferTo"
                label="To Item"
                value={transferToInput}
                options={globalRenameOptions}
                selectedItem={selectedTransferToItem}
                disabled={transferSaving}
                placeholder="Search target item"
                onInputChange={(value) => {
                  setTransferToInput(value);
                  resetGlobalItemTransferPreview();
                }}
                onSelect={(option) => {
                  setTransferToInput(option.label);
                  resetGlobalItemTransferPreview();
                }}
              />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded border border-black bg-slate-50 px-3 py-2 text-sm text-black">
                <div className="text-xs font-black uppercase tracking-wide text-slate-600">From</div>
                <div className="mt-1 font-bold">{selectedTransferFromItem ? selectedTransferFromItem.name : "Select an item"}</div>
                <div className="text-xs font-semibold text-slate-600">
                  {selectedTransferFromItem ? `${selectedTransferFromItem.erp || "-"} / ${getOrderItemSourceLabel(selectedTransferFromItem.source)}` : "-"}
                </div>
              </div>
              <div className="rounded border border-black bg-slate-50 px-3 py-2 text-sm text-black">
                <div className="text-xs font-black uppercase tracking-wide text-slate-600">To</div>
                <div className="mt-1 font-bold">{selectedTransferToItem ? selectedTransferToItem.name : "Select an item"}</div>
                <div className="text-xs font-semibold text-slate-600">
                  {selectedTransferToItem ? `${selectedTransferToItem.erp || "-"} / ${getOrderItemSourceLabel(selectedTransferToItem.source)}` : "-"}
                </div>
              </div>
            </div>

            {selectedTransferFromItem && selectedTransferToItem && !transferSameSource && (
              <div className="rounded border border-red-700 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
                Transfer is allowed only within the same source/type.
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-black uppercase tracking-wide text-black">Modules To Update</div>
              <div className="grid gap-2 md:grid-cols-3">
                {GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS.map((option) => (
                  <label key={option.key} className="flex items-center gap-2 rounded border border-black bg-white px-3 py-2 text-sm font-bold text-black">
                    <input
                      type="checkbox"
                      checked={transferModules[option.key]}
                      onChange={(event) => {
                        setTransferModules((prev) => ({ ...prev, [option.key]: event.target.checked }));
                        resetGlobalItemTransferPreview();
                      }}
                      disabled={transferSaving}
                      className="h-4 w-4 border-black"
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {transferPreview && (
              <div className="space-y-4 rounded border border-black bg-yellow-50 p-4 text-sm text-black">
                <div>
                  <div className="font-black uppercase tracking-wide">Preview Counts</div>
                  <div className="mt-2 grid gap-2 md:grid-cols-3">
                    {GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS.filter((option) => selectedTransferModules.includes(option.key)).map((option) => (
                      <div key={option.key} className="rounded border border-black bg-white px-3 py-2">
                        <div className="text-xs font-black uppercase tracking-wide text-slate-600">{option.label}</div>
                        <div className="text-lg font-black text-black">{transferPreview.counts?.[option.key] || 0}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="font-black uppercase tracking-wide">Related Records</div>
                  {GLOBAL_ITEM_TRANSFER_MODULE_OPTIONS.filter((option) => selectedTransferModules.includes(option.key)).map((option) => {
                    const rows = getTransferDetailRows(option.key);
                    const columns = GLOBAL_ITEM_TRANSFER_DETAIL_COLUMNS[option.key];
                    return (
                      <div key={`details-${option.key}`} className="rounded border border-black bg-white">
                        <div className="flex items-center justify-between gap-3 border-b border-black bg-slate-900 px-3 py-2 text-white">
                          <div className="text-xs font-black uppercase tracking-wide">{option.label}</div>
                          <div className="text-[11px] font-bold uppercase tracking-wide">{rows.length} Rows</div>
                        </div>
                        {rows.length === 0 ? (
                          <div className="px-3 py-4 text-sm font-semibold text-slate-500">No related records found.</div>
                        ) : (
                          <div className="max-h-64 overflow-auto">
                            <table className="min-w-full border-collapse text-xs">
                              <thead className="sticky top-0 bg-slate-100">
                                <tr>
                                  {columns.map((column) => (
                                    <th key={column.key} className="border border-black px-3 py-2 text-left font-black uppercase text-slate-700 whitespace-nowrap">
                                      {column.label}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row, rowIndex) => (
                                  <tr key={String(row.id || `${option.key}-${rowIndex}`)}>
                                    {columns.map((column) => (
                                      <td key={column.key} className="border border-black px-3 py-2 font-semibold text-black whitespace-nowrap">
                                        {formatTransferCell(row[column.key])}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {transferStatus && (
              <div className="rounded border border-black bg-slate-50 px-4 py-3 text-sm font-bold text-black">
                {transferStatus}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => void handleGlobalItemTransferPreview()}
                disabled={transferSaving || !transferReady}
                className="inline-flex min-w-[160px] items-center justify-center rounded border border-black bg-white px-5 py-2.5 text-sm font-bold text-black transition hover:bg-slate-50 disabled:opacity-50"
              >
                {transferSaving ? <Spinner size={16} /> : "Preview"}
              </button>
              <button
                type="button"
                onClick={() => void handleGlobalItemTransferApply()}
                disabled={transferSaving || !transferReady || !transferPreview}
                className="inline-flex min-w-[180px] items-center justify-center rounded bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {transferSaving ? <Spinner size={16} className="text-white" /> : "Apply Transfer"}
              </button>
            </div>
          </div>
        </>
      )}

      <div className="w-full bg-white p-6 rounded shadow-sm border border-black space-y-5">
          <div className="space-y-4 border-b border-dashed border-black pb-5">
            <div>
              <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Realization Setup (Date Range)</h3>
              <p className="text-sm text-black leading-6">
                Store date-range benchmark values for Realization/KG. The report uses the row where Date From &lt;= today &lt;= Date To.
              </p>
            </div>

            <div className="table-sticky-scroll border border-black rounded">
              <table className="min-w-full divide-y divide-black border-collapse">
                <thead className="sticky top-0 z-30 bg-slate-100">
                  <tr className="divide-x divide-black">
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Date From</th>
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Date To</th>
                    <th className="px-4 py-2 text-right text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Benchmark Rate</th>
                    <th className="px-4 py-2 text-right text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-black">
                  {realizationDraft.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-4 text-sm text-slate-500 text-center">
                        No realization benchmarks configured.
                      </td>
                    </tr>
                  ) : (
                    realizationDraft.map((row, idx) => (
                      <tr key={`${row.dateFrom}-${row.dateTo}-${idx}`} className="divide-x divide-black">
                        <td className="px-4 py-2 border border-black">
                          <input
                            type="date"
                            value={row.dateFrom}
                            onChange={(e) =>
                              setRealizationDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, dateFrom: e.target.value } : r)))
                            }
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <input
                            type="date"
                            value={row.dateTo}
                            onChange={(e) =>
                              setRealizationDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, dateTo: e.target.value } : r)))
                            }
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black text-right">
                          <input
                            type="number"
                            value={row.value}
                            onChange={(e) =>
                              setRealizationDraft((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, value: e.target.value === "" ? "" : Number(e.target.value) } : r
                                )
                              )
                            }
                            disabled={loading || saving}
                            className="w-32 border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none text-right"
                            step={0.01}
                            min={0}
                          />
                        </td>
                        <td className="px-4 py-2 border border-black text-right">
                          <button
                            type="button"
                            onClick={() => setRealizationDraft((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={loading || saving}
                            className="px-3 py-1 border-2 border-black rounded bg-white text-black text-xs font-bold hover:bg-slate-50"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-3 items-center justify-between">
              <button
                type="button"
                onClick={() => setRealizationDraft((prev) => [...prev, getDefaultBenchmarkRange()])}
                disabled={loading || saving}
                className="bg-white text-black border-2 border-black px-4 py-2 rounded font-bold hover:bg-slate-50 transition shadow-sm"
              >
                Add Date Range
              </button>
              <button
                type="button"
                onClick={() => {
                  const cleaned = realizationDraft
                    .map((row) => ({
                      dateFrom: String(row.dateFrom || "").trim(),
                      dateTo: String(row.dateTo || "").trim(),
                      value: Number(row.value || 0),
                    }))
                    .filter((row) => row.dateFrom.length > 0 && row.dateTo.length > 0 && Number.isFinite(row.value));
                  void handleChange({ realizationPerKgTargets: JSON.stringify(cleaned) });
                }}
                disabled={loading || saving}
                className="bg-emerald-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all"
              >
                {saving ? <Spinner size={18} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>
          <div className="space-y-4 border-b border-dashed border-black pb-5">
            <div>
              <h3 className="text-sm font-black uppercase text-slate-600 mb-2">PO Mandatory In MRR</h3>
              <p className="text-sm text-black leading-6">
                Choose which Material Receipt types must have <span className="font-bold">Our PO No.</span>. Rejection In and Service Return always remain optional.
              </p>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              {PO_MANDATORY_MRR_TYPES.map((type) => {
                const checked = poMandatoryDraft.includes(type);
                return (
                  <label key={type} className="flex items-center justify-between gap-3 rounded border-2 border-black bg-white px-4 py-3 text-sm font-bold text-black">
                    <span>{type}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const nextChecked = e.target.checked;
                        setPoMandatoryDraft((prev) => {
                          const current = new Set(prev);
                          if (nextChecked) current.add(type);
                          else current.delete(type);
                          return PO_MANDATORY_MRR_TYPES.filter((value) => current.has(value));
                        });
                      }}
                      disabled={loading || saving}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleChange({ poMandatoryMrrTypes: JSON.stringify(poMandatoryDraft) })}
                disabled={loading || saving}
                className="bg-indigo-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all disabled:opacity-50"
              >
                {saving ? <Spinner size={18} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>

          <div className="space-y-4 border-b border-dashed border-black pb-5">
            <div>
              <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Invoice Number Series</h3>
              <p className="text-sm text-black leading-6">
                Configure FY-wise invoice numbering format like <span className="font-bold">LNGRP/26-27/00289</span>.
              </p>
            </div>

            <div className="table-sticky-scroll border border-black rounded">
              <table className="min-w-full divide-y divide-black border-collapse">
                <thead className="sticky top-0 z-30 bg-slate-100">
                  <tr className="divide-x divide-black">
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Firm</th>
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">FY</th>
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Prefix</th>
                    <th className="px-4 py-2 text-right text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Starting No</th>
                    <th className="px-4 py-2 text-right text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Padding</th>
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Separator</th>
                    <th className="px-4 py-2 text-left text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Active</th>
                    <th className="px-4 py-2 text-right text-xs font-bold text-black uppercase border border-black whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-black">
                  {invoiceSeriesDraft.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-4 text-sm text-slate-500 text-center">
                        No invoice series configured.
                      </td>
                    </tr>
                  ) : (
                    invoiceSeriesDraft.map((row, idx) => (
                      <tr key={`${row.fy}-${row.prefix}-${idx}`} className="divide-x divide-black">
                        <td className="px-4 py-2 border border-black">
                          <select
                            value={row.firmId}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, firmId: e.target.value } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          >
                            <option value="">Global fallback</option>
                            {firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
                          </select>
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <span className="block w-full rounded border border-slate-300 bg-slate-100 px-2 py-1 text-sm font-semibold text-black">
                            {row.fy}
                          </span>
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <input
                            value={row.prefix}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, prefix: e.target.value.toUpperCase() } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <input
                            type="number"
                            min={1}
                            value={row.startingNumber}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, startingNumber: e.target.value === "" ? "" : Number(e.target.value) } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm text-right font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <input
                            type="number"
                            min={1}
                            value={row.paddingLength}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, paddingLength: e.target.value === "" ? "" : Number(e.target.value) } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm text-right font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <input
                            value={row.separator}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, separator: e.target.value || "/" } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          />
                        </td>
                        <td className="px-4 py-2 border border-black">
                          <select
                            value={row.active}
                            onChange={(e) => setInvoiceSeriesDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, active: e.target.value === "No" ? "No" : "Yes" } : r)))}
                            disabled={loading || saving}
                            className="w-full border border-black rounded px-2 py-1 text-sm font-semibold text-black outline-none bg-white"
                          >
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                          </select>
                        </td>
                        <td className="px-4 py-2 border border-black text-right">
                          <button
                            type="button"
                            onClick={() => setInvoiceSeriesDraft((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={loading || saving}
                            className="px-3 py-1 border-2 border-black rounded bg-white text-black text-xs font-bold hover:bg-slate-50"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setInvoiceSeriesDraft((prev) => [
                    ...prev,
                    {
                      fy: getFinancialYear(new Date().toISOString()),
                      firmId: "",
                      prefix: "",
                      startingNumber: 1,
                      paddingLength: 5,
                      separator: "/",
                      active: "Yes",
                    },
                  ])
                }
                disabled={loading || saving}
                className="bg-white text-black px-4 py-2 rounded font-bold border-2 border-black hover:bg-slate-50"
              >
                Add Invoice Series
              </button>

              <button
                type="button"
                onClick={() => {
                  const cleaned = invoiceSeriesDraft
                    .map((row) => ({
                      fy: String(row.fy || "").trim(),
                      firmId: String(row.firmId || "").trim(),
                      prefix: normalizeInvoiceSeriesPrefix(row.prefix),
                      startingNumber: Math.max(1, Number(row.startingNumber || 1)),
                      paddingLength: Math.max(1, Number(row.paddingLength || 5)),
                      separator: String(row.separator || "/") || "/",
                      active: row.active === "No" ? "No" : "Yes",
                    }))
                    .filter((row) => row.fy.length > 0 && row.prefix.length > 0);

                  const activeByFy = new Set<string>();
                  for (const row of cleaned) {
                    if (row.active !== "Yes") continue;
                    const key = `${row.firmId || "GLOBAL"}::${row.fy}`;
                    if (activeByFy.has(key)) {
                      alert(`Only one active invoice series is allowed for this firm and FY ${row.fy}.`);
                      return;
                    }
                    activeByFy.add(key);
                  }

                  void handleChange({ invoiceNumberSeries: JSON.stringify(cleaned) });
                }}
                disabled={loading || saving}
                className="bg-emerald-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all"
              >
                {saving ? <Spinner size={18} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>

          <div className="space-y-4 border-b border-dashed border-black pb-5">
          <div>
            <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Designation Setup</h3>
            <p className="text-sm text-black leading-6">
              Maintain the designation list used in the Users form.
            </p>
          </div>

          <div className="flex flex-col gap-3 md:flex-row">
            <input
              type="text"
              value={newDesignation}
              onChange={(e) => setNewDesignation(e.target.value)}
              disabled={loading || saving}
              className="flex-1 rounded border-2 border-black p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = newDesignation.trim();
                if (!trimmed) return;
                if (designationDraft.some((value) => value.toLowerCase() === trimmed.toLowerCase())) {
                  alert("Designation already exists.");
                  return;
                }
                setDesignationDraft((prev) => [...prev, trimmed]);
                setNewDesignation("");
              }}
              disabled={loading || saving}
              className="rounded border-2 border-black bg-white px-4 py-2 font-bold text-black hover:bg-slate-50"
            >
              Add Designation
            </button>
          </div>

          <div className="table-sticky-scroll rounded border border-black">
            <table className="min-w-full border-collapse border border-black">
              <thead className="sticky top-0 z-30 bg-slate-100">
                <tr className="divide-x divide-black">
                  <th className="border border-black px-4 py-2 text-left text-xs font-bold uppercase text-black">Designation</th>
                  <th className="border border-black px-4 py-2 text-right text-xs font-bold uppercase text-black">Action</th>
                </tr>
              </thead>
              <tbody>
                {designationDraft.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="border border-black px-4 py-4 text-center text-sm text-slate-500">
                      No designations configured.
                    </td>
                  </tr>
                ) : (
                  designationDraft.map((designation, index) => (
                    <tr key={`${designation}-${index}`} className="divide-x divide-black">
                      <td className="border border-black px-4 py-2">
                        <input
                          type="text"
                          value={designation}
                          onChange={(e) =>
                            setDesignationDraft((prev) =>
                              prev.map((value, valueIndex) => (valueIndex === index ? e.target.value : value))
                            )
                          }
                          disabled={loading || saving}
                          className="w-full rounded border border-black px-2 py-1 text-sm text-black"
                        />
                      </td>
                      <td className="border border-black px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setDesignationDraft((prev) => prev.filter((_, valueIndex) => valueIndex !== index))}
                          disabled={loading || saving}
                          className="rounded border border-black bg-white px-3 py-1 text-xs font-bold text-black hover:bg-slate-50"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                const cleaned = Array.from(
                  new Set(designationDraft.map((value) => value.trim()).filter(Boolean))
                ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
                setDesignationDraft(cleaned);
                void handleChange({ designations: JSON.stringify(cleaned) });
              }}
              disabled={loading || saving}
              className="bg-indigo-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all disabled:opacity-50"
            >
              {saving ? <Spinner size={18} className="text-white" /> : "Save"}
            </button>
          </div>
        </div>

        <div className="space-y-4 border-b border-dashed border-black pb-5">
          <div>
            <h3 className="text-sm font-black uppercase text-slate-600 mb-2">Mandatory Machines By Type</h3>
            <p className="text-sm text-black leading-6">
              Select which machine entries are mandatory (Production Processing) for each item TYPE. These selections can be used to
              control pending/workflow visibility.
            </p>
          </div>

          {typeNames.length === 0 ? (
            <div className="rounded border border-black bg-slate-50 p-4 text-sm font-semibold text-slate-700">
              No TYPE values found in NPD master.
            </div>
          ) : machineNames.length === 0 ? (
            <div className="rounded border border-black bg-slate-50 p-4 text-sm font-semibold text-slate-700">
              No Machines found. Add machines first in Masters â†’ Machines.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {typeNames.map((typeName) => {
                const selectedMachines = mandatoryDraft[typeName] || [];
                const selected = new Set(selectedMachines);
                const availableMachines = machineNames.filter((machineName) => !selected.has(machineName));
                return (
                  <div key={typeName} className="rounded-xl border-2 border-black bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Type</div>
                        <div className="mt-1 text-sm font-black text-black">{typeName}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setMandatoryDraft((prev) => {
                            const next = { ...prev };
                            delete next[typeName];
                            return next;
                          })
                        }
                        disabled={saving || loading}
                        className="text-xs font-black uppercase tracking-wide text-red-700 hover:text-red-900 disabled:opacity-50"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="mt-3 max-h-56 space-y-2 overflow-y-auto overflow-x-hidden rounded border border-black bg-slate-50 p-3">
                      {selectedMachines.length === 0 ? (
                        <div className="text-xs font-semibold text-slate-500">No machines selected.</div>
                      ) : selectedMachines.map((machineName, index) => (
                        <div
                          key={machineName}
                          onDragEnter={(event) => {
                            event.preventDefault();
                            if (!draggedMachine || draggedMachine.typeName !== typeName || draggedMachine.machineName === machineName) return;
                            setDragOverMachine({ typeName, machineName });
                            setMandatoryDraft((prev) => {
                              const next = [...(prev[typeName] || [])];
                              const fromIndex = next.indexOf(draggedMachine.machineName);
                              const toIndex = next.indexOf(machineName);
                              if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return prev;
                              const [movedMachine] = next.splice(fromIndex, 1);
                              next.splice(toIndex, 0, movedMachine);
                              return { ...prev, [typeName]: next };
                            });
                          }}
                          onDragOver={(event) => {
                            if (draggedMachine?.typeName === typeName) event.preventDefault();
                          }}
                          className={`flex min-w-0 items-center gap-2 rounded border bg-white p-2 text-sm transition ${
                            draggedMachine?.typeName === typeName && draggedMachine.machineName === machineName
                              ? "border-indigo-500 opacity-50"
                              : dragOverMachine?.typeName === typeName && dragOverMachine.machineName === machineName
                                ? "border-indigo-600 bg-indigo-50 ring-2 ring-indigo-300"
                                : "border-slate-300"
                          }`}
                        >
                          <button
                            type="button"
                            draggable={!saving && !loading}
                            disabled={saving || loading}
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", machineName);
                              setDraggedMachine({ typeName, machineName });
                              setDragOverMachine({ typeName, machineName });
                            }}
                            onDragEnd={() => {
                              setDraggedMachine(null);
                              setDragOverMachine(null);
                            }}
                            className="inline-flex h-7 w-7 shrink-0 cursor-grab items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-black active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
                            aria-label={`Drag to reorder ${machineName}`}
                            title="Drag to reorder"
                          >
                            <GripVertical size={18} />
                          </button>
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-black text-white">
                            {index + 1}
                          </span>
                          <span className="min-w-0 flex-1 break-words font-semibold leading-5 text-slate-800">{machineName}</span>
                          <button
                            type="button"
                            disabled={saving || loading}
                            onClick={() => setMandatoryDraft((prev) => ({
                              ...prev,
                              [typeName]: (prev[typeName] || []).filter((value) => value !== machineName),
                            }))}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-red-600 bg-white text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-30"
                            title={`Remove ${machineName}`}
                            aria-label={`Remove ${machineName}`}
                          >
                            <X size={15} strokeWidth={3} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <select
                      value=""
                      disabled={saving || loading || availableMachines.length === 0}
                      onChange={(event) => {
                        const machineName = event.target.value;
                        if (!machineName) return;
                        setMandatoryDraft((prev) => ({
                          ...prev,
                          [typeName]: [...(prev[typeName] || []), machineName],
                        }));
                      }}
                      className="mt-3 w-full rounded border border-black bg-white px-3 py-2 text-sm font-semibold text-black disabled:bg-slate-100"
                    >
                      <option value="">{availableMachines.length ? "Add machine..." : "All machines selected"}</option>
                      {availableMachines.map((machineName) => <option key={machineName} value={machineName}>{machineName}</option>)}
                    </select>

                    <div className="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                      Selected: {selected.size}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleChange({ mandatoryMachinesByType: JSON.stringify(mandatoryDraft) })}
              disabled={loading || saving}
              className="bg-indigo-600 text-white px-6 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all disabled:opacity-50"
            >
              {saving ? <Spinner size={18} className="text-white" /> : "Save"}
            </button>
          </div>
        </div>

        <div className="space-y-4 border-b border-dashed border-black pb-5">
            <div>
              <h3 className="text-sm font-black uppercase text-slate-600 mb-2">PDF Logo</h3>
            <p className="text-sm text-black leading-6">
              This shared logo is printed on every generated PDF. Firm name, address, and GST are maintained in Firm Master.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col space-y-2 md:col-span-2">
              <label className="text-xs font-black uppercase tracking-wide text-black">Organization Logo</label>
              <div className="flex flex-col gap-3 md:flex-row md:items-start">
                <label className="inline-flex cursor-pointer items-center justify-center rounded border border-black bg-white px-4 py-2 text-sm font-bold text-black hover:bg-slate-50 transition">
                  {uploadingLogo ? <Spinner size={16} /> : "Upload Logo"}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    disabled={loading || saving || uploadingLogo}
                    className="hidden"
                  />
                </label>
                {organizationDraft.organizationLogo ? (
                  <div className="space-y-2">
                    <div className="flex min-h-[96px] min-w-[220px] items-center justify-center rounded border border-black bg-transparency p-3">
                      <img
                        src={organizationLogoUrl}
                        alt="Organization logo"
                        className="max-h-20 max-w-[220px] object-contain"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setOrganizationDraft((prev) => ({ ...prev, organizationLogo: "" }))}
                      disabled={loading || saving || uploadingLogo}
                      className="text-xs font-bold uppercase tracking-wide text-red-700 hover:text-red-900 disabled:opacity-50"
                    >
                      Remove Logo
                    </button>
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-black bg-white px-4 py-3 text-sm text-slate-600">
                    No logo uploaded yet.
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end md:col-span-2">
              <button
                type="button"
                onClick={() => void handleOrganizationSave()}
                disabled={loading || saving || uploadingLogo || !hasOrganizationChanges}
                className="inline-flex items-center justify-center min-w-[170px] rounded bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50"
              >
                {saving ? <Spinner size={16} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>
        </div>

        <div className="rounded border-2 border-black bg-slate-50 p-4 md:p-5">
          <h3 className="mb-1 text-sm font-black uppercase text-black">Material Numbering</h3>
          <p className="mb-4 text-sm text-slate-700">Start values are minimums. Existing higher numbers always continue with the next number.</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {MATERIAL_NUMBERING_FIELDS.map(([key, label]) => (
              <label key={key} className="space-y-2">
                <span className="block text-xs font-black uppercase tracking-wide text-black">{label}</span>
                <input
                  type={key === "otherMaterialErpStartNumber" ? "text" : "number"}
                  inputMode="numeric"
                  min="1"
                  max={key === "otherMaterialErpStartNumber" ? 99_999_999 : MATERIAL_NUMBERING_MAX}
                  maxLength={key === "otherMaterialErpStartNumber" ? 8 : undefined}
                  step="1"
                  value={materialNumberingDraft[key]}
                  onChange={(event) => {
                    const value = key === "otherMaterialErpStartNumber"
                      ? event.target.value.replace(/\D/g, "").slice(0, 8)
                      : event.target.value;
                    setMaterialNumberingDraft((current) => ({ ...current, [key]: value }));
                    setMaterialNumberingErrors((current) => ({ ...current, [key]: undefined }));
                  }}
                  onBlur={() => void saveMaterialNumbering(key)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                  disabled={loading}
                  aria-invalid={Boolean(materialNumberingErrors[key])}
                  className="w-full rounded border-2 border-black bg-white p-2 text-black focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
                />
                {materialNumberingErrors[key] && <span className="block text-xs font-bold text-red-600">{materialNumberingErrors[key]}</span>}
              </label>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-700">Reel Material ERP uses its configured minimum. Other Material ERP uses an 8-digit series (for example, 00123456) and skips existing ERP codes.</p>
        </div>

        <div className="flex flex-col space-y-2 border-t border-dashed border-black pt-4">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wide text-black">Inter-firm Transactions</h3>
            <p className="mt-1 text-sm text-black">Configure billing rates for each From Unit → To Unit pair. Unconfigured pairs use 100%.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <select value={pairFromFirmId} onChange={(e) => setPairFromFirmId(e.target.value)} className="rounded border-2 border-black bg-white p-2 text-black">
              <option value="">From Unit</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
            </select>
            <select value={pairToFirmId} onChange={(e) => setPairToFirmId(e.target.value)} className="rounded border-2 border-black bg-white p-2 text-black">
              <option value="">To Unit</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
            </select>
            <input type="number" min="0" max="100" step="0.01" value={pairRate} onChange={(e) => setPairRate(e.target.value)} className="rounded border-2 border-black bg-white p-2 text-black" />
            <button type="button" onClick={() => void saveInterFirmPairRate()} disabled={loading || saving || user?.role !== "Admin"} className="rounded border-2 border-black bg-indigo-600 px-4 py-2 font-bold text-white disabled:opacity-50">Add / Update Rate</button>
          </div>
          <div className="overflow-x-auto rounded border-2 border-black"><table className="w-full text-sm"><thead className="bg-black text-white"><tr><th className="p-2 text-left">From Unit</th><th className="p-2 text-left">To Unit</th><th className="p-2 text-right">Billing Rate</th><th className="p-2">Action</th></tr></thead><tbody>{interFirmPairRatesDraft.map((row) => <tr key={`${row.fromFirmId}-${row.toFirmId}`} className="border-t border-black"><td className="p-2">{firms.find((firm) => firm.id === row.fromFirmId)?.firmName || row.fromFirmId}</td><td className="p-2">{firms.find((firm) => firm.id === row.toFirmId)?.firmName || row.toFirmId}</td><td className="p-2 text-right font-bold">{row.rate}%</td><td className="p-2 text-center"><button type="button" onClick={() => { setPairFromFirmId(row.fromFirmId); setPairToFirmId(row.toFirmId); setPairRate(String(row.rate)); }} className="mr-2 font-bold text-indigo-700">Edit</button><button type="button" onClick={() => void deleteInterFirmPairRate(row)} disabled={saving || user?.role !== "Admin"} className="font-bold text-red-700">Delete</button></td></tr>)}{interFirmPairRatesDraft.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-slate-500">No pair rates configured.</td></tr>}</tbody></table></div>
        </div>

        <div className="flex flex-col space-y-2">
          <label htmlFor="reelTransferWindowHours" className="text-xs font-black uppercase tracking-wide text-black">
            Reel Transfer Window (Hours)
          </label>
          <input
            id="reelTransferWindowHours"
            type="number"
            min="0.01"
            step="0.25"
            value={Number(currentSetting?.reelTransferWindowHours || 12)}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value) && value > 0) void handleChange({ reelTransferWindowHours: value });
            }}
            disabled={loading || saving}
            className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 shadow-sm bg-white"
          />
          <div className="rounded border border-black bg-slate-50 px-4 py-3 text-sm text-black leading-6">
            Reels remain eligible for job-to-job transfer for this many hours after Corrugation Liner is marked Complete.
          </div>
        </div>

        <div className="flex flex-col space-y-2">
          <label htmlFor="interFirmRatePercent" className="text-xs font-black uppercase tracking-wide text-black">
            Inter-Firm Transaction Rate (%)
          </label>
          <div className="flex gap-3">
            <input
              id="interFirmRatePercent"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={interFirmRateDraft}
              onChange={(event) => setInterFirmRateDraft(event.target.value)}
              disabled={loading || saving || user?.role !== "Admin"}
              className="flex-1 border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 shadow-sm bg-white"
            />
            <button
              type="button"
              onClick={() => void saveInterFirmRate()}
              disabled={loading || saving || user?.role !== "Admin"}
              className="rounded bg-indigo-600 px-5 py-2 font-bold text-white border-2 border-black disabled:opacity-50"
            >
              Save
            </button>
          </div>
          <div className="rounded border border-black bg-slate-50 px-4 py-3 text-sm text-black leading-6">
            Legacy default for system-generated inter-firm transactions. Use the Unit Pair Billing Rates section above for new configuration. Default: 100%.
          </div>
        </div>

        <div className="space-y-3 border-t border-dashed border-black pt-4"><h3 className="text-xs font-black uppercase tracking-wide text-black">Sampling Plan Quantity</h3><p className="text-sm leading-6 text-black">Plan Quantity is divided by the configured divisor, rounded up, and clamped between the minimum and maximum.</p><div className="grid grid-cols-1 gap-3 md:grid-cols-3"><label>Divisor<input type="number" min="1" step="any" value={samplingPlanQtyDraft.divisor} onChange={(event) => setSamplingPlanQtyDraft((current) => ({ ...current, divisor: event.target.value }))} disabled={loading || saving} className="rounded border-2 border-black p-2" /></label><label>Minimum<input type="number" min="1" step="1" value={samplingPlanQtyDraft.minimum} onChange={(event) => setSamplingPlanQtyDraft((current) => ({ ...current, minimum: event.target.value }))} disabled={loading || saving} className="rounded border-2 border-black p-2" /></label><label>Maximum<input type="number" min="1" step="1" value={samplingPlanQtyDraft.maximum} onChange={(event) => setSamplingPlanQtyDraft((current) => ({ ...current, maximum: event.target.value }))} disabled={loading || saving} className="rounded border-2 border-black p-2" /></label></div>{samplingPlanQtyError && <div className="font-bold text-red-700">{samplingPlanQtyError}</div>}<button type="button" onClick={() => void saveSamplingPlanQty()} disabled={loading || saving} className="rounded bg-indigo-600 px-5 py-2 font-bold text-white">Save</button></div>
        <div className="space-y-3 border-t border-dashed border-black pt-4"><h3 className="text-xs font-black uppercase tracking-wide text-black">Minimum Printed % of Corrugated</h3><p className="text-sm leading-6 text-black">When Printing is marked <span className="font-bold">Complete</span> on an FG job, good printed boxes (without wastage) must be at least this % of the job's total corrugated. Example: corrugated 100 and {minPrintedDraft || 0}% → at least {Math.ceil(100 * (Number(minPrintedDraft) || 0) / 100)} printed. Below it only an Admin can complete Printing, and must give a reason.</p><div className="max-w-xs"><label>Minimum printed (%)<input type="number" min="0" max="100" step="0.01" value={minPrintedDraft} onChange={(event) => setMinPrintedDraft(event.target.value)} disabled={loading || saving || user?.role !== "Admin"} className="w-full rounded border-2 border-black p-2" /></label></div>{minPrintedError && <div className="font-bold text-red-700">{minPrintedError}</div>}<button type="button" onClick={() => void saveMinPrinted()} disabled={loading || saving || user?.role !== "Admin"} className="rounded bg-indigo-600 px-5 py-2 font-bold text-white disabled:bg-slate-400">Save</button></div>
        <div className="space-y-3 border-t border-dashed border-black pt-4"><h3 className="text-xs font-black uppercase tracking-wide text-black">PDI CS Margin</h3><p className="text-sm leading-6 text-black">A PDI passes on CS when <span className="font-bold">CS Achieved</span> is at least <span className="font-bold">CS Std + this %</span> (item CS Std from the NPD master). Example: CS Std 120 and {pdiCsMarginDraft || 0}% → CS needed {Math.round(120 * (1 + (Number(pdiCsMarginDraft) || 0) / 100) * 100) / 100}. Saved PDIs keep their result until they are updated again; the PDI Report recalculates at once.</p><div className="max-w-xs"><label>Margin over CS Std (%)<input type="number" min="0" max="100" step="0.01" value={pdiCsMarginDraft} onChange={(event) => setPdiCsMarginDraft(event.target.value)} disabled={loading || saving} className="w-full rounded border-2 border-black p-2" /></label></div>{pdiCsMarginError && <div className="font-bold text-red-700">{pdiCsMarginError}</div>}<button type="button" onClick={() => void savePdiCsMargin()} disabled={loading || saving} className="rounded bg-indigo-600 px-5 py-2 font-bold text-white">Save</button></div>
        <div className="space-y-3 border-t border-dashed border-black pt-4"><h3 className="text-xs font-black uppercase tracking-wide text-black">PDI Dimension Tolerance (mm)</h3><p className="text-sm leading-6 text-black">PDI Report: Min / Max = Required ± the tolerance of the item's ply. <span className="font-bold">Achieved Length / Width / Height</span> is green inside that range, red outside, white when blank. A ply not listed here uses its ply number as the tolerance.</p>
          <div className="max-w-md space-y-2">{plyToleranceDraft.map((row, index) => <div key={index} className="flex items-end gap-2"><label className="flex-1 text-sm">Ply<input type="number" min="1" step="1" value={row.ply} onChange={(event) => setPlyToleranceDraft((current) => current.map((entry, position) => position === index ? { ...entry, ply: event.target.value } : entry))} disabled={loading || saving} className="w-full rounded border-2 border-black p-2" /></label><label className="flex-1 text-sm">Tolerance (mm)<input type="number" min="0" step="0.01" value={row.tolerance} onChange={(event) => setPlyToleranceDraft((current) => current.map((entry, position) => position === index ? { ...entry, tolerance: event.target.value } : entry))} disabled={loading || saving} className="w-full rounded border-2 border-black p-2" /></label><button type="button" onClick={() => setPlyToleranceDraft((current) => current.filter((_, position) => position !== index))} disabled={loading || saving} className="h-[42px] rounded border-2 border-red-600 px-3 text-sm font-bold text-red-600">Remove</button></div>)}
            <button type="button" onClick={() => setPlyToleranceDraft((current) => [...current, { ply: "", tolerance: "" }])} disabled={loading || saving} className="rounded border-2 border-black px-3 py-1 text-sm font-bold">+ Add ply</button></div>
          {plyToleranceError && <div className="font-bold text-red-700">{plyToleranceError}</div>}<button type="button" onClick={() => void savePlyTolerance()} disabled={loading || saving} className="rounded bg-indigo-600 px-5 py-2 font-bold text-white">Save</button></div>
        <div className="space-y-3 border-t border-dashed border-black pt-4"><h3 className="text-xs font-black uppercase tracking-wide text-black">QC BGSM Formula</h3><p className="text-sm leading-6 text-black">BGSM minimum and maximum are calculated around Required B.GSM using this tolerance percentage.</p><div className="max-w-xs"><label>Tolerance (%)<input type="number" min="0" step="any" value={qcBgsmToleranceDraft} onChange={(event) => setQcBgsmToleranceDraft(event.target.value)} disabled={loading || saving} className="w-full rounded border-2 border-black p-2" /></label></div>{qcBgsmToleranceError && <div className="font-bold text-red-700">{qcBgsmToleranceError}</div>}<button type="button" onClick={() => void saveQcBgsmTolerance()} disabled={loading || saving} className="rounded bg-indigo-600 px-5 py-2 font-bold text-white">Save</button></div>

        <div className="flex flex-col space-y-2">
          <label htmlFor="flapAsPerCalculation" className="text-xs font-black uppercase tracking-wide text-black">
            Flap
          </label>
          <select
            id="flapAsPerCalculation"
            value={selectedFlapFormula}
            onChange={(e) => void handleChange({ flapAsPerCalculation: e.target.value })}
            disabled={loading || saving}
            className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 shadow-sm bg-white"
          >
            {FLAP_FORMULA_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="rounded border border-black bg-slate-50 px-4 py-3 text-sm text-black leading-6">
            {selectedFlapOption.description}
          </div>
          <div className="text-xs font-bold text-slate-500">
            {saving ? "Saving setting..." : "These selections are used by NPD-driven forms and Production Form for new calculations."}
          </div>
        </div>

        <div className="space-y-3 border-t border-dashed border-black pt-4">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wide text-black">Production Form Column Visibility</h3>
            <p className="text-sm text-black leading-6 mt-1">
              Choose which columns should stay visible in the Production Form. Unchecked columns will be hidden from the form view only.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleChange({ productionFormVisibleColumns: JSON.stringify(PRODUCTION_FORM_COLUMN_OPTIONS) })}
              disabled={loading || saving}
              className="border border-black bg-white px-3 py-1.5 text-xs font-bold uppercase tracking-wide hover:bg-slate-100 disabled:opacity-50"
            >
              Show All
            </button>
            <button
              type="button"
              onClick={() => void handleChange({ productionFormVisibleColumns: JSON.stringify([]) })}
              disabled={loading || saving}
              className="border border-black bg-white px-3 py-1.5 text-xs font-bold uppercase tracking-wide hover:bg-slate-100 disabled:opacity-50"
            >
              Hide All
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 rounded border border-black bg-slate-50 p-3 max-h-[420px] overflow-y-auto">
            {PRODUCTION_FORM_COLUMN_OPTIONS.map((column) => {
              const checked = selectedProductionFormColumns.includes(column);
              return (
                <label key={column} className="flex items-center gap-2 rounded border border-black bg-white px-3 py-2 text-sm font-medium text-black">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const nextColumns = e.target.checked
                        ? [...selectedProductionFormColumns, column]
                        : selectedProductionFormColumns.filter((value) => value !== column);
                      void handleChange({ productionFormVisibleColumns: JSON.stringify(nextColumns) });
                    }}
                    disabled={loading || saving}
                    className="h-4 w-4 border-black"
                  />
                  <span>{column}</span>
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

