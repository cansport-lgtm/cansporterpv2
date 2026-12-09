-- notify_module: fan a notification out to every active user who has access to a
-- module — either via an accounting-style role or an explicit module_permissions
-- row with can_view. Used e.g. to alarm Accounting when a dispatch did not
-- auto-generate its invoice.

CREATE OR REPLACE FUNCTION public.notify_module(
    p_module VARCHAR,
    p_roles app_role[],
    p_title VARCHAR,
    p_message TEXT DEFAULT NULL,
    p_type VARCHAR DEFAULT 'warning',
    p_link TEXT DEFAULT NULL,
    p_reference_type VARCHAR DEFAULT NULL,
    p_reference_id UUID DEFAULT NULL,
    p_created_by UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    INSERT INTO public.notifications
        (recipient_id, title, message, type, module, link, reference_type, reference_id, created_by)
    SELECT u.id, p_title, p_message, COALESCE(p_type, 'warning'), p_module, p_link,
           p_reference_type, p_reference_id, p_created_by
    FROM public.app_users u
    WHERE u.is_active = true
      AND (
        EXISTS (SELECT 1 FROM public.user_roles ur
                WHERE ur.user_id = u.id AND ur.role = ANY (p_roles))
        OR EXISTS (SELECT 1 FROM public.module_permissions mp
                   WHERE mp.user_id = u.id AND mp.module_name = p_module AND mp.can_view)
      );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;
