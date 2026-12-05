-- Back to: writers = closing_data_poster / operational_manager / super_admin; approver = super admin.
CREATE OR REPLACE FUNCTION public.scr_is_writer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.gate_pass_has_any_role(ARRAY['closing_data_poster','operational_manager','super_admin']) $$;

DO $mig$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef('public.scr_review(date,boolean,text)'::regprocedure);
  v_def := replace(v_def,
    'IF NOT public.scr_has_planning_access() THEN
    RAISE EXCEPTION ''You need Production Planning access to approve the daily closing report.'';',
    'IF NOT public.gate_pass_has_any_role(ARRAY[''super_admin'']) THEN
    RAISE EXCEPTION ''Only a super admin can approve the daily closing report.'';');
  EXECUTE v_def;
END
$mig$;
DROP FUNCTION IF EXISTS public.scr_has_planning_access();
