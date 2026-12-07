import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { CheckCircle2, ExternalLink, Loader2, Lock, Printer, Upload, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { DISPATCH_PRINT_CSS, esc, printDocument } from "@/lib/printDocument";
import { STAGES, type ReportStatus } from "@/hooks/useStockClosingReport";
import {
  auditSheetUrl, uploadAuditSheet, useClosingAudit,
  type Audit, type AuditLine, type AuditStatus,
} from "@/hooks/useStockClosingAudit";

const STATUS: Record<AuditStatus, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-slate-100 text-slate-700" },
  submitted: { label: "Waiting for approval", cls: "bg-blue-100 text-blue-800" },
  approved: { label: "Approved", cls: "bg-green-100 text-green-800" },
  rejected: { label: "Rejected - needs changes", cls: "bg-red-100 text-red-800" },
};
const num = (n: number | null | undefined) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const rs = (n: number | null | undefined) => `${Number(n || 0) < 0 ? "-" : ""}Rs. ${Math.abs(Math.round(Number(n || 0))).toLocaleString()}`;
const diffOf = (counted: number, system: number) => Math.round((counted - system) * 1000) / 1000;
const errMsg = (e: unknown) => (e as { message?: string })?.message || "Something went wrong";
const stamp = (iso: string | null | undefined) => (iso ? format(new Date(iso), "dd MMM yyyy, HH:mm") : "");

type Entry = { counted: string; notCounted: boolean; remark: string };

/** Audit tab of the Daily Closing Report: print the sheet, enter the counts, upload the signed sheet, submit, approve. */
export function ClosingAuditTab({ dateStr, reportStatus }: { dateStr: string; reportStatus: ReportStatus }) {
  const { user } = useAuth();
  const a = useClosingAudit(dateStr);
  const { audit, lines } = a;
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [overall, setOverall] = useState("");
  const [sheet, setSheet] = useState<{ path: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | "reject">(null);
  const [note, setNote] = useState("");

  const status: AuditStatus | null = audit?.status ?? null;
  const editable = a.isOfficer && (status === "draft" || status === "rejected");

  // Load what is saved whenever the audit or its lines change.
  useEffect(() => {
    const m: Record<string, Entry> = {};
    lines.forEach((l) => { m[l.planning_item_id] = { counted: l.counted_qty === null ? "" : String(l.counted_qty), notCounted: l.not_counted, remark: l.remark }; });
    setEntries(m);
  }, [lines]);
  useEffect(() => {
    setOverall(audit?.overall_remark ?? "");
    setSheet(audit?.sheet_path ? { path: audit.sheet_path, name: audit.sheet_name ?? "Signed sheet" } : null);
  }, [audit?.id, audit?.overall_remark, audit?.sheet_path, audit?.sheet_name]);

  const get = (id: string): Entry => entries[id] ?? { counted: "", notCounted: false, remark: "" };
  const set = (id: string, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [id]: { ...get(id), ...patch } }));

  const lineState = (l: AuditLine) => {
    const e = get(l.planning_item_id);
    const done = e.notCounted || e.counted.trim() !== "";
    const diff = e.notCounted || !done ? null : diffOf(Number(e.counted), l.system_qty);
    const needsRemark = (e.notCounted || (diff !== null && diff !== 0)) && !e.remark.trim();
    return { e, done, diff, needsRemark };
  };
  const states = lines.map(lineState);
  const uncounted = states.filter((s) => !s.done).length;
  const needRemark = states.filter((s) => s.needsRemark).length;
  const withDiff = states.filter((s) => s.diff !== null && s.diff !== 0).length;
  const canSubmit = editable && lines.length > 0 && uncounted === 0 && needRemark === 0 && !!sheet;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); setDialog(null); setNote(""); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  const payload = (submit: boolean) => ({
    overall,
    lines: lines.map((l) => {
      const e = get(l.planning_item_id);
      return { planning_item_id: l.planning_item_id, counted_qty: e.notCounted || e.counted.trim() === "" ? null : Number(e.counted), not_counted: e.notCounted, remark: e.remark };
    }),
    sheetPath: sheet?.path ?? null, sheetName: sheet?.name ?? null, submit,
  });

  const onFile = async (file: File | undefined) => {
    if (!file || !audit) return;
    await run(async () => { const path = await uploadAuditSheet(file, audit.audit_no); setSheet({ path, name: file.name }); }, "Signed sheet uploaded. Save or submit to keep it.");
  };

  if (a.loading) return <p className="text-sm text-muted-foreground">Loading audit…</p>;

  // No audit yet --------------------------------------------------------------------
  if (!audit) {
    const reportReady = reportStatus === "submitted" || reportStatus === "approved";
    return (
      <Card className="border-l-4 border-l-amber-500">
        <CardContent className="space-y-2 pt-4">
          <div className="flex flex-wrap items-center gap-2"><b>Audit for {format(parseISO(dateStr), "dd MMM yyyy")}</b><Badge variant="outline" className="border-transparent bg-amber-100 text-amber-800">Not audited yet</Badge></div>
          {!reportReady && <p className="text-sm text-muted-foreground">The closing report must be submitted before it can be audited.</p>}
          {reportReady && !a.isOfficer && <p className="text-sm text-muted-foreground">Waiting for the Inventory Audit Officer to start the audit.</p>}
          {reportReady && a.isOfficer && (
            <>
              <p className="text-sm text-muted-foreground">Starting the audit fixes the system quantities from the submitted closing report and gives it an audit number. Then print the audit sheet and count the stock.</p>
              <Button disabled={a.start.isPending} onClick={() => run(() => a.start.mutateAsync(), "Audit started")}>Start audit</Button>
            </>
          )}
        </CardContent>
      </Card>
    );
  }

  const st = STATUS[audit.status];
  const isOwn = !!user && audit.officer_id === user.id;
  const sheetUrl = auditSheetUrl(sheet?.path);

  return (
    <div className="space-y-4">
      <Card className={cn("border-l-4", audit.status === "approved" ? "border-l-green-600" : audit.status === "submitted" ? "border-l-blue-500" : audit.status === "rejected" ? "border-l-red-500" : "border-l-amber-500")}>
        <CardContent className="space-y-2 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-base">Audit {audit.audit_no}</b>
            <Badge variant="outline" className={cn("border-transparent", st.cls)}>{st.label}</Badge>
            {(audit.status === "submitted" || audit.status === "approved") && <Lock className="h-4 w-4 text-muted-foreground" />}
            <Button variant="outline" size="sm" className="ml-auto" onClick={() => printAuditSheet(audit, lines)}><Printer className="mr-2 h-4 w-4" /> Print audit sheet</Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Audit officer: <b className="text-foreground">{audit.officer?.full_name ?? "-"}</b>
            {audit.submitted_at && <> · submitted {stamp(audit.submitted_at)}</>}
            {audit.reviewer?.full_name && audit.status === "approved" && <> · approved by <b className="text-foreground">{audit.reviewer.full_name}</b> {stamp(audit.reviewed_at)}</>}
          </p>
          {audit.status === "rejected" && audit.review_note && <p className="rounded-md bg-red-50 p-2 text-sm text-red-800">Rejected: {audit.review_note}</p>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Items counted</div><b className="text-xl">{lines.length - uncounted} / {lines.length}</b></CardContent></Card>
        <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Items with a difference</div><b className="text-xl">{withDiff}</b></CardContent></Card>
        <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Net difference</div>
          <b className={cn("text-xl", states.reduce((t, s) => t + (s.diff ?? 0), 0) < 0 && "text-red-700")}>{num(states.reduce((t, s) => t + (s.diff ?? 0), 0))}</b></CardContent></Card>
        {a.values && <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Value of difference</div>
          <b className="text-xl">{rs(Object.values(a.values).reduce((t, v) => t + (v.value || 0), 0))}</b></CardContent></Card>}
      </div>

      {STAGES.map((stg) => {
        const items = lines.filter((l) => l.stage === stg.key);
        return (
          <Card key={stg.key}>
            <CardContent className="space-y-2 pt-4">
              <div className="font-semibold">{stg.step} · {stg.name} <span className="text-xs font-normal text-muted-foreground">({items.length} items)</span></div>
              {items.length === 0 ? <p className="text-sm text-muted-foreground">No stock in this stage.</p> : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Code</TableHead><TableHead>Item</TableHead><TableHead className="text-right">System</TableHead>
                      <TableHead className="w-28 text-right">Counted</TableHead><TableHead className="text-right">Diff</TableHead>
                      {a.values && <TableHead className="text-right">Value</TableHead>}
                      <TableHead className="w-24">Not counted</TableHead><TableHead className="min-w-48">Remark</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {items.map((l) => {
                        const s = lineState(l);
                        const dv = s.diff === null ? null : s.diff;
                        return (
                          <TableRow key={l.planning_item_id}>
                            <TableCell className="whitespace-nowrap">{l.code}</TableCell>
                            <TableCell>{l.name}</TableCell>
                            <TableCell className="text-right tabular-nums">{num(l.system_qty)}</TableCell>
                            <TableCell className="text-right">
                              {editable
                                ? <Input type="number" inputMode="decimal" min={0} disabled={s.e.notCounted} value={s.e.counted} onChange={(ev) => set(l.planning_item_id, { counted: ev.target.value })} className="h-8 w-28 text-right" />
                                : <span className="tabular-nums">{l.not_counted ? "-" : num(l.counted_qty)}</span>}
                            </TableCell>
                            <TableCell className={cn("text-right tabular-nums", dv && dv < 0 && "font-semibold text-red-700", dv && dv > 0 && "font-semibold text-amber-700")}>{dv === null ? "" : `${dv > 0 ? "+" : ""}${num(dv)}`}</TableCell>
                            {a.values && <TableCell className="text-right tabular-nums">{dv ? rs(a.values[l.planning_item_id]?.value) : ""}</TableCell>}
                            <TableCell>{editable
                              ? <Checkbox checked={s.e.notCounted} onCheckedChange={(c) => set(l.planning_item_id, { notCounted: c === true, counted: c === true ? "" : s.e.counted })} />
                              : l.not_counted ? "Yes" : ""}</TableCell>
                            <TableCell>{editable
                              ? <Input value={s.e.remark} placeholder={s.needsRemark ? "Remark required" : ""} onChange={(ev) => set(l.planning_item_id, { remark: ev.target.value })} className={cn("h-8", s.needsRemark && "border-red-500")} />
                              : l.remark}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div>
            <div className="mb-1 text-sm font-medium">Overall remark</div>
            {editable ? <Textarea rows={2} value={overall} onChange={(e) => setOverall(e.target.value)} /> : <p className="whitespace-pre-wrap text-sm">{audit.overall_remark || "No remark."}</p>}
          </div>
          <div>
            <div className="mb-1 text-sm font-medium">Signed audit sheet</div>
            {sheet && <p className="mb-1 text-sm">{sheetUrl && <a href={sheetUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-700 underline"><ExternalLink className="h-3.5 w-3.5" />{sheet.name}</a>}</p>}
            {sheet && sheetUrl && /\.(jpe?g|png|webp|gif)$/i.test(sheet.path) && <img src={sheetUrl} alt="Signed audit sheet" className="mb-2 max-h-48 rounded border" />}
            {editable && (
              <>
                <input id="audit-sheet" type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
                <Button variant="outline" size="sm" disabled={busy} asChild><label htmlFor="audit-sheet" className="cursor-pointer"><Upload className="mr-2 h-4 w-4" />{sheet ? "Replace signed sheet" : "Upload signed sheet (photo or PDF)"}</label></Button>
              </>
            )}
            {!sheet && !editable && <p className="text-sm text-muted-foreground">No sheet uploaded.</p>}
          </div>
        </CardContent>
      </Card>

      {editable && (
        <Card><CardContent className="space-y-2 pt-4">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => run(() => a.save.mutateAsync(payload(false)), "Draft saved")}>Save draft</Button>
            <Button disabled={!canSubmit || busy} onClick={() => run(() => a.save.mutateAsync(payload(true)), "Submitted to Super Admin")}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit to Super Admin
            </Button>
          </div>
          {!canSubmit && (
            <p className="text-xs text-muted-foreground">
              To submit: {uncounted > 0 ? `${uncounted} item(s) still need a count or "Not counted". ` : ""}
              {needRemark > 0 ? `${needRemark} item(s) need a remark. ` : ""}
              {!sheet ? "Upload the signed sheet." : ""}
            </p>
          )}
        </CardContent></Card>
      )}

      {a.isSuperAdmin && audit.status === "submitted" && (
        <Card className="border-blue-300"><CardContent className="space-y-2 pt-4">
          {isOwn && <p className="text-sm text-amber-700">You entered this audit, so someone else must approve it.</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={isOwn || busy} className="bg-green-600 hover:bg-green-700" onClick={() => run(() => a.review.mutateAsync({ approve: true }), "Audit approved")}><CheckCircle2 className="mr-2 h-4 w-4" />Approve audit</Button>
            <Button variant="outline" disabled={isOwn || busy} className="border-red-500 text-red-700" onClick={() => setDialog("reject")}><XCircle className="mr-2 h-4 w-4" />Reject with reason</Button>
          </div>
          <p className="text-xs text-muted-foreground">Approving only records the result. It does not change stock.</p>
        </CardContent></Card>
      )}

      {a.history.length > 0 && (
        <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">History ({a.history.length})</summary>
          <ul className="mt-1 space-y-1">{a.history.map((h) => (
            <li key={h.id}><b>{h.action}</b> by {h.actor?.full_name ?? "-"} · {stamp(h.created_at)}{h.note ? ` · ${h.note}` : ""}</li>
          ))}</ul>
        </details>
      )}

      <AlertDialog open={dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Reject audit {audit.audit_no}</AlertDialogTitle>
            <AlertDialogDescription>The audit officer will be told why and can correct and resubmit.</AlertDialogDescription></AlertDialogHeader>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason" />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button disabled={!note.trim() || busy} className="bg-red-600 hover:bg-red-700" onClick={() => run(() => a.review.mutateAsync({ approve: false, note }), "Audit rejected")}>Reject</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// A4 audit sheet: system quantity only, blank Counted / Diff / Remark for writing by hand, signature lines.
function printAuditSheet(audit: Audit, lines: AuditLine[]) {
  const stageHtml = STAGES.map((s) => {
    const items = lines.filter((l) => l.stage === s.key);
    const rows = items.map((l) =>
      `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${esc(l.unit ?? "")}</td><td class="num bold">${num(l.system_qty)}</td>` +
      `<td style="width:90px;height:24px"></td><td style="width:60px"></td><td style="width:130px"></td></tr>`).join("");
    const total = items.reduce((t, l) => t + l.system_qty, 0);
    return `<div class="section-title">${esc(s.step)} · ${esc(s.name)} · system total ${num(total)}</div>` +
      `<table><thead><tr><th>Code</th><th>Item</th><th>Unit</th><th class="num">System qty</th><th>Counted</th><th>Diff</th><th>Remark</th></tr></thead>` +
      `<tbody>${rows || '<tr><td colspan="7" class="muted">No stock in this stage.</td></tr>'}</tbody></table>`;
  }).join("");
  const html = `
  <div class="wrap">
    <div class="head">
      <div><h1>Stock Audit Sheet</h1><div class="muted">Daily Closing Report: ${esc(format(parseISO(audit.report_date), "EEEE, dd MMM yyyy"))}</div></div>
      <div class="right"><div class="status">${esc(audit.audit_no)}</div><div class="muted xs">Printed ${esc(format(new Date(), "dd MMM yyyy, HH:mm"))}</div></div>
    </div>
    ${stageHtml}
    <div class="section-title">Overall remarks</div>
    <div style="border:1px solid #ccc;border-radius:4px;min-height:60px"></div>
    <div class="sign">
      <div>Inventory Audit Officer<br>Name / signature / date</div>
      <div>Store in-charge (witness)<br>Name / signature / date</div>
      <div>Super Admin approval<br>Name / signature / date</div>
    </div>
  </div>`;
  printDocument(`Audit Sheet ${audit.audit_no}`, `<style>@page{size:A4;margin:14mm}${DISPATCH_PRINT_CSS}</style>${html}`);
}
