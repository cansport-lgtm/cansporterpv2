-- Server-side auto-invoice for domestic dispatches.
-- create_invoices_for_dispatch(): one draft invoice per customer on the dispatch,
-- mirroring src/lib/sales/createInvoiceForDispatch.ts (idempotent per customer,
-- skips customers with no id or a Rs. 0 total). Called by a statement-level
-- trigger when dispatch items are inserted, and usable for backfills.
-- Anything it cannot invoice raises an accounting alarm via notify_module.

CREATE OR REPLACE FUNCTION public.create_invoices_for_dispatch(p_dispatch_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_disp RECORD;
    g RECORD;
    v_inv_id UUID;
    v_created INTEGER := 0;
    v_skipped TEXT[] := ARRAY[]::TEXT[];
    v_no_customer INTEGER;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('dispatch_invoice:' || p_dispatch_id::text));

    SELECT id, dispatch_number, dispatched_by INTO v_disp
    FROM public.sales_dispatches
    WHERE id = p_dispatch_id AND sales_segment = 'domestic';
    IF NOT FOUND THEN RETURN 0; END IF;

    SELECT count(*) INTO v_no_customer
    FROM public.sales_dispatch_items i
    JOIN public.sales_order_items oi ON oi.id = i.order_item_id
    JOIN public.sales_orders so ON so.id = oi.order_id
    WHERE i.dispatch_id = p_dispatch_id AND so.customer_id IS NULL;

    FOR g IN
        SELECT so.customer_id,
               COALESCE(c.name, 'unknown customer') AS customer_name,
               SUM(i.quantity_dozens * COALESCE(oi.price_per_dozen, 0)) AS total
        FROM public.sales_dispatch_items i
        JOIN public.sales_order_items oi ON oi.id = i.order_item_id
        JOIN public.sales_orders so ON so.id = oi.order_id
        LEFT JOIN public.customers c ON c.id = so.customer_id
        WHERE i.dispatch_id = p_dispatch_id AND so.customer_id IS NOT NULL
        GROUP BY so.customer_id, c.name
    LOOP
        IF EXISTS (SELECT 1 FROM public.domestic_invoices di
                   WHERE di.dispatch_id = p_dispatch_id AND di.customer_id = g.customer_id) THEN
            CONTINUE;
        END IF;
        IF NOT (g.total > 0) THEN
            v_skipped := v_skipped || (g.customer_name || ' (Rs. 0 / no price)');
            CONTINUE;
        END IF;

        INSERT INTO public.domestic_invoices
            (invoice_number, dispatch_id, customer_id, invoice_date, due_date, payment_terms,
             subtotal, total_amount, status, created_by)
        VALUES
            ('', p_dispatch_id, g.customer_id, CURRENT_DATE, CURRENT_DATE + 30, 'Net 30',
             g.total, g.total, 'draft', v_disp.dispatched_by)
        RETURNING id INTO v_inv_id;

        INSERT INTO public.domestic_invoice_items
            (invoice_id, dispatch_item_id, product_id, description, details, grade_name,
             packing_type, quantity_dozens, price_per_dozen, amount, line_order)
        SELECT v_inv_id, i.id, p.id,
               CASE WHEN p.id IS NOT NULL THEN COALESCE(p.code, '') || ' — ' || COALESCE(p.name, '') END,
               oi.details, gr.name, i.packing_type, i.quantity_dozens,
               COALESCE(oi.price_per_dozen, 0),
               i.quantity_dozens * COALESCE(oi.price_per_dozen, 0),
               (row_number() OVER (ORDER BY i.id))::int - 1
        FROM public.sales_dispatch_items i
        JOIN public.sales_order_items oi ON oi.id = i.order_item_id
        JOIN public.sales_orders so ON so.id = oi.order_id
        LEFT JOIN public.products p ON p.id = oi.product_id
        LEFT JOIN public.grades gr ON gr.id = oi.grade_id
        WHERE i.dispatch_id = p_dispatch_id AND so.customer_id = g.customer_id;

        v_created := v_created + 1;
    END LOOP;

    IF array_length(v_skipped, 1) > 0 OR v_no_customer > 0 THEN
        PERFORM public.notify_module(
            'accounting',
            ARRAY['super_admin','accounting_manager','accounting_officer','accounting_poster','billing_officer']::app_role[],
            'Invoice not generated for dispatch',
            'Dispatch ' || v_disp.dispatch_number || ': invoice not generated for '
                || COALESCE(array_to_string(v_skipped, ', '), '')
                || CASE WHEN v_no_customer > 0 THEN ' ' || v_no_customer || ' item(s) without customer' ELSE '' END
                || '. Please create it manually.',
            'error',
            '/domestic/invoices?createFromDispatch=' || p_dispatch_id,
            'sales_dispatch_no_invoice',
            p_dispatch_id,
            NULL
        );
    END IF;
    RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_auto_invoice_dispatch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    d UUID;
BEGIN
    FOR d IN SELECT DISTINCT dispatch_id FROM new_items LOOP
        BEGIN
            PERFORM public.create_invoices_for_dispatch(d);
        EXCEPTION WHEN OTHERS THEN
            -- Never block the dispatch; the scheduled check will alarm accounting.
            RAISE WARNING 'auto invoice failed for dispatch %: %', d, SQLERRM;
        END;
    END LOOP;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_invoice_dispatch ON public.sales_dispatch_items;
CREATE TRIGGER trg_auto_invoice_dispatch
    AFTER INSERT ON public.sales_dispatch_items
    REFERENCING NEW TABLE AS new_items
    FOR EACH STATEMENT EXECUTE FUNCTION public.trg_auto_invoice_dispatch();
