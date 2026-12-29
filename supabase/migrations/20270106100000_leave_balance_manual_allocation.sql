-- Marks a leave quota a super admin typed in, so it is kept instead of the monthly accrual.
ALTER TABLE public.employee_leave_balances
  ADD COLUMN IF NOT EXISTS allocation_is_manual boolean NOT NULL DEFAULT false;
