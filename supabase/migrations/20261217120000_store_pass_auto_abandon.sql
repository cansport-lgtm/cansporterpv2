-- Store pass: an issued pass that is still not linked to any dispatch 24 hours
-- after it was issued is treated as abandoned and cancelled automatically.
--
--   * runs every hour (pg_cron), so a pass is closed about 24h after issue
--   * only status 'issued' with no row in store_pass_dispatches
--   * cancelled by the system (cancelled_by stays empty), reason
--     "Auto-abandoned: not linked to a dispatch within 24 hours", logged in the pass history
--   * one notice to the store pass managers lists what was closed
--   * a cancelled pass cannot be linked again: the store issues a new one if the goods did leave
-- The 48h flag and notice from 20261217100000_store_pass_unlinked_aging.sql stay as a safety net
-- in case this job ever stops running.

CREATE OR REPLACE FUNCTION public.store_pass_auto_abandon()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_reason constant text := 'Auto-abandoned: not linked to a dispatch within 24 hours';
  v_ids uuid[];
  v_list text;
  v_count integer;
BEGIN
  WITH done AS (
    UPDATE public.store_passes sp
       SET status = 'cancelled', cancelled_at = now(), cancel_reason = v_reason, updated_at = now()
     WHERE sp.status = 'issued'
       AND sp.issued_at <= now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.store_pass_dispatches d WHERE d.store_pass_id = sp.id)
    RETURNING sp.id, sp.pass_number
  )
  SELECT array_agg(id), string_agg(pass_number, ', ' ORDER BY pass_number), count(*)
    INTO v_ids, v_list, v_count
    FROM done;

  IF v_count = 0 THEN
    RETURN 0;
  END IF;

  PERFORM public.store_pass_log(id, 'cancelled', v_reason, jsonb_build_object('was', 'issued', 'auto', true))
     FROM unnest(v_ids) AS id;

  PERFORM public.notify_role(ARRAY['super_admin','store_pass_manager']::app_role[],
    'Store passes auto-abandoned',
    v_count || ' issued store pass(es) had no dispatch after 24 hours and were cancelled: ' || v_list
      || '. If any of them was real, the store issues a new pass and the dispatch operator links it.',
    'warning', 'store_pass', '/store-pass/passes', 'store_pass_auto_abandon', NULL, NULL, NULL);
  RETURN v_count;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'store-pass-auto-abandon';
    PERFORM cron.schedule('store-pass-auto-abandon', '10 * * * *', 'SELECT public.store_pass_auto_abandon()');
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.store_pass_auto_abandon() FROM PUBLIC, anon, authenticated;
