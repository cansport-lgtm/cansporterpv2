-- Targets and the pilot start date are data and are left as they are.
CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  RETURN public.performance_compute_attendance_scores(p_from, p_to)
       + public.performance_compute_kpi_scores(p_from, p_to);
END;
$$;
DROP FUNCTION IF EXISTS public.performance_sync_auto_actuals(date, date);
DELETE FROM public.performance_daily_tracking WHERE source <> 'manual';
ALTER TABLE public.performance_daily_tracking DROP COLUMN IF EXISTS source;
ALTER TABLE public.performance_monthly_kpis DROP COLUMN IF EXISTS data_source;
