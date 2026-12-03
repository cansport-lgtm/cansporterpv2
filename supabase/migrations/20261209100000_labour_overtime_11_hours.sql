-- Labour overtime: a working day is 11 hours (was 12), so
--   hourly rate = daily rate / 11,  amount = hours x hourly rate x 1.5.
-- Cases already submitted keep the rate stored on them; only new cases use 11.
-- Rollback: supabase/rollbacks/20261209100000_labour_overtime_11_hours_down.sql
CREATE OR REPLACE FUNCTION public.labour_overtime_hours_per_day() RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT 11::numeric $$;
