-- ============================================================================
-- Store Pass — goods returned to the store after loading
-- ----------------------------------------------------------------------------
-- A store pass is issued for N, the vehicle is loaded with less, and the
-- leftover cartons go back to the FG store. Without a record the store pass
-- stays at N and the daily reconciliation raises SP_VS_GP (store ≠ gate).
--
-- Flow:
--   1. store_pass_return_create(): the gate guard, the store officer or a
--      manager records what is going back (per store pass line, dozens and
--      cartons, with a reason). Status 'pending'. The store pass is unchanged.
--   2. store_pass_return_receive(): the STORE KEEPER (store pass officer or
--      manager) counts what physically came back and confirms. Status
--      'received'. Only now are the store pass lines reduced by the quantity
--      received, so the pass shows what was actually loaded and the
--      reconciliation matches the gate count. If the store received less than
--      the gate declared, the difference is logged and the managers told.
--   3. store_pass_return_cancel(): a manager voids a pending return.
--
-- Scope: this corrects the STORE PASS only. A store pass has no stock effect
-- and creates no invoice; the dispatch (DC), its invoice and its postings are
-- not touched here.
--
-- Rollback: supabase/rollbacks/20261221100000_store_pass_returns_down.sql
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.store_pass_return_number_seq;

CREATE TABLE IF NOT EXISTS public.store_pass_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_number text NOT NULL UNIQUE
    DEFAULT 'SPR-' || lpad(nextval('public.store_pass_return_number_seq')::text, 6, '0'),
  store_pass_id uuid NOT NULL REFERENCES public.store_passes(id) ON DELETE CASCADE,
  gate_pass_id uuid REFERENCES public.gate_passes(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','cancelled')),
  reason text NOT NULL CHECK (reason IN ('no_space','vehicle_capacity','customer_cut','damaged','wrong_item','other')),
  note text,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  received_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  received_at timestamptz,
  receive_note text,
  cancelled_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS store_pass_returns_pass_idx ON public.store_pass_returns (store_pass_id, status);
CREATE INDEX IF NOT EXISTS store_pass_returns_status_idx ON public.store_pass_returns (status, created_at);

CREATE TABLE IF NOT EXISTS public.store_pass_return_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id uuid NOT NULL REFERENCES public.store_pass_returns(id) ON DELETE CASCADE,
  store_pass_item_id uuid NOT NULL REFERENCES public.store_pass_items(id) ON DELETE CASCADE,
  quantity numeric NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  packages integer NOT NULL DEFAULT 0 CHECK (packages >= 0),
  received_quantity numeric CHECK (received_quantity IS NULL OR received_quantity >= 0),
  received_packages integer CHECK (received_packages IS NULL OR received_packages >= 0),
  CONSTRAINT store_pass_return_lines_uk UNIQUE (return_id, store_pass_item_id),
  CONSTRAINT store_pass_return_lines_nonzero CHECK (quantity > 0 OR packages > 0)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['store_pass_returns','store_pass_return_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS "Read %s" ON public.%I;', t, t);
    EXECUTE format('CREATE POLICY "Read %s" ON public.%I FOR SELECT TO public USING (true);', t, t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated, service_role;', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role;', t);
  END LOOP;
END $$;

-- Who may record a return: the store side and the gate side.
CREATE OR REPLACE FUNCTION public.store_pass_return_can_record()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.store_pass_can('create')
      OR public.gate_pass_can('gate');
$$;

-- 1. Record -------------------------------------------------------------------
-- p_lines: [{ store_pass_item_id, quantity, packages }] — what is going back.
CREATE OR REPLACE FUNCTION public.store_pass_return_create(
  p_store_pass_id uuid, p_lines jsonb, p_reason text,
  p_note text DEFAULT NULL, p_gate_pass_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  s public.store_passes%ROWTYPE;
  v_id uuid;
  l record;
  it public.store_pass_items%ROWTYPE;
  v_pending_q numeric;
  v_pending_p integer;
  v_n integer := 0;
BEGIN
  IF NOT public.store_pass_return_can_record() THEN
    RAISE EXCEPTION 'You do not have permission to record goods returned to the store.';
  END IF;
  IF p_reason NOT IN ('no_space','vehicle_capacity','customer_cut','damaged','wrong_item','other') THEN
    RAISE EXCEPTION 'Choose why the goods are going back to the store.';
  END IF;
  SELECT * INTO s FROM public.store_passes WHERE id = p_store_pass_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Store pass not found.';
  END IF;
  IF s.status <> 'issued' THEN
    RAISE EXCEPTION 'Store pass % is % — only an issued pass can have goods returned.', s.pass_number, s.status;
  END IF;
  IF p_gate_pass_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.gate_passes WHERE id = p_gate_pass_id AND status = 'out') THEN
    RAISE EXCEPTION 'That gate pass has already gone out.';
  END IF;

  INSERT INTO public.store_pass_returns (store_pass_id, gate_pass_id, reason, note, created_by)
  VALUES (p_store_pass_id, p_gate_pass_id, p_reason, NULLIF(btrim(p_note), ''), v_uid)
  RETURNING id INTO v_id;

  FOR l IN
    SELECT (x->>'store_pass_item_id')::uuid AS item_id,
           COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) AS quantity,
           COALESCE(NULLIF(x->>'packages', '')::integer, 0) AS packages
      FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) x
  LOOP
    CONTINUE WHEN l.quantity <= 0 AND l.packages <= 0;
    SELECT * INTO it FROM public.store_pass_items WHERE id = l.item_id AND store_pass_id = p_store_pass_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A returned line does not belong to store pass %.', s.pass_number;
    END IF;
    -- Other returns still waiting for the store count against the same line.
    SELECT COALESCE(sum(rl.quantity), 0), COALESCE(sum(rl.packages), 0)
      INTO v_pending_q, v_pending_p
      FROM public.store_pass_return_lines rl
      JOIN public.store_pass_returns r ON r.id = rl.return_id
     WHERE rl.store_pass_item_id = l.item_id AND r.status = 'pending' AND r.id <> v_id;
    IF l.quantity + v_pending_q > it.quantity THEN
      RAISE EXCEPTION '% : returning % dz but only % dz is on the pass (% already waiting for the store).',
        it.description, l.quantity, it.quantity, v_pending_q;
    END IF;
    IF l.packages + v_pending_p > COALESCE(it.packages, 0) THEN
      RAISE EXCEPTION '% : returning % ctn but only % ctn is on the pass (% already waiting for the store).',
        it.description, l.packages, COALESCE(it.packages, 0), v_pending_p;
    END IF;
    INSERT INTO public.store_pass_return_lines (return_id, store_pass_item_id, quantity, packages)
    VALUES (v_id, l.item_id, l.quantity, l.packages);
    v_n := v_n + 1;
  END LOOP;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Enter the quantity going back on at least one line.';
  END IF;

  PERFORM public.store_pass_log(p_store_pass_id, 'return_recorded',
    (SELECT sum(quantity) || ' dz · ' || sum(packages) || ' ctn going back to the store ('
            || replace(p_reason, '_', ' ') || ')'
       FROM public.store_pass_return_lines WHERE return_id = v_id),
    jsonb_build_object('return_id', v_id, 'gate_pass_id', p_gate_pass_id));
  PERFORM public.store_pass_notify(s, 'Goods returning to the store',
    s.pass_number || ' (' || s.party_name || '): '
      || (SELECT sum(quantity) || ' dz · ' || sum(packages) || ' ctn' FROM public.store_pass_return_lines WHERE return_id = v_id)
      || ' left over after loading — the store keeper must count and confirm them back.',
    'info', true, true);
  RETURN v_id;
END;
$$;

-- 2. Store keeper confirms ---------------------------------------------------
-- p_lines: [{ line_id, quantity, packages }] — what physically came back. A
-- line not given is taken as received in full.
CREATE OR REPLACE FUNCTION public.store_pass_return_receive(
  p_return_id uuid, p_lines jsonb DEFAULT '[]'::jsonb, p_note text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.store_pass_returns%ROWTYPE;
  s public.store_passes%ROWTYPE;
  l record;
  v_short text;
BEGIN
  IF NOT public.store_pass_can('create') THEN
    RAISE EXCEPTION 'Only the store keeper or a store pass manager can confirm returned goods.';
  END IF;
  SELECT * INTO r FROM public.store_pass_returns WHERE id = p_return_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Return % is already %.', r.return_number, r.status;
  END IF;
  SELECT * INTO s FROM public.store_passes WHERE id = r.store_pass_id FOR UPDATE;
  IF s.status <> 'issued' THEN
    RAISE EXCEPTION 'Store pass % is % — it can no longer be corrected.', s.pass_number, s.status;
  END IF;

  UPDATE public.store_pass_return_lines rl
     SET received_quantity = COALESCE(c.quantity, rl.quantity),
         received_packages = COALESCE(c.packages, rl.packages)
    FROM (SELECT rl2.id,
                 NULLIF(x->>'quantity', '')::numeric AS quantity,
                 NULLIF(x->>'packages', '')::integer AS packages
            FROM public.store_pass_return_lines rl2
            LEFT JOIN jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) x
                   ON (x->>'line_id')::uuid = rl2.id
           WHERE rl2.return_id = p_return_id) c
   WHERE rl.id = c.id;

  IF EXISTS (SELECT 1 FROM public.store_pass_return_lines
              WHERE return_id = p_return_id
                AND (received_quantity > quantity OR received_packages > packages)) THEN
    RAISE EXCEPTION 'The store cannot receive more than the gate declared as returned.';
  END IF;

  -- Correct the store pass to what was actually loaded.
  UPDATE public.store_pass_items i
     SET quantity = i.quantity - rl.received_quantity,
         packages = CASE WHEN i.packages IS NULL THEN NULL ELSE i.packages - rl.received_packages END
    FROM public.store_pass_return_lines rl
   WHERE rl.return_id = p_return_id AND rl.store_pass_item_id = i.id;

  UPDATE public.store_pass_returns
     SET status = 'received', received_by = v_uid, received_at = now(),
         receive_note = NULLIF(btrim(p_note), '')
   WHERE id = p_return_id;
  UPDATE public.store_passes SET updated_at = now() WHERE id = s.id;

  SELECT string_agg(i.description || ': declared ' || rl.quantity || ' dz / ' || rl.packages
                    || ' ctn, store counted ' || rl.received_quantity || ' dz / ' || rl.received_packages || ' ctn', '; ')
    INTO v_short
    FROM public.store_pass_return_lines rl
    JOIN public.store_pass_items i ON i.id = rl.store_pass_item_id
   WHERE rl.return_id = p_return_id
     AND (rl.received_quantity <> rl.quantity OR rl.received_packages <> rl.packages);

  PERFORM public.store_pass_log(s.id, 'return_received',
    r.return_number || ': store pass corrected to what was loaded'
      || COALESCE(' · ' || NULLIF(btrim(p_note), ''), ''),
    jsonb_build_object('return_id', r.id, 'mismatch', v_short));
  IF v_short IS NOT NULL THEN
    PERFORM public.store_pass_notify(s, 'Returned goods: store count differs',
      s.pass_number || ' / ' || r.return_number || ' — ' || v_short, 'warning', true, true);
  END IF;
END;
$$;

-- 3. Void a pending return ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.store_pass_return_cancel(p_return_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r public.store_pass_returns%ROWTYPE;
BEGIN
  IF NOT public.store_pass_can('manage') THEN
    RAISE EXCEPTION 'Only a store pass manager can cancel a return.';
  END IF;
  SELECT * INTO r FROM public.store_pass_returns WHERE id = p_return_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Return % is already %.', r.return_number, r.status;
  END IF;
  UPDATE public.store_pass_returns
     SET status = 'cancelled', cancelled_by = public.app_user_id(), cancelled_at = now()
   WHERE id = p_return_id;
  PERFORM public.store_pass_log(r.store_pass_id, 'return_cancelled', r.return_number || ' cancelled', NULL);
END;
$$;

-- 4. Daily notification: returns the store has not confirmed ----------------
-- Same function as 20261008120200_store_pass_reconciliation.sql, plus a count
-- of returns still waiting for the store keeper. It now also fires when the
-- only thing open is an unconfirmed return.
CREATE OR REPLACE FUNCTION public.store_pass_notify_discrepancies()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_rows integer;
  v_out_no_sp integer;
  v_not_out integer;
  v_sp_vs_gp integer;
  v_returns integer;
BEGIN
  SELECT count(*),
         count(*) FILTER (WHERE 'OUT_NO_SP' = ANY (r.codes)),
         count(*) FILTER (WHERE 'SP_NOT_OUT' = ANY (r.codes)),
         count(*) FILTER (WHERE 'SP_VS_GP' = ANY (r.codes))
    INTO v_rows, v_out_no_sp, v_not_out, v_sp_vs_gp
    FROM public.store_pass_reconcile(v_today, v_today) r
   WHERE r.open_high > 0;
  SELECT count(*) INTO v_returns FROM public.store_pass_returns WHERE status = 'pending';
  IF v_rows = 0 AND v_returns = 0 THEN
    RETURN 0;
  END IF;
  PERFORM public.notify_role(ARRAY['super_admin','store_pass_manager','gate_pass_manager']::app_role[],
    'Store ↔ gate discrepancies today',
    CASE WHEN v_rows > 0 THEN
      v_rows || ' dispatch(es) on ' || to_char(v_today, 'DD Mon') || ' need a look: '
      || v_out_no_sp || ' out with no store pass, ' || v_not_out || ' issued but not out, '
      || v_sp_vs_gp || ' store ≠ gate count.'
    ELSE '' END
    || CASE WHEN v_returns > 0 THEN
      CASE WHEN v_rows > 0 THEN ' ' ELSE '' END
      || v_returns || ' return(s) of leftover cartons not yet confirmed by the store keeper.'
    ELSE '' END,
    'warning', 'store_pass', '/store-pass/reconciliation?date=' || to_char(v_today, 'YYYY-MM-DD'),
    'store_pass_reconciliation', NULL, NULL, NULL);
  RETURN v_rows + v_returns;
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.store_pass_return_can_record(),
  public.store_pass_return_create(uuid, jsonb, text, text, uuid),
  public.store_pass_return_receive(uuid, jsonb, text),
  public.store_pass_return_cancel(uuid)
TO anon, authenticated, service_role;
