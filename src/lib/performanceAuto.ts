import { supabase } from "@/integrations/supabase/client";

/** A month of one auto KPI, shaped like a monthly goal so the monthly screens can list both. */
export async function fetchAutoGoals(filter: { year: number; month?: number; employeeId?: string }) {
  let query = (supabase as any).from("performance_auto_monthly").select("*").eq("goal_year", filter.year);
  if (filter.month) query = query.eq("goal_month", filter.month);
  if (filter.employeeId) query = query.eq("employee_id", filter.employeeId);
  const { data, error } = await query.order("id");
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    ...r,
    weight: Number(r.weight),
    score: Number(r.score),
    status: "auto",
    employees: { employee_code: r.employee_code, full_name: r.full_name },
    performance_monthly_kpis: { code: r.kpi_code, name: r.kpi_name, weight: Number(r.weight), target_direction: "higher" },
  }));
}
