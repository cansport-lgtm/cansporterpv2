// Submit -> Approve bar of the Daily Padel Report: status, actions and history.
// The database functions check who may do what; the buttons only mirror that.
import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// These tables and functions are not in the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type PadelReportStatus = "draft" | "submitted" | "approved" | "rejected";

export interface PadelReportRecord<S> {
  status: PadelReportStatus;
  snapshot: S | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  submitter: { full_name: string | null } | null;
  reviewer: { full_name: string | null } | null;
}

interface HistoryRow {
  id: string;
  action: string;
  note: string | null;
  created_at: string;
  actor: { full_name: string | null } | null;
}

const BADGE: Record<PadelReportStatus, { label: string; cls: string }> = {
  draft: { label: "Not submitted", cls: "border-border bg-muted text-muted-foreground" },
  submitted: { label: "Awaiting approval", cls: "border-amber-300 bg-amber-50 text-amber-700" },
  approved: { label: "Approved", cls: "border-emerald-300 bg-emerald-50 text-emerald-700" },
  rejected: { label: "Rejected", cls: "border-red-300 bg-red-50 text-red-700" },
};

const when = (t: string | null) => (t ? format(new Date(t), "d MMM yyyy HH:mm") : "");

export const isFrozen = (status?: PadelReportStatus) => status === "submitted" || status === "approved";

/** One line for the print-out and the panel, e.g. "Approved by A on 30 Dec 2026 10:00". */
export function statusText(r: PadelReportRecord<unknown> | null): string {
  if (!r || r.status === "draft") return "Not submitted";
  const submitted = `Submitted by ${r.submitter?.full_name ?? "—"} on ${when(r.submitted_at)}`;
  if (r.status === "submitted") return `${submitted} · awaiting approval`;
  const verb = r.status === "approved" ? "Approved" : "Rejected";
  return `${submitted} · ${verb} by ${r.reviewer?.full_name ?? "—"} on ${when(r.reviewed_at)}`;
}

/** The day's submission record. `record` is undefined while loading and null when never submitted. */
export function usePadelReportRecord<S>(date: string) {
  const [state, setState] = useState<{ date: string; record: PadelReportRecord<S> | null; history: HistoryRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let stale = false;
    setFailed(false);
    Promise.all([
      db.from("crm_padel_daily_reports")
        .select("status, snapshot, submitted_at, reviewed_at, review_note, submitter:app_users!crm_padel_daily_reports_submitted_by_fkey(full_name), reviewer:app_users!crm_padel_daily_reports_reviewed_by_fkey(full_name)")
        .eq("report_date", date).maybeSingle(),
      db.from("crm_padel_report_history")
        .select("id, action, note, created_at, actor:app_users!crm_padel_report_history_actor_id_fkey(full_name)")
        .eq("report_date", date).order("created_at"),
    ]).then(([report, history]) => {
      if (stale) return;
      if (report.error || history.error) {
        console.error(report.error ?? history.error);
        setFailed(true);
        return;
      }
      setState({ date, record: report.data, history: history.data ?? [] });
    });
    return () => { stale = true; };
  }, [date, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const current = state?.date === date ? state : null;
  return { record: current ? current.record : undefined, history: current?.history ?? [], failed, reload };
}

type NoteAction = "reject" | "reopen";

export function PadelApprovalPanel({ date, record, history, remarks, buildSnapshot, onChanged }: {
  date: string;
  record: PadelReportRecord<unknown> | null;
  history: HistoryRow[];
  remarks: string;
  /** Reads the figures afresh, so what is frozen is current. */
  buildSnapshot: () => Promise<unknown>;
  onChanged: () => void;
}) {
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole("super_admin");
  const canSubmit = isSuperAdmin || hasRole("padel_report_officer");
  const status: PadelReportStatus = record?.status ?? "draft";
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<NoteAction | null>(null);
  const [note, setNote] = useState("");
  const future = date > format(new Date(), "yyyy-MM-dd");

  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, done: string) => {
    setBusy(true);
    try {
      const { error } = await fn();
      if (error) { toast.error(error.message); return; }
      toast.success(done);
      setAsking(null);
      setNote("");
    } catch (e) {
      console.error(e);
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const submit = () => {
    if (!remarks.trim()) { toast.error("Write the marketing remarks before submitting"); return; }
    run(async () => db.rpc("padel_report_submit", { p_date: date, p_remarks: remarks, p_snapshot: await buildSnapshot() }),
      "Report submitted for approval");
  };
  const review = (approve: boolean) =>
    run(() => db.rpc("padel_report_review", { p_date: date, p_approve: approve, p_note: approve ? null : note, p_submitted_at: record?.submitted_at }),
      approve ? "Report approved" : "Report rejected");
  const reopen = () => run(() => db.rpc("padel_report_reopen", { p_date: date, p_note: note }), "Report reopened");

  return (
    <Card>
      <CardContent className="p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={BADGE[status].cls}>{BADGE[status].label}</Badge>
          <span className="text-xs text-muted-foreground flex-1 min-w-[12rem]">
            {statusText(record)}
            {isFrozen(record?.status) && " · figures as submitted"}
          </span>
          <div className="flex flex-wrap gap-2" data-no-share>
            {canSubmit && !isFrozen(status) && (
              <Button size="sm" disabled={busy || future} onClick={submit}>
                {status === "rejected" ? "Submit again" : "Submit for approval"}
              </Button>
            )}
            {isSuperAdmin && status === "submitted" && (
              <>
                <Button size="sm" disabled={busy} onClick={() => review(true)}>Approve</Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => setAsking("reject")}>Reject</Button>
              </>
            )}
            {isSuperAdmin && status === "approved" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking("reopen")}>Reopen</Button>
            )}
          </div>
        </div>
        {record?.review_note && <p className="text-sm text-destructive">{record.review_note}</p>}
        {history.length > 0 && (
          <details className="text-xs text-muted-foreground" data-no-share>
            <summary className="cursor-pointer select-none">History ({history.length})</summary>
            <ul className="mt-1 space-y-0.5">
              {history.map((h) => (
                <li key={h.id}>
                  {when(h.created_at)} · {h.action} by {h.actor?.full_name ?? "—"}{h.note ? ` — ${h.note}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>

      <Dialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{asking === "reject" ? "Reject report" : "Reopen report"}</DialogTitle>
            <DialogDescription>Give the reason. The padel report officer is told what to correct.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Reason" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>Cancel</Button>
            <Button disabled={busy || !note.trim()} onClick={() => (asking === "reject" ? review(false) : reopen())}>
              {asking === "reject" ? "Reject" : "Reopen"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
