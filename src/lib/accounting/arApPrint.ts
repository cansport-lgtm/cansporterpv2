// Printable (Print / Save as PDF) version of the Receivables & Payables report.
import { format, parseISO } from "date-fns";
import cansportLogo from "@/assets/cansport-logo.png";
import { esc, printDocument } from "@/lib/printDocument";

export interface ArApPrintRow {
  name: string;
  b0_30: number;
  b31_60: number;
  b61_90: number;
  b90p: number;
  total: number;
  is_padel_club?: boolean;
}

export type ArApPrintScope = "receivables" | "payables" | "both";

function amt(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function cell(n: number): string {
  return `<td class="num">${n ? amt(n) : "—"}</td>`;
}

function sum(rows: ArApPrintRow[], key: "b0_30" | "b31_60" | "b61_90" | "b90p" | "total"): number {
  return rows.reduce((s, r) => s + r[key], 0);
}

function section(heading: string, partyLabel: string, rows: ArApPrintRow[], totalLabel = "TOTAL"): string {
  const body = rows
    .map(
      (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.name)}${r.total < 0 ? ` <span class="status">(Advance)</span>` : ""}</td>
        ${cell(r.b0_30)}${cell(r.b31_60)}${cell(r.b61_90)}${cell(r.b90p)}
        <td class="num bold">${amt(r.total)}</td>
      </tr>`,
    )
    .join("");

  return `
    <div class="section-title">${heading}</div>
    <table class="aging">
      <thead>
        <tr>
          <th>#</th><th>${partyLabel}</th>
          <th class="num">0-30</th><th class="num">31-60</th><th class="num">61-90</th><th class="num">90+</th>
          <th class="num">Total (Rs.)</th>
        </tr>
      </thead>
      <tbody>${body || `<tr><td colspan="7" class="muted">No balances.</td></tr>`}</tbody>
      <tfoot>
        <tr>
          <td></td><td>${totalLabel}</td>
          ${cell(sum(rows, "b0_30"))}${cell(sum(rows, "b31_60"))}${cell(sum(rows, "b61_90"))}${cell(sum(rows, "b90p"))}
          <td class="num">${amt(sum(rows, "total"))}</td>
        </tr>
      </tfoot>
    </table>`;
}

// Padel clubs are company-direct accounts, listed and totalled on their own.
function receivables(rows: ArApPrintRow[]): string {
  const padel = rows.filter((r) => r.is_padel_club);
  if (!padel.length) return section("Receivables (Customers)", "Customer", rows);
  const trade = rows.filter((r) => !r.is_padel_club);
  return `
    ${section("Receivables (Customers)", "Customer", trade, "SUBTOTAL - CUSTOMERS")}
    ${section("Padel Clubs (Company Direct)", "Padel club", padel, "SUBTOTAL - PADEL CLUBS")}
    <table class="aging">
      <thead>
        <tr><th></th><th class="num">0-30</th><th class="num">31-60</th><th class="num">61-90</th><th class="num">90+</th><th class="num">Total (Rs.)</th></tr>
      </thead>
      <tbody>
        <tr>
          <td class="bold">GRAND TOTAL RECEIVABLES</td>
          ${cell(sum(rows, "b0_30"))}${cell(sum(rows, "b31_60"))}${cell(sum(rows, "b61_90"))}${cell(sum(rows, "b90p"))}
          <td class="num bold">${amt(sum(rows, "total"))}</td>
        </tr>
      </tbody>
    </table>`;
}

export function printArApReport(
  scope: ArApPrintScope,
  asOf: string,
  arRows: ArApPrintRow[],
  apRows: ArApPrintRow[],
): void {
  const title = {
    receivables: "Accounts Receivable",
    payables: "Accounts Payable",
    both: "Receivables & Payables",
  }[scope];

  const arTotal = sum(arRows, "total");
  const apTotal = sum(apRows, "total");
  const net = arTotal - apTotal;

  const summary = [
    scope !== "payables" ? `<div><div class="label">Total Receivables</div><div class="bold">Rs. ${amt(arTotal)}</div><div class="xs muted">${arRows.length} customers</div></div>` : "",
    scope !== "receivables" ? `<div><div class="label">Total Payables</div><div class="bold">Rs. ${amt(apTotal)}</div><div class="xs muted">${apRows.length} vendors</div></div>` : "",
    scope === "both" ? `<div><div class="label">Net Position (AR - AP)</div><div class="bold">Rs. ${amt(Math.abs(net))} ${net >= 0 ? "in our favour" : "we owe more"}</div></div>` : "",
  ].join("");

  // The TOTAL row is kept in place so it prints once, not on every page.
  const body = `
    <style>
      table.aging { font-size: 10.5px; }
      table.aging tfoot { display: table-row-group; }
      table.aging tr { page-break-inside: avoid; }
      table.aging td.num { white-space: nowrap; }
    </style>
    <div class="wrap">
      <div class="head">
        <div class="brand">
          <img src="${esc(new URL(cansportLogo, window.location.origin).href)}" alt="Cansport" />
          <div><h1>${esc(title.toUpperCase())}</h1><div class="xs muted">Aged balances (FIFO), in days</div></div>
        </div>
        <div class="right">
          <div class="bold">As of ${esc(format(parseISO(asOf), "dd MMM yyyy"))}</div>
          <div class="xs muted">Printed ${esc(format(new Date(), "dd MMM yyyy HH:mm"))}</div>
        </div>
      </div>
      <div class="grid2">${summary}</div>
      ${scope !== "payables" ? receivables(arRows) : ""}
      ${scope !== "receivables" ? section("Payables (Vendors)", "Vendor", apRows) : ""}
    </div>`;

  // The title is the default file name in "Save as PDF".
  printDocument(`${title} ${asOf}`, body);
}
