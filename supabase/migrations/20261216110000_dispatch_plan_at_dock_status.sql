-- Dispatch plan status "at_dock" (Stock at DOCK) between confirmed and dispatched, with the time it was reached.
-- Rollback: supabase/rollbacks/20261216110000_dispatch_plan_at_dock_status_down.sql
ALTER TABLE public.dispatch_plans DROP CONSTRAINT IF EXISTS dispatch_plans_status_check;
ALTER TABLE public.dispatch_plans ADD CONSTRAINT dispatch_plans_status_check
  CHECK (status IN ('draft','confirmed','at_dock','dispatched','cancelled'));
ALTER TABLE public.dispatch_plans ADD COLUMN IF NOT EXISTS at_dock_at timestamptz;
