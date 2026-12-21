import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { fmtQty, gpDb } from "@/lib/gatePass";
import { newAssetSaleLine, type AssetSaleLine } from "@/lib/gatePassForms";

// Lines of a Machine / asset sale pass: one machine or fixed asset each, with its sale price.
// The price is for the office only: it is never printed and the gate guard cannot read it.

type Option = { id: string; label: string };

function useSellable(kind: AssetSaleLine["kind"]) {
  return useQuery<Option[]>({
    queryKey: ["gate-pass-asset-sale-options", kind],
    staleTime: 60_000,
    queryFn: async () => {
      if (kind === "machine") {
        const { data, error } = await gpDb.from("machines").select("id, code, name, serial_number").eq("is_active", true).order("code");
        if (error) throw error;
        return (data ?? []).map((r: { id: string; code: string; name: string; serial_number: string | null }) => ({
          id: r.id, label: `${r.code} · ${r.name}${r.serial_number ? ` (S/N ${r.serial_number})` : ""}`,
        }));
      }
      const { data, error } = await gpDb.from("fixed_assets").select("id, asset_code, name, serial_number")
        .in("status", ["active", "under_maintenance"]).order("asset_code");
      if (error) throw error;
      return (data ?? []).map((r: { id: string; asset_code: string; name: string; serial_number: string | null }) => ({
        id: r.id, label: `${r.asset_code} · ${r.name}${r.serial_number ? ` (S/N ${r.serial_number})` : ""}`,
      }));
    },
  });
}

function AssetSelect({ kind, value, onChange, label, taken }: {
  kind: AssetSaleLine["kind"]; value: string; onChange: (v: string) => void; label: string; taken: Set<string>;
}) {
  const { data = [], isLoading } = useSellable(kind);
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={isLoading ? "Loading…" : kind === "machine" ? "Select machine" : "Select fixed asset"} />
      </SelectTrigger>
      <SelectContent>
        {data.map((o) => (
          <SelectItem key={o.id} value={o.id} disabled={taken.has(o.id) && o.id !== value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AssetSaleLinesEditor({
  lines, setLines,
}: {
  lines: AssetSaleLine[];
  setLines: (fn: (ls: AssetSaleLine[]) => AssetSaleLine[]) => void;
}) {
  const update = (key: string, patch: Partial<AssetSaleLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const taken = new Set(lines.map((l) => l.ref_id).filter(Boolean));
  const total = lines.reduce((s, l) => s + Number(l.price || 0), 0);

  return (
    <div className="space-y-2">
      {lines.map((l, idx) => {
        const n = idx + 1;
        return (
          <div key={l.key} className="grid grid-cols-1 md:grid-cols-[170px_1fr_160px_40px] gap-2 items-end">
            <div>
              {idx === 0 && <Label className="text-xs">What is sold</Label>}
              <Select value={l.kind} onValueChange={(v) => update(l.key, { kind: v as AssetSaleLine["kind"], ref_id: "" })}>
                <SelectTrigger aria-label={`Line ${n} type`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="machine">Machine</SelectItem>
                  <SelectItem value="fixed_asset">Fixed asset</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              {idx === 0 && <Label className="text-xs">{l.kind === "machine" ? "Machine" : "Fixed asset"}</Label>}
              <AssetSelect kind={l.kind} value={l.ref_id} taken={taken}
                label={`Line ${n} ${l.kind === "machine" ? "machine" : "fixed asset"}`} onChange={(v) => update(l.key, { ref_id: v })} />
            </div>
            <div>
              {idx === 0 && <Label className="text-xs">Sale price (Rs)</Label>}
              <Input aria-label={`Line ${n} sale price`} type="number" min="0" step="any" value={l.price}
                onChange={(e) => update(l.key, { price: e.target.value })} />
            </div>
            <Button variant="ghost" size="icon" aria-label={`Remove line ${n}`} disabled={lines.length === 1}
              onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        );
      })}
      <div className="flex items-center justify-between">
        <Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, newAssetSaleLine()])}>
          <Plus className="h-4 w-4 mr-1" /> Add machine / asset
        </Button>
        <span className="text-sm font-semibold">Total: Rs {fmtQty(total)}</span>
      </div>
    </div>
  );
}
