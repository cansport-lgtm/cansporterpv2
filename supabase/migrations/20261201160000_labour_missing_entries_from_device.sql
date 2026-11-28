-- ============================================================================
-- Labour: days a worker punched on the biometric device but has NO daily
-- productivity entry. Feeds the "Missing Productivity Entries" page.
--   * workers only (v_device_identities.kind = 'labour'); staff and outsiders
--     are ignored
--   * check_in = first punch; check_out = last punch when it is 2+ punches and
--     at least 30 min later (same rule as device_sync_labour_times)
--   * read-only; the page limits the range to 31 days
-- Rollback: DROP FUNCTION public.labour_missing_entries_from_device(date, date);
-- ============================================================================
CREATE OR REPLACE FUNCTION public.labour_missing_entries_from_device(p_from date, p_to date)
RETURNS TABLE (labour_id uuid, employee_code text, full_name text, department text,
               day date, check_in time, check_out time, punches integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT le.id, le.employee_code, le.full_name, pd.name, p.day, p.first_time,
         CASE WHEN p.punches > 1 AND p.last_at - p.first_at >= interval '30 minutes' THEN p.last_time END,
         p.punches
    FROM public.device_daily_punches(p_from, LEAST(p_to, p_from + 31)) p
    JOIN (SELECT DISTINCT ON (user_id) user_id, labour_id
            FROM public.v_device_identities WHERE kind = 'labour' ORDER BY user_id) i USING (user_id)
    JOIN public.labour_employees le ON le.id = i.labour_id
    LEFT JOIN public.production_departments pd ON pd.id = le.department_id
   WHERE NOT EXISTS (SELECT 1 FROM public.labour_productivity_targets t
                      WHERE t.employee_id = le.id AND t.target_date = p.day)
   ORDER BY p.day DESC, le.employee_code;
$$;
GRANT EXECUTE ON FUNCTION public.labour_missing_entries_from_device(date, date) TO anon, authenticated, service_role;
