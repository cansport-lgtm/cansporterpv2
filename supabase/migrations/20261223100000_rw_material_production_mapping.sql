-- ============================================================================
-- R&W materials → production grade mapping, for loss-vs-production analytics
-- ----------------------------------------------------------------------------
-- Rejections / wastage / leakage are booked per R&W material ("FINAL T72 PEACH"),
-- production is booked per (date, department, grade) in production_entries.
-- To show "rejected as % of produced" we need to know which grade a material is.
--
--   rw_materials.production_grade_id        production grade this material is made as
--   rw_materials.production_department_id   optional narrowing (NULL = any department)
--   rw_materials.production_conversion_factor  produced qty × factor = qty in the
--                                           material's R&W unit (default 1)
--
-- rw_produced_by_material() returns produced qty per R&W material for a period.
-- All production entries count (Draft and Posted) — it is real output either way.
-- ============================================================================

ALTER TABLE public.rw_materials
  ADD COLUMN IF NOT EXISTS production_grade_id UUID
    REFERENCES public.grades(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS production_department_id UUID
    REFERENCES public.production_departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS production_conversion_factor NUMERIC(12,6) NOT NULL DEFAULT 1
    CHECK (production_conversion_factor > 0);

COMMENT ON COLUMN public.rw_materials.production_grade_id IS
  'Production grade this material is produced as. NULL = not linked, loss % is not computed.';
COMMENT ON COLUMN public.rw_materials.production_department_id IS
  'Optional: only production in this department counts. NULL = any department.';
COMMENT ON COLUMN public.rw_materials.production_conversion_factor IS
  'produced qty (production UoM) × factor = qty in this material''s R&W unit.';

-- Two active materials may not claim the same grade+department, or the same
-- production would be counted as the base for both.
CREATE UNIQUE INDEX IF NOT EXISTS uq_rw_material_production_map
  ON public.rw_materials (
    production_grade_id,
    COALESCE(production_department_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE production_grade_id IS NOT NULL AND is_active = true;

-- Produced qty per mapped R&W material for a date range.
-- p_department (optional) limits production to that department; a material's own
-- production_department_id, when set, wins (if the two differ it yields 0).
CREATE OR REPLACE FUNCTION public.rw_produced_by_material(
  p_from date,
  p_to date,
  p_department uuid DEFAULT NULL
)
RETURNS TABLE (material_id uuid, produced_qty numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id,
         COALESCE(SUM(pe.quantity_produced), 0) * m.production_conversion_factor
    FROM public.rw_materials m
    LEFT JOIN public.production_entries pe
           ON pe.grade_id = m.production_grade_id
          AND pe.entry_date BETWEEN p_from AND p_to
          AND (m.production_department_id IS NULL OR pe.department_id = m.production_department_id)
          AND (p_department IS NULL OR pe.department_id = p_department)
   WHERE m.production_grade_id IS NOT NULL
   GROUP BY m.id, m.production_conversion_factor;
$$;

GRANT EXECUTE ON FUNCTION public.rw_produced_by_material(date, date, uuid) TO authenticated, service_role;
