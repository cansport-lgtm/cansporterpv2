-- Production Costing: add a separate Transportation cost head (factory layer).
ALTER TABLE public.production_costing_account_map
  DROP CONSTRAINT IF EXISTS production_costing_account_map_head_code_check;
ALTER TABLE public.production_costing_account_map
  ADD CONSTRAINT production_costing_account_map_head_code_check
  CHECK (head_code IN
    ('labour','staff','maintenance','general_mfg','electricity','gas','transportation',
     'marketing','selling','office','exclude'));
