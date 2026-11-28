-- Rollback for 20261201150000_staff_gate_pass_from_to.sql.
-- Restores the 7-argument apply and the previous review (see
-- 20261003120100_staff_gate_pass.sql and later migrations for their bodies),
-- then drops the columns. Passes already approved with a window keep their
-- half-day attendance rows.
DROP FUNCTION IF EXISTS public.staff_gate_pass_mark_half_day_window(uuid);
-- Re-run the CREATE OR REPLACE of staff_gate_pass_apply (7 args) / staff_gate_pass_review
-- from the latest migration that defines them before dropping the columns below.
DROP FUNCTION IF EXISTS public.staff_gate_pass_apply(uuid, text, text, integer, time, date, text, time, time);
ALTER TABLE public.staff_gate_passes DROP CONSTRAINT IF EXISTS staff_gate_passes_window_check;
ALTER TABLE public.staff_gate_passes DROP COLUMN IF EXISTS from_time, DROP COLUMN IF EXISTS to_time;
