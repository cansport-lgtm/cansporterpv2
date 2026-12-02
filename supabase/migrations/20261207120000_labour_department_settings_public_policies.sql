-- Match the labour_categories convention: policies without a role restriction so the
-- app works whichever Postgres role the client session maps to (anon or authenticated).
-- Editing is restricted in the Department Master page UI.
DROP POLICY IF EXISTS "Authenticated can write labour_department_settings" ON public.labour_department_settings;
DROP POLICY IF EXISTS "Users can view labour_department_settings" ON public.labour_department_settings;
CREATE POLICY "Allow all select on labour_department_settings" ON public.labour_department_settings FOR SELECT USING (true);
CREATE POLICY "Allow all insert on labour_department_settings" ON public.labour_department_settings FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow all update on labour_department_settings" ON public.labour_department_settings FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Allow all delete on labour_department_settings" ON public.labour_department_settings FOR DELETE USING (true);
