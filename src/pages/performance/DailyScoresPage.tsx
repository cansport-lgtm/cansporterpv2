import { useMemo, useState } from "react";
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
  employees: { employee_code: string; full_name: string } | null;
}

const time = (t: string | null) => (t ? t.slice(0, 5) : "—");

function ScoreBadge({ row }: { row: ScoreRow }) {
  if (row.state === "needs_review") return <Badge variant="outline">Needs review</Badge>;
  if (row.state === "excluded") return <span className="text-muted-foreground">Not scored</span>;
  const pct = Number(row.achievement);
  return <Badge variant={pct >= 100 ? "default" : pct >= 75 ? "secondary" : "destructive"}>{pct}%</Badge>;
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
          .select("*, employees(employee_code, full_name)")
          .gte("score_date", monthStart)
          .lte("score_date", monthEnd)
          .order("score_date")
          .order("id")
          .range(from, to),
      ),
  });

  const dayRows = useMemo(
    () =>
      rows
        .filter((r) => r.score_date === date)
        .sort((a, b) => (a.employees?.full_name ?? "").localeCompare(b.employees?.full_name ?? "")),
    [rows, date],
  );

  const monthRows = useMemo(() => {
    const byEmployee = new Map<string, { name: string; days: number; total: number; late: number; half: number; absent: number; review: number }>();
    rows.forEach((r) => {
      const e = byEmployee.get(r.employee_id) ?? {
        name: r.employees?.full_name ?? "Unknown", days: 0, total: 0, late: 0, half: 0, absent: 0, review: 0,
      };
      if (r.state === "needs_review") e.review++;
      if (r.state === "scored") {
        const pct = Number(r.achievement);
        e.days++;
        e.total += pct;
        if (pct === 75) e.late++;
        if (pct === 50) e.half++;
        if (pct === 0) e.absent++;
      }
      byEmployee.set(r.employee_id, e);
    });
    return Array.from(byEmployee.entries())
      .map(([id, e]) => ({ id, ...e, average: e.days ? Math.round((e.total / e.days) * 10) / 10 : null }))
      .sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
  }, [rows]);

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
          description="Calculated automatically for office staff. Attendance only for now."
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
                    {dayRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{r.employees?.full_name}</TableCell>
                        <TableCell>{time(r.check_in)}</TableCell>
                        <TableCell>{time(r.check_out)}</TableCell>
                        <TableCell>{r.reason}</TableCell>
                        <TableCell className="text-right"><ScoreBadge row={r} /></TableCell>
                      </TableRow>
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
                      <TableHead className="text-right">Needs review</TableHead>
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
                        <TableCell className="text-right">{e.review}</TableCell>
                        <TableCell className="text-right font-semibold">{e.average === null ? "—" : `${e.average}%`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ERPLayout>
  );
}
