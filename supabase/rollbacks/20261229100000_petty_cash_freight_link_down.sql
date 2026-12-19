-- Rollback of 20261229100000_petty_cash_freight_link.sql.
-- Vouchers already paid through petty cash stay paid; only the link goes.
DROP TRIGGER IF EXISTS trg_petty_cash_freight_statement ON public.petty_cash_entries;
DROP TRIGGER IF EXISTS trg_petty_cash_freight_entry ON public.petty_cash_entries;
DROP TRIGGER IF EXISTS trg_freight_voucher_guard ON public.gate_pass_freight_vouchers;
DROP FUNCTION IF EXISTS public.petty_cash_freight_statement_trg();
DROP FUNCTION IF EXISTS public.petty_cash_freight_entry_trg();
DROP FUNCTION IF EXISTS public.petty_cash_release_freight(uuid, text, text);
DROP FUNCTION IF EXISTS public.petty_cash_remove_freight_entry(uuid);
DROP FUNCTION IF EXISTS public.petty_cash_pay_freight(uuid[], jsonb);
DROP FUNCTION IF EXISTS public.freight_voucher_guard();
ALTER TABLE public.petty_cash_entries DROP COLUMN IF EXISTS freight_statement_id;
DROP INDEX IF EXISTS public.gate_pass_freight_vouchers_pc_entry_idx;
ALTER TABLE public.gate_pass_freight_vouchers DROP COLUMN IF EXISTS petty_cash_entry_id;
