DROP TRIGGER IF EXISTS scr_wip_on_submit ON public.stock_closing_reports;
DROP FUNCTION IF EXISTS public.scr_wip_on_submit();
DROP FUNCTION IF EXISTS public.scr_wip_remark_save(date, text, text);
DROP FUNCTION IF EXISTS public.scr_wip_check(date);
DROP TABLE IF EXISTS public.stock_closing_wip_remarks;
ALTER TABLE public.stock_closing_reports DROP COLUMN IF EXISTS wip_snapshot;
