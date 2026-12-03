import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { ClipboardCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  STAGES,
  useClosingReportOverview,
  useRecentClosingReports,
  useRecentClosingValues,
  type ClosingRecent,
  type StageKey,
} from "@/hooks/useStockClosingReport";

const STAGE_HEX: Record<StageKey, string> = { coly: "#6366f1", jorr: "#d97706", final: "#0d9488", packed: "#16a34a" };
const rs = (n: number | null | undefined) => `Rs. ${Math.round(Number(n || 0)).toLocaleString()}`;
const num = (n: number) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return <div className="h-10" />;
  const w = 200, h = 40, p = 4;
  const mn = Math.min(...values), mx = Math.max(...values), range = mx - mn || 1;
  const pts = values.map((v, i) => [p + (i * (w - 2 * p)) / (values.length - 1), h - p - ((v - mn) / range) * (h - 2 * p)]);
  const d = pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-10 w-full" aria-hidden="true">
      <path d={`${d} L${last[0]} ${h} L${pts[0][0]} ${h}Z`} fill={color} opacity={0.12} />
      <path d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r={3.5} fill={color} />
    </svg>
  );
}

// Dashboard block: the latest submitted closing for each stage with the last three days beside it,
// and whether today's (yesterday's, once the day has closed) report is in.
export function ClosingReportCard() {
  const { settings, days } = useClosingReportOverview();
  const recent = useRecentClosingReports(4);
  const recentValues = useRecentClosingValues(4).data; // super admin only; undefined for everyone else
  if (!settings.data?.enabled) return null;

  const rows: ClosingRecent[] = recent.data ?? [];
  const oldestFirst = [...rows].reverse();
  const pending = (days.data ?? []).find((d) => d.due_kind === "reminder" || d.due_kind === "overdue");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <ClipboardCheck className="h-5 w-5 text-primary" /> Daily Closing Report
        </h2>
        <div className="flex items-center gap-2 text-sm">
          {pending ? (
            <Badge variant="outline" className="border-transparent bg-amber-100 text-amber-800">
              {format(parseISO(pending.report_date), "dd MMM")} not submitted{pending.due_kind === "overdue" ? " · overdue" : ""}
            </Badge>
          ) : (
            <Badge variant="outline" className="border-transparent bg-green-100 text-green-800">Up to date</Badge>
          )}
          <Button asChild variant="outline" size="sm">
            <Link to={`/planning/closing-report${pending ? `?date=${pending.report_date}` : ""}`}>Open report</Link>
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No closing report has been submitted yet.</CardContent></Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STAGES.map((s) => {
              const series = oldestFirst.map((r) => Number(r.totals?.[s.key] ?? 0));
              const today = series[series.length - 1] ?? 0;
              const prev = series.length > 1 ? series[series.length - 2] : null;
              const delta = prev === null ? null : today - prev;
              return (
                <Card key={s.key}>
                  <CardHeader className="pb-1">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: STAGE_HEX[s.key] }} />
                      {s.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="text-2xl font-bold tabular-nums">{num(today)}</div>
                    {recentValues && rows[0] && <div className="text-xs tabular-nums text-muted-foreground">{rs(recentValues[rows[0].report_date]?.[s.key])}</div>}
                    {delta !== null && prev !== null && (
                      <div className={cn("text-xs font-semibold", delta >= 0 ? "text-green-700" : "text-red-600")}>
                        {delta >= 0 ? "▲ +" : "▼ "}{num(delta)}{prev ? ` (${((delta / prev) * 100).toFixed(1)}%)` : ""} vs previous day
                      </div>
                    )}
                    <Spark values={series} color={STAGE_HEX[s.key]} />
                    <div className="grid grid-cols-4 gap-1 text-[11px] tabular-nums text-muted-foreground">
                      {oldestFirst.map((r, i) => (
                        <div key={r.report_date} className="flex flex-col">
                          <span>{format(parseISO(r.report_date), "dd MMM")}</span>
                          <b className={cn("text-xs", i === oldestFirst.length - 1 ? "text-foreground" : "font-semibold text-foreground/80")}>
                            {num(Number(r.totals?.[s.key] ?? 0))}
                          </b>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardHeader className="pb-1"><CardTitle className="text-sm">Latest submitted days</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Submitted by</TableHead>
                    <TableHead>Status</TableHead>
                    {STAGES.map((s) => <TableHead key={s.key} className="text-right">{s.name}</TableHead>)}
                    {recentValues && <TableHead className="text-right">Value</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.slice(0, 4).map((r) => (
                    <TableRow key={r.report_date}>
                      <TableCell className="font-medium">
                        <Link to={`/planning/closing-report?date=${r.report_date}`} className="hover:underline">
                          {format(parseISO(r.report_date), "dd MMM yyyy")}
                        </Link>
                      </TableCell>
                      <TableCell>{r.submitter?.full_name ?? "—"}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("border-transparent", r.status === "approved" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800")}>
                          {r.status === "approved" ? "Approved" : "Awaiting approval"}
                        </Badge>
                      </TableCell>
                      {STAGES.map((s) => <TableCell key={s.key} className="text-right tabular-nums">{num(Number(r.totals?.[s.key] ?? 0))}</TableCell>)}
                      {recentValues && (
                        <TableCell className="text-right font-medium tabular-nums">
                          {rs(Object.values(recentValues[r.report_date] ?? {}).reduce((a, v) => a + Number(v || 0), 0))}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
