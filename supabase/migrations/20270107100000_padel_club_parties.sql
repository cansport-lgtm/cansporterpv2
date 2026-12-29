-- Padel clubs are dealt with directly by the company. Tick them on the party
-- so the Receivables & Payables report can total them separately.
ALTER TABLE public.accounting_parties
  ADD COLUMN IF NOT EXISTS is_padel_club boolean NOT NULL DEFAULT false;

-- Starting list, confirmed from the report mockup. Edit later in
-- Accounting -> Parties.
UPDATE public.accounting_parties
SET is_padel_club = true
WHERE party_type = 'customer'
  AND btrim(name) IN (
    'Abdullah Padel', 'Power Padel Arena', 'Nexus Padel Club', 'Padel Club',
    'Flo Padel', 'Maidan Padel', 'shoaib ahmad padel', 'Match Point Padel',
    '160A Padel Club', 'Hassan Padel', 'Padel Gardens'
  );
