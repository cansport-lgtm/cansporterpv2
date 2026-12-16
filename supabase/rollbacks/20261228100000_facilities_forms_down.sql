-- Rollback of 20261228100000_facilities_forms.sql.
-- Uploaded files are removed from the bucket first (the bucket cannot be
-- dropped while it still holds objects).
DROP POLICY IF EXISTS "facilities_forms_files_read" ON storage.objects;
DROP POLICY IF EXISTS "facilities_forms_files_insert" ON storage.objects;
DROP POLICY IF EXISTS "facilities_forms_files_delete" ON storage.objects;
DELETE FROM storage.objects WHERE bucket_id = 'facilities-forms';
DELETE FROM storage.buckets WHERE id = 'facilities-forms';

DROP FUNCTION IF EXISTS public.facilities_form_log_print(uuid, text, integer);
DROP FUNCTION IF EXISTS public.facilities_form_set_active(uuid, boolean);
DROP FUNCTION IF EXISTS public.facilities_form_replace(uuid, jsonb);
DROP FUNCTION IF EXISTS public.facilities_form_save(uuid, jsonb);
DROP FUNCTION IF EXISTS public.facilities_form_file_type(text);
DROP VIEW IF EXISTS public.v_facilities_forms;
DROP TABLE IF EXISTS public.facilities_form_prints;
DROP TABLE IF EXISTS public.facilities_form_versions;
DROP TABLE IF EXISTS public.facilities_forms;
DROP SEQUENCE IF EXISTS public.facilities_form_number_seq;
DROP FUNCTION IF EXISTS public.facilities_forms_can(text);
DELETE FROM public.facilities_events WHERE document_type = 'form';
