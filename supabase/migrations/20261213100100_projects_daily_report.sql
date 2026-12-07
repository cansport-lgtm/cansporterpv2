-- ============================================================================
-- Projects Daily Work Report
-- ----------------------------------------------------------------------------
-- One report per day for the whole projects team, written by the holder of the
-- projects_daily_reporter role (super_admin can do everything the role can).
--
--   project_daily_reports          one row per report date
--   project_daily_report_entries   one row per project worked on that day
--
-- All writes go through pdr_save(), a SECURITY DEFINER function, because it
-- must also (a) enforce the 24 hour edit lock and (b) move a project's status
-- (projects UPDATE is super_admin only). Tables are read-only to clients.
--
-- Read access: super_admin, the reporter, and the project roles
-- (project_manager, projects_super_manager, projects_officer, projects_viewer).
-- The reporter can also view every project (dropdown in the form) but gets no
-- task, document or project write access.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.project_daily_reports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date   DATE NOT NULL UNIQUE,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted')),
  absent_people TEXT[] NOT NULL DEFAULT '{}',
  remarks       TEXT,
  plan_tomorrow TEXT,
  created_by    UUID REFERENCES public.app_users(id),
  submitted_by  UUID REFERENCES public.app_users(id),
  submitted_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.project_daily_report_entries (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   UUID NOT NULL REFERENCES public.project_daily_reports(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES public.projects(id),
  people      TEXT[] NOT NULL DEFAULT '{}',
  work_done   TEXT NOT NULL DEFAULT '',
  status_after TEXT NOT NULL DEFAULT 'no_change'
              CHECK (status_after IN ('no_change','in_progress','blocked','done')),
  progress_pct INTEGER CHECK (progress_pct BETWEEN 0 AND 100),
  hours       NUMERIC CHECK (hours >= 0 AND hours <= 24),
  blocker     TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (report_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_pdr_entries_project ON public.project_daily_report_entries(project_id);

ALTER TABLE public.project_daily_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_daily_report_entries ENABLE ROW LEVEL SECURITY;

-- Who may read.
CREATE OR REPLACE FUNCTION public.pdr_can_read()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.has_role(public.app_user_id(), 'super_admin'::app_role)
      OR public.has_role(public.app_user_id(), 'projects_daily_reporter'::app_role)
      OR public.has_role(public.app_user_id(), 'project_manager'::app_role)
      OR public.has_role(public.app_user_id(), 'projects_super_manager'::app_role)
      OR public.has_role(public.app_user_id(), 'projects_officer'::app_role)
      OR public.has_role(public.app_user_id(), 'projects_viewer'::app_role)
$$;

-- Who may write (used by pdr_save).
CREATE OR REPLACE FUNCTION public.pdr_can_write()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.has_role(public.app_user_id(), 'super_admin'::app_role)
      OR public.has_role(public.app_user_id(), 'projects_daily_reporter'::app_role)
$$;

CREATE POLICY "Report readers can view daily reports"
  ON public.project_daily_reports FOR SELECT USING (public.pdr_can_read());
CREATE POLICY "Super admins can delete daily reports"
  ON public.project_daily_reports FOR DELETE
  USING (public.has_role(public.app_user_id(), 'super_admin'::app_role));

CREATE POLICY "Report readers can view daily report entries"
  ON public.project_daily_report_entries FOR SELECT USING (public.pdr_can_read());
CREATE POLICY "Super admins can delete daily report entries"
  ON public.project_daily_report_entries FOR DELETE
  USING (public.has_role(public.app_user_id(), 'super_admin'::app_role));

-- The reporter sees every project (to pick it in the form). Policies are OR'ed
-- with the existing ones. No task / document / project write access is added.
CREATE POLICY "Daily reporter can view all projects"
  ON public.projects FOR SELECT
  USING (public.has_role(public.app_user_id(), 'projects_daily_reporter'::app_role));

-- ------------------------------------------------------------
-- pdr_save: create / replace a day's report, as draft or submitted
--   p_header  {absent_people: text[], remarks: text, plan_tomorrow: text}
--   p_entries [{project_id, people[], work_done, status_after, progress_pct, hours, blocker}]
-- Returns the report id.
-- Edit lock: a submitted report can be changed for 24 hours after it was
-- submitted; after that only super_admin can change it.
-- On submit, a project's status follows its newest report entry:
--   in_progress -> in_progress, blocked -> on_hold. "done" never completes a
--   project by itself. Completed / cancelled projects are left alone.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pdr_save(
  p_date date, p_submit boolean, p_header jsonb, p_entries jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_id uuid;
  v_status text;
  v_submitted_at timestamptz;
  v_is_admin boolean := public.has_role(v_user, 'super_admin'::app_role);
  v_today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  e jsonb;
  v_n int := 0;
BEGIN
  IF NOT public.pdr_can_write() THEN
    RAISE EXCEPTION 'Not allowed to write the daily work report';
  END IF;
  IF p_date > v_today THEN
    RAISE EXCEPTION 'Cannot report a future date';
  END IF;
  IF p_submit AND jsonb_array_length(COALESCE(p_entries, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Add at least one project entry before submitting';
  END IF;

  SELECT id, status, submitted_at INTO v_id, v_status, v_submitted_at
    FROM public.project_daily_reports WHERE report_date = p_date FOR UPDATE;

  IF v_id IS NOT NULL AND v_status = 'submitted' AND NOT v_is_admin
     AND now() > v_submitted_at + interval '24 hours' THEN
    RAISE EXCEPTION 'This report was submitted more than 24 hours ago and is locked. Ask a super admin to change it.';
  END IF;
  IF v_id IS NOT NULL AND v_status = 'submitted' AND NOT p_submit THEN
    RAISE EXCEPTION 'A submitted report cannot go back to draft';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.project_daily_reports (report_date, created_by) VALUES (p_date, v_user) RETURNING id INTO v_id;
  END IF;

  UPDATE public.project_daily_reports SET
    absent_people = COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_header->'absent_people', '[]'::jsonb))), '{}'),
    remarks = NULLIF(btrim(p_header->>'remarks'), ''),
    plan_tomorrow = NULLIF(btrim(p_header->>'plan_tomorrow'), ''),
    status = CASE WHEN p_submit THEN 'submitted' ELSE status END,
    submitted_by = CASE WHEN p_submit THEN v_user ELSE submitted_by END,
    -- keep the first submit time, so editing inside the 24h window does not extend it
    submitted_at = CASE WHEN p_submit THEN COALESCE(submitted_at, now()) ELSE submitted_at END,
    updated_at = now()
  WHERE id = v_id;

  DELETE FROM public.project_daily_report_entries WHERE report_id = v_id;
  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_entries, '[]'::jsonb)) LOOP
    v_n := v_n + 1;
    INSERT INTO public.project_daily_report_entries
      (report_id, project_id, people, work_done, status_after, progress_pct, hours, blocker, sort_order)
    VALUES (
      v_id,
      (e->>'project_id')::uuid,
      COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(e->'people', '[]'::jsonb))), '{}'),
      COALESCE(btrim(e->>'work_done'), ''),
      COALESCE(NULLIF(e->>'status_after', ''), 'no_change'),
      NULLIF(e->>'progress_pct', '')::int,
      NULLIF(e->>'hours', '')::numeric,
      NULLIF(btrim(e->>'blocker'), ''),
      v_n
    );
  END LOOP;

  IF p_submit THEN
    -- Only follow this report for a project when no newer submitted report mentions it.
    UPDATE public.projects p SET
      status = CASE x.status_after WHEN 'blocked' THEN 'on_hold' ELSE 'in_progress' END,
      updated_at = now()
    FROM public.project_daily_report_entries x
    WHERE x.report_id = v_id
      AND x.project_id = p.id
      AND x.status_after IN ('in_progress', 'blocked')
      AND p.status NOT IN ('completed', 'cancelled')
      AND NOT EXISTS (
        SELECT 1 FROM public.project_daily_report_entries x2
          JOIN public.project_daily_reports r2 ON r2.id = x2.report_id
         WHERE x2.project_id = p.id AND r2.status = 'submitted' AND r2.report_date > p_date);
  END IF;

  RETURN v_id;
END;
$$;

-- ------------------------------------------------------------
-- pdr_days: one row per calendar day, for the dashboard submission card
-- (same shape as scr_days / rw_daily_report_days).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pdr_days(p_from date, p_to date)
RETURNS TABLE (report_date date, is_active boolean, status text, submitted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT g::date, true, COALESCE(r.status, 'missing'), r.submitted_at
    FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
    LEFT JOIN public.project_daily_reports r ON r.report_date = g::date
   WHERE public.pdr_can_read()
$$;

-- ------------------------------------------------------------
-- pdr_project_latest: last submitted report entry per project, for the
-- "Last updated" column on the Projects List.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pdr_project_latest()
RETURNS TABLE (project_id uuid, last_date date, last_status text, last_progress integer, open_blocker text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT DISTINCT ON (x.project_id)
         x.project_id, r.report_date, x.status_after, x.progress_pct,
         CASE WHEN x.status_after = 'blocked' THEN x.blocker END
    FROM public.project_daily_report_entries x
    JOIN public.project_daily_reports r ON r.id = x.report_id
   WHERE r.status = 'submitted' AND public.pdr_can_read()
   ORDER BY x.project_id, r.report_date DESC
$$;

REVOKE ALL ON FUNCTION public.pdr_save(date, boolean, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.pdr_save(date, boolean, jsonb, jsonb),
  public.pdr_days(date, date),
  public.pdr_project_latest()
TO anon, authenticated, service_role;
