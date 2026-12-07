-- ============================================================================
-- Daily Closing Report WIP check: ledger rows per level (month start to report date),
-- frozen with the rest of the check at submit.
-- Rollback: supabase/rollbacks/20261212120000_closing_report_wip_ledger_down.sql
-- ============================================================================

-- The totals-only check (previously scr_wip_check).
CREATE OR REPLACE FUNCTION public.scr_wip_levels(p_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH seq AS (
    SELECT department_id, wip_order FROM public.production_wip_sequence WHERE is_included
  ),
  prod AS (
    SELECT s.wip_order,
           COALESCE(sum(e.quantity_ok) FILTER (WHERE e.entry_date <  p_date), 0) AS before_q,
           COALESCE(sum(e.quantity_ok) FILTER (WHERE e.entry_date =  p_date), 0) AS day_q
      FROM seq s JOIN public.production_entries e ON e.department_id = s.department_id AND e.entry_date <= p_date
     GROUP BY s.wip_order
  ),
  adj AS (
    SELECT s.wip_order,
           COALESCE(sum(a.quantity) FILTER (WHERE a.txn_date <  p_date), 0) AS before_q,
           COALESCE(sum(a.quantity) FILTER (WHERE a.txn_date =  p_date), 0) AS day_q
      FROM seq s JOIN public.wip_ledger_adjustments a ON a.department_id = s.department_id AND a.txn_date <= p_date
     GROUP BY s.wip_order
  ),
  sold AS (
    SELECT COALESCE(sum(i.quantity_dozens) FILTER (WHERE d.dispatch_date <  p_date), 0) / 25.0 AS before_q,
           COALESCE(sum(i.quantity_dozens) FILTER (WHERE d.dispatch_date =  p_date), 0) / 25.0 AS day_q
      FROM public.sales_dispatches d JOIN public.sales_dispatch_items i ON i.dispatch_id = d.id
     WHERE d.sales_segment = 'domestic' AND d.dispatch_date <= p_date
  ),
  ret AS (
    SELECT COALESCE(sum(i.quantity_dozens) FILTER (WHERE r.return_date <  p_date), 0) / 25.0 AS before_q,
           COALESCE(sum(i.quantity_dozens) FILTER (WHERE r.return_date =  p_date), 0) / 25.0 AS day_q
      FROM public.sales_returns r
      JOIN public.sales_dispatches d ON d.id = r.dispatch_id AND d.sales_segment = 'domestic'
      JOIN public.sales_return_items i ON i.return_id = r.id
     WHERE r.return_date <= p_date
  ),
  smp AS (
    SELECT COALESCE(sum(quantity_dozens) FILTER (WHERE out_date <  p_date), 0) / 25.0 AS before_q,
           COALESCE(sum(quantity_dozens) FILTER (WHERE out_date =  p_date), 0) / 25.0 AS day_q
      FROM public.v_gate_pass_fg_samples WHERE out_date <= p_date
  ),
  fig AS (
    SELECT (st->>'key') AS k, (st->>'total')::numeric AS total
      FROM jsonb_array_elements(public.scr_figures(p_date)->'stages') st
  ),
  lv AS (
    SELECT * FROM (VALUES
      ('coly',  'COLY',        2, 4),
      ('jorr',  'JORR BALLS',  3, 4),
      ('final', 'FINAL BALLS', 4, 4)
    ) AS t(key, label, ord, last_ord)
  ),
  calc AS (
    SELECT lv.key, lv.label,
           COALESCE(pi.before_q, 0) - CASE WHEN lv.ord = lv.last_ord
                THEN (SELECT before_q FROM sold) - (SELECT before_q FROM ret) + (SELECT before_q FROM smp)
                ELSE COALESCE(po.before_q, 0) END + COALESCE(a.before_q, 0) AS opening,
           COALESCE(pi.day_q, 0) + CASE WHEN lv.ord = lv.last_ord THEN (SELECT day_q FROM ret) ELSE 0 END AS in_qty,
           CASE WHEN lv.ord = lv.last_ord THEN (SELECT day_q FROM sold) + (SELECT day_q FROM smp)
                ELSE COALESCE(po.day_q, 0) END AS out_qty,
           COALESCE(a.day_q, 0) AS adj_qty,
           CASE lv.key WHEN 'final' THEN (SELECT COALESCE(sum(total),0) FROM fig WHERE k IN ('final','packed'))
                       ELSE (SELECT COALESCE(sum(total),0) FROM fig WHERE k = lv.key) END AS report_total,
           lv.ord
      FROM lv
      LEFT JOIN prod pi ON pi.wip_order = lv.ord - 1
      LEFT JOIN prod po ON po.wip_order = lv.ord
      LEFT JOIN adj  a  ON a.wip_order  = lv.ord
  )
  SELECT jsonb_build_object('date', p_date, 'levels', COALESCE(jsonb_agg(jsonb_build_object(
      'key', key, 'label', label,
      'opening', round(opening, 2), 'in', round(in_qty, 2), 'out', round(out_qty, 2), 'adjustment', round(adj_qty, 2),
      'ledger_closing', round(opening + in_qty - out_qty + adj_qty, 2),
      'report_total', round(report_total, 2),
      'variance', round(report_total - (opening + in_qty - out_qty + adj_qty), 2)
    ) ORDER BY ord), '[]'::jsonb))
  FROM calc;
$$;
REVOKE ALL ON FUNCTION public.scr_wip_levels(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scr_wip_levels(date) TO authenticated, service_role;

-- Ledger rows per level, same rules as the WIP Ledger page (in, return, out, samples, adjustments).
CREATE OR REPLACE FUNCTION public.scr_wip_ledger(p_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH m AS (SELECT date_trunc('month', p_date)::date AS d0),
  seq AS (SELECT department_id, wip_order FROM public.production_wip_sequence WHERE is_included),
  lv AS (
    SELECT * FROM (VALUES
      ('coly',  2, 'Press',       'JORR BALLS'),
      ('jorr',  3, 'COLY',        'FINAL BALLS'),
      ('final', 4, 'JORR BALLS',  'Sales')
    ) AS t(key, ord, prev_label, next_label)
  ),
  pq AS (
    SELECT s.wip_order, e.entry_date AS d, sum(e.quantity_ok) AS q
      FROM seq s JOIN public.production_entries e ON e.department_id = s.department_id
     WHERE e.entry_date BETWEEN (SELECT d0 FROM m) AND p_date
     GROUP BY s.wip_order, e.entry_date
  ),
  sold AS (
    SELECT d.dispatch_date AS d, sum(i.quantity_dozens) / 25.0 AS q
      FROM public.sales_dispatches d JOIN public.sales_dispatch_items i ON i.dispatch_id = d.id
     WHERE d.sales_segment = 'domestic' AND d.dispatch_date BETWEEN (SELECT d0 FROM m) AND p_date
     GROUP BY d.dispatch_date
  ),
  ret AS (
    SELECT r.return_date AS d, sum(i.quantity_dozens) / 25.0 AS q
      FROM public.sales_returns r
      JOIN public.sales_dispatches sd ON sd.id = r.dispatch_id AND sd.sales_segment = 'domestic'
      JOIN public.sales_return_items i ON i.return_id = r.id
     WHERE r.return_date BETWEEN (SELECT d0 FROM m) AND p_date
     GROUP BY r.return_date
  ),
  smp AS (
    SELECT out_date AS d, sum(quantity_dozens) / 25.0 AS q
      FROM public.v_gate_pass_fg_samples
     WHERE out_date BETWEEN (SELECT d0 FROM m) AND p_date GROUP BY out_date
  ),
  ev AS (
    SELECT lv.key, pq.d, 1 AS sq, 'epoch'::timestamptz AS tie, 'From ' || lv.prev_label AS ref, pq.q AS in_q, 0::numeric AS out_q
      FROM lv JOIN pq ON pq.wip_order = lv.ord - 1 WHERE pq.q > 0
    UNION ALL
    SELECT 'final', d, 2, 'epoch'::timestamptz, 'Sales Return', q, 0 FROM ret WHERE q > 0
    UNION ALL
    SELECT lv.key, pq.d, 3, 'epoch'::timestamptz, 'To ' || lv.next_label, 0, pq.q
      FROM lv JOIN pq ON pq.wip_order = lv.ord WHERE lv.ord < 4 AND pq.q > 0
    UNION ALL
    SELECT 'final', d, 3, 'epoch'::timestamptz, 'Sales', 0, q FROM sold WHERE q > 0
    UNION ALL
    SELECT 'final', d, 4, 'epoch'::timestamptz, 'Samples (gate pass)', 0, q FROM smp WHERE q > 0
    UNION ALL
    SELECT lv.key, a.txn_date, 5, a.created_at,
           'Adjustment — ' || a.reason || CASE WHEN COALESCE(a.reference, '') <> '' THEN ' (Ref: ' || a.reference || ')' ELSE '' END,
           GREATEST(a.quantity, 0), GREATEST(-a.quantity, 0)
      FROM lv JOIN seq s ON s.wip_order = lv.ord
      JOIN public.wip_ledger_adjustments a ON a.department_id = s.department_id
     WHERE a.txn_date BETWEEN (SELECT d0 FROM m) AND p_date
  ),
  opening AS (
    SELECT l->>'key' AS key, (l->>'ledger_closing')::numeric AS q
      FROM jsonb_array_elements(public.scr_wip_levels((SELECT d0 FROM m) - 1)->'levels') l
  ),
  run AS (
    SELECT ev.*, o.q + sum(in_q - out_q) OVER (PARTITION BY ev.key ORDER BY d, sq, tie ROWS UNBOUNDED PRECEDING) AS bal
      FROM ev JOIN opening o ON o.key = ev.key
  )
  SELECT jsonb_object_agg(lv.key, jsonb_build_object(
    'opening', round((SELECT q FROM opening WHERE key = lv.key), 2),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'date', d, 'ref', ref, 'in', round(in_q, 2), 'out', round(out_q, 2), 'balance', round(bal, 2)
      ) ORDER BY d, sq, tie) FROM run WHERE run.key = lv.key), '[]'::jsonb)
  )) FROM lv;
$$;
REVOKE ALL ON FUNCTION public.scr_wip_ledger(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scr_wip_ledger(date) TO authenticated, service_role;

-- The check the page and the submit trigger use: totals plus ledger rows.
CREATE OR REPLACE FUNCTION public.scr_wip_check(p_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH base AS (SELECT public.scr_wip_levels(p_date) AS j, public.scr_wip_ledger(p_date) AS led)
  SELECT jsonb_build_object(
    'date', p_date,
    'from_date', date_trunc('month', p_date)::date,
    'levels', (SELECT COALESCE(jsonb_agg(l || jsonb_build_object('ledger', base.led -> (l->>'key')) ORDER BY ord), '[]'::jsonb)
                 FROM jsonb_array_elements(base.j->'levels') WITH ORDINALITY t(l, ord))
  ) FROM base;
$$;
