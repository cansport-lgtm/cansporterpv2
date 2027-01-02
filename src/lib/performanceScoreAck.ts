import { supabase } from "@/integrations/supabase/client";
import { dayScore, type DayPart, type DayScore } from "@/lib/performanceDayScore";

// The acknowledgement tables and functions are not in the generated types yet.
const db = supabase as any;

export interface ScoreLine extends DayPart {
  source: string;
  name: string;
  reason: string;
  target: number | null;
  actual: number | null;
  check_in: string | null;
  check_out: string | null;
}

export interface PendingDay {
  score_date: string;
  /** False while attendance is still under review. */
  ready: boolean;
  attendance_weight: number;
  lines: ScoreLine[];
}

export interface Acknowledgement {
  employee_id: string;
  score_date: string;
  attendance_weight: number;
  lines: ScoreLine[];
  remark: string | null;
  acknowledged_at: string;
}

export const scoreOfLines = (lines: ScoreLine[], attendanceWeight: number): DayScore =>
  dayScore(
    lines.find((l) => l.source === "attendance"),
    lines.filter((l) => l.source !== "attendance"),
    Number(attendanceWeight),
  );

export async function fetchPendingScores(): Promise<PendingDay[]> {
  const { data, error } = await db.rpc("performance_my_pending_scores");
  if (error) throw error;
  return data ?? [];
}

export async function acknowledgeScores(dates: string[], remark: string): Promise<void> {
  const { error } = await db.rpc("performance_acknowledge_scores", { p_dates: dates, p_remark: remark });
  if (error) throw error;
}
