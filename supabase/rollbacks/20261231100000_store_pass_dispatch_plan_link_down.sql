-- Undo 20261231100000_store_pass_dispatch_plan_link.sql. Plan numbers stay on the passes.

CREATE OR REPLACE FUNCTION public.store_pass_save(p_id uuid, p_data jsonb, p_issue boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_old public.store_passes%ROWTYPE;
  v_id uuid := p_id;
  v_plan text := NULLIF(upper(btrim(p_data->>'dispatch_plan_no')), '');
  v_n integer;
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

  v_n := public.store_pass_build(v_id, p_data->'lines');

  UPDATE public.store_passes
     SET pass_date = COALESCE(NULLIF(p_data->>'pass_date', '')::date, pass_date),
         dispatch_plan_no = v_plan,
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

DROP INDEX IF EXISTS public.store_passes_dispatch_plan_uniq;
ALTER TABLE public.store_passes DROP COLUMN IF EXISTS dispatch_plan_id;
