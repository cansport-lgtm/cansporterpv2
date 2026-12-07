import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, karachiDate } from "@/lib/submissionStatus";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { StageKey } from "@/hooks/useStockClosingReport";

// The audit tables/functions are not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type AuditStatus = "draft" | "submitted" | "approved" | "rejected";

export type Audit = {
  id: string;
  audit_no: string;
  report_date: string;
  status: AuditStatus;
  overall_remark: string;
  sheet_path: string | null;
  sheet_name: string | null;
  officer_id: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  officer: { full_name: string | null } | null;
  reviewer: { full_name: string | null } | null;
};

export type AuditLine = {
  planning_item_id: string;
  stage: StageKey;
  code: string;
  name: string;
  unit: string | null;
  system_qty: number;
  counted_qty: number | null;
  not_counted: boolean;
  remark: string;
};

export type AuditLineInput = { planning_item_id: string; counted_qty: number | null; not_counted: boolean; remark: string };

export type AuditHistory = { id: string; action: string; status: string; note: string | null; created_at: string; actor: { full_name: string | null } | null };

export type AuditRow = {
  id: string;
  audit_no: string;
  report_date: string;
  status: AuditStatus;
  officer_name: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  diff_items: number;
  net_qty: number;
  /** Difference at the cost frozen when the audit started; null unless super admin. */
  net_value: number | null;
};

const KEY = ["stock-closing-audit"];
export const AUDIT_BUCKET = "closing-audit-sheets";
export const auditSheetUrl = (path: string | null | undefined) =>
  path ? supabase.storage.from(AUDIT_BUCKET).getPublicUrl(path).data.publicUrl : null;

/** One report date's audit: header, counted lines, value of difference (super admin) and history. */
export function useClosingAudit(dateStr: string) {
  const qc = useQueryClient();
  const { roles } = useAuth();
  const isSuperAdmin = roles.some((r) => r.role === "super_admin");
  const isOfficer = isSuperAdmin || roles.some((r) => (r.role as string) === "inventory_audit_officer");

  const audit = useQuery<Audit | null>({
    queryKey: [...KEY, "one", dateStr],
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_audits")
        .select("id, audit_no, report_date, status, overall_remark, sheet_path, sheet_name, officer_id, submitted_at, reviewed_at, review_note, officer:app_users!stock_closing_audits_officer_id_fkey(full_name), reviewer:app_users!stock_closing_audits_reviewed_by_fkey(full_name)")
        .eq("report_date", dateStr)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });
  const id = audit.data?.id;

  const lines = useQuery<AuditLine[]>({
    queryKey: [...KEY, "lines", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_audit_lines")
        .select("planning_item_id, stage, code, name, unit, system_qty, counted_qty, not_counted, remark")
        .eq("audit_id", id)
        .order("code");
      if (error) throw error;
      return data ?? [];
    },
  });

  const values = useQuery<Record<string, { unit_cost: number; value: number }> | null>({
    queryKey: [...KEY, "values", id, audit.data?.status],
    enabled: !!id && isSuperAdmin,
    queryFn: async () => {
      const { data, error } = await db.rpc("sca_values", { p_id: id });
      if (error) throw error;
      return data ?? null;
    },
  });

  const history = useQuery<AuditHistory[]>({
    queryKey: [...KEY, "history", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await db
        .from("stock_closing_audit_history")
        .select("id, action, status, note, created_at, actor:app_users!stock_closing_audit_history_actor_id_fkey(full_name)")
        .eq("audit_id", id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw error;
    return data;
  };

  const start = useMutation({ mutationFn: () => rpc("sca_start", { p_date: dateStr }), onSuccess: refresh });
  const save = useMutation({
    mutationFn: (v: { overall: string; lines: AuditLineInput[]; sheetPath: string | null; sheetName: string | null; submit: boolean }) =>
      rpc("sca_save", { p_id: id, p_overall: v.overall, p_lines: v.lines, p_sheet_path: v.sheetPath, p_sheet_name: v.sheetName, p_submit: v.submit }),
    onSuccess: refresh,
  });
  const review = useMutation({
    mutationFn: (v: { approve: boolean; note?: string }) => rpc("sca_review", { p_id: id, p_approve: v.approve, p_note: v.note ?? null }),
    onSuccess: refresh,
  });

  return {
    isSuperAdmin, isOfficer,
    audit: audit.data ?? null, loading: audit.isLoading,
    lines: lines.data ?? [], linesLoading: lines.isLoading && !!id,
    values: isSuperAdmin ? values.data ?? null : null,
    history: history.data ?? [],
    start, save, review,
  };
}

/** Upload the signed audit sheet (photo or PDF); returns its storage path. */
export async function uploadAuditSheet(file: File, auditNo: string): Promise<string> {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${auditNo}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(AUDIT_BUCKET).upload(path, file, { contentType: file.type || undefined });
  if (error) throw error;
  return path;
}

/** Audits of the last 30 days for the dashboard, plus the last approved audit and the expected interval. */
export function useAuditOverview() {
  return useQuery({
    queryKey: [...KEY, "overview"],
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const today = karachiDate(new Date());
      const [rows, last, settings] = await Promise.all([
        db.rpc("sca_overview", { p_from: addDays(today, -29), p_to: today }),
        db.from("stock_closing_audits").select("report_date, reviewed_at").eq("status", "approved").order("reviewed_at", { ascending: false }).limit(1).maybeSingle(),
        db.from("stock_closing_report_settings").select("audit_expected_every_days").maybeSingle(),
      ]);
      if (rows.error) throw rows.error;
      return {
        rows: (rows.data ?? []) as AuditRow[],
        lastApprovedAt: (last.data?.reviewed_at ?? null) as string | null,
        expectedEvery: (settings.data?.audit_expected_every_days ?? 7) as number,
      };
    },
  });
}
