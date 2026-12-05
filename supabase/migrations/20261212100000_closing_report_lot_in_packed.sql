-- Closing report: 'lot' category items (e.g. FANCY LOT, OX LOT) count in Step 4 (Packed Balls),
-- so Step 3 + Step 4 matches the Store department total.
CREATE OR REPLACE FUNCTION public.scr_figures(p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH s AS (SELECT * FROM public.stock_closing_report_settings WHERE id),
  c AS (
    SELECT dsc.planning_item_id, pi.code, pi.name, pi.unit,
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
            'planning_item_id', planning_item_id, 'code', code, 'name', name, 'unit', unit,
            'opening', opening, 'closing', closing, 'physical_qty', physical_qty, 'remark', remark
          ) ORDER BY code) FROM c WHERE c.stage = st.key), '[]'::jsonb)
      ) ORDER BY st.ord)
      FROM (VALUES ('coly','Coly',1), ('jorr','Jorr',2), ('final','Final Ball',3), ('packed','Packed Balls',4)) st(key, name, ord)
    )
  );
$function$;
