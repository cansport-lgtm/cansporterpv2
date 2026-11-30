-- Production Costing (report only): tag the ledger expense accounts that are
-- factory overhead. The costing report reads actual postings of tagged accounts.
-- Untagged accounts are never part of ball cost. No data is changed.
ALTER TABLE public.accounting_chart_of_accounts
  ADD COLUMN IF NOT EXISTS costing_pool text;

ALTER TABLE public.accounting_chart_of_accounts
  DROP CONSTRAINT IF EXISTS accounting_coa_costing_pool_check;
ALTER TABLE public.accounting_chart_of_accounts
  ADD CONSTRAINT accounting_coa_costing_pool_check
  CHECK (costing_pool IS NULL OR costing_pool IN ('factory_overhead'));

COMMENT ON COLUMN public.accounting_chart_of_accounts.costing_pool IS
  'Production Costing report: factory_overhead = included in cost per ball. NULL = not part of production cost.';
