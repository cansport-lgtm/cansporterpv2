import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { scoreOfLines, type Acknowledgement } from "@/lib/performanceScoreAck";

// The acknowledgement tables are not in the generated types yet.
const db = supabase as any;

interface DayRow {
  employeeId: string;
  date: string;
  name: string;
  /** Current figure, and whether attendance is still under review. */
  score: number | null;
  excluded: boolean;
  ready: boolean;
}

export function ScoreAcknowledgementsTab({ days, monthStart, monthEnd }: { days: DayRow[]; monthStart: string; monthEnd: string }) {
  const { data, error } = useQuery({
    queryKey: ["performance-score-acknowledgements", monthStart],
    queryFn: async () => {
      const [settings, acks] = await Promise.all([
        db.from("performance_score_ack_settings").select("employee_id, start_date").eq("is_active", true),
        db.from("performance_score_acknowledgements").select("*").gte("score_date", monthStart).lte("score_date", monthEnd),
      ]);
      if (settings.error) throw settings.error;
      if (acks.error) throw acks.error;
      return {
        settings: settings.data as { employee_id: string; start_date: string }[],
        acks: acks.data as Acknowledgement[],
      };
    },
  });

  const rows = days
    .map((d) => {
      const ack = data?.acks.find((a) => a.employee_id === d.employeeId && a.score_date === d.date);
      const asked = data?.settings.some((s) => s.employee_id === d.employeeId && s.start_date <= d.date);
      return { ...d, ack, show: !!ack || (!!asked && !d.excluded) };
    })
    .filter((d) => d.show)
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));

  return (
    <Card>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Employee</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Remark</TableHead>
              <TableHead className="text-right">Score seen</TableHead>
              <TableHead className="text-right">Score now</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                  {error ? `Could not load acknowledgements: ${(error as Error).message}` : "Nothing to acknowledge for this month."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((d) => {
              const seen = d.ack ? scoreOfLines(d.ack.lines, d.ack.attendance_weight).score : null;
              return (
                <TableRow key={`${d.employeeId}|${d.date}`}>
                  <TableCell>{format(parseISO(d.date), "d MMM")}</TableCell>
                  <TableCell className="font-medium">{d.name}</TableCell>
                  <TableCell>
                    {d.ack ? (
                      <>Acknowledged {format(parseISO(d.ack.acknowledged_at), "d MMM, HH:mm")}</>
                    ) : (
                      <Badge variant="outline">{d.ready ? "Pending" : "Under review"}</Badge>
                    )}
                  </TableCell>
                  <TableCell>{d.ack?.remark}</TableCell>
                  <TableCell className="text-right">{seen === null ? "—" : `${seen}%`}</TableCell>
                  <TableCell className="text-right">
                    {d.score === null ? "—" : `${d.score}%`}
                    {d.ack && seen !== d.score && <Badge variant="destructive" className="ml-2">Changed</Badge>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
