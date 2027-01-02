import { Fragment, useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { achievement, averageAchievement, goalWeight } from "@/lib/performanceScoring";
import { dayScore as overallDayScore } from "@/lib/performanceDayScore";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { ClipboardList, Printer, Upload } from "lucide-react";

const CELL_KEY_SEPARATOR = "::";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function getDaysInMonth(month: number, year: number) {
  return new Date(year, month, 0).getDate();
}

function buildCellKey(kpiId: string, day: number) {
  return `${kpiId}${CELL_KEY_SEPARATOR}${day}`;
}

function parseCellKey(key: string) {
  const separatorIndex = key.lastIndexOf(CELL_KEY_SEPARATOR);
  if (separatorIndex === -1) {
    return null;
  }

  const kpiId = key.slice(0, separatorIndex);
  const day = Number.parseInt(key.slice(separatorIndex + CELL_KEY_SEPARATOR.length), 10);

  if (!kpiId || Number.isNaN(day)) {
    return null;
  }

  return { kpiId, day };
}

export default function DailyKPITrackingPage() {
  const queryClient = useQueryClient();
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(String(now.getMonth() + 1));
  const [selectedYear, setSelectedYear] = useState(String(now.getFullYear()));
  const [selectedEmployee, setSelectedEmployee] = useState<string>("");
  const [editedCells, setEditedCells] = useState<Record<string, string>>({});

  const month = parseInt(selectedMonth);
  const year = parseInt(selectedYear);
  const daysInMonth = getDaysInMonth(month, year);

  const { data: employees = [] } = useQuery({
    queryKey: ["employees-active"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("employees")
        .select("id, employee_code, full_name")
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return data;
    },
  });

  // Get KPIs assigned to this employee for this month
  const { data: goals = [] } = useQuery({
    queryKey: ["daily-tracking-goals", selectedEmployee, selectedMonth, selectedYear],
    queryFn: async () => {
      if (!selectedEmployee) return [];
      const { data, error } = await supabase
        .from("performance_monthly_goals")
        .select("id, kpi_id, target_value, weight, actual_value, status, performance_monthly_kpis(*)")
        .eq("employee_id", selectedEmployee)
        .eq("goal_month", month)
        .eq("goal_year", year);
      if (error) throw error;
      return data;
    },
    enabled: !!selectedEmployee,
  });

  // Get existing daily tracking entries
  const { data: dailyEntries = [] } = useQuery({
    queryKey: ["daily-tracking-entries", selectedEmployee, selectedMonth, selectedYear],
    queryFn: async () => {
      if (!selectedEmployee) return [];
      const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
      const endDate = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
      const { data, error } = await supabase
        .from("performance_daily_tracking")
        .select("*")
        .eq("employee_id", selectedEmployee)
        .gte("tracking_date", startDate)
        .lte("tracking_date", endDate);
      if (error) throw error;
      return data;
    },
    enabled: !!selectedEmployee,
  });

  // Attendance and auto KPIs are calculated nightly and only shown here.
  const { data: calculated = [] } = useQuery({
    queryKey: ["daily-tracking-auto", selectedEmployee, selectedMonth, selectedYear],
    queryFn: async () => {
      const prefix = `${year}-${String(month).padStart(2, "0")}`;
      const { data, error } = await (supabase as any)
        .from("performance_daily_scores")
        .select("score_date, source, state, reason, auto_kpi_id, target, actual, achievement, weight, performance_auto_kpis(code, name)")
        .eq("employee_id", selectedEmployee)
        .gte("score_date", `${prefix}-01`)
        .lte("score_date", `${prefix}-${String(daysInMonth).padStart(2, "0")}`)
        .order("score_date");
      if (error) throw error;
      return data as any[];
    },
    enabled: !!selectedEmployee,
  });

  const autoRows = calculated.filter((r) => r.auto_kpi_id);
  const attendance: Record<number, any> = {};
  calculated.filter((r) => r.source === "attendance").forEach((r) => { attendance[Number(r.score_date.slice(8, 10))] = r; });
  const hasAttendance = Object.keys(attendance).length > 0;

  const { data: attendanceWeight = 20 } = useQuery({
    queryKey: ["daily-tracking-attendance-weight", selectedEmployee],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("performance_daily_kpi_pilot")
        .select("attendance_weight")
        .eq("employee_id", selectedEmployee)
        .maybeSingle();
      if (error) throw error;
      return Number(data?.attendance_weight ?? 20);
    },
    enabled: !!selectedEmployee,
  });

  // Assigned auto KPIs are listed even before their first score.
  const { data: assignedAuto = [] } = useQuery<any[]>({
    queryKey: ["daily-tracking-auto-assigned", selectedEmployee, selectedMonth, selectedYear],
    queryFn: async () => {
      const prefix = `${year}-${String(month).padStart(2, "0")}`;
      const { data, error } = await (supabase as any)
        .from("performance_auto_assignments")
        .select("id, kpi_id, weight, start_date, end_date, performance_auto_kpis(code, name)")
        .eq("employee_id", selectedEmployee)
        .lte("start_date", `${prefix}-${String(daysInMonth).padStart(2, "0")}`)
        .or(`end_date.is.null,end_date.gte.${prefix}-01`)
        .order("start_date");
      if (error) throw error;
      return data as any[];
    },
    enabled: !!selectedEmployee,
  });

  const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

  const autoKpiIds = new Set<string>([...assignedAuto.map((a) => a.kpi_id), ...autoRows.map((r) => r.auto_kpi_id)]);
  const autoKpis = Array.from(autoKpiIds).map((id) => {
    const assignments = assignedAuto.filter((a) => a.kpi_id === id);
    const assignment = assignments[assignments.length - 1];
    const rows = autoRows.filter((r) => r.auto_kpi_id === id);
    const byDay: Record<number, any> = {};
    rows.forEach((r) => { byDay[Number(r.score_date.slice(8, 10))] = r; });
    const numbers = (key: string) => rows.filter((r) => r[key] != null).map((r) => Number(r[key]));
    const kpi = assignment?.performance_auto_kpis ?? rows[0]?.performance_auto_kpis;
    return {
      id,
      assignments,
      code: kpi?.code ?? "",
      name: kpi?.name ?? "",
      weight: Number(rows.length ? rows[rows.length - 1].weight : assignment.weight),
      byDay,
      average: mean(numbers("actual")),
      monthScore: mean(numbers("achievement")),
    };
  });

  const autoDayScore = (kpi: (typeof autoKpis)[number], day: number): number | null => {
    const value = kpi.byDay[day]?.achievement;
    return value == null ? null : Number(value);
  };

  // A finished, assigned day with no score shows a dash, so it is not mistaken for a hidden KPI.
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const autoScoreText = (kpi: (typeof autoKpis)[number], day: number): string => {
    const score = autoDayScore(kpi, day);
    if (score !== null) return String(Math.round(score));
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const assigned = kpi.assignments.some((a) => a.start_date <= date && (!a.end_date || a.end_date >= date));
    return kpi.byDay[day] || (assigned && date < today) ? "-" : "";
  };

  // Build lookup: kpi_id-day → value
  const entryLookup: Record<string, { id: string; actual_value: number | null }> = {};
  dailyEntries.forEach((e: any) => {
    const day = new Date(e.tracking_date).getDate();
    entryLookup[buildCellKey(e.kpi_id, day)] = { id: e.id, actual_value: e.actual_value };
  });

  const getCellValue = (kpiId: string, day: number): string => {
    const key = buildCellKey(kpiId, day);
    if (editedCells[key] !== undefined) return editedCells[key];
    const existing = entryLookup[key];
    if (existing?.actual_value != null) return String(existing.actual_value);
    return "";
  };

  const handleCellChange = (kpiId: string, day: number, value: string) => {
    setEditedCells((prev) => ({ ...prev, [buildCellKey(kpiId, day)]: value }));
  };

  // Save all edited cells
  const saveMutation = useMutation({
    mutationFn: async () => {
      const upserts: any[] = [];
      for (const [key, value] of Object.entries(editedCells)) {
        const parsedKey = parseCellKey(key);
        if (!parsedKey) continue;

        const { kpiId, day } = parsedKey;
        const trackingDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const numValue = value === "" ? null : parseFloat(value);
        
        if (value === "" && entryLookup[key]?.id) {
          // Delete entry if cleared
          await supabase.from("performance_daily_tracking").delete().eq("id", entryLookup[key].id);
        } else if (value !== "") {
          upserts.push({
            employee_id: selectedEmployee,
            kpi_id: kpiId,
            tracking_date: trackingDate,
            actual_value: numValue,
          });
        }
      }
      if (upserts.length > 0) {
        const { error } = await supabase
          .from("performance_daily_tracking")
          .upsert(upserts, { onConflict: "employee_id,kpi_id,tracking_date" });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      setEditedCells({});
      queryClient.invalidateQueries({ queryKey: ["daily-tracking-entries"] });
      toast({ title: "Saved", description: "Daily tracking values saved successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Calculate average for a KPI
  const getKpiAverage = (kpiId: string): number | null => {
    const values: number[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const val = getCellValue(kpiId, d);
      if (val !== "") values.push(parseFloat(val));
    }
    if (values.length === 0) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
  };

  // Scores are out of 100: achieved / target, capped (reversed when lower is better).
  const dayScore = (goal: any, day: number): number | null => {
    const ratio = achievement(
      getCellValue(goal.performance_monthly_kpis.id, day),
      goal.target_value,
      goal.performance_monthly_kpis.target_direction,
    );
    return ratio === null ? null : ratio * 100;
  };

  const monthScore = (goal: any): number | null => {
    const values = Array.from({ length: daysInMonth }, (_, i) => getCellValue(goal.performance_monthly_kpis.id, i + 1));
    const ratio = averageAchievement(values, goal.target_value, goal.performance_monthly_kpis.target_direction);
    return ratio === null ? null : ratio * 100;
  };

  // All KPIs together, manual and auto, by weight, over those that have a score.
  const weighted = (
    scoreOf: (goal: any) => number | null,
    autoScoreOf: (kpi: (typeof autoKpis)[number]) => number | null,
  ): number | null => {
    const parts = [
      ...goals.filter((g: any) => g.performance_monthly_kpis).map((g: any) => ({ score: scoreOf(g), weight: goalWeight(g) })),
      ...autoKpis.map((k) => ({ score: autoScoreOf(k), weight: k.weight })),
    ].filter((p) => p.score !== null);
    const weights = parts.reduce((sum, p) => sum + p.weight, 0);
    return weights ? parts.reduce((sum, p) => sum + (p.score as number) * p.weight, 0) / weights : null;
  };

  // Attendance and KPIs together, worked out as on the Daily Scores page.
  const overallScore = (day: number): number | null => {
    const att = attendance[day];
    if (!att) return null;
    const part = (score: number | null, weight: number) =>
      ({ state: score === null ? "needs_review" as const : "scored" as const, achievement: score, weight });
    const parts = [
      ...goals.filter((g: any) => g.performance_monthly_kpis).map((g: any) => part(dayScore(g, day), goalWeight(g))),
      ...autoKpis.map((k) => part(autoDayScore(k, day), k.weight)),
    ];
    return overallDayScore(att, parts, attendanceWeight).score;
  };

  const monthDays = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const numbersOnly = (values: (number | null)[]) => values.filter((v): v is number => v !== null);
  const attendanceDayScore = (day: number) =>
    attendance[day]?.state === "scored" ? Number(attendance[day].achievement) : null;
  const attendanceMonth = mean(numbersOnly(monthDays.map(attendanceDayScore)));
  const overallMonth = mean(numbersOnly(monthDays.map(overallScore)));

  // Weights should add up to 100: attendance plus every KPI on this sheet.
  const kpiWeights =
    goals.filter((g: any) => g.performance_monthly_kpis).reduce((sum: number, g: any) => sum + goalWeight(g), 0) +
    autoKpis.reduce((sum, k) => sum + k.weight, 0);
  const weightTotal = attendanceWeight + kpiWeights;
  const weightWarning = hasAttendance && weightTotal !== 100;

  const attendanceLabel = (reason?: string) => {
    if (!reason) return "";
    if (reason.startsWith("Absent") || reason.startsWith("Half-day leave")) return "Absent";
    const short: Record<string, string> = {
      "On time": "On time", "Late": "Late", "Sunday": "Sun", "Public holiday": "Holiday",
      "Approved leave": "Leave", "On leave": "Leave", "Approved half-day leave": "Half leave",
      "Half day without approved leave": "Half", "Check-out missing": "No out",
    };
    return short[reason] ?? "?";
  };

  const showScore = (score: number | null) => (score === null ? "" : String(Math.round(score)));
  const scoreColor = (score: number | null) =>
    score === null ? "" : score >= 90 ? "text-green-600" : score >= 75 ? "text-amber-600" : "text-red-600";

  // Post averages to monthly goals
  const postAveragesMutation = useMutation({
    mutationFn: async () => {
      for (const goal of goals) {
        const kpi = goal.performance_monthly_kpis as any;
        if (!kpi || goal.status === "closed") continue;
        const avg = getKpiAverage(kpi.id);
        if (avg === null) continue;
        const actual = Math.round(avg * 100) / 100;
        const score = monthScore(goal);
        const { error } = await supabase
          .from("performance_monthly_goals")
          .update({
            actual_value: actual,
            daily_achievement: score === null ? null : Math.round(score * 100) / 100,
            score: score === null ? null : Math.round(score * goalWeight(goal)) / 100,
            updated_at: new Date().toISOString(),
          })
          .eq("id", goal.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["daily-tracking-goals"] });
      toast({ title: "Posted", description: "Averages posted to Monthly Scores successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Averages cover filled days only, so show how many that is before posting.
  const confirmPostAverages = () => {
    const lines = goals
      .filter((g: any) => g.performance_monthly_kpis && g.status !== "closed")
      .map((g: any) => {
        const kpiId = g.performance_monthly_kpis.id;
        const filled = Array.from({ length: daysInMonth }, (_, i) => getCellValue(kpiId, i + 1)).filter((v) => v !== "").length;
        return `${g.performance_monthly_kpis.name.trim()}: ${filled} of ${daysInMonth} days filled`;
      });
    if (confirm(`The month score is the average of the daily scores, over filled days only.\n\n${lines.join("\n")}\n\nPost to Monthly Scores?`)) {
      postAveragesMutation.mutate();
    }
  };

  const handlePrint = useCallback(() => {
    const emp = employees.find((e) => e.id === selectedEmployee);
    const empName = emp ? `${emp.employee_code} - ${emp.full_name}` : "Employee";

    const rows = goals.map((g: any) => {
      const kpi = g.performance_monthly_kpis;
      const scores = `<tr>
        <td colspan="4" style="border:1px solid #333;padding:2px 6px;font-size:10px;text-align:right;">Score / 100</td>
        ${Array.from({ length: daysInMonth }, (_, i) => `<td style="border:1px solid #333;padding:2px;font-size:10px;text-align:center;">${kpi ? showScore(dayScore(g, i + 1)) : ""}</td>`).join("")}
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;text-align:center;font-weight:bold;">${kpi ? showScore(monthScore(g)) : ""}</td>
      </tr>`;

      return `<tr>
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;white-space:nowrap;">${kpi?.code || ""}</td>
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;">${kpi?.name || ""}</td>
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;text-align:center;">${g.target_value ?? ""}</td>
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;text-align:center;">${g.weight ?? ""}</td>
        ${Array.from({ length: daysInMonth }, (_, i) => {
          const val = getCellValue(kpi?.id, i + 1);
          return `<td style="border:1px solid #333;padding:2px;font-size:10px;text-align:center;min-width:24px;">${val}</td>`;
        }).join("")}
        <td style="border:1px solid #333;padding:4px 6px;font-size:11px;text-align:center;font-weight:bold;">${(() => {
          const avg = getKpiAverage(kpi?.id);
          return avg !== null ? avg.toFixed(2) : "";
        })()}</td>
      </tr>` + scores;
    }).join("");

    const printRow = (code: string, name: string, target: string, weight: string | number, values: string[], last: string) =>
      `<tr>${[code, name, target, weight, ...values, last]
        .map((v) => `<td style="border:1px solid #333;padding:2px 4px;font-size:10px;text-align:center;">${v}</td>`)
        .join("")}</tr>`;
    const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
    const autoPrint = autoKpis.map((k) =>
      printRow(k.code, `${k.name} (auto)`, "Daily", k.weight, days.map((d) => String(k.byDay[d]?.actual ?? "")), k.average?.toFixed(2) ?? "") +
      printRow("", "Target", "", "", days.map((d) => String(k.byDay[d]?.target ?? "")), "") +
      printRow("", "Score / 100", "", "", days.map((d) => autoScoreText(k, d)), showScore(k.monthScore)),
    ).join("");

    const attendancePrint = !hasAttendance ? "" :
      printRow("ATT", "Attendance", "", attendanceWeight, days.map((d) => attendanceLabel(attendance[d]?.reason)), "") +
      printRow("", "Score / 100", "", "", days.map((d) => showScore(attendanceDayScore(d))), showScore(attendanceMonth));
    const overallPrint = !hasAttendance ? "" :
      printRow("", "<b>Overall score / 100</b>", "", "", days.map((d) => showScore(overallScore(d))), showScore(overallMonth));

    const dayHeaders = Array.from({ length: daysInMonth }, (_, i) =>
      `<th style="border:1px solid #333;padding:2px;font-size:10px;text-align:center;min-width:24px;">${i + 1}</th>`
    ).join("");

    const html = `
      <html><head><title>Daily KPI Tracking - ${empName}</title>
      <style>@media print { body { margin: 0; } } body { font-family: Arial, sans-serif; } table { border-collapse: collapse; width: 100%; }</style>
      </head><body>
      <h2 style="margin-bottom:4px;">Daily KPI Tracking Sheet</h2>
      <p style="margin:2px 0;"><strong>Employee:</strong> ${empName} | <strong>Month:</strong> ${MONTHS[month - 1]} ${year}</p>
      <table>
        <thead>
          <tr>
            <th style="border:1px solid #333;padding:4px;font-size:10px;">Code</th>
            <th style="border:1px solid #333;padding:4px;font-size:10px;">KPI Name</th>
            <th style="border:1px solid #333;padding:4px;font-size:10px;">Target</th>
            <th style="border:1px solid #333;padding:4px;font-size:10px;">Weight</th>
            ${dayHeaders}
            <th style="border:1px solid #333;padding:4px;font-size:10px;">Avg / Score</th>
          </tr>
        </thead>
        <tbody>${attendancePrint}${rows}${autoPrint}${overallPrint}</tbody>
      </table>
      </body></html>
    `;
    const win = window.open("", "_blank");
    if (win) {
      win.document.write(html);
      win.document.close();
      win.print();
    }
  }, [employees, selectedEmployee, goals, calculated, assignedAuto, attendanceWeight, month, year, daysInMonth, editedCells, entryLookup]);

  const hasEdits = Object.keys(editedCells).length > 0;

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader
          title="Daily KPI Tracking"
          description="Record daily KPI values and post averages to monthly scores"
          icon={ClipboardList}
          iconColor="bg-violet-100 text-violet-700"
        />

        {/* Filters */}
        <Card>
          <CardContent className="p-4">
            <div className="flex flex-wrap gap-4 items-end">
              <div className="space-y-1">
                <label className="text-sm font-medium">Month</label>
                <Select value={selectedMonth} onValueChange={(v) => { setSelectedMonth(v); setEditedCells({}); }}>
                  <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{MONTHS.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Year</label>
                <Select value={selectedYear} onValueChange={(v) => { setSelectedYear(v); setEditedCells({}); }}>
                  <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{Array.from({ length: 4 }, (_, i) => now.getFullYear() - 2 + i).map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Employee</label>
                <Select value={selectedEmployee} onValueChange={(v) => { setSelectedEmployee(v); setEditedCells({}); }}>
                  <SelectTrigger className="w-[250px]"><SelectValue placeholder="Select employee" /></SelectTrigger>
                  <SelectContent>
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>{e.employee_code} - {e.full_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={handlePrint} disabled={!selectedEmployee || (goals.length + autoKpis.length === 0 && !hasAttendance)}>
                  <Printer className="h-4 w-4 mr-1" /> Print
                </Button>
                <Button size="sm" onClick={() => saveMutation.mutate()} disabled={!hasEdits || saveMutation.isPending}>
                  Save
                </Button>
                <Button size="sm" variant="secondary" onClick={confirmPostAverages} disabled={!selectedEmployee || goals.length === 0 || postAveragesMutation.isPending}>
                  <Upload className="h-4 w-4 mr-1" /> Post Averages
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {selectedEmployee && weightWarning && (
          <p className="text-sm text-amber-600">
            Weights total {weightTotal}, not 100 (attendance {attendanceWeight} + KPIs {kpiWeights}).
          </p>
        )}

        {/* Grid */}
        {selectedEmployee && (goals.length + autoKpis.length > 0 || hasAttendance) ? (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-auto max-h-[calc(100vh-280px)]">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-muted z-10">
                    <tr>
                      <th className="border border-border px-2 py-1.5 text-left whitespace-nowrap sticky left-0 bg-muted z-20 min-w-[60px]">Code</th>
                      <th className="border border-border px-2 py-1.5 text-left whitespace-nowrap sticky left-[60px] bg-muted z-20 min-w-[150px]">KPI Name</th>
                      <th className="border border-border px-2 py-1.5 text-center whitespace-nowrap min-w-[50px]">Target</th>
                      <th className="border border-border px-2 py-1.5 text-center whitespace-nowrap min-w-[40px]">Wt</th>
                      {Array.from({ length: daysInMonth }, (_, i) => (
                        <th key={i} className="border border-border px-1 py-1.5 text-center min-w-[42px]">{i + 1}</th>
                      ))}
                      <th className="border border-border px-2 py-1.5 text-center whitespace-nowrap min-w-[55px] bg-muted font-bold">Avg / Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hasAttendance && (
                      <>
                        <tr>
                          <td className="border border-border px-2 py-1 sticky left-0 bg-background font-medium">ATT</td>
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background">
                            Attendance<Badge variant="outline" className="ml-2">Auto</Badge>
                          </td>
                          <td className="border border-border px-2 py-1 text-center text-muted-foreground">-</td>
                          <td className="border border-border px-2 py-1 text-center whitespace-nowrap">{attendanceWeight}</td>
                          {monthDays.map((day) => (
                            <td key={day} title={attendance[day]?.reason} className="border border-border px-1 py-1 text-center whitespace-nowrap text-[10px]">
                              {attendanceLabel(attendance[day]?.reason)}
                            </td>
                          ))}
                          <td className="border border-border bg-muted/50" />
                        </tr>
                        <tr className="bg-muted/20">
                          <td className="border border-border px-2 py-1 sticky left-0 bg-background" />
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background text-muted-foreground">Score / 100</td>
                          <td className="border border-border" colSpan={2} />
                          {monthDays.map((day) => (
                            <td key={day} className={`border border-border px-1 py-1 text-center font-semibold ${scoreColor(attendanceDayScore(day))}`}>
                              {showScore(attendanceDayScore(day))}
                            </td>
                          ))}
                          <td className={`border border-border px-2 py-1 text-center font-bold bg-muted/50 ${scoreColor(attendanceMonth)}`}>
                            {showScore(attendanceMonth) || "-"}
                          </td>
                        </tr>
                      </>
                    )}
                    {goals.map((goal: any) => {
                      const kpi = goal.performance_monthly_kpis;
                      if (!kpi) return null;
                      const avg = getKpiAverage(kpi.id);
                      return (
                        <Fragment key={goal.id}>
                        <tr className="hover:bg-muted/30">
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-0 bg-background font-medium">{kpi.code}</td>
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background">
                            {kpi.name}</td>
                          <td className="border border-border px-2 py-1 text-center">{goal.target_value ?? "-"}</td>
                          <td className="border border-border px-2 py-1 text-center">{goal.weight ?? "-"}</td>
                          {Array.from({ length: daysInMonth }, (_, i) => {
                            const day = i + 1;
                            return (
                              <td key={day} className="border border-border p-0">
                                <Input
                                  type="number"
                                  className="h-7 w-full border-0 rounded-none text-center text-xs p-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  value={getCellValue(kpi.id, day)}
                                  onChange={(e) => handleCellChange(kpi.id, day, e.target.value)}
                                />
                              </td>
                            );
                          })}
                          <td className="border border-border px-2 py-1 text-center font-bold bg-muted/50">
                            {avg !== null ? avg.toFixed(2) : "-"}
                          </td>
                        </tr>
                        <tr className="bg-muted/20">
                          <td className="border border-border px-2 py-1 sticky left-0 bg-background" />
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background text-muted-foreground">Score / 100</td>
                          <td className="border border-border" colSpan={2} />
                          {Array.from({ length: daysInMonth }, (_, i) => {
                            const score = dayScore(goal, i + 1);
                            return (
                              <td key={i} className={`border border-border px-1 py-1 text-center font-semibold ${scoreColor(score)}`}>
                                {showScore(score)}
                              </td>
                            );
                          })}
                          <td className={`border border-border px-2 py-1 text-center font-bold bg-muted/50 ${scoreColor(monthScore(goal))}`}>
                            {showScore(monthScore(goal)) || "-"}
                          </td>
                        </tr>
                        </Fragment>
                      );
                    })}
                    {autoKpis.map((kpi) => (
                      <Fragment key={kpi.id}>
                        <tr>
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-0 bg-background font-medium">{kpi.code}</td>
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background">
                            {kpi.name}<Badge variant="outline" className="ml-2">Auto</Badge>
                          </td>
                          <td className="border border-border px-2 py-1 text-center text-muted-foreground">Daily</td>
                          <td className="border border-border px-2 py-1 text-center">{kpi.weight}</td>
                          {Array.from({ length: daysInMonth }, (_, i) => (
                            <td key={i} className="border border-border px-1 py-1 text-center">{kpi.byDay[i + 1]?.actual ?? ""}</td>
                          ))}
                          <td className="border border-border px-2 py-1 text-center font-bold bg-muted/50">
                            {kpi.average !== null ? kpi.average.toFixed(2) : "-"}
                          </td>
                        </tr>
                        <tr className="text-muted-foreground">
                          <td className="border border-border px-2 py-1 sticky left-0 bg-background" />
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background">Target</td>
                          <td className="border border-border" colSpan={2} />
                          {Array.from({ length: daysInMonth }, (_, i) => (
                            <td key={i} className="border border-border px-1 py-1 text-center">{kpi.byDay[i + 1]?.target ?? ""}</td>
                          ))}
                          <td className="border border-border bg-muted/50" />
                        </tr>
                        <tr className="bg-muted/20">
                          <td className="border border-border px-2 py-1 sticky left-0 bg-background" />
                          <td className="border border-border px-2 py-1 whitespace-nowrap sticky left-[60px] bg-background text-muted-foreground">Score / 100</td>
                          <td className="border border-border" colSpan={2} />
                          {Array.from({ length: daysInMonth }, (_, i) => {
                            const score = autoDayScore(kpi, i + 1);
                            return (
                              <td key={i} title={kpi.byDay[i + 1]?.reason} className={`border border-border px-1 py-1 text-center font-semibold ${scoreColor(score)}`}>
                                {autoScoreText(kpi, i + 1)}
                              </td>
                            );
                          })}
                          <td className={`border border-border px-2 py-1 text-center font-bold bg-muted/50 ${scoreColor(kpi.monthScore)}`}>
                            {showScore(kpi.monthScore) || "-"}
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                    {goals.length + autoKpis.length > 1 && (
                      <tr className="bg-muted font-bold">
                        <td className="border border-border px-2 py-1.5 sticky left-0 bg-muted" />
                        <td className="border border-border px-2 py-1.5 whitespace-nowrap sticky left-[60px] bg-muted">KPI score / 100</td>
                        <td className="border border-border" colSpan={2} />
                        {Array.from({ length: daysInMonth }, (_, i) => {
                          const score = weighted((g) => dayScore(g, i + 1), (k) => autoDayScore(k, i + 1));
                          return (
                            <td key={i} className={`border border-border px-1 py-1.5 text-center ${scoreColor(score)}`}>
                              {showScore(score)}
                            </td>
                          );
                        })}
                        <td className={`border border-border px-2 py-1.5 text-center ${scoreColor(weighted(monthScore, (k) => k.monthScore))}`}>
                          {showScore(weighted(monthScore, (k) => k.monthScore)) || "-"}
                        </td>
                      </tr>
                    )}
                    {hasAttendance && (
                      <tr className="bg-primary/10 font-bold">
                        <td className="border border-border px-2 py-2 sticky left-0 bg-muted" />
                        <td className="border border-border px-2 py-2 whitespace-nowrap sticky left-[60px] bg-muted">Overall score / 100</td>
                        <td className="border border-border" colSpan={2} />
                        {monthDays.map((day) => (
                          <td key={day} className={`border border-border px-1 py-2 text-center ${scoreColor(overallScore(day))}`}>
                            {showScore(overallScore(day))}
                          </td>
                        ))}
                        <td className={`border border-border px-2 py-2 text-center ${scoreColor(overallMonth)}`}>
                          {showScore(overallMonth) || "-"}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        ) : selectedEmployee ? (
          <Card>
            <CardContent className="p-8 text-center text-muted-foreground">
              No KPIs assigned for this employee in {MONTHS[month - 1]} {year}. Assign goals first.
            </CardContent>
          </Card>
        ) : (
          <Card><CardContent className="p-8 text-center text-muted-foreground">Select an employee to view their daily KPI tracking grid.</CardContent></Card>
        )}
      </div>
    </ERPLayout>
  );
}
