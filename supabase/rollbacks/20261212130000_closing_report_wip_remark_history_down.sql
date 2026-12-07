-- Remove the remark history. scr_figures keeps the extra "category" key (harmless);
-- scr_wip_remark_save goes back to the version in 20261212110000.
DROP TABLE IF EXISTS public.stock_closing_wip_remark_history;
CREATE OR REPLACE FUNCTION public.scr_wip_remark_save(p_date date, p_level text, p_remark text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text;
BEGIN
  IF NOT public.scr_is_writer() THEN RAISE EXCEPTION 'You do not have access to write the daily closing report.'; END IF;
  IF p_level NOT IN ('coly','jorr','final') THEN RAISE EXCEPTION 'Unknown level.'; END IF;
  SELECT status INTO v_status FROM public.stock_closing_reports WHERE report_date = p_date;
  IF v_status IN ('submitted','approved') THEN RAISE EXCEPTION 'This report is % and can no longer be edited.', v_status; END IF;
  INSERT INTO public.stock_closing_wip_remarks (report_date, level_key, remark, updated_by)
  VALUES (p_date, p_level, btrim(COALESCE(p_remark, '')), public.app_user_id())
  ON CONFLICT (report_date, level_key) DO UPDATE
    SET remark = EXCLUDED.remark, updated_by = EXCLUDED.updated_by, updated_at = now();
END;
$$;
