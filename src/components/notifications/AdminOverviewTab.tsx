import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { supabase } from "@/integrations/supabase/client";
import { useNotificationModules } from "@/hooks/useNotificationPreferences";

interface Stats {
  sent: number;
  read: number;
  push_sent: number;
  push_failed: number;
  by_module: { module: string; sent: number; read: number }[];
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-2xl font-bold ${tone === "bad" ? "text-destructive" : ""}`}>{value}</p>
      </CardContent>
    </Card>
  );
}

export function AdminOverviewTab() {
  const [days, setDays] = useState("7");
  const { data: modules = [] } = useNotificationModules();
  const labels = new Map(modules.map((m) => [m.key, m.label]));

  const { data, isLoading } = useQuery({
    queryKey: ["notification-admin-stats", days],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("notification_admin_stats", { p_days: Number(days) });
      if (error) throw error;
      return data as unknown as Stats;
    },
  });

  const pct = (a: number, b: number) => (b === 0 ? "–" : `${Math.round((a / b) * 100)}%`);
  const pushTotal = (data?.push_sent ?? 0) + (data?.push_failed ?? 0);

  return (
    <div className="space-y-4">
      <Tabs value={days} onValueChange={setDays}>
        <TabsList>
          <TabsTrigger value="1">24 hours</TabsTrigger>
          <TabsTrigger value="7">7 days</TabsTrigger>
          <TabsTrigger value="30">30 days</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading || !data ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Notifications sent" value={data.sent.toLocaleString()} />
            <Tile label="Read rate" value={pct(data.read, data.sent)} />
            <Tile label="Push delivered" value={pct(data.push_sent, pushTotal)} />
            <Tile label="Push failed" value={data.push_failed.toLocaleString()} tone={data.push_failed > 0 ? "bad" : undefined} />
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">By module</CardTitle>
            </CardHeader>
            <CardContent>
              {data.by_module.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing sent in this period.</p>
              ) : (
                <ul className="space-y-3">
                  {data.by_module.map((m) => (
                    <li key={m.module} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">{labels.get(m.module) ?? m.module.replace(/_/g, " ")}</span>
                        <span className="text-muted-foreground">
                          {m.sent} sent · {pct(m.read, m.sent)} read
                        </span>
                      </div>
                      <Progress value={m.sent === 0 ? 0 : (m.read / m.sent) * 100} className="h-1.5" />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
