-- Rollback for 20261211100000_stock_closing_report_values.sql
-- Drops the frozen valuations (they can be recomputed at current cost, not at the frozen cost).
DROP TRIGGER IF EXISTS stock_closing_reports_freeze_values ON public.stock_closing_reports;
DROP FUNCTION IF EXISTS public.scr_values_recent(integer);
DROP FUNCTION IF EXISTS public.scr_values(date);
DROP FUNCTION IF EXISTS public.scr_freeze_values();
DROP TABLE IF EXISTS public.stock_closing_report_values;
NOTIFY pgrst, 'reload schema';
