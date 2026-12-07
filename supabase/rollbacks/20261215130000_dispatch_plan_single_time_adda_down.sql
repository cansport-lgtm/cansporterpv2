ALTER TABLE public.dispatch_plan_lines DROP COLUMN adda;
ALTER TABLE public.dispatch_plan_lines ADD COLUMN dispatch_time time NOT NULL DEFAULT '10:00';
UPDATE public.dispatch_plan_lines l SET dispatch_time = p.dispatch_time FROM public.dispatch_plans p WHERE p.id = l.plan_id;
ALTER TABLE public.dispatch_plans DROP COLUMN dispatch_time;
