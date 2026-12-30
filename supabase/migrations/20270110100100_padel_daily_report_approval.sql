-- ============================================================================
-- Daily Padel Report: Submit -> Approve
--
--   draft -> submitted -> approved
--               \-> rejected -> (edit) -> submitted ...
--   approved -> (reopen, super admin) -> draft
--
-- The padel report officer (or a super admin) submits; only a super admin
-- approves, rejects or reopens. The report figures are frozen at submit and the
-- marketing remarks are locked while submitted / approved.
--
-- Deadlines (Pakistan time): submit by 10:00 next morning, approve within 48 h,
-- re-submit within 48 h of a reject / reopen. Sundays and public holidays are
-- not required. Tracking starts the day this migration is applied.
--
-- Rollback: supabase/rollbacks/20270110100100_padel_daily_report_approval_down.sql
-- ============================================================================

-- 1. Settings, reports, history, alert log -----------------------------------

CREATE TABLE IF NOT EXISTS public.crm_padel_report_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  start_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Karachi')::date,
  submit_by_time time NOT NULL DEFAULT '10:00',
  approve_hours integer NOT NULL DEFAULT 48 CHECK (approve_hours BETWEEN 1 AND 336),
  resubmit_hours integer NOT NULL DEFAULT 48 CHECK (resubmit_hours BETWEEN 1 AND 336),
  alert_time time NOT NULL DEFAULT '09:00'
);
INSERT INTO public.crm_padel_report_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.crm_padel_daily_reports (
  report_date date PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('draft','submitted','approved','rejected')),
  snapshot jsonb,                       -- figures frozen at submit
  due_from timestamptz,                 -- set on reject / reopen: re-submit clock starts here
  submitted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text
);

CREATE TABLE IF NOT EXISTS public.crm_padel_report_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  action text NOT NULL CHECK (action IN ('submitted','approved','rejected','reopened')),
  remarks text,
  note text,
  snapshot jsonb,                       -- what was submitted
  actor_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_padel_report_history_date_idx
  ON public.crm_padel_report_history (report_date, created_at);

CREATE TABLE IF NOT EXISTS public.crm_padel_report_alerts (
  report_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('overdue','approval')),
  alert_count integer NOT NULL DEFAULT 0,
  last_alerted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_date, kind)
);

ALTER TABLE public.crm_padel_report_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_padel_daily_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_padel_report_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_padel_report_alerts ENABLE ROW LEVEL SECURITY;

-- Clients only read; all writes go through the functions below.
DROP POLICY IF EXISTS "app users read padel report settings" ON public.crm_padel_report_settings;
CREATE POLICY "app users read padel report settings" ON public.crm_padel_report_settings
  FOR SELECT USING (public.app_user_id() IS NOT NULL);
DROP POLICY IF EXISTS "app users read padel reports" ON public.crm_padel_daily_reports;
CREATE POLICY "app users read padel reports" ON public.crm_padel_daily_reports
  FOR SELECT USING (public.app_user_id() IS NOT NULL);
DROP POLICY IF EXISTS "app users read padel report history" ON public.crm_padel_report_history;
CREATE POLICY "app users read padel report history" ON public.crm_padel_report_history
  FOR SELECT USING (public.app_user_id() IS NOT NULL);

GRANT SELECT ON public.crm_padel_report_settings, public.crm_padel_daily_reports,
  public.crm_padel_report_history TO anon, authenticated, service_role;

-- 2. Helpers ------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.padel_report_ref(p_date date)
RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT md5('padel_daily_report:' || p_date::text)::uuid $$;

CREATE OR REPLACE FUNCTION public.padel_report_clear_alerts(p_date date)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.notifications
     SET is_read = true, read_at = COALESCE(read_at, now())
   WHERE reference_type = 'padel_daily_report' AND reference_id = public.padel_report_ref(p_date) AND NOT is_read;
$$;

-- 3. Submit, review, reopen ---------------------------------------------------

CREATE OR REPLACE FUNCTION public.padel_report_submit(p_date date, p_remarks text, p_snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_status text;
  v_remarks text := btrim(COALESCE(p_remarks, ''));
  v_email text;
BEGIN
  IF v_user IS NULL OR NOT (public.has_role(v_user, 'padel_report_officer'::app_role)
                            OR public.has_role(v_user, 'super_admin'::app_role)) THEN
    RAISE EXCEPTION 'Only the padel report officer can submit the padel daily report.';
  END IF;
  IF p_date IS NULL OR p_date > (now() AT TIME ZONE 'Asia/Karachi')::date THEN
    RAISE EXCEPTION 'A report cannot be submitted for a future date.';
  END IF;
  IF v_remarks = '' THEN
    RAISE EXCEPTION 'Write the marketing remarks before submitting.';
  END IF;
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'The report figures are missing. Reload the page and try again.';
  END IF;

  -- One submit / review at a time per date, also while no row exists yet.
  PERFORM pg_advisory_xact_lock(hashtext('padel_daily_report:' || p_date::text));
  SELECT status INTO v_status FROM public.crm_padel_daily_reports WHERE report_date = p_date;
  IF v_status IN ('submitted','approved') THEN
    RAISE EXCEPTION 'This report is already %.', v_status;
  END IF;

  -- remarks are written before the status changes, while they are still unlocked
  SELECT email INTO v_email FROM public.app_users WHERE id = v_user;
  INSERT INTO public.crm_padel_daily_remarks (report_date, remarks, updated_by, updated_at)
  VALUES (p_date, v_remarks, v_email, now())
  ON CONFLICT (report_date) DO UPDATE
    SET remarks = EXCLUDED.remarks, updated_by = EXCLUDED.updated_by, updated_at = now();

  INSERT INTO public.crm_padel_daily_reports (report_date, status, snapshot, submitted_by, submitted_at)
  VALUES (p_date, 'submitted', p_snapshot, v_user, now())
  ON CONFLICT (report_date) DO UPDATE
    SET status = 'submitted', snapshot = EXCLUDED.snapshot, submitted_by = v_user, submitted_at = now(),
        due_from = NULL, reviewed_by = NULL, reviewed_at = NULL, review_note = NULL;

  INSERT INTO public.crm_padel_report_history (report_date, action, remarks, snapshot, actor_id)
  VALUES (p_date, 'submitted', v_remarks, p_snapshot, v_user);

  PERFORM public.padel_report_clear_alerts(p_date);
  PERFORM public.notify_role(
    ARRAY['super_admin']::app_role[], 'Padel daily report awaiting approval',
    'The padel report for ' || to_char(p_date, 'DD Mon YYYY') || ' was submitted and needs your approval.',
    'warning', 'crm', '/crm/padel-daily-report?date=' || p_date::text,
    'padel_daily_report', public.padel_report_ref(p_date), v_user, v_user);
END;
$$;

-- p_submitted_at is the submission the reviewer was looking at, so a report that
-- was rejected and re-submitted meanwhile is not approved unseen.
CREATE OR REPLACE FUNCTION public.padel_report_review(
  p_date date, p_approve boolean, p_note text, p_submitted_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.crm_padel_daily_reports%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_user IS NULL OR NOT public.has_role(v_user, 'super_admin'::app_role) THEN
    RAISE EXCEPTION 'Only a super admin can approve the padel daily report.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('padel_daily_report:' || p_date::text));
  SELECT * INTO v_row FROM public.crm_padel_daily_reports WHERE report_date = p_date FOR UPDATE;
  IF NOT FOUND OR v_row.status <> 'submitted' THEN
    RAISE EXCEPTION 'There is no submitted report for this date.';
  END IF;
  IF v_row.submitted_at IS DISTINCT FROM p_submitted_at THEN
    RAISE EXCEPTION 'This report was submitted again. Reload the page and review the new one.';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'Choose approve or reject.';
  END IF;
  IF NOT p_approve AND v_note IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the report.';
  END IF;

  UPDATE public.crm_padel_daily_reports
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         reviewed_by = v_user, reviewed_at = now(), review_note = v_note,
         due_from = CASE WHEN p_approve THEN NULL ELSE now() END
   WHERE report_date = p_date;
  INSERT INTO public.crm_padel_report_history (report_date, action, note, actor_id)
  VALUES (p_date, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, v_note, v_user);

  PERFORM public.padel_report_clear_alerts(p_date);
  IF NOT p_approve THEN
    PERFORM public.notify_role(
      ARRAY['padel_report_officer']::app_role[], 'Padel daily report rejected',
      'The padel report for ' || to_char(p_date, 'DD Mon YYYY') || ' was rejected: ' || v_note || ' Please correct and resubmit.',
      'error', 'crm', '/crm/padel-daily-report?date=' || p_date::text,
      'padel_daily_report', public.padel_report_ref(p_date), v_user, v_user);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.padel_report_reopen(p_date date, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_status text;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_user IS NULL OR NOT public.has_role(v_user, 'super_admin'::app_role) THEN
    RAISE EXCEPTION 'Only a super admin can reopen an approved report.';
  END IF;
  IF v_note IS NULL THEN
    RAISE EXCEPTION 'Give a reason for reopening the report.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('padel_daily_report:' || p_date::text));
  SELECT status INTO v_status FROM public.crm_padel_daily_reports WHERE report_date = p_date FOR UPDATE;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Only an approved report can be reopened.';
  END IF;

  UPDATE public.crm_padel_daily_reports
     SET status = 'draft', review_note = 'Reopened: ' || v_note, due_from = now()
   WHERE report_date = p_date;
  INSERT INTO public.crm_padel_report_history (report_date, action, note, actor_id)
  VALUES (p_date, 'reopened', v_note, v_user);

  PERFORM public.notify_role(
    ARRAY['padel_report_officer']::app_role[], 'Padel daily report reopened',
    'The padel report for ' || to_char(p_date, 'DD Mon YYYY') || ' was reopened: ' || v_note || ' Please correct and resubmit.',
    'warning', 'crm', '/crm/padel-daily-report?date=' || p_date::text,
    'padel_daily_report', public.padel_report_ref(p_date), v_user, v_user);
END;
$$;

-- 4. Remarks of a submitted / approved day are locked -------------------------

CREATE OR REPLACE FUNCTION public.padel_report_lock_remarks()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.crm_padel_daily_reports
     WHERE status IN ('submitted','approved')
       AND report_date IN (
         CASE WHEN TG_OP <> 'INSERT' THEN OLD.report_date END,
         CASE WHEN TG_OP <> 'DELETE' THEN NEW.report_date END)
  ) THEN
    RAISE EXCEPTION 'The padel report for this date is submitted or approved, so its remarks are locked.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS crm_padel_remarks_lock ON public.crm_padel_daily_remarks;
CREATE TRIGGER crm_padel_remarks_lock BEFORE INSERT OR UPDATE OR DELETE ON public.crm_padel_daily_remarks
  FOR EACH ROW EXECUTE FUNCTION public.padel_report_lock_remarks();

-- 5. Per-day status (submission card and alerts) ------------------------------

CREATE OR REPLACE FUNCTION public.padel_report_days(p_from date, p_to date)
RETURNS TABLE (
  report_date date, is_active boolean, status text,
  submitted_at timestamptz, reviewed_at timestamptz, due_kind text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH s AS (SELECT * FROM public.crm_padel_report_settings WHERE id),
  d AS (SELECT g::date AS report_date FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g),
  a AS (
    SELECT d.report_date,
           extract(dow FROM d.report_date) <> 0 AND NOT EXISTS (
             SELECT 1 FROM public.public_holidays h WHERE h.is_active AND h.holiday_date = d.report_date
           ) AS is_active
      FROM d
  )
  SELECT a.report_date, a.is_active, COALESCE(r.status, 'missing'), r.submitted_at, r.reviewed_at,
         CASE
           WHEN a.report_date < s.start_date OR r.status = 'approved' THEN NULL
           WHEN r.status = 'submitted' THEN
             CASE WHEN now() >= r.submitted_at + make_interval(hours => s.approve_hours) THEN 'approval' END
           WHEN r.due_from IS NOT NULL THEN
             CASE WHEN now() >= r.due_from + make_interval(hours => s.resubmit_hours) THEN 'overdue' END
           WHEN a.is_active AND now() >= ((a.report_date + 1)::timestamp + s.submit_by_time) AT TIME ZONE 'Asia/Karachi'
             THEN 'overdue'
         END
    FROM a
    CROSS JOIN s
    LEFT JOIN public.crm_padel_daily_reports r ON r.report_date = a.report_date
   ORDER BY a.report_date DESC;
$$;

-- 6. The recurring check: alert when due, then once a day ---------------------

CREATE OR REPLACE FUNCTION public.padel_report_notify_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s public.crm_padel_report_settings%ROWTYPE;
  r record;
  v_now_pk timestamp := now() AT TIME ZONE 'Asia/Karachi';
  v_label text;
  v_link text;
  v_n integer := 0;
BEGIN
  SELECT * INTO s FROM public.crm_padel_report_settings WHERE id;
  IF NOT FOUND OR NOT s.enabled THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT d.report_date, d.due_kind, COALESCE(a.alert_count, 0) AS alert_count
      FROM public.padel_report_days(GREATEST(s.start_date, v_now_pk::date - 60), v_now_pk::date) d
      LEFT JOIN public.crm_padel_report_alerts a
        ON a.report_date = d.report_date AND a.kind = d.due_kind
     WHERE d.due_kind IS NOT NULL
       AND (a.report_date IS NULL
            OR ((a.last_alerted_at AT TIME ZONE 'Asia/Karachi')::date < v_now_pk::date AND v_now_pk::time >= s.alert_time))
     ORDER BY d.report_date
  LOOP
    v_label := to_char(r.report_date, 'DD Mon YYYY');
    v_link := '/crm/padel-daily-report?date=' || r.report_date::text;
    PERFORM public.padel_report_clear_alerts(r.report_date);

    IF r.due_kind = 'overdue' THEN
      PERFORM public.notify_role(
        ARRAY['super_admin','padel_report_officer']::app_role[], 'Padel daily report overdue',
        'Day ' || (r.alert_count + 1) || ' · The padel report for ' || v_label || ' has not been submitted.',
        'error', 'crm', v_link, 'padel_daily_report', public.padel_report_ref(r.report_date), NULL, NULL);
    ELSE
      PERFORM public.notify_role(
        ARRAY['super_admin']::app_role[], 'Padel daily report awaiting approval',
        'Day ' || (r.alert_count + 1) || ' · The padel report for ' || v_label
          || ' has waited more than ' || s.approve_hours || ' hours for approval.',
        'error', 'crm', v_link, 'padel_daily_report', public.padel_report_ref(r.report_date), NULL, NULL);
    END IF;

    INSERT INTO public.crm_padel_report_alerts (report_date, kind, alert_count, last_alerted_at)
    VALUES (r.report_date, r.due_kind, 1, now())
    ON CONFLICT (report_date, kind) DO UPDATE
      SET alert_count = public.crm_padel_report_alerts.alert_count + 1, last_alerted_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'padel-daily-report-due';
    PERFORM cron.schedule('padel-daily-report-due', '*/15 * * * *', 'SELECT public.padel_report_notify_due()');
  END IF;
END $$;

-- 7. Permissions --------------------------------------------------------------

GRANT EXECUTE ON FUNCTION
  public.padel_report_submit(date, text, jsonb),
  public.padel_report_review(date, boolean, text, timestamptz),
  public.padel_report_reopen(date, text),
  public.padel_report_days(date, date)
TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.padel_report_notify_due(),
  public.padel_report_clear_alerts(date)
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
