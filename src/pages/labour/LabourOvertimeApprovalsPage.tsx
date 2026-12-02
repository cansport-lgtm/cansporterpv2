import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  OVERTIME_CASES_KEY,
  STATUS_CLASS,
  STATUS_LABEL,
  dayKindLabel,
  fmtRs,
  reviewOvertimeCase,
  useOvertimeAccess,
  useOvertimeCases,
  type OvertimeCase,
  type OvertimeStatus,
} from "@/lib/labourOvertime";

const fmtDate = (d: string | null | undefined) => (d ? format(new Date(d), "dd MMM yyyy") : "-");

/** Super admin's overtime queue: approve or reject cases one by one or in bulk. */
export default function LabourOvertimeApprovalsPage() {
  const queryClient = useQueryClient();
  const { canApprove } = useOvertimeAccess();
  const { data: cases = [], isLoading } = useOvertimeCases();

  const [tab, setTab] = useState<OvertimeStatus>("pending");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<OvertimeCase[] | null>(null);
  const [rejectNotes, setRejectNotes] = useState("");

  const q = search.trim().toLowerCase();
  const visible = cases.filter(
    (c) =>
      c.status === tab &&
      (!q || [c.case_number, c.employee_name, c.employee_code].some((p) => (p || "").toLowerCase().includes(q))),
  );
  const pending = cases.filter((c) => c.status === "pending");
  const pendingTotal = pending.reduce((s, c) => s + Number(c.amount || 0), 0);

  const decide = useMutation({
    mutationFn: async ({ items, approve, notes }: { items: OvertimeCase[]; approve: boolean; notes?: string }) => {
      const results = await Promise.allSettled(items.map((c) => reviewOvertimeCase(c.id, approve, notes)));
      const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      return { done: results.length - failed.length, failed: failed.map((f) => (f.reason as Error).message) };
    },
    onSuccess: ({ done, failed }, { approve }) => {
      queryClient.invalidateQueries({ queryKey: [OVERTIME_CASES_KEY] });
      setSelected(new Set());
      setRejecting(null);
      setRejectNotes("");
      if (done > 0) toast.success(`${done} case${done === 1 ? "" : "s"} ${approve ? "approved" : "rejected"}`);
      if (failed.length > 0) toast.error(failed[0] + (failed.length > 1 ? ` (+${failed.length - 1} more)` : ""));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const selectedItems = pending.filter((c) => selected.has(c.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (!canApprove) {
    return (
      <ERPLayout>
        <p className="p-6 text-muted-foreground">Only a super admin can approve overtime.</p>
      </ERPLayout>
    );
  }

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader
          title="Overtime Approvals"
          description="Review overtime submitted by HR. Approved cases flow into Labour Salary."
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="pt-6">
              <div className="text-sm text-muted-foreground">Awaiting approval</div>
              <div className="text-2xl font-bold">{pending.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-sm text-muted-foreground">Pending amount</div>
              <div className="text-2xl font-bold">{fmtRs(pendingTotal)}</div>
              <div className="text-xs text-muted-foreground">Before absence cover is applied in salary</div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle className="text-base">Cases</CardTitle>
              <Tabs
                value={tab}
                onValueChange={(v) => {
                  setTab(v as OvertimeStatus);
                  setSelected(new Set());
                }}
              >
                <TabsList>
                  <TabsTrigger value="pending">Pending</TabsTrigger>
                  <TabsTrigger value="approved">Approved</TabsTrigger>
                  <TabsTrigger value="rejected">Rejected</TabsTrigger>
                </TabsList>
              </Tabs>
              <Input
                className="w-64"
                placeholder="Search worker or case number"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {tab === "pending" && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">{selectedItems.length} selected</span>
                <Button
                  size="sm"
                  disabled={selectedItems.length === 0 || decide.isPending}
                  onClick={() => decide.mutate({ items: selectedItems, approve: true })}
                >
                  <Check className="mr-1 h-4 w-4" /> Approve selected
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={selectedItems.length === 0 || decide.isPending}
                  onClick={() => setRejecting(selectedItems)}
                >
                  <X className="mr-1 h-4 w-4" /> Reject selected
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {tab === "pending" && (
                    <TableHead className="w-8">
                      <Checkbox
                        aria-label="Select all"
                        checked={visible.length > 0 && visible.every((c) => selected.has(c.id))}
                        onCheckedChange={(on) => setSelected(on ? new Set(visible.map((c) => c.id)) : new Set())}
                      />
                    </TableHead>
                  )}
                  <TableHead>Case</TableHead>
                  <TableHead>Worker</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Hours</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Submitted by</TableHead>
                  <TableHead>{tab === "pending" ? "Decision" : "Status"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-muted-foreground">
                      Loading...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && visible.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-muted-foreground">
                      No {STATUS_LABEL[tab].toLowerCase()} cases.
                    </TableCell>
                  </TableRow>
                )}
                {visible.map((c) => (
                  <TableRow key={c.id}>
                    {tab === "pending" && (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${c.case_number}`}
                          checked={selected.has(c.id)}
                          onCheckedChange={(on) => toggle(c.id, !!on)}
                        />
                      </TableCell>
                    )}
                    <TableCell className="font-medium">{c.case_number}</TableCell>
                    <TableCell>
                      {c.employee_name}
                      <div className="text-xs text-muted-foreground">
                        {c.employee_code} · {c.employee_type === "salary" ? "Salary" : "Daily wage"}
                      </div>
                    </TableCell>
                    <TableCell>
                      {fmtDate(c.overtime_date)}
                      <div className="text-xs text-muted-foreground">{dayKindLabel(c.day_kind)}</div>
                    </TableCell>
                    <TableCell className="text-right">{c.hours}</TableCell>
                    <TableCell className="text-right">
                      {fmtRs(c.amount)}
                      <div className="text-xs text-muted-foreground">
                        {fmtRs(c.hourly_rate)}/h × {c.multiplier}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[240px] truncate" title={c.reason}>
                      {c.reason}
                    </TableCell>
                    <TableCell>{c.submitted_by_name || "-"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {c.status === "pending" ? (
                        <div className="flex gap-2">
                          <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ items: [c], approve: true })}>
                            Approve
                          </Button>
                          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => setRejecting([c])}>
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <>
                          <Badge className={STATUS_CLASS[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                          {c.review_notes && <div className="mt-1 text-xs text-muted-foreground">{c.review_notes}</div>}
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Reject {rejecting?.length === 1 ? rejecting[0].case_number : `${rejecting?.length ?? 0} cases`}
            </DialogTitle>
          </DialogHeader>
          <Textarea
            rows={3}
            placeholder="Reason for rejecting (shown to HR)"
            value={rejectNotes}
            onChange={(e) => setRejectNotes(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>
              Back
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectNotes.trim() || decide.isPending}
              onClick={() => rejecting && decide.mutate({ items: rejecting, approve: false, notes: rejectNotes })}
            >
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ERPLayout>
  );
}
