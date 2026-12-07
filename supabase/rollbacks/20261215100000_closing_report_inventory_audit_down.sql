-- Rollback for 20261215100000_closing_report_inventory_audit.sql
-- (the 'inventory_audit_officer' enum value cannot be dropped from app_role; it is left unused.)
DROP FUNCTION IF EXISTS public.sca_values(uuid);
DROP FUNCTION IF EXISTS public.sca_overview(date, date);
DROP FUNCTION IF EXISTS public.sca_review(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.sca_save(uuid, text, jsonb, text, text, boolean);
DROP FUNCTION IF EXISTS public.sca_start(date);
DROP FUNCTION IF EXISTS public.sca_ref(uuid);
DROP FUNCTION IF EXISTS public.sca_is_officer();
DROP TABLE IF EXISTS public.stock_closing_audit_history;
DROP TABLE IF EXISTS public.stock_closing_audit_costs;
DROP TABLE IF EXISTS public.stock_closing_audit_lines;
DROP TABLE IF EXISTS public.stock_closing_audits;
DROP SEQUENCE IF EXISTS public.stock_closing_audit_seq;
ALTER TABLE public.stock_closing_report_settings DROP COLUMN IF EXISTS audit_expected_every_days;
DROP POLICY IF EXISTS "closing_audit_sheets_read" ON storage.objects;
DROP POLICY IF EXISTS "closing_audit_sheets_insert" ON storage.objects;
