-- Production Costing: map each ledger expense account to a costing head
-- (maintenance, general manufacturing, electricity, gas, marketing, selling,
-- office) or to 'exclude'. Report only: nothing here posts or changes vouchers.
-- Labour and staff heads come from the salary modules, not from this map.
-- Supersedes accounting_chart_of_accounts.costing_pool (left in place, unused).
CREATE TABLE IF NOT EXISTS public.production_costing_account_map (
  account_id uuid PRIMARY KEY REFERENCES public.accounting_chart_of_accounts(id) ON DELETE CASCADE,
  head_code  text NOT NULL CHECK (head_code IN
    ('maintenance','general_mfg','electricity','gas','marketing','selling','office','exclude')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.production_costing_account_map ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all on production_costing_account_map" ON public.production_costing_account_map;
CREATE POLICY "Allow all on production_costing_account_map"
  ON public.production_costing_account_map FOR ALL USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_costing_account_map TO anon, authenticated, service_role;
