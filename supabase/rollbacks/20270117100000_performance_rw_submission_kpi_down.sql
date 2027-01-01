-- Removes the R&W report submission KPI, its assignments and its scores.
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

DELETE FROM public.performance_daily_scores s USING public.performance_auto_kpis k
 WHERE k.id = s.auto_kpi_id AND k.source = 'rw_report_submission';
DELETE FROM public.performance_auto_assignments a USING public.performance_auto_kpis k
 WHERE k.id = a.kpi_id AND k.source = 'rw_report_submission';
DELETE FROM public.performance_auto_kpis WHERE source = 'rw_report_submission';
ALTER TABLE public.performance_auto_kpis DROP CONSTRAINT IF EXISTS performance_auto_kpis_source_check;
ALTER TABLE public.performance_auto_kpis ADD CONSTRAINT performance_auto_kpis_source_check
  CHECK (source IN ('qa_inspections'));
DROP TRIGGER IF EXISTS performance_rw_log_submit_time ON public.rw_daily_report_settings;
DROP FUNCTION IF EXISTS public.performance_rw_log_submit_time();
DROP TABLE IF EXISTS public.performance_rw_submit_times;
