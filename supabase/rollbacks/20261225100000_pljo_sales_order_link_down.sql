DROP INDEX IF EXISTS public.idx_pljoi_sales_order_item;
ALTER TABLE public.private_label_job_order_items DROP COLUMN IF EXISTS sales_order_item_id;
DROP INDEX IF EXISTS public.idx_pljo_sales_order;
ALTER TABLE public.private_label_job_orders DROP COLUMN IF EXISTS sales_order_id;
