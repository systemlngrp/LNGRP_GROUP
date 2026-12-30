import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { MrrCfoEditButton, MrrCfoEditDialog, MrrEditHistoryButton, canCfoEditMrr, isCfoUser } from "../components/MrrCfoEdit";
import { useData } from "../hooks/useData";
import { Company, Firm, Material, MaterialIn, MaterialInPackingSlip, Service, Supplier, Setting } from "../types";
import { formatDate } from "../lib/serial";
import { cn } from "../lib/utils";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import * as XLSX from "xlsx";
import { BarChart3, Search, ChevronRight, ChevronDown, Download, QrCode, Check, MessageSquareText, X, Building2, UserPen } from "lucide-react";
import { requestFirmChange, firmChangeMessage } from "../lib/firmChange";
import { requestPartyChange, partyChangeMessage } from "../lib/partyChange";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { SortHeader } from "../lib/tableSort";
import { Spinner } from "../components/Spinner";
import { useNpdItemNames } from "../hooks/useNpdItems";
import { downloadMaterialInPdf } from "../lib/materialInPdf";
import { downloadMrrReelLabelsPdf } from "../lib/mrrReelLabelsPdf";
import { buildMrrReelLabelData } from "../lib/mrrReelLabelData";
import { useConfirm } from "../components/ConfirmDialog";
import { Select as FirmSelect } from "../components/Select";
import { getFirmDisplayName, getFirmDisplayNameById } from "../lib/firmDisplay";
import { mrrTypeLabel } from "../lib/materialInSubTypes";
import { mrrDebitNoteMissing, mrrNeedsDebitNote, mrrShortage } from "../lib/mrrDebitNote";
import { MrrDebitNoteDialog } from "../components/MrrDebitNoteDialog";
import { useAuth } from "../auth/AuthContext";

type Stage = "All Approval" | "Pending PH" | "Pending Accounts" | "Pending MD";
type SortField = "timestamp" | "gateEntryNo" | "transactionNo" | "date" | "value" | "firm" | "party" | "type" | "status" | "mrrQty" | "invQty" | "invoiceNo";
type SortDirection = "asc" | "desc";

export function MrrApprovals() {
  const confirm = useConfirm();
  const [materialIn, setMaterialIn] = useData<MaterialIn>("material-in", [], {
    firmScope: "all",
    storageKey: "material-in-all-firms",
  });
  const [materials] = useData<Material>("materials", []);
  const npdItems = useNpdItemNames(); // names only (screen and PDF use just the item name)
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", [], { cacheToLocalStorage: false });
  const [services] = useData<Service>("services", []);
  const [packingSlips] = useData<MaterialInPackingSlip>("material-in-packing-slips", [], {
    firmScope: "all",
    storageKey: "material-in-packing-slips-all-firms",
  });
  const [settings] = useData<Setting>("settings", []);
  
  const [activeStage, setActiveStage] = useState<Stage>("Pending PH");
  // Owner, 25-Dec-2026: bar icon with the pending count per stage — only super admin (system.lngrp.in), CFO and MD.
  const [showStageSummary, setShowStageSummary] = useState(false);
  const { user } = useAuth();
  const [cfoEditMrr, setCfoEditMrr] = useState<MaterialIn | null>(null);
  const cfo = isCfoUser(user);
  const [dnMrr, setDnMrr] = useState<MaterialIn | null>(null);
  const dnItemName = (id: string) => materials.find((m) => m.id === id)?.name || npdItems.find((i) => i.id === id)?.name || "Unknown";
  const [searchTerm, setSearchTerm] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // Owner, 23-Dec-2026: more filters, show/hide columns, age and totals.
  const [typeFilter, setTypeFilter] = useState("");
  const [minValue, setMinValue] = useState("");
  const [maxValue, setMaxValue] = useState("");
  const [dnOnly, setDnOnly] = useState(false);
  const [showCols, setShowCols] = useState(false);
  const OPT_COLS = ["GE No", "Date", "Age", "Firm", "Party", "Party Inv No", "Type", "Status", "MRR Qty", "Inv Qty", "Item Value"] as const;
  const [hiddenCols, setHiddenCols] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("mrr-approvals-hidden") || "[]"); } catch { return []; } });
  const show = (c: string) => !hiddenCols.includes(c);
  const toggleCol = (c: string) => setHiddenCols((h) => { const n = h.includes(c) ? h.filter((x) => x !== c) : [...h, c]; try { localStorage.setItem("mrr-approvals-hidden", JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const ageDays = (m: MaterialIn) => { const d = new Date(String(m.date || "").slice(0, 10)); return Number.isNaN(d.getTime()) ? 0 : Math.max(0, Math.floor((Date.now() - d.getTime()) / 864e5)); };
  const quickRange = (k: "today" | "7" | "month") => { const now = new Date(); const iso = (d: Date) => d.toISOString().slice(0, 10); setToDate(iso(now)); setFromDate(k === "today" ? iso(now) : k === "7" ? iso(new Date(Date.now() - 6 * 864e5)) : iso(new Date(now.getFullYear(), now.getMonth(), 1))); };
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState<string | null>(null);
  const [reelLabelMenuId, setReelLabelMenuId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [openRemarkId, setOpenRemarkId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<SortField>("transactionNo");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const getSeriesNumber = (value?: string) => {
    const suffix = String(value || "").trim().split("/").pop() || "";
    const parsed = Number(suffix);
    return Number.isFinite(parsed) ? parsed : -1;
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSortField(field);
    setSortDirection(field === "timestamp" || field === "date" || field === "value" || field === "mrrQty" || field === "invQty" ? "desc" : "asc");
  };

  const getSupplierName = (id: string) => {
    const supplier = suppliers.find(s => s.id === id);
    if (supplier) return supplier.name;
    const company = companies.find(c => c.id === id);
    if (company) return company.name;
    return id;
  };

  // Item value of an MRR (sum of its lines), as shown in the Item Value column.
  const getItemValue = (mrr: MaterialIn) => (mrr.lines || []).reduce((sum, line) => sum + (line.actualValue || line.value || 0), 0);

  const getFirmName = (mrr: MaterialIn) => {
    return getFirmDisplayNameById(mrr.firmId || mrr.destinationFirmId, firms, mrr.firmName);
  };

  // Owner, 23-Dec-2026: tabs by designation (Plant Head / Accountant / MD, CFO, CEO = all / super admin = all).
  // Owner, 30-Dec-2026: everyone sees the three stages (no "All Approval"); Approve / Reject only on the
  // user's own stage(s): Plant Head = PH, Accounts = Accounts, MD = MD, CFO and super admin = all.
  // The page opens on the user's own stage.
  const allowedKeys = ((user as any)?.mrrApprovalStages as string[] | undefined) || [];
  const keyOf: Record<string, string> = { "Pending PH": "PH", "Pending Accounts": "ACCOUNTS", "Pending MD": "MD" };
  const approvalStatuses: Stage[] = ["Pending PH", "Pending Accounts", "Pending MD"];
  const canActOnStage = (status: string) => allowedKeys.includes(keyOf[status] || "");
  // Owner, 30-Dec-2026: the user's own stage tab comes first (e.g. Accounts → Accounts, Plant Head, MD).
  const stages: { label: string; value: Stage }[] = ([{ label: "Plant Head", value: "Pending PH" }, { label: "Accounts", value: "Pending Accounts" }, { label: "MD Approval", value: "Pending MD" }] as { label: string; value: Stage }[])
    .map((stage, index) => ({ stage, index, own: canActOnStage(stage.value) && allowedKeys.length < 3 }))
    .sort((a, b) => Number(b.own) - Number(a.own) || a.index - b.index)
    .map((x) => x.stage);
  const ownStageKey = allowedKeys.join("|");
  useEffect(() => {
    const own = stages.find((x) => canActOnStage(x.value));
    setActiveStage(own ? own.value : "Pending PH");
  }, [ownStageKey]);
  const mrrViewOnly = !canActOnStage(activeStage);

  const canSeeStageSummary = (() => {
    const ids = [(user as any)?.userId, (user as any)?.email].map((v) => String(v || "").trim().toLowerCase());
    const designation = String((user as any)?.designation || "").trim().toUpperCase();
    return (user?.role === "Admin" && (ids.includes("system.lngrp.in") || ids.includes("system@lngrp.in"))) || designation === "CFO" || designation === "MD";
  })();
  const stageSummary = useMemo(() => ([["Pending PH", "Plant Head"], ["Pending Accounts", "Accounts"], ["Pending MD", "MD Approval"]] as [Stage, string][]).map(([status, label]) => ({ status, label, count: materialIn.filter((m) => m.status === status).length })), [materialIn]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    stages.forEach(s => {
      c[s.value] = s.value === "All Approval"
        ? materialIn.filter(m => approvalStatuses.includes(m.status as Stage)).length
        : materialIn.filter(m => m.status === s.value).length;
    });
    return c;
  }, [materialIn]);

  const filteredList = useMemo(() => {
    const words = searchWords(searchTerm);
    return materialIn
      .filter(m => stages.length > 0 && (activeStage === "All Approval" ? approvalStatuses.includes(m.status as Stage) : m.status === activeStage && approvalStatuses.includes(m.status as Stage)))
      .filter(m => !firmFilter || String(m.firmId || m.destinationFirmId || "") === firmFilter)
      .filter(m => !supplierFilter || getSupplierName(m.supplierId) === supplierFilter)
      .filter(m => (!fromDate || m.date >= fromDate) && (!toDate || m.date <= toDate))
      .filter(m => !typeFilter || (mrrTypeLabel(m.mrrType, m as any) || "-") === typeFilter)
      .filter(m => { const v = getItemValue(m); return (!minValue || v >= Number(minValue)) && (!maxValue || v <= Number(maxValue)); })
      .filter(m => !dnOnly || (m.status === "Pending Accounts" && mrrNeedsDebitNote(m)))
      .filter(m => {
        if (!words.length) return true;
        // Search box: the table columns (MRR No, GE No, Date, Firm, Party, Type, Status, MRR Qty, Inv Qty, Item Value).
        const mrrQty = m.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0);
        const invQty = m.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0);
        return matchesTableSearch([m.transactionNo, m.gateEntryNo || "-", m.date, getFirmName(m), getSupplierName(m.supplierId), m.invoiceNo || "-", mrrTypeLabel(m.mrrType, m as any) || "-", statusLabel(m.status), mrrQty.toFixed(2), invQty.toFixed(2), getItemValue(m).toFixed(2)], words);
      })
      .sort((a, b) => {
        let comparison = 0;

        if (sortField === "gateEntryNo") {
          comparison = getSeriesNumber(a.gateEntryNo) - getSeriesNumber(b.gateEntryNo);
        } else if (sortField === "transactionNo") {
          comparison = getSeriesNumber(a.transactionNo) - getSeriesNumber(b.transactionNo);
        } else if (sortField === "date") {
          comparison = String(a.date || "").localeCompare(String(b.date || ""));
        } else if (sortField === "value") {
          comparison = getItemValue(a) - getItemValue(b);
        } else if (sortField === "firm") {
          comparison = getFirmName(a).localeCompare(getFirmName(b), undefined, { numeric: true, sensitivity: "base" });
        } else if (sortField === "party") {
          comparison = getSupplierName(a.supplierId).localeCompare(getSupplierName(b.supplierId), undefined, { numeric: true, sensitivity: "base" });
        } else if (sortField === "invoiceNo") {
          comparison = String(a.invoiceNo || "").localeCompare(String(b.invoiceNo || ""), undefined, { numeric: true, sensitivity: "base" });
        } else if (sortField === "type") {
          comparison = String(a.mrrType || "").localeCompare(String(b.mrrType || ""), undefined, { numeric: true, sensitivity: "base" });
        } else if (sortField === "status") {
          comparison = statusLabel(a.status).localeCompare(statusLabel(b.status), undefined, { numeric: true, sensitivity: "base" });
        } else if (sortField === "mrrQty") {
          comparison = a.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0) - b.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0);
        } else if (sortField === "invQty") {
          comparison = a.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0) - b.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0);
        } else {
          comparison = new Date(a.updateTimestamp || a.timestamp).getTime() - new Date(b.updateTimestamp || b.timestamp).getTime();
        }

        return sortDirection === "asc" ? comparison : -comparison;
      });
  }, [materialIn, activeStage, searchTerm, suppliers, companies, firms, firmFilter, supplierFilter, fromDate, toDate, sortField, sortDirection, typeFilter, minValue, maxValue, dnOnly, ownStageKey]);

  const firmOptions = useMemo(() => firms.filter((firm) => materialIn.some((m) => m.firmId === firm.id || m.destinationFirmId === firm.id)).map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm) })), [firms, materialIn]);
  const supplierOptions = useMemo(() => Array.from(new Set(materialIn.map((m) => getSupplierName(m.supplierId)).filter(Boolean))).sort().map((name) => ({ value: name, label: name })), [materialIn, suppliers, companies]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // Owner, 25-Dec-2026: click anywhere on a row to select it; Shift+click selects the range from the last row clicked.
  const lastClickedRef = useRef<string>("");
  const rowClickSelect = (event: React.MouseEvent, id: string, fromCheckbox = false) => {
    if (!fromCheckbox) { const el = event.target as HTMLElement; if (el.closest("button, a, input, select, textarea, label")) return; }
    const order = filteredList.map((m) => m.id);
    if (event.shiftKey && lastClickedRef.current && order.includes(lastClickedRef.current)) {
      const [a, b] = [order.indexOf(lastClickedRef.current), order.indexOf(id)].sort((x, y) => x - y);
      const range = order.slice(a, b + 1);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...range])));
    } else toggleSelect(id);
    lastClickedRef.current = id;
  };
  const toggleSelectAll = () => {
    if (selectedIds.length === filteredList.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredList.map(m => m.id));
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds(prev => prev.includes(id) ? prev.filter(expandedId => expandedId !== id) : [...prev, id]);
  };

  // Owner's rule (2-Dec-2026): Admin, Accounts and MD may move an MRR saved in the wrong firm
  // (with its gate entry) at any stage until Tally posting; the server checks the rules.
  const changeMrrFirm = async (mrr: MaterialIn) => {
    const choices = firms.filter((firm) => firm.id !== mrr.firmId);
    const pick = window.prompt(`Move ${mrr.transactionNo || "this MRR"}${mrr.gateEntryNo ? ` and gate entry ${mrr.gateEntryNo}` : ""} to which firm?\n${choices.map((firm, index) => `${index + 1}. ${getFirmDisplayName(firm)}`).join("\n")}\n\nType the number:`);
    const chosen = choices[Number(String(pick || "").trim()) - 1];
    if (!chosen) return;
    try {
      const result = await requestFirmChange({ materialInId: mrr.id }, chosen.id);
      alert(firmChangeMessage(result));
      window.location.reload();
    } catch (error: any) {
      alert(error?.message || "Firm change failed.");
    }
  };

  // Wrong party: change it on the MRR and its gate entry together (rules on the server).
  const [partyMrr, setPartyMrr] = useState<MaterialIn | null>(null);
  const [partyChoice, setPartyChoice] = useState("");
  const [partySaving, setPartySaving] = useState(false);
  const partyChoiceOptions = useMemo(() => [
    ...suppliers.filter((entry) => entry.active !== "No").map((entry) => ({ value: entry.id, label: entry.name })),
    ...companies.map((entry) => ({ value: entry.id, label: entry.name })),
  ].sort((a, b) => a.label.localeCompare(b.label)), [suppliers, companies]);
  const saveParty = async () => {
    if (!partyMrr || !partyChoice) return;
    setPartySaving(true);
    try {
      const result = await requestPartyChange({ materialInId: partyMrr.id }, partyChoice);
      alert(partyChangeMessage(result));
      window.location.reload();
    } catch (error: any) {
      alert(error?.message || "Party change failed.");
    } finally {
      setPartySaving(false);
    }
  };

  const handleAction = async (mrrId: string, action: "Approve" | "Reject") => {
    const mrr = materialIn.find(m => m.id === mrrId);
    if (!mrr) return;

    const currentStage = mrr.status as Stage;
    if (!["Pending PH", "Pending Accounts", "Pending MD"].includes(currentStage)) {
      alert(`No approval action is available for status ${mrr.status || "-"}.`);
      return;
    }

    const remark = remarks[mrrId] || "";
    if (action === "Reject" && !remark.trim()) {
      alert("Please provide a remark for rejection.");
      return;
    }

    setIsSubmitting(mrrId);
    const timestamp = new Date().toISOString();
    const email = currentStage === "Pending PH" ? "ph@lngrp.in" : 
                  currentStage === "Pending Accounts" ? "accounts@lngrp.in" : 
                  currentStage === "Pending MD" ? "md@lngrp.in" : "system@lngrp.in";

    let nextStatus: MaterialIn["status"] = mrr.status;
    const patch: Partial<MaterialIn> = { updateTimestamp: timestamp, updatedBy: email };

    if (action === "Approve") {
      if (currentStage === "Pending PH") {
        nextStatus = "Pending Accounts";
        patch.phTimestamp = timestamp;
        patch.phEmailId = email;
        patch.plant_head_remark = remark;
      }
      else if (currentStage === "Pending Accounts") {
        nextStatus = "Pending MD";
        patch.accTimestamp = timestamp;
        patch.accEmailId = email;
        patch.accounts_remark = remark;

        // Owner, 16-Dec-2026: shortage above 40 needs a Debit Note made by Accounts first (no auto DN).
        if (mrrDebitNoteMissing(mrr)) {
          alert(`${mrr.transactionNo}: shortage ${mrrShortage(mrr)} is more than 40. Create the Debit Note first.`);
          return;
        }
      }
      else if (currentStage === "Pending MD") {
        nextStatus = "Pending Tally";
        patch.mdTimestamp = timestamp;
        patch.mdEmailId = email;
        patch.md_approval_remark = remark;
      }
    } else {
      nextStatus = "Pending PH";
      if (currentStage === "Pending PH") patch.plant_head_remark = `REJECTED: ${remark}`;
      if (currentStage === "Pending Accounts") patch.accounts_remark = `REJECTED: ${remark}`;
      if (currentStage === "Pending MD") patch.md_approval_remark = `REJECTED: ${remark}`;
    }

    patch.status = nextStatus;

    try {
      await setMaterialIn(prev => prev.map(m => m.id === mrrId ? { ...m, ...patch } : m));
      setRemarks(prev => {
        const next = { ...prev };
        delete next[mrrId];
        return next;
      });
      setSelectedIds(prev => prev.filter(i => i !== mrrId));
    } catch (err) {
      console.error("Action failed:", err);
      alert("Failed to update MRR status.");
    } finally {
      setIsSubmitting(null);
    }
  };

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return;
    const actionableIds = selectedIds.filter((id) => {
      const mrr = materialIn.find((m) => m.id === id);
      return mrr && ["Pending PH", "Pending Accounts", "Pending MD"].includes(mrr.status || "");
    });
    if (actionableIds.length === 0) {
      alert("No selected MRR is available for approval.");
      return;
    }
    const needDn = actionableIds.filter((id) => { const m = materialIn.find((x) => x.id === id); return m && m.status === "Pending Accounts" && mrrDebitNoteMissing(m); });
    const toApprove = actionableIds.filter((id) => !needDn.includes(id));
    if (needDn.length) alert(`${needDn.length} MRR(s) skipped – Debit Note required (shortage more than 40).`);
    if (!toApprove.length) return;
    if (!await confirm(`Are you sure you want to approve ${toApprove.length} MRRs?`)) return;
    for (const id of toApprove) {
      await handleAction(id, "Approve");
    }
  };

  const downloadPdf = async (mrr: MaterialIn) => {
    await downloadMaterialInPdf({
      mrr,
      materials,
      npdItems,
      services,
      suppliers,
      companies,
      setting: settings[0] || null,
      firms,
      packingSlips,
    });
  };

  const downloadReelLabelsPdf = async (mrr: MaterialIn, paperSize: "A4" | "A3" = "A4") => {
    if (mrr.mrrType !== "Reel") {
      alert("Reel Labels PDF is available only for Reel MRR.");
      return;
    }

    try {
      const result = await downloadMrrReelLabelsPdf({
        mrr,
        packingSlips,
        materials,
        suppliers,
        companies,
        setting: settings[0] || null,
        firms,
        paperSize,
      });
      if (result.warnings.length > 0) {
        alert(`Generated ${result.count} labels with ${result.warnings.length} warning(s).`);
      }
    } catch (error) {
      console.error("Failed to generate reel labels PDF", error);
      alert(error instanceof Error ? error.message : "Failed to generate reel labels PDF.");
    }
  };

  const getMaterialSpecs = (material: Material) => {
    const specs = [];
    if (material.size) specs.push(`Size: ${material.size} CM`);
    if (material.gsm) specs.push(`GSM: ${material.gsm}`);
    if (material.bf) specs.push(`BF: ${material.bf}`);
    const specStr = specs.join(" X ");
    return specStr ? `${material.name} - ${specStr}` : material.name;
  };

  const getItemSpecs = (line: MaterialIn["lines"][0], mrrType?: MaterialIn["mrrType"]) => {
    const isServiceReturn = mrrType === "Service Return" || mrrType === "Job Work Return" || line.lineType === "Service";
    if (isServiceReturn) {
      const baseLabel = line.sourceGatePassItemDescription?.trim() || line.itemName?.trim() || line.itemId;
      const resolvedServiceName = services.find((service) => service.id === (line.serviceId || line.itemId))?.name?.trim() || line.serviceName?.trim();
      if (resolvedServiceName) {
        return `${baseLabel} (${resolvedServiceName})`;
      }
      return baseLabel;
    }

    const npdItem = npdItems.find(i => i.id === line.itemId);
    const material = materials.find(m => m.id === line.itemId);
    const isFgType = mrrType === "Rejection In" || mrrType === "FG Purchase";

    if (isFgType) {
      if (npdItem) return npdItem.name;
      if (material) return getMaterialSpecs(material);
      return line.itemName?.trim() || line.itemId;
    }

    if (material) return getMaterialSpecs(material);
    if (npdItem) return npdItem.name;
    return line.itemName?.trim() || line.itemId;
  };

  const isActionable = (mrr: MaterialIn) => ACTIONABLE_STATUSES.includes(mrr.status || "");
  const filtersActive = Boolean(typeFilter || minValue || maxValue || dnOnly) || Boolean(searchTerm || firmFilter || supplierFilter || fromDate || toDate);
  const pagination = useClientPagination(filteredList, 50);
  const { setPage } = pagination;
  // Any stage, search or filter change starts again from page 1.
  useEffect(() => {
    setPage(1);
  }, [activeStage, searchTerm, firmFilter, supplierFilter, fromDate, toDate, sortField, sortDirection, setPage]);
  const allSelected = filteredList.length > 0 && selectedIds.length === filteredList.length;

  // The page keeps its own sort (always on, MRR No first); SortHeader only draws the header arrows.
  const sortHeader = (label: string, field: SortField, align: "left" | "right" = "left") => (
    <SortHeader label={label} sortKey={field} sort={{ key: sortField, direction: sortDirection }} onToggle={(key) => toggleSort(key as SortField)} align={align} />
  );

  // Approval buttons shared by the table row and the phone card.
  const renderActions = (m: MaterialIn, size: "sm" | "lg") => {
    if (!canActOnStage(String(m.status || ""))) return <span className="text-xs font-bold text-slate-500">View only</span>;
    const button = size === "lg" ? "h-10 w-10" : "h-8 w-8";
    const icon = size === "lg" ? 16 : 14;
    const actionable = isActionable(m);
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => downloadPdf(m)}
          className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-red-600 bg-red-50 text-red-600 hover:bg-red-100")}
          title="Download PDF"
          aria-label="Download PDF"
        >
          <Download size={icon} />
        </button>
        {m.mrrType === "Reel" ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setReelLabelMenuId((current) => (current === m.id ? null : m.id))}
              className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-slate-700 bg-white text-slate-800 hover:bg-slate-100")}
              title="Reel Labels PDF"
              aria-label="Reel Labels PDF"
            >
              <QrCode size={icon} />
            </button>
            {reelLabelMenuId === m.id ? (
              <div className="absolute right-0 top-full z-40 mt-1 w-36 overflow-hidden rounded-md border-2 border-black bg-white shadow-lg">
                {(["A4", "A3"] as const).map((paper) => (
                  <button
                    key={paper}
                    type="button"
                    onClick={async () => {
                      setReelLabelMenuId(null);
                      await downloadReelLabelsPdf(m, paper);
                    }}
                    className="block w-full border-b border-slate-200 px-3 py-2 text-left text-xs font-bold last:border-b-0 hover:bg-slate-100"
                  >
                    {paper === "A3" ? "Label 66×67 mm" : paper}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {actionable ? (
          <>
            <button
              type="button"
              onClick={() => setOpenRemarkId((current) => (current === m.id ? null : m.id))}
              className={cn(
                button,
                "relative inline-flex items-center justify-center rounded-md border-2 border-indigo-600 hover:bg-indigo-50",
                remarks[m.id]?.trim() ? "bg-indigo-100 text-indigo-700" : "bg-white text-indigo-700"
              )}
              title="Remark (needed to reject)"
              aria-label="Remark"
            >
              <MessageSquareText size={icon} />
              {remarks[m.id]?.trim() ? <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-indigo-600" /> : null}
            </button>
            {m.mrrType !== "Reel" ? (
              <button
                type="button"
                disabled={!!isSubmitting}
                onClick={() => void changeMrrFirm(m)}
                className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-amber-600 bg-white text-amber-700 hover:bg-amber-50 disabled:opacity-50")}
                title="Change firm (wrong firm)"
                aria-label="Change firm"
              >
                <Building2 size={icon} />
              </button>
            ) : null}
            {!["Service Return", "Job Work Return"].includes(String(m.mrrType || "")) && m.autoGenerated !== "Yes" ? (
              <button
                type="button"
                disabled={!!isSubmitting}
                onClick={() => { setPartyMrr(m); setPartyChoice(m.supplierId || ""); }}
                className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-sky-700 bg-white text-sky-800 hover:bg-sky-50 disabled:opacity-50")}
                title="Change party (wrong supplier)"
                aria-label="Change party"
              >
                <UserPen size={icon} />
              </button>
            ) : null}
            <button
              type="button"
              disabled={!!isSubmitting}
              onClick={() => handleAction(m.id, "Reject")}
              className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-red-600 bg-white text-red-600 hover:bg-red-50 disabled:opacity-50")}
              title="Reject"
              aria-label="Reject"
            >
              <X size={icon} />
            </button>
            {m.status === "Pending Accounts" && mrrNeedsDebitNote(m) ? (
              <button
                type="button"
                disabled={!!isSubmitting}
                onClick={() => setDnMrr(m)}
                className={cn(button, "inline-flex w-auto items-center justify-center whitespace-nowrap rounded-md border-2 px-2 text-[11px] font-black", m.debitNote ? "border-emerald-700 bg-white text-emerald-800" : "border-red-700 bg-red-600 text-white hover:bg-red-700")}
                title={`Shortage ${mrrShortage(m)} – ${m.debitNote ? "edit Debit Note" : "Debit Note required"}`}
              >
                {m.debitNote ? `${m.debitNote} · ₹${Number(m.debitNoteAmount || 0).toLocaleString("en-IN")}` : `Create Debit Note (short ${mrrShortage(m)})`}
              </button>
            ) : null}
            {m.status === "Pending Accounts" && mrrDebitNoteMissing(m) ? null : <button
              type="button"
              disabled={!!isSubmitting}
              onClick={() => handleAction(m.id, "Approve")}
              className={cn(button, "inline-flex items-center justify-center rounded-md border-2 border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50")}
              title="Approve"
              aria-label="Approve"
            >
              {isSubmitting === m.id ? <Spinner size={12} className="text-white" /> : <Check size={icon} />}
            </button>}
          </>
        ) : (
          <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-500">No action</span>
        )}
      </div>
    );
  };

  const renderRemarkBox = (m: MaterialIn) =>
    openRemarkId === m.id && isActionable(m) ? (
      <div className="rounded-md border-2 border-indigo-600 bg-indigo-50 p-2">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[11px] font-black uppercase text-indigo-800">Remark</span>
          <button type="button" onClick={() => setOpenRemarkId(null)} className="rounded p-0.5 text-slate-600 hover:bg-white" aria-label="Close remark">
            <X size={14} />
          </button>
        </div>
        <textarea
          value={remarks[m.id] || ""}
          onChange={(e) => setRemarks((prev) => ({ ...prev, [m.id]: e.target.value }))}
          rows={2}
          className="w-full rounded border border-black bg-white p-2 text-sm outline-none focus:ring-1 focus:ring-indigo-600"
        />
      </div>
    ) : null;

  // Line details (and reel labels for Reel MRRs), opened with the arrow.
  const renderDetails = (m: MaterialIn) => {
    const reelLabels = m.mrrType === "Reel"
      ? buildMrrReelLabelData({ mrr: m, packingSlips, materials, suppliers, companies }).labels
      : [];
    return (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-md border border-slate-300 bg-white">
          <table className="min-w-[640px] w-full border-collapse text-xs">
            <thead className="bg-slate-100 text-[11px] uppercase text-slate-700">
              <tr>
                <th className="px-2 py-2 text-left">Item</th>
                <th className="px-2 py-2 text-right">MRR Qty</th>
                <th className="px-2 py-2 text-right">Inv Qty</th>
                <th className="px-2 py-2 text-right">PO Rate</th>
                <th className="px-2 py-2 text-right">Inv Rate</th>
                <th className="px-2 py-2 text-right">GST%</th>
                <th className="px-2 py-2 text-right">Item Value</th>
              </tr>
            </thead>
            <tbody>
              {m.lines.map((l, i) => (
                <tr key={i} className="border-t border-slate-200">
                  <td className="px-2 py-2 font-semibold">{getItemSpecs(l, m.mrrType)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(l.actualQty || l.qty || 0).toFixed(2)} {l.uom || ""}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(l.invoiceQty || 0).toFixed(2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(l.poRate || 0).toFixed(2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(l.invoiceRate || 0).toFixed(2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(l.gstRate || 0)}%</td>
                  <td className="px-2 py-2 text-right font-bold tabular-nums">{Number(l.actualValue || l.value || 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {m.mrrType === "Reel" ? (
          <div className="overflow-hidden rounded-md border border-indigo-200 bg-white">
            <div className="border-b border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-black uppercase text-indigo-800">Reel label details</div>
            {reelLabels.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs font-semibold text-slate-500">No reel details saved for this MRR.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[720px] w-full border-collapse text-xs">
                  <thead className="bg-indigo-700 text-[11px] uppercase text-white">
                    <tr>
                      <th className="px-2 py-2 text-center">SL</th>
                      <th className="px-2 py-2 text-left">Our Reel No.</th>
                      <th className="px-2 py-2 text-left">Supplier Reel No.</th>
                      <th className="px-2 py-2 text-left">ERP Code</th>
                      <th className="px-2 py-2 text-right">Size</th>
                      <th className="px-2 py-2 text-right">GSM</th>
                      <th className="px-2 py-2 text-right">BF</th>
                      <th className="px-2 py-2 text-right">Weight (KG)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reelLabels.map((label, index) => (
                      <tr key={label.packingSlipId} className="border-t border-slate-200 odd:bg-slate-50">
                        <td className="px-2 py-2 text-center">{index + 1}</td>
                        <td className="px-2 py-2 font-black text-indigo-800">{label.reelNo}</td>
                        <td className="px-2 py-2">{label.suppReel || "-"}</td>
                        <td className="px-2 py-2">{label.code || "-"}</td>
                        <td className="px-2 py-2 text-right">{label.sizeCm || "-"}</td>
                        <td className="px-2 py-2 text-right">{label.gsm || "-"}</td>
                        <td className="px-2 py-2 text-right">{label.bf || "-"}</td>
                        <td className="px-2 py-2 text-right font-bold">{Number(label.weightKg || 0).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-300 pb-3">
      {dnMrr ? <MrrDebitNoteDialog mrr={dnMrr} itemName={dnItemName} userName={String(user?.name || user?.email || "Accounts")} onClose={() => setDnMrr(null)} onSave={async (patch) => { await setMaterialIn((prev) => prev.map((x) => (x.id === dnMrr.id ? { ...x, ...patch, updateTimestamp: new Date().toISOString() } : x))); }} /> : null}
        <div>
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">Pending MRR Approvals</h2>
        </div>
        <div className="flex w-auto flex-nowrap items-center gap-2">
          {canSeeStageSummary ? (
            <div className="relative">
              <button type="button" title="Pending count by stage" onClick={() => setShowStageSummary((v) => !v)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-black uppercase text-white shadow-md ring-2 ring-white transition hover:scale-105 hover:shadow-lg" style={{ width: "auto", background: "linear-gradient(135deg, #7c3aed 0%, #2563eb 50%, #06b6d4 100%)" }}><BarChart3 size={17} /> Stages</button>
              {showStageSummary ? (
                <div className="absolute right-0 z-30 mt-1 w-60 rounded-lg border border-slate-300 bg-white p-2 text-sm shadow-xl">
                  <div className="mb-1 text-[11px] font-black uppercase text-slate-500">Pending by stage</div>
                  {stageSummary.map((row) => (
                    <button key={row.status} type="button" style={{ width: "100%" }} onClick={() => { if (stages.some((x) => x.value === row.status)) setActiveStage(row.status); setShowStageSummary(false); }} className="flex items-center justify-between rounded px-2 py-1.5 text-left font-bold hover:bg-indigo-50">
                      <span>{row.label}</span><span className="tabular-nums">{row.count}</span>
                    </button>
                  ))}
                  <div className="mt-1 flex items-center justify-between border-t border-black px-2 pt-1.5 font-black"><span>Total</span><span className="tabular-nums">{stageSummary.reduce((t, row) => t + row.count, 0)}</span></div>
                </div>
              ) : null}
            </div>
          ) : null}
        <button type="button" title="Download PDF" style={{ width: "auto" }} onClick={async () => {
          // Owner, 25-Dec-2026: PDF of the filtered list (same columns as the Excel).
          const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
          const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
          doc.setFontSize(13); doc.text(`PENDING MRR APPROVALS — ${activeStage}`, 10, 12);
          doc.setFontSize(8); doc.text(`${filteredList.length} MRRs · Printed ${new Date().toLocaleString("en-IN")}`, 10, 17);
          const money = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
          autoTable(doc, {
            startY: 20,
            head: [["SL", "MRR No", "GE No", "Date", "Firm", "Party", "Party Inv No", "Type", "Status", "MRR Qty", "Inv Qty", "Item Value"]],
            body: filteredList.map((m, i) => [i + 1, m.transactionNo || "", m.gateEntryNo || "", String(m.date || "").slice(0, 10).split("-").reverse().join("-"), getFirmName(m), getSupplierName(m.supplierId), m.invoiceNo || "", mrrTypeLabel(m.mrrType, m as any) || "", statusLabel(m.status), money(m.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0)), money(m.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0)), money(getItemValue(m))].map(String)),
            theme: "grid", styles: { fontSize: 7, cellPadding: 1.2, lineColor: [0, 0, 0], lineWidth: 0.1 }, headStyles: { fillColor: [79, 70, 229], textColor: 255 },
            columnStyles: { 9: { halign: "right" }, 10: { halign: "right" }, 11: { halign: "right", fontStyle: "bold" } },
          });
          doc.save(`Pending_MRR_Approvals_${activeStage.replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.pdf`);
        }} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-rose-600 bg-rose-50 px-3 text-xs font-black uppercase text-rose-700 shadow-sm transition hover:bg-rose-100"><Download size={15} /> PDF</button>
        <button type="button" title="Export Excel" style={{ width: "auto" }} onClick={() => {
          const data = filteredList.map((m) => ({
            "MRR No": m.transactionNo, "GE No": m.gateEntryNo || "", Date: String(m.date || "").slice(0, 10), Firm: getFirmName(m), Party: getSupplierName(m.supplierId),
            "Party Invoice No": m.invoiceNo || "", "Party Invoice Date": String(m.invDate || "").slice(0, 10), Type: mrrTypeLabel(m.mrrType, m as any) || "", Status: statusLabel(m.status),
            "MRR Qty": Math.round(m.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0) * 100) / 100,
            "Inv Qty": Math.round(m.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0) * 100) / 100,
            "Item Value": Math.round(getItemValue(m) * 100) / 100,
          }));
          const book = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), "Pending MRR Approvals");
          XLSX.writeFile(book, `Pending_MRR_Approvals_${activeStage.replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
        }} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-emerald-600 bg-emerald-50 px-3 text-xs font-black uppercase text-emerald-800 shadow-sm transition hover:bg-emerald-100"><Download size={15} /> Excel</button>
        </div>
      </div>

      {/* Stage tabs */}
      {stages.length === 0 ? <div className="rounded border-2 border-amber-500 bg-amber-50 p-4 font-bold text-amber-900">No approval access for your designation. Plant Head, Accountant, MD, CFO or CEO can approve MRRs.</div> : null}
      <div className="sticky top-0 z-20 -mx-1 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Approval stage">
        {stages.map((s) => (
          <button
            key={s.value}
            type="button"
            role="tab"
            aria-selected={activeStage === s.value}
            onClick={() => {
              setActiveStage(s.value);
              setSelectedIds([]);
            }}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-bold transition-all duration-200 ease-out",
              activeStage === s.value ? "bg-indigo-600 text-white shadow-md" : "bg-transparent text-slate-700 hover:bg-white hover:shadow-sm"
            )}
          >
            {s.label}
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-black transition-colors duration-200", activeStage === s.value ? "bg-white/90 text-indigo-700" : "bg-slate-200 text-slate-700")}>
              {counts[s.value] || 0}
            </span>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-[minmax(240px,1.5fr)_repeat(4,minmax(140px,1fr))_auto] lg:items-center">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search"
            className="w-full rounded border-2 border-black py-2 pl-9 pr-3 text-sm focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
          />
        </div>
        <FirmSelect value={firmFilter} onChange={setFirmFilter} options={firmOptions} placeholder="Firms" />
        <FirmSelect value={supplierFilter} onChange={setSupplierFilter} options={supplierOptions} placeholder="Parties" />
        <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:min-w-[280px]">
          <label className="block min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">From Date</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="From date" className="w-full rounded border-2 border-black px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none" /></label>
          <label className="block min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">To Date</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="To date" className="w-full rounded border-2 border-black px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none" /></label>
        </div>
        {filtersActive ? (
          <button
            type="button"
            onClick={() => { setSearchTerm(""); setFirmFilter(""); setSupplierFilter(""); setFromDate(""); setToDate(""); setTypeFilter(""); setMinValue(""); setMaxValue(""); setDnOnly(false); }}
            className="rounded border border-black bg-white px-3 py-2 text-sm font-bold text-black hover:bg-slate-50"
          >
            Clear Filters
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
        {([["today", "Today"], ["7", "7 days"], ["month", "This month"]] as const).map(([k, l]) => <button key={k} type="button" onClick={() => quickRange(k)} className="rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold hover:bg-indigo-50">{l}</button>)}
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold"><option value="">All types</option>{Array.from(new Set(materialIn.filter((m) => approvalStatuses.includes(m.status as Stage)).map((m) => mrrTypeLabel(m.mrrType, m as any) || "-"))).sort().map((t) => <option key={t} value={t}>{t}</option>)}</select>
        <span className="text-xs font-bold text-slate-600">Value</span>
        <input value={minValue} onChange={(e) => setMinValue(e.target.value)} inputMode="decimal" placeholder="Min" className="w-20 rounded border border-slate-400 px-2 py-1 text-xs" />
        <input value={maxValue} onChange={(e) => setMaxValue(e.target.value)} inputMode="decimal" placeholder="Max" className="w-20 rounded border border-slate-400 px-2 py-1 text-xs" />
        {approvalStatuses.includes("Pending Accounts") ? <label className="flex items-center gap-1 text-xs font-bold"><input type="checkbox" checked={dnOnly} onChange={(e) => setDnOnly(e.target.checked)} /> Needs Debit Note</label> : null}
        <span className="ml-auto text-xs font-black text-slate-700">{filteredList.length} of {stages.find((x) => x.value === activeStage) ? counts[activeStage] || 0 : 0} MRRs</span>
        <div className="relative">
          <button type="button" onClick={() => setShowCols((v) => !v)} className="rounded border border-slate-400 bg-white px-2 py-1 text-xs font-bold hover:bg-slate-100">Columns</button>
          {showCols ? <div className="absolute right-0 z-30 mt-1 w-48 rounded border border-slate-300 bg-white p-2 shadow-lg">{OPT_COLS.map((c) => <label key={c} className="flex items-center gap-2 py-0.5 text-xs"><input type="checkbox" checked={show(c)} onChange={() => toggleCol(c)} /> {c}</label>)}</div> : null}
        </div>
      </div>

      {/* Bulk approval: shown once something is selected */}
      {selectedIds.length > 0 && !mrrViewOnly ? (
        <div className="fixed bottom-4 left-1/2 z-40 flex w-[min(640px,calc(100%-2rem))] -translate-x-1/2 flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-white/95 px-4 py-3 shadow-2xl backdrop-blur transition-all duration-200">
          <span className="text-sm font-black text-indigo-900"><span className="mr-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-indigo-600 px-2 text-xs text-white">{selectedIds.length}</span> selected</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setSelectedIds([])} className="rounded border border-black bg-white px-3 py-1.5 text-sm font-bold hover:bg-slate-50">
              Clear
            </button>
            <button
              type="button"
              disabled={!!isSubmitting}
              onClick={handleBulkApprove}
              className="inline-flex items-center gap-1.5 rounded border-2 border-emerald-800 bg-emerald-600 px-4 py-1.5 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {isSubmitting ? <Spinner size={14} className="text-white" /> : <Check size={16} />} Approve Selected
            </button>
          </div>
        </div>
      ) : null}

      {/* Desktop table */}
      <div className={cn("overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm", filteredList.length === 0 ? "block" : "hidden md:block")}>
        <table className="min-w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-indigo-50 text-xs font-bold uppercase text-slate-700">
            <tr>
              <th className="w-10 border border-black px-2 py-3" aria-label="Details" />
              <th className="w-10 border border-black px-2 py-3">
                <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="h-5 w-5 cursor-pointer accent-indigo-600" aria-label="Select all" />
              </th>
              <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("MRR No", "transactionNo")}</th>
              {show("GE No") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("GE No", "gateEntryNo")}</th>}
              {show("Date") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Date", "date")}</th>}
              {show("Age") && <th className="border border-slate-200 px-3 py-3 text-left">Age</th>}
              {show("Firm") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Firm", "firm")}</th>}
              {show("Party") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Party", "party")}</th>}
              {show("Party Inv No") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Party Inv No", "invoiceNo")}</th>}
              {show("Type") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Type", "type")}</th>}
              {show("Status") && <th className="border border-slate-200 px-3 py-3 text-left">{sortHeader("Status", "status")}</th>}
              {show("MRR Qty") && <th className="border border-slate-200 px-3 py-3 text-right">{sortHeader("MRR Qty", "mrrQty", "right")}</th>}
              {show("Inv Qty") && <th className="border border-slate-200 px-3 py-3 text-right">{sortHeader("Inv Qty", "invQty", "right")}</th>}
              {show("Item Value") && <th className="border border-slate-200 px-3 py-3 text-right">{sortHeader("Item Value", "value", "right")}</th>}
              <th className="border border-slate-200 px-3 py-3 text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredList.length === 0 ? (
              <tr>
                <td colSpan={15} className="h-16" aria-label="No records" />
              </tr>
            ) : (
              pagination.paginatedItems.map((m) => {
                const isExpanded = expandedIds.includes(m.id);
                const mrrQty = m.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0);
                const invQty = m.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0);
                return (
                  <Fragment key={m.id}>
                    <tr onClick={(event) => rowClickSelect(event, m.id)} className={cn("cursor-pointer select-none align-middle transition-colors duration-150 odd:bg-white even:bg-slate-50/60 hover:bg-indigo-50/70", selectedIds.includes(m.id) && "!bg-indigo-100/80")}>
                      <td className="border border-slate-200 px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleExpanded(m.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white hover:bg-slate-100"
                          aria-label={isExpanded ? "Hide items" : "Show items"}
                          title={isExpanded ? "Hide items" : "Show items"}
                        >
                          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                      </td>
                      <td className="border border-slate-200 px-2 py-2 text-center">
                        <input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => undefined} onClick={(event) => { event.stopPropagation(); rowClickSelect(event, m.id, true); }} className="h-5 w-5 cursor-pointer accent-indigo-600" aria-label={`Select ${m.transactionNo}`} />
                      </td>
                      <td className="border border-slate-200 px-3 py-2 font-bold"><div className="flex items-center gap-1.5">{m.transactionNo}{cfo && canCfoEditMrr(m) ? <MrrCfoEditButton onClick={() => setCfoEditMrr(m)} /> : null}<MrrEditHistoryButton mrrId={m.id} mrrNo={m.transactionNo} /></div></td>
                      {show("GE No") && <td className="border border-slate-200 px-3 py-2">{m.gateEntryNo || "-"}</td>}
                      {show("Date") && <td className="border border-slate-200 px-3 py-2">{formatDate(m.date)}</td>}
                      {show("Age") && <td className="border border-slate-200 px-3 py-2"><span className={cn("rounded px-1.5 py-0.5 text-[11px] font-black", ageDays(m) > 7 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-700")}>{ageDays(m)}d</span></td>}
                      {show("Firm") && <td className="border border-slate-200 px-3 py-2 font-semibold">{getFirmName(m)}</td>}
                      {show("Party") && <td className="border border-slate-200 px-3 py-2">{getSupplierName(m.supplierId)}</td>}
                      {show("Party Inv No") && <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">{m.invoiceNo || "-"}{m.invDate ? <div className="text-[10px] text-slate-500">{formatDate(String(m.invDate).slice(0, 10))}</div> : null}</td>}
                      {show("Type") && <td className="border border-slate-200 px-3 py-2">{mrrTypeLabel(m.mrrType, m as any) || "-"}</td>}
                      {show("Status") && <td className="border border-slate-200 px-3 py-2"><StatusBadge status={m.status} /></td>}
                      {show("MRR Qty") && <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{mrrQty.toFixed(2)}</td>}
                      {show("Inv Qty") && <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{invQty.toFixed(2)}</td>}
                      {show("Item Value") && <td className="border border-slate-200 px-3 py-2 text-right font-black tabular-nums">{getItemValue(m).toFixed(2)}</td>}
                      <td className="border border-slate-200 px-3 py-2">
                        {renderActions(m, "sm")}
                        {openRemarkId === m.id ? <div className="mt-2 min-w-[220px]">{renderRemarkBox(m)}</div> : null}
                      </td>
                    </tr>
                    {isExpanded ? (
                      <tr className="bg-slate-50">
                        <td colSpan={15} className="border border-slate-200 px-4 py-3">{renderDetails(m)}</td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })
            )}
            {filteredList.length > 0 ? (
              <tr className="bg-indigo-50 font-black">
                <td className="border border-slate-200 px-2 py-2" colSpan={3}>TOTAL ({filteredList.length})</td>
                {OPT_COLS.filter((c) => show(c) && !["MRR Qty", "Inv Qty", "Item Value"].includes(c)).map((c) => <td key={c} className="border border-black" />)}
                {show("MRR Qty") && <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{filteredList.reduce((a, m) => a + m.lines.reduce((s2, l) => s2 + (l.actualQty || l.qty || 0), 0), 0).toFixed(2)}</td>}
                {show("Inv Qty") && <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{filteredList.reduce((a, m) => a + m.lines.reduce((s2, l) => s2 + (l.invoiceQty || 0), 0), 0).toFixed(2)}</td>}
                {show("Item Value") && <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{filteredList.reduce((a, m) => a + getItemValue(m), 0).toFixed(2)}</td>}
                <td className="border border-black" />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* Phone cards */}
      <div className="space-y-3 md:hidden">
        {filteredList.length > 0 ? (
          <label className="flex items-center gap-2 px-1 text-sm font-bold">
            <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="h-4 w-4 accent-indigo-600" />
            Select all ({filteredList.length})
          </label>
        ) : null}
        {pagination.paginatedItems.map((m) => {
          const isExpanded = expandedIds.includes(m.id);
          const mrrQty = m.lines.reduce((sum, l) => sum + (l.actualQty || l.qty || 0), 0);
          const invQty = m.lines.reduce((sum, l) => sum + (l.invoiceQty || 0), 0);
          return (
            <div key={m.id} className={cn("rounded-md border-2 border-black bg-white p-3", selectedIds.includes(m.id) && "border-indigo-700 bg-indigo-50/50")}>
              <div className="flex items-start gap-2">
                <input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => toggleSelect(m.id)} className="mt-1 h-4 w-4 shrink-0 accent-indigo-600" aria-label={`Select ${m.transactionNo}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-black">{m.transactionNo}</span>
                    <StatusBadge status={m.status} />
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-slate-600">
                    {formatDate(m.date)} · {getFirmName(m)} · {mrrTypeLabel(m.mrrType, m as any) || "-"}{m.gateEntryNo ? ` · ${m.gateEntryNo}` : ""}
                  </div>
                  <div className="mt-1 text-sm font-semibold">{getSupplierName(m.supplierId)}</div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 rounded bg-slate-50 px-2 py-1.5 text-xs">
                <div><div className="font-bold text-slate-500">MRR Qty</div><div className="font-bold tabular-nums">{mrrQty.toFixed(2)}</div></div>
                <div><div className="font-bold text-slate-500">Inv Qty</div><div className="font-bold tabular-nums">{invQty.toFixed(2)}</div></div>
                <div className="text-right"><div className="font-bold text-slate-500">Item Value</div><div className="text-sm font-black tabular-nums">{getItemValue(m).toFixed(2)}</div></div>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleExpanded(m.id)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1.5 text-xs font-bold"
                >
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {m.lines.length} {m.lines.length === 1 ? "item" : "items"}
                </button>
                {renderActions(m, "lg")}
              </div>
              {openRemarkId === m.id ? <div className="mt-2">{renderRemarkBox(m)}</div> : null}
              {isExpanded ? <div className="mt-2">{renderDetails(m)}</div> : null}
            </div>
          );
        })}
      </div>

      <ClientPagination
        page={pagination.page}
        pageSize={pagination.pageSize}
        totalItems={pagination.totalItems}
        onPageChange={pagination.setPage}
        onPageSizeChange={pagination.setPageSize}
      />
      {partyMrr ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded border-2 border-black bg-white p-4">
            <h2 className="text-lg font-black">Change party</h2>
            <p className="mt-1 text-sm text-slate-700">
              MRR {partyMrr.transactionNo || "-"}{partyMrr.gateEntryNo ? ` and gate entry ${partyMrr.gateEntryNo}` : ""}. Now: <b>{getSupplierName(partyMrr.supplierId) || "-"}</b>
            </p>
            <p className="mt-1 text-xs text-slate-600">Numbers and firm stay the same. If a line is linked to a PO, remove that PO link in the MRR first.</p>
            {partyMrr.partyChangeNote ? <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{partyMrr.partyChangeNote}</p> : null}
            <div className="mt-3">
              <FirmSelect value={partyChoice} onChange={setPartyChoice} options={partyChoiceOptions} placeholder="Select Party..." />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPartyMrr(null)} className="rounded border-2 border-black px-3 py-1.5 font-bold">Cancel</button>
              <button type="button" disabled={partySaving || !partyChoice || partyChoice === partyMrr.supplierId} onClick={() => void saveParty()} className="rounded border-2 border-black bg-sky-700 px-3 py-1.5 font-bold text-white disabled:opacity-50">{partySaving ? "Saving..." : "Change party"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {cfoEditMrr ? <MrrCfoEditDialog mrr={cfoEditMrr} suppliers={suppliers as any} materials={materials as any} onClose={() => setCfoEditMrr(null)} /> : null}
    </div>
  );
}

const ACTIONABLE_STATUSES = ["Pending PH", "Pending Accounts", "Pending MD"];

const STATUS_STYLES: Record<string, string> = {
  "Pending PH": "bg-amber-100 text-amber-900 border-amber-300",
  "Pending Accounts": "bg-sky-100 text-sky-900 border-sky-300",
  "Pending MD": "bg-violet-100 text-violet-900 border-violet-300",
};

function statusLabel(status?: string) {
  return status === "Pending PH" ? "Plant Head" : status === "Pending Accounts" ? "Accounts" : status === "Pending MD" ? "MD" : status || "-";
}

function StatusBadge({ status }: { status?: string }) {
  const label = statusLabel(status);
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold", STATUS_STYLES[status || ""] || "border-slate-300 bg-slate-100 text-slate-700")}>
      {label}
    </span>
  );
}
