import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ENTRY_STATUS_LABEL, pdrDb, type ReportEntryRow } from "@/hooks/useProjectDailyReport";

type Row = ReportEntryRow & { project_daily_reports: { report_date: string; status: string } };

/** Dated history of the daily work report entries for one project. */
export function ProjectDailyUpdates({ projectId }: { projectId: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["pdr-timeline", projectId],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await pdrDb
        .from("project_daily_report_entries")
        .select("*, project_daily_reports!inner(report_date, status)")
        .eq("project_id", projectId)
        .eq("project_daily_reports.status", "submitted");
      if (error) throw error;
      return (data ?? []).sort((a: Row, b: Row) => b.project_daily_reports.report_date.localeCompare(a.project_daily_reports.report_date));
    },
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading daily updates…</p>;
  if (error) return <p className="text-sm text-red-600">Could not load daily updates.</p>;
  if (!data?.length) return <p className="text-sm text-muted-foreground">No daily updates yet. They appear here once the daily work report mentions this project.</p>;

  return (
    <ol className="space-y-4">
      {data.map((e) => (
        <li key={e.id} className="grid grid-cols-[88px_1fr] gap-3">
          <div className="pt-0.5 text-right text-xs text-muted-foreground">{format(parseISO(e.project_daily_reports.report_date), "EEE d MMM")}</div>
          <div className="border-l-2 pl-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={cn(e.status_after === "blocked" && "border-red-300 text-red-700", e.status_after === "done" && "border-emerald-300 text-emerald-700")}>
                {ENTRY_STATUS_LABEL[e.status_after]}{e.progress_pct != null ? ` ${e.progress_pct}%` : ""}
              </Badge>
              {e.people.length > 0 && <span className="text-xs text-muted-foreground">{e.people.join(", ")}</span>}
              {e.hours != null && <span className="text-xs text-muted-foreground">{e.hours} h</span>}
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm">{e.work_done}</p>
            {e.blocker && <p className="mt-1 border-l-2 border-red-500 pl-2 text-sm text-red-700">{e.blocker}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
