-- ============================================================================
-- Daily Closing Report: WIP check
--
-- Each report stage is checked against the WIP ledger closing of its level:
--   COLY         WIP level 2 (Jorr dept)                 vs Step 1
--   JORR BALLS   WIP level 3 (Fancy Final + Local Final) vs Step 2
--   FINAL BALLS  WIP level 4 (Store + Packing)           vs Step 3 + Step 4
-- Variance = report total - ledger closing (bags). A remark is required when the
-- difference is more than 2 bags; the report cannot be submitted without it.
-- The check is frozen into stock_closing_reports.wip_snapshot at submit.
--
-- Rollback: supabase/rollbacks/20261212110000_closing_report_wip_check_down.sql
-- ============================================================================

ALTER TABLE public.stock_closing_reports ADD COLUMN IF NOT EXISTS wip_snapshot jsonb;

CREATE TABLE IF NOT EXISTS public.stock_closing_wip_remarks (
  report_date date NOT NULL,
  level_key text NOT NULL CHECK (level_key IN ('coly','jorr','final')),
  remark text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_date, level_key)
);
ALTER TABLE public.stock_closing_wip_remarks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read stock_closing_wip_remarks" ON public.stock_closing_wip_remarks;
CREATE POLICY "Read stock_closing_wip_remarks" ON public.stock_closing_wip_remarks FOR SELECT TO public USING (true);
GRANT SELECT ON public.stock_closing_wip_remarks TO anon, authenticated;
GRANT ALL ON public.stock_closing_wip_remarks TO service_role;

-- Ledger movement and closing per level at the end of p_date, next to the report totals.
CREATE OR REPLACE FUNCTION public.scr_wip_check(p_date date)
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
REVOKE ALL ON FUNCTION public.scr_wip_check(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scr_wip_check(date) TO authenticated, service_role;

-- Save one remark (writers only, while the report is still open for edits).
CREATE OR REPLACE FUNCTION public.scr_wip_remark_save(p_date date, p_level text, p_remark text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text;
BEGIN
  IF NOT public.scr_is_writer() THEN
    RAISE EXCEPTION 'You do not have access to write the daily closing report.';
  END IF;
  IF p_level NOT IN ('coly','jorr','final') THEN
    RAISE EXCEPTION 'Unknown level.';
  END IF;
  SELECT status INTO v_status FROM public.stock_closing_reports WHERE report_date = p_date;
  IF v_status IN ('submitted','approved') THEN
    RAISE EXCEPTION 'This report is % and can no longer be edited.', v_status;
  END IF;
  INSERT INTO public.stock_closing_wip_remarks (report_date, level_key, remark, updated_by)
  VALUES (p_date, p_level, btrim(COALESCE(p_remark, '')), public.app_user_id())
  ON CONFLICT (report_date, level_key) DO UPDATE
    SET remark = EXCLUDED.remark, updated_by = EXCLUDED.updated_by, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.scr_wip_remark_save(date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scr_wip_remark_save(date, text, text) TO authenticated, service_role;

-- On submit: every level more than 2 bags apart needs a remark; freeze the check.
CREATE OR REPLACE FUNCTION public.scr_wip_on_submit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_chk jsonb; v_missing text;
BEGIN
  IF NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM 'submitted' THEN
    v_chk := public.scr_wip_check(NEW.report_date);
    SELECT string_agg(l->>'label', ', ') INTO v_missing
      FROM jsonb_array_elements(v_chk->'levels') l
     WHERE abs((l->>'variance')::numeric) > 2
       AND NOT EXISTS (SELECT 1 FROM public.stock_closing_wip_remarks r
                        WHERE r.report_date = NEW.report_date AND r.level_key = l->>'key' AND btrim(r.remark) <> '');
    IF v_missing IS NOT NULL THEN
      RAISE EXCEPTION 'Add a variance remark for: % (difference is more than 2 bags).', v_missing;
    END IF;
    NEW.wip_snapshot := v_chk;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS scr_wip_on_submit ON public.stock_closing_reports;
CREATE TRIGGER scr_wip_on_submit BEFORE UPDATE ON public.stock_closing_reports
  FOR EACH ROW EXECUTE FUNCTION public.scr_wip_on_submit();
