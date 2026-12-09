import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Truck, Plus, Trash2, Pencil, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { printDispatchPlan, shareDispatchPlanJpeg } from "@/lib/dispatchPlanDoc";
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

type Status = "draft" | "confirmed" | "store_ready" | "at_dock" | "dispatched" | "cancelled";
const STATUS_LABEL: Record<Status, string> = {
  draft: "Draft", confirmed: "Confirmed", store_ready: "Stock ready at store", at_dock: "Stock at DOCK", dispatched: "Stock dispatched", cancelled: "Cancelled",
};
// A plan stays editable until it is marked dispatched (or cancelled).
const isOpen = (s: Status) => s === "draft" || s === "confirmed" || s === "store_ready" || s === "at_dock";
interface GroupItem { item_name: string; qty: string }
interface Group { key?: string; customer_name: string; city: string; adda: string; items: GroupItem[] }
const blankGroup = (): Group => ({ customer_name: "", city: "", adda: "", items: [{ item_name: "", qty: "" }] });
interface Line { customer_name: string; item_name: string; qty: string; city: string; adda: string }
interface Plan {
  id: string; plan_no: string; dispatch_date: string; dispatch_time: string; status: Status; store_ready_at: string | null; at_dock_at: string | null; remarks: string;
  dispatch_plan_lines: (Line & { id: string; sort_order: number })[];
}

const STATUS_STYLE: Record<Status, string> = {
  draft: "bg-blue-100 text-blue-800",
  confirmed: "bg-amber-100 text-amber-800",
  store_ready: "bg-sky-100 text-sky-800",
  at_dock: "bg-purple-100 text-purple-800",
  dispatched: "bg-green-100 text-green-800",
  cancelled: "bg-gray-200 text-gray-600",
};
const today = () => format(new Date(), "yyyy-MM-dd");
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

  const shown = plans.filter(
    (p) => (!dateFilter || p.dispatch_date === dateFilter) && (statusFilter === "all" || p.status === statusFilter),
  );

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: Status }) => {
      const { error } = await sb.from("dispatch_plans").update({
        status,
        updated_at: new Date().toISOString(),
        // Times the stock became ready at store / reached the DOCK: stamped on entering that status, cleared if it goes back.
        ...(status === "store_ready" ? { store_ready_at: new Date().toISOString(), at_dock_at: null }
          : status === "at_dock" ? { at_dock_at: new Date().toISOString() }
          : status === "draft" || status === "confirmed" ? { store_ready_at: null, at_dock_at: null } : {}),
      }).eq("id", id);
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
              {(["draft", "confirmed", "store_ready", "at_dock", "dispatched", "cancelled"] as Status[]).map((s) => (
                <SelectItem key={s} value={s} >{STATUS_LABEL[s]}</SelectItem>))}
            </SelectContent>
          </Select></div>
        {dateFilter && <Button variant="ghost" size="sm" onClick={() => setDateFilter("")}>Clear date</Button>}
      </div>
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Plan #</TableHead><TableHead>Dispatch date</TableHead><TableHead>Time</TableHead><TableHead className="text-right">Lines</TableHead>
            <TableHead>Customers</TableHead><TableHead>Cities</TableHead>
            <TableHead>Status</TableHead><TableHead>Ready at store</TableHead><TableHead>Stock at DOCK</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-8">No dispatch plans found.</TableCell></TableRow>)}
            {shown.map((p) => {
              const ls = p.dispatch_plan_lines;
              return (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.plan_no}</TableCell>
                  <TableCell>{format(new Date(p.dispatch_date), "EEE d MMM yyyy")}</TableCell>
                  <TableCell>{fmtTime(p.dispatch_time)}</TableCell>
                  <TableCell className="text-right">{ls.length}</TableCell>
                  <TableCell>{[...new Set(ls.map((l) => l.customer_name))].join(", ")}</TableCell>
                  <TableCell>{[...new Set(ls.map((l) => l.city))].join(", ")}</TableCell>
                  <TableCell><Badge className={STATUS_STYLE[p.status]} variant="secondary">{STATUS_LABEL[p.status]}</Badge></TableCell>
                  <TableCell>{p.store_ready_at ? format(new Date(p.store_ready_at), "d MMM, h:mm a") : "—"}</TableCell>
                  <TableCell>{p.at_dock_at ? format(new Date(p.at_dock_at), "d MMM, h:mm a") : "—"}</TableCell>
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
            <DialogHeader><DialogTitle>{viewing.plan_no} · {format(new Date(viewing.dispatch_date), "EEE d MMM yyyy")}, {fmtTime(viewing.dispatch_time)}</DialogTitle></DialogHeader>
            {viewing.remarks && <p className="text-sm text-muted-foreground">{viewing.remarks}</p>}
            <div>
              <Table>
                <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Item</TableHead>
                  <TableHead>Qty</TableHead><TableHead>City</TableHead><TableHead>Adda</TableHead></TableRow></TableHeader>
                <TableBody>
                  {[...viewing.dispatch_plan_lines].sort((a, b) => a.sort_order - b.sort_order).map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{l.customer_name}</TableCell><TableCell>{l.item_name}</TableCell>
                      <TableCell>{l.qty}</TableCell><TableCell>{l.city}</TableCell><TableCell>{l.adda || "—"}</TableCell>
                    </TableRow>))}
                </TableBody>
              </Table>
            </div>
            <DialogFooter className="gap-2 sm:justify-between">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => printDispatchPlan({ ...viewing, lines: viewing.dispatch_plan_lines })}><Printer className="h-4 w-4 mr-1" />Print</Button>
                <Button variant="outline" onClick={async () => {
                  try {
                    const r = await shareDispatchPlanJpeg({ ...viewing, lines: viewing.dispatch_plan_lines });
                    if (r === "downloaded") toast.success("Image downloaded - attach it in WhatsApp");
                  } catch (e: any) { toast.error(e.message || "Could not share"); }
                }}><Share2 className="h-4 w-4 mr-1" />Share JPEG (WhatsApp)</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {isOpen(viewing.status) &&
                  <Button variant="outline" onClick={() => { setEditing(viewing); setViewing(null); }}><Pencil className="h-4 w-4 mr-1" />Edit</Button>}
                {viewing.status === "draft" && <>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "confirmed" })}>Confirm plan</Button></>}
                {viewing.status === "confirmed" && <>
                  <Button variant="outline" onClick={() => setStatus.mutate({ id: viewing.id, status: "draft" })}>Back to draft</Button>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "store_ready" })}>Stock ready at store</Button></>}
                {viewing.status === "store_ready" && <>
                  <Button variant="outline" onClick={() => setStatus.mutate({ id: viewing.id, status: "confirmed" })}>Back to confirmed</Button>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "at_dock" })}>Stock at DOCK</Button></>}
                {viewing.status === "at_dock" && <>
                  <Button variant="outline" onClick={() => setStatus.mutate({ id: viewing.id, status: "store_ready" })}>Back to ready at store</Button>
                  <Button onClick={() => setStatus.mutate({ id: viewing.id, status: "dispatched" })}>Stock dispatched</Button></>}
                {isOpen(viewing.status) &&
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
  const [time, setTime] = useState(plan?.dispatch_time?.slice(0, 5) ?? "10:00");
  const [remarks, setRemarks] = useState(plan?.remarks ?? "");
  // Lines are edited grouped by customer (customer / city / adda entered once); they are flattened again on save.
  const [groups, setGroups] = useState<Group[]>(() => {
    if (!plan) return [blankGroup()];
    const out: Group[] = [];
    for (const l of plan.dispatch_plan_lines) {
      const key = [l.customer_name, l.city, l.adda ?? ""].map((x) => x.trim().toLowerCase()).join("|");
      let g = out.find((x) => x.key === key);
      if (!g) { g = { key, customer_name: l.customer_name, city: l.city, adda: l.adda ?? "", items: [] }; out.push(g); }
      g.items.push({ item_name: l.item_name, qty: l.qty });
    }
    return out.length ? out : [blankGroup()];
  });
  const patchGroup = (gi: number, p: Partial<Group>) => setGroups((gs) => gs.map((g, j) => (j === gi ? { ...g, ...p } : g)));
  const patchItem = (gi: number, ii: number, p: Partial<GroupItem>) =>
    setGroups((gs) => gs.map((g, j) => (j === gi ? { ...g, items: g.items.map((it, k) => (k === ii ? { ...it, ...p } : it)) } : g)));
  const addItem = (gi: number) => setGroups((gs) => gs.map((g, j) => (j === gi ? { ...g, items: [...g.items, { item_name: "", qty: "" }] } : g)));
  const removeItem = (gi: number, ii: number) =>
    setGroups((gs) => gs.map((g, j) => (j === gi ? { ...g, items: g.items.filter((_, k) => k !== ii) } : g)));
  const lines: Line[] = groups.flatMap((g) => g.items.map((it) => ({ customer_name: g.customer_name, city: g.city, adda: g.adda, ...it })));

  const save = useMutation({
    mutationFn: async (status: Status) => {
      if (!date || !time) throw new Error("Dispatch date and time are required");
      if (groups.some((g) => g.items.length === 0)) throw new Error("Every customer needs at least one item");
      if (lines.some((l) => !l.item_name.trim() || !l.qty.trim() || !l.customer_name.trim() || !l.city.trim()))
        throw new Error("Every line needs customer, item, qty and city");
      let id = plan?.id;
      if (id) {
        const { error } = await sb.from("dispatch_plans").update({ dispatch_date: date, dispatch_time: time, remarks, status, updated_at: new Date().toISOString() }).eq("id", id);
        if (error) throw error;
        const { error: de } = await sb.from("dispatch_plan_lines").delete().eq("plan_id", id);
        if (de) throw de;
      } else {
        const { data, error } = await sb.from("dispatch_plans").insert({ dispatch_date: date, dispatch_time: time, remarks, status }).select("id").single();
        if (error) throw error;
        id = data.id;
      }
      const { error: le } = await sb.from("dispatch_plan_lines").insert(
        lines.map((l, i) => ({
          plan_id: id, item_name: l.item_name.trim(), qty: l.qty.trim(), customer_name: l.customer_name.trim(),
          city: l.city.trim(), adda: l.adda.trim(), sort_order: i,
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
        <div className="grid sm:grid-cols-4 gap-3">
          <div><Label>Plan #</Label><Input disabled value={plan?.plan_no ?? "Auto"} /></div>
          <div><Label>Dispatch date *</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><Label>Dispatch time *</Label><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></div>
          <div><Label>Remarks</Label><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" /></div>
        </div>
        <datalist id="dp-item-list">{items.map((it) => <option key={it.id} value={it.name} />)}</datalist>
        <datalist id="dp-customer-list">{customers.map((c) => <option key={c.id} value={c.name} />)}</datalist>
        <div className="space-y-3">
          {groups.map((g, gi) => (
            <div key={gi} className="rounded-lg border bg-muted/30 p-3 space-y-3">
              <div className="grid sm:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end">
                <div><Label>Customer *</Label><Input list="dp-customer-list" placeholder="Customer" value={g.customer_name} onChange={(e) => {
                  const v = e.target.value;
                  const c = customers.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
                  patchGroup(gi, { customer_name: v, city: g.city || c?.city || "" });
                }} /></div>
                <div><Label>City *</Label><Input value={g.city} onChange={(e) => patchGroup(gi, { city: e.target.value })} /></div>
                <div><Label>Adda</Label><Input placeholder="Optional" value={g.adda} onChange={(e) => patchGroup(gi, { adda: e.target.value })} /></div>
                <Button variant="ghost" size="sm" disabled={groups.length === 1} onClick={() => setGroups((gs) => gs.filter((_, j) => j !== gi))}>
                  <Trash2 className="h-4 w-4 mr-1 text-destructive" />Remove customer</Button>
              </div>
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_10rem_2.5rem] gap-2 text-xs font-medium text-muted-foreground"><span>Item *</span><span>Qty *</span><span /></div>
                {g.items.map((it, ii) => (
                  <div key={ii} className="grid grid-cols-[1fr_10rem_2.5rem] gap-2">
                    <Input data-dp-item={gi} list="dp-item-list" placeholder="Item" value={it.item_name} onChange={(e) => patchItem(gi, ii, { item_name: e.target.value })} />
                    <Input placeholder="e.g. 5×12" value={it.qty} onChange={(e) => patchItem(gi, ii, { qty: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && ii === g.items.length - 1) {
                          e.preventDefault(); addItem(gi);
                          setTimeout(() => { const el = document.querySelectorAll<HTMLInputElement>(`[data-dp-item="${gi}"]`); el[el.length - 1]?.focus(); }, 0);
                        }
                      }} />
                    <Button variant="ghost" size="icon" disabled={g.items.length === 1} aria-label="Remove item" onClick={() => removeItem(gi, ii)}>
                      <Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </div>))}
                <Button variant="outline" size="sm" onClick={() => addItem(gi)}><Plus className="h-4 w-4 mr-1" />Add item</Button>
              </div>
            </div>))}
        </div>
        <div className="flex justify-between items-center text-sm">
          <Button variant="outline" size="sm" onClick={() => setGroups((gs) => [...gs, blankGroup()])}>
            <Plus className="h-4 w-4 mr-1" />Add another customer</Button>
          <span><b>{groups.length}</b> customers · <b>{lines.length}</b> items</span>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {plan && (plan.status === "confirmed" || plan.status === "store_ready" || plan.status === "at_dock") ? (
            // Editing keeps the current status; a plan stays editable until it is marked dispatched.
            <Button disabled={save.isPending} onClick={() => save.mutate(plan.status)}>Save changes</Button>
          ) : (<>
            <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate("draft")}>Save as draft</Button>
            <Button disabled={save.isPending} onClick={() => save.mutate("confirmed")}>Save &amp; confirm</Button>
          </>)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
