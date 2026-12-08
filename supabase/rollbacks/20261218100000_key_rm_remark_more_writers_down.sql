CREATE OR REPLACE FUNCTION public.key_rm_remark_is_writer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.gate_pass_has_any_role(ARRAY['material_consumption_manager','super_admin']) $$;
