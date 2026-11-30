import { useMemo, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useNotificationModules } from "@/hooks/useNotificationPreferences";

const PAGE = 25;

interface LogRow {
  id: string;
  title: string;
  message: string | null;
  link: string | null;
  module: string | null;
  type: string;
  is_read: boolean;
  recipient_id: string;
  created_at: string;
  recipient: { full_name: string } | null;
}

interface PushRow {
  notification_id: string;
  status: string;
  error: string | null;
}

function pushSummary(rows: PushRow[] | undefined): { label: string; tone: "ok" | "bad" | "none"; failed: boolean } {
  if (!rows || rows.length === 0) return { label: "Not sent", tone: "none", failed: false };
  const sent = rows.filter((r) => r.status === "sent").length;
  const bad = rows.filter((r) => r.status === "failed" || r.status === "expired");
  if (sent > 0 && bad.length === 0) return { label: sent > 1 ? `Delivered (${sent} devices)` : "Delivered", tone: "ok", failed: false };
  if (sent > 0) return { label: `${sent} delivered, ${bad.length} failed`, tone: "bad", failed: true };
  if (bad.length > 0) return { label: bad.some((r) => r.status === "expired") ? "Failed: expired" : "Failed", tone: "bad", failed: true };
  return { label: "No device", tone: "none", failed: false };
}

export function AdminDeliveryLogTab() {
  const queryClient = useQueryClient();
  const { data: modules = [] } = useNotificationModules();
  const labels = new Map(modules.map((m) => [m.key, m.label]));

  const [search, setSearch] = useState("");
  const [module, setModule] = useState("all");
  const [push, setPush] = useState("all");
  const [read, setRead] = useState("all");
  const [days, setDays] = useState("7");

  const filters = { search, module, push, read, days };

  const query = useInfiniteQuery({
    queryKey: ["notification-admin-log", filters],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const since = new Date(Date.now() - Number(days) * 86400000).toISOString();

      // "Failed push only" narrows to notifications that have a failed attempt.
      let onlyIds: string[] | null = null;
      if (push === "failed") {
        const { data, error } = await supabase
          .from("push_delivery_log")
          .select("notification_id")
          .in("status", ["failed", "expired"])
          .gte("created_at", since)
          .not("notification_id", "is", null)
          .limit(500);
        if (error) throw error;
        onlyIds = Array.from(new Set((data ?? []).map((r) => r.notification_id as string)));
        if (onlyIds.length === 0) return { rows: [] as LogRow[], pushByNotification: {} as Record<string, PushRow[]> };
      }

      let q = supabase
        .from("notifications")
        .select("id,title,message,link,module,type,is_read,recipient_id,created_at,recipient:app_users!notifications_recipient_id_fkey(full_name)")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .range(pageParam, pageParam + PAGE - 1);
      if (onlyIds) q = q.in("id", onlyIds);
      if (module !== "all") q = q.eq("module", module);
      if (read !== "all") q = q.eq("is_read", read === "read");
      const term = search.trim().replace(/[%,()]/g, " ");
      if (term) q = q.ilike("title", `%${term}%`);

      const { data, error } = await q;
      if (error) throw error;
      const rows = (data ?? []) as unknown as LogRow[];

      const pushByNotification: Record<string, PushRow[]> = {};
      if (rows.length > 0) {
        const { data: logs, error: logErr } = await supabase
          .from("push_delivery_log")
          .select("notification_id,status,error")
          .in("notification_id", rows.map((r) => r.id));
        if (logErr) throw logErr;
        for (const l of (logs ?? []) as PushRow[]) (pushByNotification[l.notification_id] ??= []).push(l);
      }
      return { rows, pushByNotification };
    },
    getNextPageParam: (last, all) => (last.rows.length < PAGE ? undefined : all.length * PAGE),
  });

  const { rows, pushMap } = useMemo(() => {
    const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
    const pushMap: Record<string, PushRow[]> = {};
    for (const p of query.data?.pages ?? []) Object.assign(pushMap, p.pushByNotification);
    return { rows, pushMap };
  }, [query.data]);

  const retry = async (n: LogRow) => {
    const { error } = await supabase.functions.invoke("send-web-push", {
      body: { notificationId: n.id, recipientId: n.recipient_id, title: n.title, message: n.message, link: n.link },
    });
    if (error) toast({ title: "Retry failed", description: error.message, variant: "destructive" });
    else toast({ title: "Push retried" });
    setTimeout(() => queryClient.invalidateQueries({ queryKey: ["notification-admin-log"] }), 1500);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search title…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={module} onValueChange={setModule}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All modules</SelectItem>
            {modules.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={read} onValueChange={setRead}>
          <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Read + unread</SelectItem>
            <SelectItem value="read">Read</SelectItem>
            <SelectItem value="unread">Unread</SelectItem>
          </SelectContent>
        </Select>
        <Select value={push} onValueChange={setPush}>
          <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any push status</SelectItem>
            <SelectItem value="failed">Failed push only</SelectItem>
          </SelectContent>
        </Select>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="1">Last 24h</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          {query.isLoading ? (
            <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">No notifications match these filters</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-2">Notification</th>
                    <th className="px-4 py-2">Recipient</th>
                    <th className="px-4 py-2">Module</th>
                    <th className="px-4 py-2">In-app</th>
                    <th className="px-4 py-2">Push</th>
                    <th className="px-4 py-2">Sent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((n) => {
                    const s = pushSummary(pushMap[n.id]);
                    return (
                      <tr key={n.id} className={s.failed ? "bg-red-50 dark:bg-red-950/20" : undefined}>
                        <td className="max-w-[320px] px-4 py-2.5">
                          <div className="truncate font-medium">{n.title}</div>
                          {n.message && <div className="truncate text-xs text-muted-foreground">{n.message}</div>}
                        </td>
                        <td className="px-4 py-2.5">{n.recipient?.full_name ?? "—"}</td>
                        <td className="px-4 py-2.5">
                          {n.module ? <Badge variant="outline" className="text-[10px]">{labels.get(n.module) ?? n.module}</Badge> : "—"}
                        </td>
                        <td className="px-4 py-2.5">{n.is_read ? "Read" : <span className="text-muted-foreground">Unread</span>}</td>
                        <td className="px-4 py-2.5">
                          <span className={s.tone === "ok" ? "font-medium text-emerald-600" : s.tone === "bad" ? "font-medium text-destructive" : "text-muted-foreground"}>
                            {s.label}
                          </span>
                          {s.failed && (
                            <Button variant="link" size="sm" className="h-auto px-2 py-0" onClick={() => void retry(n)}>
                              Retry
                            </Button>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{format(new Date(n.created_at), "d MMM, p")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {query.hasNextPage && (
            <div className="p-3 text-center">
              <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                {query.isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        "Not sent" means no push was attempted: the user turned push off for the module, it was inside their quiet hours, or it predates delivery logging.
      </p>
    </div>
  );
}
