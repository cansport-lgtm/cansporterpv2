-- Bring 14 and 15 Dec 2026 into the petty cash report workflow (they were 'legacy').
-- The bypass flag lets this one-off change past the status guard trigger.
SELECT set_config('app.pcr_bypass', '1', true);
UPDATE public.petty_cash_fund SET report_status = 'draft'
 WHERE fund_date >= DATE '2026-12-14' AND fund_date < DATE '2026-12-16' AND report_status = 'legacy';
