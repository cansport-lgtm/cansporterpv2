// Sample / document receipts (SR-…): things that come in without a purchase
// order. No stock, no ledger. Rules live in
// supabase/migrations/20270104100000_sample_receipts.sql.

import { format } from "date-fns";
import { esc, printDocument } from "@/lib/printDocument";
import { fmtRs, modeLabel, type FreightMode, type FreightVoucherStatus } from "@/lib/gatePassFreight";

export type SampleReceiptType = "sample" | "documents" | "other";
export type SampleReceiptPayer = "sender" | "company" | "none";

export const RECEIPT_TYPES: { value: SampleReceiptType; label: string }[] = [
  { value: "sample", label: "Sample" },
  { value: "documents", label: "Documents" },
  { value: "other", label: "Other" },
];

export const RECEIPT_PAYERS: { value: SampleReceiptPayer; label: string; description: string }[] = [
  { value: "sender", label: "Sender paid", description: "Or their own person brought it — no voucher" },
  { value: "company", label: "Company paid", description: "A freight voucher is made for the courier / rider to collect cash" },
  { value: "none", label: "Nothing to pay", description: "Our own staff collected it — no voucher" },
];

export const receiptTypeLabel = (t: string) => RECEIPT_TYPES.find((x) => x.value === t)?.label ?? t;
export const receiptPayerLabel = (p: string) => RECEIPT_PAYERS.find((x) => x.value === p)?.label ?? p;

export type SampleReceiptItem = {
  id: string;
  line_no: number;
  description: string;
  quantity: number | null;
  unit: string | null;
};

export type SampleReceipt = {
  id: string;
  receipt_number: string;
  receipt_date: string;
  receipt_type: SampleReceiptType;
  status: "received" | "cancelled";
  party_name: string;
  courier_ref: string | null;
  handed_to: string;
  remarks: string | null;
  photo_path: string | null;
  payer: SampleReceiptPayer;
  mode: FreightMode | null;
  transporter_name: string | null;
  amount: number | null;
  booking_ref: string | null;
  vehicle_number: string | null;
  driver_name: string | null;
  cancel_reason: string | null;
  created_by: string | null;
  items: SampleReceiptItem[];
  vouchers: { id: string; voucher_number: string; status: FreightVoucherStatus }[];
  gate_inward: { entry_number: string } | null;
  created_by_user: { full_name: string | null } | null;
};

export const SAMPLE_RECEIPT_SELECT =
  "*, items:sample_receipt_items(id, line_no, description, quantity, unit)," +
  "vouchers:gate_pass_freight_vouchers(id, voucher_number, status)," +
  "gate_inward:gate_inward_entries!sample_receipts_gate_inward_id_fkey(entry_number)," +
  "created_by_user:app_users!sample_receipts_created_by_fkey(full_name)";

/** The live voucher, else the last cancelled one. */
export const receiptVoucher = (r: SampleReceipt) =>
  r.vouchers.find((v) => v.status !== "cancelled") ?? r.vouchers[0];

export const receiptItems = (r: SampleReceipt) => [...r.items].sort((a, b) => a.line_no - b.line_no);

export const itemsSummary = (r: SampleReceipt) =>
  receiptItems(r)
    .map((i) => [i.quantity, i.unit, i.description].filter(Boolean).join(" "))
    .join(", ");

/** The receiving slip. */
export function printSampleReceipt(r: SampleReceipt) {
  const rows = receiptItems(r)
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.description)}</td><td class="right">${esc([i.quantity, i.unit].filter(Boolean).join(" "))}</td></tr>`)
    .join("");
  const body = `
  <style>
    .sr table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    .sr th, .sr td { border: 1px solid #bbb; padding: 6px 8px; font-size: 12px; text-align: left; }
    .sr th { background: #f1f3f7; }
    .sr .right { text-align: right; }
    .sr .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; font-size: 12px; }
    .sr .sign { display: flex; gap: 16px; margin-top: 56px; }
    .sr .sign div { flex: 1; border-top: 1px solid #111; padding-top: 4px; font-size: 11px; text-align: center; }
  </style>
  <div class="wrap sr">
    <div class="head">
      <div>
        <h1>Cansport Global Industries</h1>
        <div class="bold" style="margin-top:8px; letter-spacing:.08em; font-size:15px">SAMPLE / DOCUMENT RECEIPT</div>
        ${r.status === "cancelled" ? `<div class="bold" style="color:#b42318">CANCELLED: ${esc(r.cancel_reason ?? "")}</div>` : ""}
      </div>
      <div style="text-align:right"><b style="font-size:15px">${esc(r.receipt_number)}</b></div>
    </div>
    <div class="facts">
      <div><span class="muted">Date</span> <b>${esc(format(new Date(r.receipt_date), "dd MMM yyyy"))}</b></div>
      <div><span class="muted">Type</span> <b>${esc(receiptTypeLabel(r.receipt_type))}</b></div>
      <div style="grid-column: span 2"><span class="muted">Received from</span> <b>${esc(r.party_name)}</b></div>
      <div><span class="muted">Courier / ref no.</span> <b>${esc(r.courier_ref || "—")}</b></div>
      <div><span class="muted">Gate inward</span> <b>${esc(r.gate_inward?.entry_number || "—")}</b></div>
      <div><span class="muted">Freight</span> <b>${esc(r.payer === "company" ? [fmtRs(r.amount), r.transporter_name, modeLabel(r.mode), receiptVoucher(r)?.voucher_number].filter(Boolean).join(" · ") : receiptPayerLabel(r.payer))}</b></div>
      <div><span class="muted">Received by</span> <b>${esc(r.created_by_user?.full_name ?? "")}</b></div>
      ${r.remarks ? `<div style="grid-column: span 2"><span class="muted">Remarks</span> ${esc(r.remarks)}</div>` : ""}
    </div>
    <table>
      <thead><tr><th>#</th><th>Description</th><th class="right">Quantity</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="sign">
      <div>Received by<br>&nbsp;</div>
      <div>Handed to: ${esc(r.handed_to)}<br>&nbsp;</div>
    </div>
  </div>`;
  printDocument(r.receipt_number, body);
}
