-- ============================================================================
-- Admin & Facilities — "Forms Printer" role
-- ----------------------------------------------------------------------------
-- facilities_forms_printer: a single-purpose role for people who only need to
-- find and print the manual forms (Manual Forms library, /facilities/forms) —
-- e.g. a production supervisor. It can view, print and download forms; it
-- cannot upload or change them, sees no print log and no other page of
-- Admin & Facilities. The app confines it to /facilities/forms (+ the
-- dashboard shell); the database side is the 'view' action of
-- facilities_forms_can(), which also gates the forms tables, the print log
-- writer and the storage bucket.
--
-- The role name is used as text below: a new enum value cannot be referenced
-- as an enum literal in the transaction that adds it.
-- Rollback: supabase/rollbacks/20261228110000_facilities_forms_printer_role_down.sql
-- ============================================================================

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'facilities_forms_printer';

CREATE OR REPLACE FUNCTION public.facilities_forms_can(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.facilities_has_any_role(CASE p_action
    WHEN 'manage' THEN ARRAY['super_admin','facilities_manager']
    WHEN 'view'   THEN ARRAY['super_admin','facilities_manager','facilities_officer','facilities_viewer','facilities_forms_printer']
    ELSE ARRAY[]::text[] END);
$$;
