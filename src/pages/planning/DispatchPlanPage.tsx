import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Truck, Plus, Trash2, Pencil, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const sb = supabase as any; // dispatch_plans tables are newer than the generated types

type Status = "draft" | "confirmed" | "dispatched" | "cancelled";
interface Line { planning_item_id: string; qty: string; customer_id: string; city: string; dispatch_time: string }
interface Plan {
  id: string; plan_no: string; dispatch_date: string; status: Status; remarks: string;
  dispatch_plan_lines: (Line & { id: string; qty: number; sort_order: number })[];
}

const STATUS_STYLE: Record<Status, string> = {
  draft: "bg-blue-100 text-blue-800",
  confirmed: "bg-amber-100 text-amber-800",
  dispatched: "bg-green-100 text-green-800",
  cancelled: "bg-gray-200 text-gray-600",
};
const today = () => format(new Date(), "yyyy-MM-dd");
const blankLine = (): Line => ({ planning_item_id: "", qty: "", customer_id: "", city: "", dispatch_time: "10:00" });
const fmtTime = (t: string) => format(new Date(`2000-01-01T${t.slice(0, 5)}`), "h:mm a");

export default function DispatchPlanPage() {
  const qc = useQueryClient();
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const [viewing, setViewing] = useState<Plan | null>(null);

  const { data: plans = [] } = useQuery<Plan[]>({
    queryKey: ["dispatch-plans"],
    queryFn: async () => {
      const { data, error } = await sb
        .from("dispatch_plans")
        .select("*, dispatch_plan_lines(*)")
        .order("dispatch_date", { ascending: false })
        .order("plan_no", { ascending: false });
      if (error) throw error;
      return data || [];
    },
  });
  const { data: items = [] } = useQuery({
    queryKey: ["dp-items"],
    queryFn: async () => {
      const { data } = await supabase.from("planning_items").select("id, code, name").eq("is_active", true).order("name");
      return data || [];
    },
  });
  const { data: customers = [] } = useQuery({
    queryKey: ["dp-customers"],
    queryFn: async () => {
      const { data } = await supabase.from("customers").select("id, name, city").eq("is_active", true).order("name");
      return data || [];
    },
  });
  const itemName = (id: string) => items.find((i: any) => i.id === id)?.name ?? "—";
  const custName = (id: string) => customers.find((c: any) => c.id === id)?.name ?? "—";

  const shown = plans.filter(
    (p) => (!dateFilter || p.dispatch_date === dateFilter) && (statusFilter === "all" || p.status === statusFilter),
  );
  const totalQty = (p: Plan) => p.dispatch_plan_lines.reduce((s, l) => s + Number(l.qty), 0);

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: Status }) => {
      const { error } = await sb.from("dispatch_plans").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["dispatch-plans"] }); setViewing(null); toast.success("Status updated"); },
    onError: (e: any) => toast.error(e.message || "Failed to update"),
  });

  return (
    <ERPLayout>
      <PageHeader
        title="Dispatch Plan"
        description="Plan what goes out: item, quantity, customer, city and dispatch time"
        icon={Truck}
        action={{ label: "New dispatch plan", icon: Plus, onClick: () => setEditing("new") }}
      />
      <div className="flex flex-wrap gap-3 mb-3 items-end">
        <div><Label className="text-xs">Dispatch date</Label>
          <Input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="w-44" /></div>
        <div><Label className="text-xs">Status</Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              {(["draft", "confirmed", "dispatched", "cancelled"] as Status[]).map((s) => (
                <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>))}
            </SelectContent>
          </Select></div>
        {dateFilter && <Button variant="ghost" size="sm" onClick={() => setDateFilter("")}>Clear date</Button>}
      </div>
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Plan #</TableHead><TableHead>Dispatch date</TableHead><TableHead className="text-right">Lines</TableHead>
            <TableHead className="text-right">Total qty</TableHead><TableHead>Customers</TableHead><TableHead>Cities</TableHead>
            <TableHead>Status</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">No dispatch plans found.</TableCell></TableRow>)}
            {shown.map((p) => {
              const ls = p.dispatch_plan_lines;
              return (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.plan_no}</TableCell>
                  <TableCell>{format(new Date(p.dispatch_date), "EEE d MMM yyyy")}</TableCell>
                  <TableCell className="text-right">{ls.length}</TableCell>
                  <TableCell className="text-right">{totalQty(p).toLocaleString()}</TableCell>
                  <TableCell>{[...new Set(ls.map((l) => custName(l.customer_id)))].join(", ")}</TableCell>
                  <TableCell>{[...new Set(ls.map((l) => l.city))].join(", ")}</TableCell>
                  <TableCell><Badge className={`capitalize ${STATUS_STYLE[p.status]}`} variant="secondary">{p.status}</Badge></TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setViewing(p)}>Open</Button></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent></Card>

      {editing && (
        <PlanDialog plan={editing === "new" ? null : editing} items={items} customers={customers}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["dispatch-plans"] }); }} />
      )}

      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle>{viewing.plan_no} · {format(new Date(viewing.dispatch_date), "EEE d MMM yyyy")}</DialogTitle></DialogHeader>
            {viewing.remarks && <p className="text-sm text-muted-foreground">{viewing.remarks}</p>}
            <div className="print:block">
              <Table>
                <TableHeader><TableRow><TableHead>Dispatch time</TableHead><TableHead>Item</TableHead>
                  <TableHead className="text-right">Qty</TableHead><TableHead>Customer</TableHead><TableHead>City</TableHead></TableRow></TableHeader>
                <TableBody>
                  {[...viewing.dispatch_plan_lines].sort((a, b) => a.dispatch_time.localeCompare(b.dispatch_time) || a.sort_order - b.sort_order).map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{fmtTime(l.dispatch_time)}</TableCell><TableCell>{itemName(l.planning_item_id)}</TableCell>
                      <TableCell className="text-right">{Number(l.qty).toLocaleString()}</TableCell>
                      <TableCell>{custName(l.customer_id)}</TableCell><TableCell>{l.city}</TableCell>
                    </TableRow>))}
                </TableBody>
              </Table>
            </div>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" />Print</Button>
              <div className="flex flex-wrap gap-2">
                {viewing.status === "draft" && <>
                  <Button variant="outline" onClick={() => { setEditing(viewing); setViewing(null); }}><Pencil className="h-4 w-4 mr-1" />Edit</Button>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "confirmed" })}>Confirm plan</Button></>}
                {viewing.status === "confirmed" && <>
                  <Button variant="outline" onClick={() => setStatus.mutate({ id: viewing.id, status: "draft" })}>Back to draft</Button>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "dispatched" })}>Mark dispatched</Button></>}
                {(viewing.status === "draft" || viewing.status === "confirmed") &&
                  <Button variant="destructive" onClick={() => setStatus.mutate({ id: viewing.id, status: "cancelled" })}>Cancel plan</Button>}
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </ERPLayout>
  );
}

function PlanDialog({ plan, items, customers, onClose, onSaved }: {
  plan: Plan | null; items: any[]; customers: any[]; onClose: () => void; onSaved: () => void;
}) {
  const [date, setDate] = useState(plan?.dispatch_date ?? today());
  const [remarks, setRemarks] = useState(plan?.remarks ?? "");
  const [lines, setLines] = useState<Line[]>(
    plan ? plan.dispatch_plan_lines.map((l) => ({ ...l, qty: String(l.qty), dispatch_time: l.dispatch_time.slice(0, 5) })) : [blankLine()],
  );
  const total = useMemo(() => lines.reduce((s, l) => s + (Number(l.qty) || 0), 0), [lines]);
  const patch = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));

  const save = useMutation({
    mutationFn: async (status: Status) => {
      if (!date) throw new Error("Dispatch date is required");
      if (lines.some((l) => !l.planning_item_id || !(Number(l.qty) > 0) || !l.customer_id || !l.city.trim() || !l.dispatch_time))
        throw new Error("Every line needs item, qty (> 0), customer, city and dispatch time");
      let id = plan?.id;
      if (id) {
        const { error } = await sb.from("dispatch_plans").update({ dispatch_date: date, remarks, status, updated_at: new Date().toISOString() }).eq("id", id);
        if (error) throw error;
        const { error: de } = await sb.from("dispatch_plan_lines").delete().eq("plan_id", id);
        if (de) throw de;
      } else {
        const { data, error } = await sb.from("dispatch_plans").insert({ dispatch_date: date, remarks, status }).select("id").single();
        if (error) throw error;
        id = data.id;
      }
      const { error: le } = await sb.from("dispatch_plan_lines").insert(
        lines.map((l, i) => ({
          plan_id: id, planning_item_id: l.planning_item_id, qty: Number(l.qty), customer_id: l.customer_id,
          city: l.city.trim(), dispatch_time: l.dispatch_time, sort_order: i,
        })));
      if (le) throw le;
    },
    onSuccess: () => { toast.success("Dispatch plan saved"); onSaved(); },
    onError: (e: any) => toast.error(e.message || "Failed to save"),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{plan ? `Edit ${plan.plan_no}` : "Create dispatch plan"}</DialogTitle></DialogHeader>
        <div className="grid sm:grid-cols-3 gap-3">
          <div><Label>Plan #</Label><Input disabled value={plan?.plan_no ?? "Auto"} /></div>
          <div><Label>Dispatch date *</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><Label>Remarks</Label><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" /></div>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead className="min-w-52">Item *</TableHead><TableHead className="w-28">Qty *</TableHead>
              <TableHead className="min-w-48">Customer *</TableHead><TableHead className="w-40">City *</TableHead>
              <TableHead className="w-36">Dispatch time *</TableHead><TableHead className="w-10" />
            </TableRow></TableHeader>
            <TableBody>
              {lines.map((l, i) => (
                <TableRow key={i}>
                  <TableCell><Select value={l.planning_item_id} onValueChange={(v) => patch(i, { planning_item_id: v })}>
                    <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
                    <SelectContent>{items.map((it) => <SelectItem key={it.id} value={it.id}>{it.name}</SelectItem>)}</SelectContent>
                  </Select></TableCell>
                  <TableCell><Input type="number" min={0} className="text-right" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value })} /></TableCell>
                  <TableCell><Select value={l.customer_id} onValueChange={(v) => {
                    const c = customers.find((x) => x.id === v);
                    patch(i, { customer_id: v, city: l.city || c?.city || "" });
                  }}>
                    <SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger>
                    <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                  </Select></TableCell>
                  <TableCell><Input value={l.city} onChange={(e) => patch(i, { city: e.target.value })} /></TableCell>
                  <TableCell><Input type="time" value={l.dispatch_time} onChange={(e) => patch(i, { dispatch_time: e.target.value })} /></TableCell>
                  <TableCell><Button variant="ghost" size="icon" disabled={lines.length === 1} aria-label="Remove line"
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-destructive" /></Button></TableCell>
                </TableRow>))}
            </TableBody>
          </Table>
        </div>
        <div className="flex justify-between items-center text-sm">
          <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { ...blankLine(), dispatch_time: ls[ls.length - 1]?.dispatch_time ?? "10:00" }])}>
            <Plus className="h-4 w-4 mr-1" />Add line</Button>
          <span><b>{lines.length}</b> lines · total qty <b>{total.toLocaleString()}</b></span>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate("draft")}>Save as draft</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate("confirmed")}>Save &amp; confirm</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
