-- Server-side safety net: alarm accounting about domestic dispatches that still
-- have no invoice after a grace period (e.g. browser closed before the client-side
-- auto-invoice ran, or a non-domestic-page dispatch flow). Depends on
-- notify_module (20261220120000). Runs every 15 min via pg_cron when available.
-- Each dispatch is alarmed at most once (dedupe on reference_type/reference_id).

CREATE OR REPLACE FUNCTION public.notify_dispatches_missing_invoice(p_grace_minutes INTEGER DEFAULT 10)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    r RECORD;
    v_total INTEGER := 0;
BEGIN
    FOR r IN
        SELECT sd.id, sd.dispatch_number
        FROM public.sales_dispatches sd
        WHERE sd.sales_segment = 'domestic'
          AND sd.created_at < now() - make_interval(mins => p_grace_minutes)
          AND sd.created_at > now() - interval '30 days'
          AND EXISTS (SELECT 1 FROM public.sales_dispatch_items i WHERE i.dispatch_id = sd.id)
          AND NOT EXISTS (SELECT 1 FROM public.domestic_invoices di
                          WHERE di.dispatch_id = sd.id AND di.status <> 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM public.notifications n
                          WHERE n.reference_type = 'sales_dispatch_no_invoice'
                            AND n.reference_id = sd.id)
    LOOP
        PERFORM public.notify_module(
            'accounting',
            ARRAY['super_admin','accounting_manager','accounting_officer','accounting_poster','billing_officer']::app_role[],
            'Invoice missing for dispatch',
            'Dispatch ' || r.dispatch_number || ' has no invoice. Please create it manually.',
            'error',
            '/domestic/invoices?createFromDispatch=' || r.id,
            'sales_dispatch_no_invoice',
            r.id,
            NULL
        );
        v_total := v_total + 1;
    END LOOP;
    RETURN v_total;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'dispatch-missing-invoice';
    PERFORM cron.schedule('dispatch-missing-invoice', '*/15 * * * *', 'SELECT public.notify_dispatches_missing_invoice()');
  END IF;
END $$;
