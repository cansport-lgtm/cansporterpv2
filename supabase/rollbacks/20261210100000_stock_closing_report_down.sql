-- Rollback for 20261210100000_stock_closing_report.sql
-- Drops the daily closing reports (all remarks, snapshots and history are lost)
-- and unlocks stock closing edits on submitted days.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'stock-closing-report-due';
  END IF;
END $$;

DROP TRIGGER IF EXISTS daily_stock_closing_lock_day ON public.daily_stock_closing;
DROP FUNCTION IF EXISTS public.scr_block_locked_day();
DROP FUNCTION IF EXISTS public.scr_notify_due();
DROP FUNCTION IF EXISTS public.scr_settings_save(boolean, date, text, text, text, time, time, integer, integer, time);
DROP FUNCTION IF EXISTS public.scr_reopen(date, text);
DROP FUNCTION IF EXISTS public.scr_review(date, boolean, text);
DROP FUNCTION IF EXISTS public.scr_save(date, text, jsonb, text[], boolean);
DROP FUNCTION IF EXISTS public.scr_days(date, date);
DROP FUNCTION IF EXISTS public.scr_figures(date);
DROP FUNCTION IF EXISTS public.scr_is_writer();
DROP FUNCTION IF EXISTS public.scr_clear_alerts(date);
DROP FUNCTION IF EXISTS public.scr_ref(date);
DROP TABLE IF EXISTS public.stock_closing_report_alerts;
DROP TABLE IF EXISTS public.stock_closing_report_history;
DROP TABLE IF EXISTS public.stock_closing_report_lines;
DROP TABLE IF EXISTS public.stock_closing_reports;
DROP TABLE IF EXISTS public.stock_closing_report_settings;
NOTIFY pgrst, 'reload schema';
