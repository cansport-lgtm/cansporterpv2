-- Grades a super admin has chosen to offer on Private Label sales orders.
-- While the table is empty the order form lists every active grade (nothing is restricted yet).
CREATE TABLE IF NOT EXISTS public.private_label_order_grades (
  grade_id uuid PRIMARY KEY REFERENCES public.grades(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

ALTER TABLE public.private_label_order_grades ENABLE ROW LEVEL SECURITY;

-- App uses custom auth; the screen that edits this list is super-admin only.
CREATE POLICY "Anyone can view private label order grades"
ON public.private_label_order_grades FOR SELECT USING (true);
CREATE POLICY "Anyone can insert private label order grades"
ON public.private_label_order_grades FOR INSERT WITH CHECK (true);
CREATE POLICY "Anyone can delete private label order grades"
ON public.private_label_order_grades FOR DELETE USING (true);
