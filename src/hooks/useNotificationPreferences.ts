import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";

export type NotificationModule = Database["public"]["Tables"]["notification_modules"]["Row"];
export type NotificationSettings = Database["public"]["Tables"]["notification_settings"]["Row"];
export type NotificationPreference = Database["public"]["Tables"]["notification_preferences"]["Row"];

export const DEFAULT_SETTINGS = {
  mute_all: false,
  min_type: "info",
  quiet_enabled: false,
  quiet_start: "22:00:00",
  quiet_end: "06:00:00",
  quiet_tz: "Asia/Karachi",
} as const;

/** Module registry (labels + mandatory flags), shared by the inbox filter and the settings page. */
export function useNotificationModules() {
  return useQuery({
    queryKey: ["notification-modules"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notification_modules")
        .select("*")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return data as NotificationModule[];
    },
    staleTime: 5 * 60 * 1000,
  });
}

/** The signed-in user's notification settings + per-module preferences. */
export function useNotificationPreferences() {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();
  const key = ["notification-preferences", userId];

  const { data, isLoading } = useQuery({
    queryKey: key,
    enabled: !!userId,
    queryFn: async () => {
      const [settings, prefs] = await Promise.all([
        supabase.from("notification_settings").select("*").eq("user_id", userId!).maybeSingle(),
        supabase.from("notification_preferences").select("*").eq("user_id", userId!),
      ]);
      if (settings.error) throw settings.error;
      if (prefs.error) throw prefs.error;
      return {
        settings: settings.data as NotificationSettings | null,
        preferences: (prefs.data ?? []) as NotificationPreference[],
      };
    },
  });

  const save = async (
    settings: Omit<NotificationSettings, "user_id" | "updated_at">,
    preferences: { module: string; in_app: boolean; push: boolean }[],
  ) => {
    if (!userId) return;
    const now = new Date().toISOString();
    const s = await supabase
      .from("notification_settings")
      .upsert({ ...settings, user_id: userId, updated_at: now }, { onConflict: "user_id" });
    if (s.error) throw s.error;

    // Only persist modules that differ from the default (on/on); clear the rest.
    const custom = preferences.filter((p) => !(p.in_app && p.push));
    const defaults = preferences.filter((p) => p.in_app && p.push).map((p) => p.module);
    if (custom.length > 0) {
      const r = await supabase
        .from("notification_preferences")
        .upsert(custom.map((p) => ({ ...p, user_id: userId, updated_at: now })), { onConflict: "user_id,module" });
      if (r.error) throw r.error;
    }
    if (defaults.length > 0) {
      const d = await supabase
        .from("notification_preferences")
        .delete()
        .eq("user_id", userId)
        .in("module", defaults);
      if (d.error) throw d.error;
    }
    await queryClient.invalidateQueries({ queryKey: key });
  };

  const reset = async () => {
    if (!userId) return;
    const a = await supabase.from("notification_preferences").delete().eq("user_id", userId);
    if (a.error) throw a.error;
    const b = await supabase.from("notification_settings").delete().eq("user_id", userId);
    if (b.error) throw b.error;
    await queryClient.invalidateQueries({ queryKey: key });
  };

  return { settings: data?.settings ?? null, preferences: data?.preferences ?? [], isLoading, save, reset };
}
