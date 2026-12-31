-- Monthly KPIs: record whether a higher or a lower actual is better.
-- Without it every KPI is scored as actual / target, so a higher rejection rate earned more.
-- Rollback: supabase/rollbacks/20270111100000_performance_kpi_direction_down.sql

ALTER TABLE public.performance_monthly_kpis
  ADD COLUMN IF NOT EXISTS target_direction text NOT NULL DEFAULT 'higher'
  CHECK (target_direction IN ('higher', 'lower'));

-- Only the one KPI whose name and target (2.5) leave no doubt. The others are
-- set on the Monthly KPI Master page.
UPDATE public.performance_monthly_kpis
   SET target_direction = 'lower'
 WHERE code = 'ARL-03-JUNE';
