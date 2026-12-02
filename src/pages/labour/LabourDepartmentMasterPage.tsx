import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";

interface Dept {
  id: string;
  name: string;
  code: string | null;
}

const LabourDepartmentMasterPage = () => {
  const queryClient = useQueryClient();
  const { user, hasRole } = useAuth();
  const canEdit = hasRole("super_admin") || hasRole("admin") || hasRole("manager");
  const [search, setSearch] = useState("");

  const { data: departments = [] } = useQuery({
    queryKey: ["labour-dept-master-departments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("production_departments")
        .select("id, name, code")
        .eq("is_active", true)
        .order("sequence_order");
      if (error) throw error;
      return data as Dept[];
    },
  });

  const { data: settings = [] } = useQuery({
    queryKey: ["labour-department-settings"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("labour_department_settings")
        .select("department_id, show_in_daily_entry");
      if (error) throw error;
      return data as { department_id: string; show_in_daily_entry: boolean }[];
    },
  });

  // Departments without a settings row are treated as visible.
  const isOn = (id: string) => settings.find((s) => s.department_id === id)?.show_in_daily_entry ?? true;

  const saveMutation = useMutation({
    mutationFn: async ({ ids, value }: { ids: string[]; value: boolean }) => {
      const rows = ids.map((department_id) => ({
        department_id,
        show_in_daily_entry: value,
        updated_by: user?.id ?? null,
        updated_at: new Date().toISOString(),
      }));
      const { error } = await (supabase as any)
        .from("labour_department_settings")
        .upsert(rows, { onConflict: "department_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labour-department-settings"] });
      queryClient.invalidateQueries({ queryKey: ["labour-daily-entry-departments"] });
      toast.success("Department setting saved");
    },
    onError: (e: any) => toast.error(e.message || "Failed to save"),
  });

  const filtered = departments.filter((d) => d.name.toLowerCase().includes(search.toLowerCase()));
  const enabledCount = departments.filter((d) => isOn(d.id)).length;

  return (
    <ERPLayout>
      <PageHeader
        title="Department Master"
        description="Choose which departments appear in Labour Productivity Daily Entry"
      />
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search department..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Badge variant="secondary">{enabledCount} of {departments.length} shown in Daily Entry</Badge>
        {canEdit && (
          <>
            <Button variant="outline" size="sm" disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate({ ids: departments.map((d) => d.id), value: true })}>
              Enable all
            </Button>
            <Button variant="outline" size="sm" disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate({ ids: departments.map((d) => d.id), value: false })}>
              Disable all
            </Button>
          </>
        )}
      </div>
      <div className="rounded-lg border bg-card divide-y">
        {filtered.map((d) => (
          <div key={d.id} className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="font-medium">{d.name}</div>
              {d.code && <div className="text-xs text-muted-foreground">{d.code}</div>}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">Show in Daily Entry</span>
              <Switch
                checked={isOn(d.id)}
                disabled={!canEdit || saveMutation.isPending}
                onCheckedChange={(v) => saveMutation.mutate({ ids: [d.id], value: v })}
              />
            </div>
          </div>
        ))}
        {filtered.length === 0 && <div className="p-6 text-center text-muted-foreground">No departments found</div>}
      </div>
      {!canEdit && <p className="mt-3 text-sm text-muted-foreground">Only admins and managers can change these settings.</p>}
    </ERPLayout>
  );
};

export default LabourDepartmentMasterPage;
