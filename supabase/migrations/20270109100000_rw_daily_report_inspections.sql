-- R&W daily report: QA inspection target KPIs for the report date (all processes and key processes).
-- They are part of the report figures, so they freeze with them on submit.

-- A process's target is the one set for the date, else the latest one set before it.
-- As on the QA target dashboard, only active processes are counted.
CREATE OR REPLACE FUNCTION public.rw_daily_report_inspections(p_date date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH tgt AS (
    SELECT DISTINCT ON (process_id) process_id, target_count
      FROM public.qa_inspection_targets
     WHERE target_date <= p_date
     ORDER BY process_id, target_date DESC
  ),
  done AS (
    SELECT process_id, count(*) AS n FROM public.qa_inspections WHERE inspection_date = p_date GROUP BY process_id
  ),
  p AS (
    SELECT q.code, q.name, k.process_id IS NOT NULL AS is_key,
           COALESCE(tgt.target_count, 0) AS target, COALESCE(done.n, 0) AS done
      FROM public.qa_processes q
      LEFT JOIN public.qa_key_processes k ON k.process_id = q.id
      LEFT JOIN tgt ON tgt.process_id = q.id
      LEFT JOIN done ON done.process_id = q.id
     WHERE q.is_active
  )
  SELECT jsonb_build_object(
    'all', (SELECT jsonb_build_object('target', COALESCE(sum(target), 0), 'done', COALESCE(sum(done), 0),
                                      'behind', count(*) FILTER (WHERE done < target)) FROM p),
    'key', (SELECT jsonb_build_object('target', COALESCE(sum(target), 0), 'done', COALESCE(sum(done), 0),
                                      'behind', count(*) FILTER (WHERE done < target)) FROM p WHERE is_key),
    'key_behind', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'target', target, 'done', done)
                                             ORDER BY target - done DESC, code)
                              FROM p WHERE is_key AND done < target), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.rw_daily_report_inspections(date) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rw_daily_report_figures(p_date date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH u AS (
    SELECT 'rejection'::text AS kind, entry_date, department_id, reason_id, material_id,
           COALESCE(grade_id, (SELECT p.grade_id FROM public.products p WHERE p.id = rw_rejections.product_id)) AS grade_id,
           COALESCE(rejected_qty, 0) AS qty, COALESCE(total_cost, 0) AS cost
      FROM public.rw_rejections WHERE entry_date BETWEEN p_date - 6 AND p_date
    UNION ALL
    SELECT 'wastage', entry_date, department_id, reason_id, material_id, grade_id,
           COALESCE(wasted_qty, 0), COALESCE(total_cost, 0)
      FROM public.rw_wastages WHERE entry_date BETWEEN p_date - 6 AND p_date
    UNION ALL
    SELECT 'leakage', entry_date, department_id, reason_id, material_id, grade_id,
           COALESCE(leaked_qty, 0), COALESCE(total_cost, 0)
      FROM public.rw_leakages WHERE entry_date BETWEEN p_date - 6 AND p_date
  ),
  t AS (SELECT * FROM u WHERE entry_date = p_date),
  kinds AS (
    SELECT k.kind, COALESCE(sum(t.qty), 0) AS qty, COALESCE(sum(t.cost), 0) AS cost, count(t.kind) AS entries
      FROM (VALUES ('rejection'), ('wastage'), ('leakage')) k(kind)
      LEFT JOIN t ON t.kind = k.kind
     GROUP BY k.kind
  ),
  daily AS (
    SELECT g::date AS d, COALESCE(sum(u.cost), 0) AS total
      FROM generate_series((p_date - 6)::timestamp, p_date::timestamp, interval '1 day') g
      LEFT JOIN u ON u.entry_date = g::date
     GROUP BY g
  ),
  dept AS (
    SELECT COALESCE(pd.name, '—') AS department,
           COALESCE(sum(t.qty)  FILTER (WHERE t.kind = 'rejection'), 0) AS rejected_qty,
           COALESCE(sum(t.cost) FILTER (WHERE t.kind = 'rejection'), 0) AS rejection_cost,
           COALESCE(sum(t.qty)  FILTER (WHERE t.kind = 'wastage'), 0)   AS wastage_qty,
           COALESCE(sum(t.cost) FILTER (WHERE t.kind = 'wastage'), 0)   AS wastage_cost,
           COALESCE(sum(t.qty)  FILTER (WHERE t.kind = 'leakage'), 0)   AS leakage_qty,
           COALESCE(sum(t.cost) FILTER (WHERE t.kind = 'leakage'), 0)   AS leakage_cost,
           sum(t.cost) AS total_cost
      FROM t LEFT JOIN public.production_departments pd ON pd.id = t.department_id
     GROUP BY t.department_id, pd.name
  ),
  grade_reasons AS (
    SELECT COALESCE(pd.name, '—') AS department, COALESCE(g.name, 'No grade') AS grade, t.kind,
           COALESCE(r.name, 'No reason recorded') AS reason,
           sum(t.qty) AS qty, sum(t.cost) AS cost, count(*) AS entries
      FROM t
      LEFT JOIN public.production_departments pd ON pd.id = t.department_id
      LEFT JOIN public.grades g ON g.id = t.grade_id
      LEFT JOIN public.rw_reasons r ON r.id = t.reason_id
     GROUP BY pd.name, g.name, t.kind, r.name
  ),
  grade_loss AS (
    SELECT department, grade,
           COALESCE(sum(qty)  FILTER (WHERE kind = 'rejection'), 0) AS rejected_qty,
           COALESCE(sum(cost) FILTER (WHERE kind = 'rejection'), 0) AS rejection_cost,
           COALESCE(sum(qty)  FILTER (WHERE kind = 'wastage'), 0)   AS wastage_qty,
           COALESCE(sum(cost) FILTER (WHERE kind = 'wastage'), 0)   AS wastage_cost,
           COALESCE(sum(qty)  FILTER (WHERE kind = 'leakage'), 0)   AS leakage_qty,
           COALESCE(sum(cost) FILTER (WHERE kind = 'leakage'), 0)   AS leakage_cost,
           sum(cost) AS total_cost,
           jsonb_agg(jsonb_build_object('reason', reason, 'kind', kind, 'qty', qty, 'cost', cost, 'entries', entries) ORDER BY cost DESC) AS reasons
      FROM grade_reasons GROUP BY department, grade
  ),
  mat_reason AS (
    SELECT t.kind, COALESCE(hp1.name, hp2.name, '—') AS material, COALESCE(r.name, 'No reason recorded') AS reason,
           sum(t.qty) AS qty, sum(t.cost) AS cost
      FROM t
      LEFT JOIN public.rw_materials m ON m.id = t.material_id
      LEFT JOIN public.hp_materials hp1 ON hp1.id = m.hp_material_id
      LEFT JOIN public.hp_materials hp2 ON hp2.id = t.material_id
      LEFT JOIN public.rw_reasons r ON r.id = t.reason_id
     GROUP BY t.kind, COALESCE(hp1.name, hp2.name, '—'), r.name
  ),
  mat_tot AS (
    SELECT kind, material, sum(qty) AS qty, sum(cost) AS cost,
           jsonb_agg(jsonb_build_object('reason', reason, 'qty', qty, 'cost', cost) ORDER BY cost DESC) AS reasons,
           row_number() OVER (PARTITION BY kind ORDER BY sum(cost) DESC) AS rn
      FROM mat_reason GROUP BY kind, material
  ),
  reasons AS (
    SELECT COALESCE(r.name, 'No reason recorded') AS reason, t.kind, sum(t.qty) AS qty, sum(t.cost) AS cost, count(*) AS entries
      FROM t LEFT JOIN public.rw_reasons r ON r.id = t.reason_id
     GROUP BY r.name, t.kind
     ORDER BY sum(t.cost) DESC LIMIT 10
  ),
  mats AS (
    SELECT COALESCE(hp1.name, hp2.name, '—') AS material, t.kind, sum(t.qty) AS qty, sum(t.cost) AS cost
      FROM t
      LEFT JOIN public.rw_materials m ON m.id = t.material_id
      LEFT JOIN public.hp_materials hp1 ON hp1.id = m.hp_material_id
      LEFT JOIN public.hp_materials hp2 ON hp2.id = t.material_id
     GROUP BY COALESCE(hp1.name, hp2.name, '—'), t.kind
     ORDER BY sum(t.cost) DESC LIMIT 5
  )
  SELECT jsonb_build_object(
    'date', p_date,
    'inspections', public.rw_daily_report_inspections(p_date),
    'rejection', (SELECT to_jsonb(k) - 'kind' FROM kinds k WHERE kind = 'rejection'),
    'wastage',   (SELECT to_jsonb(k) - 'kind' FROM kinds k WHERE kind = 'wastage'),
    'leakage',   (SELECT to_jsonb(k) - 'kind' FROM kinds k WHERE kind = 'leakage'),
    'total_cost', (SELECT COALESCE(sum(cost), 0) FROM kinds),
    'prev_day_total', (SELECT total FROM daily WHERE d = p_date - 1),
    'avg_prev_days', (SELECT avg(total) FROM daily WHERE d < p_date AND total > 0),
    'trend', (SELECT jsonb_agg(jsonb_build_object('date', d, 'total', total) ORDER BY d) FROM daily),
    'departments', COALESCE((SELECT jsonb_agg(to_jsonb(dept) ORDER BY total_cost DESC) FROM dept), '[]'::jsonb),
    'grades', COALESCE((SELECT jsonb_agg(to_jsonb(grade_loss) ORDER BY total_cost DESC) FROM grade_loss), '[]'::jsonb),
    'top_materials', jsonb_build_object('rejection', COALESCE((SELECT jsonb_agg(jsonb_build_object('material', material, 'qty', qty, 'cost', cost, 'reasons', reasons) ORDER BY cost DESC) FROM mat_tot WHERE kind = 'rejection' AND rn <= 10), '[]'::jsonb), 'wastage', COALESCE((SELECT jsonb_agg(jsonb_build_object('material', material, 'qty', qty, 'cost', cost, 'reasons', reasons) ORDER BY cost DESC) FROM mat_tot WHERE kind = 'wastage' AND rn <= 10), '[]'::jsonb), 'leakage', COALESCE((SELECT jsonb_agg(jsonb_build_object('material', material, 'qty', qty, 'cost', cost, 'reasons', reasons) ORDER BY cost DESC) FROM mat_tot WHERE kind = 'leakage' AND rn <= 10), '[]'::jsonb)),
    'reasons', COALESCE((SELECT jsonb_agg(to_jsonb(reasons) ORDER BY cost DESC) FROM reasons), '[]'::jsonb),
    'materials', COALESCE((SELECT jsonb_agg(to_jsonb(mats) ORDER BY cost DESC) FROM mats), '[]'::jsonb)
  );
$$;

NOTIFY pgrst, 'reload schema';
