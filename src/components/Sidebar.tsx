import { useEffect, useState, useMemo, useCallback } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Boxes,
  ClipboardList,
  Layers,
  FileText,
  FilePlus,
  UserCheck,
  UserCog,
  CheckCircle,
  Database,
  Hammer,
  Truck,
  Users,
  BarChart3,
  TrendingDown,
  Activity,
  Plus,
  Receipt,
  FlaskConical,
  BookOpenText,
  X,
  Search,
  ChevronDown,
  ChevronRight,
  Camera
  ,ArrowLeftRight,
  CalendarPlus,
  Link2,
  SlidersHorizontal,
  Target,
  Table2,
  Package,
  AlertTriangle,
  CalendarRange,
  Gauge,
  Trophy,
  Landmark,
  TrendingUp,
  Crown,
  BookUser,
  HandCoins,
  Lightbulb,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { cn } from "../lib/utils";
import { userDashboardName } from "../lib/dashboardName";
import { useSummarySheetUserColumns } from "../hooks/useSummarySheetUserColumns";

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isCollapsed: boolean;
}

export type NavItem = {
  name: string;
  href: string;
  icon: LucideIcon;
  countKey?: string;
  disabled?: boolean;
};

export type NavSubGroup = {
  section: string;
  items: NavEntry[];
};

export type NavEntry = NavItem | NavSubGroup;

export type NavGroup = {
  section: string;
  color: string;
  items: NavEntry[];
};

function isNavSubGroup(entry: NavEntry): entry is NavSubGroup {
  return "items" in entry;
}

const indentItems: NavItem[] = [
  { name: "Indent Form", href: "/indent/form", icon: ClipboardList },
  { name: "Pending Approval", href: "/indent/pending", icon: Activity, countKey: "/indent/pending" },
  { name: "Approved Indents", href: "/indent/approved", icon: Database, countKey: "/indent/approved" },
  { name: "Indents Ordered", href: "/indent/completed", icon: CheckCircle, countKey: "/indent/completed" },
  { name: "Rejected Indents", href: "/indent/rejected", icon: X, countKey: "/indent/rejected" },
];

const purchaseOrderItems: NavItem[] = [
  { name: "Indents Not Ordered", href: "/purchase-orders/pending-indent-lines", icon: Activity, countKey: "/purchase-orders/pending-indent-lines" },
  { name: "Pending PO Approval", href: "/purchase-orders/pending-approval", icon: UserCheck, countKey: "/purchase-orders/pending-approval" },
  { name: "Approved PO", href: "/purchase-orders/approved", icon: CheckCircle, countKey: "/purchase-orders/approved" },
  { name: "Rejected PO", href: "/purchase-orders/rejected", icon: X, countKey: "/purchase-orders/rejected" },
  { name: "PO Item Not Received", href: "/purchase-orders/item-not-received", icon: Activity, countKey: "/purchase-orders/item-not-received" },
  { name: "PO Item Cancelled", href: "/purchase-orders/item-cancelled", icon: X, countKey: "/purchase-orders/item-cancelled" },
  { name: "Purchase Order Master", href: "/purchase-orders/all", icon: Database, countKey: "/purchase-orders/all" },
  { name: "PO Terms", href: "/purchase-orders/terms", icon: ClipboardList },
];

const gateEntryItems: NavItem[] = [
  { name: "GE Form", href: "/gate-entry/form", icon: ClipboardList },
  { name: "Gate Entry Master", href: "/gate-entry/master", icon: Database },
  { name: "Cancelled Gate Entry Master", href: "/gate-entry/cancelled", icon: X },
];

const materialReceiptItems: NavItem[] = [
  { name: "Pending Material Receipt", href: "/material-receipt/pending-mrr", icon: Activity, countKey: "/material-receipt/pending-mrr" },
  { name: "Direct Service", href: "/material-in/direct-service", icon: FileText },
  { name: "Direct Service Master", href: "/material-in/direct-service-master", icon: Database },
  { name: "Material Receipt Master", href: "/material-in/master", icon: Database },
  { name: "Material Receipt (Itemized)", href: "/material-in/item-master", icon: Database },
  { name: "Pending MRR Approvals", href: "/material-receipt/approvals", icon: CheckCircle, countKey: "/material-receipt/approvals" },
  { name: "Pending Tally Posting", href: "/material-receipt/tally-posting", icon: FileText },
  { name: "Tally Posted MRR", href: "/material-receipt/tally-posted", icon: CheckCircle },
];

const materialIssueItems: NavItem[] = [
  { name: "Material Issue Form", href: "/material-movement/issue", icon: ClipboardList },
  { name: "QR Reel Issue", href: "/material-movement/reel-issue-return-scan", icon: Camera },
  { name: "Material Issue Master", href: "/material-movement/issue-master", icon: Database },
  { name: "Pending Daily Consumables Entry", href: "/material-movement/pending-non-job-issue", icon: FileText, countKey: "/material-movement/pending-non-job-issue" },
  { name: "Pending Daily Consumables Tally Posting", href: "/material-movement/pending-consumption-tally", icon: FileText, countKey: "/material-movement/pending-consumption-tally" },
  { name: "Daily Consumables Master", href: "/material-movement/non-job-issue-master", icon: Database },
  { name: "Daily Consumables (Itemized)", href: "/material-movement/daily-consumables-itemized", icon: Database },
  { name: "Tally Posted Daily Consumables", href: "/material-movement/daily-consumables-tally-posted", icon: CheckCircle },
];

const materialReturnItems: NavItem[] = [
  { name: "Material Return Form", href: "/material-movement/return", icon: TrendingDown },
  { name: "Reel Return Form", href: "/material-movement/reel-return", icon: TrendingDown },
  { name: "Reel Transfer Form", href: "/material-movement/reel-transfer", icon: TrendingDown },
  { name: "Material Return Master", href: "/material-movement/return-master", icon: Database },
];

const orderItems: NavItem[] = [
  { name: "Orders Dashboard", href: "/orders/dashboard", icon: BarChart3 },
  { name: "New Entry", href: "/orders/new-entry", icon: ClipboardList },
  { name: "Order Form", href: "/orders/form", icon: ClipboardList },
  { name: "New Schedule", href: "/orders/new-schedule", icon: CalendarPlus },
  { name: "Pending AI Approval", href: "/orders/pending-ai-approval", icon: UserCheck, countKey: "/orders/pending-ai-approval" },
  { name: "Pending Salesman Approval", href: "/orders/pending-ph", icon: UserCheck, countKey: "/orders/pending-ph" },
  { name: "Pending Qty Approval", href: "/orders/pending-qty-approval", icon: UserCheck },
  { name: "Pending Cancel Approval", href: "/orders/pending-cancel-approval", icon: UserCheck },
  { name: "Total Pending PO", href: "/sales-analysis/pending-po", icon: AlertTriangle },
  { name: "Pending Scheduling", href: "/orders/pending-scheduling", icon: Activity, countKey: "/orders/pending-scheduling" },
  { name: "Pending Schedule Linking", href: "/orders/schedule-linking", icon: Link2 },
  { name: "Orders Master", href: "/orders/master", icon: FileText },
  { name: "Scheduled Orders Master", href: "/orders/scheduled", icon: Database },
  { name: "Canceled Orders", href: "/orders/canceled", icon: X },
  { name: "Cancel Master", href: "/orders/cancel-master", icon: X },
  { name: "Scheduled But Not Dispatched", href: "/orders/scheduled-pending", icon: Activity },
  { name: "Scheduled But Never Dispatched", href: "/orders/scheduled-never-dispatched", icon: Activity },
  { name: "Customer Wise Scheduled Summary", href: "/orders/scheduled-customer-summary", icon: Database },
  { name: "Schedules to Close", href: "/orders/schedules-to-close", icon: Database },
];

const fgProductionItems: NavItem[] = [
  { name: "Pending PO & ERP Selection", href: "/production/pending-po", icon: FileText, countKey: "/production/pending-po" },
  { name: "Pending Production Plan", href: "/production/pending", icon: Activity, countKey: "/production/pending" },
  { name: "Pending NPD", href: "/production/pending-npd", icon: Activity, countKey: "/production/pending-npd" },
  { name: "Upcoming Scheduled Orders", href: "/production/upcoming", icon: Activity, countKey: "/orders/upcoming" },
  { name: "Pending Material Issue", href: "/production/pending-consumption", icon: FileText, countKey: "/production/pending-consumption" },
  { name: "Pending Material Return", href: "/production/pending-material-return", icon: TrendingDown, countKey: "/production/pending-material-return" },
  { name: "Job Transfer", href: "/production/pending-job-transfer", icon: TrendingDown, countKey: "/production/pending-job-transfer" },
  { name: "Pending Printing", href: "/production/pending-printing", icon: FileText, countKey: "/production/pending-printing" },
  { name: "Machine Time", href: "/production/machine-time", icon: Activity },
  { name: "Pending Tally Entry", href: "/production/pending-tally", icon: FileText, countKey: "/production/pending-tally" },
  { name: "Pending Job Closure", href: "/production/pending-job-closure", icon: FileText, countKey: "/production/pending-job-closure" },
  { name: "Production Master", href: "/production/master", icon: Database },
  { name: "Canceled Jobs", href: "/production/canceled", icon: X },
];

const phpPlateProcessItems: NavItem[] = [
  { name: "Pending PHP Planning", href: "/production/php/pending-planning", icon: ClipboardList, countKey: "/production/php/pending-planning" },
  { name: "Pending Plate Planning", href: "/production/plate/pending-planning", icon: ClipboardList, countKey: "/production/plate/pending-planning" },
  { name: "Scheduling", href: "/production/php-plate/scheduling", icon: ClipboardList },
  { name: "Sequencing", href: "/production/php-plate/sequencing", icon: ClipboardList },
  { name: "Production", href: "/production/php-plate/pending-production", icon: Hammer, countKey: "/production/php-plate/pending-production" },
  { name: "PHP Production Plan", href: "/production/php/plan", icon: ClipboardList },
  { name: "Plate Production Plan", href: "/production/plate/plan", icon: ClipboardList },
  { name: "PHP Production Master", href: "/production/php/master", icon: Database },
  { name: "Plate Production Master", href: "/production/plate/master", icon: Database },
];


const productionProcessingItems: NavItem[] = [
  { name: "Pending Production Processing", href: "/production/pending-machine-processing", icon: Hammer, countKey: "/production/pending-machine-processing" },
  { name: "Production Processing Master", href: "/production-processing/master", icon: Database },
  { name: "Manufacturing Journal", href: "/production-processing/manufacturing-journal", icon: BookOpenText },
  { name: "Pending Tally Posting", href: "/production-processing/pending-tally", icon: FileText },
  { name: "Tally Posted MFJ", href: "/production-processing/tally-posted", icon: CheckCircle },
];

const sampleItems: NavItem[] = [
  { name: "Sample Form", href: "/samples/form", icon: FlaskConical },
  { name: "Pending Samples", href: "/samples/pending", icon: Activity, countKey: "/samples/pending" },
  { name: "Samples Produced", href: "/samples/produced", icon: CheckCircle },
  { name: "Sample Master", href: "/samples/master", icon: Database },
];

const qualityItems: NavEntry[] = [
  {
    // Moved here from Production → Samples.
    section: "Control Sample",
    items: [
      { name: "Control Sample Form", href: "/quality/sample-requirement/master/form", icon: ClipboardList },
      { name: "Control Sample Master", href: "/quality/sample-requirement/master", icon: Database },
    ],
  },
  {
    section: "BoardLine QC Check",
    items: [
      { name: "Pending Boardline QC", href: "/quality/boardline-qc/pending", icon: Activity },
      { name: "Board Line QC Form", href: "/quality/boardline-qc/form", icon: ClipboardList },
      { name: "Board Line QC Master", href: "/quality/boardline-qc/master", icon: Database },
      { name: "CS Based Company", href: "/quality/boardline-qc/cs-companies", icon: Database },
      { name: "Boardline QC Settings", href: "/quality/boardline-qc/settings", icon: Database },
    ],
  },
  {
    section: "Printing QC Check",
    items: [
      { name: "Pending Printing QC", href: "/quality/printing-qc/pending", icon: Activity },
      { name: "Printing QC Form", href: "/quality/printing-qc/form", icon: ClipboardList },
      { name: "Printing QC Master", href: "/quality/printing-qc/master", icon: Database },
      { name: "Printing QC Settings", href: "/quality/printing-qc/settings", icon: Database },
    ],
  },
  {
    section: "PDI",
    items: [
      { name: "Pending PDI", href: "/quality/pre-dispatch-inspection/pending", icon: Activity },
      { name: "PDI Report", href: "/quality/pdi-report", icon: ClipboardList },
      { name: "PDI Form", href: "/quality/pre-dispatch-inspection/form", icon: ClipboardList },
      { name: "PDI Master", href: "/quality/pre-dispatch-inspection", icon: Database },
    ],
  },
  {
    section: "COA",
    items: [
      { name: "COA Form", href: "/quality/coa/form", icon: ClipboardList },
      { name: "COA Master", href: "/quality/coa/master", icon: Database },
      { name: "COA Template Master", href: "/quality/coa/templates", icon: Database },
      { name: "COA Parameter Master", href: "/quality/coa/parameters", icon: Database },
      { name: "COA Edit Rights", href: "/quality/coa/edit-rights", icon: Database },
    ],
  },
  {
    section: "Complaint",
    items: [
      { name: "Add QC Complaint", href: "/quality/complaints/form", icon: ClipboardList },
      { name: "QC Complaint Master", href: "/quality/complaints/master", icon: Database },
      { name: "Pending CAPA", href: "/quality/complaints/pending-capa", icon: Database },
      { name: "CAPA Master", href: "/quality/capa/master", icon: Database },
    ],
  },
  {
    section: "QC Master",
    items: [
      { name: "QC Update Form", href: "/quality/qc-update/form", icon: ClipboardList },
      { name: "QC Update Master", href: "/quality/qc-update/master", icon: Database },
      { name: "File No. Master", href: "/quality/qc-update/file-no-master", icon: Database },
      { name: "QC Master Data", href: "/quality/qc-master-data", icon: Database },
      { name: "QC View", href: "/quality/qc-view", icon: BarChart3 },
      { name: "QC Score", href: "/quality/qc-score", icon: BarChart3 },
      { name: "Traceability System", href: "/quality/traceability", icon: FileText },
    ],
  },
  {
    section: "Printing Wastage",
    items: [
      { name: "Printing Wastage Form", href: "/quality/printing-wastage/form", icon: ClipboardList },
      { name: "Printing Wastage Master", href: "/quality/printing-wastage/master", icon: Database },
    ],
  },
  {
    section: "PHP and Plate",
    items: [
      { name: "PHP-PLATE IN / OUT Form", href: "/quality/php-plate/in-out/form", icon: ClipboardList },
      { name: "PHP-PLATE IN / OUT Master", href: "/quality/php-plate/in-out/master", icon: Database },
    ],
  },
  {
    section: "Spec Card",
    items: [
      { name: "Spec QC Form", href: "/quality/spec-card-issue-return/form", icon: ClipboardList },
      { name: "Spec QC Master", href: "/quality/spec-card-issue-return", icon: Database },
    ],
  },
  {
    section: "Special Remark",
    items: [
      { name: "Special Remark Form", href: "/quality/special-remarks/form", icon: ClipboardList },
      { name: "Special Remark Master", href: "/quality/special-remarks", icon: Database },
    ],
  },
  {
    section: "Block Records",
    items: [
      { name: "Block Record Form", href: "/quality/block-record/form", icon: ClipboardList },
      { name: "Printing Stereo Records", href: "/quality/printing-stereo", icon: Database },
      { name: "Block Location Master", href: "/quality/block-location-master", icon: Database },
    ],
  },
];

const dispatchItems: NavItem[] = [
  { name: "Pending Dispatch Planning", href: "/dispatch/pending-planning", icon: ClipboardList, countKey: "/dispatch/pending-planning" },
  { name: "Dispatch Plans Master", href: "/dispatch/master", icon: Database },
];

const loadingItems: NavItem[] = [
  { name: "Direct Loading Slip", href: "/loading/direct", icon: FilePlus },
  { name: "Pending Loading", href: "/loading/pending", icon: Truck, countKey: "/loading/pending" },
  { name: "Pending Loading Wastage", href: "/loading/pending-loading-wastage", icon: ClipboardList, countKey: "/loading/pending-loading-wastage" },
  { name: "Job Wise Tracker", href: "/loading/job-wise-tracker", icon: BarChart3 },
  { name: "Loading Master", href: "/loading/master", icon: FileText },
];

const phpLoadingItems: NavItem[] = [
  { name: "Pending PHP Tally", href: "/loading/php/pending-tally", icon: FileText, countKey: "/loading/php/pending-tally" },
  { name: "PHP Loading Slip Master", href: "/loading/php/master", icon: FileText },
];

const plateLoadingItems: NavItem[] = [
  { name: "Pending Plate Tally", href: "/loading/plate/pending-tally", icon: FileText, countKey: "/loading/plate/pending-tally" },
  { name: "Plate Loading Slip Master", href: "/loading/plate/master", icon: FileText },
];

const billingItems: NavItem[] = [
  { name: "Pending Loading Wastage", href: "/billing/pending-loading-wastage", icon: ClipboardList, countKey: "/billing/pending-loading-wastage" },
  { name: "Pending Invoicing", href: "/billing/pending", icon: Receipt, countKey: "/billing/pending" },
  { name: "Pending Tally Posting", href: "/billing/pending-tally", icon: CheckCircle, countKey: "/billing/pending-tally" },
  { name: "Pending E-Invoice", href: "/billing/pending-einvoice", icon: CheckCircle },
  { name: "Billing Master", href: "/billing/master", icon: FileText },
  { name: "Last Billing", href: "/billing/last-billing", icon: FileText },
];

const physicalStockItems: NavItem[] = [
  { name: "Start / Close Session", href: "/physical-stock/sessions", icon: ClipboardList },
  { name: "Stock Entry Scan", href: "/physical-stock/entry", icon: Camera },
  { name: "Excess Stock Report", href: "/physical-stock/excess", icon: BarChart3 },
  { name: "Shortage Stock Report", href: "/physical-stock/shortage", icon: TrendingDown },
  { name: "Physical Stock Master", href: "/physical-stock/master", icon: Database },
];
const reportStockItems: NavItem[] = [
  { name: "FG Stock", href: "/reports/fg-stock", icon: BarChart3 },
  { name: "Wastage Sold", href: "/reports/wastage-sold", icon: BarChart3 },
  { name: "Live FG / PHP Stock", href: "/reports/live-stock", icon: BarChart3 },
  { name: "Live Other Material Stock", href: "/reports/other-material-stock", icon: BarChart3 },
  { name: "Job-wise FG Stock", href: "/reports/live-stock/job-wise", icon: BarChart3 },
  { name: "Job Wise Tracker", href: "/reports/job-wise-tracker", icon: BarChart3 },
  { name: "Job Correction Log", href: "/reports/job-correction-log", icon: BarChart3 },
  { name: "ERP Wise Reel Stock", href: "/reports/erp-wise-reel-stock", icon: BarChart3 },
  { name: "Reel Stock", href: "/reports/reelwise-stock", icon: BarChart3 },
  { name: "Jobwise Reel Consumption", href: "/reports/jobwise-reel-consumption", icon: BarChart3 },
];

const fixedExpenseItems: NavItem[] = [
  { name: "Fixed Monthly Expenses Form", href: "/fixed-expenses/monthly-form", icon: FilePlus },
  { name: "Fixed Monthly Expenses Master", href: "/fixed-expenses/monthly-master", icon: Database },
  { name: "Fixed Daily Expenses Form", href: "/fixed-expenses/daily-form", icon: FilePlus },
  { name: "Fixed Daily Expenses Master", href: "/fixed-expenses/daily-master", icon: Database },
];

const reportProductionItems: NavItem[] = [
  { name: "Jobs in Progress", href: "/reports/jobs-in-progress", icon: BarChart3 },
  { name: "Conversion Cost Month Wise", href: "/reports/conversion-cost-month-wise", icon: BarChart3 },
  { name: "Conversion Cost Details", href: "/reports/conversion-cost-details", icon: BarChart3 },
  { name: "Conversion Cost", href: "/reports/conversion-cost", icon: BarChart3 },
  { name: "Sheet Plant Efficiency", href: "/reports/sheet-plant-efficiency", icon: BarChart3 },
  { name: "Efficiency Report", href: "/reports/efficiency", icon: BarChart3 },
  { name: "Hit Vs Miss", href: "/reports/hit-vs-miss", icon: BarChart3 },
];

const reportSalesItems: NavItem[] = [
  { name: "Realization Report", href: "/reports/realization", icon: BarChart3 },
  { name: "LM-L1", href: "/reports/lm-l1", icon: BarChart3 },
  { name: "Wastage Report", href: "/reports/wastage", icon: BarChart3 },
];

const truckItems: NavItem[] = [
  { name: "Truck Status", href: "/reports/truck-status", icon: Truck },
  { name: "Vehicle Live Update", href: "/truck/live-update", icon: Activity },
  { name: "Vehicle Docs", href: "/truck/vehicle-docs", icon: FileText },
  { name: "My Report Card", href: "/truck/report-card", icon: FileText },
  { name: "Driver Form", href: "/driver-status", icon: ClipboardList },
  { name: "Security Form", href: "/security-vehicle", icon: ClipboardList },
  { name: "Truck Dashboard", href: "/truck/dashboard", icon: FileText },
  { name: "Truck Logs", href: "/truck/logs", icon: FileText },
  { name: "Driver Attendance", href: "/truck/driver-attendance", icon: FileText },
];
const securityGatePassItems: NavItem[] = [
  { name: "Gate Pass Master", href: "/gate-pass/master", icon: Database },
  { name: "Pending Returnable Items", href: "/gate-pass/pending-returnable", icon: Activity, countKey: "/gate-pass/pending-returnable" },
];

const storeGatePassItems: NavItem[] = [
  { name: "Gate Pass Form", href: "/gate-pass/form", icon: ClipboardList },
  { name: "Pending Returnable Items", href: "/gate-pass/pending-returnable", icon: Activity, countKey: "/gate-pass/pending-returnable" },
];

const storeGateEntryItems: NavItem[] = [
  { name: "Gate Entry Master", href: "/gate-entry/master", icon: Database },
];

const storeReportItems: NavItem[] = [
  { name: "Other Consumables Inventory", href: "/reports/other-consumables-inventory", icon: BarChart3 },
  { name: "ERP Wise Reel Stock", href: "/reports/erp-wise-reel-stock", icon: BarChart3 },
  { name: "Reel Stock", href: "/reports/reelwise-stock", icon: BarChart3 },
  { name: "Jobwise Reel Consumption", href: "/reports/jobwise-reel-consumption", icon: BarChart3 },
];

const npdDirectItems: NavItem[] = [
  { name: "New Spec", href: "/masters/spec", icon: FileText },
  { name: "Spec Card Parameters", href: "/masters/spec-parameters", icon: FileText },
  { name: "NPD Items", href: "/masters/npd", icon: Database },
  { name: "PHP Item Master", href: "/masters/php-item-master", icon: Database },
  { name: "Plate Item Master", href: "/masters/plate-item-master", icon: Database },
];

export const NAVIGATION: NavGroup[] = [
  {
    section: "Quick Access",
    color: "bg-indigo-900",
    items: [
      { name: "Operation Dashboard", href: "/operations-dashboard", icon: BarChart3 },
      { name: "Audit Dashboard", href: "/audit-dashboard", icon: BarChart3 },
      { name: "Production Plan", href: "/production/plan", icon: ClipboardList },
      { name: "PHP Production Plan", href: "/production/php/plan", icon: ClipboardList },
      { name: "Plate Production Plan", href: "/production/plate/plan", icon: ClipboardList },
      { name: "Dispatch Plan", href: "/dispatch/plan", icon: ClipboardList },
      { name: "Summary Sheet", href: "/reports/summary-sheet", icon: BarChart3 },
    ],
  },
  {
    section: "Security",
    color: "bg-red-700",
    items: [
      { section: "Gate Entry", items: gateEntryItems },
      { section: "Gate Pass", items: securityGatePassItems },
    ],
  },
  {
    section: "Store",
    color: "bg-orange-700",
    items: [
      { section: "Indent", items: indentItems },
      { section: "Material Receipt", items: materialReceiptItems },
      { section: "Material Issue", items: materialIssueItems },
      { section: "Material Return", items: materialReturnItems },
      { section: "Gate Pass", items: storeGatePassItems },
      { section: "Gate Entry", items: storeGateEntryItems },
      { section: "Report", items: storeReportItems },
      { section: "Reel to Order", items: [{ name: "Reel to Order", href: "/reports/paper-requirement", icon: BarChart3 }] },
      { section: "RAPC Range", items: [{ name: "RAPC Range Master", href: "/store/rapc-ranges", icon: Database }] },
    ],
  },
  {
    section: "Physical Stock",
    color: "bg-teal-700",
    items: physicalStockItems,
  },
  {
    section: "NPD",
    color: "bg-amber-700",
    items: npdDirectItems,
  },
  {
    // NPD APP (owner, 9-Dec-2026): the AppSheet NPD app inside system.lngrp.in.
    section: "NPD APP",
    color: "bg-orange-700",
    items: [
      { name: "Companies", href: "/npd-app/companies", icon: Database },
      { name: "NPD Item Form", href: "/npd-app/npd-item-form", icon: Database },
      { name: "NPD Item", href: "/npd-app/npd-items", icon: Database },
      { name: "PHP Item", href: "/npd-app/php-items", icon: Database },
      { name: "Plate Item", href: "/npd-app/plate-items", icon: Database },
      { name: "Block Orders", href: "/npd-app/block-orders", icon: Database },
      { name: "Incomplete Items", href: "/npd-app/incomplete-items", icon: Database },
      { name: "Inactive Item Master", href: "/npd-app/inactive-items", icon: Database },
      { name: "Item Pending Approval", href: "/npd-app/pending-approval", icon: Database },
      { name: "Printing Colour Master", href: "/npd-app/printing-colours", icon: Database },
      { name: "NPD Parameters", href: "/npd-app/parameters", icon: Database },
    ],
  },
  {
    section: "Purchase",
    color: "bg-yellow-700",
    items: [
      { section: "Purchase Order", items: purchaseOrderItems },
    ],
  },
  {
    section: "Sales",
    color: "bg-lime-700",
    items: [
      { section: "Orders", items: orderItems },
    ],
  },
  {
    // Sales Analysis (owner, 17-Dec-2026): only the System Admin login sees it for now (see AuthContext).
    section: "Sales Analysis",
    color: "bg-violet-700",
    items: [
      { name: "Sales Analysis", href: "/sales-analysis", icon: BarChart3 },
      { name: "Sales Tracker", href: "/sales-analysis/tracker", icon: TrendingUp },
      { name: "Sales Insights", href: "/sales-analysis/insights", icon: Lightbulb },
      { name: "Prime Dashboard", href: "/sales-analysis/prime", icon: Crown },
      { name: "Sales Report", href: "/sales-analysis/report", icon: Table2 },
      { name: "Sales Performance", href: "/sales-analysis/performance", icon: Gauge },
      { name: "Top 30 Companies", href: "/sales-analysis/top-companies", icon: Trophy },
      { name: "Item-wise Sales", href: "/sales-analysis/items", icon: Package },
      { name: "Weekly Targets", href: "/sales-analysis/weekly-targets", icon: CalendarRange },
      { name: "Overdue List", href: "/sales-analysis/overdues", icon: AlertTriangle },
      { name: "Upcoming Payments", href: "/sales-analysis/upcoming-payments", icon: HandCoins },
      { name: "All Company Details", href: "/sales-analysis/companies", icon: BookUser },
      { name: "Opening Balances", href: "/sales-analysis/openings", icon: Landmark },
      { name: "Targets", href: "/sales-analysis/targets", icon: Target },
      { name: "Target Settings", href: "/sales-analysis/target-settings", icon: SlidersHorizontal },
    ],
  },
  {
    // Receipts (owner, 11-Dec-2026): money received from customers, read by AI from payment advices.
    section: "Receipts",
    color: "bg-emerald-700",
    items: [
      { name: "Bank Receipt Approval", href: "/receipts/pending-approval", icon: UserCheck },
      { name: "Money Not Received Yet", href: "/receipts/not-received", icon: FileText },
      { name: "Credit Note Pending", href: "/receipts/credit-note-pending", icon: FileText },
      { name: "AI Receipts Register", href: "/receipts/register", icon: Database },
      { name: "Pending Tally Posting", href: "/receipts/pending-tally", icon: FileText },
      { name: "Bank Statements", href: "/receipts/bank-statements", icon: Landmark },
      { name: "Bank Master", href: "/receipts/bank-master", icon: Database },
    ],
  },
  {
    section: "Production",
    color: "bg-emerald-700",
    items: [
      { section: "FG Production", items: fgProductionItems },
      { section: "Production Processing", items: productionProcessingItems },
      { section: "PHP & Plate Production", items: phpPlateProcessItems },
      { section: "Samples", items: sampleItems },
    ],
  },
  {
    section: "QC",
    color: "bg-cyan-700",
    items: qualityItems,
  },
  {
    section: "Dispatch",
    color: "bg-blue-700",
    items: [
      { section: "Dispatch Planning", items: dispatchItems },
      { section: "Loading", items: loadingItems },
      { section: "PHP Loading", items: phpLoadingItems },
      { section: "Plate Loading", items: plateLoadingItems },
      { section: "Truck", items: truckItems },
      { section: "Billing", items: billingItems },
    ],
  },
  {
    section: "Fixed Expenses",
    color: "bg-fuchsia-800",
    items: fixedExpenseItems,
  },
  {
    section: "Report",
    color: "bg-sky-700",
    items: [
      { section: "Stock", items: reportStockItems },
      { section: "Production", items: [{ name: "Itemwise Least Cost", href: "/production/least-cost", icon: BarChart3 }, ...reportProductionItems] },
      { section: "Sales", items: reportSalesItems },
    ],
  },
  {
    // Mails collected from the staff mailboxes, as tasks.
    section: "Tasks View",
    color: "bg-rose-700",
    items: [
      { name: "Dashboard", href: "/tasks/dashboard", icon: Activity },
      { name: "My Tasks", href: "/tasks/my", icon: ClipboardList },
      { name: "Tracking", href: "/tasks/tracking", icon: Activity },
      { name: "Untagged Tasks", href: "/tasks/untagged", icon: ClipboardList },
      { name: "Unmapped Tags", href: "/tasks/unmapped-tags", icon: Database },
      { name: "Unmatched Mails", href: "/tasks/unmatched", icon: Database },
      { name: "All Tasks", href: "/tasks/all", icon: Database },
      { name: "Task Tags Master", href: "/tasks/tags", icon: Database },
      { name: "AI Knowledge Base", href: "/tasks/ai-knowledge", icon: Database },
      { name: "Password Master", href: "/tasks/password-master", icon: Database },
    ],
  },
  {
    section: "Vendors",
    color: "bg-teal-700",
    items: [
      { name: "Vendors", href: "/masters/suppliers", icon: UserCog },
      { name: "Approved Vendors", href: "/vendors/approved", icon: UserCog },
      { name: "Unapproved Vendors", href: "/vendors/unapproved", icon: UserCog },
      { name: "Rate List", href: "/vendors/rate-list", icon: Database },
      { name: "Approval History", href: "/vendors/approval-history", icon: Database },
    ],
  },
  {
    section: "Master",
    color: "bg-indigo-700",
    items: [
      { name: "Material Master", href: "/masters/materials", icon: Boxes },
      { name: "Material Groups", href: "/masters/material-groups", icon: Database },
      { name: "States", href: "/masters/states", icon: Database },
      { name: "Units", href: "/masters/units", icon: Database },
      { name: "Colors", href: "/masters/colors", icon: Plus },
      { name: "Flute Master", href: "/masters/flutes", icon: Database },
      { name: "GST Rate Master", href: "/masters/gst-rates", icon: Database },
      { name: "Expense Master", href: "/masters/expenses", icon: Database },
      { name: "Companies", href: "/masters/companies", icon: Database },
      { name: "Trucks", href: "/masters/trucks", icon: Truck },
      { name: "Truck Category", href: "/masters/truck-categories", icon: Truck },
      { name: "Machine Master", href: "/masters/machines", icon: Hammer },
      { name: "RAPC Range Master", href: "/masters/rapc-ranges", icon: Database },
      { name: "Users", href: "/masters/users", icon: Users },
      { name: "Expenses", href: "/masters/services", icon: Database },
      { name: "Service Master", href: "/masters/service-master", icon: Database },
      { name: "WhatsApp Master", href: "/masters/whatsapp", icon: Database },
      { name: "Firm Master", href: "/masters/firms", icon: Database },
      { name: "Settings", href: "/masters/settings", icon: Database },
    ],
  },
];
const NAVIGATION_FOR_STANDARD_USERS: NavGroup[] = NAVIGATION;

export function Sidebar({ isOpen, onClose, isCollapsed }: SidebarProps) {
  const location = useLocation();
  const { hasAccess, user, logout } = useAuth();
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [menuSearchTerm, setMenuSearchTerm] = useState("");
  // Menu items show no counts: the menu no longer asks the server for pending
  // counts (that ran ~25 count queries on every change across the app).

  // Users other than Admin see the Summary Sheet as "Dashboard", and only once Admin has set their columns.
  const summarySheetSetup = useSummarySheetUserColumns(Boolean(user) && user?.role !== "Admin" && user?.role !== "TruckDriver");
  const navigation = useMemo<NavGroup[]>(() => {
    if (user?.role !== "Admin" && user?.role !== "TruckDriver" && user?.role !== "Operator") {
      const renameEntries = (entries: NavEntry[]): NavEntry[] => entries.flatMap<NavEntry>((entry) => {
        if (isNavSubGroup(entry)) return [{ ...entry, items: renameEntries(entry.items) }];
        if (entry.href !== "/reports/summary-sheet") return [entry];
        return summarySheetSetup.columns ? [{ ...entry, name: userDashboardName(user) }] : [];
      });
      return NAVIGATION_FOR_STANDARD_USERS.map((group) => ({ ...group, items: renameEntries(group.items) }));
    }
    if (user?.role === "TruckDriver") {
      return [
        {
          section: "Truck",
          color: "bg-blue-700",
          items: [{ name: "Truck Status Update", href: "/truck/status-update", icon: Truck }, { name: "My Report Card", href: "/truck/report-card", icon: FileText }],
        },
      ];
    }
    if (user?.role !== "Operator") return NAVIGATION_FOR_STANDARD_USERS;
    return [
      {
        section: "Production",
        color: "bg-emerald-700",
        items: [
          {
            section: "Production Processing",
            items: productionProcessingItems.filter((item) => item.name === "Pending Production Processing"),
          },
        ],
      },
    ];
  }, [user?.role, user?.name, user?.email, summarySheetSetup.columns]);

  const getVisibleEntries = useCallback(
    (entries: NavEntry[]): NavEntry[] =>
      entries.reduce<NavEntry[]>((visible, entry) => {
        if (isNavSubGroup(entry)) {
          const visibleItems = getVisibleEntries(entry.items);
          if (visibleItems.length > 0) visible.push({ ...entry, items: visibleItems });
          return visible;
        }

        // A Dashboard setup by Admin also gives access to it (no separate menu permission needed).
        const dashboardGranted = entry.href === "/reports/summary-sheet" && user?.role !== "Admin" && Boolean(summarySheetSetup.columns);
        if (entry.disabled || hasAccess(entry.href) || dashboardGranted) visible.push(entry);
        return visible;
      }, []),
    [hasAccess, summarySheetSetup.columns, user?.role]
  );
  const filteredNavigation = useMemo<NavGroup[]>(() => {
    const q = menuSearchTerm.trim().toLowerCase();
    const matches = (value?: string) => String(value || "").toLowerCase().includes(q);

    return navigation.reduce<NavGroup[]>((groups, group) => {
      const visibleEntries = getVisibleEntries(group.items);
      if (visibleEntries.length === 0) return groups;
      if (!q || matches(group.section)) {
        groups.push({ ...group, items: visibleEntries });
        return groups;
      }

      const filterEntries = (entriesToFilter: NavEntry[]): NavEntry[] => entriesToFilter.reduce<NavEntry[]>((entries, entry) => {
        if (isNavSubGroup(entry)) {
          if (matches(entry.section)) {
            entries.push(entry);
            return entries;
          }

          const matchingItems = filterEntries(entry.items);
          if (matchingItems.length > 0) entries.push({ ...entry, items: matchingItems });
          return entries;
        }

        if (matches(entry.name)) entries.push(entry);
        return entries;
      }, []);
      const filteredEntries = filterEntries(visibleEntries);

      if (filteredEntries.length > 0) groups.push({ ...group, items: filteredEntries });
      return groups;
    }, []);
  }, [getVisibleEntries, menuSearchTerm, navigation]);
  useEffect(() => {
    const next: Record<string, boolean> = {};
    const hasActiveEntry = (entries: NavEntry[]): boolean => entries.some((entry) => {
      if (isNavSubGroup(entry)) return hasActiveEntry(entry.items);
      return isActiveItem(entry);
    });
    const setNestedState = (entries: NavEntry[], parentKey: string) => {
      entries.forEach((entry) => {
        if (!isNavSubGroup(entry)) return;
        const sectionKey = `${parentKey}/${entry.section}`;
        next[sectionKey] = !hasActiveEntry(entry.items);
        setNestedState(entry.items, sectionKey);
      });
    };
    for (const group of navigation) {
      next[group.section] = !hasActiveEntry(group.items);
      setNestedState(group.items, group.section);
    }
    setCollapsedSections(next);
  }, [location.pathname, location.search, navigation]);

  // Opening these menus also opens their overview page (when the user can see it).
  const navigate = useNavigate();
  const SECTION_HOME: Record<string, string> = { QC: "/quality/qc-view" };
  const hasHref = (entries: unknown, href: string): boolean =>
    Array.isArray(entries) && entries.some((entry: any) => entry?.href === href || hasHref(entry?.items, href));

  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => {
      const currentlyCollapsed = !!prev[section];
      const nextCollapsed = !currentlyCollapsed;

      if (nextCollapsed) {
        return { ...prev, [section]: true };
      }

      const next = { ...prev };
      for (const group of navigation) next[group.section] = true;
      next[section] = false;
      return next;
    });
  };

  const toggleNestedSection = (sectionKey: string) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  };

  const isActiveItem = (item: NavItem) => {
    if (item.disabled) return false;
    const itemUrl = new URL(item.href, window.location.origin);
    return (item.href === "/" && location.pathname === "/") ||
      (item.href !== "/" &&
        location.pathname === itemUrl.pathname &&
        (!itemUrl.search || location.search === itemUrl.search));
  };

  const renderNavLink = (item: NavItem, nested = false) => {
    const isActive = isActiveItem(item);
    const Icon = typeof item.icon === "function" ? item.icon : FileText;

    if (item.disabled) {
      return (
        <div
          key={item.name}
          title={item.name}
          aria-disabled="true"
          className={cn(
            "group flex items-start justify-between gap-2 rounded-sm py-1.5 text-[11px] text-white/50",
            isCollapsed ? "px-2" : nested ? "pl-4 pr-2" : "px-2"
          )}
        >
          <div className="flex min-w-0 flex-1 items-start">
            <Icon className="mr-2 mt-0.5 h-4 w-4 shrink-0 text-white/40" aria-hidden="true" />
            {!isCollapsed && <span className="block min-w-0 flex-1 whitespace-normal break-words leading-tight">{item.name}</span>}
          </div>
        </div>
      );
    }

    return (
      <Link
        key={item.name}
        to={item.href}
        onClick={onClose}
        title={item.name}
        className={cn(
          isActive
            ? "bg-white text-black font-bold shadow-inner"
            : nested
              ? "bg-white/5 text-white hover:bg-black/20 hover:text-white font-medium"
              : "text-white hover:bg-black/20 hover:text-white font-medium",
          "group flex items-start justify-between gap-2 rounded-sm py-1.5 text-[11px] transition-all",
          isCollapsed ? "px-2" : nested ? "pl-4 pr-2" : "px-2"
        )}
      >
        <div className="flex min-w-0 flex-1 items-start">
          <Icon
            className={cn(
              isActive ? "text-black" : "text-white",
              "mr-2 mt-0.5 h-4 w-4 shrink-0"
            )}
            aria-hidden="true"
          />
          {!isCollapsed && (
            <span className="block min-w-0 flex-1 whitespace-normal break-words leading-tight">
              {item.name}
            </span>
          )}
        </div>
      </Link>
    );
  };

  const renderNavEntry = (entry: NavEntry, groupSection: string, depth = 0): React.ReactNode => {
    if (!isNavSubGroup(entry)) return renderNavLink(entry, depth > 0);

    const sectionKey = `${groupSection}/${entry.section}`;

    if (isCollapsed) {
      return (
        <div key={sectionKey} className="space-y-px">
          {entry.items.map((item) => renderNavEntry(item, sectionKey, depth + 1))}
        </div>
      );
    }

    return (
      <div key={sectionKey} className={cn("rounded py-0.5", depth > 0 ? "bg-cyan-950/45" : "bg-black/10")}>
        <button
          type="button"
          onClick={() => toggleNestedSection(sectionKey)}
          className={cn(
            "flex w-full items-center justify-between rounded px-2 py-1 text-left text-[10px] font-black uppercase tracking-wide text-white hover:bg-cyan-700",
            menuSearchTerm.trim() || !collapsedSections[sectionKey] ? "bg-cyan-900 text-white shadow-inner" : "bg-cyan-950/70 text-white"
          )}
        >
          <span className="max-w-[190px] overflow-hidden text-ellipsis whitespace-nowrap">{entry.section}</span>
          {menuSearchTerm.trim() || !collapsedSections[sectionKey] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <div className={cn("mt-0.5 space-y-px", !menuSearchTerm.trim() && collapsedSections[sectionKey] && "hidden")}>
          {entry.items.map((item) => renderNavEntry(item, sectionKey, depth + 1))}
        </div>
      </div>
    );
  };


  return (
    <div className={cn(
        "fixed inset-y-0 left-0 z-50 flex h-full w-[280px] flex-col bg-black shadow-2xl transition-all duration-300 ease-in-out md:static md:translate-x-0",
        isCollapsed ? "md:w-[78px]" : "md:w-[280px]",
        isOpen ? "translate-x-0" : "-translate-x-full"
    )}>
      <div className={cn("flex h-16 shrink-0 items-center justify-between bg-slate-900 border-b border-black sticky top-0 z-20", isCollapsed ? "px-3" : "px-4")}>
        <div className="flex items-center">
            <Truck className={cn("h-6 w-6 text-white shrink-0", isCollapsed ? "" : "mr-2")} />
            {!isCollapsed && <h1 className="text-xs font-black text-white tracking-tight leading-tight uppercase whitespace-nowrap">LNGRP GROUP</h1>}
        </div>
        <button className="md:hidden p-2 text-white" onClick={onClose}>
            <X size={20} />
        </button>
      </div>
      <nav className="flex-1 space-y-3 overflow-x-auto overflow-y-auto px-2 py-4 border-r border-white/5">
        {!isCollapsed && (
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-white/50" aria-hidden="true" />
            <input
              type="text"
              value={menuSearchTerm}
              onChange={(event) => setMenuSearchTerm(event.target.value)}
              placeholder="Search menu..."
              className="w-full rounded border border-white/20 bg-white/10 py-2 pl-9 pr-3 text-[11px] font-semibold text-white placeholder:text-white/50 outline-none focus:border-white/70 focus:bg-white/15"
            />
          </div>
        )}
        {filteredNavigation.length === 0 && !isCollapsed ? (
          <div className="rounded border border-white/10 bg-white/5 px-3 py-3 text-[11px] font-semibold text-white/70">
            No menu found
          </div>
        ) : null}
        {filteredNavigation.map((group) => {
          const visibleEntries = group.items;

          return (
            <div key={group.section} className={cn("p-1 rounded flex flex-col border border-white/10", group.color)}>
              {!isCollapsed ? (
                <button
                  type="button"
                  onClick={() => {
                    const opening = !!collapsedSections[group.section];
                    toggleSection(group.section);
                    const home = SECTION_HOME[group.section];
                    if (opening && home && hasHref(group.items, home) && location.pathname !== home) navigate(home);
                  }}
                  className="mb-1 flex w-full items-center justify-between rounded px-1 pt-0.5 pb-1 text-left text-[10px] font-bold uppercase tracking-wider text-white/70 hover:bg-black/10"
                >
                  <span className="whitespace-nowrap">{group.section}</span>
                  {menuSearchTerm.trim() || !collapsedSections[group.section] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
              ) : null}
              <div className={cn("space-y-1", !isCollapsed && !menuSearchTerm.trim() && collapsedSections[group.section] && "hidden")}>
                {visibleEntries.map((entry) => renderNavEntry(entry, group.section))}
              </div>
            </div>
          );
        })}
      </nav>
      {user ? (
        // Phones only: who is signed in, and Logout (the top bar has no room).
        <div className="flex shrink-0 items-center gap-3 border-t border-white/15 bg-slate-900 px-4 py-3 md:hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white bg-white font-bold text-black">
            {(user.name || user.userId || "U").trim().slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-xs font-black text-white">{user.name}</div>
            <div className="truncate text-[10px] font-bold text-white/60">{user.role}</div>
          </div>
          <button
            type="button"
            onClick={() => { onClose(); logout(); }}
            className="shrink-0 rounded border border-black bg-red-600 px-3 py-1.5 text-[11px] font-black text-white"
          >
            Logout
          </button>
        </div>
      ) : null}
    </div>
  );
}

