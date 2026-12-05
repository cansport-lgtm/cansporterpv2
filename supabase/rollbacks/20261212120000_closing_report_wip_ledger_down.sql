-- Put scr_wip_check back to the totals-only version, then drop the new functions.
CREATE OR REPLACE FUNCTION public.scr_wip_check(p_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.scr_wip_levels(p_date) $$;
DROP FUNCTION IF EXISTS public.scr_wip_ledger(date);
DROP FUNCTION IF EXISTS public.scr_wip_levels(date);
