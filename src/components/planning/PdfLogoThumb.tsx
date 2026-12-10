import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// pdf.js is loaded from a CDN on first use (only when a PDF logo is on screen), so the app
// bundle and lockfiles stay unchanged.
const PDFJS_VERSION = "4.10.38";
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build`;

type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> };
};
type PdfLib = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (o: { data: ArrayBuffer }) => { promise: Promise<{ getPage: (n: number) => Promise<PdfPage> }> };
};

let libPromise: Promise<PdfLib> | null = null;
function loadPdfJs(): Promise<PdfLib> {
  if (!libPromise) {
    libPromise = (async () => {
      const lib = (await import(/* @vite-ignore */ `${PDFJS_BASE}/pdf.min.mjs`)) as PdfLib;
      // A cross-origin Worker is not allowed, so serve the worker script from a same-origin blob URL.
      const code = await (await fetch(`${PDFJS_BASE}/pdf.worker.min.mjs`)).text();
      lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      return lib;
    })().catch((e) => {
      libPromise = null;
      throw e;
    });
  }
  return libPromise;
}

// url -> rendered first page as a data URL (so scrolling/re-renders never re-download the PDF)
const thumbCache = new Map<string, Promise<string>>();

function renderFirstPage(url: string): Promise<string> {
  let p = thumbCache.get(url);
  if (!p) {
    p = (async () => {
      const lib = await loadPdfJs();
      const res = await fetch(url);
      if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
      const pdf = await lib.getDocument({ data: await res.arrayBuffer() }).promise;
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = 160 / Math.max(base.width, base.height); // longest side ~160px: sharp at 32-48px
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No canvas");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas.toDataURL("image/png");
    })();
    p.catch(() => thumbCache.delete(url));
    thumbCache.set(url, p);
  }
  return p;
}

/** Small preview of a PDF logo (first page). Falls back to a "PDF" label if it cannot be rendered. */
export function PdfLogoThumb({ url, className }: { url: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    setSrc(null);
    setFailed(false);
    renderFirstPage(url)
      .then((d) => alive.current && setSrc(d))
      .catch(() => alive.current && setFailed(true));
    return () => {
      alive.current = false;
    };
  }, [url]);

  if (src) {
    return <img src={src} alt="logo (pdf)" className={cn("h-8 w-12 rounded border bg-white object-contain", className)} />;
  }
  return (
    <span
      className={cn(
        "inline-flex h-8 w-12 items-center justify-center rounded border bg-muted text-[10px] font-medium text-muted-foreground",
        !failed && "animate-pulse",
        className,
      )}
    >
      PDF
    </span>
  );
}
