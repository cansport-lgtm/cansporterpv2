-- ============================================================================
-- Petty cash <-> freight vouchers
-- ----------------------------------------------------------------------------
-- Every freight voucher (FV-…, outward from a gate pass or inward from a GRN) is
-- now paid THROUGH petty cash. There is one place where the cash is recorded:
-- the petty cash entry. Paying a voucher creates that entry and marks the
-- voucher paid in the same transaction, so the two can never disagree.
--
--   cashier picks unpaid vouchers ─▶ petty_cash_pay_freight()
--        ├─ one voucher      → 1 expense entry, voucher PAID
--        └─ several trips of → 1 expense entry (total) + payment statement FPS-…,
--           one transporter    every voucher PAID on it
--
-- A voucher counts as paid from the moment the entry is saved. If the entry is
-- later REJECTED or REMOVED the vouchers go back to UNPAID (and the statement is
-- deleted). Entries of a submitted / verified / approved day stay locked
-- (existing pcr_guard_entries_trg), so nothing can be unpaid after that.
--
-- The old direct paths (gate_pass_freight_voucher_pay / _pay_selected) are not
-- changed; a trigger on the voucher table refuses an unpaid → paid move unless it
-- comes from petty_cash_pay_freight. Vouchers already paid before this migration
-- stay as they are (no petty cash link).
--
-- Categories: the existing petty cash categories are used — "Bykea" for online
-- rickshaw / bike, "Gate out expenses" for everything else — and the cashier can
-- pick another when paying.
--
-- Rollback: supabase/rollbacks/20261229100000_petty_cash_freight_link_down.sql
-- ============================================================================

-- 1. Link columns -------------------------------------------------------------

ALTER TABLE public.gate_pass_freight_vouchers
  ADD COLUMN IF NOT EXISTS petty_cash_entry_id uuid REFERENCES public.petty_cash_entries(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS gate_pass_freight_vouchers_pc_entry_idx
  ON public.gate_pass_freight_vouchers (petty_cash_entry_id) WHERE petty_cash_entry_id IS NOT NULL;

ALTER TABLE public.petty_cash_entries
  ADD COLUMN IF NOT EXISTS freight_statement_id uuid REFERENCES public.gate_pass_freight_statements(id) ON DELETE SET NULL;

-- 2. Guard: paying only through petty cash ------------------------------------

CREATE OR REPLACE FUNCTION public.freight_voucher_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_entry text;
BEGIN
  IF OLD.status = 'unpaid' AND NEW.status = 'paid'
     AND COALESCE(current_setting('app.freight_pc_pay', true), '') <> '1' THEN
    RAISE EXCEPTION 'Freight is paid through petty cash. Use "Pay from petty cash" on the voucher or on the Petty Cash page.';
  END IF;
  IF OLD.status = 'paid' AND NEW.status = 'cancelled' AND OLD.petty_cash_entry_id IS NOT NULL THEN
    SELECT entry_number INTO v_entry FROM public.petty_cash_entries WHERE id = OLD.petty_cash_entry_id;
    RAISE EXCEPTION 'Voucher % was paid by petty cash entry %. Remove that entry first (the voucher goes back to unpaid), then cancel it.',
      OLD.voucher_number, COALESCE(v_entry, '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_freight_voucher_guard ON public.gate_pass_freight_vouchers;
CREATE TRIGGER trg_freight_voucher_guard
  BEFORE UPDATE OF status ON public.gate_pass_freight_vouchers
  FOR EACH ROW EXECUTE FUNCTION public.freight_voucher_guard();

-- 3. Paying ----------------------------------------------------------------------
-- p_data: { entry_date (default today, Pakistan), category_id (optional),
--           description (optional), receipt_number, remark, photo_path }
-- Returns { entry_id, entry_number, statement_id, statement_number, voucher_count, total_amount }.

CREATE OR REPLACE FUNCTION public.petty_cash_pay_freight(p_voucher_ids uuid[], p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_date date := COALESCE(NULLIF(p_data->>'entry_date', '')::date, (now() AT TIME ZONE 'Asia/Karachi')::date);
  v_remark text := NULLIF(btrim(p_data->>'remark'), '');
  v_photo text := NULLIF(btrim(p_data->>'photo_path'), '');
  v_ids uuid[];
  v_n integer;
  v_found integer;
  v_tids integer;
  v_tid uuid;
  v_tname text;
  v_total numeric;
  v_all_bykea boolean;
  v_fund public.petty_cash_fund%ROWTYPE;
  v_cat uuid := NULLIF(p_data->>'category_id', '')::uuid;
  v_desc text;
  v_entry_id uuid;
  v_entry_num text;
  v_sid uuid;
  v_snum text;
  v public.gate_pass_freight_vouchers%ROWTYPE;
BEGIN
  IF NOT (public.pcr_can_submit() OR public.gate_pass_freight_can('pay')) THEN
    RAISE EXCEPTION 'Only the petty cash handler can pay freight vouchers.';
  END IF;
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_voucher_ids) x;
  IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Tick the vouchers being paid.';
  END IF;
  v_n := cardinality(v_ids);
  IF v_date > v_today THEN
    RAISE EXCEPTION 'The entry date cannot be in the future.';
  END IF;

  -- Lock the vouchers, then check they are all still unpaid and one transporter's.
  PERFORM 1 FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids) FOR UPDATE;
  SELECT count(*), count(DISTINCT COALESCE(transporter_id::text, lower(transporter_name))),
         min(transporter_id::text)::uuid, min(transporter_name), sum(amount),
         bool_and(mode IN ('online_rickshaw','bike'))
    INTO v_found, v_tids, v_tid, v_tname, v_total, v_all_bykea
    FROM public.gate_pass_freight_vouchers
   WHERE id = ANY (v_ids) AND status = 'unpaid';
  IF v_found <> v_n THEN
    RAISE EXCEPTION 'One of the vouchers is no longer unpaid. Refresh and try again.';
  END IF;
  IF v_tids <> 1 THEN
    RAISE EXCEPTION 'One entry pays one transporter. Tick the vouchers of one transporter only.';
  END IF;

  -- The petty cash day must exist, be open and not be submitted for verification.
  SELECT * INTO v_fund FROM public.petty_cash_fund WHERE fund_date = v_date FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The petty cash fund for % is not open. Open the fund first.', to_char(v_date, 'DD Mon YYYY');
  END IF;
  IF v_fund.status <> 'open' THEN
    RAISE EXCEPTION 'The petty cash fund for % is closed. Entries cannot be added.', to_char(v_date, 'DD Mon YYYY');
  END IF;
  IF v_fund.report_status IN ('submitted','verified','approved') THEN
    RAISE EXCEPTION 'The petty cash day % is % and locked.', to_char(v_date, 'DD Mon YYYY'), v_fund.report_status;
  END IF;

  -- Category: the cashier's choice, else Bykea (app rides) or Gate out expenses.
  IF v_cat IS NULL THEN
    SELECT id INTO v_cat FROM public.expense_categories
     WHERE category_type = 'petty_cash' AND is_active
       AND lower(btrim(name)) = CASE WHEN v_all_bykea THEN 'bykea' ELSE 'gate out expenses' END
     ORDER BY created_at LIMIT 1;
  END IF;

  -- Description.
  v_desc := NULLIF(btrim(p_data->>'description'), '');
  IF v_desc IS NULL THEN
    SELECT 'Freight ' || string_agg(voucher_number, ', ' ORDER BY voucher_number) || ' — ' || min(transporter_name)
      INTO v_desc FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids);
  END IF;

  -- Several trips are paid together on a statement.
  IF v_n > 1 THEN
    v_snum := 'FPS-' || lpad(nextval('public.gate_pass_freight_statement_seq')::text, 6, '0');
    INSERT INTO public.gate_pass_freight_statements
      (statement_number, transporter_id, transporter_name, paid_date, paid_by, total_amount, voucher_count, photo_path, remark)
    VALUES (v_snum, v_tid, v_tname, v_date, v_uid, v_total, v_n, v_photo, v_remark)
    RETURNING id INTO v_sid;
  END IF;

  -- The petty cash expense. entry_number is set by the insert trigger.
  INSERT INTO public.petty_cash_entries
    (fund_id, entry_date, entry_type, category_id, description, amount, paid_to, receipt_number,
     approval_status, created_by, freight_statement_id)
  VALUES (v_fund.id, v_date, 'expense', v_cat, v_desc, v_total, v_tname, NULLIF(btrim(p_data->>'receipt_number'), ''),
          'pending', v_uid, v_sid)
  RETURNING id, entry_number INTO v_entry_id, v_entry_num;

  -- Mark the vouchers paid by it (the flag lets them past freight_voucher_guard).
  PERFORM set_config('app.freight_pc_pay', '1', true);
  UPDATE public.gate_pass_freight_vouchers
     SET status = 'paid', paid_date = v_date, paid_at = now(), paid_by = v_uid, paid_amount = amount,
         paid_photo_path = v_photo, paid_remark = v_remark, statement_id = v_sid,
         petty_cash_entry_id = v_entry_id, updated_at = now()
   WHERE id = ANY (v_ids);
  PERFORM set_config('app.freight_pc_pay', '', true);

  FOR v IN SELECT * FROM public.gate_pass_freight_vouchers WHERE id = ANY (v_ids) ORDER BY voucher_number LOOP
    PERFORM public.gate_pass_freight_voucher_log(v.id, 'paid',
      'Paid Rs ' || to_char(v.amount, 'FM999,999,990') || ' from petty cash ' || v_entry_num
      || CASE WHEN v_snum IS NOT NULL THEN ' on statement ' || v_snum ELSE '' END
      || ' (' || to_char(v_date, 'DD Mon YYYY') || ')' || COALESCE(' — ' || v_remark, ''));
    IF v.gate_pass_id IS NOT NULL THEN
      PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_paid',
        v.voucher_number || ' paid Rs ' || to_char(v.amount, 'FM999,999,990') || ' to ' || v.transporter_name
        || ' (petty cash ' || v_entry_num || ')');
    END IF;
  END LOOP;

  RETURN jsonb_build_object('entry_id', v_entry_id, 'entry_number', v_entry_num,
    'statement_id', v_sid, 'statement_number', v_snum, 'voucher_count', v_n, 'total_amount', v_total);
END;
$$;

-- 4. Taking a freight entry back ---------------------------------------------------
-- The only way to undo a freight payment: remove its petty cash entry. The
-- vouchers it paid go back to unpaid (trigger below). Locked days are refused by
-- pcr_guard_entries_trg.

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

-- 5. Release the vouchers when the entry is removed or rejected ---------------------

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
           updated_at = now()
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

-- Named so it fires after pcr_guard_entries_trg (alphabetical): a locked day is refused first.
DROP TRIGGER IF EXISTS trg_petty_cash_freight_entry ON public.petty_cash_entries;
CREATE TRIGGER trg_petty_cash_freight_entry
  BEFORE UPDATE OR DELETE ON public.petty_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.petty_cash_freight_entry_trg();

-- The payment statement is deleted AFTER the entry row is done with (deleting it
-- earlier would update the very row being deleted / updated).
CREATE OR REPLACE FUNCTION public.petty_cash_freight_statement_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.freight_statement_id IS NOT NULL
     AND (TG_OP = 'DELETE' OR (NEW.approval_status = 'rejected' AND OLD.approval_status IS DISTINCT FROM 'rejected')) THEN
    DELETE FROM public.gate_pass_freight_statements WHERE id = OLD.freight_statement_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_petty_cash_freight_statement ON public.petty_cash_entries;
CREATE TRIGGER trg_petty_cash_freight_statement
  AFTER UPDATE OR DELETE ON public.petty_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.petty_cash_freight_statement_trg();

-- 6. Permissions -------------------------------------------------------------------

GRANT EXECUTE ON FUNCTION
  public.petty_cash_pay_freight(uuid[], jsonb),
  public.petty_cash_remove_freight_entry(uuid)
TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.petty_cash_pay_freight(uuid[], jsonb),
  public.petty_cash_remove_freight_entry(uuid)
FROM PUBLIC, anon;

REVOKE EXECUTE ON FUNCTION
  public.petty_cash_release_freight(uuid, text, text),
  public.freight_voucher_guard(),
  public.petty_cash_freight_entry_trg(),
  public.petty_cash_freight_statement_trg()
FROM PUBLIC, anon, authenticated;
