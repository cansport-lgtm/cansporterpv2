-- Rejection/leakage rows reference either rw_materials.id or (legacy) hp_materials.id.
-- Return hp_material_id too so the analytics page can match production to both.
DROP FUNCTION IF EXISTS public.rw_produced_by_material(date, date, uuid);

CREATE OR REPLACE FUNCTION public.rw_produced_by_material(
  p_from date,
  p_to date,
  p_department uuid DEFAULT NULL
)
RETURNS TABLE (material_id uuid, hp_material_id uuid, produced_qty numeric, grade_key text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id,
         m.hp_material_id,
         COALESCE(SUM(pe.quantity_produced), 0) * m.production_conversion_factor,
         m.production_grade_id::text || '|' || COALESCE(m.production_department_id::text, '') || '|' || m.production_conversion_factor::text
    FROM public.rw_materials m
    LEFT JOIN public.production_entries pe
           ON pe.grade_id = m.production_grade_id
          AND pe.entry_date BETWEEN p_from AND p_to
          AND (m.production_department_id IS NULL OR pe.department_id = m.production_department_id)
          AND (p_department IS NULL OR pe.department_id = p_department)
   WHERE m.production_grade_id IS NOT NULL
   GROUP BY m.id, m.hp_material_id, m.production_conversion_factor, m.production_grade_id, m.production_department_id;
$$;

GRANT EXECUTE ON FUNCTION public.rw_produced_by_material(date, date, uuid) TO authenticated, service_role;
