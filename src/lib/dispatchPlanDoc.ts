// Print / WhatsApp-share (JPEG) for a dispatch plan.
// Print goes through the shared hidden-iframe printer so only the sheet is printed (not the app).
// The JPEG is drawn on a canvas (no extra dependency) and shared with the native share sheet on
// mobile (WhatsApp appears there), or downloaded + wa.me opened elsewhere.

import { format } from "date-fns";
import { DISPATCH_PRINT_CSS, esc, printDocument } from "@/lib/printDocument";

export interface DispatchPlanDoc {
  plan_no: string;
  dispatch_date: string;
  dispatch_time: string;
  remarks: string;
  lines: { customer_name: string; item_name: string; qty: string; city: string; adda: string }[];
}

const whenText = (p: DispatchPlanDoc) =>
  `${format(new Date(p.dispatch_date), "EEE d MMM yyyy")}, ${format(new Date(`2000-01-01T${p.dispatch_time.slice(0, 5)}`), "h:mm a")}`;

const HEAD = ["#", "Customer", "Item", "Qty", "City", "Adda"];

export function printDispatchPlan(p: DispatchPlanDoc): void {
  const rows = p.lines
    .map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.customer_name)}</td><td>${esc(l.item_name)}</td>
      <td>${esc(l.qty)}</td><td>${esc(l.city)}</td><td>${esc(l.adda) || "—"}</td></tr>`)
    .join("");
  printDocument(
    `Dispatch Plan ${p.plan_no}`,
    `<style>${DISPATCH_PRINT_CSS} td, th { font-size: 13px; } @page { size: A4 landscape; margin: 12mm; }</style>
    <div class="wrap">
      <div class="head"><div><h1>Dispatch Plan</h1><div class="muted">${esc(p.plan_no)}</div></div>
        <div class="right"><div class="bold">${esc(whenText(p))}</div><div class="xs muted">${p.lines.length} line(s)</div></div></div>
      ${p.remarks ? `<p><span class="muted">Remarks:</span> ${esc(p.remarks)}</p>` : ""}
      <table><thead><tr>${HEAD.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <div class="sign"><div>Prepared by</div><div>Approved by</div></div>
    </div>`,
  );
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of (text || "—").split(/\s+/)) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxW || !line) line = test;
    else { out.push(line); line = word; }
  }
  out.push(line);
  return out;
}

export function dispatchPlanToJpeg(p: DispatchPlanDoc): Promise<Blob> {
  const S = 2, W = 1000, PAD = 28, LH = 24;
  const colW = [40, 230, 230, 170, 150, 120]; // = 940
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = "16px Arial, sans-serif";
  const cells = p.lines.map((l, i) => [String(i + 1), l.customer_name, l.item_name, l.qty, l.city, l.adda || "—"]
    .map((t, c) => wrap(probe, t, colW[c] - 16)));
  const rowH = cells.map((r) => Math.max(...r.map((c) => c.length)) * LH + 16);
  const top = 130 + (p.remarks ? 30 : 0);
  const H = top + 38 + rowH.reduce((a, b) => a + b, 0) + 60;

  const cv = document.createElement("canvas");
  cv.width = W * S; cv.height = H * S;
  const ctx = cv.getContext("2d")!;
  ctx.scale(S, S);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#111"; ctx.textBaseline = "top";
  ctx.font = "bold 28px Arial, sans-serif"; ctx.fillText("Dispatch Plan", PAD, PAD);
  ctx.font = "16px Arial, sans-serif"; ctx.fillStyle = "#666"; ctx.fillText(p.plan_no, PAD, PAD + 38);
  ctx.fillStyle = "#111"; ctx.font = "bold 18px Arial, sans-serif"; ctx.textAlign = "right";
  ctx.fillText(whenText(p), W - PAD, PAD + 4);
  ctx.font = "14px Arial, sans-serif"; ctx.fillStyle = "#666";
  ctx.fillText(`${p.lines.length} line(s)`, W - PAD, PAD + 32); ctx.textAlign = "left";
  ctx.fillStyle = "#222"; ctx.fillRect(PAD, 98, W - 2 * PAD, 2);
  if (p.remarks) { ctx.fillStyle = "#444"; ctx.font = "15px Arial, sans-serif"; ctx.fillText(`Remarks: ${p.remarks}`, PAD, 112); }

  let y = top;
  ctx.fillStyle = "#f1f1f1"; ctx.fillRect(PAD, y, W - 2 * PAD, 34);
  ctx.fillStyle = "#111"; ctx.font = "bold 15px Arial, sans-serif";
  let x = PAD;
  HEAD.forEach((h, c) => { ctx.fillText(h, x + 8, y + 9); x += colW[c]; });
  y += 38;
  ctx.font = "16px Arial, sans-serif";
  cells.forEach((r, i) => {
    x = PAD;
    r.forEach((lines, c) => { lines.forEach((t, k) => ctx.fillText(t, x + 8, y + 8 + k * LH)); x += colW[c]; });
    y += rowH[i];
    ctx.fillStyle = "#ddd"; ctx.fillRect(PAD, y - 1, W - 2 * PAD, 1); ctx.fillStyle = "#111";
  });

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("Could not create image"))), "image/jpeg", 0.92));
}

export type ShareResult = "shared" | "downloaded" | "cancelled";

export async function shareDispatchPlanJpeg(p: DispatchPlanDoc): Promise<ShareResult> {
  const blob = await dispatchPlanToJpeg(p);
  const fileName = `${p.plan_no}.jpg`;
  const file = new File([blob], fileName, { type: "image/jpeg" });
  const text = `Dispatch Plan ${p.plan_no} – ${whenText(p)}`;
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], title: text, text }); return "shared"; }
    catch (e) { if ((e as { name?: string })?.name === "AbortError") return "cancelled"; throw e; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n\n(Image downloaded - attach it in WhatsApp)`)}`, "_blank");
  return "downloaded";
}
