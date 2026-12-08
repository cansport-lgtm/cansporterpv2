import { useState, useMemo, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/accounting/fetchAllRows";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { HiddenFigures } from "@/components/shared/HiddenFigures";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Download, CheckCircle, AlertTriangle, Wallet, Building2, Briefcase, ChevronRight, ChevronDown } from "lucide-react";
import { format, endOfMonth } from "date-fns";
import * as XLSX from "xlsx";

const sb = supabase as any;

/**
 * Standard Balance Sheet (vertical / report format).
 *
 * Each chart-of-accounts line is mapped to ONE standard head, automatically,
 * from its sub_category (falling back to the account name). Nothing is stored:
 * the mapping lives here, so the existing Balance Sheet and the chart of
 * accounts are untouched. Totals use the exact same maths as the existing
 * Balance Sheet page, so both always agree.
 */

type Section = "nca" | "ca" | "eq" | "ncl" | "cl";

// Display order of heads inside each section.
const HEADS: Record<Section, string[]> = {
  nca: ["Property, Plant & Equipment", "Intangible Assets", "Long-term Investments & Deposits"],
  ca: ["Inventories", "Trade Receivables", "Loans, Advances & Prepayments", "Cash & Bank Balances", "Other Current Assets"],
  eq: ["Owners' Capital", "Owners' Drawings", "Reserves", "Retained Earnings"],
  ncl: ["Long-term Borrowings"],
  cl: ["Trade & Other Payables", "Accrued Liabilities", "Taxes Payable", "Advances from Customers", "Short-term Borrowings", "Other Current Liabilities"],
};

function mapAsset(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/intangible|goodwill|software|licen[cs]e/.test(t)) return { section: "nca", head: "Intangible Assets" };
  if (/long.?term (invest|deposit|advance)|security deposit|investment/.test(t)) return { section: "nca", head: "Long-term Investments & Deposits" };
  if (/fixed|non.?current|property|plant|machin|building|vehicle|furniture|equipment|depreciation|land/.test(t))
    return { section: "nca", head: "Property, Plant & Equipment" };
  if (/inventor|stock|raw material|finished|work in progress|wip/.test(t)) return { section: "ca", head: "Inventories" };
  if (/receivable|debtor/.test(t)) return { section: "ca", head: "Trade Receivables" };
  if (/cash|bank|cheque|petty/.test(t)) return { section: "ca", head: "Cash & Bank Balances" };
  if (/advance|loan|prepaid|prepayment|deposit|staff/.test(t)) return { section: "ca", head: "Loans, Advances & Prepayments" };
  return { section: "ca", head: "Other Current Assets" };
}

function mapLiability(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/short.?term|overdraft|running finance/.test(t)) return { section: "cl", head: "Short-term Borrowings" };
  if (/long.?term|non.?current|loan|lease/.test(t)) return { section: "ncl", head: "Long-term Borrowings" };
  if (/tax|wht|withholding/.test(t)) return { section: "cl", head: "Taxes Payable" };
  if (/customer advance|advances? from customer/.test(t)) return { section: "cl", head: "Advances from Customers" };
  if (/accru|wage|salar|utilit/.test(t)) return { section: "cl", head: "Accrued Liabilities" };
  if (/payable|creditor|supplier|vendor/.test(t)) return { section: "cl", head: "Trade & Other Payables" };
  return { section: "cl", head: "Other Current Liabilities" };
}

function mapEquity(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/drawing|withdraw/.test(t)) return { section: "eq", head: "Owners' Drawings" };
  if (/retained|accumulated profit|current year/.test(t)) return { section: "eq", head: "Retained Earnings" };
  if (/reserve|surplus/.test(t)) return { section: "eq", head: "Reserves" };
  return { section: "eq", head: "Owners' Capital" };
}

const fmt = (n: number) => {
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};

type HeadRow = { section: Section; head: string; total: number; accounts: any[] };

export default function BalanceSheetStandardPage() {
  const [asOfDate, setAsOfDate] = useState(format(endOfMonth(new Date()), "yyyy-MM-dd"));
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const { data: accounts } = useQuery({
    queryKey: ["acc-bsstd-accounts"],
    queryFn: async () => {
      const { data, error } = await sb
        .from("accounting_chart_of_accounts")
        .select("id, code, name, account_type, sub_category")
        .eq("is_active", true)
        .not("sub_category", "is", null)
        .order("account_type")
        .order("sort_order")
        .order("code");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: lines } = useQuery({
    queryKey: ["acc-bsstd-lines", asOfDate],
    queryFn: async () =>
      fetchAllRows((from, to) =>
        sb
          .from("accounting_voucher_lines")
          .select("account_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date)")
          .lte("voucher.voucher_date", asOfDate)
          .order("id", { ascending: true })
          .range(from, to)),
  });

  const computed = useMemo(() => {
    const totals: Record<string, { dr: number; cr: number }> = {};
    (lines || []).forEach((l: any) => {
      if (!totals[l.account_id]) totals[l.account_id] = { dr: 0, cr: 0 };
      totals[l.account_id].dr += Number(l.debit_amount || 0);
      totals[l.account_id].cr += Number(l.credit_amount || 0);
    });

    const heads = new Map<string, HeadRow>();
    const add = (section: Section, head: string, acc: any, net: number) => {
      const key = `${section}|${head}`;
      if (!heads.has(key)) heads.set(key, { section, head, total: 0, accounts: [] });
      const h = heads.get(key)!;
      h.total += net;
      h.accounts.push({ ...acc, net });
    };

    let revenue = 0;
    let expense = 0;
    (accounts || []).forEach((a: any) => {
      const t = totals[a.id] || { dr: 0, cr: 0 };
      const sub = a.sub_category || "";
      if (a.account_type === "revenue") revenue += t.cr - t.dr;
      else if (a.account_type === "expense") expense += t.dr - t.cr;
      else if (a.account_type === "asset") {
        const net = t.dr - t.cr;
        if (net !== 0) { const m = mapAsset(sub, a.name); add(m.section, m.head, a, net); }
      } else if (a.account_type === "liability") {
        const net = t.cr - t.dr;
        if (net !== 0) { const m = mapLiability(sub, a.name); add(m.section, m.head, a, net); }
      } else if (a.account_type === "equity") {
        const net = t.cr - t.dr;
        if (net !== 0) { const m = mapEquity(sub, a.name); add(m.section, m.head, a, net); }
      }
    });
    const profitForYear = revenue - expense;

    const bySection = (s: Section): HeadRow[] =>
      HEADS[s].map((h) => heads.get(`${s}|${h}`)).filter(Boolean) as HeadRow[];
    const sum = (rows: HeadRow[]) => rows.reduce((x, r) => x + r.total, 0);

    const nca = bySection("nca");
    const ca = bySection("ca");
    const eq = bySection("eq");
    const ncl = bySection("ncl");
    const cl = bySection("cl");

    const totalNCA = sum(nca);
    const totalCA = sum(ca);
    const totalAssets = totalNCA + totalCA;
    const totalEquity = sum(eq) + profitForYear;
    const totalNCL = sum(ncl);
    const totalCL = sum(cl);
    const totalLiabilities = totalNCL + totalCL;
    const totalEqAndLiab = totalEquity + totalLiabilities;
    const diff = totalAssets - totalEqAndLiab;

    return {
      nca, ca, eq, ncl, cl, profitForYear,
      totalNCA, totalCA, totalAssets, totalEquity, totalNCL, totalCL, totalLiabilities, totalEqAndLiab,
      balanced: Math.abs(diff) < 0.01, diff,
    };
  }, [accounts, lines]);

  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));

  const handleExport = () => {
    const rows: any[] = [];
    const blank = () => rows.push({ Particulars: "", Code: "", Account: "", Amount: "" });
    const title = (t: string) => rows.push({ Particulars: t, Code: "", Account: "", Amount: "" });
    const headRows = (hs: HeadRow[]) =>
      hs.forEach((h) => {
        rows.push({ Particulars: h.head, Code: "", Account: "", Amount: h.total });
        h.accounts.forEach((a: any) => rows.push({ Particulars: "", Code: a.code, Account: a.name, Amount: a.net }));
      });
    const total = (t: string, v: number) => rows.push({ Particulars: t, Code: "", Account: "", Amount: v });

    title("ASSETS");
    title("Non-Current Assets"); headRows(computed.nca); total("Total Non-Current Assets", computed.totalNCA);
    title("Current Assets"); headRows(computed.ca); total("Total Current Assets", computed.totalCA);
    total("TOTAL ASSETS", computed.totalAssets);
    blank();
    title("EQUITY AND LIABILITIES");
    title("Equity"); headRows(computed.eq);
    rows.push({ Particulars: "Profit for the Year (P&L)", Code: "", Account: "", Amount: computed.profitForYear });
    total("Total Equity", computed.totalEquity);
    title("Non-Current Liabilities"); headRows(computed.ncl); total("Total Non-Current Liabilities", computed.totalNCL);
    title("Current Liabilities"); headRows(computed.cl); total("Total Current Liabilities", computed.totalCL);
    total("TOTAL EQUITY AND LIABILITIES", computed.totalEqAndLiab);

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Balance Sheet");
    XLSX.writeFile(wb, `Balance_Sheet_Standard_${asOfDate}.xlsx`);
  };

  const Money = ({ v, bold, cls = "" }: { v: number; bold?: boolean; cls?: string }) => (
    <span className={`whitespace-nowrap tabular-nums ${bold ? "font-semibold" : ""} ${cls}`}>{fmt(v)}</span>
  );

  const HeadLine = ({ h }: { h: HeadRow }) => {
    const key = `${h.section}|${h.head}`;
    const isOpen = !!open[key];
    return (
      <Fragment>
        <button
          type="button"
          onClick={() => toggle(key)}
          className="flex w-full items-center justify-between gap-3 py-1.5 pl-6 pr-1 text-left text-sm hover:bg-muted/40 rounded"
        >
          <span className="flex items-center gap-1">
            {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
            {h.head}
          </span>
          <Money v={h.total} />
        </button>
        {isOpen && h.accounts.map((a: any) => (
          <div key={a.id} className="flex items-center justify-between gap-3 py-1 pl-14 pr-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              <span className="font-mono">{a.code}</span>
              <Link to={`/accounting/general-ledger?account=${a.id}`} className="text-primary hover:underline" title="Open ledger">{a.name}</Link>
            </span>
            <Money v={a.net} />
          </div>
        ))}
      </Fragment>
    );
  };

  const Group = ({ title, heads, total, totalLabel }: { title: string; heads: HeadRow[]; total: number; totalLabel: string }) => (
    <div className="mb-3">
      <div className="px-1 py-1 text-sm font-semibold">{title}</div>
      {heads.length === 0 && <div className="py-1.5 pl-6 text-sm text-muted-foreground">–</div>}
      {heads.map((h) => <HeadLine key={h.head} h={h} />)}
      <div className="flex items-center justify-between border-t px-1 py-1.5 text-sm font-semibold">
        <span>{totalLabel}</span><Money v={total} bold />
      </div>
    </div>
  );

  const Grand = ({ label, v }: { label: string; v: number }) => (
    <div className="flex items-center justify-between border-y-2 border-double bg-muted/40 px-1 py-2 text-sm font-bold">
      <span>{label}</span><Money v={v} bold />
    </div>
  );

  return (
    <ERPLayout>
      <PageHeader title="Balance Sheet (Standard)" description={`Statement of Financial Position as at ${format(new Date(asOfDate + "T00:00:00"), "dd MMMM yyyy")}`}>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="w-full sm:w-[180px]" />
          <Button size="sm" variant="outline" onClick={handleExport} className="w-full sm:w-auto"><Download className="h-4 w-4 mr-1" />Export</Button>
        </div>
      </PageHeader>

      <HiddenFigures>
        <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4 mb-4">
          <Card><CardContent className="p-3 sm:p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><Wallet className="h-3 w-3" />Total Assets</div>
            <div className="text-base sm:text-2xl font-semibold text-blue-600">Rs. {fmt(computed.totalAssets)}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3 sm:p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><Building2 className="h-3 w-3" />Total Liabilities</div>
            <div className="text-base sm:text-2xl font-semibold text-red-600">Rs. {fmt(computed.totalLiabilities)}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3 sm:p-4">
            <div className="text-xs text-muted-foreground flex items-center gap-1"><Briefcase className="h-3 w-3" />Total Equity</div>
            <div className="text-base sm:text-2xl font-semibold text-purple-600">Rs. {fmt(computed.totalEquity)}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3 sm:p-4">
            <div className="text-xs text-muted-foreground">Status</div>
            <div className="mt-1">
              {computed.balanced
                ? <Badge variant="default" className="bg-green-600"><CheckCircle className="h-3 w-3 mr-1" />Balanced</Badge>
                : <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" />Diff Rs. {fmt(Math.abs(computed.diff))}</Badge>}
            </div>
          </CardContent></Card>
        </div>

        <div className="mx-auto max-w-3xl rounded-lg border p-3 sm:p-5">
          <div className="mb-2 flex justify-end text-xs font-semibold text-muted-foreground">Rs.</div>

          <div className="mb-1 rounded bg-blue-50 px-1 py-1.5 text-sm font-bold dark:bg-blue-950/20">ASSETS</div>
          <Group title="Non-Current Assets" heads={computed.nca} total={computed.totalNCA} totalLabel="Total Non-Current Assets" />
          <Group title="Current Assets" heads={computed.ca} total={computed.totalCA} totalLabel="Total Current Assets" />
          <Grand label="TOTAL ASSETS" v={computed.totalAssets} />

          <div className="mb-1 mt-6 rounded bg-purple-50 px-1 py-1.5 text-sm font-bold dark:bg-purple-950/20">EQUITY AND LIABILITIES</div>
          <div className="mb-3">
            <div className="px-1 py-1 text-sm font-semibold">Equity</div>
            {computed.eq.map((h) => <HeadLine key={h.head} h={h} />)}
            <div className="flex items-center justify-between gap-3 py-1.5 pl-6 pr-1 text-sm">
              <span>Profit for the Year (P&amp;L)</span>
              <Money v={computed.profitForYear} cls={computed.profitForYear < 0 ? "text-red-600" : ""} />
            </div>
            <div className="flex items-center justify-between border-t px-1 py-1.5 text-sm font-semibold">
              <span>Total Equity</span><Money v={computed.totalEquity} bold />
            </div>
          </div>
          <Group title="Non-Current Liabilities" heads={computed.ncl} total={computed.totalNCL} totalLabel="Total Non-Current Liabilities" />
          <Group title="Current Liabilities" heads={computed.cl} total={computed.totalCL} totalLabel="Total Current Liabilities" />
          <Grand label="TOTAL EQUITY AND LIABILITIES" v={computed.totalEqAndLiab} />

          <p className="mt-4 text-xs text-muted-foreground">
            Heads are assigned automatically from each account's sub-category. Click a head to see the accounts inside it. Accounts that match no rule fall under “Other Current Assets / Liabilities”.
          </p>
        </div>
      </HiddenFigures>
    </ERPLayout>
  );
}
