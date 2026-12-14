-- Ensure the customer-logos storage bucket exists (used for per-order uploaded logos).
-- Fixes "Bucket not found" when saving an order with "Upload logo".
INSERT INTO storage.buckets (id, name, public)
VALUES ('customer-logos', 'customer-logos', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "customer_logos_storage_read" ON storage.objects;
CREATE POLICY "customer_logos_storage_read" ON storage.objects FOR SELECT
  USING (bucket_id = 'customer-logos');
DROP POLICY IF EXISTS "customer_logos_storage_insert" ON storage.objects;
CREATE POLICY "customer_logos_storage_insert" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'customer-logos');
DROP POLICY IF EXISTS "customer_logos_storage_update" ON storage.objects;
CREATE POLICY "customer_logos_storage_update" ON storage.objects FOR UPDATE
  USING (bucket_id = 'customer-logos');
DROP POLICY IF EXISTS "customer_logos_storage_delete" ON storage.objects;
CREATE POLICY "customer_logos_storage_delete" ON storage.objects FOR DELETE
  USING (bucket_id = 'customer-logos');
