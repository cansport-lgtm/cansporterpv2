-- ============================================================================
-- Split payments: one freight voucher paid by several OLD petty cash entries
-- ----------------------------------------------------------------------------
-- Some freight was typed into petty cash in parts (a Rs 2,900 voucher as
-- Rs 2,580 + Rs 320). petty_cash_match_freight() pairs one entry with many
-- vouchers; this adds the other way round: several entries with one voucher.
--
--   petty_cash_match_freight_split(voucher, entries)
--       what is left of the entries must add up to EXACTLY the voucher amount
--
-- The parts are kept in gate_pass_freight_voucher_splits. The voucher also points
-- at its latest-dated entry (petty_cash_entry_id), so the existing guard, "Undo"
-- and screens keep working. Removing or rejecting ANY of the entries returns the
-- voucher to unpaid. The entries themselves are never changed by matching.
--
-- Rollback: supabase/rollbacks/20270101100000_petty_cash_freight_split_match_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.gate_pass_freight_voucher_splits (
  voucher_id uuid NOT NULL REFERENCES public.gate_pass_freight_vouchers(id) ON DELETE CASCADE,
  entry_id   uuid NOT NULL REFERENCES public.petty_cash_entries(id) ON DELETE CASCADE,
  amount     numeric NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (voucher_id, entry_id)
);
CREATE INDEX IF NOT EXISTS gate_pass_freight_voucher_splits_entry_idx
  ON public.gate_pass_freight_voucher_splits (entry_id);

-- Readable by whoever can read the voucher; written only by the functions below.
ALTER TABLE public.gate_pass_freight_voucher_splits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read gate_pass_freight_voucher_splits" ON public.gate_pass_freight_voucher_splits;
CREATE POLICY "Read gate_pass_freight_voucher_splits" ON public.gate_pass_freight_voucher_splits FOR SELECT TO public
  USING (EXISTS (SELECT 1 FROM public.gate_pass_freight_vouchers v WHERE v.id = voucher_id));
REVOKE ALL ON public.gate_pass_freight_voucher_splits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gate_pass_freight_voucher_splits TO anon, authenticated, service_role;
GRANT ALL ON public.gate_pass_freight_voucher_splits TO service_role;

-- However a voucher stops being paid (undo, entry removed / rejected), its parts go.
CREATE OR REPLACE FUNCTION public.freight_voucher_splits_cleanup_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'paid' AND NEW.status <> 'paid' THEN
    DELETE FROM public.gate_pass_freight_voucher_splits WHERE voucher_id = OLD.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_freight_voucher_splits_cleanup ON public.gate_pass_freight_vouchers;
CREATE TRIGGER trg_freight_voucher_splits_cleanup
  AFTER UPDATE OF status ON public.gate_pass_freight_vouchers
  FOR EACH ROW EXECUTE FUNCTION public.freight_voucher_splits_cleanup_trg();

-- How much of an entry is already used by vouchers.
CREATE OR REPLACE FUNCTION public.petty_cash_freight_linked(p_entry_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((SELECT sum(v.amount) FROM public.gate_pass_freight_vouchers v
                    WHERE v.petty_cash_entry_id = p_entry_id AND v.status = 'paid'
                      AND NOT EXISTS (SELECT 1 FROM public.gate_pass_freight_voucher_splits s WHERE s.voucher_id = v.id)), 0)
       + COALESCE((SELECT sum(s.amount) FROM public.gate_pass_freight_voucher_splits s WHERE s.entry_id = p_entry_id), 0);
$$;

-- Returns { voucher_number, entry_numbers, total_amount }.
CREATE OR REPLACE FUNCTION public.petty_cash_match_freight_split(p_voucher_id uuid, p_entry_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  e public.petty_cash_entries%ROWTYPE;
  v public.gate_pass_freight_vouchers%ROWTYPE;
  v_ids uuid[];
  v_left numeric;
  v_total numeric := 0;
  v_parts jsonb := '[]'::jsonb;
  v_numbers text[] := '{}';
  v_primary uuid;
  v_date date;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can match freight vouchers.';
  END IF;
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_entry_ids) x;
  IF v_ids IS NULL OR cardinality(v_ids) < 2 THEN
    RAISE EXCEPTION 'Tick at least two entries that paid this voucher.';
  END IF;

  -- Entries first, then the voucher: the same order as petty_cash_match_freight.
  FOR e IN SELECT * FROM public.petty_cash_entries WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE LOOP
    IF e.entry_type <> 'expense' THEN
      RAISE EXCEPTION 'Only an expense entry can pay freight.';
    END IF;
    IF e.approval_status = 'rejected' THEN
      RAISE EXCEPTION 'Entry % was rejected.', e.entry_number;
    END IF;
    v_left := e.amount - public.petty_cash_freight_linked(e.id);
    IF v_left <= 0 THEN
      RAISE EXCEPTION 'Nothing of entry % is left to match.', e.entry_number;
    END IF;
    v_total := v_total + v_left;
    v_parts := v_parts || jsonb_build_object('entry_id', e.id, 'amount', v_left);
  END LOOP;
  IF jsonb_array_length(v_parts) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Petty cash entry not found.';
  END IF;

  SELECT * INTO v FROM public.gate_pass_freight_vouchers WHERE id = p_voucher_id FOR UPDATE;
  IF NOT FOUND OR v.status <> 'unpaid' THEN
    RAISE EXCEPTION 'The voucher is no longer unpaid. Refresh and try again.';
  END IF;
  IF v_total <> v.amount THEN
    RAISE EXCEPTION 'The entries add up to Rs % but voucher % is Rs %. They must be equal.',
      to_char(v_total, 'FM999,999,990'), v.voucher_number, to_char(v.amount, 'FM999,999,990');
  END IF;

  SELECT array_agg(entry_number ORDER BY entry_date, entry_number),
         (array_agg(id ORDER BY entry_date DESC, entry_number DESC))[1], max(entry_date)
    INTO v_numbers, v_primary, v_date
    FROM public.petty_cash_entries WHERE id = ANY (v_ids);

  INSERT INTO public.gate_pass_freight_voucher_splits (voucher_id, entry_id, amount)
  SELECT v.id, (p->>'entry_id')::uuid, (p->>'amount')::numeric FROM jsonb_array_elements(v_parts) p;

  PERFORM set_config('app.freight_pc_pay', '1', true);
  UPDATE public.gate_pass_freight_vouchers
     SET status = 'paid', paid_date = v_date, paid_at = now(), paid_by = v_uid, paid_amount = amount,
         paid_remark = 'Matched to petty cash entries ' || array_to_string(v_numbers, ' + '),
         petty_cash_entry_id = v_primary, petty_cash_matched_at = now(), petty_cash_matched_by = v_uid,
         updated_at = now()
   WHERE id = v.id;
  PERFORM set_config('app.freight_pc_pay', '', true);

  PERFORM public.gate_pass_freight_voucher_log(v.id, 'paid',
    'Paid Rs ' || to_char(v.amount, 'FM999,999,990') || ': matched to petty cash entries ' || array_to_string(v_numbers, ' + '));
  IF v.gate_pass_id IS NOT NULL THEN
    PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_paid',
      v.voucher_number || ' paid Rs ' || to_char(v.amount, 'FM999,999,990') || ' to ' || v.transporter_name
      || ' (matched to petty cash ' || array_to_string(v_numbers, ' + ') || ')');
  END IF;

  RETURN jsonb_build_object('voucher_number', v.voucher_number,
    'entry_numbers', array_to_string(v_numbers, ' + '), 'total_amount', v.amount);
END;
$$;

-- The existing functions, now also seeing split parts --------------------------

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

  v_linked := public.petty_cash_freight_linked(e.id);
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
  SELECT count(*) INTO v_n FROM public.gate_pass_freight_vouchers v
   WHERE v.petty_cash_entry_id = p_entry_id
      OR EXISTS (SELECT 1 FROM public.gate_pass_freight_voucher_splits s WHERE s.voucher_id = v.id AND s.entry_id = p_entry_id);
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
  FOR v IN SELECT * FROM public.gate_pass_freight_vouchers f
            WHERE f.status = 'paid'
              AND (f.petty_cash_entry_id = p_entry_id
                   OR EXISTS (SELECT 1 FROM public.gate_pass_freight_voucher_splits s
                               WHERE s.voucher_id = f.id AND s.entry_id = p_entry_id))
            FOR UPDATE LOOP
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
  IF (EXISTS (SELECT 1 FROM public.gate_pass_freight_vouchers WHERE petty_cash_entry_id = OLD.id)
      OR EXISTS (SELECT 1 FROM public.gate_pass_freight_voucher_splits WHERE entry_id = OLD.id))
     AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
          OR NEW.entry_date IS DISTINCT FROM OLD.entry_date OR NEW.fund_id IS DISTINCT FROM OLD.fund_id) THEN
    RAISE EXCEPTION 'Entry % pays freight voucher(s). Its amount and date cannot be changed: remove the entry and pay the vouchers again.', OLD.entry_number;
  END IF;
  RETURN NEW;
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.petty_cash_match_freight_split(uuid, uuid[])
TO anon, authenticated, service_role;  -- the function checks the role itself

REVOKE EXECUTE ON FUNCTION
  public.petty_cash_freight_linked(uuid),
  public.freight_voucher_splits_cleanup_trg()
FROM PUBLIC, anon, authenticated;
