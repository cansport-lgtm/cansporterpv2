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

interface StoredGoal {
  target_value?: Num;
  weight?: Num;
  actual_value?: Num;
  daily_achievement?: Num;
  performance_monthly_kpis?: { weight?: Num; target_direction?: string | null } | null;
}

/** The fields to save when a goal's target or weight changes, so the stored score never goes stale. */
export function rescoreGoal(goal: StoredGoal, target: number, weight: number) {
  // The average of daily scores was measured against the old target, so a new target drops it.
  const dailyAchievement = toNumber(goal.target_value) === target ? toNumber(goal.daily_achievement) : null;
  const ratio = monthAchievement(
    { daily_achievement: dailyAchievement, actual_value: goal.actual_value, target_value: target },
    goal.performance_monthly_kpis?.target_direction,
  );
  return {
    target_value: target,
    weight,
    daily_achievement: dailyAchievement,
    score: ratio === null ? null : Math.round(ratio * weight * 100) / 100,
  };
}

/**
 * What saving the Assign KPIs box changes: new KPIs to add, changed ones to update and
 * unticked ones to remove. Goals left as they were are not touched, and closed goals never are.
 */
export function planAssignment<G extends StoredGoal & { id: string; kpi_id: string; status: string }>(
  existing: G[],
  selected: Record<string, { checked: boolean; target: string; weight: string }>,
  kpis: { id: string; target_direction?: string | null }[],
) {
  const added: { kpi_id: string; target_value: number; weight: number }[] = [];
  const changed: { id: string; values: ReturnType<typeof rescoreGoal> }[] = [];
  const removed: G[] = [];

  for (const [kpiId, choice] of Object.entries(selected)) {
    const goal = existing.find((g) => g.kpi_id === kpiId);
    if (goal?.status === "closed") continue;
    if (!choice.checked) {
      if (goal) removed.push(goal);
      continue;
    }
    const target = parseFloat(choice.target);
    const lowerIsBetter = kpis.find((k) => k.id === kpiId)?.target_direction === "lower";
    if (!(lowerIsBetter ? target >= 0 : target > 0)) continue;
    const weight = parseFloat(choice.weight) || 0;

    if (!goal) added.push({ kpi_id: kpiId, target_value: target, weight });
    else if (target !== toNumber(goal.target_value) || weight !== goalWeight(goal)) {
      changed.push({ id: goal.id, values: rescoreGoal(goal, target, weight) });
    }
  }
  return { added, changed, removed };
}
