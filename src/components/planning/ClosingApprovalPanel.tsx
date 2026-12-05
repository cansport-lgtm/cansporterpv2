import { useState } from "react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { CheckCircle2, Lock, Send, Undo2, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { STAGES, useStockClosingReport, type ReportStatus } from "@/hooks/useStockClosingReport";

const STATUS: Record<ReportStatus, { label: string; badge: string; bar: string }> = {
  missing: { label: "Not submitted", badge: "bg-amber-100 text-amber-800", bar: "border-l-amber-500" },
  draft: { label: "Draft - not submitted", badge: "bg-amber-100 text-amber-800", bar: "border-l-amber-500" },
  submitted: { label: "Submitted - waiting for approval", badge: "bg-blue-100 text-blue-800", bar: "border-l-blue-500" },
  approved: { label: "Approved", badge: "bg-green-100 text-green-800", bar: "border-l-green-600" },
  rejected: { label: "Rejected - needs changes", badge: "bg-red-100 text-red-800", bar: "border-l-red-500" },
};

const stamp = (iso: string | null | undefined) => (iso ? format(new Date(iso), "dd MMM yyyy, HH:mm") : "");
const initials = (name: string | null | undefined) =>
  (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

function Step({ label, name, when, state, empty }: {
  label: string; name: string | null | undefined; when?: string | null; state: "done" | "current" | "todo"; empty: string;
}) {
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border p-3",
      state === "done" && "border-green-200 bg-background", state === "current" && "border-blue-300 bg-background", state === "todo" && "bg-muted/40")}>
      <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold",
        state === "done" && "bg-green-600 text-white", state === "current" && "bg-blue-600 text-white", state === "todo" && "bg-muted text-muted-foreground")}>
        {state === "todo" ? "-" : initials(name)}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate font-semibold">{name || empty}</p>
        {when && <p className="text-xs text-muted-foreground">{when}</p>}
      </div>
    </div>
  );
}

/**
 * Submit / approve strip for one day of the Daily Stock View. Uses the Daily Closing Report
 * workflow: a writer submits, a different super admin approves or rejects, and an approved
 * (or submitted) day is locked. Shows who submitted and who approved.
 */
export function ClosingApprovalPanel({ date }: { date: Date }) {
  const dateStr = format(date, "yyyy-MM-dd");
  const { user } = useAuth();
  const r = useStockClosingReport(dateStr);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | "reject" | "reopen">(null);
  const [note, setNote] = useState("");

  const status: ReportStatus = r.report?.status ?? "missing";
  const st = STATUS[status];
  const locked = status === "submitted" || status === "approved";
  const submitterName = r.report?.submitter?.full_name;
  const reviewerName = r.report?.reviewer?.full_name;
  const isOwnSubmission = !!user && r.report?.submitted_by === user.id;
  const hasData = !!r.figures?.stages.some((s) => s.items.length > 0);
  const confirmed = r.report?.confirmed_stages ?? [];
  const allConfirmed = STAGES.every((s) => confirmed.includes(s.key));
  const link = `/planning/closing-report?date=${dateStr}`;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); setDialog(null); setNote(""); }
    catch (e) { toast.error(e instanceof Error ? e.message : (e as { message?: string })?.message ?? "Something went wrong"); }
    finally { setBusy(false); }
  };

  // Submit with what is already saved on the report: figures carry the saved physical counts and remarks.
  const submit = () => run(() => r.save.mutateAsync({
    overall: r.report?.overall_remark ?? "",
    lines: (r.figures?.stages ?? []).flatMap((s) => s.items).map((i) => ({ planning_item_id: i.planning_item_id, physical_qty: i.physical_qty, remark: i.remark })),
    confirmed: (r.report?.confirmed_stages ?? []) as never,
    submit: true,
  }), "Submitted for approval");

  if (r.reportLoading) return null;

  return (
    <Card className={cn("border-l-4", st.bar)}>
      <CardContent className="space-y-4 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-base font-semibold">Closing status</span>
          <Badge className={cn("hover:bg-inherit", st.badge)}>{st.label}</Badge>
          <div className="flex-1" />
          {(status === "missing" || status === "draft" || status === "rejected") && r.canWrite && (
            <>
              <Button asChild variant="outline"><Link to={link}>Open closing report</Link></Button>
              <Button disabled={busy || !hasData || !allConfirmed} onClick={submit}><Send className="mr-1.5 h-4 w-4" /> Submit for approval</Button>
            </>
          )}
          {status === "submitted" && r.isSuperAdmin && (
            <>
              <Button disabled={busy || isOwnSubmission} onClick={() => run(() => r.review.mutateAsync({ approve: true }), "Report approved")}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
              </Button>
              <Button variant="outline" className="text-destructive" disabled={busy || isOwnSubmission} onClick={() => setDialog("reject")}>
                <XCircle className="mr-1.5 h-4 w-4" /> Reject
              </Button>
            </>
          )}
          {status === "approved" && r.isSuperAdmin && (
            <Button variant="outline" disabled={busy} onClick={() => setDialog("reopen")}><Undo2 className="mr-1.5 h-4 w-4" /> Reopen</Button>
          )}
        </div>

        {status === "submitted" && isOwnSubmission && (
          <p className="text-sm text-muted-foreground">You submitted this report, so someone else must approve it.</p>
        )}
        {(status === "missing" || status === "draft" || status === "rejected") && r.canWrite && !hasData && (
          <p className="text-sm text-muted-foreground">There is no stock closing entered for this date yet.</p>
        )}
        {(status === "missing" || status === "draft" || status === "rejected") && r.canWrite && hasData && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Stages confirmed:</span>
            {STAGES.map((s) => (
              <Badge key={s.key} variant="outline" className={cn(confirmed.includes(s.key) ? "border-green-300 text-green-700" : "text-muted-foreground")}>
                {confirmed.includes(s.key) ? "✓" : "○"} {s.name}
              </Badge>
            ))}
            {!allConfirmed && (
              <span className="text-muted-foreground">
                - confirm all four, add a remark where a physical count differs, then submit.{" "}
                <Link to={link} className="font-medium text-primary underline">Open closing report</Link>
              </span>
            )}
          </div>
        )}
        {status === "rejected" && r.report?.review_note && (
          <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">
            Rejected{reviewerName ? ` by ${reviewerName}` : ""}: {r.report.review_note}
          </p>
        )}

        <div className="grid gap-3 md:grid-cols-3">
          <Step label="Closing" name={`As of ${format(date, "dd MMM yyyy")}`} state={hasData ? "done" : "todo"} empty="No closing yet" />
          <Step label="Submitted by" name={locked || status === "rejected" ? submitterName : null} when={stamp(r.report?.submitted_at)}
            state={locked || status === "rejected" ? "done" : "current"} empty="Not submitted yet" />
          <Step label={status === "rejected" ? "Rejected by" : "Approved by"} name={status === "approved" || status === "rejected" ? reviewerName : null}
            when={status === "approved" || status === "rejected" ? stamp(r.report?.reviewed_at) : null}
            state={status === "approved" ? "done" : status === "submitted" ? "current" : "todo"} empty={status === "submitted" ? "Waiting for approval" : "Pending"} />
        </div>

        {locked && (
          <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm font-medium">
            <Lock className="h-4 w-4" />
            {status === "approved" ? "Approved - this day is locked. Editing is closed." : "Submitted - editing is closed while it waits for approval."}
          </div>
        )}

        {r.history.length > 0 && (
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">History ({r.history.length})</summary>
            <ul className="mt-2 space-y-1">
              {r.history.filter((h) => h.action !== "saved").map((h) => (
                <li key={h.id}>
                  {stamp(h.created_at)} - <span className="capitalize">{h.action}</span> by {h.actor?.full_name ?? "unknown"}{h.note ? `: ${h.note}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>

      <AlertDialog open={dialog !== null} onOpenChange={(o) => { if (!o) { setDialog(null); setNote(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{dialog === "reject" ? "Reject this closing?" : "Reopen approved closing?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {dialog === "reject" ? "The submitter can then edit and submit again." : "This unlocks editing for this day. The reason is saved in the history."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Reason (required)" />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button disabled={busy || !note.trim()} onClick={() =>
              dialog === "reject"
                ? run(() => r.review.mutateAsync({ approve: false, note }), "Report sent back")
                : run(() => r.reopen.mutateAsync(note), "Report reopened")}>
              Confirm
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
