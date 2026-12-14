import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PdfLogoThumb } from "@/components/planning/PdfLogoThumb";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

export type OrderLogoMode = "none" | "customer" | "upload";

export const MAX_ORDER_LOGO_BYTES = 2 * 1024 * 1024;

/** Primary logo from the Customer Logo Portal (falls back to the legacy customers.logo_url). */
export async function fetchCustomerLogoUrl(customerId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("customer_logos")
    .select("logo_url, is_primary")
    .eq("customer_id", customerId)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw error;
  if (data?.[0]?.logo_url) return data[0].logo_url;
  const { data: cust } = await supabase.from("customers").select("logo_url").eq("id", customerId).maybeSingle();
  return cust?.logo_url ?? null;
}

/** Uploads a logo chosen for one order and returns its public URL. */
export async function uploadOrderLogo(file: File): Promise<string> {
  const ext = file.name.includes(".") ? file.name.split(".").pop() : "png";
  const path = `order-logos/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("customer-logos").upload(path, file, { upsert: false });
  if (error) throw error;
  return supabase.storage.from("customer-logos").getPublicUrl(path).data.publicUrl;
}

/** Works out what to store on the order for the chosen logo option. */
export async function resolveOrderLogo(
  mode: OrderLogoMode,
  customerId: string,
  file: File | null,
  existingUploadUrl: string | null = null,
): Promise<{ logo_mode: OrderLogoMode; logo_url: string | null }> {
  if (mode === "upload") {
    if (!file && existingUploadUrl) return { logo_mode: "upload", logo_url: existingUploadUrl };
    if (!file) throw new Error("Choose a logo file to upload, or pick another logo option.");
    return { logo_mode: "upload", logo_url: await uploadOrderLogo(file) };
  }
  if (mode === "customer") return { logo_mode: "customer", logo_url: await fetchCustomerLogoUrl(customerId) };
  return { logo_mode: "none", logo_url: null };
}

export function LogoImage({ url, className, alt = "Logo" }: { url: string; className?: string; alt?: string }) {
  return /\.pdf($|\?)/i.test(url) ? (
    <PdfLogoThumb url={url} className={className} />
  ) : (
    <img src={url} alt={alt} className={cn("object-contain rounded border bg-white", className)} />
  );
}

const OPTIONS: Array<{ value: OrderLogoMode; title: string; hint: string }> = [
  { value: "none", title: "Without logo", hint: "Print the order with no logo." },
  { value: "customer", title: "Logo from customer", hint: "Use the logo saved on the customer record." },
  { value: "upload", title: "Upload logo", hint: "Use a different logo for this order only." },
];

interface Props {
  customerId: string;
  mode: OrderLogoMode;
  file: File | null;
  onChange: (mode: OrderLogoMode, file: File | null) => void;
  customerName?: string;
  /** Logo already uploaded for this order (edit mode), shown until a new file is chosen. */
  existingUrl?: string | null;
}

export function OrderLogoField({ customerId, mode, file, onChange, customerName, existingUrl }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  const { data: customerLogo, isLoading } = useQuery({
    queryKey: ["order-form-customer-logo", customerId],
    queryFn: () => fetchCustomerLogoUrl(customerId),
    enabled: !!customerId && mode === "customer",
  });

  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpe?g|svg\+xml)$|^application\/pdf$/.test(f.type)) {
      onChange(mode, null);
      alert("Logo must be a PNG, JPG, SVG or PDF file.");
      return;
    }
    if (f.size > MAX_ORDER_LOGO_BYTES) {
      onChange(mode, null);
      alert("Logo must be 2 MB or smaller.");
      return;
    }
    onChange("upload", f);
  };

  const box = "flex items-center gap-3 rounded-lg border border-dashed bg-background p-3 min-h-[88px]";
  const thumb = "h-16 w-16 shrink-0 rounded-md border bg-muted/40 grid place-items-center text-[11px] text-muted-foreground text-center overflow-hidden";

  return (
    <div className="space-y-2">
      <Label>Logo</Label>
      <div role="radiogroup" aria-label="Logo" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={cn(
              "relative flex items-start gap-2 rounded-lg border bg-background p-3 cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              mode === o.value && "border-primary bg-primary/5",
            )}
          >
            <input
              type="radio"
              name="order-logo-mode"
              value={o.value}
              checked={mode === o.value}
              onChange={() => onChange(o.value, o.value === "upload" ? file : null)}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
            <span
              className={cn(
                "mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 grid place-items-center",
                mode === o.value ? "border-primary" : "border-muted-foreground/40",
              )}
            >
              {mode === o.value && <span className="h-2 w-2 rounded-full bg-primary" />}
            </span>
            <span>
              <span className="block text-sm font-medium leading-tight">{o.title}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>

      {mode === "none" && (
        <div className={box}>
          <div className={thumb}>No logo</div>
          <div className="text-sm">
            <div className="font-medium">No logo will be printed</div>
            <div className="text-xs text-muted-foreground">The order header shows the company name only.</div>
          </div>
        </div>
      )}

      {mode === "customer" && (
        <div className={box}>
          <div className={thumb}>
            {customerId && customerLogo ? <LogoImage url={customerLogo} className="h-16 w-16 border-0" /> : customerId ? (isLoading ? "…" : "No logo") : "No customer"}
          </div>
          <div className="text-sm">
            {!customerId ? (
              <>
                <div className="font-medium">Select a customer first</div>
                <div className="text-xs text-muted-foreground">The logo is read from the customer record once a customer is chosen.</div>
              </>
            ) : isLoading ? (
              <div className="text-xs text-muted-foreground">Looking up the customer logo…</div>
            ) : customerLogo ? (
              <>
                <div className="font-medium">{customerName}</div>
                <div className="text-xs text-green-600 font-medium">Logo found on customer record</div>
              </>
            ) : (
              <>
                <div className="font-medium">{customerName || "This customer"} has no logo on file</div>
                <div className="text-xs text-muted-foreground">Upload one for this order, or add it in Customer Logos.</div>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => onChange("upload", file)}>
                  Upload instead
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {mode === "upload" && (
        <div className={box}>
          <div className={thumb}>{fileUrl && file ? <LogoImage url={file.type === "application/pdf" ? `${fileUrl}#.pdf` : fileUrl} className="h-16 w-16 border-0" /> : existingUrl ? <LogoImage url={existingUrl} className="h-16 w-16 border-0" /> : "Preview"}</div>
          <div className="flex-1 min-w-0 text-sm">
            <div className="font-medium truncate">{file ? file.name : existingUrl ? "Current uploaded logo" : "Choose a logo file"}</div>
            <div className="text-xs text-muted-foreground">PNG, JPG, SVG or PDF, up to 2 MB. Used for this order only; the customer record stays unchanged.</div>
          </div>
          <Button type="button" size="sm" onClick={() => inputRef.current?.click()}>
            <Upload className="h-4 w-4 mr-1" /> {file || existingUrl ? "Change" : "Choose file"}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/svg+xml,application/pdf"
            className="hidden"
            onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }}
          />
        </div>
      )}
    </div>
  );
}
