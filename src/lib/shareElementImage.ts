import { toBlob } from "html-to-image";

// Capture a DOM element as a JPEG and share it (native share sheet on mobile,
// download + wa.me fallback on desktop). Elements with data-no-share are skipped.
export type ShareImageResult = "shared" | "downloaded" | "cancelled";

export async function shareElementAsImage(el: HTMLElement, fileBase: string, text: string): Promise<ShareImageResult> {
  const skip = (n: HTMLElement) => !(n.dataset && n.dataset.noShare);
  const opts = { pixelRatio: 2, backgroundColor: "#ffffff", filter: skip };
  let blob: Blob | null;
  try {
    blob = await toBlob(el, opts);
  } catch {
    // Cross-origin images can taint the capture; retry without them.
    blob = await toBlob(el, { ...opts, filter: (n: HTMLElement) => skip(n) && n.tagName !== "IMG" });
  }
  if (!blob) throw new Error("Could not create image");

  const img = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const jpeg: Blob = await new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("JPEG failed"))), "image/jpeg", 0.92)
  );

  const fileName = `${fileBase}.jpg`;
  const file = new File([jpeg], fileName, { type: "image/jpeg" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text, title: text });
      return "shared";
    }
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") return "cancelled";
    throw e;
  }
  const url = URL.createObjectURL(jpeg);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
  return "downloaded";
}
