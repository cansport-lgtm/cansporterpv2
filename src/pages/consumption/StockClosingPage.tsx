import { useState, useEffect, useMemo } from "react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Save, CalendarIcon, ChevronDown, ChevronRight, Search } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { format, isLastDayOfMonth, isMonday, subDays } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { MATERIAL_VALUE_CATEGORIES, type MaterialValueCategory } from "@/lib/materialValueCategory";

interface StockEntry {
  raw_material_id: string;
  code: string;
  name: string;
  unit: string;
  category: string;
  value_category: MaterialValueCategory | null;
  opening_quantity: string;
  receipt_quantity: string;
  closing_quantity: string;
  existingId?: string;
  // True when this saved row is past the edit window and the user is not a super admin.
  locked?: boolean;
}

// From this date receipts are sourced from approved GRNs (Purchase module)
// and are read-only here. Must match consumption_grn_cutover() in the DB.
const GRN_RECEIPT_CUTOVER = "2026-07-27";

// Group label for weekly-frequency materials on the closing sheet.
const WEEKLY_GROUP = "Weekly Materials";

// Saved closings can be edited by normal users only for this long after they're
// first saved; after that only a super admin may change them.
const EDIT_WINDOW_HOURS = 10;

export default function StockClosingPage() {
  const { user, hasRole } = useAuth();
  const isSuperAdmin = hasRole("super_admin");
  const queryClient = useQueryClient();
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [entries, setEntries] = useState<StockEntry[]>([]);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState("");
  const [valueCategoryFilter, setValueCategoryFilter] = useState<MaterialValueCategory | "all">("all");

  const dateStr = format(selectedDate, "yyyy-MM-dd");
  // Weekly materials are posted on Mondays (week ending that Monday) and on
  // the last day of the month, so month-end COGS values stock exactly.
  const showWeekly = isMonday(selectedDate) || isLastDayOfMonth(selectedDate);
  // Lookback window for "the most recent previous closing" — covers weekly
  // gaps, month boundaries and missed days.
  const lookbackStr = format(subDays(selectedDate, 60), "yyyy-MM-dd");
  const receiptsFromGRN = dateStr >= GRN_RECEIPT_CUTOVER;

  const { data: rawMaterials } = useQuery({
    queryKey: ["consumption-raw-materials-active"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consumption_raw_materials")
        .select("id, code, name, unit, category, closing_frequency, value_category")
        .eq("is_active", true)
        .order("category")
        .order("code");
      if (error) throw error;
      return data;
    },
  });

  // Most recent closing before the selected date, per material. For daily
  // materials this is yesterday; for weekly ones the previous Monday.
  const { data: previousClosing } = useQuery({
    queryKey: ["consumption-latest-closing-before", dateStr],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consumption_stock_closing")
        .select("raw_material_id, closing_date, closing_quantity")
        .lt("closing_date", dateStr)
        .gte("closing_date", lookbackStr)
        .order("closing_date", { ascending: false });
      if (error) throw error;
      return (data || []).reduce(
        (acc: Record<string, { date: string; quantity: number }>, item) => {
          if (!acc[item.raw_material_id]) {
            acc[item.raw_material_id] = {
              date: item.closing_date,
              quantity: Number(item.closing_quantity),
            };
          }
          return acc;
        },
        {}
      );
    },
    enabled: !!rawMaterials,
  });

  // GRN receipts per material for the period since its previous closing
  // (the whole week for weekly materials). Mirrors the DB-side calculation.
  const { data: grnReceipts } = useQuery({
    queryKey: ["consumption-grn-receipts", dateStr],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_consumption_grn_receipts")
        .select("raw_material_id, receipt_date, receipt_quantity")
        .lte("receipt_date", dateStr)
        .gt("receipt_date", lookbackStr);
      if (error) throw error;
      return (data || []).reduce(
        (acc: Record<string, { date: string; quantity: number }[]>, r) => {
          if (!r.raw_material_id || !r.receipt_date) return acc;
          (acc[r.raw_material_id] ||= []).push({
            date: r.receipt_date,
            quantity: Number(r.receipt_quantity) || 0,
          });
          return acc;
        },
        {}
      );
    },
    enabled: receiptsFromGRN,
  });

  // Production-entry receipts for intermediate materials (compounds): their
  // receipts come from their own Production Entries, not from GRNs.
  const { data: prodReceipts } = useQuery({
    queryKey: ["consumption-production-receipts", dateStr],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_consumption_production_receipts")
        .select("raw_material_id, receipt_date, receipt_quantity")
        .lte("receipt_date", dateStr)
        .gt("receipt_date", lookbackStr);
      if (error) throw error;
      return (data || []).reduce(
        (acc: Record<string, { date: string; quantity: number }[]>, r) => {
          if (!r.raw_material_id || !r.receipt_date) return acc;
          (acc[r.raw_material_id] ||= []).push({
            date: r.receipt_date,
            quantity: Number(r.receipt_quantity) || 0,
          });
          return acc;
        },
        {}
      );
    },
    enabled: receiptsFromGRN,
  });

  const periodReceipt = (materialId: string) => {
    const prevDate = previousClosing?.[materialId]?.date;
    const rows = [
      ...(grnReceipts?.[materialId] || []),
      ...(prodReceipts?.[materialId] || []),
    ];
    return rows.reduce((sum, r) => {
      const inPeriod = prevDate ? r.date > prevDate : r.date === dateStr;
      return inPeriod ? sum + r.quantity : sum;
    }, 0);
  };

  const { data: existingEntries, isLoading } = useQuery({
    queryKey: ["consumption-stock-closing", dateStr],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consumption_stock_closing")
        .select("*")
        .eq("closing_date", dateStr);
      if (error) throw error;
      return data;
    },
    enabled: !!rawMaterials,
  });

  // Build entries when data loads
  useEffect(() => {
    if (
      rawMaterials &&
      existingEntries !== undefined &&
      previousClosing !== undefined &&
      (!receiptsFromGRN || (grnReceipts !== undefined && prodReceipts !== undefined))
    ) {
      const newEntries: StockEntry[] = rawMaterials
        .filter((mat) => mat.closing_frequency !== "weekly" || showWeekly)
        .map((mat) => {
          const existing = existingEntries?.find((e) => e.raw_material_id === mat.id);
          const prevClose = previousClosing?.[mat.id]?.quantity || 0;
          return {
            raw_material_id: mat.id,
            code: mat.code,
            name: mat.name,
            unit: mat.unit,
            category:
              mat.closing_frequency === "weekly"
                ? WEEKLY_GROUP
                : mat.category || "Uncategorized",
            value_category: mat.value_category,
            // Opening always carries forward from the previous closing
            opening_quantity: previousClosing?.[mat.id]
              ? String(prevClose)
              : existing
                ? String(existing.opening_quantity)
                : "0",
            receipt_quantity: receiptsFromGRN
              ? String(periodReceipt(mat.id))
              : existing
                ? String(existing.receipt_quantity)
                : "0",
            closing_quantity: existing ? String(existing.closing_quantity) : "",
            existingId: existing?.id,
            locked:
              !isSuperAdmin &&
              !!existing &&
              !!existing.created_at &&
              Date.now() - new Date(existing.created_at).getTime() > EDIT_WINDOW_HOURS * 3600 * 1000,
          };
        });
      setEntries(newEntries);
    }
  }, [rawMaterials, existingEntries, previousClosing, grnReceipts, prodReceipts, receiptsFromGRN, showWeekly, isSuperAdmin]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const toUpsert = entries
        .filter((e) => e.closing_quantity !== "" && !e.locked)
        .map((e) => ({
          id: e.existingId,
          closing_date: dateStr,
          raw_material_id: e.raw_material_id,
          opening_quantity: parseFloat(e.opening_quantity) || 0,
          receipt_quantity: parseFloat(e.receipt_quantity) || 0,
          closing_quantity: parseFloat(e.closing_quantity) || 0,
          created_by: user?.id,
        }));

      for (const entry of toUpsert) {
        if (entry.id) {
          const { error } = await supabase
            .from("consumption_stock_closing")
            .update({
              opening_quantity: entry.opening_quantity,
              receipt_quantity: entry.receipt_quantity,
              closing_quantity: entry.closing_quantity,
              updated_by: user?.id,
              updated_at: new Date().toISOString(),
            })
            .eq("id", entry.id);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("consumption_stock_closing")
            .insert({
              closing_date: entry.closing_date,
              raw_material_id: entry.raw_material_id,
              opening_quantity: entry.opening_quantity,
              receipt_quantity: entry.receipt_quantity,
              closing_quantity: entry.closing_quantity,
              created_by: entry.created_by,
            });
          if (error) throw error;
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consumption-stock-closing"] });
      toast.success("Stock closing saved");
    },
    onError: (error: any) => {
      toast.error(error.message || "Failed to save");
    },
  });

  const updateEntry = (idx: number, field: keyof StockEntry, value: string) => {
    const newEntries = [...entries];
    newEntries[idx] = { ...newEntries[idx], [field]: value };
    setEntries(newEntries);
  };

  const calculateConsumption = (entry: StockEntry) => {
    const opening = parseFloat(entry.opening_quantity) || 0;
    const receipt = parseFloat(entry.receipt_quantity) || 0;
    const closing = parseFloat(entry.closing_quantity) || 0;
    if (entry.closing_quantity === "") return "-";
    return (opening + receipt - closing).toFixed(2);
  };

  const toggleCategory = (category: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  };

  // Entries scoped to the selected value tier (HP/MP/CM), independent of the
  // free-form category grouping below. Applied before groups are built so
  // that entering data / viewing stock closing can be limited to one tier.
  const valueFilteredEntries = useMemo(() => {
    return entries
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => valueCategoryFilter === "all" || entry.value_category === valueCategoryFilter);
  }, [entries, valueCategoryFilter]);

  // Group entries by category, filtered by the search box. Indices always
  // point back into the full `entries` array so edits land on the right row.
  const search = searchTerm.trim().toLowerCase();
  const groupedEntries = valueFilteredEntries.reduce<Record<string, { entries: StockEntry[]; indices: number[] }>>((acc, { entry, idx }) => {
    if (search && !`${entry.code} ${entry.name}`.toLowerCase().includes(search)) return acc;
    const cat = entry.category;
    if (!acc[cat]) acc[cat] = { entries: [], indices: [] };
    acc[cat].entries.push(entry);
    acc[cat].indices.push(idx);
    return acc;
  }, {});

  const categoryNames = Object.keys(groupedEntries).sort((a, b) => {
    if (a === WEEKLY_GROUP) return 1;
    if (b === WEEKLY_GROUP) return -1;
    if (a === "Uncategorized") return 1;
    if (b === "Uncategorized") return -1;
    return a.localeCompare(b);
  });

  // Row order exactly as displayed (collapsed groups excluded) so a pasted
  // column lands on the rows the user sees, top to bottom.
  const visibleIndices = categoryNames.flatMap((cat) =>
    !search && collapsedCategories.has(cat) ? [] : groupedEntries[cat].indices,
  );

  // Paste a column (e.g. copied from Excel) into Closing, starting at `startIdx`.
  const pasteClosingColumn = (startIdx: number, text: string) => {
    const values = text
      .split(/\r?\n/)
      .map((v) => v.trim().replace(/,/g, ""))
      .filter((v, i, arr) => !(v === "" && i === arr.length - 1));
    const start = visibleIndices.indexOf(startIdx);
    if (start < 0) return;
    const next = [...entries];
    let filled = 0;
    values.forEach((v, k) => {
      const idx = visibleIndices[start + k];
      if (idx === undefined) return;
      if (v === "") return;
      if (Number.isNaN(Number(v))) return;
      if (next[idx].locked) return;
      next[idx] = { ...next[idx], closing_quantity: v };
      filled++;
    });
    setEntries(next);
    toast.success(`Pasted ${filled} closing value${filled === 1 ? "" : "s"}`);
    if (values.length > visibleIndices.length - start) {
      toast.warning("Some pasted values were beyond the last visible row and were ignored");
    }
  };

  return (
    <ERPLayout>
      <div className="space-y-6">
        <div className="page-header">
          <div>
            <h1 className="page-title">Daily Stock Closing</h1>
            <p className="page-description">
              Record daily closing stock for raw materials
              {receiptsFromGRN && " — receipts are auto-filled from approved GRNs (Purchase module); for intermediates (compounds) from their Production Entries"}
              {showWeekly
                ? ". Weekly materials are included today."
                : ". Weekly materials appear on Mondays and month-end only."}
            </p>
          </div>
          <div className="flex gap-2 items-center">
            <Popover open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-[200px] justify-start text-left font-normal">
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {format(selectedDate, "PPP")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="end">
                <Calendar
                  mode="single"
                  selected={selectedDate}
                  onSelect={(date) => {
                    if (date) {
                      setSelectedDate(date);
                      setIsCalendarOpen(false);
                    }
                  }}
                  disabled={(date) => date > new Date()}
                  initialFocus
                  className={cn("p-3 pointer-events-auto")}
                />
              </PopoverContent>
            </Popover>
            <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
              <Save className="mr-2 h-4 w-4" />
              {saveMutation.isPending ? "Saving..." : "Save All"}
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Stock Closing for {format(selectedDate, "MMMM d, yyyy")}</CardTitle>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search material by code or name…"
                  className="pl-9"
                />
              </div>
              <Select
                value={valueCategoryFilter}
                onValueChange={(value) => setValueCategoryFilter(value as MaterialValueCategory | "all")}
              >
                <SelectTrigger className="w-[220px]">
                  <SelectValue placeholder="Value tier" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All value tiers</SelectItem>
                  {MATERIAL_VALUE_CATEGORIES.map((tier) => (
                    <SelectItem key={tier.value} value={tier.value}>
                      {tier.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Material</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">Opening</TableHead>
                  <TableHead className="text-right">
                    Receipts{receiptsFromGRN && <span className="block text-[10px] font-normal text-muted-foreground">from GRN / Production</span>}
                  </TableHead>
                  <TableHead className="text-right">Closing</TableHead>
                  <TableHead className="text-right">Consumption</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center">Loading...</TableCell>
                  </TableRow>
                ) : entries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground">
                      No raw materials found. Add materials first.
                    </TableCell>
                  </TableRow>
                ) : categoryNames.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground">
                      {search
                        ? `No materials match “${searchTerm}”.`
                        : "No materials match the selected value tier."}
                    </TableCell>
                  </TableRow>
                ) : (
                  categoryNames.map((category) => {
                    const group = groupedEntries[category];
                    // While searching, always show matches even in collapsed groups.
                    const isCollapsed = !search && collapsedCategories.has(category);
                    return (
                      <CategoryGroup
                        key={category}
                        category={category}
                        entries={group.entries}
                        indices={group.indices}
                        isCollapsed={isCollapsed}
                        onToggle={() => toggleCategory(category)}
                        onUpdateEntry={updateEntry}
                        onPasteClosing={pasteClosingColumn}
                        calculateConsumption={calculateConsumption}
                        receiptsReadOnly={receiptsFromGRN}
                      />
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </ERPLayout>
  );
}

function CategoryGroup({
  category,
  entries,
  indices,
  isCollapsed,
  onToggle,
  onUpdateEntry,
  onPasteClosing,
  calculateConsumption,
  receiptsReadOnly,
}: {
  category: string;
  entries: StockEntry[];
  indices: number[];
  isCollapsed: boolean;
  onToggle: () => void;
  onUpdateEntry: (idx: number, field: keyof StockEntry, value: string) => void;
  onPasteClosing: (startIdx: number, text: string) => void;
  calculateConsumption: (entry: StockEntry) => string;
  receiptsReadOnly: boolean;
}) {
  return (
    <>
      <TableRow
        className="bg-muted/50 cursor-pointer hover:bg-muted"
        onClick={onToggle}
      >
        <TableCell colSpan={7}>
          <div className="flex items-center gap-2 font-semibold">
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
            {category}
            <span className="text-muted-foreground font-normal text-sm">
              ({entries.length} items)
            </span>
          </div>
        </TableCell>
      </TableRow>
      {!isCollapsed &&
        entries.map((entry, i) => (
          <TableRow key={entry.raw_material_id}>
            <TableCell className="font-mono">{entry.code}</TableCell>
            <TableCell className="font-medium">{entry.name}</TableCell>
            <TableCell>{entry.unit}</TableCell>
            <TableCell className="text-right">
              <span className="inline-block w-24 text-right font-medium tabular-nums">
                {(parseFloat(entry.opening_quantity) || 0).toFixed(2)}
              </span>
            </TableCell>
            <TableCell className="text-right">
              {receiptsReadOnly ? (
                <span className="inline-block w-24 text-right font-medium tabular-nums">
                  {(parseFloat(entry.receipt_quantity) || 0).toFixed(2)}
                </span>
              ) : (
                <Input
                  type="number"
                  step="0.01"
                  className="w-24 text-right ml-auto"
                  value={entry.receipt_quantity}
                  onChange={(e) => onUpdateEntry(indices[i], "receipt_quantity", e.target.value)}
                  disabled={entry.locked}
                />
              )}
            </TableCell>
            <TableCell className="text-right">
              <Input
                type="number"
                step="0.01"
                className="w-24 text-right ml-auto"
                value={entry.closing_quantity}
                onChange={(e) => onUpdateEntry(indices[i], "closing_quantity", e.target.value)}
                disabled={entry.locked}
                title={entry.locked ? `Locked after ${EDIT_WINDOW_HOURS} hours — only a super admin can edit` : undefined}
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text");
                  // Only intercept multi-row pastes; single values paste normally.
                  if (text.trim().includes("\n")) {
                    e.preventDefault();
                    onPasteClosing(indices[i], text);
                  }
                }}
                placeholder="Enter"
              />
            </TableCell>
            <TableCell className="text-right font-semibold">
              {calculateConsumption(entry)} {entry.closing_quantity !== "" ? entry.unit : ""}
            </TableCell>
          </TableRow>
        ))}
    </>
  );
}
