-- Production Planning > Dispatch Plan: a manual plan of what goes out, to whom, where and when.
-- One plan per dispatch date batch; each line = item, qty, customer, city, dispatch time.
-- Anyone with Production Planning access (scr_has_planning_access) can read-write; everyone can read.
-- Rollback: supabase/rollbacks/20261215100000_dispatch_plans_down.sql

CREATE SEQUENCE IF NOT EXISTS public.dispatch_plan_no_seq START 1;

CREATE TABLE IF NOT EXISTS public.dispatch_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_no text NOT NULL UNIQUE DEFAULT ('DP-' || lpad(nextval('public.dispatch_plan_no_seq')::text, 4, '0')),
  dispatch_date date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','dispatched','cancelled')),
  remarks text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL DEFAULT public.app_user_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dispatch_plan_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.dispatch_plans(id) ON DELETE CASCADE,
  planning_item_id uuid NOT NULL REFERENCES public.planning_items(id),
  qty numeric NOT NULL CHECK (qty > 0),
  customer_id uuid NOT NULL REFERENCES public.customers(id),
  city text NOT NULL,
  dispatch_time time NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS dispatch_plans_date_idx ON public.dispatch_plans (dispatch_date DESC);
CREATE INDEX IF NOT EXISTS dispatch_plan_lines_plan_idx ON public.dispatch_plan_lines (plan_id);

ALTER TABLE public.dispatch_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_plan_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read dispatch_plans" ON public.dispatch_plans;
CREATE POLICY "Read dispatch_plans" ON public.dispatch_plans FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Write dispatch_plans" ON public.dispatch_plans;
CREATE POLICY "Write dispatch_plans" ON public.dispatch_plans FOR ALL TO public
  USING (public.scr_has_planning_access()) WITH CHECK (public.scr_has_planning_access());

DROP POLICY IF EXISTS "Read dispatch_plan_lines" ON public.dispatch_plan_lines;
CREATE POLICY "Read dispatch_plan_lines" ON public.dispatch_plan_lines FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Write dispatch_plan_lines" ON public.dispatch_plan_lines;
CREATE POLICY "Write dispatch_plan_lines" ON public.dispatch_plan_lines FOR ALL TO public
  USING (public.scr_has_planning_access()) WITH CHECK (public.scr_has_planning_access());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.dispatch_plans, public.dispatch_plan_lines TO anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.dispatch_plan_no_seq TO anon, authenticated, service_role;
