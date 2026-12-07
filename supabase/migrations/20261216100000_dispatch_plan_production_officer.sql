-- Dispatch Plan: the Production Officer tier may also create and edit dispatch plans.
-- (Planning-access staff keep their access; everyone can still read.)
-- Rollback: supabase/rollbacks/20261216100000_dispatch_plan_production_officer_down.sql
CREATE OR REPLACE FUNCTION public.dispatch_plan_can_write()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.scr_has_planning_access() OR public.gate_pass_has_any_role(ARRAY['production_officer']) $$;
GRANT EXECUTE ON FUNCTION public.dispatch_plan_can_write() TO anon, authenticated;

DROP POLICY IF EXISTS "Write dispatch_plans" ON public.dispatch_plans;
CREATE POLICY "Write dispatch_plans" ON public.dispatch_plans FOR ALL TO public
  USING (public.dispatch_plan_can_write()) WITH CHECK (public.dispatch_plan_can_write());
DROP POLICY IF EXISTS "Write dispatch_plan_lines" ON public.dispatch_plan_lines;
CREATE POLICY "Write dispatch_plan_lines" ON public.dispatch_plan_lines FOR ALL TO public
  USING (public.dispatch_plan_can_write()) WITH CHECK (public.dispatch_plan_can_write());
