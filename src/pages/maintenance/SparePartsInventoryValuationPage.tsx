import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { format, parseISO, subDays } from "date-fns";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Printer, Search } from "lucide-react";
import { toast } from "sonner";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

const WINDOW_DAYS = 90;
const PAGE = 1000;

interface PartRecord {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit_of_measure: string | null;
  location: string | null;
  current_stock: number | null;
  minimum_stock: number | null;
  unit_cost: number | null;
}

interface IssueRecord {
  spare_part_id: string;
  issue_date: string;
  quantity_issued: number | null;
  status: string | null;
}

type Status = "out" | "low" | "dead" | "ok";
type AbcClass = "A" | "B" | "C" | "-";
type SortKey = "value" | "code" | "name" | "stock" | "cost" | "issued" | "cover" | "last";

interface PartRow {
  id: string;
  code: string;
  name: string;
  category: string | null;
  uom: string | null;
  location: string | null;
  stock: number;
  min: number;
  cost: number | null;
  value: number;
  issued90: number;
  lastIssued: string | null;
  cover: number | null; // days; null = no usage / not applicable
  status: Status;
  abc: AbcClass;
  rank: number;
  cumPct: number;
  overstock: boolean;
}

const STATUS_META: Record<Status, { label: string; cls: string }> = {
  out: { label: "Out of stock", cls: "bg-red-500" },
  low: { label: "Low – reorder", cls: "bg-amber-500" },
  dead: { label: "No movement 90d", cls: "bg-gray-400" },
  ok: { label: "OK", cls: "bg-green-500" },
};

const ABC_CLS: Record<AbcClass, string> = {
  A: "bg-indigo-100 text-indigo-800",
  B: "bg-amber-100 text-amber-800",
  C: "bg-muted text-muted-foreground",
  "-": "bg-muted text-muted-foreground",
};

const money = (n: number) => n.toLocaleString("en-PK", { maximumFractionDigits: 0 });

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

export default function SparePartsInventoryValuationPage() {
  const isMobile = useIsMobile();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<PartRow[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [location, setLocation] = useState("all");
  const [abc, setAbc] = useState("all");
  const [chip, setChip] = useState<"all" | "low" | "out" | "dead" | "over">("all");
  const [sortKey, setSortKey] = useState<SortKey>("value");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    (async () => {
      try {
        const parts = await fetchAll<PartRecord>((f, t) =>
          supabase.from("spare_parts").select("*").eq("is_active", true).order("code").range(f, t),
        );
        const issues = await fetchAll<IssueRecord>((f, t) =>
          supabase
            .from("spare_part_issues")
            .select("id, spare_part_id, issue_date, quantity_issued, status")
            .order("id")
            .range(f, t),
        );
        setRows(build(parts, issues));
      } catch (e) {
        console.error("Error loading spare parts valuation:", e);
        toast.error("Failed to load spare parts valuation");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totals = useMemo(() => {
    const priced = rows.filter((r) => r.cost !== null);
    const totalValue = priced.reduce((s, r) => s + r.value, 0);
    const low = rows.filter((r) => r.status === "low");
    const out = rows.filter((r) => r.status === "out");
    const dead = rows.filter((r) => r.status === "dead");
    return {
      totalValue,
      inStock: rows.filter((r) => r.stock > 0).length,
      units: rows.reduce((s, r) => s + r.stock, 0),
      low: low.length,
      reorderValue: low.reduce((s, r) => s + Math.max(r.min * 2 - r.stock, 0) * (r.cost ?? 0), 0),
      out: out.length,
      outUsed: out.filter((r) => r.issued90 > 0).length,
      dead: dead.length,
      deadValue: dead.reduce((s, r) => s + r.value, 0),
      noCost: rows.filter((r) => r.cost === null).length,
    };
  }, [rows]);

  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => m.set(r.category || "Uncategorised", (m.get(r.category || "Uncategorised") ?? 0) + r.value));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const abcCounts = useMemo(
    () => ({
      A: rows.filter((r) => r.abc === "A").length,
      B: rows.filter((r) => r.abc === "B").length,
      C: rows.filter((r) => r.abc === "C").length,
    }),
    [rows],
  );

  const categories = useMemo(() => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort() as string[], [rows]);
  const locations = useMemo(() => [...new Set(rows.map((r) => r.location).filter(Boolean))].sort() as string[], [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (q && !r.code.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      if (category !== "all" && (r.category ?? "") !== category) return false;
      if (location !== "all" && (r.location ?? "") !== location) return false;
      if (abc !== "all" && r.abc !== abc) return false;
      if (chip === "low" && r.status !== "low") return false;
      if (chip === "out" && r.status !== "out") return false;
      if (chip === "dead" && r.status !== "dead") return false;
      if (chip === "over" && !r.overstock) return false;
      return true;
    });
    const num = (r: PartRow): number | string => {
      switch (sortKey) {
        case "value": return r.value;
        case "code": return r.code;
        case "name": return r.name;
        case "stock": return r.stock;
        case "cost": return r.cost ?? -1;
        case "issued": return r.issued90;
        case "cover": return r.cover ?? Number.POSITIVE_INFINITY;
        case "last": return r.lastIssued ?? "";
      }
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = num(a), y = num(b);
      const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
      return c * dir || a.code.localeCompare(b.code);
    });
  }, [rows, search, category, location, abc, chip, sortKey, sortDir]);

  const visibleTotals = useMemo(
    () => ({ value: visible.reduce((s, r) => s + r.value, 0), issued: visible.reduce((s, r) => s + r.issued90, 0) }),
    [visible],
  );

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "code" || key === "name" ? "asc" : "desc");
    }
  };

  const exportExcel = () => {
    const data = visible.map((r) => ({
      Rank: r.rank,
      Code: r.code,
      Part: r.name,
      Category: r.category ?? "",
      Location: r.location ?? "",
      UOM: r.uom ?? "",
      "In Stock": r.stock,
      "Min Stock": r.min,
      "Unit Cost": r.cost ?? "",
      "Stock Value": r.value,
      "Cumulative %": r.cumPct,
      [`Issued ${WINDOW_DAYS}d`]: r.issued90,
      "Days of Cover": r.cover === null ? "" : r.cover,
      "Last Issued": r.lastIssued ?? "",
      ABC: r.abc,
      Status: r.cost === null ? `${STATUS_META[r.status].label} (cost missing)` : STATUS_META[r.status].label,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Inventory Valuation");
    XLSX.writeFile(wb, `spare-parts-inventory-valuation-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const SortHead = ({ k, children, num, className }: { k: SortKey; children: React.ReactNode; num?: boolean; className?: string }) => (
    <TableHead className={cn("whitespace-nowrap", num && "text-right", className)}>
      <button
        type="button"
        onClick={() => toggleSort(k)}
        className={cn("inline-flex items-center gap-1 hover:text-foreground", sortKey === k && "text-foreground font-semibold")}
      >
        {children}
        {sortKey === k ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </TableHead>
  );

  const chips: { id: typeof chip; label: string; count: number }[] = [
    { id: "all", label: "All", count: rows.length },
    { id: "low", label: "Low stock", count: totals.low },
    { id: "out", label: "Out of stock", count: totals.out },
    { id: "dead", label: "Slow / dead", count: totals.dead },
    { id: "over", label: "Overstock", count: rows.filter((r) => r.overstock).length },
  ];

  const maxCat = byCategory[0]?.[1] || 1;

  return (
    <ERPLayout>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 print:hidden">
        <PageHeader title="Spare Parts Inventory & Valuation" description="Current stock with value, usage and reorder status — highest value first" />
        <div className="flex gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
          <Button onClick={exportExcel} disabled={!visible.length}><Download className="h-4 w-4 mr-2" />Export Excel</Button>
          <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 sm:gap-4 mb-4">
        <Card className="col-span-2 md:col-span-1 bg-gradient-to-br from-indigo-500/10 to-violet-500/5 border-indigo-500/20">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total stock value</p>
            <p className="text-xl sm:text-2xl font-bold mt-1">Rs {money(totals.totalValue)}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{rows.length} active parts · at current unit cost</p>
          </CardContent>
        </Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Parts in stock</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">{totals.inStock} / {rows.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{money(totals.units)} units on hand</p>
        </CardContent></Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Low stock (≤ min)</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 text-amber-600">{totals.low}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Reorder value ≈ Rs {money(totals.reorderValue)}</p>
        </CardContent></Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Out of stock</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 text-red-600">{totals.out}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{totals.outUsed} used in last {WINDOW_DAYS} days</p>
        </CardContent></Card>
        <Card className="min-w-0"><CardContent className="p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Slow / dead stock value</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 text-muted-foreground">Rs {money(totals.deadValue)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {totals.totalValue ? Math.round((totals.deadValue / totals.totalValue) * 100) : 0}% of total · no issue in {WINDOW_DAYS}d
          </p>
        </CardContent></Card>
      </div>

      {totals.noCost > 0 && (
        <p className="text-xs text-amber-700 mb-4">
          {totals.noCost} part(s) have no unit cost and are excluded from value totals — set a cost on the Spare Parts master.
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4 print:hidden">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base font-medium">Stock value by category</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {byCategory.length === 0 && <p className="text-sm text-muted-foreground">No data</p>}
            {byCategory.map(([name, v]) => (
              <div key={name} className="grid grid-cols-[96px_1fr_64px] sm:grid-cols-[130px_1fr_90px] gap-2 items-center text-sm">
                <span className="truncate" title={name}>{name}</span>
                <div className="h-2.5 rounded bg-indigo-100"><div className="h-2.5 rounded bg-indigo-500" style={{ width: `${(v / maxCat) * 100}%` }} /></div>
                <span className="text-right font-medium">{money(v)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base font-medium">ABC classification (by stock value)</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {([["A", "Top 70% of value", abcCounts.A], ["B", "Next 20%", abcCounts.B], ["C", "Last 10%", abcCounts.C]] as const).map(([k, d, n]) => (
              <div key={k} className="flex justify-between py-1.5 border-b last:border-0">
                <span><span className={cn("inline-block w-5 text-center rounded font-bold text-xs mr-2", ABC_CLS[k])}>{k}</span>{d}</span>
                <b>{n} parts</b>
              </div>
            ))}
            <p className="text-xs text-muted-foreground mt-2">A = tight control, count monthly · C = bulk, relaxed.</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mb-3 print:hidden">
        <div className="relative col-span-2 w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search code / name…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <FilterSelect value={category} onChange={setCategory} label="Category" options={categories} />
        <FilterSelect value={location} onChange={setLocation} label="Location" options={locations} />
        <FilterSelect value={abc} onChange={setAbc} label="ABC" options={["A", "B", "C"]} width="w-full sm:w-[110px]" />
      </div>
      <div className="flex gap-2 mb-3 overflow-x-auto sm:flex-wrap pb-1 print:hidden">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setChip(c.id)}
            className={cn("shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 sm:py-1 text-xs bg-card", chip === c.id && "bg-indigo-50 border-indigo-500 text-indigo-700 font-semibold")}
          >
            {c.label} ({c.count})
          </button>
        ))}
      </div>

      {isMobile ? (
        <MobileList
          loading={loading}
          visible={visible}
          visibleTotals={visibleTotals}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortKey={(k) => { setSortKey(k); setSortDir(k === "code" || k === "name" ? "asc" : "desc"); }}
          onToggleDir={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
        />
      ) : (
      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right w-10">#</TableHead>
              <SortHead k="code">Code</SortHead>
              <SortHead k="name">Part / location</SortHead>
              <TableHead>Category</TableHead>
              <SortHead k="stock" num>In stock</SortHead>
              <TableHead className="text-right">Min</TableHead>
              <SortHead k="cost" num>Unit cost</SortHead>
              <SortHead k="value" num className="text-indigo-700">Stock value (Rs)</SortHead>
              <TableHead className="text-right text-indigo-700 whitespace-nowrap">Cum. %</TableHead>
              <SortHead k="issued" num className="text-indigo-700">Issued {WINDOW_DAYS}d</SortHead>
              <SortHead k="cover" num className="text-indigo-700">Days of cover</SortHead>
              <SortHead k="last" className="text-indigo-700">Last issued</SortHead>
              <TableHead className="text-indigo-700">ABC</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && <TableRow><TableCell colSpan={14} className="text-center py-8 text-muted-foreground">Loading…</TableCell></TableRow>}
            {!loading && visible.length === 0 && <TableRow><TableCell colSpan={14} className="text-center py-8 text-muted-foreground">No spare parts match the filters</TableCell></TableRow>}
            {visible.map((r) => (
              <TableRow key={r.id} className={cn((r.status === "out" || r.status === "low") && "bg-amber-50/70 dark:bg-amber-500/10")}>
                <TableCell className="text-right text-xs text-muted-foreground">{r.rank}</TableCell>
                <TableCell className="font-mono text-xs">{r.code}</TableCell>
                <TableCell>
                  <div className="font-medium">{r.name}</div>
                  {r.location && <div className="text-xs text-muted-foreground">{r.location}</div>}
                </TableCell>
                <TableCell>{r.category || "-"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.stock.toLocaleString()} <span className="text-xs text-muted-foreground">{r.uom}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.min}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.cost === null ? <span className="text-xs text-amber-700">cost missing</span> : money(r.cost)}
                </TableCell>
                <TableCell className="text-right tabular-nums font-semibold">{money(r.value)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{r.cost === null ? "-" : `${r.cumPct}%`}</TableCell>
                <TableCell className="text-right tabular-nums">{r.issued90}</TableCell>
                <TableCell className="text-right tabular-nums">{r.stock === 0 ? "—" : r.cover === null ? "∞" : `${r.cover.toLocaleString()} d`}</TableCell>
                <TableCell className="whitespace-nowrap">{r.lastIssued ? format(parseISO(r.lastIssued), "dd MMM yy") : "—"}</TableCell>
                <TableCell><span className={cn("inline-block w-5 text-center rounded font-bold text-xs", ABC_CLS[r.abc])}>{r.abc}</span></TableCell>
                <TableCell><Badge className={cn("text-white whitespace-nowrap", STATUS_META[r.status].cls)}>{STATUS_META[r.status].label}</Badge></TableCell>
              </TableRow>
            ))}
          </TableBody>
          {visible.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={7} className="font-bold">Total ({visible.length} parts)</TableCell>
                <TableCell className="text-right font-bold tabular-nums">{money(visibleTotals.value)}</TableCell>
                <TableCell />
                <TableCell className="text-right font-bold tabular-nums">{visibleTotals.issued}</TableCell>
                <TableCell colSpan={4} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      )}
    </ERPLayout>
  );
}

function FilterSelect({ value, onChange, label, options, width = "w-full sm:w-[170px]" }: { value: string; onChange: (v: string) => void; label: string; options: string[]; width?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn("min-w-0", width)}><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{label}: All</SelectItem>
        {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function build(parts: PartRecord[], issues: IssueRecord[]): PartRow[] {
  const since = format(subDays(new Date(), WINDOW_DAYS), "yyyy-MM-dd");
  const usage = new Map<string, { qty90: number; last: string | null }>();
  for (const i of issues) {
    if (i.status === "cancelled") continue;
    const u = usage.get(i.spare_part_id) ?? { qty90: 0, last: null };
    if (i.issue_date >= since) u.qty90 += i.quantity_issued ?? 0;
    if (!u.last || i.issue_date > u.last) u.last = i.issue_date;
    usage.set(i.spare_part_id, u);
  }

  const list: PartRow[] = parts.map((p) => {
    const stock = p.current_stock ?? 0;
    const min = p.minimum_stock ?? 0;
    const cost: number | null = p.unit_cost ?? null;
    const u = usage.get(p.id) ?? { qty90: 0, last: null };
    const status: Status = stock <= 0 ? "out" : stock <= min ? "low" : u.qty90 === 0 ? "dead" : "ok";
    return {
      id: p.id, code: p.code, name: p.name, category: p.category, uom: p.unit_of_measure, location: p.location,
      stock, min, cost,
      value: cost === null ? 0 : Math.max(stock, 0) * cost,
      issued90: u.qty90,
      lastIssued: u.last,
      cover: u.qty90 > 0 ? Math.round(Math.max(stock, 0) / (u.qty90 / WINDOW_DAYS)) : null,
      status, abc: "-", rank: 0, cumPct: 0,
      overstock: min > 0 && stock > min * 3,
    };
  });

  // Rank + ABC by stock value (priced parts only), highest first.
  const total = list.reduce((s, r) => s + r.value, 0);
  const ranked = [...list].sort((a, b) => b.value - a.value || a.code.localeCompare(b.code));
  let cum = 0;
  ranked.forEach((r, idx) => {
    r.rank = idx + 1;
    const before = total ? cum / total : 0; // class by where the part's value band starts
    cum += r.value;
    r.cumPct = total ? Math.round((cum / total) * 100) : 0;
    r.abc = r.cost === null || r.value === 0 ? "C" : before < 0.7 ? "A" : before < 0.9 ? "B" : "C";
  });
  return list;
}

const SORT_LABELS: Record<SortKey, string> = {
  value: "Stock value",
  code: "Code",
  name: "Name",
  stock: "In stock",
  cost: "Unit cost",
  issued: `Issued ${WINDOW_DAYS}d`,
  cover: "Days of cover",
  last: "Last issued",
};

function MobileList({
  loading, visible, visibleTotals, sortKey, sortDir, onSortKey, onToggleDir,
}: {
  loading: boolean;
  visible: PartRow[];
  visibleTotals: { value: number; issued: number };
  sortKey: SortKey;
  sortDir: "asc" | "desc";
  onSortKey: (k: SortKey) => void;
  onToggleDir: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex gap-2 items-center">
        <span className="text-xs text-muted-foreground shrink-0">Sort by</span>
        <Select value={sortKey} onValueChange={(v) => onSortKey(v as SortKey)}>
          <SelectTrigger className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => <SelectItem key={k} value={k}>{SORT_LABELS[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="outline" size="icon" onClick={onToggleDir} aria-label="Toggle sort direction">
          {sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
        </Button>
      </div>

      {loading && <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">Loading…</div>}
      {!loading && visible.length === 0 && (
        <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">No spare parts match the filters</div>
      )}

      {visible.map((r) => (
        <div
          key={r.id}
          className={cn("rounded-xl border bg-card p-3 shadow-xs", (r.status === "out" || r.status === "low") && "bg-amber-50/70 dark:bg-amber-500/10")}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>#{r.rank}</span>
                <span className="font-mono">{r.code}</span>
                <span className={cn("inline-block w-5 text-center rounded font-bold", ABC_CLS[r.abc])}>{r.abc}</span>
              </div>
              <div className="font-semibold break-words">{r.name}</div>
              <div className="text-xs text-muted-foreground break-words">
                {[r.category, r.location].filter(Boolean).join(" · ") || "-"}
              </div>
            </div>
            <Badge className={cn("text-white whitespace-nowrap shrink-0", STATUS_META[r.status].cls)}>{STATUS_META[r.status].label}</Badge>
          </div>

          <div className="mt-3 flex items-end justify-between border-t pt-2">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Stock value</div>
              <div className="text-lg font-bold tabular-nums">Rs {money(r.value)}</div>
            </div>
            <div className="text-right text-xs text-muted-foreground">
              {r.cost === null ? <span className="text-amber-700">cost missing</span> : `${r.cumPct}% cumulative`}
            </div>
          </div>

          <dl className="mt-2 grid grid-cols-3 gap-x-2 gap-y-2 text-sm">
            <Metric label="In stock" value={<>{r.stock.toLocaleString()} <span className="text-xs text-muted-foreground">{r.uom}</span></>} />
            <Metric label="Min" value={r.min} />
            <Metric label="Unit cost" value={r.cost === null ? "-" : money(r.cost)} />
            <Metric label={`Issued ${WINDOW_DAYS}d`} value={r.issued90} />
            <Metric label="Cover" value={r.stock === 0 ? "—" : r.cover === null ? "∞" : `${r.cover.toLocaleString()} d`} />
            <Metric label="Last issued" value={r.lastIssued ? format(parseISO(r.lastIssued), "dd MMM yy") : "—"} />
          </dl>
        </div>
      ))}

      {visible.length > 0 && (
        <div className="rounded-xl border bg-muted/40 p-3 text-sm flex justify-between font-bold">
          <span>Total ({visible.length} parts)</span>
          <span className="tabular-nums">Rs {money(visibleTotals.value)}</span>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="tabular-nums break-words">{value}</dd>
    </div>
  );
}
