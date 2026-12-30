-- Role that writes and submits the Daily Padel Report.
-- A new enum value can't be used in the transaction that adds it, so the
-- tables and functions are in 20270110100100.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'padel_report_officer';
