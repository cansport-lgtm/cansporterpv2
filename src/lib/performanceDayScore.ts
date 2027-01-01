/** Combines one person's attendance and KPI rows for a day into one score. */

export interface DayPart {
  state: "scored" | "excluded" | "needs_review";
  achievement: number | string | null;
  weight?: number | string | null;
}

export interface DayScore {
  /** Percentage, or null when there is nothing to score. */
  score: number | null;
  /** Something is still missing, so the score can change. */
  incomplete: boolean;
  kpiEntered: number;
  kpiTotal: number;
}

export function dayScore(attendance: DayPart | undefined, kpis: DayPart[], attendanceWeight = 20): DayScore {
  const counted = kpis.filter((k) => Number(k.weight) > 0);
  const entered = counted.filter((k) => k.state === "scored");
  const result = { kpiEntered: entered.length, kpiTotal: counted.length };
  if (attendance?.state === "excluded") return { ...result, score: null, incomplete: false };

  const att = attendance?.state === "scored" ? Number(attendance.achievement) : null;
  // Absent is zero for the whole day: team-wide KPIs must not earn credit for someone who was away.
  if (att === 0) return { ...result, score: 0, incomplete: false };

  const weightSum = entered.reduce((s, k) => s + Number(k.weight), 0);
  const kpi = weightSum
    ? entered.reduce((s, k) => s + Number(k.weight) * Number(k.achievement), 0) / weightSum
    : null;

  let score: number | null = att ?? kpi;
  if (att !== null && kpi !== null) score = (att * attendanceWeight + kpi * (100 - attendanceWeight)) / 100;

  return {
    ...result,
    score: score === null ? null : Math.round(score * 10) / 10,
    incomplete: att === null || entered.length < counted.length,
  };
}
