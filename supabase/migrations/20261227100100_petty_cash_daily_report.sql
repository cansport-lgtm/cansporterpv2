-- ============================================================================
-- Petty Cash Daily Report: Submit -> Verify -> Approve
-- ----------------------------------------------------------------------------
-- One report per fund day (petty_cash_fund, UNIQUE fund_date).
--
--   draft ──submit──▶ submitted ──verify──▶ verified ──approve──▶ approved
--   (handler)         (pettycash_verifier)   (super_admin)
--                          └── return ──▶ returned (fund re-opened, handler fixes + re-submits)
--
-- 'legacy' = days before the workflow started (2026-12-16); they keep the old
-- per-entry behaviour and are never tracked.
--
-- All transitions go through pcr_* SECURITY DEFINER functions which check the
-- role AND the current status, so the order cannot be skipped. Maker-checker:
-- verifier != submitter, approver != verifier and != submitter.
-- Triggers lock the day's entries once submitted/verified/approved.
-- ============================================================================

ALTER TABLE public.petty_cash_fund
  ADD COLUMN IF NOT EXISTS report_status  TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS submitted_by   UUID REFERENCES public.app_users(id),
  ADD COLUMN IF NOT EXISTS submitted_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by    UUID REFERENCES public.app_users(id),
  ADD COLUMN IF NOT EXISTS verified_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verify_remarks TEXT,
  ADD COLUMN IF NOT EXISTS approved_by    UUID REFERENCES public.app_users(id),
  ADD COLUMN IF NOT EXISTS approved_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approve_remarks TEXT,
  ADD COLUMN IF NOT EXISTS returned_by    UUID REFERENCES public.app_users(id),
  ADD COLUMN IF NOT EXISTS returned_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS return_remarks TEXT;

ALTER TABLE public.petty_cash_fund
  DROP CONSTRAINT IF EXISTS petty_cash_fund_report_status_chk;
ALTER TABLE public.petty_cash_fund
  ADD CONSTRAINT petty_cash_fund_report_status_chk
  CHECK (report_status IN ('draft','submitted','verified','approved','returned','legacy'));

-- Everything before the workflow starts keeps the old behaviour.
UPDATE public.petty_cash_fund SET report_status = 'legacy' WHERE fund_date < DATE '2026-12-16';

CREATE INDEX IF NOT EXISTS idx_petty_cash_fund_report_status ON public.petty_cash_fund(report_status);

-- Audit trail: one row per action.
CREATE TABLE IF NOT EXISTS public.petty_cash_report_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id     UUID NOT NULL REFERENCES public.petty_cash_fund(id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('submit','verify','approve','return')),
  from_status TEXT,
  to_status   TEXT,
  actor_id    UUID REFERENCES public.app_users(id),
  actor_role  TEXT,
  remarks     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcr_log_fund ON public.petty_cash_report_log(fund_id, created_at);
ALTER TABLE public.petty_cash_report_log ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- Role helpers
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_can_submit() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(public.app_user_id(), 'super_admin'::app_role)
      OR public.has_role(public.app_user_id(), 'pettycash_handler'::app_role)
      OR public.has_role(public.app_user_id(), 'expenses_manager'::app_role)
      OR public.has_role(public.app_user_id(), 'expenses_officer'::app_role)
$$;

CREATE OR REPLACE FUNCTION public.pcr_can_verify() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(public.app_user_id(), 'pettycash_verifier'::app_role)
$$;

CREATE OR REPLACE FUNCTION public.pcr_can_read() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.pcr_can_submit() OR public.pcr_can_verify()
      OR public.has_role(public.app_user_id(), 'expenses_viewer'::app_role)
$$;

CREATE POLICY "Report readers can view petty cash report log"
  ON public.petty_cash_report_log FOR SELECT USING (public.pcr_can_read());

-- ------------------------------------------------------------
-- Locks: once submitted / verified / approved the day cannot be edited, except
-- by the pcr_* functions (they set app.pcr_bypass for their own transaction).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_guard_fund() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('app.pcr_bypass', true) = '1' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.report_status <> 'draft' THEN
      RAISE EXCEPTION 'A new petty cash day must start as a draft';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.report_status IN ('submitted','verified','approved') THEN
    RAISE EXCEPTION 'This petty cash day is % and locked. Ask for it to be returned to make changes.', OLD.report_status;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.report_status IS DISTINCT FROM OLD.report_status
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.verified_by IS DISTINCT FROM OLD.verified_by OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    RAISE EXCEPTION 'Report status can only be changed by submitting, verifying, approving or returning the report';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pcr_guard_fund_trg ON public.petty_cash_fund;
CREATE TRIGGER pcr_guard_fund_trg BEFORE INSERT OR UPDATE OR DELETE ON public.petty_cash_fund
  FOR EACH ROW EXECUTE FUNCTION public.pcr_guard_fund();

CREATE OR REPLACE FUNCTION public.pcr_guard_entries() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_status text;
BEGIN
  IF current_setting('app.pcr_bypass', true) = '1' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP IN ('UPDATE','DELETE') AND OLD.fund_id IS NOT NULL THEN
    SELECT report_status INTO v_status FROM public.petty_cash_fund WHERE id = OLD.fund_id;
    IF v_status IN ('submitted','verified','approved') THEN
      RAISE EXCEPTION 'This petty cash day is % and locked. Entries cannot be changed.', v_status;
    END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') AND NEW.fund_id IS NOT NULL THEN
    SELECT report_status INTO v_status FROM public.petty_cash_fund WHERE id = NEW.fund_id;
    IF v_status IN ('submitted','verified','approved') THEN
      RAISE EXCEPTION 'This petty cash day is % and locked. Entries cannot be changed.', v_status;
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS pcr_guard_entries_trg ON public.petty_cash_entries;
CREATE TRIGGER pcr_guard_entries_trg BEFORE INSERT OR UPDATE OR DELETE ON public.petty_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.pcr_guard_entries();

-- ------------------------------------------------------------
-- pcr_submit: handler sends a CLOSED day for verification
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_submit(p_fund_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := public.app_user_id();
  f public.petty_cash_fund%ROWTYPE;
  v_n int;
  v_uncat int;
BEGIN
  IF NOT public.pcr_can_submit() THEN RAISE EXCEPTION 'Not allowed to submit the petty cash report'; END IF;
  SELECT * INTO f FROM public.petty_cash_fund WHERE id = p_fund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Petty cash day not found'; END IF;
  IF f.report_status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'This report is already %', f.report_status;
  END IF;
  IF f.fund_date > (now() AT TIME ZONE 'Asia/Karachi')::date THEN
    RAISE EXCEPTION 'Cannot submit a future day';
  END IF;
  IF f.status <> 'closed' THEN RAISE EXCEPTION 'Close the day before submitting the report'; END IF;

  SELECT count(*), count(*) FILTER (WHERE entry_type = 'expense' AND category_id IS NULL)
    INTO v_n, v_uncat FROM public.petty_cash_entries WHERE fund_id = p_fund_id;
  IF v_n = 0 THEN RAISE EXCEPTION 'Add at least one entry before submitting'; END IF;
  IF v_uncat > 0 THEN RAISE EXCEPTION '% expense entr% missing a category', v_uncat, CASE WHEN v_uncat = 1 THEN 'y is' ELSE 'ies are' END; END IF;

  PERFORM set_config('app.pcr_bypass', '1', true);
  UPDATE public.petty_cash_fund SET
    report_status = 'submitted', submitted_by = v_user, submitted_at = now(),
    verified_by = NULL, verified_at = NULL, verify_remarks = NULL,
    approved_by = NULL, approved_at = NULL, approve_remarks = NULL,
    return_remarks = NULL
  WHERE id = p_fund_id;
  INSERT INTO public.petty_cash_report_log (fund_id, action, from_status, to_status, actor_id, actor_role)
    VALUES (p_fund_id, 'submit', f.report_status, 'submitted', v_user, 'handler');
END $$;

-- ------------------------------------------------------------
-- pcr_verify: verifier checks the submitted day
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_verify(p_fund_id uuid, p_remarks text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := public.app_user_id();
  f public.petty_cash_fund%ROWTYPE;
BEGIN
  IF NOT public.pcr_can_verify() THEN RAISE EXCEPTION 'Only a petty cash verifier can verify the report'; END IF;
  SELECT * INTO f FROM public.petty_cash_fund WHERE id = p_fund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Petty cash day not found'; END IF;
  IF f.report_status <> 'submitted' THEN RAISE EXCEPTION 'Only a submitted report can be verified (this one is %)', f.report_status; END IF;
  IF f.submitted_by = v_user THEN RAISE EXCEPTION 'You submitted this report, so someone else must verify it'; END IF;

  PERFORM set_config('app.pcr_bypass', '1', true);
  UPDATE public.petty_cash_fund SET
    report_status = 'verified', verified_by = v_user, verified_at = now(),
    verify_remarks = NULLIF(btrim(p_remarks), '')
  WHERE id = p_fund_id;
  INSERT INTO public.petty_cash_report_log (fund_id, action, from_status, to_status, actor_id, actor_role, remarks)
    VALUES (p_fund_id, 'verify', 'submitted', 'verified', v_user, 'verifier', NULLIF(btrim(p_remarks), ''));
END $$;

-- ------------------------------------------------------------
-- pcr_approve: super admin gives the final approval; expense entries become approved
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_approve(p_fund_id uuid, p_remarks text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := public.app_user_id();
  f public.petty_cash_fund%ROWTYPE;
BEGIN
  IF NOT public.has_role(v_user, 'super_admin'::app_role) THEN RAISE EXCEPTION 'Only a super admin can approve the report'; END IF;
  SELECT * INTO f FROM public.petty_cash_fund WHERE id = p_fund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Petty cash day not found'; END IF;
  IF f.report_status <> 'verified' THEN RAISE EXCEPTION 'Only a verified report can be approved (this one is %)', f.report_status; END IF;
  IF f.verified_by = v_user OR f.submitted_by = v_user THEN
    RAISE EXCEPTION 'You took part in this report earlier, so it cannot be approved by you';
  END IF;

  PERFORM set_config('app.pcr_bypass', '1', true);
  UPDATE public.petty_cash_entries
     SET approval_status = 'approved', approved_by = v_user, approved_at = now()
   WHERE fund_id = p_fund_id AND entry_type = 'expense' AND approval_status = 'pending';
  UPDATE public.petty_cash_fund SET
    report_status = 'approved', approved_by = v_user, approved_at = now(),
    approve_remarks = NULLIF(btrim(p_remarks), '')
  WHERE id = p_fund_id;
  INSERT INTO public.petty_cash_report_log (fund_id, action, from_status, to_status, actor_id, actor_role, remarks)
    VALUES (p_fund_id, 'approve', 'verified', 'approved', v_user, 'super_admin', NULLIF(btrim(p_remarks), ''));
END $$;

-- ------------------------------------------------------------
-- pcr_return: send back to the handler (remarks required). The day is re-opened.
--   submitted -> verifier or super admin;  verified -> super admin
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_return(p_fund_id uuid, p_remarks text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_admin boolean := public.has_role(public.app_user_id(), 'super_admin'::app_role);
  f public.petty_cash_fund%ROWTYPE;
BEGIN
  IF NULLIF(btrim(p_remarks), '') IS NULL THEN RAISE EXCEPTION 'Enter remarks explaining what to fix'; END IF;
  SELECT * INTO f FROM public.petty_cash_fund WHERE id = p_fund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Petty cash day not found'; END IF;
  IF f.report_status = 'submitted' THEN
    IF NOT (v_admin OR public.pcr_can_verify()) THEN RAISE EXCEPTION 'Not allowed to return this report'; END IF;
  ELSIF f.report_status = 'verified' THEN
    IF NOT v_admin THEN RAISE EXCEPTION 'Only a super admin can return a verified report'; END IF;
  ELSE
    RAISE EXCEPTION 'Only a submitted or verified report can be returned (this one is %)', f.report_status;
  END IF;

  PERFORM set_config('app.pcr_bypass', '1', true);
  UPDATE public.petty_cash_fund SET
    report_status = 'returned', status = 'open', closed_by = NULL, closed_at = NULL,
    returned_by = v_user, returned_at = now(), return_remarks = btrim(p_remarks),
    verified_by = NULL, verified_at = NULL, verify_remarks = NULL
  WHERE id = p_fund_id;
  INSERT INTO public.petty_cash_report_log (fund_id, action, from_status, to_status, actor_id, actor_role, remarks)
    VALUES (p_fund_id, 'return', f.report_status, 'returned', v_user, CASE WHEN v_admin THEN 'super_admin' ELSE 'verifier' END, btrim(p_remarks));
END $$;

-- ------------------------------------------------------------
-- pcr_days: one row per calendar day (dashboard submission card + pipeline)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pcr_days(p_from date, p_to date)
RETURNS TABLE (
  report_date date, is_active boolean, report_status text,
  submitted_at timestamptz, verified_at timestamptz, approved_at timestamptz,
  total_expenses numeric, total_receipts numeric, entry_count integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT g::date,
         COALESCE(x.n, 0) > 0,
         COALESCE(f.report_status, 'none'),
         f.submitted_at, f.verified_at, f.approved_at,
         COALESCE(x.exp, 0), COALESCE(x.rec, 0), COALESCE(x.n, 0)::int
    FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
    LEFT JOIN public.petty_cash_fund f ON f.fund_date = g::date
    LEFT JOIN LATERAL (
      SELECT count(*) AS n,
             sum(amount) FILTER (WHERE entry_type = 'expense') AS exp,
             sum(amount) FILTER (WHERE entry_type <> 'expense') AS rec
        FROM public.petty_cash_entries e WHERE e.fund_id = f.id
    ) x ON true
   WHERE public.pcr_can_read() OR public.has_role(public.app_user_id(), 'super_admin'::app_role)
$$;

REVOKE ALL ON FUNCTION public.pcr_submit(uuid), public.pcr_verify(uuid, text), public.pcr_approve(uuid, text), public.pcr_return(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.pcr_submit(uuid), public.pcr_verify(uuid, text), public.pcr_approve(uuid, text), public.pcr_return(uuid, text),
  public.pcr_days(date, date), public.pcr_can_submit(), public.pcr_can_verify(), public.pcr_can_read()
TO anon, authenticated, service_role;
