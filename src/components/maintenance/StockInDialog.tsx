import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { Check, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

interface PartOption {
  id: string;
  code: string;
  name: string;
  unit_of_measure: string | null;
  unit_cost: number | null;
  current_stock: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-select a part (e.g. from the Spare Parts list). */
  defaultPartId?: string | null;
  onSaved?: () => void;
}

type Kind = "purchase" | "adjust_up" | "adjust_down";

const today = () => format(new Date(), "yyyy-MM-dd");

/**
 * Records stock coming in (or a stock-count correction) against a spare part.
 * The database adds the quantity to spare_parts.current_stock, so the master's
 * quantity is never edited by hand.
 */
export function StockInDialog({ open, onOpenChange, defaultPartId, onSaved }: Props) {
  const [parts, setParts] = useState<PartOption[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [partId, setPartId] = useState<string>("");
  const [kind, setKind] = useState<Kind>("purchase");
  const [date, setDate] = useState(today());
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [supplier, setSupplier] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [grnNumber, setGrnNumber] = useState("");
  const [remarks, setRemarks] = useState("");

  useEffect(() => {
    if (!open) return;
    setPartId(defaultPartId ?? "");
    setKind("purchase");
    setDate(today());
    setQty("");
    setCost("");
    setSupplier("");
    setInvoiceNo("");
    setPoNumber("");
    setGrnNumber("");
    setRemarks("");
    (async () => {
      const { data, error } = await supabase
        .from("spare_parts")
        .select("id, code, name, unit_of_measure, unit_cost, current_stock")
        .eq("is_active", true)
        .order("code")
        .limit(1000);
      if (error) {
        toast.error("Failed to load spare parts");
        return;
      }
      setParts((data ?? []) as PartOption[]);
    })();
  }, [open, defaultPartId]);

  const part = useMemo(() => parts.find((p) => p.id === partId), [parts, partId]);

  // Default the cost to the part's own unit cost until the user types one.
  useEffect(() => {
    if (part) setCost(part.unit_cost != null ? String(part.unit_cost) : "");
  }, [part]);

  const isAdjust = kind !== "purchase";

  const save = async () => {
    const q = parseInt(qty, 10);
    if (!part) return toast.error("Select a spare part");
    if (!date) return toast.error("Select a date");
    if (!q || q <= 0) return toast.error("Enter a quantity greater than zero");
    if (kind === "adjust_down" && q > part.current_stock) {
      return toast.error(`Only ${part.current_stock} in stock — cannot reduce by ${q}`);
    }
    setSaving(true);
    try {
      const { error } = await supabase.from("spare_part_stock_in").insert({
        entry_date: date,
        spare_part_id: part.id,
        quantity: kind === "adjust_down" ? -q : q,
        unit_cost: cost ? parseFloat(cost) : null,
        supplier: supplier.trim() || null,
        invoice_no: invoiceNo.trim() || null,
        po_number: poNumber.trim() || null,
        grn_number: grnNumber.trim() || null,
        source: isAdjust ? "adjustment" : "purchase",
        remarks: remarks.trim() || null,
      });
      if (error) throw error;
      toast.success(kind === "adjust_down" ? "Stock reduced" : "Stock added");
      onOpenChange(false);
      onSaved?.();
    } catch (e) {
      console.error("Error saving stock in:", e);
      toast.error(e instanceof Error ? e.message : "Failed to save stock entry");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Stock In</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label>Entry type</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as Kind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="purchase">Purchase / received</SelectItem>
                  <SelectItem value="adjust_up">Stock count: increase</SelectItem>
                  <SelectItem value="adjust_down">Stock count: decrease</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date *</Label>
              <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>

          <div>
            <Label>Spare part *</Label>
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                  <span className="truncate">{part ? `${part.code} · ${part.name}` : "Search part…"}</span>
                  <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search code or name…" />
                  <CommandList>
                    <CommandEmpty>No spare part found</CommandEmpty>
                    <CommandGroup>
                      {parts.map((p) => (
                        <CommandItem
                          key={p.id}
                          value={`${p.code} ${p.name}`}
                          onSelect={() => { setPartId(p.id); setPickerOpen(false); }}
                        >
                          <Check className={cn("mr-2 h-4 w-4", p.id === partId ? "opacity-100" : "opacity-0")} />
                          <span className="truncate">{p.code} · {p.name}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {part && (
              <p className="text-xs text-muted-foreground mt-1">
                In stock now: {part.current_stock} {part.unit_of_measure ?? ""}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Quantity *</Label>
              <Input type="number" min={1} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <div>
              <Label>Unit cost (Rs.)</Label>
              <Input type="number" step="0.01" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
            </div>
          </div>

          {!isAdjust && (
            <>
              <div>
                <Label>Supplier</Label>
                <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Supplier name" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <Label>Invoice no.</Label>
                  <Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
                </div>
                <div>
                  <Label>PO no.</Label>
                  <Input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} />
                </div>
                <div>
                  <Label>GRN no.</Label>
                  <Input value={grnNumber} onChange={(e) => setGrnNumber(e.target.value)} />
                </div>
              </div>
            </>
          )}

          <div>
            <Label>{isAdjust ? "Reason" : "Remarks"}</Label>
            <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder={isAdjust ? "e.g. physical count difference" : "Optional"} />
          </div>
          {kind === "adjust_down" && (
            <p className="text-xs text-muted-foreground">
              A decrease only corrects the stock quantity; it is not counted as stock input. To record parts used on a machine, use Spare Part Issues.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
