import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useNotificationModules, type NotificationModule } from "@/hooks/useNotificationPreferences";

export function AdminModulesTab() {
  const queryClient = useQueryClient();
  const { data: modules = [], isLoading } = useNotificationModules();
  const [rows, setRows] = useState<NotificationModule[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => setRows(modules), [modules]);

  const patch = (key: string, p: Partial<NotificationModule>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const changed = rows.filter((r) => {
    const o = modules.find((m) => m.key === r.key);
    return o && (o.label !== r.label || (o.description ?? "") !== (r.description ?? "") || o.mandatory !== r.mandatory);
  });

  const save = async () => {
    if (rows.some((r) => !r.label.trim())) {
      toast({ title: "Every module needs a name", variant: "destructive" });
      return;
    }
    setSaving(true);
    const results = await Promise.all(
      changed.map((r) =>
        supabase
          .from("notification_modules")
          .update({ label: r.label.trim(), description: r.description?.trim() || null, mandatory: r.mandatory })
          .eq("key", r.key),
      ),
    );
    setSaving(false);
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      toast({ title: "Could not save", description: failed.error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Module defaults saved" });
    queryClient.invalidateQueries({ queryKey: ["notification-modules"] });
  };

  if (isLoading) return <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Rename modules and mark which ones are <b>Required</b>. Users cannot mute a Required module, and it overrides their mute-all, severity and quiet-hours settings.
      </p>
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            {rows.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <code className="w-40 shrink-0 text-xs text-muted-foreground">{m.key}</code>
                <Input className="w-[200px]" aria-label={`${m.key} name`} value={m.label} onChange={(e) => patch(m.key, { label: e.target.value })} />
                <Input className="min-w-[200px] flex-1" aria-label={`${m.key} description`} placeholder="Description" value={m.description ?? ""} onChange={(e) => patch(m.key, { description: e.target.value })} />
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={m.mandatory} onCheckedChange={(v) => patch(m.key, { mandatory: v })} aria-label={`${m.label} required`} />
                  Required
                </label>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <div className="flex items-center justify-end gap-3">
        {changed.length > 0 && <Badge variant="outline">{changed.length} unsaved</Badge>}
        <Button disabled={changed.length === 0 || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}
