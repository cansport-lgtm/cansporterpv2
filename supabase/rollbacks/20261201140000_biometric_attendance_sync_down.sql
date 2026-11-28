-- Rollback for 20261201140000_biometric_attendance_sync.sql.
-- Stops the job and drops the functions/view. Attendance rows and labour times
-- the sync already wrote are NOT removed (attendance rows carry the remark
-- 'Biometric device' if you need to find them).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'device-attendance-sync';
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.device_sync_all(integer);
DROP FUNCTION IF EXISTS public.device_sync_labour_times(date, date);
DROP FUNCTION IF EXISTS public.device_sync_employee_attendance(date, date);
DROP FUNCTION IF EXISTS public.device_daily_punches(date, date);
DROP VIEW IF EXISTS public.v_device_identities;
DROP FUNCTION IF EXISTS public.code_norm(text);
