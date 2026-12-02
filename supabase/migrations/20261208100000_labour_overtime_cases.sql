-- ============================================================================
-- Labour Overtime Cases (submit → approve)
-- ----------------------------------------------------------------------------
-- The HR manager submits an overtime case for a worker on a Sunday or a public
-- holiday (nothing else is accepted). The super admin approves or rejects it.
-- Only APPROVED cases reach Labour Salary, where, for salary-based workers,
-- they first cover full-day absences and the rest is paid as overtime.
--
-- Amount = hours × hourly rate × multiplier, fixed when the case is submitted:
--   daily rate  = monthly_salary / days in the overtime month   (salary-based)
--                 per_day_wages                                  (daily wage)
--   hourly rate = daily rate / 12 hours
--   multiplier  = 1.5
-- The rate, multiplier and amount are stored on the case, so later rate or
-- setting changes never alter an existing case.
--
-- Tables are read-only to clients; writes go through SECURITY DEFINER
-- functions that check roles in the database:
--   labour_overtime_quote(employee_id, date, hours)        → jsonb (preview)
--   labour_overtime_submit(employee_id, date, hours, reason) → uuid
--   labour_overtime_review(case_id, approve, notes)          → status
--   labour_overtime_cancel(case_id, reason)                  → void
--
-- Roles: submit = super_admin, hr_manager. Approve = super_admin (who may
-- approve their own submissions).
-- Rollback: supabase/rollbacks/20261208100000_labour_overtime_cases_down.sql
-- ============================================================================

-- 1. Tables --------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.labour_overtime_case_seq;

CREATE TABLE IF NOT EXISTS public.labour_overtime_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number text NOT NULL UNIQUE
    DEFAULT 'OT-' || lpad(nextval('public.labour_overtime_case_seq')::text, 6, '0'),

  employee_id uuid REFERENCES public.labour_employees(id) ON DELETE SET NULL,
  employee_code text,
  employee_name text,
  employee_type text,

  overtime_date date NOT NULL,
  day_kind text NOT NULL CHECK (day_kind IN ('sunday', 'public_holiday')),
  holiday_name text,

  hours numeric NOT NULL CHECK (hours > 0 AND hours <= 24),
  daily_rate numeric NOT NULL,
  hourly_rate numeric NOT NULL,
  multiplier numeric NOT NULL,
  amount numeric NOT NULL,

  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),

  submitted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  submitted_by_name text,
  reviewed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_notes text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One live (pending or approved) case per worker per day.
CREATE UNIQUE INDEX IF NOT EXISTS labour_overtime_cases_one_live
  ON public.labour_overtime_cases (employee_id, overtime_date)
  WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS labour_overtime_cases_status_idx
  ON public.labour_overtime_cases (status, created_at DESC);
CREATE INDEX IF NOT EXISTS labour_overtime_cases_date_idx
  ON public.labour_overtime_cases (overtime_date, employee_id);

DROP TRIGGER IF EXISTS update_labour_overtime_cases_updated_at ON public.labour_overtime_cases;
CREATE TRIGGER update_labour_overtime_cases_updated_at
  BEFORE UPDATE ON public.labour_overtime_cases
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.labour_overtime_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.labour_overtime_cases(id) ON DELETE CASCADE,
  case_number text NOT NULL,
  event text NOT NULL CHECK (event IN ('submitted', 'approved', 'rejected', 'cancelled')),
  employee_code text,
  employee_name text,
  overtime_date date NOT NULL,
  hours numeric,
  amount numeric,
  notes text,
  acted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  acted_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS labour_overtime_log_case_idx
  ON public.labour_overtime_log (case_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['labour_overtime_cases', 'labour_overtime_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS "Read %s" ON public.%I;', t, t);
    EXECUTE format('CREATE POLICY "Read %s" ON public.%I FOR SELECT TO public USING (true);', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated;', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated, service_role;', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role;', t);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON SEQUENCE public.labour_overtime_case_seq TO anon, authenticated, service_role;

DROP TRIGGER IF EXISTS audit_row_change ON public.labour_overtime_cases;
CREATE TRIGGER audit_row_change
  AFTER INSERT OR UPDATE OR DELETE ON public.labour_overtime_cases
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('labour');

-- 2. Helpers -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.labour_overtime_can(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.gate_pass_has_any_role(CASE p_action
    WHEN 'submit'  THEN ARRAY['super_admin', 'hr_manager']
    WHEN 'approve' THEN ARRAY['super_admin']
    ELSE ARRAY[]::text[] END);
$$;

-- Overtime settings, kept in one place.
CREATE OR REPLACE FUNCTION public.labour_overtime_hours_per_day() RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT 12::numeric $$;
CREATE OR REPLACE FUNCTION public.labour_overtime_multiplier() RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT 1.5::numeric $$;

CREATE OR REPLACE FUNCTION public.labour_overtime_user_name(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT full_name FROM public.app_users WHERE id = p_user_id; $$;

-- True when the labour salary of that month is locked.
CREATE OR REPLACE FUNCTION public.labour_overtime_month_locked(p_date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.salary_locks
     WHERE module = 'labour'
       AND lock_month = extract(month FROM p_date)::int
       AND lock_year = extract(year FROM p_date)::int);
$$;

-- Price a case without saving it: raises if the day is not a Sunday or a public
-- holiday. Used by the form preview and by submit, so both always agree.
CREATE OR REPLACE FUNCTION public.labour_overtime_quote(p_employee_id uuid, p_date date, p_hours numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e public.labour_employees%ROWTYPE;
  v_kind text;
  v_holiday text;
  v_days int;
  v_daily numeric;
  v_hourly numeric;
  v_mult numeric := public.labour_overtime_multiplier();
BEGIN
  SELECT * INTO e FROM public.labour_employees WHERE id = p_employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Worker not found.';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Pick the overtime date.';
  END IF;

  SELECT name INTO v_holiday FROM public.public_holidays
   WHERE holiday_date = p_date AND is_active = true LIMIT 1;
  IF extract(dow FROM p_date) = 0 THEN
    v_kind := 'sunday';
  ELSIF FOUND THEN
    v_kind := 'public_holiday';
  ELSE
    RAISE EXCEPTION 'Overtime can only be submitted for a Sunday or a public holiday.';
  END IF;

  v_days := extract(day FROM (date_trunc('month', p_date) + interval '1 month - 1 day'))::int;
  v_daily := CASE WHEN e.employee_type = 'salary'
                  THEN COALESCE(e.monthly_salary, 0) / v_days
                  ELSE COALESCE(e.per_day_wages, 0) END;
  IF v_daily <= 0 THEN
    RAISE EXCEPTION '% has no salary or daily wage set, so overtime cannot be priced.', e.full_name;
  END IF;
  v_hourly := v_daily / public.labour_overtime_hours_per_day();

  RETURN jsonb_build_object(
    'day_kind', v_kind,
    'holiday_name', v_holiday,
    'daily_rate', round(v_daily, 2),
    'hourly_rate', round(v_hourly, 2),
    'multiplier', v_mult,
    'amount', CASE WHEN p_hours IS NULL THEN NULL ELSE round(p_hours * v_hourly * v_mult, 0) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_overtime_log_event(
  r public.labour_overtime_cases, p_event text, p_notes text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_actor uuid := public.app_user_id();
BEGIN
  INSERT INTO public.labour_overtime_log (
    case_id, case_number, event, employee_code, employee_name, overtime_date,
    hours, amount, notes, acted_by, acted_by_name)
  VALUES (
    r.id, r.case_number, p_event, r.employee_code, r.employee_name, r.overtime_date,
    r.hours, r.amount, NULLIF(btrim(p_notes), ''), v_actor, public.labour_overtime_user_name(v_actor));
END;
$$;

-- 3. Actions -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.labour_overtime_submit(
  p_employee_id uuid, p_date date, p_hours numeric, p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  e public.labour_employees%ROWTYPE;
  q jsonb;
  r public.labour_overtime_cases%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to submit overtime.';
  END IF;
  IF NOT public.labour_overtime_can('submit') THEN
    RAISE EXCEPTION 'Only the HR manager (or a super admin) can submit overtime.';
  END IF;
  IF p_hours IS NULL OR p_hours <= 0 OR p_hours > 24 THEN
    RAISE EXCEPTION 'Overtime hours must be between 0 and 24.';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Give the reason for the overtime (at least 5 characters).';
  END IF;
  IF public.labour_overtime_month_locked(p_date) THEN
    RAISE EXCEPTION 'Labour salary for that month is locked. Unlock it before submitting overtime.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.labour_overtime_cases
              WHERE employee_id = p_employee_id AND overtime_date = p_date
                AND status IN ('pending', 'approved')) THEN
    RAISE EXCEPTION 'This worker already has an overtime case for that day.';
  END IF;

  q := public.labour_overtime_quote(p_employee_id, p_date, p_hours);
  SELECT * INTO e FROM public.labour_employees WHERE id = p_employee_id;

  INSERT INTO public.labour_overtime_cases (
    employee_id, employee_code, employee_name, employee_type, overtime_date,
    day_kind, holiday_name, hours, daily_rate, hourly_rate, multiplier, amount,
    reason, submitted_by, submitted_by_name)
  VALUES (
    e.id, e.employee_code, e.full_name, e.employee_type, p_date,
    q->>'day_kind', q->>'holiday_name', p_hours,
    (q->>'daily_rate')::numeric, (q->>'hourly_rate')::numeric,
    (q->>'multiplier')::numeric, (q->>'amount')::numeric,
    v_reason, v_uid, public.labour_overtime_user_name(v_uid))
  RETURNING * INTO r;

  PERFORM public.labour_overtime_log_event(r, 'submitted', v_reason);
  PERFORM public.notify_role(ARRAY['super_admin']::app_role[],
    'Overtime awaiting approval ' || r.case_number,
    r.employee_code || ' ' || r.employee_name || ' · ' || to_char(r.overtime_date, 'DD Mon YYYY')
      || ' · ' || r.hours || ' h · Rs. ' || r.amount,
    'warning', 'labour', '/labour/overtime/approvals', 'labour_overtime_case', r.id, v_uid, v_uid);
  RETURN r.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_overtime_review(p_id uuid, p_approve boolean, p_notes text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.labour_overtime_cases%ROWTYPE;
  v_status text := CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
  v_notes text := NULLIF(btrim(p_notes), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to review this overtime case.';
  END IF;
  IF NOT public.labour_overtime_can('approve') THEN
    RAISE EXCEPTION 'Only a super admin can approve or reject overtime.';
  END IF;

  SELECT * INTO r FROM public.labour_overtime_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Overtime case not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Overtime case % is not waiting for approval (it is %).', r.case_number, r.status;
  END IF;
  IF NOT p_approve AND v_notes IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting the overtime case.';
  END IF;
  IF public.labour_overtime_month_locked(r.overtime_date) THEN
    RAISE EXCEPTION 'Labour salary for that month is locked. Unlock it before reviewing overtime.';
  END IF;

  UPDATE public.labour_overtime_cases
     SET status = v_status, reviewed_by = v_uid,
         reviewed_by_name = public.labour_overtime_user_name(v_uid),
         reviewed_at = now(), review_notes = v_notes, updated_at = now()
   WHERE id = p_id
  RETURNING * INTO r;

  PERFORM public.labour_overtime_log_event(r, v_status, v_notes);
  IF r.submitted_by IS NOT NULL AND r.submitted_by IS DISTINCT FROM v_uid THEN
    PERFORM public.notify_user(r.submitted_by,
      'Overtime ' || v_status || ' ' || r.case_number,
      r.employee_code || ' ' || r.employee_name || ' · ' || to_char(r.overtime_date, 'DD Mon YYYY')
        || COALESCE(': ' || v_notes, ''),
      CASE WHEN p_approve THEN 'success' ELSE 'warning' END,
      'labour', '/labour/overtime', 'labour_overtime_case', r.id, v_uid);
  END IF;
  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.labour_overtime_cancel(p_id uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.app_user_id();
  r public.labour_overtime_cases%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to cancel this overtime case.';
  END IF;
  SELECT * INTO r FROM public.labour_overtime_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Overtime case not found.';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'Overtime case % is not pending (it is %).', r.case_number, r.status;
  END IF;
  IF r.submitted_by IS DISTINCT FROM v_uid AND NOT public.labour_overtime_can('approve') THEN
    RAISE EXCEPTION 'Only the person who submitted % (or a super admin) can cancel it.', r.case_number;
  END IF;

  UPDATE public.labour_overtime_cases
     SET status = 'cancelled', reviewed_by = v_uid,
         reviewed_by_name = public.labour_overtime_user_name(v_uid),
         reviewed_at = now(), review_notes = v_reason, updated_at = now()
   WHERE id = p_id
  RETURNING * INTO r;
  PERFORM public.labour_overtime_log_event(r, 'cancelled', v_reason);
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.labour_overtime_quote(uuid, date, numeric),
  public.labour_overtime_submit(uuid, date, numeric, text),
  public.labour_overtime_review(uuid, boolean, text),
  public.labour_overtime_cancel(uuid, text),
  public.labour_overtime_can(text)
TO anon, authenticated, service_role;
