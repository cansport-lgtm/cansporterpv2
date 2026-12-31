-- ============================================================================
-- Performance: daily KPI scores, piloted on one employee.
--
-- For people listed in performance_daily_kpi_pilot, each monthly goal gets a
-- row per working day, scored from Daily Tracking. A KPI with no entry is kept
-- as 'needs_review' (shown as not entered), not as zero.
-- Sundays, holidays and leave days (as decided by attendance) have no KPI rows.
--
-- Rollback: supabase/rollbacks/20270113100000_performance_daily_kpi_scores_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.performance_daily_kpi_pilot (
  employee_id uuid PRIMARY KEY REFERENCES public.employees(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  attendance_weight numeric NOT NULL DEFAULT 20 CHECK (attendance_weight BETWEEN 0 AND 100)
);
ALTER TABLE public.performance_daily_kpi_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.performance_daily_kpi_pilot FROM anon, authenticated;
GRANT SELECT ON public.performance_daily_kpi_pilot TO anon, authenticated;
GRANT ALL ON public.performance_daily_kpi_pilot TO service_role;
DROP POLICY IF EXISTS "performance_daily_kpi_pilot_read" ON public.performance_daily_kpi_pilot;
CREATE POLICY "performance_daily_kpi_pilot_read" ON public.performance_daily_kpi_pilot
  FOR SELECT TO anon, authenticated USING (true);

ALTER TABLE public.performance_daily_scores
  ADD COLUMN IF NOT EXISTS kpi_id uuid REFERENCES public.performance_monthly_kpis(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS target numeric,
  ADD COLUMN IF NOT EXISTS actual numeric,
  ADD COLUMN IF NOT EXISTS weight numeric;

-- Same rule as src/lib/performanceScoring.ts, as a percentage.
CREATE OR REPLACE FUNCTION public.performance_achievement(p_actual numeric, p_target numeric, p_direction text)
RETURNS numeric LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_actual IS NULL OR p_target IS NULL THEN NULL
    WHEN p_direction = 'lower' THEN
      CASE WHEN p_actual <= p_target THEN 100
           ELSE round(GREATEST(p_target / p_actual, 0) * 100, 2) END
    WHEN p_target <= 0 THEN NULL
    ELSE round(LEAST(GREATEST(p_actual / p_target, 0), 1) * 100, 2)
  END
$$;

CREATE OR REPLACE FUNCTION public.performance_compute_kpi_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_to date := LEAST(p_to, (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
  v_rows integer := 0;
BEGIN
  -- Rebuilt each time so removed goals disappear. Salary-locked months are kept.
  DELETE FROM public.performance_daily_scores s
   WHERE s.kpi_id IS NOT NULL AND s.score_date BETWEEN p_from AND v_to
     AND NOT EXISTS (SELECT 1 FROM public.salary_locks k
                      WHERE k.module = 'hr'
                        AND k.lock_year = extract(year FROM s.score_date)::int
                        AND k.lock_month = extract(month FROM s.score_date)::int);

  INSERT INTO public.performance_daily_scores
         (employee_id, score_date, source, kpi_id, state, achievement, reason, target, actual, weight)
  SELECT p.employee_id, d::date, 'kpi:' || g.kpi_id, g.kpi_id,
         CASE WHEN r.pct IS NULL THEN 'needs_review' ELSE 'scored' END,
         r.pct,
         CASE WHEN t.actual_value IS NULL THEN 'Not entered'
              WHEN r.pct IS NULL THEN 'No usable target'
              ELSE 'Daily tracking' END,
         g.target_value, t.actual_value, COALESCE(g.weight, k.weight, 0)
    FROM public.performance_daily_kpi_pilot p
    JOIN public.employees e ON e.id = p.employee_id AND e.is_active
   CROSS JOIN LATERAL generate_series(GREATEST(p_from, p.start_date), v_to, interval '1 day') d
    JOIN public.performance_monthly_goals g
      ON g.employee_id = p.employee_id
     AND g.goal_year = extract(year FROM d)::int AND g.goal_month = extract(month FROM d)::int
    JOIN public.performance_monthly_kpis k ON k.id = g.kpi_id
    LEFT JOIN public.performance_daily_tracking t
      ON t.employee_id = p.employee_id AND t.kpi_id = g.kpi_id AND t.tracking_date = d::date
   CROSS JOIN LATERAL (
     SELECT public.performance_achievement(t.actual_value, g.target_value, k.target_direction) AS pct
   ) r
   WHERE EXISTS (SELECT 1 FROM public.performance_daily_scores a
                  WHERE a.employee_id = p.employee_id AND a.score_date = d::date
                    AND a.source = 'attendance' AND a.state <> 'excluded')
  ON CONFLICT (employee_id, score_date, source) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.performance_compute_kpi_scores(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.performance_compute_kpi_scores(date, date) TO service_role;

-- The nightly job and the app keep calling the same name, which now does both.
DO $$
BEGIN
  IF to_regprocedure('public.performance_compute_attendance_scores(date, date)') IS NULL THEN
    ALTER FUNCTION public.performance_compute_daily_scores(date, date)
      RENAME TO performance_compute_attendance_scores;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_rows integer;
BEGIN
  v_rows := public.performance_compute_attendance_scores(p_from, p_to);
  RETURN v_rows + public.performance_compute_kpi_scores(p_from, p_to);
END;
$$;
REVOKE ALL ON FUNCTION public.performance_compute_daily_scores(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.performance_compute_daily_scores(date, date) TO anon, authenticated, service_role;

INSERT INTO public.performance_daily_kpi_pilot (employee_id, start_date)
SELECT id, date '2027-01-01' FROM public.employees WHERE full_name = 'Arsalan Ahmed' AND is_active
ON CONFLICT (employee_id) DO NOTHING;
