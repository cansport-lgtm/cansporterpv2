-- ============================================================================
-- Admin & Facilities — Manual Forms library
-- ----------------------------------------------------------------------------
-- A library of the company's manual (print-and-fill) forms. Facilities staff
-- upload an Excel, Word or PDF file once; it can be found and printed or
-- downloaded whenever it is needed.
--
--   * Forms: facilities_forms (FRM-000001, …). One row per form with the
--     CURRENT file. Replacing the file keeps the old one in
--     facilities_form_versions (view / download only, never the default).
--   * Files live in the PRIVATE storage bucket `facilities-forms`, reached with
--     short-lived signed links. Only people who may view the library can read
--     them; only managers can add or remove files.
--   * Print log: facilities_form_prints records every print / download / open
--     (form, version, user, time). Managers see it on the page.
--
-- Who (facilities_forms_can):
--   view     super admin, facilities manager, facilities officer, facilities
--            viewer: find, open, download and print forms
--   manage   super admin, facilities manager: upload, edit, replace, activate /
--            deactivate, read the print log
--
-- The app has its own login (no Supabase Auth), so requests reach the database as
-- role anon with an x-app-user-id header; facilities_forms_can() reads that
-- header (via app_user_id()). Policies and grants therefore cover anon too.
-- Tables are read-only to clients: every write goes through the SECURITY
-- DEFINER facilities_form_* functions below. Uploads / replacements / switches
-- are logged in facilities_events (document_type 'form').
-- Core helpers: 20261110120100_facilities_core.sql.
-- Rollback: supabase/rollbacks/20261228100000_facilities_forms_down.sql
-- ============================================================================

-- 1. Permission helper ---------------------------------------------------------

CREATE OR REPLACE FUNCTION public.facilities_forms_can(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.facilities_has_any_role(CASE p_action
    WHEN 'manage' THEN ARRAY['super_admin','facilities_manager']
    WHEN 'view'   THEN ARRAY['super_admin','facilities_manager','facilities_officer','facilities_viewer']
    ELSE ARRAY[]::text[] END);
$$;

-- 2. Tables --------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.facilities_form_number_seq;

CREATE TABLE IF NOT EXISTS public.facilities_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_number text NOT NULL UNIQUE
    DEFAULT 'FRM-' || lpad(nextval('public.facilities_form_number_seq')::text, 6, '0'),
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  -- The company's own document code on the form, e.g. CS/FM-016-11 (optional).
  form_code text,
  department text NOT NULL CHECK (length(btrim(department)) > 0),
  category text NOT NULL CHECK (length(btrim(category)) > 0),
  notes text,
  -- Current file.
  file_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  file_type text NOT NULL CHECK (file_type IN ('pdf','excel','word')),
  file_size bigint CHECK (file_size IS NULL OR file_size >= 0),
  version_no integer NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facilities_forms_dept_idx ON public.facilities_forms (department, category);

-- Files that were replaced by a newer one.
CREATE TABLE IF NOT EXISTS public.facilities_form_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES public.facilities_forms(id) ON DELETE CASCADE,
  version_no integer NOT NULL,
  file_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  file_type text NOT NULL CHECK (file_type IN ('pdf','excel','word')),
  file_size bigint,
  uploaded_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL,
  replaced_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  replaced_at timestamptz NOT NULL DEFAULT now(),
  replace_note text,
  UNIQUE (form_id, version_no)
);

CREATE TABLE IF NOT EXISTS public.facilities_form_prints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES public.facilities_forms(id) ON DELETE CASCADE,
  version_no integer NOT NULL,
  action text NOT NULL CHECK (action IN ('print','download','open')),
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facilities_form_prints_form_idx ON public.facilities_form_prints (form_id, created_at DESC);
CREATE INDEX IF NOT EXISTS facilities_form_prints_time_idx ON public.facilities_form_prints (created_at DESC);

ALTER TABLE public.facilities_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facilities_form_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facilities_form_prints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Facilities forms read" ON public.facilities_forms;
CREATE POLICY "Facilities forms read" ON public.facilities_forms
  FOR SELECT TO anon, authenticated USING (public.facilities_forms_can('view'));
DROP POLICY IF EXISTS "Facilities form versions read" ON public.facilities_form_versions;
CREATE POLICY "Facilities form versions read" ON public.facilities_form_versions
  FOR SELECT TO anon, authenticated USING (public.facilities_forms_can('view'));
DROP POLICY IF EXISTS "Facilities form prints read" ON public.facilities_form_prints;
CREATE POLICY "Facilities form prints read" ON public.facilities_form_prints
  FOR SELECT TO anon, authenticated USING (public.facilities_forms_can('manage'));

GRANT SELECT ON public.facilities_forms, public.facilities_form_versions, public.facilities_form_prints TO anon, authenticated;
GRANT ALL ON public.facilities_forms, public.facilities_form_versions, public.facilities_form_prints TO service_role;

-- The list page: each form with how often and when it was last printed.
CREATE OR REPLACE VIEW public.v_facilities_forms
WITH (security_invoker = true) AS
  SELECT f.*,
         COALESCE(p.print_count, 0)::integer AS print_count,
         p.last_printed_at,
         u.full_name AS uploaded_by_name
    FROM public.facilities_forms f
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE fp.action = 'print') AS print_count,
             max(fp.created_at) FILTER (WHERE fp.action = 'print') AS last_printed_at
        FROM public.facilities_form_prints fp WHERE fp.form_id = f.id
    ) p ON true
    LEFT JOIN public.app_users u ON u.id = COALESCE(f.updated_by, f.created_by);
GRANT SELECT ON public.v_facilities_forms TO anon, authenticated, service_role;

-- 3. Private storage bucket ------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('facilities-forms', 'facilities-forms', false, 20971520)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 20971520;

DROP POLICY IF EXISTS "facilities_forms_files_read" ON storage.objects;
CREATE POLICY "facilities_forms_files_read" ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'facilities-forms' AND public.facilities_forms_can('view'));

DROP POLICY IF EXISTS "facilities_forms_files_insert" ON storage.objects;
CREATE POLICY "facilities_forms_files_insert" ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'facilities-forms' AND public.facilities_forms_can('manage'));

-- Only to clean up an upload whose registration failed.
DROP POLICY IF EXISTS "facilities_forms_files_delete" ON storage.objects;
CREATE POLICY "facilities_forms_files_delete" ON storage.objects
  FOR DELETE TO anon, authenticated
  USING (bucket_id = 'facilities-forms' AND public.facilities_forms_can('manage'));

-- 4. Functions -----------------------------------------------------------------

-- 'pdf' | 'excel' | 'word' from the file name; anything else is refused.
CREATE OR REPLACE FUNCTION public.facilities_form_file_type(p_name text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public
AS $$
DECLARE v_ext text := lower(substring(coalesce(p_name, '') from '\.([A-Za-z0-9]+)$'));
BEGIN
  IF v_ext = 'pdf' THEN RETURN 'pdf'; END IF;
  IF v_ext IN ('xls','xlsx','xlsm') THEN RETURN 'excel'; END IF;
  IF v_ext IN ('doc','docx') THEN RETURN 'word'; END IF;
  RAISE EXCEPTION 'Only Excel (.xls, .xlsx), Word (.doc, .docx) and PDF files can be uploaded.';
END;
$$;

-- Add a form (p_id null) or edit its details (manage).
-- p_data: { title, form_code, department, category, notes } and, when adding,
-- { file_path, file_name, file_size } of the file already uploaded to the bucket.
CREATE OR REPLACE FUNCTION public.facilities_form_save(p_id uuid, p_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id uuid := p_id;
  v_title text := btrim(coalesce(p_data->>'title', ''));
  v_dept text := btrim(coalesce(p_data->>'department', ''));
  v_cat text := btrim(coalesce(p_data->>'category', ''));
  v_path text := p_data->>'file_path';
  v_name text := btrim(coalesce(p_data->>'file_name', ''));
BEGIN
  IF NOT public.facilities_forms_can('manage') THEN
    RAISE EXCEPTION 'Only a facilities manager can add or change forms.';
  END IF;
  IF v_title = '' THEN RAISE EXCEPTION 'Enter the form title.'; END IF;
  IF v_dept = '' THEN RAISE EXCEPTION 'Choose the department.'; END IF;
  IF v_cat = '' THEN RAISE EXCEPTION 'Choose the category.'; END IF;

  IF p_id IS NULL THEN
    IF v_path IS NULL OR v_path !~ '^forms/[0-9a-f-]{36}/[^/]+$' THEN
      RAISE EXCEPTION 'Upload the file first.';
    END IF;
    INSERT INTO public.facilities_forms
      (title, form_code, department, category, notes, file_path, file_name, file_type, file_size, created_by, updated_by)
    VALUES
      (v_title, NULLIF(btrim(coalesce(p_data->>'form_code','')), ''), v_dept, v_cat,
       NULLIF(btrim(coalesce(p_data->>'notes','')), ''), v_path, v_name,
       public.facilities_form_file_type(v_name), NULLIF(p_data->>'file_size','')::bigint,
       public.app_user_id(), public.app_user_id())
    RETURNING id INTO v_id;
    PERFORM public.facilities_log('form', v_id, 'uploaded', 'Form added: ' || v_title,
      jsonb_build_object('file_name', v_name));
  ELSE
    UPDATE public.facilities_forms SET
      title = v_title,
      form_code = NULLIF(btrim(coalesce(p_data->>'form_code','')), ''),
      department = v_dept,
      category = v_cat,
      notes = NULLIF(btrim(coalesce(p_data->>'notes','')), ''),
      updated_by = public.app_user_id(), updated_at = now()
    WHERE id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Form not found.'; END IF;
    PERFORM public.facilities_log('form', p_id, 'edited', 'Details changed');
  END IF;
  RETURN v_id;
END;
$$;

-- Put a new file in place of the current one (manage). The old file is kept as
-- a previous version. p_data: { file_path, file_name, file_size, note }.
CREATE OR REPLACE FUNCTION public.facilities_form_replace(p_id uuid, p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_f public.facilities_forms%ROWTYPE;
  v_path text := p_data->>'file_path';
  v_name text := btrim(coalesce(p_data->>'file_name', ''));
BEGIN
  IF NOT public.facilities_forms_can('manage') THEN
    RAISE EXCEPTION 'Only a facilities manager can replace a form file.';
  END IF;
  IF v_path IS NULL OR v_path !~ '^forms/[0-9a-f-]{36}/[^/]+$' THEN
    RAISE EXCEPTION 'Upload the file first.';
  END IF;
  SELECT * INTO v_f FROM public.facilities_forms WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Form not found.'; END IF;

  INSERT INTO public.facilities_form_versions
    (form_id, version_no, file_path, file_name, file_type, file_size, uploaded_by, uploaded_at, replaced_by, replace_note)
  VALUES
    (v_f.id, v_f.version_no, v_f.file_path, v_f.file_name, v_f.file_type, v_f.file_size,
     COALESCE(v_f.updated_by, v_f.created_by), v_f.updated_at, public.app_user_id(),
     NULLIF(btrim(coalesce(p_data->>'note','')), ''));

  UPDATE public.facilities_forms SET
    file_path = v_path, file_name = v_name, file_type = public.facilities_form_file_type(v_name),
    file_size = NULLIF(p_data->>'file_size','')::bigint,
    version_no = v_f.version_no + 1,
    updated_by = public.app_user_id(), updated_at = now()
  WHERE id = p_id;

  PERFORM public.facilities_log('form', p_id, 'replaced', 'File replaced (version ' || (v_f.version_no + 1) || ')',
    jsonb_build_object('file_name', v_name, 'note', p_data->>'note'));
  RETURN v_f.version_no + 1;
END;
$$;

-- Hide a form from the library, or bring it back (manage). Nothing is deleted.
CREATE OR REPLACE FUNCTION public.facilities_form_set_active(p_id uuid, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.facilities_forms_can('manage') THEN
    RAISE EXCEPTION 'Only a facilities manager can deactivate or restore a form.';
  END IF;
  UPDATE public.facilities_forms
     SET is_active = p_active, updated_by = public.app_user_id(), updated_at = now()
   WHERE id = p_id AND is_active IS DISTINCT FROM p_active;
  IF FOUND THEN
    PERFORM public.facilities_log('form', p_id, CASE WHEN p_active THEN 'activated' ELSE 'deactivated' END);
  END IF;
END;
$$;

-- Record a print / download / open of the form's current file (view).
-- p_version: the version used, so a previous version's use is logged correctly.
CREATE OR REPLACE FUNCTION public.facilities_form_log_print(p_id uuid, p_action text, p_version integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_current integer;
BEGIN
  IF NOT public.facilities_forms_can('view') THEN
    RAISE EXCEPTION 'You cannot use the Manual Forms library.';
  END IF;
  IF p_action NOT IN ('print','download','open') THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;
  SELECT version_no INTO v_current FROM public.facilities_forms WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Form not found.'; END IF;
  INSERT INTO public.facilities_form_prints (form_id, version_no, action, created_by)
  VALUES (p_id, COALESCE(p_version, v_current), p_action, public.app_user_id());
END;
$$;

-- 5. Grants --------------------------------------------------------------------

GRANT EXECUTE ON FUNCTION
  public.facilities_forms_can(text),
  public.facilities_form_save(uuid, jsonb),
  public.facilities_form_replace(uuid, jsonb),
  public.facilities_form_set_active(uuid, boolean),
  public.facilities_form_log_print(uuid, text, integer),
  public.facilities_form_file_type(text)
  TO anon, authenticated, service_role;
