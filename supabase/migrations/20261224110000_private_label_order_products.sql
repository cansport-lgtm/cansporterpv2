-- Products a super admin has chosen to offer on Private Label sales orders.
-- While the table is empty the order form lists every active product (nothing is restricted yet).
CREATE TABLE IF NOT EXISTS public.private_label_order_products (
  product_id uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

ALTER TABLE public.private_label_order_products ENABLE ROW LEVEL SECURITY;

-- App uses custom auth (same as customer_logos); the screen that edits this list is super-admin only.
CREATE POLICY "Anyone can view private label order products"
ON public.private_label_order_products FOR SELECT USING (true);
CREATE POLICY "Anyone can insert private label order products"
ON public.private_label_order_products FOR INSERT WITH CHECK (true);
CREATE POLICY "Anyone can delete private label order products"
ON public.private_label_order_products FOR DELETE USING (true);
