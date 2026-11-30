import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";

export function AdminRetentionTab() {
  const queryClient = useQueryClient();
  const [days, setDays] = useState("90");
  const [busy, setBusy] = useState(false);

  const { data: saved } = useQuery({
    queryKey: ["notification-retention"],
    queryFn: async () => {
      const { data, error } = await supabase.from("notification_config").select("value").eq("key", "retention_days").maybeSingle();
      if (error) throw error;
      return Number(data?.value ?? 0);
    },
  });

  useEffect(() => {
    if (saved !== undefined) setDays(String(saved));
  }, [saved]);

  const value = Number(days);
  const valid = Number.isInteger(value) && value >= 0;

  const save = async () => {
    setBusy(true);
    const { error } = await supabase
      .from("notification_config")
      .upsert({ key: "retention_days", value: String(value), updated_at: new Date().toISOString() }, { onConflict: "key" });
    setBusy(false);
    if (error) toast({ title: "Could not save", description: error.message, variant: "destructive" });
    else {
      toast({ title: "Retention saved" });
      queryClient.invalidateQueries({ queryKey: ["notification-retention"] });
    }
  };

  const purgeNow = async () => {
    if (value <= 0) return;
    if (!window.confirm(`Permanently delete every READ notification older than ${value} days?`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("purge_old_notifications", { p_days: value });
    setBusy(false);
    if (error) toast({ title: "Purge failed", description: error.message, variant: "destructive" });
    else toast({ title: "Purge complete", description: `${data} notification(s) deleted.` });
  };

  return (
    <Card className="max-w-xl">
      <CardHeader className="pb-2"><CardTitle className="text-base">Retention</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          A daily job deletes <b>read</b> notifications (and push delivery logs) older than this many days. Unread notifications are never deleted. Set 0 to keep everything.
        </p>
        <div className="flex items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ret-days">Keep read notifications for (days)</Label>
            <Input id="ret-days" type="number" min={0} className="w-[160px]" value={days} onChange={(e) => setDays(e.target.value)} />
          </div>
          <Button disabled={!valid || busy || value === saved} onClick={() => void save()}>Save</Button>
        </div>
        <div className="border-t border-border pt-4">
          <Button variant="outline" disabled={!valid || value <= 0 || busy} onClick={() => void purgeNow()}>
            Purge now
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">Runs the same cleanup immediately using the value above.</p>
        </div>
      </CardContent>
    </Card>
  );
}
