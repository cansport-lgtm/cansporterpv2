-- ============================================================================
-- Staff gate pass: From / To timing on a half-day pass
-- ----------------------------------------------------------------------------
-- A normal half-day pass is for someone who LEAVES in the second half: the day
-- becomes Half day when the guard scans them out. This adds the other case: a
-- staff member whose half day is the FIRST half and who comes in for the
-- second half. HR gives the window they are away (From, To, e.g. 09:00-13:00).
--
--   * from_time / to_time are optional and only valid on a half_day pass; both
--     or neither, From earlier than To.
--   * Such a pass needs no gate scan (nobody leaves). When the approver
--     approves it, the day is marked Half day in HR attendance at once (row
--     created if missing, check_in / check_out untouched) and the pass closes
--     as 'returned' with a note. The existing attendance trigger then keeps the
--     day at half day, so the late arrival is never counted as 'late'.
--   * Passes without a window behave exactly as before.
-- Rollback: supabase/rollbacks/20261201150000_staff_gate_pass_from_to_down.sql
-- ============================================================================

ALTER TABLE public.staff_gate_passes
  ADD COLUMN IF NOT EXISTS from_time time,
  ADD COLUMN IF NOT EXISTS to_time time;

ALTER TABLE public.staff_gate_passes DROP CONSTRAINT IF EXISTS staff_gate_passes_window_check;
ALTER TABLE public.staff_gate_passes ADD CONSTRAINT staff_gate_passes_window_check CHECK (
  (from_time IS NULL AND to_time IS NULL)
  OR (pass_kind = 'half_day' AND from_time IS NOT NULL AND to_time IS NOT NULL AND from_time < to_time));

-- Apply: the 7-argument version is replaced (same arguments + two optional ones).
DROP FUNCTION IF EXISTS public.staff_gate_pass_apply(uuid, text, text, integer, time, date, text);

CREATE OR REPLACE FUNCTION public.staff_gate_pass_apply(
  p_employee_id uuid, p_kind text, p_reason text,
  p_expected_minutes integer DEFAULT NULL, p_leave_time time DEFAULT NULL,
  p_pass_date date DEFAULT NULL, p_destination text DEFAULT NULL,
  p_from_time time DEFAULT NULL, p_to_time time DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  e public.employees%ROWTYPE;
  g public.staff_gate_passes%ROWTYPE;
  s public.staff_gate_pass_settings%ROWTYPE;
  v_today date := public.staff_gate_pass_today();
  v_date date := COALESCE(p_pass_date, public.staff_gate_pass_today());
  v_other text;
  v_self boolean;
  v_auto boolean;
  v_window text;
BEGIN
  IF p_kind NOT IN ('half_day','short_leave','official_duty') THEN
    RAISE EXCEPTION 'Choose Half day, Short leave or Official duty.';
  END IF;
  IF (p_from_time IS NULL) <> (p_to_time IS NULL) THEN
    RAISE EXCEPTION 'Give both From and To, or leave both blank.';
  END IF;
  IF p_from_time IS NOT NULL THEN
    IF p_kind <> 'half_day' THEN
      RAISE EXCEPTION 'From / To timing is only for a half-day pass.';
    END IF;
    IF p_from_time >= p_to_time THEN
      RAISE EXCEPTION 'From must be earlier than To.';
    END IF;
  END IF;
  SELECT * INTO e FROM public.employees WHERE id = p_employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff member not found.';
  END IF;
  v_self := e.app_user_id IS NOT NULL AND e.app_user_id = public.app_user_id();
  IF NOT (public.staff_gate_pass_can('apply') OR (v_self AND p_kind = 'official_duty')) THEN
    IF v_self THEN
      RAISE EXCEPTION 'You can raise an Official duty pass for yourself; half days and short leaves are raised by HR.';
    END IF;
    RAISE EXCEPTION 'Only HR (HR manager / officer) or the staff gate pass approver can apply for a staff gate pass.';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Give the reason for the pass.';
  END IF;
  IF p_kind = 'official_duty' AND NULLIF(btrim(p_destination), '') IS NULL THEN
    RAISE EXCEPTION 'Give the destination (where the company work is).';
  END IF;
  IF v_date < v_today THEN
    RAISE EXCEPTION 'A gate pass cannot be made for a past date.';
  END IF;
  IF v_date > v_today + 7 THEN
    RAISE EXCEPTION 'A gate pass can be made at most 7 days ahead.';
  END IF;
  IF NOT COALESCE(e.is_active, true) THEN
    RAISE EXCEPTION 'Staff member % is not active.', e.employee_code;
  END IF;
  SELECT * INTO s FROM public.staff_gate_pass_settings WHERE id;

  SELECT pass_number || ' (' || replace(status, '_', ' ') || ')' INTO v_other
    FROM public.staff_gate_passes
   WHERE employee_id = p_employee_id AND pass_date = v_date
     AND status IN ('pending_approval','approved','out')
   LIMIT 1;
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'Staff member % already has gate pass % for %.', e.employee_code, v_other, to_char(v_date, 'DD Mon');
  END IF;

  v_auto := p_kind = 'official_duty' AND COALESCE(e.field_duty_allowed, false);
  v_window := CASE WHEN p_from_time IS NOT NULL
                   THEN to_char(p_from_time, 'HH24:MI') || '–' || to_char(p_to_time, 'HH24:MI') END;

  INSERT INTO public.staff_gate_passes
    (pass_kind, pass_date, employee_id, department_id, reason, destination, expected_minutes, leave_time, created_by,
     status, approved_at, approval_remarks, from_time, to_time)
  VALUES
    (p_kind, v_date, p_employee_id, e.department_id, btrim(p_reason), NULLIF(btrim(p_destination), ''),
     CASE WHEN p_kind = 'short_leave' THEN COALESCE(p_expected_minutes, s.default_expected_minutes)
          WHEN p_kind = 'official_duty' THEN COALESCE(p_expected_minutes, s.official_default_expected_minutes) END,
     p_leave_time, public.app_user_id(),
     CASE WHEN v_auto THEN 'approved' ELSE 'pending_approval' END,
     CASE WHEN v_auto THEN now() END,
     CASE WHEN v_auto THEN 'Auto-approved: field duty allowed' END,
     p_from_time, p_to_time)
  RETURNING * INTO g;

  PERFORM public.staff_gate_pass_log(g.id, 'applied',
    initcap(substr(public.staff_gate_pass_kind_text(g), 1, 1)) || substr(public.staff_gate_pass_kind_text(g), 2)
    || COALESCE(' ' || v_window, '')
    || ': ' || btrim(p_reason) || CASE WHEN v_self THEN ' (raised by the staff member)' ELSE '' END);

  IF v_auto THEN
    PERFORM public.staff_gate_pass_log(g.id, 'approved', 'Auto-approved — field duty allowed for this staff member');
  ELSE
    PERFORM public.staff_gate_pass_notify(g, 'Staff gate pass needs approval',
      public.staff_gate_pass_label(g) || ' — ' || public.staff_gate_pass_kind_text(g) || COALESCE(' ' || v_window, '')
        || ' on ' || to_char(v_date, 'DD Mon') || ': ' || btrim(p_reason),
      'info', false, true);
  END IF;
  RETURN g.id;
END;
$function$;

-- Mark the day Half day for a pass that has a From / To window (no gate scan).
CREATE OR REPLACE FUNCTION public.staff_gate_pass_mark_half_day_window(p_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  g public.staff_gate_passes%ROWTYPE;
  v_remark text;
  v_before text;
  v_n integer := 0;
BEGIN
  SELECT * INTO g FROM public.staff_gate_passes WHERE id = p_id;
  IF NOT FOUND OR g.pass_kind <> 'half_day' OR g.from_time IS NULL OR g.attendance_effect = 'absent' THEN RETURN 0; END IF;
  v_remark := 'Half day ' || to_char(g.from_time, 'HH24:MI') || '–' || to_char(g.to_time, 'HH24:MI')
              || ' on gate pass ' || g.pass_number;

  SELECT a.status INTO v_before FROM public.attendance a
   WHERE a.employee_id = g.employee_id AND a.attendance_date = g.pass_date;

  UPDATE public.staff_gate_passes
     SET attendance_effect = 'half_day', attendance_marked_at = COALESCE(attendance_marked_at, now()),
         updated_at = now()
   WHERE id = p_id;

  INSERT INTO public.attendance AS a (employee_id, attendance_date, status, remarks)
  VALUES (g.employee_id, g.pass_date, 'half_day', v_remark)
  ON CONFLICT (employee_id, attendance_date) DO UPDATE
     SET status = 'half_day',
         remarks = CASE WHEN COALESCE(a.remarks, '') ILIKE '%' || g.pass_number || '%' THEN a.remarks
                        ELSE concat_ws(' · ', NULLIF(btrim(a.remarks), ''), v_remark) END,
         updated_at = now();
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE public.staff_gate_passes SET half_day_marked_at = now(), half_day_rows = v_n, updated_at = now()
   WHERE id = p_id;
  PERFORM public.staff_gate_pass_log(p_id, 'half_day_marked',
    'Marked Half day (' || to_char(g.from_time, 'HH24:MI') || '–' || to_char(g.to_time, 'HH24:MI') || ') for '
    || to_char(g.pass_date, 'DD Mon YYYY') || ' in HR attendance'
    || CASE WHEN v_before IS NULL THEN ' (attendance row created)'
            WHEN v_before = 'half_day' THEN ''
            ELSE ' (was ' || replace(v_before, '_', ' ') || ')' END,
    jsonb_build_object('rows', v_n, 'previous_status', v_before));
  RETURN v_n;
END;
$function$;

-- Review: identical to the previous version, plus the From / To branch on approval.
CREATE OR REPLACE FUNCTION public.staff_gate_pass_review(p_id uuid, p_approve boolean, p_remarks text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  g public.staff_gate_passes%ROWTYPE;
  v_status text := CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
BEGIN
  IF NOT public.staff_gate_pass_can('approve') THEN
    RAISE EXCEPTION 'Only the staff gate pass approver can approve or reject staff passes.';
  END IF;
  SELECT * INTO g FROM public.staff_gate_passes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate pass not found.';
  END IF;
  IF g.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Gate pass % is not waiting for approval.', g.pass_number;
  END IF;
  IF NOT p_approve AND NULLIF(btrim(p_remarks), '') IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the pass.';
  END IF;
  IF p_approve AND g.pass_date < public.staff_gate_pass_today() THEN
    RAISE EXCEPTION 'Gate pass % was for %, which has passed.', g.pass_number, to_char(g.pass_date, 'DD Mon');
  END IF;

  UPDATE public.staff_gate_passes
     SET status = v_status, approved_by = public.app_user_id(), approved_at = now(),
         approval_remarks = NULLIF(btrim(p_remarks), ''), updated_at = now()
   WHERE id = p_id
  RETURNING * INTO g;
  PERFORM public.staff_gate_pass_log(p_id, v_status, NULLIF(btrim(p_remarks), ''));

  -- Half day with a From / To window: nobody goes through the gate, so mark the day now and close the pass.
  IF p_approve AND g.pass_kind = 'half_day' AND g.from_time IS NOT NULL THEN
    PERFORM public.staff_gate_pass_mark_half_day_window(p_id);
    UPDATE public.staff_gate_passes
       SET status = 'returned', closed_at = now(), updated_at = now(),
           close_note = 'Half day ' || to_char(from_time, 'HH24:MI') || '–' || to_char(to_time, 'HH24:MI')
                        || ' — comes in for the rest of the day, no gate scan needed'
     WHERE id = p_id
    RETURNING * INTO g;
  END IF;

  PERFORM public.staff_gate_pass_notify(g, 'Staff gate pass ' || v_status,
    public.staff_gate_pass_label(g) || ' for ' || to_char(g.pass_date, 'DD Mon') || COALESCE(': ' || NULLIF(btrim(p_remarks), ''), ''),
    CASE WHEN p_approve THEN 'success' ELSE 'warning' END, true, false);
  RETURN v_status;
END;
$function$;

GRANT EXECUTE ON FUNCTION
  public.staff_gate_pass_apply(uuid, text, text, integer, time, date, text, time, time),
  public.staff_gate_pass_review(uuid, boolean, text)
  TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.staff_gate_pass_mark_half_day_window(uuid) FROM PUBLIC, anon, authenticated;
