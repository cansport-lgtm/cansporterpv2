import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  COMPANY_ABSENT_APPROVED_KEY,
  COMPANY_ABSENT_CANDIDATES_KEY,
  COMPANY_ABSENT_KEY,
  DAY_PART_LABEL,
  STATUS_CLASS,
  STATUS_LABEL,
  cancelCompanyAbsentRequest,
  reviewCompanyAbsentRequest,
  revokeCompanyAbsent,
  submitCompanyAbsentRequest,
  useCompanyAbsentAccess,
  useCompanyAbsentCandidates,
  useCompanyAbsentRequests,
  type CompanyAbsentDayPart,
  type CompanyAbsentRequest,
  type CompanyAbsentStatus,
} from "@/lib/labourCompanyAbsent";

const fmtDate = (d: string | null | undefined) => (d ? format(new Date(d), "dd MMM yyyy") : "-");
const todayKey = () => format(new Date(), "yyyy-MM-dd");

type Action = { kind: "reject" | "revoke" | "cancel"; items: CompanyAbsentRequest[] };

/**
 * Company Absent (CA): workers absent on a day the company declared them absent.
 * Users with access raise requests; only a super admin approves. A CA day is
 * shown as "CA" on the attendance sheet and is not paid. A request is a full day
 * or a half day (CH): the worker worked a half day and the company declared the
 * other half absent (the missing half is not paid).
 */
export default function LabourCompanyAbsentPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { canRequest, canApprove } = useCompanyAbsentAccess();
  const [params] = useSearchParams();

  // --- New request ---------------------------------------------------------
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") || "") ? (params.get("date") as string) : todayKey();
  const [date, setDate] = useState(initialDate > todayKey() ? todayKey() : initialDate);
  const [dayPart, setDayPart] = useState<CompanyAbsentDayPart>("full");
  const [department, setDepartment] = useState("all");
  const [workerSearch, setWorkerSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");

  const { data: departments = [] } = useQuery({
    queryKey: ["labour-ca-departments"],
    queryFn: async () => {
      const { data, error } = await supabase.from("production_departments").select("id, name").order("name");
      if (error) throw error;
      return (data || []) as { id: string; name: string }[];
    },
  });
  const { data: candidates = [], isLoading: loadingCandidates, error: candidatesError } = useCompanyAbsentCandidates(
    date,
    department === "all" ? null : department,
    dayPart,
  );
  const wq = workerSearch.trim().toLowerCase();
  const shownCandidates = candidates.filter(
    (c) => !wq || c.full_name.toLowerCase().includes(wq) || c.employee_code.toLowerCase().includes(wq),
  );
  const pickedShown = shownCandidates.filter((c) => picked.has(c.employee_id));

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: [COMPANY_ABSENT_KEY] });
    queryClient.invalidateQueries({ queryKey: [COMPANY_ABSENT_CANDIDATES_KEY] });
    queryClient.invalidateQueries({ queryKey: [COMPANY_ABSENT_APPROVED_KEY] });
  };

  const submit = useMutation({
    mutationFn: () => submitCompanyAbsentRequest(pickedShown.map((c) => c.employee_id), date, reason, dayPart),
    onSuccess: (n) => {
      toast.success(`${n} Company ${dayPart === "half" ? "Half Day" : "Absent"} request${n === 1 ? "" : "s"} sent for approval`);
      setPicked(new Set());
      setReason("");
      refreshAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePick = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  // --- Requests --------------------------------------------------------------
  const { data: requests = [], isLoading } = useCompanyAbsentRequests();
  const [tab, setTab] = useState<CompanyAbsentStatus>("pending");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [action, setAction] = useState<Action | null>(null);
  const [actionNotes, setActionNotes] = useState("");

  const q = search.trim().toLowerCase();
  const visible = requests.filter(
    (r) =>
      r.status === tab &&
      (!q || [r.request_number, r.employee_name, r.employee_code].some((p) => (p || "").toLowerCase().includes(q))),
  );
  const pending = requests.filter((r) => r.status === "pending");
  const selectedItems = pending.filter((r) => selected.has(r.id));

  const decide = useMutation({
    mutationFn: async ({ items, approve, notes }: { items: CompanyAbsentRequest[]; approve: boolean; notes?: string }) => {
      const results = await Promise.allSettled(items.map((r) => reviewCompanyAbsentRequest(r.id, approve, notes)));
      const failed = results.filter((x) => x.status === "rejected") as PromiseRejectedResult[];
      return { done: results.length - failed.length, failed: failed.map((f) => (f.reason as Error).message) };
    },
    onSuccess: ({ done, failed }, { approve }) => {
      refreshAll();
      setSelected(new Set());
      setAction(null);
      setActionNotes("");
      if (done > 0) toast.success(`${done} request${done === 1 ? "" : "s"} ${approve ? "approved" : "rejected"}`);
      if (failed.length > 0) toast.error(failed[0] + (failed.length > 1 ? ` (+${failed.length - 1} more)` : ""));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const act = useMutation({
    mutationFn: async ({ kind, items, notes }: { kind: "revoke" | "cancel"; items: CompanyAbsentRequest[]; notes: string }) => {
      const results = await Promise.allSettled(
        items.map((r) => (kind === "revoke" ? revokeCompanyAbsent(r.id, notes) : cancelCompanyAbsentRequest(r.id, notes))),
      );
      const failed = results.filter((x) => x.status === "rejected") as PromiseRejectedResult[];
      return { done: results.length - failed.length, failed: failed.map((f) => (f.reason as Error).message) };
    },
    onSuccess: ({ done, failed }, { kind }) => {
      refreshAll();
      setAction(null);
      setActionNotes("");
      if (done > 0) toast.success(kind === "revoke" ? "Company Absent revoked" : "Request cancelled");
      if (failed.length > 0) toast.error(failed[0]);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleSel = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const confirmAction = () => {
    if (!action) return;
    if (action.kind === "reject") decide.mutate({ items: action.items, approve: false, notes: actionNotes });
    else act.mutate({ kind: action.kind, items: action.items, notes: actionNotes });
  };
  const actionTitle = action
    ? { reject: "Reject", revoke: "Revoke Company Absent for", cancel: "Cancel" }[action.kind] +
      " " +
      (action.items.length === 1 ? action.items[0].request_number : `${action.items.length} requests`)
    : "";
  const notesRequired = action?.kind !== "cancel";

  const canCancel = (r: CompanyAbsentRequest) => r.status === "pending" && (canApprove || r.requested_by === user?.id);

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader
          title="Company Absent (CA)"
          description="Workers absent on a day the company declared them absent. Shown as CA on the attendance sheet; nothing is paid for a CA day. Only a super admin approves."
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
              <div className="text-sm text-muted-foreground">Approved</div>
              <div className="text-2xl font-bold text-blue-600">{requests.filter((r) => r.status === "approved").length}</div>
            </CardContent>
          </Card>
        </div>

        {canRequest && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">New request</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <div className="mb-1 text-sm text-muted-foreground">Type</div>
                  <Tabs
                    value={dayPart}
                    onValueChange={(v) => {
                      setDayPart(v as CompanyAbsentDayPart);
                      setPicked(new Set());
                    }}
                  >
                    <TabsList>
                      <TabsTrigger value="full">Full day (CA)</TabsTrigger>
                      <TabsTrigger value="half">Half day (CH)</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <div>
                  <div className="mb-1 text-sm text-muted-foreground">Absent date</div>
                  <Input
                    type="date"
                    className="w-44"
                    max={todayKey()}
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setPicked(new Set());
                    }}
                  />
                </div>
                <div>
                  <div className="mb-1 text-sm text-muted-foreground">Department</div>
                  <Select value={department} onValueChange={setDepartment}>
                    <SelectTrigger className="w-52">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All departments</SelectItem>
                      {departments.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Input
                  className="w-64"
                  placeholder="Search worker name or code"
                  value={workerSearch}
                  onChange={(e) => setWorkerSearch(e.target.value)}
                />
              </div>

              <p className="text-xs text-muted-foreground">
                {dayPart === "half"
                  ? "Company Half Day: listed are active workers with a half-day entry (6 MPH) on this date. The company declared the other half absent; it is not paid."
                  : "Company Absent: listed are active workers with no daily entry on this date. The whole day is unpaid."}{" "}
                Sundays and public holidays are excluded, and workers who already have a pending or approved request are not shown.
              </p>

              <div className="max-h-80 overflow-y-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">
                        <Checkbox
                          aria-label="Select all workers"
                          checked={shownCandidates.length > 0 && pickedShown.length === shownCandidates.length}
                          onCheckedChange={(on) =>
                            setPicked(on ? new Set(shownCandidates.map((c) => c.employee_id)) : new Set())
                          }
                        />
                      </TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Worker</TableHead>
                      <TableHead>Department</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loadingCandidates && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-muted-foreground">
                          Loading...
                        </TableCell>
                      </TableRow>
                    )}
                    {candidatesError && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-red-600">
                          {(candidatesError as Error).message}
                        </TableCell>
                      </TableRow>
                    )}
                    {!loadingCandidates && !candidatesError && shownCandidates.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-muted-foreground">
                          {dayPart === "half" ? "No workers with a half-day entry can be marked Company Half Day on this date." : "No absent workers can be marked Company Absent on this date."}
                        </TableCell>
                      </TableRow>
                    )}
                    {shownCandidates.map((c) => (
                      <TableRow key={c.employee_id}>
                        <TableCell>
                          <Checkbox
                            aria-label={`Select ${c.full_name}`}
                            checked={picked.has(c.employee_id)}
                            onCheckedChange={(on) => togglePick(c.employee_id, !!on)}
                          />
                        </TableCell>
                        <TableCell className="font-mono text-sm">{c.employee_code}</TableCell>
                        <TableCell>{c.full_name}</TableCell>
                        <TableCell>{c.department_name || "-"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <Textarea
                rows={2}
                placeholder={dayPart === "half" ? "Reason the company gave these workers a half day (required)" : "Reason the company gave these workers absent (required)"}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex items-center gap-3">
                <Button
                  disabled={pickedShown.length === 0 || reason.trim().length < 5 || submit.isPending}
                  onClick={() => submit.mutate()}
                >
                  Request Company {dayPart === "half" ? "Half Day" : "Absent"} ({pickedShown.length})
                </Button>
                {reason.trim().length > 0 && reason.trim().length < 5 && (
                  <span className="text-xs text-muted-foreground">Reason needs at least 5 characters.</span>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle className="text-base">Requests</CardTitle>
              <Tabs
                value={tab}
                onValueChange={(v) => {
                  setTab(v as CompanyAbsentStatus);
                  setSelected(new Set());
                }}
              >
                <TabsList>
                  <TabsTrigger value="pending">Pending</TabsTrigger>
                  <TabsTrigger value="approved">Approved</TabsTrigger>
                  <TabsTrigger value="rejected">Rejected</TabsTrigger>
                  <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
                  <TabsTrigger value="revoked">Revoked</TabsTrigger>
                </TabsList>
              </Tabs>
              <Input
                className="w-64"
                placeholder="Search worker or request number"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {tab === "pending" && canApprove && (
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
                  onClick={() => setAction({ kind: "reject", items: selectedItems })}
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
                  {tab === "pending" && canApprove && (
                    <TableHead className="w-8">
                      <Checkbox
                        aria-label="Select all"
                        checked={visible.length > 0 && visible.every((r) => selected.has(r.id))}
                        onCheckedChange={(on) => setSelected(on ? new Set(visible.map((r) => r.id)) : new Set())}
                      />
                    </TableHead>
                  )}
                  <TableHead>Request</TableHead>
                  <TableHead>Worker</TableHead>
                  <TableHead>Absent date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Requested by</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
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
                      No {STATUS_LABEL[tab].toLowerCase()} requests.
                    </TableCell>
                  </TableRow>
                )}
                {visible.map((r) => (
                  <TableRow key={r.id}>
                    {tab === "pending" && canApprove && (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${r.request_number}`}
                          checked={selected.has(r.id)}
                          onCheckedChange={(on) => toggleSel(r.id, !!on)}
                        />
                      </TableCell>
                    )}
                    <TableCell className="font-medium">{r.request_number}</TableCell>
                    <TableCell>
                      {r.employee_name}
                      <div className="text-xs text-muted-foreground">
                        {r.employee_code}
                        {r.department_name ? ` · ${r.department_name}` : ""}
                      </div>
                    </TableCell>
                    <TableCell>{fmtDate(r.absent_date)}</TableCell>
                    <TableCell className="whitespace-nowrap">{DAY_PART_LABEL[r.day_part || "full"]}</TableCell>
                    <TableCell className="max-w-[240px] truncate" title={r.reason}>
                      {r.reason}
                    </TableCell>
                    <TableCell>
                      {r.requested_by_name || "-"}
                      <div className="text-xs text-muted-foreground">{fmtDate(r.created_at)}</div>
                    </TableCell>
                    <TableCell>
                      <Badge className={STATUS_CLASS[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                      {r.review_notes && <div className="mt-1 text-xs text-muted-foreground">{r.review_notes}</div>}
                      {r.reviewed_by_name && r.status !== "pending" && (
                        <div className="text-xs text-muted-foreground">by {r.reviewed_by_name}</div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex gap-2">
                        {r.status === "pending" && canApprove && (
                          <>
                            <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ items: [r], approve: true })}>
                              Approve
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setAction({ kind: "reject", items: [r] })}>
                              Reject
                            </Button>
                          </>
                        )}
                        {canCancel(r) && (
                          <Button size="sm" variant="ghost" onClick={() => setAction({ kind: "cancel", items: [r] })}>
                            Cancel
                          </Button>
                        )}
                        {r.status === "approved" && canApprove && (
                          <Button size="sm" variant="outline" onClick={() => setAction({ kind: "revoke", items: [r] })}>
                            Revoke
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!action} onOpenChange={(o) => !o && setAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{actionTitle}</DialogTitle>
            <DialogDescription>
              {action?.kind === "revoke"
                ? "The day goes back to a plain absence. Not possible once that month's salary is locked."
                : action?.kind === "cancel"
                  ? "Withdraw this request. A reason is optional."
                  : "The reason is shown to the person who raised the request."}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={3}
            placeholder={notesRequired ? "Reason (required)" : "Reason (optional)"}
            value={actionNotes}
            onChange={(e) => setActionNotes(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)}>
              Back
            </Button>
            <Button
              variant={action?.kind === "cancel" ? "default" : "destructive"}
              disabled={
                decide.isPending ||
                act.isPending ||
                (action?.kind === "reject" && !actionNotes.trim()) ||
                (action?.kind === "revoke" && actionNotes.trim().length < 5)
              }
              onClick={confirmAction}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ERPLayout>
  );
}
