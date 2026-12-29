/**
 * Paid leave quota rule shared by HR > Leave Requests and the profile balance card.
 * Permanent employees earn 1 leave per month; probation employees get none.
 * A quota a super admin typed in (allocation_is_manual) replaces the monthly figure.
 * The allocation saved on the balance record is otherwise ignored, because it is only
 * a snapshot of the month in which the record was last written.
 */
export type LeaveQuotaType = "full_day" | "half_day";

export function accruedLeaveQuota(year: number, today = new Date()): number {
  return year === today.getFullYear() ? today.getMonth() + 1 : 12;
}

export function leaveAllocation({
  quotaType,
  employmentCategory,
  year,
  record,
  today,
}: {
  quotaType: LeaveQuotaType;
  employmentCategory?: string | null;
  year: number;
  record?: any;
  today?: Date;
}): number {
  if (employmentCategory === "probation") return 0;
  if (record?.allocation_is_manual) {
    return Number((quotaType === "full_day" ? record.total_allocated : record.half_day_allocated) ?? 0);
  }
  return accruedLeaveQuota(year, today);
}
