-- Track who last edited a stock closing row (created_by already records who entered it).
ALTER TABLE public.consumption_stock_closing
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.app_users(id);
