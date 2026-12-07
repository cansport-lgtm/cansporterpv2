UPDATE public.dispatch_plans SET status = 'confirmed' WHERE status = 'at_dock';
ALTER TABLE public.dispatch_plans DROP COLUMN IF EXISTS at_dock_at;
ALTER TABLE public.dispatch_plans DROP CONSTRAINT IF EXISTS dispatch_plans_status_check;
ALTER TABLE public.dispatch_plans ADD CONSTRAINT dispatch_plans_status_check
  CHECK (status IN ('draft','confirmed','dispatched','cancelled'));
