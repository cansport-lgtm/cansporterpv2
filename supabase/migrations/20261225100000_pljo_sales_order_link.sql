-- ============================================================
-- Link a Private Label Job Order to the sales order it was taken from.
--   private_label_job_orders.sales_order_id          (optional)
--   private_label_job_order_items.sales_order_item_id (optional, per line)
-- Deleting a sales order / line never deletes the job order (SET NULL).
-- Rollback: supabase/rollbacks/20261225100000_pljo_sales_order_link_down.sql
-- ============================================================
ALTER TABLE public.private_label_job_orders
  ADD COLUMN IF NOT EXISTS sales_order_id uuid REFERENCES public.sales_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pljo_sales_order ON public.private_label_job_orders(sales_order_id);

ALTER TABLE public.private_label_job_order_items
  ADD COLUMN IF NOT EXISTS sales_order_item_id uuid REFERENCES public.sales_order_items(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pljoi_sales_order_item ON public.private_label_job_order_items(sales_order_item_id);
