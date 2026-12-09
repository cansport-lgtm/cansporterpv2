-- ============================================================================
-- Labour Company Half Day (CH): a half-day variant of Company Absent
-- ----------------------------------------------------------------------------
-- A worker works one half of the day (a half-day entry, 6 MPH) and the company
-- declares the OTHER half absent. The missing half is NOT paid: the worker is
-- paid exactly what the half-day entry pays. Only the status changes.
--
-- It rides on the Company Absent request flow (20261218100000_labour_company_absent
-- .sql): same approval (super admin only), salary-lock rule and log. Each request
-- now has a day_part:
--   full → the whole day is Company Absent        (worker has NO entry that day)
--   half → the second half is Company Absent      (worker has a half-day entry:
--          total MPH on the day is 6 or less and no full-day row)
--
-- Entry guard: an approved FULL CA blocks every entry (as before). An approved
-- HALF CA caps the day at 6 MPH: no full-day entry and no entry that would take
-- the day's total above 6, on insert or when an entry is edited.
--
-- Salary (done in the app): a CH half day does not count against the worker in
-- the "max 2 half days" attendance-allowance rule.
--
-- Rollback: supabase/rollbacks/20261219100000_labour_company_half_day_down.sql
-- ============================================================================

-- 1. Column --------------------------------------------------------------------

ALTER TABLE public.labour_company_absent_requests
  ADD COLUMN IF NOT EXISTS day_part text NOT NULL DEFAULT 'full';
ALTER TABLE public.labour_company_absent_requests
  DROP CONSTRAINT IF EXISTS labour_company_absent_day_part_check;
ALTER TABLE public.labour_company_absent_requests
  ADD CONSTRAINT labour_company_absent_day_part_check CHECK (day_part IN ('full', 'half'));

-- 2. Eligibility ---------------------------------------------------------------

DROP FUNCTION IF EXISTS public.labour_company_absent_candidates(date, uuid);
DROP FUNCTION IF EXISTS public.labour_company_absent_blocker(uuid, date);

-- Why a worker cannot be marked CA (or CH) on a date; NULL when they can.
CREATE OR REPLACE FUNCTION public.labour_company_absent_blocker(
  p_employee_id uuid, p_date date, p_day_part text DEFAULT 'full'
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e public.labour_employees%ROWTYPE;
  v_no text;
  v_mph numeric;
  v_full boolean;
  v_half boolean;
BEGIN
  SELECT * INTO e FROM public.labour_employees WHERE id = p_employee_id;
  IF NOT FOUND THEN RETURN 'worker not found'; END IF;
  IF NOT COALESCE(e.is_active, true) THEN RETURN 'worker is not active'; END IF;
  IF e.joining_date IS NOT NULL AND p_date < e.joining_date THEN RETURN 'worker had not joined yet'; END IF;
  IF extract(dow FROM p_date) = 0 THEN RETURN 'the date is a Sunday'; END IF;
  IF EXISTS (SELECT 1 FROM public.public_holidays WHERE holiday_date = p_date AND is_active = true) THEN
    RETURN 'the date is a public holiday';
  END IF;

  SELECT COALESCE(sum(mph), 0), bool_or(work_type = 'full_day'), bool_or(work_type = 'half_day')
    INTO v_mph, v_full, v_half
    FROM public.labour_productivity_targets
   WHERE employee_id = p_employee_id AND target_date = p_date;

  IF p_day_part = 'half' THEN
    IF COALESCE(v_half, false) = false OR COALESCE(v_full, false) OR v_mph > 6 THEN
      RETURN 'worker has no half-day entry on that date (a Company Half Day needs a half-day entry of 6 MPH)';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.labour_productivity_targets
                WHERE employee_id = p_employee_id AND target_date = p_date) THEN
      RETURN 'worker has a daily entry on that date (was present)';
    END IF;
  END IF;

  v_no := public.labour_gate_pass_absent_pass(p_employee_id, p_date);
  IF v_no IS NOT NULL THEN RETURN 'worker is already marked absent by gate pass ' || v_no; END IF;
  SELECT request_number INTO v_no FROM public.labour_company_absent_requests
   WHERE employee_id = p_employee_id AND absent_date = p_date AND status IN ('pending', 'approved') LIMIT 1;
  IF v_no IS NOT NULL THEN RETURN 'request ' || v_no || ' already exists for that date'; END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_company_absent_candidates(
  p_date date, p_department_id uuid DEFAULT NULL, p_day_part text DEFAULT 'full'
) RETURNS TABLE (employee_id uuid, employee_code text, full_name text, department_id uuid, department_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT le.id, le.employee_code, le.full_name, le.department_id, pd.name
    FROM public.labour_employees le
    LEFT JOIN public.production_departments pd ON pd.id = le.department_id
   WHERE COALESCE(le.is_active, true)
     AND (p_department_id IS NULL OR le.department_id = p_department_id)
     AND public.labour_company_absent_blocker(le.id, p_date, p_day_part) IS NULL
   ORDER BY pd.name NULLS LAST, le.full_name;
$$;

-- 3. Actions -------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.labour_company_absent_request(uuid[], date, text);

CREATE OR REPLACE FUNCTION public.labour_company_absent_request(
  p_employee_ids uuid[], p_date date, p_reason text, p_day_part text DEFAULT 'full'
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  v_reason text := NULLIF(btrim(p_reason), '');
  v_part text := COALESCE(NULLIF(btrim(p_day_part), ''), 'full');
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
  IF v_part NOT IN ('full', 'half') THEN
    RAISE EXCEPTION 'Day part must be full or half.';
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
    v_block := public.labour_company_absent_blocker(v_id, p_date, v_part);
    IF v_block IS NOT NULL THEN
      SELECT * INTO e FROM public.labour_employees WHERE id = v_id;
      RAISE EXCEPTION '% % cannot be marked Company %: %.', COALESCE(e.employee_code, ''), COALESCE(e.full_name, ''),
        CASE WHEN v_part = 'half' THEN 'Half Day' ELSE 'Absent' END, v_block;
    END IF;

    SELECT * INTO e FROM public.labour_employees WHERE id = v_id;
    SELECT name INTO v_dept FROM public.production_departments WHERE id = e.department_id;

    INSERT INTO public.labour_company_absent_requests (
      employee_id, employee_code, employee_name, department_id, department_name,
      absent_date, reason, day_part, requested_by, requested_by_name)
    VALUES (
      e.id, e.employee_code, e.full_name, e.department_id, v_dept,
      p_date, v_reason, v_part, v_uid, public.labour_company_absent_user_name(v_uid))
    RETURNING * INTO r;
    PERFORM public.labour_company_absent_log_event(r, 'submitted', v_reason);
    v_count := v_count + 1;
  END LOOP;

  PERFORM public.notify_role(ARRAY['super_admin']::app_role[],
    CASE WHEN v_part = 'half' THEN 'Company Half Day awaiting approval' ELSE 'Company Absent awaiting approval' END,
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
  v_mph numeric;
  v_full boolean;
  v_half boolean;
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
  -- The worker's entries may have changed since the request was raised.
  IF p_approve THEN
    SELECT COALESCE(sum(mph), 0), bool_or(work_type = 'full_day'), bool_or(work_type = 'half_day')
      INTO v_mph, v_full, v_half
      FROM public.labour_productivity_targets
     WHERE employee_id = r.employee_id AND target_date = r.absent_date;
    IF r.day_part = 'half' THEN
      IF COALESCE(v_half, false) = false OR COALESCE(v_full, false) OR v_mph > 6 THEN
        RAISE EXCEPTION '% % no longer has a half-day entry on %; reject the request instead.',
          r.employee_code, r.employee_name, to_char(r.absent_date, 'DD Mon YYYY');
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.labour_productivity_targets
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
      CASE WHEN r.day_part = 'half' THEN 'Company Half Day ' ELSE 'Company Absent ' END || v_status || ' ' || r.request_number,
      r.employee_code || ' ' || r.employee_name || ' · ' || to_char(r.absent_date, 'DD Mon YYYY')
        || COALESCE(': ' || v_notes, ''),
      CASE WHEN p_approve THEN 'success' ELSE 'warning' END,
      'labour', '/labour/company-absent', 'labour_company_absent', r.id, v_uid);
  END IF;
  RETURN v_status;
END;
$$;

-- 4. Entry guard ---------------------------------------------------------------
-- Full CA: no entry at all. Half CA: the day stays within 6 MPH and never a full day.
-- Runs on insert and when an entry's work type / MPH / worker / date is edited.

CREATE OR REPLACE FUNCTION public.labour_company_absent_block_entry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r public.labour_company_absent_requests%ROWTYPE;
  v_others numeric;
BEGIN
  SELECT * INTO r FROM public.labour_company_absent_requests
   WHERE employee_id = NEW.employee_id AND absent_date = NEW.target_date AND status = 'approved' LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF r.day_part = 'half' THEN
    SELECT COALESCE(sum(mph), 0) INTO v_others FROM public.labour_productivity_targets
     WHERE employee_id = NEW.employee_id AND target_date = NEW.target_date AND id <> NEW.id;
    IF NEW.work_type = 'full_day' OR v_others + COALESCE(NEW.mph, 0) > 6 THEN
      RAISE EXCEPTION 'This worker has a Company Half Day (%) on that date, so the day is limited to a half day (6 MPH). A super admin must revoke it first.', r.request_number;
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'This worker is marked Company Absent (%) on that date, so no entry can be posted. A super admin must revoke it first.', r.request_number;
END;
$$;

DROP TRIGGER IF EXISTS labour_company_absent_block_entry ON public.labour_productivity_targets;
CREATE TRIGGER labour_company_absent_block_entry
  BEFORE INSERT ON public.labour_productivity_targets
  FOR EACH ROW EXECUTE FUNCTION public.labour_company_absent_block_entry();

DROP TRIGGER IF EXISTS labour_company_absent_block_entry_update ON public.labour_productivity_targets;
CREATE TRIGGER labour_company_absent_block_entry_update
  BEFORE UPDATE OF work_type, mph, employee_id, target_date ON public.labour_productivity_targets
  FOR EACH ROW EXECUTE FUNCTION public.labour_company_absent_block_entry();

GRANT EXECUTE ON FUNCTION
  public.labour_company_absent_candidates(date, uuid, text),
  public.labour_company_absent_request(uuid[], date, text, text),
  public.labour_company_absent_review(uuid, boolean, text)
TO anon, authenticated, service_role;
