-- ============================================================================
-- Projects Daily Reporter role
-- ----------------------------------------------------------------------------
-- The one person who writes the daily work report for the whole projects team.
-- The new enum value can't be referenced in the same transaction that adds it,
-- so the tables, policies and functions are in 20261213100100.
-- ============================================================================

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'projects_daily_reporter';
