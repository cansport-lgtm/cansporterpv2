import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { Check, ClipboardCheck, Undo2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { FreightGapTag } from "@/components/expenses/FreightGapTag";
import { gapAmount, gapTotal, openGaps, useFreightGaps } from "@/lib/freightGaps";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ACTION_LABEL, REPORT_STATUS_UI, inr, type ReportLogRow, type ReportStatus } from "@/lib/pettyCashReport";

// New columns / tables / functions are not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type Fund = {
  id: string;
  fund_date: string;
  opening_balance: number | null;
  closing_balance: number | null;
  total_expenses: number | null;
  total_receipts: number | null;
  report_status: ReportStatus;
  submitted_by: string | null;
  submitted_at: string | null;
  verified_by: string | null;
  verified_at: string | null;
  verify_remarks: string | null;
  approved_at: string | null;
  return_remarks: string | null;
  submitted_by_user: { full_name: string | null } | null;
  verified_by_user: { full_name: string | null } | null;
};

type Tab = "submitted" | "verified" | "returned" | "approved";
const TABS: { key: Tab; label: string }[] = [
  { key: "submitted", label: "Awaiting verification" },
  { key: "verified", label: "Awaiting approval" },
  { key: "returned", label: "Returned" },
  { key: "approved", label: "Approved" },
];

const fmtDate = (d: string) => format(parseISO(d), "EEE, d MMM yyyy");
const fmtTime = (t: string | null) => (t ? format(new Date(t), "d MMM, h:mm a") : "—");

/** "2 days ago" style age for the oldest-first queue. */
function age(t: string | null) {
  if (!t) return "";
  const h = Math.floor((Date.now() - new Date(t).getTime()) / 3_600_000);
  return h < 1 ? "under 1 h" : h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

export default function PettyCashReviewPage() {
  const { user, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const isAdmin = hasRole("super_admin");
  const canVerify = hasRole("pettycash_verifier");

  const [tab, setTab] = useState<Tab>(isAdmin ? "verified" : "submitted");
  const [openId, setOpenId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState("");

  const { data: funds = [], isLoading } = useQuery({
    queryKey: ["pcr-funds"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("petty_cash_fund")
        .select(
          "id, fund_date, opening_balance, closing_balance, total_expenses, total_receipts, report_status, submitted_by, submitted_at, verified_by, verified_at, verify_remarks, approved_at, return_remarks, " +
            "submitted_by_user:app_users!petty_cash_fund_submitted_by_fkey(full_name), verified_by_user:app_users!petty_cash_fund_verified_by_fkey(full_name)",
        )
        .not("report_status", "in", "(draft,legacy)")
        .order("fund_date", { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data ?? []) as Fund[];
    },
  });

  // Open the day a dashboard link points at.
  const wanted = searchParams.get("date");
  useEffect(() => {
    const f = wanted ? funds.find((x) => x.fund_date === wanted) : undefined;
    if (f) {
      setTab(f.report_status as Tab);
      setOpenId(f.id);
    }
  }, [wanted, funds]);

  const counts = TABS.reduce((m, t) => ({ ...m, [t.key]: funds.filter((f) => f.report_status === t.key).length }), {} as Record<Tab, number>);
  // Oldest first for the queues, newest first for history.
  const rows = funds
    .filter((f) => f.report_status === tab)
    .sort((a, b) => (tab === "approved" ? b.fund_date.localeCompare(a.fund_date) : a.fund_date.localeCompare(b.fund_date)));

  const open = funds.find((f) => f.id === openId) ?? null;

  const { data: entries = [] } = useQuery({
    queryKey: ["pcr-entries", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await db
        .from("petty_cash_entries")
        .select("id, entry_number, entry_type, description, amount, paid_to, receipt_number, expense_categories(name)")
        .eq("fund_id", openId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: log = [] } = useQuery({
    queryKey: ["pcr-log", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await db
        .from("petty_cash_report_log")
        .select("id, action, from_status, to_status, actor_role, remarks, created_at, actor:app_users!petty_cash_report_log_actor_id_fkey(full_name)")
        .eq("fund_id", openId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ReportLogRow[];
    },
  });

  const act = useMutation({
    mutationFn: async (action: "verify" | "approve" | "return") => {
      const fn = { verify: "pcr_verify", approve: "pcr_approve", return: "pcr_return" }[action];
      const { error } = await db.rpc(fn, { p_fund_id: openId, p_remarks: remarks.trim() || null });
      if (error) throw error;
      return action;
    },
    onSuccess: (action) => {
      toast.success({ verify: "Report verified", approve: "Report approved", return: "Report returned to the handler" }[action]);
      setRemarks("");
      setOpenId(null);
      queryClient.invalidateQueries({ queryKey: ["pcr-funds"] });
      queryClient.invalidateQueries({ queryKey: ["ceo-submission-status"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Gate out / Bykea entries with no freight voucher.
  const { data: freightGaps = [], isSuccess: gapsKnown } = useFreightGaps();
  const gapById = new Map(freightGaps.map((g) => [g.entry_id, g]));
  const gapsOfDay = (fundId: string) => openGaps(freightGaps).filter((g) => g.fund_id === fundId);

  const me = user?.id;
  const tookPart = !!open && (open.submitted_by === me || open.verified_by === me);
  const showVerify = !!open && open.report_status === "submitted" && canVerify && open.submitted_by !== me;
  const showApprove = !!open && open.report_status === "verified" && isAdmin && !tookPart;
  const showReturn =
    !!open && ((open.report_status === "submitted" && (canVerify || isAdmin)) || (open.report_status === "verified" && isAdmin));
  const blockedNote =
    !open ? null
    : open.report_status === "submitted" && canVerify && open.submitted_by === me ? "You submitted this report, so someone else must verify it."
    : open.report_status === "verified" && isAdmin && tookPart ? "You took part in this report earlier, so someone else must approve it."
    : open.report_status === "submitted" && isAdmin && !canVerify ? "Waiting for a petty cash verifier."
    : open.report_status === "verified" && !isAdmin ? "Waiting for super admin approval."
    : null;

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader title="Petty Cash Review" description="Verify submitted petty cash days, then the super admin approves them" />

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList className="h-auto flex-wrap">
            {TABS.map((t) => (
              <TabsTrigger key={t.key} value={t.key}>
                {t.label}
                <span className="ml-2 rounded-full bg-muted px-1.5 text-xs tabular-nums">{counts[t.key] ?? 0}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Day</TableHead>
                    <TableHead>Submitted by</TableHead>
                    <TableHead>{tab === "approved" ? "Approved" : "Submitted"}</TableHead>
                    {tab !== "approved" && <TableHead>Waiting</TableHead>}
                    <TableHead className="text-right">Receipts</TableHead>
                    <TableHead className="text-right">Expenses</TableHead>
                    <TableHead className="text-right">Closing</TableHead>
                    <TableHead>Freight links</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((f) => (
                    <TableRow key={f.id} className="cursor-pointer" onClick={() => setOpenId(f.id)}>
                      <TableCell className="font-medium">{fmtDate(f.fund_date)}</TableCell>
                      <TableCell>{f.submitted_by_user?.full_name ?? "—"}</TableCell>
                      <TableCell>{fmtTime(tab === "approved" ? f.approved_at : f.submitted_at)}</TableCell>
                      {tab !== "approved" && (
                        <TableCell className={cn(tab !== "returned" && Date.now() - new Date(f.submitted_at ?? 0).getTime() > 86_400_000 && "font-medium text-red-600")}>
                          {tab === "returned" ? "With handler" : age(tab === "verified" ? f.verified_at : f.submitted_at)}
                        </TableCell>
                      )}
                      <TableCell className="text-right text-green-600">{inr(f.total_receipts)}</TableCell>
                      <TableCell className="text-right text-destructive">{inr(f.total_expenses)}</TableCell>
                      <TableCell className="text-right font-medium">{inr(f.closing_balance)}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {!gapsKnown || f.fund_date < "2026-12-01" ? "—" : gapsOfDay(f.id).length > 0 ? (
                          <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-700">
                            {gapsOfDay(f.id).length} not linked · {gapAmount(gapTotal(gapsOfDay(f.id)))}
                          </span>
                        ) : (
                          <span className="text-emerald-700">No gaps</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="outline">Open</Button></TableCell>
                    </TableRow>
                  ))}
                  {!isLoading && rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                        <ClipboardCheck className="mx-auto mb-2 h-6 w-6" /> Nothing here.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!open} onOpenChange={(o) => { if (!o) { setOpenId(null); setRemarks(""); } }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  Petty cash · {fmtDate(open.fund_date)}
                  <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", REPORT_STATUS_UI[open.report_status].cls)}>
                    {REPORT_STATUS_UI[open.report_status].label}
                  </span>
                </DialogTitle>
                <DialogDescription>Submitted by {open.submitted_by_user?.full_name ?? "—"} on {fmtTime(open.submitted_at)}</DialogDescription>
              </DialogHeader>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Opening", inr(open.opening_balance), ""],
                  ["Receipts", inr(open.total_receipts), "text-green-600"],
                  ["Expenses", inr(open.total_expenses), "text-destructive"],
                  ["Closing", inr(open.closing_balance), "font-semibold"],
                ].map(([l, v, c]) => (
                  <div key={l} className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">{l}</p>
                    <p className={cn("text-lg tabular-nums", c)}>{v}</p>
                  </div>
                ))}
              </div>

              {gapsOfDay(open.id).length > 0 && (
                <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-800">
                  {gapsOfDay(open.id).length} Gate out / Bykea entr{gapsOfDay(open.id).length === 1 ? "y is" : "ies are"} not linked
                  to a freight voucher ({gapAmount(gapTotal(gapsOfDay(open.id)))})
                </p>
              )}

              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Entry #</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Paid to</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((e: any) => (
                      <TableRow key={e.id}>
                        <TableCell className="font-mono text-xs">{e.entry_number}</TableCell>
                        <TableCell>{e.expense_categories?.name ?? (e.entry_type === "expense" ? "—" : <span className="capitalize">{e.entry_type}</span>)}</TableCell>
                        <TableCell>
                          {e.description}
                          {gapById.has(e.id) && <FreightGapTag gap={gapById.get(e.id)!} readOnly />}
                        </TableCell>
                        <TableCell>{e.paid_to ?? "—"}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", e.entry_type === "expense" ? "text-destructive" : "text-green-600")}>
                          {e.entry_type === "expense" ? "-" : "+"}{inr(e.amount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {log.length > 0 && (
                <ol className="space-y-2 text-sm">
                  {log.map((l) => (
                    <li key={l.id}>
                      <b className="font-medium">{ACTION_LABEL[l.action]}</b> by {l.actor?.full_name ?? "—"}
                      <span className="text-xs text-muted-foreground"> · {fmtTime(l.created_at)}</span>
                      {l.remarks && <p className="text-muted-foreground">{l.remarks}</p>}
                    </li>
                  ))}
                </ol>
              )}

              {(showVerify || showApprove || showReturn) && (
                <div className="space-y-1.5">
                  <Label htmlFor="pcr-remarks">Remarks {showReturn && <span className="text-xs text-muted-foreground">(required to return)</span>}</Label>
                  <Textarea id="pcr-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={2} />
                </div>
              )}
              {blockedNote && <p className="text-sm text-muted-foreground">{blockedNote}</p>}

              <DialogFooter className="gap-2 sm:gap-2">
                {showReturn && (
                  <Button variant="outline" disabled={act.isPending || !remarks.trim()} onClick={() => act.mutate("return")}>
                    <Undo2 className="mr-2 h-4 w-4" /> Return to handler
                  </Button>
                )}
                {showVerify && (
                  <Button disabled={act.isPending} onClick={() => act.mutate("verify")}>
                    <Check className="mr-2 h-4 w-4" /> Verify
                  </Button>
                )}
                {showApprove && (
                  <Button disabled={act.isPending} onClick={() => act.mutate("approve")}>
                    <Check className="mr-2 h-4 w-4" /> Approve
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ERPLayout>
  );
}
