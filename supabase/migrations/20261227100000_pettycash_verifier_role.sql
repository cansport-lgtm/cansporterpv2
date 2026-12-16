-- Petty Cash Verifier: second step of the petty cash daily report
-- (handler submits -> verifier verifies -> super admin approves).
-- Kept in its own migration: a new enum value cannot be used in the same transaction that adds it.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'pettycash_verifier';
