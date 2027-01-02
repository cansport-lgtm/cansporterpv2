-- ============================================================================
-- Performance: employees acknowledge their daily score after login.
--
-- Switched on per person in performance_score_ack_settings. A finished day is
-- ready once attendance is scored; while attendance needs review the day is
-- listed but not asked for. Excluded days (Sunday, holiday, leave) are skipped.
-- The lines the person saw are copied into the acknowledgement, so a later
-- recalculation does not change the record.
--
-- Rollback: supabase/rollbacks/20270118100000_performance_score_acknowledgement_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.performance_score_ack_settings (
  employee_id uuid PRIMARY KEY REFERENCES public.employees(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.performance_score_acknowledgements (
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  score_date date NOT NULL,
  attendance_weight numeric NOT NULL,
  lines jsonb NOT NULL,
  remark text,
  acknowledged_by uuid NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, score_date)
);

-- Read only for the app; acknowledgements are written by the function below.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['performance_score_ack_settings', 'performance_score_acknowledgements'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)', t || '_read', t);
  END LOOP;
END $$;

-- The signed-in person's finished days that are not yet acknowledged.
CREATE OR REPLACE FUNCTION public.performance_my_pending_scores()
RETURNS TABLE (employee_id uuid, score_date date, ready boolean, attendance_weight numeric, lines jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT s.employee_id, s.score_date,
         bool_or(s.source = 'attendance' AND s.state = 'scored'),
         COALESCE((SELECT p.attendance_weight FROM public.performance_daily_kpi_pilot p
                    WHERE p.employee_id = s.employee_id), 20),
         jsonb_agg(jsonb_build_object(
           'source', s.source,
           'name', COALESCE(ak.name, mk.name, 'Attendance'),
           'state', s.state, 'achievement', s.achievement, 'reason', s.reason,
           'target', s.target, 'actual', s.actual, 'weight', s.weight,
           'check_in', s.check_in, 'check_out', s.check_out
         ) ORDER BY (s.source <> 'attendance'), s.source)
    FROM public.employees e
    JOIN public.performance_score_ack_settings c ON c.employee_id = e.id AND c.is_active
    JOIN public.performance_daily_scores s ON s.employee_id = e.id
     AND s.score_date >= c.start_date
     AND s.score_date < (now() AT TIME ZONE 'Asia/Karachi')::date
    LEFT JOIN public.performance_monthly_kpis mk ON mk.id = s.kpi_id
    LEFT JOIN public.performance_auto_kpis ak ON ak.id = s.auto_kpi_id
   WHERE e.app_user_id = public.app_user_id() AND e.is_active
     AND NOT EXISTS (SELECT 1 FROM public.performance_score_acknowledgements a
                      WHERE a.employee_id = s.employee_id AND a.score_date = s.score_date)
   GROUP BY s.employee_id, s.score_date
  HAVING NOT bool_or(s.source = 'attendance' AND s.state = 'excluded')
     AND bool_or(s.source = 'attendance')
   ORDER BY s.score_date
$$;

-- Acknowledges the listed days. Only the caller's own ready days are recorded.
CREATE OR REPLACE FUNCTION public.performance_acknowledge_scores(p_dates date[], p_remark text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_rows integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to acknowledge your score.';
  END IF;
  INSERT INTO public.performance_score_acknowledgements
         (employee_id, score_date, attendance_weight, lines, remark, acknowledged_by)
  SELECT p.employee_id, p.score_date, p.attendance_weight, p.lines,
         NULLIF(left(btrim(p_remark), 500), ''), v_uid
    FROM public.performance_my_pending_scores() p
   WHERE p.ready AND p.score_date = ANY (p_dates)
  ON CONFLICT (employee_id, score_date) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.performance_my_pending_scores() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.performance_acknowledge_scores(date[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.performance_my_pending_scores() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.performance_acknowledge_scores(date[], text) TO anon, authenticated, service_role;

-- Starts with Arsalan only.
INSERT INTO public.performance_score_ack_settings (employee_id, start_date)
SELECT id, date '2027-01-01' FROM public.employees WHERE full_name = 'Arsalan Ahmed' AND is_active
ON CONFLICT (employee_id) DO NOTHING;
