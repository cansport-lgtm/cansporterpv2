import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";

export type BreakupKind = "rejection" | "leakage" | "wastage" | "produced";

export interface GradeBreakupSelection {
  kind: BreakupKind;
  gradeId: string;
  grade: string;
  /** Department id ("none" when the loss has no department). null = grade header row → split by department. */
  deptId: string | null;
  dept: string;
  /** pcs per production unit (bags × factor) for this grade */
  factor: number;
}

const CFG: Record<Exclude<BreakupKind, "produced">, { label: string; qtyField: string; pctLabel: string; bar: string }> = {
  rejection: { label: "Rejected", qtyField: "rejected_qty", pctLabel: "Rej %", bar: "bg-red-500" },
  leakage: { label: "Leaked", qtyField: "leaked_qty", pctLabel: "Leak %", bar: "bg-indigo-500" },
  wastage: { label: "Wasted", qtyField: "wasted_qty", pctLabel: "Waste %", bar: "bg-amber-500" },
};

const n0 = (n: number) => Math.round(n).toLocaleString();
const n1 = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const day = (d: string) => format(parseISO(d), "dd MMM yyyy");
const pctClass = (p: number) => (p >= 5 ? "text-red-600 font-semibold" : p >= 2 ? "text-amber-600 font-semibold" : "text-green-700");

interface Props {
  selected: GradeBreakupSelection | null;
  onClose: () => void;
  onSelect: (s: GradeBreakupSelection) => void;
  records: { rejection: any[]; leakage: any[]; wastage: any[] };
  /** material id (R&W master id or legacy hp id) → production grade id */
  matGrade: Map<string, string>;
  matMap: Record<string, string>;
  deptMap: Record<string, string>;
  reasonMap: Record<string, string>;
  fromDate: string;
  toDate: string;
  dateLabel: string;
}

export function GradeBreakupSheet({ selected, onClose, onSelect, records, matGrade, matMap, deptMap, reasonMap, fromDate, toDate, dateLabel }: Props) {
  const [tab, setTab] = useState<"material" | "reason" | "day">("material");

  const isProduced = selected?.kind === "produced";
  const lossKind = selected && selected.kind !== "produced" ? selected.kind : null;
  const cfg = lossKind ? CFG[lossKind] : CFG.leakage;

  // Production entries for this grade (+department) in the period
  const { data: prodEntries = [], isLoading: prodLoading } = useQuery({
    queryKey: ["grade-breakup-prod", selected?.gradeId, selected?.deptId, fromDate, toDate],
    enabled: !!selected && selected.deptId !== null,
    queryFn: async () => {
      let q = supabase
        .from("production_entries")
        .select("id, entry_date, shift, quantity_produced")
        .eq("grade_id", selected!.gradeId)
        .gte("entry_date", fromDate)
        .lte("entry_date", toDate)
        .order("entry_date", { ascending: false });
      if (selected!.deptId && selected!.deptId !== "none") q = q.eq("department_id", selected!.deptId);
      const { data, error } = await q;
      if (error) throw error;
      return (data || []) as { id: string; entry_date: string; shift: string; quantity_produced: number }[];
    },
  });

  const prodByDay = useMemo(() => {
    const m = new Map<string, number>();
    prodEntries.forEach((e) => m.set(e.entry_date, (m.get(e.entry_date) || 0) + Number(e.quantity_produced || 0)));
    return m;
  }, [prodEntries]);

  // Loss records of the clicked kind that belong to this grade (and department)
  const mine = useMemo(() => {
    if (!selected || !lossKind) return [];
    return records[lossKind].filter(
      (r) =>
        matGrade.get(r.material_id) === selected.gradeId &&
        (selected.deptId === null || (r.department_id || "none") === selected.deptId),
    );
  }, [selected, lossKind, records, matGrade]);

  const totalQty = mine.reduce((s, r) => s + Number(r[cfg.qtyField] || 0), 0);
  const totalCost = mine.reduce((s, r) => s + Number(r.total_cost || 0), 0);
  const producedPcs = prodEntries.reduce((s, e) => s + Number(e.quantity_produced || 0), 0) * (selected?.factor || 1);

  type Row = { key: string; name: string; qty: number; cost: number; count: number };
  const group = (keyFn: (r: any) => string, nameFn: (k: string) => string): Row[] => {
    const m: Record<string, Row> = {};
    mine.forEach((r) => {
      const k = keyFn(r);
      m[k] = m[k] || { key: k, name: nameFn(k), qty: 0, cost: 0, count: 0 };
      m[k].qty += Number(r[cfg.qtyField] || 0);
      m[k].cost += Number(r.total_cost || 0);
      m[k].count += 1;
    });
    return Object.values(m);
  };

  const rows = useMemo<Row[]>(() => {
    if (!selected || !lossKind) return [];
    if (selected.deptId === null)
      return group((r) => r.department_id || "none", (k) => (k === "none" ? "No department" : deptMap[k] || k));
    if (tab === "reason") return group((r) => r.reason_id || "none", (k) => reasonMap[k] || "No reason recorded");
    if (tab === "day") return group((r) => r.entry_date, (k) => k).sort((a, b) => b.key.localeCompare(a.key));
    return group((r) => r.material_id || "none", (k) => matMap[k] || "—");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, tab, selected, lossKind, matMap, deptMap, reasonMap]);
  const sorted = tab === "day" && selected?.deptId !== null ? rows : [...rows].sort((a, b) => b.qty - a.qty || b.cost - a.cost);

  const lossDays = useMemo(() => (tab === "day" ? rows : group((r) => r.entry_date, (k) => k)), [rows, tab, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const daysNoProd = selected?.deptId !== null && lossKind ? lossDays.filter((d) => !prodByDay.has(d.key)).length : 0;

  const overallPct = producedPcs > 0 && lossKind ? (totalQty / producedPcs) * 100 : null;
  const title = selected ? `${selected.grade}${selected.deptId !== null ? ` · ${selected.dept}` : ""}` : "";

  // Produced sheet: per entry, with what was lost that day (same grade + department)
  const lossByDay = useMemo(() => {
    const out: Record<string, { rej: number; lkg: number; wst: number }> = {};
    if (!selected || !isProduced) return out;
    (["rejection", "leakage", "wastage"] as const).forEach((k) => {
      const f = k === "rejection" ? "rej" : k === "leakage" ? "lkg" : "wst";
      records[k].forEach((r) => {
        if (matGrade.get(r.material_id) !== selected.gradeId) return;
        if (selected.deptId && selected.deptId !== "none" && r.department_id !== selected.deptId) return;
        out[r.entry_date] = out[r.entry_date] || { rej: 0, lkg: 0, wst: 0 };
        out[r.entry_date][f] += Number(r[CFG[k].qtyField] || 0);
      });
    });
    return out;
  }, [selected, isProduced, records, matGrade]);

  const handleClose = (o: boolean) => { if (!o) { onClose(); setTab("material"); } };

  return (
    <Sheet open={!!selected} onOpenChange={handleClose}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        {selected && (
          <>
            <SheetHeader className="text-left">
              <span className="text-xs font-semibold text-muted-foreground">
                {isProduced ? "Produced" : selected.deptId === null ? `${cfg.label}, all departments` : cfg.label}
              </span>
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{dateLabel}</SheetDescription>
            </SheetHeader>

            {isProduced ? (
              <>
                <div className="grid grid-cols-3 gap-2 mt-4">
                  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">Bags</div><div className="text-lg font-semibold">{n1(prodEntries.reduce((s, e) => s + Number(e.quantity_produced || 0), 0))}</div></div>
                  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">Pcs per bag</div><div className="text-lg font-semibold">{n1(selected.factor)}</div></div>
                  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">Produced (pcs)</div><div className="text-lg font-semibold">{n0(producedPcs)}</div></div>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">From Production → Daily Entry · {prodEntries.length} {prodEntries.length === 1 ? "entry" : "entries"}</p>
                <Table className="mt-2">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Shift</TableHead>
                      <TableHead className="text-right">Bags</TableHead>
                      <TableHead className="text-right">Pcs</TableHead>
                      <TableHead className="text-right">Rejected</TableHead>
                      <TableHead className="text-right">Leaked</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {prodLoading && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">Loading…</TableCell></TableRow>}
                    {!prodLoading && prodEntries.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">No production entries.</TableCell></TableRow>}
                    {prodEntries.map((e, i) => {
                      const first = i === 0 || prodEntries[i - 1].entry_date !== e.entry_date;
                      const l = first ? lossByDay[e.entry_date] : undefined;
                      return (
                        <TableRow key={e.id}>
                          <TableCell>{day(e.entry_date)}</TableCell>
                          <TableCell>{e.shift}</TableCell>
                          <TableCell className="text-right">{n1(Number(e.quantity_produced))}</TableCell>
                          <TableCell className="text-right">{n0(Number(e.quantity_produced) * selected.factor)}</TableCell>
                          <TableCell className="text-right">{l?.rej ? n0(l.rej) : <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell className="text-right">{l?.lkg ? n0(l.lkg) : <span className="text-muted-foreground">—</span>}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <p className="mt-3 text-xs text-muted-foreground">
                  Rejected / Leaked show the day's total for this grade and department (shown on the first entry of each day). The pcs-per-bag factor comes from Materials Master.
                </p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">{cfg.label}</div><div className="text-lg font-semibold">{n0(totalQty)}</div></div>
                  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">Cost</div><div className="text-lg font-semibold">Rs. {n0(totalCost)}</div></div>
                  {selected.deptId !== null && (
                    <>
                      <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">{cfg.pctLabel} of produced</div><div className={`text-lg font-semibold ${overallPct === null ? "" : pctClass(overallPct)}`}>{overallPct === null ? "—" : `${overallPct.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`}</div></div>
                      <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">Produced (pcs)</div><div className="text-lg font-semibold">{producedPcs > 0 ? n0(producedPcs) : "—"}</div></div>
                    </>
                  )}
                </div>

                {selected.deptId !== null && (
                  <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mt-4">
                    <TabsList>
                      <TabsTrigger value="material">By material</TabsTrigger>
                      <TabsTrigger value="reason">By reason</TabsTrigger>
                      <TabsTrigger value="day">By day</TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}

                <Table className="mt-2">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{selected.deptId === null ? "Department" : tab === "material" ? "Material" : tab === "reason" ? "Reason" : "Date"}</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      {selected.deptId !== null && tab === "day"
                        ? <><TableHead className="text-right">Produced that day</TableHead><TableHead className="text-right">{cfg.pctLabel}</TableHead></>
                        : <TableHead className="text-right">Share</TableHead>}
                      <TableHead className="text-right">Rs.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sorted.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-6">No data.</TableCell></TableRow>}
                    {sorted.map((r) => {
                      const share = totalQty > 0 ? (r.qty / totalQty) * 100 : 0;
                      const pp = prodByDay.get(r.key);
                      const dayPcs = pp ? pp * selected.factor : 0;
                      const clickable = selected.deptId === null;
                      return (
                        <TableRow
                          key={r.key}
                          className={clickable ? "cursor-pointer" : undefined}
                          onClick={clickable ? () => onSelect({ ...selected, deptId: r.key, dept: r.name }) : undefined}
                        >
                          <TableCell>
                            <div className={`font-medium ${clickable ? "text-primary" : ""}`}>{tab === "day" && selected.deptId !== null ? day(r.name) : r.name}</div>
                            <div className="text-xs text-muted-foreground">{r.count} {r.count === 1 ? "entry" : "entries"}</div>
                            {!(selected.deptId !== null && tab === "day") && (
                              <div className="mt-1.5 h-1.5 w-full rounded bg-muted"><div className={`h-1.5 rounded ${cfg.bar}`} style={{ width: `${share}%` }} /></div>
                            )}
                          </TableCell>
                          <TableCell className="text-right align-top">{n0(r.qty)}</TableCell>
                          {selected.deptId !== null && tab === "day" ? (
                            <>
                              <TableCell className="text-right align-top">{pp ? n0(dayPcs) : <span className="text-xs text-amber-600">no production entry</span>}</TableCell>
                              <TableCell className="text-right align-top">{pp ? `${((r.qty / dayPcs) * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : "—"}</TableCell>
                            </>
                          ) : (
                            <TableCell className="text-right align-top font-semibold">{share.toFixed(1)}%</TableCell>
                          )}
                          <TableCell className="text-right align-top">{n0(r.cost)}</TableCell>
                        </TableRow>
                      );
                    })}
                    {sorted.length > 0 && (
                      <TableRow className="font-bold hover:bg-transparent">
                        <TableCell>Total</TableCell>
                        <TableCell className="text-right">{n0(totalQty)}</TableCell>
                        {selected.deptId !== null && tab === "day" ? <><TableCell /><TableCell /></> : <TableCell />}
                        <TableCell className="text-right">{n0(totalCost)}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>

                {selected.deptId === null && (
                  <p className="mt-3 text-xs text-muted-foreground">Departments stay separate, so there is no combined %. Click a department to see its material, reason and day breakup.</p>
                )}
                {selected.deptId !== null && tab === "day" && daysNoProd > 0 && (
                  <div className="mt-3 rounded-md bg-amber-50 p-3 text-xs text-amber-900">
                    {daysNoProd} of {lossDays.length} days with {cfg.label.toLowerCase()} qty have <strong>no {selected.dept} production entry</strong> for grade {selected.grade}, so they can't be compared with that day's output. Totals still match the table.
                  </div>
                )}
              </>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
