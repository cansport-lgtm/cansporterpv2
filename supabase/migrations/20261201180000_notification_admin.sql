-- Notification admin console
--
-- Backs the admin tabs on /notifications/admin:
--   * push_delivery_log: per-device result of every Web Push attempt,
--     written by the send-web-push Edge Function
--   * notification_broadcasts: history of admin announcements
--   * broadcast_notification(): fan an announcement out to roles / users / everyone
--   * notification_admin_stats(): overview numbers for the dashboard tiles
--   * notification_config + purge_old_notifications(): retention, run daily
--
-- Same authorization model as the rest of the notification tables: the app has
-- no Supabase Auth session, so the admin-only gate is enforced in the frontend
-- route (super_admin), not via RLS.

-- ============================================================
-- Push delivery log
-- ============================================================
CREATE TABLE public.push_delivery_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID REFERENCES public.notifications(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.app_users(id) ON DELETE CASCADE,
    -- sent: push service accepted it · failed: push service rejected it
    -- expired: subscription gone (404/410, row removed) · no_subscription: user has no device
    status VARCHAR(20) NOT NULL CHECK (status IN ('sent', 'failed', 'expired', 'no_subscription')),
    status_code INTEGER,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_push_delivery_log_notification ON public.push_delivery_log (notification_id);
CREATE INDEX idx_push_delivery_log_created ON public.push_delivery_log (created_at DESC);

ALTER TABLE public.push_delivery_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all operations on push_delivery_log"
    ON public.push_delivery_log FOR ALL USING (true) WITH CHECK (true);

-- ============================================================
-- Broadcast history + sender
-- ============================================================
CREATE TABLE public.notification_broadcasts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(200) NOT NULL,
    message TEXT,
    type VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'success', 'warning', 'error')),
    module VARCHAR(50) NOT NULL DEFAULT 'general',
    link TEXT,
    -- {"all": true} | {"roles": ["admin", …]} | {"users": ["<uuid>", …]}
    audience JSONB NOT NULL,
    recipient_count INTEGER NOT NULL DEFAULT 0,
    created_by UUID REFERENCES public.app_users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_broadcasts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all operations on notification_broadcasts"
    ON public.notification_broadcasts FOR ALL USING (true) WITH CHECK (true);

-- Send one announcement to everyone / some roles / specific users. Returns the
-- number of inbox rows created (recipients who muted the module are skipped by
-- the preference trigger, so this can be lower than the audience size).
CREATE OR REPLACE FUNCTION public.broadcast_notification(
    p_title VARCHAR,
    p_message TEXT DEFAULT NULL,
    p_type VARCHAR DEFAULT 'info',
    p_module VARCHAR DEFAULT 'general',
    p_link TEXT DEFAULT NULL,
    p_all BOOLEAN DEFAULT false,
    p_roles app_role[] DEFAULT NULL,
    p_user_ids UUID[] DEFAULT NULL,
    p_created_by UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
    v_audience JSONB;
BEGIN
    IF p_all THEN
        v_audience := jsonb_build_object('all', true);
    ELSIF p_roles IS NOT NULL AND array_length(p_roles, 1) > 0 THEN
        v_audience := jsonb_build_object('roles', to_jsonb(p_roles));
    ELSIF p_user_ids IS NOT NULL AND array_length(p_user_ids, 1) > 0 THEN
        v_audience := jsonb_build_object('users', to_jsonb(p_user_ids));
    ELSE
        RAISE EXCEPTION 'Choose an audience: everyone, roles or users';
    END IF;

    INSERT INTO public.notifications
        (recipient_id, title, message, type, module, link, created_by)
    SELECT DISTINCT u.id, p_title, p_message, COALESCE(p_type, 'info'), COALESCE(p_module, 'general'), p_link, p_created_by
    FROM public.app_users u
    WHERE u.is_active = true
      AND (
            p_all
         OR (p_roles IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id AND ur.role = ANY (p_roles)))
         OR (p_user_ids IS NOT NULL AND u.id = ANY (p_user_ids))
      );
    GET DIAGNOSTICS v_count = ROW_COUNT;

    INSERT INTO public.notification_broadcasts
        (title, message, type, module, link, audience, recipient_count, created_by)
    VALUES
        (p_title, p_message, COALESCE(p_type, 'info'), COALESCE(p_module, 'general'), p_link, v_audience, v_count, p_created_by);

    RETURN v_count;
END;
$$;

-- ============================================================
-- Overview stats
-- ============================================================
CREATE OR REPLACE FUNCTION public.notification_admin_stats(p_days INTEGER DEFAULT 7)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH n AS (
        SELECT * FROM public.notifications
        WHERE created_at >= now() - make_interval(days => p_days)
    ), push AS (
        SELECT * FROM public.push_delivery_log
        WHERE created_at >= now() - make_interval(days => p_days)
    )
    SELECT jsonb_build_object(
        'sent',          (SELECT count(*) FROM n),
        'read',          (SELECT count(*) FROM n WHERE is_read),
        'push_sent',     (SELECT count(*) FROM push WHERE status = 'sent'),
        'push_failed',   (SELECT count(*) FROM push WHERE status IN ('failed', 'expired')),
        'by_module',     COALESCE((
            SELECT jsonb_agg(jsonb_build_object('module', module, 'sent', sent, 'read', read) ORDER BY sent DESC)
            FROM (
                SELECT COALESCE(module, 'none') AS module, count(*) AS sent, count(*) FILTER (WHERE is_read) AS read
                FROM n GROUP BY 1
            ) m
        ), '[]'::jsonb)
    );
$$;

-- ============================================================
-- Retention
-- ============================================================
CREATE TABLE public.notification_config (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all operations on notification_config"
    ON public.notification_config FOR ALL USING (true) WITH CHECK (true);

-- 0 = keep everything. Default 90 days for read notifications.
INSERT INTO public.notification_config (key, value) VALUES ('retention_days', '90')
ON CONFLICT (key) DO NOTHING;

-- Delete READ notifications (and old push log rows) older than the retention
-- window. Unread notifications are never purged. With no argument it uses the
-- configured window; returns the number of notifications removed.
CREATE OR REPLACE FUNCTION public.purge_old_notifications(p_days INTEGER DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_days INTEGER;
    v_count INTEGER;
BEGIN
    v_days := COALESCE(
        p_days,
        (SELECT value::integer FROM public.notification_config WHERE key = 'retention_days'),
        0
    );
    IF v_days <= 0 THEN
        RETURN 0;
    END IF;

    DELETE FROM public.notifications
    WHERE is_read = true
      AND created_at < now() - make_interval(days => v_days);
    GET DIAGNOSTICS v_count = ROW_COUNT;

    DELETE FROM public.push_delivery_log
    WHERE created_at < now() - make_interval(days => v_days);

    RETURN v_count;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'notification-retention';

-- Daily at 21:30 UTC (02:30 Pakistan time).
SELECT cron.schedule(
    'notification-retention',
    '30 21 * * *',
    $$ SELECT public.purge_old_notifications(); $$
);
