import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricCard } from "@/components/shared/MetricCard";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line, CartesianGrid, Legend } from "recharts";
import { AlertOctagon, Recycle, Coins, TrendingDown, Droplets, Sigma, Download } from "lucide-react";
import { exportRwWorkbook } from "@/lib/rwExport";
import { MaterialReasonSheet, type SelectedMaterial } from "./MaterialReasonSheet";
import { GradeBreakupSheet, type GradeBreakupSelection, type BreakupKind } from "./GradeBreakupSheet";
import { ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { format, subDays, startOfWeek, startOfMonth } from "date-fns";

const rs = (n: number | null | undefined) =>
  `Rs. ${Math.round(Number(n || 0)).toLocaleString()}`;

// Loss % colour bands: >= 5% red, >= 2% amber, else green.
const pctClass = (p: number) => (p >= 5 ? "text-red-600 font-semibold" : p >= 2 ? "text-amber-600 font-semibold" : "text-green-700");
const fmtPct = (p: number) => `${p.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

export default function RejectionsAnalyticsPage() {
  const [period, setPeriod] = useState<string>("month");
  const [fromDate, setFromDate] = useState(format(subDays(new Date(), 29), "yyyy-MM-dd"));
  const [toDate, setToDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [selectedMat, setSelectedMat] = useState<SelectedMaterial | null>(null);
  const [lossSort, setLossSort] = useState<"cost" | "pct">("cost");
  const [breakup, setBreakup] = useState<GradeBreakupSelection | null>(null);
  const [gradeSort, setGradeSort] = useState<"cost" | "pct" | "az">("cost");

  const yesterdayStr = format(subDays(new Date(), 1), "yyyy-MM-dd");

  const applyPeriod = (p: string) => {
    const now = new Date();
    if (p === "today") {
      setFromDate(format(now, "yyyy-MM-dd"));
      setToDate(format(now, "yyyy-MM-dd"));
    } else if (p === "yesterday") {
      const y = subDays(now, 1);
      setFromDate(format(y, "yyyy-MM-dd"));
      setToDate(format(y, "yyyy-MM-dd"));
    } else if (p === "week") {
      setFromDate(format(startOfWeek(now, { weekStartsOn: 1 }), "yyyy-MM-dd"));
      setToDate(format(now, "yyyy-MM-dd"));
    } else if (p === "month") {
      setFromDate(format(startOfMonth(now), "yyyy-MM-dd"));
      setToDate(format(now, "yyyy-MM-dd"));
    }
    setPeriod(p);
  };

  const { data: depts = [] } = useQuery({
    queryKey: ["an-depts"],
    queryFn: async () => {
      const { data } = await supabase.from("production_departments").select("id, name").eq("is_active", true).order("name");
      return data || [];
    },
  });
  const deptMap = useMemo(() => Object.fromEntries(depts.map((d: any) => [d.id, d.name])), [depts]);

  const { data: materials = [] } = useQuery({
    queryKey: ["an-materials"],
    queryFn: async () => {
      const [{ data: master }, { data: hp }] = await Promise.all([
        (supabase as any).from("rw_materials").select("id, hp_material_id"),
        supabase.from("hp_materials").select("id, name"),
      ]);
      const hpById = new Map<string, string>((hp || []).map((h: any) => [h.id, h.name]));
      const map = new Map<string, string>();
      // Legacy entries pointing directly at hp_materials
      (hp || []).forEach((m: any) => map.set(m.id, m.name));
      // R&W master rows pointing to hp_materials
      (master || []).forEach((m: any) => {
        const name = hpById.get(m.hp_material_id);
        if (name) map.set(m.id, name);
      });
      return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
    },
  });
  const matMap = useMemo(() => Object.fromEntries(materials.map((m: any) => [m.id, m.name])), [materials]);

  const { data: reasons = [] } = useQuery({
    queryKey: ["an-reasons"],
    queryFn: async () => {
      const { data } = await supabase.from("rw_reasons").select("id, name, type");
      return data || [];
    },
  });
  const reasonMap = useMemo(() => Object.fromEntries(reasons.map((r: any) => [r.id, r.name])), [reasons]);

  const { data: rejections = [] } = useQuery({
    queryKey: ["an-rej", fromDate, toDate, deptFilter],
    queryFn: async () => {
      let q = supabase.from("rw_rejections").select("*").gte("entry_date", fromDate).lte("entry_date", toDate);
      if (deptFilter !== "all") q = q.eq("department_id", deptFilter);
      const { data } = await q;
      return data || [];
    },
  });

  const { data: wastages = [] } = useQuery({
    queryKey: ["an-wst", fromDate, toDate, deptFilter],
    queryFn: async () => {
      let q = supabase.from("rw_wastages").select("*").gte("entry_date", fromDate).lte("entry_date", toDate);
      if (deptFilter !== "all") q = q.eq("department_id", deptFilter);
      const { data } = await q;
      return data || [];
    },
  });

  const { data: leakages = [] } = useQuery({
    queryKey: ["an-lkg", fromDate, toDate, deptFilter],
    queryFn: async () => {
      let q = (supabase as any).from("rw_leakages").select("*").gte("entry_date", fromDate).lte("entry_date", toDate);
      if (deptFilter !== "all") q = q.eq("department_id", deptFilter);
      const { data } = await q;
      return data || [];
    },
  });

  // Produced qty per R&W material (mapped to a production grade in Materials Master)
  const { data: producedRows = [] } = useQuery({
    queryKey: ["an-produced", fromDate, toDate, deptFilter],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("rw_produced_by_material", {
        p_from: fromDate,
        p_to: toDate,
        p_department: deptFilter === "all" ? null : deptFilter,
      });
      if (error) throw error;
      return (data || []) as { material_id: string; hp_material_id: string; produced_qty: number; grade_key: string }[];
    },
  });
  const producedMap = useMemo(
    // Entries reference either the R&W master id or the legacy hp_materials id — key on both
    () => new Map<string, number>(producedRows.flatMap((r) => [[r.material_id, Number(r.produced_qty || 0)], [r.hp_material_id, Number(r.produced_qty || 0)]] as [string, number][])),
    [producedRows],
  );
  const gradeKeyMap = useMemo(
    () => new Map<string, string>(producedRows.flatMap((r) => [[r.material_id, r.grade_key], [r.hp_material_id, r.grade_key]] as [string, string][])),
    [producedRows],
  );
  // null = material not mapped to a production grade (or nothing produced) → no % shown
  const producedFor = (id: string): number | null => {
    const v = producedMap.get(id);
    return v && v > 0 ? v : null;
  };
  const pctOf = (id: string, q: number): number | null => {
    const p = producedFor(id);
    return p === null ? null : (q / p) * 100;
  };
  // Overall % over mapped materials only, so numerator and base cover the same items
  const overallPct = (rows: { id: string; qty: number }[]) => {
    // Materials sharing a production grade share one production base — count it once
    let q = 0, p = 0;
    const seen = new Set<string>();
    rows.forEach((r) => {
      const pr = producedFor(r.id);
      if (pr === null) return;
      q += r.qty;
      const key = gradeKeyMap.get(r.id) || r.id;
      if (!seen.has(key)) { seen.add(key); p += pr; }
    });
    return p > 0 ? (q / p) * 100 : null;
  };

  const totalRejQty = rejections.reduce((s: number, r: any) => s + Number(r.rejected_qty || 0), 0);
  const totalRejCost = rejections.reduce((s: number, r: any) => s + Number(r.total_cost || 0), 0);
  const totalWstQty = wastages.reduce((s: number, w: any) => s + Number(w.wasted_qty || 0), 0);
  const totalWstCost = wastages.reduce((s: number, w: any) => s + Number(w.total_cost || 0), 0);
  const totalLkgQty = leakages.reduce((s: number, l: any) => s + Number(l.leaked_qty || 0), 0);
  const totalLkgCost = leakages.reduce((s: number, l: any) => s + Number(l.total_cost || 0), 0);
  const totalLoss = totalRejCost + totalWstCost + totalLkgCost;
  const lossParts = [
    { label: "Rejection", value: totalRejCost, color: "#ef4444" },
    { label: "Wastage", value: totalWstCost, color: "#f59e0b" },
    { label: "Leakage", value: totalLkgCost, color: "#6366f1" },
  ];

  // Daily trend
  const dailyTrend = useMemo(() => {
    type Day = { date: string; rejQty: number; wstCost: number; lkgQty: number; lkgCost: number };
    const map: Record<string, Day> = {};
    const day = (k: string) => (map[k] = map[k] || { date: k, rejQty: 0, wstCost: 0, lkgQty: 0, lkgCost: 0 });
    rejections.forEach((r: any) => {
      const k = r.entry_date;
      day(k);
      map[k].rejQty += Number(r.rejected_qty || 0);
    });
    wastages.forEach((w: any) => {
      const k = w.entry_date;
      day(k);
      map[k].wstCost += Number(w.total_cost || 0);
    });
    leakages.forEach((l: any) => {
      const k = l.entry_date;
      day(k);
      map[k].lkgQty += Number(l.leaked_qty || 0);
      map[k].lkgCost += Number(l.total_cost || 0);
    });
    return Object.values(map).sort((a, b) => a.date.localeCompare(b.date)).map(d => ({ ...d, date: format(new Date(d.date), "dd MMM") }));
  }, [rejections, wastages, leakages]);

  // By department
  const byDept = useMemo(() => {
    type Row = { dept: string; rejected: number; wastageCost: number; leakageQty: number; leakageCost: number };
    const map: Record<string, Row> = {};
    const row = (k: string) =>
      (map[k] = map[k] || { dept: deptMap[k] || "—", rejected: 0, wastageCost: 0, leakageQty: 0, leakageCost: 0 });
    rejections.forEach((r: any) => {
      const k = r.department_id || "none";
      row(k);
      map[k].rejected += Number(r.rejected_qty || 0);
    });
    wastages.forEach((w: any) => {
      const k = w.department_id || "none";
      row(k);
      map[k].wastageCost += Number(w.total_cost || 0);
    });
    leakages.forEach((l: any) => {
      const k = l.department_id || "none";
      row(k);
      map[k].leakageQty += Number(l.leaked_qty || 0);
      map[k].leakageCost += Number(l.total_cost || 0);
    });
    return Object.values(map);
  }, [rejections, wastages, leakages, deptMap]);

  // Top wastage materials by Rs.
  const topMaterials = useMemo(() => {
    const map: Record<string, { id: string; material: string; qty: number; cost: number }> = {};
    wastages.forEach((w: any) => {
      const k = w.material_id || "none";
      map[k] = map[k] || { id: k, material: matMap[k] || "—", qty: 0, cost: 0 };
      map[k].qty += Number(w.wasted_qty || 0);
      map[k].cost += Number(w.total_cost || 0);
    });
    return Object.values(map).sort((a, b) => b.cost - a.cost).slice(0, 10);
  }, [wastages, matMap]);

  // Top 10 by Rs. or by loss % (unmapped materials sink to the bottom in % mode)
  const sortTop = useMemo(
    () => (rows: { id: string; material: string; qty: number; cost: number }[]) =>
      [...rows]
        .sort((a, b) => {
          if (lossSort === "pct") {
            const pa = pctOf(a.id, a.qty), pb = pctOf(b.id, b.qty);
            if (pa === null && pb === null) return b.cost - a.cost;
            if (pa === null) return 1;
            if (pb === null) return -1;
            if (pb !== pa) return pb - pa;
          }
          return b.cost - a.cost;
        })
        .slice(0, 10),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lossSort, producedMap],
  );

  // Top rejection materials by Rs.
  const allRejMaterials = useMemo(() => {
    const map: Record<string, { id: string; material: string; qty: number; cost: number }> = {};
    rejections.forEach((r: any) => {
      const k = r.material_id || "none";
      map[k] = map[k] || { id: k, material: matMap[k] || "—", qty: 0, cost: 0 };
      map[k].qty += Number(r.rejected_qty || 0);
      map[k].cost += Number(r.total_cost || 0);
    });
    return Object.values(map);
  }, [rejections, matMap]);
  const topRejMaterials = useMemo(() => sortTop(allRejMaterials), [allRejMaterials, sortTop]);

  // Top leakage materials by Rs.
  const allLkgMaterials = useMemo(() => {
    const map: Record<string, { id: string; material: string; qty: number; cost: number }> = {};
    leakages.forEach((l: any) => {
      const k = l.material_id || "none";
      map[k] = map[k] || { id: k, material: matMap[k] || "—", qty: 0, cost: 0 };
      map[k].qty += Number(l.leaked_qty || 0);
      map[k].cost += Number(l.total_cost || 0);
    });
    return Object.values(map);
  }, [leakages, matMap]);
  const topLkgMaterials = useMemo(() => sortTop(allLkgMaterials), [allLkgMaterials, sortTop]);
  const overallRejPct = overallPct(allRejMaterials);
  const overallLkgPct = overallPct(allLkgMaterials);

  // ---- Grade-wise summary: one row per (grade, department), departments never merged ----
  const { data: gradeProdRows = [] } = useQuery({
    queryKey: ["an-grade-prod", fromDate, toDate, deptFilter],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("rw_production_by_grade_dept", {
        p_from: fromDate,
        p_to: toDate,
        p_department: deptFilter === "all" ? null : deptFilter,
      });
      if (error) throw error;
      return (data || []) as { grade_id: string; department_id: string; produced_qty: number }[];
    },
  });
  const { data: gradeMaps = [] } = useQuery({
    queryKey: ["an-grade-maps"],
    queryFn: async () => {
      const [{ data: mats }, { data: gr }] = await Promise.all([
        (supabase as any).from("rw_materials").select("id, hp_material_id, production_grade_id, production_conversion_factor").not("production_grade_id", "is", null),
        supabase.from("grades").select("id, name"),
      ]);
      const gName = new Map<string, string>((gr || []).map((g: any) => [g.id, g.name]));
      return (mats || []).map((m: any) => ({
        rw_id: m.id as string,
        hp_id: m.hp_material_id as string,
        grade_id: m.production_grade_id as string,
        grade: gName.get(m.production_grade_id) || "—",
        factor: Number(m.production_conversion_factor || 1),
      }));
    },
  });
  type GradeDeptRow = {
    gradeId: string; factor: number; grade: string; deptId: string; dept: string;
    produced: number | null; rej: number; lkg: number; wst: number; cost: number;
    rejPct: number | null; lkgPct: number | null;
  };
  type GradeGroup = { gradeId: string; factor: number; grade: string; rows: GradeDeptRow[]; rej: number; lkg: number; wst: number; cost: number; worstLkg: number };
  const gradeGroups = useMemo<GradeGroup[]>(() => {
    const byMat = new Map<string, (typeof gradeMaps)[number]>();
    gradeMaps.forEach((m) => { byMat.set(m.rw_id, m); byMat.set(m.hp_id, m); });
    const factorOf = new Map<string, number>(); // grade → factor (first mapped material's)
    gradeMaps.forEach((m) => { if (!factorOf.has(m.grade_id)) factorOf.set(m.grade_id, m.factor); });
    const prod = new Map<string, number>(gradeProdRows.map((r) => [`${r.grade_id}|${r.department_id}`, Number(r.produced_qty || 0)]));
    const acc = new Map<string, { gradeId: string; grade: string; deptId: string; rej: number; lkg: number; wst: number; cost: number }>();
    const add = (recs: any[], qtyKey: string, field: "rej" | "lkg" | "wst") =>
      recs.forEach((r) => {
        const m = byMat.get(r.material_id);
        if (!m) return; // material not mapped to a grade
        const dep = r.department_id || "none";
        const key = `${m.grade_id}|${dep}`;
        const a = acc.get(key) || { gradeId: m.grade_id, grade: m.grade, deptId: dep, rej: 0, lkg: 0, wst: 0, cost: 0 };
        a[field] += Number(r[qtyKey] || 0);
        a.cost += Number(r.total_cost || 0);
        acc.set(key, a);
      });
    add(rejections, "rejected_qty", "rej");
    add(leakages, "leaked_qty", "lkg");
    add(wastages, "wasted_qty", "wst");
    const groups = new Map<string, GradeGroup>();
    acc.forEach((a) => {
      const raw = prod.get(`${a.gradeId}|${a.deptId}`);
      const produced = raw && raw > 0 ? raw * (factorOf.get(a.gradeId) || 1) : null;
      const row: GradeDeptRow = {
        gradeId: a.gradeId, factor: factorOf.get(a.gradeId) || 1, grade: a.grade, deptId: a.deptId, dept: a.deptId === "none" ? "No department" : deptMap[a.deptId] || "—",
        produced, rej: a.rej, lkg: a.lkg, wst: a.wst, cost: a.cost,
        rejPct: produced && a.rej ? (a.rej / produced) * 100 : null,
        lkgPct: produced && a.lkg ? (a.lkg / produced) * 100 : null,
      };
      const g = groups.get(a.gradeId) || { gradeId: a.gradeId, factor: factorOf.get(a.gradeId) || 1, grade: a.grade, rows: [], rej: 0, lkg: 0, wst: 0, cost: 0, worstLkg: 0 };
      g.rows.push(row);
      g.rej += row.rej; g.lkg += row.lkg; g.wst += row.wst; g.cost += row.cost;
      g.worstLkg = Math.max(g.worstLkg, row.lkgPct ?? 0);
      groups.set(a.gradeId, g);
    });
    const list = Array.from(groups.values());
    list.forEach((g) => g.rows.sort((x, y) => y.cost - x.cost));
    list.sort((a, b) =>
      gradeSort === "az" ? a.grade.localeCompare(b.grade)
      : gradeSort === "pct" ? (b.worstLkg - a.worstLkg) || (b.cost - a.cost)
      : b.cost - a.cost);
    return list;
  }, [gradeMaps, gradeProdRows, rejections, leakages, wastages, deptMap, gradeSort]);
  const matGrade = useMemo(() => {
    const m = new Map<string, string>();
    gradeMaps.forEach((x) => { m.set(x.rw_id, x.grade_id); m.set(x.hp_id, x.grade_id); });
    return m;
  }, [gradeMaps]);
  const QtyLink = ({ children, kind, row, grp }: { children: React.ReactNode; kind: BreakupKind; row?: GradeDeptRow; grp?: GradeGroup }) => {
    const src = row || grp!;
    return (
      <button
        type="button"
        className="rounded px-1 text-primary underline decoration-dotted underline-offset-4 hover:bg-primary/10"
        title="Click for breakup"
        onClick={() => setBreakup({
          kind, gradeId: src.gradeId, grade: src.grade, factor: src.factor,
          deptId: row ? row.deptId : null, dept: row ? row.dept : "All departments",
        })}
      >
        {children}
      </button>
    );
  };
  const gradeTotals = useMemo(
    () => gradeGroups.reduce((t, g) => ({ rej: t.rej + g.rej, lkg: t.lkg + g.lkg, wst: t.wst + g.wst, cost: t.cost + g.cost }), { rej: 0, lkg: 0, wst: 0, cost: 0 }),
    [gradeGroups],
  );

  // Reason breakdown
  const reasonBreakdown = useMemo(() => {
    const map: Record<string, { reason: string; type: string; qty: number; cost: number; count: number }> = {};
    rejections.forEach((r: any) => {
      const k = (r.reason_id || "none") + "::r";
      map[k] = map[k] || { reason: reasonMap[r.reason_id] || "—", type: "rejection", qty: 0, cost: 0, count: 0 };
      map[k].qty += Number(r.rejected_qty || 0);
      map[k].cost += Number(r.total_cost || 0);
      map[k].count += 1;
    });
    wastages.forEach((w: any) => {
      const k = (w.reason_id || "none") + "::w";
      map[k] = map[k] || { reason: reasonMap[w.reason_id] || "—", type: "wastage", qty: 0, cost: 0, count: 0 };
      map[k].qty += Number(w.wasted_qty || 0);
      map[k].cost += Number(w.total_cost || 0);
      map[k].count += 1;
    });
    leakages.forEach((l: any) => {
      const k = (l.reason_id || "none") + "::l";
      map[k] = map[k] || { reason: reasonMap[l.reason_id] || "—", type: "leakage", qty: 0, cost: 0, count: 0 };
      map[k].qty += Number(l.leaked_qty || 0);
      map[k].cost += Number(l.total_cost || 0);
      map[k].count += 1;
    });
    return Object.values(map).sort((a, b) => b.cost - a.cost);
  }, [rejections, wastages, leakages, reasonMap]);

  const exportReport = () => {
    const matRows = (rows: { material: string; qty: number; cost: number }[], qtyLabel: string) =>
      rows.map((m: any) => {
        const prod = producedFor(m.id);
        return {
          Material: m.material,
          [qtyLabel]: m.qty,
          "Cost (Rs.)": m.cost,
          "Produced Qty": prod ?? "",
          "Loss %": prod ? Number(((m.qty / prod) * 100).toFixed(2)) : "",
        };
      });
    const detail = (rows: any[], qtyKey: string, qtyLabel: string) =>
      [...rows]
        .sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)))
        .map((r) => ({
          Date: r.entry_date,
          Shift: r.shift || "",
          Department: deptMap[r.department_id] || "",
          Material: matMap[r.material_id] || "",
          Reason: reasonMap[r.reason_id] || "",
          [qtyLabel]: Number(r[qtyKey] || 0),
          Unit: r.unit || "",
          "Unit Cost (Rs.)": Number(r.unit_cost || 0),
          "Total Cost (Rs.)": Number(r.total_cost || 0),
          ...(qtyKey === "rejected_qty" ? { Disposition: r.disposition || "" } : {}),
          Remarks: r.remarks || "",
        }));
    const matReason = (
      kind: string,
      tops: { id: string; material: string; cost: number }[],
      records: any[],
      qtyKey: string,
    ) =>
      tops.flatMap((m) => {
        const mine = records.filter((r) => (r.material_id || "none") === m.id);
        const map: Record<string, { reason: string; qty: number; cost: number; count: number }> = {};
        mine.forEach((r) => {
          const k = r.reason_id || "none";
          map[k] = map[k] || { reason: reasonMap[k] || "No reason recorded", qty: 0, cost: 0, count: 0 };
          map[k].qty += Number(r[qtyKey] || 0);
          map[k].cost += Number(r.total_cost || 0);
          map[k].count += 1;
        });
        return Object.values(map)
          .sort((a, b) => b.cost - a.cost)
          .map((x) => ({
            Type: kind,
            Material: m.material,
            Reason: x.reason,
            Entries: x.count,
            Qty: x.qty,
            "Cost (Rs.)": x.cost,
            "% of Material Cost": m.cost > 0 ? Math.round((x.cost / m.cost) * 1000) / 10 : 0,
          }));
      });
    exportRwWorkbook(`rw-analytics_${fromDate}_to_${toDate}`, [
      {
        name: "Summary",
        rows: [
          { Metric: "From", Value: fromDate },
          { Metric: "To", Value: toDate },
          { Metric: "Department", Value: deptFilter === "all" ? "All" : deptMap[deptFilter] || "" },
          { Metric: "Rejected Qty", Value: totalRejQty },
          { Metric: "Rejection Cost (Rs.)", Value: totalRejCost },
          { Metric: "Wastage Qty", Value: totalWstQty },
          { Metric: "Wastage Cost (Rs.)", Value: totalWstCost },
          { Metric: "Leakage Qty", Value: totalLkgQty },
          { Metric: "Leakage Cost (Rs.)", Value: totalLkgCost },
          { Metric: "Total R&W Loss (Rs.)", Value: totalLoss },
        ],
      },
      {
        name: "Daily Trend",
        rows: dailyTrend.map((d) => ({
          Date: d.date,
          "Rejected Qty": d.rejQty,
          "Wastage (Rs.)": d.wstCost,
          "Leakage Qty": d.lkgQty,
          "Leakage (Rs.)": d.lkgCost,
        })),
      },
      {
        name: "By Department",
        rows: byDept.map((d) => ({
          Department: d.dept,
          "Rejected Qty": d.rejected,
          "Wastage (Rs.)": d.wastageCost,
          "Leakage Qty": d.leakageQty,
          "Leakage (Rs.)": d.leakageCost,
        })),
      },
      { name: "Top Wastage Materials", rows: matRows(topMaterials, "Wasted Qty").map(({ "Produced Qty": _p, "Loss %": _l, ...r }) => r) },
      { name: "Top Rejection Materials", rows: matRows(topRejMaterials, "Rejected Qty") },
      { name: "Top Leakage Materials", rows: matRows(topLkgMaterials, "Leaked Qty") },
      {
        name: "Grade Summary",
        rows: gradeGroups.flatMap((g) =>
          g.rows.map((r) => ({
            Grade: g.grade,
            Department: r.dept,
            "Produced (pcs)": r.produced ?? "",
            "Rejected Qty": r.rej,
            "Rej %": r.rejPct === null ? "" : Number(r.rejPct.toFixed(2)),
            "Leaked Qty": r.lkg,
            "Leak %": r.lkgPct === null ? "" : Number(r.lkgPct.toFixed(2)),
            "Wasted Qty": r.wst,
            "Loss (Rs.)": r.cost,
          })),
        ),
      },
      {
        name: "Reason Breakdown",
        rows: reasonBreakdown.map((r) => ({
          Reason: r.reason,
          Type: r.type,
          Entries: r.count,
          Qty: r.qty,
          "Cost (Rs.)": r.cost,
        })),
      },
      {
        name: "Material Reason Breakdown",
        rows: [
          ...matReason("Rejection", topRejMaterials, rejections, "rejected_qty"),
          ...matReason("Wastage", topMaterials, wastages, "wasted_qty"),
          ...matReason("Leakage", topLkgMaterials, leakages, "leaked_qty"),
        ],
      },
      { name: "Rejection Entries", rows: detail(rejections, "rejected_qty", "Rejected Qty") },
      { name: "Wastage Entries", rows: detail(wastages, "wasted_qty", "Wasted Qty") },
      { name: "Leakage Entries", rows: detail(leakages, "leaked_qty", "Leaked Qty") },
    ]);
  };

  return (
    <ERPLayout>
      <div className="w-full max-w-full overflow-x-hidden space-y-4">
        <PageHeader
          title="Rejections & Wastages Analytics"
          description="Trends, top reasons and cost impact"
          icon={TrendingDown}
          iconColor="bg-amber-500 text-white"
          action={{ label: "Export Excel", onClick: exportReport, icon: Download }}
        />

        <Card>
          <CardContent className="p-3 md:p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <Label className="text-xs">Period</Label>
              <Select value={period} onValueChange={applyPeriod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="yesterday">Yesterday</SelectItem>
                  <SelectItem value="week">This Week</SelectItem>
                  <SelectItem value="month">This Month</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">From</Label>
              <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPeriod("custom"); }} />
            </div>
            <div>
              <Label className="text-xs">To</Label>
              <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPeriod("custom"); }} />
            </div>
            <div>
              <Label className="text-xs">Department</Label>
              <Select value={deptFilter} onValueChange={setDeptFilter}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  {depts.map((d: any) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <MetricCard title="Rejection % of Produced" value={overallRejPct === null ? "—" : fmtPct(overallRejPct)} icon={TrendingDown} />
          <MetricCard title="Leakage % of Produced" value={overallLkgPct === null ? "—" : fmtPct(overallLkgPct)} icon={Droplets} />
          <MetricCard title="Rejected Qty" value={totalRejQty.toLocaleString()} icon={AlertOctagon} />
          <MetricCard title="Rejection Cost" value={`Rs. ${totalRejCost.toLocaleString()}`} icon={Coins} />
          <MetricCard title="Wastage Qty" value={totalWstQty.toLocaleString()} icon={Recycle} />
          <MetricCard title="Wastage Cost" value={`Rs. ${totalWstCost.toLocaleString()}`} icon={Coins} />
          <MetricCard title="Leakage Qty" value={totalLkgQty.toLocaleString()} icon={Droplets} />
          <MetricCard title="Leakage Cost" value={`Rs. ${totalLkgCost.toLocaleString()}`} icon={Coins} />
        </div>

        <Card>
          <CardHeader className="p-3 md:p-4 pb-2 md:pb-2">
            <CardTitle className="text-base flex flex-wrap items-center gap-2">
              <Sigma className="h-4 w-4 text-muted-foreground" /> Total R&amp;W Loss
              <span className="text-xs font-normal text-muted-foreground">Rejection + Wastage + Leakage</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 md:p-4 pt-0 md:pt-0 space-y-2">
            <div className="font-display text-2xl font-semibold tabular-nums">{rs(totalLoss)}</div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {totalLoss > 0 && lossParts.map((p) => (
                <div key={p.label} style={{ width: `${(p.value / totalLoss) * 100}%`, background: p.color }} title={p.label} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {lossParts.map((p) => (
                <span key={p.label} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color }} />
                  {p.label} {rs(p.value)}
                  {totalLoss > 0 && <span>· {((p.value / totalLoss) * 100).toFixed(1)}%</span>}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4"><CardTitle className="text-base">Daily Trend</CardTitle></CardHeader>
          <CardContent className="p-3 md:p-4 pt-0">
            <div className="w-full h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={dailyTrend}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" fontSize={11} />
                  <YAxis fontSize={11} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="rejQty" name="Rejected Qty" stroke="#ef4444" />
                  <Line type="monotone" dataKey="wstCost" name="Wastage Rs." stroke="#f59e0b" />
                  <Line type="monotone" dataKey="lkgQty" name="Leakage Qty" stroke="#3b82f6" />
                  <Line type="monotone" dataKey="lkgCost" name="Leakage Rs." stroke="#6366f1" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4"><CardTitle className="text-base">By Department</CardTitle></CardHeader>
          <CardContent className="p-3 md:p-4 pt-0">
            <div className="w-full h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byDept}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="dept" fontSize={11} interval={0} angle={-15} textAnchor="end" height={50} />
                  <YAxis fontSize={11} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="rejected" name="Rejected Qty" fill="#ef4444" />
                  <Bar dataKey="wastageCost" name="Wastage Rs." fill="#f59e0b" />
                  <Bar dataKey="leakageCost" name="Leakage Rs." fill="#6366f1" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4"><CardTitle className="text-base">Top Wastage Materials (Rs.)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Material</TableHead>
                  <TableHead className="text-right">Wasted Qty</TableHead>
                  <TableHead className="text-right">Cost (Rs.)</TableHead>
                  <TableHead className="w-8" />
                </TableRow></TableHeader>
                <TableBody>
                  {topMaterials.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-6">No wastage data.</TableCell></TableRow>}
                  {topMaterials.map((m, i) => (
                    <TableRow
                      key={i}
                      tabIndex={0}
                      role="button"
                      aria-label={`Show reason breakdown for ${m.material}`}
                      className="cursor-pointer"
                      onClick={() => setSelectedMat({ kind: "wastage", id: m.id, name: m.material })}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedMat({ kind: "wastage", id: m.id, name: m.material }); } }}
                    >
                      <TableCell>{m.material}</TableCell>
                      <TableCell className="text-right">{m.qty.toLocaleString()}</TableCell>
                      <TableCell className="text-right">Rs. {m.cost.toLocaleString()}</TableCell>
                      <TableCell className="w-8 text-right"><ChevronRight className="h-4 w-4 text-muted-foreground inline" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4 flex-row items-center justify-between space-y-0"><CardTitle className="text-base">Top Rejection Materials ({lossSort === "pct" ? "% of produced" : "Rs."})</CardTitle>
            <div className="flex rounded-md border text-xs overflow-hidden">
              <button type="button" className={`px-2 py-1 ${lossSort === "cost" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setLossSort("cost")}>By Rs.</button>
              <button type="button" className={`px-2 py-1 ${lossSort === "pct" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setLossSort("pct")}>By % of produced</button>
            </div></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Material</TableHead>
                  <TableHead className="text-right">Rejected Qty</TableHead>
                  <TableHead className="text-right">Produced Qty</TableHead>
                  <TableHead className="text-right">Rejection %</TableHead>
                  <TableHead className="text-right">Cost (Rs.)</TableHead>
                  <TableHead className="w-8" />
                </TableRow></TableHeader>
                <TableBody>
                  {topRejMaterials.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">No rejection data.</TableCell></TableRow>}
                  {topRejMaterials.map((m, i) => (
                    <TableRow
                      key={i}
                      tabIndex={0}
                      role="button"
                      aria-label={`Show reason breakdown for ${m.material}`}
                      className="cursor-pointer"
                      onClick={() => setSelectedMat({ kind: "rejection", id: m.id, name: m.material })}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedMat({ kind: "rejection", id: m.id, name: m.material }); } }}
                    >
                      <TableCell>{m.material}</TableCell>
                      <TableCell className="text-right">{m.qty.toLocaleString()}</TableCell>
                      <TableCell className="text-right">{producedFor(m.id)?.toLocaleString() ?? <span title="Material not mapped to a production grade, or nothing produced in this period" className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className={`text-right ${pctOf(m.id, m.qty) === null ? "text-muted-foreground" : pctClass(pctOf(m.id, m.qty) as number)}`}>{pctOf(m.id, m.qty) === null ? "—" : fmtPct(pctOf(m.id, m.qty) as number)}</TableCell>
                      <TableCell className="text-right">Rs. {m.cost.toLocaleString()}</TableCell>
                      <TableCell className="w-8 text-right"><ChevronRight className="h-4 w-4 text-muted-foreground inline" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4 flex-row items-center justify-between space-y-0"><CardTitle className="text-base">Top Leakage Materials ({lossSort === "pct" ? "% of produced" : "Rs."})</CardTitle>
            <div className="flex rounded-md border text-xs overflow-hidden">
              <button type="button" className={`px-2 py-1 ${lossSort === "cost" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setLossSort("cost")}>By Rs.</button>
              <button type="button" className={`px-2 py-1 ${lossSort === "pct" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setLossSort("pct")}>By % of produced</button>
            </div></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Material</TableHead>
                  <TableHead className="text-right">Leaked Qty</TableHead>
                  <TableHead className="text-right">Produced Qty</TableHead>
                  <TableHead className="text-right">Leak %</TableHead>
                  <TableHead className="text-right">Cost (Rs.)</TableHead>
                  <TableHead className="w-8" />
                </TableRow></TableHeader>
                <TableBody>
                  {topLkgMaterials.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">No leakage data.</TableCell></TableRow>}
                  {topLkgMaterials.map((m, i) => (
                    <TableRow
                      key={i}
                      tabIndex={0}
                      role="button"
                      aria-label={`Show reason breakdown for ${m.material}`}
                      className="cursor-pointer"
                      onClick={() => setSelectedMat({ kind: "leakage", id: m.id, name: m.material })}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedMat({ kind: "leakage", id: m.id, name: m.material }); } }}
                    >
                      <TableCell>{m.material}</TableCell>
                      <TableCell className="text-right">{m.qty.toLocaleString()}</TableCell>
                      <TableCell className="text-right">{producedFor(m.id)?.toLocaleString() ?? <span title="Material not mapped to a production grade, or nothing produced in this period" className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className={`text-right ${pctOf(m.id, m.qty) === null ? "text-muted-foreground" : pctClass(pctOf(m.id, m.qty) as number)}`}>{pctOf(m.id, m.qty) === null ? "—" : fmtPct(pctOf(m.id, m.qty) as number)}</TableCell>
                      <TableCell className="text-right">Rs. {m.cost.toLocaleString()}</TableCell>
                      <TableCell className="w-8 text-right"><ChevronRight className="h-4 w-4 text-muted-foreground inline" /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>


        <Card>
          <CardHeader className="p-3 md:p-4 flex-row items-center justify-between space-y-0 flex-wrap gap-2">
            <CardTitle className="text-base">
              Grade-wise Loss Summary
              <span className="ml-2 text-xs font-normal text-muted-foreground">Rejection + Leakage + Wastage, one row per department</span>
            </CardTitle>
            <div className="flex rounded-md border text-xs overflow-hidden">
              {([["cost", "By Rs."], ["pct", "By Leak %"], ["az", "A–Z"]] as const).map(([k, label]) => (
                <button key={k} type="button" className={`px-2 py-1 ${gradeSort === k ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setGradeSort(k)}>{label}</button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Grade / Department</TableHead>
                  <TableHead className="text-right">Produced (pcs)</TableHead>
                  <TableHead className="text-right">Rejected</TableHead>
                  <TableHead className="text-right">Rej %</TableHead>
                  <TableHead className="text-right">Leaked</TableHead>
                  <TableHead className="text-right">Leak %</TableHead>
                  <TableHead className="text-right">Wasted</TableHead>
                  <TableHead className="text-right">Loss (Rs.)</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {gradeGroups.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-6">No loss recorded for materials mapped to a production grade.</TableCell></TableRow>
                  )}
                  {gradeGroups.map((g) => (
                    <Fragment key={g.grade}>
                      <TableRow className="bg-muted/50 font-semibold hover:bg-muted/50">
                        <TableCell>{g.grade}<span className="ml-2 text-xs font-normal text-muted-foreground">{g.rows.length} department{g.rows.length > 1 ? "s" : ""}</span></TableCell>
                        <TableCell className="text-right text-muted-foreground">—</TableCell>
                        <TableCell className="text-right">{g.rej ? <QtyLink kind="rejection" grp={g}>{g.rej.toLocaleString()}</QtyLink> : "—"}</TableCell>
                        <TableCell className="text-right text-muted-foreground">—</TableCell>
                        <TableCell className="text-right">{g.lkg ? <QtyLink kind="leakage" grp={g}>{g.lkg.toLocaleString()}</QtyLink> : "—"}</TableCell>
                        <TableCell className="text-right text-muted-foreground">—</TableCell>
                        <TableCell className="text-right">{g.wst ? <QtyLink kind="wastage" grp={g}>{g.wst.toLocaleString()}</QtyLink> : "—"}</TableCell>
                        <TableCell className="text-right">{rs(g.cost)}</TableCell>
                      </TableRow>
                      {g.rows.map((r) => (
                        <TableRow key={`${g.grade}-${r.deptId}`}>
                          <TableCell className="pl-8 font-medium">{r.dept}</TableCell>
                          <TableCell className="text-right">{r.produced === null ? <span className="text-muted-foreground" title="No production booked for this grade in this department">—</span> : <QtyLink kind="produced" row={r}>{Math.round(r.produced).toLocaleString()}</QtyLink>}</TableCell>
                          <TableCell className="text-right">{r.rej ? <QtyLink kind="rejection" row={r}>{r.rej.toLocaleString()}</QtyLink> : <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell className={`text-right ${r.rejPct === null ? "text-muted-foreground" : pctClass(r.rejPct)}`}>{r.rejPct === null ? "—" : fmtPct(r.rejPct)}</TableCell>
                          <TableCell className="text-right">{r.lkg ? <QtyLink kind="leakage" row={r}>{r.lkg.toLocaleString()}</QtyLink> : <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell className={`text-right ${r.lkgPct === null ? "text-muted-foreground" : pctClass(r.lkgPct)}`}>{r.lkgPct === null ? "—" : fmtPct(r.lkgPct)}</TableCell>
                          <TableCell className="text-right">{r.wst ? <QtyLink kind="wastage" row={r}>{r.wst.toLocaleString()}</QtyLink> : <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell className="text-right">{rs(r.cost)}</TableCell>
                        </TableRow>
                      ))}
                    </Fragment>
                  ))}
                  {gradeGroups.length > 0 && (
                    <TableRow className="font-bold border-t-2 hover:bg-transparent">
                      <TableCell>All mapped grades</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right">{gradeTotals.rej.toLocaleString()}</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right">{gradeTotals.lkg.toLocaleString()}</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right">{gradeTotals.wst.toLocaleString()}</TableCell>
                      <TableCell className="text-right">{rs(gradeTotals.cost)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            <p className="px-4 py-3 text-xs text-muted-foreground">
              Grade rows add up quantities and Rs. only, with no %, because the same ball is produced in several departments and one combined % would count production twice.
              Each department's % uses only what that department produced (bags × the conversion factor in Materials Master).
              Materials not mapped to a production grade are left out.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 md:p-4"><CardTitle className="text-base">Reason Breakdown</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Reason</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Entries</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Cost (Rs.)</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {reasonBreakdown.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">No data.</TableCell></TableRow>}
                  {reasonBreakdown.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell>{r.reason}</TableCell>
                      <TableCell className="capitalize">{r.type}</TableCell>
                      <TableCell className="text-right">{r.count}</TableCell>
                      <TableCell className="text-right">{r.qty.toLocaleString()}</TableCell>
                      <TableCell className="text-right">Rs. {r.cost.toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
      <MaterialReasonSheet
        selected={selectedMat}
        onClose={() => setSelectedMat(null)}
        records={selectedMat?.kind === "rejection" ? rejections : selectedMat?.kind === "wastage" ? wastages : leakages}
        reasonMap={reasonMap}
        deptMap={deptMap}
        dateLabel={`${fromDate} – ${toDate}${deptFilter !== "all" ? ` · ${deptMap[deptFilter] || "Department"}` : " · All departments"}`}
      />
      <GradeBreakupSheet
        selected={breakup}
        onClose={() => setBreakup(null)}
        onSelect={setBreakup}
        records={{ rejection: rejections, leakage: leakages, wastage: wastages }}
        matGrade={matGrade}
        matMap={matMap}
        deptMap={deptMap}
        reasonMap={reasonMap}
        fromDate={fromDate}
        toDate={toDate}
        dateLabel={`${fromDate} – ${toDate}${deptFilter !== "all" ? ` · ${deptMap[deptFilter] || "Department"}` : " · All departments"}`}
      />
    </ERPLayout>
  );
}
