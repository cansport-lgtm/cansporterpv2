-- Removes the padel report approval workflow. Submitted reports and their history are lost.
-- The padel_report_officer enum value stays (Postgres cannot drop enum values).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'padel-daily-report-due';
  END IF;
END $$;
DROP TRIGGER IF EXISTS crm_padel_remarks_lock ON public.crm_padel_daily_remarks;
DROP FUNCTION IF EXISTS public.padel_report_lock_remarks();
DROP FUNCTION IF EXISTS public.padel_report_notify_due();
DROP FUNCTION IF EXISTS public.padel_report_days(date, date);
DROP FUNCTION IF EXISTS public.padel_report_reopen(date, text);
DROP FUNCTION IF EXISTS public.padel_report_review(date, boolean, text, timestamptz);
DROP FUNCTION IF EXISTS public.padel_report_submit(date, text, jsonb);
DROP FUNCTION IF EXISTS public.padel_report_clear_alerts(date);
DROP FUNCTION IF EXISTS public.padel_report_ref(date);
DROP TABLE IF EXISTS public.crm_padel_report_alerts, public.crm_padel_report_history,
  public.crm_padel_daily_reports, public.crm_padel_report_settings;
