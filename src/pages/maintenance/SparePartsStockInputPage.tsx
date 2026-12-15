import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { eachMonthOfInterval, format, parseISO, startOfMonth } from "date-fns";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, PackagePlus, Printer, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { StockInDialog } from "@/components/maintenance/StockInDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

const PAGE = 1000;

interface RegisterRecord {
  row_id: string | null;
  entry_date: string | null;
  spare_part_id: string | null;
  quantity: number | null;
  unit_cost: number | null;
  supplier: string | null;
  invoice_no: string | null;
  po_number: string | null;
  grn_number: string | null;
  source: string | null;
  reference: string | null;
  remarks: string | null;
}

interface PartRecord {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit_of_measure: string | null;
}

interface Line {
  id: string;
  date: string;
  partId: string;
  code: string;
  name: string;
  category: string;
  uom: string;
  qty: number;
  cost: number | null;
  value: number;
  supplier: string;
  refs: string; // invoice / PO / GRN / entry no, joined
  source: string;
  remarks: string;
  deletable: boolean;
}

type ViewMode = "date" | "month" | "part";

const SOURCE_META: Record<string, { label: string; style: string }> = {
  purchase: { label: "Purchase", style: "bg-green-100 text-green-800" },
  gate_pass_return: { label: "Gate pass return", style: "bg-indigo-100 text-indigo-800" },
  opening_balance: { label: "Opening balance*", style: "bg-muted text-muted-foreground" },
  adjustment: { label: "Adjustment", style: "bg-amber-100 text-amber-800" },
};

const money = (n: number) => n.toLocaleString("en-PK", { maximumFractionDigits: 0 });
const fmtDate = (d: string) => format(parseISO(d), "dd MMM yyyy");

async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

function SourcePill({ source }: { source: string }) {
  const m = SOURCE_META[source] ?? { label: source, style: "bg-muted text-muted-foreground" };
  return <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", m.style)}>{m.label}</span>;
}

export default function SparePartsStockInputPage() {
  const { hasRole } = useAuth();
  const canManage = hasRole("super_admin") || hasRole("maintenance_manager") || hasRole("manager");
  const isMobile = useIsMobile();

  const [loading, setLoading] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [category, setCategory] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [source, setSource] = useState("all");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<ViewMode>("date");
  const [newestFirst, setNewestFirst] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Line | null>(null);
  const [fromTouched, setFromTouched] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, parts] = await Promise.all([
        fetchAll<RegisterRecord>((f, t) =>
          supabase.from("spare_part_stock_in_register").select("*").order("row_id").range(f, t),
        ),
        fetchAll<PartRecord>((f, t) =>
          supabase.from("spare_parts").select("id, code, name, category, unit_of_measure").order("id").range(f, t),
        ),
      ]);
      const byId = new Map(parts.map((p) => [p.id, p]));
      const built: Line[] = [];
      for (const r of rows) {
        if (!r.row_id || !r.entry_date || !r.spare_part_id) continue;
        const p = byId.get(r.spare_part_id);
        const qty = Number(r.quantity ?? 0);
        const cost = r.unit_cost === null ? null : Number(r.unit_cost);
        built.push({
          id: r.row_id,
          date: r.entry_date,
          partId: r.spare_part_id,
          code: p?.code ?? "?",
          name: p?.name ?? "Unknown part",
          category: p?.category || "Uncategorised",
          uom: p?.unit_of_measure ?? "",
          qty,
          cost,
          value: qty * (cost ?? 0),
          supplier: r.supplier ?? "",
          refs: [r.invoice_no && `Inv ${r.invoice_no}`, r.po_number && `PO ${r.po_number}`, r.grn_number && `GRN ${r.grn_number}`, r.reference]
            .filter(Boolean)
            .join(" · "),
          source: r.source ?? "purchase",
          remarks: r.remarks ?? "",
          deletable: r.row_id.startsWith("si:"),
        });
      }
      setLines(built);
    } catch (e) {
      console.error("Error loading stock input register:", e);
      toast.error("Failed to load stock input register");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const firstDate = useMemo(() => lines.reduce((m, l) => (!m || l.date < m ? l.date : m), ""), [lines]);
  // "From start": until the user picks a date, the range begins at the first entry.
  const effFrom = fromTouched ? from : firstDate;

  const categories = useMemo(() => [...new Set(lines.map((l) => l.category))].sort(), [lines]);
  const suppliers = useMemo(() => [...new Set(lines.map((l) => l.supplier).filter(Boolean))].sort(), [lines]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((l) => {
      if (effFrom && l.date < effFrom) return false;
      if (to && l.date > to) return false;
      if (category !== "all" && l.category !== category) return false;
      if (supplier !== "all" && l.supplier !== supplier) return false;
      if (source !== "all" && l.source !== source) return false;
      if (q && !`${l.code} ${l.name} ${l.refs} ${l.supplier}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lines, effFrom, to, category, supplier, source, search]);

  // Date groups (newest or oldest first)
  const byDate = useMemo(() => {
    const m = new Map<string, Line[]>();
    for (const l of visible) m.set(l.date, [...(m.get(l.date) ?? []), l]);
    const dates = [...m.keys()].sort();
    if (newestFirst) dates.reverse();
    return dates.map((d) => {
      const items = m.get(d)!.sort((a, b) => a.code.localeCompare(b.code));
      return { date: d, items, qty: items.reduce((s, i) => s + i.qty, 0), value: items.reduce((s, i) => s + i.value, 0) };
    });
  }, [visible, newestFirst]);

  const byMonth = useMemo(() => {
    if (visible.length === 0) return [];
    const dates = visible.map((l) => l.date).sort();
    const months = eachMonthOfInterval({ start: startOfMonth(parseISO(dates[0])), end: parseISO(dates[dates.length - 1]) });
    const rows = months.map((m) => ({ key: format(m, "yyyy-MM"), label: format(m, "MMM yyyy"), short: format(m, "MMM yy"), lines: 0, qty: 0, value: 0, days: new Set<string>() }));
    const idx = new Map(rows.map((r, i) => [r.key, i]));
    for (const l of visible) {
      const r = rows[idx.get(l.date.slice(0, 7))!];
      r.lines += 1; r.qty += l.qty; r.value += l.value; r.days.add(l.date);
    }
    return rows;
  }, [visible]);

  const byPart = useMemo(() => {
    const m = new Map<string, { id: string; code: string; name: string; category: string; uom: string; lines: number; qty: number; value: number; last: string }>();
    for (const l of visible) {
      const r = m.get(l.partId) ?? { id: l.partId, code: l.code, name: l.name, category: l.category, uom: l.uom, lines: 0, qty: 0, value: 0, last: "" };
      r.lines += 1; r.qty += l.qty; r.value += l.value; if (l.date > r.last) r.last = l.date;
      m.set(l.partId, r);
    }
    return [...m.values()].sort((a, b) => b.value - a.value);
  }, [visible]);

  const totals = useMemo(() => {
    const value = visible.reduce((s, l) => s + l.value, 0);
    const qty = visible.reduce((s, l) => s + l.qty, 0);
    const best = byDate.reduce<{ date: string; value: number } | null>((b, d) => (!b || d.value > b.value ? { date: d.date, value: d.value } : b), null);
    return { value, qty, dates: byDate.length, parts: new Set(visible.map((l) => l.partId)).size, best };
  }, [visible, byDate]);

  const exportExcel = () => {
    const data = [...visible]
      .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code))
      .map((l) => ({
        Date: l.date, Code: l.code, Part: l.name, Category: l.category, Quantity: l.qty, UOM: l.uom,
        "Unit Cost": l.cost ?? "", Value: l.value, Supplier: l.supplier, Reference: l.refs,
        Source: SOURCE_META[l.source]?.label ?? l.source, Remarks: l.remarks,
      }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Stock Input");
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(byMonth.map((m) => ({ Month: m.label, Lines: m.lines, Quantity: m.qty, Value: m.value }))),
      "By Month",
    );
    XLSX.writeFile(wb, `spare-parts-stock-input-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      const { error } = await supabase.from("spare_part_stock_in").delete().eq("id", deleting.id.slice(3));
      if (error) throw error;
      toast.success("Entry deleted and stock reversed");
      setDeleting(null);
      load();
    } catch (e) {
      console.error("Error deleting stock entry:", e);
      toast.error(e instanceof Error ? e.message : "Failed to delete entry");
    }
  };

  const DeleteBtn = ({ l }: { l: Line }) =>
    canManage && l.deletable ? (
      <Button variant="ghost" size="icon" className="h-7 w-7 print:hidden" title="Delete entry" onClick={() => setDeleting(l)}>
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
    ) : null;

  const chartData = byMonth.map((m) => ({ month: m.short, value: m.value }));

  return (
    <ERPLayout>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 print:hidden">
        <PageHeader title="Spare Parts Stock Input Register" description="Stock received, date-wise — issues and consumption are excluded" />
        <div className="flex flex-wrap gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
          {canManage && <Button onClick={() => setDialogOpen(true)}><PackagePlus className="h-4 w-4 mr-2" />Stock In</Button>}
          <Button variant="outline" onClick={exportExcel} disabled={!visible.length}><Download className="h-4 w-4 mr-2" />Export Excel</Button>
          <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 mb-4">
        <Card className="col-span-2 md:col-span-1 bg-gradient-to-br from-indigo-500/10 to-violet-500/5 border-indigo-500/20">
          <CardContent className="p-3 sm:p-4">
            <p className="text-xs text-muted-foreground">Total stock input value</p>
            <p className="text-xl sm:text-2xl font-bold mt-1">Rs {money(totals.value)}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{effFrom ? fmtDate(effFrom) : "—"} – {to ? fmtDate(to) : "today"}</p>
          </CardContent>
        </Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Units received</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">{money(totals.qty)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{visible.length} lines · {totals.dates} dates</p>
        </CardContent></Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Parts received</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">{totals.parts}</p>
          <p className="text-xs text-muted-foreground mt-0.5">distinct spare parts</p>
        </CardContent></Card>
        <Card className="col-span-2 md:col-span-1 min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Largest single day</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">Rs {money(totals.best?.value ?? 0)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{totals.best ? fmtDate(totals.best.date) : "—"}</p>
        </CardContent></Card>
      </div>

      <Card className="mb-4 print:hidden">
        <CardHeader className="pb-2"><CardTitle className="text-base font-medium">Stock input value by month <span className="text-xs text-muted-foreground font-normal">(Rs)</span></CardTitle></CardHeader>
        <CardContent>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 11 }} width={48} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                <Tooltip formatter={(v: number) => [`Rs ${money(v)}`, "Input value"]} />
                <Bar dataKey="value" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mb-3 print:hidden">
        <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
          <span className="text-xs text-muted-foreground">From</span>
          <Input type="date" className="w-full sm:w-40" value={effFrom} max={to || undefined}
            onChange={(e) => { setFrom(e.target.value); setFromTouched(true); }} />
          <span className="text-xs text-muted-foreground">To</span>
          <Input type="date" className="w-full sm:w-40" value={to} min={effFrom || undefined} onChange={(e) => setTo(e.target.value)} />
        </div>
        <FilterSelect value={category} onChange={setCategory} label="Category" options={categories.map((c) => [c, c])} />
        <FilterSelect value={supplier} onChange={setSupplier} label="Supplier" options={suppliers.map((c) => [c, c])} />
        <FilterSelect value={source} onChange={setSource} label="Source" options={Object.entries(SOURCE_META).map(([k, v]) => [k, v.label])} />
        <div className="relative col-span-2 sm:col-span-1 sm:w-56">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Part / ref / supplier…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3 print:hidden">
        {(["date", "month", "part"] as ViewMode[]).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={cn("rounded-full border px-3 py-1.5 sm:py-1 text-xs bg-card", view === v && "bg-indigo-50 border-indigo-500 text-indigo-700 font-semibold")}>
            {v === "date" ? "Date-wise" : v === "month" ? "Month-wise" : "Part-wise"}
          </button>
        ))}
        {view === "date" && (
          <Button variant="ghost" size="sm" className="ml-auto text-xs" onClick={() => setNewestFirst((x) => !x)}>
            {newestFirst ? "Newest first ↓" : "Oldest first ↑"}
          </Button>
        )}
      </div>

      {loading && <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">Loading…</div>}
      {!loading && visible.length === 0 && (
        <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">No stock input in this range</div>
      )}

      {!loading && visible.length > 0 && view === "date" && (isMobile ? (
        <div className="space-y-4">
          {byDate.map((g) => (
            <div key={g.date}>
              <div className="flex items-center justify-between rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2 text-sm">
                <b>{fmtDate(g.date)}</b>
                <span className="text-xs text-muted-foreground">{g.qty} units · <b className="text-foreground">Rs {money(g.value)}</b></span>
              </div>
              <div className="space-y-2 mt-2">
                {g.items.map((l) => (
                  <div key={l.id} className="rounded-xl border bg-card p-3 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-muted-foreground font-mono">{l.code}</div>
                        <div className="font-semibold break-words">{l.name}</div>
                      </div>
                      <SourcePill source={l.source} />
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                      <Metric label="Qty in" value={<>{l.qty} <span className="text-xs text-muted-foreground">{l.uom}</span></>} />
                      <Metric label="Unit cost" value={l.cost === null ? "-" : money(l.cost)} />
                      <Metric label="Value" value={<b>{money(l.value)}</b>} />
                    </div>
                    {(l.supplier || l.refs) && (
                      <div className="mt-2 text-xs text-muted-foreground break-words">{[l.supplier, l.refs].filter(Boolean).join(" · ")}</div>
                    )}
                    <div className="flex justify-end"><DeleteBtn l={l} /></div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="rounded-xl border bg-muted/40 p-3 text-sm flex justify-between font-bold">
            <span>Total · {visible.length} lines</span><span>Rs {money(totals.value)}</span>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-2" />
                <TableHead>Code</TableHead><TableHead>Part</TableHead>
                <TableHead className="text-right">Qty in</TableHead><TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Value (Rs)</TableHead>
                <TableHead>Supplier</TableHead><TableHead>Reference</TableHead><TableHead>Source</TableHead>
                <TableHead className="w-10 print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {byDate.map((g) => (
                <DateGroup key={g.date} g={g} DeleteBtn={DeleteBtn} />
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3} className="font-bold">Total · {visible.length} lines</TableCell>
                <TableCell className="text-right font-bold tabular-nums">{money(totals.qty)}</TableCell>
                <TableCell />
                <TableCell className="text-right font-bold tabular-nums">{money(totals.value)}</TableCell>
                <TableCell colSpan={4} />
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      ))}

      {!loading && visible.length > 0 && view === "month" && (
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Month</TableHead><TableHead className="text-right">Receipt dates</TableHead><TableHead className="text-right">Lines</TableHead>
              <TableHead className="text-right">Units</TableHead><TableHead className="text-right">Value (Rs)</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {[...byMonth].reverse().map((m) => (
                <TableRow key={m.key}>
                  <TableCell className="font-medium">{m.label}</TableCell>
                  <TableCell className="text-right tabular-nums">{m.days.size}</TableCell>
                  <TableCell className="text-right tabular-nums">{m.lines}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.qty)}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{money(m.value)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter><TableRow>
              <TableCell className="font-bold">Total</TableCell><TableCell className="text-right font-bold tabular-nums">{totals.dates}</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{visible.length}</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{money(totals.qty)}</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{money(totals.value)}</TableCell>
            </TableRow></TableFooter>
          </Table>
        </div>
      )}

      {!loading && visible.length > 0 && view === "part" && (
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Code</TableHead><TableHead>Part</TableHead><TableHead>Category</TableHead>
              <TableHead className="text-right">Receipts</TableHead><TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Value (Rs)</TableHead><TableHead>Last received</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {byPart.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono text-xs">{p.code}</TableCell>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell>{p.category}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.lines}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.qty)} <span className="text-xs text-muted-foreground">{p.uom}</span></TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{money(p.value)}</TableCell>
                  <TableCell className="whitespace-nowrap">{fmtDate(p.last)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter><TableRow>
              <TableCell colSpan={4} className="font-bold">Total · {byPart.length} parts</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{money(totals.qty)}</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{money(totals.value)}</TableCell><TableCell />
            </TableRow></TableFooter>
          </Table>
        </div>
      )}

      <p className="text-xs text-muted-foreground mt-3">
        *Opening balance = stock that existed before entries were recorded (received up to then, reconstructed from current stock plus everything issued).
        Gate-pass returns come in automatically. Stock-count decreases are not input and are not shown.
      </p>

      <StockInDialog open={dialogOpen} onOpenChange={setDialogOpen} onSaved={load} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete stock entry</AlertDialogTitle>
            <AlertDialogDescription>
              Delete {deleting?.qty} × {deleting?.name} ({deleting && fmtDate(deleting.date)})? The quantity is taken back off the part's stock.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ERPLayout>
  );
}

function DateGroup({ g, DeleteBtn }: { g: { date: string; items: Line[]; qty: number; value: number }; DeleteBtn: (p: { l: Line }) => JSX.Element | null }) {
  return (
    <>
      <TableRow className="bg-indigo-50/70 hover:bg-indigo-50/70 dark:bg-indigo-500/10">
        <TableCell colSpan={3} className="font-bold">{fmtDate(g.date)} <span className="text-xs font-normal text-muted-foreground">{format(parseISO(g.date), "EEE")}</span></TableCell>
        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">{money(g.qty)} units</TableCell>
        <TableCell />
        <TableCell className="text-right font-bold tabular-nums">{money(g.value)}</TableCell>
        <TableCell colSpan={4} className="text-xs text-muted-foreground">{g.items.length} line(s)</TableCell>
      </TableRow>
      {g.items.map((l) => (
        <TableRow key={l.id}>
          <TableCell />
          <TableCell className="font-mono text-xs whitespace-nowrap">{l.code}</TableCell>
          <TableCell>{l.name}</TableCell>
          <TableCell className="text-right tabular-nums">{l.qty} <span className="text-xs text-muted-foreground">{l.uom}</span></TableCell>
          <TableCell className="text-right tabular-nums">{l.cost === null ? "-" : money(l.cost)}</TableCell>
          <TableCell className="text-right tabular-nums">{money(l.value)}</TableCell>
          <TableCell>{l.supplier || "—"}</TableCell>
          <TableCell className="font-mono text-xs">{l.refs || "—"}</TableCell>
          <TableCell><SourcePill source={l.source} /></TableCell>
          <TableCell className="print:hidden"><DeleteBtn l={l} /></TableCell>
        </TableRow>
      ))}
    </>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="tabular-nums break-words">{value}</div>
    </div>
  );
}

function FilterSelect({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: [string, string][] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="min-w-0 w-full sm:w-[160px]"><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{label}: All</SelectItem>
        {options.map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
