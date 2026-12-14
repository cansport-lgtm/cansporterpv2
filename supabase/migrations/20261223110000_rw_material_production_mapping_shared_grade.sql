-- Several R&W materials legitimately share one production grade (e.g. JORR NP72
-- and FINAL NP colours are all grade NP), so drop the one-material-per-grade rule.
-- rw_produced_by_material now also returns grade_key so the overall % can count a
-- shared grade's production once.
DROP INDEX IF EXISTS public.uq_rw_material_production_map;

DROP FUNCTION IF EXISTS public.rw_produced_by_material(date, date, uuid);

CREATE OR REPLACE FUNCTION public.rw_produced_by_material(
  p_from date,
  p_to date,
  p_department uuid DEFAULT NULL
)
RETURNS TABLE (material_id uuid, produced_qty numeric, grade_key text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id,
         COALESCE(SUM(pe.quantity_produced), 0) * m.production_conversion_factor,
         m.production_grade_id::text || '|' || COALESCE(m.production_department_id::text, '') || '|' || m.production_conversion_factor::text
    FROM public.rw_materials m
    LEFT JOIN public.production_entries pe
           ON pe.grade_id = m.production_grade_id
          AND pe.entry_date BETWEEN p_from AND p_to
          AND (m.production_department_id IS NULL OR pe.department_id = m.production_department_id)
          AND (p_department IS NULL OR pe.department_id = p_department)
   WHERE m.production_grade_id IS NOT NULL
   GROUP BY m.id, m.production_conversion_factor, m.production_grade_id, m.production_department_id;
$$;

GRANT EXECUTE ON FUNCTION public.rw_produced_by_material(date, date, uuid) TO authenticated, service_role;
