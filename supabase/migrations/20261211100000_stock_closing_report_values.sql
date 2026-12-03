-- ============================================================================
-- Daily Closing Report: valuation (super admin only)
--
-- Value = system closing x the item's costing_value, frozen when the report is
-- submitted. The values live in their own table, which no client can read
-- directly; super admins read them through scr_values / scr_values_recent.
-- Everyone else gets NULL / no rows, so no value data reaches their browser.
--
-- Rollback: supabase/rollbacks/20261211100000_stock_closing_report_values_down.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.stock_closing_report_values (
  report_date date NOT NULL,
  planning_item_id uuid NOT NULL REFERENCES public.planning_items(id) ON DELETE CASCADE,
  stage text NOT NULL,
  closing_qty numeric NOT NULL DEFAULT 0,
  unit_cost numeric NOT NULL DEFAULT 0,
  value numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (report_date, planning_item_id)
);

-- RLS on and no policy: only SECURITY DEFINER functions and service_role can read it.
ALTER TABLE public.stock_closing_report_values ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_closing_report_values FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.stock_closing_report_values TO service_role;

-- Freeze the values whenever a report is (re)submitted.
CREATE OR REPLACE FUNCTION public.scr_freeze_values()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM public.stock_closing_report_values WHERE report_date = NEW.report_date;
  INSERT INTO public.stock_closing_report_values (report_date, planning_item_id, stage, closing_qty, unit_cost, value)
  SELECT NEW.report_date, (it->>'planning_item_id')::uuid, st->>'key',
         (it->>'closing')::numeric, COALESCE(pi.costing_value, 0),
         (it->>'closing')::numeric * COALESCE(pi.costing_value, 0)
    FROM jsonb_array_elements(NEW.snapshot->'stages') st
    CROSS JOIN LATERAL jsonb_array_elements(st->'items') it
    JOIN public.planning_items pi ON pi.id = (it->>'planning_item_id')::uuid;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_closing_reports_freeze_values ON public.stock_closing_reports;
CREATE TRIGGER stock_closing_reports_freeze_values
  AFTER INSERT OR UPDATE OF status ON public.stock_closing_reports
  FOR EACH ROW WHEN (NEW.status = 'submitted' AND NEW.snapshot IS NOT NULL)
  EXECUTE FUNCTION public.scr_freeze_values();

-- Values for one day. NULL unless the caller is a super admin.
--   frozen = true : the cost captured at submit
--   frozen = false: open report (live cost), or a report submitted before values were stored (current cost)
CREATE OR REPLACE FUNCTION public.scr_values(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_status text;
  v_snap jsonb;
  v_frozen boolean;
  v_out jsonb;
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RETURN NULL;
  END IF;
  SELECT status, snapshot INTO v_status, v_snap FROM public.stock_closing_reports WHERE report_date = p_date;
  v_frozen := v_status IN ('submitted','approved')
              AND EXISTS (SELECT 1 FROM public.stock_closing_report_values WHERE report_date = p_date);

  IF v_frozen THEN
    SELECT jsonb_build_object(
      'frozen', true,
      'items', COALESCE(jsonb_object_agg(planning_item_id, jsonb_build_object('unit_cost', unit_cost, 'value', value)), '{}'::jsonb),
      'stages', (SELECT COALESCE(jsonb_object_agg(stage, t), '{}'::jsonb)
                   FROM (SELECT stage, sum(value) t FROM public.stock_closing_report_values WHERE report_date = p_date GROUP BY stage) x),
      'total', COALESCE(sum(value), 0))
      INTO v_out
      FROM public.stock_closing_report_values WHERE report_date = p_date;
    RETURN v_out;
  END IF;

  IF v_status IN ('submitted','approved') AND v_snap IS NOT NULL THEN
    NULL; -- use the frozen snapshot quantities at the current cost
  ELSE
    v_snap := public.scr_figures(p_date);
  END IF;

  WITH x AS (
    SELECT (it->>'planning_item_id')::uuid AS id, st->>'key' AS stage,
           COALESCE(pi.costing_value, 0) AS unit_cost,
           (it->>'closing')::numeric * COALESCE(pi.costing_value, 0) AS value
      FROM jsonb_array_elements(v_snap->'stages') st
      CROSS JOIN LATERAL jsonb_array_elements(st->'items') it
      JOIN public.planning_items pi ON pi.id = (it->>'planning_item_id')::uuid
  )
  SELECT jsonb_build_object(
    'frozen', false,
    'items', COALESCE((SELECT jsonb_object_agg(id, jsonb_build_object('unit_cost', unit_cost, 'value', value)) FROM x), '{}'::jsonb),
    'stages', COALESCE((SELECT jsonb_object_agg(stage, t) FROM (SELECT stage, sum(value) t FROM x GROUP BY stage) y), '{}'::jsonb),
    'total', COALESCE((SELECT sum(value) FROM x), 0))
    INTO v_out;
  RETURN v_out;
END;
$$;

-- Stage value totals for the latest submitted / approved reports (dashboard). Empty unless super admin.
CREATE OR REPLACE FUNCTION public.scr_values_recent(p_limit integer DEFAULT 4)
RETURNS TABLE (report_date date, totals jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT v.report_date, jsonb_object_agg(v.stage, v.t)
    FROM (
      SELECT report_date, stage, sum(value) AS t
        FROM public.stock_closing_report_values
       WHERE report_date IN (
         SELECT r.report_date FROM public.stock_closing_reports r
          WHERE r.status IN ('submitted','approved') ORDER BY r.report_date DESC LIMIT GREATEST(p_limit, 1))
       GROUP BY report_date, stage
    ) v
   WHERE public.gate_pass_has_any_role(ARRAY['super_admin'])
   GROUP BY v.report_date;
$$;

GRANT EXECUTE ON FUNCTION public.scr_values(date), public.scr_values_recent(integer)
  TO anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.scr_freeze_values() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
