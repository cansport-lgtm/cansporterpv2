import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Loader2, LogOut } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { acknowledgeScores, fetchPendingScores, scoreOfLines, type PendingDay, type ScoreLine } from "@/lib/performanceScoreAck";

const dayLabel = (d: string) => format(parseISO(d), "EEEE, d MMM yyyy");

function lineDetail(l: ScoreLine) {
  if (l.source === "attendance") {
    return `${l.reason} · in ${l.check_in?.slice(0, 5) ?? "—"}, out ${l.check_out?.slice(0, 5) ?? "—"}`;
  }
  return l.actual === null ? l.reason : `Actual ${l.actual}, target ${l.target}`;
}

function DayCard({ day }: { day: PendingDay }) {
  const { score } = scoreOfLines(day.lines, day.attendance_weight);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{dayLabel(day.score_date)}</CardTitle>
        <span className="text-2xl font-bold">{score === null ? "—" : `${score} / 100`}</span>
      </CardHeader>
      <CardContent className="divide-y text-sm">
        {day.lines.map((l) => (
          <div key={l.source} className="flex items-start justify-between gap-3 py-2">
            <div>
              <div className="font-medium">{l.name}</div>
              <div className="text-muted-foreground">{lineDetail(l)}</div>
            </div>
            <Badge variant="outline">{l.state === "scored" ? `${Number(l.achievement)}%` : "Not scored"}</Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Holds back every signed-in page until the person has acknowledged their
 * finished days. If the check itself fails, the app opens as usual.
 */
export function ScoreAcknowledgementGate({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const [remark, setRemark] = useState("");
  const queryKey = ["performance-pending-scores", user?.id];

  const { data: days = [], isLoading } = useQuery({
    queryKey,
    enabled: !!user,
    queryFn: fetchPendingScores,
    retry: false,
    // Re-checked when a page is opened, never under someone who is typing.
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const ready = days.filter((d) => d.ready);

  const acknowledge = useMutation({
    mutationFn: () => acknowledgeScores(ready.map((d) => d.score_date), remark),
    onSuccess: async () => {
      setRemark("");
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (ready.length === 0) return <>{children}</>;

  const underReview = days.filter((d) => !d.ready);

  return (
    <div className="min-h-screen bg-background p-4">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Your performance score</h1>
            <p className="text-sm text-muted-foreground">Please acknowledge to continue.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => logout()}>
            <LogOut className="h-4 w-4 mr-1" /> Logout
          </Button>
        </div>

        {ready.map((d) => <DayCard key={d.score_date} day={d} />)}

        {underReview.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Under review, to be acknowledged later: {underReview.map((d) => dayLabel(d.score_date)).join("; ")}
          </p>
        )}

        <div className="space-y-1">
          <Label htmlFor="score-remark">Remark (optional, if you do not agree)</Label>
          <Textarea id="score-remark" maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
        </div>
        <Button className="w-full" size="lg" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate()}>
          {acknowledge.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          I acknowledge
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Acknowledging means you have seen the score, not that you agree with it.
        </p>
      </div>
    </div>
  );
}
