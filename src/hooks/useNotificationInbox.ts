import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { SystemNotification } from "@/hooks/useNotifications";

export const INBOX_PAGE_SIZE = 25;

export type InboxView = "all" | "unread" | "archived";
export type DateRange = "all" | "today" | "7d" | "30d";

export interface InboxFilters {
  view: InboxView;
  search: string;
  module: string; // "all" or a module key
  type: string; // "all" or info | success | warning | error
  range: DateRange;
}

export const DEFAULT_INBOX_FILTERS: InboxFilters = {
  view: "all",
  search: "",
  module: "all",
  type: "all",
  range: "all",
};

function rangeStart(range: DateRange): string | null {
  if (range === "all") return null;
  const d = new Date();
  if (range === "today") d.setHours(0, 0, 0, 0);
  else d.setDate(d.getDate() - (range === "7d" ? 7 : 30));
  return d.toISOString();
}

/**
 * Paginated, filterable inbox for the notifications page. The query key
 * starts with ["notifications", userId] so the bell's realtime
 * invalidation also refreshes this list.
 */
export function useNotificationInbox(filters: InboxFilters) {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  const query = useInfiniteQuery({
    queryKey: ["notifications", userId, "inbox", filters],
    enabled: !!userId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let q = supabase
        .from("notifications")
        .select("*")
        .eq("recipient_id", userId!)
        .order("created_at", { ascending: false })
        .range(pageParam, pageParam + INBOX_PAGE_SIZE - 1);

      q = filters.view === "archived" ? q.not("archived_at", "is", null) : q.is("archived_at", null);
      if (filters.view === "unread") q = q.eq("is_read", false);
      if (filters.module !== "all") q = q.eq("module", filters.module);
      if (filters.type !== "all") q = q.eq("type", filters.type);
      const since = rangeStart(filters.range);
      if (since) q = q.gte("created_at", since);
      const term = filters.search.trim().replace(/[%,()]/g, " ");
      if (term) q = q.or(`title.ilike.%${term}%,message.ilike.%${term}%`);

      const { data, error } = await q;
      if (error) throw error;
      return data as SystemNotification[];
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < INBOX_PAGE_SIZE ? undefined : allPages.length * INBOX_PAGE_SIZE,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["notifications", userId] });
    queryClient.invalidateQueries({ queryKey: ["notifications-unread", userId] });
  };

  const setRead = async (ids: string[], read: boolean) => {
    if (ids.length === 0) return;
    const { error } = await supabase
      .from("notifications")
      .update({ is_read: read, read_at: read ? new Date().toISOString() : null })
      .in("id", ids);
    if (error) throw error;
    refresh();
  };

  const setArchived = async (ids: string[], archived: boolean) => {
    if (ids.length === 0) return;
    const { error } = await supabase
      .from("notifications")
      .update({ archived_at: archived ? new Date().toISOString() : null })
      .in("id", ids);
    if (error) throw error;
    refresh();
  };

  const remove = async (ids: string[]) => {
    if (ids.length === 0) return;
    const { error } = await supabase.from("notifications").delete().in("id", ids);
    if (error) throw error;
    refresh();
  };

  return {
    notifications: query.data?.pages.flat() ?? [],
    isLoading: query.isLoading,
    hasNextPage: !!query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    setRead,
    setArchived,
    remove,
  };
}
