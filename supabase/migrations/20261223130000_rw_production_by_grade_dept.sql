-- Raw production per (grade, department) for a period — base for the grade-wise
-- loss summary on Rejections Analytics. Unit conversion (bags → pcs) is applied
-- by the page using the R&W material mapping's conversion factor.
CREATE OR REPLACE FUNCTION public.rw_production_by_grade_dept(
  p_from date,
  p_to date,
  p_department uuid DEFAULT NULL
)
RETURNS TABLE (grade_id uuid, department_id uuid, produced_qty numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pe.grade_id, pe.department_id, SUM(pe.quantity_produced)
    FROM public.production_entries pe
   WHERE pe.entry_date BETWEEN p_from AND p_to
     AND (p_department IS NULL OR pe.department_id = p_department)
   GROUP BY pe.grade_id, pe.department_id;
$$;

GRANT EXECUTE ON FUNCTION public.rw_production_by_grade_dept(date, date, uuid) TO authenticated, service_role;
