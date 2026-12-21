-- ============================================================================
-- Gate pass: Machine / Asset sale (pass_type 'asset_sale')
-- ----------------------------------------------------------------------------
-- A machine or fixed asset sold and leaving for good.
--  * Lines are machines (machines) or fixed assets (fixed_assets), qty 1 each,
--    with a sale price per line kept in gate_pass_asset_prices (office only:
--    the gate guard never reads it, and it is not printed).
--  * Approved only by gate_pass_asset_manager (or super admin); the maker of
--    the pass may not approve it (super admin excepted).
--  * Counted at the gate like any other pass; a difference holds it.
--  * When it goes Out: the fixed asset becomes 'sold' (disposal date = gate-out
--    day, disposal value = price, current value 0, exactly like Asset Disposal)
--    and the machine is made inactive. A machine and a fixed asset that share a
--    code or serial number are the same physical thing: both are updated.
--  * Nothing is posted to the ledger: the accountant raises the sale invoice.
-- Save / submit / mark_out are copies of the latest versions plus the asset-sale
-- branches. Rollback: supabase/rollbacks/20261230100100_gate_pass_asset_sale_down.sql
-- ============================================================================

-- 1. The type ---------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.conname FROM pg_constraint c
            WHERE c.conrelid = 'public.gate_passes'::regclass AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid) LIKE '%pass_type%' LOOP
    EXECUTE format('ALTER TABLE public.gate_passes DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.gate_passes ADD CONSTRAINT gate_passes_pass_type_check
  CHECK (pass_type IN ('sales','sample','returnable','job_work','supplier_return','scrap','asset_sale'));

-- 2. Sale prices: office only -------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gate_pass_asset_prices (
  gate_pass_item_id uuid PRIMARY KEY REFERENCES public.gate_pass_items(id) ON DELETE CASCADE,
  gate_pass_id uuid NOT NULL REFERENCES public.gate_passes(id) ON DELETE CASCADE,
  price numeric NOT NULL CHECK (price >= 0)
);
CREATE INDEX IF NOT EXISTS gate_pass_asset_prices_pass_idx ON public.gate_pass_asset_prices (gate_pass_id);
ALTER TABLE public.gate_pass_asset_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read gate_pass_asset_prices" ON public.gate_pass_asset_prices;
CREATE POLICY "Read gate_pass_asset_prices" ON public.gate_pass_asset_prices FOR SELECT TO public
  USING (public.gate_pass_has_any_role(ARRAY['super_admin','gate_pass_manager','gate_pass_officer','gate_pass_viewer',
    'gate_pass_asset_manager','fixed_assets_manager','accounting_poster','accounting_officer','accounting_manager']));
GRANT SELECT ON public.gate_pass_asset_prices TO anon, authenticated, service_role;
GRANT ALL ON public.gate_pass_asset_prices TO service_role;

-- 3. Who approves --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gate_pass_approver_roles(p_type text)
RETURNS text[] LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_type
    WHEN 'sample'     THEN ARRAY['super_admin','gate_pass_sample_manager']
    WHEN 'returnable' THEN ARRAY['super_admin','gate_pass_returnable_manager']
    WHEN 'job_work'   THEN ARRAY['super_admin','gate_pass_jobwork_manager']
    WHEN 'scrap'      THEN ARRAY['super_admin','gate_pass_scrap_manager']
    WHEN 'asset_sale' THEN ARRAY['super_admin','gate_pass_asset_manager']
    ELSE ARRAY['super_admin','gate_pass_manager'] END;
$$;

-- The maker of a sample or asset-sale pass may not review it.
CREATE OR REPLACE FUNCTION public.gate_pass_self_review_blocked(p_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE
AS $$ SELECT p_type IN ('sample','asset_sale'); $$;

-- 4. Lines ---------------------------------------------------------------------
-- p_lines: [{ kind: 'machine'|'fixed_asset', ref_id, price, remarks }]
CREATE OR REPLACE FUNCTION public.gate_pass_asset_sale_item_check(p_pass uuid, p_machine uuid, p_asset uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_other text;
  v_status text;
  v_act boolean;
BEGIN
  IF p_asset IS NOT NULL THEN
    SELECT status::text INTO v_status FROM public.fixed_assets WHERE id = p_asset;
    IF v_status IS DISTINCT FROM 'active' AND v_status IS DISTINCT FROM 'under_maintenance' THEN
      RAISE EXCEPTION 'That fixed asset is already %.', replace(COALESCE(v_status, 'gone'), '_', ' ');
    END IF;
  END IF;
  IF p_machine IS NOT NULL THEN
    SELECT COALESCE(is_active, true) INTO v_act FROM public.machines WHERE id = p_machine;
    IF NOT COALESCE(v_act, false) THEN
      RAISE EXCEPTION 'That machine is already inactive (sold or retired).';
    END IF;
  END IF;
  SELECT g.pass_number INTO v_other
    FROM public.gate_pass_items i JOIN public.gate_passes g ON g.id = i.gate_pass_id
   WHERE g.id <> p_pass AND g.pass_type IN ('asset_sale','returnable')
     AND g.status NOT IN ('cancelled','rejected','closed','returned')
     AND ((p_machine IS NOT NULL AND i.machine_id = p_machine)
       OR (p_asset IS NOT NULL AND i.fixed_asset_id = p_asset))
   LIMIT 1;
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'That machine / asset is already on gate pass %.', v_other;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.gate_pass_build_asset_sale(p_id uuid, p_lines jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  l jsonb;
  v_no integer := 0;
  v_kind text;
  v_ref uuid;
  v_desc text;
  v_price numeric;
  v_item uuid;
BEGIN
  DELETE FROM public.gate_pass_items WHERE gate_pass_id = p_id; -- prices go with them
  FOR l IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) LOOP
    v_kind := COALESCE(NULLIF(l->>'kind', ''), '');
    v_ref := NULLIF(l->>'ref_id', '')::uuid;
    IF v_kind NOT IN ('machine','fixed_asset') THEN
      RAISE EXCEPTION 'An asset sale carries machines or fixed assets only.';
    END IF;
    IF v_ref IS NULL THEN
      RAISE EXCEPTION 'Select the % on every line.', replace(v_kind, '_', ' ');
    END IF;
    v_price := NULLIF(l->>'price', '')::numeric;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Enter the sale price on every line.';
    END IF;
    IF v_kind = 'machine' THEN
      SELECT code || ' · ' || name INTO v_desc FROM public.machines WHERE id = v_ref;
      PERFORM public.gate_pass_asset_sale_item_check(p_id, v_ref, NULL);
    ELSE
      SELECT asset_code || ' · ' || name INTO v_desc FROM public.fixed_assets WHERE id = v_ref;
      PERFORM public.gate_pass_asset_sale_item_check(p_id, NULL, v_ref);
    END IF;
    IF v_desc IS NULL THEN
      RAISE EXCEPTION 'A selected % no longer exists.', replace(v_kind, '_', ' ');
    END IF;
    IF EXISTS (SELECT 1 FROM public.gate_pass_items WHERE gate_pass_id = p_id
                AND (machine_id = v_ref OR fixed_asset_id = v_ref)) THEN
      RAISE EXCEPTION '% is on the pass twice.', v_desc;
    END IF;
    v_no := v_no + 1;
    INSERT INTO public.gate_pass_items
      (gate_pass_id, line_no, description, uom, quantity, count_basis, remarks, machine_id, fixed_asset_id)
    VALUES (p_id, v_no, v_desc, 'no', 1, 'quantity', NULLIF(btrim(l->>'remarks'), ''),
            CASE WHEN v_kind = 'machine' THEN v_ref END,
            CASE WHEN v_kind = 'fixed_asset' THEN v_ref END)
    RETURNING id INTO v_item;
    INSERT INTO public.gate_pass_asset_prices (gate_pass_item_id, gate_pass_id, price) VALUES (v_item, p_id, v_price);
  END LOOP;
  IF v_no = 0 THEN
    RAISE EXCEPTION 'Add at least one machine or asset.';
  END IF;
END;
$$;

-- Re-check at submit: an asset may have been sold or put on another pass since.
CREATE OR REPLACE FUNCTION public.gate_pass_asset_sale_check(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE i public.gate_pass_items%ROWTYPE;
BEGIN
  FOR i IN SELECT * FROM public.gate_pass_items WHERE gate_pass_id = p_id LOOP
    PERFORM public.gate_pass_asset_sale_item_check(p_id, i.machine_id, i.fixed_asset_id);
  END LOOP;
END;
$$;

-- 5. When the vehicle leaves ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.gate_pass_asset_sale_out(g public.gate_passes, p_day date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  i public.gate_pass_items%ROWTYPE;
  v_price numeric;
  v_code text;
  v_serial text;
  v_n integer;
  v_reason text := 'Sold on gate pass ' || g.pass_number || ' to ' || g.party_name;
BEGIN
  FOR i IN SELECT * FROM public.gate_pass_items WHERE gate_pass_id = g.id ORDER BY line_no LOOP
    SELECT price INTO v_price FROM public.gate_pass_asset_prices WHERE gate_pass_item_id = i.id;
    v_code := NULL; v_serial := NULL;
    IF i.fixed_asset_id IS NOT NULL THEN
      SELECT asset_code, NULLIF(btrim(serial_number), '') INTO v_code, v_serial
        FROM public.fixed_assets WHERE id = i.fixed_asset_id;
    ELSE
      SELECT code, NULLIF(btrim(serial_number), '') INTO v_code, v_serial
        FROM public.machines WHERE id = i.machine_id;
    END IF;

    -- Fixed asset(s): the line's own, or the one that shares the machine's code / serial.
    UPDATE public.fixed_assets fa
       SET status = 'sold', disposal_date = p_day, disposal_value = COALESCE(v_price, 0),
           disposal_reason = v_reason, current_value = 0, updated_at = now()
     WHERE fa.status::text IN ('active','under_maintenance')
       AND (fa.id = i.fixed_asset_id
            OR (i.machine_id IS NOT NULL AND (fa.asset_code = v_code
                 OR (v_serial IS NOT NULL AND fa.serial_number = v_serial))));
    GET DIAGNOSTICS v_n = ROW_COUNT;

    -- Machine(s): the line's own, or the one that shares the asset's code / serial.
    UPDATE public.machines m
       SET is_active = false, status = 'sold', updated_at = now()
     WHERE COALESCE(m.is_active, true)
       AND (m.id = i.machine_id
            OR (i.fixed_asset_id IS NOT NULL AND (m.code = v_code
                 OR (v_serial IS NOT NULL AND m.serial_number = v_serial))));

    PERFORM public.gate_pass_log(g.id, 'asset_sold', i.description || ' marked as sold',
      jsonb_build_object('item', i.description, 'price', v_price));
  END LOOP;
END;
$$;

-- 7. Save / submit / mark out (latest versions + the asset-sale branch) --------

CREATE OR REPLACE FUNCTION public.gate_pass_save(p_id uuid, p_data jsonb, p_submit boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_type text := p_data->>'pass_type';
  v_old public.gate_passes%ROWTYPE;
  v_id uuid := p_id;
  v_party_name text;
  v_party_id uuid;
  v_party_kind text;
  v_ids uuid[];
  v_vehicle text := NULLIF(btrim(p_data->>'vehicle_number'), '');
  -- Older callers send no handled_by: a sales pass or one with a vehicle is an outsider's.
  v_handled text := COALESCE(NULLIF(p_data->>'handled_by', ''),
                             CASE WHEN v_type = 'sales' OR v_vehicle IS NOT NULL THEN 'outsider' ELSE 'company' END);
  v_driver text := NULLIF(btrim(p_data->>'driver_name'), '');
  v_remarks text := NULLIF(btrim(p_data->>'remarks'), '');
  v_bf jsonb := CASE WHEN jsonb_typeof(p_data->'backfill') = 'object' THEN p_data->'backfill' END;
  v_book public.gate_pass_books%ROWTYPE;
  v_serial integer;
  v_paper timestamptz;
  v_max integer;
  v_due date := NULLIF(p_data->>'expected_return_date', '')::date;
  v_date date := COALESCE(NULLIF(p_data->>'pass_date', '')::date, (now() AT TIME ZONE 'Asia/Karachi')::date);
BEGIN
  IF NOT public.gate_pass_can('create') THEN
    RAISE EXCEPTION 'You do not have permission to make gate passes.';
  END IF;
  IF v_type IS NULL OR v_type NOT IN ('sales','sample','supplier_return','returnable','job_work','scrap','asset_sale') THEN
    RAISE EXCEPTION 'Choose what is leaving.';
  END IF;
  IF v_handled NOT IN ('outsider','company') THEN
    RAISE EXCEPTION 'Choose who is taking the goods out.';
  END IF;
  -- An outsider (transporter, vendor, customer) always needs the vehicle number;
  -- a company official may carry the goods without one, but is named.
  IF v_handled = 'outsider' AND v_vehicle IS NULL THEN
    RAISE EXCEPTION 'Enter the vehicle number — an outsider is taking the goods.';
  END IF;
  IF v_handled = 'company' AND v_driver IS NULL AND NULLIF(p_data->>'handled_by', '') IS NOT NULL THEN
    RAISE EXCEPTION 'Enter the name of the company official taking the goods.';
  END IF;

  IF v_bf IS NOT NULL THEN
    IF NOT public.gate_pass_can('approve') THEN
      RAISE EXCEPTION 'Only a gate pass manager can enter a manual backfill.';
    END IF;
    IF p_id IS NOT NULL THEN
      RAISE EXCEPTION 'A backfill is entered in one go, not from a draft.';
    END IF;
    SELECT * INTO v_book FROM public.gate_pass_books WHERE id = NULLIF(v_bf->>'book_id', '')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Select the paper book.';
    END IF;
    IF NOT v_book.is_active THEN
      RAISE EXCEPTION 'Paper book % is closed.', v_book.book_number;
    END IF;
    v_serial := NULLIF(v_bf->>'book_serial', '')::integer;
    IF v_serial IS NULL OR v_serial NOT BETWEEN v_book.serial_from AND v_book.serial_to THEN
      RAISE EXCEPTION 'Serial must be between % and % for book %.', v_book.serial_from, v_book.serial_to, v_book.book_number;
    END IF;
    IF EXISTS (SELECT 1 FROM public.gate_pass_book_spoiled WHERE book_id = v_book.id AND serial = v_serial) THEN
      RAISE EXCEPTION 'Serial % of book % is marked spoiled.', v_serial, v_book.book_number;
    END IF;
    IF EXISTS (SELECT 1 FROM public.gate_passes WHERE book_id = v_book.id AND book_serial = v_serial AND status <> 'cancelled') THEN
      RAISE EXCEPTION 'Serial % of book % is already entered.', v_serial, v_book.book_number;
    END IF;
    v_paper := NULLIF(v_bf->>'paper_datetime', '')::timestamptz;
    SELECT backfill_max_days INTO v_max FROM public.gate_pass_settings WHERE id;
    IF v_paper IS NULL THEN
      RAISE EXCEPTION 'Enter the date and time written on the paper pass.';
    END IF;
    IF v_paper > now() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The paper date cannot be in the future.';
    END IF;
    IF v_paper < now() - make_interval(days => COALESCE(v_max, 7)) THEN
      RAISE EXCEPTION 'A paper pass older than % days cannot be backfilled.', COALESCE(v_max, 7);
    END IF;
    IF NULLIF(btrim(v_bf->>'photo_path'), '') IS NULL THEN
      RAISE EXCEPTION 'Add a photo of the paper pass.';
    END IF;
    IF NULLIF(btrim(v_bf->>'reason'), '') IS NULL THEN
      RAISE EXCEPTION 'Say why a paper pass was used.';
    END IF;
    v_date := (v_paper AT TIME ZONE 'Asia/Karachi')::date;
  END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.gate_passes WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Gate pass not found.';
    END IF;
    IF v_old.status <> 'draft' THEN
      RAISE EXCEPTION 'Gate pass % is % and can no longer be edited.', v_old.pass_number, replace(v_old.status, '_', ' ');
    END IF;
    IF v_old.pass_type <> v_type THEN
      RAISE EXCEPTION 'The type of a saved pass cannot be changed. Cancel it and make a new one.';
    END IF;
    IF v_old.created_by IS DISTINCT FROM v_uid AND NOT public.gate_pass_can('approve') THEN
      RAISE EXCEPTION 'Only the person who made this draft or a manager can edit it.';
    END IF;
  ELSE
    -- A placeholder number until every check has passed, so a failed save
    -- never uses up a GP number and the series stays without gaps.
    INSERT INTO public.gate_passes (pass_number, pass_type, party_name, created_by)
    VALUES ('NEW-' || gen_random_uuid()::text, v_type, '—', v_uid)
    RETURNING id INTO v_id;
  END IF;

  IF v_type = 'sales' THEN
    SELECT array_agg(DISTINCT x::uuid) INTO v_ids
      FROM jsonb_array_elements_text(COALESCE(p_data->'dispatch_ids', '[]'::jsonb)) x;
    SELECT b.party_name, b.party_id INTO v_party_name, v_party_id
      FROM public.gate_pass_build_sales(v_id, v_ids) b;
    v_party_kind := 'customer';
  ELSIF v_type = 'supplier_return' THEN
    SELECT b.party_name, b.party_id INTO v_party_name, v_party_id
      FROM public.gate_pass_build_supplier_return(v_id, NULLIF(p_data->>'purchase_return_id', '')::uuid) b;
    v_party_kind := 'supplier';
  ELSE
    v_party_kind := COALESCE(NULLIF(p_data->>'party_kind', ''), 'other');
    v_party_id := NULLIF(p_data->>'party_id', '')::uuid;
    IF v_type = 'sample' AND v_party_kind NOT IN ('customer','distributor','other')
       OR v_type IN ('returnable','job_work') AND v_party_kind NOT IN ('supplier','other')
       OR v_type = 'scrap' AND v_party_kind NOT IN ('customer','supplier','other')
       OR v_type = 'asset_sale' AND v_party_kind NOT IN ('customer','supplier','other') THEN
      RAISE EXCEPTION 'Choose who the goods are going to.';
    END IF;
    IF v_party_kind = 'other' THEN
      v_party_id := NULL;
      v_party_name := NULLIF(btrim(p_data->>'party_name'), '');
    ELSIF v_party_id IS NOT NULL THEN
      SELECT name INTO v_party_name
        FROM (SELECT id, name FROM public.customers WHERE v_party_kind = 'customer'
              UNION ALL SELECT id, name FROM public.distributors WHERE v_party_kind = 'distributor'
              UNION ALL SELECT id, name FROM public.suppliers WHERE v_party_kind = 'supplier') p
       WHERE p.id = v_party_id;
    END IF;
    IF v_party_name IS NULL THEN
      RAISE EXCEPTION 'Choose who the goods are going to.';
    END IF;

    IF v_type = 'sample' THEN
      IF v_remarks IS NULL THEN
        RAISE EXCEPTION 'Give the reason for these samples.';
      END IF;
      PERFORM public.gate_pass_build_sample(v_id, p_data->'lines');
    ELSIF v_type IN ('returnable','job_work') THEN
      IF v_due IS NULL THEN
        RAISE EXCEPTION 'Enter the date the goods are due back.';
      END IF;
      IF v_due < v_date THEN
        RAISE EXCEPTION 'The return date cannot be before the pass date.';
      END IF;
      IF v_type = 'job_work' AND NULLIF(btrim(p_data->>'process_name'), '') IS NULL THEN
        RAISE EXCEPTION 'Say what process the vendor is doing (e.g. printing).';
      END IF;
      PERFORM public.gate_pass_build_goods(v_id, v_type, p_data->'lines');
    ELSIF v_type = 'asset_sale' THEN
      PERFORM public.gate_pass_build_asset_sale(v_id, p_data->'lines');
    ELSE
      PERFORM public.gate_pass_build_scrap(v_id, p_data->'lines');
    END IF;
  END IF;

  UPDATE public.gate_passes
     SET pass_date = v_date,
         party_kind = v_party_kind,
         party_id = v_party_id,
         party_name = v_party_name,
         handled_by = v_handled,
         vehicle_number = v_vehicle,
         driver_name = v_driver,
         driver_contact = NULLIF(btrim(p_data->>'driver_contact'), ''),
         transporter_name = NULLIF(btrim(p_data->>'transporter_name'), ''),
         purchase_return_id = CASE WHEN v_type = 'supplier_return'
                                   THEN NULLIF(p_data->>'purchase_return_id', '')::uuid END,
         expected_return_date = CASE WHEN v_type IN ('returnable','job_work') THEN v_due END,
         process_name = CASE WHEN v_type = 'job_work' THEN NULLIF(btrim(p_data->>'process_name'), '') END,
         remarks = v_remarks,
         pass_number = CASE WHEN p_id IS NULL
                            THEN 'GP-' || lpad(nextval('public.gate_pass_number_seq')::text, 6, '0')
                            ELSE pass_number END,
         updated_at = now()
   WHERE id = v_id;

  PERFORM public.gate_pass_log(v_id, CASE WHEN p_id IS NULL THEN 'created' ELSE 'edited' END);

  -- Freight (sales passes): who pays, mode, transporter, amount.
  IF v_type = 'sales' AND jsonb_typeof(p_data->'freight') = 'object' THEN
    PERFORM public.gate_pass_freight_save(v_id, p_data->'freight');
  END IF;
  IF v_type = 'sales' AND (v_bf IS NOT NULL OR p_submit) THEN
    PERFORM public.gate_pass_freight_check(v_id);
  END IF;

  IF v_bf IS NOT NULL THEN
    -- The goods already left on the paper pass: straight to Out, dated on paper.
    UPDATE public.gate_passes
       SET is_backfill = true, book_id = v_book.id, book_serial = v_serial,
           paper_datetime = v_paper, paper_photo_path = btrim(v_bf->>'photo_path'),
           backfill_reason = btrim(v_bf->>'reason'),
           status = 'approved', submitted_at = now(), approved_by = v_uid, approved_at = now(),
           approval_remarks = 'Manual backfill of paper pass ' || v_book.book_number || ' / ' || v_serial,
           updated_at = now()
     WHERE id = v_id;
    PERFORM public.gate_pass_log(v_id, 'backfilled',
      'Paper pass ' || v_book.book_number || ' / ' || v_serial || ': ' || btrim(v_bf->>'reason'));
    PERFORM public.gate_pass_mark_out(v_id, v_paper);
  ELSIF p_submit THEN
    PERFORM public.gate_pass_submit(v_id);
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.gate_pass_submit(p_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  g public.gate_passes%ROWTYPE;
  v_ids uuid[];
  v_bad text;
BEGIN
  IF NOT public.gate_pass_can('create') THEN
    RAISE EXCEPTION 'You do not have permission to submit gate passes.';
  END IF;
  SELECT * INTO g FROM public.gate_passes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate pass not found.';
  END IF;
  IF g.status <> 'draft' THEN
    RAISE EXCEPTION 'Gate pass % is already %.', g.pass_number, replace(g.status, '_', ' ');
  END IF;

  -- Re-check the source documents and stock: they may have changed since the draft.
  IF g.pass_type = 'sales' THEN
    SELECT array_agg(dispatch_id) INTO v_ids FROM public.gate_pass_dispatches WHERE gate_pass_id = p_id;
    PERFORM public.gate_pass_build_sales(p_id, v_ids);
    PERFORM public.gate_pass_freight_check(p_id);
  ELSIF g.pass_type = 'supplier_return' THEN
    PERFORM public.gate_pass_build_supplier_return(p_id, g.purchase_return_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.gate_pass_items WHERE gate_pass_id = p_id) THEN
    RAISE EXCEPTION 'Add at least one line.';
  ELSIF g.pass_type = 'asset_sale' THEN
    PERFORM public.gate_pass_asset_sale_check(p_id);
  ELSIF g.pass_type = 'scrap' THEN
    SELECT string_agg(i.description, ', ') INTO v_bad
      FROM public.gate_pass_items i
     WHERE i.gate_pass_id = p_id AND i.quantity > public.gate_pass_scrap_balance(i.scrap_category_id);
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'The Scrap Yard no longer holds enough of: %.', v_bad;
    END IF;
  END IF;

  IF g.pass_type IN ('sales','supplier_return') THEN
    UPDATE public.gate_passes
       SET status = 'approved', submitted_at = now(), approved_at = now(), approved_by = NULL,
           approval_remarks = CASE g.pass_type
             WHEN 'sales' THEN 'Approved automatically: the sales orders are approved.'
             ELSE 'Approved automatically: goes back on a purchase return.' END,
           updated_at = now()
     WHERE id = p_id;
    PERFORM public.gate_pass_log(p_id, 'approved', 'Approved automatically');
    RETURN 'approved';
  END IF;

  UPDATE public.gate_passes
     SET status = 'pending_approval', submitted_at = now(), updated_at = now()
   WHERE id = p_id;
  PERFORM public.gate_pass_log(p_id, 'submitted', 'Sent for approval');
  SELECT * INTO g FROM public.gate_passes WHERE id = p_id;
  PERFORM public.notify_role(
    public.gate_pass_approver_roles(g.pass_type)::app_role[], 'Gate pass needs approval',
    g.pass_number || ' · ' || initcap(replace(g.pass_type, '_', ' ')) || ' for ' || g.party_name,
    'info', 'gate_pass', '/gate-pass/passes/' || g.id::text, 'gate_pass', g.id,
    public.app_user_id(),
    CASE WHEN public.gate_pass_self_review_blocked(g.pass_type) THEN g.created_by ELSE public.app_user_id() END);
  RETURN 'pending_approval';
END;
$$;

CREATE OR REPLACE FUNCTION public.gate_pass_mark_out(p_id uuid, p_at timestamptz DEFAULT now())
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  g public.gate_passes%ROWTYPE;
  i public.gate_pass_items%ROWTYPE;
  v_day date := (p_at AT TIME ZONE 'Asia/Karachi')::date;
  v_loc uuid;
BEGIN
  UPDATE public.gate_passes
     SET status = 'out', gate_out_by = v_uid, gate_out_at = p_at, updated_at = now()
   WHERE id = p_id
  RETURNING * INTO g;

  IF g.pass_type = 'sample' THEN
    INSERT INTO public.stock_movements
      (movement_number, movement_type, movement_date, item_type, item_id, quantity,
       reference_type, reference_id, reference_number, remarks, status, created_by)
    SELECT '', 'issue', v_day, 'finished_goods', it.product_id,
           CASE it.uom WHEN 'pcs' THEN it.quantity / 12 ELSE it.quantity END,
           'gate_pass', g.id, g.pass_number,
           'Sample to ' || g.party_name || ' (' || it.quantity || ' ' || it.uom || ')',
           'completed', v_uid
      FROM public.gate_pass_items it
     WHERE it.gate_pass_id = g.id AND it.product_id IS NOT NULL AND it.quantity > 0;
  ELSIF g.pass_type = 'sales' THEN
    -- The gate scan is the delivery: the dispatches on the pass are Delivered,
    -- dated on the day the vehicle left.
    UPDATE public.sales_dispatches sd
       SET delivery_status = 'delivered',
           actual_delivery_date = COALESCE(sd.actual_delivery_date, v_day)
      FROM public.gate_pass_dispatches gd
     WHERE gd.gate_pass_id = g.id AND sd.id = gd.dispatch_id
       AND sd.delivery_status IN ('pending', 'in_transit');
    -- The freight voucher for the driver / contractor to collect cash against.
    PERFORM public.gate_pass_freight_voucher_create(g, p_at);
  ELSIF g.pass_type IN ('returnable','job_work') THEN
    v_loc := public.gate_pass_location(CASE g.pass_type WHEN 'returnable' THEN 'GP-REPAIR' ELSE 'GP-JOBWORK' END);
    FOR i IN SELECT * FROM public.gate_pass_items WHERE gate_pass_id = g.id AND quantity > 0 LOOP
      PERFORM public.gate_pass_move('transfer', i.product_id, i.item_id, i.quantity, NULL, v_loc, v_day, g,
        initcap(replace(g.pass_type, '_', ' ')) || ' to ' || g.party_name);
      IF i.spare_part_id IS NOT NULL THEN
        UPDATE public.spare_parts SET current_stock = COALESCE(current_stock, 0) - i.quantity::integer
         WHERE id = i.spare_part_id;
      END IF;
    END LOOP;
  ELSIF g.pass_type = 'asset_sale' THEN
    PERFORM public.gate_pass_asset_sale_out(g, v_day);
  ELSIF g.pass_type = 'scrap' THEN
    INSERT INTO public.gate_pass_scrap_entries
      (category_id, entry_type, entry_date, quantity, gate_pass_id, remarks, created_by)
    SELECT it.scrap_category_id, 'out', v_day, it.quantity, g.id,
           g.pass_number || ' to ' || g.party_name, v_uid
      FROM public.gate_pass_items it
     WHERE it.gate_pass_id = g.id AND it.scrap_category_id IS NOT NULL AND it.quantity > 0;
  END IF;

  PERFORM public.gate_pass_log(p_id, 'out', CASE WHEN g.is_backfill THEN 'Left on the paper pass' ELSE 'Vehicle left the gate' END);
END;
$$;

-- 6. Permissions -----------------------------------------------------------------
GRANT EXECUTE ON FUNCTION
  public.gate_pass_approver_roles(text),
  public.gate_pass_self_review_blocked(text),
  public.gate_pass_save(uuid, jsonb, boolean),
  public.gate_pass_submit(uuid)
TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION
  public.gate_pass_asset_sale_item_check(uuid, uuid, uuid),
  public.gate_pass_build_asset_sale(uuid, jsonb),
  public.gate_pass_asset_sale_check(uuid),
  public.gate_pass_asset_sale_out(public.gate_passes, date),
  public.gate_pass_mark_out(uuid, timestamptz)
FROM PUBLIC, anon, authenticated;
