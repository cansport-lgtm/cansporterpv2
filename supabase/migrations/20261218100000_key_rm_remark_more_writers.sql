-- Let material consumption officers and store operators write key RM remarks.
CREATE OR REPLACE FUNCTION public.key_rm_remark_is_writer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.gate_pass_has_any_role(ARRAY['material_consumption_manager','material_consumption_officer','store_operator','super_admin']) $$;

CREATE OR REPLACE FUNCTION public.key_rm_remark_save(p_date date, p_remarks text, p_submit boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.consumption_key_rm_remarks%ROWTYPE;
  v_text text := btrim(COALESCE(p_remarks, ''));
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
BEGIN
  IF NOT public.key_rm_remark_is_writer() THEN
    RAISE EXCEPTION 'You do not have permission to write key raw material remarks.';
  END IF;
  IF p_date IS NULL OR p_date > v_today THEN
    RAISE EXCEPTION 'Remarks cannot be written for a future date.';
  END IF;
  IF p_submit AND v_text = '' THEN
    RAISE EXCEPTION 'Write the remarks before submitting.';
  END IF;

  SELECT * INTO v_row FROM public.consumption_key_rm_remarks WHERE report_date = p_date FOR UPDATE;
  IF FOUND AND v_row.status IN ('submitted','approved') THEN
    RAISE EXCEPTION 'These remarks are % and can no longer be edited.', v_row.status;
  END IF;

  INSERT INTO public.consumption_key_rm_remarks (report_date, remarks, status, written_by)
  VALUES (p_date, v_text, 'draft', v_user)
  ON CONFLICT (report_date) DO UPDATE
    SET remarks = EXCLUDED.remarks, status = 'draft', written_by = v_user, updated_at = now();
  INSERT INTO public.consumption_key_rm_remark_history (report_date, action, status, remarks, actor_id)
  VALUES (p_date, 'saved', 'draft', v_text, v_user);

  IF p_submit THEN
    UPDATE public.consumption_key_rm_remarks
       SET status = 'submitted', submitted_by = v_user, submitted_at = now(),
           reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, updated_at = now()
     WHERE report_date = p_date;
    INSERT INTO public.consumption_key_rm_remark_history (report_date, action, status, remarks, actor_id)
    VALUES (p_date, 'submitted', 'submitted', v_text, v_user);

    PERFORM public.key_rm_remark_clear_alerts(p_date);
    PERFORM public.notify_role(
      ARRAY['super_admin']::app_role[], 'Key RM remarks awaiting approval',
      'Key raw material remarks for ' || to_char(p_date, 'DD Mon YYYY') || ' were submitted and need your approval.',
      'warning', 'consumption', '/consumption/key-raw-materials?date=' || p_date::text,
      'key_rm_remark', public.key_rm_remark_ref(p_date), v_user, v_user);
  END IF;
END;
$$;
