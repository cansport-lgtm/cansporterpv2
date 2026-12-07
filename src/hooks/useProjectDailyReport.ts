import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { karachiDate } from "@/lib/submissionStatus";

// These tables and functions are not in the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const pdrDb = supabase as any;

export type EntryStatus = "no_change" | "in_progress" | "blocked" | "done";

export const ENTRY_STATUS_LABEL: Record<EntryStatus, string> = {
  no_change: "No change",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export type ReportEntryRow = {
  id: string;
  report_id: string;
  project_id: string;
  people: string[];
  work_done: string;
  status_after: EntryStatus;
  progress_pct: number | null;
  hours: number | null;
  blocker: string | null;
  sort_order: number;
};

export type ReportRow = {
  id: string;
  report_date: string;
  status: "draft" | "submitted";
  absent_people: string[];
  remarks: string | null;
  plan_tomorrow: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  project_daily_report_entries: ReportEntryRow[];
};

export type ActiveProject = {
  id: string;
  project_number: string;
  title: string;
  status: string;
  category_id: string | null;
};

export type ProjectLatest = {
  project_id: string;
  last_date: string;
  last_status: EntryStatus;
  last_progress: number | null;
  open_blocker: string | null;
};

export const todayPk = () => karachiDate(new Date());

/** A submitted report can be edited for this long after it was first submitted. */
export const EDIT_LOCK_HOURS = 24;

export function isLocked(report: Pick<ReportRow, "status" | "submitted_at"> | null | undefined, isSuperAdmin: boolean): boolean {
  if (!report || report.status !== "submitted" || !report.submitted_at || isSuperAdmin) return false;
  return Date.now() > new Date(report.submitted_at).getTime() + EDIT_LOCK_HOURS * 3600_000;
}

/** Whole days from `from` to `to` (both yyyy-MM-dd). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

export function useReportOn(date: string) {
  return useQuery({
    queryKey: ["pdr-report", date],
    queryFn: async (): Promise<ReportRow | null> => {
      const { data, error } = await pdrDb
        .from("project_daily_reports")
        .select("*, project_daily_report_entries(*)")
        .eq("report_date", date)
        .maybeSingle();
      if (error) throw error;
      if (data) data.project_daily_report_entries.sort((a: ReportEntryRow, b: ReportEntryRow) => a.sort_order - b.sort_order);
      return data;
    },
  });
}

export function useReportsBetween(from: string, to: string) {
  return useQuery({
    queryKey: ["pdr-range", from, to],
    queryFn: async (): Promise<ReportRow[]> => {
      const { data, error } = await pdrDb
        .from("project_daily_reports")
        .select("*, project_daily_report_entries(*)")
        .gte("report_date", from)
        .lte("report_date", to)
        .order("report_date", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useActiveProjects() {
  return useQuery({
    queryKey: ["pdr-active-projects"],
    queryFn: async (): Promise<ActiveProject[]> => {
      const { data, error } = await pdrDb
        .from("projects")
        .select("id, project_number, title, status, category_id")
        .not("status", "in", "(completed,cancelled)")
        .order("project_number", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useProjectLatest() {
  return useQuery({
    queryKey: ["pdr-project-latest"],
    queryFn: async (): Promise<Map<string, ProjectLatest>> => {
      const { data, error } = await pdrDb.rpc("pdr_project_latest");
      if (error) throw error;
      return new Map((data ?? []).map((r: ProjectLatest) => [r.project_id, r]));
    },
  });
}

export function useActiveUserNames() {
  return useQuery({
    queryKey: ["pdr-user-names"],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await pdrDb.from("app_users").select("full_name").eq("is_active", true).order("full_name");
      if (error) throw error;
      return (data ?? []).map((u: { full_name: string }) => u.full_name).filter(Boolean);
    },
  });
}

/** Last-updated colour: fresh, amber after 3 days, red after 7. */
export function staleness(lastDate: string | null | undefined, today: string): { label: string; cls: string } {
  if (!lastDate) return { label: "Never", cls: "text-muted-foreground" };
  const d = daysBetween(lastDate, today);
  const label = d <= 0 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago`;
  if (d >= 7) return { label, cls: "text-red-600 font-semibold" };
  if (d >= 3) return { label, cls: "text-amber-600 font-semibold" };
  return { label, cls: "text-emerald-600 font-medium" };
}
