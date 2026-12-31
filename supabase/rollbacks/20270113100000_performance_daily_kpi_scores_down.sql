DROP FUNCTION IF EXISTS public.performance_compute_daily_scores(date, date);
ALTER FUNCTION public.performance_compute_attendance_scores(date, date)
  RENAME TO performance_compute_daily_scores;
DROP FUNCTION IF EXISTS public.performance_compute_kpi_scores(date, date);
DROP FUNCTION IF EXISTS public.performance_achievement(numeric, numeric, text);
DELETE FROM public.performance_daily_scores WHERE kpi_id IS NOT NULL;
ALTER TABLE public.performance_daily_scores
  DROP COLUMN IF EXISTS kpi_id, DROP COLUMN IF EXISTS target,
  DROP COLUMN IF EXISTS actual, DROP COLUMN IF EXISTS weight;
DROP TABLE IF EXISTS public.performance_daily_kpi_pilot;
