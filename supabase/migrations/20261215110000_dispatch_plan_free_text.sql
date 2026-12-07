-- Dispatch plan lines: item and customer are free text (suggestions only), not master-data links.
-- Safe only while dispatch_plan_lines is empty; any existing lines are deleted.
-- Rollback: supabase/rollbacks/20261215110000_dispatch_plan_free_text_down.sql
DELETE FROM public.dispatch_plan_lines;
ALTER TABLE public.dispatch_plan_lines DROP COLUMN planning_item_id, DROP COLUMN customer_id;
ALTER TABLE public.dispatch_plan_lines ADD COLUMN item_name text NOT NULL, ADD COLUMN customer_name text NOT NULL;
