-- Fails if any qty is not a plain number; clean those lines first.
ALTER TABLE public.dispatch_plan_lines ALTER COLUMN qty TYPE numeric USING qty::numeric;
ALTER TABLE public.dispatch_plan_lines ADD CONSTRAINT dispatch_plan_lines_qty_check CHECK (qty > 0);
