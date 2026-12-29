import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/accounting/fetchAllRows";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { printArApReport } from "@/lib/accounting/arApPrint";
import { Printer, Download, ArrowUpRight, ArrowDownRight, Scale } from "lucide-react";
import { format, parseISO, differenceInCalendarDays } from "date-fns";
import * as XLSX from "xlsx";

const sb = supabase as any;

type Bucket = { b0_30: number; b31_60: number; b61_90: number; b90p: number };
type PartyRow = {
  party_id: string;
  name: string;
  party_type: string | null;
  total: number;
  is_padel_club: boolean;
} & Bucket;

function fmtAmt(n: number): string {
  return `${n < 0 ? "-" : ""}Rs. ${Math.abs(n).toLocaleString()}`;
}

function daysBetween(a: string, b: string): number {
  return differenceInCalendarDays(parseISO(b), parseISO(a));
}

/**
 * FIFO open-item aging, reconciled against the net GL balance.
 *
 * For an AR party: debits are "opens" (outstanding invoices), credits are
 * settlements. Walk lines in chronological order, FIFO-settle oldest opens
 * first, then bucket what's left by days from voucher date to as-of date.
 *
 * Two corrections vs. the original implementation:
 *
 *  1. We also track the **net GL balance** (sum of debits minus credits for AR,
 *     credits minus debits for AP) and use it as the SOURCE OF TRUTH for the
 *     party's outstanding amount. The FIFO queue tells us how to bucket the
 *     balance by age; the net balance tells us the total. A party with net = 0
 *     is fully settled and hidden; a party with net < 0 (overpaid / advance)
 *     stays visible with a negative total and no aging buckets.
 *
 *     Without this, the previous implementation lost over-settlement amounts
 *     and could subsequently mis-classify a brand-new credit as fully
 *     outstanding even when the running balance was actually a debit (i.e.
 *     the party had been overpaid).
 *
 *  2. Same-day lines are sub-sorted by voucher_number to make the order
 *     deterministic; before, two same-day transactions could process in
 *     either order, giving inconsistent aging on repeat loads.
 */
function ageParty(lines: any[], asOfDate: string, isAR: boolean): Bucket & { total: number } {
  const sorted = [...lines].sort((a, b) => {
    const ad = a.voucher?.voucher_date || "";
    const bd = b.voucher?.voucher_date || "";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return (a.voucher?.voucher_number || "").localeCompare(b.voucher?.voucher_number || "");
  });

  const opens: { date: string; remaining: number }[] = [];
  let net = 0;

  for (const l of sorted) {
    const open = isAR ? Number(l.debit_amount || 0) : Number(l.credit_amount || 0);
    let settle = isAR ? Number(l.credit_amount || 0) : Number(l.debit_amount || 0);
    net += open - settle;

    if (open > 0) opens.push({ date: l.voucher?.voucher_date || asOfDate, remaining: open });
    while (settle > 0 && opens.length) {
      const head = opens[0];
      if (head.remaining <= settle) {
        settle -= head.remaining;
        opens.shift();
      } else {
        head.remaining -= settle;
        settle = 0;
      }
    }
  }

  const out: Bucket & { total: number } = { b0_30: 0, b31_60: 0, b61_90: 0, b90p: 0, total: 0 };
  // Fully settled — nothing to report.
  if (Math.abs(net) <= 0.005) return out;
  // Overpaid / advance: keep the party visible with a negative balance.
  // Aging buckets don't apply to a credit balance, so they stay zero.
  if (net < 0) {
    out.total = net;
    return out;
  }

  // Bucket the FIFO opens but cap the cumulative amount at the net GL balance.
  // This guarantees the row total reconciles to the trial-balance figure.
  let remaining = net;
  for (const o of opens) {
    if (remaining <= 0) break;
    const amt = Math.min(o.remaining, remaining);
    const days = daysBetween(o.date, asOfDate);
    if (days <= 30) out.b0_30 += amt;
    else if (days <= 60) out.b31_60 += amt;
    else if (days <= 90) out.b61_90 += amt;
    else out.b90p += amt;
    out.total += amt;
    remaining -= amt;
  }
  // Defensive: if the FIFO opens didn't cover the full net balance (would only
  // happen with bad data), drop whatever's left into the current bucket so the
  // row total still equals the GL balance.
  if (remaining > 0.005) {
    out.b0_30 += remaining;
    out.total += remaining;
  }
  return out;
}

function sumRows(rows: PartyRow[]): Bucket & { total: number } {
  return rows.reduce(
    (s, r) => ({
      b0_30: s.b0_30 + r.b0_30,
      b31_60: s.b31_60 + r.b31_60,
      b61_90: s.b61_90 + r.b61_90,
      b90p: s.b90p + r.b90p,
      total: s.total + r.total,
    }),
    { b0_30: 0, b31_60: 0, b61_90: 0, b90p: 0, total: 0 },
  );
}

function TotalRow({ label, rows }: { label: string; rows: PartyRow[] }) {
  const t = sumRows(rows);
  return (
    <TableRow className="bg-muted/40 font-semibold">
      <TableCell>{label}</TableCell>
      <TableCell className="text-right">Rs. {t.b0_30.toLocaleString()}</TableCell>
      <TableCell className="text-right">Rs. {t.b31_60.toLocaleString()}</TableCell>
      <TableCell className="text-right">Rs. {t.b61_90.toLocaleString()}</TableCell>
      <TableCell className="text-right">Rs. {t.b90p.toLocaleString()}</TableCell>
      <TableCell className="text-right">{fmtAmt(t.total)}</TableCell>
    </TableRow>
  );
}

function ReceivablesTable({
  title, partyLabel, headerClass, totalLabel, emptyText, rows, creditLimits,
}: {
  title: string;
  partyLabel: string;
  headerClass: string;
  totalLabel: string;
  emptyText: string;
  rows: PartyRow[];
  creditLimits: Record<string, number> | undefined;
}) {
  return (
    <div className="border rounded-lg">
      <div className={`px-4 py-3 border-b font-semibold text-sm flex items-center justify-between ${headerClass}`}>
        <span>{title}</span>
        <span className="text-xs text-muted-foreground">click name → ledger</span>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{partyLabel}</TableHead>
            <TableHead className="text-right">0-30</TableHead>
            <TableHead className="text-right">31-60</TableHead>
            <TableHead className="text-right">61-90</TableHead>
            <TableHead className="text-right">90+</TableHead>
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {!rows.length && (
            <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{emptyText}</TableCell></TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.party_id}>
              <TableCell className="text-sm">
                <Link to={`/accounting/party-ledger?type=customer&party=${r.party_id}`} className="text-primary hover:underline">{r.name}</Link>
                {r.total < 0 && (
                  <Badge variant="outline" className="ml-2 bg-blue-100 text-blue-800" title="Customer has paid more than invoiced — credit balance">
                    Advance
                  </Badge>
                )}
                {creditLimits?.[r.party_id] != null && r.total > creditLimits[r.party_id] && (
                  <Badge variant="outline" className="ml-2 bg-red-100 text-red-800" title={`Credit limit Rs. ${creditLimits[r.party_id].toLocaleString()}`}>
                    Over limit
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-right text-xs">{r.b0_30 ? `Rs. ${r.b0_30.toLocaleString()}` : "—"}</TableCell>
              <TableCell className="text-right text-xs">{r.b31_60 ? `Rs. ${r.b31_60.toLocaleString()}` : "—"}</TableCell>
              <TableCell className="text-right text-xs">{r.b61_90 ? `Rs. ${r.b61_90.toLocaleString()}` : "—"}</TableCell>
              <TableCell className="text-right text-xs text-red-600">{r.b90p ? `Rs. ${r.b90p.toLocaleString()}` : "—"}</TableCell>
              <TableCell className={`text-right text-sm font-medium ${r.total < 0 ? "text-blue-600" : ""}`}>{fmtAmt(r.total)}</TableCell>
            </TableRow>
          ))}
          {rows.length > 0 && <TotalRow label={totalLabel} rows={rows} />}
        </TableBody>
      </Table>
    </div>
  );
}

export default function ReceivablesPayablesReportPage() {
  const [asOf, setAsOf] = useState(format(new Date(), "yyyy-MM-dd"));

  const { data: defaults } = useQuery({
    queryKey: ["ar-ap-default-accounts"],
    queryFn: async () => {
      const { data, error } = await sb
        .from("accounting_default_accounts")
        .select("key, account_id")
        .in("key", ["accounts_receivable", "accounts_payable"]);
      if (error) throw error;
      const out: { ar: string | null; ap: string | null } = { ar: null, ap: null };
      (data || []).forEach((r: any) => {
        if (r.key === "accounts_receivable") out.ar = r.account_id;
        if (r.key === "accounts_payable") out.ap = r.account_id;
      });
      return out;
    },
  });

  // Per-party credit limits (Accounting → Parties). Resilient to the column
  // not existing yet — the over-limit flag simply doesn't show.
  const { data: creditLimits } = useQuery({
    queryKey: ["ar-ap-credit-limits"],
    queryFn: async () => {
      const map: Record<string, number> = {};
      const { data, error } = await sb
        .from("accounting_parties")
        .select("id, credit_limit")
        .gt("credit_limit", 0);
      if (error) return map;
      (data || []).forEach((r: any) => { map[r.id] = Number(r.credit_limit); });
      return map;
    },
  });

  const { data: arLines, isSuccess: arLoaded } = useQuery({
    queryKey: ["ar-report-lines", defaults?.ar, asOf],
    queryFn: async () => {
      if (!defaults?.ar) return [];
      const data = await fetchAllRows((from, to) =>
        sb
          .from("accounting_voucher_lines")
          .select("party_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date), party:accounting_parties(name, party_type, is_padel_club)")
          .eq("account_id", defaults.ar)
          .not("party_id", "is", null)
          .lte("voucher.voucher_date", asOf)
          .order("id", { ascending: true })
          .range(from, to));
      return data;
    },
    enabled: !!defaults?.ar,
  });

  const { data: apLines, isSuccess: apLoaded } = useQuery({
    queryKey: ["ap-report-lines", defaults?.ap, asOf],
    queryFn: async () => {
      if (!defaults?.ap) return [];
      const data = await fetchAllRows((from, to) =>
        sb
          .from("accounting_voucher_lines")
          .select("party_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date), party:accounting_parties(name, party_type)")
          .eq("account_id", defaults.ap)
          .not("party_id", "is", null)
          .lte("voucher.voucher_date", asOf)
          .order("id", { ascending: true })
          .range(from, to));
      return data;
    },
    enabled: !!defaults?.ap,
  });

  const groupByParty = (lines: any[], isAR: boolean): PartyRow[] => {
    const byParty: Record<string, any[]> = {};
    const names: Record<string, { name: string; party_type: string | null; is_padel_club: boolean }> = {};
    (lines || []).forEach((l: any) => {
      if (!l.party_id) return;
      (byParty[l.party_id] ||= []).push(l);
      if (l.party) names[l.party_id] = { name: l.party.name, party_type: l.party.party_type ?? null, is_padel_club: !!l.party.is_padel_club };
    });
    const rows: PartyRow[] = [];
    Object.entries(byParty).forEach(([pid, ls]) => {
      const agg = ageParty(ls, asOf, isAR);
      if (Math.abs(agg.total) < 0.005) return;
      rows.push({
        party_id: pid,
        name: names[pid]?.name || "—",
        party_type: names[pid]?.party_type ?? null,
        is_padel_club: !!names[pid]?.is_padel_club,
        ...agg,
      });
    });
    return rows.sort((a, b) => b.total - a.total);
  };

  const arRows = useMemo(() => groupByParty(arLines || [], true), [arLines, asOf]);
  const apRows = useMemo(() => groupByParty(apLines || [], false), [apLines, asOf]);

  const arTotal = arRows.reduce((s, r) => s + r.total, 0);
  const apTotal = apRows.reduce((s, r) => s + r.total, 0);
  const net = arTotal - apTotal;
  const tradeRows = arRows.filter((r) => !r.is_padel_club);
  const padelRows = arRows.filter((r) => r.is_padel_club);

  const handleExport = () => {
    const sheets: { name: string; rows: any[] }[] = [];
    const arSheetRow = (group: string, name: string, r: Bucket & { total: number }, status: string) => ({
      Group: group,
      Customer: name,
      "0-30": r.b0_30,
      "31-60": r.b31_60,
      "61-90": r.b61_90,
      "90+": r.b90p,
      Total: r.total,
      Status: status,
    });
    const arGroup = (group: string, rows: PartyRow[]) => [
      ...rows.map((r) => arSheetRow(group, r.name, r, r.total < 0 ? "Advance" : "Outstanding")),
      arSheetRow(group, `Subtotal - ${group}`, sumRows(rows), ""),
    ];
    sheets.push({
      name: "Receivables",
      rows: padelRows.length
        ? [
            ...arGroup("Customers", tradeRows),
            ...arGroup("Padel Clubs", padelRows),
            arSheetRow("", "GRAND TOTAL", sumRows(arRows), ""),
          ]
        : arRows.map((r) => arSheetRow("Customers", r.name, r, r.total < 0 ? "Advance" : "Outstanding")),
    });
    sheets.push({
      name: "Payables",
      rows: apRows.map((r) => ({
        Vendor: r.name,
        "0-30": r.b0_30,
        "31-60": r.b31_60,
        "61-90": r.b61_90,
        "90+": r.b90p,
        Total: r.total,
        Status: r.total < 0 ? "Advance" : "Outstanding",
      })),
    });
    sheets.push({
      name: "Summary",
      rows: [
        { Label: "Total Receivables", Amount: arTotal },
        { Label: "Receivables - Customers", Amount: sumRows(tradeRows).total },
        { Label: "Receivables - Padel Clubs", Amount: sumRows(padelRows).total },
        { Label: "Total Payables", Amount: apTotal },
        { Label: "Net (AR - AP)", Amount: net },
      ],
    });
    const wb = XLSX.utils.book_new();
    sheets.forEach((s) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s.rows), s.name));
    XLSX.writeFile(wb, `AR_AP_Report_${asOf}.xlsx`);
  };

  return (
    <ERPLayout>
      <PageHeader
        title="Receivables & Payables"
        description="All party balances — outstanding (aged FIFO) and advances/credit balances"
      >
        <div className="flex gap-2 items-center">
          <span className="text-xs text-muted-foreground">As of</span>
          <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-[160px]" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={!asOf || !arLoaded || !apLoaded}>
                <Printer className="h-4 w-4 mr-1" />Print / PDF
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => printArApReport("receivables", asOf, arRows, apRows)}>
                Receivables only
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => printArApReport("payables", asOf, arRows, apRows)}>
                Payables only
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => printArApReport("both", asOf, arRows, apRows)}>
                Both
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" onClick={handleExport}>
            <Download className="h-4 w-4 mr-1" />Export
          </Button>
        </div>
      </PageHeader>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><ArrowUpRight className="h-3 w-3" />Total Receivables</div>
            <div className="text-2xl font-semibold text-green-600">{fmtAmt(arTotal)}</div>
            <div className="text-xs text-muted-foreground">{arRows.length} customer{arRows.length === 1 ? "" : "s"}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><ArrowDownRight className="h-3 w-3" />Total Payables</div>
            <div className="text-2xl font-semibold text-red-600">{fmtAmt(apTotal)}</div>
            <div className="text-xs text-muted-foreground">{apRows.length} vendor{apRows.length === 1 ? "" : "s"}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><Scale className="h-3 w-3" />Net Position (AR − AP)</div>
            <div className={`text-2xl font-semibold ${net >= 0 ? "text-green-600" : "text-red-600"}`}>
              Rs. {Math.abs(net).toLocaleString()} {net >= 0 ? "in our favour" : "we owe more"}
            </div>
          </CardContent>
        </Card>
      </div>

      {padelRows.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">Receivables: Customers</div>
              <div className="text-xl font-semibold text-green-600">{fmtAmt(sumRows(tradeRows).total)}</div>
              <div className="text-xs text-muted-foreground">{tradeRows.length} customer{tradeRows.length === 1 ? "" : "s"}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">Receivables: Padel Clubs (Company Direct)</div>
              <div className="text-xl font-semibold text-blue-600">{fmtAmt(sumRows(padelRows).total)}</div>
              <div className="text-xs text-muted-foreground">{padelRows.length} club{padelRows.length === 1 ? "" : "s"}</div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        {/* Receivables */}
        <div className="space-y-4">
          <ReceivablesTable
            title="RECEIVABLES (Customers)"
            partyLabel="Customer"
            headerClass="bg-green-50 dark:bg-green-950/20"
            totalLabel={padelRows.length ? "Subtotal – Customers" : "Total"}
            emptyText={`No customer balances as of ${asOf}`}
            rows={tradeRows}
            creditLimits={creditLimits}
          />
          {padelRows.length > 0 && (
            <>
              <ReceivablesTable
                title="PADEL CLUBS (Company Direct)"
                partyLabel="Padel club"
                headerClass="bg-blue-50 dark:bg-blue-950/20"
                totalLabel="Subtotal – Padel Clubs"
                emptyText=""
                rows={padelRows}
                creditLimits={creditLimits}
              />
              <div className="border rounded-lg">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead />
                      <TableHead className="text-right">0-30</TableHead>
                      <TableHead className="text-right">31-60</TableHead>
                      <TableHead className="text-right">61-90</TableHead>
                      <TableHead className="text-right">90+</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TotalRow label="GRAND TOTAL RECEIVABLES" rows={arRows} />
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </div>

        {/* Payables */}
        <div className="border rounded-lg">
          <div className="px-4 py-3 border-b bg-red-50 dark:bg-red-950/20 font-semibold text-sm flex items-center justify-between">
            <span>PAYABLES (Vendors)</span>
            <span className="text-xs text-muted-foreground">click name → ledger</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead className="text-right">0-30</TableHead>
                <TableHead className="text-right">31-60</TableHead>
                <TableHead className="text-right">61-90</TableHead>
                <TableHead className="text-right">90+</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!apRows.length && (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No vendor balances as of {asOf}</TableCell></TableRow>
              )}
              {apRows.map((r) => (
                <TableRow key={r.party_id}>
                  <TableCell className="text-sm">
                    <Link to={`/accounting/party-ledger?type=supplier&party=${r.party_id}`} className="text-primary hover:underline">{r.name}</Link>
                    {r.total < 0 && (
                      <Badge variant="outline" className="ml-2 bg-blue-100 text-blue-800" title="We have paid more than billed — advance with vendor">
                        Advance
                      </Badge>
                    )}
                    {creditLimits?.[r.party_id] != null && r.total > creditLimits[r.party_id] && (
                      <Badge variant="outline" className="ml-2 bg-red-100 text-red-800" title={`Credit limit Rs. ${creditLimits[r.party_id].toLocaleString()}`}>
                        Over limit
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs">{r.b0_30 ? `Rs. ${r.b0_30.toLocaleString()}` : "—"}</TableCell>
                  <TableCell className="text-right text-xs">{r.b31_60 ? `Rs. ${r.b31_60.toLocaleString()}` : "—"}</TableCell>
                  <TableCell className="text-right text-xs">{r.b61_90 ? `Rs. ${r.b61_90.toLocaleString()}` : "—"}</TableCell>
                  <TableCell className="text-right text-xs text-red-600">{r.b90p ? `Rs. ${r.b90p.toLocaleString()}` : "—"}</TableCell>
                  <TableCell className={`text-right text-sm font-medium ${r.total < 0 ? "text-blue-600" : ""}`}>{fmtAmt(r.total)}</TableCell>
                </TableRow>
              ))}
              {apRows.length > 0 && (
                <TableRow className="bg-muted/40 font-semibold">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right">Rs. {apRows.reduce((s, r) => s + r.b0_30, 0).toLocaleString()}</TableCell>
                  <TableCell className="text-right">Rs. {apRows.reduce((s, r) => s + r.b31_60, 0).toLocaleString()}</TableCell>
                  <TableCell className="text-right">Rs. {apRows.reduce((s, r) => s + r.b61_90, 0).toLocaleString()}</TableCell>
                  <TableCell className="text-right">Rs. {apRows.reduce((s, r) => s + r.b90p, 0).toLocaleString()}</TableCell>
                  <TableCell className="text-right">{fmtAmt(apTotal)}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </ERPLayout>
  );
}
