-- Rollback for 20261209100000_labour_overtime_11_hours.sql: back to a 12-hour day.
CREATE OR REPLACE FUNCTION public.labour_overtime_hours_per_day() RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT 12::numeric $$;
