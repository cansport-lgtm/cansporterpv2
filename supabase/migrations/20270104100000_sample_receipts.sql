-- ============================================================================
-- Sample / document receipts (SR-…)
-- ----------------------------------------------------------------------------
-- Samples, documents and other small things that come in WITHOUT a purchase
-- order. They are not a GRN: no stock, no ledger, no supplier payable.
--
-- Who paid for bringing it:
--   sender   the sender paid, or their own person brought it → nothing
--   company  we paid the courier / rider → freight voucher FV-… (UNPAID)
--   none     our own staff collected it, nothing to pay → nothing
--
-- The voucher is an ordinary INWARD freight voucher (20261014120000) with
-- sample_receipt_id set instead of grn_id, so it shares the FV- series, the
-- Freight Vouchers page, petty cash payment, cancel and matching.
--
-- A wrong entry is cancelled and entered again. Whoever can make a GRN can make
-- a receipt; the maker or a freight manager can cancel it.
--
-- Rollback: supabase/rollbacks/20270104100000_sample_receipts_down.sql
-- ============================================================================

BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.sample_receipt_seq;

CREATE TABLE IF NOT EXISTS public.sample_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE,
  receipt_date date NOT NULL,
  receipt_type text NOT NULL CHECK (receipt_type IN ('sample','documents','other')),
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','cancelled')),
  -- from whom
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  party_name text NOT NULL,
  -- what came and where it went
  courier_ref text,
  handed_to text NOT NULL,
  remarks text,
  photo_path text,
  gate_inward_id uuid REFERENCES public.gate_inward_entries(id),
  -- freight
  payer text NOT NULL CHECK (payer IN ('sender','company','none')),
  mode text CHECK (mode IN ('contractor_van','online_rickshaw','bike','goods_company','courier')),
  transporter_id uuid REFERENCES public.gate_pass_transporters(id) ON DELETE RESTRICT,
  transporter_name text,
  amount numeric CHECK (amount IS NULL OR amount > 0),
  booking_ref text,
  driver_name text,
  driver_contact text,
  vehicle_number text,
  freight_note text,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  cancel_reason text,
  CHECK (payer <> 'company' OR (mode IS NOT NULL AND amount IS NOT NULL AND transporter_name IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS sample_receipts_date_idx ON public.sample_receipts (receipt_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS sample_receipts_gate_inward_uk
  ON public.sample_receipts (gate_inward_id) WHERE gate_inward_id IS NOT NULL AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.sample_receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.sample_receipts(id) ON DELETE CASCADE,
  line_no integer NOT NULL,
  description text NOT NULL,
  quantity numeric CHECK (quantity IS NULL OR quantity > 0),
  unit text
);
CREATE INDEX IF NOT EXISTS sample_receipt_items_receipt_idx ON public.sample_receipt_items (receipt_id, line_no);

DROP TRIGGER IF EXISTS audit_row_change ON public.sample_receipts;
CREATE TRIGGER audit_row_change
  AFTER INSERT OR UPDATE OR DELETE ON public.sample_receipts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('purchase');

-- The voucher remembers the receipt it was made for.
ALTER TABLE public.gate_pass_freight_vouchers
  ADD COLUMN IF NOT EXISTS sample_receipt_id uuid REFERENCES public.sample_receipts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sample_receipt_number text;
CREATE UNIQUE INDEX IF NOT EXISTS gate_pass_freight_vouchers_sample_live_uk
  ON public.gate_pass_freight_vouchers (sample_receipt_id) WHERE status <> 'cancelled' AND sample_receipt_id IS NOT NULL;

-- Read only to clients; every write goes through the functions below.
ALTER TABLE public.sample_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read sample_receipts" ON public.sample_receipts;
CREATE POLICY "Read sample_receipts" ON public.sample_receipts FOR SELECT TO public
  USING (public.grn_freight_can('enter') OR public.gate_pass_freight_can('read')
         OR public.has_module_permission(public.app_user_id(), 'purchase', 'view'));

ALTER TABLE public.sample_receipt_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read sample_receipt_items" ON public.sample_receipt_items;
CREATE POLICY "Read sample_receipt_items" ON public.sample_receipt_items FOR SELECT TO public
  USING (EXISTS (SELECT 1 FROM public.sample_receipts r WHERE r.id = receipt_id));

GRANT SELECT ON public.sample_receipts, public.sample_receipt_items TO anon, authenticated, service_role;
GRANT ALL ON public.sample_receipts, public.sample_receipt_items TO service_role;

-- p_data: { receipt_date, receipt_type*, supplier_id | customer_id | party_name*, courier_ref, handed_to*,
--           remarks, photo_path, gate_inward_id, items: [{ description*, quantity, unit }],
--           payer*, mode, transporter_id | transporter_name (+ transporter_kind, transporter_phone),
--           amount, booking_ref, driver_name, driver_contact, vehicle_number, freight_note }
-- Returns { id, receipt_number, voucher_id, voucher_number }.
CREATE OR REPLACE FUNCTION public.sample_receipt_save(p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_date date := COALESCE(NULLIF(p_data->>'receipt_date', '')::date, (now() AT TIME ZONE 'Asia/Karachi')::date);
  v_type text := NULLIF(p_data->>'receipt_type', '');
  v_supplier uuid := NULLIF(p_data->>'supplier_id', '')::uuid;
  v_customer uuid := NULLIF(p_data->>'customer_id', '')::uuid;
  v_party text := NULLIF(btrim(p_data->>'party_name'), '');
  v_handed text := NULLIF(btrim(p_data->>'handed_to'), '');
  v_gin uuid := NULLIF(p_data->>'gate_inward_id', '')::uuid;
  v_payer text := NULLIF(p_data->>'payer', '');
  v_mode text := NULLIF(p_data->>'mode', '');
  v_amount numeric := NULLIF(p_data->>'amount', '')::numeric;
  v_tid uuid := NULLIF(p_data->>'transporter_id', '')::uuid;
  v_tname text;
  v_driver text := NULLIF(btrim(p_data->>'driver_name'), '');
  v_contact text := NULLIF(btrim(p_data->>'driver_contact'), '');
  v_vehicle text := NULLIF(btrim(p_data->>'vehicle_number'), '');
  e public.gate_inward_entries%ROWTYPE;
  r public.sample_receipts%ROWTYPE;
  v_item jsonb;
  v_line integer := 0;
  v_vid uuid;
  v_vnum text;
  v_msg text;
BEGIN
  IF NOT public.grn_freight_can('enter') THEN
    RAISE EXCEPTION 'You do not have permission to receive samples or documents.';
  END IF;
  IF v_type IS NULL OR v_type NOT IN ('sample','documents','other') THEN
    RAISE EXCEPTION 'Choose what came: sample, documents or other.';
  END IF;
  IF v_date > v_today THEN
    RAISE EXCEPTION 'The receipt date cannot be in the future.';
  END IF;

  IF v_supplier IS NOT NULL THEN
    v_customer := NULL;
    SELECT name INTO v_party FROM public.suppliers WHERE id = v_supplier;
  ELSIF v_customer IS NOT NULL THEN
    SELECT name INTO v_party FROM public.customers WHERE id = v_customer;
  END IF;
  IF v_party IS NULL THEN
    RAISE EXCEPTION 'Say who it is from.';
  END IF;
  IF v_handed IS NULL THEN
    RAISE EXCEPTION 'Say who it was handed to.';
  END IF;

  IF jsonb_typeof(p_data->'items') IS DISTINCT FROM 'array'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_data->'items') i
                     WHERE NULLIF(btrim(i->>'description'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'Describe at least one thing that was received.';
  END IF;

  IF v_gin IS NOT NULL THEN
    SELECT * INTO e FROM public.gate_inward_entries WHERE id = v_gin FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Gate inward entry not found.';
    END IF;
    IF e.entry_kind NOT IN ('sample','other') OR e.status <> 'at_gate' THEN
      RAISE EXCEPTION 'Gate inward entry % is not a sample or other entry waiting at the gate.', e.entry_number;
    END IF;
    v_driver := COALESCE(v_driver, e.driver_name);
    v_contact := COALESCE(v_contact, e.driver_contact);
    v_vehicle := COALESCE(v_vehicle, e.vehicle_number);
  END IF;

  IF v_payer IS NULL OR v_payer NOT IN ('sender','company','none') THEN
    RAISE EXCEPTION 'Say who paid for bringing it.';
  END IF;
  IF v_payer = 'company' THEN
    IF v_mode IS NULL OR v_mode NOT IN ('contractor_van','online_rickshaw','bike','goods_company','courier') THEN
      RAISE EXCEPTION 'Choose how it came.';
    END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Enter the amount the company paid.';
    END IF;
    v_tid := public.gate_pass_freight_transporter(v_tid, p_data->>'transporter_name', p_data->>'transporter_kind',
                                                  v_mode, p_data->>'transporter_phone');
    SELECT name INTO v_tname FROM public.gate_pass_transporters WHERE id = v_tid;
  ELSE
    v_mode := NULL; v_amount := NULL; v_tid := NULL; v_tname := NULL;
  END IF;

  INSERT INTO public.sample_receipts
    (receipt_number, receipt_date, receipt_type, supplier_id, customer_id, party_name, courier_ref, handed_to,
     remarks, photo_path, gate_inward_id, payer, mode, transporter_id, transporter_name, amount, booking_ref,
     driver_name, driver_contact, vehicle_number, freight_note, created_by)
  VALUES ('SR-' || lpad(nextval('public.sample_receipt_seq')::text, 5, '0'), v_date, v_type, v_supplier, v_customer,
          v_party, NULLIF(btrim(p_data->>'courier_ref'), ''), v_handed, NULLIF(btrim(p_data->>'remarks'), ''),
          NULLIF(btrim(p_data->>'photo_path'), ''), v_gin, v_payer, v_mode, v_tid, v_tname, v_amount,
          NULLIF(btrim(p_data->>'booking_ref'), ''), v_driver, v_contact, v_vehicle,
          NULLIF(btrim(p_data->>'freight_note'), ''), v_uid)
  RETURNING * INTO r;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_data->'items') LOOP
    CONTINUE WHEN NULLIF(btrim(v_item->>'description'), '') IS NULL;
    v_line := v_line + 1;
    INSERT INTO public.sample_receipt_items (receipt_id, line_no, description, quantity, unit)
    VALUES (r.id, v_line, btrim(v_item->>'description'), NULLIF(v_item->>'quantity', '')::numeric,
            NULLIF(btrim(v_item->>'unit'), ''));
  END LOOP;

  IF v_gin IS NOT NULL THEN
    UPDATE public.gate_inward_entries
       SET status = 'closed', closed_by = v_uid, closed_at = now(),
           close_note = 'Received on ' || r.receipt_number || ', handed to ' || v_handed
     WHERE id = v_gin;
    PERFORM public.gate_inward_log(v_gin, 'closed', 'Received on ' || r.receipt_number || ', handed to ' || v_handed);
  END IF;

  IF v_payer = 'company' THEN
    v_vnum := 'FV-' || lpad(nextval('public.gate_pass_freight_voucher_seq')::text, 6, '0');
    INSERT INTO public.gate_pass_freight_vouchers
      (voucher_number, direction, sample_receipt_id, sample_receipt_number, supplier_id, supplier_name,
       gate_inward_number, voucher_date, mode, transporter_id, transporter_name,
       driver_name, driver_contact, vehicle_number, booking_ref, amount, note, created_by)
    VALUES (v_vnum, 'inward', r.id, r.receipt_number, v_supplier, v_party, e.entry_number, v_date,
            v_mode, v_tid, v_tname, v_driver, v_contact, v_vehicle, r.booking_ref, v_amount, r.freight_note, v_uid)
    RETURNING id INTO v_vid;

    v_msg := v_vnum || ' · Rs ' || to_char(v_amount, 'FM999,999,990') || ' · ' || v_tname
             || ' · ' || public.gate_pass_freight_mode_label(v_mode) || ' · inward for ' || r.receipt_number
             || ' (' || v_party || ')';
    PERFORM public.gate_pass_freight_voucher_log(v_vid, 'created', 'Made on receipt ' || r.receipt_number);
    PERFORM public.notify_role(ARRAY['super_admin','gate_pass_manager']::app_role[],
      'Freight voucher to pay', v_msg, 'info', 'gate_pass', '/gate-pass/freight?voucher=' || v_vid::text,
      'gate_pass_freight_voucher', v_vid, v_uid, v_uid);
    PERFORM public.notify_role(ARRAY['accounting_poster','accounting_officer','accounting_manager']::app_role[],
      'Freight voucher to pay', v_msg, 'info', 'accounting', '/accounting/freight-vouchers?voucher=' || v_vid::text,
      'gate_pass_freight_voucher', v_vid, v_uid, v_uid);
    PERFORM public.notify_role(ARRAY['pettycash_handler']::app_role[],
      'Freight voucher to pay', v_msg, 'info', 'expenses', '/expenses/freight-vouchers?voucher=' || v_vid::text,
      'gate_pass_freight_voucher', v_vid, v_uid, v_uid);
  END IF;

  RETURN jsonb_build_object('id', r.id, 'receipt_number', r.receipt_number,
                            'voucher_id', v_vid, 'voucher_number', v_vnum);
END;
$$;

-- Cancel a wrong receipt. Its unpaid voucher is cancelled with it; a paid one
-- must be dealt with first. The gate entry goes back to waiting.
CREATE OR REPLACE FUNCTION public.sample_receipt_cancel(p_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_reason text := NULLIF(btrim(p_reason), '');
  r public.sample_receipts%ROWTYPE;
  v public.gate_pass_freight_vouchers%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.sample_receipts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Receipt not found.';
  END IF;
  IF NOT public.grn_freight_can('enter')
     OR (r.created_by IS DISTINCT FROM v_uid AND NOT public.grn_freight_can('manage')) THEN
    RAISE EXCEPTION 'Only the person who made this receipt or a manager can cancel it.';
  END IF;
  IF r.status = 'cancelled' THEN
    RAISE EXCEPTION 'Receipt % is already cancelled.', r.receipt_number;
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Give a reason for cancelling the receipt.';
  END IF;

  SELECT * INTO v FROM public.gate_pass_freight_vouchers
   WHERE sample_receipt_id = p_id AND status <> 'cancelled' FOR UPDATE;
  IF FOUND THEN
    IF v.status = 'paid' THEN
      RAISE EXCEPTION 'Freight voucher % is already paid. Cancel the voucher first.', v.voucher_number;
    END IF;
    UPDATE public.gate_pass_freight_vouchers
       SET status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid,
           cancel_reason = 'Receipt ' || r.receipt_number || ' cancelled: ' || v_reason, updated_at = now()
     WHERE id = v.id;
    PERFORM public.gate_pass_freight_voucher_log(v.id, 'cancelled',
      'Receipt ' || r.receipt_number || ' cancelled: ' || v_reason);
  END IF;

  UPDATE public.sample_receipts
     SET status = 'cancelled', cancelled_by = v_uid, cancelled_at = now(), cancel_reason = v_reason
   WHERE id = p_id;

  IF r.gate_inward_id IS NOT NULL THEN
    UPDATE public.gate_inward_entries
       SET status = 'at_gate', closed_by = NULL, closed_at = NULL, close_note = NULL
     WHERE id = r.gate_inward_id AND status = 'closed';
    PERFORM public.gate_inward_log(r.gate_inward_id, 'edited',
      'Receipt ' || r.receipt_number || ' cancelled: ' || v_reason);
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sample_receipt_save(jsonb), public.sample_receipt_cancel(uuid, text)
  TO anon, authenticated, service_role;

COMMIT;
