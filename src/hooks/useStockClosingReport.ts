import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO, subDays } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// The closing report tables/functions are not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type ReportStatus = "missing" | "draft" | "submitted" | "approved" | "rejected";
export type DueKind = "reminder" | "overdue" | "approval";
export type StageKey = "coly" | "jorr" | "final" | "packed";

export const STAGES: { key: StageKey; name: string; step: string; hint: string }[] = [
  { key: "coly", name: "Coly", step: "Step 1", hint: "Item codes starting with P" },
  { key: "jorr", name: "Jorr", step: "Step 2", hint: "Item codes starting with J" },
  { key: "final", name: "Final Ball", step: "Step 3", hint: "Item codes starting with F" },
  { key: "packed", name: "Packed Balls", step: "Step 4", hint: "Standard category items" },
];

export type ClosingItem = {
  planning_item_id: string;
  code: string;
  name: string;
  unit: string | null;
  category?: string | null;
  opening: number;
  closing: number;
  physical_qty: number;
  remark: string;
};

export type ClosingStage = { key: StageKey; name: string; total: number; physical_total: number; items: ClosingItem[] };

/** One day's figures, as returned by scr_figures (also frozen on submit). */
export type ClosingFigures = { date: string; stages: ClosingStage[] };

/** WIP ledger vs report check, as returned by scr_wip_check (also frozen on submit). */
export const WIP_TOLERANCE = 2;
export type WipLevelKey = "coly" | "jorr" | "final";
export type WipLedgerRow = { date: string; ref: string; in: number; out: number; balance: number };
export type WipLevel = {
  key: WipLevelKey;
  label: string;
  opening: number;
  in: number;
  out: number;
  adjustment: number;
  ledger_closing: number;
  report_total: number;
  variance: number;
  /** Month start to report date; missing on checks frozen before it was added. */
  ledger?: { opening: number; rows: WipLedgerRow[] } | null;
};
export type WipCheck = { date: string; from_date?: string; levels: WipLevel[] };
/** One day of the variance trend: report total vs WIP ledger for each level, as calculated live for that date. */
/** Number of days shown in the variance trend (one extra earlier day is fetched as the baseline). */
export const WIP_TREND_DAYS = 12;

export type WipTrendDay = {
  date: string;
  /** false when no stock closing was entered that day, so the variance is not meaningful. */
  hasClosing: boolean;
  levels: Partial<Record<WipLevelKey, { ledger_closing: number; report_total: number; variance: number }>>;
};
export type WipRemarkHistory = { id: string; level_key: WipLevelKey; remark: string; created_at: string; actor: { full_name: string | null } | null };
export type WipRemark = { level_key: WipLevelKey; remark: string; updated_at: string; updater: { full_name: string | null } | null };

export type ClosingReport = {
  report_date: string;
  overall_remark: string;
  confirmed_stages: string[];
  status: Exclude<ReportStatus, "missing">;
  snapshot: ClosingFigures | null;
  totals: Record<StageKey, number> | null;
  wip_snapshot: WipCheck | null;
  submitted_at: string | null;
  submitted_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  submitter: { full_name: string | null } | null;
  reviewer: { full_name: string | null } | null;
};

export type ClosingHistory = {
  id: string;
  action: string;
  status: string;
  note: string | null;
  created_at: string;
  actor: { full_name: string | null } | null;
};

export type ClosingDay = {
  report_date: string;
  is_active: boolean;
  status: ReportStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  due_kind: DueKind | null;
  due_at: string | null;
};

export type ClosingSettings = {
  enabled: boolean;
  start_date: string;
  coly_prefix: string;
  jorr_prefix: string;
  final_prefix: string;
  reminder_time: string;
  submit_by_time: string;
  approve_hours: number;
  resubmit_hours: number;
  alert_time: string;
};

/** Valuation of one day (super admin only; null for everyone else). */
export type ClosingValues = {
  /** true: cost frozen at submit. false: open report (live cost) or an older report valued at current cost. */
  frozen: boolean;
  items: Record<string, { unit_cost: number; value: number }>;
  stages: Partial<Record<StageKey, number>>;
  total: number;
};

export type LineInput = { planning_item_id: string; physical_qty: number | null; remark: string };

const KEY = ["stock-closing-report"];

/** The 30-day status list and the settings (also used by the dashboard widgets). */
export function useClosingReportOverview() {
  const settings = useQuery<ClosingSettings | null>({
    queryKey: [...KEY, "settings"],
    queryFn: async () => {
      const { data } = await db.from("stock_closing_report_settings").select("*").maybeSingle();
      return data ?? null;
    },
  });

  const days = useQuery<ClosingDay[]>({
    queryKey: [...KEY, "days"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const today = new Date();
      const { data, error } = await db.rpc("scr_days", {
        p_from: format(subDays(today, 29), "yyyy-MM-dd"),
        p_to: format(today, "yyyy-MM-dd"),
      });
      if (error) throw error;
      return data ?? [];
    },
  });

  return { settings, days };
}

export type ClosingRecent = {
  report_date: string;
  status: "submitted" | "approved";
  totals: Record<StageKey, number>;
  submitted_at: string | null;
  submitter: { full_name: string | null } | null;
};

/** Latest submitted or approved reports, newest first (4 = today's plus the last three). */
export function useRecentClosingReports(limit = 4) {
  return useQuery<ClosingRecent[]>({
    queryKey: [...KEY, "recent", limit],
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_reports")
        .select("report_date, status, totals, submitted_at, submitter:app_users!stock_closing_reports_submitted_by_fkey(full_name)")
        .in("status", ["submitted", "approved"])
        .order("report_date", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Stage value totals per day for the latest submitted reports (super admin only). */
export function useRecentClosingValues(limit = 4) {
  const { roles } = useAuth();
  const isSuperAdmin = roles.some((r) => r.role === "super_admin");
  return useQuery<Record<string, Partial<Record<StageKey, number>>>>({
    queryKey: [...KEY, "values-recent", limit],
    enabled: isSuperAdmin,
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await db.rpc("scr_values_recent", { p_limit: limit });
      if (error) throw error;
      const out: Record<string, Partial<Record<StageKey, number>>> = {};
      (data ?? []).forEach((r: { report_date: string; totals: Partial<Record<StageKey, number>> }) => { out[r.report_date] = r.totals; });
      return out;
    },
  });
}

/** One day's report, figures and history, plus the 30-day status list and settings. */
export function useStockClosingReport(dateStr: string) {
  const queryClient = useQueryClient();
  const { roles, canAccessModule } = useAuth();
  const isSuperAdmin = roles.some((r) => r.role === "super_admin");
  // Anyone with Production Planning access can submit, and a different such person can approve.
  const canWrite = canAccessModule("planning");
  const canApprove = canWrite;

  const report = useQuery<ClosingReport | null>({
    queryKey: [...KEY, "one", dateStr],
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_reports")
        .select("report_date, overall_remark, confirmed_stages, status, snapshot, totals, wip_snapshot, submitted_at, submitted_by, reviewed_at, review_note, submitter:app_users!stock_closing_reports_submitted_by_fkey(full_name), reviewer:app_users!stock_closing_reports_reviewed_by_fkey(full_name)")
        .eq("report_date", dateStr)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });

  const locked = report.data?.status === "submitted" || report.data?.status === "approved";
  const snap = locked ? report.data?.snapshot ?? null : null;

  // Live figures while the report is open; the frozen snapshot once it is submitted.
  const live = useQuery<ClosingFigures>({
    queryKey: [...KEY, "figures", dateStr],
    enabled: !report.isLoading && !snap,
    queryFn: async () => {
      const { data, error } = await db.rpc("scr_figures", { p_date: dateStr });
      if (error) throw error;
      return data;
    },
  });
  const figures: ClosingFigures | null = snap ?? live.data ?? null;

  // Valuation: asked for only by super admins; the database returns nothing to anyone else.
  const values = useQuery<ClosingValues | null>({
    queryKey: [...KEY, "values", dateStr, report.data?.status ?? "none"],
    enabled: isSuperAdmin && !report.isLoading,
    queryFn: async () => {
      const { data, error } = await db.rpc("scr_values", { p_date: dateStr });
      if (error) throw error;
      return data ?? null;
    },
  });

  // WIP ledger check: live while the report is open, the frozen copy once it is submitted.
  const wipLive = useQuery<WipCheck>({
    queryKey: [...KEY, "wip", dateStr],
    enabled: !report.isLoading && !(locked && report.data?.wip_snapshot),
    queryFn: async () => {
      const { data, error } = await db.rpc("scr_wip_check", { p_date: dateStr });
      if (error) throw error;
      return data;
    },
  });
  const wip: WipCheck | null = (locked ? report.data?.wip_snapshot : null) ?? wipLive.data ?? null;

  // Variance for the report date and the days before it, so a growing gap can be traced back.
  // The first day is only the baseline for "change vs previous day".
  const wipTrend = useQuery<WipTrendDay[]>({
    queryKey: [...KEY, "wip-trend", dateStr],
    queryFn: async () => {
      const dates = Array.from({ length: WIP_TREND_DAYS + 1 }, (_, i) => WIP_TREND_DAYS - i).map((n) => format(subDays(parseISO(dateStr), n), "yyyy-MM-dd"));
      const [levels, closing] = await Promise.all([
        Promise.all(dates.map((d) => db.rpc("scr_wip_levels", { p_date: d }))),
        db.from("daily_stock_closing").select("closing_date").in("closing_date", dates),
      ]);
      const withClosing = new Set<string>((closing.data ?? []).map((c: { closing_date: string }) => c.closing_date));
      return dates.map((date, i) => {
        if (levels[i].error) throw levels[i].error;
        const out: WipTrendDay["levels"] = {};
        ((levels[i].data?.levels ?? []) as WipLevel[]).forEach((l) => {
          out[l.key] = { ledger_closing: l.ledger_closing, report_total: l.report_total, variance: l.variance };
        });
        return { date, hasClosing: withClosing.has(date), levels: out };
      });
    },
  });

  const wipRemarks = useQuery<WipRemark[]>({
    queryKey: [...KEY, "wip-remarks", dateStr],
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_wip_remarks")
        .select("level_key, remark, updated_at, updater:app_users!stock_closing_wip_remarks_updated_by_fkey(full_name)")
        .eq("report_date", dateStr);
      if (error) throw error;
      return data ?? [];
    },
  });

  const wipRemarkHistory = useQuery<WipRemarkHistory[]>({
    queryKey: [...KEY, "wip-remark-history", dateStr],
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_wip_remark_history")
        .select("id, level_key, remark, created_at, actor:app_users!stock_closing_wip_remark_history_actor_id_fkey(full_name)")
        .eq("report_date", dateStr)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const history = useQuery<ClosingHistory[]>({
    queryKey: [...KEY, "history", dateStr],
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_report_history")
        .select("id, action, status, note, created_at, actor:app_users!stock_closing_report_history_actor_id_fkey(full_name)")
        .eq("report_date", dateStr)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { settings, days } = useClosingReportOverview();

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await db.rpc(fn, args);
    if (error) throw error;
  };

  const save = useMutation({
    mutationFn: (v: { overall: string; lines: LineInput[]; confirmed: StageKey[]; submit: boolean }) =>
      call("scr_save", {
        p_date: dateStr, p_overall: v.overall, p_lines: v.lines, p_confirmed: v.confirmed, p_submit: v.submit,
      }),
    onSuccess: refresh,
  });
  const saveWipRemark = useMutation({
    mutationFn: (v: { level: WipLevelKey; remark: string }) =>
      call("scr_wip_remark_save", { p_date: dateStr, p_level: v.level, p_remark: v.remark }),
    onSuccess: refresh,
  });
  const review = useMutation({
    mutationFn: (v: { approve: boolean; note?: string }) =>
      call("scr_review", { p_date: dateStr, p_approve: v.approve, p_note: v.note ?? null }),
    onSuccess: refresh,
  });
  const reopen = useMutation({
    mutationFn: (note: string) => call("scr_reopen", { p_date: dateStr, p_note: note }),
    onSuccess: refresh,
  });
  const saveSettings = useMutation({
    mutationFn: (s: ClosingSettings) =>
      call("scr_settings_save", {
        p_enabled: s.enabled, p_start_date: s.start_date,
        p_coly_prefix: s.coly_prefix, p_jorr_prefix: s.jorr_prefix, p_final_prefix: s.final_prefix,
        p_reminder_time: s.reminder_time, p_submit_by_time: s.submit_by_time,
        p_approve_hours: s.approve_hours, p_resubmit_hours: s.resubmit_hours, p_alert_time: s.alert_time,
      }),
    onSuccess: refresh,
  });

  return {
    canWrite, canApprove, isSuperAdmin,
    report: report.data ?? null, reportLoading: report.isLoading,
    figures, figuresLoading: live.isLoading && !figures,
    values: isSuperAdmin ? values.data ?? null : null,
    wip, wipLoading: wipLive.isLoading && !wip, wipTrend: wipTrend.data ?? [], wipRemarks: wipRemarks.data ?? [], wipRemarkHistory: wipRemarkHistory.data ?? [],
    history: history.data ?? [],
    settings: settings.data ?? null,
    days: days.data ?? [],
    save, saveWipRemark, review, reopen, saveSettings,
  };
}
