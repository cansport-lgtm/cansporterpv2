-- Rollback of 20270104100000_sample_receipts.sql.
-- Deletes every sample / document receipt. Their freight vouchers stay (they
-- may be paid and in petty cash) but lose the link to the receipt.

BEGIN;

DROP FUNCTION IF EXISTS public.sample_receipt_save(jsonb);
DROP FUNCTION IF EXISTS public.sample_receipt_cancel(uuid, text);

ALTER TABLE public.gate_pass_freight_vouchers
  DROP COLUMN IF EXISTS sample_receipt_id,
  DROP COLUMN IF EXISTS sample_receipt_number;

DROP TABLE IF EXISTS public.sample_receipt_items;
DROP TABLE IF EXISTS public.sample_receipts;
DROP SEQUENCE IF EXISTS public.sample_receipt_seq;

COMMIT;
