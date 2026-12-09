// Goods left over after loading and sent back to the FG store.
// Gate / store records what is going back; the STORE KEEPER counts and confirms,
// and only then is the store pass corrected to what was actually loaded.
// Rules live in supabase/migrations/20261221100000_store_pass_returns.sql.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Undo2 } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { errorMessage, fmtQty, spDb, type StorePassItem } from "@/lib/storePass";

const REASONS: Record<string, string> = {
  no_space: "No space on the vehicle",
  vehicle_capacity: "Vehicle capacity / weight",
  customer_cut: "Customer reduced the order",
  damaged: "Damaged",
  wrong_item: "Wrong item loaded",
  other: "Other",
};

type ReturnLine = {
  id: string; store_pass_item_id: string; quantity: number; packages: number;
  received_quantity: number | null; received_packages: number | null;
};
type ReturnRow = {
  id: string; return_number: string; status: "pending" | "received" | "cancelled"; reason: string;
  note: string | null; created_at: string; received_at: string | null; receive_note: string | null;
  creator: { full_name: string | null } | null; receiver: { full_name: string | null } | null;
  store_pass_return_lines: ReturnLine[];
};

const STATUS_VARIANT: Record<string, "warning" | "success" | "secondary"> = {
  pending: "warning", received: "success", cancelled: "secondary",
};

type Props = {
  storePassId: string;
  issued: boolean;
  items: StorePassItem[];
  gatePassId?: string | null;
  canRecord: boolean; // gate guard / store officer / managers
  canReceive: boolean; // the store keeper
  canManage: boolean;
  onChanged: () => void;
};

export function StorePassReturns({ storePassId, issued, items, gatePassId, canRecord, canReceive, canManage, onChanged }: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [recordOpen, setRecordOpen] = useState(false);
  const [reason, setReason] = useState("no_space");
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, { dz: string; ctn: string }>>({});
  const [receiving, setReceiving] = useState<ReturnRow | null>(null);
  const [got, setGot] = useState<Record<string, { dz: string; ctn: string }>>({});
  const [receiveNote, setReceiveNote] = useState("");

  const key = ["store-pass-returns", storePassId];
  const { data: returns = [] } = useQuery<ReturnRow[]>({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await spDb
        .from("store_pass_returns")
        .select("id, return_number, status, reason, note, created_at, received_at, receive_note, creator:app_users!store_pass_returns_created_by_fkey(full_name), receiver:app_users!store_pass_returns_received_by_fkey(full_name), store_pass_return_lines(id, store_pass_item_id, quantity, packages, received_quantity, received_packages)")
        .eq("store_pass_id", storePassId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const itemOf = (id: string) => items.find((i) => i.id === id);
  const done = (title: string) => {
    toast({ title });
    setRecordOpen(false); setReceiving(null); setQty({}); setGot({}); setNote(""); setReceiveNote("");
    queryClient.invalidateQueries({ queryKey: key });
    onChanged();
  };
  const fail = (e: unknown) => toast({ title: "Could not complete", description: errorMessage(e), variant: "destructive" });

  const record = useMutation({
    mutationFn: async () => {
      const lines = items
        .map((i) => ({ store_pass_item_id: i.id, quantity: Number(qty[i.id]?.dz || 0), packages: Number(qty[i.id]?.ctn || 0) }))
        .filter((l) => l.quantity > 0 || l.packages > 0);
      const { error } = await spDb.rpc("store_pass_return_create", {
        p_store_pass_id: storePassId, p_lines: lines, p_reason: reason, p_note: note || null, p_gate_pass_id: gatePassId ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => done("Return recorded — waiting for the store keeper to confirm"),
    onError: fail,
  });
  const receive = useMutation({
    mutationFn: async () => {
      if (!receiving) return;
      const lines = receiving.store_pass_return_lines.map((l) => ({
        line_id: l.id,
        quantity: got[l.id]?.dz !== undefined && got[l.id].dz !== "" ? Number(got[l.id].dz) : l.quantity,
        packages: got[l.id]?.ctn !== undefined && got[l.id].ctn !== "" ? Number(got[l.id].ctn) : l.packages,
      }));
      const { error } = await spDb.rpc("store_pass_return_receive", { p_return_id: receiving.id, p_lines: lines, p_note: receiveNote || null });
      if (error) throw error;
    },
    onSuccess: () => done("Received back — store pass corrected to what was loaded"),
    onError: fail,
  });
  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await spDb.rpc("store_pass_return_cancel", { p_return_id: id });
      if (error) throw error;
    },
    onSuccess: () => done("Return cancelled"),
    onError: fail,
  });

  if (!issued && returns.length === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base flex items-center gap-2"><Undo2 className="h-4 w-4" /> Returned to store</CardTitle>
        {issued && canRecord && (
          <Button size="sm" variant="outline" onClick={() => setRecordOpen(true)}>Record cartons returned</Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {returns.length === 0 && <p className="text-sm text-muted-foreground">Nothing returned. If cartons are left over after loading, record them here so the store pass matches the gate count.</p>}
        {returns.map((r) => (
          <div key={r.id} className="rounded-md border p-3 text-sm space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div><span className="font-mono font-semibold">{r.return_number}</span> <span className="text-muted-foreground">· {REASONS[r.reason] ?? r.reason} · {r.creator?.full_name ?? "—"} · {format(new Date(r.created_at), "dd MMM, HH:mm")}</span></div>
              <Badge variant={STATUS_VARIANT[r.status]}>{r.status === "pending" ? "Waiting for store" : r.status === "received" ? "Received by store" : "Cancelled"}</Badge>
            </div>
            <div className="text-xs">
              {r.store_pass_return_lines.map((l) => (
                <div key={l.id}>
                  {itemOf(l.store_pass_item_id)?.description ?? "Line"}: {fmtQty(l.quantity)} dz · {l.packages} ctn
                  {r.status === "received" && (l.received_quantity !== l.quantity || l.received_packages !== l.packages) && (
                    <span className="text-amber-700"> — store counted {fmtQty(l.received_quantity ?? 0)} dz · {l.received_packages} ctn</span>
                  )}
                </div>
              ))}
              {r.note && <div className="text-muted-foreground mt-1">{r.note}</div>}
              {r.status === "received" && <div className="text-muted-foreground mt-1">Confirmed by {r.receiver?.full_name ?? "—"} · {r.received_at ? format(new Date(r.received_at), "dd MMM, HH:mm") : ""}</div>}
            </div>
            {r.status === "pending" && (
              <div className="flex gap-2">
                {canReceive && <Button size="sm" onClick={() => { setReceiving(r); setGot({}); }}>Count &amp; confirm received</Button>}
                {canManage && <Button size="sm" variant="ghost" onClick={() => cancel.mutate(r.id)} disabled={cancel.isPending}>Cancel return</Button>}
              </div>
            )}
          </div>
        ))}
      </CardContent>

      <Dialog open={recordOpen} onOpenChange={(o) => { if (!o) setRecordOpen(false); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Cartons returned to the store</DialogTitle>
            <DialogDescription>Enter only what is going back. The store pass is corrected once the store keeper counts and confirms it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Table>
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">On pass</TableHead><TableHead className="w-24">Return dz</TableHead><TableHead className="w-24">Return ctn</TableHead></TableRow></TableHeader>
              <TableBody>
                {items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="text-sm">{i.description}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{fmtQty(i.quantity)} dz · {i.packages ?? 0} ctn</TableCell>
                    <TableCell><Input type="number" min={0} step="any" value={qty[i.id]?.dz ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: { dz: e.target.value, ctn: qty[i.id]?.ctn ?? "" } })} /></TableCell>
                    <TableCell><Input type="number" min={0} step={1} value={qty[i.id]?.ctn ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: { dz: qty[i.id]?.dz ?? "", ctn: e.target.value } })} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div>
              <Label>Reason</Label>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(REASONS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Note (optional)</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecordOpen(false)}>Close</Button>
            <Button onClick={() => record.mutate()} disabled={record.isPending}>Record return</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!receiving} onOpenChange={(o) => { if (!o) setReceiving(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Confirm {receiving?.return_number} received</DialogTitle>
            <DialogDescription>Count what physically came back to the FG store. Leave a figure as it is if it matches. The store pass is reduced by what you confirm.</DialogDescription>
          </DialogHeader>
          <Table>
            <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Declared</TableHead><TableHead className="w-24">Received dz</TableHead><TableHead className="w-24">Received ctn</TableHead></TableRow></TableHeader>
            <TableBody>
              {receiving?.store_pass_return_lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="text-sm">{itemOf(l.store_pass_item_id)?.description}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{fmtQty(l.quantity)} dz · {l.packages} ctn</TableCell>
                  <TableCell><Input type="number" min={0} step="any" placeholder={String(l.quantity)} value={got[l.id]?.dz ?? ""} onChange={(e) => setGot({ ...got, [l.id]: { dz: e.target.value, ctn: got[l.id]?.ctn ?? "" } })} /></TableCell>
                  <TableCell><Input type="number" min={0} step={1} placeholder={String(l.packages)} value={got[l.id]?.ctn ?? ""} onChange={(e) => setGot({ ...got, [l.id]: { dz: got[l.id]?.dz ?? "", ctn: e.target.value } })} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div><Label>Note (optional)</Label><Textarea value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} rows={2} /></div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiving(null)}>Close</Button>
            <Button onClick={() => receive.mutate()} disabled={receive.isPending}>Confirm received</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
