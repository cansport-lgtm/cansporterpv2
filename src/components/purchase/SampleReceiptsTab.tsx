import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { Eye, Plus, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { DataTable } from "@/components/shared/DataTable";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { PhotoInput } from "@/components/gate-pass/PhotoInput";
import { CompanyFreightFields, emptyGrnFreight, grnFreightError, grnFreightPayload, type GrnFreightFormState } from "@/components/purchase/GRNFreightSection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { errorMessage, gpDb, photoUrl, todayPk } from "@/lib/gatePass";
import { giDb, fmtInAt, type InwardEntry } from "@/lib/gateInward";
import { fmtRs, modeLabel, printFreightVoucherById, voucherStatusMeta } from "@/lib/gatePassFreight";
import {
  RECEIPT_PAYERS, RECEIPT_TYPES, SAMPLE_RECEIPT_SELECT, itemsSummary, printSampleReceipt, receiptItems,
  receiptPayerLabel, receiptTypeLabel, receiptVoucher,
  type SampleReceipt, type SampleReceiptPayer, type SampleReceiptType,
} from "@/lib/sampleReceipts";
import { cn } from "@/lib/utils";

type ItemRow = { description: string; quantity: string; unit: string };
const emptyItem = (): ItemRow => ({ description: "", quantity: "", unit: "" });

const emptyForm = () => ({
  receipt_date: todayPk(),
  receipt_type: "sample" as SampleReceiptType,
  from: "",          // "s:<supplier id>" | "c:<customer id>" | ""
  party_name: "",    // typed when from is ""
  courier_ref: "",
  handed_to: "",
  remarks: "",
  photo_path: "",
  gate_inward_id: "",
  payer: "" as SampleReceiptPayer | "",
  items: [emptyItem()],
});
type Form = ReturnType<typeof emptyForm>;

/** The company-paid fields, checked with the same rules as on a GRN. */
const freightError = (payer: Form["payer"], freight: GrnFreightFormState) =>
  !payer ? "Freight: say who paid for bringing it"
    : payer === "company" ? grnFreightError({ ...freight, payer: "company" }) : null;

/** The "Samples & documents" tab of the Goods Receipt page. */
export function SampleReceiptsTab({ canCreate }: { canCreate: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const ginParam = searchParams.get("gin");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  // Opened from a gate inward entry ("Receive sample / document").
  useEffect(() => {
    if (ginParam && canCreate) setDialogOpen(true);
  }, [ginParam, canCreate]);

  const closeForm = () => {
    setDialogOpen(false);
    if (ginParam) setSearchParams({ tab: "samples" }, { replace: true });
  };

  const { data: receipts = [], isLoading, error } = useQuery<SampleReceipt[]>({
    queryKey: ["sample-receipts"],
    queryFn: async () => {
      const { data, error } = await gpDb.from("sample_receipts").select(SAMPLE_RECEIPT_SELECT)
        .order("receipt_number", { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });
  const viewing = receipts.find((r) => r.id === viewId) ?? null;

  const printVoucher = (id: string) =>
    printFreightVoucherById(id).catch((e) => toast.error(errorMessage(e)));

  const freightCell = (r: SampleReceipt) => {
    if (r.payer !== "company") return <span className="text-xs">{receiptPayerLabel(r.payer)}</span>;
    const v = receiptVoucher(r);
    const st = v ? voucherStatusMeta(v.status) : null;
    return (
      <div className="text-xs whitespace-nowrap">
        {v && (
          <button type="button" className="font-mono text-primary hover:underline" title="Print freight voucher"
            onClick={() => printVoucher(v.id)}>{v.voucher_number}</button>
        )}
        {st && <> <Badge variant={st.variant} className="text-[10px] px-1.5 py-0">{st.label}</Badge></>}
        <div className="text-muted-foreground">{fmtRs(r.amount)} · {r.transporter_name}</div>
      </div>
    );
  };

  const columns = [
    { key: "receipt_number", header: "SR #" },
    { key: "receipt_date", header: "Date", render: (r: SampleReceipt) => format(new Date(r.receipt_date), "dd/MM/yyyy") },
    { key: "receipt_type", header: "Type", render: (r: SampleReceipt) => receiptTypeLabel(r.receipt_type) },
    { key: "party_name", header: "From" },
    { key: "items", header: "Received", render: (r: SampleReceipt) => <span className="text-xs line-clamp-2 max-w-[240px]">{itemsSummary(r)}</span> },
    { key: "handed_to", header: "Handed to" },
    { key: "freight", header: "Freight", render: freightCell },
    {
      key: "status", header: "Status",
      render: (r: SampleReceipt) => <Badge variant={r.status === "cancelled" ? "destructive" : "success"}>{r.status}</Badge>,
    },
    {
      key: "id", header: "Actions",
      render: (r: SampleReceipt) => (
        <div className="flex">
          <Button variant="ghost" size="icon" title="View" onClick={() => setViewId(r.id)}><Eye className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" title="Print receipt" onClick={() => printSampleReceipt(r)}><Printer className="h-4 w-4" /></Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Things that came in without a purchase order. They do not change stock or any account.</p>
        {canCreate && (
          <Button onClick={() => setDialogOpen(true)}><Plus className="mr-2 h-4 w-4" /> Receive sample / document</Button>
        )}
      </div>

      {error ? (
        <p className="text-sm text-destructive">Could not load receipts: {errorMessage(error)}</p>
      ) : isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <DataTable columns={columns} data={receipts} emptyMessage="Nothing received yet" />
      )}

      <Dialog open={dialogOpen} onOpenChange={(o) => (o ? setDialogOpen(true) : closeForm())}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Receive sample / document</DialogTitle></DialogHeader>
          {dialogOpen && <ReceiptForm gin={ginParam} onDone={closeForm} />}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(viewing)} onOpenChange={(o) => !o && setViewId(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {viewing && <ReceiptView receipt={viewing} canCreate={canCreate} onPrintVoucher={printVoucher} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ReceiptForm({ gin, onDone }: { gin: string | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(emptyForm);
  const [freight, setFreight] = useState<GrnFreightFormState>(emptyGrnFreight);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setItem = (i: number, patch: Partial<ItemRow>) =>
    set({ items: form.items.map((row, n) => (n === i ? { ...row, ...patch } : row)) });

  const { data: parties = [] } = useQuery({
    queryKey: ["sample-receipt-parties"],
    queryFn: async () => {
      const [s, c] = await Promise.all([
        gpDb.from("suppliers").select("id, name").eq("is_active", true).order("name"),
        gpDb.from("customers").select("id, name").eq("is_active", true).order("name"),
      ]);
      const list = (rows: { id: string; name: string }[] | null, prefix: string, kind: string) =>
        (rows ?? []).map((r) => ({ value: `${prefix}:${r.id}`, label: r.name, secondary: `· ${kind}` }));
      return [...list(s.data, "s", "supplier"), ...list(c.data, "c", "customer")];
    },
  });

  // Sample / other vehicles waiting at the gate.
  const { data: inward = [] } = useQuery<InwardEntry[]>({
    queryKey: ["gate-inward", "for-sample-receipt"],
    queryFn: async () => {
      const { data, error } = await giDb.from("v_gate_inward_register").select("*")
        .in("entry_kind", ["sample", "other"]).eq("status", "at_gate").order("in_at");
      if (error) return [];
      return data ?? [];
    },
  });

  const pickInward = (id: string) => {
    const e = inward.find((x) => x.id === id);
    if (!e) return;
    setForm((f) => ({
      ...f,
      gate_inward_id: id,
      from: f.from || (e.supplier_id ? `s:${e.supplier_id}` : ""),
      party_name: f.party_name || (e.supplier_id ? "" : e.party_name ?? ""),
      courier_ref: f.courier_ref || e.challan_number || "",
    }));
    setFreight((fr) => ({
      ...fr,
      vehicle_number: fr.vehicle_number || e.vehicle_number || "",
      driver_name: fr.driver_name || e.driver_name || "",
      driver_contact: fr.driver_contact || e.driver_contact || "",
    }));
  };

  useEffect(() => {
    if (gin && !form.gate_inward_id) pickInward(gin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gin, inward]);

  const problem =
    !form.from && !form.party_name.trim() ? "Say who it is from"
      : !form.items.some((i) => i.description.trim()) ? "Describe what was received"
        : !form.handed_to.trim() ? "Say who it was handed to"
          : freightError(form.payer, freight);

  const save = useMutation({
    mutationFn: async () => {
      const [prefix, partyId] = form.from.split(":");
      const fr = form.payer === "company" ? grnFreightPayload({ ...freight, payer: "company" }) : {};
      const { data, error } = await gpDb.rpc("sample_receipt_save", {
        p_data: {
          ...fr,
          freight_note: freight.note,
          payer: form.payer,
          receipt_date: form.receipt_date,
          receipt_type: form.receipt_type,
          supplier_id: prefix === "s" ? partyId : null,
          customer_id: prefix === "c" ? partyId : null,
          party_name: form.from ? null : form.party_name,
          courier_ref: form.courier_ref,
          handed_to: form.handed_to,
          remarks: form.remarks,
          photo_path: form.photo_path,
          gate_inward_id: form.gate_inward_id || null,
          items: form.items.filter((i) => i.description.trim()),
        },
      });
      if (error) throw error;
      return data as { receipt_number: string; voucher_id: string | null; voucher_number: string | null };
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["sample-receipts"] });
      queryClient.invalidateQueries({ queryKey: ["gate-inward"] });
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-vouchers"] });
      toast.success(`${r.receipt_number} saved${r.voucher_number ? ` with freight voucher ${r.voucher_number}` : ""}`);
      if (r.voucher_id) printFreightVoucherById(r.voucher_id).catch((e) => toast.error(errorMessage(e)));
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="grid gap-4 py-2">
      {inward.length > 0 && (
        <div className="space-y-1">
          <Label>Gate inward entry (if the gate recorded it)</Label>
          <SearchableSelect value={form.gate_inward_id} onValueChange={pickInward} placeholder="None" sortAlpha={false}
            options={inward.map((e) => ({
              value: e.id, label: e.entry_number,
              secondary: `· ${e.party_name} · ${e.vehicle_number} · in ${fmtInAt(e.in_at)}`,
              search: `${e.party_name} ${e.vehicle_number}`,
            }))} />
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label>What came? *</Label>
          <div className="flex gap-2">
            {RECEIPT_TYPES.map((t) => (
              <Button key={t.value} type="button" className="flex-1" aria-pressed={form.receipt_type === t.value}
                variant={form.receipt_type === t.value ? "default" : "outline"}
                onClick={() => set({ receipt_type: t.value })}>{t.label}</Button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="sr-date">Receipt date *</Label>
          <Input id="sr-date" type="date" max={todayPk()} value={form.receipt_date} onChange={(e) => set({ receipt_date: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label>Received from (supplier or customer)</Label>
          <SearchableSelect value={form.from} onValueChange={(v) => set({ from: v })} placeholder="Choose, or type the name below" options={parties} />
          {form.from && (
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => set({ from: "" })}>Type a name instead</button>
          )}
        </div>
        {!form.from && (
          <div className="space-y-1">
            <Label htmlFor="sr-party">Or name *</Label>
            <Input id="sr-party" value={form.party_name} placeholder="Person, firm, courier sender…" onChange={(e) => set({ party_name: e.target.value })} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="sr-ref">Courier / reference no.</Label>
          <Input id="sr-ref" value={form.courier_ref} placeholder="TCS, bilty or ride number" onChange={(e) => set({ courier_ref: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sr-handed">Handed to *</Label>
          <Input id="sr-handed" value={form.handed_to} placeholder="Who took it inside" onChange={(e) => set({ handed_to: e.target.value })} />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Items *</Label>
        {form.items.map((row, i) => (
          <div key={i} className="flex gap-2">
            <Input className="flex-1" aria-label={`Description ${i + 1}`} placeholder="Description" value={row.description}
              onChange={(e) => setItem(i, { description: e.target.value })} />
            <Input className="w-20" type="number" min="0" step="any" aria-label={`Quantity ${i + 1}`} placeholder="Qty" value={row.quantity}
              onChange={(e) => setItem(i, { quantity: e.target.value })} />
            <Input className="w-24" aria-label={`Unit ${i + 1}`} placeholder="Unit" value={row.unit}
              onChange={(e) => setItem(i, { unit: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" title="Remove line" disabled={form.items.length === 1}
              onClick={() => set({ items: form.items.filter((_, n) => n !== i) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => set({ items: [...form.items, emptyItem()] })}>
          <Plus className="h-4 w-4 mr-1" /> Add line
        </Button>
      </div>

      <div className="space-y-3 rounded-lg border p-3">
        <Label>Freight *</Label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {RECEIPT_PAYERS.map((p) => (
            <button key={p.value} type="button" aria-pressed={form.payer === p.value} onClick={() => set({ payer: p.value })}
              className={cn("text-left rounded-xl border p-3 transition-colors flex flex-col gap-1",
                form.payer === p.value ? "border-primary ring-2 ring-primary bg-primary/5" : "hover:bg-muted/50")}>
              <span className="font-semibold text-sm">{p.label}</span>
              <span className="text-xs text-muted-foreground leading-snug">{p.description}</span>
            </button>
          ))}
        </div>
        {form.payer === "company" && <CompanyFreightFields value={freight} onChange={setFreight} idPrefix="sr-fr" />}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label>Photo</Label>
          <PhotoInput id="sr-photo" label="Take or choose a photo" folder="sample-receipts" value={form.photo_path}
            onChange={(p) => set({ photo_path: p })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sr-remarks">Remarks</Label>
          <Textarea id="sr-remarks" rows={4} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {problem && <p className="text-xs text-muted-foreground mr-auto">{problem}</p>}
        <Button variant="outline" onClick={onDone}>Cancel</Button>
        <Button disabled={Boolean(problem) || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save receipt"}
        </Button>
      </div>
    </div>
  );
}

function ReceiptView({ receipt: r, canCreate, onPrintVoucher }: {
  receipt: SampleReceipt; canCreate: boolean; onPrintVoucher: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { user, roles } = useAuth();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const v = receiptVoucher(r);
  const url = photoUrl(r.photo_path);
  // The database decides; this only hides a button that would be refused.
  const manager = roles.some((x) => ["super_admin", "purchase_manager", "gate_pass_manager"].includes(x.role));
  const canCancel = r.status === "received" && canCreate && (manager || r.created_by === user?.id);

  const cancel = useMutation({
    mutationFn: async () => {
      const { error } = await gpDb.rpc("sample_receipt_cancel", { p_id: r.id, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sample-receipts"] });
      queryClient.invalidateQueries({ queryKey: ["gate-inward"] });
      queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-vouchers"] });
      toast.success(`${r.receipt_number} cancelled`);
      setCancelling(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const facts: [string, string][] = [
    ["Date", format(new Date(r.receipt_date), "dd MMM yyyy")],
    ["Type", receiptTypeLabel(r.receipt_type)],
    ["From", r.party_name],
    ["Handed to", r.handed_to],
    ["Courier / ref no.", r.courier_ref ?? "—"],
    ["Gate inward", r.gate_inward?.entry_number ?? "—"],
    ["Freight", r.payer === "company" ? `${fmtRs(r.amount)} · ${r.transporter_name} · ${modeLabel(r.mode)}` : receiptPayerLabel(r.payer)],
    ["Received by", r.created_by_user?.full_name ?? "—"],
    ...(r.remarks ? [["Remarks", r.remarks] as [string, string]] : []),
    ...(r.status === "cancelled" ? [["Cancelled because", r.cancel_reason ?? "—"] as [string, string]] : []),
  ];

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>{r.receipt_number}{r.status === "cancelled" ? " — cancelled" : ""}</DialogTitle>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
        {facts.map(([k, val]) => (
          <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div>{val}</div></div>
        ))}
      </div>
      <ul className="rounded-md border divide-y text-sm">
        {receiptItems(r).map((i) => (
          <li key={i.id} className="flex justify-between gap-3 p-2">
            <span>{i.description}</span>
            <span className="text-muted-foreground whitespace-nowrap">{[i.quantity, i.unit].filter(Boolean).join(" ")}</span>
          </li>
        ))}
      </ul>
      {url && (
        <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Received goods" className="h-32 rounded-lg border object-cover" /></a>
      )}
      {cancelling ? (
        <div className="space-y-2">
          <Label htmlFor="sr-cancel">Why is this receipt being cancelled? *</Label>
          <Textarea id="sr-cancel" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCancelling(false)}>Keep it</Button>
            <Button variant="destructive" disabled={!reason.trim() || cancel.isPending} onClick={() => cancel.mutate()}>Cancel receipt</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          {canCancel && <Button variant="ghost" className="text-destructive mr-auto" onClick={() => setCancelling(true)}>Cancel receipt</Button>}
          {v && <Button variant="outline" onClick={() => onPrintVoucher(v.id)}><Printer className="h-4 w-4 mr-1" /> Voucher {v.voucher_number}</Button>}
          <Button variant="outline" onClick={() => printSampleReceipt(r)}><Printer className="h-4 w-4 mr-1" /> Print receipt</Button>
        </div>
      )}
    </div>
  );
}
