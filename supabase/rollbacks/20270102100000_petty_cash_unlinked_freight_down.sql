-- Rollback of 20270102100000_petty_cash_unlinked_freight.sql (the "no voucher" marks are lost).
DROP FUNCTION IF EXISTS public.petty_cash_freight_gaps(date, date);
DROP FUNCTION IF EXISTS public.petty_cash_set_no_voucher(uuid, text);
DROP TABLE IF EXISTS public.petty_cash_no_voucher;
