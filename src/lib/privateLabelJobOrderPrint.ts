// Printed Private Label / Company Product Job Order form (one A4 page per order).
import { format, parseISO } from "date-fns";
import cansportLogo from "@/assets/cansport-logo.png";
import { esc, printDocument } from "@/lib/printDocument";
import { isImage, publicUrl, type PljoDetail } from "@/lib/privateLabelJobOrder";

const companyLogoUrl =
  typeof window !== "undefined" ? new URL(cansportLogo, window.location.origin).href : cansportLogo;

const PLJO_PRINT_CSS = `
  .logo-box { border: 1px solid #ccc; border-radius: 4px; padding: 8px; text-align: center; margin-bottom: 16px; }
  .logo-box img { max-height: 140px; max-width: 100%; }
  .grade { font-size: 16px; font-weight: 700; }
`;

const fmtDate = (d: string | null) => (d ? format(parseISO(d), "dd MMM yyyy") : "—");

export function printPrivateLabelJobOrder(detail: PljoDetail) {
  if (detail.order.order_type === "company") return printCompanyJobOrder(detail);
  const { order, lines, attachments } = detail;
  const logo = attachments.find((a) => a.kind === "logo");

  let totalQty = 0;
  const rows = lines
    .map((l, i) => {
      const qty = Number(l.quantity);
      totalQty += qty;
      return `<tr>
        <td>${i + 1}</td>
        <td class="bold">${esc(l.size_name)}</td>
        <td>${esc(l.color_name || "—")}</td>
        <td class="num bold">${qty.toLocaleString()}</td>
        <td>${esc(l.packing_label)}</td>
        <td>${esc(l.remarks)}</td>
      </tr>`;
    })
    .join("");

  const logoHtml = logo
    ? isImage(logo.mime_type)
      ? `<div class="logo-box"><div class="label">Logo</div><img src="${esc(publicUrl(logo.file_path))}" alt="Logo" /></div>`
      : `<div class="logo-box"><div class="label">Logo</div>${esc(logo.file_name)} (see attached file)</div>`
    : `<div class="logo-box muted">No logo uploaded</div>`;

  const body = `
    <style>${PLJO_PRINT_CSS}</style>
    <div class="wrap">
      <div class="head">
        <div class="brand">
          <img src="${esc(companyLogoUrl)}" alt="Cansport" />
          <div><h1>PRIVATE LABEL JOB ORDER</h1><div class="xs muted">Production Planning</div></div>
        </div>
        <div class="right">
          <div class="bold" style="font-size:16px">${esc(order.pl_job_order_number)}</div>
          <div>Order date: ${esc(fmtDate(order.order_date))}</div>
          <div>Required by: ${esc(fmtDate(order.required_by_date))}</div>
          <div>Priority: ${esc(order.priority)}</div>
          <div class="status">${esc(order.status)}</div>
          ${order.dispatched_at ? `<div>Dispatched: ${esc(fmtDate(order.dispatched_at.slice(0, 10)))}</div>` : ""}
        </div>
      </div>

      <div class="grid2">
        <div>
          <div class="label">Customer</div>
          <div class="bold">${esc(order.customers?.name ?? "")}</div>
          <div>Bill to: ${esc(order.billing_customer?.name ?? order.customers?.name ?? "")}</div>
          ${order.brand_name ? `<div>Brand: ${esc(order.brand_name)}</div>` : ""}
          ${order.customer_po_ref ? `<div>Customer PO / Ref: ${esc(order.customer_po_ref)}</div>` : ""}
        </div>
        <div>
          <div class="label">Grade</div>
          <div class="grade">${esc(order.grades?.name ?? "")}</div>
        </div>
      </div>

      ${logoHtml}

      <table>
        <thead><tr>
          <th>#</th><th>Size</th><th>Color</th><th class="num">Qty (Dz)</th><th>Packing</th><th>Remarks</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <td></td><td>Total</td><td></td><td class="num">${totalQty.toLocaleString()}</td><td></td><td></td>
        </tr></tfoot>
      </table>

      ${order.remarks ? `<div class="section-title">Remarks</div><div>${esc(order.remarks)}</div>` : ""}

      <div class="sign">
        <div>Prepared by</div><div>Checked by</div><div>Approved by</div>
      </div>
      <div class="xs muted" style="margin-top:12px">Printed ${esc(format(new Date(), "dd MMM yyyy HH:mm"))}</div>
    </div>`;

  printDocument(order.pl_job_order_number, body);
}

function printCompanyJobOrder(detail: PljoDetail) {
  const { order, lines } = detail;

  let totalQty = 0;
  const rows = lines
    .map((l, i) => {
      const qty = Number(l.quantity);
      totalQty += qty;
      return `<tr>
        <td>${i + 1}</td>
        <td>${esc(l.product_code)}</td>
        <td class="bold">${esc(l.product_name)}</td>
        <td>${esc(l.product_grade || "—")}</td>
        <td class="num bold">${qty.toLocaleString()}</td>
        <td>${esc(l.packing_label)}</td>
        <td>${esc(l.remarks)}</td>
      </tr>`;
    })
    .join("");

  const body = `
    <div class="wrap">
      <div class="head">
        <div class="brand">
          <img src="${esc(companyLogoUrl)}" alt="Cansport" />
          <div><h1>COMPANY PRODUCT JOB ORDER</h1><div class="xs muted">Production Planning</div></div>
        </div>
        <div class="right">
          <div class="bold" style="font-size:16px">${esc(order.pl_job_order_number)}</div>
          <div>Order date: ${esc(fmtDate(order.order_date))}</div>
          <div>Required by: ${esc(fmtDate(order.required_by_date))}</div>
          <div>Priority: ${esc(order.priority)}</div>
          <div class="status">${esc(order.status)}</div>
          ${order.dispatched_at ? `<div>Dispatched: ${esc(fmtDate(order.dispatched_at.slice(0, 10)))}</div>` : ""}
        </div>
      </div>

      <table>
        <thead><tr>
          <th>#</th><th>Code</th><th>Product</th><th>Grade</th><th class="num">Qty (Dz)</th><th>Packing</th><th>Remarks</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <td></td><td></td><td>Total</td><td></td><td class="num">${totalQty.toLocaleString()}</td><td></td><td></td>
        </tr></tfoot>
      </table>

      ${order.remarks ? `<div class="section-title">Remarks</div><div>${esc(order.remarks)}</div>` : ""}

      <div class="sign">
        <div>Prepared by</div><div>Checked by</div><div>Approved by</div>
      </div>
      <div class="xs muted" style="margin-top:12px">Printed ${esc(format(new Date(), "dd MMM yyyy HH:mm"))}</div>
    </div>`;

  printDocument(order.pl_job_order_number, body);
}

const isPdf = (l: { file_path: string; mime_type: string | null }) =>
  l.mime_type === "application/pdf" || /\.pdf($|\?)/i.test(l.file_path);

/** Print a PDF directly: fetch it into a same-origin blob URL so the hidden frame can be printed. */
async function printPdfFile(url: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
  const blob = new Blob([await res.blob()], { type: "application/pdf" });
  const blobUrl = URL.createObjectURL(blob);

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  // Not display:none / zero-size: some browsers will not render the PDF viewer (and so cannot print) then.
  iframe.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;";
  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  };
  iframe.onload = () => {
    // Let the built-in PDF viewer finish laying out before printing.
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.open(blobUrl, "_blank"); // viewer would not print in-frame: open it for manual print
      }
      cleanup();
    }, 600);
  };
  iframe.src = blobUrl;
  document.body.appendChild(iframe);
}

/** Print only the customer's logo: images centred on one A4 page, PDFs sent straight to the printer. */
export async function printPrivateLabelLogo(
  logo: { file_path: string; file_name?: string | null; mime_type: string | null },
  title = "Logo",
): Promise<void> {
  if (isPdf(logo)) {
    try {
      await printPdfFile(publicUrl(logo.file_path));
    } catch {
      window.open(publicUrl(logo.file_path), "_blank");
    }
    return;
  }
  const inner = isImage(logo.mime_type)
    ? `<img src="${esc(publicUrl(logo.file_path))}" alt="Logo" />`
    : `<div class="bold">${esc(logo.file_name ?? "Logo file")}</div><div class="muted">This file type cannot be printed directly.</div>`;
  const body = `
    <style>
      body { padding: 0; }
      .logo-page { display: flex; align-items: center; justify-content: center; min-height: 250mm; text-align: center; }
      .logo-page img { max-width: 100%; max-height: 250mm; object-fit: contain; }
    </style>
    <div class="logo-page">${inner}</div>`;
  printDocument(title, body);
}

const extOf = (path: string, mime: string | null) => {
  const m = /\.([a-z0-9]{2,5})(?:$|\?)/i.exec(path);
  if (m) return m[1].toLowerCase();
  return mime?.split("/")[1] ?? "bin";
};

/**
 * Share the logo file to WhatsApp. On phones the native share sheet opens with the file attached;
 * on desktop the file is downloaded and WhatsApp opens with a note to attach it.
 */
export async function shareLogoWhatsApp(
  logo: { file_path: string; mime_type: string | null },
  text: string,
  baseName: string,
): Promise<"shared" | "downloaded" | "cancelled"> {
  const res = await fetch(publicUrl(logo.file_path));
  if (!res.ok) throw new Error(`Logo download failed (${res.status})`);
  const blob = await res.blob();
  const fileName = `${baseName}.${extOf(logo.file_path, logo.mime_type)}`.replace(/[^\w.\- ]+/g, "_");
  const file = new File([blob], fileName, { type: logo.mime_type || blob.type });

  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean;
    share?: (d: { files?: File[]; title?: string; text?: string }) => Promise<void>;
  };
  if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: baseName, text });
      return "shared";
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return "cancelled";
      throw e;
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  window.open(`https://wa.me/?text=${encodeURIComponent(text + "\n\n(Logo downloaded - attach it in WhatsApp)")}`, "_blank");
  return "downloaded";
}
