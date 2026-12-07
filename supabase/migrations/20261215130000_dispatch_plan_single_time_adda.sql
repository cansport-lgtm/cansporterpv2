-- Dispatch time moves from each line to the plan (one time per dispatch); lines gain a free-text adda.
-- Existing plans take the earliest line time. Rollback: supabase/rollbacks/20261215130000_dispatch_plan_single_time_adda_down.sql
ALTER TABLE public.dispatch_plans ADD COLUMN IF NOT EXISTS dispatch_time time;
UPDATE public.dispatch_plans p SET dispatch_time = COALESCE(
  (SELECT min(l.dispatch_time) FROM public.dispatch_plan_lines l WHERE l.plan_id = p.id), '10:00');
ALTER TABLE public.dispatch_plans ALTER COLUMN dispatch_time SET NOT NULL, ALTER COLUMN dispatch_time SET DEFAULT '10:00';
ALTER TABLE public.dispatch_plan_lines DROP COLUMN dispatch_time;
ALTER TABLE public.dispatch_plan_lines ADD COLUMN adda text NOT NULL DEFAULT '';
