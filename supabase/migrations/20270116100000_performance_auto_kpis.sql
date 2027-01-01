-- ============================================================================
-- Performance: Auto KPIs, kept apart from the manual (monthly) KPIs.
--
-- An auto KPI is assigned once, from a start date until it is ended. Each
-- working day its target and achieved figure are read from the source module
-- and scored achieved / target, capped at 100. The figures are stored per day.
--
-- Source 'qa_inspections': for every active QA process the latest target dated
-- on or before the day applies. Inspections count towards their own process's
-- target only, so extra work in one cannot cover a shortfall in another.
--
-- Rollback: supabase/rollbacks/20270116100000_performance_auto_kpis_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.performance_auto_kpis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  source text NOT NULL CHECK (source IN ('qa_inspections')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.performance_auto_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  kpi_id uuid NOT NULL REFERENCES public.performance_auto_kpis(id),
  weight numeric NOT NULL CHECK (weight > 0 AND weight <= 100),
  start_date date NOT NULL,
  end_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, kpi_id, start_date),
  CHECK (end_date IS NULL OR end_date >= start_date)
);

-- Same open access as the other performance set-up tables (the app signs in itself).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['performance_auto_kpis', 'performance_auto_assignments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_all', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)', t || '_all', t);
  END LOOP;
END $$;

ALTER TABLE public.performance_daily_scores
  ADD COLUMN IF NOT EXISTS auto_kpi_id uuid REFERENCES public.performance_auto_kpis(id) ON DELETE CASCADE;

CREATE OR REPLACE FUNCTION public.performance_compute_auto_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := GREATEST(p_from, date '2026-12-01');
  v_to date := LEAST(p_to, (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
  v_rows integer := 0;
BEGIN
  DELETE FROM public.performance_daily_scores s
   WHERE s.auto_kpi_id IS NOT NULL AND s.score_date BETWEEN v_from AND v_to
     AND NOT EXISTS (SELECT 1 FROM public.salary_locks l
                      WHERE l.module = 'hr'
                        AND l.lock_year = extract(year FROM s.score_date)::int
                        AND l.lock_month = extract(month FROM s.score_date)::int);

  WITH days AS (
    SELECT a.employee_id, a.kpi_id, a.weight, d::date AS day
      FROM public.performance_auto_assignments a
      JOIN public.employees e ON e.id = a.employee_id AND e.is_active
     CROSS JOIN LATERAL generate_series(GREATEST(v_from, a.start_date),
                                        LEAST(v_to, COALESCE(a.end_date, v_to)), interval '1 day') d
     WHERE EXISTS (SELECT 1 FROM public.performance_daily_scores x
                    WHERE x.employee_id = a.employee_id AND x.score_date = d::date
                      AND x.source = 'attendance' AND x.state <> 'excluded')
  ), done AS (
    SELECT inspection_date AS day, process_id, count(*) AS n
      FROM public.qa_inspections
     WHERE inspection_date BETWEEN v_from AND v_to
     GROUP BY inspection_date, process_id
  ), qa AS (
    SELECT q.day, sum(t.target_count) AS target,
           sum(LEAST(COALESCE(c.n, 0), t.target_count)) AS counted,
           EXISTS (SELECT 1 FROM done z WHERE z.day = q.day) AS any_work
      FROM (SELECT DISTINCT day FROM days) q
     CROSS JOIN LATERAL (
       SELECT DISTINCT ON (x.process_id) x.process_id, x.target_count
         FROM public.qa_inspection_targets x
         JOIN public.qa_processes p ON p.id = x.process_id AND p.is_active
        WHERE x.target_date <= q.day
        ORDER BY x.process_id, x.target_date DESC, x.created_at DESC
     ) t
      LEFT JOIN done c ON c.day = q.day AND c.process_id = t.process_id
     WHERE t.target_count > 0
     GROUP BY q.day
  )
  INSERT INTO public.performance_daily_scores
         (employee_id, score_date, source, auto_kpi_id, state, achievement, reason, target, actual, weight)
  SELECT d.employee_id, d.day, 'auto:' || d.kpi_id, d.kpi_id,
         CASE WHEN qa.target IS NULL OR NOT qa.any_work THEN 'needs_review' ELSE 'scored' END,
         CASE WHEN qa.any_work THEN round(qa.counted::numeric / qa.target * 100, 2) END,
         CASE WHEN qa.target IS NULL THEN 'No QA target'
              WHEN NOT qa.any_work THEN 'No inspections recorded'
              ELSE 'QA inspections' END,
         qa.target, CASE WHEN qa.any_work THEN qa.counted END, d.weight
    FROM days d
    JOIN public.performance_auto_kpis k ON k.id = d.kpi_id AND k.source = 'qa_inspections'
    LEFT JOIN qa ON qa.day = d.day
  ON CONFLICT (employee_id, score_date, source) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.performance_compute_auto_scores(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.performance_compute_auto_scores(date, date) TO service_role;

CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_rows integer;
BEGIN
  v_rows := public.performance_compute_attendance_scores(p_from, p_to);
  v_rows := v_rows + public.performance_compute_kpi_scores(p_from, p_to);
  RETURN v_rows + public.performance_compute_auto_scores(p_from, p_to);
END;
$$;

-- One row per person, auto KPI and month, for the monthly screens.
CREATE OR REPLACE VIEW public.performance_auto_monthly WITH (security_invoker = true) AS
SELECT 'auto:' || s.auto_kpi_id || ':' || s.employee_id || ':' || to_char(s.score_date, 'YYYY-MM') AS id,
       s.employee_id, s.auto_kpi_id AS kpi_id,
       extract(month FROM s.score_date)::int AS goal_month,
       extract(year FROM s.score_date)::int AS goal_year,
       e.employee_code, e.full_name, k.code AS kpi_code, k.name AS kpi_name,
       round(avg(s.weight), 2) AS weight,
       sum(s.target) AS target_value,
       sum(s.actual) AS actual_value,
       round(avg(s.achievement), 2) AS daily_achievement,
       round(avg(s.achievement) * avg(s.weight) / 100, 2) AS score,
       count(*) AS days
  FROM public.performance_daily_scores s
  JOIN public.employees e ON e.id = s.employee_id
  JOIN public.performance_auto_kpis k ON k.id = s.auto_kpi_id
 WHERE s.state = 'scored'
 GROUP BY s.employee_id, s.auto_kpi_id, e.employee_code, e.full_name, k.code, k.name,
          extract(month FROM s.score_date), extract(year FROM s.score_date),
          to_char(s.score_date, 'YYYY-MM');
GRANT SELECT ON public.performance_auto_monthly TO anon, authenticated, service_role;

-- QA Total Inspections becomes an auto KPI, assigned to Arsalan from 1 January.
INSERT INTO public.performance_auto_kpis (code, name, source)
VALUES ('AUTO-QA-01', 'QA Total Inspections', 'qa_inspections')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.performance_auto_assignments (employee_id, kpi_id, weight, start_date)
SELECT e.id, k.id, 15, date '2027-01-01'
  FROM public.employees e, public.performance_auto_kpis k
 WHERE e.full_name = 'Arsalan Ahmed' AND e.is_active AND k.code = 'AUTO-QA-01'
ON CONFLICT (employee_id, kpi_id, start_date) DO NOTHING;

-- Retire the manual version. June and July history stays.
DELETE FROM public.performance_daily_tracking WHERE source = 'qa_inspections_team';
DELETE FROM public.performance_monthly_goals g
 USING public.performance_monthly_kpis k
 WHERE k.id = g.kpi_id AND k.code = 'ARL-02-JUNE'
   AND g.goal_year * 100 + g.goal_month >= 202612
   AND g.status = 'draft' AND g.actual_value IS NULL AND g.score IS NULL;
UPDATE public.performance_monthly_kpis SET data_source = 'manual', is_active = false WHERE code = 'ARL-02-JUNE';
DROP FUNCTION IF EXISTS public.performance_sync_auto_actuals(date, date);

SELECT public.performance_compute_daily_scores(date '2026-12-01', (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
