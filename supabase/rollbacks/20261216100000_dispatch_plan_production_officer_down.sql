DROP POLICY IF EXISTS "Write dispatch_plans" ON public.dispatch_plans;
CREATE POLICY "Write dispatch_plans" ON public.dispatch_plans FOR ALL TO public
  USING (public.scr_has_planning_access()) WITH CHECK (public.scr_has_planning_access());
DROP POLICY IF EXISTS "Write dispatch_plan_lines" ON public.dispatch_plan_lines;
CREATE POLICY "Write dispatch_plan_lines" ON public.dispatch_plan_lines FOR ALL TO public
  USING (public.scr_has_planning_access()) WITH CHECK (public.scr_has_planning_access());
DROP FUNCTION IF EXISTS public.dispatch_plan_can_write();
