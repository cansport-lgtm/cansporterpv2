import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { ClipboardCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { addDays, karachiDate, recentDates } from "@/lib/submissionStatus";
import { useAuditOverview, type AuditRow, type AuditStatus } from "@/hooks/useStockClosingAudit";

const STATUS: Record<AuditStatus, { label: string; cls: string }> = {
  draft: { label: "In progress", cls: "bg-amber-100 text-amber-800" },
  submitted: { label: "Waiting for approval", cls: "bg-blue-100 text-blue-800" },
  approved: { label: "Approved", cls: "bg-green-100 text-green-800" },
  rejected: { label: "Rejected", cls: "bg-red-100 text-red-800" },
};
const rs = (n: number) => `${n < 0 ? "-" : n > 0 ? "+" : ""}Rs. ${Math.abs(Math.round(n)).toLocaleString()}`;
const fmtDay = (d: string) => format(parseISO(d), "dd MMM");

/** Super admin dashboard: when were inventory audits done in the last 30 days, and what is waiting for approval. */
export function AuditTrackingCard() {
  const today = karachiDate(new Date());
  const { data, isLoading, error } = useAuditOverview();
  const rows = data?.rows ?? [];
  const byDate = new Map<string, AuditRow>(rows.map((r) => [r.report_date, r]));
  const waiting = rows.filter((r) => r.status === "submitted");
  const approved = rows.filter((r) => r.status === "approved");
  const rejected = rows.filter((r) => r.status === "rejected").length;
  const hasValues = rows.some((r) => r.net_value !== null);
  const netValue = rows.filter((r) => r.status !== "draft").reduce((t, r) => t + (r.net_value ?? 0), 0);

  const lastDay = data?.lastApprovedAt ? karachiDate(data.lastApprovedAt) : null;
  const daysSince = lastDay ? Math.round((Date.parse(today) - Date.parse(lastDay)) / 86_400_000) : null;
  const expected = data?.expectedEvery ?? 7;
  const health = daysSince === null ? "behind" : daysSince <= expected ? "on_track" : daysSince <= expected * 2 ? "watch" : "behind";
  const HEALTH = {
    on_track: { label: "On track", cls: "border-emerald-300 bg-emerald-50 text-emerald-700" },
    watch: { label: "Watch", cls: "border-amber-300 bg-amber-50 text-amber-700" },
    behind: { label: "Overdue", cls: "border-red-600 bg-red-600 text-white" },
  }[health];

  const dates = recentDates(today, 30);
  const cell = (d: string) => {
    const r = byDate.get(d);
    if (!r) return { cls: "bg-muted", text: "no audit" };
    if (r.status === "approved") return { cls: "bg-emerald-500", text: "audited, approved" };
    if (r.status === "rejected") return { cls: "bg-red-500", text: "audit rejected" };
    return { cls: "bg-amber-400", text: r.status === "submitted" ? "audit waiting for approval" : "audit in progress" };
  };

  return (
    <section className="space-y-3" aria-label="Inventory audits, last 30 days">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><ClipboardCheck className="h-4 w-4" /> Inventory audits · last 30 days</h2>
        {data && (
          <p className="text-sm text-muted-foreground">
            <b className="font-medium text-foreground">{approved.length}</b> approved {approved.length === 1 ? "audit" : "audits"} in the last 30 days.
            {daysSince === null ? " No audit has been approved yet." : <> The last approved audit was <b className="font-medium text-foreground">{daysSince === 0 ? "today" : `${daysSince} ${daysSince === 1 ? "day" : "days"} ago`}</b>.</>}
            {waiting.length > 0 && <> <b className="font-medium text-foreground">{waiting.length}</b> waiting for your approval.</>}
          </p>
        )}
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Loading audits…</p>}
      {error && <p className="text-sm text-red-600">Could not load audits.</p>}
      {data && (
        <Card>
          <CardContent className="space-y-3 p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="rounded-lg border p-2"><div className="text-xs text-muted-foreground">Audits (30 days)</div><b className="text-xl">{rows.length}</b></div>
              <div className="rounded-lg border p-2"><div className="text-xs text-muted-foreground">Days since last audit</div>
                <div className="flex items-center gap-2"><b className="text-xl">{daysSince ?? "-"}</b><span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", HEALTH.cls)}>{HEALTH.label}</span></div></div>
              <div className="rounded-lg border p-2"><div className="text-xs text-muted-foreground">Waiting for approval</div><b className="text-xl text-blue-700">{waiting.length}</b></div>
              <div className="rounded-lg border p-2"><div className="text-xs text-muted-foreground">Rejected</div><b className="text-xl">{rejected}</b></div>
              {hasValues && <div className="rounded-lg border p-2"><div className="text-xs text-muted-foreground">Net difference</div><b className={cn("text-xl", netValue < 0 && "text-red-700")}>{rs(netValue)}</b></div>}
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>{fmtDay(dates[0])}</span><span>{fmtDay(dates[dates.length - 1])}</span></div>
              <div className="grid grid-cols-[repeat(30,minmax(0,1fr))] gap-[3px]">
                {dates.map((d) => {
                  const c = cell(d); const r = byDate.get(d);
                  const box = <i className={cn("block h-5 rounded", c.cls)} title={`${fmtDay(d)}: ${c.text}`} />;
                  return r ? <Link key={d} to={`/planning/closing-report?date=${d}&tab=audit`} aria-label={`${fmtDay(d)}: ${c.text}`}>{box}</Link> : <span key={d}>{box}</span>;
                })}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {[["bg-emerald-500", "Audited and approved"], ["bg-amber-400", "In progress or waiting"], ["bg-red-500", "Rejected"], ["bg-muted", "No audit"]].map(([c, l]) => (
                  <span key={l} className="inline-flex items-center gap-1.5"><i className={cn("inline-block h-3.5 w-3.5 rounded", c)} /> {l}</span>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Each box is a closing report date. Audits are expected every {expected} days.</p>
            </div>

            {rows.length === 0 ? <p className="text-sm text-muted-foreground">No audits in the last 30 days.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-1 pr-2">Audit</th><th className="pr-2">Report date</th><th className="pr-2">Officer</th><th className="pr-2">Counted</th>
                    <th className="pr-2 text-right">Differences</th>{hasValues && <th className="pr-2 text-right">Net value</th>}<th>Status</th>
                  </tr></thead>
                  <tbody>
                    {rows.slice(0, 8).map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="py-1.5 pr-2"><Link className="text-blue-700 hover:underline" to={`/planning/closing-report?date=${r.report_date}&tab=audit`}>{r.audit_no}</Link></td>
                        <td className="pr-2">{fmtDay(r.report_date)}</td><td className="pr-2">{r.officer_name ?? "-"}</td>
                        <td className="pr-2">{r.submitted_at ? fmtDay(karachiDate(r.submitted_at)) : "-"}</td>
                        <td className="pr-2 text-right tabular-nums">{r.diff_items}</td>
                        {hasValues && <td className={cn("pr-2 text-right tabular-nums", (r.net_value ?? 0) < 0 && "text-red-700")}>{r.net_value === null ? "" : rs(r.net_value)}</td>}
                        <td><Badge variant="outline" className={cn("border-transparent", STATUS[r.status].cls)}>{STATUS[r.status].label}</Badge>
                          {r.status === "submitted" && <Link to={`/planning/closing-report?date=${r.report_date}&tab=audit`} className="ml-2 text-xs text-blue-700 hover:underline">Review</Link>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
