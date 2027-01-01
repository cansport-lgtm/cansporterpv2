import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RoleBasedRedirect } from "@/components/RoleBasedRedirect";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import NotFound from "./pages/NotFound";
import ReportStatusPage from "./pages/ReportStatusPage";
import ComingSoon from "./pages/ComingSoon";
import { PWAUpdatePrompt } from "@/components/PWAUpdatePrompt";
import NotificationsPage from "./pages/NotificationsPage";
import NotificationPreferencesPage from "./pages/NotificationPreferencesPage";
import NotificationAdminPage from "./pages/NotificationAdminPage";
import ProfilePage from "@/pages/account/ProfilePage";
import AccountSettingsPage from "@/pages/account/AccountSettingsPage";

// Help Desk pages
import HelpDeskPage from "./pages/helpdesk/HelpDeskPage";
import HelpDeskAdminPage from "./pages/helpdesk/HelpDeskAdminPage";

// Settings pages
import UsersPage from "./pages/settings/UsersPage";
import RolesPage from "./pages/settings/RolesPage";

// Production pages
import ProductionDashboard from "./pages/production/ProductionDashboard";
import DailyEntryPage from "./pages/production/DailyEntryPage";
import WIPTrackingPage from "./pages/production/WIPTrackingPage";
import ProductionReportsPage from "./pages/production/ProductionReportsPage";
import ProductionOrdersPage from "./pages/production/ProductionOrdersPage";
import ProductionOrderDashboard from "./pages/production/ProductionOrderDashboard";
import ProductionTargetDashboard from "./pages/production/ProductionTargetDashboard";
import ProductionEntryListPage from "./pages/production/ProductionEntryListPage";
import MPHMasterPage from "./pages/production/MPHMasterPage";
import ProductionCoordinatorPage from "./pages/production/ProductionCoordinatorPage";
import QualityCoordinatorPage from "./pages/qa/QualityCoordinatorPage";
import WIPSequencePage from "./pages/production/WIPSequencePage";
import WIPLedgerPage from "./pages/production/WIPLedgerPage";
import WIPReconciliationPage from "./pages/production/WIPReconciliationPage";
import GradeLedgerPage from "./pages/production/GradeLedgerPage";
import GradeLedgerSetupPage from "./pages/production/GradeLedgerSetupPage";
import RegradePage from "./pages/production/RegradePage";
import AuditLogPage from "./pages/settings/AuditLogPage";
import SystemAlertsPage from "./pages/settings/SystemAlertsPage";

// QA pages
import QADashboard from "./pages/qa/QADashboard";
import ProcessMasterPage from "./pages/qa/ProcessMasterPage";
import InspectionsPage from "./pages/qa/InspectionsPage";
import OperatorInspectionPage from "./pages/qa/OperatorInspectionPage";
import NCRCAPAPage from "./pages/qa/NCRCAPAPage";
import CAPADashboardPage from "./pages/qa/CAPADashboardPage";
import ProcessInspectionsDashboard from "./pages/qa/ProcessInspectionsDashboard";
import QAReleasePage from "./pages/qa/QAReleasePage";
import DailyQualityPlanPage from "./pages/qa/DailyQualityPlanPage";
import QualityReportPage from "./pages/qa/QualityReportPage";
import QAInspectionTargetDashboard from "./pages/qa/QAInspectionTargetDashboard";
import ProcessInstructionsPage from "./pages/qa/ProcessInstructionsPage";
import InstructionAcknowledgementPage from "./pages/qa/InstructionAcknowledgementPage";
import ProcessStandardsPage from "./pages/qa/ProcessStandardsPage";
import FloorInspectionDisplayPage from "./pages/qa/FloorInspectionDisplayPage";

// Maintenance pages
import MaintenanceDashboard from "./pages/maintenance/MaintenanceDashboard";
import WorkOrdersPage from "./pages/maintenance/WorkOrdersPage";
import BreakdownLogsPage from "./pages/maintenance/BreakdownLogsPage";
import PMSchedulePage from "./pages/maintenance/PMSchedulePage";
import PMDashboard from "./pages/maintenance/PMDashboard";
import SparePartsPage from "./pages/maintenance/SparePartsPage";
import SparePartIssuesPage from "./pages/maintenance/SparePartIssuesPage";
import SparePartsDashboard from "./pages/maintenance/SparePartsDashboard";
import SparePartsInventoryValuationPage from "./pages/maintenance/SparePartsInventoryValuationPage";
import SparePartsStockInputPage from "./pages/maintenance/SparePartsStockInputPage";
import MachineSpareConsumptionPage from "./pages/maintenance/MachineSpareConsumptionPage";
import SparePartsUsageAnalysisPage from "./pages/maintenance/SparePartsUsageAnalysisPage";
import DevTasksPage from "./pages/maintenance/DevTasksPage";
import MachinesPage from "./pages/maintenance/MachinesPage";

// Performance pages
import PerformanceDashboard from "./pages/performance/PerformanceDashboard";
import MonthlyPerformanceDashboard from "./pages/performance/MonthlyPerformanceDashboard";
import KPILibraryPage from "./pages/performance/KPILibraryPage";
import GoalAssignmentsPage from "./pages/performance/GoalAssignmentsPage";
import ReviewsPage from "./pages/performance/ReviewsPage";
import EmployeeScoreCardsPage from "./pages/performance/EmployeeScoreCardsPage";
import MonthlyKPIMasterPage from "./pages/performance/MonthlyKPIMasterPage";
import MonthlyGoalAssignmentPage from "./pages/performance/MonthlyGoalAssignmentPage";
import MonthlyScoreEntryPage from "./pages/performance/MonthlyScoreEntryPage";
import DailyKPITrackingPage from "./pages/performance/DailyKPITrackingPage";
import DailyScoresPage from "./pages/performance/DailyScoresPage";
import AutoKPIsPage from "./pages/performance/AutoKPIsPage";
import DailyProgressAnalysisPage from "./pages/performance/DailyProgressAnalysisPage";
import PerformanceReportsPage from "./pages/performance/PerformanceReportsPage";

// HR pages
import HRDashboard from "./pages/hr/HRDashboard";
import AttendancePage from "./pages/hr/AttendancePage";
import LeaveRequestsPage from "./pages/hr/LeaveRequestsPage";
import RecruitmentPage from "./pages/hr/RecruitmentPage";
import LoansPage from "./pages/hr/LoansPage";
import LoanTrackingPage from "./pages/hr/LoanTrackingPage";
import EmployeesPage from "./pages/hr/EmployeesPage";
import SalaryReportPage from "./pages/hr/SalaryReportPage";
import AttendanceSheetPage from "./pages/hr/AttendanceSheetPage";
import BiometricAttendancePage from "./pages/hr/BiometricAttendancePage";
import PublicHolidaysPage from "./pages/hr/PublicHolidaysPage";
import HRPunctualityAnalyticsPage from "./pages/hr/HRPunctualityAnalyticsPage";
import StaffGatePassListPage from "./pages/hr/StaffGatePassListPage";
import StaffGatePassFormPage from "./pages/hr/StaffGatePassFormPage";
import StaffGatePassDetailPage from "./pages/hr/StaffGatePassDetailPage";
import StaffGatePassApprovalsPage from "./pages/hr/StaffGatePassApprovalsPage";
import MyGatePassListPage from "./pages/hr/MyGatePassListPage";
import MyGatePassFormPage from "./pages/hr/MyGatePassFormPage";
import MyGatePassDetailPage from "./pages/hr/MyGatePassDetailPage";
import MyTravelVouchersPage from "./pages/hr/MyTravelVouchersPage";

// Sales pages
import SalesDashboard from "./pages/sales/SalesDashboard";
import CustomersPage from "./pages/sales/CustomersPage";
import CustomerLogosPage from "./pages/sales/CustomerLogosPage";
import OrderProductListPage from "./pages/sales/OrderProductListPage";
import OrderGradeListPage from "./pages/sales/OrderGradeListPage";
import QuotationsPage from "./pages/sales/QuotationsPage";
import SalesOrdersPage from "./pages/sales/SalesOrdersPage";
import CustomerVisitDashboard from "./pages/sales/CustomerVisitDashboard";
import SalesmanActivityReportPage from "./pages/sales/SalesmanActivityReportPage";
import DispatchPage from "./pages/sales/DispatchPage";
import AwaitingDispatchPage from "./pages/sales/AwaitingDispatchPage";
import COGSPage from "./pages/sales/COGSPage";

// Domestic Sales pages
import DomesticDashboard from "./pages/domestic/DomesticDashboard";
import DomesticCustomersPage from "./pages/domestic/DomesticCustomersPage";
import DomesticOrdersPage from "./pages/domestic/DomesticOrdersPage";
import DomesticDispatchPage from "./pages/domestic/DomesticDispatchPage";
import DomesticDispatchDashboard from "./pages/domestic/DomesticDispatchDashboard";
import DomesticPendingDispatchPage from "./pages/domestic/DomesticPendingDispatchPage";
import DomesticAwaitingDispatchPage from "./pages/domestic/DomesticAwaitingDispatchPage";
import DomesticDispatchAcknowledgementPage from "./pages/domestic/DomesticDispatchAcknowledgementPage";
import DomesticItemOpeningPage from "./pages/domestic/DomesticItemOpeningPage";
import DomesticNewItemPage from "./pages/domestic/DomesticNewItemPage";
import DomesticOrderStatusPage from "./pages/domestic/DomesticOrderStatusPage";
import DomesticDeadlineRequestsPage from "./pages/domestic/DomesticDeadlineRequestsPage";
import DomesticInvoicesPage from "./pages/domestic/DomesticInvoicesPage";
import PackingTypesPage from "./pages/sales/PackingTypesPage";

// Export Sales pages
import ExportDashboard from "./pages/export/ExportDashboard";
import ExportCustomersPage from "./pages/export/ExportCustomersPage";
import ExportOrdersPage from "./pages/export/ExportOrdersPage";
import ExportDispatchPage from "./pages/export/ExportDispatchPage";
import ExportAwaitingDispatchPage from "./pages/export/ExportAwaitingDispatchPage";

// Master Data pages
import DepartmentsPage from "./pages/master/DepartmentsPage";
import GradesPage from "./pages/master/GradesPage";
import ProductsPage from "./pages/master/ProductsPage";
import UnitsPage from "./pages/master/UnitsPage";
import ProjectCategoriesPage from "./pages/master/ProjectCategoriesPage";
import ReasonsPage from "./pages/master/ReasonsPage";
import ItemsPage from "./pages/master/ItemsPage";

// Purchase pages
import PurchaseDashboard from "./pages/purchase/PurchaseDashboard";
import SuppliersPage from "./pages/purchase/SuppliersPage";
import PurchaseOrdersPage from "./pages/purchase/PurchaseOrdersPage";
import GoodsReceiptPage from "./pages/purchase/GoodsReceiptPage";
import PurchaseInspectionsPage from "./pages/purchase/PurchaseInspectionsPage";
import QCParametersPage from "./pages/purchase/QCParametersPage";
import PurchaseInvoicesPage from "./pages/purchase/PurchaseInvoicesPage";

// Inventory pages
import InventoryDashboard from "./pages/inventory/InventoryDashboard";
import InventoryStockPage from "./pages/inventory/InventoryStockPage";
import StockMovementsPage from "./pages/inventory/StockMovementsPage";
import InventoryLedgerPage from "./pages/inventory/InventoryLedgerPage";
import WIPInventoryPage from "./pages/inventory/WIPInventoryPage";
import InventoryLocationsPage from "./pages/inventory/InventoryLocationsPage";

// Floor Inventory pages
import FloorInventoryDashboard from "./pages/floor-inventory/FloorInventoryDashboard";
import FloorInventoryItemsPage from "./pages/floor-inventory/FloorInventoryItemsPage";
import FloorInventoryStockPage from "./pages/floor-inventory/FloorInventoryStockPage";
import FloorInventoryMovementsPage from "./pages/floor-inventory/FloorInventoryMovementsPage";
import FloorInventoryProductionPage from "./pages/floor-inventory/FloorInventoryProductionPage";
import FloorInventoryLedgerPage from "./pages/floor-inventory/FloorInventoryLedgerPage";
import FloorInventoryLocationsPage from "./pages/floor-inventory/FloorInventoryLocationsPage";

// Production Planning pages
import ProductionPlanningDashboard from "./pages/planning/ProductionPlanningDashboard";
import DailyClosingReportPage from "./pages/planning/DailyClosingReportPage";
import CapacityMasterPage from "./pages/planning/CapacityMasterPage";
import DispatchPlanPage from "./pages/planning/DispatchPlanPage";
import WeeklyPlanningPage from "./pages/planning/WeeklyPlanningPage";
import PlanningItemMasterPage from "./pages/planning/PlanningItemMasterPage";
import DailyStockClosingPage from "./pages/planning/DailyStockClosingPage";
import DailyClosingDashboard from "./pages/planning/DailyClosingDashboard";
import MonthlyProductionPage from "./pages/planning/MonthlyProductionPage";
import SkilledLabourPlanningPage from "./pages/planning/SkilledLabourPlanningPage";
import ProductionRequirementPage from "./pages/planning/ProductionRequirementPage";

// Labour Productivity pages
import LabourProductivityDashboard from "./pages/labour/LabourProductivityDashboard";
import LabourProductivityEntryPage from "./pages/labour/LabourProductivityEntryPage";
import LabourEmployeesPage from "./pages/labour/LabourEmployeesPage";
import LabourCategoriesPage from "./pages/labour/LabourCategoriesPage";
import LabourDepartmentMasterPage from "./pages/labour/LabourDepartmentMasterPage";
import LabourAttendancePage from "./pages/labour/LabourAttendancePage";
import LabourSalaryPage from "./pages/labour/LabourSalaryPage";
import ProcessProductivityDashboard from "./pages/labour/ProcessProductivityDashboard";
import CategoryProductivityDashboard from "./pages/labour/CategoryProductivityDashboard";
import LabourPublicHolidaysPage from "./pages/labour/LabourPublicHolidaysPage";
import LabourProcessTargetsPage from "./pages/labour/LabourProcessTargetsPage";
import IndividualPerformanceDashboard from "./pages/labour/IndividualPerformanceDashboard";
import LabourMPHManagementPage from "./pages/labour/LabourMPHManagementPage";
import LabourMPHAnalysisPage from "./pages/labour/LabourMPHAnalysisPage";
import LabourMPHCalculationReportPage from "./pages/labour/LabourMPHCalculationReportPage";
import MPHLossReasonsPage from "./pages/labour/MPHLossReasonsPage";
import MPHLossReasonAnalysisPage from "./pages/labour/MPHLossReasonAnalysisPage";
import MPHLossReasonsMasterPage from "./pages/master/MPHLossReasonsMasterPage";
import LabourTodaysTargetPage from "./pages/labour/LabourTodaysTargetPage";
import LabourDeploymentAnalysisPage from "./pages/labour/LabourDeploymentAnalysisPage";
import LabourProductivityEditRequestsPage from "./pages/labour/LabourProductivityEditRequestsPage";
import LabourGatePassListPage from "./pages/labour/LabourGatePassListPage";
import LabourGatePassFormPage from "./pages/labour/LabourGatePassFormPage";
import LabourGatePassDetailPage from "./pages/labour/LabourGatePassDetailPage";
import LabourGatePassApprovalsPage from "./pages/labour/LabourGatePassApprovalsPage";
import LabourAttendanceDeleteRequestsPage from "./pages/labour/LabourAttendanceDeleteRequestsPage";
import LabourOvertimePage from "./pages/labour/LabourOvertimePage";
import LabourOvertimeApprovalsPage from "./pages/labour/LabourOvertimeApprovalsPage";
import LabourCompanyAbsentPage from "./pages/labour/LabourCompanyAbsentPage";

// Fixed Assets pages
import FixedAssetsDashboard from "./pages/fixed-assets/FixedAssetsDashboard";
import FixedAssetsListPage from "./pages/fixed-assets/FixedAssetsListPage";
import AssetValuationsPage from "./pages/fixed-assets/AssetValuationsPage";
import AssetDisposalPage from "./pages/fixed-assets/AssetDisposalPage";
import FixedAssetCategoriesPage from "./pages/fixed-assets/FixedAssetCategoriesPage";
import AssetReconciliationPage from "./pages/fixed-assets/AssetReconciliationPage";

// Expense Management pages
import ExpenseDashboard from "./pages/expenses/ExpenseDashboard";
import PettyCashPage from "./pages/expenses/PettyCashPage";
import PettyCashReviewPage from "./pages/expenses/PettyCashReviewPage";
import FreightMatchingPage from "./pages/expenses/FreightMatchingPage";
import TripFuelVouchersPage from "./pages/expenses/TripFuelVouchersPage";
import HrTripFuelAnalysisPage from "./pages/hr/TripFuelAnalysisPage";
import AccountingTripFuelAnalysisPage from "./pages/accounting/TripFuelAnalysisPage";
import ExpenseAccountLinksPage from "./pages/accounting/ExpenseAccountLinksPage";
import ExpenseReconciliationPage from "./pages/accounting/ExpenseReconciliationPage";
import GeneralExpensesPage from "./pages/expenses/GeneralExpensesPage";
import UtilityBillsPage from "./pages/expenses/UtilityBillsPage";
import ExpenseBudgetsPage from "./pages/expenses/ExpenseBudgetsPage";
import ExpenseMasterPage from "./pages/expenses/ExpenseMasterPage";
import OperatingExpensesAnalysisPage from "./pages/expenses/OperatingExpensesAnalysisPage";

// Material Consumption pages
import ConsumptionDashboard from "./pages/consumption/ConsumptionDashboard";
import ConsumptionProductionDashboard from "./pages/consumption/ConsumptionProductionDashboard";
import ConsumptionEfficiencyDashboard from "./pages/consumption/ConsumptionEfficiencyDashboard";
import RawMaterialsPage from "./pages/consumption/RawMaterialsPage";
import ConsumptionProductsPage from "./pages/consumption/ConsumptionProductsPage";
import ConsumptionBOMPage from "./pages/consumption/ConsumptionBOMPage";
import StockClosingPage from "./pages/consumption/StockClosingPage";
import StockClosingViewPage from "./pages/consumption/StockClosingViewPage";
import StockLedgerPage from "./pages/consumption/StockLedgerPage";
import ConsumptionStockClosingDashboard from "./pages/consumption/ConsumptionStockClosingDashboard";
import ProductionEntryPage from "./pages/consumption/ProductionEntryPage";
import ConsumptionAnalysisPage from "./pages/consumption/ConsumptionAnalysisPage";
import MonthlyReceiptViewPage from "./pages/consumption/MonthlyReceiptViewPage";
import ConsumptionCategoriesPage from "./pages/consumption/ConsumptionCategoriesPage";
import ConsumptionSubcategoriesPage from "./pages/consumption/ConsumptionSubcategoriesPage";
import ConsumptionUsageReportPage from "./pages/consumption/ConsumptionUsageReportPage";
import KeyRawMaterialsPage from "./pages/consumption/KeyRawMaterialsPage";
import ValueTierUsageReportPage from "./pages/consumption/ValueTierUsageReportPage";
import ReorderRequirementPage from "./pages/consumption/ReorderRequirementPage";
import MaterialShortagesPage from "./pages/purchase/MaterialShortagesPage";
import MaterialSetupCheckPage from "./pages/master/MaterialSetupCheckPage";

// 5S Module pages
import FiveSDashboard from "./pages/five-s/FiveSDashboard";
import FiveSAuditsPage from "./pages/five-s/FiveSAuditsPage";
import FiveSActionItemsPage from "./pages/five-s/FiveSActionItemsPage";
import FiveSCheckpointsPage from "./pages/five-s/FiveSCheckpointsPage";
import FiveSDepartmentsPage from "./pages/five-s/FiveSDepartmentsPage";

// Finance Reports pages

// Six Sigma pages
import SixSigmaDashboard from "./pages/six-sigma/SixSigmaDashboard";
import SixSigmaProjectsPage from "./pages/six-sigma/SixSigmaProjectsPage";
import SixSigmaToolsPage from "./pages/six-sigma/SixSigmaToolsPage";
import SixSigmaMetricsPage from "./pages/six-sigma/SixSigmaMetricsPage";

// Online Sales pages
import OnlineSalesDashboard from "./pages/online-sales/OnlineSalesDashboard";
import OnlinePlatformMasterPage from "./pages/online-sales/OnlinePlatformMasterPage";
import OnlineOrdersPage from "./pages/online-sales/OnlineOrdersPage";

import OnlineReturnsPage from "./pages/online-sales/OnlineReturnsPage";

import OnlineItemMasterPage from "./pages/online-sales/OnlineItemMasterPage";

// Project Management pages
import ProjectsDashboard from "./pages/projects/ProjectsDashboard";
import ProjectsListPage from "./pages/projects/ProjectsListPage";
import ProjectKanbanPage from "./pages/projects/ProjectKanbanPage";
import ProjectDetailPage from "./pages/projects/ProjectDetailPage";
import ProjectAnalysisPage from "./pages/projects/ProjectAnalysisPage";
import DailyWorkReportPage from "./pages/projects/DailyWorkReportPage";
import DailyReportsOverviewPage from "./pages/projects/DailyReportsOverviewPage";

// R&D pages
import RDDashboard from "./pages/rd/RDDashboard";
import RDProjectsPage from "./pages/rd/RDProjectsPage";
import RDProjectDetailPage from "./pages/rd/RDProjectDetailPage";
import RDExperimentsPage from "./pages/rd/RDExperimentsPage";

// Hourly Production pages
import HourlyProductionDashboard from "./pages/hourly-production/HourlyProductionDashboard";
import HourlyProductionEntryPage from "./pages/hourly-production/HourlyProductionEntryPage";
import HourlyProductionReportsPage from "./pages/hourly-production/HourlyProductionReportsPage";
import HourlyProductionFloorDisplay from "./pages/hourly-production/HourlyProductionFloorDisplay";
import HourlyProductionProcessMasterPage from "./pages/hourly-production/HourlyProductionProcessMasterPage";

// Machine Monitor pages
import MachineMonitorDisplay from "./pages/machine-monitor/MachineMonitorDisplay";
import MachineMonitorMachinesPage from "./pages/machine-monitor/MachineMonitorMachinesPage";
import MachineStatusEntryPage from "./pages/machine-monitor/MachineStatusEntryPage";
import MachineQRScanPage from "./pages/machine-monitor/MachineQRScanPage";

// Accounting (Standalone) pages
import AccountingDashboard from "./pages/accounting/AccountingDashboard";
import BusinessHealthDashboard from "./pages/accounting/BusinessHealthDashboard";
import AccountingCoAPage from "./pages/accounting/AccountingCoAPage";
import AccountingPartiesPage from "./pages/accounting/AccountingPartiesPage";
import AccountingVouchersPage from "./pages/accounting/AccountingVouchersPage";
import NewVoucherPage from "./pages/accounting/NewVoucherPage";
import DayBookPage from "./pages/accounting/DayBookPage";
import CashBookPage from "./pages/accounting/CashBookPage";
import BankBookPage from "./pages/accounting/BankBookPage";
import GeneralLedgerPage from "./pages/accounting/GeneralLedgerPage";
import PartyLedgerPage from "./pages/accounting/PartyLedgerPage";
import ReceivablesPayablesReportPage from "./pages/accounting/ReceivablesPayablesReportPage";
import CashFlowForecastPage from "./pages/accounting/CashFlowForecastPage";
import AccountingTrialBalancePage from "./pages/accounting/TrialBalancePage";
import AccountingProfitLossPage from "./pages/accounting/ProfitLossPage";
import AccountingBalanceSheetPage from "./pages/accounting/BalanceSheetPage";
import AccountingBalanceSheetStandardPage from "./pages/accounting/BalanceSheetStandardPage";
import AccountingBalanceSheetAnalysisPage from "./pages/accounting/BalanceSheetAnalysisPage";
import AccountingEquityChangesPage from "./pages/accounting/EquityChangesPage";
import DefaultAccountsPage from "./pages/accounting/DefaultAccountsPage";
import SalesReconciliationPage from "./pages/accounting/SalesReconciliationPage";
import AccountingSalesReportPage from "./pages/accounting/SalesReportPage";
import AccountingSalesAnalysisPage from "./pages/accounting/SalesAnalysisPage";
import PurchaseAnalysisPage from "./pages/purchase/PurchaseAnalysisPage";
import AccountingExpensesAnalysisPage from "./pages/accounting/ExpensesAnalysisPage";
import ProductionCostRecognitionPage from "./pages/accounting/ProductionCostRecognitionPage";
import ProductionReconciliationPage from "./pages/accounting/ProductionReconciliationPage";
import ProductionCostingPage from "./pages/accounting/ProductionCostingPage";
import PurchaseReconciliationPage from "./pages/accounting/PurchaseReconciliationPage";
import ProductionOutputRecognitionPage from "./pages/accounting/ProductionOutputRecognitionPage";
import CustomerReceiptsPage from "./pages/accounting/CustomerReceiptsPage";
import SupplierPaymentsPage from "./pages/accounting/SupplierPaymentsPage";
import SalesReturnPage from "./pages/accounting/SalesReturnPage";
import PurchaseReturnPage from "./pages/accounting/PurchaseReturnPage";
import SalesReturnsPage from "./pages/sales/SalesReturnsPage";
import SalesTargetsPage from "./pages/sales/SalesTargetsPage";
import CustomerPricingPage from "./pages/sales/CustomerPricingPage";
import PurchaseReturnsPage from "./pages/purchase/PurchaseReturnsPage";
import AccountingBudgetsPage from "./pages/accounting/AccountingBudgetsPage";
import BudgetVsActualPage from "./pages/accounting/BudgetVsActualPage";
import PeriodClosePage from "./pages/accounting/PeriodClosePage";
import PeriodicCOGSPage from "./pages/accounting/PeriodicCOGSPage";
import FinishedGoodsInventoryPage from "./pages/accounting/FinishedGoodsInventoryPage";
import RawMaterialInventoryPage from "./pages/accounting/RawMaterialInventoryPage";
import AccountingAuditLogPage from "./pages/accounting/AuditLogPage";
import AccountingSettingsPage from "./pages/accounting/AccountingSettingsPage";

// CRM pages
import CRMDashboard from "./pages/crm/CRMDashboard";
import CRMLeadsPage from "./pages/crm/CRMLeadsPage";
import CRMContactsPage from "./pages/crm/CRMContactsPage";
import CRMDealsPipelinePage from "./pages/crm/CRMDealsPipelinePage";
import CRMActivitiesPage from "./pages/crm/CRMActivitiesPage";
import CRMContentPage from "./pages/crm/CRMContentPage";
// CRM v1 additions
import CRMProductBrandPage from "./pages/crm/CRMProductBrandPage";
import CRMDailyClosingPage from "./pages/crm/CRMDailyClosingPage";
import CRMMarketingKPIsPage from "./pages/crm/CRMMarketingKPIsPage";
import CRMReactivationPage from "./pages/crm/CRMReactivationPage";
import AeroCourtsKanbanPage from "./pages/crm/aero/AeroCourtsKanbanPage";
import AeroCourtsInsightsPage from "./pages/crm/aero/AeroCourtsInsightsPage";
import CRMSampleItemsMasterPage from "./pages/crm/CRMSampleItemsMasterPage";
import CRMSampleInventoryPage from "./pages/crm/CRMSampleInventoryPage";
import CRMSampleRequestsPage from "./pages/crm/CRMSampleRequestsPage";
import PadelDailyReportPage from "./pages/crm/PadelDailyReportPage";
// Marketing pages
import MarketingDashboard from "./pages/marketing/MarketingDashboard";
import MarketingCampaignsPage from "./pages/marketing/MarketingCampaignsPage";
import MarketingDeliverablesKanbanPage from "./pages/marketing/MarketingDeliverablesKanbanPage";
import MarketingGanttPage from "./pages/marketing/MarketingGanttPage";
import MarketingCalendarPage from "./pages/marketing/MarketingCalendarPage";
import MarketingEventsPage from "./pages/marketing/MarketingEventsPage";
import MarketingMeetingsPage from "./pages/marketing/MarketingMeetingsPage";
import MarketingMastersPage from "./pages/marketing/MarketingMastersPage";
// Hourly Production v1 additions
import HourlyProductionAnalysisPage from "./pages/hourly-production/HourlyProductionAnalysisPage";
import HourlyProductionLiveOverviewPage from "./pages/hourly-production/HourlyProductionLiveOverviewPage";
import HourlyProductionLossEntryPage from "./pages/hourly-production/HourlyProductionLossEntryPage";
import HourlyProductionLossLogsPage from "./pages/hourly-production/HourlyProductionLossLogsPage";
import HPMaterialMasterPage from "./pages/hourly-production/HPMaterialMasterPage";
import HPMaterialIssuancePage from "./pages/hourly-production/HPMaterialIssuancePage";
import HPMaterialConsumptionPage from "./pages/hourly-production/HPMaterialConsumptionPage";
import HPMaterialAnalysisPage from "./pages/hourly-production/HPMaterialAnalysisPage";
// Machine Monitor v1 additions
import MachineMonitorBreakdownLogsPage from "./pages/machine-monitor/MachineMonitorBreakdownLogsPage";
import MachineMonitorPerformanceLogsPage from "./pages/machine-monitor/MachineMonitorPerformanceLogsPage";
import GatePassListPage from "./pages/gate-pass/GatePassListPage";
import GatePassFormPage from "./pages/gate-pass/GatePassFormPage";
import GatePassDetailPage from "./pages/gate-pass/GatePassDetailPage";
import GatePassApprovalsPage from "./pages/gate-pass/GatePassApprovalsPage";
import GateCheckPage from "./pages/gate-pass/GateCheckPage";
import GatePassDashboardPage from "./pages/gate-pass/GatePassDashboardPage";
import GatePassReturnsPage from "./pages/gate-pass/GatePassReturnsPage";
import ScrapYardPage from "./pages/gate-pass/ScrapYardPage";
import PaperBooksPage from "./pages/gate-pass/PaperBooksPage";
import FreightVouchersPage from "./pages/gate-pass/FreightVouchersPage";
import TransportersPage from "./pages/gate-pass/TransportersPage";
import GateInwardFormPage from "./pages/gate-pass/GateInwardFormPage";
import GateInwardDetailPage from "./pages/gate-pass/GateInwardDetailPage";
import GateInwardRegisterPage from "./pages/purchase/GateInwardRegisterPage";
import PurchaseRequestsPage from "./pages/purchase/PurchaseRequestsPage";
import MyPurchaseRequestsPage from "./pages/purchase-requests/MyPurchaseRequestsPage";
import PurchaseRequestFormPage from "./pages/purchase-requests/PurchaseRequestFormPage";
import PurchaseRequestDetailPage from "./pages/purchase-requests/PurchaseRequestDetailPage";
import StorePassListPage from "./pages/store-pass/StorePassListPage";
import StorePassFormPage from "./pages/store-pass/StorePassFormPage";
import StorePassDetailPage from "./pages/store-pass/StorePassDetailPage";
import DispatchTrackingPage from "./pages/store-pass/DispatchTrackingPage";
import StorePassDashboardPage from "./pages/store-pass/StorePassDashboardPage";
import StoreGateReconciliationPage from "./pages/store-pass/StoreGateReconciliationPage";
// Admin & Facilities (docs/ADMIN_FACILITIES.md)
import FacilitiesDashboardPage from "./pages/facilities/FacilitiesDashboardPage";
import FacilitiesSettingsPage from "./pages/facilities/FacilitiesSettingsPage";
import CamerasPage from "./pages/facilities/cameras/CamerasPage";
import CameraChecksPage from "./pages/facilities/cameras/CameraChecksPage";
import CameraCheckPage from "./pages/facilities/cameras/CameraCheckPage";
import CleaningInspectionsPage from "./pages/facilities/cleaning/CleaningInspectionsPage";
import CleaningInspectionPage from "./pages/facilities/cleaning/CleaningInspectionPage";
import CleaningActionItemsPage from "./pages/facilities/cleaning/CleaningActionItemsPage";
import CleaningSetupPage from "./pages/facilities/cleaning/CleaningSetupPage";
import AssetCustodyPage from "./pages/facilities/assets/AssetCustodyPage";
import EmployeeClearancePage from "./pages/facilities/assets/EmployeeClearancePage";
import MyAssetsPage from "./pages/facilities/assets/MyAssetsPage";
import AdminStorePage from "./pages/facilities/supplies/AdminStorePage";
import SupplyRequestPage from "./pages/facilities/supplies/SupplyRequestPage";
import SupplyRequestFormPage from "./pages/facilities/supplies/SupplyRequestFormPage";
import MySupplyRequestsPage from "./pages/facilities/supplies/MySupplyRequestsPage";
import SimsPage from "./pages/facilities/sims/SimsPage";
import SimBillsPage from "./pages/facilities/sims/SimBillsPage";
import EquipmentPage from "./pages/facilities/equipment/EquipmentPage";
import EquipmentTicketsPage from "./pages/facilities/equipment/EquipmentTicketsPage";
import EquipmentTicketPage from "./pages/facilities/equipment/EquipmentTicketPage";
import EquipmentTicketFormPage from "./pages/facilities/equipment/EquipmentTicketFormPage";
import FormsLibraryPage from "./pages/facilities/forms/FormsLibraryPage";
import DispatchPlannerDashboardPage from "./pages/dispatch-planner/DispatchPlannerDashboardPage";
import DispatchPlannerBoardPage from "./pages/dispatch-planner/DispatchPlannerBoardPage";
import DispatchPlannerPendingPage from "./pages/dispatch-planner/DispatchPlannerPendingPage";
import DispatchPlannerVersionsPage from "./pages/dispatch-planner/DispatchPlannerVersionsPage";
import DispatchPlannerVersionDetailPage from "./pages/dispatch-planner/DispatchPlannerVersionDetailPage";
import DispatchPlannerVehiclesPage from "./pages/dispatch-planner/DispatchPlannerVehiclesPage";
import DispatchPlannerSettingsPage from "./pages/dispatch-planner/DispatchPlannerSettingsPage";
// Labour v1 additions
import MissingProductivityEntriesPage from "./pages/labour/MissingProductivityEntriesPage";
// Master v1 additions
import HourlyLossReasonsPage from "./pages/master/HourlyLossReasonsPage";
// Online Sales v1 additions
import OnlineSalesAnalysisPage from "./pages/online-sales/OnlineSalesAnalysisPage";
import OnlinePnLPage from "./pages/online-sales/OnlinePnLPage";
import OnlineExpensesPage from "./pages/online-sales/OnlineExpensesPage";
import OnlineReturnsAnalyticsPage from "./pages/online-sales/OnlineReturnsAnalyticsPage";
import OnlineLiveStatusPage from "./pages/online-sales/OnlineLiveStatusPage";
import OnlineReturnReconciliationPage from "./pages/online-sales/OnlineReturnReconciliationPage";
import OnlineMoneyPage from "./pages/online-sales/OnlineMoneyPage";
import OnlineMarketingPage from "./pages/online-sales/OnlineMarketingPage";
import OnlinePaymentReceiptsPage from "./pages/online-sales/OnlinePaymentReceiptsPage";
import OnlineAgencyPage from "./pages/online-sales/OnlineAgencyPage";
import OnlineAgencySettlementPage from "./pages/online-sales/OnlineAgencySettlementPage";
import OnlineCustomersPage from "./pages/online-sales/OnlineCustomersPage";
import OnlineInventoryPage from "./pages/online-sales/OnlineInventoryPage";
// Planning v1 additions
import JobOrdersPage from "./pages/planning/JobOrdersPage";
import JobOrderDepartmentsPage from "./pages/planning/JobOrderDepartmentsPage";
import PrivateLabelJobOrdersPage from "./pages/planning/PrivateLabelJobOrdersPage";
import CompanyJobOrdersPage from "./pages/planning/CompanyJobOrdersPage";
import PrivateLabelFloorPage from "./pages/planning/PrivateLabelFloorPage";
import StoreManagementPage from "./pages/planning/StoreManagementPage";
import HeldStockInventoryPage from "./pages/planning/HeldStockInventoryPage";
// Sales fuel/geo + timesheets (v1 top-ups)
import SalesFuelVehiclesPage from "./pages/sales/SalesFuelVehiclesPage";
import SalesFuelTripsPage from "./pages/sales/SalesFuelTripsPage";
import SalesFuelPricesPage from "./pages/sales/SalesFuelPricesPage";
import SalesFuelPayoutsPage from "./pages/sales/SalesFuelPayoutsPage";
import SalesmanPlannerPage from "./pages/sales/SalesmanPlannerPage";
import AreasMasterPage from "./pages/sales/AreasMasterPage";
import CitiesMasterPage from "./pages/sales/CitiesMasterPage";
import CustomerCategoriesMasterPage from "./pages/sales/CustomerCategoriesMasterPage";
import TimeSheetPage from "./pages/hr/TimeSheetPage";
import LabourTimeSheetPage from "./pages/labour/LabourTimeSheetPage";
// Rejections & Wastage pages
import RejectionsWastagesDashboard from "./pages/rejections/RejectionsWastagesDashboard";
import RejectionsWastageEntryPage from "./pages/rejections/RejectionsWastageEntryPage";
import ReworkTrackingPage from "./pages/rejections/ReworkTrackingPage";
import RejectionWastageReasonsPage from "./pages/rejections/RejectionWastageReasonsPage";
import RWUnitsMasterPage from "./pages/rejections/RWUnitsMasterPage";
import RWDispositionsMasterPage from "./pages/rejections/RWDispositionsMasterPage";
import RWMaterialsMasterPage from "./pages/rejections/RWMaterialsMasterPage";
import RejectionsAnalyticsPage from "./pages/rejections/RejectionsAnalyticsPage";
import RwDailyReportPage from "./pages/rejections/RwDailyReportPage";
import QualityScoreDashboard from "./pages/quality-score/QualityScoreDashboard";
import BallQualityEntryPage from "./pages/quality-score/BallQualityEntryPage";
import ProcessQualityEntryPage from "./pages/quality-score/ProcessQualityEntryPage";
import ScoreHistoryPage from "./pages/quality-score/ScoreHistoryPage";
import QSParametersMasterPage from "./pages/quality-score/QSParametersMasterPage";
import QSProcessMasterPage from "./pages/quality-score/QSProcessMasterPage";
import QSSelectionMasterPage from "./pages/quality-score/QSSelectionMasterPage";
// WIP Management pages
import WIPMonitorDashboard from "./pages/wip/WIPMonitorDashboard";
import WIPStockEntryPage from "./pages/wip/WIPStockEntryPage";
import WIPStagesPage from "./pages/wip/WIPStagesPage";
import WIPThresholdsPage from "./pages/wip/WIPThresholdsPage";
import WIPFlowAnalysisPage from "./pages/wip/WIPFlowAnalysisPage";
// Distributor Order Management module
import DistributorDashboard from "./pages/distributor/DistributorDashboard";
import DistributorsMasterPage from "./pages/distributor/DistributorsMasterPage";
import DistributorCustomersPage from "./pages/distributor/DistributorCustomersPage";
import DistributorUsersPage from "./pages/distributor/DistributorUsersPage";
import DistributorProductsPage from "./pages/distributor/DistributorProductsPage";
import DistributorOrdersPage from "./pages/distributor/DistributorOrdersPage";
import DistributorOrderAnalysisPage from "./pages/distributor/DistributorOrderAnalysisPage";
import DistributorApprovalsPage from "./pages/distributor/DistributorApprovalsPage";
import DistributorDispatchPage from "./pages/distributor/DistributorDispatchPage";

// Data is considered fresh for a short while so navigating between pages or
// switching browser tabs does not refire every query (and re-render every
// list). Mutations still invalidate their own keys, so writes show up at once.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

// Wraps the routed content so a render error shows a recoverable message
// instead of a blank white screen, and clears itself when the route changes.
const RoutedContent = ({ children }: { children: ReactNode }) => {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <AuthProvider>
        <Toaster />
        <Sonner />
        <PWAUpdatePrompt />
        <BrowserRouter>
          <RoutedContent>
          <Routes>
            <Route path="/login" element={<Login />} />
            {/* Role-based redirect on root */}
            <Route path="/" element={<RoleBasedRedirect />} />
            {/* Main dashboard for super_admin only */}
            <Route 
              path="/dashboard" 
              element={
                <ProtectedRoute requiredRole="super_admin">
                  <Dashboard />
                </ProtectedRoute>
              } 
            />
            {/* Daily report submission status — super_admin and allow-listed login IDs (checked in the page) */}
            <Route path="/report-status" element={<ProtectedRoute><ReportStatusPage /></ProtectedRoute>} />
            {/* Own profile & account settings — available to every authenticated user */}
            <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
            <Route path="/account-settings" element={<ProtectedRoute><AccountSettingsPage /></ProtectedRoute>} />
            {/* Notifications inbox — available to every authenticated user */}
            <Route
              path="/notifications"
              element={
                <ProtectedRoute>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/notifications/settings"
              element={
                <ProtectedRoute>
                  <NotificationPreferencesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/notifications/admin"
              element={
                <ProtectedRoute requiredRoles={["super_admin"]}>
                  <NotificationAdminPage />
                </ProtectedRoute>
              }
            />

            {/* Help Desk — every authenticated user can raise tickets; super admin and Help Desk Managers manage them */}
            <Route
              path="/helpdesk"
              element={
                <ProtectedRoute>
                  <HelpDeskPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/helpdesk/manage"
              element={
                <ProtectedRoute requiredRoles={["super_admin", "helpdesk_manager"]}>
                  <HelpDeskAdminPage />
                </ProtectedRoute>
              }
            />

            {/* Settings Routes */}
            <Route 
              path="/settings/users" 
              element={
                <ProtectedRoute requiredRole="super_admin">
                  <UsersPage />
                </ProtectedRoute>
              } 
            />
            <Route 
              path="/settings/roles" 
              element={
                <ProtectedRoute>
                  <RolesPage />
                </ProtectedRoute>
              } 
            />
            <Route
              path="/settings/audit-log"
              element={
                <ProtectedRoute requiredRole="super_admin">
                  <AuditLogPage />
                </ProtectedRoute>
              }
            />

            <Route 
              path="/settings/alerts" 
              element={
                <ProtectedRoute>
                  <SystemAlertsPage />
                </ProtectedRoute>
              } 
            />

            {/* Production Routes */}
            <Route path="/production/dashboard" element={<ProtectedRoute><ProductionDashboard /></ProtectedRoute>} />
            <Route path="/production/orders" element={<ProtectedRoute><ProductionOrdersPage /></ProtectedRoute>} />
            <Route path="/production/order-dashboard" element={<ProtectedRoute><ProductionOrderDashboard /></ProtectedRoute>} />
            <Route path="/production/daily-entry" element={<ProtectedRoute><DailyEntryPage /></ProtectedRoute>} />
            <Route path="/production/wip" element={<ProtectedRoute><WIPTrackingPage /></ProtectedRoute>} />
            <Route path="/production/reports" element={<ProtectedRoute><ProductionReportsPage /></ProtectedRoute>} />
            <Route path="/production/target-dashboard" element={<ProtectedRoute><ProductionTargetDashboard /></ProtectedRoute>} />
            <Route path="/production/entry-list" element={<ProtectedRoute><ProductionEntryListPage /></ProtectedRoute>} />
            <Route path="/production/mph-master" element={<ProtectedRoute><MPHMasterPage /></ProtectedRoute>} />
            <Route path="/production/coordinator" element={<ProtectedRoute><ProductionCoordinatorPage /></ProtectedRoute>} />
            <Route path="/production/wip-sequence" element={<ProtectedRoute><WIPSequencePage /></ProtectedRoute>} />
            <Route path="/production/wip-ledger" element={<ProtectedRoute><WIPLedgerPage /></ProtectedRoute>} />
            <Route path="/production/wip-reconciliation" element={<ProtectedRoute><WIPReconciliationPage /></ProtectedRoute>} />
            <Route path="/production/grade-ledger" element={<ProtectedRoute><GradeLedgerPage /></ProtectedRoute>} />
            <Route path="/production/grade-ledger/setup" element={<ProtectedRoute requiredRole="super_admin"><GradeLedgerSetupPage /></ProtectedRoute>} />
            <Route path="/production/regrades" element={<ProtectedRoute><RegradePage /></ProtectedRoute>} />
            <Route path="/production/*" element={<ProtectedRoute><ComingSoon title="Production Module" /></ProtectedRoute>} />

            {/* QA Floor Display - Public route for production floor devices */}
            <Route path="/qa/floor-display" element={<FloorInspectionDisplayPage />} />
            {/* QA Routes */}
            <Route path="/qa/dashboard" element={<ProtectedRoute><QADashboard /></ProtectedRoute>} />
            <Route path="/qa/processes" element={<ProtectedRoute><ProcessMasterPage /></ProtectedRoute>} />
            <Route path="/qa/inspections" element={<ProtectedRoute><InspectionsPage /></ProtectedRoute>} />
            <Route path="/qa/operator-inspection" element={<ProtectedRoute><OperatorInspectionPage /></ProtectedRoute>} />
            <Route path="/qa/process-inspections" element={<ProtectedRoute><ProcessInspectionsDashboard /></ProtectedRoute>} />
            <Route path="/qa/daily-plan" element={<ProtectedRoute><DailyQualityPlanPage /></ProtectedRoute>} />
            <Route path="/qa/quality-report" element={<ProtectedRoute><QualityReportPage /></ProtectedRoute>} />
            <Route path="/qa/inspection-targets" element={<ProtectedRoute><QAInspectionTargetDashboard /></ProtectedRoute>} />
            <Route path="/qa/ncr-capa" element={<ProtectedRoute><NCRCAPAPage /></ProtectedRoute>} />
            <Route path="/qa/capa-dashboard" element={<ProtectedRoute><CAPADashboardPage /></ProtectedRoute>} />
            <Route path="/qa/release" element={<ProtectedRoute><QAReleasePage /></ProtectedRoute>} />
            <Route path="/qa/process-instructions" element={<ProtectedRoute><ProcessInstructionsPage /></ProtectedRoute>} />
            <Route path="/qa/instruction-acknowledgement" element={<ProtectedRoute><InstructionAcknowledgementPage /></ProtectedRoute>} />
            <Route path="/qa/process-standards" element={<ProtectedRoute requiredRole="super_admin"><ProcessStandardsPage /></ProtectedRoute>} />
            <Route path="/qa/quality-coordinator" element={<ProtectedRoute><QualityCoordinatorPage /></ProtectedRoute>} />
            <Route path="/qa/*" element={<ProtectedRoute><ComingSoon title="Quality Assurance Module" /></ProtectedRoute>} />

            {/* HR Routes */}
            <Route path="/hr/dashboard" element={<ProtectedRoute><HRDashboard /></ProtectedRoute>} />
            <Route path="/hr/employees" element={<ProtectedRoute><EmployeesPage /></ProtectedRoute>} />
            <Route path="/hr/attendance" element={<ProtectedRoute><AttendancePage /></ProtectedRoute>} />
            <Route path="/hr/biometric-attendance" element={<ProtectedRoute><BiometricAttendancePage /></ProtectedRoute>} />
            <Route path="/hr/attendance-sheet" element={<ProtectedRoute><AttendanceSheetPage /></ProtectedRoute>} />
            <Route path="/hr/leaves" element={<ProtectedRoute><LeaveRequestsPage /></ProtectedRoute>} />
            <Route path="/hr/recruitment" element={<ProtectedRoute><RecruitmentPage /></ProtectedRoute>} />
            <Route path="/hr/loans" element={<ProtectedRoute><LoansPage /></ProtectedRoute>} />
            <Route path="/hr/loan-tracking" element={<ProtectedRoute><LoanTrackingPage /></ProtectedRoute>} />
            <Route path="/hr/salary-report" element={<ProtectedRoute><SalaryReportPage /></ProtectedRoute>} />
            <Route path="/hr/public-holidays" element={<ProtectedRoute requiredRole="super_admin"><PublicHolidaysPage /></ProtectedRoute>} />
            <Route path="/hr/punctuality-analytics" element={<ProtectedRoute><HRPunctualityAnalyticsPage /></ProtectedRoute>} />
            <Route path="/hr/time-sheet" element={<ProtectedRoute><TimeSheetPage /></ProtectedRoute>} />
            <Route path="/hr/gate-pass" element={<ProtectedRoute><StaffGatePassListPage /></ProtectedRoute>} />
            <Route path="/hr/trip-fuel-analysis" element={<ProtectedRoute requiredRoles={["super_admin", "hr_manager", "hr_officer"]}><HrTripFuelAnalysisPage /></ProtectedRoute>} />
            <Route path="/hr/gate-pass/new" element={<ProtectedRoute><StaffGatePassFormPage /></ProtectedRoute>} />
            <Route path="/hr/gate-pass/approvals" element={<ProtectedRoute><StaffGatePassApprovalsPage /></ProtectedRoute>} />
            <Route path="/hr/gate-pass/:id" element={<ProtectedRoute><StaffGatePassDetailPage /></ProtectedRoute>} />
            {/* Self-service: any logged-in staff member raises and follows their own company work passes */}
            <Route path="/my-gate-pass" element={<ProtectedRoute><MyGatePassListPage /></ProtectedRoute>} />
            <Route path="/my-gate-pass/new" element={<ProtectedRoute><MyGatePassFormPage /></ProtectedRoute>} />
            <Route path="/my-gate-pass/:id" element={<ProtectedRoute><MyGatePassDetailPage /></ProtectedRoute>} />
            <Route path="/my-travel-vouchers" element={<ProtectedRoute><MyTravelVouchersPage /></ProtectedRoute>} />
            <Route path="/my-purchase-requests" element={<ProtectedRoute><MyPurchaseRequestsPage /></ProtectedRoute>} />
            <Route path="/my-purchase-requests/new" element={<ProtectedRoute><PurchaseRequestFormPage /></ProtectedRoute>} />
            <Route path="/my-purchase-requests/:id" element={<ProtectedRoute><PurchaseRequestDetailPage /></ProtectedRoute>} />
            <Route path="/my-purchase-requests/:id/edit" element={<ProtectedRoute><PurchaseRequestFormPage /></ProtectedRoute>} />
            <Route path="/hr/*" element={<ProtectedRoute><ComingSoon title="HR Module" /></ProtectedRoute>} />

            {/* Performance Routes */}
            <Route path="/performance/dashboard" element={<ProtectedRoute><PerformanceDashboard /></ProtectedRoute>} />
            <Route path="/performance/kpi" element={<ProtectedRoute><KPILibraryPage /></ProtectedRoute>} />
            <Route path="/performance/assignments" element={<ProtectedRoute><GoalAssignmentsPage /></ProtectedRoute>} />
            <Route path="/performance/reviews" element={<ProtectedRoute><ReviewsPage /></ProtectedRoute>} />
            <Route path="/performance/score-cards" element={<ProtectedRoute><EmployeeScoreCardsPage /></ProtectedRoute>} />
            <Route path="/performance/monthly-kpis" element={<ProtectedRoute><MonthlyKPIMasterPage /></ProtectedRoute>} />
            <Route path="/performance/monthly-goals" element={<ProtectedRoute><MonthlyGoalAssignmentPage /></ProtectedRoute>} />
            <Route path="/performance/monthly-scores" element={<ProtectedRoute><MonthlyScoreEntryPage /></ProtectedRoute>} />
            <Route path="/performance/auto-kpis" element={<ProtectedRoute><AutoKPIsPage /></ProtectedRoute>} />
            <Route path="/performance/daily-scores" element={<ProtectedRoute><DailyScoresPage /></ProtectedRoute>} />
            <Route path="/performance/daily-tracking" element={<ProtectedRoute><DailyKPITrackingPage /></ProtectedRoute>} />
            <Route path="/performance/daily-progress" element={<ProtectedRoute><DailyProgressAnalysisPage /></ProtectedRoute>} />
            <Route path="/performance/reports" element={<ProtectedRoute><PerformanceReportsPage /></ProtectedRoute>} />
            <Route path="/performance/monthly-dashboard" element={<ProtectedRoute><MonthlyPerformanceDashboard /></ProtectedRoute>} />
            <Route path="/performance/*" element={<ProtectedRoute><ComingSoon title="Performance Module" /></ProtectedRoute>} />

            {/* Maintenance Routes */}
            <Route path="/maintenance/assets" element={<ProtectedRoute><MachinesPage /></ProtectedRoute>} />
            <Route path="/maintenance/dashboard" element={<ProtectedRoute><MaintenanceDashboard /></ProtectedRoute>} />
            <Route path="/maintenance/tickets" element={<ProtectedRoute><WorkOrdersPage /></ProtectedRoute>} />
            <Route path="/maintenance/breakdowns" element={<ProtectedRoute><BreakdownLogsPage /></ProtectedRoute>} />
            <Route path="/maintenance/pm-dashboard" element={<ProtectedRoute><PMDashboard /></ProtectedRoute>} />
            <Route path="/maintenance/pm-schedule" element={<ProtectedRoute><PMSchedulePage /></ProtectedRoute>} />
            <Route path="/maintenance/spare-parts" element={<ProtectedRoute><SparePartsPage /></ProtectedRoute>} />
            <Route path="/maintenance/spare-part-issues" element={<ProtectedRoute><SparePartIssuesPage /></ProtectedRoute>} />
            <Route path="/maintenance/spare-dashboard" element={<ProtectedRoute><SparePartsDashboard /></ProtectedRoute>} />
            <Route path="/maintenance/spare-valuation" element={<ProtectedRoute><SparePartsInventoryValuationPage /></ProtectedRoute>} />
            <Route path="/maintenance/stock-input" element={<ProtectedRoute><SparePartsStockInputPage /></ProtectedRoute>} />
            <Route path="/maintenance/spare-consumption" element={<ProtectedRoute><MachineSpareConsumptionPage /></ProtectedRoute>} />
            <Route path="/maintenance/spare-usage-analysis" element={<ProtectedRoute><SparePartsUsageAnalysisPage /></ProtectedRoute>} />
            <Route path="/maintenance/dev-tasks" element={<ProtectedRoute><DevTasksPage /></ProtectedRoute>} />
            <Route path="/maintenance/*" element={<ProtectedRoute><ComingSoon title="Maintenance Module" /></ProtectedRoute>} />

            {/* Sales Routes */}
            <Route path="/sales/dashboard" element={<ProtectedRoute><SalesDashboard /></ProtectedRoute>} />
            <Route path="/sales/customers" element={<ProtectedRoute><CustomersPage /></ProtectedRoute>} />
            <Route path="/sales/customer-logos" element={<ProtectedRoute><CustomerLogosPage /></ProtectedRoute>} />
            <Route path="/sales/order-products" element={<ProtectedRoute><OrderProductListPage /></ProtectedRoute>} />
            <Route path="/sales/order-grades" element={<ProtectedRoute><OrderGradeListPage /></ProtectedRoute>} />
            <Route path="/sales/quotations" element={<ProtectedRoute><QuotationsPage /></ProtectedRoute>} />
            <Route path="/sales/orders" element={<ProtectedRoute><SalesOrdersPage /></ProtectedRoute>} />
            <Route path="/sales/dispatch" element={<ProtectedRoute><DispatchPage /></ProtectedRoute>} />
            <Route path="/sales/awaiting-dispatch" element={<ProtectedRoute><AwaitingDispatchPage /></ProtectedRoute>} />
            <Route path="/accounting/cogs" element={<ProtectedRoute><COGSPage /></ProtectedRoute>} />
            <Route path="/sales/returns" element={<ProtectedRoute><SalesReturnsPage /></ProtectedRoute>} />
            <Route path="/sales/targets" element={<ProtectedRoute><SalesTargetsPage /></ProtectedRoute>} />
            <Route path="/sales/customer-pricing" element={<ProtectedRoute><CustomerPricingPage /></ProtectedRoute>} />
            <Route path="/sales/visit-dashboard" element={<ProtectedRoute><CustomerVisitDashboard /></ProtectedRoute>} />
            <Route path="/sales/salesman-activity" element={<ProtectedRoute><SalesmanActivityReportPage /></ProtectedRoute>} />
            <Route path="/sales/planner" element={<ProtectedRoute><SalesmanPlannerPage /></ProtectedRoute>} />
            {/* Sales geo masters + fuel (v1 top-ups) */}
            <Route path="/sales/cities" element={<ProtectedRoute><CitiesMasterPage /></ProtectedRoute>} />
            <Route path="/sales/areas" element={<ProtectedRoute><AreasMasterPage /></ProtectedRoute>} />
            <Route path="/sales/categories" element={<ProtectedRoute><CustomerCategoriesMasterPage /></ProtectedRoute>} />
            <Route path="/sales/fuel/trips" element={<ProtectedRoute><SalesFuelTripsPage /></ProtectedRoute>} />
            <Route path="/sales/fuel/payouts" element={<ProtectedRoute><SalesFuelPayoutsPage /></ProtectedRoute>} />
            <Route path="/sales/fuel/vehicles" element={<ProtectedRoute><SalesFuelVehiclesPage /></ProtectedRoute>} />
            <Route path="/sales/fuel/prices" element={<ProtectedRoute requiredRoles={["super_admin"]}><SalesFuelPricesPage /></ProtectedRoute>} />
            <Route path="/sales/*" element={<ProtectedRoute><ComingSoon title="Sales Module" /></ProtectedRoute>} />

            {/* Domestic Sales Routes */}
            <Route path="/domestic/dashboard" element={<ProtectedRoute><DomesticDashboard /></ProtectedRoute>} />
            <Route path="/domestic/customers" element={<ProtectedRoute><DomesticCustomersPage /></ProtectedRoute>} />
            <Route path="/domestic/orders" element={<ProtectedRoute><DomesticOrdersPage /></ProtectedRoute>} />
            <Route path="/domestic/order-status" element={<ProtectedRoute><DomesticOrderStatusPage /></ProtectedRoute>} />
            <Route path="/domestic/new-item" element={<ProtectedRoute><DomesticNewItemPage /></ProtectedRoute>} />
            <Route path="/domestic/item-opening" element={<ProtectedRoute><DomesticItemOpeningPage /></ProtectedRoute>} />
            <Route path="/domestic/pending-dispatch" element={<ProtectedRoute><DomesticPendingDispatchPage /></ProtectedRoute>} />
            <Route path="/domestic/awaiting-dispatch" element={<ProtectedRoute><DomesticAwaitingDispatchPage /></ProtectedRoute>} />
            <Route path="/domestic/dispatch" element={<ProtectedRoute><DomesticDispatchPage /></ProtectedRoute>} />
            <Route path="/domestic/dispatch-dashboard" element={<ProtectedRoute><DomesticDispatchDashboard /></ProtectedRoute>} />
            <Route path="/domestic/dispatch-acknowledgement" element={<ProtectedRoute><DomesticDispatchAcknowledgementPage /></ProtectedRoute>} />
            <Route path="/domestic/deadline-requests" element={<ProtectedRoute requiredRole="super_admin"><DomesticDeadlineRequestsPage /></ProtectedRoute>} />
            <Route path="/domestic/invoices" element={<ProtectedRoute><DomesticInvoicesPage /></ProtectedRoute>} />
            <Route path="/domestic/packing-types" element={<ProtectedRoute><PackingTypesPage /></ProtectedRoute>} />
            <Route path="/domestic/*" element={<ProtectedRoute><ComingSoon title="Sales" /></ProtectedRoute>} />

            {/* Export Sales Routes */}
            <Route path="/export/dashboard" element={<ProtectedRoute><ExportDashboard /></ProtectedRoute>} />
            <Route path="/export/customers" element={<ProtectedRoute><ExportCustomersPage /></ProtectedRoute>} />
            <Route path="/export/orders" element={<ProtectedRoute><ExportOrdersPage /></ProtectedRoute>} />
            <Route path="/export/awaiting-dispatch" element={<ProtectedRoute><ExportAwaitingDispatchPage /></ProtectedRoute>} />
            <Route path="/export/dispatch" element={<ProtectedRoute><ExportDispatchPage /></ProtectedRoute>} />
            <Route path="/export/*" element={<ProtectedRoute><ComingSoon title="Export Sales" /></ProtectedRoute>} />

            {/* Purchase Routes */}
            <Route path="/purchase/dashboard" element={<ProtectedRoute><PurchaseDashboard /></ProtectedRoute>} />
            <Route path="/purchase/analysis" element={<ProtectedRoute><PurchaseAnalysisPage /></ProtectedRoute>} />
            <Route path="/purchase/suppliers" element={<ProtectedRoute><SuppliersPage /></ProtectedRoute>} />
            <Route path="/purchase/requests" element={<ProtectedRoute><PurchaseRequestsPage /></ProtectedRoute>} />
            <Route path="/purchase/requests/:id" element={<ProtectedRoute><PurchaseRequestDetailPage /></ProtectedRoute>} />
            <Route path="/purchase/orders" element={<ProtectedRoute><PurchaseOrdersPage /></ProtectedRoute>} />
            <Route path="/purchase/qc" element={<ProtectedRoute><PurchaseInspectionsPage /></ProtectedRoute>} />
            <Route path="/purchase/qc-parameters" element={<ProtectedRoute><QCParametersPage /></ProtectedRoute>} />
            <Route path="/purchase/grn" element={<ProtectedRoute><GoodsReceiptPage /></ProtectedRoute>} />
            <Route path="/purchase/material-shortages" element={<ProtectedRoute><MaterialShortagesPage /></ProtectedRoute>} />
            <Route path="/purchase/gate-inward" element={<ProtectedRoute><GateInwardRegisterPage /></ProtectedRoute>} />
            <Route path="/purchase/gate-inward/:id" element={<ProtectedRoute><GateInwardDetailPage /></ProtectedRoute>} />
            <Route path="/purchase/invoices" element={<ProtectedRoute><PurchaseInvoicesPage /></ProtectedRoute>} />
            <Route path="/purchase/returns" element={<ProtectedRoute><PurchaseReturnsPage /></ProtectedRoute>} />
            <Route path="/purchase/*" element={<ProtectedRoute><ComingSoon title="Purchase Module" /></ProtectedRoute>} />

            {/* Inventory Routes */}
            <Route path="/inventory/dashboard" element={<ProtectedRoute><InventoryDashboard /></ProtectedRoute>} />
            <Route path="/inventory/stock" element={<ProtectedRoute><InventoryStockPage /></ProtectedRoute>} />
            <Route path="/inventory/movements" element={<ProtectedRoute><StockMovementsPage /></ProtectedRoute>} />
            <Route path="/inventory/ledger" element={<ProtectedRoute><InventoryLedgerPage /></ProtectedRoute>} />
            <Route path="/inventory/wip" element={<ProtectedRoute><WIPInventoryPage /></ProtectedRoute>} />
            <Route path="/inventory/locations" element={<ProtectedRoute><InventoryLocationsPage /></ProtectedRoute>} />
            <Route path="/inventory/*" element={<ProtectedRoute><ComingSoon title="Store & Inventory" /></ProtectedRoute>} />

            {/* Floor Inventory Routes */}
            <Route path="/floor-inventory/dashboard" element={<ProtectedRoute><FloorInventoryDashboard /></ProtectedRoute>} />
            <Route path="/floor-inventory/items" element={<ProtectedRoute><FloorInventoryItemsPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/stock" element={<ProtectedRoute><FloorInventoryStockPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/movements" element={<ProtectedRoute><FloorInventoryMovementsPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/production" element={<ProtectedRoute><FloorInventoryProductionPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/ledger" element={<ProtectedRoute><FloorInventoryLedgerPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/locations" element={<ProtectedRoute><FloorInventoryLocationsPage /></ProtectedRoute>} />
            <Route path="/floor-inventory/*" element={<ProtectedRoute><ComingSoon title="Floor Inventory" /></ProtectedRoute>} />

            {/* Master Data Routes */}
            <Route path="/master/departments" element={<ProtectedRoute><DepartmentsPage /></ProtectedRoute>} />
            <Route path="/master/grades" element={<ProtectedRoute><GradesPage /></ProtectedRoute>} />
            <Route path="/master/products" element={<ProtectedRoute><ProductsPage /></ProtectedRoute>} />
            <Route path="/master/setup-check" element={<ProtectedRoute><MaterialSetupCheckPage /></ProtectedRoute>} />
            <Route path="/master/units" element={<ProtectedRoute><UnitsPage /></ProtectedRoute>} />
            <Route path="/master/project-categories" element={<ProtectedRoute><ProjectCategoriesPage /></ProtectedRoute>} />
            <Route path="/master/reasons" element={<ProtectedRoute><ReasonsPage /></ProtectedRoute>} />
            <Route path="/master/items" element={<ProtectedRoute><ItemsPage /></ProtectedRoute>} />
            <Route path="/master/hourly-loss-reasons" element={<ProtectedRoute><HourlyLossReasonsPage /></ProtectedRoute>} />
            <Route path="/master/mph-loss-reasons" element={<ProtectedRoute requiredRoles={["super_admin"]}><MPHLossReasonsMasterPage /></ProtectedRoute>} />
            <Route path="/master/*" element={<ProtectedRoute><ComingSoon title="Master Data" /></ProtectedRoute>} />

            {/* Labour Productivity Routes */}
            <Route path="/labour/dashboard" element={<ProtectedRoute><LabourProductivityDashboard /></ProtectedRoute>} />
            <Route path="/labour/process-dashboard" element={<ProtectedRoute><ProcessProductivityDashboard /></ProtectedRoute>} />
            <Route path="/labour/category-dashboard" element={<ProtectedRoute><CategoryProductivityDashboard /></ProtectedRoute>} />
            <Route path="/labour/entry" element={<ProtectedRoute><LabourProductivityEntryPage /></ProtectedRoute>} />
            <Route path="/labour/process-targets" element={<ProtectedRoute><LabourProcessTargetsPage /></ProtectedRoute>} />
            <Route path="/labour/todays-target" element={<ProtectedRoute><LabourTodaysTargetPage /></ProtectedRoute>} />
            <Route path="/labour/deployment-analysis" element={<ProtectedRoute requiredModule="labour" requiredPermission="approve"><LabourDeploymentAnalysisPage /></ProtectedRoute>} />
            <Route path="/labour/employees" element={<ProtectedRoute><LabourEmployeesPage /></ProtectedRoute>} />
            <Route path="/labour/categories" element={<ProtectedRoute><LabourCategoriesPage /></ProtectedRoute>} />
            <Route path="/labour/departments" element={<ProtectedRoute><LabourDepartmentMasterPage /></ProtectedRoute>} />
            <Route path="/labour/attendance" element={<ProtectedRoute><LabourAttendancePage /></ProtectedRoute>} />
            <Route path="/labour/salary" element={<ProtectedRoute><LabourSalaryPage /></ProtectedRoute>} />
            <Route path="/labour/public-holidays" element={<ProtectedRoute><LabourPublicHolidaysPage /></ProtectedRoute>} />
            <Route path="/labour/individual-performance" element={<ProtectedRoute><IndividualPerformanceDashboard /></ProtectedRoute>} />
            <Route path="/labour/mph-management" element={<ProtectedRoute><LabourMPHManagementPage /></ProtectedRoute>} />
            <Route path="/labour/mph-analysis" element={<ProtectedRoute><LabourMPHAnalysisPage /></ProtectedRoute>} />
            <Route path="/labour/mph-calculation-report" element={<ProtectedRoute><LabourMPHCalculationReportPage /></ProtectedRoute>} />
            <Route path="/labour/mph-loss-reasons" element={<ProtectedRoute><MPHLossReasonsPage /></ProtectedRoute>} />
            <Route path="/labour/mph-loss-analysis" element={<ProtectedRoute><MPHLossReasonAnalysisPage /></ProtectedRoute>} />
            <Route path="/labour/edit-requests" element={<ProtectedRoute requiredRoles={["super_admin", "labour_productivity_approver"]}><LabourProductivityEditRequestsPage /></ProtectedRoute>} />
            <Route path="/labour/missing-entries" element={<ProtectedRoute><MissingProductivityEntriesPage /></ProtectedRoute>} />
            <Route path="/labour/time-sheet" element={<ProtectedRoute><LabourTimeSheetPage /></ProtectedRoute>} />
            <Route path="/labour/gate-pass" element={<ProtectedRoute><LabourGatePassListPage /></ProtectedRoute>} />
            <Route path="/labour/gate-pass/new" element={<ProtectedRoute><LabourGatePassFormPage /></ProtectedRoute>} />
            <Route path="/labour/gate-pass/approvals" element={<ProtectedRoute><LabourGatePassApprovalsPage /></ProtectedRoute>} />
            <Route path="/labour/gate-pass/:id" element={<ProtectedRoute><LabourGatePassDetailPage /></ProtectedRoute>} />
            <Route path="/labour/overtime" element={<ProtectedRoute requiredRoles={["super_admin", "hr_manager"]}><LabourOvertimePage /></ProtectedRoute>} />
            <Route path="/labour/overtime/approvals" element={<ProtectedRoute requiredRoles={["super_admin"]}><LabourOvertimeApprovalsPage /></ProtectedRoute>} />
            <Route path="/labour/company-absent" element={<ProtectedRoute requiredRoles={["super_admin", "admin", "manager", "supervisor", "operational_manager", "floor_incharge", "labour_productivity_approver", "labour_productivity_poster", "hr_manager"]}><LabourCompanyAbsentPage /></ProtectedRoute>} />
            <Route path="/labour/attendance-delete-requests" element={<ProtectedRoute requiredRoles={["super_admin", "admin", "manager", "supervisor", "operational_manager", "floor_incharge", "labour_productivity_approver", "labour_productivity_poster", "labour_attendance_delete_approver"]}><LabourAttendanceDeleteRequestsPage /></ProtectedRoute>} />
            <Route path="/labour/*" element={<ProtectedRoute><ComingSoon title="Labour Productivity" /></ProtectedRoute>} />

            {/* Fixed Assets Routes */}
            <Route path="/fixed-assets/dashboard" element={<ProtectedRoute><FixedAssetsDashboard /></ProtectedRoute>} />
            <Route path="/fixed-assets/list" element={<ProtectedRoute><FixedAssetsListPage /></ProtectedRoute>} />
            <Route path="/fixed-assets/categories" element={<ProtectedRoute><FixedAssetCategoriesPage /></ProtectedRoute>} />
            <Route path="/fixed-assets/valuations" element={<ProtectedRoute><AssetValuationsPage /></ProtectedRoute>} />
            <Route path="/fixed-assets/disposal" element={<ProtectedRoute><AssetDisposalPage /></ProtectedRoute>} />
            <Route path="/fixed-assets/reconciliation" element={<ProtectedRoute><AssetReconciliationPage /></ProtectedRoute>} />
            <Route path="/fixed-assets/*" element={<ProtectedRoute><ComingSoon title="Fixed Assets" /></ProtectedRoute>} />

            {/* Expense Management Routes */}
            <Route path="/expenses/dashboard" element={<ProtectedRoute><ExpenseDashboard /></ProtectedRoute>} />
            <Route path="/expenses/petty-cash" element={<ProtectedRoute><PettyCashPage /></ProtectedRoute>} />
            <Route path="/expenses/petty-cash-review" element={<ProtectedRoute><PettyCashReviewPage /></ProtectedRoute>} />
            <Route path="/expenses/freight-matching" element={<ProtectedRoute><FreightMatchingPage /></ProtectedRoute>} />
            <Route path="/expenses/trip-fuel" element={<ProtectedRoute><TripFuelVouchersPage /></ProtectedRoute>} />
            <Route path="/expenses/general" element={<ProtectedRoute><GeneralExpensesPage /></ProtectedRoute>} />
            <Route path="/expenses/utilities" element={<ProtectedRoute><UtilityBillsPage /></ProtectedRoute>} />
            <Route path="/expenses/budgets" element={<ProtectedRoute><ExpenseBudgetsPage /></ProtectedRoute>} />
            <Route path="/expenses/master" element={<ProtectedRoute><ExpenseMasterPage /></ProtectedRoute>} />
            <Route path="/expenses/operating-analysis" element={<ProtectedRoute><OperatingExpensesAnalysisPage /></ProtectedRoute>} />
            <Route path="/expenses/*" element={<ProtectedRoute><ComingSoon title="Expense Management" /></ProtectedRoute>} />

            {/* Production Planning Routes */}
            <Route path="/planning/dashboard" element={<ProtectedRoute><ProductionPlanningDashboard /></ProtectedRoute>} />
            <Route path="/planning/weekly" element={<ProtectedRoute><WeeklyPlanningPage /></ProtectedRoute>} />
            <Route path="/planning/requirements" element={<ProtectedRoute><ProductionRequirementPage /></ProtectedRoute>} />
            <Route path="/planning/capacity" element={<ProtectedRoute><CapacityMasterPage /></ProtectedRoute>} />
            <Route path="/planning/dispatch-plan" element={<ProtectedRoute><DispatchPlanPage /></ProtectedRoute>} />
            <Route path="/planning/items" element={<ProtectedRoute><PlanningItemMasterPage /></ProtectedRoute>} />
            <Route path="/planning/stock-closing" element={<ProtectedRoute><DailyStockClosingPage /></ProtectedRoute>} />
            <Route path="/planning/closing-dashboard" element={<ProtectedRoute><DailyClosingDashboard /></ProtectedRoute>} />
            <Route path="/planning/closing-report" element={<ProtectedRoute><DailyClosingReportPage /></ProtectedRoute>} />
            <Route path="/planning/monthly-production" element={<ProtectedRoute><MonthlyProductionPage /></ProtectedRoute>} />
            <Route path="/planning/skilled-labour" element={<ProtectedRoute><SkilledLabourPlanningPage /></ProtectedRoute>} />
            <Route path="/planning/job-orders" element={<ProtectedRoute><JobOrdersPage /></ProtectedRoute>} />
            <Route path="/planning/job-order-departments" element={<ProtectedRoute><JobOrderDepartmentsPage /></ProtectedRoute>} />
            <Route path="/planning/private-label-job-orders" element={<ProtectedRoute><PrivateLabelJobOrdersPage /></ProtectedRoute>} />
            <Route path="/planning/company-job-orders" element={<ProtectedRoute><CompanyJobOrdersPage /></ProtectedRoute>} />
            <Route path="/planning/store-management" element={<ProtectedRoute><StoreManagementPage /></ProtectedRoute>} />
            <Route path="/planning/held-stock" element={<ProtectedRoute><HeldStockInventoryPage /></ProtectedRoute>} />
            <Route path="/planning/*" element={<ProtectedRoute><ComingSoon title="Production Planning" /></ProtectedRoute>} />
 
            {/* Material Consumption Routes */}
            <Route path="/consumption/dashboard" element={<ProtectedRoute><ConsumptionDashboard /></ProtectedRoute>} />
            <Route path="/consumption/production-dashboard" element={<ProtectedRoute><ConsumptionProductionDashboard /></ProtectedRoute>} />
            <Route path="/consumption/efficiency-dashboard" element={<ProtectedRoute><ConsumptionEfficiencyDashboard /></ProtectedRoute>} />
            <Route path="/consumption/raw-materials" element={<ProtectedRoute><RawMaterialsPage /></ProtectedRoute>} />
            <Route path="/consumption/products" element={<ProtectedRoute><ConsumptionProductsPage /></ProtectedRoute>} />
            <Route path="/consumption/bom" element={<ProtectedRoute><ConsumptionBOMPage /></ProtectedRoute>} />
            <Route path="/consumption/stock-closing" element={<ProtectedRoute><StockClosingPage /></ProtectedRoute>} />
            <Route path="/consumption/stock-closing-view" element={<ProtectedRoute><StockClosingViewPage /></ProtectedRoute>} />
            <Route path="/consumption/stock-ledger" element={<ProtectedRoute><StockLedgerPage /></ProtectedRoute>} />
            <Route path="/consumption/stock-closing-dashboard" element={<ProtectedRoute><ConsumptionStockClosingDashboard /></ProtectedRoute>} />
            <Route path="/consumption/monthly-receipts" element={<ProtectedRoute><MonthlyReceiptViewPage /></ProtectedRoute>} />
            <Route path="/consumption/production-entry" element={<ProtectedRoute><ProductionEntryPage /></ProtectedRoute>} />
            <Route path="/consumption/analysis" element={<ProtectedRoute><ConsumptionAnalysisPage /></ProtectedRoute>} />
            <Route path="/consumption/categories" element={<ProtectedRoute><ConsumptionCategoriesPage /></ProtectedRoute>} />
            <Route path="/consumption/subcategories" element={<ProtectedRoute><ConsumptionSubcategoriesPage /></ProtectedRoute>} />
            <Route path="/consumption/usage-report" element={<ProtectedRoute><ConsumptionUsageReportPage /></ProtectedRoute>} />
            <Route path="/consumption/key-raw-materials" element={<ProtectedRoute><KeyRawMaterialsPage /></ProtectedRoute>} />
            <Route path="/consumption/value-tier-report" element={<ProtectedRoute><ValueTierUsageReportPage /></ProtectedRoute>} />
            <Route path="/consumption/reorder-requirement" element={<ProtectedRoute><ReorderRequirementPage /></ProtectedRoute>} />
            <Route path="/consumption/*" element={<ProtectedRoute><ComingSoon title="Material Consumption" /></ProtectedRoute>} />


            {/* 5S Module Routes */}
            <Route path="/five-s/dashboard" element={<ProtectedRoute><FiveSDashboard /></ProtectedRoute>} />
            <Route path="/five-s/audits" element={<ProtectedRoute><FiveSAuditsPage /></ProtectedRoute>} />
            <Route path="/five-s/action-items" element={<ProtectedRoute><FiveSActionItemsPage /></ProtectedRoute>} />
            <Route path="/five-s/checkpoints" element={<ProtectedRoute><FiveSCheckpointsPage /></ProtectedRoute>} />
            <Route path="/five-s/departments" element={<ProtectedRoute><FiveSDepartmentsPage /></ProtectedRoute>} />
            <Route path="/five-s/*" element={<ProtectedRoute><ComingSoon title="5S Module" /></ProtectedRoute>} />

            {/* Finance Reports Routes */}
            {/* Legacy /finance/* routes removed — module discontinued. Use Accounting instead. */}

            {/* Six Sigma Routes */}
            <Route path="/six-sigma/dashboard" element={<ProtectedRoute><SixSigmaDashboard /></ProtectedRoute>} />
            <Route path="/six-sigma/projects" element={<ProtectedRoute><SixSigmaProjectsPage /></ProtectedRoute>} />
            <Route path="/six-sigma/tools" element={<ProtectedRoute><SixSigmaToolsPage /></ProtectedRoute>} />
            <Route path="/six-sigma/metrics" element={<ProtectedRoute><SixSigmaMetricsPage /></ProtectedRoute>} />
            <Route path="/six-sigma/*" element={<ProtectedRoute><ComingSoon title="Six Sigma" /></ProtectedRoute>} />

            {/* Online Sales Routes */}
            <Route path="/online-sales/dashboard" element={<ProtectedRoute><OnlineSalesDashboard /></ProtectedRoute>} />
            <Route path="/online-sales/platforms" element={<ProtectedRoute><OnlinePlatformMasterPage /></ProtectedRoute>} />
            <Route path="/online-sales/items" element={<ProtectedRoute><OnlineItemMasterPage /></ProtectedRoute>} />
            <Route path="/online-sales/orders" element={<ProtectedRoute><OnlineOrdersPage /></ProtectedRoute>} />
            
            <Route path="/online-sales/returns" element={<ProtectedRoute><OnlineReturnsPage /></ProtectedRoute>} />
            <Route path="/online-sales/returns-analytics" element={<ProtectedRoute><OnlineReturnsAnalyticsPage /></ProtectedRoute>} />
            <Route path="/online-sales/live-status" element={<ProtectedRoute><OnlineLiveStatusPage /></ProtectedRoute>} />
            <Route path="/online-sales/return-reconciliation" element={<ProtectedRoute><OnlineReturnReconciliationPage /></ProtectedRoute>} />
            <Route path="/online-sales/money" element={<ProtectedRoute><OnlineMoneyPage /></ProtectedRoute>} />
            <Route path="/online-sales/marketing" element={<ProtectedRoute><OnlineMarketingPage /></ProtectedRoute>} />
            <Route path="/online-sales/payment-receipts" element={<ProtectedRoute><OnlinePaymentReceiptsPage /></ProtectedRoute>} />
            <Route path="/online-sales/agency" element={<ProtectedRoute><OnlineAgencyPage /></ProtectedRoute>} />
            <Route path="/online-sales/agency-settlement" element={<ProtectedRoute><OnlineAgencySettlementPage /></ProtectedRoute>} />
            <Route path="/online-sales/customers" element={<ProtectedRoute><OnlineCustomersPage /></ProtectedRoute>} />
            <Route path="/online-sales/inventory" element={<ProtectedRoute><OnlineInventoryPage /></ProtectedRoute>} />

            <Route path="/online-sales/analysis" element={<ProtectedRoute><OnlineSalesAnalysisPage /></ProtectedRoute>} />
            <Route path="/online-sales/pnl" element={<ProtectedRoute><OnlinePnLPage /></ProtectedRoute>} />
            <Route path="/online-sales/expenses" element={<ProtectedRoute><OnlineExpensesPage /></ProtectedRoute>} />
            <Route path="/online-sales/*" element={<ProtectedRoute><ComingSoon title="Online Sales" /></ProtectedRoute>} />

            {/* Project Management Routes */}
            <Route path="/projects" element={<ProtectedRoute><ProjectsDashboard /></ProtectedRoute>} />
            <Route path="/projects/list" element={<ProtectedRoute><ProjectsListPage /></ProtectedRoute>} />
            <Route path="/projects/kanban" element={<ProtectedRoute><ProjectKanbanPage /></ProtectedRoute>} />
            <Route path="/projects/analysis" element={<ProtectedRoute><ProjectAnalysisPage /></ProtectedRoute>} />
            <Route path="/projects/daily-report" element={<ProtectedRoute><DailyWorkReportPage /></ProtectedRoute>} />
            <Route path="/projects/daily-reports" element={<ProtectedRoute><DailyReportsOverviewPage /></ProtectedRoute>} />
            <Route path="/projects/:id" element={<ProtectedRoute><ProjectDetailPage /></ProtectedRoute>} />
            <Route path="/projects/*" element={<ProtectedRoute><ComingSoon title="Project Management" /></ProtectedRoute>} />

            {/* R&D Routes */}
            <Route path="/rd/dashboard" element={<ProtectedRoute><RDDashboard /></ProtectedRoute>} />
            <Route path="/rd/projects" element={<ProtectedRoute><RDProjectsPage /></ProtectedRoute>} />
            <Route path="/rd/projects/:id" element={<ProtectedRoute><RDProjectDetailPage /></ProtectedRoute>} />
            <Route path="/rd/experiments" element={<ProtectedRoute requiredRole="super_admin"><RDExperimentsPage /></ProtectedRoute>} />
            <Route path="/rd/*" element={<ProtectedRoute><ComingSoon title="Product Dev & R&D" /></ProtectedRoute>} />

            {/* Private Label floor page - no ERP login, unlocked with the floor PIN */}
            <Route path="/floor/private-label" element={<PrivateLabelFloorPage />} />
            {/* Hourly Production Floor Display - Public route */}
            <Route path="/hourly-production/floor-display" element={<HourlyProductionFloorDisplay />} />
            {/* Hourly Production Routes */}
            <Route path="/hourly-production/dashboard" element={<ProtectedRoute><HourlyProductionDashboard /></ProtectedRoute>} />
            <Route path="/hourly-production/entry" element={<ProtectedRoute><HourlyProductionEntryPage /></ProtectedRoute>} />
            <Route path="/hourly-production/reports" element={<ProtectedRoute><HourlyProductionReportsPage /></ProtectedRoute>} />
            <Route path="/hourly-production/process-master" element={<ProtectedRoute requiredRole="super_admin"><HourlyProductionProcessMasterPage /></ProtectedRoute>} />
            <Route path="/hourly-production/analysis" element={<ProtectedRoute><HourlyProductionAnalysisPage /></ProtectedRoute>} />
            <Route path="/hourly-production/live-overview" element={<HourlyProductionLiveOverviewPage />} />
            <Route path="/hourly-production/loss-entry" element={<ProtectedRoute><HourlyProductionLossEntryPage /></ProtectedRoute>} />
            <Route path="/hourly-production/loss-logs" element={<ProtectedRoute><HourlyProductionLossLogsPage /></ProtectedRoute>} />
            <Route path="/hourly-production/materials" element={<ProtectedRoute requiredRole="super_admin"><HPMaterialMasterPage /></ProtectedRoute>} />
            <Route path="/hourly-production/material-issuance" element={<ProtectedRoute><HPMaterialIssuancePage /></ProtectedRoute>} />
            <Route path="/hourly-production/material-consumption" element={<ProtectedRoute><HPMaterialConsumptionPage /></ProtectedRoute>} />
            <Route path="/hourly-production/material-analysis" element={<ProtectedRoute><HPMaterialAnalysisPage /></ProtectedRoute>} />
            <Route path="/hourly-production/*" element={<ProtectedRoute><ComingSoon title="Hourly Production" /></ProtectedRoute>} />

            {/* Machine Monitor - Display and QR Scan are public */}
            <Route path="/machine-monitor/display" element={<MachineMonitorDisplay />} />
            <Route path="/machine-monitor/scan" element={<MachineQRScanPage />} />
            <Route path="/machine-monitor/entry" element={<ProtectedRoute><MachineStatusEntryPage /></ProtectedRoute>} />
            <Route path="/machine-monitor/machines" element={<ProtectedRoute><MachineMonitorMachinesPage /></ProtectedRoute>} />
            <Route path="/machine-monitor/breakdown-logs" element={<ProtectedRoute><MachineMonitorBreakdownLogsPage /></ProtectedRoute>} />
            <Route path="/machine-monitor/performance-logs" element={<ProtectedRoute><MachineMonitorPerformanceLogsPage /></ProtectedRoute>} />
            <Route path="/machine-monitor/*" element={<ProtectedRoute><ComingSoon title="Machine Monitor" /></ProtectedRoute>} />
            {/* Gate Pass (outward) */}
            <Route path="/gate-pass" element={<Navigate to="/gate-pass/dashboard" replace />} />
            <Route path="/gate-pass/dashboard" element={<ProtectedRoute><GatePassDashboardPage /></ProtectedRoute>} />
            <Route path="/gate-pass/returns" element={<ProtectedRoute><GatePassReturnsPage /></ProtectedRoute>} />
            <Route path="/gate-pass/scrap-yard" element={<ProtectedRoute><ScrapYardPage /></ProtectedRoute>} />
            <Route path="/gate-pass/books" element={<ProtectedRoute><PaperBooksPage /></ProtectedRoute>} />
            {/* Freight vouchers made at gate out. The same page is mounted for the cashier roles under
                Accounting and Expenses, which are the modules they can open. */}
            <Route path="/gate-pass/freight" element={<ProtectedRoute><FreightVouchersPage /></ProtectedRoute>} />
            <Route path="/gate-pass/transporters" element={<ProtectedRoute><TransportersPage /></ProtectedRoute>} />
            <Route path="/accounting/freight-vouchers" element={<ProtectedRoute><FreightVouchersPage /></ProtectedRoute>} />
            <Route path="/expenses/freight-vouchers" element={<ProtectedRoute><FreightVouchersPage /></ProtectedRoute>} />
            <Route path="/gate-pass/passes" element={<ProtectedRoute><GatePassListPage /></ProtectedRoute>} />
            <Route path="/gate-pass/passes/:id" element={<ProtectedRoute><GatePassDetailPage /></ProtectedRoute>} />
            <Route path="/gate-pass/new" element={<ProtectedRoute><GatePassFormPage /></ProtectedRoute>} />
            <Route path="/gate-pass/edit/:id" element={<ProtectedRoute><GatePassFormPage /></ProtectedRoute>} />
            <Route path="/gate-pass/approvals" element={<ProtectedRoute><GatePassApprovalsPage /></ProtectedRoute>} />
            <Route path="/gate-pass/check" element={<ProtectedRoute><GateCheckPage /></ProtectedRoute>} />
            {/* Gate Inward (vehicles bringing goods in) — guard side */}
            <Route path="/gate-pass/inward/new" element={<ProtectedRoute><GateInwardFormPage /></ProtectedRoute>} />
            <Route path="/gate-pass/inward/edit/:id" element={<ProtectedRoute><GateInwardFormPage /></ProtectedRoute>} />
            <Route path="/gate-pass/inward/:id" element={<ProtectedRoute><GateInwardDetailPage /></ProtectedRoute>} />
            <Route path="/store-pass" element={<Navigate to="/store-pass/dashboard" replace />} />
            <Route path="/store-pass/dashboard" element={<ProtectedRoute><StorePassDashboardPage /></ProtectedRoute>} />
            <Route path="/store-pass/reconciliation" element={<ProtectedRoute><StoreGateReconciliationPage /></ProtectedRoute>} />
            <Route path="/store-pass/passes" element={<ProtectedRoute><StorePassListPage /></ProtectedRoute>} />
            <Route path="/store-pass/passes/:id" element={<ProtectedRoute><StorePassDetailPage /></ProtectedRoute>} />
            <Route path="/store-pass/new" element={<ProtectedRoute><StorePassFormPage /></ProtectedRoute>} />
            <Route path="/store-pass/edit/:id" element={<ProtectedRoute><StorePassFormPage /></ProtectedRoute>} />
            <Route path="/store-pass/tracking" element={<ProtectedRoute><DispatchTrackingPage /></ProtectedRoute>} />

            {/* Admin & Facilities — docs/ADMIN_FACILITIES.md */}
            <Route path="/facilities" element={<Navigate to="/facilities/dashboard" replace />} />
            <Route path="/facilities/dashboard" element={<ProtectedRoute><FacilitiesDashboardPage /></ProtectedRoute>} />
            <Route path="/facilities/settings" element={<ProtectedRoute requiredRole="super_admin"><FacilitiesSettingsPage /></ProtectedRoute>} />
            <Route path="/facilities/cameras" element={<ProtectedRoute><CamerasPage /></ProtectedRoute>} />
            <Route path="/facilities/cameras/checks" element={<ProtectedRoute><CameraChecksPage /></ProtectedRoute>} />
            <Route path="/facilities/cameras/checks/:id" element={<ProtectedRoute><CameraCheckPage /></ProtectedRoute>} />
            <Route path="/facilities/cleaning" element={<ProtectedRoute><CleaningInspectionsPage /></ProtectedRoute>} />
            <Route path="/facilities/cleaning/new" element={<ProtectedRoute><CleaningInspectionPage /></ProtectedRoute>} />
            <Route path="/facilities/cleaning/actions" element={<ProtectedRoute><CleaningActionItemsPage /></ProtectedRoute>} />
            <Route path="/facilities/cleaning/setup" element={<ProtectedRoute><CleaningSetupPage /></ProtectedRoute>} />
            <Route path="/facilities/cleaning/:id" element={<ProtectedRoute><CleaningInspectionPage /></ProtectedRoute>} />
            <Route path="/facilities/assets" element={<ProtectedRoute><AssetCustodyPage /></ProtectedRoute>} />
            <Route path="/facilities/clearance" element={<ProtectedRoute><EmployeeClearancePage /></ProtectedRoute>} />
            <Route path="/facilities/clearance/:employeeId" element={<ProtectedRoute><EmployeeClearancePage /></ProtectedRoute>} />
            <Route path="/facilities/supplies" element={<ProtectedRoute><AdminStorePage /></ProtectedRoute>} />
            <Route path="/facilities/supplies/:id" element={<ProtectedRoute><SupplyRequestPage /></ProtectedRoute>} />
            <Route path="/facilities/sims" element={<ProtectedRoute><SimsPage /></ProtectedRoute>} />
            <Route path="/facilities/sims/bills" element={<ProtectedRoute><SimBillsPage /></ProtectedRoute>} />
            <Route path="/facilities/equipment" element={<ProtectedRoute><EquipmentPage /></ProtectedRoute>} />
            <Route path="/facilities/equipment/tickets" element={<ProtectedRoute><EquipmentTicketsPage /></ProtectedRoute>} />
            <Route path="/facilities/equipment/tickets/new" element={<ProtectedRoute><EquipmentTicketFormPage /></ProtectedRoute>} />
            <Route path="/facilities/equipment/tickets/:id" element={<ProtectedRoute><EquipmentTicketPage /></ProtectedRoute>} />
            <Route path="/facilities/forms" element={<ProtectedRoute><FormsLibraryPage /></ProtectedRoute>} />
            <Route path="/facilities/*" element={<ProtectedRoute><ComingSoon title="Admin & Facilities" /></ProtectedRoute>} />
            {/* Self service (every logged-in user; the database checks who may do what) */}
            <Route path="/my-supply-requests" element={<ProtectedRoute><MySupplyRequestsPage /></ProtectedRoute>} />
            <Route path="/my-supply-requests/new" element={<ProtectedRoute><SupplyRequestFormPage /></ProtectedRoute>} />
            <Route path="/my-supply-requests/:id/edit" element={<ProtectedRoute><SupplyRequestFormPage /></ProtectedRoute>} />
            <Route path="/my-supply-requests/:id" element={<ProtectedRoute><SupplyRequestPage /></ProtectedRoute>} />
            <Route path="/my-assets" element={<ProtectedRoute><MyAssetsPage /></ProtectedRoute>} />
            <Route path="/report-fault" element={<ProtectedRoute><EquipmentTicketFormPage /></ProtectedRoute>} />

            {/* Dispatch Planner — read-only suggestions; see docs/DISPATCH_PLANNER.md */}
            <Route path="/dispatch-planner" element={<Navigate to="/dispatch-planner/dashboard" replace />} />
            <Route path="/dispatch-planner/dashboard" element={<ProtectedRoute><DispatchPlannerDashboardPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/board" element={<ProtectedRoute><DispatchPlannerBoardPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/pending" element={<ProtectedRoute><DispatchPlannerPendingPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/versions" element={<ProtectedRoute><DispatchPlannerVersionsPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/versions/:id" element={<ProtectedRoute><DispatchPlannerVersionDetailPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/vehicles" element={<ProtectedRoute><DispatchPlannerVehiclesPage /></ProtectedRoute>} />
            <Route path="/dispatch-planner/settings" element={<ProtectedRoute requiredRole="super_admin"><DispatchPlannerSettingsPage /></ProtectedRoute>} />

            {/* Accounting (Standalone) Routes */}
            <Route path="/accounting/dashboard" element={<ProtectedRoute><AccountingDashboard /></ProtectedRoute>} />
            <Route path="/accounting/business-health" element={<ProtectedRoute requiredRoles={["accounting_manager", "super_admin"]}><BusinessHealthDashboard /></ProtectedRoute>} />
            <Route path="/accounting/chart-of-accounts" element={<ProtectedRoute><AccountingCoAPage /></ProtectedRoute>} />
            <Route path="/accounting/parties" element={<ProtectedRoute><AccountingPartiesPage /></ProtectedRoute>} />
            <Route path="/accounting/vouchers" element={<ProtectedRoute><AccountingVouchersPage /></ProtectedRoute>} />
            <Route path="/accounting/vouchers/new" element={<ProtectedRoute><NewVoucherPage /></ProtectedRoute>} />
            <Route path="/accounting/day-book" element={<ProtectedRoute><DayBookPage /></ProtectedRoute>} />
            <Route path="/accounting/cash-book" element={<ProtectedRoute><CashBookPage /></ProtectedRoute>} />
            <Route path="/accounting/bank-book" element={<ProtectedRoute><BankBookPage /></ProtectedRoute>} />
            <Route path="/accounting/general-ledger" element={<ProtectedRoute><GeneralLedgerPage /></ProtectedRoute>} />
            <Route path="/accounting/party-ledger" element={<ProtectedRoute><PartyLedgerPage /></ProtectedRoute>} />
            <Route path="/accounting/ar-ap-report" element={<ProtectedRoute><ReceivablesPayablesReportPage /></ProtectedRoute>} />
            <Route path="/accounting/cash-flow-forecast" element={<ProtectedRoute><CashFlowForecastPage /></ProtectedRoute>} />
            <Route path="/accounting/sales-report" element={<ProtectedRoute><AccountingSalesReportPage /></ProtectedRoute>} />
            <Route path="/accounting/sales-analysis" element={<ProtectedRoute><AccountingSalesAnalysisPage /></ProtectedRoute>} />
            <Route path="/accounting/purchase-analysis" element={<ProtectedRoute><PurchaseAnalysisPage /></ProtectedRoute>} />
            <Route path="/accounting/expenses-analysis" element={<ProtectedRoute><AccountingExpensesAnalysisPage /></ProtectedRoute>} />
            <Route path="/accounting/trip-fuel-analysis" element={<ProtectedRoute><AccountingTripFuelAnalysisPage /></ProtectedRoute>} />
            <Route path="/accounting/expense-links" element={<ProtectedRoute><ExpenseAccountLinksPage /></ProtectedRoute>} />
            <Route path="/accounting/expense-reconciliation" element={<ProtectedRoute><ExpenseReconciliationPage /></ProtectedRoute>} />
            <Route path="/accounting/trial-balance" element={<ProtectedRoute><AccountingTrialBalancePage /></ProtectedRoute>} />
            <Route path="/accounting/profit-loss" element={<ProtectedRoute><AccountingProfitLossPage /></ProtectedRoute>} />
            <Route path="/accounting/balance-sheet" element={<ProtectedRoute><AccountingBalanceSheetPage /></ProtectedRoute>} />
            <Route path="/accounting/balance-sheet/standard" element={<ProtectedRoute><AccountingBalanceSheetStandardPage /></ProtectedRoute>} />
            <Route path="/accounting/balance-sheet/analysis" element={<ProtectedRoute><AccountingBalanceSheetAnalysisPage /></ProtectedRoute>} />
            <Route path="/accounting/equity-changes" element={<ProtectedRoute><AccountingEquityChangesPage /></ProtectedRoute>} />
            <Route path="/accounting/default-accounts" element={<ProtectedRoute><DefaultAccountsPage /></ProtectedRoute>} />
            <Route path="/accounting/sales-reconciliation" element={<ProtectedRoute><SalesReconciliationPage /></ProtectedRoute>} />
            <Route path="/accounting/production-cost-recognition" element={<ProtectedRoute><ProductionCostRecognitionPage /></ProtectedRoute>} />
            <Route path="/accounting/production-reconciliation" element={<ProtectedRoute><ProductionReconciliationPage /></ProtectedRoute>} />
            <Route path="/accounting/production-costing" element={<ProtectedRoute><ProductionCostingPage /></ProtectedRoute>} />
            <Route path="/accounting/purchase-reconciliation" element={<ProtectedRoute><PurchaseReconciliationPage /></ProtectedRoute>} />
            <Route path="/accounting/production-output-recognition" element={<ProtectedRoute><ProductionOutputRecognitionPage /></ProtectedRoute>} />
            <Route path="/accounting/customer-receipts" element={<ProtectedRoute><CustomerReceiptsPage /></ProtectedRoute>} />
            <Route path="/accounting/supplier-payments" element={<ProtectedRoute><SupplierPaymentsPage /></ProtectedRoute>} />
            <Route path="/accounting/sales-return" element={<ProtectedRoute><SalesReturnPage /></ProtectedRoute>} />
            <Route path="/accounting/purchase-return" element={<ProtectedRoute><PurchaseReturnPage /></ProtectedRoute>} />
            <Route path="/accounting/budgets" element={<ProtectedRoute requiredRoles={["accounting_manager", "super_admin"]}><AccountingBudgetsPage /></ProtectedRoute>} />
            <Route path="/accounting/budget-vs-actual" element={<ProtectedRoute requiredRoles={["accounting_manager", "super_admin"]}><BudgetVsActualPage /></ProtectedRoute>} />
            <Route path="/accounting/period-close" element={<ProtectedRoute requiredRole="super_admin"><PeriodClosePage /></ProtectedRoute>} />
            <Route path="/accounting/periodic-cogs" element={<ProtectedRoute><PeriodicCOGSPage /></ProtectedRoute>} />
            <Route path="/accounting/fg-inventory" element={<ProtectedRoute requiredRoles={["accounting_manager", "super_admin"]}><FinishedGoodsInventoryPage /></ProtectedRoute>} />
            <Route path="/accounting/rm-inventory" element={<ProtectedRoute requiredRoles={["accounting_manager", "super_admin"]}><RawMaterialInventoryPage /></ProtectedRoute>} />
            <Route path="/accounting/audit-log" element={<ProtectedRoute><AccountingAuditLogPage /></ProtectedRoute>} />
            <Route path="/accounting/settings" element={<ProtectedRoute requiredRole="super_admin"><AccountingSettingsPage /></ProtectedRoute>} />
            <Route path="/accounting/*" element={<ProtectedRoute><ComingSoon title="Accounting (Standalone)" /></ProtectedRoute>} />

            {/* CRM Routes */}
            <Route path="/crm/dashboard" element={<ProtectedRoute><CRMDashboard /></ProtectedRoute>} />
            <Route path="/crm/leads" element={<ProtectedRoute><CRMLeadsPage /></ProtectedRoute>} />
            <Route path="/crm/contacts" element={<ProtectedRoute><CRMContactsPage /></ProtectedRoute>} />
            <Route path="/crm/deals" element={<ProtectedRoute><CRMDealsPipelinePage /></ProtectedRoute>} />
            <Route path="/crm/activities" element={<ProtectedRoute><CRMActivitiesPage /></ProtectedRoute>} />
            <Route path="/crm/content" element={<ProtectedRoute requiredModule="crm"><CRMContentPage /></ProtectedRoute>} />
            <Route path="/crm/product-brand" element={<ProtectedRoute requiredModule="crm"><CRMProductBrandPage /></ProtectedRoute>} />
            <Route path="/crm/daily-closing" element={<ProtectedRoute requiredModule="crm"><CRMDailyClosingPage /></ProtectedRoute>} />
            <Route path="/crm/marketing-kpis" element={<ProtectedRoute requiredModule="crm"><CRMMarketingKPIsPage /></ProtectedRoute>} />
            <Route path="/crm/reactivation" element={<ProtectedRoute requiredModule="crm"><CRMReactivationPage /></ProtectedRoute>} />
            <Route path="/crm/aero-courts" element={<ProtectedRoute requiredModule="crm"><AeroCourtsKanbanPage /></ProtectedRoute>} />
            <Route path="/crm/aero-courts/insights" element={<ProtectedRoute requiredModule="crm"><AeroCourtsInsightsPage /></ProtectedRoute>} />
            <Route path="/crm/sample-items" element={<ProtectedRoute requiredModule="crm"><CRMSampleItemsMasterPage /></ProtectedRoute>} />
            <Route path="/crm/sample-inventory" element={<ProtectedRoute requiredModule="crm"><CRMSampleInventoryPage /></ProtectedRoute>} />
            <Route path="/crm/sample-requests" element={<ProtectedRoute requiredModule="crm"><CRMSampleRequestsPage /></ProtectedRoute>} />
            <Route path="/crm/padel-daily-report" element={<ProtectedRoute requiredModule="crm"><PadelDailyReportPage /></ProtectedRoute>} />
            <Route path="/crm/*" element={<ProtectedRoute><ComingSoon title="CRM" /></ProtectedRoute>} />

            {/* Marketing module */}
            <Route path="/marketing" element={<ProtectedRoute requiredModule="marketing"><MarketingDashboard /></ProtectedRoute>} />
            <Route path="/marketing/campaigns" element={<ProtectedRoute requiredModule="marketing"><MarketingCampaignsPage /></ProtectedRoute>} />
            <Route path="/marketing/deliverables" element={<ProtectedRoute requiredModule="marketing"><MarketingDeliverablesKanbanPage /></ProtectedRoute>} />
            <Route path="/marketing/gantt" element={<ProtectedRoute requiredModule="marketing"><MarketingGanttPage /></ProtectedRoute>} />
            <Route path="/marketing/calendar" element={<ProtectedRoute requiredModule="marketing"><MarketingCalendarPage /></ProtectedRoute>} />
            <Route path="/marketing/events" element={<ProtectedRoute requiredModule="marketing"><MarketingEventsPage /></ProtectedRoute>} />
            <Route path="/marketing/meetings" element={<ProtectedRoute requiredModule="marketing"><MarketingMeetingsPage /></ProtectedRoute>} />
            <Route path="/marketing/masters" element={<ProtectedRoute requiredModule="marketing"><MarketingMastersPage /></ProtectedRoute>} />

            {/* Rejections & Wastage module */}
            <Route path="/rejections/dashboard" element={<ProtectedRoute><RejectionsWastagesDashboard /></ProtectedRoute>} />
            <Route path="/rejections/entry" element={<ProtectedRoute><RejectionsWastageEntryPage /></ProtectedRoute>} />
            <Route path="/rejections/rework" element={<ProtectedRoute><ReworkTrackingPage /></ProtectedRoute>} />
            <Route path="/rejections/reasons" element={<ProtectedRoute><RejectionWastageReasonsPage /></ProtectedRoute>} />
            <Route path="/rejections/units" element={<ProtectedRoute><RWUnitsMasterPage /></ProtectedRoute>} />
            <Route path="/rejections/dispositions" element={<ProtectedRoute><RWDispositionsMasterPage /></ProtectedRoute>} />
            <Route path="/rejections/materials" element={<ProtectedRoute><RWMaterialsMasterPage /></ProtectedRoute>} />
            <Route path="/rejections/analytics" element={<ProtectedRoute><RejectionsAnalyticsPage /></ProtectedRoute>} />
            <Route path="/rejections/daily-report" element={<ProtectedRoute><RwDailyReportPage /></ProtectedRoute>} />
            <Route path="/quality-score/dashboard" element={<ProtectedRoute><QualityScoreDashboard /></ProtectedRoute>} />
            <Route path="/quality-score/ball-entry" element={<ProtectedRoute><BallQualityEntryPage /></ProtectedRoute>} />
            <Route path="/quality-score/process-entry" element={<ProtectedRoute><ProcessQualityEntryPage /></ProtectedRoute>} />
            <Route path="/quality-score/history" element={<ProtectedRoute><ScoreHistoryPage /></ProtectedRoute>} />
            <Route path="/quality-score/parameters" element={<ProtectedRoute><QSParametersMasterPage /></ProtectedRoute>} />
            <Route path="/quality-score/processes" element={<ProtectedRoute><QSProcessMasterPage /></ProtectedRoute>} />
            <Route path="/quality-score/selections" element={<ProtectedRoute><QSSelectionMasterPage /></ProtectedRoute>} />

            {/* WIP Management module */}
            <Route path="/wip/dashboard" element={<ProtectedRoute><WIPMonitorDashboard /></ProtectedRoute>} />
            <Route path="/wip/entries" element={<ProtectedRoute><WIPStockEntryPage /></ProtectedRoute>} />
            <Route path="/wip/stages" element={<ProtectedRoute><WIPStagesPage /></ProtectedRoute>} />
            <Route path="/wip/thresholds" element={<ProtectedRoute><WIPThresholdsPage /></ProtectedRoute>} />
            <Route path="/wip/flow" element={<ProtectedRoute><WIPFlowAnalysisPage /></ProtectedRoute>} />

            {/* Distributor Order Management module (Phase 1) */}
            <Route path="/distributor/dashboard" element={<ProtectedRoute requiredModule="distributor"><DistributorDashboard /></ProtectedRoute>} />
            <Route path="/distributor/distributors" element={<ProtectedRoute requiredRole="super_admin"><DistributorsMasterPage /></ProtectedRoute>} />
            <Route path="/distributor/customers" element={<ProtectedRoute requiredModule="distributor"><DistributorCustomersPage /></ProtectedRoute>} />
            <Route path="/distributor/products" element={<ProtectedRoute requiredModule="distributor"><DistributorProductsPage /></ProtectedRoute>} />
            <Route path="/distributor/orders" element={<ProtectedRoute requiredModule="distributor"><DistributorOrdersPage /></ProtectedRoute>} />
            <Route path="/distributor/analysis" element={<ProtectedRoute requiredModule="distributor"><DistributorOrderAnalysisPage /></ProtectedRoute>} />
            <Route path="/distributor/approvals" element={<ProtectedRoute requiredModule="distributor"><DistributorApprovalsPage /></ProtectedRoute>} />
            <Route path="/distributor/dispatch" element={<ProtectedRoute requiredModule="distributor"><DistributorDispatchPage /></ProtectedRoute>} />
            <Route path="/distributor/admin/users" element={<ProtectedRoute requiredModule="distributor"><DistributorUsersPage /></ProtectedRoute>} />
            <Route path="/distributor/*" element={<ProtectedRoute requiredModule="distributor"><ComingSoon title="Distributor Orders" /></ProtectedRoute>} />

            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </RoutedContent>
        </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;