-- ============================================================================
-- Alert: Gate out / Bykea petty cash entries with no freight voucher
-- ----------------------------------------------------------------------------
-- From 1 December 2026 every "Gate out expenses" and "Bykea" expense should be
-- covered by freight vouchers. The Petty Cash and Petty Cash Review screens list
-- the ones that are not. It is a WARNING only: nothing is blocked.
--
--   petty_cash_freight_gaps(from, to)          entries not (fully) linked
--   petty_cash_set_no_voucher(entry, reason)   "this one has no voucher" (blank reason = undo)
--
-- The mark lives in its own table so that locked days are not touched. It lapses
-- if the entry's amount is changed afterwards.
--
-- Rollback: supabase/rollbacks/20270102100000_petty_cash_unlinked_freight_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.petty_cash_no_voucher (
  entry_id  uuid PRIMARY KEY REFERENCES public.petty_cash_entries(id) ON DELETE CASCADE,
  reason    text NOT NULL,
  amount    numeric NOT NULL,
  marked_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  marked_at timestamptz NOT NULL DEFAULT now()
);
-- No policies: read and written only through the functions below.
ALTER TABLE public.petty_cash_no_voucher ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.petty_cash_no_voucher FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.petty_cash_no_voucher TO service_role;

-- SECURITY DEFINER so that someone who reviews petty cash but cannot read freight
-- vouchers (the verifier) does not see every entry as unlinked.
CREATE OR REPLACE FUNCTION public.petty_cash_freight_gaps(p_from date DEFAULT '2026-12-01', p_to date DEFAULT NULL)
RETURNS TABLE (
  entry_id uuid, entry_number text, entry_date date, fund_id uuid, description text,
  amount numeric, unlinked numeric, no_voucher_reason text, marked_by_name text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT (public.pcr_can_read() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Not allowed to see petty cash freight links.';
  END IF;
  RETURN QUERY
    SELECT e.id, e.entry_number::text, e.entry_date::date, e.fund_id, e.description::text,
           e.amount::numeric, e.amount::numeric - public.petty_cash_freight_linked(e.id),
           n.reason, u.full_name::text
      FROM public.petty_cash_entries e
      JOIN public.expense_categories c ON c.id = e.category_id
      LEFT JOIN public.petty_cash_no_voucher n ON n.entry_id = e.id AND n.amount = e.amount
      LEFT JOIN public.app_users u ON u.id = n.marked_by
     WHERE e.entry_type = 'expense' AND e.approval_status IS DISTINCT FROM 'rejected'
       AND lower(btrim(c.name)) IN ('gate out expenses', 'bykea')
       AND e.entry_date >= GREATEST(p_from, DATE '2026-12-01')
       AND (p_to IS NULL OR e.entry_date <= p_to)
       AND e.amount - public.petty_cash_freight_linked(e.id) > 0
     ORDER BY e.entry_date, e.entry_number;
END;
$$;

CREATE OR REPLACE FUNCTION public.petty_cash_set_no_voucher(p_entry_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_reason text := NULLIF(btrim(p_reason), '');
  v_amount numeric;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can mark an entry.';
  END IF;
  IF v_reason IS NULL THEN
    DELETE FROM public.petty_cash_no_voucher WHERE entry_id = p_entry_id;
    RETURN;
  END IF;
  SELECT amount INTO v_amount FROM public.petty_cash_entries WHERE id = p_entry_id AND entry_type = 'expense';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Petty cash expense entry not found.';
  END IF;
  INSERT INTO public.petty_cash_no_voucher (entry_id, reason, amount, marked_by)
  VALUES (p_entry_id, v_reason, v_amount, public.app_user_id())
  ON CONFLICT (entry_id) DO UPDATE
    SET reason = EXCLUDED.reason, amount = EXCLUDED.amount, marked_by = EXCLUDED.marked_by, marked_at = now();
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.petty_cash_freight_gaps(date, date),
  public.petty_cash_set_no_voucher(uuid, text)
TO anon, authenticated, service_role;  -- the functions check the role themselves
