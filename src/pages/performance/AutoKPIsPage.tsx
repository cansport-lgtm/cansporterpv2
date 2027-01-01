import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO, subDays } from "date-fns";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { todayKarachi } from "@/lib/biometricAttendance";

// These tables are not in the generated types yet.
const db = supabase as any;

const SOURCES: Record<string, string> = {
  qa_inspections: "QA inspections against QA targets",
  rw_report_submission: "R&W daily report submitted on time",
};

async function rows(query: any) {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export default function AutoKPIsPage() {
  const queryClient = useQueryClient();
  const today = todayKarachi();
  const [kpi, setKpi] = useState({ code: "", name: "", source: "qa_inspections" });
  const [assign, setAssign] = useState({ employee_id: "", kpi_id: "", weight: "", start_date: today });

  const { data: kpis = [] } = useQuery<any[]>({
    queryKey: ["performance-auto-kpis"],
    queryFn: () => rows(db.from("performance_auto_kpis").select("*").order("code")),
  });
  const { data: assignments = [] } = useQuery<any[]>({
    queryKey: ["performance-auto-assignments"],
    queryFn: () =>
      rows(db.from("performance_auto_assignments").select("*, employees(employee_code, full_name), performance_auto_kpis(name)").order("start_date")),
  });
  const { data: employees = [] } = useQuery<any[]>({
    queryKey: ["employees-active"],
    queryFn: () => rows(db.from("employees").select("id, employee_code, full_name").eq("is_active", true).order("full_name")),
  });

  const save = useMutation({
    mutationFn: async (write: () => PromiseLike<{ error: any }>) => {
      const { error } = await write();
      if (error) throw new Error(error.code === "23505" ? "This already exists." : error.message);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["performance-auto-kpis"] });
      queryClient.invalidateQueries({ queryKey: ["performance-auto-assignments"] });
      toast.success("Saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Past days are scored straight away; otherwise they would wait for the nightly run.
  const calculate = async (startDate: string) => {
    if (startDate >= today) return;
    const yesterday = subDays(parseISO(today), 1);
    // The database calculates at most about three months in one go.
    const earliest = format(subDays(yesterday, 92), "yyyy-MM-dd");
    const { error } = await db.rpc("performance_compute_daily_scores", {
      p_from: startDate > earliest ? startDate : earliest,
      p_to: format(yesterday, "yyyy-MM-dd"),
    });
    if (error) {
      toast.error(`Assigned, but scores were not calculated: ${error.message}`);
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["performance-daily-scores"] });
    queryClient.invalidateQueries({ queryKey: ["daily-tracking-auto"] });
    toast.success("Scores calculated");
  };

  const addKpi = () => {
    if (!kpi.code.trim() || !kpi.name.trim()) return toast.error("Enter a code and a name.");
    save.mutate(() => db.from("performance_auto_kpis").insert({ ...kpi, code: kpi.code.trim(), name: kpi.name.trim() }), {
      onSuccess: () => setKpi({ code: "", name: "", source: "qa_inspections" }),
    });
  };

  const addAssignment = () => {
    const weight = Number(assign.weight);
    if (!assign.employee_id || !assign.kpi_id || !assign.start_date || !(weight > 0 && weight <= 100)) {
      return toast.error("Choose an employee, KPI, start date and a weight from 1 to 100.");
    }
    const open = assignments.some((a) => a.employee_id === assign.employee_id && a.kpi_id === assign.kpi_id && !a.end_date);
    if (open) return toast.error("This person already has this KPI. End it first.");
    const startDate = assign.start_date;
    save.mutate(() => db.from("performance_auto_assignments").insert({ ...assign, weight }), {
      onSuccess: () => {
        setAssign({ employee_id: "", kpi_id: "", weight: "", start_date: today });
        calculate(startDate);
      },
    });
  };

  const end = (a: any) => {
    // A KPI that has not started yet is simply removed.
    if (a.start_date >= today) {
      if (confirm("Remove this assignment?")) save.mutate(() => db.from("performance_auto_assignments").delete().eq("id", a.id));
      return;
    }
    const last = format(subDays(parseISO(today), 1), "yyyy-MM-dd");
    if (confirm(`Stop scoring after ${format(parseISO(last), "d MMM yyyy")}? Past scores are kept.`)) {
      save.mutate(() => db.from("performance_auto_assignments").update({ end_date: last }).eq("id", a.id));
    }
  };

  const day = (d: string) => format(parseISO(d), "d MMM yyyy");

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader title="Auto KPIs" description="Scored each night from another module, out of 100." />
        <Tabs defaultValue="assignments">
          <TabsList>
            <TabsTrigger value="assignments">Assignments</TabsTrigger>
            <TabsTrigger value="kpis">Auto KPI list</TabsTrigger>
          </TabsList>

          <TabsContent value="assignments" className="space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-end gap-3 p-4">
                <div>
                  <Label className="text-xs">Employee</Label>
                  <Select value={assign.employee_id} onValueChange={(v) => setAssign({ ...assign, employee_id: v })}>
                    <SelectTrigger className="w-[220px]"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.employee_code} - {e.full_name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Auto KPI</Label>
                  <Select value={assign.kpi_id} onValueChange={(v) => setAssign({ ...assign, kpi_id: v })}>
                    <SelectTrigger className="w-[220px]"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>{kpis.filter((k) => k.is_active).map((k) => <SelectItem key={k.id} value={k.id}>{k.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Weight</Label>
                  <Input type="number" min="1" max="100" className="w-[90px]" value={assign.weight} onChange={(e) => setAssign({ ...assign, weight: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">Start date</Label>
                  <Input type="date" min="2026-12-01" className="w-[160px]" value={assign.start_date} onChange={(e) => setAssign({ ...assign, start_date: e.target.value })} />
                </div>
                <Button onClick={addAssignment} disabled={save.isPending}>Assign</Button>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Auto KPI</TableHead>
                      <TableHead className="text-right">Weight</TableHead>
                      <TableHead>From</TableHead>
                      <TableHead>Until</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assignments.length === 0 && (
                      <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No assignments yet.</TableCell></TableRow>
                    )}
                    {assignments.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="font-medium">{a.employees?.full_name}</TableCell>
                        <TableCell>{a.performance_auto_kpis?.name}</TableCell>
                        <TableCell className="text-right">{Number(a.weight)}</TableCell>
                        <TableCell>{day(a.start_date)}</TableCell>
                        <TableCell>{a.end_date ? day(a.end_date) : "Ongoing"}</TableCell>
                        <TableCell className="text-right">
                          {!a.end_date && <Button size="sm" variant="ghost" onClick={() => end(a)}>{a.start_date >= today ? "Remove" : "End"}</Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="kpis" className="space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-end gap-3 p-4">
                <div>
                  <Label className="text-xs">Code</Label>
                  <Input className="w-[140px]" value={kpi.code} onChange={(e) => setKpi({ ...kpi, code: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">Name</Label>
                  <Input className="w-[240px]" value={kpi.name} onChange={(e) => setKpi({ ...kpi, name: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">Source</Label>
                  <Select value={kpi.source} onValueChange={(v) => setKpi({ ...kpi, source: v })}>
                    <SelectTrigger className="w-[280px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(SOURCES).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <Button onClick={addKpi} disabled={save.isPending}>Add</Button>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Source</TableHead><TableHead /></TableRow>
                  </TableHeader>
                  <TableBody>
                    {kpis.map((k) => (
                      <TableRow key={k.id}>
                        <TableCell className="font-mono text-xs">{k.code}</TableCell>
                        <TableCell>{k.name}</TableCell>
                        <TableCell>{SOURCES[k.source] ?? k.source}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="ghost" onClick={() => save.mutate(() => db.from("performance_auto_kpis").update({ is_active: !k.is_active }).eq("id", k.id))}>
                            {k.is_active ? "Deactivate" : "Activate"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ERPLayout>
  );
}
