import { useMemo, useState } from "react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { differenceInCalendarDays, endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { AlertTriangle, Download, Printer } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";

const num = (v: unknown) => Number(v) || 0;
const fmt = (v: number) => v.toFixed(2);

export default function StockLedgerPage() {
  const { hasRole } = useAuth();
  const isSuperAdmin = hasRole("super_admin");
  const [materialId, setMaterialId] = useState("");
  const [matSearch, setMatSearch] = useState("");
  const [from, setFrom] = useState(format(startOfMonth(new Date()), "yyyy-MM-dd"));
  const [to, setTo] = useState(format(new Date(), "yyyy-MM-dd"));

  const { data: materials } = useQuery({
    queryKey: ["ledger-materials"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consumption_raw_materials")
        .select("id, code, name, unit, closing_frequency, cost_value")
        .eq("is_active", true)
        .order("code");
      if (error) throw error;
      return data || [];
    },
  });

  const material = materials?.find((m) => m.id === materialId);
  const filteredMaterials = useMemo(() => {
    const s = matSearch.trim().toLowerCase();
    return (materials || []).filter((m) => !s || `${m.code} ${m.name}`.toLowerCase().includes(s));
  }, [materials, matSearch]);

  // One extra row before the range start, only to check opening continuity.
  const { data: rows, isLoading } = useQuery({
    queryKey: ["ledger-rows", materialId, from, to],
    enabled: !!materialId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consumption_stock_closing")
        .select(
          `closing_date, opening_quantity, receipt_quantity, closing_quantity, actual_consumption, created_at, updated_at,
           creator:app_users!consumption_stock_closing_created_by_fkey(full_name),
           editor:app_users!consumption_stock_closing_updated_by_fkey(full_name)`,
        )
        .eq("raw_material_id", materialId)
        .lte("closing_date", to)
        .order("closing_date", { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data || []).reverse();
    },
  });

  const ledger = useMemo(() => {
    const all = rows || [];
    const out = all.map((r: any, i: number) => {
      const prev = i > 0 ? all[i - 1] : null;
      const opening = num(r.opening_quantity);
      const receipts = num(r.receipt_quantity);
      const closing = num(r.closing_quantity);
      const gapDays = prev ? differenceInCalendarDays(new Date(r.closing_date), new Date(prev.closing_date)) : 0;
      const flags: string[] = [];
      if (prev && Math.abs(num(prev.closing_quantity) - opening) > 0.0001)
        flags.push(`Opening ≠ previous closing (${fmt(num(prev.closing_quantity))})`);
      if (receipts > 0 && Math.abs(closing - opening) < 0.0001) flags.push("Closing equals opening with receipts");
      if (opening + receipts - closing < -0.0001) flags.push("Negative issue");
      return { ...r, opening, receipts, closing, issue: num(r.actual_consumption), gapDays, flags };
    });
    return out.filter((r) => r.closing_date >= from);
  }, [rows, from]);

  const isWeekly = material?.closing_frequency === "weekly";
  const totals = ledger.reduce(
    (a, r) => ({ receipts: a.receipts + r.receipts, issue: a.issue + r.issue }),
    { receipts: 0, issue: 0 },
  );

  const setRange = (kind: "this" | "last") => {
    const base = kind === "this" ? new Date() : subMonths(new Date(), 1);
    setFrom(format(startOfMonth(base), "yyyy-MM-dd"));
    setTo(format(kind === "this" ? new Date() : endOfMonth(base), "yyyy-MM-dd"));
  };

  const exportCsv = () => {
    if (!material) return;
    const head = ["Date", "Opening", "Receipts", "Issue", "Closing", "Entered by", "Last edited by", "Flags"];
    const lines = ledger.map((r) =>
      [r.closing_date, fmt(r.opening), fmt(r.receipts), fmt(r.issue), fmt(r.closing), r.creator?.full_name || "", r.editor?.full_name || "", r.flags.join("; ")]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ledger-${material.code}-${from}-to-${to}.csv`;
    a.click();
  };

  return (
    <ERPLayout>
      <div className="space-y-6">
        <div className="page-header print:hidden">
          <div>
            <h1 className="page-title">Stock Ledger</h1>
            <p className="page-description">Item-wise ledger: opening, receipts, issue and closing per day</p>
          </div>
        </div>

        <Card className="print:hidden">
          <CardContent className="pt-6 grid gap-4 md:grid-cols-4">
            <div className="space-y-2 md:col-span-2">
              <label className="text-sm font-medium">Material</label>
              <Input placeholder="Search by code or name" value={matSearch} onChange={(e) => setMatSearch(e.target.value)} />
              <select
                className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                value={materialId}
                onChange={(e) => setMaterialId(e.target.value)}
              >
                <option value="">Select a material…</option>
                {filteredMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} · {m.name} ({m.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">From</label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">To</label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              <div className="flex gap-2 pt-1">
                <Button size="sm" variant="outline" onClick={() => setRange("this")}>This month</Button>
                <Button size="sm" variant="outline" onClick={() => setRange("last")}>Last month</Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {!material ? (
          <p className="text-center text-muted-foreground py-12">Select a material to see its ledger.</p>
        ) : (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>
                {material.code} · {material.name}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  ({material.unit}) {format(new Date(from), "dd MMM yyyy")} – {format(new Date(to), "dd MMM yyyy")}
                </span>
              </CardTitle>
              <div className="flex gap-2 print:hidden">
                <Button size="sm" variant="outline" onClick={exportCsv}>
                  <Download className="h-4 w-4 mr-1" /> CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="h-4 w-4 mr-1" /> Print
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {isWeekly && (
                <p className="text-sm text-muted-foreground mb-3">
                  Weekly material: rows appear on closing days only, and each issue covers the whole period since the previous closing.
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Opening</TableHead>
                    <TableHead className="text-right">Receipts (In)</TableHead>
                    <TableHead className="text-right">Issue (Out)</TableHead>
                    <TableHead className="text-right">Closing</TableHead>
                    {isSuperAdmin && <TableHead className="text-right">Issue value</TableHead>}
                    <TableHead>Entered by</TableHead>
                    <TableHead>Last edited by</TableHead>
                    <TableHead>Checks</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow><TableCell colSpan={9} className="text-center">Loading...</TableCell></TableRow>
                  ) : ledger.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center text-muted-foreground">No closing entries in this range.</TableCell>
                    </TableRow>
                  ) : (
                    ledger.map((r) => (
                      <TableRow key={r.closing_date} className={cn(r.flags.length > 0 && "bg-amber-500/10")}>
                        <TableCell className="whitespace-nowrap">
                          {format(new Date(r.closing_date), "dd MMM yyyy")}
                          {!isWeekly && r.gapDays > 1 && (
                            <div className="text-xs text-amber-700">{r.gapDays - 1} day(s) not posted before this; issue covers {r.gapDays} days</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{fmt(r.opening)}</TableCell>
                        <TableCell className="text-right">{r.receipts > 0 ? fmt(r.receipts) : "—"}</TableCell>
                        <TableCell className="text-right font-semibold">{fmt(r.issue)}</TableCell>
                        <TableCell className="text-right">{fmt(r.closing)}</TableCell>
                        {isSuperAdmin && (
                          <TableCell className="text-right">{fmt(r.issue * num(material.cost_value))}</TableCell>
                        )}
                        <TableCell className="text-sm">
                          {r.creator?.full_name || "—"}
                          <div className="text-xs text-muted-foreground">{format(new Date(r.created_at), "dd MMM, HH:mm")}</div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.editor?.full_name || "—"}
                          {r.editor && <div className="text-xs text-muted-foreground">{format(new Date(r.updated_at), "dd MMM, HH:mm")}</div>}
                        </TableCell>
                        <TableCell className="text-xs text-amber-700">
                          {r.flags.map((f: string) => (
                            <div key={f} className="flex items-start gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{f}</div>
                          ))}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
                {ledger.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 font-semibold bg-muted/50">
                      <td className="py-2 px-4">Total</td>
                      <td className="py-2 px-4 text-right">{fmt(ledger[0].opening)}</td>
                      <td className="py-2 px-4 text-right">{fmt(totals.receipts)}</td>
                      <td className="py-2 px-4 text-right">{fmt(totals.issue)}</td>
                      <td className="py-2 px-4 text-right">{fmt(ledger[ledger.length - 1].closing)}</td>
                      <td colSpan={isSuperAdmin ? 4 : 3}></td>
                    </tr>
                  </tfoot>
                )}
              </Table>
            </CardContent>
          </Card>
        )}
      </div>
    </ERPLayout>
  );
}
