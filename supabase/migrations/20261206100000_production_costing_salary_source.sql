-- Production Costing: take Labour and Staff cost from the salary modules (by
-- salary month) instead of ledger posting dates, because salary for a month is
-- paid and posted the following month.
--  * salary_locks.total_gross_salary: HR lock saved only net payable (after
--    advance/loan deductions); gross is the real cost to the company.
--  * app_settings 'production_costing_sources': per-head source (module|ledger).
ALTER TABLE public.salary_locks
  ADD COLUMN IF NOT EXISTS total_gross_salary numeric;

INSERT INTO public.app_settings (key, value, description) VALUES
  ('production_costing_sources', '{"labour":"module","staff":"module"}'::jsonb,
   'Production Costing: source of the Labour and Staff heads. module = locked salary module (by salary month), ledger = mapped ledger accounts (by posting date).')
ON CONFLICT (key) DO NOTHING;
