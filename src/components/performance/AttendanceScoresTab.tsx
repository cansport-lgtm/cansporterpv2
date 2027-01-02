import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchAll } from "@/lib/fetchAll";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface AttendanceDay {
  employee_id: string;
  score_date: string;
  achievement: number;
}

const mean = (values: number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);

const colour = (score: number) =>
  score >= 90 ? "text-green-600" : score >= 70 ? "text-blue-600" : score >= 50 ? "text-amber-600" : "text-red-600";

function Score({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  const rounded = Math.round(value);
  return <span className={`font-medium ${colour(rounded)}`}>{rounded}%</span>;
}

/** Monthly average of the daily attendance scores, kept apart from the KPI scores. */
export function AttendanceScoresTab({ year, employees }: { year: string; employees: { id: string; full_name: string }[] }) {
  const { data: days = [], isLoading, error } = useQuery({
    queryKey: ["attendance-scores-report", year],
    queryFn: () =>
      fetchAll<AttendanceDay>((from, to) =>
        // The daily score table is not in the generated types yet.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from("performance_daily_scores")
          .select("employee_id, score_date, achievement")
          .eq("source", "attendance")
          .eq("state", "scored")
          .gte("score_date", `${year}-01-01`)
          .lte("score_date", `${year}-12-31`)
          .order("score_date")
          .order("id")
          .range(from, to),
      ),
  });

  const rows = useMemo(
    () =>
      employees
        .map((emp) => {
          const own = days.filter((d) => d.employee_id === emp.id);
          const months = MONTHS.map((_, i) =>
            mean(own.filter((d) => Number(d.score_date.slice(5, 7)) === i + 1).map((d) => Number(d.achievement))),
          );
          return { ...emp, months, average: mean(months.filter((m): m is number => m !== null)) };
        })
        .sort((a, b) => (b.average ?? -1) - (a.average ?? -1)),
    [days, employees],
  );

  if (isLoading || error) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          {error ? `Could not load attendance scores: ${(error as Error).message}` : "Loading…"}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="p-0">
        <p className="px-4 py-3 text-sm text-muted-foreground">
          Average of the daily attendance scores. Not included in the KPI scores or the totals above.
        </p>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 bg-background z-10">Employee</TableHead>
                {MONTHS.map((m) => <TableHead key={m} className="text-center min-w-[60px]">{m}</TableHead>)}
                <TableHead className="text-center">Avg</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="sticky left-0 bg-background z-10 font-medium">{row.full_name}</TableCell>
                  {row.months.map((value, i) => (
                    <TableCell key={MONTHS[i]} className="text-center"><Score value={value} /></TableCell>
                  ))}
                  <TableCell className="text-center"><Score value={row.average} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
