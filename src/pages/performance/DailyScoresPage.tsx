import { Fragment, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endOfMonth, format, parseISO, subDays } from "date-fns";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { todayKarachi } from "@/lib/biometricAttendance";
import { fetchAll } from "@/lib/fetchAll";
import { dayScore, type DayScore } from "@/lib/performanceDayScore";
import { ScoreAckSwitches } from "@/components/performance/ScoreAckSwitches";
import { ScoreAcknowledgementsTab } from "@/components/performance/ScoreAcknowledgementsTab";

// The daily score table and function are not in the generated types yet.
const db = supabase as any;

interface ScoreRow {
  id: string;
  employee_id: string;
  score_date: string;
  state: "scored" | "excluded" | "needs_review";
  achievement: number | null;
  reason: string;
  check_in: string | null;
  check_out: string | null;
  source: string;
  kpi_id: string | null;
  auto_kpi_id: string | null;
  target: number | null;
  actual: number | null;
  weight: number | null;
  employees: { employee_code: string; full_name: string } | null;
  performance_monthly_kpis: { name: string } | null;
  performance_auto_kpis: { name: string } | null;
}

interface PersonDay {
  employeeId: string;
  date: string;
  name: string;
  attendance?: ScoreRow;
  kpis: ScoreRow[];
  result: DayScore;
}

const time = (t: string | null) => (t ? t.slice(0, 5) : "—");

function ScoreBadge({ day }: { day: PersonDay }) {
  const { score } = day.result;
  if (day.attendance?.state === "excluded") return <span className="text-muted-foreground">Not scored</span>;
  if (score === null) return <Badge variant="outline">Needs review</Badge>;
  return <Badge variant={score >= 90 ? "default" : score >= 75 ? "secondary" : "destructive"}>{score}%</Badge>;
}

export default function DailyScoresPage() {
  const queryClient = useQueryClient();
  const yesterday = format(subDays(parseISO(todayKarachi()), 1), "yyyy-MM-dd");
  const [date, setDate] = useState(yesterday);
  const month = date.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = format(endOfMonth(parseISO(monthStart)), "yyyy-MM-dd");

  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: ["performance-daily-scores", month],
    enabled: !!date,
    queryFn: () =>
      fetchAll<ScoreRow>((from, to) =>
        db
          .from("performance_daily_scores")
          .select("*, employees(employee_code, full_name), performance_monthly_kpis(name), performance_auto_kpis(name)")
          .gte("score_date", monthStart)
          .lte("score_date", monthEnd)
          .order("score_date")
          .order("id")
          .range(from, to),
      ),
  });

  const { data: pilot = [] } = useQuery({
    queryKey: ["performance-daily-kpi-pilot"],
    queryFn: async (): Promise<{ employee_id: string; start_date: string; attendance_weight: number }[]> => {
      const { data, error } = await db.from("performance_daily_kpi_pilot").select("*");
      if (error) throw error;
      return data ?? [];
    },
  });

  const personDays = useMemo(() => {
    const days = new Map<string, Omit<PersonDay, "result">>();
    rows.forEach((r) => {
      const key = `${r.employee_id}|${r.score_date}`;
      const day = days.get(key) ?? {
        employeeId: r.employee_id, date: r.score_date, name: r.employees?.full_name ?? "Unknown", kpis: [] as ScoreRow[],
      };
      if (r.source === "attendance") day.attendance = r;
      else day.kpis.push(r);
      days.set(key, day);
    });
    return Array.from(days.values()).map((d): PersonDay => ({
      ...d,
      result: dayScore(d.attendance, d.kpis, Number(pilot.find((p) => p.employee_id === d.employeeId)?.attendance_weight ?? 20)),
    }));
  }, [rows, pilot]);

  const dayRows = useMemo(
    () => personDays.filter((d) => d.date === date).sort((a, b) => a.name.localeCompare(b.name)),
    [personDays, date],
  );

  const monthRows = useMemo(() => {
    const byEmployee = new Map<string, { name: string; days: number; total: number; late: number; half: number; absent: number; incomplete: number }>();
    personDays.forEach((d) => {
      const e = byEmployee.get(d.employeeId) ?? {
        name: d.name, days: 0, total: 0, late: 0, half: 0, absent: 0, incomplete: 0,
      };
      if (d.result.incomplete) e.incomplete++;
      if (d.result.score !== null) {
        e.days++;
        e.total += d.result.score;
      }
      if (d.attendance?.state === "scored") {
        const pct = Number(d.attendance.achievement);
        if (pct === 75) e.late++;
        if (pct === 50) e.half++;
        if (pct === 0) e.absent++;
      }
      byEmployee.set(d.employeeId, e);
    });
    return Array.from(byEmployee.entries())
      .map(([id, e]) => ({ id, ...e, average: e.days ? Math.round((e.total / e.days) * 10) / 10 : null }))
      .sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
  }, [personDays]);

  // Pilot members who worked that day but have no goals for the month.
  const missingGoals = (d: PersonDay) =>
    d.kpis.length === 0 &&
    d.attendance?.state !== "excluded" &&
    pilot.some((p) => p.employee_id === d.employeeId && p.start_date <= d.date);

  const recalculate = useMutation({
    mutationFn: async () => {
      const { error } = await db.rpc("performance_compute_daily_scores", { p_from: monthStart, p_to: monthEnd });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["performance-daily-scores"] });
      toast.success("Scores recalculated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const empty = (cols: number) => (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-muted-foreground py-8">
        {isLoading ? "Loading…" : error ? `Could not load scores: ${(error as Error).message}` : "No scores for this period."}
      </TableCell>
    </TableRow>
  );

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader
          title="Daily Scores"
          description="Calculated automatically for office staff. KPI scoring is on trial for selected people."
          action={{ label: recalculate.isPending ? "Recalculating…" : "Recalculate month", onClick: () => { if (!recalculate.isPending) recalculate.mutate(); }, icon: RefreshCw }}
        />
        <div>
          <Label className="text-xs">Date</Label>
          <Input type="date" className="w-[180px]" value={date} max={yesterday} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <Tabs defaultValue="day">
          <TabsList>
            <TabsTrigger value="day">{format(parseISO(date), "d MMM yyyy")}</TabsTrigger>
            <TabsTrigger value="month">{format(parseISO(monthStart), "MMMM yyyy")}</TabsTrigger>
              <TabsTrigger value="ack">Acknowledgements</TabsTrigger>
          </TabsList>

          <TabsContent value="day">
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>In</TableHead>
                      <TableHead>Out</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead className="text-right">Score</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dayRows.length === 0 && empty(5)}
                    {dayRows.map((d) => (
                      <Fragment key={d.employeeId}>
                        <TableRow>
                          <TableCell className="font-medium">{d.name}</TableCell>
                          <TableCell>{time(d.attendance?.check_in ?? null)}</TableCell>
                          <TableCell>{time(d.attendance?.check_out ?? null)}</TableCell>
                          <TableCell>
                            {d.attendance?.reason}
                            {d.result.kpiTotal > 0 && ` · ${d.result.kpiEntered} of ${d.result.kpiTotal} KPIs scored`}
                            {d.result.kpiTotal > 0 && d.result.weightTotal !== 100 && ` · weights total ${d.result.weightTotal}, not 100`}
                            {missingGoals(d) && " · No KPI goals assigned this month"}
                          </TableCell>
                          <TableCell className="text-right"><ScoreBadge day={d} /></TableCell>
                        </TableRow>
                        {d.kpis.map((k) => (
                          <TableRow key={k.id} className="bg-muted/30 text-sm">
                            <TableCell className="pl-8" colSpan={3}>
                              <Badge variant="outline" className="mr-2">{k.auto_kpi_id ? "Auto" : "Manual"}</Badge>
                              {k.performance_auto_kpis?.name ?? k.performance_monthly_kpis?.name}
                            </TableCell>
                            <TableCell>
                              {k.actual === null ? (k.auto_kpi_id ? k.reason : "Not entered") : `Actual ${k.actual}, target ${k.target}`} · weight {k.weight}
                            </TableCell>
                            <TableCell className="text-right">{k.state === "scored" ? `${Number(k.achievement)}%` : "—"}</TableCell>
                          </TableRow>
                        ))}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="month">
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="text-right">Days scored</TableHead>
                      <TableHead className="text-right">Late</TableHead>
                      <TableHead className="text-right">Half day</TableHead>
                      <TableHead className="text-right">Absent</TableHead>
                      <TableHead className="text-right">Incomplete days</TableHead>
                      <TableHead className="text-right">Average</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {monthRows.length === 0 && empty(7)}
                    {monthRows.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="font-medium">{e.name}</TableCell>
                        <TableCell className="text-right">{e.days}</TableCell>
                        <TableCell className="text-right">{e.late}</TableCell>
                        <TableCell className="text-right">{e.half}</TableCell>
                        <TableCell className="text-right">{e.absent}</TableCell>
                        <TableCell className="text-right">{e.incomplete}</TableCell>
                        <TableCell className="text-right font-semibold">{e.average === null ? "—" : `${e.average}%`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="ack" className="space-y-4">
            <ScoreAckSwitches />
            <ScoreAcknowledgementsTab
              monthStart={monthStart}
              monthEnd={monthEnd}
              days={personDays.map((d) => ({
                employeeId: d.employeeId,
                date: d.date,
                name: d.name,
                score: d.result.score,
                excluded: !d.attendance || d.attendance.state === "excluded",
                ready: d.attendance?.state === "scored",
              }))}
            />
          </TabsContent>
        </Tabs>
      </div>
    </ERPLayout>
  );
}
