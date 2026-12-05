-- Daily closing report: anyone with Production Planning access can submit, and a different
-- person with that access can approve or reject. Reopening an approved day stays super admin only.
-- "Access" = super admin, a role scoped to planning (production_operator, closing_data_poster,
-- operational_manager), or a module_permissions row for planning with can_view.
-- Rollback: supabase/rollbacks/20261214100000_closing_report_planning_access_down.sql

CREATE OR REPLACE FUNCTION public.scr_has_planning_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.gate_pass_has_any_role(ARRAY['super_admin','production_operator','closing_data_poster','operational_manager'])
      OR EXISTS (SELECT 1 FROM public.module_permissions mp
                  WHERE mp.user_id = public.app_user_id() AND mp.module_name = 'planning' AND mp.can_view)
$$;

CREATE OR REPLACE FUNCTION public.scr_is_writer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.scr_has_planning_access() $$;

DO $mig$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef('public.scr_review(date,boolean,text)'::regprocedure);
  v_def := replace(v_def,
    'IF NOT public.gate_pass_has_any_role(ARRAY[''super_admin'']) THEN
    RAISE EXCEPTION ''Only a super admin can approve the daily closing report.'';',
    'IF NOT public.scr_has_planning_access() THEN
    RAISE EXCEPTION ''You need Production Planning access to approve the daily closing report.'';');
  IF v_def NOT LIKE '%scr_has_planning_access%' THEN RAISE EXCEPTION 'scr_review was not patched'; END IF;
  EXECUTE v_def;
END
$mig$;

GRANT EXECUTE ON FUNCTION public.scr_has_planning_access() TO anon, authenticated;
