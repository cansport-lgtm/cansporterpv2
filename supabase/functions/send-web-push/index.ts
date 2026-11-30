// Sends a Web Push message for a system notification, so it reaches the
// user's device as a real OS notification even when the app/PWA is fully
// closed (delivery level 3 in docs/SYSTEM_NOTIFICATIONS.md).
//
// Invoked by the `trg_send_web_push` trigger (via pg_net) right after a row
// lands in public.notifications — see
// supabase/migrations/20260917120000_push_subscriptions.sql. Body:
//   { notificationId, recipientId, title, message, link }
//
// Prefers real Edge Function secrets (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT — a "mailto:" address); falls back to the private
// integration_secrets table (same pattern as postex's API token: anon
// cannot read it, service role bypasses RLS). The public key must match
// VAPID_PUBLIC_KEY in src/lib/webPush.ts — the browser subscribes with it,
// the private key here signs the push.
//
// NOTE: verify_jwt is disabled (dashboard function setting) — the app has no
// Supabase Auth and the trigger calls this with only the anon apikey.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const secret = async (key: string): Promise<string | undefined> => {
    const fromEnv = Deno.env.get(key);
    if (fromEnv) return fromEnv;
    const { data } = await supabase.from("integration_secrets").select("value").eq("key", key).single();
    return data?.value;
  };

  const [vapidPublicKey, vapidPrivateKey, vapidSubject] = await Promise.all([
    secret("VAPID_PUBLIC_KEY"),
    secret("VAPID_PRIVATE_KEY"),
    secret("VAPID_SUBJECT"),
  ]);
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return json({ error: "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT not configured" }, 500);
  }

  let body: { notificationId?: string; recipientId?: string; title?: string; message?: string; link?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const { notificationId, recipientId, title, message, link } = body;
  if (!recipientId || !title) return json({ error: "recipientId and title are required" }, 400);

  const { data: subs, error: subsErr } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", recipientId);
  if (subsErr) return json({ error: subsErr.message }, 500);
  // Every attempt is recorded in push_delivery_log for the admin console.
  // Logging is best-effort: a log failure never fails the push.
  const logRows: { notification_id: string | null; user_id: string; status: string; status_code?: number; error?: string }[] = [];
  const flushLog = async () => {
    if (logRows.length === 0) return;
    const { error } = await supabase.from("push_delivery_log").insert(logRows);
    if (error) console.error("push_delivery_log insert failed:", error.message);
  };

  if (!subs || subs.length === 0) {
    logRows.push({ notification_id: notificationId ?? null, user_id: recipientId, status: "no_subscription" });
    await flushLog();
    return json({ sent: 0, reason: "no subscriptions" });
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  const payload = JSON.stringify({ title, body: message, link, tag: notificationId });

  const stale: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
        );
        sent++;
        logRows.push({ notification_id: notificationId ?? null, user_id: recipientId, status: "sent" });
      } catch (err) {
        // 404/410 means the browser dropped the subscription (uninstalled,
        // permission revoked, storage cleared) — clean it up. Anything else
        // is logged but left alone (e.g. a transient push-service outage).
        const statusCode = (err as { statusCode?: number })?.statusCode;
        const errorText = String((err as { body?: string; message?: string })?.body ?? (err as Error)?.message ?? err).slice(0, 300);
        if (statusCode === 404 || statusCode === 410) {
          stale.push(sub.id);
          logRows.push({ notification_id: notificationId ?? null, user_id: recipientId, status: "expired", status_code: statusCode, error: errorText });
        } else {
          console.error(`Push failed for subscription ${sub.id}:`, err);
          logRows.push({ notification_id: notificationId ?? null, user_id: recipientId, status: "failed", status_code: statusCode, error: errorText });
        }
      }
    }),
  );

  if (stale.length > 0) {
    await supabase.from("push_subscriptions").delete().in("id", stale);
  }

  await flushLog();
  return json({ sent, removed: stale.length });
});
