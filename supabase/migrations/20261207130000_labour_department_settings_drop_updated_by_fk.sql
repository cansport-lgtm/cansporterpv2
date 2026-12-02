-- updated_by held an app user id that is not an auth.users id, so every save violated the FK.
-- Keep the column as a plain audit field.
ALTER TABLE public.labour_department_settings DROP CONSTRAINT IF EXISTS labour_department_settings_updated_by_fkey;
