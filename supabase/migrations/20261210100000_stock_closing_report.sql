-- ============================================================================
-- Daily Closing Report (Production Planning)
--
-- One report per day for the whole factory, in four stages:
--   Coly         item codes starting with P   (settings: coly_prefix)
--   Jorr         item codes starting with J   (settings: jorr_prefix)
--   Final Ball   item codes starting with F or stock category final_ball
--   Packed Balls stock category standard (anything not matched above)
-- The closing figures come from daily_stock_closing (Daily Stock View). The user
-- confirms each stage, may enter a physical count and remarks, then submits. A
-- super admin approves (or rejects with a reason) within 48 hours.
--
--   draft -> submitted -> approved
--               \-> rejected -> (edit) -> submitted ...
--   approved -> (reopen, super admin) -> draft
--
-- Same pattern as rw_daily_reports: tables are read-only to clients, all writes
-- go through SECURITY DEFINER functions, figures are frozen at submit, the day is
-- locked while submitted / approved, every step is kept in history.
--
-- Rollback: supabase/rollbacks/20261210100000_stock_closing_report_down.sql
-- ============================================================================

-- 1. Settings -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stock_closing_report_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  start_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Karachi')::date,
  coly_prefix text NOT NULL DEFAULT 'P',
  jorr_prefix text NOT NULL DEFAULT 'J',
  final_prefix text NOT NULL DEFAULT 'F',
  reminder_time time NOT NULL DEFAULT '08:00',
  submit_by_time time NOT NULL DEFAULT '10:00',
  approve_hours integer NOT NULL DEFAULT 48 CHECK (approve_hours BETWEEN 1 AND 336),
  resubmit_hours integer NOT NULL DEFAULT 48 CHECK (resubmit_hours BETWEEN 1 AND 336),
  alert_time time NOT NULL DEFAULT '09:00',
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.stock_closing_report_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 2. Reports, lines, history, alert log ----------------------------------------

CREATE TABLE IF NOT EXISTS public.stock_closing_reports (
  report_date date PRIMARY KEY,
  overall_remark text NOT NULL DEFAULT '',
  confirmed_stages text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  snapshot jsonb,                       -- figures frozen at submit
  totals jsonb,                         -- {coly, jorr, final, packed} closing totals, set at submit
  due_from timestamptz,                 -- set on reject / reopen: re-submit clock starts here
  written_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  submitted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- What the user typed per item: physical count and remark.
CREATE TABLE IF NOT EXISTS public.stock_closing_report_lines (
  report_date date NOT NULL,
  planning_item_id uuid NOT NULL REFERENCES public.planning_items(id) ON DELETE CASCADE,
  physical_qty numeric,
  remark text NOT NULL DEFAULT '',
  PRIMARY KEY (report_date, planning_item_id)
);

CREATE TABLE IF NOT EXISTS public.stock_closing_report_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  action text NOT NULL CHECK (action IN ('saved','submitted','approved','rejected','reopened')),
  status text NOT NULL,
  remarks jsonb,
  note text,
  actor_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_closing_report_history_date_idx
  ON public.stock_closing_report_history (report_date, created_at);

CREATE TABLE IF NOT EXISTS public.stock_closing_report_alerts (
  report_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reminder','overdue','approval')),
  alert_count integer NOT NULL DEFAULT 0,
  last_alerted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_date, kind)
);

ALTER TABLE public.stock_closing_report_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_report_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_report_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_report_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read stock_closing_report_settings" ON public.stock_closing_report_settings;
CREATE POLICY "Read stock_closing_report_settings" ON public.stock_closing_report_settings FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Read stock_closing_reports" ON public.stock_closing_reports;
CREATE POLICY "Read stock_closing_reports" ON public.stock_closing_reports FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Read stock_closing_report_lines" ON public.stock_closing_report_lines;
CREATE POLICY "Read stock_closing_report_lines" ON public.stock_closing_report_lines FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Read stock_closing_report_history" ON public.stock_closing_report_history;
CREATE POLICY "Read stock_closing_report_history" ON public.stock_closing_report_history FOR SELECT TO public USING (true);

GRANT SELECT ON public.stock_closing_report_settings, public.stock_closing_reports,
  public.stock_closing_report_lines, public.stock_closing_report_history TO anon, authenticated, service_role;
GRANT ALL ON public.stock_closing_report_settings, public.stock_closing_reports,
  public.stock_closing_report_lines, public.stock_closing_report_history,
  public.stock_closing_report_alerts TO service_role;

-- 3. Helpers -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.scr_ref(p_date date)
RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT md5('stock_closing_report:' || p_date::text)::uuid $$;

CREATE OR REPLACE FUNCTION public.scr_clear_alerts(p_date date)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.notifications
     SET is_read = true, read_at = COALESCE(read_at, now())
   WHERE reference_type = 'stock_closing_report' AND reference_id = public.scr_ref(p_date) AND NOT is_read;
$$;

CREATE OR REPLACE FUNCTION public.scr_is_writer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.gate_pass_has_any_role(ARRAY['closing_data_poster','operational_manager','super_admin']) $$;

-- 4. The figures for one day ----------------------------------------------------
-- Closing comes from daily_stock_closing; physical count and remark from the
-- user's saved lines (physical defaults to the system closing). Used live while
-- the report is open and stored as the snapshot on submit.

CREATE OR REPLACE FUNCTION public.scr_figures(p_date date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH s AS (SELECT * FROM public.stock_closing_report_settings WHERE id),
  c AS (
    SELECT dsc.planning_item_id, pi.code, pi.name, pi.unit,
           COALESCE(dsc.opening_quantity, 0) AS opening,
           COALESCE(dsc.closing_quantity, 0) AS closing,
           COALESCE(l.physical_qty, dsc.closing_quantity, 0) AS physical_qty,
           COALESCE(l.remark, '') AS remark,
           CASE
             WHEN upper(pi.code) ~ ('^' || upper(s.coly_prefix) || '[-_ ]?[0-9]') THEN 'coly'
             WHEN upper(pi.code) ~ ('^' || upper(s.jorr_prefix) || '[-_ ]?[0-9]') THEN 'jorr'
             WHEN upper(pi.code) ~ ('^' || upper(s.final_prefix) || '[-_ ]?[0-9]') OR pi.stock_category = 'final_ball' THEN 'final'
             WHEN pi.stock_category = 'standard' THEN 'packed'
           END AS stage
      FROM public.daily_stock_closing dsc
      JOIN public.planning_items pi ON pi.id = dsc.planning_item_id
      CROSS JOIN s
      LEFT JOIN public.stock_closing_report_lines l
        ON l.report_date = dsc.closing_date AND l.planning_item_id = dsc.planning_item_id
     WHERE dsc.closing_date = p_date AND pi.is_active IS NOT FALSE
  )
  SELECT jsonb_build_object(
    'date', p_date,
    'stages', (
      SELECT jsonb_agg(jsonb_build_object(
        'key', st.key, 'name', st.name,
        'total', COALESCE((SELECT sum(closing) FROM c WHERE c.stage = st.key), 0),
        'physical_total', COALESCE((SELECT sum(physical_qty) FROM c WHERE c.stage = st.key), 0),
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'planning_item_id', planning_item_id, 'code', code, 'name', name, 'unit', unit,
            'opening', opening, 'closing', closing, 'physical_qty', physical_qty, 'remark', remark
          ) ORDER BY code) FROM c WHERE c.stage = st.key), '[]'::jsonb)
      ) ORDER BY st.ord)
      FROM (VALUES ('coly','Coly',1), ('jorr','Jorr',2), ('final','Final Ball',3), ('packed','Packed Balls',4)) st(key, name, ord)
    )
  );
$$;

-- 5. Per-day status (used by the UI and by the alert job) -----------------------
-- due_kind: reminder | overdue | approval | NULL (nothing outstanding)

CREATE OR REPLACE FUNCTION public.scr_days(p_from date, p_to date)
RETURNS TABLE (
  report_date date, is_active boolean, status text,
  submitted_at timestamptz, reviewed_at timestamptz, due_kind text, due_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH s AS (SELECT * FROM public.stock_closing_report_settings WHERE id),
  d AS (SELECT g::date AS report_date FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g)
  SELECT d.report_date,
         act.is_active,
         COALESCE(r.status, 'missing') AS status,
         r.submitted_at, r.reviewed_at,
         CASE
           WHEN NOT act.is_active OR d.report_date < s.start_date THEN NULL
           WHEN r.status = 'approved' THEN NULL
           WHEN r.status = 'submitted' THEN
             CASE WHEN now() >= r.submitted_at + make_interval(hours => s.approve_hours) THEN 'approval' END
           WHEN r.due_from IS NOT NULL THEN
             CASE WHEN now() >= r.due_from + make_interval(hours => s.resubmit_hours) THEN 'overdue' END
           WHEN now() >= ((d.report_date + 1)::timestamp + s.submit_by_time) AT TIME ZONE 'Asia/Karachi' THEN 'overdue'
           WHEN now() >= ((d.report_date + 1)::timestamp + s.reminder_time) AT TIME ZONE 'Asia/Karachi' THEN 'reminder'
         END AS due_kind,
         CASE
           WHEN NOT act.is_active OR d.report_date < s.start_date OR r.status = 'approved' THEN NULL
           WHEN r.status = 'submitted' THEN r.submitted_at + make_interval(hours => s.approve_hours)
           WHEN r.due_from IS NOT NULL THEN r.due_from + make_interval(hours => s.resubmit_hours)
           ELSE ((d.report_date + 1)::timestamp + s.submit_by_time) AT TIME ZONE 'Asia/Karachi'
         END AS due_at
    FROM d
    CROSS JOIN s
    LEFT JOIN public.stock_closing_reports r ON r.report_date = d.report_date
    CROSS JOIN LATERAL (
      SELECT EXISTS (SELECT 1 FROM public.daily_stock_closing WHERE closing_date = d.report_date) AS is_active
    ) act
   ORDER BY d.report_date DESC;
$$;

-- 6. Writing, submitting, reviewing, reopening ----------------------------------

CREATE OR REPLACE FUNCTION public.scr_save(
  p_date date, p_overall text, p_lines jsonb, p_confirmed text[], p_submit boolean DEFAULT false
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.stock_closing_reports%ROWTYPE;
  v_overall text := btrim(COALESCE(p_overall, ''));
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_conf text[] := COALESCE(p_confirmed, '{}');
  v_fig jsonb;
  v_totals jsonb;
  v_bad integer;
BEGIN
  IF NOT public.scr_is_writer() THEN
    RAISE EXCEPTION 'You do not have access to submit the daily closing report.';
  END IF;
  IF p_date IS NULL OR p_date > v_today THEN
    RAISE EXCEPTION 'A report cannot be written for a future date.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.daily_stock_closing WHERE closing_date = p_date) THEN
    RAISE EXCEPTION 'There is no stock closing for this date.';
  END IF;

  SELECT * INTO v_row FROM public.stock_closing_reports WHERE report_date = p_date FOR UPDATE;
  IF FOUND AND v_row.status IN ('submitted','approved') THEN
    RAISE EXCEPTION 'This report is % and can no longer be edited.', v_row.status;
  END IF;

  -- status stays 'rejected' while being edited so the rejection reason stays visible
  INSERT INTO public.stock_closing_reports (report_date, overall_remark, confirmed_stages, status, written_by)
  VALUES (p_date, v_overall, v_conf, 'draft', v_user)
  ON CONFLICT (report_date) DO UPDATE
    SET overall_remark = EXCLUDED.overall_remark, confirmed_stages = EXCLUDED.confirmed_stages,
        written_by = v_user, updated_at = now();

  DELETE FROM public.stock_closing_report_lines WHERE report_date = p_date;
  INSERT INTO public.stock_closing_report_lines (report_date, planning_item_id, physical_qty, remark)
  SELECT p_date, (e->>'planning_item_id')::uuid, NULLIF(e->>'physical_qty', '')::numeric, btrim(COALESCE(e->>'remark', ''))
    FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) e
   WHERE EXISTS (SELECT 1 FROM public.daily_stock_closing d
                  WHERE d.closing_date = p_date AND d.planning_item_id = (e->>'planning_item_id')::uuid);

  INSERT INTO public.stock_closing_report_history (report_date, action, status, remarks, actor_id)
  VALUES (p_date, 'saved', COALESCE(v_row.status, 'draft'),
          jsonb_build_object('overall_remark', v_overall, 'confirmed_stages', to_jsonb(v_conf)), v_user);

  IF p_submit THEN
    IF NOT (v_conf @> ARRAY['coly','jorr','final','packed']) THEN
      RAISE EXCEPTION 'Confirm all four stages (Coly, Jorr, Final Ball, Packed Balls) before submitting.';
    END IF;
    v_fig := public.scr_figures(p_date);
    SELECT count(*) INTO v_bad
      FROM jsonb_array_elements(v_fig->'stages') st, jsonb_array_elements(st->'items') it
     WHERE (it->>'physical_qty')::numeric <> (it->>'closing')::numeric
       AND btrim(COALESCE(it->>'remark', '')) = '';
    IF v_bad > 0 THEN
      RAISE EXCEPTION 'Add a remark for each of the % item(s) where the physical count differs from the system closing.', v_bad;
    END IF;
    SELECT jsonb_object_agg(st->>'key', (st->>'total')::numeric) INTO v_totals
      FROM jsonb_array_elements(v_fig->'stages') st;

    UPDATE public.stock_closing_reports
       SET status = 'submitted', snapshot = v_fig, totals = v_totals,
           submitted_by = v_user, submitted_at = now(), due_from = NULL,
           reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, updated_at = now()
     WHERE report_date = p_date;
    INSERT INTO public.stock_closing_report_history (report_date, action, status, remarks, actor_id)
    VALUES (p_date, 'submitted', 'submitted',
            jsonb_build_object('overall_remark', v_overall, 'confirmed_stages', to_jsonb(v_conf)), v_user);

    PERFORM public.scr_clear_alerts(p_date);
    PERFORM public.notify_role(
      ARRAY['super_admin']::app_role[], 'Daily closing report awaiting approval',
      'The daily closing report for ' || to_char(p_date, 'DD Mon YYYY') || ' was submitted and needs your approval.',
      'warning', 'planning', '/planning/closing-report?date=' || p_date::text,
      'stock_closing_report', public.scr_ref(p_date), v_user, v_user);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.scr_review(p_date date, p_approve boolean, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.stock_closing_reports%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RAISE EXCEPTION 'Only a super admin can approve the daily closing report.';
  END IF;
  SELECT * INTO v_row FROM public.stock_closing_reports WHERE report_date = p_date FOR UPDATE;
  IF NOT FOUND OR v_row.status <> 'submitted' THEN
    RAISE EXCEPTION 'There is no submitted report for this date.';
  END IF;
  IF NOT p_approve AND v_note IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the report.';
  END IF;

  UPDATE public.stock_closing_reports
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         reviewed_by = v_user, reviewed_at = now(), review_note = v_note,
         due_from = CASE WHEN p_approve THEN NULL ELSE now() END, updated_at = now()
   WHERE report_date = p_date;
  INSERT INTO public.stock_closing_report_history (report_date, action, status, remarks, note, actor_id)
  VALUES (p_date, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
          CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
          jsonb_build_object('overall_remark', v_row.overall_remark), v_note, v_user);

  PERFORM public.scr_clear_alerts(p_date);
  IF NOT p_approve THEN
    PERFORM public.notify_role(
      ARRAY['closing_data_poster','operational_manager']::app_role[], 'Daily closing report rejected',
      'The report for ' || to_char(p_date, 'DD Mon YYYY') || ' was rejected: ' || v_note || ' Please correct and resubmit.',
      'error', 'planning', '/planning/closing-report?date=' || p_date::text,
      'stock_closing_report', public.scr_ref(p_date), v_user, v_user);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.scr_reopen(p_date date, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.stock_closing_reports%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RAISE EXCEPTION 'Only a super admin can reopen an approved report.';
  END IF;
  IF v_note IS NULL THEN
    RAISE EXCEPTION 'Give a reason for reopening the report.';
  END IF;
  SELECT * INTO v_row FROM public.stock_closing_reports WHERE report_date = p_date FOR UPDATE;
  IF NOT FOUND OR v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved report can be reopened.';
  END IF;

  UPDATE public.stock_closing_reports
     SET status = 'draft', review_note = 'Reopened: ' || v_note, due_from = now(), updated_at = now()
   WHERE report_date = p_date;
  INSERT INTO public.stock_closing_report_history (report_date, action, status, remarks, note, actor_id)
  VALUES (p_date, 'reopened', 'draft', jsonb_build_object('overall_remark', v_row.overall_remark), v_note, v_user);

  PERFORM public.notify_role(
    ARRAY['closing_data_poster','operational_manager']::app_role[], 'Daily closing report reopened',
    'The report for ' || to_char(p_date, 'DD Mon YYYY') || ' was reopened: ' || v_note || ' Please correct and resubmit.',
    'warning', 'planning', '/planning/closing-report?date=' || p_date::text,
    'stock_closing_report', public.scr_ref(p_date), v_user, v_user);
END;
$$;

CREATE OR REPLACE FUNCTION public.scr_settings_save(
  p_enabled boolean, p_start_date date, p_coly_prefix text, p_jorr_prefix text, p_final_prefix text,
  p_reminder_time time, p_submit_by_time time, p_approve_hours integer, p_resubmit_hours integer, p_alert_time time
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RAISE EXCEPTION 'Only a super admin can change the report settings.';
  END IF;
  IF p_approve_hours IS NULL OR p_resubmit_hours IS NULL
     OR LEAST(p_approve_hours, p_resubmit_hours) < 1
     OR GREATEST(p_approve_hours, p_resubmit_hours) > 336 THEN
    RAISE EXCEPTION 'Hours must be between 1 and 336.';
  END IF;
  IF p_reminder_time IS NULL OR p_submit_by_time IS NULL OR p_reminder_time > p_submit_by_time THEN
    RAISE EXCEPTION 'The reminder time must not be after the submission deadline.';
  END IF;
  IF COALESCE(btrim(p_coly_prefix), '') !~ '^[A-Za-z]{1,6}$'
     OR COALESCE(btrim(p_jorr_prefix), '') !~ '^[A-Za-z]{1,6}$'
     OR COALESCE(btrim(p_final_prefix), '') !~ '^[A-Za-z]{1,6}$' THEN
    RAISE EXCEPTION 'Item code prefixes must be 1 to 6 letters.';
  END IF;
  UPDATE public.stock_closing_report_settings
     SET enabled = COALESCE(p_enabled, true),
         start_date = COALESCE(p_start_date, start_date),
         coly_prefix = upper(btrim(p_coly_prefix)), jorr_prefix = upper(btrim(p_jorr_prefix)),
         final_prefix = upper(btrim(p_final_prefix)),
         reminder_time = p_reminder_time, submit_by_time = p_submit_by_time,
         approve_hours = p_approve_hours, resubmit_hours = p_resubmit_hours,
         alert_time = COALESCE(p_alert_time, '09:00'),
         updated_by = public.app_user_id(), updated_at = now()
   WHERE id;
END;
$$;

-- 7. Closing entries of a submitted / approved day are locked -------------------

CREATE OR REPLACE FUNCTION public.scr_block_locked_day()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_dates date[];
  v_hit record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_dates := ARRAY[NEW.closing_date];
  ELSIF TG_OP = 'DELETE' THEN
    v_dates := ARRAY[OLD.closing_date];
  ELSE
    v_dates := ARRAY[OLD.closing_date, NEW.closing_date];
  END IF;

  SELECT report_date, status INTO v_hit
    FROM public.stock_closing_reports
   WHERE report_date = ANY (v_dates) AND status IN ('submitted','approved')
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'The daily closing report for % is %. Stock closing for that day is locked until a super admin reopens the report.',
      to_char(v_hit.report_date, 'DD Mon YYYY'), v_hit.status;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS daily_stock_closing_lock_day ON public.daily_stock_closing;
CREATE TRIGGER daily_stock_closing_lock_day BEFORE INSERT OR UPDATE OR DELETE ON public.daily_stock_closing
  FOR EACH ROW EXECUTE FUNCTION public.scr_block_locked_day();

-- 8. The recurring check ---------------------------------------------------------
-- Runs every 15 minutes. A date is alerted as soon as it becomes due, then once
-- per Pakistan day at the first run on or after alert_time.

CREATE OR REPLACE FUNCTION public.scr_notify_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s public.stock_closing_report_settings%ROWTYPE;
  r record;
  v_now_pk timestamp := now() AT TIME ZONE 'Asia/Karachi';
  v_label text;
  v_link text;
  v_n integer := 0;
BEGIN
  SELECT * INTO s FROM public.stock_closing_report_settings WHERE id;
  IF NOT FOUND OR NOT s.enabled THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT d.report_date, d.due_kind, COALESCE(a.alert_count, 0) AS alert_count
      FROM public.scr_days(GREATEST(s.start_date, v_now_pk::date - 60), v_now_pk::date - 1) d
      LEFT JOIN public.stock_closing_report_alerts a
        ON a.report_date = d.report_date AND a.kind = d.due_kind
     WHERE d.due_kind IS NOT NULL
       AND (a.report_date IS NULL
            OR ((a.last_alerted_at AT TIME ZONE 'Asia/Karachi')::date < v_now_pk::date AND v_now_pk::time >= s.alert_time))
     ORDER BY d.report_date
  LOOP
    v_label := to_char(r.report_date, 'DD Mon YYYY');
    v_link := '/planning/closing-report?date=' || r.report_date::text;
    PERFORM public.scr_clear_alerts(r.report_date);

    IF r.due_kind = 'reminder' THEN
      PERFORM public.notify_role(
        ARRAY['closing_data_poster','operational_manager']::app_role[], 'Daily closing report due',
        'Please confirm the stock closing and submit the daily closing report for ' || v_label
          || ' by ' || to_char(s.submit_by_time, 'HH24:MI') || '.',
        'warning', 'planning', v_link, 'stock_closing_report', public.scr_ref(r.report_date), NULL, NULL);
    ELSIF r.due_kind = 'overdue' THEN
      PERFORM public.notify_role(
        ARRAY['super_admin','closing_data_poster','operational_manager']::app_role[], 'Daily closing report overdue',
        'Day ' || (r.alert_count + 1) || ' · The daily closing report for ' || v_label || ' has not been submitted.',
        'error', 'planning', v_link, 'stock_closing_report', public.scr_ref(r.report_date), NULL, NULL);
    ELSE
      PERFORM public.notify_role(
        ARRAY['super_admin']::app_role[], 'Daily closing report awaiting approval',
        'Day ' || (r.alert_count + 1) || ' · The report for ' || v_label
          || ' has waited more than ' || s.approve_hours || ' hours for approval.',
        'error', 'planning', v_link, 'stock_closing_report', public.scr_ref(r.report_date), NULL, NULL);
    END IF;

    INSERT INTO public.stock_closing_report_alerts (report_date, kind, alert_count, last_alerted_at)
    VALUES (r.report_date, r.due_kind, 1, now())
    ON CONFLICT (report_date, kind) DO UPDATE
      SET alert_count = public.stock_closing_report_alerts.alert_count + 1, last_alerted_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'stock-closing-report-due';
    PERFORM cron.schedule('stock-closing-report-due', '*/15 * * * *', 'SELECT public.scr_notify_due()');
  END IF;
END $$;

-- 9. Permissions ----------------------------------------------------------------

GRANT EXECUTE ON FUNCTION
  public.scr_figures(date),
  public.scr_days(date, date),
  public.scr_save(date, text, jsonb, text[], boolean),
  public.scr_review(date, boolean, text),
  public.scr_reopen(date, text),
  public.scr_settings_save(boolean, date, text, text, text, time, time, integer, integer, time)
TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.scr_notify_due(),
  public.scr_clear_alerts(date)
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
