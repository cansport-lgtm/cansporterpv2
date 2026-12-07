-- Rollback for 20261213100100_projects_daily_report.sql
-- (The 'projects_daily_reporter' enum value itself can't be dropped from app_role.)
DROP POLICY IF EXISTS "Daily reporter can view all projects" ON public.projects;
DROP FUNCTION IF EXISTS public.pdr_project_latest();
DROP FUNCTION IF EXISTS public.pdr_days(date, date);
DROP FUNCTION IF EXISTS public.pdr_save(date, boolean, jsonb, jsonb);
DROP TABLE IF EXISTS public.project_daily_report_entries;
DROP TABLE IF EXISTS public.project_daily_reports;
DROP FUNCTION IF EXISTS public.pdr_can_write();
DROP FUNCTION IF EXISTS public.pdr_can_read();
