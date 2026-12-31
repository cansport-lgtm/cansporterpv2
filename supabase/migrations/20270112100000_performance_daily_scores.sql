-- ============================================================================
-- Performance: automatic daily scores. First source: staff attendance.
--
-- One row per employee, day and source. Rows are written only by
-- performance_compute_daily_scores(); clients can read them.
--
-- Attendance rules (percent):
--   on time                                   100
--   late (beyond grace, as stored in HR)       75
--   half day without approved half-day leave   50
--   absent, or no record on a working day       0
--   half day covered by approved leave        100
--   not scored : Sunday, public holiday, full-day leave, before joining
--   needs review : check-in without check-out, or nobody has any attendance
--
-- Scoring starts 1 December 2026. Days in an HR salary-locked month are not
-- changed once they have a score.
--
-- Rollback: supabase/rollbacks/20270112100000_performance_daily_scores_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.performance_daily_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  score_date date NOT NULL,
  source text NOT NULL DEFAULT 'attendance',
  state text NOT NULL CHECK (state IN ('scored', 'excluded', 'needs_review')),
  achievement numeric(5,2) CHECK (achievement BETWEEN 0 AND 100),
  reason text NOT NULL,
  check_in time,
  check_out time,
  computed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, score_date, source),
  CHECK ((state = 'scored') = (achievement IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_performance_daily_scores_date ON public.performance_daily_scores (score_date);

ALTER TABLE public.performance_daily_scores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.performance_daily_scores FROM anon, authenticated;
GRANT SELECT ON public.performance_daily_scores TO anon, authenticated;
GRANT ALL ON public.performance_daily_scores TO service_role;
DROP POLICY IF EXISTS "performance_daily_scores_read" ON public.performance_daily_scores;
CREATE POLICY "performance_daily_scores_read" ON public.performance_daily_scores
  FOR SELECT TO anon, authenticated USING (true);

-- Recalculates the given days from HR data. Safe to run any number of times.
CREATE OR REPLACE FUNCTION public.performance_compute_daily_scores(p_from date, p_to date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_from date := GREATEST(p_from, date '2026-12-01');
  v_to date := LEAST(p_to, (now() AT TIME ZONE 'Asia/Karachi')::date - 1);
  v_rows integer := 0;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR v_to - v_from > 92 THEN
    RAISE EXCEPTION 'Choose a period of up to 3 months.';
  END IF;

  WITH base AS (
    SELECT e.id AS employee_id, d::date AS day
      FROM public.employees e
     CROSS JOIN generate_series(v_from, v_to, interval '1 day') d
     WHERE e.is_active AND (e.joining_date IS NULL OR d::date >= e.joining_date)
  ), facts AS (
    SELECT b.employee_id, b.day, a.id AS attendance_id, a.status, a.check_in, a.check_out,
           extract(dow FROM b.day) = 0 AS sunday,
           EXISTS (SELECT 1 FROM public.public_holidays h
                    WHERE h.is_active AND h.holiday_date = b.day) AS holiday,
           COALESCE((SELECT sum(CASE WHEN l.total_days < 1 THEN 0.5 ELSE 1 END)
                       FROM public.leave_requests l
                      WHERE l.employee_id = b.employee_id AND l.status = 'approved'
                        AND b.day BETWEEN l.start_date AND l.end_date), 0) AS leave_days,
           EXISTS (SELECT 1 FROM public.attendance x WHERE x.attendance_date = b.day) AS anyone
      FROM base b
      LEFT JOIN public.attendance a ON a.employee_id = b.employee_id AND a.attendance_date = b.day
  ), ruled AS (
    SELECT f.employee_id, f.day, f.check_in, f.check_out, r.state, r.achievement, r.reason
      FROM facts f
     CROSS JOIN LATERAL (
       SELECT * FROM (VALUES
         (1, f.sunday,                      'excluded',     NULL::numeric, 'Sunday'),
         (2, f.holiday,                     'excluded',     NULL,  'Public holiday'),
         (3, f.leave_days >= 1,             'excluded',     NULL,  'Approved leave'),
         (4, NOT f.anyone,                  'needs_review', NULL,  'No attendance recorded for anyone'),
         (5, f.attendance_id IS NULL AND f.leave_days > 0,
                                            'scored',       0,     'Half-day leave, absent for the rest'),
         (6, f.attendance_id IS NULL,       'scored',       0,     'Absent (no attendance record)'),
         (7, f.status = 'on_leave',         'excluded',     NULL,  'On leave'),
         (8, f.status = 'absent',           'scored',       0,     'Absent'),
         (9, f.check_in IS NOT NULL AND f.check_out IS NULL,
                                            'needs_review', NULL,  'Check-out missing'),
         (10, f.leave_days > 0,             'scored',       100,   'Approved half-day leave'),
         (11, f.status = 'half_day',        'scored',       50,    'Half day without approved leave'),
         (12, f.status = 'late',            'scored',       75,    'Late'),
         (13, f.status = 'present',         'scored',       100,   'On time'),
         (14, true,                         'needs_review', NULL,  'Unknown attendance status')
       ) AS v(priority, applies, state, achievement, reason)
       WHERE v.applies
       ORDER BY v.priority
       LIMIT 1
     ) r
  )
  INSERT INTO public.performance_daily_scores AS s
         (employee_id, score_date, source, state, achievement, reason, check_in, check_out)
  SELECT employee_id, day, 'attendance', state, achievement, reason, check_in, check_out FROM ruled
  ON CONFLICT (employee_id, score_date, source) DO UPDATE
     SET state = EXCLUDED.state, achievement = EXCLUDED.achievement, reason = EXCLUDED.reason,
         check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out, computed_at = now()
   WHERE NOT EXISTS (SELECT 1 FROM public.salary_locks k
                      WHERE k.module = 'hr'
                        AND k.lock_year = extract(year FROM s.score_date)::int
                        AND k.lock_month = extract(month FROM s.score_date)::int);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;
-- The result depends only on HR data, so the app may ask for a recalculation.
REVOKE ALL ON FUNCTION public.performance_compute_daily_scores(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.performance_compute_daily_scores(date, date) TO anon, authenticated, service_role;

SELECT public.performance_compute_daily_scores(date '2026-12-01', (now() AT TIME ZONE 'Asia/Karachi')::date - 1);

-- 00:45 Pakistan time, after the device sync has filled yesterday's check-outs.
-- Looks back 45 days so late leave approvals and HR corrections are picked up.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'performance-daily-scores';
    PERFORM cron.schedule('performance-daily-scores', '45 19 * * *',
      $job$SELECT public.performance_compute_daily_scores((now() AT TIME ZONE 'Asia/Karachi')::date - 45, (now() AT TIME ZONE 'Asia/Karachi')::date - 1)$job$);
  END IF;
END $$;
