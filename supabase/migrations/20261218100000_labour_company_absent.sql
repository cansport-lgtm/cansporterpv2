-- ============================================================================
-- Labour Company Absent (CA) requests
-- ----------------------------------------------------------------------------
-- Some workers are absent on a day the company itself declared them absent
-- (not their own absence). Such a day is shown as "CA" instead of "A". It is
-- NOT paid: a CA day pays 0, exactly like an absence. Only the status changes.
--
-- A user who has access raises a request for one or more workers on one date
-- (one request row per worker). Only a SUPER ADMIN approves or rejects. An
-- APPROVED request is the CA record: Attendance, Salary and the daily entry
-- form read approved rows from labour_company_absent_requests.
--
-- Rules, enforced here in the database:
--   * date up to today; the labour salary of that month must not be locked
--   * the worker must have NO daily entry that day (a worker with an entry was
--     present), must not be on a gate-pass absent mark, and must have joined
--   * not a Sunday or a public holiday (nothing to excuse)
--   * one live (pending / approved) request per worker per day
--   * once a day is CA, no daily entry can be posted for it (trigger below)
--     until a super admin revokes the CA
--
-- Salary: a CA day is a non-worked, unpaid day. The only pay effect is the
-- paid-Sunday rule: a CA day on the Saturday / Monday around a Sunday counts as
-- attended for that check, so the Sunday stays paid (done in the salary page).
--
-- Tables are read-only to clients; writes go through SECURITY DEFINER functions:
--   labour_company_absent_candidates(date, department) → eligible workers
--   labour_company_absent_request(employee_ids[], date, reason) → int
--   labour_company_absent_review(request_id, approve, notes)    → status
--   labour_company_absent_cancel(request_id, reason)            → void
--   labour_company_absent_revoke(request_id, reason)            → void
--
-- Rollback: supabase/rollbacks/20261218100000_labour_company_absent_down.sql
-- ============================================================================

-- 1. Tables --------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.labour_company_absent_seq;

CREATE TABLE IF NOT EXISTS public.labour_company_absent_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number text NOT NULL UNIQUE
    DEFAULT 'CA-' || lpad(nextval('public.labour_company_absent_seq')::text, 6, '0'),

  employee_id uuid REFERENCES public.labour_employees(id) ON DELETE SET NULL,
  employee_code text,
  employee_name text,
  department_id uuid,
  department_name text,

  absent_date date NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'revoked')),

  requested_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  requested_by_name text,
  reviewed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_notes text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One live (pending or approved) request per worker per day.
CREATE UNIQUE INDEX IF NOT EXISTS labour_company_absent_one_live
  ON public.labour_company_absent_requests (employee_id, absent_date)
  WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS labour_company_absent_status_idx
  ON public.labour_company_absent_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS labour_company_absent_date_idx
  ON public.labour_company_absent_requests (absent_date, employee_id);
CREATE INDEX IF NOT EXISTS labour_company_absent_requested_by_idx
  ON public.labour_company_absent_requests (requested_by, created_at DESC);

DROP TRIGGER IF EXISTS update_labour_company_absent_requests_updated_at
  ON public.labour_company_absent_requests;
CREATE TRIGGER update_labour_company_absent_requests_updated_at
  BEFORE UPDATE ON public.labour_company_absent_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- The log sheet: one row per event.
CREATE TABLE IF NOT EXISTS public.labour_company_absent_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.labour_company_absent_requests(id) ON DELETE CASCADE,
  request_number text NOT NULL,
  event text NOT NULL CHECK (event IN ('submitted', 'approved', 'rejected', 'cancelled', 'revoked')),
  employee_code text,
  employee_name text,
  absent_date date NOT NULL,
  reason text,
  notes text,
  acted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  acted_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS labour_company_absent_log_request_idx
  ON public.labour_company_absent_log (request_id, created_at);
CREATE INDEX IF NOT EXISTS labour_company_absent_log_created_idx
  ON public.labour_company_absent_log (created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['labour_company_absent_requests', 'labour_company_absent_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS "Read %s" ON public.%I;', t, t);
    EXECUTE format('CREATE POLICY "Read %s" ON public.%I FOR SELECT TO public USING (true);', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated;', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated, service_role;', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role;', t);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON SEQUENCE public.labour_company_absent_seq TO anon, authenticated, service_role;

DROP TRIGGER IF EXISTS audit_row_change ON public.labour_company_absent_requests;
CREATE TRIGGER audit_row_change
  AFTER INSERT OR UPDATE OR DELETE ON public.labour_company_absent_requests
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('labour');

-- 2. Helpers -------------------------------------------------------------------

-- request → raise a request (the people who post / supervise daily entries, HR)
-- approve → approve / reject / revoke (super admin only)
CREATE OR REPLACE FUNCTION public.labour_company_absent_can(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.gate_pass_has_any_role(CASE p_action
    WHEN 'request' THEN ARRAY['super_admin', 'admin', 'manager', 'supervisor', 'operational_manager',
                              'floor_incharge', 'labour_productivity_approver', 'labour_productivity_poster',
                              'hr_manager']
    WHEN 'approve' THEN ARRAY['super_admin']
    ELSE ARRAY[]::text[] END);
$$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_user_name(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT full_name FROM public.app_users WHERE id = p_user_id; $$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_month_locked(p_date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.salary_locks
     WHERE module = 'labour'
       AND lock_month = extract(month FROM p_date)::int
       AND lock_year = extract(year FROM p_date)::int);
$$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_log_event(
  r public.labour_company_absent_requests, p_event text, p_notes text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_actor uuid := public.app_user_id();
BEGIN
  INSERT INTO public.labour_company_absent_log (
    request_id, request_number, event, employee_code, employee_name, absent_date,
    reason, notes, acted_by, acted_by_name)
  VALUES (
    r.id, r.request_number, p_event, r.employee_code, r.employee_name, r.absent_date,
    r.reason, NULLIF(btrim(p_notes), ''), v_actor, public.labour_company_absent_user_name(v_actor));
END;
$$;

-- Why a worker cannot be marked CA on a date; NULL when they can.
CREATE OR REPLACE FUNCTION public.labour_company_absent_blocker(p_employee_id uuid, p_date date)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e public.labour_employees%ROWTYPE;
  v_no text;
BEGIN
  SELECT * INTO e FROM public.labour_employees WHERE id = p_employee_id;
  IF NOT FOUND THEN RETURN 'worker not found'; END IF;
  IF NOT COALESCE(e.is_active, true) THEN RETURN 'worker is not active'; END IF;
  IF e.joining_date IS NOT NULL AND p_date < e.joining_date THEN RETURN 'worker had not joined yet'; END IF;
  IF extract(dow FROM p_date) = 0 THEN RETURN 'the date is a Sunday'; END IF;
  IF EXISTS (SELECT 1 FROM public.public_holidays WHERE holiday_date = p_date AND is_active = true) THEN
    RETURN 'the date is a public holiday';
  END IF;
  IF EXISTS (SELECT 1 FROM public.labour_productivity_targets
              WHERE employee_id = p_employee_id AND target_date = p_date) THEN
    RETURN 'worker has a daily entry on that date (was present)';
  END IF;
  v_no := public.labour_gate_pass_absent_pass(p_employee_id, p_date);
  IF v_no IS NOT NULL THEN RETURN 'worker is already marked absent by gate pass ' || v_no; END IF;
  SELECT request_number INTO v_no FROM public.labour_company_absent_requests
   WHERE employee_id = p_employee_id AND absent_date = p_date AND status IN ('pending', 'approved') LIMIT 1;
  IF v_no IS NOT NULL THEN RETURN 'request ' || v_no || ' already exists for that date'; END IF;
  RETURN NULL;
END;
$$;

-- Workers that can be put forward as CA on a date (same rules as the request).
CREATE OR REPLACE FUNCTION public.labour_company_absent_candidates(p_date date, p_department_id uuid DEFAULT NULL)
RETURNS TABLE (employee_id uuid, employee_code text, full_name text, department_id uuid, department_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT le.id, le.employee_code, le.full_name, le.department_id, pd.name
    FROM public.labour_employees le
    LEFT JOIN public.production_departments pd ON pd.id = le.department_id
   WHERE COALESCE(le.is_active, true)
     AND (p_department_id IS NULL OR le.department_id = p_department_id)
     AND public.labour_company_absent_blocker(le.id, p_date) IS NULL
   ORDER BY pd.name NULLS LAST, le.full_name;
$$;

-- 3. Actions -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.labour_company_absent_request(
  p_employee_ids uuid[], p_date date, p_reason text
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_reason text := NULLIF(btrim(p_reason), '');
  v_id uuid;
  e public.labour_employees%ROWTYPE;
  r public.labour_company_absent_requests%ROWTYPE;
  v_block text;
  v_dept text;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to raise a Company Absent request.';
  END IF;
  IF NOT public.labour_company_absent_can('request') THEN
    RAISE EXCEPTION 'Your role cannot raise Company Absent requests.';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Pick the date.';
  END IF;
  IF p_date > current_date THEN
    RAISE EXCEPTION 'Company Absent cannot be requested for a future date.';
  END IF;
  IF p_employee_ids IS NULL OR cardinality(p_employee_ids) = 0 THEN
    RAISE EXCEPTION 'Select at least one worker.';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Give the reason for Company Absent (at least 5 characters).';
  END IF;
  IF public.labour_company_absent_month_locked(p_date) THEN
    RAISE EXCEPTION 'Labour salary for that month is locked. Unlock it before requesting Company Absent.';
  END IF;

  FOR v_id IN SELECT DISTINCT x FROM unnest(p_employee_ids) AS x LOOP
    v_block := public.labour_company_absent_blocker(v_id, p_date);
    IF v_block IS NOT NULL THEN
      SELECT * INTO e FROM public.labour_employees WHERE id = v_id;
      RAISE EXCEPTION '% % cannot be marked Company Absent: %.', COALESCE(e.employee_code, ''), COALESCE(e.full_name, ''), v_block;
    END IF;

    SELECT * INTO e FROM public.labour_employees WHERE id = v_id;
    SELECT name INTO v_dept FROM public.production_departments WHERE id = e.department_id;

    INSERT INTO public.labour_company_absent_requests (
      employee_id, employee_code, employee_name, department_id, department_name,
      absent_date, reason, requested_by, requested_by_name)
    VALUES (
      e.id, e.employee_code, e.full_name, e.department_id, v_dept,
      p_date, v_reason, v_uid, public.labour_company_absent_user_name(v_uid))
    RETURNING * INTO r;
    PERFORM public.labour_company_absent_log_event(r, 'submitted', v_reason);
    v_count := v_count + 1;
  END LOOP;

  PERFORM public.notify_role(ARRAY['super_admin']::app_role[],
    'Company Absent awaiting approval',
    v_count || ' worker' || CASE WHEN v_count = 1 THEN '' ELSE 's' END || ' · '
      || to_char(p_date, 'DD Mon YYYY') || ' · ' || v_reason,
    'warning', 'labour', '/labour/company-absent', 'labour_company_absent', r.id, v_uid, v_uid);
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_review(p_id uuid, p_approve boolean, p_notes text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.labour_company_absent_requests%ROWTYPE;
  v_status text := CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
  v_notes text := NULLIF(btrim(p_notes), '');
  v_block text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to review this request.';
  END IF;
  IF NOT public.labour_company_absent_can('approve') THEN
    RAISE EXCEPTION 'Only a super admin can approve or reject Company Absent.';
  END IF;

  SELECT * INTO r FROM public.labour_company_absent_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company Absent request not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Request % is not waiting for approval (it is %).', r.request_number, r.status;
  END IF;
  IF NOT p_approve AND v_notes IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the request.';
  END IF;
  IF public.labour_company_absent_month_locked(r.absent_date) THEN
    RAISE EXCEPTION 'Labour salary for that month is locked. Unlock it before reviewing Company Absent.';
  END IF;
  -- The worker may have been given an entry (or a gate-pass absent) since the request.
  IF p_approve THEN
    IF EXISTS (SELECT 1 FROM public.labour_productivity_targets
                WHERE employee_id = r.employee_id AND target_date = r.absent_date) THEN
      RAISE EXCEPTION '% % now has a daily entry on %; reject the request instead.',
        r.employee_code, r.employee_name, to_char(r.absent_date, 'DD Mon YYYY');
    END IF;
    v_block := public.labour_gate_pass_absent_pass(r.employee_id, r.absent_date);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION '% % is already marked absent by gate pass %; reject the request instead.',
        r.employee_code, r.employee_name, v_block;
    END IF;
  END IF;

  UPDATE public.labour_company_absent_requests
     SET status = v_status, reviewed_by = v_uid,
         reviewed_by_name = public.labour_company_absent_user_name(v_uid),
         reviewed_at = now(), review_notes = v_notes
   WHERE id = p_id
  RETURNING * INTO r;

  PERFORM public.labour_company_absent_log_event(r, v_status, v_notes);
  IF r.requested_by IS NOT NULL AND r.requested_by IS DISTINCT FROM v_uid THEN
    PERFORM public.notify_user(r.requested_by,
      'Company Absent ' || v_status || ' ' || r.request_number,
      r.employee_code || ' ' || r.employee_name || ' · ' || to_char(r.absent_date, 'DD Mon YYYY')
        || COALESCE(': ' || v_notes, ''),
      CASE WHEN p_approve THEN 'success' ELSE 'warning' END,
      'labour', '/labour/company-absent', 'labour_company_absent', r.id, v_uid);
  END IF;
  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_cancel(p_id uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.labour_company_absent_requests%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to cancel this request.';
  END IF;
  SELECT * INTO r FROM public.labour_company_absent_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company Absent request not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Request % is not pending (it is %).', r.request_number, r.status;
  END IF;
  IF r.requested_by IS DISTINCT FROM v_uid AND NOT public.labour_company_absent_can('approve') THEN
    RAISE EXCEPTION 'Only the person who raised % (or a super admin) can cancel it.', r.request_number;
  END IF;

  UPDATE public.labour_company_absent_requests
     SET status = 'cancelled', reviewed_by = v_uid,
         reviewed_by_name = public.labour_company_absent_user_name(v_uid),
         reviewed_at = now(), review_notes = v_reason
   WHERE id = p_id
  RETURNING * INTO r;
  PERFORM public.labour_company_absent_log_event(r, 'cancelled', v_reason);
END;
$$;

-- Undo an approved CA (super admin). The day goes back to a plain absence.
CREATE OR REPLACE FUNCTION public.labour_company_absent_revoke(p_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.labour_company_absent_requests%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to revoke this Company Absent.';
  END IF;
  IF NOT public.labour_company_absent_can('approve') THEN
    RAISE EXCEPTION 'Only a super admin can revoke Company Absent.';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Give the reason for revoking (at least 5 characters).';
  END IF;
  SELECT * INTO r FROM public.labour_company_absent_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company Absent request not found.';
  END IF;
  IF r.status <> 'approved' THEN
    RAISE EXCEPTION 'Request % is not approved (it is %).', r.request_number, r.status;
  END IF;
  IF public.labour_company_absent_month_locked(r.absent_date) THEN
    RAISE EXCEPTION 'Labour salary for that month is locked. Unlock it before revoking Company Absent.';
  END IF;

  UPDATE public.labour_company_absent_requests
     SET status = 'revoked', reviewed_by = v_uid,
         reviewed_by_name = public.labour_company_absent_user_name(v_uid),
         reviewed_at = now(), review_notes = v_reason
   WHERE id = p_id
  RETURNING * INTO r;
  PERFORM public.labour_company_absent_log_event(r, 'revoked', v_reason);
END;
$$;

-- 4. Daily entries cannot be posted on an approved CA day ---------------------

CREATE OR REPLACE FUNCTION public.labour_company_absent_block_entry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_no text;
BEGIN
  SELECT request_number INTO v_no FROM public.labour_company_absent_requests
   WHERE employee_id = NEW.employee_id AND absent_date = NEW.target_date AND status = 'approved' LIMIT 1;
  IF v_no IS NOT NULL THEN
    RAISE EXCEPTION 'This worker is marked Company Absent (%) on that date, so no entry can be posted. A super admin must revoke it first.', v_no;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS labour_company_absent_block_entry ON public.labour_productivity_targets;
CREATE TRIGGER labour_company_absent_block_entry
  BEFORE INSERT ON public.labour_productivity_targets
  FOR EACH ROW EXECUTE FUNCTION public.labour_company_absent_block_entry();

GRANT EXECUTE ON FUNCTION
  public.labour_company_absent_can(text),
  public.labour_company_absent_candidates(date, uuid),
  public.labour_company_absent_request(uuid[], date, text),
  public.labour_company_absent_review(uuid, boolean, text),
  public.labour_company_absent_cancel(uuid, text),
  public.labour_company_absent_revoke(uuid, text)
TO anon, authenticated, service_role;
