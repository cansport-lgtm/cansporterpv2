-- ============================================================================
-- Petty cash: after a fund day is CLOSED only a super admin can change it
-- ----------------------------------------------------------------------------
-- * Non super admins cannot add, edit or remove entries of a closed day, nor
--   change the closed day itself. Approve / reject of an entry is not an edit
--   and keeps working.
-- * When a super admin changes amounts on a closed day, the stored totals and
--   closing balance are recalculated, and later closed days are carried forward.
-- * Submitted / verified / approved days stay locked for everyone
--   (pcr_guard_* triggers, unchanged). The pcr_* functions are not affected.
-- * Direct SQL (no API request) is not restricted.
--
-- Rollback: supabase/rollbacks/20270105100000_petty_cash_closed_day_super_admin_down.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.petty_cash_can_edit_closed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(current_setting('app.pcr_bypass', true), '') = '1'
      OR COALESCE(current_setting('request.headers', true), '') = ''
      OR public.has_role(public.app_user_id(), 'super_admin'::app_role)
$$;

CREATE OR REPLACE FUNCTION public.petty_cash_closed_fund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status = 'closed' AND NOT public.petty_cash_can_edit_closed() THEN
    RAISE EXCEPTION 'This petty cash day is closed. Only a super admin can change it.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS pc_closed_fund_guard_trg ON public.petty_cash_fund;
CREATE TRIGGER pc_closed_fund_guard_trg BEFORE UPDATE OR DELETE ON public.petty_cash_fund
  FOR EACH ROW EXECUTE FUNCTION public.petty_cash_closed_fund_guard();

CREATE OR REPLACE FUNCTION public.petty_cash_closed_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.fund_id, NEW.entry_date, NEW.entry_type, NEW.category_id, NEW.description,
           NEW.amount, NEW.paid_to, NEW.receipt_number)
       IS NOT DISTINCT FROM
       ROW(OLD.fund_id, OLD.entry_date, OLD.entry_type, OLD.category_id, OLD.description,
           OLD.amount, OLD.paid_to, OLD.receipt_number) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NOT public.petty_cash_can_edit_closed() AND EXISTS (
       SELECT 1 FROM public.petty_cash_fund f
        WHERE f.status = 'closed'
          AND f.id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.fund_id END,
                       CASE WHEN TG_OP <> 'DELETE' THEN NEW.fund_id END)) THEN
    RAISE EXCEPTION 'This petty cash day is closed. Only a super admin can change its entries.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS pc_closed_entry_guard_trg ON public.petty_cash_entries;
CREATE TRIGGER pc_closed_entry_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON public.petty_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.petty_cash_closed_entry_guard();

-- Carry an edit on a closed day into its totals and balances. Only the amount that
-- was edited (p_delta) moves the balances: older days whose stored balance already
-- differs from their entries are not silently corrected.
CREATE OR REPLACE FUNCTION public.petty_cash_recalc_closed_fund(p_fund_id uuid, p_delta numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f public.petty_cash_fund%ROWTYPE;
  v_bypass text := COALESCE(current_setting('app.pcr_bypass', true), '');
BEGIN
  SELECT * INTO f FROM public.petty_cash_fund WHERE id = p_fund_id AND status = 'closed' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM set_config('app.pcr_bypass', '1', true);
  UPDATE public.petty_cash_fund
     SET total_expenses = (SELECT COALESCE(sum(amount), 0) FROM public.petty_cash_entries
                            WHERE fund_id = p_fund_id AND entry_type = 'expense'),
         total_receipts = (SELECT COALESCE(sum(amount), 0) FROM public.petty_cash_entries
                            WHERE fund_id = p_fund_id AND entry_type <> 'expense'),
         closing_balance = closing_balance + p_delta
   WHERE id = p_fund_id;
  IF p_delta <> 0 THEN
    UPDATE public.petty_cash_fund
       SET opening_balance = opening_balance + p_delta, closing_balance = closing_balance + p_delta
     WHERE fund_date > f.fund_date AND status = 'closed';
  END IF;
  PERFORM set_config('app.pcr_bypass', v_bypass, true);
END $$;

REVOKE EXECUTE ON FUNCTION public.petty_cash_recalc_closed_fund(uuid, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.petty_cash_closed_recalc_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount IS NOT DISTINCT FROM OLD.amount AND NEW.entry_type IS NOT DISTINCT FROM OLD.entry_type
       AND NEW.fund_id IS NOT DISTINCT FROM OLD.fund_id THEN
      RETURN NULL;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN  -- take the old row out
    PERFORM public.petty_cash_recalc_closed_fund(OLD.fund_id,
      CASE WHEN OLD.entry_type = 'expense' THEN OLD.amount ELSE -OLD.amount END);
  END IF;
  IF TG_OP <> 'DELETE' THEN  -- put the new row in
    PERFORM public.petty_cash_recalc_closed_fund(NEW.fund_id,
      CASE WHEN NEW.entry_type = 'expense' THEN -NEW.amount ELSE NEW.amount END);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS pc_closed_recalc_trg ON public.petty_cash_entries;
CREATE TRIGGER pc_closed_recalc_trg AFTER INSERT OR UPDATE OR DELETE ON public.petty_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.petty_cash_closed_recalc_trg();
