import { useState, useMemo } from "react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Download, CheckCircle, AlertTriangle, Wallet, Building2, Briefcase, ChevronRight } from "lucide-react";
import { groupBalanceSheetRows, type BsGroup } from "@/lib/accounting/balanceSheetGroups";
import { format, endOfMonth } from "date-fns";
import * as XLSX from "xlsx";

const sb = supabase as any;

export default function BalanceSheetPage() {
  // Default = end of current month so period-end adjustments are reflected
  const [asOfDate, setAsOfDate] = useState(format(endOfMonth(new Date()), "yyyy-MM-dd"));

  // Collapsed sub-category keys (all expanded by default)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggle = (key: string) => setCollapsed((c) => ({ ...c, [key]: !c[key] }));

  const { data: accounts } = useQuery({
    queryKey: ["acc-bs-accounts"],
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
    queryKey: ["acc-bs-lines", asOfDate],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) =>
        sb
          .from("accounting_voucher_lines")
          .select("account_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date)")
          .lte("voucher.voucher_date", asOfDate)
          .order("id", { ascending: true })
          .range(from, to));
      return data;
    },
  });

  const computed = useMemo(() => {
    const totals: Record<string, { dr: number; cr: number }> = {};
    (lines || []).forEach((l: any) => {
      if (!totals[l.account_id]) totals[l.account_id] = { dr: 0, cr: 0 };
      totals[l.account_id].dr += Number(l.debit_amount || 0);
      totals[l.account_id].cr += Number(l.credit_amount || 0);
    });

    const buildRows = (type: string, normal: "dr" | "cr") => {
      return (accounts || [])
        .filter((a: any) => a.account_type === type)
        .map((a: any) => {
          const t = totals[a.id] || { dr: 0, cr: 0 };
          const net = normal === "dr" ? t.dr - t.cr : t.cr - t.dr;
          return { ...a, net };
        })
        .filter((r: any) => r.net !== 0);
    };

    const assetRows = buildRows("asset", "dr");
    const liabilityRows = buildRows("liability", "cr");
    const equityRows = buildRows("equity", "cr");

    // Current-year earnings = Revenue (Cr - Dr) - Expense (Dr - Cr)
    let revenue = 0;
    let expense = 0;
    (accounts || []).forEach((a: any) => {
      const t = totals[a.id];
      if (!t) return;
      if (a.account_type === "revenue") revenue += t.cr - t.dr;
      if (a.account_type === "expense") expense += t.dr - t.cr;
    });
    const currentYearEarnings = revenue - expense;

    const totalAssets = assetRows.reduce((s: number, r: any) => s + r.net, 0);
    const totalLiabilities = liabilityRows.reduce((s: number, r: any) => s + r.net, 0);
    const totalEquityBeforeCYE = equityRows.reduce((s: number, r: any) => s + r.net, 0);
    const totalEquity = totalEquityBeforeCYE + currentYearEarnings;
    const totalLiabAndEquity = totalLiabilities + totalEquity;
    const balanced = Math.abs(totalAssets - totalLiabAndEquity) < 0.01;
    const diff = totalAssets - totalLiabAndEquity;

    const assetGroups = groupBalanceSheetRows("asset", assetRows);
    const liabilityGroups = groupBalanceSheetRows("liability", liabilityRows);
    const equityGroups = groupBalanceSheetRows("equity", equityRows);

    return { assetRows, liabilityRows, equityRows, assetGroups, liabilityGroups, equityGroups, currentYearEarnings, totalAssets, totalLiabilities, totalEquity, totalLiabAndEquity, balanced, diff };
  }, [accounts, lines]);

  const handleExport = () => {
    const data: any[] = [];
    const blank = () => data.push({ Section: "", Group: "", "Sub-category": "", Code: "", Account: "", Amount: "" });
    const addSection = (title: string, groups: BsGroup[], totalLabel: string, total: number, extra?: () => void) => {
      data.push({ Section: title, Group: "", "Sub-category": "", Code: "", Account: "", Amount: "" });
      groups.forEach((g) => {
        g.subCategories.forEach((c) => {
          c.rows.forEach((r: any) => data.push({ Section: "", Group: g.name, "Sub-category": c.name, Code: r.code, Account: r.name, Amount: r.net }));
          data.push({ Section: "", Group: g.name, "Sub-category": `Total ${c.name}`, Code: "", Account: "", Amount: c.total });
        });
        data.push({ Section: "", Group: `Total ${g.name}`, "Sub-category": "", Code: "", Account: "", Amount: g.total });
      });
      extra?.();
      data.push({ Section: totalLabel, Group: "", "Sub-category": "", Code: "", Account: "", Amount: total });
      blank();
    };
    addSection("ASSETS", computed.assetGroups, "Total Assets", computed.totalAssets);
    addSection("LIABILITIES", computed.liabilityGroups, "Total Liabilities", computed.totalLiabilities);
    addSection("EQUITY", computed.equityGroups, "Total Equity", computed.totalEquity, () =>
      data.push({ Section: "", Group: "Equity", "Sub-category": "Current Year Earnings (P&L)", Code: "", Account: "", Amount: computed.currentYearEarnings }));
    data.push({ Section: "Total Liabilities + Equity", Group: "", "Sub-category": "", Code: "", Account: "", Amount: computed.totalLiabAndEquity });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Balance Sheet");
    XLSX.writeFile(wb, `Balance_Sheet_${asOfDate}.xlsx`);
  };

  const allKeys = [...computed.assetGroups, ...computed.liabilityGroups, ...computed.equityGroups].flatMap((g) => g.subCategories.map((c) => c.key));
  const anyOpen = allKeys.some((k) => !collapsed[k]);
  const toggleAll = () => setCollapsed(Object.fromEntries(allKeys.map((k) => [k, anyOpen])));

  const fmt = (n: number) => (n < 0 ? `(Rs. ${Math.abs(n).toLocaleString()})` : `Rs. ${n.toLocaleString()}`);

  const renderSection = (
    title: string,
    headerCls: string,
    groups: BsGroup[],
    totalLabel: string,
    total: number,
    emptyText: string,
    extraSub?: { name: string; amount: number },
  ) => (
    <div className="border rounded-lg">
      <div className={`px-3 sm:px-4 py-3 border-b font-semibold text-sm ${headerCls}`}>{title}</div>
      <Table className="[&_th]:px-2 [&_td]:p-2 sm:[&_th]:px-4 sm:[&_td]:p-4">
        <TableBody>
          {!groups.length && !extraSub && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">{emptyText}</TableCell></TableRow>}
          {groups.map((g) => (
            <GroupRows key={g.key} group={g} collapsed={collapsed} onToggle={toggle} fmt={fmt} />
          ))}
          {extraSub && (
            <TableRow className="bg-muted/20">
              <TableCell colSpan={2} className="text-sm font-medium pl-4 sm:pl-6">{extraSub.name}</TableCell>
              <TableCell className={`text-right text-sm font-medium whitespace-nowrap ${extraSub.amount >= 0 ? "text-green-600" : "text-red-600"}`}>{fmt(extraSub.amount)}</TableCell>
            </TableRow>
          )}
          <TableRow className="bg-muted/40 font-semibold border-t-2">
            <TableCell colSpan={2}>{totalLabel}</TableCell>
            <TableCell className="text-right whitespace-nowrap">{fmt(total)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );

  return (
    <ERPLayout>
      <PageHeader title="Balance Sheet" description="Assets = Liabilities + Equity, as of the selected date">
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="w-full sm:w-[180px]" />
          <Button size="sm" variant="outline" onClick={toggleAll} className="w-full sm:w-auto">{anyOpen ? "Collapse all" : "Expand all"}</Button>
          <Button size="sm" variant="outline" onClick={handleExport} className="w-full sm:w-auto"><Download className="h-4 w-4 mr-1" />Export</Button>
        </div>
      </PageHeader>

      <HiddenFigures>
      <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4 mb-4">
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Wallet className="h-3 w-3" />Total Assets</div>
          <div className="text-base sm:text-2xl font-semibold text-blue-600">Rs. {computed.totalAssets.toLocaleString()}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Building2 className="h-3 w-3" />Total Liabilities</div>
          <div className="text-base sm:text-2xl font-semibold text-red-600">Rs. {computed.totalLiabilities.toLocaleString()}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Briefcase className="h-3 w-3" />Total Equity</div>
          <div className="text-base sm:text-2xl font-semibold text-purple-600">Rs. {computed.totalEquity.toLocaleString()}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-xs text-muted-foreground">Status</div>
          <div className="text-base sm:text-xl font-semibold mt-1">
            {computed.balanced
              ? <Badge variant="default" className="bg-green-600"><CheckCircle className="h-3 w-3 mr-1" />Balanced</Badge>
              : <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" />Diff Rs. {Math.abs(computed.diff).toLocaleString()}</Badge>}
          </div>
        </CardContent></Card>
      </div>
      </HiddenFigures>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderSection("ASSETS", "bg-blue-50 dark:bg-blue-950/20", computed.assetGroups, "Total Assets", computed.totalAssets, "No asset postings yet")}

        <div className="space-y-4">
          {renderSection("LIABILITIES", "bg-red-50 dark:bg-red-950/20", computed.liabilityGroups, "Total Liabilities", computed.totalLiabilities, "No liability postings yet")}
          {renderSection("EQUITY", "bg-purple-50 dark:bg-purple-950/20", computed.equityGroups, "Total Equity", computed.totalEquity, "No equity postings yet",
            { name: "Current Year Earnings (P&L)", amount: computed.currentYearEarnings })}

          <Card>
            <CardContent className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">Total Liabilities + Equity</div>
              <div className="text-base sm:text-xl font-bold">Rs. {computed.totalLiabAndEquity.toLocaleString()}</div>
            </CardContent>
          </Card>
        </div>
      </div>
    </ERPLayout>
  );
}

function GroupRows({ group, collapsed, onToggle, fmt }: {
  group: BsGroup;
  collapsed: Record<string, boolean>;
  onToggle: (key: string) => void;
  fmt: (n: number) => string;
}) {
  return (
    <>
      <TableRow className="bg-muted/50 font-semibold hover:bg-muted/50">
        <TableCell colSpan={2} className="text-sm">{group.name}</TableCell>
        <TableCell className="text-right text-sm whitespace-nowrap">{fmt(group.total)}</TableCell>
      </TableRow>
      {group.subCategories.map((c) => {
        const isCollapsed = !!collapsed[c.key];
        return (
          <SubCategoryRows key={c.key} sub={c} isCollapsed={isCollapsed} onToggle={() => onToggle(c.key)} fmt={fmt} />
        );
      })}
      <TableRow className="font-semibold border-t">
        <TableCell colSpan={2} className="text-sm">Total {group.name}</TableCell>
        <TableCell className="text-right text-sm whitespace-nowrap">{fmt(group.total)}</TableCell>
      </TableRow>
    </>
  );
}

function SubCategoryRows({ sub, isCollapsed, onToggle, fmt }: {
  sub: BsGroup["subCategories"][number];
  isCollapsed: boolean;
  onToggle: () => void;
  fmt: (n: number) => string;
}) {
  return (
    <>
      <TableRow className="cursor-pointer" onClick={onToggle}>
        <TableCell colSpan={2} className="text-sm font-medium !pl-4 sm:!pl-6">
          <button type="button" className="flex items-center gap-1.5 text-left" aria-expanded={!isCollapsed}>
            <ChevronRight className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${isCollapsed ? "" : "rotate-90"}`} />
            {sub.name}
            <span className="text-xs font-normal text-muted-foreground">({sub.rows.length})</span>
          </button>
        </TableCell>
        <TableCell className="text-right text-sm font-medium whitespace-nowrap">{fmt(sub.total)}</TableCell>
      </TableRow>
      {!isCollapsed && sub.rows.map((r) => (
        <TableRow key={r.id}>
          <TableCell className="text-sm !pl-10 sm:!pl-14">
            <span className="font-mono text-xs text-muted-foreground mr-2">{r.code}</span>
            <Link to={`/accounting/general-ledger?account=${r.id}`} className="text-primary hover:underline" title="Open ledger">
              {r.name}
            </Link>
          </TableCell>
          <TableCell />
          <TableCell className="text-right text-sm whitespace-nowrap">{fmt(r.net)}</TableCell>
        </TableRow>
      ))}
    </>
  );
}
