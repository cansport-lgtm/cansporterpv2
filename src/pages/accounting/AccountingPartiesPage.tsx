import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { isSimilarPartyName } from "@/lib/accounting/partyNameSimilarity";
import { Plus, Edit, Search } from "lucide-react";
import { AutoCodeField } from "@/components/shared/AutoCodeField";

const sb = supabase as any;

const PARTY_TYPES = [
  { value: "customer", label: "Customer", color: "bg-green-100 text-green-800" },
  { value: "supplier", label: "Supplier", color: "bg-blue-100 text-blue-800" },
  { value: "employee", label: "Employee", color: "bg-amber-100 text-amber-800" },
  { value: "other", label: "Other", color: "bg-gray-100 text-gray-800" },
];

type PartyType = "customer" | "supplier" | "employee" | "other";

interface PartyForm {
  code: string;
  name: string;
  party_type: PartyType;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  ntn: string;
  // Kept as strings for the inputs; empty string = "not set" (NULL in DB).
  credit_days: string;
  credit_limit: string;
  is_active: boolean;
  is_padel_club: boolean;
}

const defaultForm: PartyForm = {
  code: "",
  name: "",
  party_type: "customer",
  contact_person: "",
  phone: "",
  email: "",
  address: "",
  ntn: "",
  credit_days: "",
  credit_limit: "",
  is_active: true,
  is_padel_club: false,
};

export default function AccountingPartiesPage() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<PartyForm>(defaultForm);
  const [filterType, setFilterType] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");

  const { data: parties, isLoading } = useQuery({
    queryKey: ["accounting-parties"],
    queryFn: async () => {
      const { data, error } = await sb
        .from("accounting_parties")
        .select("*")
        .order("name");
      if (error) throw error;
      return data || [];
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (formData: PartyForm) => {
      // Trim the name so stray trailing spaces don't create lookup mismatches
      // (e.g. a party that silently fails to match in voucher dropdowns).
      // Code is assigned by the database on insert and locked thereafter.
      const { code: _code, ...rest } = formData;
      const payload = {
        ...rest,
        name: formData.name.trim(),
        // Only customers can be padel clubs.
        is_padel_club: formData.party_type === "customer" && formData.is_padel_club,
        credit_days: formData.credit_days.trim() === "" ? null : Math.max(0, Math.round(Number(formData.credit_days)) || 0),
        credit_limit: formData.credit_limit.trim() === "" ? null : Math.max(0, Number(formData.credit_limit) || 0),
      };
      if (editId) {
        const { error } = await sb.from("accounting_parties").update(payload).eq("id", editId);
        if (error) throw error;
      } else {
        const { error } = await sb.from("accounting_parties").insert({ ...payload, code: null });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounting-parties"] });
      toast({ title: editId ? "Party updated" : "Party created" });
      setDialogOpen(false);
      setEditId(null);
      setForm(defaultForm);
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Warn before saving a party whose name is a near-duplicate of an existing
  // party of the same type ("Osama Trader" vs "Osama Traders") — two parties
  // for the same business split its ledger between them.
  const handleSave = () => {
    const name = form.name.trim();
    const conflict = (parties || []).find(
      (p: any) =>
        p.id !== editId &&
        p.party_type === form.party_type &&
        isSimilarPartyName(p.name, name),
    );
    if (conflict) {
      const status = conflict.is_active ? "" : " (currently inactive)";
      const ok = confirm(
        `A ${form.party_type} party named "${conflict.name}"${status} already exists. ` +
        `Saving "${name}" as a separate party will split the ledger between the two names.\n\n` +
        `Press Cancel to use the existing party instead, or OK to save anyway.`
      );
      if (!ok) return;
    }
    saveMutation.mutate(form);
  };

  const openEdit = (p: any) => {
    setEditId(p.id);
    setForm({
      code: p.code || "",
      name: p.name,
      party_type: p.party_type,
      contact_person: p.contact_person || "",
      phone: p.phone || "",
      email: p.email || "",
      address: p.address || "",
      ntn: p.ntn || "",
      credit_days: p.credit_days == null ? "" : String(p.credit_days),
      credit_limit: p.credit_limit == null ? "" : String(p.credit_limit),
      is_active: p.is_active ?? true,
      is_padel_club: p.is_padel_club ?? false,
    });
    setDialogOpen(true);
  };

  const search = searchTerm.trim().toLowerCase();
  const filtered = parties?.filter((p: any) => {
    if (filterType !== "all" && p.party_type !== filterType) return false;
    if (!search) return true;
    return [p.name, p.code, p.contact_person, p.phone, p.email, p.ntn]
      .some((field) => field && String(field).toLowerCase().includes(search));
  });

  const getTypeBadge = (type: string) => {
    const t = PARTY_TYPES.find((pt) => pt.value === type);
    return <Badge variant="outline" className={t?.color}>{t?.label || type}</Badge>;
  };

  return (
    <ERPLayout>
      <PageHeader title="Parties" description="Customers, suppliers, employees & other ledgers">
        <div className="flex gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search name, code, phone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 w-[220px]"
            />
          </div>
          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {PARTY_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Dialog open={dialogOpen} onOpenChange={(o) => { setDialogOpen(o); if (!o) { setEditId(null); setForm(defaultForm); } }}>
            <DialogTrigger asChild>
              <Button size="sm"><Plus className="h-4 w-4 mr-1" />Add Party</Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader><DialogTitle>{editId ? "Edit" : "New"} Party</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 max-sm:[&>*]:!col-span-full gap-4">
                  <AutoCodeField
                    entity="accounting_parties"
                    value={form.code}
                    isEdit={!!editId}
                    label="Code"
                    className=""
                  />
                  <div className="col-span-2">
                    <Label>Type</Label>
                    <Select value={form.party_type} onValueChange={(v: PartyType) => setForm({ ...form, party_type: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{PARTY_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ABC Traders" /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Contact Person</Label><Input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} /></div>
                  <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                  <div><Label>NTN</Label><Input value={form.ntn} onChange={(e) => setForm({ ...form, ntn: e.target.value })} placeholder="National Tax Number" /></div>
                </div>
                <div><Label>Address</Label><Textarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Credit Days</Label>
                    <Input type="number" min={0} value={form.credit_days} onChange={(e) => setForm({ ...form, credit_days: e.target.value })} placeholder="Forecast default" />
                    <p className="text-xs text-muted-foreground mt-1">Expected settlement terms; blank = use the Cash Flow Forecast default.</p>
                  </div>
                  <div>
                    <Label>Credit Limit (Rs.)</Label>
                    <Input type="number" min={0} value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} placeholder="No limit" />
                    <p className="text-xs text-muted-foreground mt-1">Outstanding above this is flagged in the AR/AP report.</p>
                  </div>
                </div>
                {form.party_type === "customer" && (
                  <div className="flex items-center justify-between rounded-md border p-3">
                    <div>
                      <Label>Padel Club (company direct)</Label>
                      <p className="text-xs text-muted-foreground">Shown in its own group in the Receivables report.</p>
                    </div>
                    <Switch checked={form.is_padel_club} onCheckedChange={(v) => setForm({ ...form, is_padel_club: v })} />
                  </div>
                )}
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label>Active</Label>
                    <p className="text-xs text-muted-foreground">Inactive parties are hidden from voucher &amp; receipt dropdowns.</p>
                  </div>
                  <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
                </div>
                <Button className="w-full" onClick={handleSave} disabled={!form.name.trim() || saveMutation.isPending}>
                  {editId ? "Update" : "Create"} Party
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </PageHeader>

      <div className="border rounded-lg">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>NTN</TableHead>
              <TableHead>Credit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-16" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">Loading…</TableCell></TableRow>}
            {!isLoading && !filtered?.length && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  {search || filterType !== "all" ? "No parties match your search." : "No parties. Add a customer to use in vouchers."}
                </TableCell>
              </TableRow>
            )}
            {filtered?.map((p: any) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono text-xs">{p.code || "—"}</TableCell>
                <TableCell className="font-medium">{p.name}</TableCell>
                <TableCell>
                  {getTypeBadge(p.party_type)}
                  {p.is_padel_club && <Badge variant="outline" className="ml-1 bg-indigo-100 text-indigo-800">Padel Club</Badge>}
                </TableCell>
                <TableCell className="text-xs">{p.contact_person || "—"}</TableCell>
                <TableCell className="text-xs">{p.phone || "—"}</TableCell>
                <TableCell className="text-xs">{p.ntn || "—"}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">
                  {p.credit_days == null && p.credit_limit == null
                    ? "—"
                    : [
                        p.credit_days != null ? `${p.credit_days}d` : null,
                        p.credit_limit != null ? `Rs. ${Number(p.credit_limit).toLocaleString()}` : null,
                      ].filter(Boolean).join(" / ")}
                </TableCell>
                <TableCell>
                  {p.is_active
                    ? <Badge variant="outline" className="bg-green-100 text-green-800">Active</Badge>
                    : <Badge variant="outline" className="bg-gray-100 text-gray-600">Inactive</Badge>}
                </TableCell>
                <TableCell><Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(p)}><Edit className="h-3 w-3" /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </ERPLayout>
  );
}
