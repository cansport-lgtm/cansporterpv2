-- ============================================================================
-- Inventory audit on the Daily Closing Report
--
-- An Inventory Audit Officer prints the closing report as an audit sheet, counts the stock on the
-- floor, enters the counted quantities for ALL four stages, uploads the signed sheet and submits.
-- A different super admin approves or rejects. Approving only records the result: it never
-- changes stock. The officer does not see the physical count the closing report submitter typed
-- (audit lines only carry the system closing frozen when the audit starts).
--
--   draft -> submitted -> approved
--               \-> rejected -> (edit) -> submitted ...
--
-- One audit per report date. Same pattern as stock_closing_reports: tables are read-only to
-- clients and every write goes through a SECURITY DEFINER function. Rupee values are kept in a
-- table clients cannot read and are returned to super admins only.
--
-- Rollback: supabase/rollbacks/20261215100000_closing_report_inventory_audit_down.sql
-- ============================================================================

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'inventory_audit_officer';

ALTER TABLE public.stock_closing_report_settings
  ADD COLUMN IF NOT EXISTS audit_expected_every_days integer NOT NULL DEFAULT 7
    CHECK (audit_expected_every_days BETWEEN 1 AND 90);

CREATE SEQUENCE IF NOT EXISTS public.stock_closing_audit_seq;

CREATE TABLE IF NOT EXISTS public.stock_closing_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_no text NOT NULL UNIQUE,
  report_date date NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  overall_remark text NOT NULL DEFAULT '',
  sheet_path text,                       -- signed sheet in storage bucket closing-audit-sheets
  sheet_name text,
  officer_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_closing_audit_lines (
  audit_id uuid NOT NULL REFERENCES public.stock_closing_audits(id) ON DELETE CASCADE,
  planning_item_id uuid NOT NULL REFERENCES public.planning_items(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('coly','jorr','final','packed')),
  code text NOT NULL,
  name text NOT NULL,
  unit text,
  system_qty numeric NOT NULL DEFAULT 0,
  counted_qty numeric,
  not_counted boolean NOT NULL DEFAULT false,
  remark text NOT NULL DEFAULT '',
  PRIMARY KEY (audit_id, planning_item_id)
);

-- Unit cost frozen when the audit starts. No client policy: read only through sca_overview / sca_values.
CREATE TABLE IF NOT EXISTS public.stock_closing_audit_costs (
  audit_id uuid NOT NULL REFERENCES public.stock_closing_audits(id) ON DELETE CASCADE,
  planning_item_id uuid NOT NULL,
  unit_cost numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (audit_id, planning_item_id)
);

CREATE TABLE IF NOT EXISTS public.stock_closing_audit_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_id uuid NOT NULL REFERENCES public.stock_closing_audits(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('started','saved','submitted','approved','rejected')),
  status text NOT NULL,
  note text,
  actor_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_closing_audit_history_idx ON public.stock_closing_audit_history (audit_id, created_at);

ALTER TABLE public.stock_closing_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_audit_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_audit_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_closing_audit_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read stock_closing_audits" ON public.stock_closing_audits;
CREATE POLICY "Read stock_closing_audits" ON public.stock_closing_audits FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Read stock_closing_audit_lines" ON public.stock_closing_audit_lines;
CREATE POLICY "Read stock_closing_audit_lines" ON public.stock_closing_audit_lines FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Read stock_closing_audit_history" ON public.stock_closing_audit_history;
CREATE POLICY "Read stock_closing_audit_history" ON public.stock_closing_audit_history FOR SELECT TO public USING (true);

GRANT SELECT ON public.stock_closing_audits, public.stock_closing_audit_lines, public.stock_closing_audit_history
  TO anon, authenticated, service_role;
GRANT ALL ON public.stock_closing_audits, public.stock_closing_audit_lines, public.stock_closing_audit_costs,
  public.stock_closing_audit_history TO service_role;

-- Signed sheet (photo or scan). Public bucket, like grn-attachments; paths are random uuids.
INSERT INTO storage.buckets (id, name, public) VALUES ('closing-audit-sheets', 'closing-audit-sheets', true)
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "closing_audit_sheets_read" ON storage.objects;
CREATE POLICY "closing_audit_sheets_read" ON storage.objects FOR SELECT USING (bucket_id = 'closing-audit-sheets');
DROP POLICY IF EXISTS "closing_audit_sheets_insert" ON storage.objects;
CREATE POLICY "closing_audit_sheets_insert" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'closing-audit-sheets');

-- Helpers ------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.sca_is_officer()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT public.gate_pass_has_any_role(ARRAY['inventory_audit_officer','super_admin']) $$;

CREATE OR REPLACE FUNCTION public.sca_ref(p_id uuid)
RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('stock_closing_audit:' || p_id::text)::uuid $$;

-- Start (or open) the audit for a report date -------------------------------------
-- The closing report must be submitted or approved. System quantities are frozen here.

CREATE OR REPLACE FUNCTION public.sca_start(p_date date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_id uuid;
  v_status text;
  v_fig jsonb;
BEGIN
  IF NOT public.sca_is_officer() THEN
    RAISE EXCEPTION 'Only an Inventory Audit Officer can start an audit.';
  END IF;
  SELECT id INTO v_id FROM public.stock_closing_audits WHERE report_date = p_date;
  IF FOUND THEN RETURN v_id; END IF;

  SELECT status INTO v_status FROM public.stock_closing_reports WHERE report_date = p_date;
  IF v_status IS NULL OR v_status NOT IN ('submitted','approved') THEN
    RAISE EXCEPTION 'The closing report for this date must be submitted before it can be audited.';
  END IF;

  -- Use the figures frozen on the report itself.
  SELECT snapshot INTO v_fig FROM public.stock_closing_reports WHERE report_date = p_date;
  IF v_fig IS NULL THEN v_fig := public.scr_figures(p_date); END IF;

  INSERT INTO public.stock_closing_audits (audit_no, report_date, officer_id)
  VALUES ('AUD-' || to_char((now() AT TIME ZONE 'Asia/Karachi')::date, 'YYYY') || '-' ||
          lpad(nextval('public.stock_closing_audit_seq')::text, 4, '0'), p_date, v_user)
  RETURNING id INTO v_id;

  INSERT INTO public.stock_closing_audit_lines (audit_id, planning_item_id, stage, code, name, unit, system_qty)
  SELECT v_id, (it->>'planning_item_id')::uuid, st->>'key', it->>'code', it->>'name', it->>'unit',
         COALESCE((it->>'closing')::numeric, 0)
    FROM jsonb_array_elements(v_fig->'stages') st, jsonb_array_elements(st->'items') it
   WHERE COALESCE((it->>'closing')::numeric, 0) <> 0;   -- items with nothing in stock are not listed, as on the report

  INSERT INTO public.stock_closing_audit_costs (audit_id, planning_item_id, unit_cost)
  SELECT l.audit_id, l.planning_item_id, COALESCE(pi.costing_value, 0)
    FROM public.stock_closing_audit_lines l
    JOIN public.planning_items pi ON pi.id = l.planning_item_id
   WHERE l.audit_id = v_id;

  INSERT INTO public.stock_closing_audit_history (audit_id, action, status, actor_id)
  VALUES (v_id, 'started', 'draft', v_user);
  RETURN v_id;
END;
$$;

-- Save counts, and optionally submit ----------------------------------------------
-- p_lines: [{planning_item_id, counted_qty, not_counted, remark}]

CREATE OR REPLACE FUNCTION public.sca_save(
  p_id uuid, p_overall text, p_lines jsonb, p_sheet_path text, p_sheet_name text, p_submit boolean DEFAULT false
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.stock_closing_audits%ROWTYPE;
  v_overall text := btrim(COALESCE(p_overall, ''));
  v_missing integer;
  v_nore integer;
  v_date text;
BEGIN
  IF NOT public.sca_is_officer() THEN
    RAISE EXCEPTION 'Only an Inventory Audit Officer can enter an audit.';
  END IF;
  SELECT * INTO v_row FROM public.stock_closing_audits WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Audit not found.'; END IF;
  IF v_row.status IN ('submitted','approved') THEN
    RAISE EXCEPTION 'This audit is % and can no longer be edited.', v_row.status;
  END IF;

  UPDATE public.stock_closing_audits
     SET overall_remark = v_overall,
         sheet_path = COALESCE(NULLIF(btrim(p_sheet_path), ''), sheet_path),
         sheet_name = COALESCE(NULLIF(btrim(p_sheet_name), ''), sheet_name),
         officer_id = v_user, updated_at = now()
   WHERE id = p_id;

  UPDATE public.stock_closing_audit_lines l
     SET counted_qty = CASE WHEN COALESCE((e->>'not_counted')::boolean, false) THEN NULL ELSE NULLIF(e->>'counted_qty', '')::numeric END,
         not_counted = COALESCE((e->>'not_counted')::boolean, false),
         remark = btrim(COALESCE(e->>'remark', ''))
    FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) e
   WHERE l.audit_id = p_id AND l.planning_item_id = (e->>'planning_item_id')::uuid;

  INSERT INTO public.stock_closing_audit_history (audit_id, action, status, actor_id)
  VALUES (p_id, 'saved', v_row.status, v_user);

  IF p_submit THEN
    SELECT count(*) INTO v_missing FROM public.stock_closing_audit_lines
     WHERE audit_id = p_id AND NOT not_counted AND counted_qty IS NULL;
    IF v_missing > 0 THEN
      RAISE EXCEPTION 'Enter a counted quantity for each of the % item(s), or mark them "Not counted".', v_missing;
    END IF;
    SELECT count(*) INTO v_nore FROM public.stock_closing_audit_lines
     WHERE audit_id = p_id AND btrim(remark) = ''
       AND (not_counted OR counted_qty <> system_qty);
    IF v_nore > 0 THEN
      RAISE EXCEPTION 'Add a remark for each of the % item(s) that differ or were not counted.', v_nore;
    END IF;
    IF (SELECT sheet_path FROM public.stock_closing_audits WHERE id = p_id) IS NULL THEN
      RAISE EXCEPTION 'Upload the signed audit sheet before submitting.';
    END IF;

    UPDATE public.stock_closing_audits
       SET status = 'submitted', submitted_at = now(), reviewed_by = NULL, reviewed_at = NULL,
           review_note = NULL, updated_at = now()
     WHERE id = p_id;
    INSERT INTO public.stock_closing_audit_history (audit_id, action, status, actor_id)
    VALUES (p_id, 'submitted', 'submitted', v_user);

    v_date := to_char(v_row.report_date, 'DD Mon YYYY');
    PERFORM public.notify_role(
      ARRAY['super_admin']::app_role[], 'Inventory audit awaiting approval',
      'Audit ' || v_row.audit_no || ' for the closing report of ' || v_date || ' was submitted and needs your approval.',
      'warning', 'planning', '/planning/closing-report?date=' || v_row.report_date::text || '&tab=audit',
      'stock_closing_audit', public.sca_ref(p_id), v_user, v_user);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sca_review(p_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_row public.stock_closing_audits%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    RAISE EXCEPTION 'Only a super admin can approve an inventory audit.';
  END IF;
  SELECT * INTO v_row FROM public.stock_closing_audits WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_row.status <> 'submitted' THEN
    RAISE EXCEPTION 'There is no submitted audit to review.';
  END IF;
  IF v_row.officer_id IS NOT NULL AND v_row.officer_id = v_user THEN
    RAISE EXCEPTION 'You entered this audit, so someone else must approve it.';
  END IF;
  IF NOT p_approve AND v_note IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the audit.';
  END IF;

  UPDATE public.stock_closing_audits
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         reviewed_by = v_user, reviewed_at = now(), review_note = v_note, updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.stock_closing_audit_history (audit_id, action, status, note, actor_id)
  VALUES (p_id, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
          CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, v_note, v_user);

  UPDATE public.notifications SET is_read = true, read_at = COALESCE(read_at, now())
   WHERE reference_type = 'stock_closing_audit' AND reference_id = public.sca_ref(p_id) AND NOT is_read;

  PERFORM public.notify_role(
    ARRAY['inventory_audit_officer']::app_role[],
    CASE WHEN p_approve THEN 'Inventory audit approved' ELSE 'Inventory audit rejected' END,
    'Audit ' || v_row.audit_no || CASE WHEN p_approve THEN ' was approved.'
      ELSE ' was rejected: ' || v_note || ' Please correct and resubmit.' END,
    CASE WHEN p_approve THEN 'info' ELSE 'error' END, 'planning',
    '/planning/closing-report?date=' || v_row.report_date::text || '&tab=audit',
    'stock_closing_audit', public.sca_ref(p_id), v_user, v_user);
END;
$$;

-- Dashboard / audit list: one row per audit in a window, with difference totals.
-- net_value is the difference at the cost frozen when the audit started; super admin only.
CREATE OR REPLACE FUNCTION public.sca_overview(p_from date, p_to date)
RETURNS TABLE (
  id uuid, audit_no text, report_date date, status text, officer_name text,
  submitted_at timestamptz, reviewed_at timestamptz, created_at timestamptz,
  diff_items integer, net_qty numeric, net_value numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT a.id, a.audit_no, a.report_date, a.status, u.full_name,
         a.submitted_at, a.reviewed_at, a.created_at,
         COALESCE(x.diff_items, 0)::integer, COALESCE(x.net_qty, 0), 
         CASE WHEN public.gate_pass_has_any_role(ARRAY['super_admin']) THEN COALESCE(x.net_value, 0) END
    FROM public.stock_closing_audits a
    LEFT JOIN public.app_users u ON u.id = a.officer_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE l.counted_qty IS NOT NULL AND l.counted_qty <> l.system_qty) AS diff_items,
             sum(COALESCE(l.counted_qty - l.system_qty, 0)) AS net_qty,
             sum(COALESCE(l.counted_qty - l.system_qty, 0) * COALESCE(c.unit_cost, 0)) AS net_value
        FROM public.stock_closing_audit_lines l
        LEFT JOIN public.stock_closing_audit_costs c ON c.audit_id = l.audit_id AND c.planning_item_id = l.planning_item_id
       WHERE l.audit_id = a.id
    ) x ON true
   WHERE a.report_date BETWEEN p_from AND p_to
   ORDER BY a.report_date DESC;
$$;

-- Per-item value of difference for one audit (super admin only; NULL for everyone else).
CREATE OR REPLACE FUNCTION public.sca_values(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE WHEN public.gate_pass_has_any_role(ARRAY['super_admin']) THEN
    COALESCE((SELECT jsonb_object_agg(l.planning_item_id,
                jsonb_build_object('unit_cost', COALESCE(c.unit_cost, 0),
                                   'value', COALESCE(l.counted_qty - l.system_qty, 0) * COALESCE(c.unit_cost, 0)))
                FROM public.stock_closing_audit_lines l
                LEFT JOIN public.stock_closing_audit_costs c ON c.audit_id = l.audit_id AND c.planning_item_id = l.planning_item_id
               WHERE l.audit_id = p_id), '{}'::jsonb)
  END
$$;

GRANT EXECUTE ON FUNCTION public.sca_is_officer(), public.sca_start(date),
  public.sca_save(uuid, text, jsonb, text, text, boolean), public.sca_review(uuid, boolean, text),
  public.sca_overview(date, date), public.sca_values(uuid) TO anon, authenticated;
