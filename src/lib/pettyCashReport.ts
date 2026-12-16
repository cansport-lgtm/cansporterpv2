// Petty Cash daily report: Submit (handler) -> Verify (pettycash_verifier) -> Approve (super admin).
// The workflow lives in the pcr_* database functions; this file only holds labels and shared types.

export type ReportStatus = "draft" | "submitted" | "verified" | "approved" | "returned" | "legacy";

/** Statuses in which the day's entries are locked. */
export const LOCKED_STATUSES: ReportStatus[] = ["submitted", "verified", "approved"];

export const isLocked = (s?: string | null) => LOCKED_STATUSES.includes((s ?? "draft") as ReportStatus);

/** First day the workflow is tracked (earlier days keep the old behaviour). */
export const PCR_START_DATE = "2026-12-14";

export const REPORT_STATUS_UI: Record<ReportStatus, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "border-border bg-muted text-muted-foreground" },
  submitted: { label: "Awaiting verification", cls: "border-amber-300 bg-amber-50 text-amber-700" },
  verified: { label: "Awaiting approval", cls: "border-blue-300 bg-blue-50 text-blue-700" },
  approved: { label: "Approved", cls: "border-emerald-300 bg-emerald-50 text-emerald-700" },
  returned: { label: "Returned", cls: "border-red-300 bg-red-50 text-red-700" },
  legacy: { label: "Before workflow", cls: "border-border bg-muted text-muted-foreground" },
};

export type ReportLogRow = {
  id: string;
  action: "submit" | "verify" | "approve" | "return";
  from_status: string | null;
  to_status: string | null;
  actor_role: string | null;
  remarks: string | null;
  created_at: string;
  actor?: { full_name: string | null } | null;
};

export const ACTION_LABEL: Record<ReportLogRow["action"], string> = {
  submit: "Submitted for verification",
  verify: "Verified",
  approve: "Approved",
  return: "Returned to handler",
};

/** One day as returned by the pcr_days() database function. */
export type PcrDay = {
  report_date: string;
  is_active: boolean;
  report_status: ReportStatus | "none";
  submitted_at: string | null;
  verified_at: string | null;
  approved_at: string | null;
  total_expenses: number;
  total_receipts: number;
  entry_count: number;
};

export const inr = (n: number | string | null | undefined) => `₹${Number(n ?? 0).toLocaleString("en-IN")}`;
