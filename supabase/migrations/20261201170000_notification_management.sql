-- Notification management
--
-- Adds per-user control over system notifications on top of the existing
-- `notifications` table (see 20260901150000_system_notifications.sql):
--   * archived_at on notifications (inbox archive)
--   * notification_modules: registry of module keys with labels + a
--     `mandatory` flag (mandatory modules can never be muted)
--   * notification_settings: per-user mute-all / minimum severity / quiet hours
--   * notification_preferences: per-user, per-module in-app and push toggles
--
-- Enforcement happens in the database so every producer (notify_user,
-- notify_role, triggers) respects preferences without changes:
--   * BEFORE INSERT trigger on notifications drops rows the recipient has
--     turned off in-app (push needs the in-app row, so it is dropped too)
--   * trigger_send_web_push skips the push when the user turned push off for
--     the module or the notification lands inside their quiet hours
-- A missing preference row means "on". Mandatory modules bypass everything.

-- ============================================================
-- Inbox archive
-- ============================================================
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_archived
    ON public.notifications (recipient_id, archived_at, created_at DESC);

-- ============================================================
-- Module registry
-- ============================================================
CREATE TABLE public.notification_modules (
    key VARCHAR(50) PRIMARY KEY,
    label VARCHAR(100) NOT NULL,
    description TEXT,
    -- Mandatory modules cannot be muted by users (stock alerts, approvals…).
    mandatory BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 100
);

ALTER TABLE public.notification_modules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all operations on notification_modules"
    ON public.notification_modules FOR ALL USING (true) WITH CHECK (true);

INSERT INTO public.notification_modules (key, label, description, mandatory, sort_order) VALUES
    ('system',              'System',                 'Test messages and platform notices',          true,  1),
    ('stock',               'Stock alerts',           'Low raw-material balances',                   true,  2),
    ('purchase',            'Purchase',               'Approvals and order status',                  true,  3),
    ('purchase_requests',   'Purchase requests',      'Request approvals and updates',               false, 4),
    ('gate_pass',           'Gate pass',              'Scan reminders and freight vouchers',         false, 5),
    ('store_pass',          'Store pass',             'Store pass reconciliation',                   false, 6),
    ('helpdesk',            'Help desk',              'Tickets assigned to you',                     false, 7),
    ('labour',              'Labour and attendance',  'Biometric sync, missing entries, advances',   false, 8),
    ('hr',                  'HR',                     'Staff and attendance notices',                false, 9),
    ('production',          'Production',             'Production and planning updates',             false, 10),
    ('consumption',         'Material consumption',   'Consumption and remarks',                     false, 11),
    ('rejections_wastages', 'Rejections and wastages','Rejection and wastage entries',              false, 12),
    ('sales',               'Sales',                  'Orders and dispatch',                         false, 13),
    ('accounting',          'Accounting',             'Vouchers and postings',                       false, 14),
    ('expenses',            'Expenses',               'Expense claims and approvals',                false, 15),
    ('facilities',          'Facilities',             'Cameras, supplies and maintenance',           false, 16),
    ('general',             'General',                'Announcements and other notices',             false, 99)
ON CONFLICT (key) DO NOTHING;

-- ============================================================
-- Per-user settings and per-module preferences
-- ============================================================
CREATE TABLE public.notification_settings (
    user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
    -- Mute every non-mandatory notification.
    mute_all BOOLEAN NOT NULL DEFAULT false,
    -- Hide anything below this severity: info < warning < error.
    min_type VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (min_type IN ('info', 'warning', 'error')),
    quiet_enabled BOOLEAN NOT NULL DEFAULT false,
    quiet_start TIME NOT NULL DEFAULT '22:00',
    quiet_end TIME NOT NULL DEFAULT '06:00',
    quiet_tz TEXT NOT NULL DEFAULT 'Asia/Karachi',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.notification_preferences (
    user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    module VARCHAR(50) NOT NULL,
    in_app BOOLEAN NOT NULL DEFAULT true,
    push BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, module)
);

ALTER TABLE public.notification_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
-- Same model as public.notifications: no Supabase Auth session, so
-- authorization is enforced client/RPC-side.
CREATE POLICY "Allow all operations on notification_settings"
    ON public.notification_settings FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all operations on notification_preferences"
    ON public.notification_preferences FOR ALL USING (true) WITH CHECK (true);

-- ============================================================
-- Decision helper
-- ============================================================
-- Returns whether a notification of (module, type) should be stored in the
-- recipient's inbox and whether it may also be pushed to their devices.
CREATE OR REPLACE FUNCTION public.notification_delivery(
    p_user_id UUID,
    p_module TEXT,
    p_type TEXT
)
RETURNS TABLE (in_app BOOLEAN, push BOOLEAN)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_mandatory BOOLEAN := false;
    v_settings public.notification_settings%ROWTYPE;
    v_pref public.notification_preferences%ROWTYPE;
    v_rank INTEGER;
    v_min_rank INTEGER;
    v_now TIME;
    v_quiet BOOLEAN := false;
BEGIN
    SELECT m.mandatory INTO v_mandatory
    FROM public.notification_modules m WHERE m.key = p_module;
    v_mandatory := COALESCE(v_mandatory, false);

    IF v_mandatory THEN
        RETURN QUERY SELECT true, true;
        RETURN;
    END IF;

    SELECT * INTO v_settings FROM public.notification_settings s WHERE s.user_id = p_user_id;
    IF FOUND THEN
        IF v_settings.mute_all THEN
            RETURN QUERY SELECT false, false;
            RETURN;
        END IF;

        v_rank := CASE p_type WHEN 'error' THEN 2 WHEN 'warning' THEN 1 ELSE 0 END;
        v_min_rank := CASE v_settings.min_type WHEN 'error' THEN 2 WHEN 'warning' THEN 1 ELSE 0 END;
        IF v_rank < v_min_rank THEN
            RETURN QUERY SELECT false, false;
            RETURN;
        END IF;

        IF v_settings.quiet_enabled THEN
            v_now := (now() AT TIME ZONE v_settings.quiet_tz)::time;
            IF v_settings.quiet_start <= v_settings.quiet_end THEN
                v_quiet := v_now >= v_settings.quiet_start AND v_now < v_settings.quiet_end;
            ELSE
                -- Window crosses midnight (e.g. 22:00 → 06:00).
                v_quiet := v_now >= v_settings.quiet_start OR v_now < v_settings.quiet_end;
            END IF;
        END IF;
    END IF;

    SELECT * INTO v_pref
    FROM public.notification_preferences p
    WHERE p.user_id = p_user_id AND p.module = p_module;

    IF FOUND THEN
        RETURN QUERY SELECT v_pref.in_app, (v_pref.in_app AND v_pref.push AND NOT v_quiet);
    ELSE
        RETURN QUERY SELECT true, NOT v_quiet;
    END IF;
END;
$$;

-- ============================================================
-- Enforcement
-- ============================================================
-- Drop inbox rows the recipient opted out of (applies to every producer).
CREATE OR REPLACE FUNCTION public.apply_notification_preferences()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_in_app BOOLEAN;
BEGIN
    SELECT d.in_app INTO v_in_app
    FROM public.notification_delivery(NEW.recipient_id, NEW.module, NEW.type) d;
    IF v_in_app IS FALSE THEN
        RETURN NULL;  -- skip the insert; the push trigger never fires either
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_apply_notification_preferences
    BEFORE INSERT ON public.notifications
    FOR EACH ROW
    EXECUTE FUNCTION public.apply_notification_preferences();

-- Replace the push trigger so it honours push preference + quiet hours.
CREATE OR REPLACE FUNCTION public.trigger_send_web_push()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_push BOOLEAN;
BEGIN
    SELECT d.push INTO v_push
    FROM public.notification_delivery(NEW.recipient_id, NEW.module, NEW.type) d;
    IF v_push IS FALSE THEN
        RETURN NEW;
    END IF;

    PERFORM net.http_post(
        url := 'https://ojejlhnthhdvgbgpsgvi.supabase.co/functions/v1/send-web-push',
        headers := '{"Content-Type":"application/json","apikey":"sb_publishable_maHf4XFU4sbsRHv1Z-8jgw_5qoDvpYq"}'::jsonb,
        body := jsonb_build_object(
            'notificationId', NEW.id,
            'recipientId', NEW.recipient_id,
            'title', NEW.title,
            'message', NEW.message,
            'link', NEW.link
        )
    );
    RETURN NEW;
END;
$$;
