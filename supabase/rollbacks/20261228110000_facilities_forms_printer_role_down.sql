-- Rollback of 20261228110000_facilities_forms_printer_role.sql.
-- PostgreSQL cannot drop a value from an enum: remove the role from users and
-- take it out of the permission check; the enum value stays (harmless).
DELETE FROM public.user_roles WHERE role::text = 'facilities_forms_printer';
CREATE OR REPLACE FUNCTION public.facilities_forms_can(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.facilities_has_any_role(CASE p_action
    WHEN 'manage' THEN ARRAY['super_admin','facilities_manager']
    WHEN 'view'   THEN ARRAY['super_admin','facilities_manager','facilities_officer','facilities_viewer']
    ELSE ARRAY[]::text[] END);
$$;
