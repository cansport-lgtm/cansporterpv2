import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BellRing, Smartphone } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { requestDesktopNotifications } from "@/hooks/useNotifications";
import {
  DEFAULT_SETTINGS,
  useNotificationModules,
  useNotificationPreferences,
} from "@/hooks/useNotificationPreferences";
import { notifyUser } from "@/lib/notifications";
import { currentPushEndpoint, unsubscribeFromPush } from "@/lib/webPush";

interface Draft {
  mute_all: boolean;
  min_type: string;
  quiet_enabled: boolean;
  quiet_start: string; // HH:mm
  quiet_end: string;
  quiet_tz: string;
}

const hhmm = (t: string) => t.slice(0, 5);

function describeAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export default function NotificationPreferencesPage() {
  const { user } = useAuth();
  const userId = user?.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: modules = [] } = useNotificationModules();
  const { settings, preferences, isLoading, save, reset } = useNotificationPreferences();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [moduleDraft, setModuleDraft] = useState<Record<string, { in_app: boolean; push: boolean }>>({});
  const [saving, setSaving] = useState(false);

  // Seed the editable draft from what's stored (re-seeds after save/reset).
  useEffect(() => {
    if (isLoading) return;
    const s = settings ?? { ...DEFAULT_SETTINGS };
    setDraft({
      mute_all: s.mute_all,
      min_type: s.min_type,
      quiet_enabled: s.quiet_enabled,
      quiet_start: hhmm(s.quiet_start),
      quiet_end: hhmm(s.quiet_end),
      quiet_tz: s.quiet_tz,
    });
    const next: Record<string, { in_app: boolean; push: boolean }> = {};
    for (const p of preferences) next[p.module] = { in_app: p.in_app, push: p.push };
    setModuleDraft(next);
  }, [isLoading, settings, preferences]);

  const pref = (key: string) => moduleDraft[key] ?? { in_app: true, push: true };
  const setPref = (key: string, patch: Partial<{ in_app: boolean; push: boolean }>) =>
    setModuleDraft((d) => {
      const merged = { ...pref(key), ...patch };
      // Push rides on the inbox row, so turning in-app off turns push off too.
      if (!merged.in_app) merged.push = false;
      return { ...d, [key]: merged };
    });

  const dirty = useMemo(() => {
    if (!draft) return false;
    const s = settings ?? { ...DEFAULT_SETTINGS };
    const settingsSame =
      draft.mute_all === s.mute_all &&
      draft.min_type === s.min_type &&
      draft.quiet_enabled === s.quiet_enabled &&
      draft.quiet_start === hhmm(s.quiet_start) &&
      draft.quiet_end === hhmm(s.quiet_end) &&
      draft.quiet_tz === s.quiet_tz;
    const stored = new Map(preferences.map((p) => [p.module, p]));
    const prefsSame = modules.every((m) => {
      const cur = pref(m.key);
      const old = stored.get(m.key);
      return cur.in_app === (old?.in_app ?? true) && cur.push === (old?.push ?? true);
    });
    return !(settingsSame && prefsSame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, moduleDraft, settings, preferences, modules]);

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await save(
        { ...draft, quiet_start: `${draft.quiet_start}:00`, quiet_end: `${draft.quiet_end}:00` },
        modules.filter((m) => !m.mandatory).map((m) => ({ module: m.key, ...pref(m.key) })),
      );
      toast({ title: "Preferences saved" });
    } catch (e) {
      toast({ title: "Could not save", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm("Reset all notification preferences to their defaults?")) return;
    try {
      await reset();
      toast({ title: "Preferences reset" });
    } catch (e) {
      toast({ title: "Could not reset", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  };

  // ---- Devices -------------------------------------------------------------
  const pushSupported =
    typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "denied",
  );
  const [endpoint, setEndpoint] = useState<string | null>(null);

  const refreshDevice = useCallback(async () => {
    if (typeof Notification !== "undefined") setPermission(Notification.permission);
    setEndpoint(await currentPushEndpoint());
    queryClient.invalidateQueries({ queryKey: ["push-subscriptions", userId] });
  }, [queryClient, userId]);

  useEffect(() => {
    void refreshDevice();
  }, [refreshDevice]);

  const { data: devices = [] } = useQuery({
    queryKey: ["push-subscriptions", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("push_subscriptions")
        .select("id, endpoint, user_agent, last_seen_at")
        .eq("user_id", userId!)
        .order("last_seen_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const enablePush = async () => {
    requestDesktopNotifications(userId);
    // Permission prompt + subscription are async; re-check shortly after.
    setTimeout(() => void refreshDevice(), 1500);
    setTimeout(() => void refreshDevice(), 4000);
  };

  const disablePush = async () => {
    await unsubscribeFromPush();
    await refreshDevice();
    toast({ title: "Push turned off for this device" });
  };

  const removeDevice = async (id: string) => {
    const { error } = await supabase.from("push_subscriptions").delete().eq("id", id);
    if (error) toast({ title: "Could not remove device", description: error.message, variant: "destructive" });
    queryClient.invalidateQueries({ queryKey: ["push-subscriptions", userId] });
  };

  const sendTest = async () => {
    if (!userId) return;
    await notifyUser(userId, {
      title: "Test notification",
      message: "If you can see this, notifications are working on this device.",
      module: "system",
      link: "/notifications/settings",
    });
    toast({ title: "Test notification sent" });
  };

  const pushOnHere = permission === "granted" && !!endpoint;

  return (
    <ERPLayout>
      <div className="space-y-5">
        <PageHeader title="Notification preferences" description="Choose what reaches you, and where" icon={BellRing}>
          <Button variant="outline" size="sm" onClick={() => navigate("/notifications")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to inbox
          </Button>
        </PageHeader>

        {!draft ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <Card>
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-center gap-4">
                    <div className="flex-1">
                      <Label htmlFor="mute-all" className="text-sm font-semibold">
                        Mute everything non-essential
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        Required alerts (stock, purchase approvals, system) still arrive.
                      </p>
                    </div>
                    <Switch
                      id="mute-all"
                      checked={draft.mute_all}
                      onCheckedChange={(v) => setDraft({ ...draft, mute_all: v })}
                    />
                  </div>

                  <div className="border-t border-border pt-4 flex flex-wrap items-center gap-4">
                    <div className="flex-1 min-w-[200px]">
                      <Label className="text-sm font-semibold">Minimum severity</Label>
                      <p className="text-sm text-muted-foreground">Hide anything below this level.</p>
                    </div>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      value={draft.min_type}
                      onValueChange={(v) => v && setDraft({ ...draft, min_type: v })}
                    >
                      <ToggleGroupItem value="info">Info</ToggleGroupItem>
                      <ToggleGroupItem value="warning">Warning</ToggleGroupItem>
                      <ToggleGroupItem value="error">Alert</ToggleGroupItem>
                    </ToggleGroup>
                  </div>

                  <div className="border-t border-border pt-4 flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <Label htmlFor="quiet" className="text-sm font-semibold">
                        Quiet hours
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        No device pushes in this window. Notifications still land in your inbox.
                      </p>
                    </div>
                    <Input
                      type="time"
                      className="w-[120px]"
                      aria-label="Quiet hours start"
                      value={draft.quiet_start}
                      disabled={!draft.quiet_enabled}
                      onChange={(e) => setDraft({ ...draft, quiet_start: e.target.value })}
                    />
                    <span className="text-sm text-muted-foreground">to</span>
                    <Input
                      type="time"
                      className="w-[120px]"
                      aria-label="Quiet hours end"
                      value={draft.quiet_end}
                      disabled={!draft.quiet_enabled}
                      onChange={(e) => setDraft({ ...draft, quiet_end: e.target.value })}
                    />
                    <Switch
                      id="quiet"
                      checked={draft.quiet_enabled}
                      onCheckedChange={(v) => setDraft({ ...draft, quiet_enabled: v })}
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-3">
                    <CardTitle className="flex-1 text-base">By module</CardTitle>
                    <span className="w-16 text-center text-xs font-semibold text-muted-foreground">IN-APP</span>
                    <span className="w-16 text-center text-xs font-semibold text-muted-foreground">PUSH</span>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <ul className="divide-y divide-border border-t border-border">
                    {modules.map((m) => {
                      const p = m.mandatory ? { in_app: true, push: true } : pref(m.key);
                      const muted = draft.mute_all && !m.mandatory;
                      return (
                        <li key={m.key} className="flex items-center gap-3 px-6 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium">{m.label}</span>
                              {m.mandatory && (
                                <Badge variant="outline" className="text-[10px] border-red-500/30 text-red-600">
                                  Required
                                </Badge>
                              )}
                            </div>
                            {m.description && <p className="text-xs text-muted-foreground">{m.description}</p>}
                          </div>
                          <div className="flex w-16 justify-center">
                            <Checkbox
                              checked={p.in_app && !muted}
                              disabled={m.mandatory || muted}
                              onCheckedChange={(c) => setPref(m.key, { in_app: c === true })}
                              aria-label={`${m.label} in-app`}
                            />
                          </div>
                          <div className="flex w-16 justify-center">
                            <Checkbox
                              checked={p.push && p.in_app && !muted}
                              disabled={m.mandatory || muted || !p.in_app}
                              onCheckedChange={(c) => setPref(m.key, { push: c === true })}
                              aria-label={`${m.label} push`}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => void handleReset()}>
                  Reset to defaults
                </Button>
                <Button disabled={!dirty || saving} onClick={() => void handleSave()}>
                  {saving ? "Saving…" : "Save preferences"}
                </Button>
              </div>
            </div>

            <div className="space-y-5">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">This device</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {!pushSupported ? (
                    <p className="text-sm text-muted-foreground">
                      This browser doesn't support push notifications. In-app notifications still work.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-sm">
                        <span
                          className={`h-2 w-2 rounded-full ${pushOnHere ? "bg-emerald-500" : permission === "denied" ? "bg-red-500" : "bg-muted-foreground/50"}`}
                        />
                        {pushOnHere
                          ? "Push is on for this device"
                          : permission === "denied"
                            ? "Blocked in browser settings"
                            : "Push is off for this device"}
                      </div>
                      {permission === "denied" && (
                        <p className="text-xs text-muted-foreground">
                          Allow notifications for this site in your browser settings, then reload.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {pushOnHere ? (
                          <Button variant="outline" size="sm" onClick={() => void disablePush()}>
                            Turn off push
                          </Button>
                        ) : (
                          <Button size="sm" disabled={permission === "denied"} onClick={() => void enablePush()}>
                            Turn on push
                          </Button>
                        )}
                        <Button variant="outline" size="sm" onClick={() => void sendTest()}>
                          Send test notification
                        </Button>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Your devices</CardTitle>
                </CardHeader>
                <CardContent>
                  {devices.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No devices are receiving push notifications.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {devices.map((d) => {
                        const here = d.endpoint === endpoint;
                        return (
                          <li key={d.id} className="flex items-center gap-3 py-2.5">
                            <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">
                                {describeAgent(d.user_agent)}
                                {here && <span className="ml-2 text-xs text-muted-foreground">(this device)</span>}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Last seen {formatDistanceToNow(new Date(d.last_seen_at), { addSuffix: true })}
                              </p>
                            </div>
                            {!here && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:text-destructive"
                                onClick={() => void removeDevice(d.id)}
                              >
                                Remove
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </ERPLayout>
  );
}
