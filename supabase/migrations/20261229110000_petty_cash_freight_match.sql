-- ============================================================================
-- Match OLD petty cash entries to freight vouchers
-- ----------------------------------------------------------------------------
-- Before 20261229100000 freight was paid in cash and typed into petty cash by
-- hand ("cantt fare", "bykea sample to giga sports"), while the voucher stayed
-- UNPAID. Paying those vouchers again through the new flow would count the cash
-- twice. This lets the cashier pair an existing petty cash entry with the
-- vouchers it paid: the vouchers become PAID and point at that entry; no new
-- entry is made and the entry itself is never touched (so verified / approved
-- days stay locked and untouched).
--
--   petty_cash_match_freight(entry, vouchers)   vouchers → paid, linked to the entry
--   petty_cash_unmatch_freight(voucher)         undo a MATCH made here (not a pay-flow payment)
--
-- An entry can be matched several times as long as the vouchers it is linked to
-- never total more than the entry amount ("Rs 2,010 left to match").
--
-- Rollback: supabase/rollbacks/20261229110000_petty_cash_freight_match_down.sql
-- ============================================================================

ALTER TABLE public.gate_pass_freight_vouchers
  ADD COLUMN IF NOT EXISTS petty_cash_matched_at timestamptz,
  ADD COLUMN IF NOT EXISTS petty_cash_matched_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL;

-- p_voucher_ids all unpaid; p_entry_id an expense entry that is not rejected.
-- Returns { entry_number, voucher_count, total_amount, remaining }.
CREATE OR REPLACE FUNCTION public.petty_cash_match_freight(p_entry_id uuid, p_voucher_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  e public.petty_cash_entries%ROWTYPE;
  v_ids uuid[];
  v_n integer;
  v_found integer;
  v_total numeric;
  v_linked numeric;
  v public.gate_pass_freight_vouchers%ROWTYPE;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can match freight vouchers.';
  END IF;
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_voucher_ids) x;
  IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Tick the vouchers this entry paid.';
  END IF;
  v_n := cardinality(v_ids);

  SELECT * INTO e FROM public.petty_cash_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Petty cash entry not found.';
  END IF;
  IF e.entry_type <> 'expense' THEN
    RAISE EXCEPTION 'Only an expense entry can pay freight.';
  END IF;
  IF e.approval_status = 'rejected' THEN
    RAISE EXCEPTION 'Entry % was rejected.', e.entry_number;
  END IF;

  PERFORM 1 FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids) FOR UPDATE;
  SELECT count(*), sum(amount) INTO v_found, v_total
    FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids) AND status = 'unpaid';
  IF v_found <> v_n THEN
    RAISE EXCEPTION 'One of the vouchers is no longer unpaid. Refresh and try again.';
  END IF;

  SELECT COALESCE(sum(amount), 0) INTO v_linked
    FROM public.gate_pass_freight_vouchers WHERE petty_cash_entry_id = e.id AND status = 'paid';
  IF v_linked + v_total > e.amount THEN
    RAISE EXCEPTION 'These vouchers total Rs % but only Rs % of entry % is left to match.',
      to_char(v_total, 'FM999,999,990'), to_char(e.amount - v_linked, 'FM999,999,990'), e.entry_number;
  END IF;

  PERFORM set_config('app.freight_pc_pay', '1', true);
  UPDATE public.gate_pass_freight_vouchers
     SET status = 'paid', paid_date = e.entry_date, paid_at = now(), paid_by = v_uid, paid_amount = amount,
         paid_remark = 'Matched to existing petty cash entry ' || e.entry_number,
         petty_cash_entry_id = e.id, petty_cash_matched_at = now(), petty_cash_matched_by = v_uid,
         updated_at = now()
   WHERE id = ANY (v_ids);
  PERFORM set_config('app.freight_pc_pay', '', true);

  FOR v IN SELECT * FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids) ORDER BY voucher_number LOOP
    PERFORM public.gate_pass_freight_voucher_log(v.id, 'paid',
      'Paid Rs ' || to_char(v.amount, 'FM999,999,990') || ': matched to petty cash entry ' || e.entry_number
      || ' of ' || to_char(e.entry_date, 'DD Mon YYYY'));
    IF v.gate_pass_id IS NOT NULL THEN
      PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_paid',
        v.voucher_number || ' paid Rs ' || to_char(v.amount, 'FM999,999,990') || ' to ' || v.transporter_name
        || ' (matched to petty cash ' || e.entry_number || ')');
    END IF;
  END LOOP;

  RETURN jsonb_build_object('entry_number', e.entry_number, 'voucher_count', v_n,
    'total_amount', v_total, 'remaining', e.amount - v_linked - v_total);
END;
$$;

-- Undo a match made above (a mistake). Payments made by petty_cash_pay_freight are undone
-- by removing their entry instead, so they are refused here.
CREATE OR REPLACE FUNCTION public.petty_cash_unmatch_freight(p_voucher_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v public.gate_pass_freight_vouchers%ROWTYPE;
  v_entry text;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can undo a match.';
  END IF;
  SELECT * INTO v FROM public.gate_pass_freight_vouchers WHERE id = p_voucher_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voucher not found.';
  END IF;
  IF v.status <> 'paid' OR v.petty_cash_matched_at IS NULL THEN
    RAISE EXCEPTION 'Voucher % was not matched to an old petty cash entry.', v.voucher_number;
  END IF;
  SELECT entry_number INTO v_entry FROM public.petty_cash_entries WHERE id = v.petty_cash_entry_id;

  UPDATE public.gate_pass_freight_vouchers
     SET status = 'unpaid', paid_date = NULL, paid_at = NULL, paid_by = NULL, paid_amount = NULL,
         paid_photo_path = NULL, paid_remark = NULL, statement_id = NULL, petty_cash_entry_id = NULL,
         petty_cash_matched_at = NULL, petty_cash_matched_by = NULL, updated_at = now()
   WHERE id = p_voucher_id;
  PERFORM public.gate_pass_freight_voucher_log(p_voucher_id, 'unpaid',
    'Match to petty cash entry ' || COALESCE(v_entry, '') || ' undone');
  IF v.gate_pass_id IS NOT NULL THEN
    PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_unpaid',
      v.voucher_number || ' back to unpaid (match to petty cash ' || COALESCE(v_entry, '') || ' undone)');
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.petty_cash_match_freight(uuid, uuid[]),
  public.petty_cash_unmatch_freight(uuid)
TO anon, authenticated, service_role;

-- Removing / rejecting an entry also clears the match columns (redefines the function from
-- 20261229100000; nothing else about it changes).
CREATE OR REPLACE FUNCTION public.petty_cash_release_freight(p_entry_id uuid, p_entry_number text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v public.gate_pass_freight_vouchers%ROWTYPE;
BEGIN
  FOR v IN SELECT * FROM public.gate_pass_freight_vouchers
            WHERE petty_cash_entry_id = p_entry_id AND status = 'paid' FOR UPDATE LOOP
    UPDATE public.gate_pass_freight_vouchers
       SET status = 'unpaid', paid_date = NULL, paid_at = NULL, paid_by = NULL, paid_amount = NULL,
           paid_photo_path = NULL, paid_remark = NULL, statement_id = NULL, petty_cash_entry_id = NULL,
           petty_cash_matched_at = NULL, petty_cash_matched_by = NULL, updated_at = now()
     WHERE id = v.id;
    PERFORM public.gate_pass_freight_voucher_log(v.id, 'unpaid',
      'Back to unpaid: petty cash entry ' || COALESCE(p_entry_number, '') || ' ' || p_reason);
    IF v.gate_pass_id IS NOT NULL THEN
      PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_unpaid',
        v.voucher_number || ' back to unpaid (petty cash entry ' || COALESCE(p_entry_number, '') || ' ' || p_reason || ')');
    END IF;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.petty_cash_release_freight(uuid, text, text) FROM PUBLIC, anon, authenticated;
