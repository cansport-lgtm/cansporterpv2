-- ============================================================================
-- Performance: auto KPI "Rejection and Wastage report submission".
--
-- Source 'rw_report_submission'. For every report day with R&W entries, the
-- assigned person's first submission of the R&W daily report is compared with
-- the deadline: the "submit by" time (super admin only, in the report's alert
-- settings) on their first working day after the report date.
--
--   on time 100, then 25 off for every started 30 minutes late, down to 0
--   not submitted 0; submitted by someone else: needs review
--
-- A changed "submit by" time applies to reports dated from the day of the
-- change, so earlier days are not re-scored.
--
-- Rollback: supabase/rollbacks/20270117100000_performance_rw_submission_kpi_down.sql
-- ============================================================================

ALTER TABLE public.performance_auto_kpis DROP CONSTRAINT IF EXISTS performance_auto_kpis_source_check;
ALTER TABLE public.performance_auto_kpis ADD CONSTRAINT performance_auto_kpis_source_check
  CHECK (source IN ('qa_inspections', 'rw_report_submission'));

CREATE TABLE IF NOT EXISTS public.performance_rw_submit_times (
  effective_date date PRIMARY KEY,
  submit_by_time time NOT NULL
);
-- Only the trigger below writes it.
ALTER TABLE public.performance_rw_submit_times ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.performance_rw_submit_times FROM anon, authenticated;
GRANT ALL ON public.performance_rw_submit_times TO service_role;

INSERT INTO public.performance_rw_submit_times (effective_date, submit_by_time)
SELECT date '2000-01-01', submit_by_time FROM public.rw_daily_report_settings WHERE id
ON CONFLICT (effective_date) DO NOTHING;

CREATE OR REPLACE FUNCTION public.performance_rw_log_submit_time()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.performance_rw_submit_times (effective_date, submit_by_time)
  VALUES ((now() AT TIME ZONE 'Asia/Karachi')::date, NEW.submit_by_time)
  ON CONFLICT (effective_date) DO UPDATE SET submit_by_time = EXCLUDED.submit_by_time;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS performance_rw_log_submit_time ON public.rw_daily_report_settings;
CREATE TRIGGER performance_rw_log_submit_time
  AFTER UPDATE OF submit_by_time ON public.rw_daily_report_settings
  FOR EACH ROW WHEN (OLD.submit_by_time IS DISTINCT FROM NEW.submit_by_time)
  EXECUTE FUNCTION public.performance_rw_log_submit_time();

CREATE OR REPLACE FUNCTION public.performance_compute_auto_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := GREATEST(p_from, date '2026-12-01');
  v_to date := LEAST(p_to, (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
  v_rows integer := 0;
  v_more integer := 0;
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

  -- Rejection and wastage report: timed from the first submission.
  WITH days AS (
    SELECT a.employee_id, a.kpi_id, a.weight, e.app_user_id, d::date AS day
      FROM public.performance_auto_assignments a
      JOIN public.performance_auto_kpis k ON k.id = a.kpi_id AND k.source = 'rw_report_submission'
      JOIN public.employees e ON e.id = a.employee_id AND e.is_active
     CROSS JOIN LATERAL generate_series(GREATEST(v_from, a.start_date),
                                        LEAST(v_to, COALESCE(a.end_date, v_to)), interval '1 day') d
     WHERE EXISTS (SELECT 1 FROM public.performance_daily_scores x
                    WHERE x.employee_id = a.employee_id AND x.score_date = d::date
                      AND x.source = 'attendance' AND x.state <> 'excluded')
       AND EXISTS (SELECT 1 FROM public.rw_rejections WHERE entry_date = d::date
                   UNION ALL SELECT 1 FROM public.rw_wastages WHERE entry_date = d::date
                   UNION ALL SELECT 1 FROM public.rw_leakages WHERE entry_date = d::date)
  ), timed AS (
    SELECT d.*, h.actor_id, date_trunc('minute', h.created_at) AS submitted,
           (due.day + t.submit_by_time) AT TIME ZONE 'Asia/Karachi' AS deadline
      FROM days d
     -- The first day after the report date on which this person is working.
     CROSS JOIN LATERAL (
       SELECT g::date AS day
         FROM generate_series(d.day + 1, d.day + 60, interval '1 day') g
        WHERE extract(dow FROM g) <> 0
          AND NOT EXISTS (SELECT 1 FROM public.public_holidays p
                           WHERE p.is_active AND p.holiday_date = g::date)
          AND COALESCE((SELECT sum(CASE WHEN l.total_days < 1 THEN 0.5 ELSE 1 END)
                          FROM public.leave_requests l
                         WHERE l.employee_id = d.employee_id AND l.status = 'approved'
                           AND g::date BETWEEN l.start_date AND l.end_date), 0) < 1
        ORDER BY g
        LIMIT 1
     ) due
     CROSS JOIN LATERAL (
       SELECT x.submit_by_time FROM public.performance_rw_submit_times x
        WHERE x.effective_date <= d.day
        ORDER BY x.effective_date DESC LIMIT 1
     ) t
      LEFT JOIN LATERAL (
       SELECT y.actor_id, y.created_at FROM public.rw_daily_report_history y
        WHERE y.report_date = d.day AND y.action = 'submitted'
        ORDER BY y.created_at LIMIT 1
     ) h ON true
  ), judged AS (
    SELECT t.*,
           t.submitted IS NOT NULL AND t.actor_id IS DISTINCT FROM t.app_user_id AS by_other,
           GREATEST(ceil(extract(epoch FROM t.submitted - t.deadline) / 60), 0)::int AS late_minutes
      FROM timed t
     -- Unsubmitted days are scored only once no points are left to earn.
     WHERE t.submitted IS NOT NULL OR now() > t.deadline + interval '90 minutes'
  )
  INSERT INTO public.performance_daily_scores
         (employee_id, score_date, source, auto_kpi_id, state, achievement, reason, weight)
  SELECT j.employee_id, j.day, 'auto:' || j.kpi_id, j.kpi_id,
         CASE WHEN j.by_other THEN 'needs_review' ELSE 'scored' END,
         CASE WHEN j.by_other THEN NULL
              WHEN j.submitted IS NULL THEN 0
              ELSE GREATEST(100 - 25 * ceil(j.late_minutes / 30.0), 0) END,
         CASE WHEN j.by_other THEN 'Report submitted by someone else'
              WHEN j.submitted IS NULL THEN 'Report not submitted'
              WHEN j.late_minutes = 0 THEN 'Submitted on time'
              WHEN j.late_minutes < 60 THEN 'Submitted ' || j.late_minutes || ' min late'
              ELSE 'Submitted ' || (j.late_minutes / 60) || 'h ' || (j.late_minutes % 60) || 'm late' END,
         j.weight
    FROM judged j
  ON CONFLICT (employee_id, score_date, source) DO NOTHING;
  GET DIAGNOSTICS v_more = ROW_COUNT;
  RETURN v_rows + v_more;
END;
$$;

INSERT INTO public.performance_auto_kpis (code, name, source)
VALUES ('AUTO-RW-01', 'Rejection and Wastage report submission', 'rw_report_submission')
ON CONFLICT (code) DO NOTHING;
