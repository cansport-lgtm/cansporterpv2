import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { ScoreAcknowledgementGate } from '@/components/performance/ScoreAcknowledgementGate';
import { Loader2, Factory } from 'lucide-react';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredModule?: string;
  requiredPermission?: 'view' | 'create' | 'edit' | 'delete' | 'approve';
  requiredRole?: string;
  // Any-of role list: the user needs at least ONE of these roles. Unlike
  // requiredRole (exact single role), this suits pages shared by a manager
  // role and super_admin, e.g. requiredRoles={["accounting_manager", "super_admin"]}.
  requiredRoles?: string[];
}

export function ProtectedRoute({
  children,
  requiredModule,
  requiredPermission = 'view',
  requiredRole,
  requiredRoles
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, hasModulePermission, roles, canAccessModule, canAccessRoute } = useAuth();
  const location = useLocation();

  const moduleFromPath = (() => {
    if (location.pathname === '/') return 'dashboard';

    const firstSegment = location.pathname.split('/').filter(Boolean)[0];
    switch (firstSegment) {
      case 'production':
        return 'production';
      case 'qa':
        return 'qa';
      case 'hr':
        return 'hr';
      case 'performance':
        return 'performance';
      case 'maintenance':
        return 'maintenance';
      case 'sales':
        return 'sales';
      case 'purchase':
        return 'purchase';
      case 'master':
        return 'master_data';
      case 'settings':
        return 'settings';
      case 'labour':
        return 'labour';
      case 'domestic':
        return 'domestic';
      case 'export':
        return 'export';
      case 'expenses':
        return 'expenses';
      case 'floor-inventory':
        return 'floor_inventory';
      case 'fixed-assets':
        return 'fixed_assets';
      case 'planning':
        return 'planning';
      case 'inventory':
        return 'inventory';
       case 'consumption':
         return 'material_consumption';
      case 'five-s':
        return 'five_s';
      case 'quality-score':
        return 'quality_score';
      case 'hourly-production':
        return 'hourly_production';
      case 'online-sales':
        return 'online_sales';
      case 'finance':
        return 'finance';
      case 'accounting':
        return 'accounting';
      case 'projects':
        return 'projects';
      case 'rd':
        return 'rd';
      case 'six-sigma':
        return 'six_sigma';
      case 'machine-monitor':
        return 'machine_monitor';
      case 'gate-pass':
        return 'gate_pass';
      case 'store-pass':
        return 'store_pass';
      case 'facilities':
        return 'facilities';
      case 'dispatch-planner':
        return 'dispatch_planner';
      case 'crm':
        return 'crm';
      case 'marketing':
        return 'marketing';
      case 'distributor':
        return 'distributor';
      default:
        return undefined;
    }
  })();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <div className="flex items-center justify-center gap-3">
            <div className="p-3 bg-primary rounded-xl">
              <Factory className="h-8 w-8 text-primary-foreground" />
            </div>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Loading...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Check route-level restrictions first (for roles like order_management and floor_incharge)
  if (!canAccessRoute(location.pathname)) {
    // For order management, hard-redirect back to Production Orders (no other pages allowed)
    if (
      roles.some((r) => r.role === 'order_management') &&
      location.pathname !== '/production/orders'
    ) {
      return <Navigate to="/production/orders" replace />;
    }

    // For floor incharge, hard-redirect back to Labour Productivity Entry if not on an allowed page
    if (
      roles.some((r) => r.role === 'floor_incharge') &&
      location.pathname !== '/labour/entry' &&
      location.pathname !== '/labour/todays-target'
    ) {
      return <Navigate to="/labour/entry" replace />;
    }

    // For private label distributor, redirect back to sales dashboard if accessing unauthorized page
    if (roles.some((r) => r.role === 'private_label_distributor')) {
      const allowedPaths = ['/sales/dashboard', '/sales/orders', '/sales/dispatch', '/sales/customers', '/sales/customer-logos', '/sales/visit-dashboard'];
      const isAllowed = allowedPaths.some(p => location.pathname === p || location.pathname.startsWith(p + '/'));
      if (!isAllowed) {
        return <Navigate to="/sales/dashboard" replace />;
      }
    }

    // For logo designer, the only page is the Customer Logo Portal
    if (roles.some((r) => (r.role as string) === 'private_label_logo_designer')) {
      return <Navigate to="/sales/customer-logos" replace />;
    }

    // For pettycash handler, redirect back to petty cash page if accessing unauthorized page
    if (roles.some((r) => r.role === 'pettycash_handler')) {
      if (location.pathname !== '/expenses/petty-cash' && location.pathname !== '/expenses/freight-vouchers' && location.pathname !== '/expenses/freight-matching') {
        return <Navigate to="/expenses/petty-cash" replace />;
      }
    }

    // For pettycash verifier, only petty cash (view) and the review queue
    if (roles.some((r) => (r.role as string) === 'pettycash_verifier')) {
      if (location.pathname !== '/expenses/petty-cash' && location.pathname !== '/expenses/petty-cash-review') {
        return <Navigate to="/expenses/petty-cash-review" replace />;
      }
    }

    // For store operator, redirect back to stock closing page if accessing unauthorized page
    if (roles.some((r) => (r.role as string) === 'store_operator')) {
      if (
        location.pathname !== '/consumption/stock-closing' &&
        location.pathname !== '/consumption/reorder-requirement' &&
        location.pathname !== '/purchase/material-shortages' &&
        !location.pathname.startsWith('/purchase/gate-inward')
      ) {
        return <Navigate to="/consumption/stock-closing" replace />;
      }
    }

    // For dispatch operator, redirect back to the domestic dispatch page if accessing
    // any unauthorized page (keeps them away from pricing pages entirely)
    if (roles.some((r) => (r.role as string) === 'dispatch_operator')) {
      if (location.pathname !== '/domestic/dispatch') {
        return <Navigate to="/domestic/dispatch" replace />;
      }
    }

    // For sales order manager, redirect back to the sales orders page when accessing
    // a page outside their allowed set (products, invoices, pricing, etc.)
    if (roles.some((r) => (r.role as string) === 'sales_order_manager')) {
      if (location.pathname !== '/domestic/orders') {
        return <Navigate to="/domestic/orders" replace />;
      }
    }

    // For production operator, redirect to the daily entry page when accessing a page
    // outside the Production / Planning modules.
    if (roles.some((r) => (r.role as string) === 'production_operator')) {
      return <Navigate to="/production/daily-entry" replace />;
    }

    // For purchase QC inspector, redirect back to the Quality Inspection page when
    // accessing anything outside it (keeps them away from every pricing page).
    if (roles.some((r) => (r.role as string) === 'purchase_qc_inspector')) {
      if (location.pathname !== '/purchase/qc') {
        return <Navigate to="/purchase/qc" replace />;
      }
    }

    // For QA inspector, redirect back to the inspection entry form when accessing
    // anything outside it (no dashboard or any other QA page).
    if (roles.some((r) => (r.role as string) === 'qa_inspector')) {
      if (location.pathname !== '/qa/operator-inspection') {
        return <Navigate to="/qa/operator-inspection" replace />;
      }
    }

    // For gate security, redirect back to the Gate Check page when accessing
    // anything outside it.
    if (roles.some((r) => (r.role as string) === 'gate_security')) {
      if (location.pathname !== '/gate-pass/check' && !location.pathname.startsWith('/gate-pass/inward')) {
        return <Navigate to="/gate-pass/check" replace />;
      }
    }

    // Inventory audit officer: only the Daily Closing Report page (Audit tab).
    if (roles.some((r) => (r.role as string) === 'inventory_audit_officer')
        && !roles.some((r) => (r.role as string) === 'closing_data_poster')) {
      if (location.pathname !== '/planning/closing-report') {
        return <Navigate to="/planning/closing-report?tab=audit" replace />;
      }
    }

    // For closing data poster, redirect to the Planning Daily Stock Closing page when
    // accessing anything outside their stock-closing, reorder requirement and company job order pages.
    if (roles.some((r) => (r.role as string) === 'closing_data_poster')) {
      const allowed = [
        '/planning/stock-closing',
        '/planning/closing-report',
        '/planning/company-job-orders',
        '/consumption/stock-closing',
        '/consumption/reorder-requirement',
      ];
      if (!allowed.includes(location.pathname)) {
        return <Navigate to="/planning/stock-closing" replace />;
      }
    }

    // Distributor Sales can ONLY make sales orders — send them back to the orders page
    // whenever they land anywhere else (route whitelist enforced in AuthContext).
    if (roles.some((r) => (r.role as string) === 'distributor_sales')) {
      if (location.pathname !== '/distributor/orders') {
        return <Navigate to="/distributor/orders" replace />;
      }
    }

    // For the other distributor roles (manager / admin), redirect back to the distributor
    // dashboard when accessing a page outside their allowed set.
    else if (roles.some((r) => ['distributor_manager', 'distributor_admin'].includes(r.role as string))) {
      if (location.pathname !== '/distributor/dashboard') {
        return <Navigate to="/distributor/dashboard" replace />;
      }
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            You don't have permission to access this page.
          </p>
        </div>
      </div>
    );
  }

  // Enforce module access for restricted roles (e.g., qa_manager / operational_manager)
  if (moduleFromPath && !canAccessModule(moduleFromPath)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            You don't have permission to access this module.
          </p>
        </div>
      </div>
    );
  }

  // Check required role list (any-of) if specified
  if (requiredRoles?.length && !roles.some(r => requiredRoles.includes(r.role as string))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            You don't have permission to access this page.
          </p>
        </div>
      </div>
    );
  }

  // Check required role if specified
  if (requiredRole && !roles.some(r => r.role === requiredRole)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            You don't have permission to access this page.
          </p>
        </div>
      </div>
    );
  }

  // Check module permission if required
  if (requiredModule && !hasModulePermission(requiredModule, requiredPermission)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Access Denied</h1>
          <p className="text-muted-foreground">
            You don't have permission to access this module.
          </p>
        </div>
      </div>
    );
  }

  return <ScoreAcknowledgementGate>{children}</ScoreAcknowledgementGate>;
}
