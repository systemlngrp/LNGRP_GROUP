/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from "react";
import type { ComponentType } from "react";
import { HashRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./auth/RequireAuth";
import { LoginPage } from "./pages/Login";
import { UnauthorizedPage } from "./pages/Unauthorized";
import { lazyWithRetry } from "./lib/lazyWithRetry";

let lazyRouteIndex = 0;
const lazy = (importer: () => Promise<{ default: ComponentType<any> }>) =>
  lazyWithRetry(importer, `route-${lazyRouteIndex++}`);

const ItemGroups = lazy(() => import("./pages/ItemGroups").then((module) => ({ default: module.ItemGroups })));
const MaterialGroups = lazy(() => import("./pages/MaterialGroups").then((module) => ({ default: module.MaterialGroups })));
const LegacyItemsMaster = lazy(() => import("./pages/LegacyItemsMaster").then((module) => ({ default: module.LegacyItemsMaster })));
const Materials = lazy(() => import("./pages/Materials").then((module) => ({ default: module.Materials })));
const IndentForm = lazy(() => import("./pages/IndentForm").then((module) => ({ default: module.IndentForm })));
const IndentDetail = lazy(() => import("./pages/IndentDetail").then((module) => ({ default: module.IndentDetail })));
const IndentApproved = lazy(() => import("./pages/IndentQueue").then((module) => ({ default: module.IndentApproved })));
const IndentCompleted = lazy(() => import("./pages/IndentQueue").then((module) => ({ default: module.IndentCompleted })));
const IndentPending = lazy(() => import("./pages/IndentQueue").then((module) => ({ default: module.IndentPending })));
const IndentRejected = lazy(() => import("./pages/IndentQueue").then((module) => ({ default: module.IndentRejected })));
const PurchaseOrderPendingIndentLines = lazy(() => import("./pages/PurchaseOrderPendingIndentLines").then((module) => ({ default: module.PurchaseOrderPendingIndentLines })));
const PurchaseOrderCreate = lazy(() => import("./pages/PurchaseOrderCreate").then((module) => ({ default: module.PurchaseOrderCreate })));
const PurchaseOrderAll = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderAll })));
const PurchaseOrderApproved = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderApproved })));
const PurchaseOrderItemCancelled = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderItemCancelled })));
const PurchaseOrderItemNotReceived = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderItemNotReceived })));
const PurchaseOrderPendingApproval = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderPendingApproval })));
const PurchaseOrderRejected = lazy(() => import("./pages/PurchaseOrderList").then((module) => ({ default: module.PurchaseOrderRejected })));
const GateEntryForm = lazy(() => import("./pages/GateEntryForm").then((module) => ({ default: module.GateEntryForm })));
const CancelledGateEntry = lazy(() => import("./pages/GateEntryMaster").then((module) => ({ default: module.CancelledGateEntry })));
const GateEntryMaster = lazy(() => import("./pages/GateEntryMaster").then((module) => ({ default: module.GateEntryMaster })));
const PendingMrr = lazy(() => import("./pages/PendingMrr").then((module) => ({ default: module.PendingMrr })));
const PendingTallyEntry = lazy(() => import("./pages/PendingTallyEntry").then((module) => ({ default: module.PendingTallyEntry })));
const PendingDebitNote = lazy(() => import("./pages/PendingDebitNote").then((module) => ({ default: module.PendingDebitNote })));
const TallyPosting = lazy(() => import("./pages/TallyPosting").then((module) => ({ default: module.TallyPosting })));
const PendingCreditNote = lazy(() => import("./pages/PendingCreditNote").then((module) => ({ default: module.PendingCreditNote })));
const PendingPHApproval = lazy(() => import("./pages/PendingPHApproval").then((module) => ({ default: module.PendingPHApproval })));
const PendingAccountsApproval = lazy(() => import("./pages/PendingAccountsApproval").then((module) => ({ default: module.PendingAccountsApproval })));
const PendingMDApproval = lazy(() => import("./pages/PendingMDApproval").then((module) => ({ default: module.PendingMDApproval })));
const MaterialIssueForm = lazy(() => import("./pages/MaterialIssueForm").then((module) => ({ default: module.MaterialIssueForm })));
const MaterialReturnForm = lazy(() => import("./pages/MaterialReturnForm").then((module) => ({ default: module.MaterialReturnForm })));
const ReelReturnForm = lazy(() => import("./pages/ReelReturnForm").then((module) => ({ default: module.ReelReturnForm })));
const PendingMaterialReturn = lazy(() => import("./pages/PendingMaterialReturn").then((module) => ({ default: module.PendingMaterialReturn })));
const PendingJobTransfer = lazy(() => import("./pages/PendingJobTransfer").then((module) => ({ default: module.PendingJobTransfer })));
const ReelTransferForm = lazy(() => import("./pages/ReelTransferForm").then((module) => ({ default: module.ReelTransferForm })));
const MaterialIssueMaster = lazy(() => import("./pages/MaterialIssueMaster").then((module) => ({ default: module.MaterialIssueMaster })));
const MaterialReturnMaster = lazy(() => import("./pages/MaterialReturnMaster").then((module) => ({ default: module.MaterialReturnMaster })));
const PendingNonJobMaterialIssue = lazy(() => import("./pages/PendingNonJobMaterialIssue").then((module) => ({ default: module.PendingNonJobMaterialIssue })));
const NonJobIssueMaster = lazy(() => import("./pages/NonJobIssueMaster").then((module) => ({ default: module.NonJobIssueMaster })));
const PendingConsumptionTallyPosting = lazy(() => import("./pages/PendingConsumptionTallyPosting").then((module) => ({ default: module.PendingConsumptionTallyPosting })));
const ReelIssueReturnForm = lazy(() => import("./pages/ReelIssueReturnForm").then((module) => ({ default: module.ReelIssueReturnForm })));
const ReelIssueReturnScan = lazy(() => import("./pages/ReelIssueReturnScan").then((module) => ({ default: module.ReelIssueReturnScan })));
const DailyConsumptionIssueForm = lazy(() => import("./pages/DailyConsumptionIssueForm").then((module) => ({ default: module.DailyConsumptionIssueForm })));
const DailyConsumptionMaster = lazy(() => import("./pages/DailyConsumptionMaster").then((module) => ({ default: module.DailyConsumptionMaster })));
const Suppliers = lazy(() => import("./pages/Suppliers").then((module) => ({ default: module.Suppliers })));
const AiKnowledgeBase = lazy(() => import("./pages/AiKnowledgeBase").then((module) => ({ default: module.AiKnowledgeBase })));
const PasswordMaster = lazy(() => import("./pages/PasswordMaster").then((module) => ({ default: module.PasswordMaster })));
const CompanyTargets = lazy(() => import("./pages/CompanyTargets").then((module) => ({ default: module.CompanyTargets })));
const SalesReport = lazy(() => import("./pages/SalesReport").then((module) => ({ default: module.SalesReport })));
const SalesPerformance = lazy(() => import("./pages/SalesReport").then((module) => ({ default: module.SalesPerformance })));
const TopCompanies = lazy(() => import("./pages/SalesReport").then((module) => ({ default: module.TopCompanies })));
const TotalPendingPo = lazy(() => import("./pages/TotalPendingPo"));
const OverdueList = lazy(() => import("./pages/SalesReport").then((module) => ({ default: module.OverdueList })));
const ItemSales = lazy(() => import("./pages/ItemSales").then((module) => ({ default: module.ItemSales })));
const SalesTracker = lazy(() => import("./pages/SalesTracker").then((module) => ({ default: module.SalesTracker })));
const PrimeDashboard = lazy(() => import("./pages/PrimeDashboard").then((module) => ({ default: module.PrimeDashboard })));
const CompanyDetails = lazy(() => import("./pages/CompanyDetails").then((module) => ({ default: module.CompanyDetails })));
const SalesInsights = lazy(() => import("./pages/SalesInsights").then((module) => ({ default: module.SalesInsights })));
const UpcomingPayments = lazy(() => import("./pages/UpcomingPayments").then((module) => ({ default: module.UpcomingPayments })));
const WeeklyTargets = lazy(() => import("./pages/WeeklyTargets").then((module) => ({ default: module.WeeklyTargets })));
const OpeningBalances = lazy(() => import("./pages/OpeningBalances").then((module) => ({ default: module.OpeningBalances })));
const TargetSettings = lazy(() => import("./pages/TargetSettings").then((module) => ({ default: module.TargetSettings })));
const SalesAnalysis = lazy(() => import("./pages/SalesAnalysis").then((module) => ({ default: module.SalesAnalysis })));
const TaskTagsMaster = lazy(() => import("./pages/TaskTagsMaster").then((module) => ({ default: module.TaskTagsMaster })));
const TasksDashboard = lazy(() => import("./pages/TasksDashboard").then((module) => ({ default: module.TasksDashboard })));
const TasksView = lazy(() => import("./pages/TasksView").then((module) => ({ default: module.TasksView })));
const VendorRateList = lazy(() => import("./pages/VendorRateList").then((module) => ({ default: module.VendorRateList })));
const ApprovalHistory = lazy(() => import("./pages/VendorRateList").then((module) => ({ default: module.ApprovalHistory })));
const States = lazy(() => import("./pages/States").then((module) => ({ default: module.States })));
const Units = lazy(() => import("./pages/Units").then((module) => ({ default: module.Units })));
const ColorMasters = lazy(() => import("./pages/ColorMasters").then((module) => ({ default: module.ColorMasters })));
const FluteMasters = lazy(() => import("./pages/FluteMasters").then((module) => ({ default: module.FluteMasters })));
const GstRateMasters = lazy(() => import("./pages/GstRateMasters").then((module) => ({ default: module.GstRateMasters })));
const ExpenseMasters = lazy(() => import("./pages/ExpenseMasters").then((module) => ({ default: module.ExpenseMasters })));
const Companies = lazy(() => import("./pages/Companies").then((module) => ({ default: module.Companies })));
const Trucks = lazy(() => import("./pages/Trucks").then((module) => ({ default: module.Trucks })));
const TruckCategories = lazy(() => import("./pages/TruckCategories").then((module) => ({ default: module.TruckCategories })));
const Machines = lazy(() => import("./pages/Machines").then((module) => ({ default: module.Machines })));
const RapcRangeMaster = lazy(() => import("./pages/RapcRangeMaster").then((module) => ({ default: module.RapcRangeMaster })));
const NpdMaster = lazy(() => import("./pages/NpdMaster").then((module) => ({ default: module.NpdMaster })));
const NewSpec = lazy(() => import("./pages/NewSpec").then((module) => ({ default: module.NewSpec })));
const SpecCardParameters = lazy(() => import("./pages/SpecCardParameters").then((module) => ({ default: module.SpecCardParameters })));
const PhpItemMaster = lazy(() => import("./pages/PhpItemMaster").then((module) => ({ default: module.PhpItemMaster })));
const PlateItemMaster = lazy(() => import("./pages/PlateItemMaster").then((module) => ({ default: module.PlateItemMaster })));
const PhpPlateInOut = lazy(() => import("./pages/PhpPlateInOut").then((module) => ({ default: module.PhpPlateInOut })));
const QcPhpPlateInOutForm = lazy(() => import("./pages/QcPhpPlateInOut").then((module) => ({ default: module.QcPhpPlateInOutForm })));
const QcPhpPlateInOutMaster = lazy(() => import("./pages/QcPhpPlateInOut").then((module) => ({ default: module.QcPhpPlateInOutMaster })));
const CoaForm = lazy(() => import("./pages/CoaForm").then((module) => ({ default: module.CoaForm })));
const CoaMaster = lazy(() => import("./pages/CoaMaster").then((module) => ({ default: module.CoaMaster })));
const CoaTemplateMaster = lazy(() => import("./pages/CoaTemplateMaster").then((module) => ({ default: module.CoaTemplateMaster })));
const CoaParameterMaster = lazy(() => import("./pages/CoaParameterMaster").then((module) => ({ default: module.CoaParameterMaster })));
const CoaEditRights = lazy(() => import("./pages/CoaEditRights").then((module) => ({ default: module.CoaEditRights })));
const CsBasedCompanyMaster = lazy(() => import("./pages/CsBasedCompanyMaster").then((module) => ({ default: module.CsBasedCompanyMaster })));
const MaterialInForm = lazy(() => import("./pages/MaterialInForm").then((module) => ({ default: module.MaterialInForm })));
const MrrApprovals = lazy(() => import("./pages/MrrApprovals").then((module) => ({ default: module.MrrApprovals })));
const MaterialInMaster = lazy(() => import("./pages/MaterialInMaster").then((module) => ({ default: module.MaterialInMaster })));
const MaterialInItemMaster = lazy(() => import("./pages/MaterialInItemMaster").then((module) => ({ default: module.MaterialInItemMaster })));
const ProductionForm = lazy(() => import("./pages/ProductionForm").then((module) => ({ default: module.ProductionForm })));
const PendingProduction = lazy(() => import("./pages/PendingProduction").then((module) => ({ default: module.PendingProduction })));
const NewEntry = lazy(() => import("./pages/NewEntry").then((module) => ({ default: module.NewEntry })));
const NewSchedule = lazy(() => import("./pages/NewSchedule").then((module) => ({ default: module.NewSchedule })));
const NpdAppCompanies = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppCompanies })));
const NpdAppNpdItems = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppNpdItems })));
const NpdAppInactiveItems = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppInactiveItems })));
const NpdAppPhpItems = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppPhpItems })));
const NpdAppPlateItems = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppPlateItems })));
const NpdAppPendingApproval = lazy(() => import("./pages/NpdApp").then((module) => ({ default: module.NpdAppPendingApproval })));
const NpdAppParameters = lazy(() => import("./pages/NpdAppParameters"));
const QcPendingJobs = lazy(() => import("./pages/QcPendingJobs"));
const ScheduleLinking = lazy(() => import("./pages/ScheduleLinking").then((module) => ({ default: module.ScheduleLinking })));
const PendingQtyApproval = lazy(() => import("./pages/PendingQtyApproval").then((module) => ({ default: module.PendingQtyApproval })));
const BankReceiptApproval = lazy(() => import("./pages/BankReceiptApproval").then((module) => ({ default: module.BankReceiptApproval })));
const ReceiptsRegister = lazy(() => import("./pages/ReceiptsRegister").then((module) => ({ default: module.ReceiptsRegister })));
const BankStatements = lazy(() => import("./pages/BankStatements").then((module) => ({ default: module.BankStatements })));
const BankMaster = lazy(() => import("./pages/BankMaster").then((module) => ({ default: module.BankMaster })));
const BankNotReceived = lazy(() => import("./pages/BankReceiptApproval").then((module) => ({ default: module.BankNotReceived })));
const BankCreditNotePending = lazy(() => import("./pages/BankReceiptApproval").then((module) => ({ default: module.BankCreditNotePending })));
const BankPendingTally = lazy(() => import("./pages/BankReceiptApproval").then((module) => ({ default: module.BankPendingTally })));
const OrdersDashboard = lazy(() => import("./pages/OrdersDashboard").then((module) => ({ default: module.OrdersDashboard })));
const OrdersPendingAiApproval = lazy(() => import("./pages/OrdersPendingAiApproval").then((module) => ({ default: module.OrdersPendingAiApproval })));
const BoardlineQcSettings = lazy(() => import("./pages/QcToleranceSettings").then((module) => ({ default: module.BoardlineQcSettings })));
const PrintingQcSettings = lazy(() => import("./pages/QcToleranceSettings").then((module) => ({ default: module.PrintingQcSettings })));
const PendingPo = lazy(() => import("./pages/PendingPo").then((module) => ({ default: module.PendingPo })));
const ProductionPendingTally = lazy(() => import("./pages/ProductionPendingTally").then((module) => ({ default: module.ProductionPendingTally })));
const ProductionMaster = lazy(() => import("./pages/ProductionMaster").then((module) => ({ default: module.ProductionMaster })));
const PhpProductionMaster = lazy(() => import("./pages/PhpProductionMaster").then((module) => ({ default: module.PhpProductionMaster })));
const PhpProductionScheduling = lazy(() => import("./pages/PhpProductionScheduling").then((module) => ({ default: module.PhpProductionScheduling })));
const PhpProductionExecution = lazy(() => import("./pages/PhpProductionExecution").then((module) => ({ default: module.PhpProductionExecution })));
const PhpPlateProductionScheduling = lazy(() => import("./pages/PhpPlateProductionScheduling").then((module) => ({ default: module.PhpPlateProductionScheduling })));
const PhpPlateProductionExecution = lazy(() => import("./pages/PhpPlateProductionExecution").then((module) => ({ default: module.PhpPlateProductionExecution })));
const PhpPlateProductionSequencing = lazy(() => import("./pages/PhpPlateProductionSequencing").then((module) => ({ default: module.PhpPlateProductionSequencing })));
const PlateProductionMaster = lazy(() => import("./pages/PlateProductionMaster").then((module) => ({ default: module.PlateProductionMaster })));
const PlateProductionScheduling = lazy(() => import("./pages/PlateProductionScheduling").then((module) => ({ default: module.PlateProductionScheduling })));
const PlateProductionExecution = lazy(() => import("./pages/PlateProductionExecution").then((module) => ({ default: module.PlateProductionExecution })));
const ProductionPendingConsumption = lazy(() => import("./pages/ProductionStageQueue").then((module) => ({ default: module.ProductionPendingConsumption })));
const ProductionPendingReelIssueScan = lazy(() => import("./pages/ProductionStageQueue").then((module) => ({ default: module.ProductionPendingReelIssueScan })));
const ProductionPlan = lazy(() => import("./pages/ProductionPlan").then((module) => ({ default: module.ProductionPlan })));
const PhpProductionPlan = lazy(() => import("./pages/PhpPlateProductionPlan").then((module) => ({ default: module.PhpProductionPlan })));
const PlateProductionPlan = lazy(() => import("./pages/PhpPlateProductionPlan").then((module) => ({ default: module.PlateProductionPlan })));
const PendingNpd = lazy(() => import("./pages/PendingNpd").then((module) => ({ default: module.PendingNpd })));
const Home = lazy(() => import("./pages/Home").then((module) => ({ default: module.Home })));
const OperationDashboard = lazy(() => import("./pages/OperationDashboard").then((module) => ({ default: module.OperationDashboard })));
const AuditDashboard = lazy(() => import("./pages/AuditDashboard").then((module) => ({ default: module.AuditDashboard })));
const PendingJobClosure = lazy(() => import("./pages/PendingJobClosure").then((module) => ({ default: module.PendingJobClosure })));
const MachinePendingProcessing = lazy(() => import("./pages/MachinePendingProcessing").then((module) => ({ default: module.MachinePendingProcessing })));
const PendingPrinting = lazy(() => import("./pages/MachinePendingProcessing").then((module) => ({ default: module.PendingPrinting })));
const ProductionProcessingForm = lazy(() => import("./pages/ProductionProcessingForm").then((module) => ({ default: module.ProductionProcessingForm })));
const ProductionProcessingMaster = lazy(() => import("./pages/ProductionProcessingMaster").then((module) => ({ default: module.ProductionProcessingMaster })));
const ManufacturingJournal = lazy(() => import("./pages/ManufacturingJournal").then((module) => ({ default: module.ManufacturingJournal })));
const ItemwiseLeastCost = lazy(() => import("./pages/ItemwiseLeastCost").then((module) => ({ default: module.ItemwiseLeastCost })));
const CanceledProductions = lazy(() => import("./pages/CanceledProductions").then((module) => ({ default: module.CanceledProductions })));
const SampleForm = lazy(() => import("./pages/SampleForm").then((module) => ({ default: module.SampleForm })));
const PendingSamples = lazy(() => import("./pages/PendingSamples").then((module) => ({ default: module.PendingSamples })));
const SamplesProduced = lazy(() => import("./pages/SamplesProduced").then((module) => ({ default: module.SamplesProduced })));
const SampleMaster = lazy(() => import("./pages/SampleMaster").then((module) => ({ default: module.SampleMaster })));
const BoardLineQcForm = lazy(() => import("./pages/BoardLineQc").then((module) => ({ default: module.BoardLineQcForm })));
const BoardLineQcMaster = lazy(() => import("./pages/BoardLineQc").then((module) => ({ default: module.BoardLineQcMaster })));
const PrintingQcForm = lazy(() => import("./pages/PrintingQc").then((module) => ({ default: module.PrintingQcForm })));
const PrintingQcMaster = lazy(() => import("./pages/PrintingQc").then((module) => ({ default: module.PrintingQcMaster })));
const QcMasterData = lazy(() => import("./pages/QcMasterData").then((module) => ({ default: module.QcMasterData })));
const QcUpdateForm = lazy(() => import("./pages/QcUpdateForm").then((module) => ({ default: module.QcUpdateForm })));
const QcUpdateMaster = lazy(() => import("./pages/QcUpdateMaster").then((module) => ({ default: module.QcUpdateMaster })));
const QcFileNoMaster = lazy(() => import("./pages/QcFileNoMaster").then((module) => ({ default: module.QcFileNoMaster })));
const SpecialRemarkForm = lazy(() => import("./pages/SpecialRemarks").then((module) => ({ default: module.SpecialRemarkForm })));
const SpecialRemarkMaster = lazy(() => import("./pages/SpecialRemarks").then((module) => ({ default: module.SpecialRemarkMaster })));
const PrintingStereoMaster = lazy(() => import("./pages/PrintingStereo").then((module) => ({ default: module.PrintingStereoMaster })));
const QcBlockRecordForm = lazy(() => import("./pages/QcBlockRecordForm").then((module) => ({ default: module.QcBlockRecordForm })));
const QcPrintingWastageForm = lazy(() => import("./pages/QcPrintingWastage").then((module) => ({ default: module.QcPrintingWastageForm })));
const QcPrintingWastageMaster = lazy(() => import("./pages/QcPrintingWastage").then((module) => ({ default: module.QcPrintingWastageMaster })));
const Users = lazy(() => import("./pages/Users").then((module) => ({ default: module.Users })));
const Services = lazy(() => import("./pages/Services").then((module) => ({ default: module.Services })));
const WhatsappMaster = lazy(() => import("./pages/WhatsappMaster").then((module) => ({ default: module.WhatsappMaster })));
const PlantHeadUnified = lazy(() => import("./pages/PlantHeadUnified").then((module) => ({ default: module.PlantHeadUnified })));
const OrderForm = lazy(() => import("./pages/OrderForm").then((module) => ({ default: module.OrderForm })));
const OrdersPendingPH = lazy(() => import("./pages/OrdersPendingPH").then((module) => ({ default: module.OrdersPendingPH })));
const OrdersPendingScheduling = lazy(() => import("./pages/OrdersPendingScheduling").then((module) => ({ default: module.OrdersPendingScheduling })));
const OrdersMaster = lazy(() => import("./pages/OrdersMaster").then((module) => ({ default: module.OrdersMaster })));
const PendingScheduledOrders = lazy(() => import("./pages/ScheduledOrdersMaster").then((module) => ({ default: module.PendingScheduledOrders })));
const NeverDispatchedScheduledOrders = lazy(() => import("./pages/ScheduledOrdersMaster").then((module) => ({ default: module.NeverDispatchedScheduledOrders })));
const ScheduledCustomerSummary = lazy(() => import("./pages/ScheduledCustomerSummary").then((module) => ({ default: module.ScheduledCustomerSummary })));
const SchedulesToClose = lazy(() => import("./pages/SchedulesToClose").then((module) => ({ default: module.SchedulesToClose })));
const ScheduledOrdersMaster = lazy(() => import("./pages/ScheduledOrdersMaster").then((module) => ({ default: module.ScheduledOrdersMaster })));
const UpcomingScheduledOrders = lazy(() => import("./pages/UpcomingScheduledOrders").then((module) => ({ default: module.UpcomingScheduledOrders })));
const PendingDispatchPlanning = lazy(() => import("./pages/PendingDispatchPlanning").then((module) => ({ default: module.PendingDispatchPlanning })));
const PendingPhpPlanning = lazy(() => import("./pages/PendingLinkedProductionPlanning").then((module) => ({ default: module.PendingPhpPlanning })));
const PendingPlatePlanning = lazy(() => import("./pages/PendingLinkedProductionPlanning").then((module) => ({ default: module.PendingPlatePlanning })));
const DispatchPlansMaster = lazy(() => import("./pages/DispatchPlansMaster").then((module) => ({ default: module.DispatchPlansMaster })));
const DispatchPlanByDate = lazy(() => import("./pages/DispatchPlanByDate").then((module) => ({ default: module.DispatchPlanByDate })));
const PendingLoading = lazy(() => import("./pages/PendingLoading").then((module) => ({ default: module.PendingLoading })));
const DirectLoadingSlip = lazy(() => import("./pages/DirectLoadingSlip").then((module) => ({ default: module.DirectLoadingSlip })));
const LoadingMaster = lazy(() => import("./pages/LoadingMaster").then((module) => ({ default: module.LoadingMaster })));
const PhpLoadingMaster = lazy(() => import("./pages/PhpLoadingMaster").then((module) => ({ default: module.PhpLoadingMaster })));
const PlateLoadingMaster = lazy(() => import("./pages/PlateLoadingMaster").then((module) => ({ default: module.PlateLoadingMaster })));
const PendingPhpLoadingTallyPosting = lazy(() => import("./pages/PendingLinkedLoadingTally").then((module) => ({ default: module.PendingPhpLoadingTallyPosting })));
const PendingPlateLoadingTallyPosting = lazy(() => import("./pages/PendingLinkedLoadingTally").then((module) => ({ default: module.PendingPlateLoadingTallyPosting })));
const PendingLoadingWastage = lazy(() => import("./pages/PendingLoadingWastage").then((module) => ({ default: module.PendingLoadingWastage })));
const PendingInvoicing = lazy(() => import("./pages/PendingInvoicing").then((module) => ({ default: module.PendingInvoicing })));
const DailyConsumablesTallyPosted = lazy(() => import("./pages/DailyConsumablesTallyPosted").then((module) => ({ default: module.DailyConsumablesTallyPosted })));
const WastageSoldReport = lazy(() => import("./pages/WastageSoldReport").then((module) => ({ default: module.WastageSoldReport })));
const DailyConsumablesItemized = lazy(() => import("./pages/DailyConsumablesItemized").then((module) => ({ default: module.DailyConsumablesItemized })));
const MfjTallyPosted = lazy(() => import("./pages/MfjTallyPosted").then((module) => ({ default: module.MfjTallyPosted })));
const MrrTallyPosted = lazy(() => import("./pages/MrrTallyPosted").then((module) => ({ default: module.MrrTallyPosted })));
const BillingPendingEInvoice = lazy(() => import("./pages/BillingPendingEInvoice").then((module) => ({ default: module.BillingPendingEInvoice })));
const BillingPendingTally = lazy(() => import("./pages/BillingPendingTally").then((module) => ({ default: module.BillingPendingTally })));
const InvoicesMaster = lazy(() => import("./pages/InvoicesMaster").then((module) => ({ default: module.InvoicesMaster })));
const LastBilling = lazy(() => import("./pages/LastBilling").then((module) => ({ default: module.LastBilling })));
const GatePassForm = lazy(() => import("./pages/GatePassForm").then((module) => ({ default: module.GatePassForm })));
const GatePassMaster = lazy(() => import("./pages/GatePassMaster").then((module) => ({ default: module.GatePassMaster })));
const PendingReturnableItems = lazy(() => import("./pages/PendingReturnableItems").then((module) => ({ default: module.PendingReturnableItems })));
const CanceledOrders = lazy(() => import("./pages/CanceledOrders").then((module) => ({ default: module.CanceledOrders })));
const CancelMaster = lazy(() => import("./pages/CancelMaster").then((module) => ({ default: module.CancelMaster })));
const SettingsPage = lazy(() => import("./pages/Settings").then((module) => ({ default: module.SettingsPage })));
const FirmMaster = lazy(() => import("./pages/FirmMaster").then((module) => ({ default: module.FirmMaster })));
const OtherConsumablesInventoryReport = lazy(() => import("./pages/OtherConsumablesInventoryReport").then((module) => ({ default: module.OtherConsumablesInventoryReport })));
const ErpWiseReelStockReport = lazy(() => import("./pages/ErpWiseReelStockReport").then((module) => ({ default: module.ErpWiseReelStockReport })));
const FGStockReport = lazy(() => import("./pages/FGStockReport").then((module) => ({ default: module.FGStockReport })));
const JobwiseFgStock = lazy(() => import("./pages/JobwiseFgStock").then((module) => ({ default: module.JobwiseFgStock })));
const LiveStockReport = lazy(() => import("./pages/LiveStockReport").then((module) => ({ default: module.LiveStockReport })));
const POTerms = lazy(() => import("./pages/POTerms").then((module) => ({ default: module.POTerms })));
const JobWiseTracker = lazy(() => import("./pages/JobWiseTracker").then((module) => ({ default: module.JobWiseTracker })));
const JobCorrectionLog = lazy(() => import("./pages/JobCorrectionLog").then((module) => ({ default: module.JobCorrectionLog })));
const ReelwiseStockReport = lazy(() => import("./pages/ReelwiseStockReport").then((module) => ({ default: module.ReelwiseStockReport })));
const JobwiseReelConsumptionReport = lazy(() => import("./pages/JobwiseReelConsumptionReport").then((module) => ({ default: module.JobwiseReelConsumptionReport })));
const JobsInProgressReport = lazy(() => import("./pages/JobsInProgressReport").then((module) => ({ default: module.JobsInProgressReport })));
const EfficiencyReport = lazy(() => import("./pages/EfficiencyReport").then((module) => ({ default: module.EfficiencyReport })));
const HitVsMissReport = lazy(() => import("./pages/HitVsMissReport").then((module) => ({ default: module.HitVsMissReport })));
const RealizationReport = lazy(() => import("./pages/RealizationReport").then((module) => ({ default: module.RealizationReport })));
const PaperRequirementReport = lazy(() => import("./pages/PaperRequirementReport").then((module) => ({ default: module.PaperRequirementReport })));
const LmL1Report = lazy(() => import("./pages/LmL1Report").then((module) => ({ default: module.LmL1Report })));
const FixedMonthlyExpenses = lazy(() => import("./pages/FixedMonthlyExpenses").then((module) => ({ default: module.FixedMonthlyExpenses })));
const FixedDailyExpenses = lazy(() => import("./pages/FixedDailyExpenses").then((module) => ({ default: module.FixedDailyExpenses })));
const ConversionCostMonthWiseReport = lazy(() => import("./pages/ConversionCostMonthWiseReport").then((module) => ({ default: module.ConversionCostMonthWiseReport })));
const MachineTimeLog = lazy(() => import("./pages/MachineTimeLog").then((module) => ({ default: module.MachineTimeLog })));
const BlockOrders = lazy(() => import("./pages/BlockOrders").then((module) => ({ default: module.BlockOrders })));
const SheetPlantEfficiencyReport = lazy(() => import("./pages/SheetPlantEfficiencyReport").then((module) => ({ default: module.SheetPlantEfficiencyReport })));
const ConversionCostReport = lazy(() => import("./pages/ConversionCostReport").then((module) => ({ default: module.ConversionCostReport })));
const ConversionCostDetailsReport = lazy(() => import("./pages/ConversionCostDetailsReport").then((module) => ({ default: module.ConversionCostDetailsReport })));
const TruckStatusReport = lazy(() => import("./pages/TruckStatusReport").then((module) => ({ default: module.TruckStatusReport })));
const WastageReport = lazy(() => import("./pages/WastageReport").then((module) => ({ default: module.WastageReport })));
const SummarySheetReport = lazy(() => import("./pages/SummarySheetReport").then((module) => ({ default: module.SummarySheetReport })));
const QcView = lazy(() => import("./pages/QcView").then((module) => ({ default: module.QcView })));
const QcScore = lazy(() => import("./pages/QcScore").then((module) => ({ default: module.QcScore })));
const PdiReport = lazy(() => import("./pages/PdiReportWithComplaints").then((module) => ({ default: module.PdiReportWithComplaints })));
const QualityComplaintForm = lazy(() => import("./pages/QualityComplaintFormUpdated").then((module) => ({ default: module.QualityComplaintFormUpdated })));
const QualityComplaintMaster = lazy(() => import("./pages/QualityComplaintMaster").then((module) => ({ default: module.QualityComplaintMaster })));
const QualityComplaintCapa = lazy(() => import("./pages/QualityComplaintCapa").then((module) => ({ default: module.QualityComplaintCapa })));
const QualityCapaMaster = lazy(() => import("./pages/QualityCapaMaster").then((module) => ({ default: module.QualityCapaMaster })));
const QualityPendingCapa = lazy(() => import("./pages/QualityPendingCapa").then((module) => ({ default: module.QualityPendingCapa })));
const QcSpecCardIssueReturn = lazy(() => import("./pages/QcSpecCardIssueReturn").then((module) => ({ default: module.QcSpecCardIssueReturn })));
const QcSpecCardIssueReturnForm = lazy(() => import("./pages/QcSpecCardIssueReturn").then((module) => ({ default: module.QcSpecCardIssueReturnForm })));
const QcBlockLocationMaster = lazy(() => import("./pages/QcBlockLocationMaster").then((module) => ({ default: module.QcBlockLocationMaster })));
const PreDispatchInspection = lazy(() => import("./pages/PreDispatchInspection").then((module) => ({ default: module.PreDispatchInspection })));
const PreDispatchInspectionForm = lazy(() => import("./pages/PreDispatchInspection").then((module) => ({ default: module.PreDispatchInspectionForm })));
const QcSampleRequirement = lazy(() => import("./pages/QcSampleRequirement").then((module) => ({ default: module.QcSampleRequirement })));
const QcSampleRequirementMaster = lazy(() => import("./pages/QcSampleRequirementMaster").then((module) => ({ default: module.QcSampleRequirementMaster })));
const QcSampleRequirementForm = lazy(() => import("./pages/QcSampleRequirementForm").then((module) => ({ default: module.QcSampleRequirementForm })));
const TraceabilitySystem = lazy(() => import("./pages/TraceabilitySystem").then((module) => ({ default: module.TraceabilitySystem })));
const ReelStockTakerReport = lazy(() => import("./pages/ReelStockTakerReport").then((module) => ({ default: module.ReelStockTakerReport })));
const PhysicalStockMaster = lazy(() => import("./pages/PhysicalStockMaster").then((module) => ({ default: module.PhysicalStockMaster })));
const PhysicalStockSessions = lazy(() => import("./pages/PhysicalStockSessions").then((module) => ({ default: module.PhysicalStockSessions })));
const PhysicalStockExcessReport = lazy(() => import("./pages/PhysicalStockVarianceReports").then((module) => ({ default: module.PhysicalStockExcessReport })));
const PhysicalStockShortageReport = lazy(() => import("./pages/PhysicalStockVarianceReports").then((module) => ({ default: module.PhysicalStockShortageReport })));
const TruckStatusUpdate = lazy(() => import("./pages/TruckStatusUpdate").then((module) => ({ default: module.TruckStatusUpdate })));
const TruckDashboard = lazy(() => import("./pages/TruckDashboard").then((module) => ({ default: module.TruckDashboard })));
const DriverAttendance = lazy(() => import("./pages/DriverAttendance").then((module) => ({ default: module.DriverAttendance })));
const OtherMaterialStock = lazy(() => import("./pages/OtherMaterialStock").then((module) => ({ default: module.OtherMaterialStock })));
const TruckLogs = lazy(() => import("./pages/TruckLogs").then((module) => ({ default: module.TruckLogs })));
import { PublicDriverStatus } from "./pages/PublicDriverStatus";
const PendingCancelApproval = lazy(() => import("./pages/PendingCancelApproval").then((module) => ({ default: module.PendingCancelApproval })));
const VehicleDocs = lazy(() => import("./pages/VehicleDocs").then((module) => ({ default: module.VehicleDocs })));
const VehicleLiveUpdate = lazy(() => import("./pages/VehicleLiveUpdate").then((module) => ({ default: module.VehicleLiveUpdate })));

function BlankPage({ title }: { title: string }) {
  return (
    <div className="bg-white p-6 rounded shadow-sm border border-black">
      <h2 className="text-xl font-bold text-black mb-4 uppercase">{title}</h2>
      <p className="text-black font-medium">This module is currently under construction.</p>
    </div>
  );
}

function HomeRedirect() {
  const { user } = useAuth();
  if (user?.role === "TruckDriver") {
    return <Navigate to="/truck/status-update" replace />;
  }
  // Land on the light Home screen; heavy pages (e.g. Operation Dashboard) load
  // only when opened from there or from the menu.
  return <Navigate to="/home" replace />;
}

function HashRouteSync() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const syncRouteFromHash = () => {
      const target = window.location.hash.slice(1) || "/";
      const current = `${location.pathname}${location.search}`;
      if (target !== current) {
        navigate(target, { replace: true });
      }
    };

    window.addEventListener("hashchange", syncRouteFromHash);
    return () => window.removeEventListener("hashchange", syncRouteFromHash);
  }, [location.pathname, location.search, navigate]);

  return null;
}

// Owner, 22-Dec-2026: Security Form needs login and the "Security Form" menu ticked in Users master.
function SecurityFormGate() {
  const { hasAccess } = useAuth();
  if (!hasAccess("/security-vehicle")) return <Navigate to="/unauthorized" replace />;
  return <PublicDriverStatus mode="security" />;
}

// Owner, 22-Dec-2026: Driver Form needs login; the driver is the signed-in user.
function DriverFormGate() {
  const { hasAccess } = useAuth();
  if (!hasAccess("/driver-status")) return <Navigate to="/unauthorized" replace />;
  return <PublicDriverStatus />;
}

export default function App() {
  return (
    <HashRouter>
      <HashRouteSync />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/unauthorized" element={<UnauthorizedPage />} />
        <Route path="/driver-status" element={<RequireAuth><DriverFormGate /></RequireAuth>} />
        <Route path="/security-vehicle" element={<RequireAuth><SecurityFormGate /></RequireAuth>} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route index element={<HomeRedirect />} />
          <Route path="plant-head" element={<PlantHeadUnified />} />
          <Route path="truck/status-update" element={<TruckStatusUpdate />} />
          <Route path="truck/dashboard" element={<TruckDashboard />} />
          <Route path="truck/report-card" element={<TruckDashboard reportCard />} />
          <Route path="truck/live-update" element={<VehicleLiveUpdate />} />
          <Route path="truck/vehicle-docs" element={<VehicleDocs />} />
          <Route path="truck/logs" element={<TruckLogs />} />
          <Route path="truck/driver-attendance" element={<DriverAttendance />} />
          
          {/* Masters */}
          <Route path="masters/item-groups" element={<ItemGroups />} />
          <Route path="masters/material-groups" element={<MaterialGroups />} />
          <Route path="masters/items" element={<LegacyItemsMaster />} />
          <Route path="masters/materials" element={<Materials />} />
          <Route path="masters/suppliers" element={<Suppliers />} />
          <Route path="vendors/approved" element={<Suppliers view="approved" />} />
          <Route path="vendors/unapproved" element={<Suppliers view="unapproved" />} />
          <Route path="tasks/dashboard" element={<TasksDashboard />} />
          <Route path="tasks/my" element={<TasksView key="my" view="my" />} />
          <Route path="tasks/tracking" element={<TasksView key="tracking" view="tracking" />} />
          <Route path="tasks/unmatched" element={<TasksView key="unmatched" view="unmatched" />} />
          <Route path="tasks/all" element={<TasksView key="all" view="all" />} />
          <Route path="tasks/untagged" element={<TasksView key="untagged" view="untagged" />} />
          <Route path="tasks/unmapped-tags" element={<TaskTagsMaster key="unmapped" unmappedOnly />} />
          <Route path="tasks/tags" element={<TaskTagsMaster key="all" />} />
          <Route path="tasks/ai-knowledge" element={<AiKnowledgeBase />} />
          <Route path="tasks/password-master" element={<PasswordMaster />} />
          <Route path="sales-analysis" element={<SalesAnalysis />} />
          <Route path="sales-analysis/targets" element={<CompanyTargets />} />
          <Route path="sales-analysis/report" element={<SalesReport />} />
          <Route path="sales-analysis/performance" element={<SalesPerformance />} />
          <Route path="sales-analysis/top-companies" element={<TopCompanies />} />
          <Route path="sales-analysis/overdues" element={<OverdueList />} />
          <Route path="sales-analysis/pending-po" element={<TotalPendingPo />} />
          <Route path="sales-analysis/items" element={<ItemSales />} />
          <Route path="sales-analysis/tracker" element={<SalesTracker />} />
          <Route path="sales-analysis/insights" element={<SalesInsights />} />
          <Route path="sales-analysis/prime" element={<PrimeDashboard />} />
          <Route path="sales-analysis/companies" element={<CompanyDetails />} />
          <Route path="sales-analysis/upcoming-payments" element={<UpcomingPayments />} />
          <Route path="sales-analysis/weekly-targets" element={<WeeklyTargets />} />
          <Route path="sales-analysis/openings" element={<OpeningBalances />} />
          <Route path="sales-analysis/target-settings" element={<TargetSettings />} />
          <Route path="vendors/rate-list" element={<VendorRateList />} />
          <Route path="vendors/approval-history" element={<ApprovalHistory />} />
          <Route path="masters/states" element={<States />} />
          <Route path="masters/units" element={<Units />} />
          <Route path="masters/colors" element={<ColorMasters />} />
          <Route path="masters/flutes" element={<FluteMasters />} />
          <Route path="masters/gst-rates" element={<GstRateMasters />} />
          <Route path="masters/expenses" element={<ExpenseMasters />} />
          <Route path="masters/companies" element={<Companies />} />
          <Route path="masters/trucks" element={<Trucks />} />
          <Route path="masters/truck-categories" element={<TruckCategories />} />
          <Route path="masters/machines" element={<Machines />} />
          <Route path="masters/rapc-ranges" element={<RapcRangeMaster />} />
          <Route path="masters/spec" element={<NewSpec />} />
          <Route path="masters/spec-parameters" element={<SpecCardParameters />} />
          <Route path="masters/npd" element={<NpdMaster />} />
          <Route path="masters/php-item-master" element={<PhpItemMaster />} />
          <Route path="masters/plate-item-master" element={<PlateItemMaster />} />
          <Route path="masters/users" element={<Users />} />
          <Route path="masters/services" element={<Services />} />
          <Route path="masters/service-master" element={<Services key="service-master" kind="Service" />} />
          <Route path="masters/whatsapp" element={<WhatsappMaster />} />
          <Route path="masters/settings" element={<SettingsPage />} />
          <Route path="masters/firms" element={<FirmMaster />} />

          {/* Indent */}
          <Route path="indent/form" element={<IndentForm />} />
          <Route path="indent/view/:id" element={<IndentDetail />} />
          <Route path="indent/pending" element={<IndentPending />} />
          <Route path="indent/approved" element={<IndentApproved />} />
          <Route path="indent/completed" element={<IndentCompleted />} />
          <Route path="indent/rejected" element={<IndentRejected />} />

          {/* Purchase Orders */}
          <Route path="purchase-orders/pending-po" element={<Navigate to="/purchase-orders/pending-approval" replace />} />
          <Route path="purchase-orders/pending-indent-lines" element={<PurchaseOrderPendingIndentLines />} />
          <Route path="purchase-orders/create/:indentId" element={<PurchaseOrderCreate />} />
          <Route path="purchase-orders/all" element={<PurchaseOrderAll />} />
          <Route path="purchase-orders/terms" element={<POTerms />} />
          <Route path="purchase-orders/pending-approval" element={<PurchaseOrderPendingApproval />} />
          <Route path="purchase-orders/approved" element={<PurchaseOrderApproved />} />
          <Route path="purchase-orders/rejected" element={<PurchaseOrderRejected />} />
          <Route path="purchase-orders/item-not-received" element={<PurchaseOrderItemNotReceived />} />
          <Route path="purchase-orders/item-cancelled" element={<PurchaseOrderItemCancelled />} />

          {/* Gate Entry */}
          <Route path="gate-entry/form" element={<GateEntryForm />} />
          <Route path="gate-entry/master" element={<GateEntryMaster />} />
          <Route path="gate-entry/cancelled" element={<CancelledGateEntry />} />

          {/* Material Receipt */}
          <Route path="material-receipt/pending-mrr" element={<PendingMrr />} />
          <Route path="material-receipt/approvals" element={<MrrApprovals />} />
          <Route path="material-receipt/pending-ph-approval" element={<PendingPHApproval />} />
          <Route path="material-receipt/pending-accounts-approval" element={<PendingAccountsApproval />} />
          <Route path="material-receipt/pending-md-approval" element={<PendingMDApproval />} />
          <Route path="material-receipt/tally-posting" element={<TallyPosting />} />
          <Route path="material-receipt/tally-posted" element={<MrrTallyPosted />} />
          <Route path="material-receipt/pending-tally" element={<PendingTallyEntry />} />
          <Route path="material-receipt/pending-debit-note" element={<PendingDebitNote />} />
          <Route path="material-receipt/pending-credit-note" element={<PendingCreditNote />} />

          {/* Material Movement */}
          <Route path="material-movement/reel-issue-return" element={<ReelIssueReturnForm />} />
          <Route path="material-movement/reel-issue-return-scan" element={<ProductionPendingReelIssueScan />} />
          <Route path="material-movement/reel-issue-return-scan/form" element={<ReelIssueReturnScan />} />
          <Route path="material-movement/daily-consumption" element={<DailyConsumptionIssueForm />} />
          <Route path="material-movement/daily-consumption-master" element={<DailyConsumptionMaster />} />
          <Route path="material-movement/issue" element={<MaterialIssueForm />} />
          <Route path="material-movement/issue-master" element={<MaterialIssueMaster />} />
          <Route path="material-movement/pending-non-job-issue" element={<PendingNonJobMaterialIssue />} />
          <Route path="material-movement/pending-consumption-tally" element={<PendingConsumptionTallyPosting />} />
          <Route path="material-movement/non-job-issue-master" element={<NonJobIssueMaster />} />
          <Route path="material-movement/daily-consumables-itemized" element={<DailyConsumablesItemized />} />
          <Route path="material-movement/daily-consumables-tally-posted" element={<DailyConsumablesTallyPosted />} />
          <Route path="material-movement/return" element={<MaterialReturnForm />} />
          <Route path="material-movement/reel-return" element={<ReelReturnForm />} />
          <Route path="material-movement/reel-return/qr" element={<ReelReturnForm mode="qr" />} />
          <Route path="material-movement/reel-transfer" element={<ReelTransferForm />} />
          <Route path="material-movement/return-master" element={<MaterialReturnMaster />} />

          {/* Orders */}
          <Route path="orders/form" element={<OrderForm />} />
          <Route path="orders/pending-ph" element={<OrdersPendingPH />} />
          <Route path="orders/pending-qty-approval" element={<PendingQtyApproval />} />
          <Route path="orders/pending-cancel-approval" element={<PendingCancelApproval />} />
          <Route path="orders/pending-ai-approval" element={<OrdersPendingAiApproval />} />
          <Route path="orders/dashboard" element={<OrdersDashboard />} />
          <Route path="receipts/pending-approval" element={<BankReceiptApproval />} />
          <Route path="receipts/register" element={<ReceiptsRegister />} />
          <Route path="receipts/not-received" element={<BankNotReceived />} />
          <Route path="receipts/credit-note-pending" element={<BankCreditNotePending />} />
          <Route path="receipts/pending-tally" element={<BankPendingTally />} />
          <Route path="receipts/bank-statements" element={<BankStatements />} />
          <Route path="receipts/bank-master" element={<BankMaster />} />
          <Route path="orders/new-entry" element={<NewEntry />} />
          <Route path="orders/new-schedule" element={<NewSchedule />} />
          <Route path="orders/schedule-linking" element={<ScheduleLinking />} />
          <Route path="npd-app/companies" element={<NpdAppCompanies />} />
          <Route path="npd-app/npd-items" element={<NpdAppNpdItems />} />
          <Route path="npd-app/npd-item-form" element={<NpdAppNpdItems openForm />} />
          <Route path="npd-app/php-items" element={<NpdAppPhpItems />} />
          <Route path="npd-app/plate-items" element={<NpdAppPlateItems />} />
          <Route path="npd-app/block-orders" element={<BlockOrders />} />
          <Route path="npd-app/incomplete-items" element={<NpdAppNpdItems incomplete />} />
          <Route path="npd-app/inactive-items" element={<NpdAppInactiveItems />} />
          <Route path="npd-app/pending-approval" element={<NpdAppPendingApproval />} />
          <Route path="npd-app/parameters" element={<NpdAppParameters />} />
          <Route path="quality/boardline-qc/pending" element={<QcPendingJobs stage="boardline" />} />
          <Route path="quality/printing-qc/pending" element={<QcPendingJobs stage="printing" />} />
          <Route path="quality/pre-dispatch-inspection/pending" element={<QcPendingJobs stage="pdi" />} />
          <Route path="npd-app/printing-colours" element={<ColorMasters entity="printing_color_masters" title="Printing Colour Master" />} />
          <Route path="orders/pending-scheduling" element={<OrdersPendingScheduling />} />
          <Route path="orders/master" element={<OrdersMaster />} />
          <Route path="orders/scheduled" element={<ScheduledOrdersMaster />} />
          <Route path="orders/scheduled-pending" element={<PendingScheduledOrders />} />
          <Route path="orders/scheduled-never-dispatched" element={<NeverDispatchedScheduledOrders />} />
          <Route path="orders/scheduled-customer-summary" element={<ScheduledCustomerSummary />} />
          <Route path="orders/schedules-to-close" element={<SchedulesToClose />} />
          <Route path="orders/canceled" element={<CanceledOrders />} />
          <Route path="orders/cancel-master" element={<CancelMaster />} />
          
          {/* Material In */}
          <Route path="material-in/form" element={<MaterialInForm />} />
          <Route path="material-in/direct-service" element={<MaterialInForm key="direct-service" directService />} />
          <Route path="material-in/master" element={<MaterialInMaster />} />
          <Route path="material-in/direct-service-master" element={<MaterialInMaster key="ds-master" directServiceOnly />} />
          <Route path="material-in/item-master" element={<MaterialInItemMaster />} />
          
          {/* Production */}
          <Route path="production/form" element={<ProductionForm />} />
          <Route path="production/pending-po" element={<PendingPo />} />
          <Route path="production/pending" element={<PendingProduction />} />
          <Route path="production/pending-npd" element={<PendingNpd />} />
          <Route path="production/upcoming" element={<UpcomingScheduledOrders />} />
          <Route path="production/pending-consumption" element={<ProductionPendingConsumption />} />
          <Route path="production/pending-material-return" element={<PendingMaterialReturn />} />
          <Route path="production/pending-job-transfer" element={<PendingJobTransfer />} />
          <Route path="production/pending-tally" element={<ProductionPendingTally />} />
          <Route path="production/pending-job-closure" element={<PendingJobClosure />} />
          <Route path="production/pending-machine-processing" element={<MachinePendingProcessing />} />
          <Route path="production/pending-printing" element={<PendingPrinting />} />
          <Route path="production/master" element={<ProductionMaster />} />
          <Route path="production/php/master" element={<PhpProductionMaster />} />
          <Route path="production/php/pending-planning" element={<PendingPhpPlanning />} />
          <Route path="production/php/scheduling" element={<PhpProductionScheduling />} />
          <Route path="production/php/pending-production" element={<PhpProductionExecution />} />
          <Route path="production/php-plate/scheduling" element={<PhpPlateProductionScheduling />} />
          <Route path="production/php-plate/sequencing" element={<PhpPlateProductionSequencing />} />
          <Route path="production/php-plate/pending-production" element={<PhpPlateProductionExecution />} />
          <Route path="production/php-plate/in-out" element={<PhpPlateInOut />} />
          <Route path="production/plate/master" element={<PlateProductionMaster />} />
          <Route path="production/plate/pending-planning" element={<PendingPlatePlanning />} />
          <Route path="production/plate/scheduling" element={<PlateProductionScheduling />} />
          <Route path="production/plate/pending-production" element={<PlateProductionExecution />} />
          <Route path="production/plan" element={<ProductionPlan />} />
          <Route path="production/php/plan" element={<PhpProductionPlan />} />
          <Route path="production/plate/plan" element={<PlateProductionPlan />} />
          <Route path="home" element={<Home />} />
          <Route path="operations-dashboard" element={<OperationDashboard />} />
          <Route path="audit-dashboard" element={<AuditDashboard />} />
          <Route path="production-processing/form" element={<ProductionProcessingForm />} />
          <Route path="production-processing/master" element={<ProductionProcessingMaster />} />
          <Route path="production-processing/manufacturing-journal" element={<ManufacturingJournal />} />
          <Route path="production-processing/pending-tally" element={<ManufacturingJournal pendingOnly />} />
          <Route path="production-processing/tally-posted" element={<MfjTallyPosted />} />
          <Route path="production/least-cost" element={<ItemwiseLeastCost />} />
          <Route path="production/canceled" element={<CanceledProductions />} />

          {/* Samples */}
          <Route path="samples/form" element={<SampleForm />} />
          <Route path="samples/pending" element={<PendingSamples />} />
          <Route path="samples/produced" element={<SamplesProduced />} />
          <Route path="samples/master" element={<SampleMaster />} />

          {/* Quality */}
          <Route path="quality/boardline-qc/form" element={<BoardLineQcForm />} />
          <Route path="quality/boardline-qc/master" element={<BoardLineQcMaster />} />
          <Route path="quality/boardline-qc/cs-companies" element={<CsBasedCompanyMaster />} />
          <Route path="quality/boardline-qc/settings" element={<BoardlineQcSettings />} />
          <Route path="quality/printing-qc/form" element={<PrintingQcForm />} />
          <Route path="quality/printing-qc/master" element={<PrintingQcMaster />} />
          <Route path="quality/printing-qc/settings" element={<PrintingQcSettings />} />
          <Route path="quality/printing-wastage/form" element={<QcPrintingWastageForm />} />
          <Route path="quality/printing-wastage/master" element={<QcPrintingWastageMaster />} />
          <Route path="quality/php-plate/in-out/form" element={<QcPhpPlateInOutForm />} />
          <Route path="quality/php-plate/in-out/master" element={<QcPhpPlateInOutMaster />} />
          <Route path="quality/php-plate/in-out" element={<PhpPlateInOut />} />
          <Route path="quality/qc-master-data" element={<QcMasterData />} />
          <Route path="quality/qc-update/form" element={<QcUpdateForm />} />
          <Route path="quality/qc-update/master" element={<QcUpdateMaster />} />
          <Route path="quality/qc-update/file-no-master" element={<QcFileNoMaster />} />
          <Route path="quality/special-remarks/form" element={<SpecialRemarkForm />} />
          <Route path="quality/special-remarks" element={<SpecialRemarkMaster />} />
          <Route path="quality/printing-stereo/form" element={<Navigate to="/quality/block-record/form" replace />} />
          <Route path="quality/printing-stereo" element={<PrintingStereoMaster />} />
          <Route path="quality/block-record/form" element={<QcBlockRecordForm />} />
          <Route path="quality/qc-view" element={<QcView />} />
          <Route path="quality/qc-score" element={<QcScore />} />
           <Route path="quality/traceability" element={<TraceabilitySystem />} />
           <Route path="quality/traceability/:productionId" element={<TraceabilitySystem />} />
          <Route path="quality/pdi-report" element={<PdiReport />} />
          <Route path="quality/complaints/form" element={<QualityComplaintForm />} />
          <Route path="quality/complaints/master" element={<QualityComplaintMaster />} />
          <Route path="quality/complaints/pending-capa" element={<QualityPendingCapa />} />
          <Route path="quality/complaints/:id/capa" element={<QualityComplaintCapa />} />
          <Route path="quality/capa/master" element={<QualityCapaMaster />} />
          <Route path="quality/spec-card-issue-return" element={<QcSpecCardIssueReturn />} />
          <Route path="quality/spec-card-issue-return/form" element={<QcSpecCardIssueReturnForm />} />
          <Route path="quality/block-location-master" element={<QcBlockLocationMaster />} />
          <Route path="quality/pre-dispatch-inspection" element={<PreDispatchInspection />} />
          <Route path="quality/pre-dispatch-inspection/form" element={<PreDispatchInspectionForm />} />
          <Route path="quality/coa/form" element={<CoaForm />} />
          <Route path="quality/coa/form/:id" element={<CoaForm />} />
          <Route path="quality/coa/master" element={<CoaMaster />} />
          <Route path="quality/coa/templates" element={<CoaTemplateMaster />} />
          <Route path="quality/coa/parameters" element={<CoaParameterMaster />} />
          <Route path="quality/coa/edit-rights" element={<CoaEditRights />} />
          <Route path="quality/sample-requirement" element={<QcSampleRequirement />} />
          <Route path="quality/sample-requirement/master" element={<QcSampleRequirementMaster />} />
          <Route path="quality/sample-requirement/master/form" element={<QcSampleRequirementForm />} />
          
          {/* Dispatch */}
          <Route path="dispatch/pending-planning" element={<PendingDispatchPlanning />} />
          <Route path="dispatch/master" element={<DispatchPlansMaster />} />
          <Route path="dispatch/plan" element={<DispatchPlanByDate />} />

          {/* Loading */}
          <Route path="loading/pending" element={<PendingLoading />} />
          <Route path="loading/master" element={<LoadingMaster />} />
          <Route path="loading/direct" element={<DirectLoadingSlip />} />
          <Route path="loading/php/master" element={<PhpLoadingMaster />} />
          <Route path="loading/php/pending-tally" element={<PendingPhpLoadingTallyPosting />} />
          <Route path="loading/plate/master" element={<PlateLoadingMaster />} />
          <Route path="loading/plate/pending-tally" element={<PendingPlateLoadingTallyPosting />} />

          {/* Billing */}
          <Route path="billing/pending" element={<PendingInvoicing />} />
          <Route path="billing/pending-loading-wastage" element={<PendingLoadingWastage />} />
          <Route path="loading/pending-loading-wastage" element={<PendingLoadingWastage />} />
          <Route path="billing/pending-tally" element={<BillingPendingTally />} />
          <Route path="billing/pending-einvoice" element={<BillingPendingEInvoice />} />
          <Route path="billing/master" element={<InvoicesMaster />} />
          <Route path="billing/last-billing" element={<LastBilling />} />

          {/* Gate Pass */}
          <Route path="gate-pass/form" element={<GatePassForm />} />
          <Route path="gate-pass/master" element={<GatePassMaster />} />
          <Route path="gate-pass/pending-returnable" element={<PendingReturnableItems />} />

          {/* Reports */}
          <Route path="reports/other-consumables-inventory" element={<OtherConsumablesInventoryReport />} />
          <Route path="reports/erp-wise-reel-stock" element={<ErpWiseReelStockReport />} />
          <Route path="reports/fg-stock" element={<FGStockReport />} />
          <Route path="reports/wastage-sold" element={<WastageSoldReport />} />
          <Route path="reports/live-stock" element={<LiveStockReport />} />
          <Route path="reports/other-material-stock" element={<OtherMaterialStock />} />
          <Route path="reports/live-stock/job-wise" element={<JobwiseFgStock />} />
          <Route path="reports/job-wise-tracker" element={<JobWiseTracker />} />
          <Route path="store/rapc-ranges" element={<RapcRangeMaster />} />
          <Route path="reports/job-correction-log" element={<JobCorrectionLog />} />
          <Route path="loading/job-wise-tracker" element={<JobWiseTracker />} />
          <Route path="reports/reelwise-stock" element={<ReelwiseStockReport />} />
          <Route path="reports/reel-stock-taker" element={<Navigate to="/physical-stock/entry" replace />} />
          <Route path="reports/physical-stock-master" element={<Navigate to="/physical-stock/master" replace />} />
          <Route path="physical-stock/sessions" element={<PhysicalStockSessions />} />
          <Route path="physical-stock/entry" element={<ReelStockTakerReport />} />
          <Route path="physical-stock/excess" element={<PhysicalStockExcessReport />} />
          <Route path="physical-stock/shortage" element={<PhysicalStockShortageReport />} />
          <Route path="physical-stock/master" element={<PhysicalStockMaster />} />
          <Route path="reports/jobwise-reel-consumption" element={<JobwiseReelConsumptionReport />} />
          <Route path="reports/jobs-in-progress" element={<JobsInProgressReport />} />
          <Route path="reports/efficiency" element={<EfficiencyReport />} />
          <Route path="reports/hit-vs-miss" element={<HitVsMissReport />} />
          <Route path="reports/realization" element={<RealizationReport />} />
          <Route path="reports/lm-l1" element={<LmL1Report />} />
          <Route path="reports/paper-requirement" element={<PaperRequirementReport />} />
          <Route path="fixed-expenses/monthly-form" element={<FixedMonthlyExpenses view="form" />} />
          <Route path="fixed-expenses/monthly-master" element={<FixedMonthlyExpenses view="master" />} />
          <Route path="fixed-expenses/daily-form" element={<FixedDailyExpenses view="form" />} />
          <Route path="fixed-expenses/daily-master" element={<FixedDailyExpenses view="master" />} />
          <Route path="reports/fixed-monthly-expenses" element={<Navigate to="/fixed-expenses/monthly-master" replace />} />
          <Route path="reports/fixed-daily-expenses" element={<Navigate to="/fixed-expenses/daily-master" replace />} />
          <Route path="reports/conversion-cost-month-wise" element={<ConversionCostMonthWiseReport />} />
          <Route path="reports/conversion-cost-details" element={<ConversionCostDetailsReport />} />
          <Route path="reports/conversion-cost" element={<ConversionCostReport />} />
          <Route path="reports/sheet-plant-efficiency" element={<SheetPlantEfficiencyReport />} />
          <Route path="production/machine-time" element={<MachineTimeLog />} />
          <Route path="reports/truck-status" element={<TruckStatusReport />} />
          <Route path="reports/wastage" element={<WastageReport />} />
          <Route path="reports/summary-sheet" element={<SummarySheetReport />} />

          {/* Documentation */}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
