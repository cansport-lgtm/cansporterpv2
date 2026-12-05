-- Daily closing report: the person who submitted a report cannot approve or reject it.
-- One person submits, a different super admin approves. Everything else in scr_review is unchanged.
-- Rollback: supabase/rollbacks/20261213100000_closing_report_separate_approver_down.sql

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
  IF v_row.submitted_by IS NOT NULL AND v_row.submitted_by = v_user THEN
    RAISE EXCEPTION 'You submitted this report, so someone else must approve it.';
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
