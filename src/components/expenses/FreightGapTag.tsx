import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/gatePass";
import { FREIGHT_MATCH_ROLES, NO_VOUCHER_ROLES, gapAmount, type FreightGap } from "@/lib/freightGaps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Shown under an entry: "Not linked" with what can be done, or why no voucher is needed. */
export function FreightGapTag({ gap, readOnly = false }: { gap: FreightGap; readOnly?: boolean }) {
  const { roles } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const has = (list: string[]) => !readOnly && roles.some((r) => list.includes(r.role as string));

  const save = useMutation({
    mutationFn: async (value: string) => {
      const { error } = await db.rpc("petty_cash_set_no_voucher", { p_entry_id: gap.entry_id, p_reason: value });
      if (error) throw error;
    },
    onSuccess: () => {
      setOpen(false);
      setReason("");
      queryClient.invalidateQueries({ queryKey: ["petty-cash-entries", "freight-gaps"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (gap.no_voucher_reason) {
    return (
      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
        <Badge variant="secondary" className="text-[10px]">No voucher needed</Badge>
        <span>{gap.no_voucher_reason}{gap.marked_by_name ? ` — ${gap.marked_by_name}` : ""}</span>
        {has(NO_VOUCHER_ROLES) && (
          <button type="button" className="text-primary underline" disabled={save.isPending} onClick={() => save.mutate("")}>Undo</button>
        )}
      </div>
    );
  }

  const partly = Number(gap.unlinked) < Number(gap.amount);
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
      <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-[10px] text-amber-700">
        <AlertTriangle className="h-3 w-3" />{partly ? `${gapAmount(Number(gap.unlinked))} not linked` : "Not linked"}
      </Badge>
      {has(FREIGHT_MATCH_ROLES) && (
        <Link className="text-primary underline" to={`/expenses/freight-matching?entry=${gap.entry_id}&day=${gap.entry_date}`}>Link voucher</Link>
      )}
      {has(NO_VOUCHER_ROLES) && (
        <button type="button" className="text-primary underline" onClick={() => setOpen(true)}>No voucher needed</button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>No voucher needed</DialogTitle>
            <DialogDescription>{gap.entry_number} · {gap.description} · {gapAmount(Number(gap.amount))}. The verifier sees your reason.</DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="nv-reason">Reason</Label>
            <Input id="nv-reason" placeholder="e.g. unloading charges, no trip" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={!reason.trim() || save.isPending} onClick={() => save.mutate(reason)}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
