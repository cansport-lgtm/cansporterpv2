import { Fragment, useState, useEffect, useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Factory,
  AlertOctagon,
  Clock,
  ClipboardCheck,
  Users,
  TrendingUp,
  Wrench,
  ShoppingCart,
  Package,
  Warehouse,
  LayoutDashboard,
  Settings,
  Database,
  ChevronDown,
  LogOut,
  X,
  UserCheck,
  Plus,
  Calendar,
  Building,
  Receipt,
  Beaker,
  Shield,
  BookOpen,
  Target,
  ShoppingBag,
  FolderKanban,
  FlaskConical,
  Monitor,
  Headphones,
  Workflow,
  LifeBuoy,
  DoorOpen,
  CalendarRange,
  Building2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Pin,
  ChevronsDownUp,
  ChevronsUpDown,
  ListCollapse,
} from "lucide-react";
import { AddRawMaterialDialog } from "@/components/floor-inventory/AddRawMaterialDialog";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/contexts/AuthContext";
import { useMyEmployee } from "@/lib/personGatePass";
import type { Database as SupabaseDatabase } from "@/integrations/supabase/types";
import cansportLogo from "@/assets/cansport-logo.png";

type AppRole = SupabaseDatabase["public"]["Enums"]["app_role"];

interface NavChild {
  title: string;
  href: string;
  superAdminOnly?: boolean;
  requiresApprove?: string; // module name; only show if user has approve permission for this module
  excludeRoles?: AppRole[];
  allowedRoles?: AppRole[]; // any-of allow-list; only show if the user has one of these roles
  requiresTravelAllowance?: boolean; // only show if the login's staff record is paid travel allowance
  state?: Record<string, any>;
  // When true, this entry renders as a non-clickable section header inside the
  // module's children. Used to group long modules (e.g. Accounting) into
  // standard-practice sections — Masters / Entries / Books / Ledgers / Reports etc.
  isHeader?: boolean;
  // Marks the module's primary action. Set on a few entries; not rendered yet.
  highlight?: boolean;
}

interface NavItem {
  title: string;
  icon: React.ElementType;
  href?: string;
  color?: string;
  module?: string; // Module identifier for permission checking
  superAdminOnly?: boolean; // Only show for super_admin
  hasQuickAction?: boolean; // Show quick action button
  // When true, the module renders as a prominent, brand-gradient "hero" button
  // so it stands out in the sidebar for quick access (e.g. Accounting).
  prominent?: boolean;
  // For prominent items: clicking the main button navigates here directly
  // (quick access), while the chevron still expands the submenu.
  quickHref?: string;
  children?: NavChild[];
}

const navigationItems: NavItem[] = [
  {
    title: "Dashboard",
    icon: LayoutDashboard,
    href: "/",
    module: "dashboard",
    superAdminOnly: true, // Main dashboard only for super_admin
  },
  {
    title: "Production Planning",
    icon: Calendar,
    color: "text-violet-400",
    module: "planning",
    children: [
      { title: "Dashboard", href: "/planning/dashboard" },
      { title: "Weekly Planning", href: "/planning/weekly" },
      { title: "Production Requirement", href: "/planning/requirements" },
      { title: "Job Orders", href: "/planning/job-orders" },
      { title: "Dispatch Plan", href: "/planning/dispatch-plan" },
      { title: "Private Label Job Orders", href: "/planning/private-label-job-orders" },
      { title: "Company Product Job Orders", href: "/planning/company-job-orders" },
      { title: "Job Order Departments", href: "/planning/job-order-departments", superAdminOnly: true },
      { title: "Store Department", href: "/planning/store-management" },
      { title: "Daily Stock Closing", href: "/planning/stock-closing" },
      { title: "Daily Closing Dashboard", href: "/planning/closing-dashboard" },
      { title: "Daily Closing Report", href: "/planning/closing-report", highlight: true },
      { title: "Held Stock Inventory", href: "/planning/held-stock" },
      { title: "Monthly Production", href: "/planning/monthly-production" },
      { title: "Item Master", href: "/planning/items" },
      { title: "Capacity Master", href: "/planning/capacity" },
      { title: "Skilled Labour", href: "/planning/skilled-labour" },
    ],
  },
  // Accounting promoted to 3rd position with a prominent brand-gradient button
  // for quick access. Clicking the main button jumps to the dashboard; the
  // chevron expands the full submenu.
  {
    title: "Accounting",
    icon: Receipt,
    color: "text-teal-500",
    module: "accounting",
    prominent: true,
    quickHref: "/accounting/dashboard",
    children: [
      { title: "Dashboard", href: "/accounting/dashboard" },
      { title: "Business Health", href: "/accounting/business-health", allowedRoles: ["accounting_manager", "super_admin"] },

      { title: "Masters", href: "", isHeader: true },
      { title: "Chart of Accounts", href: "/accounting/chart-of-accounts" },
      { title: "Parties", href: "/accounting/parties" },
      { title: "Default Accounts", href: "/accounting/default-accounts" },
      { title: "Expense Account Links", href: "/accounting/expense-links" },

      { title: "Entries", href: "", isHeader: true },
      { title: "New Voucher", href: "/accounting/vouchers/new" },
      { title: "Customer Receipts", href: "/accounting/customer-receipts" },
      { title: "Supplier Payments", href: "/accounting/supplier-payments" },
      { title: "Freight Vouchers", href: "/accounting/freight-vouchers" },
      // Sales / Purchase Returns moved to the Sales and Purchase modules respectively (as proper return invoices).

      { title: "Books", href: "", isHeader: true },
      { title: "Day Book", href: "/accounting/day-book" },
      { title: "Voucher Register", href: "/accounting/vouchers" },
      { title: "Cash Book", href: "/accounting/cash-book" },
      { title: "Bank Book", href: "/accounting/bank-book" },

      { title: "Ledgers", href: "", isHeader: true },
      { title: "General Ledger", href: "/accounting/general-ledger" },
      { title: "Customer Ledger", href: "/accounting/party-ledger?type=customer" },
      { title: "Vendor Ledger", href: "/accounting/party-ledger?type=supplier" },

      { title: "Reports", href: "", isHeader: true },
      { title: "Trial Balance", href: "/accounting/trial-balance" },
      { title: "Profit & Loss", href: "/accounting/profit-loss" },
      { title: "Balance Sheet", href: "/accounting/balance-sheet" },
      { title: "Balance Sheet (Standard)", href: "/accounting/balance-sheet/standard" },
      { title: "Balance Sheet Analysis", href: "/accounting/balance-sheet/analysis" },
      { title: "Changes in Equity", href: "/accounting/equity-changes" },
      { title: "Receivables & Payables", href: "/accounting/ar-ap-report" },
      { title: "Cash Flow Forecast", href: "/accounting/cash-flow-forecast" },
      { title: "Sales Report", href: "/accounting/sales-report" },
      { title: "Sales Analysis", href: "/accounting/sales-analysis" },
      { title: "Purchase Analysis", href: "/accounting/purchase-analysis" },
      { title: "Expenses Analysis", href: "/accounting/expenses-analysis" },
      { title: "Trip Fuel Analysis", href: "/accounting/trip-fuel-analysis" },

      { title: "Inventory", href: "", isHeader: true },
      { title: "Finished Goods Inventory", href: "/accounting/fg-inventory", allowedRoles: ["accounting_manager", "super_admin"] },
      { title: "Raw Material Inventory", href: "/accounting/rm-inventory", allowedRoles: ["accounting_manager", "super_admin"] },

      { title: "Budgeting", href: "", isHeader: true },
      { title: "Budgets", href: "/accounting/budgets", allowedRoles: ["accounting_manager", "super_admin"] },
      { title: "Budget vs Actual", href: "/accounting/budget-vs-actual", allowedRoles: ["accounting_manager", "super_admin"] },

      { title: "Reconciliation", href: "", isHeader: true },
      { title: "Sales Reconciliation", href: "/accounting/sales-reconciliation" },
      { title: "Purchase Reconciliation", href: "/accounting/purchase-reconciliation" },
      { title: "Production Reconciliation", href: "/accounting/production-reconciliation" },
      { title: "Expense Reconciliation", href: "/accounting/expense-reconciliation" },
      { title: "Production Cost Recognition", href: "/accounting/production-cost-recognition" },
      { title: "Production Costing", href: "/accounting/production-costing" },
      { title: "Production Output Recognition", href: "/accounting/production-output-recognition" },
      { title: "Periodic COGS", href: "/accounting/periodic-cogs" },
      { title: "COGS (Invoice-wise)", href: "/accounting/cogs" },

      { title: "Period & Audit", href: "", isHeader: true },
      { title: "Period Close", href: "/accounting/period-close" },
      { title: "Audit Log", href: "/accounting/audit-log" },
      { title: "Settings", href: "/accounting/settings", superAdminOnly: true },
    ],
  },
  {
    title: "Production",
    icon: Factory,
    color: "text-blue-400",
    module: "production",
    children: [
      { title: "Production Orders", href: "/production/orders" },
      { title: "Order Dashboard", href: "/production/order-dashboard" },
      { title: "Daily Entry", href: "/production/daily-entry" },
      { title: "Entry List", href: "/production/entry-list" },
      { title: "WIP Tracking", href: "/production/wip" },
      { title: "WIP Ledger", href: "/production/wip-ledger" },
      { title: "WIP Reconciliation", href: "/production/wip-reconciliation" },
      { title: "WIP Sequence", href: "/production/wip-sequence", superAdminOnly: true },
      { title: "Grade Stock Ledger", href: "/production/grade-ledger" },
      { title: "Regrades", href: "/production/regrades" },
      { title: "Grade Ledger Setup", href: "/production/grade-ledger/setup", superAdminOnly: true },
      { title: "Dashboard", href: "/production/dashboard" },
      { title: "Target Dashboard", href: "/production/target-dashboard" },
      { title: "MPH Master", href: "/production/mph-master", superAdminOnly: true },
      { title: "Production Coordinator", href: "/production/coordinator", highlight: true },
    ],
  },
  {
    title: "Rejections & Wastages",
    icon: AlertOctagon,
    color: "text-amber-400",
    module: "rejections_wastages",
    children: [
      { title: "Dashboard", href: "/rejections/dashboard" },
      { title: "Entries", href: "", isHeader: true },
      { title: "New Entry", href: "/rejections/entry", highlight: true },
      { title: "Rework Tracking", href: "/rejections/rework" },
      { title: "Reports", href: "", isHeader: true },
      { title: "Analytics", href: "/rejections/analytics" },
      { title: "Daily Report", href: "/rejections/daily-report", highlight: true },
      { title: "Masters", href: "", isHeader: true },
      { title: "Reasons Master", href: "/rejections/reasons", superAdminOnly: true },
      { title: "Units Master", href: "/rejections/units", superAdminOnly: true },
      { title: "Dispositions Master", href: "/rejections/dispositions", superAdminOnly: true },
      { title: "Materials Master", href: "/rejections/materials", superAdminOnly: true },
    ],
  },
  {
    title: "Quality Score",
    icon: Target,
    color: "text-indigo-400",
    module: "quality_score",
    children: [
      { title: "Score Dashboard", href: "/quality-score/dashboard" },
      { title: "Ball Quality Entry", href: "/quality-score/ball-entry", highlight: true },
      { title: "Process Quality Entry", href: "/quality-score/process-entry" },
      { title: "Score History", href: "/quality-score/history" },
      { title: "Parameters Master", href: "/quality-score/parameters" },
      { title: "Process Master", href: "/quality-score/processes" },
      { title: "Selection Master", href: "/quality-score/selections" },
    ],
  },
  {
    title: "WIP Management",
    icon: Workflow,
    color: "text-amber-400",
    module: "wip_management",
    children: [
      { title: "WIP Monitor", href: "/wip/dashboard", highlight: true },
      { title: "Stock Hold Entry", href: "/wip/entries" },
      { title: "Stages Master", href: "/wip/stages" },
      { title: "Stage Thresholds", href: "/wip/thresholds" },
      { title: "Flow Analysis", href: "/wip/flow" },
    ],
  },
  {
    title: "Quality Assurance",
    icon: ClipboardCheck,
    color: "text-green-400",
    module: "qa",
    children: [
      { title: "Quality Coordinator", href: "/qa/quality-coordinator", highlight: true },
      { title: "New Inspection", href: "/qa/inspections", state: { openNewInspection: true } },
      { title: "Process Master", href: "/qa/processes", superAdminOnly: true },
      { title: "Process Instructions", href: "/qa/process-instructions" },
      { title: "Process Standards", href: "/qa/process-standards", superAdminOnly: true },
      { title: "Daily Acknowledgement", href: "/qa/instruction-acknowledgement" },
      { title: "Inspections", href: "/qa/inspections" },
      { title: "Process Inspections", href: "/qa/process-inspections" },
      { title: "Daily Quality Plan", href: "/qa/daily-plan" },
      { title: "Inspection Targets", href: "/qa/inspection-targets" },
      { title: "NCR / CAPA", href: "/qa/ncr-capa" },
      { title: "CAPA Dashboard", href: "/qa/capa-dashboard" },
      { title: "QA Release", href: "/qa/release", excludeRoles: ["operator"] },
      { title: "Quality Report", href: "/qa/quality-report" },
      { title: "Dashboard", href: "/qa/dashboard" },
    ],
  },
  {
    title: "HR",
    icon: Users,
    color: "text-purple-400",
    module: "hr",
    children: [
      { title: "Dashboard", href: "/hr/dashboard" },
      { title: "Employees", href: "/hr/employees" },
      { title: "Attendance", href: "/hr/attendance" },
      { title: "Biometric Attendance", href: "/hr/biometric-attendance" },
      { title: "Attendance Sheet", href: "/hr/attendance-sheet" },
      { title: "Leave Requests", href: "/hr/leaves" },
      { title: "Recruitment", href: "/hr/recruitment" },
      { title: "Loans", href: "/hr/loans" },
      { title: "Loan Tracking", href: "/hr/loan-tracking" },
      { title: "Salary Sheet", href: "/hr/salary-report" },
      { title: "Public Holidays", href: "/hr/public-holidays", superAdminOnly: true },
      { title: "Punctuality Analytics", href: "/hr/punctuality-analytics" },
      { title: "Time Sheet", href: "/hr/time-sheet" },
      { title: "Staff Gate Passes", href: "/hr/gate-pass" },
      { title: "New Staff Gate Pass", href: "/hr/gate-pass/new", allowedRoles: ["super_admin", "staff_gate_pass_approver", "hr_manager", "hr_officer"] },
      { title: "Gate Pass Approvals", href: "/hr/gate-pass/approvals", allowedRoles: ["super_admin", "staff_gate_pass_approver"] },
      { title: "Trip Fuel Analysis", href: "/hr/trip-fuel-analysis", allowedRoles: ["super_admin", "hr_manager", "hr_officer"] },
    ],
  },
  {
    title: "Performance",
    icon: TrendingUp,
    color: "text-pink-400",
    module: "performance",
    children: [
      { title: "KPI Library", href: "/performance/kpi" },
      { title: "Assignments", href: "/performance/assignments" },
      { title: "Score Cards", href: "/performance/score-cards" },
      { title: "Monthly KPIs", href: "/performance/monthly-kpis" },
      { title: "Goal Assignment", href: "/performance/monthly-goals" },
      { title: "Monthly Scores", href: "/performance/monthly-scores" },
      { title: "Auto KPIs", href: "/performance/auto-kpis" },
      { title: "Daily Scores", href: "/performance/daily-scores" },
      { title: "Daily Tracking", href: "/performance/daily-tracking" },
      { title: "Daily Progress", href: "/performance/daily-progress" },
      { title: "Reports", href: "/performance/reports" },
      { title: "Reviews", href: "/performance/reviews" },
      { title: "Monthly Dashboard", href: "/performance/monthly-dashboard" },
      { title: "Dashboard", href: "/performance/dashboard" },
    ],
  },
  {
    title: "Maintenance",
    icon: Wrench,
    color: "text-amber-400",
    module: "maintenance",
    children: [
      { title: "Dashboard", href: "/maintenance/dashboard" },
      { title: "Machines/Assets", href: "/maintenance/assets" },
      { title: "Work Orders", href: "/maintenance/tickets" },
      { title: "Breakdown Logs", href: "/maintenance/breakdowns" },
      { title: "PM Dashboard", href: "/maintenance/pm-dashboard" },
      { title: "PM Schedule", href: "/maintenance/pm-schedule" },
      { title: "Spare Parts", href: "/maintenance/spare-parts" },
      { title: "Spare Part Issues", href: "/maintenance/spare-part-issues" },
      { title: "Spare Parts Dashboard", href: "/maintenance/spare-dashboard" },
      { title: "Inventory & Valuation", href: "/maintenance/spare-valuation" },
      { title: "Stock Input Register", href: "/maintenance/stock-input" },
      { title: "Machine Consumption", href: "/maintenance/spare-consumption" },
      { title: "Spare Parts Usage Analysis", href: "/maintenance/spare-usage-analysis" },
      { title: "Dev Tasks", href: "/maintenance/dev-tasks" },
    ],
  },
  {
    title: "Private Label Sales",
    icon: ShoppingCart,
    color: "text-cyan-400",
    module: "sales",
    children: [
      { title: "Customers", href: "/sales/customers" },
      { title: "Customer Logos", href: "/sales/customer-logos" },
      { title: "Order Product List", href: "/sales/order-products", superAdminOnly: true },
      { title: "Order Grade List", href: "/sales/order-grades", superAdminOnly: true },
      { title: "Customer Pricing", href: "/sales/customer-pricing" },
      { title: "Sales Orders", href: "/sales/orders" },
      { title: "Awaiting Dispatch", href: "/sales/awaiting-dispatch" },
      { title: "Dispatch", href: "/sales/dispatch" },
      { title: "Visit Reports", href: "/sales/visit-dashboard" },
      { title: "Salesman Activity", href: "/sales/salesman-activity" },
      { title: "Salesman Planner", href: "/sales/planner" },
      { title: "Dashboard", href: "/sales/dashboard" },
      { title: "Fuel Trips", href: "/sales/fuel/trips" },
      { title: "Fuel Weekly Payouts", href: "/sales/fuel/payouts" },
      { title: "Sales Vehicles", href: "/sales/fuel/vehicles", superAdminOnly: true },
      { title: "Fuel Prices & Factor", href: "/sales/fuel/prices", superAdminOnly: true },
      { title: "City Master", href: "/sales/cities", superAdminOnly: true },
      { title: "Area Master", href: "/sales/areas", superAdminOnly: true },
      { title: "Customer Categories", href: "/sales/categories", superAdminOnly: true },
    ],
  },
  {
    title: "Sales",
    icon: ShoppingCart,
    color: "text-orange-400",
    module: "sales",
    children: [
      { title: "Sales Targets", href: "/sales/targets" },
      { title: "Customers", href: "/domestic/customers" },
      { title: "Sales Orders", href: "/domestic/orders" },
      { title: "Packing Master", href: "/domestic/packing-types" },
      { title: "Order Status Board", href: "/domestic/order-status" },
      { title: "New Item", href: "/domestic/new-item" },
      { title: "Awaiting Dispatch", href: "/domestic/awaiting-dispatch" },
      { title: "Pending Dispatch", href: "/domestic/pending-dispatch" },
      { title: "Dispatch", href: "/domestic/dispatch" },
      { title: "Invoices", href: "/domestic/invoices" },
      { title: "Sales Returns", href: "/sales/returns" },
      { title: "Dispatch Acknowledgement", href: "/domestic/dispatch-acknowledgement" },
      { title: "Dispatch Dashboard", href: "/domestic/dispatch-dashboard" },
      { title: "Deadline Requests", href: "/domestic/deadline-requests", superAdminOnly: true },
      { title: "Dashboard", href: "/domestic/dashboard" },
    ],
  },
  {
    title: "Export Sales",
    icon: ShoppingCart,
    color: "text-teal-400",
    module: "sales",
    children: [
      { title: "Customers", href: "/export/customers" },
      { title: "Sales Orders", href: "/export/orders" },
      { title: "Awaiting Dispatch", href: "/export/awaiting-dispatch" },
      { title: "Dispatch", href: "/export/dispatch" },
      { title: "Dashboard", href: "/export/dashboard" },
    ],
  },
  {
    title: "Purchase",
    icon: Package,
    color: "text-indigo-400",
    module: "purchase",
    children: [
      { title: "Suppliers", href: "/purchase/suppliers" },
      { title: "Purchase Requests", href: "/purchase/requests" },
      { title: "Purchase Orders", href: "/purchase/orders" },
      { title: "Quality Inspection", href: "/purchase/qc" },
      { title: "QC Checkpoints", href: "/purchase/qc-parameters" },
      { title: "Gate Inward Register", href: "/purchase/gate-inward" },
      { title: "Goods Receipt", href: "/purchase/grn" },
      { title: "Purchase Invoices", href: "/purchase/invoices" },
      { title: "Purchase Returns", href: "/purchase/returns" },
      { title: "Material Shortages", href: "/purchase/material-shortages" },
      { title: "Dashboard", href: "/purchase/dashboard" },
      // Same page as Accounting → Reports → Purchase Analysis; exposes supplier spend
      // and PO values, so manager-tier only (officers / QC inspectors stay off it).
      { title: "Purchase Analysis", href: "/purchase/analysis", allowedRoles: ["purchase_manager", "super_admin"] },
    ],
  },
  // "Store & Inventory" and "Floor Inventory" modules removed from the sidebar —
  // not in use per user request (2026-05-24). Routes remain in App.tsx so old
  // bookmarks still resolve. Restore the entries below if the modules come back.
  /*
  {
    title: "Store & Inventory",
    icon: Warehouse,
    color: "text-rose-400",
    module: "inventory",
    children: [
      { title: "Dashboard", href: "/inventory/dashboard" },
      { title: "Stock Levels", href: "/inventory/stock" },
      { title: "Stock Movements", href: "/inventory/movements" },
      { title: "Inventory Ledger", href: "/inventory/ledger" },
      { title: "WIP Inventory", href: "/inventory/wip" },
      { title: "Locations", href: "/inventory/locations" },
    ],
  },
  {
    title: "Floor Inventory",
    icon: Package,
    color: "text-lime-400",
    module: "floor_inventory",
    hasQuickAction: true, // Flag for quick action button
    children: [
      { title: "Dashboard", href: "/floor-inventory/dashboard" },
      { title: "Items", href: "/floor-inventory/items" },
      { title: "Stock Levels", href: "/floor-inventory/stock" },
      { title: "Movements", href: "/floor-inventory/movements" },
      { title: "Production", href: "/floor-inventory/production" },
      { title: "Ledger", href: "/floor-inventory/ledger" },
      { title: "Locations", href: "/floor-inventory/locations" },
    ],
  },
  */
  {
    title: "Fixed Assets",
    icon: Building,
    color: "text-slate-400",
    module: "fixed_assets",
    children: [
      { title: "Dashboard", href: "/fixed-assets/dashboard" },
      { title: "Asset Register", href: "/fixed-assets/list" },
      { title: "Categories", href: "/fixed-assets/categories" },
      { title: "Valuations", href: "/fixed-assets/valuations" },
      { title: "Disposal", href: "/fixed-assets/disposal" },
      { title: "Reconciliation", href: "/fixed-assets/reconciliation" },
    ],
  },
  {
    // Office administration: daily camera check, cleaning inspections, office
    // asset custody (on Fixed Assets), admin store & supply requests (raises
    // purchase requests), employee SIMs, office equipment tickets.
    // See docs/ADMIN_FACILITIES.md.
    title: "Admin & Facilities",
    icon: Building2,
    color: "text-teal-400",
    module: "facilities",
    children: [
      { title: "Dashboard", href: "/facilities/dashboard" },
      { title: "Camera Daily Check", href: "/facilities/cameras/checks" },
      { title: "Cameras & Recorders", href: "/facilities/cameras" },
      { title: "Cleaning Inspections", href: "/facilities/cleaning" },
      { title: "Cleaning Action Items", href: "/facilities/cleaning/actions" },
      { title: "Areas & Checklists", href: "/facilities/cleaning/setup" },
      { title: "Asset Custody", href: "/facilities/assets" },
      { title: "Employee Clearance", href: "/facilities/clearance" },
      { title: "Admin Store & Supplies", href: "/facilities/supplies" },
      { title: "SIM Register", href: "/facilities/sims" },
      { title: "SIM Bills", href: "/facilities/sims/bills" },
      { title: "Equipment Register", href: "/facilities/equipment" },
      { title: "Equipment Tickets", href: "/facilities/equipment/tickets" },
      { title: "Manual Forms", href: "/facilities/forms", allowedRoles: ["super_admin", "facilities_manager", "facilities_officer", "facilities_viewer", "facilities_forms_printer"] },
      { title: "Settings", href: "/facilities/settings", superAdminOnly: true },
    ],
  },
  {
    title: "Expenses",
    icon: Receipt,
    color: "text-yellow-400",
    module: "expenses",
    children: [
      { title: "Dashboard", href: "/expenses/dashboard" },
      { title: "Operating Expenses Analysis", href: "/expenses/operating-analysis" },
      { title: "Petty Cash", href: "/expenses/petty-cash" },
      { title: "Petty Cash Review", href: "/expenses/petty-cash-review" },
      { title: "Trip Fuel Vouchers", href: "/expenses/trip-fuel" },
      { title: "Freight Vouchers", href: "/expenses/freight-vouchers" },
      { title: "Match Old Freight", href: "/expenses/freight-matching" },
      { title: "General Expenses", href: "/expenses/general" },
      { title: "Utility Bills", href: "/expenses/utilities" },
      { title: "Budgets", href: "/expenses/budgets" },
      { title: "Expense Master", href: "/expenses/master" },
    ],
  },
  {
    title: "Material Consumption",
    icon: Beaker,
    color: "text-red-400",
    module: "material_consumption",
    children: [
      { title: "Dashboard", href: "/consumption/dashboard" },
      { title: "Production Dashboard", href: "/consumption/production-dashboard" },
      { title: "Efficiency Dashboard", href: "/consumption/efficiency-dashboard" },
      { title: "Products Master", href: "/consumption/products" },
      { title: "Raw Materials", href: "/consumption/raw-materials" },
      { title: "Category Master", href: "/consumption/categories" },
      { title: "Sub-Category Master", href: "/consumption/subcategories" },
      { title: "Consumption BOM", href: "/consumption/bom" },
      { title: "Stock Closing", href: "/consumption/stock-closing" },
      { title: "Stock Closing Dashboard", href: "/consumption/stock-closing-dashboard" },
      { title: "Stock Closing View", href: "/consumption/stock-closing-view" },
      { title: "Stock Ledger", href: "/consumption/stock-ledger" },
      { title: "Monthly Receipt View", href: "/consumption/monthly-receipts" },
      { title: "Production Entry", href: "/consumption/production-entry" },
      { title: "Analysis", href: "/consumption/analysis" },
      { title: "Key Raw Materials", href: "/consumption/key-raw-materials" },
      { title: "Usage Report", href: "/consumption/usage-report" },
      { title: "Value Tier Usage Report", href: "/consumption/value-tier-report" },
      { title: "Reorder Requirement", href: "/consumption/reorder-requirement" },
    ],
  },
  {
    title: "Labour Productivity",
    icon: UserCheck,
    color: "text-emerald-400",
    module: "labour",
    children: [
      { title: "Daily Entry", href: "/labour/entry" },
      { title: "Missing Entries", href: "/labour/missing-entries" },
      { title: "Time Sheet", href: "/labour/time-sheet" },
      { title: "Process Targets", href: "/labour/process-targets" },
      { title: "Todays Labour Deployment & Targets", href: "/labour/todays-target" },
      { title: "Deployment & Target Analysis", href: "/labour/deployment-analysis", requiresApprove: "labour" },
      { title: "Employee Center", href: "/labour/employees" },
      { title: "Category Master", href: "/labour/categories" },
      { title: "Department Master", href: "/labour/departments" },
      { title: "Attendance Sheet", href: "/labour/attendance" },
      { title: "Labour Salary", href: "/labour/salary" },
      { title: "Worker Gate Passes", href: "/labour/gate-pass" },
      { title: "New Worker Gate Pass", href: "/labour/gate-pass/new", allowedRoles: ["super_admin", "labour_gate_pass_approver", "labour_productivity_approver", "labour_productivity_poster", "floor_incharge"] },
      { title: "Gate Pass Approvals", href: "/labour/gate-pass/approvals", allowedRoles: ["super_admin", "labour_gate_pass_approver"] },
      { title: "Overtime Management", href: "/labour/overtime", allowedRoles: ["super_admin", "hr_manager"] },
      { title: "Overtime Approvals", href: "/labour/overtime/approvals", allowedRoles: ["super_admin"] },
      { title: "Company Absent (CA)", href: "/labour/company-absent", allowedRoles: ["super_admin", "admin", "manager", "supervisor", "operational_manager", "floor_incharge", "labour_productivity_approver", "labour_productivity_poster", "hr_manager"] },
      { title: "Attendance Delete Requests", href: "/labour/attendance-delete-requests", allowedRoles: ["super_admin", "admin", "manager", "supervisor", "operational_manager", "floor_incharge", "labour_productivity_approver", "labour_productivity_poster", "labour_attendance_delete_approver"] },
      { title: "Process Dashboard", href: "/labour/process-dashboard" },
      { title: "Category Dashboard", href: "/labour/category-dashboard" },
      { title: "Individual Performance", href: "/labour/individual-performance" },
      { title: "Public Holidays", href: "/labour/public-holidays" },
      { title: "MPH Management", href: "/labour/mph-management" },
      { title: "MPH Analysis", href: "/labour/mph-analysis" },
      { title: "MPH Calculation Report", href: "/labour/mph-calculation-report" },
      { title: "MPH Loss Reasons", href: "/labour/mph-loss-reasons" },
      { title: "MPH Loss Reason Analysis", href: "/labour/mph-loss-analysis" },
      { title: "Edit Requests", href: "/labour/edit-requests", requiresApprove: "labour" },
      { title: "Dashboard", href: "/labour/dashboard" },
    ],
  },
  {
    title: "5S Audit",
    icon: Shield,
    color: "text-sky-400",
    module: "five_s",
    children: [
      { title: "Dashboard", href: "/five-s/dashboard" },
      { title: "Audits", href: "/five-s/audits" },
      { title: "Action Items", href: "/five-s/action-items" },
      { title: "Departments", href: "/five-s/departments" },
      { title: "Checkpoints", href: "/five-s/checkpoints" },
    ],
  },
  {
    title: "Six Sigma",
    icon: Target,
    color: "text-fuchsia-400",
    module: "six_sigma",
    children: [
      { title: "Dashboard", href: "/six-sigma/dashboard" },
      { title: "Projects", href: "/six-sigma/projects" },
      { title: "Tools & Templates", href: "/six-sigma/tools" },
      { title: "Metrics", href: "/six-sigma/metrics" },
    ],
  },
  {
    title: "Online Sales",
    icon: ShoppingBag,
    color: "text-emerald-400",
    module: "online_sales",
    children: [
      { title: "Dashboard", href: "/online-sales/dashboard" },
      { title: "Sales Analysis", href: "/online-sales/analysis" },
      { title: "Profit & Loss", href: "/online-sales/pnl" },
      { title: "Money / COD Settlement", href: "/online-sales/money" },
      { title: "Payment Receipts", href: "/online-sales/payment-receipts" },
      { title: "Marketing / Ad Spend", href: "/online-sales/marketing" },
      { title: "Agencies", href: "/online-sales/agency" },
      { title: "Agency Settlement", href: "/online-sales/agency-settlement" },
      { title: "Expenses", href: "/online-sales/expenses" },
      { title: "Platform Master", href: "/online-sales/platforms" },
      { title: "Item Master", href: "/online-sales/items" },
      { title: "Inventory", href: "/online-sales/inventory" },
      { title: "Orders", href: "/online-sales/orders" },
      { title: "Customers", href: "/online-sales/customers" },
      { title: "Live Status", href: "/online-sales/live-status" },

      { title: "Returns", href: "/online-sales/returns" },
      { title: "Return Reconciliation", href: "/online-sales/return-reconciliation" },
      { title: "Returns Analytics", href: "/online-sales/returns-analytics" },
      
    ],
  },
  // Legacy "Finance Reports" section removed — those pages query the empty
  // finance_* tables. All accounting data now flows through the new
  // accounting_* schema and is surfaced under the Accounting module (now
  // promoted near the top of the sidebar for quick access).
  // Routes are retained (in App.tsx) so any old bookmarks still resolve.
  {
    title: "Project Management",
    icon: FolderKanban,
    color: "text-cyan-500",
    module: "projects",
    children: [
      { title: "Dashboard", href: "/projects" },
      { title: "Analysis", href: "/projects/analysis" },
      { title: "Projects List", href: "/projects/list" },
      { title: "Kanban Board", href: "/projects/kanban" },
      { title: "Daily Work Report", href: "/projects/daily-report" },
      { title: "Daily Reports Overview", href: "/projects/daily-reports" },
    ],
  },
  {
    title: "Product Dev & R&D",
    icon: FlaskConical,
    color: "text-rose-400",
    module: "rd",
    children: [
      { title: "Dashboard", href: "/rd/dashboard" },
      { title: "Projects", href: "/rd/projects" },
      { title: "Experiments", href: "/rd/experiments", superAdminOnly: true },
    ],
  },
  {
    title: "CRM",
    icon: Headphones,
    color: "text-fuchsia-400",
    module: "crm",
    children: [
      { title: "Dashboard", href: "/crm/dashboard" },
      { title: "Leads", href: "/crm/leads" },
      { title: "Contacts", href: "/crm/contacts" },
      { title: "Deals Pipeline", href: "/crm/deals" },
      { title: "Activities", href: "/crm/activities" },
      { title: "Content & Creatives", href: "/crm/content" },
      { title: "Product & Brand", href: "/crm/product-brand" },
      { title: "Daily Closing", href: "/crm/daily-closing" },
      { title: "Marketing KPIs", href: "/crm/marketing-kpis" },
      { title: "Reactivation", href: "/crm/reactivation" },
      { title: "Aero Padel Courts", href: "/crm/aero-courts" },
      { title: "Aero Courts Insights", href: "/crm/aero-courts/insights" },
      { title: "Daily Padel Report", href: "/crm/padel-daily-report" },
      { title: "Sample Items", href: "/crm/sample-items" },
      { title: "Sample Inventory", href: "/crm/sample-inventory" },
      { title: "Sample Requests", href: "/crm/sample-requests" },
    ],
  },
  {
    // Distributor Order Management — external module for distributors' sales teams.
    // Child visibility is driven by canAccessRoute(), so distributor_sales sees ONLY
    // Orders (they can do nothing but make sales orders), distributor_manager also sees
    // Approvals/Dispatch, distributor_admin additionally sees Manage Users, and
    // super_admin additionally sees the company-level Distributors master.
    title: "Distributor Orders",
    icon: Building,
    color: "text-amber-400",
    module: "distributor",
    children: [
      { title: "Dashboard", href: "/distributor/dashboard" },
      { title: "Distributors", href: "/distributor/distributors", superAdminOnly: true },
      { title: "Customers", href: "/distributor/customers" },
      { title: "Products & Pricing", href: "/distributor/products" },
      { title: "Orders", href: "/distributor/orders" },
      { title: "Order Analysis", href: "/distributor/analysis" },
      // Approvals only renders for manager/admin (route whitelist hides it from sales).
      { title: "Approvals", href: "/distributor/approvals" },
      // Dispatch is whitelisted for manager/admin only (hidden from sales).
      { title: "Dispatch", href: "/distributor/dispatch" },
      { title: "Manage Users", href: "/distributor/admin/users" },
    ],
  },
  {
    title: "Marketing",
    icon: Target,
    color: "text-pink-400",
    module: "marketing",
    children: [
      { title: "Dashboard", href: "/marketing" },
      { title: "Campaigns", href: "/marketing/campaigns" },
      { title: "Deliverables Kanban", href: "/marketing/deliverables" },
      { title: "Gantt Timeline", href: "/marketing/gantt" },
      { title: "Content Calendar", href: "/marketing/calendar" },
      { title: "Events & Activations", href: "/marketing/events" },
      { title: "Meetings & Actions", href: "/marketing/meetings" },
      { title: "Masters", href: "/marketing/masters", superAdminOnly: true },
    ],
  },
  {
    title: "Hourly Production",
    icon: Clock,
    color: "text-violet-400",
    module: "hourly_production",
    children: [
      { title: "Dashboard", href: "/hourly-production/dashboard" },
      { title: "Hourly Entry", href: "/hourly-production/entry" },
      { title: "Reports", href: "/hourly-production/reports" },
      { title: "Analysis", href: "/hourly-production/analysis" },
      { title: "Live Overview", href: "/hourly-production/live-overview" },
      { title: "Loss Entry", href: "/hourly-production/loss-entry" },
      { title: "Loss Logs", href: "/hourly-production/loss-logs" },
      { title: "Material Issuance", href: "/hourly-production/material-issuance" },
      { title: "Material Consumption", href: "/hourly-production/material-consumption" },
      { title: "Material Analysis", href: "/hourly-production/material-analysis" },
      { title: "Material Master", href: "/hourly-production/materials", superAdminOnly: true },
      { title: "Process Master", href: "/hourly-production/process-master", superAdminOnly: true },
    ],
  },
  {
    title: "Machine Monitor",
    icon: Monitor,
    color: "text-cyan-400",
    module: "machine_monitor",
    children: [
      { title: "Control Room", href: "/machine-monitor/display" },
      { title: "Status Entry", href: "/machine-monitor/entry" },
      { title: "QR Scan", href: "/machine-monitor/scan" },
      { title: "Machines", href: "/machine-monitor/machines" },
      { title: "Breakdown Logs", href: "/machine-monitor/breakdown-logs" },
      { title: "Performance Issue Logs", href: "/machine-monitor/performance-logs" },
    ],
  },
  {
    title: "Gate Pass",
    icon: DoorOpen,
    color: "text-stone-400",
    module: "gate_pass",
    children: [
      { title: "Dashboard", href: "/gate-pass/dashboard" },
      { title: "Gate Passes", href: "/gate-pass/passes" },
      { title: "New Gate Pass", href: "/gate-pass/new", allowedRoles: ["super_admin", "gate_pass_manager", "gate_pass_officer"] },
      { title: "Approvals", href: "/gate-pass/approvals", allowedRoles: ["super_admin", "gate_pass_manager", "gate_pass_sample_manager", "gate_pass_returnable_manager", "gate_pass_jobwork_manager", "gate_pass_scrap_manager", "gate_pass_asset_manager"] },
      { title: "Gate Check", href: "/gate-pass/check", allowedRoles: ["super_admin", "gate_pass_manager", "gate_security"] },
      { title: "New Inward Entry", href: "/gate-pass/inward/new", allowedRoles: ["super_admin", "gate_pass_manager", "gate_security"] },
      { title: "Returns & Job Work", href: "/gate-pass/returns" },
      { title: "Scrap Yard", href: "/gate-pass/scrap-yard" },
      { title: "Paper Books", href: "/gate-pass/books" },
      { title: "Freight Vouchers", href: "/gate-pass/freight" },
      { title: "Transporters", href: "/gate-pass/transporters" },
      { title: "Dispatch Tracking", href: "/store-pass/tracking", allowedRoles: ["super_admin", "gate_pass_manager"] },
      { title: "Store ↔ Gate Reconciliation", href: "/store-pass/reconciliation", allowedRoles: ["super_admin", "gate_pass_manager"] },
    ],
  },
  {
    // Finished goods handed over by the store for dispatch, one pass per vehicle,
    // reconciled against the gate passes. See docs/STORE_PASS.md.
    title: "Store Pass",
    icon: Warehouse,
    color: "text-indigo-400",
    module: "store_pass",
    children: [
      { title: "Dashboard", href: "/store-pass/dashboard" },
      { title: "Store Passes", href: "/store-pass/passes" },
      { title: "New Store Pass", href: "/store-pass/new", allowedRoles: ["super_admin", "store_pass_manager", "store_pass_officer"] },
      { title: "Dispatch Tracking", href: "/store-pass/tracking" },
      { title: "Daily Reconciliation", href: "/store-pass/reconciliation" },
    ],
  },
  {
    // A read-only planner: suggests a dispatch day and a load for every pending
    // domestic order line from stock, deadlines and the fleet. It books nothing.
    // See docs/DISPATCH_PLANNER.md.
    title: "Dispatch Planner",
    icon: CalendarRange,
    color: "text-cyan-400",
    module: "dispatch_planner",
    children: [
      { title: "Dashboard", href: "/dispatch-planner/dashboard" },
      { title: "Suggested Plan", href: "/dispatch-planner/board" },
      { title: "Pending Lines", href: "/dispatch-planner/pending" },
      { title: "Saved Versions", href: "/dispatch-planner/versions" },
      { title: "Vehicles", href: "/dispatch-planner/vehicles" },
      { title: "Settings", href: "/dispatch-planner/settings", superAdminOnly: true },
    ],
  },
  {
    title: "Master Data",
    icon: Database,
    module: "master_data",
    children: [
      { title: "Departments", href: "/master/departments" },
      { title: "Grades", href: "/master/grades" },
      { title: "Products/SKUs", href: "/master/products" },
      { title: "Material Setup Check", href: "/master/setup-check" },
      { title: "Machines", href: "/master/machines" },
      { title: "Items", href: "/master/items" },
      { title: "Units", href: "/master/units" },
      { title: "Project Categories", href: "/master/project-categories" },
      { title: "Reason Masters", href: "/master/reasons" },
      { title: "Hourly Loss Reasons", href: "/master/hourly-loss-reasons" },
      { title: "MPH Loss Reasons", href: "/master/mph-loss-reasons", superAdminOnly: true },
    ],
  },
  {
    // No `module` key: every logged-in staff member can raise their own company
    // work gate pass (the page itself needs the login linked to a staff record)
    // and their own purchase requests.
    title: "Self Service",
    icon: DoorOpen,
    children: [
      { title: "My Gate Passes", href: "/my-gate-pass" },
      { title: "My Travel Vouchers", href: "/my-travel-vouchers", requiresTravelAllowance: true },
      { title: "My Purchase Requests", href: "/my-purchase-requests" },
      { title: "My Supply Requests", href: "/my-supply-requests" },
      { title: "My Assets & SIM", href: "/my-assets" },
      { title: "Report a Fault", href: "/report-fault" },
    ],
  },
  {
    // No `module` key: the Help Desk is open to every logged-in user
    // (children still pass through canAccessRoute / allowedRoles filters).
    title: "Help Desk",
    icon: LifeBuoy,
    children: [
      { title: "My Tickets", href: "/helpdesk" },
      { title: "Manage Tickets", href: "/helpdesk/manage", allowedRoles: ["super_admin", "helpdesk_manager"] },
    ],
  },
  {
    title: "Settings",
    icon: Settings,
    module: "settings",
    children: [
      { title: "Users", href: "/settings/users", superAdminOnly: true },
      { title: "Roles & Permissions", href: "/settings/roles" },
      { title: "System Alerts", href: "/settings/alerts" },
      { title: "Audit Log", href: "/settings/audit-log", superAdminOnly: true },
    ],
  },
];

interface ERPSidebarProps {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

// ---- Per-browser sidebar preferences (pins, open modules, accordion mode) ----
const PREFS_KEY = "erp.sidebar.prefs.v1";
interface SidebarPrefs {
  pinned: string[];
  expanded: string[];
  accordion: boolean;
}
const loadPrefs = (): SidebarPrefs => {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        pinned: Array.isArray(p.pinned) ? p.pinned : [],
        expanded: Array.isArray(p.expanded) ? p.expanded : [],
        accordion: !!p.accordion,
      };
    }
  } catch {
    /* storage unavailable or corrupt: fall back to defaults */
  }
  return { pinned: [], expanded: [], accordion: false };
};
const savePrefs = (prefs: SidebarPrefs) => {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
};

const DESKTOP_QUERY = "(min-width: 1024px)"; // Tailwind `lg`

const useIsDesktop = () => {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
};

export function ERPSidebar({ isOpen, setIsOpen, collapsed, onToggleCollapsed }: ERPSidebarProps) {
  const location = useLocation();
  const { canAccessModule, canAccessRoute, roles, hasModulePermission, user } = useAuth();
  const { data: myEmployee } = useMyEmployee(user?.id);
  const [isAddRawMaterialOpen, setIsAddRawMaterialOpen] = useState(false);

  // The icon rail only applies on desktop; the mobile drawer always shows full labels.
  const isDesktop = useIsDesktop();
  const isRail = collapsed && isDesktop;
  // Module whose flyout submenu is open while in rail mode
  const [openFlyout, setOpenFlyout] = useState<string | null>(null);

  useEffect(() => {
    setOpenFlyout(null);
  }, [location.pathname, location.search, isRail]);

  // Check if user is super_admin
  const isSuperAdmin = roles.some(r => r.role === 'super_admin');

  // Memoize filtered navigation items to prevent unnecessary recalculations
  const filteredNavigationItems = useMemo(() => {
    const getVisibleChildren = (item: NavItem) => {
      if (!item.children) return undefined;

      const userRoleNames = roles.map((r) => r.role as string);

      return item.children.filter((child) => {
        if (child.superAdminOnly && !isSuperAdmin) return false;
        if (child.requiresTravelAllowance && !myEmployee?.travel_allowance_allowed) return false;

        // Section headers are always visible alongside their group (we drop
        // dangling headers later, after route-level filtering).
        if (child.isHeader) return true;

        if (child.requiresApprove && !hasModulePermission(child.requiresApprove, "approve")) {
          return false;
        }

        if (
          child.allowedRoles &&
          !child.allowedRoles.some((allowedRole) => userRoleNames.includes(allowedRole))
        ) {
          return false;
        }

        if (
          child.excludeRoles &&
          child.excludeRoles.some((excludedRole) => userRoleNames.includes(excludedRole))
        ) {
          return false;
        }

        // child.href may carry a default query string (e.g. ?type=customer);
        // the role-restriction list only knows pathnames, so strip the query.
        return canAccessRoute(child.href.split("?")[0]);
      });
    };

    // Drop section headers that have no following link entries (e.g. when every
    // route in that section was hidden by permissions). Headers are dangling
    // when no non-header child sits between them and the next header / end.
    const dropDanglingHeaders = (kids: NavChild[] | undefined): NavChild[] | undefined => {
      if (!kids) return kids;
      const out: NavChild[] = [];
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        if (c.isHeader) {
          // Look ahead until next header or end; keep header only if any link follows.
          let hasLink = false;
          for (let j = i + 1; j < kids.length; j++) {
            if (kids[j].isHeader) break;
            hasLink = true;
            break;
          }
          if (!hasLink) continue;
        }
        out.push(c);
      }
      return out;
    };

    return navigationItems
      .map((item) => {
        if (item.superAdminOnly && !isSuperAdmin) return null;

        const visibleChildren = getVisibleChildren(item);

        if (item.children) {
          const hasModuleAccess = item.module ? canAccessModule(item.module) : true;

          if (!hasModuleAccess) {
            return null;
          }

          return {
            ...item,
            children: dropDanglingHeaders(visibleChildren),
          };
        }

        if (item.module && !canAccessModule(item.module)) return null;

        return item;
      })
      // Remove parent items with no children after filtering
      .filter((item): item is NavItem => Boolean(item))
      .filter((item) => !item.children || item.children.length > 0);
  }, [isSuperAdmin, roles, canAccessModule, canAccessRoute, hasModulePermission, myEmployee?.travel_allowance_allowed]);

  // Some sidebar entries carry a default query string (e.g. ?type=customer on the
  // ledger views) so we compare only the path portion when locating the active module.
  const hrefPath = (href: string) => href.split("?")[0];

  // Find which module contains the current route
  const getActiveModuleTitle = () => {
    for (const item of filteredNavigationItems) {
      if (item.children?.some(child => !child.isHeader && location.pathname.startsWith(hrefPath(child.href)))) {
        return item.title;
      }
    }
    return null;
  };

  // Saved preferences (pinned modules, open modules, accordion mode)
  const [prefs] = useState<SidebarPrefs>(loadPrefs);
  const [pinned, setPinned] = useState<string[]>(prefs.pinned);
  const [accordion, setAccordion] = useState<boolean>(prefs.accordion);
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;

  // Initialize expanded items with the saved set plus the active module
  const [expandedItems, setExpandedItems] = useState<string[]>(() => {
    const activeModule = getActiveModuleTitle();
    const saved = accordion ? [] : prefs.expanded;
    return activeModule && !saved.includes(activeModule) ? [...saved, activeModule] : saved;
  });

  // Update expanded items when route changes to include active module
  useEffect(() => {
    const activeModule = getActiveModuleTitle();
    if (activeModule && !expandedItems.includes(activeModule)) {
      setExpandedItems(prev => (accordion ? [activeModule] : [...prev, activeModule]));
    }
  }, [location.pathname]);

  // Persist preferences whenever they change
  useEffect(() => {
    savePrefs({ pinned, expanded: expandedItems, accordion });
  }, [pinned, expandedItems, accordion]);

  const isExpanded = (title: string) => searching || expandedItems.includes(title);

  // Apply search, then float pinned modules to the top
  const displayItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    let items = filteredNavigationItems;
    if (q) {
      items = items
        .map((item) => {
          if (item.title.toLowerCase().includes(q)) return item;
          if (!item.children) return null;
          const kids = item.children.filter(
            (c) => !c.isHeader && c.title.toLowerCase().includes(q)
          );
          return kids.length ? { ...item, children: kids } : null;
        })
        .filter((i): i is NavItem => Boolean(i));
    }
    const pinnedItems = pinned
      .map((t) => items.find((i) => i.title === t))
      .filter((i): i is NavItem => Boolean(i));
    const rest = items.filter((i) => !pinned.includes(i.title));
    return { pinnedItems, rest, all: [...pinnedItems, ...rest] };
  }, [filteredNavigationItems, query, pinned]);

  const togglePin = (title: string) =>
    setPinned((prev) => (prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]));

  const expandableTitles = filteredNavigationItems.filter((i) => i.children).map((i) => i.title);
  const anyExpanded = expandedItems.length > 0;
  const toggleAll = () => setExpandedItems(anyExpanded ? [] : expandableTitles);

  // Mobile drawer behaviour (no-ops on desktop where the sidebar is static):
  // close after navigating, on Escape, and when the viewport grows into the
  // desktop layout; lock body scroll while the drawer is open.
  useEffect(() => {
    setIsOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!isOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    if (desktop.matches) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    const onDesktop = (e: MediaQueryListEvent) => {
      if (e.matches) setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    desktop.addEventListener("change", onDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onDesktop);
    };
  }, [isOpen, setIsOpen]);

  const toggleExpanded = (title: string) => {
    setExpandedItems((prev) =>
      prev.includes(title)
        ? prev.filter((item) => item !== title)
        : accordion
          ? [title]
          : [...prev, title]
    );
  };

  const isActiveRoute = (href: string) => {
    const [path, query] = href.split("?");
    if (location.pathname !== path) return false;
    if (!query) return true;
    const want = new URLSearchParams(query);
    const have = new URLSearchParams(location.search);
    for (const [k, v] of want) {
      if (have.get(k) !== v) return false;
    }
    return true;
  };
  const isParentActive = (children?: { href: string; isHeader?: boolean }[]) =>
    children?.some((child) => !child.isHeader && location.pathname.startsWith(hrefPath(child.href)));

  return (
    <>
      {/* Mobile Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        aria-label="Main navigation"
        className={cn(
          "fixed left-0 top-0 z-50 flex h-dvh-safe w-64 max-w-[85vw] flex-col bg-sidebar border-r border-sidebar-border shadow-xs transition-[transform,width] duration-300 pt-safe lg:translate-x-0",
          isOpen ? "translate-x-0" : "-translate-x-full",
          isRail && "w-[72px]"
        )}
      >
        {/* Header */}
        <div
          className={cn(
            "flex h-16 shrink-0 items-center border-b border-sidebar-border",
            isRail ? "justify-center px-2" : "justify-between px-4"
          )}
        >
          {!isRail && (
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={cansportLogo}
                alt="Cansport Global Industries"
                className="h-10 w-auto object-contain"
              />
            </div>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="hidden lg:inline-flex shrink-0 text-sidebar-foreground/70 hover:text-sidebar-foreground"
                onClick={onToggleCollapsed}
                aria-label={isRail ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!isRail}
              >
                {isRail ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {isRail ? "Expand sidebar" : "Collapse sidebar"}
              <span className="ml-2 text-muted-foreground">Ctrl+B</span>
            </TooltipContent>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden text-sidebar-foreground"
            onClick={() => setIsOpen(false)}
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        {/* Search + quick controls (hidden in icon-rail mode) */}
        {!isRail && (
          <div className="shrink-0 flex items-center gap-1 px-3 pt-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sidebar-foreground/50" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                placeholder="Search modules..."
                aria-label="Search modules and pages"
                className="h-9 pl-8 pr-7 text-sm"
              />
              {searching && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-sidebar-foreground/50 hover:text-sidebar-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-sidebar-foreground/70 hover:text-sidebar-foreground"
                  onClick={toggleAll}
                  aria-label={anyExpanded ? "Collapse all modules" : "Expand all modules"}
                >
                  {anyExpanded ? <ChevronsDownUp className="h-4 w-4" /> : <ChevronsUpDown className="h-4 w-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{anyExpanded ? "Collapse all" : "Expand all"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-9 w-9 shrink-0 text-sidebar-foreground/70 hover:text-sidebar-foreground",
                    accordion && "bg-sidebar-accent text-primary"
                  )}
                  onClick={() => {
                    const next = !accordion;
                    setAccordion(next);
                    if (next) {
                      // keep only the first open module (prefer the active one)
                      const active = getActiveModuleTitle();
                      setExpandedItems((prev) => (active ? [active] : prev.slice(0, 1)));
                    }
                  }}
                  aria-pressed={accordion}
                  aria-label="Accordion mode: keep only one module open"
                >
                  <ListCollapse className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Accordion mode: {accordion ? "on" : "off"} (one module open at a time)
              </TooltipContent>
            </Tooltip>
          </div>
        )}

        {/* Navigation */}
        <nav
          className={cn(
            "flex-1 min-h-0 overflow-y-auto overscroll-contain py-4 scrollbar-thin",
            isRail ? "px-2 overflow-x-hidden" : "px-3"
          )}
        >
          {isRail ? (
            <div className="flex flex-col items-center gap-1">
              {displayItems.all.map((item) => {
                const itemActive = item.href ? isActiveRoute(item.href) : isParentActive(item.children);
                // Same visual language as the expanded menu: prominent modules and an
                // active direct link get the brand gradient, an active module gets the accent.
                const gradient = item.prominent || (itemActive && !!item.href);
                const railButtonClass = cn(
                  "group relative flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-200",
                  gradient
                    ? "bg-brand-gradient text-primary-foreground shadow-soft"
                    : itemActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent"
                );
                const icon = (
                  <item.icon
                    className={cn(
                      "h-5 w-5 transition-transform group-hover:scale-110",
                      gradient ? "text-primary-foreground" : item.color,
                    )}
                  />
                );

                if (item.href) {
                  return (
                    <Tooltip key={item.title}>
                      <TooltipTrigger asChild>
                        <Link to={item.href} aria-label={item.title} className={railButtonClass}>
                          {icon}
                        </Link>
                      </TooltipTrigger>
                      <TooltipContent side="right">{item.title}</TooltipContent>
                    </Tooltip>
                  );
                }

                return (
                  <Popover
                    key={item.title}
                    open={openFlyout === item.title}
                    onOpenChange={(open) => setOpenFlyout(open ? item.title : null)}
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <PopoverTrigger asChild>
                          <button type="button" aria-label={item.title} className={railButtonClass}>
                            {itemActive && !item.prominent && (
                              <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-full bg-primary" />
                            )}
                            {icon}
                          </button>
                        </PopoverTrigger>
                      </TooltipTrigger>
                      {openFlyout !== item.title && (
                        <TooltipContent side="right">{item.title}</TooltipContent>
                      )}
                    </Tooltip>
                    <PopoverContent
                      side="right"
                      align="start"
                      sideOffset={12}
                      className="w-60 p-2 max-h-[80vh] overflow-y-auto"
                    >
                      {item.prominent && item.quickHref ? (
                        <Link
                          to={item.quickHref}
                          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold hover:bg-accent"
                        >
                          <item.icon className={cn("h-4 w-4", item.color)} />
                          {item.title}
                        </Link>
                      ) : (
                        <div className="flex items-center gap-2 px-3 py-2 text-sm font-semibold">
                          <item.icon className={cn("h-4 w-4", item.color)} />
                          {item.title}
                        </div>
                      )}
                      <div className="mt-1 space-y-0.5 border-t border-border pt-1">
                        {item.hasQuickAction && item.title === "Floor Inventory" && (
                          <button
                            onClick={() => {
                              setOpenFlyout(null);
                              setIsAddRawMaterialOpen(true);
                            }}
                            className="flex items-center gap-2 w-full rounded-lg px-3 py-1.5 text-sm transition-colors text-primary hover:bg-accent font-medium"
                          >
                            <Plus className="h-4 w-4" />
                            Add Raw Material
                          </button>
                        )}
                        {item.children?.map((child, idx) =>
                          child.isHeader ? (
                            <div
                              key={`hdr-${child.title}-${idx}`}
                              className="px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground select-none"
                            >
                              {child.title}
                            </div>
                          ) : (
                            <Link
                              key={child.title}
                              to={child.href}
                              state={child.state}
                              onClick={() => setOpenFlyout(null)}
                              className={cn(
                                "block rounded-lg px-3 py-1.5 text-sm transition-colors",
                                isActiveRoute(child.href) && !child.state
                                  ? "bg-primary/10 text-primary font-semibold"
                                  : "text-foreground/75 hover:text-foreground hover:bg-accent"
                              )}
                            >
                              {child.title}
                            </Link>
                          )
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>
                );
              })}
            </div>
          ) : (
          <div className="space-y-0.5">
            {searching && displayItems.all.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-sidebar-foreground/60">
                No modules or pages match "{query.trim()}"
              </p>
            )}
            {displayItems.all.map((item, index) => {
              const itemActive = item.href ? isActiveRoute(item.href) : isParentActive(item.children);
              const isPinned = pinned.includes(item.title);
              // Rows painted with the brand gradient need a light pin to stay visible
              const onGradient = !!item.prominent || (itemActive && !!item.href);
              const pinnedCount = displayItems.pinnedItems.length;
              const sectionLabel =
                pinnedCount > 0 && index === 0
                  ? "Pinned"
                  : pinnedCount > 0 && index === pinnedCount
                    ? "All modules"
                    : null;
              return (
                <Fragment key={item.title}>
                {sectionLabel && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40 select-none">
                    {sectionLabel}
                  </div>
                )}
                <div className="group/item relative">
                  <button
                    type="button"
                    onClick={() => togglePin(item.title)}
                    aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title} to top`}
                    aria-pressed={isPinned}
                    title={isPinned ? "Unpin" : "Pin to top"}
                    className={cn(
                      "absolute right-9 top-1/2 z-10 -translate-y-1/2 rounded p-1 transition-opacity focus-visible:opacity-100",
                      onGradient
                        ? isPinned
                          ? "opacity-90 text-primary-foreground hover:opacity-100"
                          : "opacity-0 group-hover/item:opacity-100 text-primary-foreground/80 hover:text-primary-foreground"
                        : isPinned
                          ? "opacity-60 text-primary hover:opacity-100"
                          : "opacity-0 group-hover/item:opacity-100 text-sidebar-foreground/50 hover:text-primary"
                    )}
                  >
                    <Pin className={cn("h-3.5 w-3.5", isPinned && "fill-current")} />
                  </button>
                  {item.href ? (
                    <Link
                      to={item.href}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-xl py-2.5 pl-3 pr-16 text-sm font-medium transition-all duration-200",
                        itemActive
                          ? "bg-brand-gradient text-primary-foreground shadow-soft"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                      )}
                    >
                      {itemActive && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-full bg-primary-foreground/80" />
                      )}
                      <item.icon
                        className={cn(
                          "h-5 w-5 transition-transform group-hover:scale-110",
                          "shrink-0",
                          itemActive ? "text-primary-foreground" : item.color,
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title}</span>
                    </Link>
                  ) : (
                    <Collapsible
                      open={isExpanded(item.title)}
                      onOpenChange={() => toggleExpanded(item.title)}
                    >
                      {item.prominent ? (
                        // Prominent "hero" split button: main area navigates
                        // straight to the quick-access page; the chevron only
                        // toggles the submenu.
                        <div className="group relative flex items-center gap-1 rounded-xl bg-brand-gradient text-primary-foreground shadow-soft transition-all duration-200 hover:shadow-md">
                          <Link
                            to={item.quickHref || item.children?.[0]?.href || "#"}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-l-xl py-2.5 pl-3 pr-9 text-sm font-semibold"
                          >
                            <item.icon className="h-5 w-5 shrink-0 transition-transform group-hover:scale-110 text-primary-foreground" />
                            <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title}</span>
                          </Link>
                          <CollapsibleTrigger
                            aria-label={`Toggle ${item.title} menu`}
                            className="flex items-center self-stretch rounded-r-xl px-2 hover:bg-primary-foreground/10"
                          >
                            <ChevronDown
                              className={cn(
                                "h-4 w-4 transition-transform duration-300 text-primary-foreground/80",
                                isExpanded(item.title) && "rotate-180 text-primary-foreground"
                              )}
                            />
                          </CollapsibleTrigger>
                        </div>
                      ) : (
                        <CollapsibleTrigger className="w-full">
                          <div
                            className={cn(
                              "group relative flex items-center gap-3 rounded-xl py-2.5 pl-3 pr-[4.25rem] text-left text-sm font-medium transition-all duration-200",
                              itemActive
                                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                                : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                            )}
                          >
                            {itemActive && (
                              <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-full bg-primary" />
                            )}
                            <item.icon
                              className={cn(
                                "h-5 w-5 shrink-0 transition-transform group-hover:scale-110",
                                item.color,
                              )}
                            />
                            <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title}</span>
                            <ChevronDown
                              className={cn(
                                "absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 transition-transform duration-300 text-sidebar-foreground/50",
                                isExpanded(item.title) && "rotate-180 text-sidebar-foreground"
                              )}
                            />
                          </div>
                        </CollapsibleTrigger>
                      )}
                      <CollapsibleContent className="relative pl-7 ml-3.5 mt-1 mb-1 border-l border-sidebar-border/80 space-y-0.5">
                        {/* Quick Action Button for Floor Inventory */}
                        {item.hasQuickAction && item.title === "Floor Inventory" && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsAddRawMaterialOpen(true);
                            }}
                            className="flex items-center gap-2 w-full rounded-lg px-3 py-1.5 text-sm transition-colors text-primary hover:bg-sidebar-accent font-medium"
                          >
                            <Plus className="h-4 w-4" />
                            Add Raw Material
                          </button>
                        )}
                        {item.children?.map((child, idx) =>
                          child.isHeader ? (
                            <div
                              key={`hdr-${child.title}-${idx}`}
                              className="px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40 select-none"
                            >
                              {child.title}
                            </div>
                          ) : (
                            <Link
                              key={child.title}
                              to={child.href}
                              state={child.state}
                              className={cn(
                                "relative block rounded-lg px-3 py-1.5 text-sm transition-all duration-200",
                                isActiveRoute(child.href) && !child.state
                                  ? "bg-primary/10 text-primary font-semibold ring-1 ring-inset ring-primary/15"
                                  : "text-sidebar-foreground/65 hover:text-sidebar-foreground hover:bg-sidebar-accent/70"
                              )}
                            >
                              {child.title}
                            </Link>
                          )
                        )}
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </div>
                </Fragment>
              );
            })}
          </div>
          )}
        </nav>

        {/* Footer */}
        <div className={cn("shrink-0 border-t border-sidebar-border bg-sidebar/80 pb-[calc(0.75rem_+_var(--safe-bottom))]", isRail ? "p-2 flex justify-center" : "p-3")}>
          {isRail ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Logout"
                  className="text-sidebar-foreground/70 hover:text-destructive hover:bg-destructive/10"
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">Logout</TooltipContent>
            </Tooltip>
          ) : (
            <Button
              variant="ghost"
              className="w-full justify-start text-sidebar-foreground/70 hover:text-destructive hover:bg-destructive/10"
            >
              <LogOut className="h-4 w-4 mr-3" />
              Logout
            </Button>
          )}
        </div>
      </aside>

      {/* Add Raw Material Dialog */}
      <AddRawMaterialDialog 
        open={isAddRawMaterialOpen} 
        onOpenChange={setIsAddRawMaterialOpen} 
      />
    </>
  );
}
