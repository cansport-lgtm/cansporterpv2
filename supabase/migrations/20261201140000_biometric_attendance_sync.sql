-- ============================================================================
-- Biometric attendance sync: device punches -> HR attendance + labour entries
-- ----------------------------------------------------------------------------
-- The bridge (20261201130000_biometric_bridge.sql) stores raw punches in
-- attendance_logs. This migration turns them into the records the ERP already
-- uses, for the people the ERP knows. Everyone else on the device ("outsiders":
-- not an employee and not a labour employee) is ignored.
--
--   Who is who  v_device_identities matches a device user id to an employee
--               (employees.employee_code, or the link HR made by hand) or a
--               labour employee (labour_employees.employee_code). Codes match
--               exactly or ignoring leading zeros ("08" = "8"). When an id is
--               both, the ACTIVE one wins (employee inactive + labour active ->
--               labour); both active -> 'ambiguous' and skipped.
--
--   Employees   device_sync_employee_attendance -> public.attendance
--               * first punch = check-in; last punch = check-out only for a
--                 finished day (before today) and >= 30 min after check-in
--               * status: 'late' when check-in is later than the employee's
--                 duty_start_time + late_grace_minutes (default 09:00 + 15 min),
--                 otherwise 'present'. A duty start of 00:00 is not a real
--                 start time, so it is never late.
--               * only days with NO attendance row are created. On an existing
--                 row only blank check-in / check-out are filled (present, late
--                 or half_day rows); status, remarks and times HR entered are
--                 never changed. Months locked for HR salary are skipped.
--               * the existing trigger still forces half_day / absent when a
--                 staff gate pass says so.
--   Labour      device_sync_labour_times -> labour_productivity_targets
--               * fills blank check_in / check_out on existing daily entries
--                 (the same fields the page's "Times-only import" patches),
--                 never overwrites a time, creates no entries.
--
--   device_sync_all(days) runs both for the last N days; pg_cron calls it every
--   10 minutes. The sync functions are not callable by clients.
-- Rollback: supabase/rollbacks/20261201140000_biometric_attendance_sync_down.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.code_norm(p text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT COALESCE(NULLIF(ltrim(btrim(p), '0'), ''), '0') $$;

CREATE OR REPLACE VIEW public.v_device_identities AS
SELECT du.id AS device_user_id, du.device_serial, du.user_id, du.name,
       emp.id AS employee_id, lab.id AS labour_id,
       CASE
         WHEN emp.id IS NOT NULL AND lab.id IS NOT NULL THEN
           CASE WHEN du.mapped_manually AND du.employee_id IS NOT NULL THEN 'employee'  -- linked by hand
                WHEN emp.is_active AND NOT COALESCE(lab.is_active, false) THEN 'employee'
                WHEN lab.is_active AND NOT COALESCE(emp.is_active, false) THEN 'labour'
                ELSE 'ambiguous' END
         WHEN emp.id IS NOT NULL THEN 'employee'
         WHEN lab.id IS NOT NULL THEN 'labour'
         ELSE 'outsider'
       END AS kind
  FROM public.device_users du
  LEFT JOIN LATERAL (
    SELECT e.id, e.is_active FROM public.employees e
     WHERE e.id = du.employee_id
        OR (du.employee_id IS NULL AND public.code_norm(e.employee_code) = public.code_norm(du.user_id))
     ORDER BY (e.id = du.employee_id) DESC, e.is_active DESC LIMIT 1
  ) emp ON true
  LEFT JOIN LATERAL (
    SELECT l.id, l.is_active FROM public.labour_employees l
     WHERE public.code_norm(l.employee_code) = public.code_norm(du.user_id)
     ORDER BY l.is_active DESC LIMIT 1
  ) lab ON true;
GRANT SELECT ON public.v_device_identities TO anon, authenticated, service_role;

-- One row per device user id and Karachi day.
CREATE OR REPLACE FUNCTION public.device_daily_punches(p_from date, p_to date)
RETURNS TABLE (user_id text, day date, first_at timestamptz, last_at timestamptz,
               punches integer, first_time time, last_time time)
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT l.user_id, (l.punched_at AT TIME ZONE 'Asia/Karachi')::date,
         min(l.punched_at), max(l.punched_at), count(*)::integer,
         (min(l.punched_at) AT TIME ZONE 'Asia/Karachi')::time(0),
         (max(l.punched_at) AT TIME ZONE 'Asia/Karachi')::time(0)
    FROM public.attendance_logs l
   WHERE l.punched_at >= (p_from::timestamp AT TIME ZONE 'Asia/Karachi')
     AND l.punched_at <  ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Karachi')
   GROUP BY 1, 2;
$$;

CREATE OR REPLACE FUNCTION public.device_sync_employee_attendance(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_created integer := 0; v_filled integer := 0; v_locked integer := 0; v_conflicts integer := 0;
BEGIN
  CREATE TEMP TABLE _src ON COMMIT DROP AS
  SELECT i.employee_id, p.day, p.first_time AS ci,
         CASE WHEN p.day < v_today AND p.punches > 1 AND p.last_at - p.first_at >= interval '30 minutes'
              THEN p.last_time END AS co,
         e.duty_start_time, COALESCE(e.late_grace_minutes, 15) AS grace,
         EXISTS (SELECT 1 FROM public.salary_locks s
                  WHERE s.module = 'hr' AND s.lock_year = EXTRACT(year FROM p.day)::int
                    AND s.lock_month = EXTRACT(month FROM p.day)::int) AS locked
    FROM public.device_daily_punches(p_from, p_to) p
    JOIN (SELECT DISTINCT ON (user_id) user_id, employee_id
            FROM public.v_device_identities WHERE kind = 'employee' ORDER BY user_id) i USING (user_id)
    JOIN public.employees e ON e.id = i.employee_id;

  SELECT count(*) INTO v_locked FROM _src WHERE locked;

  WITH ins AS (
    INSERT INTO public.attendance AS a (employee_id, attendance_date, check_in, check_out, status, remarks)
    SELECT employee_id, day, ci, co,
           CASE WHEN COALESCE(duty_start_time, time '09:00') > time '00:00'
                 AND ci > COALESCE(duty_start_time, time '09:00') + make_interval(mins => grace)
                THEN 'late' ELSE 'present' END,
           'Biometric device'
      FROM _src WHERE NOT locked
    ON CONFLICT (employee_id, attendance_date) DO UPDATE
       SET check_in = COALESCE(a.check_in, EXCLUDED.check_in),
           check_out = COALESCE(a.check_out, EXCLUDED.check_out),
           updated_at = now()
     WHERE a.status IN ('present', 'late', 'half_day')
       AND ((a.check_in IS NULL AND EXCLUDED.check_in IS NOT NULL)
         OR (a.check_out IS NULL AND EXCLUDED.check_out IS NOT NULL))
    RETURNING (xmax = 0) AS inserted
  )
  SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted)
    INTO v_created, v_filled FROM ins;

  -- Device shows the person in, but HR has them absent / on leave: reported, never changed.
  SELECT count(*) INTO v_conflicts
    FROM _src s JOIN public.attendance a ON a.employee_id = s.employee_id AND a.attendance_date = s.day
   WHERE NOT s.locked AND a.status IN ('absent', 'on_leave');

  DROP TABLE _src;
  RETURN jsonb_build_object('created', v_created, 'times_filled', v_filled,
                            'skipped_locked_month', v_locked, 'hr_absent_or_leave_but_punched', v_conflicts);
END;
$$;

CREATE OR REPLACE FUNCTION public.device_sync_labour_times(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_rows integer := 0;
BEGIN
  WITH src AS (
    SELECT i.labour_id, p.day, p.first_time AS ci,
           CASE WHEN p.day < v_today AND p.punches > 1 AND p.last_at - p.first_at >= interval '30 minutes'
                THEN p.last_time END AS co
      FROM public.device_daily_punches(p_from, p_to) p
      JOIN (SELECT DISTINCT ON (user_id) user_id, labour_id
              FROM public.v_device_identities WHERE kind = 'labour' ORDER BY user_id) i USING (user_id)
  )
  UPDATE public.labour_productivity_targets t
     SET check_in = COALESCE(t.check_in, s.ci), check_out = COALESCE(t.check_out, s.co)
    FROM src s
   WHERE t.employee_id = s.labour_id AND t.target_date = s.day
     AND ((t.check_in IS NULL AND s.ci IS NOT NULL) OR (t.check_out IS NULL AND s.co IS NOT NULL))
     AND public.labour_gate_pass_absent_pass(t.employee_id, t.target_date) IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN jsonb_build_object('entries_updated', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.device_sync_all(p_days integer DEFAULT 3)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_to date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_from date := v_to - GREATEST(p_days, 1) + 1;
BEGIN
  RETURN jsonb_build_object('from', v_from, 'to', v_to,
    'employees', public.device_sync_employee_attendance(v_from, v_to),
    'labour', public.device_sync_labour_times(v_from, v_to));
END;
$$;

REVOKE ALL ON FUNCTION public.device_sync_employee_attendance(date, date),
                       public.device_sync_labour_times(date, date),
                       public.device_sync_all(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.device_sync_employee_attendance(date, date),
                          public.device_sync_labour_times(date, date),
                          public.device_sync_all(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.device_daily_punches(date, date), public.code_norm(text)
  TO anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'device-attendance-sync';
    PERFORM cron.schedule('device-attendance-sync', '*/10 * * * *', 'SELECT public.device_sync_all(3)');
  END IF;
END $$;
