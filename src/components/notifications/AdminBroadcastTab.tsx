import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Constants, type Database } from "@/integrations/supabase/types";
import { useNotificationModules } from "@/hooks/useNotificationPreferences";

type AppRole = Database["public"]["Enums"]["app_role"];
type Audience = "all" | "roles" | "users";

const ROLES = Constants.public.Enums.app_role as readonly AppRole[];
const label = (r: string) => r.replace(/_/g, " ");

function describeAudience(a: unknown): string {
  const o = (a ?? {}) as { all?: boolean; roles?: string[]; users?: string[] };
  if (o.all) return "Everyone";
  if (o.roles) return `Roles: ${o.roles.map(label).join(", ")}`;
  if (o.users) return `${o.users.length} user${o.users.length === 1 ? "" : "s"}`;
  return "—";
}

export function AdminBroadcastTab() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: modules = [] } = useNotificationModules();

  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [type, setType] = useState("info");
  const [module, setModule] = useState("general");
  const [link, setLink] = useState("");
  const [audience, setAudience] = useState<Audience>("all");
  const [roles, setRoles] = useState<Set<AppRole>>(new Set());
  const [userIds, setUserIds] = useState<Set<string>>(new Set());
  const [userSearch, setUserSearch] = useState("");
  const [sending, setSending] = useState(false);

  const { data: users = [] } = useQuery({
    queryKey: ["notification-admin-users", userSearch],
    enabled: audience === "users",
    queryFn: async () => {
      let q = supabase.from("app_users").select("id, full_name, designation").eq("is_active", true).order("full_name").limit(30);
      const term = userSearch.trim().replace(/[%,()]/g, " ");
      if (term) q = q.ilike("full_name", `%${term}%`);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });

  // Live audience size, so the admin sees who the send will reach.
  const { data: audienceSize } = useQuery({
    queryKey: ["notification-admin-audience", audience, Array.from(roles).sort().join(","), userIds.size],
    queryFn: async () => {
      if (audience === "users") return userIds.size;
      if (audience === "all") {
        const { count, error } = await supabase.from("app_users").select("*", { count: "exact", head: true }).eq("is_active", true);
        if (error) throw error;
        return count ?? 0;
      }
      if (roles.size === 0) return 0;
      const { data, error } = await supabase
        .from("user_roles")
        .select("user_id, app_users!inner(is_active)")
        .in("role", Array.from(roles))
        .eq("app_users.is_active", true);
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.user_id)).size;
    },
  });

  const { data: history = [] } = useQuery({
    queryKey: ["notification-broadcasts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("notification_broadcasts").select("*").order("created_at", { ascending: false }).limit(15);
      if (error) throw error;
      return data;
    },
  });

  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    apply(next);
  };

  const canSend =
    title.trim().length > 0 &&
    (audience === "all" || (audience === "roles" && roles.size > 0) || (audience === "users" && userIds.size > 0));

  const send = async () => {
    const who = audience === "all" ? "everyone" : `${audienceSize ?? 0} user(s)`;
    if (!window.confirm(`Send "${title.trim()}" to ${who}?`)) return;
    setSending(true);
    const { data, error } = await supabase.rpc("broadcast_notification", {
      p_title: title.trim(),
      p_message: message.trim() || undefined,
      p_type: type,
      p_module: module,
      p_link: link.trim() || undefined,
      p_all: audience === "all",
      p_roles: audience === "roles" ? Array.from(roles) : undefined,
      p_user_ids: audience === "users" ? Array.from(userIds) : undefined,
      p_created_by: user?.id,
    });
    setSending(false);
    if (error) {
      toast({ title: "Broadcast failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Broadcast sent", description: `Delivered to ${data} inbox${data === 1 ? "" : "es"}.` });
    setTitle("");
    setMessage("");
    setLink("");
    queryClient.invalidateQueries({ queryKey: ["notification-broadcasts"] });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader className="pb-2"><CardTitle className="text-base">New broadcast</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bc-title">Title</Label>
            <Input id="bc-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bc-msg">Message</Label>
            <Textarea id="bc-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1.5">
              <Label>Severity</Label>
              <ToggleGroup type="single" variant="outline" value={type} onValueChange={(v) => v && setType(v)}>
                <ToggleGroupItem value="info">Info</ToggleGroupItem>
                <ToggleGroupItem value="success">Success</ToggleGroupItem>
                <ToggleGroupItem value="warning">Warning</ToggleGroupItem>
                <ToggleGroupItem value="error">Alert</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="space-y-1.5">
              <Label>Module</Label>
              <Select value={module} onValueChange={setModule}>
                <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>{modules.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bc-link">Link (optional, in-app route)</Label>
            <Input id="bc-link" placeholder="/purchase/orders" value={link} onChange={(e) => setLink(e.target.value)} />
          </div>

          <div className="space-y-2">
            <Label>Audience</Label>
            <ToggleGroup type="single" variant="outline" value={audience} onValueChange={(v) => v && setAudience(v as Audience)}>
              <ToggleGroupItem value="all">Everyone</ToggleGroupItem>
              <ToggleGroupItem value="roles">By role</ToggleGroupItem>
              <ToggleGroupItem value="users">Specific users</ToggleGroupItem>
            </ToggleGroup>

            {audience === "roles" && (
              <div className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto rounded-md border border-border p-3 sm:grid-cols-3">
                {ROLES.map((r) => (
                  <label key={r} className="flex items-center gap-2 text-sm capitalize">
                    <Checkbox checked={roles.has(r)} onCheckedChange={() => toggle(roles, r, setRoles)} />
                    {label(r)}
                  </label>
                ))}
              </div>
            )}

            {audience === "users" && (
              <div className="space-y-2 rounded-md border border-border p-3">
                <Input placeholder="Search users…" value={userSearch} onChange={(e) => setUserSearch(e.target.value)} />
                <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                  {users.map((u) => (
                    <li key={u.id}>
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox checked={userIds.has(u.id)} onCheckedChange={() => toggle(userIds, u.id, setUserIds)} />
                        {u.full_name}
                        {u.designation && <span className="text-xs text-muted-foreground">{u.designation}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3">
            <span className="text-sm text-muted-foreground">
              {audienceSize === undefined ? "" : `Will reach up to ${audienceSize} active user${audienceSize === 1 ? "" : "s"}`}
            </span>
            <Button disabled={!canSend || sending} onClick={() => void send()}>
              {sending ? "Sending…" : "Send broadcast"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            People who muted the chosen module will not receive it. Use a Required module (System, Stock, Purchase) for messages everyone must get.
          </p>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader className="pb-2"><CardTitle className="text-base">Recent broadcasts</CardTitle></CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No broadcasts sent yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {history.map((b) => (
                <li key={b.id} className="space-y-1 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 truncate text-sm font-medium">{b.title}</span>
                    <Badge variant="outline" className="text-[10px]">{b.recipient_count} sent</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {describeAudience(b.audience)} · {format(new Date(b.created_at), "d MMM, p")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
