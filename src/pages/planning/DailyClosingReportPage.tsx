import { useAuth } from "@/contexts/AuthContext";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { format, parseISO, subDays } from "date-fns";
import { CheckCircle2, ClipboardCheck, Lock, Printer, RotateCcw, XCircle } from "lucide-react";
import { toast } from "sonner";

import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ClosingAuditTab } from "@/components/planning/ClosingAuditTab";
import { cn } from "@/lib/utils";
import { DISPATCH_PRINT_CSS, esc, printDocument } from "@/lib/printDocument";
import {
  STAGES,
  useStockClosingReport,
  type ClosingFigures,
  type ClosingReport,
  type ClosingValues,
  type ClosingSettings,
  type DueKind,
  type ReportStatus,
  type StageKey,
  type WipTrendDay,
  WIP_TREND_DAYS,
  type WipLevelKey,
  type WipRemarkHistory,
  WIP_TOLERANCE,
} from "@/hooks/useStockClosingReport";

const STATUS_META: Record<ReportStatus, { label: string; className: string }> = {
  missing: { label: "Not started", className: "bg-muted text-muted-foreground" },
  draft: { label: "Draft", className: "bg-slate-100 text-slate-700" },
  submitted: { label: "Awaiting approval", className: "bg-amber-100 text-amber-800" },
  approved: { label: "Approved", className: "bg-green-100 text-green-800" },
  rejected: { label: "Sent back", className: "bg-red-100 text-red-800" },
};
const DUE_LABEL: Record<DueKind, string> = { reminder: "Due", overdue: "Overdue", approval: "Approval overdue" };
const STAGE_COLOR: Record<StageKey, string> = {
  coly: "border-indigo-500", jorr: "border-amber-500", final: "border-teal-500", packed: "border-green-500",
};

const num = (n: number | null | undefined) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const rs = (n: number | null | undefined) => `Rs. ${Math.round(Number(n || 0)).toLocaleString()}`;
const errMsg = (e: unknown) => (e as { message?: string })?.message || "Something went wrong";
const stamp = (iso: string | null | undefined) => (iso ? format(new Date(iso), "dd MMM HH:mm") : "");

function StatusBadge({ status, className }: { status: ReportStatus; className?: string }) {
  const m = STATUS_META[status];
  return <Badge variant="outline" className={cn("border-transparent", m.className, className)}>{m.label}</Badge>;
}

type Line = { physical: string; remark: string };

const UR_MONTHS = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];
const urDate = (d: string) => { const x = parseISO(d); return `${format(x, "dd")} ${UR_MONTHS[x.getMonth()]} ${format(x, "yyyy")}`; };
const TAG_CATEGORIES = new Set(["cpa", "leak", "lot"]);

type WipRemarkBoxProps = {
  levelKey: WipLevelKey; label: string; over: boolean; editable: boolean; dateStr: string;
  text: string; onText: (v: string) => void;
  saved: { remark: string; updated_at: string; updater: { full_name: string | null } | null } | undefined;
  history: WipRemarkHistory[]; pending: boolean; onSave: () => void;
};

/** Variance remark, written in Urdu (or English): a text box until saved, then the saved remark with Edit and History. */
function WipRemarkBox({ levelKey, label, over, editable, dateStr, text, onText, saved, history, pending, onSave }: WipRemarkBoxProps) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const hasSaved = !!saved?.remark;

  if (hasSaved && !editing) {
    return (
      <div dir="rtl" lang="ur" className="font-urdu mt-3 space-y-1 text-right leading-[2.1]">
        <div className="rounded-md border bg-background px-3 py-2">
          <p className="m-0 whitespace-pre-wrap">{saved!.remark}</p>
          <small className="text-xs text-muted-foreground">
            Save کرنے والا: {saved!.updater?.full_name ?? "—"} · {format(new Date(saved!.updated_at), "dd MMM yyyy, HH:mm")}
            {editable && <> · <button type="button" className="text-primary underline" onClick={() => setEditing(true)}>Edit</button></>}
            {history.length > 0 && <> · <button type="button" className="text-primary underline" onClick={() => setShowHistory((v) => !v)}>History ({history.length})</button></>}
          </small>
        </div>
        {showHistory && (
          <ul dir="ltr" className="m-0 list-none space-y-1 rounded-md border bg-background p-2 text-left text-xs leading-normal text-muted-foreground">
            {history.map((h) => (
              <li key={h.id}><span className="font-medium text-foreground">{h.actor?.full_name ?? "—"}</span> · {format(new Date(h.created_at), "dd MMM yyyy, HH:mm")}<br />{h.remark}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (!editable) {
    return <p className="mt-3 text-xs text-muted-foreground">No variance remark.</p>;
  }
  if (!over && !hasSaved && !adding) {
    return (
      <button type="button" className="mt-3 text-sm text-primary underline" onClick={() => setAdding(true)}>
        Add remark (optional)
      </button>
    );
  }
  const unchanged = text.trim() === (saved?.remark ?? "").trim();
  return (
    <div dir="rtl" lang="ur" className="font-urdu mt-3 space-y-1 text-right">
      <Label htmlFor={`wip-${levelKey}`} className="text-xs font-semibold">
        فرق کا ریمارک {over && <span className="text-red-600">*</span>}{" "}
        {over && <span className="font-normal text-muted-foreground">(فرق {WIP_TOLERANCE} بیگ سے زیادہ ہو تو لکھنا ضروری ہے)</span>}
      </Label>
      <Textarea
        id={`wip-${levelKey}`} rows={2} value={text} dir="rtl" className="font-urdu leading-[2]"
        onChange={(e) => onText(e.target.value)}
        placeholder="رپورٹ اور لیجر میں فرق کیوں ہے؟ مثلاً ریکارڈ نہ ہونے والا سیمپل، گنتی کا فرق، دیر سے اندراج"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending || !text.trim() || unchanged}
          onClick={() => { onSave(); setEditing(false); }}>
          Save
        </Button>
        <span className="text-xs text-muted-foreground">{label} کے لیے محفوظ · {urDate(dateStr)}</span>
      </div>
    </div>
  );
}

/** Variance (report - ledger) for the last WIP_TREND_DAYS days, with the change from the day before, to see when a gap started or grew. */
function WipTrend({ days, levelKey, reportDate }: { days: WipTrendDay[]; levelKey: WipLevelKey; reportDate: string }) {
  if (days.length < 2) return null;
  const sgn = (n: number) => `${n > 0 ? "+" : ""}${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  const val = (n: number) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const shown = days.slice(1);
  const rows = shown.map((d, i) => {
    const cur = d.levels[levelKey];
    const prev = days[i].levels[levelKey];
    const ok = d.hasClosing && !!cur;
    const change = ok && days[i].hasClosing && cur && prev ? cur.variance - prev.variance : null;
    return { d, cur, ok, change, over: ok && !!cur && Math.abs(cur.variance) > WIP_TOLERANCE };
  });
  const firstOver = rows.find((x) => x.over);
  const startedHere = firstOver && rows[0] !== firstOver ? firstOver : null;
  return (
    <div className="mt-3 overflow-x-auto rounded-md border bg-background">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs font-medium">
        <span>Variance, last {WIP_TREND_DAYS} days</span>
        {rows.every((x) => !x.over) && rows.some((x) => x.ok) && <span className="font-normal text-green-700">within {WIP_TOLERANCE} bags on all days</span>}
        {rows[0]?.over && <span className="font-normal text-amber-700">already over {WIP_TOLERANCE} bags on {format(parseISO(rows[0].d.date), "dd MMM")} - started earlier</span>}
        {startedHere && <span className="font-normal text-amber-700">went over {WIP_TOLERANCE} bags on {format(parseISO(startedHere.d.date), "dd MMM")}</span>}
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="px-3 py-1 text-left font-medium">Date</th>
            <th className="px-3 py-1 text-right font-medium">Ledger closing</th>
            <th className="px-3 py-1 text-right font-medium">Report total</th>
            <th className="px-3 py-1 text-right font-medium">Variance</th>
            <th className="px-3 py-1 text-right font-medium">Change vs previous day</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ d, cur, ok, change, over }) => (
            <tr key={d.date} className={cn("border-t", d.date === reportDate && "bg-muted/40")}>
              <td className="px-3 py-1">{format(parseISO(d.date), "dd MMM yyyy")}{d.date === reportDate && <span className="ml-1 text-xs text-muted-foreground">(this report)</span>}</td>
              {ok && cur ? (
                <>
                  <td className="px-3 py-1 text-right tabular-nums">{val(cur.ledger_closing)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{val(cur.report_total)}</td>
                  <td className={cn("px-3 py-1 text-right font-semibold tabular-nums", over && "text-amber-700")}>{sgn(cur.variance)}</td>
                  <td className={cn("px-3 py-1 text-right tabular-nums", change !== null && Math.abs(change) > WIP_TOLERANCE && "font-semibold text-amber-700")}>{change === null ? "-" : sgn(change)}</td>
                </>
              ) : (
                <td colSpan={4} className="px-3 py-1 text-right text-muted-foreground">No stock closing entered</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DailyClosingReportPage() {
  const [params, setParams] = useSearchParams();
  const dateStr = params.get("date") || format(subDays(new Date(), 1), "yyyy-MM-dd");
  const setDate = (d: string) => d && setParams({ date: d }, { replace: true });

  const r = useStockClosingReport(dateStr);
  const { user: authUser } = useAuth();
  const { report, figures, values } = r;
  const ownSubmission = !!authUser && report?.submitted_by === authUser.id;
  const status: ReportStatus = report?.status ?? "missing";
  const editable = r.canWrite && (status === "missing" || status === "draft" || status === "rejected");
  const locked = status === "submitted" || status === "approved";
  const busy = r.save.isPending || r.review.isPending || r.reopen.isPending;
  const dayRow = r.days.find((d) => d.report_date === dateStr);
  const noClosing = !!figures && figures.stages.every((s) => s.items.length === 0);

  const [stage, setStage] = useState<StageKey>("coly");
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [confirmed, setConfirmed] = useState<StageKey[]>([]);
  const [overall, setOverall] = useState("");
  const [note, setNote] = useState("");
  const [wipText, setWipText] = useState<Record<string, string>>({});

  // Reload the boxes whenever the day, the figures or the saved report change.
  const confirmedKey = (report?.confirmed_stages ?? []).join(",");
  useEffect(() => {
    const next: Record<string, Line> = {};
    figures?.stages.forEach((s) =>
      s.items.forEach((i) => { next[i.planning_item_id] = { physical: String(i.physical_qty), remark: i.remark }; }),
    );
    setLines(next);
    setConfirmed(locked ? STAGES.map((s) => s.key) : ((report?.confirmed_stages ?? []) as StageKey[]));
    setOverall(report?.overall_remark ?? "");
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStr, figures, report?.status, report?.overall_remark, confirmedKey]);

  const savedWip = useMemo(() => {
    const m: Record<string, string> = {};
    r.wipRemarks.forEach((x) => { m[x.level_key] = x.remark; });
    return m;
  }, [r.wipRemarks]);
  useEffect(() => { setWipText(savedWip); }, [dateStr, savedWip]);
  const wipRemarkOf = (k: string) => (wipText[k] ?? "").trim();
  // Levels more than WIP_TOLERANCE bags apart need a remark before the report can be submitted.
  const wipMissing = (r.wip?.levels ?? []).filter((l) => Math.abs(l.variance) > WIP_TOLERANCE && !wipRemarkOf(l.key)).length;

  const run = async (p: Promise<unknown>, ok: string) => {
    try { await p; toast.success(ok); } catch (e) { toast.error(errMsg(e)); }
  };

  const physicalOf = (id: string, closing: number) => {
    const v = lines[id]?.physical;
    return v === undefined || v === "" ? closing : Number(v);
  };
  // Items where the physical count differs from the system closing and no remark was given.
  const missingRemarks = useMemo(() => {
    let n = 0;
    figures?.stages.forEach((s) => s.items.forEach((i) => {
      if (physicalOf(i.planning_item_id, i.closing) !== i.closing && !(lines[i.planning_item_id]?.remark ?? "").trim()) n += 1;
    }));
    return n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [figures, lines]);

  const submit = async (doSubmit: boolean) => {
    const payload = {
      overall,
      confirmed,
      submit: doSubmit,
      lines: Object.entries(lines).map(([id, l]) => ({
        planning_item_id: id,
        physical_qty: l.physical === "" ? null : Number(l.physical),
        remark: l.remark,
      })),
    };
    await run(
      (async () => {
        for (const l of r.wip?.levels ?? []) {
          if ((wipText[l.key] ?? "") !== (savedWip[l.key] ?? "")) {
            await r.saveWipRemark.mutateAsync({ level: l.key as WipLevelKey, remark: wipText[l.key] ?? "" });
          }
        }
        await r.save.mutateAsync(payload);
      })(),
      doSubmit ? "Submitted for approval" : "Draft saved",
    );
  };

  const toggleConfirm = (k: StageKey) =>
    setConfirmed((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  const allConfirmed = STAGES.every((s) => confirmed.includes(s.key));
  const canSubmit = allConfirmed && missingRemarks === 0 && wipMissing === 0 && !noClosing;
  const current = figures?.stages.find((s) => s.key === stage);
  // Items with nothing in stock stay off the screen, unless the user has already typed a count or remark for them.
  const visibleItems = [...(current?.items ?? [])].filter((i) => {
    const l = lines[i.planning_item_id];
    return i.closing !== 0 || physicalOf(i.planning_item_id, i.closing) !== 0 || !!l?.remark.trim();
  });
  // Super admins see the highest-value items first; everyone else keeps item code order.
  if (values) {
    const v = (id: string) => values.items[id]?.value ?? 0;
    visibleItems.sort((x, y) => v(y.planning_item_id) - v(x.planning_item_id) || x.code.localeCompare(y.code));
  }

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader
          title="DAILY CLOSING REPORT"
          description="Confirm the day's closing for Coly, Jorr, Final Ball and Packed Balls, then submit for approval"
          icon={ClipboardCheck}
        >
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:flex-none">
              <Label className="text-xs">Report date</Label>
              <Input type="date" value={dateStr} max={format(new Date(), "yyyy-MM-dd")} onChange={(e) => setDate(e.target.value)} className="w-full sm:w-44" />
            </div>
            <Button variant="outline" disabled={!figures || noClosing} onClick={() => figures && printReport(dateStr, figures, report, lines, values)}>
              <Printer className="mr-2 h-4 w-4" /> Print A4
            </Button>
          </div>
        </PageHeader>

        <Tabs defaultValue={params.get("tab") === "audit" ? "audit" : "report"}>
          <TabsList className="grid w-full auto-cols-fr grid-flow-col sm:inline-flex sm:w-auto">
            <TabsTrigger value="report">Report</TabsTrigger>
            <TabsTrigger value="audit">Audit</TabsTrigger>
            <TabsTrigger value="status">Last 30 days</TabsTrigger>
            {r.isSuperAdmin && <TabsTrigger value="settings">Settings</TabsTrigger>}
          </TabsList>

          {/* ---------------- REPORT ---------------- */}
          <TabsContent value="report" className="space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-4 text-sm">
                <span className="font-semibold">{format(parseISO(dateStr), "EEEE, dd MMM yyyy")}</span>
                <StatusBadge status={status} />
                {dayRow?.due_at && status !== "approved" && (
                  <span className={cn("text-muted-foreground", dayRow.due_kind === "overdue" || dayRow.due_kind === "approval" ? "font-medium text-red-700" : "")}>
                    {status === "submitted" ? "Approve by" : "Submit by"} {stamp(dayRow.due_at)}
                    {dayRow.due_kind && ` · ${DUE_LABEL[dayRow.due_kind]}`}
                  </span>
                )}
                <span className="flex flex-col leading-tight">
                  <span className="text-xs text-muted-foreground">Submitted by</span>
                  <span className="font-semibold">
                    {report && locked ? (report.submitter?.full_name ?? "—") : "—"}
                    {report && locked && report.submitted_at && <span className="font-normal text-muted-foreground"> · {stamp(report.submitted_at)}</span>}
                  </span>
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="text-xs text-muted-foreground">Approved by</span>
                  <span className="font-semibold">
                    {status === "approved" ? (report?.reviewer?.full_name ?? "—") : status === "submitted" ? "Waiting for approval" : "—"}
                    {status === "approved" && report?.reviewed_at && <span className="font-normal text-muted-foreground"> · {stamp(report.reviewed_at)}</span>}
                  </span>
                </span>
                {locked && (
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" /> Stock closing for this day is locked
                  </span>
                )}
                {editable && (
                  <span className="text-muted-foreground">{confirmed.length} of {STAGES.length} stages confirmed</span>
                )}
                {values && (
                  <span className="font-medium">
                    Closing value {rs(values.total)}
                    {!values.frozen && locked && <span className="font-normal text-muted-foreground"> (at current cost)</span>}
                  </span>
                )}
              </CardContent>
            </Card>

            {status === "rejected" && report?.review_note && (
              <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                Sent back{report.reviewer?.full_name ? ` by ${report.reviewer.full_name}` : ""}: {report.review_note}
              </p>
            )}
            {status === "draft" && report?.review_note?.startsWith("Reopened") && (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{report.review_note}</p>
            )}

            {r.canApprove && status === "submitted" && (
              <Card className="border-primary/40 bg-primary/5">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Review this report</CardTitle>
                  {values && <p className="text-sm text-muted-foreground">Closing value {rs(values.total)}: {STAGES.map((s) => `${s.name} ${rs(values.stages[s.key])}`).join(" · ")}</p>}
                </CardHeader>
                <CardContent className="space-y-3">
                  {ownSubmission && <p className="text-sm text-muted-foreground">You submitted this report, so someone else must approve it.</p>}
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Reason (required when sending back)" />
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy || ownSubmission} onClick={() => run(r.review.mutateAsync({ approve: true }), "Report approved")}>
                      <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
                    </Button>
                    <Button
                      variant="outline" className="text-destructive" disabled={busy || ownSubmission || !note.trim()}
                      onClick={() => run(r.review.mutateAsync({ approve: false, note }), "Report sent back")}
                    >
                      <XCircle className="mr-1.5 h-4 w-4" /> Reject and send back
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {!figures && <p className="text-sm text-muted-foreground">Loading figures…</p>}
            {noClosing && (
              <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
                There is no stock closing for this day yet. Post the Daily Stock Closing first.
              </p>
            )}

            {figures && !noClosing && (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {STAGES.map((s) => {
                    const st = figures.stages.find((x) => x.key === s.key);
                    const done = confirmed.includes(s.key);
                    return (
                      <button
                        key={s.key} type="button" onClick={() => setStage(s.key)}
                        className={cn(
                          "rounded-lg border-2 bg-card p-3 text-left transition",
                          stage === s.key ? STAGE_COLOR[s.key] : "border-border hover:border-muted-foreground/40",
                        )}
                      >
                        <div className="text-xs text-muted-foreground">{s.step}</div>
                        <div className="font-semibold">{s.name}</div>
                        <div className="text-xl font-bold tabular-nums">{num(st?.total)}</div>
                        {values && <div className="text-xs tabular-nums text-muted-foreground">{rs(values.stages[s.key])}</div>}
                        <div className={cn("text-xs font-medium", done ? "text-green-700" : "text-amber-700")}>
                          {done ? "Confirmed" : "To confirm"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {current && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                        {STAGES.find((s) => s.key === stage)?.step} · {current.name}
                        <Badge variant="outline" className="font-normal">{STAGES.find((s) => s.key === stage)?.hint}</Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="space-y-3 md:hidden">
                        {visibleItems.map((i) => {
                          const line = lines[i.planning_item_id] ?? { physical: String(i.closing), remark: "" };
                          const phys = physicalOf(i.planning_item_id, i.closing);
                          const variance = Math.round((phys - i.closing) * 1000) / 1000;
                          return (
                            <div key={i.planning_item_id} className="space-y-3 rounded-lg border p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-medium">{i.code}</div>
                                  <div className="text-sm text-muted-foreground">{i.name}</div>
                                </div>
                                {i.unit && <span className="shrink-0 text-xs text-muted-foreground">{i.unit}</span>}
                              </div>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                                <span className="text-muted-foreground">Opening</span>
                                <span className="text-right tabular-nums">{num(i.opening)}</span>
                                <span className="text-muted-foreground">System closing</span>
                                <span className="text-right font-semibold tabular-nums">{num(i.closing)}</span>
                                {values && <><span className="text-muted-foreground">Unit cost</span>
                                  <span className="text-right tabular-nums">{num(values.items[i.planning_item_id]?.unit_cost)}</span>
                                  <span className="text-muted-foreground">Value</span>
                                  <span className="text-right tabular-nums">{rs(values.items[i.planning_item_id]?.value)}</span></>}
                                <span className="text-muted-foreground">Variance</span>
                                <span className={cn("text-right tabular-nums", variance !== 0 ? "font-semibold text-red-600" : "")}>
                                  {variance > 0 ? "+" : ""}{num(variance)}
                                </span>
                              </div>
                              <div className="space-y-2">
                                <div>
                                  <Label className="text-xs">Physical count</Label>
                                  <Input
                                    type="number" step="any" inputMode="decimal" disabled={!editable}
                                    aria-label={`Physical count for ${i.code}`}
                                    className="h-10 text-right tabular-nums"
                                    value={line.physical}
                                    onChange={(e) => {
                                      setLines((m) => ({ ...m, [i.planning_item_id]: { ...line, physical: e.target.value } }));
                                      setConfirmed((c) => c.filter((x) => x !== stage));
                                    }}
                                  />
                                </div>
                                <div>
                                  <Label className="text-xs">Remark</Label>
                                  <Input
                                    disabled={!editable} className="h-10"
                                    aria-label={`Remark for ${i.code}`}
                                    placeholder={variance !== 0 ? "Reason for variance (required)" : "Optional"}
                                    value={line.remark}
                                    onChange={(e) => setLines((m) => ({ ...m, [i.planning_item_id]: { ...line, remark: e.target.value } }))}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {visibleItems.length === 0 && (
                          <p className="text-center text-sm text-muted-foreground">No items with stock in this stage on this day.</p>
                        )}
                      </div>
                      <div className="hidden overflow-x-auto md:block">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Item code</TableHead>
                              <TableHead>Item name</TableHead>
                              <TableHead>Unit</TableHead>
                              <TableHead className="text-right">Opening</TableHead>
                              <TableHead className="text-right">System closing</TableHead>
                              {values && <TableHead className="text-right">Unit cost</TableHead>}
                              {values && <TableHead className="text-right">Value</TableHead>}
                              <TableHead className="text-right">Physical count</TableHead>
                              <TableHead className="text-right">Variance</TableHead>
                              <TableHead>Remark</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {visibleItems.map((i) => {
                              const line = lines[i.planning_item_id] ?? { physical: String(i.closing), remark: "" };
                              const phys = physicalOf(i.planning_item_id, i.closing);
                              const variance = Math.round((phys - i.closing) * 1000) / 1000;
                              return (
                                <TableRow key={i.planning_item_id}>
                                  <TableCell className="font-medium">{i.code}</TableCell>
                                  <TableCell>{i.name}</TableCell>
                                  <TableCell className="text-muted-foreground">{i.unit ?? ""}</TableCell>
                                  <TableCell className="text-right tabular-nums text-muted-foreground">{num(i.opening)}</TableCell>
                                  <TableCell className="text-right font-semibold tabular-nums">{num(i.closing)}</TableCell>
                                  {values && <TableCell className="text-right tabular-nums text-muted-foreground">{num(values.items[i.planning_item_id]?.unit_cost)}</TableCell>}
                                  {values && <TableCell className="text-right tabular-nums">{rs(values.items[i.planning_item_id]?.value)}</TableCell>}
                                  <TableCell className="text-right">
                                    <Input
                                      type="number" step="any" disabled={!editable}
                                      aria-label={`Physical count for ${i.code}`}
                                      className="ml-auto h-8 w-24 text-right tabular-nums"
                                      value={line.physical}
                                      onChange={(e) => {
                                        setLines((m) => ({ ...m, [i.planning_item_id]: { ...line, physical: e.target.value } }));
                                        setConfirmed((c) => c.filter((x) => x !== stage));
                                      }}
                                    />
                                  </TableCell>
                                  <TableCell className={cn("text-right tabular-nums", variance !== 0 ? "font-semibold text-red-600" : "text-muted-foreground")}>
                                    {variance > 0 ? "+" : ""}{num(variance)}
                                  </TableCell>
                                  <TableCell>
                                    <Input
                                      disabled={!editable} className="h-8 min-w-[10rem]"
                                      aria-label={`Remark for ${i.code}`}
                                      placeholder={variance !== 0 ? "Reason for variance (required)" : "Optional"}
                                      value={line.remark}
                                      onChange={(e) => setLines((m) => ({ ...m, [i.planning_item_id]: { ...line, remark: e.target.value } }))}
                                    />
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                            {visibleItems.length === 0 && (
                              <TableRow><TableCell colSpan={values ? 10 : 8} className="text-center text-muted-foreground">No items with stock in this stage on this day.</TableCell></TableRow>
                            )}
                          </TableBody>
                        </Table>
                      </div>
                      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        <span className="text-muted-foreground">
                          Stage total · system {num(current.items.reduce((a, i) => a + i.closing, 0))} · counted{" "}
                          {num(current.items.reduce((a, i) => a + physicalOf(i.planning_item_id, i.closing), 0))}
                          {values && <> · value {rs(values.stages[current.key])}</>}
                        </span>
                        {editable && (
                          <Button className="w-full sm:w-auto" variant={confirmed.includes(stage) ? "secondary" : "outline"} onClick={() => toggleConfirm(stage)}>
                            {confirmed.includes(stage) ? "Confirmed ✓ (click to undo)" : `Confirm ${current.name}`}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {r.wip && (
                  <div className="space-y-3">
                    <div>
                      <h2 className="text-base font-semibold">WIP check</h2>
                      <p className="text-sm text-muted-foreground">
                        Report closing against the WIP ledger closing for the same day, in bags. A remark is needed when the difference is more than {WIP_TOLERANCE} bags.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {["COLY", "JORR BALLS", "FINAL BALLS"].map((n) => (
                        <span key={n} className="flex items-center gap-2">
                          <span className="rounded-full border-2 border-indigo-600 bg-indigo-50 px-3 py-1 text-indigo-700">{n}</span>
                          <span className="text-muted-foreground">→</span>
                        </span>
                      ))}
                      <span className="rounded-full bg-green-100 px-3 py-1 text-green-700">Sales</span>
                    </div>
                    {r.wip.levels.map((l) => {
                      const over = Math.abs(l.variance) > WIP_TOLERANCE;
                      const pct = l.ledger_closing ? Math.abs(l.variance / l.ledger_closing) * 100 : 0;
                      const sgn = (n: number) => `${n > 0 ? "+" : ""}${num(n)}`;
                      const saved = r.wipRemarks.find((x) => x.level_key === l.key);
                      const stepKeys: StageKey[] = l.key === "final" ? ["final", "packed"] : [l.key as StageKey];
                      const stageTables = stepKeys.map((k) => {
                        const meta = STAGES.find((x) => x.key === k);
                        const items = [...(figures?.stages.find((x) => x.key === k)?.items ?? [])]
                          .filter((i) => i.closing !== 0)
                          .sort((x, y) => y.closing - x.closing || x.code.localeCompare(y.code));
                        return { k, step: meta?.step ?? "", name: meta?.name ?? "", items, total: items.reduce((a, i) => a + i.closing, 0) };
                      });
                      const s3 = stageTables.find((t) => t.k === "final")?.total ?? 0;
                      const s4 = stageTables.find((t) => t.k === "packed")?.total ?? 0;
                      const note = l.key === "final" ? "\"lot\" = lot-category items counted in Step 4." : l.key === "jorr" ? "Includes standard, leak and CPA categories." : "Includes standard and CPA categories.";
                      return (
                        <Card key={l.key} className={cn(over ? "border-amber-300" : "border-green-300")}>
                          <CardHeader className="pb-2">
                            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                              <span>{l.label}</span>
                              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-normal text-muted-foreground">
                                {r.wip!.from_date && <span>From {format(parseISO(r.wip!.from_date), "dd MMM yyyy")} · To {format(parseISO(dateStr), "dd MMM yyyy")}</span>}
                                <span>Opening: <b className="text-foreground">{num(l.ledger?.opening ?? l.opening)}</b></span>
                                <span>In: <b className="text-green-600">{num(l.ledger ? l.ledger.rows.reduce((a, x) => a + x.in, 0) : l.in)}</b></span>
                                <span>Out: <b className="text-blue-600">{num(l.ledger ? l.ledger.rows.reduce((a, x) => a + x.out, 0) : l.out)}</b></span>
                                <span>Closing: <b className="text-foreground">{num(l.ledger_closing)}</b></span>
                              </span>
                            </CardTitle>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            <div className={cn("rounded-lg border p-3", over ? "border-amber-300 bg-amber-50/60" : "border-green-300 bg-green-50/60")}>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium">Closing check vs Daily Closing Report · {format(parseISO(dateStr), "dd MMM yyyy")}</span>
                                <Badge variant="outline" className={cn("border-transparent", over ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800")}>
                                  {over ? `Variance ${sgn(l.variance)} bags` : l.variance === 0 ? "Matches (0.00)" : `Within ${WIP_TOLERANCE} bags (${sgn(l.variance)})`}
                                </Badge>
                              </div>
                              <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-5">
                                <div className="rounded-md border bg-background p-2">
                                  <div className="text-xs text-muted-foreground">{l.label} ledger closing</div>
                                  <div className="text-lg font-bold tabular-nums">{num(l.ledger_closing)}</div>
                                </div>
                                {l.key === "final" ? (
                                  <>
                                    <div className="rounded-md border bg-background p-2"><div className="text-xs text-muted-foreground">Step 3 · Final Ball</div><div className="text-lg font-bold tabular-nums">{num(s3)}</div></div>
                                    <div className="rounded-md border bg-background p-2"><div className="text-xs text-muted-foreground">Step 4 · Packed Balls</div><div className="text-lg font-bold tabular-nums">{num(s4)}</div></div>
                                    <div className="rounded-md border bg-background p-2"><div className="text-xs text-muted-foreground">Report total (3 + 4)</div><div className="text-lg font-bold tabular-nums">{num(l.report_total)}</div></div>
                                  </>
                                ) : (
                                  <div className="rounded-md border bg-background p-2">
                                    <div className="text-xs text-muted-foreground">{l.key === "coly" ? "Step 1 · Coly" : "Step 2 · Jorr"} (report total)</div>
                                    <div className="text-lg font-bold tabular-nums">{num(l.report_total)}</div>
                                  </div>
                                )}
                                <div className="rounded-md border bg-background p-2">
                                  <div className="text-xs text-muted-foreground">Variance (report − ledger)</div>
                                  <div className={cn("text-lg font-bold tabular-nums", over ? "text-amber-700" : "")}>{sgn(l.variance)}</div>
                                </div>
                              </div>
                              <p className="mt-2 text-xs text-muted-foreground">
                                {l.key === "final" && <>{num(s3)} + {num(s4)} = {num(l.report_total)} · </>}
                                {num(l.report_total)} − {num(l.ledger_closing)} = {sgn(l.variance)} bags ({pct.toFixed(1)}%).{" "}
                                {l.variance > 0 ? "Positive = the report closing is higher than the ledger shows." : l.variance < 0 ? "Negative = the ledger shows more WIP than the closing report counted." : ""}
                              </p>
                              <WipTrend days={r.wipTrend} levelKey={l.key as WipLevelKey} reportDate={dateStr} />
                              <WipRemarkBox
                                levelKey={l.key as WipLevelKey} label={l.label} over={over} editable={editable} dateStr={dateStr}
                                text={wipText[l.key] ?? ""} onText={(v) => setWipText((m) => ({ ...m, [l.key]: v }))}
                                saved={saved} history={r.wipRemarkHistory.filter((h) => h.level_key === l.key)}
                                pending={r.saveWipRemark.isPending}
                                onSave={() => run(r.saveWipRemark.mutateAsync({ level: l.key as WipLevelKey, remark: wipText[l.key] ?? "" }), "Remark saved")}
                              />
                            </div>

                            {l.ledger && (
                              <div className="overflow-x-auto rounded-md border">
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead className="w-32">Date</TableHead>
                                      <TableHead>Reference</TableHead>
                                      <TableHead className="text-right">In</TableHead>
                                      <TableHead className="text-right">Out</TableHead>
                                      <TableHead className="text-right">Balance</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    <TableRow className="bg-muted/40 font-medium">
                                      <TableCell>{format(parseISO(r.wip!.from_date ?? dateStr), "dd MMM yyyy")}</TableCell>
                                      <TableCell>Opening Balance</TableCell>
                                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                                      <TableCell className="text-right tabular-nums">{num(l.ledger.opening)}</TableCell>
                                    </TableRow>
                                    {l.ledger.rows.map((x, idx) => (
                                      <TableRow key={idx}>
                                        <TableCell>{format(parseISO(x.date), "dd MMM yyyy")}</TableCell>
                                        <TableCell>{x.ref}</TableCell>
                                        <TableCell className="text-right tabular-nums text-green-600">{x.in ? num(x.in) : "—"}</TableCell>
                                        <TableCell className="text-right tabular-nums text-blue-600">{x.out ? num(x.out) : "—"}</TableCell>
                                        <TableCell className="text-right tabular-nums">{num(x.balance)}</TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </div>
                            )}

                            <details className="rounded-md border" open>
                              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                                Closing data · {format(parseISO(dateStr), "dd MMM yyyy")}{" "}
                                <span className="font-normal text-muted-foreground">(from Daily Closing Report, bags)</span>
                              </summary>
                              <div className="grid gap-4 px-3 pb-3 md:grid-cols-[repeat(auto-fit,minmax(320px,1fr))]">
                                {stageTables.map((t) => (
                                  <div key={t.k}>
                                    <div className="mb-1 flex justify-between text-sm font-semibold">
                                      <span>{t.step} · {t.name}</span><span className="tabular-nums">{num(t.total)}</span>
                                    </div>
                                    <Table>
                                      <TableHeader>
                                        <TableRow>
                                          <TableHead>Code</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Closing</TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {t.items.map((i) => (
                                          <TableRow key={i.planning_item_id}>
                                            <TableCell className="font-medium">{i.code}</TableCell>
                                            <TableCell>
                                              {i.name}
                                              {i.category && TAG_CATEGORIES.has(i.category) && (
                                                <Badge variant="outline" className="ml-1.5 border-transparent bg-sky-100 px-1.5 py-0 text-[11px] font-normal text-sky-800">{i.category}</Badge>
                                              )}
                                            </TableCell>
                                            <TableCell className="text-right tabular-nums">{num(i.closing)}</TableCell>
                                          </TableRow>
                                        ))}
                                        {t.items.length === 0 && (
                                          <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">No items with closing stock.</TableCell></TableRow>
                                        )}
                                        <TableRow className="bg-muted/40 font-semibold">
                                          <TableCell colSpan={2}>Total · {t.items.length} items</TableCell>
                                          <TableCell className="text-right tabular-nums">{num(t.total)}</TableCell>
                                        </TableRow>
                                      </TableBody>
                                    </Table>
                                  </div>
                                ))}
                              </div>
                              <p className="px-3 pb-3 text-xs text-muted-foreground">Items with zero closing are hidden. {note}</p>
                            </details>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}

                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Overall remark</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <Textarea
                      id="scr-overall" rows={2} disabled={!editable} value={overall} onChange={(e) => setOverall(e.target.value)}
                      placeholder={editable ? "Anything the approver should know about today's closing (optional)" : "No remark."}
                    />
                    {editable && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" disabled={busy} onClick={() => submit(false)}>Save Draft</Button>
                        <Button disabled={busy || !canSubmit} onClick={() => submit(true)}>Submit for Approval</Button>
                        {!allConfirmed && <span className="text-xs text-muted-foreground">Confirm all four stages to submit.</span>}
                        {allConfirmed && missingRemarks === 0 && wipMissing > 0 && (
                          <span className="text-xs text-red-700">{wipMissing} WIP check(s) are more than {WIP_TOLERANCE} bags apart and need a remark.</span>
                        )}
                        {allConfirmed && missingRemarks > 0 && (
                          <span className="text-xs text-red-700">{missingRemarks} item(s) have a variance but no remark.</span>
                        )}
                      </div>
                    )}
                    {!editable && !locked && !r.canWrite && (
                      <p className="text-xs text-muted-foreground">You can view this report but not submit it.</p>
                    )}
                    {r.isSuperAdmin && status === "approved" && (
                      <div className="space-y-2 border-t pt-3">
                        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Reason for reopening (required)" />
                        <Button variant="outline" disabled={busy || !note.trim()} onClick={() => run(r.reopen.mutateAsync(note), "Report reopened")}>
                          <RotateCcw className="mr-1.5 h-4 w-4" /> Reopen report
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
                  <CardContent className="space-y-1.5 text-sm">
                    {r.history.length === 0 && <p className="text-muted-foreground">Nothing recorded for this day yet.</p>}
                    {r.history.map((h) => (
                      <div key={h.id} className="border-b pb-1.5 last:border-0 last:pb-0">
                        <span className="font-medium capitalize">{h.action}</span>
                        <span className="text-muted-foreground"> · {h.actor?.full_name ?? "—"} · {stamp(h.created_at)}</span>
                        {h.note && <p className="text-muted-foreground">Note: {h.note}</p>}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </>
            )}
          </TabsContent>

          {/* ---------------- STATUS LIST ---------------- */}
          <TabsContent value="audit">
            <ClosingAuditTab dateStr={dateStr} reportStatus={status} />
          </TabsContent>

          <TabsContent value="status">
            <Card>
              <CardContent className="pt-4">
                <div className="space-y-2 md:hidden">
                  {r.days.filter((d) => d.is_active).map((d) => (
                    <button key={d.report_date} type="button" onClick={() => setDate(d.report_date)} className="w-full space-y-1 rounded-lg border p-3 text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{format(parseISO(d.report_date), "EEE dd MMM")}</span>
                        <StatusBadge status={d.status} />
                      </div>
                      {d.due_kind && <div className="text-xs font-medium text-red-700">{DUE_LABEL[d.due_kind]}</div>}
                      <div className="text-xs text-muted-foreground">
                        {d.status === "approved" ? `Approved ${stamp(d.reviewed_at) || ""}` : d.due_at ? `${d.status === "submitted" ? "Approve by" : "Submit by"} ${stamp(d.due_at)}` : d.submitted_at ? `Submitted ${stamp(d.submitted_at)}` : "—"}
                      </div>
                    </button>
                  ))}
                  {r.days.every((d) => !d.is_active) && (
                    <p className="text-center text-sm text-muted-foreground">No days with stock closing yet.</p>
                  )}
                </div>
                <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Report date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Submitted</TableHead>
                      <TableHead>Approved</TableHead>
                      <TableHead>Next deadline</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.days.filter((d) => d.is_active).map((d) => (
                      <TableRow key={d.report_date} className="cursor-pointer" onClick={() => setDate(d.report_date)}>
                        <TableCell className="font-medium">{format(parseISO(d.report_date), "EEE dd MMM")}</TableCell>
                        <TableCell>
                          <StatusBadge status={d.status} />
                          {d.due_kind && <span className="ml-2 text-xs font-medium text-red-700">{DUE_LABEL[d.due_kind]}</span>}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{stamp(d.submitted_at) || "—"}</TableCell>
                        <TableCell className="text-muted-foreground">{stamp(d.reviewed_at) || "—"}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {d.status === "approved" ? "—" : d.due_at ? `${d.status === "submitted" ? "Approve by" : "Submit by"} ${stamp(d.due_at)}` : "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                    {r.days.every((d) => !d.is_active) && (
                      <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No days with stock closing yet.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Days with no stock closing are skipped.</p>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------------- SETTINGS ---------------- */}
          {r.isSuperAdmin && (
            <TabsContent value="settings">
              {r.settings && (
                <SettingsForm
                  initial={r.settings}
                  saving={r.saveSettings.isPending}
                  onSave={(s) => run(r.saveSettings.mutateAsync(s), "Settings saved")}
                />
              )}
            </TabsContent>
          )}
        </Tabs>
      </div>
    </ERPLayout>
  );
}

function SettingsForm({ initial, saving, onSave }: { initial: ClosingSettings; saving: boolean; onSave: (s: ClosingSettings) => void }) {
  const [s, setS] = useState(initial);
  useEffect(() => setS(initial), [initial]);
  const hhmm = (t: string) => t.slice(0, 5);
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Report settings (super admin)</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
          Send reminders and alerts
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label className="text-xs">Coly item code prefix</Label>
            <Input value={s.coly_prefix} maxLength={6} onChange={(e) => setS({ ...s, coly_prefix: e.target.value })} /></div>
          <div><Label className="text-xs">Jorr item code prefix</Label>
            <Input value={s.jorr_prefix} maxLength={6} onChange={(e) => setS({ ...s, jorr_prefix: e.target.value })} /></div>
          <div><Label className="text-xs">Final Ball item code prefix</Label>
            <Input value={s.final_prefix} maxLength={6} onChange={(e) => setS({ ...s, final_prefix: e.target.value })} /></div>
          <div><Label className="text-xs">Remind next morning at</Label>
            <Input type="time" value={hhmm(s.reminder_time)} onChange={(e) => setS({ ...s, reminder_time: e.target.value })} /></div>
          <div><Label className="text-xs">Submit deadline next morning (Pakistan time)</Label>
            <Input type="time" value={hhmm(s.submit_by_time)} onChange={(e) => setS({ ...s, submit_by_time: e.target.value })} /></div>
          <div><Label className="text-xs">Daily repeat alert time</Label>
            <Input type="time" value={hhmm(s.alert_time)} onChange={(e) => setS({ ...s, alert_time: e.target.value })} /></div>
          <div><Label className="text-xs">Approve within (hours of submission)</Label>
            <Input type="number" min={1} max={336} value={s.approve_hours} onChange={(e) => setS({ ...s, approve_hours: Number(e.target.value) })} /></div>
          <div><Label className="text-xs">Re-submit within (hours of a send-back or reopen)</Label>
            <Input type="number" min={1} max={336} value={s.resubmit_hours} onChange={(e) => setS({ ...s, resubmit_hours: Number(e.target.value) })} /></div>
          <div><Label className="text-xs">Track from date</Label>
            <Input type="date" value={s.start_date} onChange={(e) => setS({ ...s, start_date: e.target.value })} /></div>
        </div>
        <p className="text-xs text-muted-foreground">
          A prefix matches item codes like P-01 or P01. Packed Balls are the Standard category items not matched by a prefix.
        </p>
        <Button size="sm" disabled={saving} onClick={() => onSave(s)}>{saving ? "Saving…" : "Save Settings"}</Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// A4 print: every stage table, remarks and signature lines. Unapproved reports are marked.
// ---------------------------------------------------------------------------
function printReport(dateStr: string, f: ClosingFigures, report: ClosingReport | null, lines: Record<string, { physical: string; remark: string }>, values: ClosingValues | null) {
  const status: ReportStatus = report?.status ?? "missing";
  const approved = status === "approved";
  const locked = status === "submitted" || approved;
  const label = format(parseISO(dateStr), "EEEE, dd MMM yyyy");

  const stageHtml = f.stages.map((s) => {
    const ordered = values ? [...s.items].sort((x, y) => (values.items[y.planning_item_id]?.value ?? 0) - (values.items[x.planning_item_id]?.value ?? 0) || x.code.localeCompare(y.code)) : s.items;
    const rows = ordered.map((i) => {
      const phys = locked ? i.physical_qty : lines[i.planning_item_id]?.physical === undefined || lines[i.planning_item_id]?.physical === "" ? i.closing : Number(lines[i.planning_item_id].physical);
      const remark = locked ? i.remark : lines[i.planning_item_id]?.remark ?? i.remark;
      const v = Math.round((phys - i.closing) * 1000) / 1000;
      return `<tr><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td>${esc(i.unit ?? "")}</td><td class="num">${num(i.opening)}</td>` +
        `<td class="num bold">${num(i.closing)}</td>${values ? `<td class="num">${num(values.items[i.planning_item_id]?.unit_cost)}</td><td class="num">${rs(values.items[i.planning_item_id]?.value)}</td>` : ""}<td class="num">${num(phys)}</td><td class="num${v ? " bold" : ""}">${v > 0 ? "+" : ""}${num(v)}</td><td>${esc(remark)}</td></tr>`;
    }).join("");
    return `<div class="section-title">${esc(s.name)} · total ${num(s.total)}${values ? ` · value ${rs(values.stages[s.key as StageKey])}` : ""}</div>` +
      `<table><thead><tr><th>Code</th><th>Item</th><th>Unit</th><th class="num">Opening</th><th class="num">System closing</th>${values ? '<th class="num">Unit cost</th><th class="num">Value</th>' : ""}<th class="num">Physical</th><th class="num">Variance</th><th>Remark</th></tr></thead><tbody>${rows || '<tr><td colspan="${values ? 10 : 8}" class="muted">No entries.</td></tr>'}</tbody></table>`;
  }).join("");

  const html = `
  <div class="wrap">
    <div class="head">
      <div><h1>Daily Closing Report</h1><div class="muted">${esc(label)}</div></div>
      <div class="right"><div class="status">${approved ? "Approved" : status === "submitted" ? "Awaiting approval" : "Not approved"}</div>
        <div class="muted xs">Printed ${esc(format(new Date(), "dd MMM yyyy, HH:mm"))}</div></div>
    </div>
    ${stageHtml}
    ${values ? `<div class="section-title">Closing value</div><div class="bold">${rs(values.total)}${values.frozen || !(report?.status === "submitted" || report?.status === "approved") ? "" : " (at current cost)"}</div>` : ""}
    <div class="section-title">Overall remark</div>
    <div style="white-space:pre-wrap;border:1px solid #ccc;border-radius:4px;padding:8px;min-height:36px">${esc(report?.overall_remark) || '<span class="muted">No remark.</span>'}</div>
    ${report?.review_note && status === "rejected" ? `<div class="section-title">Review note</div><div>${esc(report.review_note)}</div>` : ""}
    <div class="sign">
      <div>Prepared by<br><b>${esc(report?.submitter?.full_name ?? "")}</b> ${report?.submitted_at ? esc(stamp(report.submitted_at)) : ""}</div>
      <div>Approved by (Super Admin)<br><b>${approved ? esc(report?.reviewer?.full_name ?? "") : ""}</b> ${approved && report?.reviewed_at ? esc(stamp(report.reviewed_at)) : ""}</div>
    </div>
  </div>`;
  printDocument(`Daily Closing Report ${dateStr}`, `<style>@page{size:A4;margin:14mm}${DISPATCH_PRINT_CSS}</style>${html}`);
}
