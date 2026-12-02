-- Labour Productivity: choose which departments appear in Daily Entry.
CREATE TABLE IF NOT EXISTS public.labour_department_settings (
  department_id UUID PRIMARY KEY REFERENCES public.production_departments(id) ON DELETE CASCADE,
  show_in_daily_entry BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.labour_department_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view labour_department_settings"
  ON public.labour_department_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins can manage labour_department_settings"
  ON public.labour_department_settings FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'super_admin') OR public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'manager'))
  WITH CHECK (public.has_role(auth.uid(), 'super_admin') OR public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'manager'));

-- Existing departments stay visible (default ON).
INSERT INTO public.labour_department_settings (department_id, show_in_daily_entry)
SELECT id, true FROM public.production_departments
ON CONFLICT (department_id) DO NOTHING;
