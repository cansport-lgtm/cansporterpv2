-- Rollback of 20270101100000_petty_cash_freight_split_match.sql.
-- Voucher(s) paid in parts go back to unpaid first; then the functions are restored.

UPDATE public.gate_pass_freight_vouchers
   SET status = 'unpaid', paid_date = NULL, paid_at = NULL, paid_by = NULL, paid_amount = NULL,
       paid_remark = NULL, petty_cash_entry_id = NULL, petty_cash_matched_at = NULL,
       petty_cash_matched_by = NULL, updated_at = now()
 WHERE status = 'paid' AND id IN (SELECT voucher_id FROM public.gate_pass_freight_voucher_splits);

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

CREATE OR REPLACE FUNCTION public.petty_cash_remove_freight_entry(p_entry_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can remove a freight payment.';
  END IF;
  SELECT count(*) INTO v_n FROM public.gate_pass_freight_vouchers WHERE petty_cash_entry_id = p_entry_id;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'That entry does not pay any freight voucher.';
  END IF;
  DELETE FROM public.petty_cash_entries WHERE id = p_entry_id;
  RETURN v_n;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.petty_cash_freight_entry_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.petty_cash_release_freight(OLD.id, OLD.entry_number, 'was removed');
    RETURN OLD;
  END IF;
  -- UPDATE
  IF NEW.approval_status = 'rejected' AND OLD.approval_status IS DISTINCT FROM 'rejected' THEN
    PERFORM public.petty_cash_release_freight(OLD.id, OLD.entry_number, 'was rejected');
    NEW.freight_statement_id := NULL;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.gate_pass_freight_vouchers WHERE petty_cash_entry_id = OLD.id)
     AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
          OR NEW.entry_date IS DISTINCT FROM OLD.entry_date OR NEW.fund_id IS DISTINCT FROM OLD.fund_id) THEN
    RAISE EXCEPTION 'Entry % pays freight voucher(s). Its amount and date cannot be changed: remove the entry and pay the vouchers again.', OLD.entry_number;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_freight_voucher_splits_cleanup ON public.gate_pass_freight_vouchers;
DROP FUNCTION IF EXISTS public.freight_voucher_splits_cleanup_trg();
DROP FUNCTION IF EXISTS public.petty_cash_match_freight_split(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.petty_cash_freight_linked(uuid);
DROP TABLE IF EXISTS public.gate_pass_freight_voucher_splits;
