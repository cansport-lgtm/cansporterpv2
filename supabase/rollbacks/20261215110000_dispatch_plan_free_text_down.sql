DELETE FROM public.dispatch_plan_lines;
ALTER TABLE public.dispatch_plan_lines DROP COLUMN item_name, DROP COLUMN customer_name;
ALTER TABLE public.dispatch_plan_lines ADD COLUMN planning_item_id uuid NOT NULL REFERENCES public.planning_items(id),
  ADD COLUMN customer_id uuid NOT NULL REFERENCES public.customers(id);
