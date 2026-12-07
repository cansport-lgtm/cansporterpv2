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

// Fixed note printed on every plan (Urdu, blue, bold): arrange the vehicle half an hour before dispatch time.
export const DISPATCH_NOTE_UR = "نوٹ: گاڑی ڈسپیچ ٹائم سے آدھا گھنٹہ پہلے ارینج کر لیں تاکہ ڈسپیچ ٹائم پر ہو۔";
export const DISPATCH_NOTE2_UR = "DOCK پر مال 15 منٹ پہلے مل جائے گا، ان شاء اللہ۔";
const NOTE_BLUE = "#1d4ed8";
const NOTE_GREEN = "#15803d";
const NOTES = [
  { text: DISPATCH_NOTE_UR, color: NOTE_BLUE, bg: "#eef3ff", cls: "" },
  { text: DISPATCH_NOTE2_UR, color: NOTE_GREEN, bg: "#eefaf1", cls: " green" },
];
const URDU_FONT = "Noto Nastaliq Urdu";
const URDU_CSS = "https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap";
const timeOnly = (p: DispatchPlanDoc) => format(new Date(`2000-01-01T${p.dispatch_time.slice(0, 5)}`), "h:mm a");
const dateOnly = (p: DispatchPlanDoc) => format(new Date(p.dispatch_date), "EEE d MMM yyyy");

const HEAD = ["#", "Customer", "Item", "Qty", "City", "Adda"];

export function printDispatchPlan(p: DispatchPlanDoc): void {
  const rows = p.lines
    .map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.customer_name)}</td><td>${esc(l.item_name)}</td>
      <td>${esc(l.qty)}</td><td>${esc(l.city)}</td><td>${esc(l.adda) || "—"}</td></tr>`)
    .join("");
  printDocument(
    `Dispatch Plan ${p.plan_no}`,
    `<link id="urdu-font-css" rel="stylesheet" href="${URDU_CSS}">
    <style>${DISPATCH_PRINT_CSS} td, th { font-size: 13px; } @page { size: A4 landscape; margin: 12mm; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .dtime { display: inline-block; margin-top: 6px; background: #ffe45c; border: 2.5px solid #111; border-radius: 6px;
               padding: 3px 14px; font-size: 28px; font-weight: 800; letter-spacing: .5px; }
      .note-ur.green { color: ${NOTE_GREEN}; border-color: ${NOTE_GREEN}; background: #eefaf1; }
      .note-ur { direction: rtl; text-align: right; color: ${NOTE_BLUE}; border: 2px solid ${NOTE_BLUE}; background: #eef3ff;
                 border-radius: 4px; padding: 6px 14px; margin: 0 0 14px; font-weight: 700; font-size: 20px; line-height: 2;
                 font-family: "${URDU_FONT}", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", "Segoe UI", Tahoma, serif; }
    </style>
    <div class="wrap">
      <div class="head"><div><h1>Dispatch Plan</h1><div class="muted">${esc(p.plan_no)}</div></div>
        <div class="right"><div class="bold" style="font-size:15px">${esc(dateOnly(p))}</div><div class="dtime">${esc(timeOnly(p))}</div></div></div>
      ${NOTES.map((n) => `<p class="note-ur${n.cls}" lang="ur">${n.text}</p>`).join("")}
      ${p.remarks ? `<p><b>Remarks:</b> ${esc(p.remarks)}</p>` : ""}
      <table><thead><tr>${HEAD.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <div class="sign"><div>Prepared by</div><div>Approved by</div></div>
    </div>`,
    {
      beforePrint: async (doc) => {
        const link = doc.getElementById("urdu-font-css") as HTMLLinkElement | null;
        if (link && !link.sheet) await new Promise<void>((r) => { link.onload = () => r(); link.onerror = () => r(); });
        await doc.fonts.load(`700 20px "${URDU_FONT}"`, DISPATCH_NOTE_UR + DISPATCH_NOTE2_UR);
      },
    },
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

export async function dispatchPlanToJpeg(p: DispatchPlanDoc): Promise<Blob> {
  // The Urdu font is loaded by the app (index.html); make sure it is ready before drawing.
  try { await document.fonts.load(`700 24px "${URDU_FONT}"`, DISPATCH_NOTE_UR + DISPATCH_NOTE2_UR); } catch { /* fall back to a system font */ }
  const URDU = `"${URDU_FONT}", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", "Segoe UI", Tahoma, serif`;
  const S = 2, W = 1000, PAD = 28, LH = 24;
  const colW = [40, 230, 230, 170, 150, 120]; // = 940
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = "16px Arial, sans-serif";
  const cells = p.lines.map((l, i) => [String(i + 1), l.customer_name, l.item_name, l.qty, l.city, l.adda || "—"]
    .map((t, c) => wrap(probe, t, colW[c] - 16)));
  const rowH = cells.map((r) => Math.max(...r.map((c) => c.length)) * LH + 16);
  probe.font = `bold 22px ${URDU}`;
  const NLH = 46;
  const noteBlocks = NOTES.map((n) => {
    const lines = wrap(probe, n.text, W - 2 * PAD - 32);
    return { ...n, lines, h: lines.length * NLH + 12 };
  });
  const noteTop = 122;
  const notesH = noteBlocks.reduce((a, b) => a + b.h + 10, 0);
  const remTop = noteTop + notesH + 4;
  const top = remTop + (p.remarks ? 34 : 6);
  const H = top + 38 + rowH.reduce((a, b) => a + b, 0) + 60;

  const cv = document.createElement("canvas");
  cv.width = W * S; cv.height = H * S;
  const ctx = cv.getContext("2d")!;
  ctx.scale(S, S);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#111"; ctx.textBaseline = "top";
  ctx.font = "bold 28px Arial, sans-serif"; ctx.fillText("Dispatch Plan", PAD, PAD);
  ctx.font = "16px Arial, sans-serif"; ctx.fillStyle = "#666"; ctx.fillText(p.plan_no, PAD, PAD + 38);
  // date + highlighted time box (top right)
  ctx.fillStyle = "#111"; ctx.font = "bold 17px Arial, sans-serif"; ctx.textAlign = "right";
  ctx.fillText(dateOnly(p), W - PAD, PAD - 4);
  ctx.font = "800 30px Arial, sans-serif";
  const tw = ctx.measureText(timeOnly(p)).width, bw = tw + 32, bh = 44, bx = W - PAD - bw, by = PAD + 22;
  ctx.fillStyle = "#ffe45c"; ctx.strokeStyle = "#111"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 6); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#111"; ctx.fillText(timeOnly(p), W - PAD - 16, by + 6); ctx.textAlign = "left";
  ctx.fillStyle = "#222"; ctx.fillRect(PAD, 98 + 10, W - 2 * PAD, 2);
  // Urdu notes: bold, boxed, right to left (blue, then green)
  let ny = noteTop;
  noteBlocks.forEach((n) => {
    ctx.fillStyle = n.bg; ctx.strokeStyle = n.color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(PAD, ny, W - 2 * PAD, n.h, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = n.color; ctx.font = `bold 22px ${URDU}`; ctx.direction = "rtl"; ctx.textAlign = "right";
    n.lines.forEach((t, k) => ctx.fillText(t, W - PAD - 16, ny + 10 + k * NLH));
    ny += n.h + 10;
  });
  ctx.direction = "ltr"; ctx.textAlign = "left";
  if (p.remarks) { ctx.fillStyle = "#111"; ctx.font = "bold 15px Arial, sans-serif"; ctx.fillText("Remarks:", PAD, remTop + 4);
    ctx.font = "15px Arial, sans-serif"; ctx.fillText(p.remarks, PAD + 80, remTop + 4); }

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
