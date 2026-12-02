-- Rollback for 20261208100000_labour_overtime_cases.sql
-- Approved cases already used in locked salary snapshots keep their amounts there.

DROP FUNCTION IF EXISTS public.labour_overtime_cancel(uuid, text);
DROP FUNCTION IF EXISTS public.labour_overtime_review(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.labour_overtime_submit(uuid, date, numeric, text);
DROP FUNCTION IF EXISTS public.labour_overtime_log_event(public.labour_overtime_cases, text, text);
DROP FUNCTION IF EXISTS public.labour_overtime_quote(uuid, date, numeric);
DROP FUNCTION IF EXISTS public.labour_overtime_month_locked(date);
DROP FUNCTION IF EXISTS public.labour_overtime_user_name(uuid);
DROP FUNCTION IF EXISTS public.labour_overtime_multiplier();
DROP FUNCTION IF EXISTS public.labour_overtime_hours_per_day();
DROP FUNCTION IF EXISTS public.labour_overtime_can(text);

DROP TABLE IF EXISTS public.labour_overtime_log;
DROP TABLE IF EXISTS public.labour_overtime_cases;
DROP SEQUENCE IF EXISTS public.labour_overtime_case_seq;

DELETE FROM public.notifications WHERE reference_type = 'labour_overtime_case';
