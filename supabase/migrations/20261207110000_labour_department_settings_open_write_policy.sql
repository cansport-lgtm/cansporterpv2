-- The role-restricted write policy blocked users the app treats as allowed
-- (RLS violation when toggling a department). Follow the labour module convention
-- (see labour_categories): RLS is open to authenticated users; the Department Master
-- page itself restricts who can edit.
DROP POLICY IF EXISTS "Admins can manage labour_department_settings" ON public.labour_department_settings;
CREATE POLICY "Authenticated can write labour_department_settings"
  ON public.labour_department_settings FOR ALL TO authenticated
  USING (true) WITH CHECK (true);
