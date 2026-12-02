import { getDay, parseISO } from "date-fns";

export interface OvertimeRow {
  target_date: string;
  overtime_amount: number | null;
}

export interface OvertimeAdjustment {
  /** Sunday / public-holiday dates that carry overtime */
  overtimeDays: number;
  /** Whole absent days covered by those overtime days */
  adjustedDays: number;
  /** Overtime rupees consumed by the adjustment (not paid as overtime) */
  adjustedAmount: number;
  /** Overtime rupees still payable after the adjustment */
  payableOvertime: number;
}

/**
 * Policy (salary-based labour only): overtime worked on a Sunday or public holiday first
 * covers full-day absences of the month. Each covered absence is paid as a worked day at the
 * daily rate (by the caller) and the overtime amount of that date is not paid again.
 * Only whole days are adjusted; half days are never touched.
 * Overtime days are consumed in date order; the remainder is paid as overtime.
 */
export function computeOvertimeAdjustment(
  rows: OvertimeRow[],
  holidaySet: Set<string>,
  fullDayAbsences: number,
  enabled: boolean,
): OvertimeAdjustment {
  const total = rows.reduce((s, r) => s + Number(r.overtime_amount || 0), 0);
  if (!enabled) return { overtimeDays: 0, adjustedDays: 0, adjustedAmount: 0, payableOvertime: total };

  const byDate = new Map<string, number>();
  rows.forEach((r) => {
    const amt = Number(r.overtime_amount || 0);
    if (amt <= 0) return;
    const date = r.target_date.slice(0, 10);
    if (getDay(parseISO(date)) !== 0 && !holidaySet.has(date)) return;
    byDate.set(date, (byDate.get(date) || 0) + amt);
  });

  const dates = [...byDate.keys()].sort();
  const adjustedDays = Math.min(dates.length, Math.max(0, Math.floor(fullDayAbsences)));
  const adjustedAmount = dates.slice(0, adjustedDays).reduce((s, d) => s + (byDate.get(d) || 0), 0);

  return {
    overtimeDays: dates.length,
    adjustedDays,
    adjustedAmount,
    payableOvertime: total - adjustedAmount,
  };
}
