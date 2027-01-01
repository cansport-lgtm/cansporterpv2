/** Shared scoring rules for the Performance module. */

export type TargetDirection = "higher" | "lower" | "exact";

type Num = number | string | null | undefined;

const toNumber = (value: Num): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * Share of the target that was met, from 0 to 1.
 * Returns null when it cannot be scored (no actual entered, or no usable target),
 * so a blank is never mistaken for a zero.
 */
export function achievement(actual: Num, target: Num, direction?: string | null): number | null {
  const a = toNumber(actual);
  const t = toNumber(target);
  if (a === null || t === null) return null;

  if (direction === "lower") {
    if (a <= t) return 1;
    return Math.max(t / a, 0); // a > t; a zero target gives 0
  }
  if (direction === "exact") return a === t ? 1 : 0;

  if (t <= 0) return null;
  return Math.min(Math.max(a / t, 0), 1);
}

/** Points earned out of `weight`, rounded to 2 decimals. Null when not scored. */
export function goalScore(actual: Num, target: Num, weight: Num, direction?: string | null): number | null {
  const ratio = achievement(actual, target, direction);
  if (ratio === null) return null;
  return Math.round(ratio * (toNumber(weight) ?? 0) * 100) / 100;
}

/** The weight on the assigned goal wins over the KPI master's default. */
export function goalWeight(goal: { weight?: Num; performance_monthly_kpis?: { weight?: Num } | null }): number {
  return toNumber(goal.weight) ?? toNumber(goal.performance_monthly_kpis?.weight) ?? 0;
}

/** Mean of the daily scores (each capped), 0 to 1. Blank days are left out. */
export function averageAchievement(actuals: Num[], target: Num, direction?: string | null): number | null {
  const ratios = actuals
    .map((a) => achievement(a, target, direction))
    .filter((r): r is number => r !== null);
  return ratios.length ? ratios.reduce((s, r) => s + r, 0) / ratios.length : null;
}

/** A goal's month result: the average of its daily scores if posted, else actual against target. */
export function monthAchievement(
  goal: { daily_achievement?: Num; actual_value?: Num; target_value?: Num },
  direction?: string | null,
): number | null {
  const daily = toNumber(goal.daily_achievement);
  return daily === null ? achievement(goal.actual_value, goal.target_value, direction) : daily / 100;
}
