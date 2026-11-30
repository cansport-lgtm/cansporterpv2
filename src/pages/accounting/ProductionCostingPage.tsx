import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { MetricCard } from "@/components/shared/MetricCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Factory, Coins, Package, Truck, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { loadCosting, summarize, DOZENS_PER_BAG } from "@/lib/accounting/productionCosting";

const sb = supabase as any;
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmtRs = (n: number) => `Rs. ${Math.round(n).toLocaleString()}`;
const fmt2 = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (n: number) => Math.round(n).toLocaleString();

export default function ProductionCostingPage() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const canTag = hasRole("super_admin") || hasRole("accounting_manager");
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [staffPct, setStaffPct] = useState(100);

  const { data: r, isLoading } = useQuery({
    queryKey: ["production-costing", month, year],
    queryFn: () => loadCosting(month, year),
  });

  const { data: expenseAccounts = [] } = useQuery({
    queryKey: ["production-costing-expense-accounts"],
    queryFn: async () => {
      const { data, error } = await sb.from("accounting_chart_of_accounts")
        .select("id, code, name, costing_pool")
        .eq("account_type", "expense").eq("is_active", true).order("code");
      if (error) throw error;
      return data as { id: string; code: string; name: string; costing_pool: string | null }[];
    },
  });

  const tagMutation = useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }) => {
      const { error } = await sb.from("accounting_chart_of_accounts")
        .update({ costing_pool: on ? "factory_overhead" : null }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["production-costing"] });
      qc.invalidateQueries({ queryKey: ["production-costing-expense-accounts"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const s = r ? summarize(r, staffPct) : null;
  const years = [year - 2, year - 1, year, year + 1].filter((y) => y <= now.getFullYear() + 1);

  return (
    <ERPLayout>
      <PageHeader title="Production Costing" description="Actual conversion cost per ball (labour + staff + factory overhead). Material excluded. Report only, nothing is posted.">
        <div className="flex gap-2 items-center">
          <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>{MONTHS.map((m, i) => <SelectItem key={m} value={String(i)}>{m}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </PageHeader>

      {isLoading || !r || !s ? (
        <div className="text-sm text-muted-foreground p-6">Loading actuals…</div>
      ) : (
        <>
          <div className="space-y-2 mb-4">
            {!r.labourLocked && (
              <Warn>Labour salary for {MONTHS[month]} {year} is not locked. Labour cost shows 0 until it is locked in Labour → Salary.</Warn>
            )}
            {!r.staffLocked && (
              <Warn>HR salary for {MONTHS[month]} {year} is not locked. Staff cost shows 0 until it is locked in HR → Salary Report.</Warn>
            )}
            {r.taggedAccountCount === 0 && (
              <Warn>No expense accounts are tagged as factory overhead yet. Tag them in the table at the bottom of this page.</Warn>
            )}
            {r.bags === 0 && <Warn>No Local Final / Fancy Final production found for this month.</Warn>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <MetricCard title="Cost per Ball (excl. material)" value={`Rs. ${fmt2(s.perBall)}`} icon={Coins} description={`Rs. ${fmt2(s.perDozen)} per dozen`} />
            <MetricCard title="Total Conversion Cost" value={fmtRs(s.total)} icon={Factory} />
            <MetricCard title="Balls Produced" value={fmt0(r.balls)} icon={Package} description={`${fmt0(r.bags)} bags · ${fmt0(r.dozens)} dozen`} />
            <MetricCard title="Dispatched to Customers" value={`${fmt0(r.dispatchedDozens)} dz`} icon={Truck} description={`${r.dozens > 0 ? Math.round((Math.min(r.dispatchedDozens, r.dozens) / r.dozens) * 100) : 0}% of month's production`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Cost Breakdown</CardTitle></CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Component</TableHead><TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Per Ball</TableHead><TableHead className="text-right">%</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    <Row label="Labour (gross, Labour module)" amt={r.labourGross} r={r} total={s.total} />
                    <Row label={`Staff salary (HR net payable × ${staffPct}%)`} amt={s.staff} r={r} total={s.total} />
                    {r.overhead.map((o) => (
                      <Row key={o.accountId} label={`${o.code} ${o.name}`} amt={o.amount} r={r} total={s.total} indent />
                    ))}
                  </TableBody>
                  <TableFooter><TableRow>
                    <TableCell className="font-semibold">Total conversion cost</TableCell>
                    <TableCell className="text-right font-semibold">{fmtRs(s.total)}</TableCell>
                    <TableCell className="text-right font-semibold">{fmt2(s.perBall)}</TableCell>
                    <TableCell />
                  </TableRow></TableFooter>
                </Table>
                <div className="p-3 flex items-center gap-2 text-xs text-muted-foreground">
                  Share of staff salary treated as factory cost:
                  <Input type="number" min={0} max={100} value={staffPct} onChange={(e) => setStaffPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="w-20 h-8" />%
                </div>
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader><CardTitle className="text-base">Sent to Customers vs Kept at Factory</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader><TableRow><TableHead /><TableHead className="text-right">Dozen</TableHead><TableHead className="text-right">Cost (excl. material)</TableHead></TableRow></TableHeader>
                    <TableBody>
                      <TableRow><TableCell>Produced</TableCell><TableCell className="text-right">{fmt0(r.dozens)}</TableCell><TableCell className="text-right">{fmtRs(s.total)}</TableCell></TableRow>
                      <TableRow><TableCell>Dispatched to customers</TableCell><TableCell className="text-right">{fmt0(r.dispatchedDozens)}</TableCell><TableCell className="text-right">{fmtRs(s.dispatchedCost)}</TableCell></TableRow>
                      <TableRow><TableCell>Kept at factory (net for month)</TableCell><TableCell className="text-right">{fmt0(s.keptDozens)}</TableCell><TableCell className="text-right">{fmtRs(s.keptCost)}</TableCell></TableRow>
                    </TableBody>
                  </Table>
                  <p className="p-3 text-xs text-muted-foreground">
                    Dispatches include all sales segments dated in the month, so they may include stock produced earlier. If dispatch exceeds production, kept shows 0 and dispatched cost is capped at production.
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-base">Production Used</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <Table><TableBody>
                    {Object.entries(r.bagsByDept).map(([d, b]) => (
                      <TableRow key={d}><TableCell>{d}</TableCell><TableCell className="text-right">{fmt0(b)} bags</TableCell><TableCell className="text-right">{fmt0(b * DOZENS_PER_BAG)} dz</TableCell></TableRow>
                    ))}
                  </TableBody></Table>
                  <p className="p-3 text-xs text-muted-foreground">Posted + draft OK quantity from Production Entry; 1 bag = {DOZENS_PER_BAG} dozen.</p>
                </CardContent>
              </Card>
            </div>
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">Factory Overhead Accounts</CardTitle></CardHeader>
            <CardContent className="p-0">
              <p className="px-4 pb-2 text-xs text-muted-foreground">
                Tick the expense accounts that are part of factory cost. Do not tick salary/wage accounts: labour and staff already come from the salary modules. Postings are read from the ledger for the selected month.
                {!canTag && " Only super admin / accounting manager can change this."}
              </p>
              <Table>
                <TableHeader><TableRow><TableHead className="w-12">Use</TableHead><TableHead>Account</TableHead><TableHead className="text-right">This month</TableHead></TableRow></TableHeader>
                <TableBody>
                  {expenseAccounts.map((a) => {
                    const amt = r.overhead.find((o) => o.accountId === a.id)?.amount;
                    return (
                      <TableRow key={a.id}>
                        <TableCell><Checkbox disabled={!canTag || tagMutation.isPending} checked={a.costing_pool === "factory_overhead"} onCheckedChange={(v) => tagMutation.mutate({ id: a.id, on: v === true })} /></TableCell>
                        <TableCell>{a.code} {a.name} {a.costing_pool && <Badge variant="outline" className="ml-2">overhead</Badge>}</TableCell>
                        <TableCell className="text-right">{amt === undefined ? "—" : fmtRs(amt)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground mt-3">
            Check the ledger side on <Link className="underline" to="/accounting/expenses-analysis">Expenses Analysis</Link>.
          </p>
        </>
      )}
    </ERPLayout>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />{children}
    </div>
  );
}

function Row({ label, amt, r, total, indent }: { label: string; amt: number; r: { balls: number }; total: number; indent?: boolean }) {
  return (
    <TableRow>
      <TableCell className={indent ? "pl-6" : ""}>{label}</TableCell>
      <TableCell className="text-right">{fmtRs(amt)}</TableCell>
      <TableCell className="text-right">{r.balls > 0 ? fmt2(amt / r.balls) : "—"}</TableCell>
      <TableCell className="text-right">{total > 0 ? `${((amt / total) * 100).toFixed(1)}%` : "—"}</TableCell>
    </TableRow>
  );
}
