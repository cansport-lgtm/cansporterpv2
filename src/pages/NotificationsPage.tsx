import { useEffect, useMemo, useState } from "react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Archive, ArchiveRestore, Bell, CheckCheck, Mail, MailOpen, Search, Settings, ShieldCheck, Trash2 } from "lucide-react";
import { format, isToday, isYesterday } from "date-fns";
import { useNavigate } from "react-router-dom";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications, type SystemNotification } from "@/hooks/useNotifications";
import {
  DEFAULT_INBOX_FILTERS,
  useNotificationInbox,
  type DateRange,
  type InboxFilters,
  type InboxView,
} from "@/hooks/useNotificationInbox";
import { useNotificationModules } from "@/hooks/useNotificationPreferences";
import { cn } from "@/lib/utils";

const TYPE_BADGES: Record<string, { label: string; className: string }> = {
  info: { label: "Info", className: "bg-blue-500/10 text-blue-600 border-blue-500/20" },
  success: { label: "Success", className: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" },
  warning: { label: "Warning", className: "bg-amber-500/10 text-amber-600 border-amber-500/20" },
  error: { label: "Alert", className: "bg-red-500/10 text-red-600 border-red-500/20" },
};

function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEEE, d MMM yyyy");
}

export default function NotificationsPage() {
  const { unreadCount, markAllRead } = useNotifications();
  const [filters, setFilters] = useState<InboxFilters>(DEFAULT_INBOX_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const { hasRole } = useAuth();

  const { data: modules = [] } = useNotificationModules();
  const moduleLabel = useMemo(() => new Map(modules.map((m) => [m.key, m.label])), [modules]);

  const { notifications, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage, setRead, setArchived, remove } =
    useNotificationInbox(filters);

  // Debounce the search box so we don't query on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.search === searchInput ? f : { ...f, search: searchInput })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Selection never outlives the list it was made on.
  useEffect(() => {
    setSelected(new Set());
  }, [filters]);

  const update = (patch: Partial<InboxFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const groups = useMemo(() => {
    const out: { label: string; items: SystemNotification[] }[] = [];
    for (const n of notifications) {
      const label = dayLabel(n.created_at);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [notifications]);

  const ids = Array.from(selected);
  const allSelected = notifications.length > 0 && selected.size === notifications.length;
  const archivedView = filters.view === "archived";

  const run = async (action: () => Promise<void>, done?: string) => {
    try {
      await action();
      setSelected(new Set());
      if (done) toast({ title: done });
    } catch (e) {
      toast({ title: "Action failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleClick = (n: SystemNotification) => {
    if (!n.is_read) void setRead([n.id], true);
    if (n.link) navigate(n.link);
  };

  const filtersActive =
    filters.module !== "all" || filters.type !== "all" || filters.range !== "all" || filters.search !== "";

  return (
    <ERPLayout>
      <div className="space-y-5">
        <PageHeader title="Notifications" description="System notifications addressed to you" icon={Bell}>
          {hasRole("super_admin") && (
            <Button variant="outline" size="sm" onClick={() => navigate("/notifications/admin")}>
              <ShieldCheck className="h-4 w-4 mr-2" />
              Admin
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => navigate("/notifications/settings")}>
            <Settings className="h-4 w-4 mr-2" />
            Preferences
          </Button>
          {unreadCount > 0 && (
            <Button variant="outline" size="sm" onClick={() => void markAllRead()}>
              <CheckCheck className="h-4 w-4 mr-2" />
              Mark all read
            </Button>
          )}
        </PageHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={filters.view} onValueChange={(v) => update({ view: v as InboxView })}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="unread">Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}</TabsTrigger>
              <TabsTrigger value="archived">Archived</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Search title or message…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <Select value={filters.module} onValueChange={(v) => update({ module: v })}>
            <SelectTrigger className="w-[160px]">
              <SelectValue placeholder="Module" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All modules</SelectItem>
              {modules.map((m) => (
                <SelectItem key={m.key} value={m.key}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filters.type} onValueChange={(v) => update({ type: v })}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All severities</SelectItem>
              {Object.entries(TYPE_BADGES).map(([key, b]) => (
                <SelectItem key={key} value={key}>
                  {b.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filters.range} onValueChange={(v) => update({ range: v as DateRange })}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Date" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any time</SelectItem>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
            </SelectContent>
          </Select>

          {filtersActive && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchInput("");
                setFilters((f) => ({ ...DEFAULT_INBOX_FILTERS, view: f.view }));
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
            <span className="text-sm font-medium">{selected.size} selected</span>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => void run(() => setRead(ids, true))}>
              <MailOpen className="h-4 w-4 mr-1.5" />
              Mark read
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void run(() => setRead(ids, false))}>
              <Mail className="h-4 w-4 mr-1.5" />
              Mark unread
            </Button>
            {archivedView ? (
              <Button size="sm" variant="ghost" onClick={() => void run(() => setArchived(ids, false), "Restored")}>
                <ArchiveRestore className="h-4 w-4 mr-1.5" />
                Restore
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => void run(() => setArchived(ids, true), "Archived")}>
                <Archive className="h-4 w-4 mr-1.5" />
                Archive
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => {
                if (window.confirm(`Permanently delete ${ids.length} notification(s)?`)) {
                  void run(() => remove(ids), "Deleted");
                }
              }}
            >
              <Trash2 className="h-4 w-4 mr-1.5" />
              Delete
            </Button>
          </div>
        )}

        <Card>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
            ) : notifications.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                {filtersActive
                  ? "No notifications match these filters"
                  : filters.view === "unread"
                    ? "You're all caught up"
                    : filters.view === "archived"
                      ? "Nothing archived"
                      : "No notifications yet"}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 border-b border-border bg-muted/30 px-4 py-2">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(c) =>
                      setSelected(c ? new Set(notifications.map((n) => n.id)) : new Set())
                    }
                    aria-label="Select all"
                  />
                  <span className="text-xs text-muted-foreground">Select all loaded</span>
                </div>
                {groups.map((g) => (
                  <div key={g.label}>
                    <div className="border-b border-border bg-muted/20 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {g.label}
                    </div>
                    <ul className="divide-y divide-border">
                      {g.items.map((n) => {
                        const badge = TYPE_BADGES[n.type] ?? TYPE_BADGES.info;
                        // Raw-material stock alerts stand out in red.
                        const stockAlert = n.module === "stock" && n.type === "error";
                        return (
                          <li
                            key={n.id}
                            className={cn(
                              "flex items-start gap-3 px-4 py-3 transition-colors",
                              n.link && "cursor-pointer hover:bg-muted/50",
                              !n.is_read && "bg-muted/30",
                              stockAlert &&
                                "border-l-4 border-l-red-600 bg-red-50 hover:bg-red-100/70 dark:bg-red-950/30 dark:hover:bg-red-950/50",
                            )}
                            onClick={() => handleClick(n)}
                          >
                            <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                              <Checkbox
                                checked={selected.has(n.id)}
                                onCheckedChange={() => toggle(n.id)}
                                aria-label={`Select ${n.title}`}
                              />
                            </div>
                            <div className="pt-1.5">
                              <span
                                className={cn("block h-2 w-2 rounded-full", n.is_read ? "bg-border" : "bg-primary")}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={cn(
                                    "text-sm",
                                    !n.is_read ? "font-semibold" : "font-medium",
                                    stockAlert && "text-red-700 dark:text-red-300",
                                  )}
                                >
                                  {n.title}
                                </span>
                                <Badge variant="outline" className={cn("text-[10px]", badge.className)}>
                                  {badge.label}
                                </Badge>
                                {n.module && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {moduleLabel.get(n.module) ?? n.module.replace(/_/g, " ")}
                                  </Badge>
                                )}
                              </div>
                              {n.message && <p className="mt-0.5 text-sm text-muted-foreground">{n.message}</p>}
                              <p className="mt-1 text-xs text-muted-foreground/80">
                                {format(new Date(n.created_at), "PPp")}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              {!n.is_read && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs text-muted-foreground"
                                  onClick={() => void run(() => setRead([n.id], true))}
                                >
                                  Mark read
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground"
                                aria-label={archivedView ? "Restore" : "Archive"}
                                onClick={() => void run(() => setArchived([n.id], archivedView))}
                              >
                                {archivedView ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
                {hasNextPage && (
                  <div className="p-3 text-center">
                    <Button variant="outline" size="sm" disabled={isFetchingNextPage} onClick={fetchNextPage}>
                      {isFetchingNextPage ? "Loading…" : "Load more"}
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </ERPLayout>
  );
}
