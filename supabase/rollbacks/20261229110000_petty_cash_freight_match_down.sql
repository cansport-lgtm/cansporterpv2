-- Rollback of 20261229110000_petty_cash_freight_match.sql.
-- Vouchers already matched stay paid and linked; only the match marker and the functions go.
DROP FUNCTION IF EXISTS public.petty_cash_unmatch_freight(uuid);
DROP FUNCTION IF EXISTS public.petty_cash_match_freight(uuid, uuid[]);
ALTER TABLE public.gate_pass_freight_vouchers
  DROP COLUMN IF EXISTS petty_cash_matched_by,
  DROP COLUMN IF EXISTS petty_cash_matched_at;
-- petty_cash_release_freight keeps referencing the dropped columns: restore the 20261229100000 version.
CREATE OR REPLACE FUNCTION public.petty_cash_release_freight(p_entry_id uuid, p_entry_number text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v public.gate_pass_freight_vouchers%ROWTYPE;
BEGIN
  FOR v IN SELECT * FROM public.gate_pass_freight_vouchers
            WHERE petty_cash_entry_id = p_entry_id AND status = 'paid' FOR UPDATE LOOP
    UPDATE public.gate_pass_freight_vouchers
       SET status = 'unpaid', paid_date = NULL, paid_at = NULL, paid_by = NULL, paid_amount = NULL,
           paid_photo_path = NULL, paid_remark = NULL, statement_id = NULL, petty_cash_entry_id = NULL,
           updated_at = now()
     WHERE id = v.id;
    PERFORM public.gate_pass_freight_voucher_log(v.id, 'unpaid',
      'Back to unpaid: petty cash entry ' || COALESCE(p_entry_number, '') || ' ' || p_reason);
    IF v.gate_pass_id IS NOT NULL THEN
      PERFORM public.gate_pass_log(v.gate_pass_id, 'freight_unpaid',
        v.voucher_number || ' back to unpaid (petty cash entry ' || COALESCE(p_entry_number, '') || ' ' || p_reason || ')');
    END IF;
  END LOOP;
END;
$$;
