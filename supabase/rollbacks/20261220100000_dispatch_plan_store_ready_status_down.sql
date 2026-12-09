UPDATE public.dispatch_plans SET status = 'confirmed' WHERE status = 'store_ready';
ALTER TABLE public.dispatch_plans DROP CONSTRAINT IF EXISTS dispatch_plans_status_check;
ALTER TABLE public.dispatch_plans ADD CONSTRAINT dispatch_plans_status_check
  CHECK (status IN ('draft','confirmed','at_dock','dispatched','cancelled'));
