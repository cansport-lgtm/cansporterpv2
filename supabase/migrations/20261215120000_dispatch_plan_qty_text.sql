-- Dispatch plan line qty is free text (e.g. "120", "10 cartons"). Existing numbers are kept as text.
-- Rollback: supabase/rollbacks/20261215120000_dispatch_plan_qty_text_down.sql
ALTER TABLE public.dispatch_plan_lines DROP CONSTRAINT IF EXISTS dispatch_plan_lines_qty_check;
ALTER TABLE public.dispatch_plan_lines ALTER COLUMN qty TYPE text USING trim_scale(qty)::text;
