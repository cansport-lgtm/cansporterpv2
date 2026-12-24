import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage, gpDb, photoUrl } from "@/lib/gatePass";
import {
  FREIGHT_EVENT_LABEL, VOUCHER_SELECT, fmtRs, modeLabel, printFreightVoucher, voucherDirectionKey,
  voucherDirectionLabel, voucherGoods, voucherSource, voucherStatusMeta, type FreightVoucher,
  fmtVoucherDate as fmtDate, fmtVoucherDateTime as fmtDT,
} from "@/lib/gatePassFreight";

type EventRow = { id: string; event: string; message: string | null; created_at: string; actor: { full_name: string | null } | null };

type Props = {
  /** The voucher to show; null keeps the popup closed. */
  voucherId: string | null;
  /** The row already loaded by the caller, shown while the fresh copy is fetched. */
  initial?: FreightVoucher | null;
  onClose: () => void;
  /** Footer buttons shown before Print. */
  actions?: (voucher: FreightVoucher) => ReactNode;
};

/** One freight voucher with its history: used by Freight Vouchers and by the petty cash chips. */
export function FreightVoucherDialog({ voucherId, initial, onClose, actions }: Props) {
  const { data: v, isLoading, error } = useQuery<FreightVoucher | null>({
    queryKey: ["gate-pass-freight-vouchers", "one", voucherId],
    enabled: Boolean(voucherId),
    placeholderData: initial ?? undefined,
    queryFn: async () => {
      const { data, error } = await gpDb.from("gate_pass_freight_vouchers").select(VOUCHER_SELECT).eq("id", voucherId!).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });
  const { data: events = [] } = useQuery<EventRow[]>({
    queryKey: ["gate-pass-freight-voucher-events", voucherId],
    enabled: Boolean(voucherId),
    queryFn: async () => {
      const { data, error } = await gpDb.from("gate_pass_freight_voucher_events")
        .select("id, event, message, created_at, actor:app_users!gate_pass_freight_voucher_events_created_by_fkey(full_name)")
        .eq("voucher_id", voucherId!).order("created_at");
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <Dialog open={Boolean(voucherId)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {!v ? (
          <DialogHeader>
            <DialogTitle>Freight voucher</DialogTitle>
            <DialogDescription>{isLoading ? "Loading…" : error ? errorMessage(error) : "This voucher could not be found."}</DialogDescription>
          </DialogHeader>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">{v.voucher_number} <Badge variant={voucherStatusMeta(v.status).variant}>{voucherStatusMeta(v.status).label}</Badge></DialogTitle>
              <DialogDescription>{fmtDate(v.voucher_date)} · {voucherDirectionLabel[voucherDirectionKey(v)]} · {voucherSource(v)} · {voucherGoods(v)}</DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              {[
                ...(v.direction === "inward" ? [
                  [v.sample_receipt_number ? "Received from" : "Supplier", v.supplier_name ?? "—"],
                  ["Gate inward", v.gate_inward_number ?? "—"],
                  ...(v.recover_from_supplier ? [["Recover", "Deducted from the supplier's payable"]] : []),
                ] : [[voucherDirectionKey(v) === "sample" ? "Samples to" : "Customer(s)", v.customer_names ?? "—"]]),
                ["Vehicle", v.vehicle_number ?? "—"],
                ["Driver", [v.driver_name, v.driver_contact].filter(Boolean).join(" · ") || "—"],
                ["Mode", modeLabel(v.mode)],
                ["Transporter", v.transporter_name],
                [v.direction === "inward" ? "Ride / bilty no." : "Ride ref", v.booking_ref ?? "—"],
                ["Amount", fmtRs(v.amount)],
                ...(v.note ? [["Note", v.note]] : []),
                ...(v.status === "paid" ? [
                  ["Paid", `${fmtRs(v.paid_amount ?? v.amount)} on ${fmtDate(v.paid_date)}`],
                  ["Paid by", v.payer_user?.full_name ?? "—"],
                  ...(v.petty_cash_entries?.entry_number ? [["Petty cash entry", v.petty_cash_entries.entry_number]] : []),
                  ...(v.gate_pass_freight_statements?.statement_number ? [["Statement", v.gate_pass_freight_statements.statement_number]] : []),
                  ...(v.paid_remark ? [["Remark", v.paid_remark]] : []),
                ] : []),
                ...(v.status === "cancelled" ? [["Cancelled", `${fmtDT(v.cancelled_at)} · ${v.cancel_reason ?? ""}`]] : []),
              ].map(([k, value]) => (
                <div key={k} className="contents"><span className="text-muted-foreground">{k}</span><span className="font-medium">{value}</span></div>
              ))}
            </div>
            {v.paid_photo_path && (
              <a href={photoUrl(v.paid_photo_path) ?? "#"} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">Signed voucher photo</a>
            )}
            <div>
              <div className="text-sm font-semibold mb-1">History</div>
              <ol className="space-y-1.5 text-sm">
                {events.map((e) => (
                  <li key={e.id}>
                    <span className="font-medium">{FREIGHT_EVENT_LABEL[e.event] ?? e.event}</span>
                    <span className="text-xs text-muted-foreground"> · {e.actor?.full_name ?? "System"} · {fmtDT(e.created_at)}</span>
                    {e.message && <div className="text-xs">{e.message}</div>}
                  </li>
                ))}
              </ol>
            </div>
            <DialogFooter className="flex-wrap gap-2">
              {actions?.(v)}
              <Button variant="outline" onClick={() => printFreightVoucher(v)}><Printer className="h-4 w-4 mr-1" /> Print</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
