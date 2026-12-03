// Labour overtime cases (OT-…), Labour Productivity module.
//
// The HR manager submits overtime for a worker on a Sunday or a public holiday;
// a super admin approves or rejects it. Only approved cases reach Labour Salary.
// Amount = hours × (daily rate / 11) × 1.5, fixed at submission.
//
// All writes go through SECURITY DEFINER functions that check roles in the
// database — see supabase/migrations/20261208100000_labour_overtime_cases.sql.

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// The tables are not in the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const otDb = supabase as any;

export const OVERTIME_ROUTE = "/labour/overtime";
export const OVERTIME_APPROVALS_ROUTE = "/labour/overtime/approvals";

export const OVERTIME_SUBMIT_ROLES = ["super_admin", "hr_manager"] as const;
export const OVERTIME_APPROVE_ROLES = ["super_admin"] as const;

export type OvertimeStatus = "pending" | "approved" | "rejected" | "cancelled";
export type OvertimeDayKind = "sunday" | "public_holiday";

export interface OvertimeCase {
  id: string;
  case_number: string;
  employee_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  employee_type: string | null;
  overtime_date: string;
  day_kind: OvertimeDayKind;
  holiday_name: string | null;
  hours: number;
  daily_rate: number;
  hourly_rate: number;
  multiplier: number;
  amount: number;
  reason: string;
  status: OvertimeStatus;
  submitted_by: string | null;
  submitted_by_name: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface OvertimeQuote {
  day_kind: OvertimeDayKind;
  holiday_name: string | null;
  daily_rate: number;
  hourly_rate: number;
  multiplier: number;
  amount: number | null;
}

export const STATUS_LABEL: Record<OvertimeStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const STATUS_CLASS: Record<OvertimeStatus, string> = {
  pending: "bg-amber-500 text-white",
  approved: "bg-green-600 text-white",
  rejected: "bg-red-600 text-white",
  cancelled: "bg-slate-500 text-white",
};

export const dayKindLabel = (k: OvertimeDayKind | string | null | undefined): string =>
  k === "sunday" ? "Sunday" : k === "public_holiday" ? "Public holiday" : k || "-";

export const OVERTIME_CASES_KEY = "labour-overtime-cases";

export const useOvertimeAccess = () => {
  const { roles } = useAuth();
  const names = roles.map((r) => r.role as string);
  const has = (list: readonly string[]) => list.some((r) => names.includes(r));
  return {
    isSuperAdmin: names.includes("super_admin"),
    canSubmit: has(OVERTIME_SUBMIT_ROLES),
    canApprove: has(OVERTIME_APPROVE_ROLES),
  };
};

/** Price a case (also validates that the date is a Sunday or a public holiday). */
export const quoteOvertime = async (employeeId: string, date: string, hours: number | null): Promise<OvertimeQuote> => {
  const { data, error } = await otDb.rpc("labour_overtime_quote", {
    p_employee_id: employeeId,
    p_date: date,
    p_hours: hours,
  });
  if (error) throw error;
  return data as OvertimeQuote;
};

export const submitOvertimeCase = async (
  employeeId: string,
  date: string,
  hours: number,
  reason: string,
): Promise<string> => {
  const { data, error } = await otDb.rpc("labour_overtime_submit", {
    p_employee_id: employeeId,
    p_date: date,
    p_hours: hours,
    p_reason: reason,
  });
  if (error) throw error;
  return data as string;
};

export const reviewOvertimeCase = async (id: string, approve: boolean, notes?: string): Promise<string> => {
  const { data, error } = await otDb.rpc("labour_overtime_review", {
    p_id: id,
    p_approve: approve,
    p_notes: notes?.trim() || null,
  });
  if (error) throw error;
  return data as string;
};

export const cancelOvertimeCase = async (id: string, reason?: string): Promise<void> => {
  const { error } = await otDb.rpc("labour_overtime_cancel", { p_id: id, p_reason: reason?.trim() || null });
  if (error) throw error;
};

export const useOvertimeCases = () =>
  useQuery({
    queryKey: [OVERTIME_CASES_KEY],
    queryFn: async () => {
      const { data, error } = await otDb
        .from("labour_overtime_cases")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(5000);
      if (error) throw error;
      return (data || []) as OvertimeCase[];
    },
  });

/** Approved cases in a date range, for Labour Salary. */
export const useApprovedOvertime = (from: string, to: string) =>
  useQuery({
    queryKey: [OVERTIME_CASES_KEY, "approved", from, to],
    queryFn: async () => {
      const { data, error } = await otDb
        .from("labour_overtime_cases")
        .select("id, employee_id, overtime_date, amount")
        .eq("status", "approved")
        .gte("overtime_date", from)
        .lte("overtime_date", to);
      if (error) throw error;
      return (data || []) as Array<{ id: string; employee_id: string; overtime_date: string; amount: number }>;
    },
  });

export const fmtRs = (n: number | null | undefined) => `Rs. ${Math.round(Number(n || 0)).toLocaleString()}`;
