import React, { useEffect, useMemo, useState, useRef } from "react";
import { isExportGstRateMaster } from "../lib/gstExport";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle, FileText, Plus, Trash2, Upload, Download, Wand2, X } from "lucide-react";
import { resolveReelColor } from "../lib/reelColor";
import { findInvoiceSupplier } from "../lib/partyMatch";
import { useConfirm } from "../components/ConfirmDialog";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import {
  Company,
  GateEntry,
  GatePass,
  GstRateMaster,
  Item,
  Material,
  MaterialGroup,
  MaterialIn,
  Firm,
  MaterialInPackingSlip,
  MaterialLine,
  IndentLine,
  InvoiceCurrency,
  PurchaseOrder,
  PurchaseOrderLine,
  Setting,
  Service,
  Supplier,
  UnitMaster,
  ColorMaster,
} from "../types";
import { useAuth } from "../auth/AuthContext";
import { formatDate, generateTransactionNo } from "../lib/serial";
import { Spinner } from "../components/Spinner";
import { Select } from "../components/Select";
import * as XLSX from "xlsx";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { normalizeOrderCatalogItem, type OrderCatalogItem } from "../lib/orderItems";
import { applySupplyTypeTaxRates, calculateNetSupplierPayable, normalizeInvoiceCurrency, normalizeTdsAmount, recalculateMaterialLine, summarizeMaterialInLines, validateTdsAmount } from "../lib/materialInTaxes";
import { getGatePassLinesWithReturns, isJobWorkGatePass } from "../lib/gatePassState";
import { canCreateMrrForGateEntry, isGateEntryCancelled } from "../lib/gateEntryState";
import { parsePoMandatoryMrrTypes, supportsPoMandatorySetting } from "../lib/materialInPoMandatory";
import { buildMaterialInPdf, downloadMaterialInPdf } from "../lib/materialInPdf";
import { formatOurReelNo as formatReelNo, getNextReelNumber } from "../lib/materialNumbering";
import { findUnitOneFirm } from "../lib/unitOneFirm";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { requestFirmChange, firmChangeMessage } from "../lib/firmChange";
import { requestPartyChange, partyChangeMessage } from "../lib/partyChange";
import { CREATED_MATERIAL_STORAGE_KEY } from "../lib/createdMaterialSignal";
import { MATERIAL_IN_SUB_TYPES, mrrTypeLabel, getMaterialInSubTypeLedger, isValidMaterialInSubType, normalizeMaterialInSubType } from "../lib/materialInSubTypes";

type PackingSlipDraft = {
  id: string;
  materialLineId: string;
  materialId: string;
  supplierReelNo: string;
  ourReelNo: string;
  weightKg: string;
  supplierPoNo: string;
  ourPoId: string;
  ourPoNo: string;
};

type AiMrrItemType = "Reel" | "Other";

type AiMrrLine = {
  itemName?: string;
  erpCode?: string | number;
  itemType?: AiMrrItemType | string;
  materialGroupName?: string;
  uom?: string;
  qty?: number;
  invoiceRate?: number;
  gstRate?: number;
  poNo?: string;
  size?: number | null;
  gsm?: number | null;
  bf?: number | null;
  color?: string;
  /** Colour as printed on the invoice (Gemini also returns the LG / NS code in color). */
  colorAsPrinted?: string;
  reels?: Array<{ supplierReelNo?: string; weightKg?: number; supplierPoNo?: string }>;
  confidence?: number;
};

type AiMrrDraft = {
  supplierName?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  mrrDate?: string;
  mrrType?: MaterialIn["mrrType"] | string;
  mrrSubType?: string;
  invoiceCurrency?: InvoiceCurrency | string;
  exchangeRate?: number | null;
  insurance?: number | null;
  otherCharges?: number | null;
  taxableValue?: number | null;
  cgstAmount?: number | null;
  sgstAmount?: number | null;
  igstAmount?: number | null;
  roundOff?: number | null;
  grandTotal?: number | null;
  lines?: AiMrrLine[];
};

type AiUploadFile = {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
};

type AiLineMatch = {
  line: AiMrrLine;
  index: number;
  material?: Material;
  po?: { poId?: string; poNo?: string; poLineId?: string; poRate?: number } | null;
  status: "matched" | "missing" | "warning";
  reason: string;
};

type QuickMaterialForm = {
  lineIndex: number;
  type: AiMrrItemType;
  erpCode: string;
  name: string;
  uom: string;
  materialGroupId: string;
  color: string;
  size: string;
  gsm: string;
  bf: string;
  openingQty: string;
  openingRate: string;
  openingValue: string;
  remarks: string;
  active: "Yes" | "No";
};

type QuickMaterialValidationErrors = Partial<Record<"name" | "materialGroupId" | "uom" | "color" | "size" | "gsm" | "bf", string>>;

type MaterialCreationResult = {
  form: QuickMaterialForm;
  material: Material;
  isNew: boolean;
};
type AiPoItemUpdateCandidate = {
  match: AiLineMatch;
  material: Material;
  rows: Array<{
    order: PurchaseOrder;
    line: PurchaseOrderLine;
    currentMaterial?: Material;
    pendingQty: number;
    receivedQty: number;
  }>;
};
type ReelUploadRow = {
  materialId: string;
  materialName: string;
  supplierReelNo: string;
  weightKg: number;
  supplierPoNo: string;
  ourPoId: string;
  ourPoNo: string;
  invoiceRate?: number;
};


function roundCurrencyValue(value: number) {
  return Number(Number(value || 0).toFixed(4));
}

export function MaterialInForm({ directService = false }: { directService?: boolean } = {}) {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // All firms: an MRR opened for editing must be found whatever firm is selected at the top.
  const [materialIn, setMaterialIn] = useData<MaterialIn>("material-in", [], { firmScope: "all", storageKey: "material-in-all-firms-form" });
  const [packingSlips, setPackingSlips] = useData<MaterialInPackingSlip>("material-in-packing-slips", []);
  // All firms: Pending Material Receipt lists every firm's gate entries, so the one opened here may not be the active firm's.
  const [gateEntries, setGateEntries] = useData<GateEntry>("gate-entries", [], { firmScope: "all" });
  const [gatePasses] = useData<GatePass>("gate_passes", []);
  const [materials, setMaterials, , materialsMeta] = useData<Material>("materials", []);
  // FG / PHP / Plate lines take GST % from their own master (NPD, PHP or Plate Item Master).
  const resolveCatalogGstRate = (item: any) => {
    const rate = Number(item?.gstRate ?? item?.raw?.gstRate ?? item?.raw?.gst);
    return Number.isFinite(rate) && rate >= 0 ? rate : 0;
  };
  const resolveMaterialGstRate = (materialId: string) => {
    const rate = Number(materials.find((material) => material.id === materialId)?.gstRate);
    return Number.isFinite(rate) && rate >= 0 ? rate : 0;
  };
  const [services, setServices, , servicesApi] = useData<Service>("services", []);
  const [newServiceOpen, setNewServiceOpen] = useState(false);
  const [newServiceName, setNewServiceName] = useState("");
  const [savingNewService, setSavingNewService] = useState(false);
  const [materialGroups] = useData<MaterialGroup>("material-groups", []);
  const [units] = useData<UnitMaster>("units", []);
  const [colors] = useData<ColorMaster>("color_masters", []);
  const npdItems = useNpdItemsWithoutStock();
  // FG Purchase can also buy PHP / Plate items (each line keeps its itemSource, like the Order Form).
  const [phpItemRows] = useData<any>("php_item_master", [], { firmScope: "all" });
  const [plateItemRows] = useData<any>("plate_item_master", [], { firmScope: "all" });
  const phpPlateItems = useMemo(() => ({
    PHP: phpItemRows.map((row) => normalizeOrderCatalogItem(row, "PHP")).filter(Boolean) as OrderCatalogItem[],
    PLATE: plateItemRows.map((row) => normalizeOrderCatalogItem(row, "PLATE")).filter(Boolean) as OrderCatalogItem[],
  }), [phpItemRows, plateItemRows]);
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [companies] = useData<Company>("companies", []);
  const [gstRateMasters] = useData<GstRateMaster>("gst_rate_masters", []);
  // Owner, 26-Dec-2026: load POs of every firm (the MRR's firm can differ from the top-bar firm) and
  // match them to the MRR's own firm below.
  const [purchaseOrdersAll] = useData<PurchaseOrder>("purchase-orders", [], { firmScope: "all" });
  const [purchaseOrderLines, setPurchaseOrderLines] = useData<PurchaseOrderLine>("purchase-order-lines", [], { firmScope: "all" });
  const [indentLines, setIndentLines] = useData<IndentLine>("indent-lines", []);
  const [settings] = useData<Setting>("settings", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const unitOneFirm = useMemo(() => findUnitOneFirm(firms), [firms]);
  const { activeFirm, setActiveFirm, user, hasAccess } = useAuth();
  const ourReelNoStartNumber = settings[0]?.ourReelNoStartNumber || 1;

  const [date, setDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [narration, setNarration] = useState("");
  const [invDate, setInvDate] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [firmId, setFirmId] = useState("");
  const purchaseOrders = useMemo(() => purchaseOrdersAll.filter((order) => !firmId || !(order as any).firmId || String((order as any).firmId) === firmId), [purchaseOrdersAll, firmId]);
  const [invoiceCurrency, setInvoiceCurrency] = useState<InvoiceCurrency>("INR");
  const [exchangeRate, setExchangeRate] = useState<number | "">("");
  const [mrrType, setMrrType] = useState<MaterialIn["mrrType"]>("Others");
  const [mrrSubType, setMrrSubType] = useState("");
  const [insurance, setInsurance] = useState<number | "">("");
  const [otherCharges, setOtherCharges] = useState<number | "">("");
  const [expenseCGST, setExpenseCGST] = useState<number | "">("");
  const [expenseSGST, setExpenseSGST] = useState<number | "">("");
  const [expenseIGST, setExpenseIGST] = useState<number | "">("");
  const [roundOff, setRoundOff] = useState<number | "">("");
  // Owner, 17-Dec-2026: required Wastage Weight (blank until typed; 0 allowed). Above 0 →
  // wastage Debit Note = wastage × highest invoice rate of this MRR's lines.
  const [wastageKg, setWastageKg] = useState<string>("");
  const [tdsAmount, setTdsAmount] = useState<number | "">("");

  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [currentItemId, setCurrentItemId] = useState("");
  const [currentItemSource, setCurrentItemSource] = useState<"FG" | "PHP" | "PLATE">("FG");
  const [currentSourceGatePassLineId, setCurrentSourceGatePassLineId] = useState("");
  const [currentQty, setCurrentQty] = useState<number | "">("");
  const [currentReceiptQty, setCurrentReceiptQty] = useState<number | "">("");
  const [currentInvoiceRate, setCurrentInvoiceRate] = useState<number | "">("");
  const [currentPoLineId, setCurrentPoLineId] = useState("");
  const [packingSlipDrafts, setPackingSlipDrafts] = useState<Record<string, PackingSlipDraft[]>>({});
  const hasAutoFilledServiceReturnRef = useRef(false);
  // Preview before save: Save opens the preview; "Confirm & Save" submits the form.
  const formRef = useRef<HTMLFormElement | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  // MRR preview: the same PDF as the saved MRR, and a "Checked & Found Correct" tick before Save.
  const [previewPdfUrl, setPreviewPdfUrl] = useState("");
  const [previewPdfError, setPreviewPdfError] = useState("");
  const [previewChecked, setPreviewChecked] = useState(false);
  const previewConfirmedRef = useRef(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [aiFiles, setAiFiles] = useState<AiUploadFile[]>([]);
  const [aiDraft, setAiDraft] = useState<AiMrrDraft | null>(null);
  const [isAiFetching, setIsAiFetching] = useState(false);
  const [aiError, setAiError] = useState("");
  const [quickMaterialDrafts, setQuickMaterialDrafts] = useState<Record<number, QuickMaterialForm>>({});
  const [aiRowErrors, setAiRowErrors] = useState<Record<number, QuickMaterialValidationErrors>>({});
  const [savingQuickMaterialIndex, setSavingQuickMaterialIndex] = useState<number | null>(null);
  const [updatingPoLineId, setUpdatingPoLineId] = useState<string | null>(null);
  const [aiPoUpdateMessage, setAiPoUpdateMessage] = useState("");
  const [selectedAiPoLineIds, setSelectedAiPoLineIds] = useState<Record<number, string>>({});


  const gateEntryId = searchParams.get("gateEntryId") || "";
  const editId = searchParams.get("edit") || "";
  // Direct Service has its own form (route /material-in/direct-service); the old
  // ?directService=1 link still opens it too.
  const directServiceRequested = directService || searchParams.get("directService") === "1";
  const linkedGateEntry = useMemo(
    () => gateEntries.find((entry) => entry.id === gateEntryId),
    [gateEntries, gateEntryId]
  );
  const linkedSourceGatePass = useMemo(
    () => gatePasses.find((entry) => entry.id === linkedGateEntry?.sourceGatePassId),
    [gatePasses, linkedGateEntry?.sourceGatePassId]
  );
  const editingEntry = useMemo(
    () => materialIn.find((entry) => entry.id === editId) || null,
    [editId, materialIn]
  );
  const selectedFirm = firms.find((firm) => firm.id === firmId);
  // Owner's rule (2-Dec-2026): an MRR saved in the wrong firm is moved from here, with its gate entry
  // (new numbers in the new firm's series). Pending PH: whoever edits MRRs; later, until Tally
  // posting: Admin / MRR approvers (Accounts, MD). Reel MRRs always stay in Unit-I.
  const mrrPostedToTally = Boolean(editingEntry?.tallyTimestamp) || editingEntry?.status === "Completed";
  const canMoveFirm = Boolean(editingEntry) && editingEntry?.mrrType !== "Reel" && !mrrPostedToTally
    && (editingEntry?.status === "Pending PH" || user?.role === "Admin" || hasAccess("/material-receipt/approvals"));
  const firmLocked = Boolean(linkedGateEntry) && !canMoveFirm;
  const [firmChanging, setFirmChanging] = useState(false);
  const moveToFirm = async (newFirmId: string) => {
    if (!editingEntry || !newFirmId || newFirmId === editingEntry.firmId) return;
    const target = firms.find((firm) => firm.id === newFirmId);
    const gateText = linkedGateEntry?.gateEntryNo ? ` and gate entry ${linkedGateEntry.gateEntryNo}` : "";
    if (!window.confirm(`Move MRR ${editingEntry.transactionNo || ""}${gateText} to ${target ? getFirmDisplayName(target) : "the selected firm"}?\nThey get new numbers in that firm's series; the old numbers are kept as a note.`)) return;
    setFirmChanging(true);
    try {
      const result = await requestFirmChange({ materialInId: editingEntry.id }, newFirmId);
      if (target) setActiveFirm(target);
      alert(firmChangeMessage(result));
      window.location.reload();
    } catch (error: any) {
      alert(error?.message || "Firm change failed.");
    } finally {
      setFirmChanging(false);
    }
  };

  // Owner's rule (2-Dec-2026): a wrong party on an MRR made from a gate entry is changed here, and
  // the gate entry (and Reel packing slips) change with it. Same stages as the firm change; a line
  // linked to a PO blocks it until the PO link is removed (checked on the server).
  const canChangeParty = Boolean(editingEntry && linkedGateEntry) && !mrrPostedToTally
    && editingEntry?.autoGenerated !== "Yes"
    && !["Service Return", "Job Work Return"].includes(String(editingEntry?.mrrType || ""))
    && !linkedGateEntry?.sourceGatePassId
    && (editingEntry?.status === "Pending PH" || user?.role === "Admin" || hasAccess("/material-receipt/approvals"));
  const [partyChanging, setPartyChanging] = useState(false);
  // Owner, 14-Dec-2026: on a new MRR from a gate entry the party can be changed too; the gate
  // entry's party changes with it (same server rules as above).
  const canChangeNewParty = Boolean(!editingEntry && linkedGateEntry)
    && !linkedGateEntry?.sourceGatePassId
    && (linkedGateEntry as any)?.autoGenerated !== "Yes";
  const changeNewParty = async (newPartyId: string) => {
    if (!linkedGateEntry || !newPartyId || newPartyId === supplierId) return;
    const newName = suppliers.find((entry) => entry.id === newPartyId)?.name || companies.find((entry) => entry.id === newPartyId)?.name || "the selected party";
    if (!window.confirm(`Change the party of gate entry ${linkedGateEntry.gateEntryNo || ""} to ${newName}?\nThe MRR will be made for ${newName}; a note of the old party is kept.`)) return;
    setPartyChanging(true);
    try {
      await requestPartyChange({ gateEntryId: linkedGateEntry.id }, newPartyId);
      setSupplierId(newPartyId);
    } catch (error: any) {
      alert(error?.message || "Party change failed.");
    } finally {
      setPartyChanging(false);
    }
  };
  const changeParty = async (newPartyId: string) => {
    if (!editingEntry || !newPartyId || newPartyId === editingEntry.supplierId) return;
    const newName = suppliers.find((entry) => entry.id === newPartyId)?.name || companies.find((entry) => entry.id === newPartyId)?.name || "the selected party";
    const gateText = linkedGateEntry?.gateEntryNo ? ` and gate entry ${linkedGateEntry.gateEntryNo}` : "";
    if (!window.confirm(`Change the party of MRR ${editingEntry.transactionNo || ""}${gateText} to ${newName}?\nNumbers and firm stay the same; a note of the old party is kept.`)) return;
    setPartyChanging(true);
    try {
      const result = await requestPartyChange({ materialInId: editingEntry.id }, newPartyId);
      alert(partyChangeMessage(result));
      window.location.reload();
    } catch (error: any) {
      alert(error?.message || "Party change failed.");
    } finally {
      setPartyChanging(false);
    }
  };

  const linkedSupplierName = useMemo(() => {
    const s = suppliers.find((supplier) => supplier.id === supplierId);
    if (s) return s.name;
    const c = companies.find((company) => company.id === supplierId);
    if (c) return c.name;
    return "";
  }, [suppliers, companies, supplierId]);

  const supplierGstSupplyType = useMemo(() => {
    const supplier = suppliers.find((entry) => entry.id === supplierId);
    if (supplier?.gstSupplyType) return supplier.gstSupplyType;
    const company = companies.find((entry) => entry.id === supplierId);
    return company?.gstSupplyType || "INTRA_STATE";
  }, [companies, supplierId, suppliers]);

  const isInterState = supplierGstSupplyType === "INTER_STATE";
  const totalExpenseBase = Number(insurance || 0) + Number(otherCharges || 0);
  const hasExpenseBase = totalExpenseBase > 0;

  const isReturnableReceiptFlow = Boolean(
    (linkedGateEntry?.purpose === "Returnable Receipt" && linkedGateEntry?.sourceGatePassId) ||
    editingEntry?.mrrType === "Service Return" ||
    editingEntry?.mrrType === "Job Work Return"
  );
  // Goods back from a Job Work pass: MRR type "Job Work Return" (returned qty + the job worker's bill).
  const isJobWorkReturn = isJobWorkGatePass(linkedSourceGatePass) || editingEntry?.mrrType === "Job Work Return" || mrrType === "Job Work Return";
  const isFgType = mrrType === "Rejection In" || mrrType === "FG Purchase";
  const isServiceReturn = isReturnableReceiptFlow || mrrType === "Service Return" || mrrType === "Job Work Return";
  // Direct Service: on its own, or from a gate entry as an Expense MRR (no stock).
  const isDirectService = (!linkedGateEntry || (directServiceRequested && linkedGateEntry.purpose !== "Returnable Receipt")) && (directServiceRequested || mrrType === "Direct Service" || editingEntry?.mrrType === "Direct Service");
  const poMandatoryMrrTypes = useMemo(() => new Set(parsePoMandatoryMrrTypes(settings[0])), [settings]);
  const supportsPoSettingForCurrentMrrType = supportsPoMandatorySetting(mrrType);
  const isPoMandatoryForCurrentMrrType = supportsPoSettingForCurrentMrrType && poMandatoryMrrTypes.has(mrrType);
  const showPoLineSelection = !isServiceReturn && !isDirectService && (mrrType === "Others" || mrrType === "FG Purchase");
  const normalizedInvoiceCurrency = normalizeInvoiceCurrency(invoiceCurrency);
  const isUsdInvoice = normalizedInvoiceCurrency === "USD";
  const numericExchangeRate = isUsdInvoice ? Number(exchangeRate || 0) : 0;
  const convertInrToUsd = (amount: number) => {
    if (!numericExchangeRate || numericExchangeRate <= 0) return 0;
    return roundCurrencyValue(Number(amount || 0) / numericExchangeRate);
  };
  const recalculateForCurrentCurrency = (line: MaterialLine) =>
    recalculateMaterialLine(
      {
        ...line,
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
      },
      {
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
      }
    );
  const parseNumberInput = (value: string) => (value === "" ? "" : parseFloat(value));
  const handleExpenseCgstChange = (value: string) => {
    const nextValue = parseNumberInput(value);
    setExpenseCGST(nextValue);
    if (!isInterState) {
      setExpenseSGST(nextValue);
    }
  };
  const handleExpenseSgstChange = (value: string) => {
    const nextValue = parseNumberInput(value);
    setExpenseSGST(nextValue);
    if (!isInterState) {
      setExpenseCGST(nextValue);
    }
  };
  const handleExpenseIgstChange = (value: string) => {
    setExpenseIGST(parseNumberInput(value));
  };

  const materialOptions = useMemo(
    () => {
      if (isFgType && mrrType === "FG Purchase" && currentItemSource !== "FG") {
        return phpPlateItems[currentItemSource]
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item) => ({
            value: item.id,
            label: `${item.name}${item.erp ? ` (${item.erp})` : ""}`,
            searchText: `${item.name} ${item.erp}`,
          }));
      }
      if (isFgType) {
        return npdItems
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item) => ({
            value: item.id,
            label: `${item.name}${item.erp ? ` (${item.erp})` : ""}`,
          }));
      }
      return materials
        .filter((material) => material.active !== "No")
        .filter((material) => (mrrType === "Reel" ? material.type === "Reel" : material.type !== "Reel"))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((material) => ({
          value: material.id,
          label: `${material.name}${material.erpCode ? ` (${material.erpCode})` : ""}`,
        }));
    },
    [materials, npdItems, mrrType, isFgType, currentItemSource, phpPlateItems]
  );

  const serviceOptions = useMemo(
    () =>
      services
        .filter((service) => service.active !== "No")
        // 25-Dec-2026: standalone Direct Service uses Service Master; gate-entry Expense MRR uses Expenses.
        .filter((service) => !isDirectService || (String((service as any).kind || "") === "Service") === !linkedGateEntry)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((service) => ({ value: service.id, label: service.name })),
    [services, isDirectService, linkedGateEntry]
  );

  const activeItemOptions = isServiceReturn || isDirectService ? serviceOptions : materialOptions;
  const activeItemLabel = isDirectService ? (linkedGateEntry ? "Expense" : "Service") : isServiceReturn ? "Service" : isFgType ? "FG Item" : "Material";
  const activeItemPlaceholder = isDirectService ? (linkedGateEntry ? "Select Expense..." : "Select Service...") : isServiceReturn ? "Select Service..." : isFgType ? "Select Item..." : "Select Material...";
  const saveNewService = async () => {
    const name = newServiceName.trim().replace(/\s+/g, " ");
    if (!name) return;
    const newKind = isDirectService && !linkedGateEntry ? "Service" : "Expense";
    const existing = services.find((service) => service.name.trim().toLowerCase() === name.toLowerCase() && (String((service as any).kind || "") === "Service" ? "Service" : "Expense") === newKind);
    if (existing) {
      if (existing.active === "No") { alert(`"${existing.name}" already exists but is inactive. Activate it in Masters → Expenses.`); return; }
      setCurrentItemId(existing.id);
      setNewServiceOpen(false);
      setNewServiceName("");
      return;
    }
    setSavingNewService(true);
    try {
      const service: Service = { id: crypto.randomUUID(), name, kind: newKind, active: "Yes", updatedBy: String(user?.name || user?.userId || "System User"), updateTimestamp: new Date().toISOString() };
      // Owner, 26-Dec-2026: save only the new row (saving the whole list counted as editing the master).
      await servicesApi.addItem(service);
      setCurrentItemId(service.id);
      setNewServiceOpen(false);
      setNewServiceName("");
    } catch (error) {
      console.error("Failed to save service:", error);
      alert(`Could not save: ${(error as Error)?.message || "unknown error"}`);
    } finally {
      setSavingNewService(false);
    }
  };
  const refreshMaterials = materialsMeta.refresh;
  const canAddNewMaterial = !isServiceReturn && !isDirectService && !isFgType;
  const openNewMaterial = () => {
    const type = mrrType === "Reel" ? "Reel" : "Other";
    window.open(`${window.location.origin}${window.location.pathname}#/masters/materials?new=1&type=${type}&closeAfter=1`, "_blank");
  };
  // A material saved in that tab: reload the list here and pick it on the line.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CREATED_MATERIAL_STORAGE_KEY || !event.newValue) return;
      let id = "";
      try { id = String(JSON.parse(event.newValue).id || ""); } catch { return; }
      if (!id) return;
      void Promise.resolve(refreshMaterials({ force: true })).then(() => {
        setCurrentItemId(id);
        setCurrentPoLineId("");
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshMaterials]);
  const activeItemSelectKey = isServiceReturn || isDirectService ? "service" : isFgType ? "fg" : mrrType === "Reel" ? "reel" : "material";

  const supplierOptions = useMemo(
    () => {
      const combined = [
        ...suppliers.filter(s => s.active !== "No").map(s => ({ value: s.id, label: s.name })),
        ...companies.map(c => ({ value: c.id, label: c.name }))
      ];
      return combined.sort((a, b) => a.label.localeCompare(b.label));
    },
    [suppliers, companies]
  );

  const mrrTypeOptions = [
    { value: "Reel", label: "Reel" },
    { value: "Others", label: "Others" },
    { value: "Rejection In", label: "Rejection In" },
    { value: "FG Purchase", label: "FG Purchase" },
    { value: "Service Return", label: "Service Return" },
  ];

  useEffect(() => {
    setFirmId(editingEntry?.firmId || linkedGateEntry?.firmId || (isDirectService ? activeFirm?.id || "" : ""));
  }, [activeFirm?.id, editingEntry?.firmId, isDirectService, linkedGateEntry?.firmId]);

  useEffect(() => {
    if (mrrType === "Reel" && unitOneFirm?.id) setFirmId(unitOneFirm.id);
  }, [mrrType, unitOneFirm?.id]);

  // Expense (Direct Service) MRRs are made only from a gate entry now (Pending Material Receipt → Expense MRR).
  // Owner, 25-Dec-2026: Direct Service opens on its own again (menu Material Receipt › Direct Service).

  useEffect(() => {
    if (!editingEntry && directServiceRequested && (!linkedGateEntry || linkedGateEntry.purpose !== "Returnable Receipt")) {
      setMrrType("Direct Service");
      setLines([]);
      setPackingSlipDrafts({});
      resetLineDrafts();
    }
  }, [directServiceRequested, editingEntry, linkedGateEntry]);

  useEffect(() => {
    if (editingEntry) return;
    if (!gateEntryId) return;
    if (!linkedGateEntry) return;
    if (canCreateMrrForGateEntry(linkedGateEntry)) return;
    alert(isGateEntryCancelled(linkedGateEntry)
      ? "Gate Entry is cancelled. MRR cannot be created for this Gate Entry."
      : "MRR has already been created for this Gate Entry.");
    navigate("/material-receipt/pending-mrr", { replace: true });
  }, [editingEntry, gateEntryId, linkedGateEntry, navigate]);

  useEffect(() => {
    if (editingEntry) return;
    if (!linkedGateEntry) return;
    setDate(linkedGateEntry.date || new Date().toISOString().split("T")[0]);
    setInvoiceNo(linkedGateEntry.invoiceNo || "");
    setInvDate(linkedGateEntry.date || "");
    setSupplierId(linkedGateEntry.supplierId || "");
    if (linkedGateEntry.purpose === "Returnable Receipt" && linkedGateEntry.sourceGatePassId) {
      setMrrType(isJobWorkGatePass(linkedSourceGatePass) ? "Job Work Return" : "Service Return");
    }
  }, [editingEntry, linkedGateEntry, linkedSourceGatePass]);

  useEffect(() => {
    hasAutoFilledServiceReturnRef.current = false;
  }, [gateEntryId, editId]);

  useEffect(() => {
    if (!editingEntry) return;

    setDate(editingEntry.date || new Date().toISOString().split("T")[0]);
    setInvoiceNo(editingEntry.invoiceNo || "");
    setNarration(String(editingEntry.narration || ""));
    setInvDate(editingEntry.invDate || "");
    const loadedCurrency = normalizeInvoiceCurrency(editingEntry.invoiceCurrency);
    const loadedExchangeRate = loadedCurrency === "USD" ? (editingEntry.exchangeRate ?? "") : "";
    setSupplierId(editingEntry.supplierId || "");
    setInvoiceCurrency(loadedCurrency);
    setExchangeRate(loadedExchangeRate as number | "");
    setMrrType(editingEntry.mrrType || "Others");
    setMrrSubType(normalizeMaterialInSubType(editingEntry.mrrSubType));
    setInsurance(editingEntry.insurance ?? "");
    setOtherCharges(editingEntry.otherCharges ?? "");
    setExpenseCGST(editingEntry.expenseCGST ?? "");
    setExpenseSGST(editingEntry.expenseSGST ?? "");
    setExpenseIGST(editingEntry.expenseIGST ?? "");
    setRoundOff(editingEntry.roundOff ?? "");
    setWastageKg((editingEntry as any).wastageKg === null || (editingEntry as any).wastageKg === undefined || (editingEntry as any).wastageKg === "" ? "" : String(Number((editingEntry as any).wastageKg)));
    setTdsAmount(editingEntry.tdsAmount ?? "");
    setLines((editingEntry.lines || []).map((line) => recalculateMaterialLine({ ...line }, { invoiceCurrency: loadedCurrency, exchangeRate: loadedCurrency === "USD" ? Number(editingEntry.exchangeRate || line.exchangeRate || 0) : undefined })));

    const existingPackingSlips = packingSlips.filter((row) => row.materialInId === editingEntry.id);
    const nextDrafts = existingPackingSlips.reduce<Record<string, PackingSlipDraft[]>>((acc, row) => {
      const current = acc[row.materialLineId] || [];
      current.push({
        id: row.id,
        materialLineId: row.materialLineId,
        materialId: row.materialId,
        supplierReelNo: row.supplierReelNo || "",
        ourReelNo: row.ourReelNo,
        weightKg: String(row.weightKg || ""),
        supplierPoNo: row.supplierPoNo || "",
        ourPoId: row.ourPoId || "",
        ourPoNo: row.ourPoNo || "",
      });
      acc[row.materialLineId] = current;
      return acc;
    }, {});
    setPackingSlipDrafts(nextDrafts);
    resetLineDrafts();
  }, [editingEntry, packingSlips]);

  useEffect(() => {
    if (!lines.length) return;
    setLines((prev) =>
      prev.map((line) => applySupplyTypeTaxRates(line, isInterState ? "INTER_STATE" : "INTRA_STATE", { forceFromGstRate: true }))
    );
  }, [isInterState]);

  useEffect(() => {
    if (!isDirectService || !lines.length) return;
    setLines((prev) =>
      prev.map((line) => applySupplyTypeTaxRates(line, isInterState ? "INTER_STATE" : "INTRA_STATE", { forceFromGstRate: true }))
    );
  }, [isDirectService, isInterState, lines.length]);

  useEffect(() => {
    if (!hasExpenseBase) {
      if (expenseCGST !== "") setExpenseCGST("");
      if (expenseSGST !== "") setExpenseSGST("");
      if (expenseIGST !== "") setExpenseIGST("");
      return;
    }

    if (isInterState) {
      if (expenseCGST !== "") setExpenseCGST("");
      if (expenseSGST !== "") setExpenseSGST("");
      return;
    }

    if (expenseIGST !== "") {
      setExpenseIGST("");
      return;
    }

    if (expenseCGST === "" && expenseSGST !== "") {
      setExpenseCGST(expenseSGST);
      return;
    }
    if (expenseSGST === "" && expenseCGST !== "") {
      setExpenseSGST(expenseCGST);
      return;
    }
    if (expenseCGST !== "" && expenseSGST !== "" && expenseCGST !== expenseSGST) {
      setExpenseSGST(expenseCGST);
    }
  }, [expenseCGST, expenseIGST, expenseSGST, hasExpenseBase, isInterState]);

  useEffect(() => {
    if (!lines.length) return;
    setLines((prev) => prev.map((line) => recalculateForCurrentCurrency(line)));
  }, [normalizedInvoiceCurrency, numericExchangeRate]);

  const pendingGatePassLines = useMemo(() => {
    if (!linkedSourceGatePass) return [];
    return getGatePassLinesWithReturns(linkedSourceGatePass, materialIn, editingEntry?.id).filter((line) => Number(line.pendingQty || 0) > 0);
  }, [editingEntry?.id, linkedSourceGatePass, materialIn]);

  const resolveServiceForGatePassLine = (sourceLine?: { itemId?: string; itemName?: string; itemDescription?: string }) => {
    if (!sourceLine) return undefined;

    const normalizedCandidates = [sourceLine.itemName, sourceLine.itemDescription]
      .map((value) => String(value || "").trim().toLowerCase())
      .filter(Boolean);

    return services.find((service) => service.id === sourceLine.itemId)
      || services.find((service) => normalizedCandidates.includes(service.name.trim().toLowerCase()))
      || services.find((service) => normalizedCandidates.some((candidate) => service.name.trim().toLowerCase().includes(candidate) || candidate.includes(service.name.trim().toLowerCase())));
  };

  useEffect(() => {
    if (!isServiceReturn) return;
    const sourceLine = pendingGatePassLines.find((line) => line.id === currentSourceGatePassLineId);
    if (!sourceLine) return;

    const matchedService = resolveServiceForGatePassLine(sourceLine);

    setCurrentItemId(isJobWorkReturn ? "" : matchedService?.id || "");
    setCurrentQty(Number(sourceLine.pendingQty || 0));
    setCurrentInvoiceRate(isJobWorkReturn ? "" : Number(sourceLine.rate || 0));
  }, [currentSourceGatePassLineId, isServiceReturn, isJobWorkReturn, pendingGatePassLines, services]);

  useEffect(() => {
    if (editingEntry) return;
    if (hasAutoFilledServiceReturnRef.current) return;
    if (!linkedGateEntry || linkedGateEntry.purpose !== "Returnable Receipt" || !linkedGateEntry.sourceGatePassId) return;
    if (!pendingGatePassLines.length) return;

    const jobWork = isJobWorkGatePass(linkedSourceGatePass);
    const autoLines = pendingGatePassLines.map((sourceLine) => {
      // Job Work: the service (job work charge) and its rate come from the job worker's bill.
      const matchedService = jobWork ? undefined : resolveServiceForGatePassLine(sourceLine);
      const qty = Number(sourceLine.pendingQty || 0);
      const invoiceRate = jobWork ? 0 : Number(sourceLine.rate || 0);
      const fallbackId = jobWork ? "" : sourceLine.itemId || sourceLine.id;
      const fallbackName = jobWork ? "" : sourceLine.itemName || sourceLine.itemDescription;

      return applySupplyTypeTaxRates({
        id: crypto.randomUUID(),
        itemId: matchedService?.id || fallbackId,
        itemName: matchedService?.name || fallbackName,
        lineType: "Service",
        serviceId: matchedService?.id || fallbackId,
        serviceName: matchedService?.name || fallbackName,
        sourceGatePassId: linkedSourceGatePass?.id,
        sourceGatePassNo: linkedSourceGatePass?.gatePassNo,
        sourceGatePassLineId: sourceLine.id,
        sourceGatePassItemDescription: sourceLine.itemDescription || sourceLine.itemName,
        qty,
        uom: sourceLine.uom || "",
        invoiceQty: qty,
        invoiceRate,
        actualQty: qty,
        rate: invoiceRate,
        value: qty * invoiceRate,
        gstRate: 0,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0,
      }, isInterState ? "INTER_STATE" : "INTRA_STATE", { forceFromGstRate: true });
    });

    const firstSourceLine = pendingGatePassLines[0];
    const firstMatchedService = resolveServiceForGatePassLine(firstSourceLine);

    setLines(autoLines);
    resetLineDrafts();
    setCurrentSourceGatePassLineId(firstSourceLine?.id || "");
    setCurrentItemId(jobWork ? "" : firstMatchedService?.id || "");
    setCurrentQty(Number(firstSourceLine?.pendingQty || 0));
    setCurrentInvoiceRate(jobWork ? "" : Number(firstSourceLine?.rate || 0));
    hasAutoFilledServiceReturnRef.current = true;
  }, [editingEntry, isInterState, linkedGateEntry, linkedSourceGatePass, pendingGatePassLines, services]);

  const getMaterial = (materialId: string, itemSource?: string) => {
    if (isServiceReturn) return services.find((service) => service.id === materialId);
    const source = String(itemSource || "").toUpperCase();
    if (isFgType && (source === "PHP" || source === "PLATE")) return phpPlateItems[source].find((item) => item.id === materialId);
    if (isFgType) return npdItems.find((item) => item.id === materialId);
    return materials.find((material) => material.id === materialId);
  };

  const getLineDisplayName = (line: MaterialLine) => {
    if (isServiceReturn) {
      return line.itemName || services.find((service) => service.id === (line.serviceId || line.itemId))?.name || "Unknown";
    }

    if (isFgType) {
      const source = String(line.itemSource || "").toUpperCase();
      if (source === "PHP" || source === "PLATE") {
        const name = line.itemName || phpPlateItems[source].find((item) => item.id === line.itemId)?.name || "Unknown";
        return `${source === "PHP" ? "PHP" : "Plate"} – ${name}`;
      }
      return line.itemName || npdItems.find((item) => item.id === line.itemId)?.name || "Unknown";
    }

    return (
      line.itemName ||
      materials.find((item) => item.id === line.itemId)?.name ||
      npdItems.find((item) => item.id === line.itemId)?.name ||
      "Unknown"
    );
  };

  const normalizeMatchText = (value?: string | number | null) =>
    String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");

  const normalizePartyName = (value?: string | null) =>
    normalizeMatchText(value)
      .replace(/\b(cr|dr)\b$/i, "")
      .replace(/\s+/g, " ")
      .trim();

  const getPartyName = (partyId?: string) =>
    suppliers.find((supplier) => supplier.id === partyId)?.name ||
    companies.find((company) => company.id === partyId)?.name ||
    "";

  const receivedQtyByPoLineId = useMemo(() => {
    const map = new Map<string, number>();
    materialIn.forEach((entry) => {
      (entry.lines || []).forEach((line) => {
        const poLineId = String(line.poLineId || "").trim();
        if (!poLineId) return;
        const qty = Number(line.actualQty ?? line.qty ?? line.invoiceQty ?? 0);
        if (!Number.isFinite(qty) || qty <= 0) return;
        map.set(poLineId, Number(map.get(poLineId) || 0) + qty);
      });
    });
    return map;
  }, [materialIn]);

  const getPoLinePendingQty = (line: PurchaseOrderLine) =>
    Math.max(
      0,
      Number(line.qty || 0) -
        Number(receivedQtyByPoLineId.get(line.id) || 0) -
        Math.max(0, Number(line.cancelledQty || 0))
    );

  const isApprovedOrderForSelectedSupplier = (order: PurchaseOrder) => {
    if (order.status !== "Approved") return false;
    if (!supplierId) return true;
    if (order.supplierId === supplierId) return true;

    const selectedPartyName = normalizePartyName(getPartyName(supplierId));
    const orderPartyName = normalizePartyName(getPartyName(order.supplierId));
    return Boolean(selectedPartyName && orderPartyName && selectedPartyName === orderPartyName);
  };

  const getMaterialErpCode = (materialId: string, itemSource?: string) => {
    const item = getMaterial(materialId, itemSource);
    if (!item) return "";
    if ("erpCode" in item) return normalizeMatchText((item as Material).erpCode);
    if ("erp" in item) return normalizeMatchText((item as Item).erp);
    return "";
  };

  const poLineMatchesMaterial = (line: PurchaseOrderLine, materialId: string, itemSource?: string) => {
    if (line.materialId === materialId) return true;
    // PHP / Plate items match their own PO line only (an ERP code can repeat across masters).
    if (["PHP", "PLATE"].includes(String(itemSource || "").toUpperCase())) return false;

    const materialErpCode = getMaterialErpCode(materialId);
    // Owner, 26-Dec-2026: PO lines saved without an ERP code use their material's ERP code.
    const lineErpCode = normalizeMatchText(line.erpCode) || getMaterialErpCode(line.materialId);
    return Boolean(materialErpCode && lineErpCode && materialErpCode === lineErpCode);
  };

  const getEligiblePoLinesForMaterial = (materialId: string, partyId?: string, itemSource?: string) => {
    const orderMatchesParty = partyId
      ? (order: PurchaseOrder) => isApprovedOrderForParty(order, partyId)
      : isApprovedOrderForSelectedSupplier;

    return purchaseOrders
      .filter(orderMatchesParty)
      .flatMap((order) =>
        purchaseOrderLines
          .filter(
            (line) =>
              line.purchaseOrderId === order.id &&
              poLineMatchesMaterial(line, materialId, itemSource) &&
              getPoLinePendingQty(line) > 0
          )
          .map((line) => ({ order, line, pendingQty: getPoLinePendingQty(line) }))
      );
  };

  const getSameSupplierPoNotReceivedLines = (partyId?: string) => {
    const selectedPartyId = partyId || supplierId;
    return purchaseOrders
      .filter((order) => isApprovedOrderForParty(order, selectedPartyId))
      .flatMap((order) =>
        purchaseOrderLines
          .filter((line) => line.purchaseOrderId === order.id)
          .map((line) => ({
            order,
            line,
            currentMaterial: materials.find((material) => material.id === line.materialId),
            pendingQty: getPoLinePendingQty(line),
            receivedQty: Number(receivedQtyByPoLineId.get(line.id) || 0),
          }))
          .filter((row) => row.pendingQty > 0 && row.receivedQty <= 0)
      );
  };

  const getApprovedPoOptionsForMaterial = (materialId: string, itemSource?: string) =>
    getEligiblePoLinesForMaterial(materialId, undefined, itemSource).map(({ order, line, pendingQty }) => ({
      value: line.id,
      label: `${order.poNo} | Pending ${pendingQty.toLocaleString()} @ ${Number(line.rate || 0).toFixed(2)}`,
    }));

  const getResolvedPoForMaterial = (materialId: string, ourPoNoRaw: string) => {
    const search = String(ourPoNoRaw || "").trim().toLowerCase();
    if (!search) return null;

    for (const { order, line } of getEligiblePoLinesForMaterial(materialId)) {
      if (!String(order.poNo || "").trim().toLowerCase().includes(search)) continue;
      return {
        poId: order.id,
        poNo: order.poNo || "",
        poLineId: line.id,
        poRate: Number(line.rate || 0),
      };
    }

    return null;
  };

  const normalizeAiDate = (value?: string) => {
    const raw = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
  };

  const normalizeAiItemType = (value?: string): AiMrrItemType =>
    String(value || "").trim().toLowerCase() === "reel" ? "Reel" : "Other";

  const normalizeForAiMatch = (value?: string | number | null) =>
    normalizeMatchText(value).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

  // Reel colour as its Color Master code (Natural -> NS, Gold -> GY); blank when not found.
  const colorMasterNames = useMemo(() => colors.map((color) => String(color.name || "").trim()).filter(Boolean), [colors]);
  const normalizeOriginalReelColor = (value?: string | number | null) => resolveReelColor(value, colorMasterNames);

  const getOriginalAiReelColor = (line: AiMrrLine) => {
    const candidates = [
      line.color,
      line.colorAsPrinted,
      line.itemName,
      line.erpCode,
      line.poNo,
      line.materialGroupName,
      ...(line.reels || []).flatMap((reel) => [reel.supplierPoNo, reel.supplierReelNo]),
    ];
    for (const candidate of candidates) {
      const color = normalizeOriginalReelColor(candidate);
      if (color) return color;
    }
    return "";
  };

  const getNextAiErpCodeFromList = (type: AiMrrItemType, materialList: Material[]) => {
    const numericValues = materialList
      .filter((material) => material.type === type)
      .map((material) => Number(material.erpCode))
      .filter((value) => Number.isFinite(value) && value > 0);
    return String(numericValues.length ? Math.max(...numericValues) + 1 : 1);
  };

  const getReelDisplayName = (erpCode: string | number, size: number, gsm: number, bf: number, color: string) =>
    `${erpCode} - Size: ${size} CM X GSM: ${gsm} X BF: ${bf}   Color - ${color}`;

  // Supplier Master first: a customer/company with the same name must not win
  // (e.g. supplier "SHREE PAWAN KRAFT" vs company "SHREE PAWAN KRAFT PAPER MILLS LLP").
  const findAiSupplier = (supplierName?: string) =>
    findInvoiceSupplier(
      supplierName,
      suppliers.filter((entry) => entry.active !== "No").map((entry) => ({ id: entry.id, name: entry.name })),
      companies.map((entry) => ({ id: entry.id, name: entry.name })),
    );

  const parseAiPositiveNumber = (value: unknown) => {
    const numeric = Number(String(value ?? "").replace(/,/g, ""));
    return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  };

  const parseAiNumberFromText = (text: string, patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (!match) continue;
      const value = parseAiPositiveNumber(match[1]);
      if (value) return value;
    }
    return 0;
  };

  const getAiReelSpecs = (line: AiMrrLine) => {
    const text = [line.itemName, line.erpCode].map((part) => String(part || "")).join(" ");
    const combined = text.match(/(?:\bsize\s*[:/-]?\s*)?(\d+(?:\.\d+)?)\s*(?:cm)?\s*(?:x|\/|-)\s*gsm\s*[:/-]?\s*(\d+(?:\.\d+)?)\s*(?:x|\/|-)\s*bf\s*[:/-]?\s*(\d+(?:\.\d+)?)/i);
    const textSize = combined ? parseAiPositiveNumber(combined[1]) : parseAiNumberFromText(text, [/\bsize\s*[:/-]?\s*(\d+(?:\.\d+)?)/i]);
    const textGsm = combined ? parseAiPositiveNumber(combined[2]) : parseAiNumberFromText(text, [/\bgsm\s*[:/-]?\s*(\d+(?:\.\d+)?)/i]);
    const textBf = combined ? parseAiPositiveNumber(combined[3]) : parseAiNumberFromText(text, [/\bbf\s*[:/-]?\s*(\d+(?:\.\d+)?)/i]);
    return {
      size: textSize || parseAiPositiveNumber(line.size),
      gsm: textGsm || parseAiPositiveNumber(line.gsm),
      bf: textBf || parseAiPositiveNumber(line.bf),
    };
  };

  const normalizeAiReelLine = (line: AiMrrLine): AiMrrLine => {
    const specs = getAiReelSpecs(line);
    const color = getOriginalAiReelColor(line);
    return {
      ...line,
      size: specs.size || line.size,
      gsm: specs.gsm || line.gsm,
      bf: specs.bf || line.bf,
      color,
    };
  };

  const numbersMatch = (left: unknown, right: unknown) => {
    const a = Number(left);
    const b = Number(right);
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.001;
  };

  const hasValidReelSpecs = (line: AiMrrLine) => {
    const specs = getAiReelSpecs(line);
    return specs.size > 0 && specs.gsm > 0 && specs.bf > 0;
  };

  const hasValidReelColor = (line: AiMrrLine) => Boolean(getOriginalAiReelColor(line));

  const getReelSpecLabel = (line: AiMrrLine) => {
    const specs = getAiReelSpecs(line);
    const color = getOriginalAiReelColor(line);
    return specs.size && specs.gsm && specs.bf
      ? `Size ${specs.size} / GSM ${specs.gsm} / BF ${specs.bf} / Color ${color || "not found"}`
      : "Size/GSM/BF incomplete";
  };

  const findAiReelMaterialBySpecs = (line: AiMrrLine) => {
    const specs = getAiReelSpecs(line);
    const color = getOriginalAiReelColor(line);
    if (!specs.size || !specs.gsm || !specs.bf || !color) return undefined;
    return materials
      .filter((material) => material.active !== "No" && material.type === "Reel")
      .find((material) =>
        numbersMatch(material.size, specs.size) &&
        numbersMatch(material.gsm, specs.gsm) &&
        numbersMatch(material.bf, specs.bf) &&
        normalizeOriginalReelColor(material.color) === color
      );
  };

  const findAiMaterial = (line: AiMrrLine) => {
    const expectedType = normalizeAiItemType(line.itemType);
    const activeMaterials = materials.filter((material) => material.active !== "No");

    if (expectedType === "Reel") {
      return findAiReelMaterialBySpecs(line);
    }

    const erp = normalizeForAiMatch(line.erpCode);
    const name = normalizeForAiMatch(line.itemName);
    if (erp) {
      const byErp = activeMaterials.find((material) => material.type !== "Reel" && normalizeForAiMatch(material.erpCode) === erp);
      if (byErp) return byErp;
    }
    if (!name) return undefined;
    return (
      activeMaterials.find((material) => material.type !== "Reel" && normalizeForAiMatch(material.name) === name) ||
      activeMaterials.find((material) => {
        if (material.type === "Reel") return false;
        const materialName = normalizeForAiMatch(material.name);
        return Boolean(materialName && (materialName.includes(name) || name.includes(materialName)));
      })
    );
  };

  const isApprovedOrderForParty = (order: PurchaseOrder, partyId?: string) => {
    if (order.status !== "Approved") return false;
    if (!partyId) return true;
    if (order.supplierId === partyId) return true;
    const selectedPartyName = normalizePartyName(getPartyName(partyId));
    const orderPartyName = normalizePartyName(getPartyName(order.supplierId));
    return Boolean(selectedPartyName && orderPartyName && selectedPartyName === orderPartyName);
  };

  const getResolvedAiPoForMaterial = (materialId: string, ourPoNoRaw: string, partyId?: string) => {
    const search = String(ourPoNoRaw || "").trim().toLowerCase();
    const eligibleLines = getEligiblePoLinesForMaterial(materialId, partyId);
    if (search) {
      for (const { order, line } of eligibleLines) {
        if (!String(order.poNo || "").trim().toLowerCase().includes(search)) continue;
        return { poId: order.id, poNo: order.poNo || "", poLineId: line.id, poRate: Number(line.rate || 0) };
      }
    }
    if (eligibleLines.length === 1) {
      const { order, line } = eligibleLines[0];
      return { poId: order.id, poNo: order.poNo || "", poLineId: line.id, poRate: Number(line.rate || 0) };
    }
    return null;
  };

  const aiMatchedSupplier = useMemo(() => findAiSupplier(aiDraft?.supplierName), [aiDraft?.supplierName, suppliers, companies]);

  const aiSuggestedMrrType = useMemo<MaterialIn["mrrType"]>(() => {
    const explicitType = String(aiDraft?.mrrType || "").trim().toLowerCase();
    if (explicitType === "reel") return "Reel";
    const hasReelLine = (aiDraft?.lines || []).some((line) => normalizeAiItemType(line.itemType) === "Reel");
    return hasReelLine ? "Reel" : "Others";
  }, [aiDraft]);

  const aiLineMatches = useMemo<AiLineMatch[]>(() => {
    return (aiDraft?.lines || []).map((line, index) => {
      const expectedType = normalizeAiItemType(line.itemType);
      const lineForMatch = expectedType === "Reel" ? normalizeAiReelLine(line) : line;
      if (expectedType === "Reel" && !hasValidReelSpecs(lineForMatch)) {
        return { line: lineForMatch, index, status: "missing", reason: "Reel Size, GSM, BF, and Color are required before matching." };
      }
      if (expectedType === "Reel" && !hasValidReelColor(lineForMatch)) {
        return { line: lineForMatch, index, status: "missing", reason: (line.colorAsPrinted || line.color) ? `Color "${line.colorAsPrinted || line.color}" is not in Color Master (${colorMasterNames.join(" / ") || "empty"}).` : "Original color not found in invoice." };
      }
      const material = findAiMaterial(lineForMatch);
      if (!material) {
        return {
          line: lineForMatch,
          index,
          status: "missing",
          reason: expectedType === "Reel" ? `${getReelSpecLabel(lineForMatch)} not found in Reel Material Master.` : "Item not found in Material Master.",
        };
      }
      const po = getResolvedAiPoForMaterial(material.id, String(lineForMatch.poNo || ""), aiMatchedSupplier?.id);
      if (material.type !== expectedType) {
        return { line: lineForMatch, index, material, po, status: "warning", reason: `Existing item type is ${material.type}, AI suggests ${expectedType}.` };
      }
      return { line: lineForMatch, index, material, po, status: "matched", reason: expectedType === "Reel" ? "Matched by Size/GSM/BF/Color." : "Matched." };
    });
  }, [aiDraft, materials, purchaseOrders, purchaseOrderLines, receivedQtyByPoLineId, aiMatchedSupplier?.id, colorMasterNames]);

  const missingAiLineMatches = useMemo(
    () => aiLineMatches.filter((match) => match.status === "missing"),
    [aiLineMatches]
  );

  const aiHasMissingSupplier = Boolean(aiDraft && !aiMatchedSupplier);
  const aiBlockingIssues = aiHasMissingSupplier || aiLineMatches.some((entry) => entry.status !== "matched");
  const aiBaseCanSetData = Boolean(aiDraft && !aiBlockingIssues && aiLineMatches.length > 0);
  const aiMatchedMaterialIds = useMemo(
    () =>
      new Set(
        aiLineMatches
          .filter((match) => match.status === "matched" && match.material)
          .map((match) => String((match.material as Material).id))
      ),
    [aiLineMatches]
  );
  const aiPoSelectableRows = useMemo(
    () =>
      aiMatchedSupplier
        ? getSameSupplierPoNotReceivedLines(aiMatchedSupplier.id).filter((row) => !aiMatchedMaterialIds.has(String(row.line.materialId || "")))
        : [],
    [aiMatchedSupplier?.id, aiMatchedMaterialIds, purchaseOrders, purchaseOrderLines, materials, receivedQtyByPoLineId]
  );
  const aiPoItemUpdateCandidates = useMemo<AiPoItemUpdateCandidate[]>(() => {
    if (!aiDraft || !aiMatchedSupplier || missingAiLineMatches.length > 0) return [];
    return aiLineMatches
      .filter((match) => match.status === "matched" && match.material && !match.po)
      .filter((match) => getEligiblePoLinesForMaterial((match.material as Material).id, aiMatchedSupplier.id).length === 0)
      .map((match) => ({
        match,
        material: match.material as Material,
        rows: aiPoSelectableRows,
      }))
      .filter((candidate) => candidate.rows.length > 0);
  }, [aiDraft, aiLineMatches, aiMatchedSupplier, missingAiLineMatches.length, purchaseOrders, purchaseOrderLines, materials, receivedQtyByPoLineId, aiPoSelectableRows]);
  const aiHasPoItemUpdateCandidates = aiPoItemUpdateCandidates.length > 0;
  const aiCanSetData = aiBaseCanSetData && !aiHasPoItemUpdateCandidates;
  const aiHasNoSameSupplierPoNotReceived = Boolean(
    aiDraft &&
    aiMatchedSupplier &&
    missingAiLineMatches.length === 0 &&
    aiLineMatches.some(
      (match) =>
        match.status === "matched" &&
        match.material &&
        !match.po &&
        getEligiblePoLinesForMaterial((match.material as Material).id, aiMatchedSupplier.id).length === 0
    ) &&
    !aiHasPoItemUpdateCandidates
  );

  useEffect(() => {
    setSelectedAiPoLineIds((prev) => {
      const validLineIds = new Set(aiPoSelectableRows.map((row) => row.line.id));
      const validCandidateIndexes = new Set(aiPoItemUpdateCandidates.map((candidate) => candidate.match.index));
      const next = Object.fromEntries(
        Object.entries(prev).filter(([rawIndex, poLineId]) =>
          validCandidateIndexes.has(Number(rawIndex)) && validLineIds.has(poLineId)
        )
      );
      return Object.keys(next).length === Object.keys(prev).length &&
        Object.entries(next).every(([key, value]) => prev[Number(key)] === value)
        ? prev
        : next;
    });
  }, [aiPoSelectableRows, aiPoItemUpdateCandidates]);

  const getAiPoSelectedRow = (lineIndex: number) =>
    aiPoSelectableRows.find((row) => row.line.id === selectedAiPoLineIds[lineIndex]);

  const getAiPoDropdownOptions = (lineIndex: number) => {
    const selectedForCurrentRow = selectedAiPoLineIds[lineIndex] || "";
    const selectedInOtherRows = new Set(
      Object.entries(selectedAiPoLineIds)
        .filter(([rawIndex, poLineId]) => Number(rawIndex) !== lineIndex && poLineId)
        .map(([, poLineId]) => poLineId)
    );
    return aiPoSelectableRows
      .filter((row) => row.line.id === selectedForCurrentRow || !selectedInOtherRows.has(row.line.id))
      .map(({ order, line, currentMaterial, pendingQty }) => ({
        value: line.id,
        label: `${currentMaterial?.name || "Unknown"} | ${order.poNo || "-"} | Pending ${pendingQty.toLocaleString()} | Rate ${Number(line.rate || 0).toFixed(2)}`,
        searchText: `${currentMaterial?.name || "Unknown"} ${order.poNo || ""} ${line.erpCode || ""}`,
      }));
  };

  const materialGroupOptions = useMemo(
    () => materialGroups.slice().sort((a, b) => a.name.localeCompare(b.name)).map((group) => ({ value: group.id, label: group.name })),
    [materialGroups]
  );

  const unitOptions = useMemo(
    () => units.filter((unit) => unit.active !== "No").sort((a, b) => a.name.localeCompare(b.name)).map((unit) => ({ value: unit.name, label: unit.name })),
    [units]
  );

  const getReelMaterialGroup = () => materialGroups.find((group) => normalizeMatchText(group.name) === "reel");

  const normalizeQuickMaterialForm = (form: QuickMaterialForm): QuickMaterialForm => {
    if (form.type !== "Reel") return form;
    const reelGroup = getReelMaterialGroup();
    return {
      ...form,
      uom: "KG",
      materialGroupId: reelGroup?.id || "",
      color: normalizeOriginalReelColor(form.color) || form.color,
    };
  };

  const colorOptions = useMemo(
    () => colorMasterNames.map((color) => ({ value: color, label: color })),
    [colorMasterNames]
  );
  const getPurchaseOrderLine = (poLineId: string) =>
    purchaseOrderLines.find((line) => line.id === poLineId);

  const getPurchaseOrder = (purchaseOrderId?: string) =>
    purchaseOrders.find((order) => order.id === purchaseOrderId);

  const gstRateOptions = useMemo(
    () => {
      const options = [...gstRateMasters]
        .filter((entry) => entry.active !== "No" && !isExportGstRateMaster(entry))
        .sort((a, b) => Number(a.rate || 0) - Number(b.rate || 0))
        .map((entry) => ({
          value: String(Number(entry.rate || 0)),
          label: entry.name,
        }));
      return options.some((option) => option.value === "0") ? options : [{ value: "0", label: "0%" }, ...options];
    },
    [gstRateMasters]
  );

  const {
    totalInvoiceValue,
    totalInvoiceValueUsd,
    totalActualValue,
    totalActualValueUsd,
    totalCgst,
    totalSgst,
    totalIgst,
    expenseCGSTValue,
    expenseSGSTValue,
    expenseIGSTValue,
    totalInvoiceValueAfterGst,
    insuranceValue,
    otherChargesValue,
    roundOffValue,
    totalAmount,
  } = useMemo(
    () =>
      summarizeMaterialInLines(
        lines,
        insurance,
        otherCharges,
        roundOff,
        {
          expenseCGST,
          expenseSGST,
          expenseIGST,
        },
        {
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        }
      ),
    [lines, insurance, otherCharges, roundOff, expenseCGST, expenseSGST, expenseIGST, normalizedInvoiceCurrency, numericExchangeRate, isUsdInvoice]
  );
  // Owner, 14-Dec-2026: MRR Type Others with an invoice value (incl. GST) above Rs 10,000 needs Our PO No.
  const OTHERS_PO_REQUIRED_ABOVE = 10000;
  const othersInvoiceValueForPo = Math.max(Number(totalInvoiceValueAfterGst || 0), Number((linkedGateEntry as any)?.invoiceValue || 0));
  const othersPoRequiredByValue = mrrType === "Others" && othersInvoiceValueForPo > OTHERS_PO_REQUIRED_ABOVE;
  const isPoRequired = isPoMandatoryForCurrentMrrType || othersPoRequiredByValue;
  const displayTdsAmount = isDirectService ? normalizeTdsAmount(tdsAmount, totalAmount) : 0;
  const displayNetSupplierPayable = calculateNetSupplierPayable(totalAmount, displayTdsAmount);

  const getAllDraftSlips = () => Object.values(packingSlipDrafts).flat();

  const getNextOurReelNo = () => {
    return formatReelNo(getNextReelNumber([
      ...packingSlips.map((row) => row.ourReelNo),
      ...getAllDraftSlips().map((row) => row.ourReelNo),
    ], ourReelNoStartNumber));
  };

  const syncReelLineTotals = (lineId: string, nextDrafts: PackingSlipDraft[]) => {
    const totalWeight = nextDrafts.reduce((sum, slip) => sum + Number(slip.weightKg || 0), 0);
    const uniquePoLineIds = Array.from(new Set(nextDrafts.map((slip) => String(slip.ourPoId || "").trim()).filter(Boolean)));
    const resolvedPoLine = uniquePoLineIds.length === 1 ? getPurchaseOrderLine(uniquePoLineIds[0]) : undefined;
    const resolvedPo = resolvedPoLine ? getPurchaseOrder(resolvedPoLine.purchaseOrderId) : undefined;

    setLines((prev) =>
      prev.map((line) =>
        line.id === lineId
          ? recalculateForCurrentCurrency({
              ...line,
              qty: totalWeight,
              invoiceQty: totalWeight,
              actualQty: totalWeight,
              poLineId: resolvedPoLine?.id || (uniquePoLineIds.length === 0 ? "" : line.poLineId),
              poId: resolvedPo?.id || (uniquePoLineIds.length === 0 ? undefined : line.poId),
              poNo: resolvedPo?.poNo || (uniquePoLineIds.length === 0 ? undefined : line.poNo),
              poRate: resolvedPoLine ? Number(resolvedPoLine.rate || 0) : (uniquePoLineIds.length === 0 ? 0 : Number(line.poRate || 0)),
            })
          : line
      )
    );
  };

  const resetLineDrafts = () => {
    setCurrentItemId("");
    setCurrentSourceGatePassLineId("");
    setCurrentQty("");
    setCurrentReceiptQty("");
    setCurrentInvoiceRate("");
    setCurrentPoLineId("");
  };

  const handleCurrentPoLineChange = (value: string) => {
    setCurrentPoLineId(value);
    if (!value) return;
    const poLine = getPurchaseOrderLine(value);
    if (!poLine) return;
    const poRate = Number(poLine.rate || 0);
    if (isUsdInvoice) {
      setCurrentInvoiceRate(numericExchangeRate > 0 ? convertInrToUsd(poRate) : "");
      return;
    }
    setCurrentInvoiceRate(poRate);
  };

  const handleInvoiceCurrencyChange = (value: string) => {
    const nextCurrency = normalizeInvoiceCurrency(value);
    setInvoiceCurrency(nextCurrency);
    if (nextCurrency === "INR") {
      setExchangeRate("");
    }
    setCurrentInvoiceRate("");
  };

  const handleMrrTypeChange = (value: any) => {
    setMrrType(value);
    setCurrentItemSource("FG");
    if (value !== "Others") setMrrSubType("");
    if (value === "Reel") {
      if (!unitOneFirm) {
        alert("Unit-I is not configured in Firm Master. Reel receipts cannot be saved.");
      } else {
        setFirmId(unitOneFirm.id);
        setActiveFirm(unitOneFirm);
      }
    }
    setLines([]);
    setPackingSlipDrafts({});
    resetLineDrafts();
  };

  const handleAddLine = () => {
    if (!currentItemId) return;
    if (isUsdInvoice && (!numericExchangeRate || numericExchangeRate <= 0)) {
      alert("Exchange rate must be greater than 0 for USD invoices.");
      return;
    }

    if (isDirectService) {
      const service = services.find((entry) => entry.id === currentItemId && entry.active !== "No");
      const amount = Number(currentInvoiceRate || 0);
      if (!service || amount <= 0) {
        alert("Select an active expense and enter an amount greater than 0.");
        return;
      }

      const newLine = recalculateMaterialLine({
        id: crypto.randomUUID(),
        itemId: service.id,
        itemName: service.name,
        lineType: "Service",
        serviceId: service.id,
        serviceName: service.name,
        gstClaimable: service.gstClaimable === "No" ? "No" : "Yes",
        qty: 1,
        actualQty: 1,
        invoiceQty: 1,
        uom: "NOS",
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        ...(isUsdInvoice
          ? { invoiceRateUsd: amount }
          : { invoiceRate: amount }),
        rate: amount,
        value: amount,
        gstRate: 0,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0,
      }, {
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
      });

      setLines((prev) => [...prev, newLine]);
      resetLineDrafts();
      return;
    }

    if (isServiceReturn) {
      const service = services.find((entry) => entry.id === currentItemId);
      const sourceLine = pendingGatePassLines.find((line) => line.id === currentSourceGatePassLineId);
      const qty = Number(currentQty || 0);
      const invoiceRateInput = Number(currentInvoiceRate || 0);
      if (!service || !sourceLine || qty <= 0 || qty > Number(sourceLine.pendingQty || 0) || invoiceRateInput <= 0) return;

      const newLine = applySupplyTypeTaxRates({
        id: crypto.randomUUID(),
        itemId: service.id,
        itemName: service.name,
        lineType: "Service",
        serviceId: service.id,
        serviceName: service.name,
        sourceGatePassId: linkedSourceGatePass?.id,
        sourceGatePassNo: linkedSourceGatePass?.gatePassNo,
        sourceGatePassLineId: sourceLine.id,
        sourceGatePassItemDescription: sourceLine.itemDescription || sourceLine.itemName,
        qty,
        uom: sourceLine.uom || "",
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        invoiceQty: qty,
        rate: invoiceRateInput,
        value: qty * invoiceRateInput,
        ...(isUsdInvoice
          ? { invoiceRateUsd: invoiceRateInput }
          : { invoiceRate: invoiceRateInput, rate: invoiceRateInput, value: qty * invoiceRateInput }),
        actualQty: qty,
        gstRate: 0,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0,
      }, isInterState ? "INTER_STATE" : "INTRA_STATE", {
        forceFromGstRate: true,
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
      });

      setLines((prev) => [...prev, newLine]);
      resetLineDrafts();
      return;
    }

    const selectedPoLine = currentPoLineId ? getPurchaseOrderLine(currentPoLineId) : undefined;
    const fallbackRate = isUsdInvoice ? convertInrToUsd(Number(selectedPoLine?.rate || 0)) : Number(selectedPoLine?.rate || 0);
    const resolvedInvoiceRateInput =
      currentInvoiceRate !== "" && Number(currentInvoiceRate) > 0
        ? Number(currentInvoiceRate)
        : fallbackRate;

    if (showPoLineSelection && isPoRequired && !currentPoLineId) {
      alert(othersPoRequiredByValue && !isPoMandatoryForCurrentMrrType ? "Our PO No. is required (invoice value above ₹10,000)." : `Our PO No. is mandatory before adding a ${mrrType} line.`);
      return;
    }
    if ((mrrType === "Others" || mrrType === "FG Purchase") && (!resolvedInvoiceRateInput || resolvedInvoiceRateInput <= 0)) return;

    const lineItemSource = isFgType && mrrType === "FG Purchase" ? currentItemSource : isFgType ? "FG" : undefined;
    const material = getMaterial(currentItemId, lineItemSource);
    if (!material) return;
    if (mrrType === "Others" && (currentQty === "" || Number(currentQty) <= 0)) return;
    if (isFgType && (currentReceiptQty === "" || Number(currentReceiptQty) <= 0)) return;

    let qty = 0;
    if (mrrType === "Others") qty = Number(currentQty);
    else if (isFgType) qty = Number(currentReceiptQty);

    const selectedPo = selectedPoLine ? getPurchaseOrder(selectedPoLine.purchaseOrderId) : undefined;
    const newLine = applySupplyTypeTaxRates({
      id: crypto.randomUUID(),
      itemId: currentItemId,
      itemName: material.name,
      ...(lineItemSource ? { itemSource: lineItemSource } : {}),
      ...(lineItemSource === "FG" ? { npdId: currentItemId } : {}),
      qty,
      uom: mrrType === "Reel" ? "KG" : ("uom" in material ? material.uom || "" : ""),
      poId: selectedPo?.id,
      poNo: selectedPo?.poNo,
      poLineId: selectedPoLine?.id,
      poRate: Number(selectedPoLine?.rate || 0),
      invoiceCurrency: normalizedInvoiceCurrency,
      exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
      invoiceQty: qty,
      rate: resolvedInvoiceRateInput,
      value: qty * resolvedInvoiceRateInput,
      ...(isUsdInvoice
        ? { invoiceRateUsd: resolvedInvoiceRateInput }
        : { invoiceRate: resolvedInvoiceRateInput, rate: resolvedInvoiceRateInput, value: qty * resolvedInvoiceRateInput }),
      actualQty: qty,
      // Item master GST %, else the linked PO line's GST %.
      gstRate: lineItemSource ? (resolveCatalogGstRate(material) || Number(selectedPoLine?.gstRate || 0) || 0) : resolveMaterialGstRate(material.id),
      cgstRate: 0,
      sgstRate: 0,
      igstRate: 0,
    }, isInterState ? "INTER_STATE" : "INTRA_STATE", {
      forceFromGstRate: true,
      invoiceCurrency: normalizedInvoiceCurrency,
      exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
    });

    setLines((prev) => [...prev, newLine]);
    if (mrrType === "Reel") {
      setPackingSlipDrafts((prev) => ({ ...prev, [newLine.id]: [] }));
    }
    resetLineDrafts();
  };

  const updateLine = (lineId: string, patch: Partial<MaterialLine>) => {
    // Line CGST/SGST are derived from the selected GST rate for intra-state
    // MRRs. Ignore any attempted manual patch to those fields.
    const safePatch = isInterState
      ? patch
      : (({ cgstRate: _cgstRate, sgstRate: _sgstRate, ...rest }) => rest)(patch);
    setLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;
        const poLineId = safePatch.poLineId ?? line.poLineId;
        const poLine = poLineId ? getPurchaseOrderLine(poLineId) : undefined;
        const po = poLine ? getPurchaseOrder(poLine.purchaseOrderId) : undefined;
        const selectedService = isServiceReturn && safePatch.itemId
          ? services.find((entry) => entry.id === String(safePatch.itemId))
          : undefined;
        const nextLine = recalculateMaterialLine({
          ...line,
          ...safePatch,
          itemId: selectedService?.id || safePatch.itemId || line.itemId,
          itemName: selectedService?.name || safePatch.itemName || line.itemName,
          serviceId: selectedService?.id || safePatch.serviceId || line.serviceId,
          serviceName: selectedService?.name || safePatch.serviceName || line.serviceName,
          poLineId,
          poId: po?.id,
          poNo: po?.poNo,
          poRate: poLine ? Number(poLine.rate || 0) : Number(safePatch.poRate ?? line.poRate ?? 0),
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        }, {
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        });
        if (Object.prototype.hasOwnProperty.call(safePatch, "gstRate")) {
          return applySupplyTypeTaxRates(nextLine, isInterState ? "INTER_STATE" : "INTRA_STATE", {
            forceFromGstRate: true,
            invoiceCurrency: normalizedInvoiceCurrency,
            exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
          });
        }
        return applySupplyTypeTaxRates(nextLine, isInterState ? "INTER_STATE" : "INTRA_STATE", {
          forceFromGstRate: !isInterState,
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        });
      })
    );
  };

  // Change the item on an existing line in place (wrong item picked). Qty, rates and GST stay;
  // a PO link that does not fit the new item is cleared. The server blocks the save if the old
  // item was already issued and its stock would go below zero.
  const getLineItemOptions = (line: MaterialLine) => {
    if (mrrType === "Reel" || isServiceReturn || isDirectService || line.lineType === "Service") return null;
    const source = String(line.itemSource || "").toUpperCase();
    let options: { value: string; label: string; searchText?: string }[];
    if (isFgType && (source === "PHP" || source === "PLATE")) {
      options = phpPlateItems[source]
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item) => ({ value: item.id, label: `${item.name}${item.erp ? ` (${item.erp})` : ""}`, searchText: `${item.name} ${item.erp}` }));
    } else if (isFgType && mrrType === "FG Purchase" && currentItemSource !== "FG") {
      options = npdItems
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item) => ({ value: item.id, label: `${item.name}${item.erp ? ` (${item.erp})` : ""}` }));
    } else {
      options = materialOptions;
    }
    if (line.itemId && !options.some((option) => option.value === line.itemId)) {
      options = [{ value: line.itemId, label: getLineDisplayName(line) }, ...options];
    }
    return options;
  };

  const changeLineItem = (line: MaterialLine, newItemId: string) => {
    if (!newItemId || newItemId === line.itemId) return;
    const material: any = getMaterial(newItemId, line.itemSource);
    if (!material) return;
    const keepPo = Boolean(line.poLineId) && getApprovedPoOptionsForMaterial(newItemId, line.itemSource).some((option) => option.value === line.poLineId);
    updateLine(line.id, {
      itemId: newItemId,
      itemName: material.name,
      ...(String(line.itemSource || "").toUpperCase() === "FG" ? { npdId: newItemId } : {}),
      ...("uom" in material && material.uom ? { uom: material.uom } : {}),
      ...(keepPo ? {} : { poLineId: "", poId: undefined, poNo: undefined, poRate: 0 }),
    });
  };

  const updateDirectServiceGstRate = (lineId: string, value: string) => {
    const gstRate = Number(value || 0);
    setLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;
        return applySupplyTypeTaxRates({
          ...line,
          gstRate,
          cgstRate: 0,
          sgstRate: 0,
          igstRate: 0,
        }, isInterState ? "INTER_STATE" : "INTRA_STATE", {
          forceFromGstRate: true,
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        });
      })
    );
  };

  const handleRemoveLine = (lineId: string) => {
    setLines((prev) => prev.filter((line) => line.id !== lineId));
    setPackingSlipDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const downloadWholeFormReelTemplate = () => {
    const templateData = [
      {
        "Material ERP": "R001",
        "Material Name": "KRAFT REEL 120 GSM",
        "Supplier Reel No.": "SR-001",
        "Weight (KG)": 250.5,
        "Supplier PO No.": "VPO-12345",
        "Our PO No.": "PO-26-00001",
        "Invoice Rate": 52.75,
      },
      {
        "Material ERP": "R001",
        "Material Name": "KRAFT REEL 120 GSM",
        "Supplier Reel No.": "SR-002",
        "Weight (KG)": 248.25,
        "Supplier PO No.": "VPO-12345",
        "Our PO No.": "PO-26-00001",
        "Invoice Rate": 52.75,
      },
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reel Material In");
    XLSX.writeFile(wb, "Material_In_Reel_Bulk_Template.xlsx");
  };

  const parseReelBulkUploadRows = (data: any[]) => {
    const activeReelMaterials = materials.filter((material) => material.active !== "No" && material.type === "Reel");
    const materialByErp = new Map(
      activeReelMaterials.map((material) => [String(material.erpCode || "").trim().toLowerCase(), material])
    );
    const materialByName = new Map(
      activeReelMaterials.map((material) => [String(material.name || "").trim().toLowerCase(), material])
    );

    const rows: ReelUploadRow[] = [];
    const duplicateKeys = new Set<string>();
    const seenKeys = new Set<string>();

    data.forEach((row: any, index) => {
      const materialErp = String(row["Material ERP"] || "").trim();
      const materialNameInput = String(row["Material Name"] || "").trim();
      const supplierReelNo = String(row["Supplier Reel No."] || "").trim();
      const supplierPoNo = String(row["Supplier PO No."] || "").trim();
      const ourPoSearch = String(row["Our PO No."] || "").trim();
      const weightKg = Number(row["Weight (KG)"] || 0);
      const invoiceRateRaw = String(row["Invoice Rate"] ?? "").trim();
      const invoiceRate = invoiceRateRaw === "" ? undefined : Number(invoiceRateRaw);

      const material =
        (materialErp ? materialByErp.get(materialErp.toLowerCase()) : null) ||
        (materialNameInput ? materialByName.get(materialNameInput.toLowerCase()) : null);

      if (!material) {
        throw new Error(`Row ${index + 2}: reel material not found.`);
      }
      if (Number.isNaN(weightKg) || weightKg <= 0) {
        throw new Error(`Row ${index + 2}: Weight (KG) must be greater than 0.`);
      }
      if (invoiceRateRaw !== "" && (Number.isNaN(invoiceRate) || Number(invoiceRate) < 0)) {
        throw new Error(`Row ${index + 2}: Invoice Rate must be a valid number.`);
      }

      if (isPoRequired && !ourPoSearch) {
        throw new Error(`Row ${index + 2}: Our PO No. is mandatory for ${material.name}.`);
      }
      const resolvedPo = ourPoSearch ? getResolvedPoForMaterial(material.id, ourPoSearch) : null;
      if (ourPoSearch && !resolvedPo) {
        throw new Error(`Row ${index + 2}: Our PO No. not matched for ${material.name}.`);
      }

      const duplicateKey = `${material.id}::${supplierReelNo.toLowerCase()}`;
      if (supplierReelNo) {
        if (seenKeys.has(duplicateKey)) duplicateKeys.add(duplicateKey);
        seenKeys.add(duplicateKey);
      }

      rows.push({
        materialId: material.id,
        materialName: material.name,
        supplierReelNo,
        weightKg: Number(weightKg.toFixed(2)),
        supplierPoNo,
        ourPoId: resolvedPo?.poLineId || "",
        ourPoNo: resolvedPo?.poNo || "",
        invoiceRate: invoiceRateRaw === "" ? undefined : Number(invoiceRate),
      });
    });

    if (duplicateKeys.size > 0) {
      throw new Error("Duplicate Supplier Reel No. found for the same material in the upload file.");
    }

    return rows;
  };

  const mergeWholeFormReelUpload = (rows: ReelUploadRow[]) => {
    const groupedByMaterial = new Map<string, ReelUploadRow[]>();
    rows.forEach((row) => {
      const current = groupedByMaterial.get(row.materialId) || [];
      current.push(row);
      groupedByMaterial.set(row.materialId, current);
    });

    const newLineIdsByMaterial = new Map<string, string>();
    const nextPackingSlipDrafts: Record<string, PackingSlipDraft[]> = {};
    const persistedNumbers = packingSlips
      .map((row) => Number(String(row.ourReelNo).replace(/\D/g, "")))
      .filter((value) => Number.isFinite(value));
    const existingDraftNumbers = Object.values(packingSlipDrafts)
      .flat()
      .map((row) => Number(String(row.ourReelNo).replace(/\D/g, "")))
      .filter((value) => Number.isFinite(value));
    let nextReelNumber = getNextReelNumber([...persistedNumbers, ...existingDraftNumbers], ourReelNoStartNumber) - 1;

    const nextLines = [...lines];

    groupedByMaterial.forEach((materialRows, materialId) => {
      const existingLine = nextLines.find((line) => line.itemId === materialId);
      const resolvedRates = Array.from(
        new Set(
          materialRows
            .map((row) => (row.invoiceRate === undefined ? "" : Number(row.invoiceRate).toFixed(5)))
            .filter((value) => value !== "")
        )
      );

      if (resolvedRates.length > 1) {
        throw new Error(`Multiple invoice rates found for ${materialRows[0].materialName}. Use one rate per material.`);
      }

      const poIds = Array.from(new Set(materialRows.map((row) => row.ourPoId).filter(Boolean)));
      if (poIds.length > 1) {
        throw new Error(`Multiple PO lines found for ${materialRows[0].materialName}. Use one PO per material group.`);
      }

      const firstRow = materialRows[0];
      const totalWeight = Number(materialRows.reduce((sum, row) => sum + row.weightKg, 0).toFixed(2));
      const poLine = firstRow.ourPoId ? getPurchaseOrderLine(firstRow.ourPoId) : undefined;
      const po = poLine ? getPurchaseOrder(poLine.purchaseOrderId) : undefined;
      const invoiceRate =
        resolvedRates.length === 1
          ? Number(resolvedRates[0])
          : existingLine
            ? Number(existingLine.invoiceRate ?? existingLine.rate ?? 0)
            : Number(poLine?.rate || 0);

      const lineId = existingLine?.id || crypto.randomUUID();
      const computedLine = applySupplyTypeTaxRates({
        id: lineId,
        itemId: materialId,
        qty: totalWeight,
        uom: "KG",
        poId: po?.id,
        poNo: po?.poNo,
        poLineId: poLine?.id,
        poRate: Number(poLine?.rate || 0),
        invoiceQty: totalWeight,
        invoiceRate,
        actualQty: totalWeight,
        rate: invoiceRate,
        value: totalWeight * invoiceRate,
        gstRate: existingLine?.gstRate ?? resolveMaterialGstRate(materialId),
        cgstRate: existingLine?.cgstRate || 0,
        sgstRate: existingLine?.sgstRate || 0,
        igstRate: existingLine?.igstRate || 0,
      }, isInterState ? "INTER_STATE" : "INTRA_STATE");

      if (existingLine) {
        const targetIndex = nextLines.findIndex((line) => line.id === existingLine.id);
        nextLines[targetIndex] = computedLine;
      } else {
        nextLines.push(computedLine);
      }

      newLineIdsByMaterial.set(materialId, lineId);
      nextPackingSlipDrafts[lineId] = materialRows.map((row) => ({
        id: crypto.randomUUID(),
        materialLineId: lineId,
        materialId,
        supplierReelNo: row.supplierReelNo,
        ourReelNo: formatReelNo(++nextReelNumber),
        weightKg: String(row.weightKg),
        supplierPoNo: row.supplierPoNo,
        ourPoId: row.ourPoId,
        ourPoNo: row.ourPoNo,
      }));
    });

    const mergedPackingSlipDrafts: Record<string, PackingSlipDraft[]> = {};
    nextLines.forEach((line) => {
      mergedPackingSlipDrafts[line.id] = nextPackingSlipDrafts[line.id] || packingSlipDrafts[line.id] || [];
    });

    setLines(nextLines);
    setPackingSlipDrafts(mergedPackingSlipDrafts);
  };

  const handleWholeFormReelBulkUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const bstr = event.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        if (data.length === 0) {
          alert("The file is empty.");
          return;
        }

        const parsedRows = parseReelBulkUploadRows(data);
        mergeWholeFormReelUpload(parsedRows);
        alert(`Successfully uploaded ${parsedRows.length} reel rows.`);
      } catch (error) {
        console.error("Whole-form reel upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to parse the reel upload file.");
      }
      e.target.value = "";
    };
    reader.readAsBinaryString(file);
  };

  const downloadReelTemplate = (materialName: string) => {
    const templateData = [
      {
        "Supplier Reel No.": "SR-001",
        "Weight (KG)": 250.50,
        "Supplier PO No.": "VPO-12345",
        "Our PO No.": "",
      }
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reels");
    XLSX.writeFile(wb, `Reel_Template_${materialName.replace(/\s+/g, '_')}.xlsx`);
  };

  const handleReelBulkUpload = (e: React.ChangeEvent<HTMLInputElement>, line: MaterialLine) => {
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

        if (data.length === 0) {
          alert("The file is empty.");
          return;
        }

        let nextReelNo = packingSlips
          .map((row) => row.ourReelNo)
          .map((value) => Number(String(value).replace(/\D/g, "")))
          .filter((value) => Number.isFinite(value));
        const draftNumbers = getAllDraftSlips()
          .map((row) => Number(String(row.ourReelNo).replace(/\D/g, "")))
          .filter((value) => Number.isFinite(value));
        
        let currentMax = getNextReelNumber([...nextReelNo, ...draftNumbers], ourReelNoStartNumber) - 1;

        const poOptions = getApprovedPoOptionsForMaterial(line.itemId);

        const newDrafts: PackingSlipDraft[] = data.map((row: any) => {
          const supplierPoNo = String(row["Supplier PO No."] || "").trim();
          const ourPoNoSearch = String(row["Our PO No."] || "").trim().toLowerCase();
          
          let matchedPoId = "";
          let matchedPoNo = "";

          if (ourPoNoSearch) {
             const matched = poOptions.find(opt => opt.label.toLowerCase().includes(ourPoNoSearch));
             if (matched) {
               matchedPoId = matched.value;
               matchedPoNo = matched.label;
             }
          }

          return {
            id: crypto.randomUUID(),
            materialLineId: line.id,
            materialId: line.itemId,
            supplierReelNo: String(row["Supplier Reel No."] || "").trim(),
            ourReelNo: formatReelNo(++currentMax),
            weightKg: String(row["Weight (KG)"] || "0"),
            supplierPoNo,
            ourPoId: matchedPoId,
            ourPoNo: matchedPoNo,
          };
        });

        setPackingSlipDrafts((prev) => {
          const nextDrafts = [...(prev[line.id] || []), ...newDrafts];
          const next = { ...prev, [line.id]: nextDrafts };
          syncReelLineTotals(line.id, nextDrafts);
          return next;
        });

        alert(`Successfully uploaded ${newDrafts.length} reels.`);
      } catch (error) {
        console.error("Bulk upload error:", error);
        alert("Failed to parse the Excel file.");
      }
      e.target.value = "";
    };
    reader.readAsBinaryString(file);
  };

  const handleAddPackingSlip = (line: MaterialLine) => {
    const nextDraft: PackingSlipDraft = {
      id: crypto.randomUUID(),
      materialLineId: line.id,
      materialId: line.itemId,
      supplierReelNo: "",
      ourReelNo: getNextOurReelNo(),
      weightKg: "",
      supplierPoNo: "",
      ourPoId: "",
      ourPoNo: "",
    };

    setPackingSlipDrafts((prev) => {
      const nextDrafts = [...(prev[line.id] || []), nextDraft];
      const next = { ...prev, [line.id]: nextDrafts };
      syncReelLineTotals(line.id, nextDrafts);
      return next;
    });
  };

  const updatePackingSlip = (lineId: string, slipId: string, patch: Partial<PackingSlipDraft>) => {
    setPackingSlipDrafts((prev) => {
      const nextDrafts = (prev[lineId] || []).map((slip) => (slip.id === slipId ? { ...slip, ...patch } : slip));
      const next = { ...prev, [lineId]: nextDrafts };
      syncReelLineTotals(lineId, nextDrafts);
      return next;
    });
  };

  const removePackingSlip = (lineId: string, slipId: string) => {
    setPackingSlipDrafts((prev) => {
      const nextDrafts = (prev[lineId] || []).filter((slip) => slip.id !== slipId);
      const next = { ...prev, [lineId]: nextDrafts };
      syncReelLineTotals(lineId, nextDrafts);
      return next;
    });
  };

  const handleAiFileUpload = (files?: FileList | null) => {
    const selected = Array.from(files || []);
    if (selected.length === 0) return;
    selected.slice(0, Math.max(0, 8 - aiFiles.length)).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        setAiFiles((prev) => [
          ...prev,
          { id: crypto.randomUUID(), name: file.name, mimeType: file.type || "application/octet-stream", base64: String(reader.result || "") },
        ].slice(0, 8));
      };
      reader.onerror = () => alert(`Failed to read ${file.name}.`);
      reader.readAsDataURL(file);
    });
  };

  const handleAiFetch = async () => {
    if (aiFiles.length === 0) {
      alert("Please upload at least one invoice photo or PDF.");
      return;
    }
    setIsAiFetching(true);
    setAiError("");
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/material-in/ai-fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ photos: aiFiles.map(({ name, mimeType, base64 }) => ({ name, mimeType, base64 })) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || (response.status === 504 || response.status === 502
          ? "The server timed out waiting for the AI service. Try again in a minute, or upload fewer / smaller files."
          : response.status === 413
            ? "The files are too large to upload. Upload fewer or smaller photos."
            : `Failed to fetch invoice data (HTTP ${response.status}).`));
      }
      setAiDraft(result.draft || null);
    } catch (error) {
      const message = (error as Error).message || "Failed to fetch invoice data.";
      setAiError(message);
      alert(message);
    } finally {
      setIsAiFetching(false);
    }
  };

  const getDefaultQuickMaterialForm = (match: AiLineMatch): QuickMaterialForm => {
    const line = match.line;
    const type = normalizeAiItemType(line.itemType);
    const reelGroup = materialGroups.find((group) => normalizeMatchText(group.name) === "reel");
    const suggestedGroup = materialGroups.find((group) => normalizeForAiMatch(group.name) === normalizeForAiMatch(line.materialGroupName));
    const aiColorName = getOriginalAiReelColor(line);
    const matchedColor = colors.find((color) => normalizeMatchText(color.name) === normalizeMatchText(normalizeOriginalReelColor(aiColorName)));
    return {
      lineIndex: match.index,
      type,
      erpCode: "",
      name: String(line.itemName || "").trim(),
      uom: type === "Reel" ? "KG" : String(line.uom || "").trim(),
      materialGroupId: type === "Reel" ? reelGroup?.id || "" : suggestedGroup?.id || "",
      color: type === "Reel" ? matchedColor?.name || "" : "",
      size: line.size == null ? "" : String(line.size),
      gsm: line.gsm == null ? "" : String(line.gsm),
      bf: line.bf == null ? "" : String(line.bf),
      openingQty: "0",
      openingRate: "0",
      openingValue: "0",
      remarks: "",
      active: "Yes",
    };
  };

  const getQuickMaterialDraft = (match: AiLineMatch) => quickMaterialDrafts[match.index] || getDefaultQuickMaterialForm(match);

  const updateQuickMaterialDraft = (match: AiLineMatch, updater: Partial<QuickMaterialForm> | ((draft: QuickMaterialForm) => QuickMaterialForm)) => {
    setQuickMaterialDrafts((prev) => {
      const current = prev[match.index] || getDefaultQuickMaterialForm(match);
      const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
      return { ...prev, [match.index]: next };
    });
  };

  const handleQuickMaterialTypeChange = (match: AiLineMatch, type: AiMrrItemType) => {
    updateQuickMaterialDraft(match, (current) => {
      const reelGroup = materialGroups.find((group) => normalizeMatchText(group.name) === "reel");
      return {
        ...current,
        type,
        erpCode: "",
        uom: type === "Reel" ? "KG" : current.uom,
        materialGroupId: type === "Reel" ? reelGroup?.id || "" : current.materialGroupId,
        color: type === "Reel" ? current.color : "",
        size: type === "Reel" ? current.size : "",
        gsm: type === "Reel" ? current.gsm : "",
        bf: type === "Reel" ? current.bf : "",
      };
    });
  };

  const clearAiRowError = (lineIndex: number, field?: keyof QuickMaterialValidationErrors) => {
    setAiRowErrors((prev) => {
      const current = prev[lineIndex];
      if (!current) return prev;
      if (!field) {
        const next = { ...prev };
        delete next[lineIndex];
        return next;
      }
      const nextErrors = { ...current };
      delete nextErrors[field];
      return { ...prev, [lineIndex]: nextErrors };
    });
  };

  const validateQuickMaterialForm = (form: QuickMaterialForm) => {
    form = normalizeQuickMaterialForm(form);
    const errors: QuickMaterialValidationErrors = {};
    const size = Number(form.size);
    const gsm = Number(form.gsm);
    const bf = Number(form.bf);

    if (form.type === "Other" && !form.name.trim()) errors.name = "Required";
    if (!form.materialGroupId) errors.materialGroupId = "Required";
    if (!form.uom.trim()) errors.uom = "Required";
    if (form.type === "Reel") {
      if (!normalizeOriginalReelColor(form.color)) errors.color = "Pick a colour from Color Master";
      if (!Number.isFinite(size) || size <= 0) errors.size = "Required";
      if (!Number.isFinite(gsm) || gsm <= 0) errors.gsm = "Required";
      if (!Number.isFinite(bf) || bf <= 0) errors.bf = "Required";
    }

    return errors;
  };

  const updateAiDraftLinesFromCreationResults = (results: MaterialCreationResult[]) => {
    setAiDraft((prev) => {
      if (!prev) return prev;
      const resultByIndex = new Map(results.map((result) => [result.form.lineIndex, result]));
      const nextLines = (prev.lines || []).map((line, index) => {
        const result = resultByIndex.get(index);
        if (!result) return line;
        const { form, material } = result;
        return {
          ...line,
          itemName: material.name || form.name || line.itemName,
          erpCode: material.erpCode || line.erpCode,
          itemType: form.type,
          materialGroupName: materialGroups.find((group) => group.id === form.materialGroupId)?.name || line.materialGroupName,
          uom: form.uom || line.uom,
          size: form.type === "Reel" ? Number(form.size) : null,
          gsm: form.type === "Reel" ? Number(form.gsm) : null,
          bf: form.type === "Reel" ? Number(form.bf) : null,
          color: form.type === "Reel" ? form.color : "",
        };
      });
      return { ...prev, lines: nextLines };
    });
  };

  const buildAiMaterialCreationResult = (form: QuickMaterialForm, materialList: Material[]): MaterialCreationResult => {
    form = normalizeQuickMaterialForm(form);
    const name = form.name.trim();
    const uom = form.uom.trim();
    const size = Number(form.size);
    const gsm = Number(form.gsm);
    const bf = Number(form.bf);
    const color = form.color.trim();

    if (form.type === "Reel") {
      const existingReel = materialList.find((material) =>
        material.active !== "No" &&
        material.type === "Reel" &&
        numbersMatch(material.size, size) &&
        numbersMatch(material.gsm, gsm) &&
        numbersMatch(material.bf, bf) &&
        normalizeOriginalReelColor(material.color) === normalizeOriginalReelColor(color)
      );
      if (existingReel) {
        return { form, material: existingReel, isNew: false };
      }
    }

    const erpCode = getNextAiErpCodeFromList(form.type, materialList);
    const nextMaterial: Material = {
      id: crypto.randomUUID(),
      type: form.type,
      erpCode,
      name: form.type === "Reel" ? getReelDisplayName(erpCode, size, gsm, bf, color) : name,
      uom,
      materialGroupId: form.materialGroupId,
      color: form.type === "Reel" ? color : null,
      size: form.type === "Reel" ? size : undefined,
      gsm: form.type === "Reel" ? gsm : undefined,
      bf: form.type === "Reel" ? bf : undefined,
      openingQty: 0,
      openingRate: 0,
      openingValue: 0,
      remarks: "",
      active: "Yes",
      updatedBy: "System User",
      updateTimestamp: new Date().toISOString(),
    };

    return { form, material: nextMaterial, isNew: true };
  };

  const handleCreateQuickMaterial = async (form: QuickMaterialForm) => {
    const normalizedForm = normalizeQuickMaterialForm(form);
    const validationErrors = validateQuickMaterialForm(normalizedForm);
    if (Object.keys(validationErrors).length > 0) {
      setAiRowErrors((prev) => ({ ...prev, [normalizedForm.lineIndex]: validationErrors }));
      return;
    }

    setSavingQuickMaterialIndex(normalizedForm.lineIndex);
    try {
      const result = buildAiMaterialCreationResult(normalizedForm, materials);
      if (result.isNew) {
        await setMaterials([result.material, ...materials]);
      }
      updateAiDraftLinesFromCreationResults([result]);
      setAiPoUpdateMessage("Material created. Select an existing approved PO Not Received item to update.");
      clearAiRowError(normalizedForm.lineIndex);
      setQuickMaterialDrafts((prev) => {
        const next = { ...prev };
        delete next[normalizedForm.lineIndex];
        return next;
      });
    } catch (error) {
      console.error("Failed to create material:", error);
      alert("Failed to create material.");
    } finally {
      setSavingQuickMaterialIndex(null);
    }
  };

  const handleCreateAllMissingMaterials = async () => {
    if (missingAiLineMatches.length === 0) return;

    const forms = missingAiLineMatches.map((match) => normalizeQuickMaterialForm(getQuickMaterialDraft(match)));
    const nextErrors = forms.reduce<Record<number, QuickMaterialValidationErrors>>((acc, form) => {
      const errors = validateQuickMaterialForm(form);
      if (Object.keys(errors).length > 0) acc[form.lineIndex] = errors;
      return acc;
    }, {});

    const validForms = forms.filter((form) => !nextErrors[form.lineIndex]);
    if (validForms.length === 0) {
      setAiRowErrors(nextErrors);
      return;
    }

    setSavingQuickMaterialIndex(-1);
    try {
      const workingMaterials = [...materials];
      const results = validForms.map((form) => {
        const result = buildAiMaterialCreationResult(form, workingMaterials);
        if (result.isNew) workingMaterials.unshift(result.material);
        return result;
      });
      const newMaterials = results.filter((result) => result.isNew).map((result) => result.material);

      if (newMaterials.length > 0) {
        await setMaterials([...newMaterials, ...materials]);
      }

      updateAiDraftLinesFromCreationResults(results);
      if (results.length > 0) {
        setAiPoUpdateMessage("Material created. Select an existing approved PO Not Received item to update.");
      }
      setAiRowErrors(nextErrors);
      setQuickMaterialDrafts((prev) => {
        const next = { ...prev };
        validForms.forEach((form) => {
          delete next[form.lineIndex];
        });
        return next;
      });
    } catch (error) {
      console.error("Failed to create missing materials:", error);
      alert("Failed to create missing materials.");
    } finally {
      setSavingQuickMaterialIndex(null);
    }
  };

  const handleUpdateExistingPoItem = async (candidate: AiPoItemUpdateCandidate, poLine: PurchaseOrderLine) => {
    const newMaterial = candidate.material;
    const receivedQty = Number(receivedQtyByPoLineId.get(poLine.id) || 0);
    if (receivedQty > 0) {
      alert("This PO item is already partially received. Item cannot be changed.");
      return false;
    }

    const nextUom = newMaterial.type === "Reel" ? "KG" : String(newMaterial.uom || poLine.uom || "");
    const timestamp = new Date().toISOString();
    setUpdatingPoLineId(poLine.id);
    try {
      await setPurchaseOrderLines((prev) =>
        prev.map((line) =>
          line.id === poLine.id
            ? {
                ...line,
                materialId: newMaterial.id,
                erpCode: newMaterial.erpCode,
                uom: nextUom,
                updatedBy: "System User",
                updateTimestamp: timestamp,
              }
            : line
        )
      );
      if (poLine.indentLineId) {
        await setIndentLines((prev) =>
          prev.map((line) =>
            line.id === poLine.indentLineId
              ? {
                  ...line,
                  materialId: newMaterial.id,
                  erpCode: newMaterial.erpCode,
                  uom: nextUom,
                  updatedBy: "System User",
                  updateTimestamp: timestamp,
                }
              : line
          )
        );
      }
      setAiPoUpdateMessage("PO item and linked indent item updated. You can now select Our PO No.");
      alert("PO item and linked indent item updated. You can now select Our PO No.");
      return true;
    } catch (error) {
      console.error("Failed to update PO item:", error);
      alert("Failed to update PO item.");
      return false;
    } finally {
      setUpdatingPoLineId(null);
    }
  };

  const handleUpdateSelectedAiPoItem = async (candidate: AiPoItemUpdateCandidate) => {
    const selectedRow = getAiPoSelectedRow(candidate.match.index);
    if (!selectedRow) {
      alert("Please select a PO item first.");
      return;
    }
    const updated = await handleUpdateExistingPoItem(candidate, selectedRow.line);
    if (!updated) return;
    setSelectedAiPoLineIds((prev) => {
      const next = { ...prev };
      delete next[candidate.match.index];
      return next;
    });
  };

  const handleUpdateAllSelectedAiPoItems = async () => {
    const selectedCandidates = aiPoItemUpdateCandidates.filter((candidate) =>
      Boolean(getAiPoSelectedRow(candidate.match.index))
    );
    if (selectedCandidates.length === 0) {
      alert("Please select at least one PO item first.");
      return;
    }
    if (!await confirm(`Update ${selectedCandidates.length} selected PO item${selectedCandidates.length === 1 ? "" : "s"}?`)) return;

    for (const candidate of selectedCandidates) {
      await handleUpdateSelectedAiPoItem(candidate);
    }
  };
  const handleSetAiData = () => {
    if (!aiDraft || !aiCanSetData || !aiMatchedSupplier) return;
    // Expense (Direct Service) MRR keeps its type: a paper / reel invoice must go
    // through Create MRR (Reel), else reels are saved as 1 NOS expense lines.
    if (isDirectService && aiSuggestedMrrType !== "Direct Service") {
      alert(`This invoice looks like a ${aiSuggestedMrrType === "Reel" ? "paper reel" : String(aiSuggestedMrrType || "material")} purchase, not an expense. Use Create MRR from Pending Material Receipt for it.`);
      return;
    }
    const nextMrrType = isDirectService ? "Direct Service" : aiSuggestedMrrType;
    const nextCurrency = normalizeInvoiceCurrency(aiDraft.invoiceCurrency);
    const nextExchangeRate = nextCurrency === "USD" ? Number(aiDraft.exchangeRate || 0) : "";
    if (nextCurrency === "USD" && (!nextExchangeRate || Number(nextExchangeRate) <= 0)) {
      alert("Exchange rate is required for USD invoices before Set Data.");
      return;
    }

    setSupplierId(aiMatchedSupplier.id);
    setInvoiceNo(String(aiDraft.invoiceNo || "").trim());
    setInvDate(normalizeAiDate(aiDraft.invoiceDate));
    setDate(normalizeAiDate(aiDraft.mrrDate) || new Date().toISOString().slice(0, 10));
    setMrrType(nextMrrType);
    setMrrSubType(nextMrrType === "Others" && isValidMaterialInSubType(aiDraft.mrrSubType)
      ? normalizeMaterialInSubType(aiDraft.mrrSubType)
      : "");
    setInvoiceCurrency(nextCurrency);
    setExchangeRate(nextExchangeRate as number | "");

    const nextPackingDrafts: Record<string, PackingSlipDraft[]> = {};
    let nextOurReelNo = getNextReelNumber([
      ...packingSlips.map((row) => row.ourReelNo),
      ...getAllDraftSlips().map((row) => row.ourReelNo),
    ], ourReelNoStartNumber) - 1;
    const nextLines = aiLineMatches.map((match) => {
      const material = match.material as Material;
      const extractedReels = Array.isArray(match.line.reels)
        ? match.line.reels.filter((reel) => Number(reel?.weightKg || 0) > 0 || String(reel?.supplierReelNo || "").trim())
        : [];
      const extractedReelWeight = Number(extractedReels.reduce((sum, reel) => sum + Number(reel.weightKg || 0), 0).toFixed(2));
      const qty = Number(match.line.qty || 0) || extractedReelWeight;
      const invoiceRate = Number(match.line.invoiceRate || match.po?.poRate || 0);
      const baseLine: MaterialLine = {
        id: crypto.randomUUID(),
        itemId: material.id,
        itemName: material.name,
        qty,
        uom: nextMrrType === "Reel" ? "KG" : material.uom || String(match.line.uom || ""),
        poId: match.po?.poId,
        poNo: match.po?.poNo,
        poLineId: match.po?.poLineId,
        poRate: Number(match.po?.poRate || 0),
        invoiceCurrency: nextCurrency,
        exchangeRate: nextCurrency === "USD" ? Number(nextExchangeRate || 0) : undefined,
        invoiceQty: qty,
        rate: invoiceRate,
        value: qty * invoiceRate,
        ...(nextCurrency === "USD"
          ? { invoiceRateUsd: invoiceRate }
          : { invoiceRate, rate: invoiceRate, value: qty * invoiceRate }),
        actualQty: qty,
        gstRate: resolveMaterialGstRate(material.id), // Material Master GST (reels 18%)
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0,
      };
      const calculatedLine = applySupplyTypeTaxRates(baseLine, isInterState ? "INTER_STATE" : "INTRA_STATE", {
        forceFromGstRate: true,
        invoiceCurrency: nextCurrency,
        exchangeRate: nextCurrency === "USD" ? Number(nextExchangeRate || 0) : undefined,
      });
      if (nextMrrType === "Reel") {
        const reelDraftSource = extractedReels.length
          ? extractedReels
          : [{ supplierReelNo: "", weightKg: qty, supplierPoNo: String(match.line.poNo || "") }];
        nextPackingDrafts[calculatedLine.id] = reelDraftSource.map((reel) => {
          const supplierPoNo = String(reel.supplierPoNo || match.line.poNo || "");
          return {
            id: crypto.randomUUID(),
            materialLineId: calculatedLine.id,
            materialId: material.id,
            supplierReelNo: String(reel.supplierReelNo || ""),
            ourReelNo: formatReelNo(++nextOurReelNo),
            weightKg: Number(reel.weightKg || 0) > 0 ? String(reel.weightKg) : "",
            supplierPoNo,
            ourPoId: match.po?.poLineId || "",
            ourPoNo: match.po?.poNo || "",
          };
        });
      }
      return calculatedLine;
    });
    setLines(nextLines);
    setPackingSlipDrafts(nextPackingDrafts);
    resetLineDrafts();

    // Invoice charges: insurance and other charges from the invoice, GST on them at 18%
    // (same as reels; CGST 9% + SGST 9%, or IGST 18% for an inter-state supplier), and the round-off.
    const aiNumber = (value: unknown) => { const num = Number(value); return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0; };
    const nextInsurance = Math.max(0, aiNumber(aiDraft.insurance));
    const nextOtherCharges = Math.max(0, aiNumber(aiDraft.otherCharges));
    const chargesBase = nextInsurance + nextOtherCharges;
    const supplierInterState = String((aiMatchedSupplier as { gstSupplyType?: string }).gstSupplyType || "INTRA_STATE") === "INTER_STATE";
    const halfGst = Math.round(chargesBase * 0.09 * 100) / 100;
    const nextExpenseTaxes = chargesBase > 0
      ? (supplierInterState ? { expenseCGST: "" as const, expenseSGST: "" as const, expenseIGST: Math.round(chargesBase * 0.18 * 100) / 100 } : { expenseCGST: halfGst, expenseSGST: halfGst, expenseIGST: "" as const })
      : { expenseCGST: "" as const, expenseSGST: "" as const, expenseIGST: "" as const };
    setInsurance(nextInsurance > 0 ? nextInsurance : "");
    setOtherCharges(nextOtherCharges > 0 ? nextOtherCharges : "");
    setExpenseCGST(nextExpenseTaxes.expenseCGST);
    setExpenseSGST(nextExpenseTaxes.expenseSGST);
    setExpenseIGST(nextExpenseTaxes.expenseIGST);
    // Round-off: as printed; when not printed, the small difference (up to 1) between the invoice
    // grand total and the MRR total, so the MRR total matches the invoice.
    let nextRoundOff = aiNumber(aiDraft.roundOff);
    const grandTotal = aiNumber(aiDraft.grandTotal);
    if (!nextRoundOff && grandTotal > 0) {
      const computed = summarizeMaterialInLines(nextLines, nextInsurance, nextOtherCharges, 0, {
        expenseCGST: Number(nextExpenseTaxes.expenseCGST || 0),
        expenseSGST: Number(nextExpenseTaxes.expenseSGST || 0),
        expenseIGST: Number(nextExpenseTaxes.expenseIGST || 0),
      }, { invoiceCurrency: nextCurrency, exchangeRate: nextCurrency === "USD" ? Number(nextExchangeRate || 0) : undefined });
      const difference = Math.round((grandTotal - Number(computed.totalAmount || 0)) * 100) / 100;
      if (Math.abs(difference) <= 1) nextRoundOff = difference;
    }
    setRoundOff(nextRoundOff ? nextRoundOff : "");
  };
  // Draws the MRR PDF from what is on the form right now (nothing is saved).
  const openMrrPreview = async () => {
    if (isDirectService && (mrrType === "Reel" || Object.values(packingSlipDrafts).some((slips) => (slips || []).length > 0) || lines.some((line) => materials.find((material) => material.id === line.itemId)?.type === "Reel"))) {
      alert("Paper reels cannot be saved as an Expense MRR. Use Create MRR (type Reel) from Pending Material Receipt.");
      return;
    }
    setPreviewChecked(false);
    setPreviewPdfError("");
    setPreviewPdfUrl((old) => { if (old) URL.revokeObjectURL(old); return ""; });
    setShowPreview(true);
    try {
      const draftId = editingEntry?.id || "mrr-preview";
      const draftLines = buildLinesForSubmit();
      const summary = summarizeMaterialInLines(
        draftLines,
        insurance,
        otherCharges,
        roundOff,
        { expenseCGST: Number(expenseCGST || 0), expenseSGST: Number(expenseSGST || 0), expenseIGST: Number(expenseIGST || 0) },
        { invoiceCurrency: normalizedInvoiceCurrency, exchangeRate: isUsdInvoice ? numericExchangeRate : undefined },
      );
      const draftTds = isDirectService ? normalizeTdsAmount(tdsAmount, summary.totalAmount) : undefined;
      const draft = {
        ...(editingEntry || {}),
        id: draftId,
        firmId,
        firmName: selectedFirm?.firmName,
        transactionNo: editingEntry?.transactionNo || "Number on save",
        mrrType: isDirectService ? "Direct Service" : mrrType,
        gateEntryNo: editingEntry?.gateEntryNo || linkedGateEntry?.gateEntryNo,
        date,
        invoiceNo,
        invDate,
        supplierId,
        invoiceCurrency: normalizedInvoiceCurrency,
        exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
        totalInvoiceValue: summary.totalInvoiceValue,
        totalActualValue: summary.totalActualValue,
        totalCgst: summary.totalCgst,
        totalSgst: summary.totalSgst,
        totalIgst: summary.totalIgst,
        totalInvoiceValueAfterGst: summary.totalInvoiceValueAfterGst,
        insurance: summary.insuranceValue,
        otherCharges: summary.otherChargesValue,
        expenseCGST: summary.expenseCGSTValue,
        expenseSGST: summary.expenseSGSTValue,
        expenseIGST: summary.expenseIGSTValue,
        roundOff: summary.roundOffValue,
        tdsAmount: draftTds,
        netSupplierPayable: isDirectService ? calculateNetSupplierPayable(summary.totalAmount, draftTds || 0) : undefined,
        totalAmount: summary.totalAmount,
        lines: summary.lines,
        status: editingEntry?.status || "Preview – not saved",
      } as MaterialIn;
      const draftSlips = mrrType === "Reel"
        ? Object.values(packingSlipDrafts).flat().map((slip) => ({
            id: slip.id,
            materialInId: draftId,
            materialLineId: slip.materialLineId,
            materialId: slip.materialId,
            supplierReelNo: slip.supplierReelNo,
            ourReelNo: slip.ourReelNo,
            weightKg: Number(slip.weightKg || 0),
          })) as unknown as MaterialInPackingSlip[]
        : [];
      const doc = await buildMaterialInPdf({
        mrr: draft,
        materials,
        npdItems,
        services,
        suppliers,
        companies,
        setting: settings[0] || null,
        firms,
        packingSlips: draftSlips,
      });
      setPreviewPdfUrl(URL.createObjectURL(doc.output("blob")));
    } catch (error) {
      console.error("MRR preview PDF failed:", error);
      setPreviewPdfError("The PDF preview could not be drawn. Check the summary instead.");
    }
  };
  const closeMrrPreview = () => {
    setShowPreview(false);
    setPreviewChecked(false);
    setPreviewPdfUrl((old) => { if (old) URL.revokeObjectURL(old); return ""; });
  };

  // Lines as they will be saved; shared by Save and the PDF preview.
  const buildLinesForSubmit = (): MaterialLine[] =>
      isDirectService
        ? lines.map((line) => applySupplyTypeTaxRates(recalculateMaterialLine({
            ...line,
            lineType: "Service",
            serviceId: line.serviceId || line.itemId,
            serviceName: line.serviceName || line.itemName,
            qty: 1,
            invoiceQty: 1,
            actualQty: 1,
            uom: "NOS",
            gstRate: Number(line.gstRate || 0),
            invoiceCurrency: normalizedInvoiceCurrency,
            exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
          }, {
            invoiceCurrency: normalizedInvoiceCurrency,
            exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
          }), isInterState ? "INTER_STATE" : "INTRA_STATE", {
            forceFromGstRate: true,
            invoiceCurrency: normalizedInvoiceCurrency,
            exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
          }))
        : mrrType === "Reel"
        ? lines.map((line) => {
            const totalWeight = Number(
              (packingSlipDrafts[line.id] || []).reduce((sum, slip) => sum + Number(slip.weightKg || 0), 0).toFixed(2)
            );
            const recalculatedLine = recalculateMaterialLine({
              ...line,
              qty: totalWeight,
              invoiceQty: totalWeight,
              actualQty: totalWeight,
              uom: line.uom || "KG",
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            }, {
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            });
            return applySupplyTypeTaxRates(recalculatedLine, isInterState ? "INTER_STATE" : "INTRA_STATE", {
              forceFromGstRate: !isInterState,
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            });
          })
        : lines.map((line) => {
            const recalculatedLine = recalculateMaterialLine({
              ...line,
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            }, {
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            });
            return applySupplyTypeTaxRates(recalculatedLine, isInterState ? "INTER_STATE" : "INTRA_STATE", {
              forceFromGstRate: !isInterState,
              invoiceCurrency: normalizedInvoiceCurrency,
              exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
            });
          });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // After Plant Head approval only Admin / QC Manager may change an MRR.
    if (editingEntry && !canManageMasterRecords(user?.role) && String(editingEntry.status || "") !== "Pending PH") {
      alert("This MRR is already approved by Plant Head. Only Admin or QC Manager can edit it now.");
      return;
    }
    // Saving needs the preview ticked "Checked & Found Correct" (Enter in a field opens the preview instead).
    if (!previewConfirmedRef.current) {
      if (formRef.current && !formRef.current.reportValidity()) return;
      void openMrrPreview();
      return;
    }
    previewConfirmedRef.current = false;
    if (isDirectService && (mrrType === "Reel" || Object.values(packingSlipDrafts).some((slips) => (slips || []).length > 0) || lines.some((line) => materials.find((material) => material.id === line.itemId)?.type === "Reel"))) {
      alert("Paper reels cannot be saved as an Expense MRR. Use Create MRR (type Reel) from Pending Material Receipt.");
      return;
    }
    if (!firmId || !selectedFirm) {
      alert("Please select a valid Firm.");
      return;
    }
    if (!isDirectService && String(wastageKg).trim() === "") {
      alert("Enter Wastage Weight (kg). Type 0 if there is no wastage.");
      return;
    }
    if (!isDirectService && (!Number.isFinite(Number(wastageKg)) || Number(wastageKg) < 0)) {
      alert("Wastage Weight must be 0 or more.");
      return;
    }
    if (linkedGateEntry && firmId !== linkedGateEntry.firmId) {
      alert("Linked MRR must use the Gate Entry firm.");
      return;
    }
    if (!date || !invoiceNo || !invDate || !supplierId || lines.length === 0) return;
    if (invDate > todayInputValue()) {
      alert("Invoice Date cannot be a future date.");
      return;
    }

    if (!editingEntry && gateEntryId && !linkedGateEntry) {
      alert("Gate Entry could not be loaded. MRR cannot be created from this link.");
      navigate("/material-receipt/pending-mrr", { replace: true });
      return;
    }

    if (!editingEntry && linkedGateEntry && !canCreateMrrForGateEntry(linkedGateEntry)) {
      alert(isGateEntryCancelled(linkedGateEntry)
        ? "Gate Entry is cancelled. MRR cannot be created for this Gate Entry."
        : "MRR has already been created for this Gate Entry.");
      navigate("/material-receipt/pending-mrr", { replace: true });
      return;
    }

    const linesForSubmit = buildLinesForSubmit();

    if (isUsdInvoice && (!numericExchangeRate || numericExchangeRate <= 0)) {
      alert("Exchange rate must be greater than 0 for USD invoices.");
      return;
    }

    if (linesForSubmit.some((line) => Number(line.invoiceRate ?? line.rate ?? 0) <= 0)) {
      alert("Invoice rate must be greater than 0 for every MRR line.");
      return;
    }

    if (mrrType === "Others") {
      if (!isValidMaterialInSubType(mrrSubType)) {
        alert("Sub Type is required and must be Other RM, Spare parts, or Others.");
        return;
      }
    }

    if (isServiceReturn) {
      for (const line of linesForSubmit) {
        const sourceLine = pendingGatePassLines.find((entry) => entry.id === line.sourceGatePassLineId);
        const actualQty = Number(line.actualQty ?? line.qty ?? 0);
        if (!sourceLine) {
          alert("Each service return line must be linked to a returnable gate pass item.");
          return;
        }
        if (actualQty <= 0 || actualQty > Number(sourceLine.pendingQty || 0)) {
          alert(`Returned quantity cannot exceed pending quantity for ${sourceLine.itemDescription || sourceLine.itemName}.`);
          return;
        }
      }
    }

    // Job Work Return: the job worker's bill is entered with the goods (bill now only).
    if (isJobWorkReturn) {
      const label = (line: MaterialLine) => line.sourceGatePassItemDescription || line.itemName || "the job";
      for (const line of linesForSubmit) {
        if (!String(line.serviceId || "").trim()) { alert(`Select the Job Work service for ${label(line)}.`); return; }
        if (!(Number(line.invoiceQty ?? line.qty ?? 0) > 0)) { alert(`Billed Qty must be greater than 0 for ${label(line)}.`); return; }
      }
      const shortLines = linesForSubmit
        .map((line) => {
          const pending = Number(pendingGatePassLines.find((entry) => entry.id === line.sourceGatePassLineId)?.pendingQty || 0);
          return { line, pending, short: Math.max(0, Math.round((pending - Number(line.actualQty ?? line.qty ?? 0)) * 100) / 100) };
        })
        .filter((entry) => entry.short > 0);
      const undecided = shortLines.find((entry) => !entry.line.jobWorkStatus);
      if (undecided) { alert(`${label(undecided.line)}: returned qty is less than pending. Choose In Progress or Complete.`); return; }
      const closing = shortLines.filter((entry) => entry.line.jobWorkStatus === "Complete");
      if (closing.length && !window.confirm(closing.map((entry) => `${label(entry.line)}: pending ${entry.pending.toLocaleString("en-IN")}, received ${Number(entry.line.actualQty ?? entry.line.qty ?? 0).toLocaleString("en-IN")}. ${entry.short.toLocaleString("en-IN")} short will be closed as not returned.`).join("\n") + "\n\nContinue?")) return;
      const jobWorker = suppliers.find((entry) => entry.id === supplierId);
      if (String(jobWorker?.gstNo || "").trim() && linesForSubmit.some((line) => Number(line.gstRate || 0) <= 0)
        && !window.confirm("GST % is 0 but this job worker is GST registered. Continue?")) return;
    }

    if (mrrType === "Reel") {
      for (const line of lines) {
        const slips = packingSlipDrafts[line.id] || [];
        if (slips.length === 0) {
          alert("Please add at least one packing slip row for each reel item.");
          return;
        }
        if (slips.some((slip) => Number(slip.weightKg || 0) <= 0)) {
          alert("Each packing slip row must have weight in KG.");
          return;
        }
        // A saved MRR may be saved once without PO (to change a wrong party, then link the new supplier's PO).
        if (isPoRequired && slips.some((slip) => !String(slip.ourPoId || "").trim() || !String(slip.ourPoNo || "").trim())
          && !(editingEntry && window.confirm("Some reels have no PO. Save without PO for now (e.g. to change the party), and link the PO afterwards?"))) {
          alert("Our PO No. is mandatory for every reel row.");
          return;
        }
      }
    }

    if (showPoLineSelection && isPoRequired) {
      const hasMissingPo = linesForSubmit.some((line) => !String(line.poLineId || line.poNo || "").trim());
      if (hasMissingPo && !(editingEntry && window.confirm("Some rows have no PO. Save without PO for now (e.g. to change the party), and link the PO afterwards?"))) {
        alert(othersPoRequiredByValue && !isPoMandatoryForCurrentMrrType ? "Our PO No. is required on every row (invoice value above ₹10,000)." : `Our PO No. is mandatory for every ${mrrType} row.`);
        return;
      }
    }

    const numericExpenseCGST = Number(expenseCGST || 0);
    const numericExpenseSGST = Number(expenseSGST || 0);
    const numericExpenseIGST = Number(expenseIGST || 0);

    if ([numericExpenseCGST, numericExpenseSGST, numericExpenseIGST].some((value) => value < 0)) {
      alert("Expense GST values cannot be negative.");
      return;
    }

    if (!hasExpenseBase && (numericExpenseCGST > 0 || numericExpenseSGST > 0 || numericExpenseIGST > 0)) {
      alert("Expense GST can be entered only when Insurance or Other Charges is greater than 0.");
      return;
    }

    if (isInterState) {
      if (numericExpenseCGST > 0 || numericExpenseSGST > 0) {
        alert("For interstate parties, expense CGST and SGST must be zero.");
        return;
      }
    } else {
      if (numericExpenseIGST > 0) {
        alert("For intrastate parties, expense IGST must be zero.");
        return;
      }
      if (numericExpenseCGST !== numericExpenseSGST) {
        alert("For intrastate parties, expense CGST and expense SGST must be equal.");
        return;
      }
    }

    const submitSummary = summarizeMaterialInLines(
      linesForSubmit,
      insurance,
      otherCharges,
      roundOff,
      {
        expenseCGST: numericExpenseCGST,
        expenseSGST: numericExpenseSGST,
        expenseIGST: numericExpenseIGST,
      }
    );

    const normalizedTdsAmount = normalizeTdsAmount(tdsAmount, submitSummary.totalAmount);
    if (isDirectService) {
      const tdsError = validateTdsAmount(tdsAmount, submitSummary.totalAmount);
      if (tdsError) {
        alert(tdsError);
        return;
      }
    }
    const netSupplierPayable = calculateNetSupplierPayable(submitSummary.totalAmount, normalizedTdsAmount);

    setIsSubmitting(true);
    try {
      let transactionNo = editingEntry?.transactionNo || "";
      const materialInId = editingEntry?.id || crypto.randomUUID();
      const timestamp = new Date().toISOString();
      let savedEntry: MaterialIn | null = null;

      const saveResult: any = await setMaterialIn((prev) => {
        if (!editingEntry) {
          transactionNo = generateTransactionNo("MI", prev, date);
        }

        const nextEntry: MaterialIn = {
          id: materialInId,
          firmId,
          firmName: selectedFirm.firmName,
          transactionNo,
          mrrType: isDirectService ? "Direct Service" : mrrType,
          ...(mrrType === "Others" ? {
            mrrSubType: normalizeMaterialInSubType(mrrSubType),
            tallyLedgerName: getMaterialInSubTypeLedger(mrrSubType),
          } : {}),
          gateEntryId: editingEntry?.gateEntryId || linkedGateEntry?.id,
          gateEntryNo: editingEntry?.gateEntryNo || linkedGateEntry?.gateEntryNo,
          sourceGatePassId: editingEntry?.sourceGatePassId || linkedGateEntry?.sourceGatePassId,
          sourceGatePassNo: editingEntry?.sourceGatePassNo || linkedGateEntry?.sourceGatePassNo,
          timestamp: editingEntry?.timestamp || timestamp,
          entryEmailId: editingEntry?.entryEmailId || "system@lngrp.in",
          date,
          invoiceNo,
          narration: narration.trim(),
          invDate,
          supplierId,
          invoiceCurrency: normalizedInvoiceCurrency,
          exchangeRate: isUsdInvoice ? numericExchangeRate : undefined,
          totalInvoiceValue: submitSummary.totalInvoiceValue,
          totalInvoiceValueUsd: isUsdInvoice ? submitSummary.totalInvoiceValueUsd : undefined,
          totalActualValue: submitSummary.totalActualValue,
          totalActualValueUsd: isUsdInvoice ? submitSummary.totalActualValueUsd : undefined,
          totalCgst: submitSummary.totalCgst,
          totalSgst: submitSummary.totalSgst,
          totalIgst: submitSummary.totalIgst,
          totalInvoiceValueAfterGst: submitSummary.totalInvoiceValueAfterGst,
          insurance: submitSummary.insuranceValue,
          otherCharges: submitSummary.otherChargesValue,
          expenseCGST: submitSummary.expenseCGSTValue,
          expenseSGST: submitSummary.expenseSGSTValue,
          expenseIGST: submitSummary.expenseIGSTValue,
          roundOff: submitSummary.roundOffValue,
          ...(() => {
            if (isDirectService) return {};
            const kg = Math.round(Number(wastageKg || 0) * 1000) / 1000;
            const rate = Math.max(0, ...submitSummary.lines.map((line: any) => Number(line.invoiceRate ?? line.rate ?? 0) || 0));
            const value = Math.round(kg * rate * 100) / 100;
            const keepPosted = Boolean((editingEntry as any)?.wastageDebitTallySync);
            return { wastageKg: kg, wastageRate: kg > 0 ? rate : 0, wastageValue: kg > 0 ? value : 0, wastageDebitNote: kg > 0 ? "DN-W" : "", ...(keepPosted ? {} : { wastageDebitTallySync: "" }) };
          })(),
          tdsAmount: isDirectService ? normalizedTdsAmount : undefined,
          netSupplierPayable: isDirectService ? netSupplierPayable : undefined,
          totalAmount: submitSummary.totalAmount,
          lines: submitSummary.lines,
          status: editingEntry?.status || "Pending PH",
          updatedBy: "System User",
          updateTimestamp: timestamp,
          phTimestamp: editingEntry?.phTimestamp,
          phEmailId: editingEntry?.phEmailId,
          plant_head_remark: editingEntry?.plant_head_remark,
          accTimestamp: editingEntry?.accTimestamp,
          accEmailId: editingEntry?.accEmailId,
          accounts_remark: editingEntry?.accounts_remark,
          debitNote: editingEntry?.debitNote,
          debitNoteDate: editingEntry?.debitNoteDate,
          debitNoteAmount: editingEntry?.debitNoteAmount,
          mdTimestamp: editingEntry?.mdTimestamp,
          mdEmailId: editingEntry?.mdEmailId,
          md_approval_remark: editingEntry?.md_approval_remark,
          tallyTimestamp: editingEntry?.tallyTimestamp,
        };
        savedEntry = nextEntry;

        return editingEntry
          ? prev.map((entry) => (entry.id === editingEntry.id ? nextEntry : entry))
          : [...prev, nextEntry];
      });
      // The server gives a new MRR its real firm number (e.g. LNCB-2/MRR/26-27/04007);
      // the number made above is only temporary. Use the real one for the message, PDF and gate entry.
      const serverMrrNo = String(saveResult?.documentNo || "").trim();
      if (!editingEntry && serverMrrNo) {
        transactionNo = serverMrrNo;
        if (savedEntry) savedEntry = { ...(savedEntry as MaterialIn), transactionNo: serverMrrNo };
      }

      let savedPackingSlips = packingSlips.filter((row) => row.materialInId !== materialInId);
      if (mrrType === "Reel") {
        const newPackingSlips: MaterialInPackingSlip[] = Object.values(packingSlipDrafts)
          .flat()
          .map((slip) => ({
            id: slip.id,
            materialInId,
            materialLineId: slip.materialLineId,
            materialId: slip.materialId,
            supplierReelNo: slip.supplierReelNo || undefined,
            ourReelNo: slip.ourReelNo,
            weightKg: Number(slip.weightKg || 0),
            supplierPoNo: slip.supplierPoNo || undefined,
            ourPoId: slip.ourPoId || undefined,
            ourPoNo: slip.ourPoNo || undefined,
            updatedBy: "System User",
            updateTimestamp: timestamp,
          }));
        savedPackingSlips = newPackingSlips;

        if (newPackingSlips.length > 0) {
          await setPackingSlips((prev) => [
            ...prev.filter((row) => row.materialInId !== materialInId),
            ...newPackingSlips,
          ]);
        }
      } else if (editingEntry) {
        await setPackingSlips((prev) => prev.filter((row) => row.materialInId !== materialInId));
      }

      let whatsappResult: { status?: string; error?: string } = {};
      try {
        const whatsappResponse = await fetch(`/api/material-in/${encodeURIComponent(materialInId)}/whatsapp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getDataAuthHeaders(false) },
        });
        whatsappResult = await whatsappResponse.json().catch(() => ({}));
      } catch {
        whatsappResult = { status: "Failed" };
      }

      if (!editingEntry && linkedGateEntry) {
        await setGateEntries(
          gateEntries.map((entry) =>
            entry.id === linkedGateEntry.id
              ? {
                  ...entry,
                  mrrId: materialInId,
                  mrrDate: date,
                  mrrNo: transactionNo,
                  updateTimestamp: timestamp,
                }
              : entry
          )
        );
      }

      setInvoiceNo("");
      setInvDate("");
      setSupplierId("");
      setInvoiceCurrency("INR");
      setExchangeRate("");
      setMrrSubType("");
      setInsurance("");
      setOtherCharges("");
      setExpenseCGST("");
      setExpenseSGST("");
      setExpenseIGST("");
      setRoundOff("");
      setWastageKg("");
      setTdsAmount("");
      setLines([]);
      setPackingSlipDrafts({});
      setCurrentPoLineId("");
      setCurrentInvoiceRate("");
      const saveText = editingEntry ? `MRR updated: ${transactionNo}` : `MRR created with MRR No: ${transactionNo}`;
      if (whatsappResult.status === "Sent") alert(`${saveText}. MRR saved and WhatsApp message with PDF sent.`);
      else if (whatsappResult.status === "Not Configured") alert(`${saveText}. MRR saved, but no active MRR WhatsApp configuration was found.`);
      else if (whatsappResult.status === "Failed") alert(`${saveText}. MRR saved, but WhatsApp PDF delivery failed. It will retry automatically.`);
      else alert(`${saveText}. WhatsApp delivery is still processing and will retry automatically if needed.`);

      if (!editingEntry && savedEntry) {
        const shouldDownloadPdf = await confirm(
          `MRR created with MRR No: ${transactionNo}. Do you want to download the MRR PDF now?`
        );
        if (shouldDownloadPdf) {
          try {
            await downloadMaterialInPdf({
              mrr: savedEntry,
              materials,
              npdItems,
              services,
              suppliers,
              companies,
              setting: settings[0] || null,
              firms,
              packingSlips: savedPackingSlips,
            });
          } catch (pdfError) {
            console.error("Failed to download MRR PDF after create:", pdfError);
            alert("MRR saved, but PDF download failed.");
          }
        }
      }

      navigate("/material-receipt/approvals");
    } catch (err: any) {
      console.error("Failed to save Material In:", err);
      const message = String(err?.message || "");
      alert(message && !/^Failed to sync/i.test(message) ? message : "Failed to save Material In.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded shadow-sm border border-black text-black">
      <h2 className="text-xl font-bold text-black mb-6 uppercase tracking-tight border-b border-black pb-2">
        {isDirectService ? (editingEntry ? (String((editingEntry as any).gateEntryId || "").trim() ? "Edit Expense MRR" : "Edit Direct Service") : linkedGateEntry ? "Expense MRR" : "Direct Service") : editingEntry ? "Edit MRR" : "Material Receipt Report (MRR) Form"}
      </h2>
      <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col space-y-4">
        {linkedGateEntry ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded border border-emerald-700 bg-emerald-50 p-4">
            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black text-sm">Gate Entry No</label>
              <input type="text" value={linkedGateEntry.gateEntryNo || "Syncing..."} disabled className="border-2 border-emerald-700 rounded p-2 text-black bg-white font-semibold" />
            </div>
            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black text-sm">Supplier/Company</label>
              <input type="text" value={linkedSupplierName} disabled className="border-2 border-emerald-700 rounded p-2 text-black bg-white font-semibold" />
            </div>
            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black text-sm">Truck No</label>
              <input type="text" value={linkedGateEntry.truckNo || ""} disabled className="border-2 border-emerald-700 rounded p-2 text-black bg-white font-semibold" />
            </div>
            {linkedSourceGatePass ? (
              <div className="flex flex-col space-y-1 md:col-span-3">
                <label className="font-bold text-black text-sm">Linked Returnable Gate Pass</label>
                <input type="text" value={linkedSourceGatePass.gatePassNo || ""} disabled className="border-2 border-emerald-700 rounded p-2 text-black bg-white font-semibold" />
              </div>
            ) : null}
          </div>
        ) : null}

        {!editingEntry && !isServiceReturn ? (
          <div className="rounded border-2 border-indigo-700 bg-indigo-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-black uppercase text-indigo-800"><Wand2 size={20} /> AI Fetch MRR</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded border-2 border-black bg-white px-3 py-2 text-sm font-bold text-black hover:bg-slate-50">
                  <Upload size={16} /> Upload Invoice
                  <input type="file" multiple accept="image/*,.pdf" className="hidden" onChange={(e) => handleAiFileUpload(e.target.files)} />
                </label>
                {/* Shown only once an invoice file has been uploaded. */}
                {aiFiles.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleAiFetch}
                    disabled={isAiFetching}
                    className="inline-flex items-center gap-2 rounded bg-indigo-700 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
                  >
                    {isAiFetching ? <Spinner size={18} className="text-white" /> : <Wand2 size={16} />} Fetch From Invoice
                  </button>
                ) : null}
              </div>
            </div>

            {aiFiles.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {aiFiles.map((file) => (
                  <div key={file.id} className="inline-flex items-center gap-2 rounded border border-indigo-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">
                    <FileText size={14} /> {file.name}
                    <button type="button" onClick={() => setAiFiles((prev) => prev.filter((entry) => entry.id !== file.id))} className="text-slate-500 hover:text-red-600">
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {aiError ? <div className="rounded border border-red-400 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{aiError}</div> : null}

            {aiDraft ? (
              <div className="space-y-4 rounded border border-black bg-white p-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <div className="rounded border border-slate-300 p-3">
                    <div className="text-xs font-black uppercase text-slate-500">Supplier</div>
                    <div className="font-bold text-black">{aiDraft.supplierName || "-"}</div>
                    <div className={aiMatchedSupplier ? "text-xs font-bold text-emerald-700" : "text-xs font-bold text-red-700"}>
                      {aiMatchedSupplier ? `Matched: ${aiMatchedSupplier.name}` : "Supplier not found"}
                    </div>
                  </div>
                  <div className="rounded border border-slate-300 p-3">
                    <div className="text-xs font-black uppercase text-slate-500">Invoice</div>
                    <div className="font-bold text-black">{aiDraft.invoiceNo || "-"}</div>
                    <div className="text-xs font-bold text-slate-600">{normalizeAiDate(aiDraft.invoiceDate) || "Date not found"}</div>
                  </div>
                  <div className="rounded border border-slate-300 p-3">
                    <div className="text-xs font-black uppercase text-slate-500">MRR Type</div>
                    <div className="font-bold text-black">{aiSuggestedMrrType}</div>
                    <div className="text-xs font-bold text-slate-600">{normalizeInvoiceCurrency(aiDraft.invoiceCurrency)}</div>
                  </div>
                  <div className="rounded border border-slate-300 p-3">
                    <div className="text-xs font-black uppercase text-slate-500">Status</div>
                    <div className={aiCanSetData ? "flex items-center gap-1 font-bold text-emerald-700" : "flex items-center gap-1 font-bold text-amber-700"}>
                      {aiCanSetData ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
                      {aiCanSetData ? "Ready" : "Needs review"}
                    </div>
                  </div>
                </div>

                {missingAiLineMatches.length > 0 ? (
                  <div className="space-y-3 rounded border border-amber-700 bg-amber-50/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-black uppercase text-black">Missing Materials</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleCreateAllMissingMaterials}
                        disabled={savingQuickMaterialIndex !== null}
                        className="inline-flex items-center gap-2 rounded bg-emerald-800 px-4 py-2 text-xs font-black uppercase text-white hover:bg-emerald-900 disabled:opacity-50"
                      >
                        {savingQuickMaterialIndex === -1 ? <Spinner size={14} className="text-white" /> : <Plus size={14} />} Create All Missing
                      </button>
                    </div>
                    <div className="overflow-x-auto rounded border border-slate-700 bg-white">
                      <table className="w-full min-w-[1280px] table-fixed border-collapse bg-white text-xs">
                        <colgroup>
                          <col className="w-[18%]" />
                          <col className="w-[17%]" />
                          <col className="w-[7%]" />
                          <col className="w-[13%]" />
                          <col className="w-[7%]" />
                          <col className="w-[11%]" />
                          <col className="w-[8%]" />
                          <col className="w-[7%]" />
                          <col className="w-[6%]" />
                          <col className="w-[6%]" />
                        </colgroup>
                        <thead className="bg-slate-100">
                          <tr>
                            {["Invoice Item", "Reason", "Type", "Group", "UOM", "Original Color", "Size", "GSM", "BF", "Action"].map((heading) => (
                              <th key={heading} className="border border-slate-700 px-2 py-1.5 text-left text-[10px] font-black uppercase text-black">{heading}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {missingAiLineMatches.map((match) => {
                            const draft = normalizeQuickMaterialForm(getQuickMaterialDraft(match));
                            const errors = aiRowErrors[match.index] || {};
                            const isReelDraft = draft.type === "Reel";
                            const reelGroup = getReelMaterialGroup();
                            const errorText = (field: keyof QuickMaterialValidationErrors) => errors[field] ? <div className="mt-1 text-[10px] font-black uppercase text-red-700">{errors[field]}</div> : null;
                            return (
                              <tr key={`missing-${match.index}`} className="align-top">
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <div className="font-bold text-black">{match.line.itemName || "-"}</div>
                                  {match.line.poNo ? <div className="mt-1 text-[10px] font-semibold text-slate-600">PO: {match.line.poNo}</div> : null}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5 font-bold text-amber-900">
                                  {match.reason}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <Select
                                    options={[{ value: "Reel", label: "Reel" }, { value: "Other", label: "Other" }]}
                                    value={draft.type}
                                    onChange={(value) => { handleQuickMaterialTypeChange(match, value === "Reel" ? "Reel" : "Other"); clearAiRowError(match.index); }}
                                    placeholder="Type..."
                                  />
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  {isReelDraft ? (
                                    <div className="rounded border border-slate-300 bg-slate-100 px-2 py-1.5 font-bold text-slate-800">
                                      {reelGroup?.name || "Reel"}
                                    </div>
                                  ) : (
                                    <Select options={materialGroupOptions} value={draft.materialGroupId} onChange={(value) => { updateQuickMaterialDraft(match, { materialGroupId: value }); clearAiRowError(match.index, "materialGroupId"); }} placeholder="Group..." />
                                  )}
                                  {errorText("materialGroupId")}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  {isReelDraft ? (
                                    <div className="rounded border border-slate-300 bg-slate-100 px-2 py-1.5 font-bold text-slate-800">KG</div>
                                  ) : (
                                    <Select options={unitOptions.length ? unitOptions : [{ value: "KG", label: "KG" }, { value: "PCS", label: "PCS" }]} value={draft.uom} onChange={(value) => { updateQuickMaterialDraft(match, { uom: value }); clearAiRowError(match.index, "uom"); }} placeholder="UOM..." />
                                  )}
                                  {errorText("uom")}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <Select options={colorOptions} value={isReelDraft ? draft.color : ""} onChange={(value) => { updateQuickMaterialDraft(match, { color: value }); clearAiRowError(match.index, "color"); }} placeholder="Color..." disabled={!isReelDraft} />
                                  {isReelDraft ? errorText("color") : null}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <input type="number" min="0" step="0.01" value={isReelDraft ? draft.size : ""} disabled={!isReelDraft} onChange={(e) => { updateQuickMaterialDraft(match, { size: e.target.value }); clearAiRowError(match.index, "size"); }} className="h-8 w-full rounded border border-slate-300 px-2 py-1 text-xs text-black disabled:bg-slate-100" />
                                  {isReelDraft ? errorText("size") : null}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <input type="number" min="0" step="0.01" value={isReelDraft ? draft.gsm : ""} disabled={!isReelDraft} onChange={(e) => { updateQuickMaterialDraft(match, { gsm: e.target.value }); clearAiRowError(match.index, "gsm"); }} className="h-8 w-full rounded border border-slate-300 px-2 py-1 text-xs text-black disabled:bg-slate-100" />
                                  {isReelDraft ? errorText("gsm") : null}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <input type="number" min="0" step="0.01" value={isReelDraft ? draft.bf : ""} disabled={!isReelDraft} onChange={(e) => { updateQuickMaterialDraft(match, { bf: e.target.value }); clearAiRowError(match.index, "bf"); }} className="h-8 w-full rounded border border-slate-300 px-2 py-1 text-xs text-black disabled:bg-slate-100" />
                                  {isReelDraft ? errorText("bf") : null}
                                </td>
                                <td className="border border-slate-700 px-2 py-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCreateQuickMaterial(draft)}
                                    disabled={savingQuickMaterialIndex !== null}
                                    className="inline-flex h-8 items-center gap-1 rounded bg-emerald-800 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                                  >
                                    {savingQuickMaterialIndex === match.index ? <Spinner size={14} className="text-white" /> : <Plus size={14} />} Create
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
                {aiPoUpdateMessage ? (
                  <div className="rounded border border-emerald-700 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">
                    {aiPoUpdateMessage}
                  </div>
                ) : null}
                {aiHasPoItemUpdateCandidates ? (
                  <div className="space-y-3 rounded border border-blue-800 bg-blue-50/60 p-3">
                    <div>
                      <div className="text-sm font-black uppercase text-black">Update Existing PO Items</div>
                    </div>
                    <div className="overflow-x-auto rounded border border-slate-700 bg-white">
                      <table className="w-full min-w-[1120px] border-collapse bg-white text-xs">
                        <thead className="bg-slate-100">
                          <tr>
                            {["Invoice Item", "Qty", "UOM", "Inv Rate", "PO Item Name", "PO No", "PO Date", "Pending Qty", "PO Rate", "GST", "Target Delivery", "Action"].map((heading) => (
                              <th key={heading} className="border border-slate-700 px-2 py-2 text-left text-[10px] font-black uppercase text-black">{heading}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {aiPoItemUpdateCandidates.map((candidate) => {
                            const line = candidate.match.line;
                            const selectedRow = getAiPoSelectedRow(candidate.match.index);
                            const qty = Number(line.qty || 0);
                            const invoiceRate = Number(line.invoiceRate || 0);
                            const isUpdatingSelected = Boolean(selectedRow && updatingPoLineId === selectedRow.line.id);
                            return (
                              <tr key={`po-update-row-${candidate.match.index}`} className="align-top">
                                <td className="border border-slate-700 px-2 py-2 font-bold text-blue-900">{candidate.material.name}</td>
                                <td className="border border-slate-700 px-2 py-2 text-right font-bold text-black">{qty ? qty.toLocaleString() : "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-black">{line.uom || (candidate.material.type === "Reel" ? "KG" : candidate.material.uom || "-")}</td>
                                <td className="border border-slate-700 px-2 py-2 text-right text-black">{invoiceRate ? invoiceRate.toFixed(2) : "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 min-w-[260px] max-w-[300px]">
                                  <Select
                                    options={getAiPoDropdownOptions(candidate.match.index)}
                                    value={selectedAiPoLineIds[candidate.match.index] || ""}
                                    onChange={(value) =>
                                      setSelectedAiPoLineIds((prev) => {
                                        const next = { ...prev };
                                        if (value) next[candidate.match.index] = value;
                                        else delete next[candidate.match.index];
                                        return next;
                                      })
                                    }
                                    placeholder="Select PO item..."
                                    compact
                                    wrapLabels
                                    disabled={updatingPoLineId !== null}
                                  />
                                </td>
                                <td className="border border-slate-700 px-2 py-2 font-bold text-black">{selectedRow?.order.poNo || "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-black">{selectedRow?.order.poDate || "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-right font-bold text-black">{selectedRow ? selectedRow.pendingQty.toLocaleString() : "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-right text-black">{selectedRow ? Number(selectedRow.line.rate || 0).toFixed(2) : "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-right text-black">{selectedRow ? Number(selectedRow.line.gstRate || 0).toFixed(2) : "-"}</td>
                                <td className="border border-slate-700 px-2 py-2 text-black">{selectedRow?.line.targetDeliveryDate || "-"}</td>
                                <td className="border border-slate-700 px-2 py-2">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateSelectedAiPoItem(candidate)}
                                    disabled={updatingPoLineId !== null || !selectedRow}
                                    className="inline-flex items-center gap-1 rounded bg-blue-800 px-2 py-1.5 text-[10px] font-bold text-white hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {isUpdatingSelected ? <Spinner size={14} className="text-white" /> : null}
                                    Update
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={handleUpdateAllSelectedAiPoItems}
                        disabled={updatingPoLineId !== null || !aiPoItemUpdateCandidates.some((candidate) => getAiPoSelectedRow(candidate.match.index))}
                        className="inline-flex items-center gap-2 rounded bg-blue-900 px-4 py-2 text-xs font-black uppercase text-white hover:bg-blue-950 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Update All
                      </button>
                    </div>
                  </div>
                ) : null}
                {aiHasNoSameSupplierPoNotReceived ? (
                  <div className="rounded border border-amber-700 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">
                    No approved PO Not Received item found for this supplier.
                  </div>
                ) : null}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSetAiData}
                    disabled={!aiCanSetData}
                    className="rounded bg-black px-5 py-2 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Next / Set Data
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${isDirectService ? "lg:grid-cols-3" : ""}`}>
          <div className="flex flex-col space-y-1">
            <label className="font-bold text-black">
              Date <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
            />
          </div>
          {editingEntry ? (
            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black">MRR No</label>
              <input
                type="text"
                value={editingEntry.transactionNo || ""}
                disabled
                className="border-2 border-black rounded p-2 text-black bg-slate-50 w-full font-mono text-sm opacity-70"
              />
            </div>
          ) : null}
          {/* Each field in its own cell so the two columns line up. */}
          <div className="flex flex-col space-y-1">
            <label htmlFor="mrr-firm" className="font-bold text-black">
              {mrrType === "Reel" ? "Inventory Owner" : "Firm"} <span className="text-red-500">*</span>
            </label>
            <select id="mrr-firm" value={firmId} disabled={firmLocked || mrrType === "Reel" || firmChanging} onChange={(e) => { if (editingEntry && canMoveFirm) { void moveToFirm(e.target.value); return; } setFirmId(e.target.value); const firm = firms.find((item) => item.id === e.target.value); if (firm) setActiveFirm(firm); }} required className="w-full rounded border-2 border-black bg-white p-2 text-black focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100">
              <option value="">Select Firm...</option>
              {(mrrType === "Reel" ? firms.filter((firm) => firm.id === unitOneFirm?.id) : firms).map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
            </select>
            {editingEntry?.firmChangeNote ? <p className="whitespace-pre-line text-xs text-slate-600">{editingEntry.firmChangeNote}</p> : null}
          </div>
          {/* The Direct Service form's title already says Direct Service. */}
          {isDirectService ? null : (
          <div className={`flex flex-col space-y-1 ${linkedGateEntry?.purpose === "Returnable Receipt" ? "" : "md:col-span-2"}`}>
            <label className="font-bold text-black">
              MRR Type <span className="text-red-500">*</span>
            </label>
            {linkedGateEntry?.purpose === "Returnable Receipt" ? (
              <input value={isJobWorkReturn ? "Job Work Return" : "Service Return"} disabled className="border-2 border-black rounded p-2 text-black bg-slate-50 w-full font-semibold opacity-80" />
            ) : (
              // Material type as buttons so the selected type is clear at a glance.
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="MRR Type">
                {mrrTypeOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={mrrType === option.value}
                    onClick={() => { if (mrrType !== option.value) handleMrrTypeChange(option.value); }}
                    className={`rounded border-2 px-3 py-2 text-sm font-bold transition ${
                      mrrType === option.value
                        ? "border-indigo-700 bg-indigo-700 text-white"
                        : "border-black bg-white text-black hover:bg-slate-50"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          )}
          {mrrType === "Others" ? (
            <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">
                  Sub Type <span className="text-red-500">*</span>
                </label>
                <Select
                  options={MATERIAL_IN_SUB_TYPES.map((value) => ({ value, label: value }))}
                  value={mrrSubType}
                  onChange={setMrrSubType}
                  placeholder="Select Sub Type..."
                  required
                />
            </div>
          ) : null}
          <div className="flex flex-col space-y-1">
            <label className="font-bold text-black">Invoice Currency</label>
            <Select
              options={[{ value: "INR", label: "INR" }, { value: "USD", label: "USD" }]}
              value={normalizedInvoiceCurrency}
              onChange={handleInvoiceCurrencyChange}
            />
          </div>
          {isUsdInvoice ? (
            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black">
                Exchange Rate (1 USD in INR) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.0001"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value === "" ? "" : parseFloat(e.target.value))}
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
              />
            </div>
          ) : null}
          <div className="flex flex-col space-y-1">
            <label className="font-bold text-black">
              Invoice No <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
              required
              className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
            />
          </div>
          <div className="flex flex-col space-y-1">
            <label className="font-bold text-black">
              Invoice Date <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={invDate}
              onChange={(e) => setInvDate(e.target.value)}
              max={todayInputValue()}
              required
              className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
            />
          </div>
          <div className={`flex flex-col space-y-1 ${isDirectService ? ["md:col-span-2 lg:col-span-3", "md:col-span-2 lg:col-span-2", "md:col-span-2 lg:col-span-1"][(5 + (editingEntry ? 1 : 0) + (isUsdInvoice ? 1 : 0)) % 3] : "md:col-span-2"}`}>
            <label className="font-bold text-black">
              Party <span className="text-red-500">*</span>
            </label>
            {linkedGateEntry && canChangeParty ? (
              <Select options={supplierOptions} value={supplierId} onChange={(value) => { if (!partyChanging) void changeParty(value); }} required placeholder="Select Party..." />
            ) : canChangeNewParty ? (
              <Select options={supplierOptions} value={supplierId} onChange={(value) => { if (!partyChanging) void changeNewParty(value); }} required placeholder="Select Party..." />
            ) : linkedGateEntry ? (
              <input type="text" value={linkedSupplierName} disabled className="border-2 border-black rounded p-2 text-black bg-slate-50 w-full font-semibold opacity-80" />
            ) : (
              <Select options={supplierOptions} value={supplierId} onChange={setSupplierId} required placeholder="Select Party..." />
            )}
            {editingEntry?.partyChangeNote ? <p className="whitespace-pre-line text-xs text-slate-600">{editingEntry.partyChangeNote}</p> : null}
          </div>
        </div>

          {isDirectService ? ( /* 25-Dec-2026: Direct Service charges above the lines, like LNPI */
            <div className="mt-4 grid grid-cols-1 gap-4 rounded border border-black bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Insurance</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={insurance}
                  onChange={(e) => setInsurance(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Other Charges</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={otherCharges}
                  onChange={(e) => setOtherCharges(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense CGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseCGST}
                  onChange={(e) => handleExpenseCgstChange(e.target.value)}
                  disabled={!hasExpenseBase || isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense SGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseSGST}
                  onChange={(e) => handleExpenseSgstChange(e.target.value)}
                  disabled={!hasExpenseBase || isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense IGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseIGST}
                  onChange={(e) => handleExpenseIgstChange(e.target.value)}
                  disabled={!hasExpenseBase || !isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Round Off</label>
                <input
                  type="number"
                  step="0.01"
                  value={roundOff}
                  onChange={(e) => setRoundOff(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              {isDirectService ? (
                <div className="flex flex-col space-y-1">
                  <label className="font-bold text-black">TDS Deduction</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={tdsAmount}
                    onChange={(e) => setTdsAmount(e.target.value === "" ? "" : parseFloat(e.target.value))}
                    className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        <div className="mt-6 border-t border-black pt-4">
          <h3 className="text-lg font-bold text-black mb-4 uppercase">
            {isDirectService ? (linkedGateEntry ? "Add Expense" : "Direct Service Lines") : isJobWorkReturn ? "Job Work Return (job worker's bill)" : isServiceReturn ? "Service Return Lines" : isFgType ? "FG Items" : (mrrType === "Reel" ? "Reel Items" : "Line Items")}
          </h3>
          {!isDirectService ? (() => {
            const kg = Number(wastageKg || 0);
            const rate = Math.max(0, ...lines.map((line: any) => Number(line.invoiceRate ?? line.rate ?? 0) || 0));
            return <div className="mb-3 flex flex-wrap items-end gap-3 rounded border-2 border-amber-500 bg-amber-50 p-3">
              <label className="flex flex-col text-sm font-bold text-black">Wastage Weight (kg) <span className="text-[10px] font-semibold text-slate-600">Required – type 0 if none</span>
                <input type="number" min={0} step="any" required value={wastageKg} onChange={(e) => setWastageKg(e.target.value)} placeholder="Enter wastage" className={`mt-1 w-40 rounded border-2 p-2 text-right font-bold ${String(wastageKg).trim() === "" ? "border-red-500 bg-white" : "border-black bg-white"}`} />
              </label>
              {kg > 0 ? <div className="pb-2 text-sm font-bold text-red-700">Debit Note: {kg.toLocaleString("en-IN")} kg × ₹{rate.toLocaleString("en-IN", { maximumFractionDigits: 2 })} (highest invoice rate) = ₹{(kg * rate).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div> : String(wastageKg).trim() !== "" ? <div className="pb-2 text-sm font-semibold text-green-700">No wastage – no Debit Note.</div> : null}
            </div>;
          })() : null}
          <div className="flex flex-wrap gap-4 items-end mb-4 bg-slate-50 p-4 rounded border border-black">
            {mrrType === "FG Purchase" && !isServiceReturn && !isDirectService ? (
              <div className="flex flex-col space-y-1 w-full md:w-auto">
                <label className="text-sm font-bold text-black">Item Source <span className="text-red-600">*</span></label>
                <div className="flex gap-1" role="radiogroup" aria-label="Item Source">
                  {(["FG", "PHP", "PLATE"] as const).map((source) => (
                    <button
                      key={source}
                      type="button"
                      role="radio"
                      aria-checked={currentItemSource === source}
                      onClick={() => { if (currentItemSource !== source) { setCurrentItemSource(source); setCurrentItemId(""); setCurrentPoLineId(""); } }}
                      className={`h-[42px] rounded border-2 px-3 text-sm font-bold ${currentItemSource === source ? "border-indigo-700 bg-indigo-700 text-white" : "border-black bg-white text-black hover:bg-slate-50"}`}
                    >
                      {source === "PLATE" ? "Plate" : source}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className={`flex flex-col space-y-1 w-full ${isDirectService ? "md:min-w-[280px] md:flex-1" : "md:w-80"}`}>
              <div className="flex items-center justify-between gap-2">
                <label className="text-sm font-bold text-black">
                  {activeItemLabel} <span className="text-red-600">*</span>
                </label>
                {isDirectService ? (
                  <button
                    type="button"
                    onClick={() => { setNewServiceName(""); setNewServiceOpen(true); }}
                    title="Add a new expense to the Expenses master. Its name is used as the Tally ledger name."
                    className="inline-flex items-center gap-1 rounded border border-black bg-white px-2 py-0.5 text-xs font-bold text-black hover:bg-slate-100"
                  >
                    <Plus size={13} /> {linkedGateEntry ? "New Expense" : "New Service"}
                  </button>
                ) : null}
                {canAddNewMaterial ? (
                  <button
                    type="button"
                    onClick={openNewMaterial}
                    title="Add a new material to the Material Master (opens in a new tab; this form stays as it is)"
                    className="inline-flex items-center gap-1 rounded border border-black bg-white px-2 py-0.5 text-xs font-bold text-black hover:bg-slate-100"
                  >
                    <Plus size={13} /> New Material
                  </button>
                ) : null}
              </div>
              {newServiceOpen ? (
                <div className="mt-1 flex flex-col gap-2 rounded border-2 border-indigo-600 bg-white p-2">
                  <input
                    autoFocus
                    value={newServiceName}
                    onChange={(e) => setNewServiceName(e.target.value.slice(0, 200))}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveNewService(); } if (e.key === "Escape") setNewServiceOpen(false); }}
                    placeholder="New expense name (same as the Tally ledger)"
                    className="w-full rounded border-2 border-black bg-yellow-50 p-[6px] text-black focus:border-indigo-600 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setNewServiceOpen(false)} className="rounded border border-black px-3 py-1 text-xs font-bold">Cancel</button>
                    <button type="button" disabled={savingNewService || !newServiceName.trim()} onClick={() => void saveNewService()} className="rounded bg-indigo-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-50">{savingNewService ? "Saving..." : "Save & select"}</button>
                  </div>
                </div>
              ) : null}
              <Select key={`${activeItemSelectKey}-${currentItemSource}`} options={activeItemOptions} value={currentItemId} onChange={setCurrentItemId} placeholder={activeItemPlaceholder} />
            </div>
            {isServiceReturn ? (
              <div className="flex flex-col space-y-1 w-full md:w-80">
                <label className="text-sm font-bold text-black">Returned Item <span className="text-red-600">*</span></label>
                <Select
                  options={pendingGatePassLines.map((line) => ({
                    value: line.id,
                    label: `${line.itemDescription || line.itemName} | Pending ${Number(line.pendingQty || 0).toLocaleString()} ${line.uom || ""}`.trim(),
                  }))}
                  value={currentSourceGatePassLineId}
                  onChange={setCurrentSourceGatePassLineId}
                  placeholder="Select returned item..."
                />
              </div>
            ) : null}
            {mrrType === "Others" || isFgType ? (
              <div className="flex flex-col space-y-1 w-full md:w-24">
                <label className="text-sm font-bold text-black">{isServiceReturn ? "Return Qty" : isFgType ? "Item Receipt" : "Invoice Qty"}</label>
                <input
                  type="number"
                  value={(isFgType ? currentReceiptQty : currentQty) || ""}
                  onChange={(e) => {
                    const val = e.target.value === "" ? "" : parseFloat(e.target.value);
                    if (isFgType) setCurrentReceiptQty(val);
                    else setCurrentQty(val);
                  }}
                  className="border-2 border-black rounded p-[6px] text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 bg-white"
                />
              </div>
            ) : null}
            {isServiceReturn ? (
              <div className="flex flex-col space-y-1 w-full md:w-24">
                <label className="text-sm font-bold text-black">Return Qty</label>
                <input
                  type="number"
                  value={currentQty || ""}
                  onChange={(e) => setCurrentQty(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-[6px] text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 bg-white"
                />
              </div>
            ) : null}
            {showPoLineSelection ? (
              <div className="flex flex-col space-y-1 w-full md:w-80">
                <label className="text-sm font-bold text-black">
                  Our PO No. {isPoRequired ? <span className="text-red-600">*</span> : null}
                </label>
                {othersPoRequiredByValue && !isPoMandatoryForCurrentMrrType ? <span className="text-xs font-semibold text-red-600">PO required – invoice value above ₹10,000</span> : null}
                <Select
                  options={currentItemId ? getApprovedPoOptionsForMaterial(currentItemId, isFgType ? currentItemSource : undefined) : []}
                  value={currentPoLineId}
                  onChange={handleCurrentPoLineChange}
                  placeholder="Select PO line..."
                />
              </div>
            ) : null}
            <div className={`flex flex-col space-y-1 w-full ${isDirectService ? "md:w-48" : "md:w-24"}`}>
              <label className="text-sm font-bold text-black whitespace-nowrap">{isDirectService ? `${linkedGateEntry ? "Expense" : "Service"} Amount (${isUsdInvoice ? "USD" : "INR"})` : isUsdInvoice ? "Invoice Rate (USD)" : "Invoice Rate (INR)"}</label>
              <input
                type="number"
                value={currentInvoiceRate || ""}
                onChange={(e) => setCurrentInvoiceRate(e.target.value === "" ? "" : parseFloat(e.target.value))}
                step={isUsdInvoice ? "0.0001" : "0.01"}
                className="border-2 border-black rounded p-[6px] text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 bg-white"
              />
            </div>
            <button type="button" onClick={handleAddLine} className="bg-black text-white p-[10px] rounded hover:bg-slate-800 transition">
              <Plus size={20} />
            </button>
          </div>

          {lines.length > 0 ? (
            <div className="space-y-4">
              <div className="overflow-x-auto shadow-sm rounded border border-black">
                <table className="min-w-full divide-y divide-black border-collapse border border-black">
                  <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
                    <tr className="divide-x divide-black">
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">{isDirectService ? (linkedGateEntry ? "Expense" : "Service") : isServiceReturn ? "Service" : isFgType ? "Item" : "Material"}</th>
                      {isServiceReturn ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Returned Item</th> : null}
                      {showPoLineSelection ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Our PO No.</th> : null}
                      {showPoLineSelection ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">PO Rate</th> : null}
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">{isDirectService ? "Quantity" : isJobWorkReturn ? "Billed Qty" : isServiceReturn ? "Return Qty" : isFgType ? "Item Receipt" : "Invoice Qty"}</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">{isDirectService ? `${linkedGateEntry ? "Expense" : "Service"} Amount (${isUsdInvoice ? "USD" : "INR"})` : isUsdInvoice ? "Invoice Rate (USD)" : "Invoice Rate (INR)"}</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">GST %</th>
                      {isDirectService ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Claim GST?</th> : null}
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Pre-GST Invoice Value (INR)</th>
                      {!isInterState ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">CGST %</th> : null}
                      {!isInterState ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">SGST %</th> : null}
                      {isInterState ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">IGST %</th> : null}
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">{isJobWorkReturn ? "Returned Qty" : isServiceReturn ? "Accepted Qty" : "Kanta Weight"}</th>
                      {isJobWorkReturn ? <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Pending / Status</th> : null}
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">UOM</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-black uppercase border border-black">Item Value</th>
                      <th className="px-4 py-3 text-right border border-black"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black bg-white">
                    {lines.map((line) => {
                      const materialName = getLineDisplayName(line);
                      return (
                        <tr key={line.id} className="divide-x divide-black">
                          <td className="px-4 py-3 text-sm text-black border border-black min-w-[220px]">
                            {isServiceReturn ? (
                              <Select
                                options={serviceOptions}
                                value={line.serviceId || line.itemId || ""}
                                onChange={(value) => updateLine(line.id, { itemId: value, serviceId: value })}
                                placeholder="Select Service..."
                              />
                            ) : (() => {
                              const itemOptions = editingEntry ? getLineItemOptions(line) : null;
                              if (!itemOptions) return materialName;
                              return (
                                <Select
                                  options={itemOptions}
                                  value={line.itemId || ""}
                                  onChange={(value) => changeLineItem(line, value)}
                                  placeholder="Select Material..."
                                />
                              );
                            })()}
                          </td>
                          {isServiceReturn ? <td className="px-4 py-3 text-sm text-black border border-black">{isJobWorkReturn && linkedSourceGatePass?.jobNo ? <div className="text-xs font-black text-indigo-800">Job {linkedSourceGatePass.jobNo}</div> : null}{line.sourceGatePassItemDescription || "-"}</td> : null}
                          {showPoLineSelection ? (
                            <td className="px-4 py-3 text-sm text-black border border-black min-w-[220px]">
                              <Select
                                options={[{ value: "", label: "No PO" }, ...getApprovedPoOptionsForMaterial(line.itemId, line.itemSource)]}
                                value={line.poLineId || ""}
                                onChange={(value) => updateLine(line.id, value ? { poLineId: value } : { poLineId: "", poRate: 0 })}
                                placeholder="Select PO line..."
                              />
                            </td>
                          ) : null}
                          {showPoLineSelection ? (
                            <td className="px-4 py-3 text-sm text-black border border-black">{Number(line.poRate || 0).toFixed(2)}</td>
                          ) : null}
                          <td className="px-4 py-3 text-sm text-black border border-black">
                            {isDirectService ? "1" : mrrType === "Reel" ? Number(line.invoiceQty || 0).toFixed(2) : (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={(line.invoiceQty ?? line.qty) === 0 ? "" : (line.invoiceQty ?? line.qty)}
                                onChange={(e) => updateLine(line.id, { invoiceQty: Number(e.target.value || 0) })}
                                className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                              />
                            )}
                          </td>
                          <td className="px-4 py-3 text-sm text-black border border-black">
                            <input
                              type="number"
                              min="0"
                              step={isUsdInvoice ? "0.0001" : "0.01"}
                              value={isUsdInvoice
                                ? (Number(line.invoiceRateUsd || 0) === 0 ? "" : line.invoiceRateUsd)
                                : ((line.invoiceRate ?? line.rate) === 0 ? "" : (line.invoiceRate ?? line.rate))}
                              onChange={(e) => updateLine(line.id, isUsdInvoice ? { invoiceRateUsd: Number(e.target.value || 0) } : { invoiceRate: Number(e.target.value || 0) })}
                              className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                            />
                          </td>
                          <td className="px-4 py-3 text-sm text-black border border-black min-w-[220px]">
                            <Select
                              options={gstRateOptions}
                              value={String(Number(line.gstRate || 0))}
                              onChange={(value) => isDirectService
                                ? updateDirectServiceGstRate(line.id, value)
                                : updateLine(line.id, { gstRate: Number(value || 0) })}
                              placeholder="Select GST..."
                            />
                          </td>
                          {isDirectService ? (
                            <td className="px-4 py-3 text-sm text-black border border-black min-w-[170px]">
                              {Number(line.gstRate || 0) > 0 ? (
                                <select
                                  value={line.gstClaimable === "No" ? "No" : "Yes"}
                                  onChange={(e) => setLines((prev) => prev.map((row) => row.id === line.id ? { ...row, gstClaimable: e.target.value === "No" ? "No" : "Yes" } : row))}
                                  className="w-full rounded border-2 border-black bg-yellow-50 px-2 py-1 text-xs font-bold"
                                >
                                  <option value="Yes">Yes – Input GST</option>
                                  <option value="No">No – add to expense</option>
                                </select>
                              ) : <span className="text-xs text-slate-500">No GST</span>}
                            </td>
                          ) : null}
                          <td className="px-4 py-3 text-sm font-medium text-black border border-black">{Number(line.invoiceValue || 0).toFixed(2)}</td>
                          {!isInterState ? (
                            <td className="px-4 py-3 text-sm text-black border border-black">
                              <input type="number" min="0" step="0.01" value={Number(line.cgstRate || 0) > 0 ? line.cgstRate : ""} readOnly disabled className="w-20 rounded border border-slate-300 bg-slate-100 px-2 py-1 text-sm text-slate-600 cursor-not-allowed" />
                            </td>
                          ) : null}
                          {!isInterState ? (
                            <td className="px-4 py-3 text-sm text-black border border-black">
                              <input type="number" min="0" step="0.01" value={Number(line.sgstRate || 0) > 0 ? line.sgstRate : ""} readOnly disabled className="w-20 rounded border border-slate-300 bg-slate-100 px-2 py-1 text-sm text-slate-600 cursor-not-allowed" />
                            </td>
                          ) : null}
                          {isInterState ? (
                            <td className="px-4 py-3 text-sm text-black border border-black">
                              {isDirectService ? "0" : <input type="number" min="0" step="0.01" value={Number(line.igstRate || 0) > 0 ? line.igstRate : ""} onChange={(e) => updateLine(line.id, { igstRate: Number(e.target.value || 0) })} className="w-20 rounded border border-slate-300 px-2 py-1 text-sm" />}
                            </td>
                          ) : null}
                          <td className="px-4 py-3 text-sm text-black border border-black">
                            {isDirectService ? "1" : (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={(line.actualQty ?? line.qty) === 0 ? "" : (line.actualQty ?? line.qty)}
                                onChange={(e) => updateLine(line.id, { actualQty: Number(e.target.value || 0) })}
                                className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                              />
                            )}
                          </td>
                          {isJobWorkReturn ? (() => {
                            const pending = Number(pendingGatePassLines.find((entry) => entry.id === line.sourceGatePassLineId)?.pendingQty || 0);
                            const returned = Number(line.actualQty ?? line.qty ?? 0);
                            const short = Math.max(0, Math.round((pending - returned) * 100) / 100);
                            return (
                              <td className="px-4 py-3 text-sm text-black border border-black min-w-[170px]">
                                <div className="text-xs font-semibold text-slate-600">Pending: {pending.toLocaleString("en-IN")}</div>
                                {short > 0 ? (
                                  <select
                                    value={line.jobWorkStatus || ""}
                                    onChange={(e) => updateLine(line.id, { jobWorkStatus: (e.target.value || undefined) as MaterialLine["jobWorkStatus"] })}
                                    className={`mt-1 w-full rounded border px-2 py-1 text-xs font-bold ${line.jobWorkStatus ? "border-slate-400" : "border-red-600 bg-red-50"}`}
                                  >
                                    <option value="">Short {short.toLocaleString("en-IN")} – choose…</option>
                                    <option value="In Progress">In Progress (more coming)</option>
                                    <option value="Complete">Complete (close the pass)</option>
                                  </select>
                                ) : <div className="mt-1 text-xs font-black text-emerald-700">Complete</div>}
                              </td>
                            );
                          })() : null}
                          <td className="px-4 py-3 text-sm text-black border border-black">{line.uom}</td>
                          <td className="px-4 py-3 text-sm font-medium text-black border border-black">{Number(line.actualValue || line.value || 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-right border border-black">
                            <button type="button" onClick={() => handleRemoveLine(line.id)} className="text-red-600 hover:text-red-800">
                              <Trash2 size={18} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {mrrType === "Reel"
                ? lines.map((line) => {
                    const slipRows = packingSlipDrafts[line.id] || [];
                    const poOptions = getApprovedPoOptionsForMaterial(line.itemId);
                    return (
                      <div key={line.id} className="rounded border border-black bg-white p-4">
                        <div className="mb-3 flex items-center justify-between gap-4 border-b border-black pb-2">
                          <div>
                            <h4 className="font-bold text-black uppercase tracking-tight">{getMaterial(line.itemId)?.name || "Reel Material"}</h4>
                            <div className="flex gap-4 text-xs font-bold mt-1">
                                {isUsdInvoice ? (
                                  <span className="text-indigo-600 uppercase">Invoice Rate: USD {Number(line.invoiceRateUsd || 0).toFixed(4)} | INR {Number(line.invoiceRate || 0).toFixed(2)}</span>
                                ) : (
                                  <span className="text-indigo-600 uppercase">Invoice Rate: {Number(line.invoiceRate || 0).toFixed(2)}</span>
                                )}
                                <span className="text-amber-700 uppercase">PO Rate: {Number(line.poRate || 0).toFixed(2)}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleAddPackingSlip(line)}
                              className="inline-flex items-center gap-2 rounded bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700 transition"
                            >
                              <Plus size={16} /> Add Reel
                            </button>
                          </div>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="min-w-full border-collapse border border-black">
                            <thead className="sticky top-0 z-30 bg-slate-100">
                              <tr>
                                {["Supplier Reel No.", "Our Reel No.", "Weight (KG)", "Supplier PO No.", isPoRequired ? "Our PO No. *" : "Our PO No.", "Action"].map((heading) => (
                                  <th key={heading} className="border border-black px-3 py-2 text-left text-xs font-bold uppercase text-black">
                                    {heading}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {slipRows.length === 0 ? (
                                <tr>
                                  <td colSpan={6} className="border border-black px-4 py-6 text-center text-sm text-slate-500">
                                    No reels added yet.
                                  </td>
                                </tr>
                              ) : (
                                slipRows.map((slip) => (
                                  <tr key={slip.id}>
                                    <td className="border border-black px-3 py-2">
                                      <input
                                        value={slip.supplierReelNo}
                                        onChange={(e) => updatePackingSlip(line.id, slip.id, { supplierReelNo: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                                      />
                                    </td>
                                    <td className="border border-black px-3 py-2">
                                      <input
                                        value={slip.ourReelNo}
                                        readOnly
                                        className="w-full rounded border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-semibold text-black"
                                      />
                                    </td>
                                    <td className="border border-black px-3 py-2">
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={slip.weightKg}
                                        onChange={(e) => updatePackingSlip(line.id, slip.id, { weightKg: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                                      />
                                    </td>
                                    <td className="border border-black px-3 py-2">
                                      <input
                                        value={slip.supplierPoNo}
                                        onChange={(e) => updatePackingSlip(line.id, slip.id, { supplierPoNo: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                                      />
                                    </td>
                                    <td className="border border-black px-3 py-2 min-w-[220px]">
                                      <Select
                                        options={[{ value: "", label: "No PO" }, ...poOptions]}
                                        value={slip.ourPoId}
                                        onChange={(value) => {
                                          const selectedOption = poOptions.find((option) => option.value === value);
                                          updatePackingSlip(line.id, slip.id, {
                                            ourPoId: value,
                                            ourPoNo: value ? selectedOption?.label || "" : "",
                                          });
                                        }}
                                        placeholder="Select PO..."
                                      />
                                    </td>
                                    <td className="border border-black px-3 py-2 text-right">
                                      <button type="button" onClick={() => removePackingSlip(line.id, slip.id)} className="text-red-600 hover:text-red-800">
                                        <Trash2 size={16} />
                                      </button>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })
                : null}
            </div>
          ) : null}
          {/* Narration: below the item table; goes to Tally as the voucher narration. */}
          <div className="mt-4 flex flex-col space-y-1">
            <label className="font-bold text-black">Narration</label>
            <textarea
              value={narration}
              onChange={(e) => setNarration(e.target.value.slice(0, 1000))}
              rows={2}
              placeholder="Optional. Goes to Tally as the voucher narration."
              className="w-full rounded border-2 border-black bg-yellow-50 p-2 text-black focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
            />
          </div>
          {/* Charges and deductions: shown once at least one item line is added. */}
          {lines.length > 0 && !isDirectService ? (
            <div className="mt-4 grid grid-cols-1 gap-4 rounded border border-black bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Insurance</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={insurance}
                  onChange={(e) => setInsurance(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Other Charges</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={otherCharges}
                  onChange={(e) => setOtherCharges(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense CGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseCGST}
                  onChange={(e) => handleExpenseCgstChange(e.target.value)}
                  disabled={!hasExpenseBase || isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense SGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseSGST}
                  onChange={(e) => handleExpenseSgstChange(e.target.value)}
                  disabled={!hasExpenseBase || isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Expense IGST</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={expenseIGST}
                  onChange={(e) => handleExpenseIgstChange(e.target.value)}
                  disabled={!hasExpenseBase || !isInterState}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black">Round Off</label>
                <input
                  type="number"
                  step="0.01"
                  value={roundOff}
                  onChange={(e) => setRoundOff(e.target.value === "" ? "" : parseFloat(e.target.value))}
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                />
              </div>
              {isDirectService ? (
                <div className="flex flex-col space-y-1">
                  <label className="font-bold text-black">TDS Deduction</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={tdsAmount}
                    onChange={(e) => setTdsAmount(e.target.value === "" ? "" : parseFloat(e.target.value))}
                    className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors bg-white w-full"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {/* Summary: only lines with a value; key totals larger. */}
          <div className="mt-4 ml-auto w-full max-w-md space-y-1 rounded border border-black bg-white p-4 text-sm font-bold text-black">
            {isUsdInvoice ? (
              <>
                <SummaryLine label="Invoice Currency" value="USD" />
                <SummaryLine label="Exchange Rate" value={numericExchangeRate.toLocaleString(undefined, { maximumFractionDigits: 4 })} />
                <SummaryLine label="Pre-GST Invoice Value (USD)" value={`USD ${totalInvoiceValueUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`} />
                <SummaryLine label="Item Value (USD)" value={`USD ${totalActualValueUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`} />
              </>
            ) : null}
            <SummaryLine label="Pre-GST Invoice Value" amount={totalInvoiceValue} tone="text-amber-700" strong />
            <SummaryLine label="CGST" amount={totalCgst} />
            <SummaryLine label="SGST" amount={totalSgst} />
            <SummaryLine label="IGST" amount={totalIgst} />
            <SummaryLine label="Post-GST Invoice Value" amount={totalInvoiceValueAfterGst} tone="text-amber-700" strong />
            <SummaryLine label="Item Value" amount={totalActualValue} tone="text-indigo-700" strong />
            <SummaryLine label="Insurance" amount={insuranceValue} />
            <SummaryLine label="Other Charges" amount={otherChargesValue} />
            <SummaryLine label="Expense CGST" amount={expenseCGSTValue} />
            <SummaryLine label="Expense SGST" amount={expenseSGSTValue} />
            <SummaryLine label="Expense IGST" amount={expenseIGSTValue} />
            <SummaryLine label="Round Off" amount={roundOffValue} />
            <SummaryLine label="Gross Total Amount" amount={totalAmount} tone="text-emerald-700" strong always />
            {isDirectService ? (
              <>
                <SummaryLine label="TDS Deduction" amount={displayTdsAmount} tone="text-rose-700" />
                <SummaryLine label="Net Supplier Payable" amount={displayNetSupplierPayable} tone="text-indigo-700" strong always />
              </>
            ) : null}
          </div>
        </div>

        <div className="pt-4 flex justify-end gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="px-6 py-3 rounded font-bold border-2 border-black text-black hover:bg-slate-50 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting || lines.length === 0}
            onClick={() => {
              // Run the browser's required-field checks first, then show the preview.
              if (formRef.current && !formRef.current.reportValidity()) return;
              void openMrrPreview();
            }}
            className="flex items-center justify-center min-w-[150px] bg-indigo-600 text-white px-6 py-3 rounded font-bold hover:bg-indigo-700 transition disabled:opacity-50"
          >
            {isSubmitting ? <Spinner size={24} className="text-white" /> : editingEntry ? "Preview & Update" : "Preview & Save"}
          </button>
        </div>

        {showPreview ? (
          <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="MRR preview">
            <div className="w-full max-w-5xl rounded-lg border-2 border-black bg-white shadow-xl">
              <div className="flex items-center justify-between border-b-2 border-black px-4 py-3">
                <h3 className="text-lg font-black uppercase tracking-tight text-black">MRR Preview</h3>
                <button type="button" onClick={closeMrrPreview} className="rounded border-2 border-black px-3 py-1 text-xs font-bold hover:bg-slate-100">Close</button>
              </div>
              <div className="px-4 pt-4">
                {previewPdfUrl ? (
                  <>
                    <iframe title="MRR PDF preview" src={previewPdfUrl} className="hidden h-[70vh] w-full rounded border-2 border-black bg-slate-100 md:block" />
                    <a href={previewPdfUrl} target="_blank" rel="noreferrer" className="inline-flex items-center rounded border-2 border-black px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-100 md:mt-2">Open PDF preview in a new tab</a>
                  </>
                ) : previewPdfError ? (
                  <div className="rounded border-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">{previewPdfError}</div>
                ) : (
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-600"><Spinner size={18} /> Preparing the MRR PDF…</div>
                )}
              </div>
              <div className={`space-y-4 p-4 ${previewPdfUrl ? "md:hidden" : ""}`}>
                <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ["Firm", selectedFirm?.firmName || "-"],
                    ["MRR Type", `${mrrTypeLabel(mrrType, { gateEntryId: linkedGateEntry?.id || (editingEntry as any)?.gateEntryId || "" }) || "-"}${mrrSubType ? ` / ${mrrSubType}` : ""}`],
                    ["MRR Date", date ? formatDate(date) : "-"],
                    ["Supplier", getPartyName(supplierId) || "-"],
                    ["Invoice No", invoiceNo || "-"],
                    ["Invoice Date", invDate ? formatDate(invDate) : "-"],
                    ...(narration.trim() ? [["Narration", narration.trim()]] : []),
                    ...(linkedGateEntry ? [["Gate Entry", String(linkedGateEntry.gateEntryNo || "-")]] : []),
                    ...(isUsdInvoice ? [["Currency", `USD @ ${numericExchangeRate}`]] : []),
                  ].map(([label, value]) => (
                    <div key={label} className="flex gap-2"><span className="w-28 shrink-0 font-bold text-slate-600">{label}</span><span className="min-w-0 break-words font-bold text-black">{value}</span></div>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] border-collapse text-sm">
                    <thead>
                      <tr className="bg-indigo-700 text-left text-xs font-bold uppercase text-white">
                        {["#", "Item", "PO No", "Inv Qty", "Actual Qty", "UOM", "Rate", "Value", "GST %", "Reels"].map((heading) => <th key={heading} className="border border-black px-2 py-2">{heading}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => {
                        const reels = packingSlipDrafts[line.id] || [];
                        const reelWeight = reels.reduce((sum, reel) => sum + Number(reel.weightKg || 0), 0);
                        const rate = Number(line.invoiceRate ?? line.rate ?? 0);
                        const lineValue = Number(line.value ?? Number(line.invoiceQty || line.qty || 0) * rate);
                        const qtyMismatch = mrrType === "Reel" && reels.length > 0 && Math.abs(reelWeight - Number(line.actualQty ?? line.qty ?? 0)) > 0.01;
                        return (
                          <tr key={line.id}>
                            <td className="border border-black px-2 py-1.5">{index + 1}</td>
                            <td className="border border-black px-2 py-1.5 font-bold">{line.itemName || line.serviceName || "-"}</td>
                            <td className="border border-black px-2 py-1.5 whitespace-nowrap">{line.poNo || "-"}</td>
                            <td className="border border-black px-2 py-1.5 text-right">{Number(line.invoiceQty ?? line.qty ?? 0).toLocaleString()}</td>
                            <td className="border border-black px-2 py-1.5 text-right">{Number(line.actualQty ?? line.qty ?? 0).toLocaleString()}</td>
                            <td className="border border-black px-2 py-1.5">{line.uom || "-"}</td>
                            <td className="border border-black px-2 py-1.5 text-right">{rate.toFixed(2)}</td>
                            <td className="border border-black px-2 py-1.5 text-right font-bold">{lineValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="border border-black px-2 py-1.5 text-right">{Number(line.gstRate || 0)}</td>
                            <td className={`border border-black px-2 py-1.5 text-right ${qtyMismatch ? "bg-red-50 font-bold text-red-700" : ""}`} title={qtyMismatch ? "Reel weights do not add up to the actual qty" : undefined}>
                              {mrrType === "Reel" ? `${reels.length} / ${reelWeight.toLocaleString()} kg` : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="ml-auto w-full max-w-md space-y-1 rounded border border-black bg-white p-3 text-sm font-bold text-black">
                  <SummaryLine label="Pre-GST Invoice Value" amount={totalInvoiceValue} tone="text-amber-700" strong />
                  <SummaryLine label="CGST" amount={totalCgst} />
                  <SummaryLine label="SGST" amount={totalSgst} />
                  <SummaryLine label="IGST" amount={totalIgst} />
                  <SummaryLine label="Insurance" amount={insuranceValue} />
                  <SummaryLine label="Other Charges" amount={otherChargesValue} />
                  <SummaryLine label="Expense CGST" amount={expenseCGSTValue} />
                  <SummaryLine label="Expense SGST" amount={expenseSGSTValue} />
                  <SummaryLine label="Expense IGST" amount={expenseIGSTValue} />
                  <SummaryLine label="Round Off" amount={roundOffValue} />
                  <SummaryLine label="Gross Total Amount" amount={totalAmount} tone="text-emerald-700" strong always />
                  {isDirectService ? <SummaryLine label="Net Supplier Payable" amount={displayNetSupplierPayable} tone="text-indigo-700" strong always /> : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-3 border-t-2 border-black px-4 py-3">
                <label className={`mr-auto flex cursor-pointer items-center gap-2 rounded border-2 px-3 py-2 text-sm font-black ${previewChecked ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-amber-500 bg-amber-50 text-amber-900"}`}>
                  <input type="checkbox" checked={previewChecked} onChange={(e) => setPreviewChecked(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
                  Checked &amp; Found Correct
                </label>
                <button type="button" onClick={closeMrrPreview} className="rounded border-2 border-black px-5 py-2 font-bold text-black hover:bg-slate-50">Back to Edit</button>
                <button
                  type="button"
                  disabled={isSubmitting || !previewChecked}
                  title={previewChecked ? undefined : "Tick Checked & Found Correct first"}
                  onClick={() => { previewConfirmedRef.current = true; closeMrrPreview(); formRef.current?.requestSubmit(); }}
                  className="min-w-[160px] rounded bg-indigo-600 px-5 py-2 font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {editingEntry ? "Confirm & Update" : "Confirm & Save"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

      </form>
    </div>
  );
}

// Today's date as YYYY-MM-DD (local), for "not in the future" date limits.
function todayInputValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// One summary line; hidden when its amount is zero unless "always".
function SummaryLine({
  label,
  amount,
  value,
  tone = "text-slate-700",
  strong = false,
  always = false,
}: {
  label: string;
  amount?: number;
  value?: string;
  tone?: string;
  strong?: boolean;
  always?: boolean;
}) {
  if (value === undefined && !always && !Number(amount || 0)) return null;
  const shown = value ?? Number(amount || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? "text-base" : "text-sm"}`}>
      <span className={strong ? "font-black" : "font-semibold text-slate-600"}>{label}</span>
      <span className={`${tone} ${strong ? "text-lg font-black" : "font-bold"} tabular-nums`}>{shown}</span>
    </div>
  );
}
