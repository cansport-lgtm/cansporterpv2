import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { addDays, format, parseISO } from "date-fns";
import { ClipboardCheck, Printer } from "lucide-react";

import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { DISPATCH_PRINT_CSS, esc, printDocument } from "@/lib/printDocument";
import { useAuth } from "@/contexts/AuthContext";
import {
  daysBetween,
  ENTRY_STATUS_LABEL,
  staleness,
  todayPk,
  useActiveProjects,
  useProjectLatest,
  useReportOn,
  useReportsBetween,
  type ActiveProject,
  type ReportRow,
} from "@/hooks/useProjectDailyReport";

const pretty = (d: string) => format(parseISO(d), "EEE d MMM yyyy");

function printReport(report: ReportRow, projects: Map<string, ActiveProject>) {
  const rows = report.project_daily_report_entries.map((e) => {
    const p = projects.get(e.project_id);
    return `<tr>
      <td><b>${esc(p?.project_number ?? "")}</b><br>${esc(p?.title ?? "")}</td>
      <td>${esc(e.people.join(", "))}</td>
      <td>${esc(e.work_done)}</td>
      <td>${esc(ENTRY_STATUS_LABEL[e.status_after])}</td>
      <td class="num">${e.progress_pct ?? ""}</td>
      <td class="num">${e.hours ?? ""}</td></tr>`;
  }).join("");
  const blockers = report.project_daily_report_entries.filter((e) => e.status_after === "blocked");
  const body = `<div class="wrap">
    <div class="head"><div><h1>Projects Daily Work Report</h1><div class="muted">${esc(pretty(report.report_date))}</div></div>
      <div class="right xs muted">${report.status === "submitted" && report.submitted_at ? `Submitted ${esc(format(new Date(report.submitted_at), "d MMM yyyy HH:mm"))}` : "Draft"}</div></div>
    <div class="section-title">Work done</div>
    <table><thead><tr><th>Project</th><th>People</th><th>Work done</th><th>Status</th><th class="num">%</th><th class="num">Hrs</th></tr></thead><tbody>${rows}</tbody></table>
    ${blockers.length ? `<div class="section-title">Blockers</div>${blockers.map((b) => `<div>${esc(projects.get(b.project_id)?.project_number ?? "")}: ${esc(b.blocker ?? "")}</div>`).join("")}` : ""}
    ${report.absent_people.length ? `<div class="section-title">Absent today</div><div>${esc(report.absent_people.join(", "))}</div>` : ""}
    ${report.remarks ? `<div class="section-title">Remarks</div><div>${esc(report.remarks)}</div>` : ""}
    ${report.plan_tomorrow ? `<div class="section-title">Plan for tomorrow</div><div>${esc(report.plan_tomorrow)}</div>` : ""}
    <div class="sign"><div>Prepared by</div><div>Reviewed by</div></div></div>`;
  printDocument(`Projects daily work report ${report.report_date}`, `<style>${DISPATCH_PRINT_CSS}</style>${body}`);
}

export default function DailyReportsOverviewPage() {
  const { hasRole } = useAuth();
  const canWrite = hasRole("super_admin") || hasRole("projects_daily_reporter");
  const [params, setParams] = useSearchParams();
  const today = todayPk();
  const dateStr = params.get("date") || today;
  const weekFrom = format(addDays(parseISO(dateStr), -6), "yyyy-MM-dd");

  const dayQ = useReportOn(dateStr);
  const weekQ = useReportsBetween(weekFrom, dateStr);
  const projectsQ = useActiveProjects();
  const latestQ = useProjectLatest();
  const day = dayQ.data ?? null;
  const projects = useMemo(() => new Map((projectsQ.data ?? []).map((p) => [p.id, p])), [projectsQ.data]);

  const submittedToday = day?.status === "submitted";
  const reportedCount = day?.project_daily_report_entries.length ?? 0;

  const blockers = useMemo(
    () => [...(latestQ.data?.values() ?? [])].filter((l) => l.last_status === "blocked" && projects.has(l.project_id)),
    [latestQ.data, projects],
  );
  const stale = useMemo(
    () => (projectsQ.data ?? []).filter((p) => {
      const l = latestQ.data?.get(p.id);
      return !l || daysBetween(l.last_date, today) >= 7;
    }),
    [projectsQ.data, latestQ.data, today],
  );

  // Weekly summary: per project, days with an entry and total hours, over the 7 days ending on dateStr.
  const weekly = useMemo(() => {
    const m = new Map<string, { days: Set<string>; hours: number; people: Set<string>; last: string }>();
    (weekQ.data ?? []).filter((r) => r.status === "submitted").forEach((r) =>
      r.project_daily_report_entries.forEach((e) => {
        const w = m.get(e.project_id) ?? { days: new Set<string>(), hours: 0, people: new Set<string>(), last: "" };
        w.days.add(r.report_date);
        w.hours += Number(e.hours) || 0;
        e.people.forEach((x) => w.people.add(x));
        if (r.report_date > w.last) w.last = r.report_date;
        m.set(e.project_id, w);
      }));
    return m;
  }, [weekQ.data]);
  const submittedDays = (weekQ.data ?? []).filter((r) => r.status === "submitted").length;
  const quietThisWeek = (projectsQ.data ?? []).filter((p) => !weekly.has(p.id));

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader title="Daily Reports Overview" description="Whether today's report is in, what is blocked, and which projects get no attention" icon={ClipboardCheck}>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:flex-none">
              <Label className="text-xs">Date</Label>
              <Input type="date" value={dateStr} max={today} onChange={(e) => e.target.value && setParams({ date: e.target.value }, { replace: true })} className="w-full sm:w-44" />
            </div>
            {canWrite && <Button asChild variant="outline"><Link to={`/projects/daily-report?date=${dateStr}`}>Open the form</Link></Button>}
            <Button variant="outline" disabled={!day} onClick={() => day && printReport(day, projects)}><Printer className="mr-2 h-4 w-4" /> Print A4</Button>
          </div>
        </PageHeader>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card><CardContent className="space-y-1 p-3">
            <p className="text-xs text-muted-foreground">Report for {format(parseISO(dateStr), "d MMM")}</p>
            <p className={cn("text-xl font-semibold", submittedToday ? "text-emerald-600" : day ? "text-amber-600" : "text-red-600")}>
              {submittedToday ? "Submitted" : day ? "Draft" : "Not started"}
            </p>
            {day?.submitted_at && <p className="text-xs text-muted-foreground">{format(new Date(day.submitted_at), "d MMM HH:mm")}</p>}
          </CardContent></Card>
          <Card><CardContent className="space-y-1 p-3">
            <p className="text-xs text-muted-foreground">Projects reported that day</p>
            <p className="text-xl font-semibold tabular-nums">{reportedCount} <span className="text-sm font-normal text-muted-foreground">of {projectsQ.data?.length ?? "…"} active</span></p>
          </CardContent></Card>
          <Card><CardContent className="space-y-1 p-3">
            <p className="text-xs text-muted-foreground">Open blockers</p>
            <p className={cn("text-xl font-semibold tabular-nums", blockers.length > 0 && "text-red-600")}>{blockers.length}</p>
          </CardContent></Card>
          <Card><CardContent className="space-y-1 p-3">
            <p className="text-xs text-muted-foreground">No update in 7+ days</p>
            <p className={cn("text-xl font-semibold tabular-nums", stale.length > 0 && "text-amber-600")}>{stale.length}</p>
          </CardContent></Card>
        </div>

        <Card>
          <CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Report for {pretty(dateStr)}</CardTitle></CardHeader>
          <CardContent className="space-y-3 p-3">
            {dayQ.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
            {!dayQ.isLoading && !day && <p className="text-sm text-muted-foreground">No report was started for this date.</p>}
            {day && (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>People</TableHead><TableHead>Work done</TableHead><TableHead>Status</TableHead><TableHead className="text-right">%</TableHead><TableHead className="text-right">Hrs</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {day.project_daily_report_entries.map((e) => {
                        const p = projects.get(e.project_id);
                        return (
                          <TableRow key={e.id}>
                            <TableCell className="min-w-[200px]"><Link to={`/projects/${e.project_id}`} className="font-medium hover:underline"><span className="font-mono text-xs">{p?.project_number}</span> {p?.title}</Link></TableCell>
                            <TableCell>{e.people.join(", ") || "-"}</TableCell>
                            <TableCell className="min-w-[240px] whitespace-pre-wrap">{e.work_done}{e.blocker && <div className="mt-1 border-l-2 border-red-500 pl-2 text-red-700">{e.blocker}</div>}</TableCell>
                            <TableCell><Badge variant="outline" className={cn(e.status_after === "blocked" && "border-red-300 text-red-700", e.status_after === "done" && "border-emerald-300 text-emerald-700")}>{ENTRY_STATUS_LABEL[e.status_after]}</Badge></TableCell>
                            <TableCell className="text-right tabular-nums">{e.progress_pct ?? ""}</TableCell>
                            <TableCell className="text-right tabular-nums">{e.hours ?? ""}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <div className="grid gap-3 text-sm md:grid-cols-3">
                  <div><p className="text-xs text-muted-foreground">Absent</p>{day.absent_people.join(", ") || "-"}</div>
                  <div><p className="text-xs text-muted-foreground">Remarks</p><span className="whitespace-pre-wrap">{day.remarks || "-"}</span></div>
                  <div><p className="text-xs text-muted-foreground">Plan for tomorrow</p><span className="whitespace-pre-wrap">{day.plan_tomorrow || "-"}</span></div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Open blockers</CardTitle></CardHeader>
            <CardContent className="space-y-2 p-3">
              {blockers.length === 0 && <p className="text-sm text-muted-foreground">Nothing is blocked.</p>}
              {blockers.map((b) => {
                const p = projects.get(b.project_id);
                const d = daysBetween(b.last_date, today);
                return (
                  <div key={b.project_id} className="rounded-md border-l-4 border-red-500 bg-red-50 p-2 text-sm dark:bg-red-950/30">
                    <Link to={`/projects/${b.project_id}`} className="font-medium hover:underline"><span className="font-mono text-xs">{p?.project_number}</span> {p?.title}</Link>
                    <div>{b.open_blocker}</div>
                    <div className="text-xs text-muted-foreground">Reported {format(parseISO(b.last_date), "d MMM")}{d > 0 ? `, ${d} day${d === 1 ? "" : "s"} ago` : ""}</div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Projects with no update in 7+ days</CardTitle></CardHeader>
            <CardContent className="space-y-1 p-3">
              {stale.length === 0 && <p className="text-sm text-muted-foreground">Every active project has an update this week.</p>}
              {stale.slice(0, 15).map((p) => {
                const s = staleness(latestQ.data?.get(p.id)?.last_date, today);
                return (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <Link to={`/projects/${p.id}`} className="min-w-0 truncate hover:underline"><span className="font-mono text-xs">{p.project_number}</span> {p.title}</Link>
                    <span className={cn("shrink-0 text-xs", s.cls)}>{s.label}</span>
                  </div>
                );
              })}
              {stale.length > 15 && <p className="text-xs text-muted-foreground">and {stale.length - 15} more</p>}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="p-3 pb-1">
            <CardTitle className="text-sm">Weekly summary: {format(parseISO(weekFrom), "d MMM")} to {format(parseISO(dateStr), "d MMM")}</CardTitle>
            <p className="text-xs text-muted-foreground">{submittedDays} submitted report{submittedDays === 1 ? "" : "s"} in these 7 days. Only submitted reports count.</p>
          </CardHeader>
          <CardContent className="space-y-3 p-3">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Project</TableHead><TableHead className="text-right">Days with an entry</TableHead><TableHead className="text-right">Hours</TableHead><TableHead>People</TableHead></TableRow></TableHeader>
                <TableBody>
                  {[...weekly.entries()].sort((a, b) => b[1].days.size - a[1].days.size || b[1].hours - a[1].hours).map(([id, w]) => {
                    const p = projects.get(id);
                    return (
                      <TableRow key={id}>
                        <TableCell><Link to={`/projects/${id}`} className="hover:underline"><span className="font-mono text-xs">{p?.project_number}</span> {p?.title}</Link></TableCell>
                        <TableCell className="text-right tabular-nums">{w.days.size}</TableCell>
                        <TableCell className="text-right tabular-nums">{w.hours || ""}</TableCell>
                        <TableCell>{[...w.people].join(", ") || "-"}</TableCell>
                      </TableRow>
                    );
                  })}
                  {weekly.size === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No submitted reports in this period.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </div>
            {quietThisWeek.length > 0 && weekly.size > 0 && (
              <p className="text-sm"><span className="font-medium text-red-700">No activity this week ({quietThisWeek.length}):</span> <span className="text-muted-foreground">{quietThisWeek.map((p) => p.project_number).join(", ")}</span></p>
            )}
          </CardContent>
        </Card>
      </div>
    </ERPLayout>
  );
}
