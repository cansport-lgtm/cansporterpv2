-- MPH loss reasons: only a super admin can approve/reject. Production coordinator still saves and submits.
--   p_decisions: [{department_id, decision: 'approved' | 'rejected', remarks}]

CREATE OR REPLACE FUNCTION public.mph_loss_report_hr_review(p_report_id uuid, p_decisions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_name text;
  r public.mph_loss_reports%ROWTYPE;
  x jsonb;
  v_dept uuid;
  v_decision text;
  v_remarks text;
  v_dname text;
  v_pending integer;
  v_rejected integer;
  v_rejected_names text;
  v_link text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to review MPH loss reasons.';
  END IF;
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RAISE EXCEPTION 'Only a super admin can approve MPH loss reasons.';
  END IF;
  SELECT full_name INTO v_name FROM public.app_users WHERE id = v_uid;

  SELECT * INTO r FROM public.mph_loss_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'submitted' OR NOT r.hr_flow THEN
    RAISE EXCEPTION 'This report is not waiting for HR approval.';
  END IF;
  IF jsonb_array_length(COALESCE(p_decisions, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Choose approve or reject for at least one department.';
  END IF;

  FOR x IN SELECT * FROM jsonb_array_elements(p_decisions) LOOP
    v_dept := (x->>'department_id')::uuid;
    v_decision := x->>'decision';
    v_remarks := NULLIF(btrim(x->>'remarks'), '');
    IF v_decision NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'Decision must be approved or rejected.';
    END IF;
    SELECT department_name INTO v_dname FROM public.mph_loss_report_departments
     WHERE report_id = r.id AND department_id = v_dept AND superseded_at IS NULL AND hr_status = 'pending';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A department in this review is not pending HR approval. Refresh the page.';
    END IF;
    IF v_decision = 'rejected' AND v_remarks IS NULL THEN
      RAISE EXCEPTION '%: write the remarks for the rejection.', v_dname;
    END IF;
    UPDATE public.mph_loss_report_departments SET
      hr_status = v_decision, hr_remarks = v_remarks,
      hr_by = v_uid, hr_by_name = v_name, hr_at = now()
     WHERE report_id = r.id AND department_id = v_dept AND superseded_at IS NULL;
  END LOOP;

  SELECT count(*) FILTER (WHERE hr_status = 'pending'),
         count(*) FILTER (WHERE hr_status = 'rejected'),
         string_agg(department_name, ', ' ORDER BY department_name) FILTER (WHERE hr_status = 'rejected')
    INTO v_pending, v_rejected, v_rejected_names
    FROM public.mph_loss_report_departments
   WHERE report_id = r.id AND superseded_at IS NULL;

  v_link := '/labour/mph-loss-reasons?date=' || to_char(r.report_date, 'YYYY-MM-DD');

  IF v_pending = 0 THEN
    IF v_rejected > 0 THEN
      -- Back to the coordinator; approved departments stay locked.
      UPDATE public.mph_loss_reports SET status = 'draft', updated_by = v_uid, updated_by_name = v_name
       WHERE id = r.id RETURNING * INTO r;
      PERFORM public.notify_role(ARRAY['production_coordinator']::app_role[],
        'MPH loss reasons rejected by HR',
        r.report_number || ' · ' || to_char(r.report_date, 'DD Mon YYYY') || ' · rejected: ' || v_rejected_names
          || ' — correct them and submit again',
        'warning', 'labour', v_link, 'mph_loss_report', r.id, v_uid, v_uid);
    ELSE
      UPDATE public.mph_loss_reports SET updated_by = v_uid, updated_by_name = v_name
       WHERE id = r.id RETURNING * INTO r;
      PERFORM public.notify_role(ARRAY['production_coordinator']::app_role[],
        'MPH loss reasons approved by HR',
        r.report_number || ' · ' || to_char(r.report_date, 'DD Mon YYYY') || ' — all departments approved',
        'info', 'labour', v_link, 'mph_loss_report', r.id, v_uid, v_uid);
    END IF;
  END IF;

  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'pending', v_pending, 'rejected', v_rejected);
END;
$$;

-- The app signs in through its own auth, so requests arrive as anon; the roles are checked inside the function.

REVOKE ALL ON FUNCTION public.mph_loss_report_hr_review(uuid, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.mph_loss_report_hr_review(uuid, jsonb) TO anon, authenticated;
