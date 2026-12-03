import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import {
  OVERTIME_CASES_KEY,
  STATUS_CLASS,
  STATUS_LABEL,
  cancelOvertimeCase,
  dayKindLabel,
  fmtRs,
  quoteOvertime,
  submitOvertimeCase,
  useOvertimeAccess,
  useOvertimeCases,
  type OvertimeStatus,
} from "@/lib/labourOvertime";

const fmtDate = (d: string | null | undefined) => (d ? format(new Date(d), "dd MMM yyyy") : "-");

/**
 * HR manager's overtime page: submit overtime for a worker on a Sunday or public
 * holiday and follow it through approval. The amount is calculated by the
 * database (hours × daily rate / 11 × 1.5); the form only previews it.
 */
export default function LabourOvertimePage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { canSubmit, canApprove } = useOvertimeAccess();

  const [employeeId, setEmployeeId] = useState("");
  const [date, setDate] = useState("");
  const [hours, setHours] = useState("");
  const [reason, setReason] = useState("");
  const [tab, setTab] = useState<"all" | OvertimeStatus>("all");

  const { data: employees = [] } = useQuery({
    queryKey: ["labour-employees-overtime"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("labour_employees")
        .select("id, employee_code, full_name, employee_type")
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: cases = [], isLoading } = useOvertimeCases();

  const hoursNum = parseFloat(hours);
  const hoursValid = Number.isFinite(hoursNum) && hoursNum > 0 && hoursNum <= 24;

  // Live price from the database; its error says why a date is not allowed.
  const quote = useQuery({
    queryKey: ["labour-overtime-quote", employeeId, date, hoursValid ? hoursNum : null],
    enabled: !!employeeId && !!date,
    retry: false,
    queryFn: () => quoteOvertime(employeeId, date, hoursValid ? hoursNum : null),
  });

  const submit = useMutation({
    mutationFn: () => submitOvertimeCase(employeeId, date, hoursNum, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OVERTIME_CASES_KEY] });
      toast.success("Overtime submitted for approval");
      setHours("");
      setReason("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => cancelOvertimeCase(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OVERTIME_CASES_KEY] });
      toast.success("Overtime case cancelled");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const counts = useMemo(() => {
    const c = { pending: 0, approved: 0, rejected: 0, cancelled: 0 } as Record<OvertimeStatus, number>;
    cases.forEach((x) => (c[x.status] += 1));
    return c;
  }, [cases]);

  const visible = cases.filter((c) => tab === "all" || c.status === tab);
  const canSubmitNow =
    canSubmit && !!employeeId && !!date && hoursValid && reason.trim().length >= 5 && !!quote.data && !quote.error;

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader
          title="Overtime Management"
          description="Overtime on Sundays and public holidays. The super admin approves each case before it reaches Labour Salary."
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(["pending", "approved", "rejected"] as OvertimeStatus[]).map((s) => (
            <Card key={s}>
              <CardContent className="pt-6">
                <div className="text-sm text-muted-foreground">{STATUS_LABEL[s]}</div>
                <div className="text-2xl font-bold">{counts[s]}</div>
              </CardContent>
            </Card>
          ))}
          <Card>
            <CardContent className="pt-6">
              <div className="text-sm text-muted-foreground">Total cases</div>
              <div className="text-2xl font-bold">{cases.length}</div>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          {canSubmit && (
            <Card className="self-start">
              <CardHeader>
                <CardTitle className="text-base">New overtime case</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Worker</Label>
                  <Select value={employeeId} onValueChange={setEmployeeId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select worker" />
                    </SelectTrigger>
                    <SelectContent>
                      {employees.map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.employee_code} · {e.full_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ot-date">Overtime date</Label>
                  <Input id="ot-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                  {quote.data && (
                    <Badge variant="outline" className="bg-green-600/10 text-green-700">
                      {dayKindLabel(quote.data.day_kind)}
                      {quote.data.holiday_name ? ` · ${quote.data.holiday_name}` : ""}
                    </Badge>
                  )}
                  {quote.error && <p className="text-sm text-destructive">{(quote.error as Error).message}</p>}
                  {!date && <p className="text-xs text-muted-foreground">Only Sundays and public holidays can be submitted.</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ot-hours">Overtime hours</Label>
                  <Input
                    id="ot-hours"
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                  />
                </div>

                {quote.data && (
                  <div className="rounded-md bg-muted p-3 text-sm">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Hourly rate (daily {fmtRs(quote.data.daily_rate)} ÷ 11)</span>
                      <span>{fmtRs(quote.data.hourly_rate)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Multiplier</span>
                      <span>× {quote.data.multiplier}</span>
                    </div>
                    <div className="mt-1 flex justify-between font-semibold">
                      <span>Amount</span>
                      <span>{hoursValid && quote.data.amount != null ? fmtRs(quote.data.amount) : "-"}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="ot-reason">Reason</Label>
                  <Textarea id="ot-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>

                <p className="text-xs text-muted-foreground">
                  When approved, salary-based workers' overtime days first cover their absent days (paid as worked
                  days); only the remaining overtime is paid.
                </p>

                <Button className="w-full" disabled={!canSubmitNow || submit.isPending} onClick={() => submit.mutate()}>
                  Submit for approval
                </Button>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Submitted cases</CardTitle>
              <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
                <TabsList>
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="pending">Pending</TabsTrigger>
                  <TabsTrigger value="approved">Approved</TabsTrigger>
                  <TabsTrigger value="rejected">Rejected</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Case</TableHead>
                    <TableHead>Worker</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Hours</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground">
                        Loading...
                      </TableCell>
                    </TableRow>
                  )}
                  {!isLoading && visible.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground">
                        No overtime cases.
                      </TableCell>
                    </TableRow>
                  )}
                  {visible.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.case_number}</TableCell>
                      <TableCell>
                        {c.employee_name}
                        <div className="text-xs text-muted-foreground">{c.employee_code}</div>
                      </TableCell>
                      <TableCell>
                        {fmtDate(c.overtime_date)}
                        <div className="text-xs text-muted-foreground">{dayKindLabel(c.day_kind)}</div>
                      </TableCell>
                      <TableCell className="text-right">{c.hours}</TableCell>
                      <TableCell className="text-right">{fmtRs(c.amount)}</TableCell>
                      <TableCell>
                        <Badge className={STATUS_CLASS[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                        {c.review_notes && <div className="mt-1 text-xs text-muted-foreground">{c.review_notes}</div>}
                      </TableCell>
                      <TableCell className="text-right">
                        {c.status === "pending" && (c.submitted_by === user?.id || canApprove) && (
                          <Button size="sm" variant="outline" onClick={() => cancel.mutate(c.id)}>
                            Cancel
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>
    </ERPLayout>
  );
}
