-- Serialize voucher / invoice number generation.
--
-- Both generators compute "MAX(existing) + 1" with no locking. Two inserts that
-- run at the same moment (e.g. a double-submitted dispatch, whose post-save steps
-- post vouchers / create invoices concurrently) read the same MAX, pick the same
-- number, and the loser fails on the UNIQUE index. The app swallowed those
-- failures, which left DC-00651 without its AR/Sales voucher and DC-00650 without
-- its invoice (DC-00650 then carried the ledger entry for the shipment that never
-- left).
--
-- A transaction-level advisory lock per number prefix makes the second insert wait
-- until the first commits, then read the new MAX. The lock is released
-- automatically at COMMIT/ROLLBACK, and different prefixes (types / months) do not
-- block each other.

CREATE OR REPLACE FUNCTION public.generate_accounting_voucher_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  prefix TEXT;
  counter INT;
BEGIN
  IF NEW.voucher_number IS NULL OR NEW.voucher_number = '' THEN
    prefix := NEW.voucher_type::TEXT || '-' || TO_CHAR(NEW.voucher_date, 'YYYYMM');
    PERFORM pg_advisory_xact_lock(hashtext('accounting_voucher_number:' || prefix));
    SELECT COALESCE(MAX(CAST(SUBSTRING(voucher_number FROM '\d+$') AS INTEGER)), 0) + 1
      INTO counter
      FROM public.accounting_vouchers
      WHERE voucher_number LIKE prefix || '-%';
    NEW.voucher_number := prefix || '-' || LPAD(counter::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_domestic_invoice_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prefix TEXT;
  v_seq INT;
BEGIN
  IF NEW.invoice_number IS NULL OR NEW.invoice_number = '' THEN
    v_prefix := 'INV-' || TO_CHAR(COALESCE(NEW.invoice_date, CURRENT_DATE), 'YYYYMM') || '-';
    PERFORM pg_advisory_xact_lock(hashtext('domestic_invoice_number:' || v_prefix));
    SELECT COALESCE(MAX(CAST(SUBSTRING(invoice_number FROM LENGTH(v_prefix) + 1) AS INT)), 0) + 1
      INTO v_seq
    FROM public.domestic_invoices
    WHERE invoice_number LIKE v_prefix || '%';
    NEW.invoice_number := v_prefix || LPAD(v_seq::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$function$;
