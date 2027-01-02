import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { AutoCodeField } from "@/components/shared/AutoCodeField";
import { DataTable } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2 } from "lucide-react";

interface MonthlyKPI {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  weight: number;
  max_score: number;
  target_direction?: string;
  is_active: boolean;
}

export default function MonthlyKPIMasterPage() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingKPI, setEditingKPI] = useState<MonthlyKPI | null>(null);
  const [form, setForm] = useState({ code: "", name: "", description: "", category: "general", weight: "1", max_score: "100", target_direction: "higher" });

  const { data: kpis = [], isLoading } = useQuery({
    queryKey: ["monthly-kpis"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("performance_monthly_kpis")
        .select("*")
        .order("code");
      if (error) throw error;
      return data as MonthlyKPI[];
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: typeof form) => {
      const payload = {
        name: values.name,
        description: values.description || null,
        category: values.category || "general",
        weight: parseFloat(values.weight) || 1,
        max_score: parseFloat(values.max_score) || 100,
        target_direction: values.target_direction,
      };
      if (editingKPI) {
        const { error } = await supabase.from("performance_monthly_kpis").update(payload).eq("id", editingKPI.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("performance_monthly_kpis").insert({ ...payload, code: "" });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["monthly-kpis"] });
      toast({ title: editingKPI ? "KPI updated" : "KPI created" });
      setDialogOpen(false);
      resetForm();
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const refreshKpis = () => {
    queryClient.invalidateQueries({ queryKey: ["monthly-kpis"] });
    queryClient.invalidateQueries({ queryKey: ["monthly-kpis-active"] });
  };

  const setActiveMutation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.from("performance_monthly_kpis").update({ is_active: active }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, { active }) => {
      refreshKpis();
      toast({ title: active ? "KPI activated" : "KPI deactivated" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Deleting a KPI also deletes its goals, daily entries and scores, so a used one is only deactivated.
  const deleteMutation = useMutation({
    mutationFn: async (kpi: MonthlyKPI) => {
      const tables = ["performance_monthly_goals", "performance_daily_tracking", "performance_daily_scores", "performance_monthly_scores"];
      const counts = await Promise.all(tables.map(async (table) => {
        // Not all of these tables are in the generated types.
        const { count, error } = await (supabase as any).from(table).select("id", { count: "exact", head: true }).eq("kpi_id", kpi.id);
        if (error) throw error;
        return count ?? 0;
      }));
      if (counts.some((n) => n > 0)) {
        if (!kpi.is_active) throw new Error("This KPI has history, so it cannot be deleted. It is already inactive.");
        if (confirm(`"${kpi.name}" has goals or scores, so it cannot be deleted.\n\nDeactivate it instead? Its history is kept.`)) {
          await setActiveMutation.mutateAsync({ id: kpi.id, active: false });
        }
        return false;
      }
      if (!confirm(`Delete "${kpi.name}"? It has no goals or scores.`)) return false;
      const { error } = await supabase.from("performance_monthly_kpis").delete().eq("id", kpi.id);
      if (error) throw error;
      return true;
    },
    onSuccess: (deleted) => {
      if (!deleted) return;
      refreshKpis();
      toast({ title: "KPI deleted" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const resetForm = () => {
    setForm({ code: "", name: "", description: "", category: "general", weight: "1", max_score: "100", target_direction: "higher" });
    setEditingKPI(null);
  };

  const openEdit = (kpi: MonthlyKPI) => {
    setEditingKPI(kpi);
    setForm({
      code: kpi.code,
      name: kpi.name,
      description: kpi.description || "",
      category: kpi.category || "general",
      weight: String(kpi.weight),
      max_score: String(kpi.max_score),
      target_direction: kpi.target_direction || "higher",
    });
    setDialogOpen(true);
  };

  const columns = [
    { header: "Code", key: "code" as const },
    { header: "Name", key: "name" as const },
    { header: "Category", key: "category" as const },
    { header: "Weight", key: "weight" as const },
    { header: "Max Score", key: "max_score" as const },
    {
      header: "Better when",
      key: "target_direction" as const,
      render: (item: MonthlyKPI) => (item.target_direction === "lower" ? "Lower" : "Higher"),
    },
    {
      header: "Status",
      key: "is_active" as const,
      render: (item: MonthlyKPI) => (
        <Badge variant={item.is_active ? "default" : "secondary"}>
          {item.is_active ? "Active" : "Inactive"}
        </Badge>
      ),
    },
    {
      header: "Actions",
      key: "id" as const,
      render: (item: MonthlyKPI) => (
        <div className="flex gap-2">
          <Button size="icon" variant="ghost" onClick={() => openEdit(item)}>
            <Pencil className="h-4 w-4" />
          </Button>
          {!item.is_active && (
            <Button size="sm" variant="ghost" onClick={() => setActiveMutation.mutate({ id: item.id, active: true })}>
              Activate
            </Button>
          )}
          <Button size="icon" variant="ghost" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(item)}>
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader
          title="Monthly KPI Master"
          description="Define KPIs for monthly performance tracking"
          action={{
            label: "Add KPI",
            onClick: () => { resetForm(); setDialogOpen(true); },
            icon: Plus,
          }}
        />
        <DataTable columns={columns} data={kpis} />

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingKPI ? "Edit KPI" : "Add Monthly KPI"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <AutoCodeField
                  entity="performance_monthly_kpis"
                  value={editingKPI?.code}
                  isEdit={!!editingKPI}
                  label="Code"
                />
                <div>
                  <Label>Category</Label>
                  <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="general" />
                </div>
              </div>
              <div>
                <Label>Name</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="KPI Name" />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <Label>Better when the actual is</Label>
                <Select value={form.target_direction} onValueChange={(v) => setForm({ ...form, target_direction: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="higher">Higher (output, sales, visits)</SelectItem>
                    <SelectItem value="lower">Lower (rejection, leakage, wastage)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Weight</Label>
                  <Input type="number" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
                </div>
                <div>
                  <Label>Max Score</Label>
                  <Input type="number" value={form.max_score} onChange={(e) => setForm({ ...form, max_score: e.target.value })} />
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button onClick={() => saveMutation.mutate(form)} disabled={!form.name}>
                {editingKPI ? "Update" : "Create"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </ERPLayout>
  );
}
