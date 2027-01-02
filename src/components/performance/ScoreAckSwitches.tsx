import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

// The acknowledgement tables and functions are not in the generated types yet.
const db = supabase as any;

interface Person {
  id: string;
  full_name: string;
  app_user_id: string | null;
  on: boolean;
}

/** Who must acknowledge their score after login. Shown to super admins and HR managers. */
export function ScoreAckSwitches() {
  const { roles } = useAuth();
  const queryClient = useQueryClient();
  const allowed = roles.some((r) => r.role === "super_admin" || r.role === "hr_manager");

  const { data: people = [], error } = useQuery({
    queryKey: ["performance-score-ack-people"],
    enabled: allowed,
    queryFn: async (): Promise<Person[]> => {
      const [employees, settings] = await Promise.all([
        db.from("employees").select("id, full_name, app_user_id").eq("is_active", true).order("full_name"),
        db.from("performance_score_ack_settings").select("employee_id").eq("is_active", true),
      ]);
      if (employees.error) throw employees.error;
      if (settings.error) throw settings.error;
      const on = new Set(settings.data.map((s: { employee_id: string }) => s.employee_id));
      return employees.data.map((e: Omit<Person, "on">) => ({ ...e, on: on.has(e.id) }));
    },
  });

  const set = useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }) => {
      const { error } = await db.rpc("performance_set_score_ack", { p_employee_id: id, p_active: on });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["performance-score-ack-people"] });
      queryClient.invalidateQueries({ queryKey: ["performance-score-acknowledgements"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Score screen after login</CardTitle>
        <p className="text-sm text-muted-foreground">
          Switched on people must acknowledge their daily score, starting with the day you switch them on.
        </p>
      </CardHeader>
      <CardContent className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        {error && <p className="text-sm text-destructive">Could not load employees: {(error as Error).message}</p>}
        {people.map((p) => (
          <label key={p.id} className="flex items-center justify-between gap-3 border-b py-2 text-sm">
            <span>
              {p.full_name}
              {!p.app_user_id && <span className="block text-xs text-muted-foreground">No login linked</span>}
            </span>
            <Switch
              checked={p.on}
              disabled={set.isPending || (!p.app_user_id && !p.on)}
              onCheckedChange={(on) => set.mutate({ id: p.id, on })}
            />
          </label>
        ))}
      </CardContent>
    </Card>
  );
}
