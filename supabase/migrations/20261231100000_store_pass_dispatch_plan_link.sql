-- Store Pass: link a pass to a Production Planning dispatch plan.
--
-- The store keeper now picks the plan from a list; dispatch_plan_no keeps the
-- plan number (DP-0058) and dispatch_plan_id is the real link. One plan is used
-- by one store pass only; cancelling the pass frees the plan. A number typed by
-- hand that is not a DP- number is still saved as a reference with no link.
--
-- Rollback: supabase/rollbacks/20261231100000_store_pass_dispatch_plan_link_down.sql

ALTER TABLE public.store_passes
  ADD COLUMN IF NOT EXISTS dispatch_plan_id uuid REFERENCES public.dispatch_plans(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS store_passes_dispatch_plan_uniq
  ON public.store_passes (dispatch_plan_id)
  WHERE dispatch_plan_id IS NOT NULL AND status <> 'cancelled';

CREATE OR REPLACE FUNCTION public.store_pass_save(p_id uuid, p_data jsonb, p_issue boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_old public.store_passes%ROWTYPE;
  v_id uuid := p_id;
  v_plan text := NULLIF(upper(btrim(p_data->>'dispatch_plan_no')), '');
  v_n integer;
  v_plan_id uuid;
  v_plan_status text;
  v_other text;
BEGIN
  IF NOT public.store_pass_can('create') THEN
    RAISE EXCEPTION 'You do not have permission to make store passes.';
  END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.store_passes WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Store pass not found.';
    END IF;
    IF v_old.status <> 'draft' THEN
      RAISE EXCEPTION 'Store pass % is % and can no longer be edited.', v_old.pass_number, v_old.status;
    END IF;
    IF v_old.created_by IS DISTINCT FROM v_uid AND NOT public.store_pass_can('manage') THEN
      RAISE EXCEPTION 'Only the person who made this draft or a store pass manager can edit it.';
    END IF;
  ELSE
    -- A placeholder number until every check below has passed, so a failed
    -- save never uses up an SP number and the series stays without gaps.
    INSERT INTO public.store_passes (pass_number, party_name, created_by)
    VALUES ('NEW-' || gen_random_uuid()::text, '—', v_uid)
    RETURNING id INTO v_id;
  END IF;

  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'Enter the dispatch plan number.';
  END IF;

  -- A number from Production Planning links the pass to that plan. The plan row
  -- is locked so two passes cannot take it at the same moment.
  SELECT id, status INTO v_plan_id, v_plan_status
    FROM public.dispatch_plans WHERE upper(plan_no) = v_plan FOR UPDATE;
  IF v_plan_id IS NULL THEN
    IF v_plan LIKE 'DP-%' THEN
      RAISE EXCEPTION 'Dispatch plan % was not found.', v_plan;
    END IF;
  ELSE
    IF v_plan_status IN ('draft', 'cancelled') THEN
      RAISE EXCEPTION 'Dispatch plan % is % and cannot be used.', v_plan, v_plan_status;
    END IF;
    SELECT pass_number INTO v_other FROM public.store_passes
     WHERE dispatch_plan_id = v_plan_id AND status <> 'cancelled' AND id <> v_id LIMIT 1;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION 'Dispatch plan % is already on store pass %.', v_plan, v_other;
    END IF;
  END IF;

  v_n := public.store_pass_build(v_id, p_data->'lines');

  UPDATE public.store_passes
     SET pass_date = COALESCE(NULLIF(p_data->>'pass_date', '')::date, pass_date),
         dispatch_plan_no = v_plan,
         dispatch_plan_id = v_plan_id,
         -- Keep the customers' names once the operator has linked the pass.
         party_name = CASE WHEN EXISTS (SELECT 1 FROM public.store_pass_dispatches WHERE store_pass_id = v_id)
                           THEN party_name ELSE 'Plan ' || v_plan END,
         received_by_name = NULLIF(btrim(p_data->>'received_by_name'), ''),
         photo_path = NULLIF(btrim(p_data->>'photo_path'), ''),
         remarks = NULLIF(btrim(p_data->>'remarks'), ''),
         vehicle_number = NULL, driver_name = NULL, driver_contact = NULL, store_location = NULL,
         pass_number = CASE WHEN p_id IS NULL
                            THEN 'SP-' || lpad(nextval('public.store_pass_number_seq')::text, 6, '0')
                            ELSE pass_number END,
         updated_at = now()
   WHERE id = v_id;

  PERFORM public.store_pass_log(v_id, CASE WHEN p_id IS NULL THEN 'created' ELSE 'edited' END,
    'Plan ' || v_plan || ' · ' || v_n || ' item(s) · '
      || (SELECT sum(quantity) || ' dz · ' || COALESCE(sum(packages), 0) || ' ctn' FROM public.store_pass_items WHERE store_pass_id = v_id));

  IF p_issue THEN
    PERFORM public.store_pass_issue(v_id);
  END IF;
  RETURN v_id;
END;
$$;
