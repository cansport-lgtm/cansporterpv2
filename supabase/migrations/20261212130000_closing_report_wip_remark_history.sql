-- Closing report WIP check: item category in the figures (for the lot / cpa / leak tags) and a
-- history of every variance remark change.
-- Rollback: supabase/rollbacks/20261212130000_closing_report_wip_remark_history_down.sql

CREATE OR REPLACE FUNCTION public.scr_figures(p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH s AS (SELECT * FROM public.stock_closing_report_settings WHERE id),
  c AS (
    SELECT dsc.planning_item_id, pi.code, pi.name, pi.unit, pi.stock_category AS category,
           COALESCE(dsc.opening_quantity, 0) AS opening,
           COALESCE(dsc.closing_quantity, 0) AS closing,
           COALESCE(l.physical_qty, dsc.closing_quantity, 0) AS physical_qty,
           COALESCE(l.remark, '') AS remark,
           CASE
             WHEN upper(pi.code) ~ ('^' || upper(s.coly_prefix) || '[-_ ]?[0-9]') THEN 'coly'
             WHEN upper(pi.code) ~ ('^' || upper(s.jorr_prefix) || '[-_ ]?[0-9]') THEN 'jorr'
             WHEN upper(pi.code) ~ ('^' || upper(s.final_prefix) || '[-_ ]?[0-9]') OR pi.stock_category = 'final_ball' THEN 'final'
             WHEN pi.stock_category IN ('standard', 'lot') THEN 'packed'
           END AS stage
      FROM public.daily_stock_closing dsc
      JOIN public.planning_items pi ON pi.id = dsc.planning_item_id
      CROSS JOIN s
      LEFT JOIN public.stock_closing_report_lines l
        ON l.report_date = dsc.closing_date AND l.planning_item_id = dsc.planning_item_id
     WHERE dsc.closing_date = p_date AND pi.is_active IS NOT FALSE
  )
  SELECT jsonb_build_object(
    'date', p_date,
    'stages', (
      SELECT jsonb_agg(jsonb_build_object(
        'key', st.key, 'name', st.name,
        'total', COALESCE((SELECT sum(closing) FROM c WHERE c.stage = st.key), 0),
        'physical_total', COALESCE((SELECT sum(physical_qty) FROM c WHERE c.stage = st.key), 0),
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'planning_item_id', planning_item_id, 'code', code, 'name', name, 'unit', unit, 'category', category,
            'opening', opening, 'closing', closing, 'physical_qty', physical_qty, 'remark', remark
          ) ORDER BY code) FROM c WHERE c.stage = st.key), '[]'::jsonb)
      ) ORDER BY st.ord)
      FROM (VALUES ('coly','Coly',1), ('jorr','Jorr',2), ('final','Final Ball',3), ('packed','Packed Balls',4)) st(key, name, ord)
    )
  );
$function$;

CREATE TABLE IF NOT EXISTS public.stock_closing_wip_remark_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  level_key text NOT NULL CHECK (level_key IN ('coly','jorr','final')),
  remark text NOT NULL,
  actor_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_closing_wip_remark_history_idx
  ON public.stock_closing_wip_remark_history (report_date, level_key, created_at);
ALTER TABLE public.stock_closing_wip_remark_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read stock_closing_wip_remark_history" ON public.stock_closing_wip_remark_history;
CREATE POLICY "Read stock_closing_wip_remark_history" ON public.stock_closing_wip_remark_history FOR SELECT TO public USING (true);
GRANT SELECT ON public.stock_closing_wip_remark_history TO anon, authenticated;
GRANT ALL ON public.stock_closing_wip_remark_history TO service_role;

CREATE OR REPLACE FUNCTION public.scr_wip_remark_save(p_date date, p_level text, p_remark text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_status text;
  v_user uuid := public.app_user_id();
  v_remark text := btrim(COALESCE(p_remark, ''));
  v_old text;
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
  SELECT remark INTO v_old FROM public.stock_closing_wip_remarks WHERE report_date = p_date AND level_key = p_level;
  INSERT INTO public.stock_closing_wip_remarks (report_date, level_key, remark, updated_by)
  VALUES (p_date, p_level, v_remark, v_user)
  ON CONFLICT (report_date, level_key) DO UPDATE
    SET remark = EXCLUDED.remark, updated_by = EXCLUDED.updated_by, updated_at = now();
  IF v_remark <> '' AND v_remark IS DISTINCT FROM v_old THEN
    INSERT INTO public.stock_closing_wip_remark_history (report_date, level_key, remark, actor_id)
    VALUES (p_date, p_level, v_remark, v_user);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.scr_wip_remark_save(date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scr_wip_remark_save(date, text, text) TO authenticated, service_role;
