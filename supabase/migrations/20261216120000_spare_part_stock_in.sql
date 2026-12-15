-- Spare parts stock input register.
--
-- Until now nothing recorded stock *received*: stock went up only when someone
-- edited current_stock on the Spare Parts master. spare_part_stock_in is that
-- record. Every row changes spare_parts.current_stock (like spare_part_issues
-- does in the other direction), so the master's quantity is no longer edited
-- by hand.
--
--   source = purchase         goods received from a supplier
--   source = opening_balance  stock that existed before entries were recorded
--   source = adjustment       stock-count correction; may be negative
--
-- Gate-pass returns of spare parts already add stock inside the gate-pass
-- receipt function, so they are NOT copied into this table. The register view
-- below reads them straight from gate_pass_receipt_items instead.

CREATE SEQUENCE IF NOT EXISTS public.spare_part_stock_in_seq;

CREATE TABLE IF NOT EXISTS public.spare_part_stock_in (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_number text NOT NULL UNIQUE
    DEFAULT 'SI-' || lpad(nextval('public.spare_part_stock_in_seq')::text, 6, '0'),
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  spare_part_id uuid NOT NULL REFERENCES public.spare_parts(id),
  quantity integer NOT NULL,
  unit_cost numeric(12,2),
  supplier text,
  invoice_no text,
  po_number text,
  grn_number text,
  source text NOT NULL DEFAULT 'purchase'
    CHECK (source IN ('purchase', 'opening_balance', 'adjustment')),
  remarks text,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL DEFAULT public.app_user_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spare_part_stock_in_qty_check
    CHECK (quantity > 0 OR (source = 'adjustment' AND quantity <> 0))
);

CREATE INDEX IF NOT EXISTS spare_part_stock_in_date_idx ON public.spare_part_stock_in (entry_date DESC);
CREATE INDEX IF NOT EXISTS spare_part_stock_in_part_idx ON public.spare_part_stock_in (spare_part_id);

ALTER TABLE public.spare_part_stock_in ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY "Allow all for authenticated" ON public.spare_part_stock_in
    FOR ALL USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Keep spare_parts.current_stock in step with the entries.
CREATE OR REPLACE FUNCTION public.spare_part_stock_in_apply()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.spare_parts SET current_stock = COALESCE(current_stock, 0) + NEW.quantity,
           updated_at = now() WHERE id = NEW.spare_part_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.spare_parts SET current_stock = COALESCE(current_stock, 0) - OLD.quantity,
           updated_at = now() WHERE id = OLD.spare_part_id;
  ELSE
    UPDATE public.spare_parts SET current_stock = COALESCE(current_stock, 0) - OLD.quantity,
           updated_at = now() WHERE id = OLD.spare_part_id;
    UPDATE public.spare_parts SET current_stock = COALESCE(current_stock, 0) + NEW.quantity,
           updated_at = now() WHERE id = NEW.spare_part_id;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_spare_part_stock_in_apply ON public.spare_part_stock_in;
CREATE TRIGGER trg_spare_part_stock_in_apply
  AFTER INSERT OR UPDATE OR DELETE ON public.spare_part_stock_in
  FOR EACH ROW EXECUTE FUNCTION public.spare_part_stock_in_apply();

-- Back-fill: one "opening balance" per part = everything received up to now,
-- reconstructed as  current stock + issued - returned from gate passes + sent
-- out on gate passes, dated on the day the part was created. The trigger is
-- switched off so current_stock (already correct) is not counted again.
ALTER TABLE public.spare_part_stock_in DISABLE TRIGGER trg_spare_part_stock_in_apply;

INSERT INTO public.spare_part_stock_in
  (entry_date, spare_part_id, quantity, unit_cost, source, remarks)
SELECT p.created_at::date, p.id, x.qty, p.unit_cost, 'opening_balance',
       'Reconstructed: stock on hand + issued + gate-pass net, at go-live of the stock input register'
  FROM public.spare_parts p
 CROSS JOIN LATERAL (
   SELECT GREATEST(round(
            COALESCE(p.current_stock, 0)
          + COALESCE((SELECT sum(si.quantity_issued) FROM public.spare_part_issues si
                       WHERE si.spare_part_id = p.id), 0)
          + COALESCE((SELECT sum(i.quantity) FROM public.gate_pass_items i
                        JOIN public.gate_passes g ON g.id = i.gate_pass_id
                       WHERE i.spare_part_id = p.id
                         AND g.pass_type IN ('returnable', 'job_work')
                         AND g.status IN ('out', 'partially_returned', 'returned', 'closed')), 0)
          - COALESCE((SELECT sum(ri.settled_quantity) FROM public.gate_pass_receipt_items ri
                        JOIN public.gate_pass_items i ON i.id = ri.gate_pass_item_id
                        JOIN public.gate_passes g ON g.id = i.gate_pass_id
                       WHERE i.spare_part_id = p.id AND g.pass_type = 'returnable'), 0)
          ), 0)::integer AS qty
 ) x
 WHERE x.qty > 0
   AND NOT EXISTS (SELECT 1 FROM public.spare_part_stock_in e
                    WHERE e.spare_part_id = p.id AND e.source = 'opening_balance');

ALTER TABLE public.spare_part_stock_in ENABLE TRIGGER trg_spare_part_stock_in_apply;

-- The register: every stock input, whichever way it was recorded.
-- Negative adjustments are not "input" and are left out.
CREATE OR REPLACE VIEW public.spare_part_stock_in_register
WITH (security_invoker = true) AS
SELECT 'si:' || s.id::text AS row_id,
       s.entry_date,
       s.spare_part_id,
       s.quantity::numeric AS quantity,
       s.unit_cost,
       s.supplier,
       s.invoice_no,
       s.po_number,
       s.grn_number,
       s.source,
       s.entry_number AS reference,
       s.remarks,
       s.created_at
  FROM public.spare_part_stock_in s
 WHERE s.quantity > 0
UNION ALL
SELECT 'gp:' || ri.id::text,
       r.receipt_date,
       i.spare_part_id,
       ri.settled_quantity,
       sp.unit_cost,
       g.party_name,
       NULL::text,
       NULL::text,
       NULL::text,
       'gate_pass_return',
       r.receipt_number || ' · ' || g.pass_number,
       r.remarks,
       r.created_at
  FROM public.gate_pass_receipt_items ri
  JOIN public.gate_pass_receipts r ON r.id = ri.receipt_id
  JOIN public.gate_pass_items i ON i.id = ri.gate_pass_item_id
  JOIN public.gate_passes g ON g.id = i.gate_pass_id
  JOIN public.spare_parts sp ON sp.id = i.spare_part_id
 WHERE i.spare_part_id IS NOT NULL
   AND g.pass_type = 'returnable'
   AND ri.settled_quantity > 0;

GRANT SELECT ON public.spare_part_stock_in_register TO anon, authenticated;
