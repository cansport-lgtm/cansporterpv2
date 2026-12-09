-- Dispatch plan status "store_ready" (Stock ready at store) between confirmed and at_dock.
-- Rollback: supabase/rollbacks/20261220100000_dispatch_plan_store_ready_status_down.sql
ALTER TABLE public.dispatch_plans DROP CONSTRAINT IF EXISTS dispatch_plans_status_check;
ALTER TABLE public.dispatch_plans ADD CONSTRAINT dispatch_plans_status_check
  CHECK (status IN ('draft','confirmed','store_ready','at_dock','dispatched','cancelled'));
