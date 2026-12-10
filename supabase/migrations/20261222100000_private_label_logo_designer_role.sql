-- Logo Designer role: access limited to the Private Label "Customer Logos" portal
-- (view / upload / edit / delete logos). Route lockdown lives in src/contexts/AuthContext.tsx.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'private_label_logo_designer';
