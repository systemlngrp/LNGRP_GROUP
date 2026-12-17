import { useMemo, useState } from "react";
import { friendlyWhatsappError } from "../lib/whatsappErrorText";
import { CheckCircle2, Eye, EyeOff, FileText, Filter, LockKeyhole, MessageCircle, Plus, Search, Send, ShieldCheck, X, XCircle, Zap } from "lucide-react";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox, SelectFilter } from "../components/ReportFilterBox";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { NAVIGATION, NavEntry, NavGroup } from "../components/Sidebar";
import { Spinner } from "../components/Spinner";
import { WhatsappConfig } from "../types";
import { DEFAULT_QC_SCORE_MESSAGE, QC_SCORE_MENU } from "../lib/qcScore";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { DATED_WHATSAPP_REPORTS, PAUSED_TIMED_WHATSAPP_REPORTS, DEFAULT_WHATSAPP_REPORT_MESSAGES, FIRM_WHATSAPP_REPORTS, whatsappReportKeyForMenu } from "../lib/reports/whatsappReports";
import { WhatsappReportSendHistory } from "../components/WhatsappReportSendHistory";
import { getFirmOptions } from "../lib/firmDisplay";

type MenuOption = { label: string; value: string };
type SendResult = {
  kind: "sending" | "success" | "failure" | "not-configured" | "no-current-data";
  menuLabel: string;
  message?: string;
};

type StatusFilter = "all" | "active" | "inactive";

const QC_COMPLAINT_MENU = "/quality/complaints/form";
const DEFAULT_QC_COMPLAINT_MESSAGE = `🚨 *QC Complaint Alert*

*Complaint No.:* {{complaintNo}}
*Complaint Date:* {{dateOfComplaint}}
*Job / Lot No.:* {{lotNo}}
*Party:* {{partyName}}
*Item:* {{itemName}}
*ERP Code:* {{erpCode}}
*Nature:* {{natureOfComplaint}}
*Quantity:* {{quantity}}
*Area:* {{areaOfIssue}}
*Issue Details:* {{issueDetails}}
*Photos:* Attached separately.

Please review this complaint and take the necessary action.`;
const BOARDLINE_QC_MENU = "/quality/boardline-qc/form";
const DEFAULT_BOARDLINE_QC_MESSAGE = `📋 *BOARDLINE QC CHECK*

*Job No.:* {{jobNo}}
*Party Name:* {{partyName}}
*Item Name:* {{itemName}}
*ERP Code:* {{erp}}

*Sampling Plan Qty.:* {{samplingPlanQty}}
*Check No.:* {{samplingCheckNo}}

*Size Details*
*Standard (Flap - Height - Flap):* {{standard}}
*Actual - Operator Side:* {{flapHeightFlapOperatorSide}}
*Actual - Drive Side:* {{flapHeightFlapDriveSide}}

*Cutting Size Required:* {{cuttingSizeRequired}}
*Cutting Size Achieved:* {{cuttingSizeMm}}

*Board Details*
*B.GSM:* {{boardGsm}}
*Type of Flute:* {{typeOfFlute}}
*Board Thickness:* {{boardThickness}}
*Moisture:* {{moisture}}
*Sheet Weight:* {{sheetWeightGrams}}

*BOARDLINE REMARKS*
{{boardlineRemarks}}

*QC Person:* {{qcPerson}}

*PRINTING ARTWORK*
{{printingArtwork}}`;
const PRINTING_QC_MENU = "/quality/printing-qc/form";
const PRINTING_SHIFT_MENU = "/reports/printing-shift";
const LOADING_SLIP_MENU = "/loading/master";
const MRR_MENU = "/material-in/master";
const REEL_RETURN_MENU = "/material-movement/reel-return";
const GATE_ENTRY_MENU = "/gate-entry/master";
const DEFAULT_GATE_ENTRY_MESSAGE = `🚛 *GATE ENTRY*

*Gate Entry No.:* {{gateEntryNo}}
*Date:* {{date}}
*Timestamp:* {{timestamp}}
*Firm:* {{firmName}}
*Purpose:* {{purpose}}
*Supplier:* {{supplier}}
*Invoice No.:* {{invoiceNo}}
*Invoice Value:* ₹{{invoiceValue}}
*Truck No.:* {{truckNo}}
*Gate Pass No.:* {{sourceGatePassNo}}
*Photos:* {{photoCount}}

📷 Gate Entry photos attached.`;
const DEFAULT_PRINTING_SHIFT_MESSAGE = `*Printing Report – {{shift}} Shift {{sendDate}}*
({{shiftPeriod}})

{{machineLines}}

*Bobst Printer:* {{bobstQty}}
*Big Printer:* {{bigQty}}
*Small Printer:* {{smallQty}}

*Total Qty in Shift:* {{totalQty}}
*Boxes Per Hour:* {{boxesPerHour}}`;
/** Messages for screens that are not in the menu (sent by the server on a timer). */
const EXTRA_MENU_OPTIONS: MenuOption[] = [
  { label: "Production / Printing Reporting – Shift Report (Machine-wise)", value: PRINTING_SHIFT_MENU },
];
const DEFAULT_LOADING_SLIP_MESSAGE = `🚚 *LOADING SLIP*

*Slip No.:* {{slipNo}}
*Date:* {{date}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP Code:* {{erpCode}}
*Truck No.:* {{truckNo}}
*Total Quantity:* {{totalQty}}
*Loading Source:* {{loadingSource}}

📄 Loading Slip PDF attached.`;
const DEFAULT_MRR_MESSAGE = `📦 *MATERIAL RECEIPT REPORT (MRR)*

*MRR No.:* {{transactionNo}}
*MRR Date:* {{date}}
*Supplier:* {{supplier}}
*Invoice No.:* {{invoiceNo}}
*Invoice Date:* {{invDate}}
*MRR Type:* {{mrrType}}
*Total Quantity:* {{totalQty}}
*Total Amount:* {{totalAmount}}
*Reel Count:* {{reelCount}}

📄 MRR PDF attached.
📄 QC Reel Labels A4 and A3 attached for Reel MRR.`;
const DEFAULT_REEL_RETURN_MESSAGE = `🔁 *REEL RETURN*

*Return No.:* {{returnNo}}
*Date:* {{date}}
*Job No.:* {{jobNo}}
*Total Reels:* {{totalReels}}
*Total Weight:* {{totalWeightKg}} KG
*Remarks:* {{remarks}}

📄 Reel Return PDF attached.`;
const DEFAULT_PRINTING_QC_MESSAGE = `🖨️ *PRINTING QC CHECK*

*Job No.:* {{jobNo}}
*Party Name:* {{partyName}}
*Item Name:* {{itemName}}
*ERP:* {{erp}}

*Sampling Plan Qty.:* {{samplingPlanQty}}
*Check No.:* {{samplingCheckNo}}

*Box Size Details*
*Standard Box Size (L x W x H):* {{standardBoxSize}}
*Box Size Achieved (L x W x H):* {{boxSizeAchieved}}

*CS / BS Details*
*CS (Standard):* {{csStandard}}
*BS (Standard):* {{bsStandard}}
*BS Achieved:* {{bsAchieved}}

*Board Details*
*Board Thickness (Before):* {{boardThicknessBefore}}
*Board Thickness:* {{boardThickness}}
*Box Weight (Grams):* {{boxWeightGrams}}

*Printing Colour Details*
*Printing Colour 1 (Standard):* {{printingColor1Standard}}
*Colour 1 (Actual):* {{colour1Actual}}

*STANDARD ARTWORK*
{{standardArtwork}}

*QC Person:* {{qcPerson}}
*Operator Name:* {{operatorName}}`;

/** "9:00, 14:30" -> "09:00, 14:30"; null when a part is not a valid time. */
function normalizeSendTimes(value: string) {
  const parts = value.split(/[,;\s]+/).map((part) => part.trim()).filter(Boolean);
  const times: string[] = [];
  for (const part of parts) {
    const match = part.match(/^(\d{1,2})[:.](\d{2})$/);
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
    times.push(`${match[1].padStart(2, "0")}:${match[2]}`);
  }
  return Array.from(new Set(times)).sort().join(", ");
}

const NEW_ORDER_MENU = "/orders/form";
/** Sent once when a new order is saved in the Order Form (7-Dec-2026). */
const DEFAULT_NEW_ORDER_MESSAGE = `🧾 *NEW ORDER*

*Order No.:* {{orderNo}}
*Date:* {{orderDate}}
*Firm:* {{firm}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP:* {{erpCode}}
*PO No.:* {{poNumber}}
*Qty:* {{qty}}   *Rate:* ₹{{rate}}   *Value:* ₹{{value}}
*Order By:* {{orderBy}}
*Schedules:*
{{scheduleLines}}`;

const UNLINKED_SCHEDULE_MENU = "/orders/new-schedule";
/** Unlinked Schedule (8-Dec-2026): sent to the New Order group; only this text is used from here. */
const DEFAULT_UNLINKED_SCHEDULE_MESSAGE = `📅 *UNLINKED SCHEDULE*
_Order not linked yet_

*No.:* {{uschNo}}
*Customer:* {{customer}}
*Item:* {{itemName}}
*ERP:* {{erpCode}}
*Schedule Date:* {{scheduleDate}}
*Qty:* {{qty}}
*PO No.:* {{poNumber}}
*Remarks:* {{remarks}}
*Entered By:* {{enteredBy}}`;

function defaultMessageForMenu(menu: string) {
  const reportKey = whatsappReportKeyForMenu(menu);
  if (reportKey) return DEFAULT_WHATSAPP_REPORT_MESSAGES[reportKey];
  if (menu === QC_SCORE_MENU) return DEFAULT_QC_SCORE_MESSAGE;
  if (menu === PRINTING_SHIFT_MENU) return DEFAULT_PRINTING_SHIFT_MESSAGE;
  if (menu === NEW_ORDER_MENU) return DEFAULT_NEW_ORDER_MESSAGE;
  if (menu === UNLINKED_SCHEDULE_MENU) return DEFAULT_UNLINKED_SCHEDULE_MESSAGE;
  if (menu === LOADING_SLIP_MENU) return DEFAULT_LOADING_SLIP_MESSAGE;
  if (menu === MRR_MENU) return DEFAULT_MRR_MESSAGE;
  if (menu === REEL_RETURN_MENU) return DEFAULT_REEL_RETURN_MESSAGE;
  if (menu === GATE_ENTRY_MENU || menu === "/gate-entry/form") return DEFAULT_GATE_ENTRY_MESSAGE;
  if (menu === BOARDLINE_QC_MENU) return DEFAULT_BOARDLINE_QC_MESSAGE;
  if (menu === PRINTING_QC_MENU) return DEFAULT_PRINTING_QC_MESSAGE;
  return DEFAULT_QC_COMPLAINT_MESSAGE;
}

function collectMenuOptions(groups: NavGroup[]): MenuOption[] {
  const options: MenuOption[] = [];
  const seen = new Set<string>();
  const visit = (entry: NavEntry, section: string) => {
    if ("items" in entry) {
      entry.items.forEach((child) => visit(child, entry.section));
      return;
    }
    if (!entry.href || seen.has(entry.href)) return;
    seen.add(entry.href);
    options.push({ label: `${section} / ${entry.name}`, value: entry.href });
  };
  groups.forEach((group) => group.items.forEach((entry) => visit(entry, group.section)));
  EXTRA_MENU_OPTIONS.forEach((option) => { if (!seen.has(option.value)) { seen.add(option.value); options.push(option); } });
  return options.sort((a, b) => a.label.localeCompare(b.label));
}

export function WhatsappMaster() {
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [configs, , , configsApi] = useData<WhatsappConfig>("whatsapp_configs", []);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [menuFilter, setMenuFilter] = useState("all");
  const [previewConfig, setPreviewConfig] = useState<WhatsappConfig | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loginId, setLoginId] = useState("");
  const [pass, setPass] = useState("");
  const [editingPassSaved, setEditingPassSaved] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [menu, setMenu] = useState("");
  const [message, setMessage] = useState("");
  const [active, setActive] = useState<"Yes" | "No">("Yes");
  const [sendTimes, setSendTimes] = useState("");
  const [reportFirmId, setReportFirmId] = useState("");
  const [reportDay, setReportDay] = useState("Tomorrow");
  // New Order message: users whose order punches send no message (owner, 7-Dec-2026).
  const [skipUsers, setSkipUsers] = useState<string[]>([]);
  const [users] = useData<any>("users", []);
  const activeUsers = useMemo(() => users.filter((row: any) => String(row.status || "Active") !== "Inactive").sort((a: any, b: any) => String(a.name || a.userId || "").localeCompare(String(b.name || b.userId || ""))), [users]);
  const [firms] = useData<any>("firms", [], { firmScope: "all", storageKey: "firms-all" });
  const firmOptions = useMemo(() => getFirmOptions(firms), [firms]);
  const formReportKey = whatsappReportKeyForMenu(menu);
  const formReportDated = Boolean(formReportKey && DATED_WHATSAPP_REPORTS.includes(formReportKey));
  const formReportPerFirm = Boolean(formReportKey && FIRM_WHATSAPP_REPORTS.includes(formReportKey));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sendingConfigId, setSendingConfigId] = useState<string | null>(null);
  const [sendResult, setSendResult] = useState<SendResult | null>(null);
  const menuOptions = useMemo(() => collectMenuOptions(NAVIGATION.filter((group) => group.section !== "Sales Analysis")), []);

  const filteredConfigs = useMemo(() => {
    const words = searchWords(searchTerm);
    const menuLabelOf = (value: string) => menuOptions.find((option) => option.value === value)?.label || value;
    return [...configs]
      .filter((config) => statusFilter === "all" || (statusFilter === "active" ? config.active !== "No" : config.active === "No"))
      .filter((config) => menuFilter === "all" || config.menu === menuFilter)
      .filter((config) => matchesTableSearch([config.loginId, config.groupId, menuLabelOf(config.menu), config.menu, config.message, config.active !== "No" ? "Active" : "Inactive"], words))
      .sort((a, b) => String(a.loginId).localeCompare(String(b.loginId)));
  }, [configs, searchTerm, statusFilter, menuFilter, menuOptions]);
  const { sorted: sortedConfigs, sort, toggle: toggleSort } = useTableSort(filteredConfigs, (config, key) => {
    switch (key) {
      case "menu": return menuOptions.find((option) => option.value === config.menu)?.label || config.menu;
      case "active": return config.active !== "No" ? "Active" : "Inactive";
      default: return (config as any)[key];
    }
  }, [menuOptions]);

  const activeCount = configs.filter((config) => config.active !== "No").length;
  const inactiveCount = configs.length - activeCount;
  const clearFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setMenuFilter("all");
  };
  const menuLabel = (value: string) => menuOptions.find((option) => option.value === value)?.label || value;
  const placeholderCount = (value: string) => (value.match(/\{\{[^}]+\}\}/g) || []).length;

  const resetForm = () => {
    setEditingId(null);
    setLoginId("");
    setPass("");
    setShowPass(false);
    setEditingPassSaved(false);
    setGroupId("");
    setMenu(QC_COMPLAINT_MENU);
    setMessage(defaultMessageForMenu(QC_COMPLAINT_MENU));
    setActive("Yes");
    setSendTimes("");
    setReportFirmId("");
    setReportDay("Tomorrow");
    setSkipUsers([]);
    setIsFormOpen(false);
  };

  const openCreate = () => {
    setEditingId(null);
    setLoginId("");
    setPass("");
    setShowPass(false);
    setEditingPassSaved(false);
    setGroupId("");
    setMenu(QC_COMPLAINT_MENU);
    setMessage(defaultMessageForMenu(QC_COMPLAINT_MENU));
    setActive("Yes");
    setSendTimes("");
    setReportFirmId("");
    setReportDay("Tomorrow");
    setSkipUsers([]);
    setIsFormOpen(true);
  };

  const openEdit = (config: WhatsappConfig) => {
    setEditingId(config.id);
    setLoginId(config.loginId);
    setPass("");
    setShowPass(false);
    setEditingPassSaved(config.passSaved === "Yes");
    setGroupId(config.groupId);
    setMenu(config.menu);
    setMessage(config.message);
    setActive(config.active === "No" ? "No" : "Yes");
    setSendTimes(config.sendTimes || "");
    setReportFirmId(config.reportFirmId || "");
    setReportDay(config.reportDay || "Tomorrow");
    try { const parsed = JSON.parse(String(config.skipUsers || "[]")); setSkipUsers(Array.isArray(parsed) ? parsed.map(String) : []); } catch { setSkipUsers([]); }
    setIsFormOpen(true);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = {
      loginId: loginId.trim(),
      pass,
      groupId: groupId.trim(),
      menu: menu.trim(),
      message: message.trim(),
    };
    if (editingId && !editingPassSaved && !normalized.pass.trim()) {
      alert("No password is saved for this configuration yet. Enter the Message Auto Sender password.");
      return;
    }
    if (!normalized.loginId || !normalized.groupId || !normalized.menu || !normalized.message || (!editingId && !normalized.pass)) {
      alert("LoginID, Pass, GroupId, Menu, and Message are required.");
      return;
    }
    if (normalized.pass.trim() === "********") {
      alert("Enter the real Pass; the masked value cannot be saved as a password.");
      return;
    }
    const normalizedTimes = formReportKey || menu === QC_SCORE_MENU ? normalizeSendTimes(sendTimes) : "";
    if (normalizedTimes === null) {
      alert("Send Times must be times like 09:00, 14:30 (24-hour), separated by commas.");
      return;
    }
    const duplicate = configs.some((config) =>
      config.id !== editingId &&
      config.loginId.trim().toLowerCase() === normalized.loginId.toLowerCase() &&
      config.groupId.trim().toLowerCase() === normalized.groupId.toLowerCase() &&
      config.menu === normalized.menu
    );
    if (duplicate) {
      alert("A WhatsApp configuration already exists for this LoginID, GroupId, and Menu.");
      return;
    }
    setIsSubmitting(true);
    try {
      const timestamp = new Date().toISOString();
      const nextConfig: WhatsappConfig = {
        id: editingId || crypto.randomUUID(),
        loginId: normalized.loginId,
        groupId: normalized.groupId,
        menu: normalized.menu,
        message: normalized.message,
        active,
        sendTimes: normalizedTimes || "",
        reportFirmId: formReportPerFirm ? reportFirmId : "",
        reportDay: formReportDated ? reportDay : "",
        skipUsers: normalized.menu === NEW_ORDER_MENU ? JSON.stringify(skipUsers) : "",
        updatedBy: user?.name || user?.email || "System User",
        updateTimestamp: timestamp,
      };
      const payload: WhatsappConfig = normalized.pass ? { ...nextConfig, pass: normalized.pass } : nextConfig;
      const response = await fetch("/api/whatsapp-configs", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getDataAuthHeaders() },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || "Failed to save WhatsApp configuration.");
      }
      await configsApi.refresh({ force: true });
      resetForm();
    } catch (error) {
      console.error("Failed to save WhatsApp configuration:", error);
      const message = (error as Error).message;
      const safeValidationMessages = new Set([
        "Pass is required for a new WhatsApp configuration.",
        "Enter the real Pass; the masked value cannot be saved as a password.",
        "The stored Pass must be replaced. Enter the current Message Auto Sender password.",
      ]);
      alert(safeValidationMessages.has(message) ? message : "Failed to save WhatsApp configuration.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const sendCurrent = async (config: WhatsappConfig) => {
    if (config.active === "No" || sendingConfigId) return;
    setSendingConfigId(config.id);
    const menuLabel = menuOptions.find((option) => option.value === config.menu)?.label || config.menu;
    setSendResult({ kind: "sending", menuLabel });
    try {
      const response = await fetch(`/api/whatsapp-configs/${encodeURIComponent(config.id)}/send-current`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getDataAuthHeaders() },
      });
      const result = await response.json().catch(() => ({}));
      const status = String(result.status || "Failed");
      if (status === "Sent" && result.warning) setSendResult({ kind: "success", menuLabel, message: String(result.warning) });
      else if (status === "Sent" && result.templateFallback) setSendResult({ kind: "success", menuLabel, message: "Template sent successfully. No current data was found, so the saved template was sent as-is." });
      else if (status === "Sent" && result.attachmentsSent) setSendResult({ kind: "success", menuLabel, message: "Message sent successfully with photos/PDF." });
      else if (status === "Sent") setSendResult({ kind: "success", menuLabel, message: "Message sent successfully." });
      else if (status === "No Current Data") setSendResult({ kind: "no-current-data", menuLabel, message: "No current data is available for this template." });
      else if (status === "Not Configured") setSendResult({ kind: "not-configured", menuLabel, message: "No active WhatsApp configuration or valid credentials found." });
      else setSendResult({ kind: "failure", menuLabel, message: friendlyWhatsappError(result.error || "Message sending failed.", menuLabel) });
    } catch {
      setSendResult({ kind: "failure", menuLabel, message: "Message sending failed. Please try again." });
    } finally {
      setSendingConfigId(null);
    }
  };

  if (!canManage) {
    return <div className="rounded-2xl border border-red-200 bg-red-50 p-6 font-bold text-red-700">You do not have permission to manage WhatsApp configurations.</div>;
  }

  return (
    <div className="space-y-6">
      {isFormOpen ? (
        <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-200">
          <div className="flex flex-wrap justify-between items-start gap-4 mb-8">
            <div>
              <h2 className="text-xl font-bold uppercase tracking-tight text-black">{editingId ? "Edit WhatsApp Configuration" : "New WhatsApp Configuration"}</h2>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={resetForm} className="px-8 py-3 rounded-2xl border border-slate-300 text-indigo-700 font-bold hover:bg-slate-50">Cancel</button>
              <button type="submit" form="whatsapp-form" disabled={isSubmitting} className="px-8 py-3 rounded-2xl bg-indigo-700 text-white font-bold hover:bg-indigo-800 disabled:opacity-50">
                {isSubmitting ? <Spinner size={18} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>
          <form id="whatsapp-form" onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-5 max-w-5xl">
            <label className="space-y-2"><span className="text-blue-700 font-bold">LoginID <span className="text-red-500">*</span></span><input value={loginId} onChange={(e) => setLoginId(e.target.value)} required className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500" /></label>
            <label className="space-y-2"><span className="flex flex-wrap items-center gap-2 text-blue-700 font-bold">Pass {!editingId || !editingPassSaved ? <span className="text-red-500">*</span> : null}{editingId ? (editingPassSaved ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-black text-emerald-700"><CheckCircle2 size={12} /> Saved</span> : <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-black text-red-700"><XCircle size={12} /> Password missing – enter it</span>) : null}</span><div className="relative"><input type={showPass ? "text" : "password"} value={pass} onChange={(e) => setPass(e.target.value)} required={!editingId || !editingPassSaved} autoComplete="new-password" placeholder={editingId && editingPassSaved ? "Password saved – leave blank to keep it" : "Enter password"} className={`w-full rounded-2xl border px-5 py-4 pr-14 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 ${editingId && !editingPassSaved ? "border-red-400" : "border-slate-300"}`} /><button type="button" onClick={() => setShowPass((value) => !value)} aria-label={showPass ? "Hide typed password" : "Show typed password"} title={showPass ? "Hide what you typed" : "Show what you typed"} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:bg-slate-100">{showPass ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>{editingId && editingPassSaved ? <span className="block text-xs font-semibold text-slate-500">The saved password is kept unless you type a new one.</span> : null}</label>
            <label className="space-y-2"><span className="text-blue-700 font-bold">GroupId <span className="text-red-500">*</span></span><input value={groupId} onChange={(e) => setGroupId(e.target.value)} required className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500" /></label>
            <label className="space-y-2"><span className="text-blue-700 font-bold">Menu <span className="text-red-500">*</span></span><select value={menu} onChange={(e) => { const nextMenu = e.target.value; setMenu(nextMenu); if (!editingId) setMessage(defaultMessageForMenu(nextMenu)); }} required className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"><option value="">Select menu</option>{menuOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="space-y-2 md:col-span-2"><span className="text-blue-700 font-bold">Auto-message template <span className="text-red-500">*</span></span><textarea value={message} onChange={(e) => setMessage(e.target.value)} required rows={5} className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500" /></label>
            <label className="space-y-2"><span className="text-blue-700 font-bold">Status</span><select value={active} onChange={(e) => setActive(e.target.value === "No" ? "No" : "Yes")} className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"><option value="Yes">Active</option><option value="No">Inactive</option></select></label>
            {menu === NEW_ORDER_MENU ? (
              <div className="md:col-span-2 space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4">
                <div className="font-bold text-amber-900">Don't send the New Order message when these users punch an order</div>
                <div className="grid max-h-64 grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-slate-300 bg-white p-3 sm:grid-cols-2">
                  {activeUsers.length === 0 ? <div className="text-sm text-slate-500">No active users found.</div> : activeUsers.map((row: any) => {
                    const id = String(row.id);
                    return (
                      <label key={id} className="flex items-center gap-2 text-sm text-black">
                        <input type="checkbox" checked={skipUsers.includes(id)} onChange={(e) => setSkipUsers((current) => e.target.checked ? Array.from(new Set([...current, id])) : current.filter((value) => value !== id))} className="h-4 w-4" />
                        <span className="font-semibold">{row.name || row.userId}</span>
                        <span className="text-slate-500">({row.userId})</span>
                      </label>
                    );
                  })}
                </div>
                <div className="text-xs font-semibold text-slate-600">Ticked: {skipUsers.length}. Orders punched (Order By) by anyone else still send the message.</div>
              </div>
            ) : null}
            {menu === PRINTING_SHIFT_MENU ? (
              <div className="md:col-span-2 text-xs font-semibold text-slate-500">Sent only for today: last night's shift at 7:30 AM and today's Day shift at 7:30 PM (older shifts are never sent). Message fields: {"{{sendDate}} (today) {{shift}} (Day / Night) {{shiftPeriod}} (hours, with dates for Night) {{date}} (shift date) {{shiftHours}} {{machineLines}} (jobs grouped by Bobst / Big / Small Printer) {{bobstQty}} {{bigQty}} {{smallQty}} {{totalQty}} {{boxesPerHour}} {{jobLines}} (all jobs in one list)"}</div>
            ) : null}
            {formReportKey ? (
              <>
                <label className="space-y-2"><span className="text-blue-700 font-bold">Send Times (India time)</span><input value={sendTimes} onChange={(e) => setSendTimes(e.target.value)} placeholder="09:00, 14:00, 18:00" className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500" /><span className="block text-xs font-semibold text-slate-500">{!formReportDated ? "PDF as on that time." : `PDF of ${reportDay.toLowerCase()}'s plan.`} Leave blank for no timed sends; the page's WhatsApp button still works.</span>{formReportKey && PAUSED_TIMED_WHATSAPP_REPORTS.includes(formReportKey) ? <span className="block rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900">Timed sends are paused for this report for now. Saved times are kept.</span> : null}</label>
                {formReportDated ? (
                  <label className="space-y-2"><span className="text-blue-700 font-bold">Plan Date (timed PDF)</span><select value={reportDay} onChange={(e) => setReportDay(e.target.value)} className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"><option value="Yesterday">Yesterday</option><option value="Today">Today</option><option value="Tomorrow">Tomorrow</option></select></label>
                ) : null}
                {formReportPerFirm ? (
                  <label className="space-y-2"><span className="text-blue-700 font-bold">Firm (timed PDF)</span><select value={reportFirmId} onChange={(e) => setReportFirmId(e.target.value)} className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"><option value="">All firms</option>{firmOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                ) : null}
                <div className="md:col-span-2 text-xs font-semibold text-slate-500">Message fields: {formReportKey === "production-plan" ? "{{date}} {{firm}} {{jobs}} {{totalQty}} {{totalPaperWeight}} {{totalValue}}" : formReportKey === "dispatch-plan" ? "{{date}} {{plans}} {{planned}} {{invoiced}} {{cancelled}} {{pending}}" : formReportKey === "php-planning" || formReportKey === "plate-planning" ? "{{dateTime}} {{firm}} {{schedules}} {{required}} {{planned}} {{remaining}}" : formReportKey === "php-production-plan" || formReportKey === "plate-production-plan" ? "{{date}} {{jobs}} {{planned}} {{produced}} {{balance}} {{shiftLines}}" : "{{dateTime}} {{plans}} {{planned}} {{loaded}} {{pending}}"}</div>
              </>
            ) : menu === QC_SCORE_MENU ? (
              // Owner 12-Dec-2026: QC Score sent automatically at these times (yesterday's full-day score).
              <>
                <label className="space-y-2"><span className="text-blue-700 font-bold">Send Times (India time)</span><input value={sendTimes} onChange={(e) => setSendTimes(e.target.value)} placeholder="09:00, 18:00" className="w-full rounded-2xl border border-slate-300 px-4 py-3 text-black" /></label>
                <div className="md:col-span-2 text-xs font-semibold text-slate-500">At each time, yesterday's full-day QC Score is sent to the group (once per time per day). Leave blank for manual Send only.</div>
              </>
            ) : null}
          </form>
        </div>
      ) : (
        <>
          <MasterHeader title="WhatsApp Master" addLabel="Add WhatsApp" onAdd={openCreate} />

          <ReportFilterBox search={searchTerm} onSearch={setSearchTerm} hasFilters={Boolean(searchTerm || statusFilter !== "all" || menuFilter !== "all")} onClear={clearFilters} inlineClear>
            <SelectFilter label="Status" value={statusFilter === "all" ? "" : statusFilter} onChange={(value) => setStatusFilter((value || "all") as StatusFilter)} options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} />
            <SelectFilter label="Menu" value={menuFilter === "all" ? "" : menuFilter} onChange={(value) => setMenuFilter(value || "all")} options={menuOptions.map((option) => ({ value: option.value, label: option.label }))} wide />
          </ReportFilterBox>

          <div className="flex flex-wrap gap-x-4 text-xs font-bold text-slate-700"><span>{filteredConfigs.length} of {configs.length} configurations</span><span className="text-emerald-700">{activeCount} active</span><span>{inactiveCount} inactive</span></div>

          {sendResult ? <div role={sendResult.kind === "failure" ? "alert" : "status"} className={`flex items-center justify-between gap-4 rounded-2xl border px-5 py-3 font-semibold ${sendResult.kind === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : sendResult.kind === "failure" ? "border-red-300 bg-red-50 text-red-800" : sendResult.kind === "sending" ? "border-blue-300 bg-blue-50 text-blue-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
            <span className="flex items-center gap-2">{sendResult.kind === "success" ? <CheckCircle2 size={18} /> : sendResult.kind === "failure" ? <XCircle size={18} /> : sendResult.kind === "sending" ? <Zap size={18} /> : <ShieldCheck size={18} />}<span>{sendResult.kind === "sending" ? `Sending current ${sendResult.menuLabel} message...` : `${sendResult.menuLabel}: ${sendResult.message}`}</span></span>
            {sendResult.kind !== "sending" ? <button type="button" onClick={() => setSendResult(null)} aria-label="Dismiss send result" className="shrink-0 rounded-lg px-2 text-lg leading-none hover:bg-black/10">×</button> : null}
          </div> : null}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4"><div><h3 className="font-black text-slate-900">Configured senders</h3><p className="text-sm font-medium text-slate-500">Showing {filteredConfigs.length} of {configs.length} configurations</p></div><span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600"><LockKeyhole size={14} /> Credentials protected</span></div>
            <div className="overflow-x-auto"><table className="min-w-[1060px] w-full border-collapse"><thead className="sticky top-0 z-30 bg-slate-900 text-left text-xs uppercase tracking-wider text-white"><tr><th className="px-5 py-4"><SortHeader label="Configuration" sortKey="loginId" sort={sort} onToggle={toggleSort} align="left" /></th><th className="px-5 py-4"><SortHeader label="GroupId" sortKey="groupId" sort={sort} onToggle={toggleSort} align="left" /></th><th className="px-5 py-4"><SortHeader label="Menu / Route" sortKey="menu" sort={sort} onToggle={toggleSort} align="left" /></th><th className="px-5 py-4"><SortHeader label="Message template" sortKey="message" sort={sort} onToggle={toggleSort} align="left" /></th><th className="px-5 py-4"><SortHeader label="Status" sortKey="active" sort={sort} onToggle={toggleSort} align="left" /></th><th className="px-5 py-4 text-right">Actions</th></tr></thead><tbody className="divide-y divide-slate-200">{filteredConfigs.length === 0 ? <tr><td colSpan={6} className="px-6 py-14 text-center"><FileText className="mx-auto mb-3 text-slate-300" size={34} /><div className="font-black text-slate-700">{configs.length === 0 ? "No WhatsApp configurations yet" : "No configurations match these filters"}</div><p className="mt-1 text-sm text-slate-500">{configs.length === 0 ? "Add a sender configuration to start delivering messages." : "Try clearing one or more filters."}</p></td></tr> : sortedConfigs.map((config, index) => { const isActive = config.active !== "No"; return <tr key={config.id} className={index % 2 ? "bg-slate-50/60" : "bg-white"}><td className="px-5 py-4 align-top"><div className="font-black text-slate-900">{config.loginId}</div>{config.passSaved === "Yes" ? <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-700"><LockKeyhole size={12} /> Password saved</div> : <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700"><LockKeyhole size={12} /> Password missing</div>}</td><td className="max-w-[210px] px-5 py-4 align-top"><div className="break-all font-mono text-sm font-semibold text-slate-700">{config.groupId}</div></td><td className="max-w-[220px] px-5 py-4 align-top"><div className="font-bold leading-snug text-slate-900">{menuLabel(config.menu)}</div><div className="mt-1 break-all font-mono text-xs text-slate-400">{config.menu}</div>{whatsappReportKeyForMenu(config.menu) ? <div className="mt-1 text-xs font-bold text-green-700">{config.sendTimes ? `Sends at ${config.sendTimes}${config.reportDay && DATED_WHATSAPP_REPORTS.includes(whatsappReportKeyForMenu(config.menu)!) ? ` · ${config.reportDay}'s plan` : ""}` : "No timed sends"}</div> : null}</td><td className="max-w-[390px] px-5 py-4 align-top"><div className="line-clamp-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{config.message}</div><div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-slate-400">{placeholderCount(config.message)} placeholders</span><button type="button" onClick={() => setPreviewConfig(config)} title="View" aria-label="View" className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-50"><Eye size={13} /> message</button></div></td><td className="px-5 py-4 align-top"><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-black ${isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}><span className={`h-1.5 w-1.5 rounded-full ${isActive ? "bg-emerald-500" : "bg-slate-400"}`} />{isActive ? "Active" : "Inactive"}</span></td><td className="px-5 py-4 align-top"><div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={() => void sendCurrent(config)} disabled={!isActive || Boolean(sendingConfigId)} title={!isActive ? "Activate this configuration to send" : "Send the current message"} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-black text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40">{sendingConfigId === config.id ? <Spinner size={14} className="text-white" /> : <Send size={14} />}{sendingConfigId === config.id ? "Sending..." : "Send Current"}</button><button type="button" onClick={() => openEdit(config)} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-black text-indigo-700 transition hover:bg-indigo-50"><Eye size={14} /> Open</button></div></td></tr>; })}</tbody></table></div>
            <div className="hidden">{filteredConfigs.length === 0 ? <div className="px-6 py-14 text-center"><FileText className="mx-auto mb-3 text-slate-300" size={34} /><div className="font-black text-slate-700">{configs.length === 0 ? "No WhatsApp configurations yet" : "No configurations match these filters"}</div><p className="mt-1 text-sm text-slate-500">Try clearing the filters or add a new configuration.</p></div> : sortedConfigs.map((config) => { const isActive = config.active !== "No"; return <article key={config.id} className="space-y-4 p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-black text-slate-900">{menuLabel(config.menu)}</h3><p className="mt-1 text-sm font-semibold text-slate-500">{config.loginId}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-black ${isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{isActive ? "Active" : "Inactive"}</span></div><div className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3 text-sm"><div><div className="text-xs font-bold uppercase tracking-wide text-slate-400">GroupId</div><div className="mt-1 break-all font-mono font-semibold text-slate-700">{config.groupId}</div></div><div><div className="text-xs font-bold uppercase tracking-wide text-slate-400">Password</div><div className={`mt-1 inline-flex items-center gap-1 font-bold ${config.passSaved === "Yes" ? "text-emerald-700" : "text-red-700"}`}><LockKeyhole size={14} /> {config.passSaved === "Yes" ? "Saved" : "Missing"}</div></div></div><div><div className="text-xs font-bold uppercase tracking-wide text-slate-400">Message template</div><div className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{config.message}</div><button type="button" onClick={() => setPreviewConfig(config)} title="View" aria-label="View" className="mt-2 inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2 py-1 text-xs font-bold text-indigo-700"><Eye size={13} /> message</button></div><div className="flex gap-2"><button type="button" onClick={() => void sendCurrent(config)} disabled={!isActive || Boolean(sendingConfigId)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-black text-white disabled:opacity-40">{sendingConfigId === config.id ? "Sending..." : "Send Current"}</button><button type="button" onClick={() => openEdit(config)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2.5 text-xs font-black text-indigo-700"><Eye size={14} /> Open</button></div></article>; })}</div>
          </div>
          <WhatsappReportSendHistory />
          {previewConfig ? <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="whatsapp-message-preview-title"><div className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl"><div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4"><div><h2 id="whatsapp-message-preview-title" className="font-black text-slate-900">Message template preview</h2><p className="mt-1 text-sm font-semibold text-slate-500">{menuLabel(previewConfig.menu)}</p></div><button type="button" onClick={() => setPreviewConfig(null)} aria-label="Close message preview" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div><div className="max-h-[65vh] overflow-y-auto whitespace-pre-wrap px-5 py-5 text-sm leading-7 text-slate-700">{previewConfig.message}</div><div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-4"><span className="text-xs font-bold text-slate-500">{placeholderCount(previewConfig.message)} placeholders · Credentials are protected</span><button type="button" onClick={() => setPreviewConfig(null)} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-black text-white hover:bg-indigo-800">Close</button></div></div></div> : null}
        </>
      )}
    </div>
  );
}
