-- Rollback for 20270105100000_petty_cash_closed_day_super_admin.sql
-- Balances already recalculated are left as they are.
DROP TRIGGER IF EXISTS pc_closed_recalc_trg ON public.petty_cash_entries;
DROP TRIGGER IF EXISTS pc_closed_entry_guard_trg ON public.petty_cash_entries;
DROP TRIGGER IF EXISTS pc_closed_fund_guard_trg ON public.petty_cash_fund;
DROP FUNCTION IF EXISTS public.petty_cash_closed_recalc_trg();
DROP FUNCTION IF EXISTS public.petty_cash_recalc_closed_fund(uuid, numeric);
DROP FUNCTION IF EXISTS public.petty_cash_closed_entry_guard();
DROP FUNCTION IF EXISTS public.petty_cash_closed_fund_guard();
DROP FUNCTION IF EXISTS public.petty_cash_can_edit_closed();
