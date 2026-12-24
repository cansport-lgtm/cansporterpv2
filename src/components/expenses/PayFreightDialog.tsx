import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage, gpDb, todayPk } from "@/lib/gatePass";
import {
  VOUCHER_SELECT, fmtRs, modeLabel, voucherGoods, voucherParty, voucherSource, type FreightVoucher,
} from "@/lib/gatePassFreight";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type PayFreightResult = {
  entry_id: string;
  entry_number: string;
  statement_id: string | null;
  statement_number: string | null;
  voucher_count: number;
  total_amount: number;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Vouchers ticked when the dialog opens. */
  preselectedIds?: string[];
  /** yyyy-MM-dd of the petty cash day the entry goes on. Default today (Pakistan). */
  entryDate?: string;
  /** Let the cashier change the day (Freight Vouchers page). On the Petty Cash page the day is the one on screen. */
  dateEditable?: boolean;
  onPaid?: (result: PayFreightResult) => void;
};

/**
 * Pay freight vouchers from petty cash. One voucher → one expense entry; several trips of one
 * transporter → one entry for the total and a payment statement (FPS-…). The entry and the vouchers'
 * "paid" status are written by one database function (petty_cash_pay_freight), so they cannot disagree.
 */
export function PayFreightDialog({ open, onOpenChange, preselectedIds = [], entryDate, dateEditable = false, onPaid }: Props) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [date, setDate] = useState(entryDate ?? todayPk());
  const [categoryId, setCategoryId] = useState("auto");
  const [remark, setRemark] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected(preselectedIds);
      setDate(entryDate ?? todayPk());
      setCategoryId("auto");
      setRemark("");
      setSearch("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { data: unpaid = [], isLoading } = useQuery<FreightVoucher[]>({
    queryKey: ["gate-pass-freight-vouchers", "unpaid"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await gpDb.from("gate_pass_freight_vouchers").select(VOUCHER_SELECT)
        .eq("status", "unpaid").order("voucher_date").order("voucher_number");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: categories = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["expense-categories-petty-cash"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await db.from("expense_categories").select("*")
        .eq("category_type", "petty_cash").eq("is_active", true).order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const chosen = useMemo(() => unpaid.filter((v) => selected.includes(v.id)), [unpaid, selected]);
  const transporters = useMemo(
    () => new Set(chosen.map((v) => (v.transporter_id ?? v.transporter_name.toLowerCase()))),
    [chosen],
  );
  const total = chosen.reduce((s, v) => s + Number(v.amount), 0);
  const lockedTransporter = chosen[0] ? (chosen[0].transporter_id ?? chosen[0].transporter_name.toLowerCase()) : null;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unpaid.filter((v) =>
      !q || [v.voucher_number, v.transporter_name, v.grn_number, v.sample_receipt_number, v.gate_passes?.pass_number, v.dispatch_numbers, v.supplier_name, v.customer_names]
        .some((x) => (x ?? "").toLowerCase().includes(q)));
  }, [unpaid, search]);

  const toggle = (v: FreightVoucher) =>
    setSelected((cur) => (cur.includes(v.id) ? cur.filter((x) => x !== v.id) : [...cur, v.id]));

  const pay = async () => {
    setBusy(true);
    try {
      const { data, error } = await db.rpc("petty_cash_pay_freight", {
        p_voucher_ids: selected,
        p_data: {
          entry_date: date,
          category_id: categoryId === "auto" ? "" : categoryId,
          remark,
        },
      });
      if (error) throw error;
      const result = data as PayFreightResult;
      toast.success(`${result.entry_number}: ${fmtRs(result.total_amount)} paid for ${result.voucher_count} voucher${result.voucher_count === 1 ? "" : "s"}`);
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-log"] });
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-voucher-events"] });
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-by-pass"] });
      queryClient.invalidateQueries({ queryKey: ["petty-cash-entries"] });
      onOpenChange(false);
      onPaid?.(result);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pay freight from petty cash</DialogTitle>
          <DialogDescription>
            Ticking vouchers makes one petty cash expense entry for them and marks them paid. Several trips must be one transporter's;
            they are paid together on a payment statement.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="pf-date">Petty cash day</Label>
            <Input id="pf-date" type="date" max={todayPk()} value={date} disabled={!dateEditable}
              onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label>Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Automatic (Bykea for rides, else Gate out expenses)</SelectItem>
                {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2">
            <Label htmlFor="pf-search">Find voucher</Label>
            <Input id="pf-search" placeholder="Voucher, transporter, GP / GRN, party…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>

        <div className="rounded-md border max-h-72 overflow-y-auto divide-y">
          {isLoading && <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
          {!isLoading && visible.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">{unpaid.length === 0 ? "No unpaid freight vouchers." : "No voucher matches."}</p>
          )}
          {visible.map((v) => {
            const key = v.transporter_id ?? v.transporter_name.toLowerCase();
            const blocked = lockedTransporter !== null && key !== lockedTransporter && !selected.includes(v.id);
            return (
              <label key={v.id} className={`flex items-start gap-3 p-3 text-sm ${blocked ? "opacity-40" : "cursor-pointer hover:bg-muted/40"}`}>
                <Checkbox checked={selected.includes(v.id)} disabled={blocked} onCheckedChange={() => toggle(v)} className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{v.voucher_number}</span>
                    <Badge variant="secondary">{v.direction === "inward" ? "Inward" : "Outward"}</Badge>
                    <span className="font-medium">{v.transporter_name}</span>
                    <span className="text-muted-foreground">· {modeLabel(v.mode)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {[voucherSource(v), voucherGoods(v), voucherParty(v)].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="font-semibold whitespace-nowrap">{fmtRs(v.amount)}</span>
              </label>
            );
          })}
        </div>
        {transporters.size > 0 && lockedTransporter !== null && (
          <p className="text-xs text-muted-foreground">Other transporters are greyed out: one entry pays one transporter.</p>
        )}

        <div>
          <Label htmlFor="pf-remark">Remark (optional)</Label>
          <Input id="pf-remark" value={remark} onChange={(e) => setRemark(e.target.value)} />
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Back</Button>
          <Button disabled={busy || selected.length === 0} onClick={pay}>
            <Banknote className="h-4 w-4 mr-1" />
            {selected.length === 0 ? "Tick vouchers to pay" : `Pay ${fmtRs(total)} from petty cash`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
