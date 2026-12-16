// Direct printing of Excel and Word forms from the Manual Forms library.
// A browser cannot print .xlsx / .docx files, so they are drawn on a page first:
//   * Excel  -> an HTML table per sheet (cell text, merges, column widths, row
//               heights, borders, fills, fonts, print area), read with exceljs.
//   * Word   -> docx-preview renders the .docx into the print frame.
// Both then go through a hidden iframe and the browser's print dialog, like the
// PDF path. The heavy libraries are loaded only when a form is printed.
// Not reproduced: pictures / logos, charts, headers and footers, text boxes.
// For a form where the exact layout matters, upload a PDF copy: PDFs print as-is.

import type { Cell, Workbook, Worksheet } from "exceljs";
import { esc } from "@/lib/printDocument";

// ---------------------------------------------------------------- Excel

export type ParsedExcel = {
  wb: Workbook;
  /** Visible sheets, in workbook order. */
  sheets: string[];
  /** Read through the .xls converter: borders and fills were not kept, so a grid is drawn. */
  legacy: boolean;
};

async function loadWorkbook(data: ArrayBuffer): Promise<Workbook> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb;
}

/** Old .xls (and any file exceljs cannot read) goes through SheetJS first. */
async function viaSheetJs(data: ArrayBuffer): Promise<ArrayBuffer> {
  const XLSX = await import("xlsx");
  return XLSX.write(XLSX.read(data, { type: "array" }), { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

export async function parseExcel(data: ArrayBuffer, extension: string): Promise<ParsedExcel> {
  let wb: Workbook;
  let legacy = false;
  if (extension.toLowerCase() === "xls") {
    wb = await loadWorkbook(await viaSheetJs(data));
    legacy = true;
  } else {
    try {
      wb = await loadWorkbook(data);
    } catch {
      wb = await loadWorkbook(await viaSheetJs(data));
      legacy = true;
    }
  }
  const sheets = wb.worksheets.filter((ws) => ws.state === "visible").map((ws) => ws.name);
  return { wb, sheets, legacy };
}

// Office theme colours (index 0..9), used when a colour is given as a theme slot.
const THEME = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"];

function applyTint(hex: string, tint: number): string {
  if (!tint) return `#${hex}`;
  const ch = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(...ch), min = Math.min(...ch);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === ch[0] ? (ch[1] - ch[2]) / d + (ch[1] < ch[2] ? 6 : 0) : max === ch[1] ? (ch[2] - ch[0]) / d + 2 : (ch[0] - ch[1]) / d + 4;
    h /= 6;
  }
  const l2 = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l2, 1 - l2);
    return Math.round(255 * (l2 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

type XlColor = { argb?: string; theme?: number; tint?: number } | undefined;
function colorCss(c: XlColor): string | null {
  if (!c) return null;
  if (c.argb) return `#${c.argb.length === 8 ? c.argb.slice(2) : c.argb}`;
  if (typeof c.theme === "number" && THEME[c.theme]) return applyTint(THEME[c.theme], c.tint ?? 0);
  return null;
}

const BORDER_CSS: Record<string, string> = {
  thin: "1px solid", hair: "1px dotted", dotted: "1px dotted", dashed: "1px dashed",
  medium: "2px solid", mediumDashed: "2px dashed", dashDot: "1px dashed", dashDotDot: "1px dashed",
  mediumDashDot: "2px dashed", mediumDashDotDot: "2px dashed", slantDashDot: "2px dashed",
  thick: "3px solid", double: "3px double",
};

type XlBorder = { style?: string; color?: XlColor } | undefined;
function borderCss(b: XlBorder, legacy: boolean): string {
  if (!b?.style) return legacy ? "1px solid #000" : "none";
  return `${BORDER_CSS[b.style] ?? "1px solid"} ${colorCss(b.color) ?? "#000"}`;
}

const colLetters = (s: string) => s.toUpperCase().split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const PX_PER_PT = 96 / 72;

type Area = { top: number; left: number; bottom: number; right: number };

/** The area to print: the sheet's print area when set, else everything that holds data or formatting. */
function sheetArea(ws: Worksheet): Area | null {
  const pa = ws.pageSetup?.printArea;
  const m = typeof pa === "string" ? pa.match(/\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)/) : null;
  if (m) return { left: colLetters(m[1]), top: Number(m[2]), right: colLetters(m[3]), bottom: Number(m[4]) };
  const d = ws.dimensions;
  if (!d || !Number.isFinite(d.top) || !Number.isFinite(d.left) || !Number.isFinite(d.bottom) || !Number.isFinite(d.right)) return null;
  return { top: d.top, left: d.left, bottom: d.bottom, right: d.right };
}

type Span = { rowspan: number; colspan: number };

function mergeMaps(ws: Worksheet) {
  const masters = new Map<string, Span>();
  const covered = new Set<string>();
  const merges: string[] = (ws.model as unknown as { merges?: string[] }).merges ?? [];
  for (const ref of merges) {
    const m = ref.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if (!m) continue;
    const c1 = colLetters(m[1]), r1 = Number(m[2]), c2 = colLetters(m[3]), r2 = Number(m[4]);
    masters.set(`${r1},${c1}`, { rowspan: r2 - r1 + 1, colspan: c2 - c1 + 1 });
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r},${c}`);
  }
  return { masters, covered };
}

function cellStyle(ws: Worksheet, cell: Cell, span: Span | undefined, legacy: boolean): string {
  const css: string[] = [];
  const font = cell.font ?? {};
  if (font.bold) css.push("font-weight:700");
  if (font.italic) css.push("font-style:italic");
  if (font.underline) css.push("text-decoration:underline");
  if (font.size) css.push(`font-size:${font.size}pt`);
  if (font.name) css.push(`font-family:'${String(font.name).replace(/'/g, "")}',Calibri,Carlito,Arial,sans-serif`);
  const fc = colorCss(font.color as XlColor);
  if (fc) css.push(`color:${fc}`);

  const fill = cell.fill as { type?: string; pattern?: string; fgColor?: XlColor } | undefined;
  if (fill?.type === "pattern" && fill.pattern === "solid") {
    const bg = colorCss(fill.fgColor);
    if (bg) css.push(`background:${bg}`);
  }

  const al = cell.alignment ?? {};
  const hAlign = al.horizontal as string | undefined;
  const vAlign = al.vertical as string | undefined;
  const horizontal = hAlign && hAlign !== "general" ? hAlign : typeof cell.value === "number" ? "right" : "left";
  css.push(`text-align:${horizontal === "centerContinuous" ? "center" : horizontal === "fill" ? "left" : horizontal}`);
  css.push(`vertical-align:${vAlign === "top" ? "top" : vAlign === "middle" || vAlign === "center" ? "middle" : "bottom"}`);
  if (al.wrapText) css.push("white-space:pre-wrap;overflow:hidden;word-break:break-word");
  else css.push("white-space:nowrap");
  if (al.textRotation === 90) css.push("writing-mode:vertical-rl;transform:rotate(180deg)");

  // A merged cell's right / bottom edge belongs to the last cell of the merge.
  const b = cell.border ?? {};
  const { row, col } = cell.fullAddress;
  const lastCol = ws.getCell(row, col + (span?.colspan ?? 1) - 1).border ?? {};
  const lastRow = ws.getCell(row + (span?.rowspan ?? 1) - 1, col).border ?? {};
  css.push(`border-top:${borderCss(b.top, legacy)}`, `border-left:${borderCss(b.left, legacy)}`,
    `border-right:${borderCss(lastCol.right ?? b.right, legacy)}`, `border-bottom:${borderCss(lastRow.bottom ?? b.bottom, legacy)}`);
  return css.join(";");
}

const PAGE_W_PX = { portrait: 718, landscape: 1047 }; // A4 less 10 mm margins, at 96 dpi
const PAGE_H_PX = { portrait: 1047, landscape: 718 };

/** HTML for one sheet, or null when the sheet is empty. */
function renderSheet(ws: Worksheet, legacy: boolean): string | null {
  const area = sheetArea(ws);
  if (!area) return null;
  const { masters, covered } = mergeMaps(ws);

  const cols: number[] = [];
  for (let c = area.left; c <= area.right; c++) if (!ws.getColumn(c).hidden) cols.push(c);
  if (cols.length === 0) return null;
  const widths = cols.map((c) => Math.round((ws.getColumn(c).width ?? 8.43) * 7 + 5));
  const totalW = widths.reduce((a, b) => a + b, 0);

  const defaultRowPt = ws.properties?.defaultRowHeight ?? 15;
  let totalH = 0;
  for (let r = area.top; r <= area.bottom; r++) {
    const row = ws.getRow(r);
    if (!row.hidden) totalH += Math.max(row.height ?? defaultRowPt, 6) * PX_PER_PT;
  }

  // Page size and scale. The sheet's own orientation wins; the width always fits the page.
  // A sheet that is only a little longer than one page (a blank form) is shrunk to a single
  // page; a long log is left to run over as many pages as it needs.
  const fit = (o: "portrait" | "landscape") => {
    const zw = Math.min(1, PAGE_W_PX[o] / totalW);
    const pageH = PAGE_H_PX[o] * 0.96;
    const onePage = totalH * zw <= pageH * 1.6 ? Math.min(zw, pageH / totalH) : zw;
    return onePage >= 0.6 ? onePage : zw;
  };
  const wanted = ws.pageSetup?.orientation;
  const orientation: "portrait" | "landscape" =
    wanted === "landscape" || wanted === "portrait" ? wanted : fit("landscape") > fit("portrait") ? "landscape" : "portrait";
  const zoom = fit(orientation);

  const titleRows = String(ws.pageSetup?.printTitlesRow ?? "").match(/^\$?(\d+):\$?(\d+)$/);
  const titleEnd = titleRows && Number(titleRows[1]) === area.top ? Number(titleRows[2]) : 0;

  const rowHtml = (r: number): string => {
    const row = ws.getRow(r);
    if (row.hidden) return "";
    const h = Math.max(row.height ?? 15, 6) * PX_PER_PT;
    const tds: string[] = [];
    for (const c of cols) {
      if (covered.has(`${r},${c}`)) continue;
      const cell = ws.getCell(r, c);
      const span = masters.get(`${r},${c}`);
      let text = "";
      try { text = cell.text ?? ""; } catch { text = ""; }
      const overflow = !cell.alignment?.wrapText ? ";overflow:visible" : "";
      tds.push(
        `<td${span && span.colspan > 1 ? ` colspan="${span.colspan}"` : ""}${span && span.rowspan > 1 ? ` rowspan="${span.rowspan}"` : ""}` +
        ` style="${cellStyle(ws, cell, span, legacy)}${overflow}">${esc(text)}</td>`,
      );
    }
    return `<tr style="height:${h.toFixed(1)}px">${tds.join("")}</tr>`;
  };

  const head: string[] = [], body: string[] = [];
  for (let r = area.top; r <= area.bottom; r++) (r <= titleEnd ? head : body).push(rowHtml(r));

  return (
    `<section class="xl-sheet ${orientation}"><div class="xl-fit" style="zoom:${zoom.toFixed(4)}">` +
    `<table style="width:${totalW}px"><colgroup>${widths.map((w) => `<col style="width:${w}px">`).join("")}</colgroup>` +
    (head.length ? `<thead>${head.join("")}</thead>` : "") + `<tbody>${body.join("")}</tbody></table></div></section>`
  );
}

const EXCEL_CSS = `
  @page portrait { size: A4 portrait; margin: 10mm; }
  @page landscape { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { font-family: Calibri, Carlito, Arial, sans-serif; font-size: 11pt; color: #000; }
  .xl-sheet { break-after: page; }
  .xl-sheet:last-child { break-after: auto; }
  .xl-sheet.portrait { page: portrait; }
  .xl-sheet.landscape { page: landscape; }
  table { border-collapse: collapse; table-layout: fixed; }
  td { padding: 1px 3px; line-height: 1.15; }
  tr { break-inside: avoid; }
`;

export type PrintFrame = { doc: Document; print: () => Promise<void>; remove: () => void };

/** A hidden same-origin iframe to print from; removed again after printing. */
export function createPrintFrame(title: string, css: string): PrintFrame {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" });
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow!.document;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body></body></html>`);
  doc.close();
  let removed = false;
  const remove = () => { if (!removed) { removed = true; setTimeout(() => iframe.remove(), 1000); } };
  const print = () =>
    new Promise<void>((resolve) => {
      // Let the browser lay the page out before the dialog opens.
      setTimeout(() => {
        const win = iframe.contentWindow;
        if (!win) { remove(); resolve(); return; }
        win.onafterprint = remove;
        try { win.focus(); win.print(); } catch { /* ignore */ }
        setTimeout(remove, 120000); // some mobile browsers never fire afterprint
        resolve();
      }, 400);
    });
  return { doc, print, remove };
}

/** Draw the chosen sheets and open the print dialog. Resolves false when nothing was on the sheets. */
export async function printExcelSheets(parsed: ParsedExcel, names: string[], title: string): Promise<boolean> {
  const html = names
    .map((n) => parsed.wb.getWorksheet(n))
    .filter((ws): ws is Worksheet => !!ws)
    .map((ws) => renderSheet(ws, parsed.legacy))
    .filter((h): h is string => !!h);
  if (html.length === 0) return false;
  const frame = createPrintFrame(title, EXCEL_CSS);
  frame.doc.body.innerHTML = html.join("");
  await frame.print();
  return true;
}

// ---------------------------------------------------------------- Word

const WORD_CSS = `
  @page { size: auto; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .docx-wrapper { background: #fff !important; padding: 0 !important; }
  section.docx { box-shadow: none !important; margin: 0 !important; break-after: page; }
  section.docx:last-of-type { break-after: auto; }
`;

/** Draw a .docx and open the print dialog. (Old .doc files cannot be read here.) */
export async function printDocx(data: Blob | ArrayBuffer, title: string): Promise<void> {
  const { renderAsync } = await import("docx-preview");
  const frame = createPrintFrame(title, WORD_CSS);
  try {
    await renderAsync(data, frame.doc.body, frame.doc.head, {
      inWrapper: false, ignoreWidth: false, ignoreHeight: false, breakPages: true, useBase64URL: true,
    });
  } catch (e) {
    frame.remove();
    throw e;
  }
  await frame.print();
}
