-- Restores the functions and reactivates the manual KPI. The removed December
-- draft goal (Arsalan, QA Total Inspections, target 250, weight 15) has to be
-- assigned again, and the team-total auto-fill re-applied from 20270114100000.
CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  RETURN public.performance_compute_attendance_scores(p_from, p_to)
       + public.performance_compute_kpi_scores(p_from, p_to);
END;
$$;
DROP VIEW IF EXISTS public.performance_auto_monthly;
DROP FUNCTION IF EXISTS public.performance_compute_auto_scores(date, date);
DELETE FROM public.performance_daily_scores WHERE auto_kpi_id IS NOT NULL;
ALTER TABLE public.performance_daily_scores DROP COLUMN IF EXISTS auto_kpi_id;
DROP TABLE IF EXISTS public.performance_auto_assignments;
DROP TABLE IF EXISTS public.performance_auto_kpis;
UPDATE public.performance_monthly_kpis SET is_active = true WHERE code = 'ARL-02-JUNE';
