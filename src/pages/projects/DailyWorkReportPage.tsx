import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { ClipboardList, Copy, Lock, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import {
  ENTRY_STATUS_LABEL,
  isLocked,
  pdrDb,
  staleness,
  todayPk,
  useActiveProjects,
  useActiveUserNames,
  useProjectLatest,
  useReportOn,
  type EntryStatus,
  type ReportEntryRow,
} from "@/hooks/useProjectDailyReport";

type Draft = {
  key: string;
  project_id: string;
  people: string[];
  work_done: string;
  status_after: EntryStatus;
  progress_pct: string;
  hours: string;
  blocker: string;
};

const errMsg = (e: unknown) => (e as { message?: string })?.message || "Something went wrong";
const newKey = () => Math.random().toString(36).slice(2);
const STATUSES: EntryStatus[] = ["no_change", "in_progress", "blocked", "done"];

const fromRow = (r: ReportEntryRow): Draft => ({
  key: newKey(),
  project_id: r.project_id,
  people: r.people ?? [],
  work_done: r.work_done ?? "",
  status_after: r.status_after,
  progress_pct: r.progress_pct == null ? "" : String(r.progress_pct),
  hours: r.hours == null ? "" : String(r.hours),
  blocker: r.blocker ?? "",
});

/** Chips plus a text box that suggests team names but also accepts any typed name. */
function PeoplePicker({ value, onChange, options, disabled, id }: {
  value: string[]; onChange: (v: string[]) => void; options: string[]; disabled?: boolean; id: string;
}) {
  const [text, setText] = useState("");
  const add = (name: string) => {
    const n = name.trim();
    if (n && !value.some((v) => v.toLowerCase() === n.toLowerCase())) onChange([...value, n]);
    setText("");
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 && <span className="text-sm text-muted-foreground">No one added</span>}
        {value.map((n) => (
          <Badge key={n} variant="secondary" className="gap-1 pr-1">
            {n}
            {!disabled && (
              <button type="button" aria-label={`Remove ${n}`} className="rounded-full p-0.5 hover:bg-background" onClick={() => onChange(value.filter((v) => v !== n))}>
                <X className="h-3 w-3" />
              </button>
            )}
          </Badge>
        ))}
      </div>
      {!disabled && (
        <div className="flex gap-2">
          <Input
            list={`${id}-names`}
            value={text}
            placeholder="Type or pick a name, then Enter"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(text); } }}
            className="h-9"
            aria-label="Add person"
          />
          <datalist id={`${id}-names`}>{options.filter((o) => !value.includes(o)).map((o) => <option key={o} value={o} />)}</datalist>
          <Button type="button" variant="outline" size="sm" onClick={() => add(text)} disabled={!text.trim()}>Add</Button>
        </div>
      )}
    </div>
  );
}

export default function DailyWorkReportPage() {
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole("super_admin");
  const canWrite = isSuperAdmin || hasRole("projects_daily_reporter");
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const today = todayPk();
  const dateStr = params.get("date") || today;
  const setDate = (d: string) => d && setParams({ date: d }, { replace: true });

  const reportQ = useReportOn(dateStr);
  const projectsQ = useActiveProjects();
  const latestQ = useProjectLatest();
  const namesQ = useActiveUserNames();
  const report = reportQ.data ?? null;
  const locked = isLocked(report, isSuperAdmin);
  const readOnly = !canWrite || locked;
  const submitted = report?.status === "submitted";

  const [entries, setEntries] = useState<Draft[]>([]);
  const [absent, setAbsent] = useState<string[]>([]);
  const [remarks, setRemarks] = useState("");
  const [plan, setPlan] = useState("");
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState("");
  const hydratedFor = useRef<string>("");

  // Load the saved report into the form once per date (and again after a save).
  useEffect(() => {
    if (reportQ.isLoading || reportQ.isFetching) return;
    const sig = `${dateStr}:${report?.id ?? "none"}:${report?.status ?? ""}:${report?.submitted_at ?? ""}`;
    if (hydratedFor.current === sig) return;
    hydratedFor.current = sig;
    setEntries((report?.project_daily_report_entries ?? []).map(fromRow));
    setAbsent(report?.absent_people ?? []);
    setRemarks(report?.remarks ?? "");
    setPlan(report?.plan_tomorrow ?? "");
  }, [dateStr, report, reportQ.isLoading, reportQ.isFetching]);

  const projects = useMemo(() => projectsQ.data ?? [], [projectsQ.data]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const usedIds = new Set(entries.map((e) => e.project_id));
  const notTouched = projects.filter((p) => !usedIds.has(p.id));
  const names = namesQ.data ?? [];

  const patch = (key: string, p: Partial<Draft>) => setEntries((es) => es.map((e) => (e.key === key ? { ...e, ...p } : e)));
  const addProject = (id: string) => {
    if (!id || usedIds.has(id)) return;
    setEntries((es) => [...es, { key: newKey(), project_id: id, people: [], work_done: "", status_after: "no_change", progress_pct: "", hours: "", blocker: "" }]);
    setPick("");
  };

  const copyFromPrevious = async () => {
    try {
      const { data, error } = await pdrDb
        .from("project_daily_reports")
        .select("report_date, project_daily_report_entries(*)")
        .lt("report_date", dateStr)
        .order("report_date", { ascending: false })
        .limit(1);
      if (error) throw error;
      const prev = data?.[0];
      if (!prev || prev.project_daily_report_entries.length === 0) { toast.info("There is no earlier report to copy from"); return; }
      const have = new Set(entries.map((e) => e.project_id));
      // Keep the project, people and status. Work done starts empty, so yesterday's text is never resubmitted by accident.
      const copied: Draft[] = prev.project_daily_report_entries
        .filter((r: ReportEntryRow) => !have.has(r.project_id) && projectById.has(r.project_id))
        .map((r: ReportEntryRow) => ({ ...fromRow(r), work_done: "", blocker: r.status_after === "blocked" ? r.blocker ?? "" : "", hours: "" }));
      setEntries((es) => [...es, ...copied]);
      toast.success(`Copied ${copied.length} project${copied.length === 1 ? "" : "s"} from ${format(parseISO(prev.report_date), "d MMM")}. Fill in today's work.`);
    } catch (e) { toast.error(errMsg(e)); }
  };

  const problems = (): string[] => {
    const out: string[] = [];
    if (entries.length === 0) out.push("Add at least one project");
    entries.forEach((e) => {
      const label = projectById.get(e.project_id)?.project_number ?? "Project";
      if (!e.work_done.trim()) out.push(`${label}: say what was done`);
      if (e.status_after === "blocked" && !e.blocker.trim()) out.push(`${label}: say what is blocking it`);
      const pct = e.progress_pct === "" ? null : Number(e.progress_pct);
      if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) out.push(`${label}: progress must be 0 to 100`);
      const h = e.hours === "" ? null : Number(e.hours);
      if (h !== null && (!Number.isFinite(h) || h < 0 || h > 24)) out.push(`${label}: hours must be 0 to 24`);
    });
    return out;
  };

  const save = async (submit: boolean) => {
    if (submit) {
      const p = problems();
      if (p.length) { toast.error(p[0], { description: p.length > 1 ? `${p.length - 1} more to fix` : undefined }); return; }
    } else {
      const bad = entries.find((e) => (e.progress_pct !== "" && !(Number(e.progress_pct) >= 0 && Number(e.progress_pct) <= 100)) || (e.hours !== "" && !(Number(e.hours) >= 0 && Number(e.hours) <= 24)));
      if (bad) { toast.error("Progress must be 0 to 100 and hours 0 to 24"); return; }
    }
    setBusy(true);
    try {
      const { error } = await pdrDb.rpc("pdr_save", {
        p_date: dateStr,
        p_submit: submit,
        p_header: { absent_people: absent, remarks, plan_tomorrow: plan },
        p_entries: entries.map((e) => ({
          project_id: e.project_id, people: e.people, work_done: e.work_done, status_after: e.status_after,
          progress_pct: e.progress_pct, hours: e.hours, blocker: e.status_after === "blocked" ? e.blocker : "",
        })),
      });
      if (error) throw error;
      hydratedFor.current = "";
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pdr-report"] }),
        qc.invalidateQueries({ queryKey: ["pdr-range"] }),
        qc.invalidateQueries({ queryKey: ["pdr-project-latest"] }),
        qc.invalidateQueries({ queryKey: ["pdr-active-projects"] }),
        qc.invalidateQueries({ queryKey: ["ceo-submission-status"] }),
        qc.invalidateQueries({ queryKey: ["pdr-timeline"] }),
      ]);
      toast.success(submit ? "Report submitted" : "Draft saved");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  const totalHours = entries.reduce((s, e) => s + (Number(e.hours) || 0), 0);
  const blockers = entries.filter((e) => e.status_after === "blocked").length;
  const people = new Set(entries.flatMap((e) => e.people));

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader title="Daily Work Report" description="One report for the whole projects team: what each project got done today" icon={ClipboardList}>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:flex-none">
              <Label className="text-xs">Report date</Label>
              <Input type="date" value={dateStr} max={today} onChange={(e) => setDate(e.target.value)} className="w-full sm:w-44" />
            </div>
            {!readOnly && <Button variant="outline" onClick={copyFromPrevious}><Copy className="mr-2 h-4 w-4" /> Copy from previous report</Button>}
          </div>
        </PageHeader>

        <Card>
          <CardContent className="flex flex-wrap items-center gap-2 p-3">
            {submitted
              ? <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Submitted {report?.submitted_at ? format(new Date(report.submitted_at), "d MMM HH:mm") : ""}</Badge>
              : <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{report ? "Draft, not submitted" : "Not started"}</Badge>}
            {dateStr < today && !submitted && <Badge variant="outline">Late if submitted now</Badge>}
            <Badge variant="outline">{entries.length} project{entries.length === 1 ? "" : "s"} reported</Badge>
            <Badge variant="outline" className={cn(blockers > 0 && "border-red-300 text-red-700")}>{blockers} blocker{blockers === 1 ? "" : "s"}</Badge>
            <Badge variant="outline">{people.size} people</Badge>
            {totalHours > 0 && <Badge variant="outline">{totalHours} h</Badge>}
            <Badge variant="outline">{notTouched.length} active projects with no entry</Badge>
            {locked && <span className="flex items-center gap-1 text-sm text-muted-foreground"><Lock className="h-3.5 w-3.5" /> Locked: submitted more than 24 hours ago. A super admin can change it.</span>}
            {!canWrite && <span className="text-sm text-muted-foreground">You can view this report but not edit it.</span>}
          </CardContent>
        </Card>

        {reportQ.isLoading && <p className="text-sm text-muted-foreground">Loading report…</p>}
        {reportQ.error && <p className="text-sm text-red-600">Could not load the report: {errMsg(reportQ.error)}</p>}

        {entries.map((e) => {
          const p = projectById.get(e.project_id);
          const stale = staleness(latestQ.data?.get(e.project_id)?.last_date, today);
          return (
            <Card key={e.key}>
              <CardHeader className="flex flex-row flex-wrap items-center gap-2 space-y-0 bg-muted/40 p-3">
                <span className="font-mono text-xs text-muted-foreground">{p?.project_number ?? "?"}</span>
                <CardTitle className="min-w-0 flex-1 text-sm">{p?.title ?? "Unknown project"}</CardTitle>
                <span className="text-xs text-muted-foreground">Last update: <span className={stale.cls}>{stale.label}</span></span>
                {!readOnly && (
                  <Button variant="ghost" size="sm" onClick={() => setEntries((es) => es.filter((x) => x.key !== e.key))} aria-label="Remove project entry">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 p-3">
                <div className="space-y-1">
                  <Label className="text-xs">People who worked on it</Label>
                  <PeoplePicker id={e.key} value={e.people} options={names} disabled={readOnly} onChange={(v) => patch(e.key, { people: v })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">What was done today</Label>
                  <Textarea value={e.work_done} disabled={readOnly} rows={3} onChange={(ev) => patch(e.key, { work_done: ev.target.value })} />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Status after today</Label>
                    <div className="inline-flex flex-wrap overflow-hidden rounded-md border" role="group" aria-label="Status after today">
                      {STATUSES.map((s) => (
                        <button
                          key={s} type="button" disabled={readOnly} aria-pressed={e.status_after === s}
                          onClick={() => patch(e.key, { status_after: s })}
                          className={cn(
                            "border-r px-2.5 py-1.5 text-xs font-medium last:border-r-0 disabled:cursor-not-allowed",
                            e.status_after === s
                              ? s === "blocked" ? "bg-red-100 text-red-700" : s === "done" ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"
                              : "text-muted-foreground hover:bg-muted",
                          )}
                        >{ENTRY_STATUS_LABEL[s]}</button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Progress, % (optional)</Label>
                    <Input type="number" min={0} max={100} value={e.progress_pct} disabled={readOnly} onChange={(ev) => patch(e.key, { progress_pct: ev.target.value })} className="w-28" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Hours (optional)</Label>
                    <Input type="number" min={0} max={24} step="0.5" value={e.hours} disabled={readOnly} onChange={(ev) => patch(e.key, { hours: ev.target.value })} className="w-28" />
                    {Number(e.hours) > 12 && <p className="text-xs text-amber-700">That is a long day. Check the hours.</p>}
                  </div>
                </div>
                {e.status_after === "blocked" && (
                  <div className="space-y-1">
                    <Label className="text-xs">What is blocking it, or what help is needed</Label>
                    <Textarea value={e.blocker} disabled={readOnly} rows={2} className="border-red-300" onChange={(ev) => patch(e.key, { blocker: ev.target.value })} />
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={pick} onChange={(e) => addProject(e.target.value)} aria-label="Add a project entry"
              className="h-10 min-w-0 max-w-full flex-1 rounded-md border bg-background px-3 text-sm sm:max-w-md sm:flex-none"
            >
              <option value="">+ Add project entry…</option>
              {notTouched.map((p) => <option key={p.id} value={p.id}>{p.project_number} {p.title}</option>)}
            </select>
          </div>
        )}

        <Card>
          <CardHeader className="p-3 pb-0"><CardTitle className="text-sm">Whole day</CardTitle></CardHeader>
          <CardContent className="grid gap-3 p-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Absent or on leave today</Label>
              <PeoplePicker id="absent" value={absent} options={names} disabled={readOnly} onChange={setAbsent} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Overall remarks</Label>
              <Textarea value={remarks} disabled={readOnly} rows={3} onChange={(e) => setRemarks(e.target.value)} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs">Plan for tomorrow</Label>
              <Textarea value={plan} disabled={readOnly} rows={3} onChange={(e) => setPlan(e.target.value)} />
            </div>
          </CardContent>
        </Card>

        {!readOnly && notTouched.length > 0 && (
          <Card>
            <CardHeader className="p-3 pb-1">
              <CardTitle className="text-sm">Active projects with no entry today</CardTitle>
              <p className="text-xs text-muted-foreground">A reminder only. Click one to add it. It does not stop you submitting.</p>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5 p-3">
              {notTouched.map((p) => {
                const s = staleness(latestQ.data?.get(p.id)?.last_date, today);
                return (
                  <button key={p.id} type="button" onClick={() => addProject(p.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-3 py-1 text-xs hover:bg-muted">
                    <Plus className="h-3 w-3" /> {p.project_number} {p.title}
                    <span className={cn("ml-1", s.cls)}>{s.label}</span>
                  </button>
                );
              })}
            </CardContent>
          </Card>
        )}

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            {!submitted && <Button variant="outline" disabled={busy} onClick={() => save(false)}>Save draft</Button>}
            <span className="flex-1 text-xs text-muted-foreground">
              {submitted ? "You can keep editing for 24 hours after the first submit. Every change is saved with the report." : "Submitting moves projects marked In progress or Blocked to that status."}
            </span>
            <Button disabled={busy} onClick={() => save(true)}>{submitted ? "Save changes" : "Submit report"}</Button>
          </div>
        )}
      </div>
    </ERPLayout>
  );
}
