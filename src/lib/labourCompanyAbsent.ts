// Labour Company Absent (CA) requests (CA-…), Labour Productivity module.
//
// A worker absent on a day the company itself declared them absent is shown as
// "CA" instead of "A". A CA day is NOT paid (0, like an absence); only the
// status changes. A request is either a FULL day (no entry that day) or a HALF
// day (Company Half Day, CH): the worker has a half-day entry (6 MPH) and the
// company declared the other half absent. The missing half is not paid. Users with access raise a request for workers who were
// absent on a date; only a super admin approves. Approved rows are the CA
// records read by Attendance, Salary and the daily entry form.
//
// All writes go through SECURITY DEFINER functions that check roles in the
// database — see supabase/migrations/20261218100000_labour_company_absent.sql.

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { addDays, format, parseISO } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// The tables are not in the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const caDb = supabase as any;

export const COMPANY_ABSENT_ROUTE = "/labour/company-absent";

/** Roles that may raise a CA request. */
export const COMPANY_ABSENT_REQUEST_ROLES = [
  "super_admin",
  "admin",
  "manager",
  "supervisor",
  "operational_manager",
  "floor_incharge",
  "labour_productivity_approver",
  "labour_productivity_poster",
  "hr_manager",
] as const;
/** Only a super admin approves, rejects or revokes. */
export const COMPANY_ABSENT_APPROVE_ROLES = ["super_admin"] as const;

export type CompanyAbsentDayPart = "full" | "half";
export type CompanyAbsentStatus = "pending" | "approved" | "rejected" | "cancelled" | "revoked";

export interface CompanyAbsentRequest {
  id: string;
  request_number: string;
  employee_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  department_id: string | null;
  department_name: string | null;
  absent_date: string;
  reason: string;
  day_part: CompanyAbsentDayPart;
  status: CompanyAbsentStatus;
  requested_by: string | null;
  requested_by_name: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CompanyAbsentCandidate {
  employee_id: string;
  employee_code: string;
  full_name: string;
  department_id: string | null;
  department_name: string | null;
}

export const STATUS_LABEL: Record<CompanyAbsentStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  revoked: "Revoked",
};

export const STATUS_CLASS: Record<CompanyAbsentStatus, string> = {
  pending: "bg-amber-500 text-white",
  approved: "bg-green-600 text-white",
  rejected: "bg-red-600 text-white",
  cancelled: "bg-slate-500 text-white",
  revoked: "bg-purple-600 text-white",
};

export const DAY_PART_LABEL: Record<CompanyAbsentDayPart, string> = {
  full: "Full day (CA)",
  half: "Half day (CH)",
};

/** Cell style for a CA day on the attendance sheet. */
export const CA_CELL_CLASS = "bg-blue-500/20 text-blue-600";

export const COMPANY_ABSENT_KEY = "labour-company-absent";
export const COMPANY_ABSENT_CANDIDATES_KEY = "labour-company-absent-candidates";
export const COMPANY_ABSENT_APPROVED_KEY = "labour-company-absent-approved";

export const useCompanyAbsentAccess = () => {
  const { roles } = useAuth();
  const names = roles.map((r) => r.role as string);
  const has = (list: readonly string[]) => list.some((r) => names.includes(r));
  return {
    isSuperAdmin: names.includes("super_admin"),
    canRequest: has(COMPANY_ABSENT_REQUEST_ROLES),
    canApprove: has(COMPANY_ABSENT_APPROVE_ROLES),
  };
};

/** Workers that can be put forward as CA on a date (same rules the database enforces). */
export const useCompanyAbsentCandidates = (
  date: string,
  departmentId: string | null,
  dayPart: CompanyAbsentDayPart = "full",
) =>
  useQuery({
    queryKey: [COMPANY_ABSENT_CANDIDATES_KEY, date, departmentId, dayPart],
    enabled: Boolean(date),
    queryFn: async () => {
      const { data, error } = await caDb.rpc("labour_company_absent_candidates", {
        p_date: date,
        p_department_id: departmentId,
        p_day_part: dayPart,
      });
      if (error) throw error;
      return (data || []) as CompanyAbsentCandidate[];
    },
  });

export const useCompanyAbsentRequests = () =>
  useQuery({
    queryKey: [COMPANY_ABSENT_KEY],
    queryFn: async () => {
      const { data, error } = await caDb
        .from("labour_company_absent_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data || []) as CompanyAbsentRequest[];
    },
  });

/**
 * Approved CA days in a date range, keyed "employeeId|yyyy-MM-dd" → request number.
 * (Same key shape as the gate-pass half-day marks.) `dayPart` picks the full-day
 * CA days (default) or the Company Half Days (CH).
 */
export const useCompanyAbsentDays = (start: string, end: string, dayPart: CompanyAbsentDayPart = "full") => {
  const query = useQuery({
    queryKey: [COMPANY_ABSENT_APPROVED_KEY, start, end, dayPart],
    enabled: Boolean(start && end),
    queryFn: async () => {
      const PAGE = 1000;
      const all: Pick<CompanyAbsentRequest, "employee_id" | "absent_date" | "request_number">[] = [];
      for (let from = 0; from < 50 * PAGE; from += PAGE) {
        const { data, error } = await caDb
          .from("labour_company_absent_requests")
          .select("employee_id, absent_date, request_number")
          .eq("status", "approved")
          .eq("day_part", dayPart)
          .gte("absent_date", start)
          .lte("absent_date", end)
          .order("absent_date", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        all.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
      return all;
    },
  });
  return useMemo(() => {
    const map = new Map<string, string>();
    (query.data || []).forEach((r) => {
      if (r.employee_id) map.set(`${r.employee_id}|${r.absent_date}`, r.request_number);
    });
    return map;
  }, [query.data]);
};

/** Raise CA requests for several workers on one date. Returns how many were raised. */
export const submitCompanyAbsentRequest = async (
  employeeIds: string[],
  date: string,
  reason: string,
  dayPart: CompanyAbsentDayPart = "full",
): Promise<number> => {
  const { data, error } = await caDb.rpc("labour_company_absent_request", {
    p_employee_ids: employeeIds,
    p_date: date,
    p_reason: reason,
    p_day_part: dayPart,
  });
  if (error) throw error;
  return data as number;
};

export const reviewCompanyAbsentRequest = async (id: string, approve: boolean, notes?: string): Promise<string> => {
  const { data, error } = await caDb.rpc("labour_company_absent_review", {
    p_id: id,
    p_approve: approve,
    p_notes: notes?.trim() || null,
  });
  if (error) throw error;
  return data as string;
};

export const cancelCompanyAbsentRequest = async (id: string, reason?: string): Promise<void> => {
  const { error } = await caDb.rpc("labour_company_absent_cancel", { p_id: id, p_reason: reason?.trim() || null });
  if (error) throw error;
};

export const revokeCompanyAbsent = async (id: string, reason: string): Promise<void> => {
  const { error } = await caDb.rpc("labour_company_absent_revoke", { p_id: id, p_reason: reason.trim() });
  if (error) throw error;
};

/**
 * Paid-Sunday rule: a CA day counts as attended for the "worked the working day
 * before AND after" check, so a CA on the Saturday / Monday keeps the Sunday paid.
 * Returns the set of worked dates plus the CA dates of one worker.
 */
export const withCompanyAbsentDates = (workedDates: Set<string>, caDates: Iterable<string>): Set<string> => {
  const merged = new Set(workedDates);
  for (const d of caDates) merged.add(d);
  return merged;
};

/** "yyyy-MM-dd" one day earlier / later, to widen a salary month for the Sunday check. */
export const shiftDateKey = (dateKey: string, days: number): string => format(addDays(parseISO(dateKey), days), "yyyy-MM-dd");
