-- ============================================================================
-- Performance: a KPI can fill itself from the QA module.
--
-- For KPIs with data_source 'qa_inspections_team', the day's total of QA
-- inspections is written into Daily Tracking for everyone who has that KPI as a
-- goal, so scores, averages and reports use it with no typing. Sundays and
-- public holidays are left blank, and so is a day with no inspections at all
-- (it shows as not entered rather than scoring zero).
--
-- Rollback: supabase/rollbacks/20270114100000_performance_qa_inspection_source_down.sql
-- ============================================================================

ALTER TABLE public.performance_monthly_kpis
  ADD COLUMN IF NOT EXISTS data_source text NOT NULL DEFAULT 'manual'
  CHECK (data_source IN ('manual', 'qa_inspections_team'));

ALTER TABLE public.performance_daily_tracking
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';

CREATE OR REPLACE FUNCTION public.performance_sync_auto_actuals(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := GREATEST(p_from, date '2026-12-01');
  v_to date := LEAST(p_to, (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
  v_rows integer := 0;
BEGIN
  -- Rebuilt each time, so an inspection that was later removed is not kept.
  DELETE FROM public.performance_daily_tracking t
   USING public.performance_monthly_kpis k
   WHERE k.id = t.kpi_id AND k.data_source = 'qa_inspections_team'
     AND t.tracking_date BETWEEN v_from AND v_to
     AND NOT EXISTS (SELECT 1 FROM public.salary_locks l
                      WHERE l.module = 'hr'
                        AND l.lock_year = extract(year FROM t.tracking_date)::int
                        AND l.lock_month = extract(month FROM t.tracking_date)::int);

  INSERT INTO public.performance_daily_tracking (employee_id, kpi_id, tracking_date, actual_value, source)
  SELECT g.employee_id, g.kpi_id, q.day, q.total, 'qa_inspections_team'
    FROM (SELECT inspection_date AS day, count(*) AS total
            FROM public.qa_inspections
           WHERE inspection_date BETWEEN v_from AND v_to
           GROUP BY inspection_date) q
    JOIN public.performance_monthly_goals g
      ON g.goal_year = extract(year FROM q.day)::int AND g.goal_month = extract(month FROM q.day)::int
    JOIN public.performance_monthly_kpis k ON k.id = g.kpi_id AND k.data_source = 'qa_inspections_team'
   WHERE extract(dow FROM q.day) <> 0
     AND NOT EXISTS (SELECT 1 FROM public.public_holidays h WHERE h.is_active AND h.holiday_date = q.day)
  ON CONFLICT (employee_id, kpi_id, tracking_date) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.performance_sync_auto_actuals(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.performance_sync_auto_actuals(date, date) TO service_role;

CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_rows integer;
BEGIN
  v_rows := public.performance_compute_attendance_scores(p_from, p_to);
  PERFORM public.performance_sync_auto_actuals(p_from, p_to);
  RETURN v_rows + public.performance_compute_kpi_scores(p_from, p_to);
END;
$$;

-- QA Total Inspections: the team's daily total against 250.
UPDATE public.performance_monthly_kpis SET data_source = 'qa_inspections_team' WHERE code = 'ARL-02-JUNE';

UPDATE public.performance_monthly_goals g
   SET target_value = 250, updated_at = now()
  FROM public.performance_monthly_kpis k
 WHERE k.id = g.kpi_id AND k.code = 'ARL-02-JUNE'
   AND g.goal_year * 100 + g.goal_month >= 202612 AND g.status <> 'closed';

-- End of the 1 December test: KPI scoring for the pilot starts 1 January.
UPDATE public.performance_daily_kpi_pilot SET start_date = date '2027-01-01';

SELECT public.performance_compute_daily_scores(date '2026-12-01', (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
