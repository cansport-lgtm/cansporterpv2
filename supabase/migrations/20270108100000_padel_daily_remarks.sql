-- Marketing remarks typed on CRM -> Daily Padel Report, one note per day.
-- Only requests from a signed-in app user (x-app-user-id) can read or write.
-- Rollback: supabase/rollbacks/20270108100000_padel_daily_remarks_down.sql
CREATE TABLE IF NOT EXISTS public.crm_padel_daily_remarks (
  report_date date PRIMARY KEY,
  remarks     text NOT NULL DEFAULT '',
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_padel_daily_remarks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "app users read padel remarks" ON public.crm_padel_daily_remarks
  FOR SELECT USING (public.app_user_id() IS NOT NULL);
CREATE POLICY "app users add padel remarks" ON public.crm_padel_daily_remarks
  FOR INSERT WITH CHECK (public.app_user_id() IS NOT NULL);
CREATE POLICY "app users edit padel remarks" ON public.crm_padel_daily_remarks
  FOR UPDATE USING (public.app_user_id() IS NOT NULL) WITH CHECK (public.app_user_id() IS NOT NULL);

GRANT SELECT, INSERT, UPDATE ON public.crm_padel_daily_remarks TO anon, authenticated;
