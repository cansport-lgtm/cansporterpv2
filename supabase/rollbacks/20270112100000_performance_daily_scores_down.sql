DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'performance-daily-scores';
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.performance_compute_daily_scores(date, date);
DROP TABLE IF EXISTS public.performance_daily_scores;
