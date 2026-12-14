import { useEffect, useMemo, useState } from "react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { ListChecks, Search } from "lucide-react";

export default function OrderProductListPage() {
  const queryClient = useQueryClient();
  const { roles, user } = useAuth();
  const isSuperAdmin = roles.some((r) => r.role === "super_admin");

  const [search, setSearch] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data: products = [], isLoading } = useQuery({
    queryKey: ["order-list-products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, code, name")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: saved } = useQuery({
    queryKey: ["private-label-order-products"],
    queryFn: async () => {
      const { data, error } = await supabase.from("private_label_order_products").select("product_id");
      if (error) throw error;
      return (data ?? []).map((r) => r.product_id);
    },
  });

  useEffect(() => {
    if (saved) setSelected(new Set(saved));
  }, [saved]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) =>
        (!onlySelected || selected.has(p.id)) &&
        (!q || p.name.toLowerCase().includes(q) || (p.code || "").toLowerCase().includes(q)),
    );
  }, [products, search, onlySelected, selected]);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const setShown = (on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      shown.forEach((p) => (on ? next.add(p.id) : next.delete(p.id)));
      return next;
    });

  const dirty = useMemo(() => {
    const before = new Set(saved ?? []);
    return before.size !== selected.size || [...selected].some((id) => !before.has(id));
  }, [saved, selected]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const before = new Set(saved ?? []);
      const toAdd = [...selected].filter((id) => !before.has(id));
      const toRemove = [...before].filter((id) => !selected.has(id));
      if (toRemove.length) {
        const { error } = await supabase.from("private_label_order_products").delete().in("product_id", toRemove);
        if (error) throw error;
      }
      if (toAdd.length) {
        const { error } = await supabase
          .from("private_label_order_products")
          .insert(toAdd.map((product_id) => ({ product_id, created_by: user?.id ?? null })));
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["private-label-order-products"] });
      toast.success("Order product list saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isSuperAdmin) {
    return (
      <ERPLayout>
        <PageHeader title="Order Product List" description="Only a super admin can change this list." icon={ListChecks} />
      </ERPLayout>
    );
  }

  const allShownSelected = shown.length > 0 && shown.every((p) => selected.has(p.id));

  return (
    <ERPLayout>
      <PageHeader
        title="Order Product List"
        description="Products offered when creating a Private Label sales order. With nothing selected, every active product is offered."
        icon={ListChecks}
      />
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search code or name" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setShown(true)}>Select shown</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setShown(false)}>Clear shown</Button>
            <Button type="button" variant={onlySelected ? "default" : "outline"} size="sm" onClick={() => setOnlySelected(!onlySelected)}>
              Selected only
            </Button>
            <Badge variant="secondary" className="ml-auto">{selected.size} of {products.length} selected</Badge>
            <Button type="button" disabled={!dirty || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? "Saving..." : "Save"}
            </Button>
          </div>

          <div className="max-h-[65vh] overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-background">
                <TableRow>
                  <TableHead className="w-12">
                    <Checkbox checked={allShownSelected} onCheckedChange={(v) => setShown(v === true)} aria-label="Select all shown" />
                  </TableHead>
                  <TableHead className="w-40">Code</TableHead>
                  <TableHead>Product</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={3} className="py-8 text-center">Loading...</TableCell></TableRow>
                ) : shown.length === 0 ? (
                  <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">No products found</TableCell></TableRow>
                ) : (
                  shown.map((p) => (
                    <TableRow key={p.id} className="cursor-pointer" onClick={() => toggle(p.id, !selected.has(p.id))}>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selected.has(p.id)} onCheckedChange={(v) => toggle(p.id, v === true)} aria-label={`Select ${p.name}`} />
                      </TableCell>
                      <TableCell>{p.code}</TableCell>
                      <TableCell>{p.name}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </ERPLayout>
  );
}
