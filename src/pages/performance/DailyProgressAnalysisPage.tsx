import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { achievement, averageAchievement } from "@/lib/performanceScoring";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { TrendingUp, TrendingDown, Minus, BarChart3 } from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, BarChart, Bar,
} from "recharts";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function getDaysInMonth(month: number, year: number) {
  return new Date(year, month, 0).getDate();
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

const COLORS = ["#8b5cf6", "#06b6d4", "#f59e0b", "#ef4444", "#22c55e", "#ec4899", "#6366f1", "#14b8a6"];

export default function DailyProgressAnalysisPage() {
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(String(now.getMonth() + 1));
  const [selectedYear, setSelectedYear] = useState(String(now.getFullYear()));
  const [selectedEmployee, setSelectedEmployee] = useState<string>("all");

  const month = parseInt(selectedMonth);
  const year = parseInt(selectedYear);
  const daysInMonth = getDaysInMonth(month, year);
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const endDate = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  const { data: employees = [] } = useQuery({
    queryKey: ["employees-active"],
    queryFn: async () => {
      const { data, error } = await supabase.from("employees").select("id, employee_code, full_name").eq("is_active", true).order("full_name");
      if (error) throw error;
      return data;
    },
  });

  // Fetch all daily tracking entries for the month
  const { data: dailyEntries = [] } = useQuery({
    queryKey: ["daily-progress-entries", selectedMonth, selectedYear, selectedEmployee],
    queryFn: async () => {
      let q = supabase
        .from("performance_daily_tracking")
        .select("*, performance_monthly_kpis(id, code, name), employees(id, employee_code, full_name)")
        .gte("tracking_date", startDate)
        .lte("tracking_date", endDate);
      if (selectedEmployee !== "all") q = q.eq("employee_id", selectedEmployee);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });

  // Fetch goals for target comparison
  const { data: goals = [] } = useQuery({
    queryKey: ["daily-progress-goals", selectedMonth, selectedYear, selectedEmployee],
    queryFn: async () => {
      let q = supabase
        .from("performance_monthly_goals")
        .select("*, performance_monthly_kpis(*), employees(id, employee_code, full_name)")
        .eq("goal_month", month)
        .eq("goal_year", year);
      if (selectedEmployee !== "all") q = q.eq("employee_id", selectedEmployee);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });

  // Auto KPIs are calculated nightly into their own table, not typed into daily tracking.
  const { data: autoRows = [] } = useQuery<any[]>({
    queryKey: ["daily-progress-auto", selectedMonth, selectedYear, selectedEmployee],
    queryFn: async () => {
      const rows: any[] = [];
      for (let from = 0; ; from += 1000) {
        let q = (supabase as any)
          .from("performance_daily_scores")
          .select("id, employee_id, score_date, auto_kpi_id, target, actual, achievement, performance_auto_kpis(code, name), employees(id, employee_code, full_name)")
          .not("auto_kpi_id", "is", null)
          .gte("score_date", startDate)
          .lte("score_date", endDate)
          .order("score_date")
          .order("id")
          .range(from, from + 999);
        if (selectedEmployee !== "all") q = q.eq("employee_id", selectedEmployee);
        const { data, error } = await q;
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) return rows;
      }
    },
  });

  // Assigned auto KPIs are listed even before their first score.
  const { data: assignedAuto = [] } = useQuery<any[]>({
    queryKey: ["daily-progress-auto-assigned", selectedMonth, selectedYear, selectedEmployee],
    queryFn: async () => {
      let q = (supabase as any)
        .from("performance_auto_assignments")
        .select("kpi_id, performance_auto_kpis(code, name)")
        .lte("start_date", endDate)
        .or(`end_date.is.null,end_date.gte.${startDate}`);
      if (selectedEmployee !== "all") q = q.eq("employee_id", selectedEmployee);
      const { data, error } = await q;
      if (error) throw error;
      return data as any[];
    },
  });

  // Analytics computations
  const analytics = useMemo(() => {
    if (!dailyEntries.length && !autoRows.length && !assignedAuto.length) return null;

    // Group by KPI
    const byKpi: Record<string, { kpiName: string; kpiCode: string; values: { day: number; value: number }[] }> = {};
    dailyEntries.forEach((e: any) => {
      const kpi = e.performance_monthly_kpis;
      if (!kpi || e.actual_value == null) return;
      if (!byKpi[kpi.id]) byKpi[kpi.id] = { kpiName: kpi.name, kpiCode: kpi.code, values: [] };
      byKpi[kpi.id].values.push({ day: new Date(e.tracking_date).getDate(), value: Number(e.actual_value) });
    });

    // KPI summaries
    const manualSummaries = Object.entries(byKpi).map(([kpiId, data]) => {
      const sorted = [...data.values].sort((a, b) => a.day - b.day);
      const vals = sorted.map((v) => v.value);
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const goal = goals.find((g: any) => g.performance_monthly_kpis?.id === kpiId);
      const target = goal?.target_value ? Number(goal.target_value) : null;
      const direction = goal?.performance_monthly_kpis?.target_direction;
      const ratio = averageAchievement(vals, target, direction);
      const achievementPct = ratio === null ? null : ratio * 100;
      // Trend: compare last 3 days avg vs first 3 days avg
      const first3 = vals.slice(0, Math.min(3, vals.length));
      const last3 = vals.slice(-Math.min(3, vals.length));
      const first3Avg = first3.reduce((a, b) => a + b, 0) / first3.length;
      const last3Avg = last3.reduce((a, b) => a + b, 0) / last3.length;
      const trendPct = first3Avg > 0 ? ((last3Avg - first3Avg) / first3Avg) * 100 : 0;

      return {
        kpiId, kpiName: data.kpiName, kpiCode: data.kpiCode,
        avg: Math.round(avg * 100) / 100, min, max, count: new Set(sorted.map((v) => v.day)).size,
        target, achievementPct: achievementPct !== null ? Math.round(achievementPct * 10) / 10 : null,
        trendPct: Math.round(trendPct * 10) / 10,
        dailyData: sorted,
      };
    });

    // A KPI that records a quantity is shown in that quantity; otherwise in its score out of 100.
    const autoIds = new Set<string>([...assignedAuto.map((a) => a.kpi_id), ...autoRows.map((r) => r.auto_kpi_id)]);
    const autoSummaries = Array.from(autoIds).map((kpiId) => {
      const rows = autoRows.filter((r) => r.auto_kpi_id === kpiId);
      const kpi = rows[0]?.performance_auto_kpis ?? assignedAuto.find((a) => a.kpi_id === kpiId)?.performance_auto_kpis;
      const byQuantity = rows.some((r) => r.actual != null);
      const sorted = rows
        .map((r) => ({ day: Number(r.score_date.slice(8, 10)), value: byQuantity ? r.actual : r.achievement }))
        .filter((v) => v.value != null)
        .map((v) => ({ day: v.day, value: Number(v.value) }));
      const vals = sorted.map((v) => v.value);
      const scores = rows.filter((r) => r.achievement != null).map((r) => Number(r.achievement));
      const targets = rows.filter((r) => r.target != null).map((r) => Number(r.target));
      const first = mean(vals.slice(0, 3));
      const last = mean(vals.slice(-3));
      const avg = mean(vals);
      const score = mean(scores);
      return {
        kpiId, kpiName: kpi?.name ?? "", kpiCode: kpi?.code ?? "",
        avg: avg === null ? null : Math.round(avg * 100) / 100,
        min: vals.length ? Math.min(...vals) : null,
        max: vals.length ? Math.max(...vals) : null,
        count: new Set(sorted.map((v) => v.day)).size,
        target: byQuantity ? targets[targets.length - 1] ?? null : 100,
        achievementPct: score === null ? null : Math.round(score * 10) / 10,
        trendPct: first && last !== null ? Math.round(((last - first) / first) * 1000) / 10 : 0,
        dailyData: sorted,
      };
    });
    const kpiSummaries = [...manualSummaries, ...autoSummaries];

    // Daily trend chart data (all KPIs)
    const trendData: Record<number, any> = {};
    for (let d = 1; d <= daysInMonth; d++) trendData[d] = { day: d };
    kpiSummaries.forEach((s) => {
      // Several employees can share a KPI, so each day shows their average.
      new Set(s.dailyData.map((v) => v.day)).forEach((day) => {
        const value = mean(s.dailyData.filter((v) => v.day === day).map((v) => v.value)) as number;
        trendData[day][s.kpiCode] = Math.round(value * 100) / 100;
      });
    });

    // Employee comparison (if viewing all): scores out of 100, so different KPIs can be compared.
    const byEmployee: Record<string, { name: string; scores: number[] }> = {};
    const addScore = (emp: any, score: number | null) => {
      if (!emp || score === null) return;
      (byEmployee[emp.id] ??= { name: emp.full_name, scores: [] }).scores.push(score);
    };
    if (selectedEmployee === "all") {
      dailyEntries.forEach((e: any) => {
        const goal = goals.find((g: any) => g.employee_id === e.employee_id && g.performance_monthly_kpis?.id === e.performance_monthly_kpis?.id);
        const ratio = goal ? achievement(e.actual_value, goal.target_value, goal.performance_monthly_kpis?.target_direction) : null;
        addScore(e.employees, ratio === null ? null : ratio * 100);
      });
      autoRows.forEach((r) => addScore(r.employees, r.achievement == null ? null : Number(r.achievement)));
    }
    const employeeComparison = Object.values(byEmployee)
      .map((e) => ({ name: e.name, avgScore: Math.round((mean(e.scores) as number) * 10) / 10 }))
      .sort((a, b) => b.avgScore - a.avgScore);

    // Filling rate
    const uniqueKpis = Object.keys(byKpi).length;
    const uniqueEmployees = new Set(dailyEntries.map((e: any) => e.employee_id)).size;
    const today = now.getMonth() + 1 === month && now.getFullYear() === year ? now.getDate() : daysInMonth;
    const expectedEntries = uniqueKpis * uniqueEmployees * today;
    const fillingRate = expectedEntries > 0 ? Math.round((dailyEntries.length / expectedEntries) * 100) : null;

    return {
      kpiSummaries,
      trendData: Object.values(trendData),
      employeeComparison,
      totalEntries: dailyEntries.length + autoRows.filter((r) => r.achievement != null).length,
      fillingRate,
      uniqueEmployees: new Set([...dailyEntries.map((e: any) => e.employee_id), ...autoRows.map((r) => r.employee_id)]).size,
    };
  }, [dailyEntries, autoRows, assignedAuto, goals, daysInMonth, selectedEmployee, month, year]);

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader
          title="Daily Progress Analysis"
          description="Analyze daily KPI tracking trends and performance"
          icon={BarChart3}
          iconColor="bg-cyan-100 text-cyan-700"
        />

        {/* Filters */}
        <Card>
          <CardContent className="p-4">
            <div className="flex flex-wrap gap-4 items-end">
              <div className="space-y-1">
                <label className="text-sm font-medium">Month</label>
                <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                  <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{MONTHS.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Year</label>
                <Select value={selectedYear} onValueChange={setSelectedYear}>
                  <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - 2 + i).map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Employee</label>
                <Select value={selectedEmployee} onValueChange={setSelectedEmployee}>
                  <SelectTrigger className="w-[250px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Employees</SelectItem>
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>{e.employee_code} - {e.full_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        {analytics ? (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground">Total Entries</p>
                  <p className="text-2xl font-bold">{analytics.totalEntries}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground">KPIs Tracked</p>
                  <p className="text-2xl font-bold">{analytics.kpiSummaries.length}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground">Employees</p>
                  <p className="text-2xl font-bold">{analytics.uniqueEmployees}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground">Filling Rate (manual)</p>
                  <p className="text-2xl font-bold">{analytics.fillingRate === null ? "-" : `${analytics.fillingRate}%`}</p>
                </CardContent>
              </Card>
            </div>

            {/* Daily Trend Chart */}
            {analytics.kpiSummaries.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Daily KPI Trends</CardTitle>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={300}>
                    <LineChart data={analytics.trendData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      {analytics.kpiSummaries.map((s, i) => (
                        <Line key={s.kpiId} type="monotone" dataKey={s.kpiCode} name={s.kpiName} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={{ r: 2 }} connectNulls />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            )}

            {/* KPI Summary Table */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">KPI Performance Summary</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="px-3 py-2 text-left">KPI</th>
                        <th className="px-3 py-2 text-center">Target</th>
                        <th className="px-3 py-2 text-center">Avg</th>
                        <th className="px-3 py-2 text-center">Min</th>
                        <th className="px-3 py-2 text-center">Max</th>
                        <th className="px-3 py-2 text-center">Days</th>
                        <th className="px-3 py-2 text-center">Achievement</th>
                        <th className="px-3 py-2 text-center">Trend</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.kpiSummaries.map((s) => (
                        <tr key={s.kpiId} className="border-b hover:bg-muted/30">
                          <td className="px-3 py-2">
                            <span className="font-medium">{s.kpiCode}</span>
                            <span className="text-muted-foreground ml-1">— {s.kpiName}</span>
                          </td>
                          <td className="px-3 py-2 text-center">{s.target ?? "-"}</td>
                          <td className="px-3 py-2 text-center font-semibold">{s.avg ?? "-"}</td>
                          <td className="px-3 py-2 text-center">{s.min ?? "-"}</td>
                          <td className="px-3 py-2 text-center">{s.max ?? "-"}</td>
                          <td className="px-3 py-2 text-center">{s.count}</td>
                          <td className="px-3 py-2 text-center">
                            {s.achievementPct !== null ? (
                              <Badge variant={s.achievementPct >= 100 ? "default" : s.achievementPct >= 80 ? "secondary" : "destructive"}>
                                {s.achievementPct}%
                              </Badge>
                            ) : "-"}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span className={`inline-flex items-center gap-1 text-xs font-medium ${s.trendPct > 0 ? "text-green-600" : s.trendPct < 0 ? "text-red-600" : "text-muted-foreground"}`}>
                              {s.trendPct > 0 ? <TrendingUp className="h-3 w-3" /> : s.trendPct < 0 ? <TrendingDown className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                              {s.trendPct > 0 ? "+" : ""}{s.trendPct}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* Employee Comparison (all employees mode) */}
            {selectedEmployee === "all" && analytics.employeeComparison.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Employee Comparison</CardTitle>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={Math.max(200, analytics.employeeComparison.length * 36)}>
                    <BarChart data={analytics.employeeComparison} layout="vertical" margin={{ left: 120 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis type="number" tick={{ fontSize: 11 }} />
                      <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={110} />
                      <Tooltip />
                      <Bar dataKey="avgScore" name="Avg Score" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            )}
          </>
        ) : (
          <Card>
            <CardContent className="p-8 text-center text-muted-foreground">
              No daily KPI data or assigned auto KPIs for {MONTHS[month - 1]} {year}.
            </CardContent>
          </Card>
        )}
      </div>
    </ERPLayout>
  );
}
