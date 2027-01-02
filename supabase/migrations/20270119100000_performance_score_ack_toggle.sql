-- ============================================================================
-- Performance: on/off switch for the daily score acknowledgement screen.
--
-- Super admins and HR managers only. Switching someone on starts from that
-- day, so earlier days are never asked for.
--
-- Rollback: supabase/rollbacks/20270119100000_performance_score_ack_toggle_down.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.performance_set_score_ack(p_employee_id uuid, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin', 'hr_manager']) THEN
    RAISE EXCEPTION 'Only a super admin or HR manager can change this.';
  END IF;

  IF NOT p_active THEN
    UPDATE public.performance_score_ack_settings SET is_active = false
     WHERE employee_id = p_employee_id;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.employees
                  WHERE id = p_employee_id AND is_active AND app_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Link a login to this employee first.';
  END IF;
  INSERT INTO public.performance_score_ack_settings AS s (employee_id, start_date)
  VALUES (p_employee_id, (now() AT TIME ZONE 'Asia/Karachi')::date)
  ON CONFLICT (employee_id) DO UPDATE
     SET is_active = true, start_date = EXCLUDED.start_date
   WHERE NOT s.is_active;
END;
$$;
REVOKE ALL ON FUNCTION public.performance_set_score_ack(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.performance_set_score_ack(uuid, boolean) TO anon, authenticated, service_role;
