-- Per-order logo choice: none, the customer's primary logo, or a logo uploaded for this order.
ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS logo_mode text NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS logo_url text;

ALTER TABLE public.sales_orders DROP CONSTRAINT IF EXISTS sales_orders_logo_mode_check;
ALTER TABLE public.sales_orders
  ADD CONSTRAINT sales_orders_logo_mode_check CHECK (logo_mode IN ('none', 'customer', 'upload'));

COMMENT ON COLUMN public.sales_orders.logo_mode IS 'none | customer (primary customer logo) | upload (logo_url uploaded for this order)';
COMMENT ON COLUMN public.sales_orders.logo_url IS 'Logo to print on this order; a snapshot of the customer logo or the uploaded file';
