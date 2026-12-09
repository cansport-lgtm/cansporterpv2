-- Time a dispatch plan reached "store_ready" (Stock ready at store).
-- Rollback: supabase/rollbacks/20261220110000_dispatch_plan_store_ready_at_down.sql
ALTER TABLE public.dispatch_plans ADD COLUMN IF NOT EXISTS store_ready_at timestamptz;
