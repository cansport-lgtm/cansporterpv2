CREATE OR REPLACE FUNCTION public.scr_has_planning_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.gate_pass_has_any_role(ARRAY['super_admin','production_operator','closing_data_poster','operational_manager'])
      OR EXISTS (SELECT 1 FROM public.module_permissions mp
                  WHERE mp.user_id = public.app_user_id() AND mp.module_name = 'planning' AND mp.can_view)
$$;
