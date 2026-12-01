import { Fragment, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { MetricCard } from "@/components/shared/MetricCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Factory, Coins, Package, Truck, AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import {
  loadCosting, loadSavedMap, saveMap, loadSources, saveSources, summarize, DEFAULT_SOURCES, type SalarySources, suggestHead, isLockedOutAccount,
  HEADS, DOZENS_PER_BAG, type MapValue, type HeadRow,
} from "@/lib/accounting/productionCosting";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmtRs = (n: number) => `Rs. ${Math.round(n).toLocaleString()}`;
const fmt2 = (n: number | null) => (n === null ? "—" : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmt0 = (n: number) => Math.round(n).toLocaleString();
const NONE = "__none";

export default function ProductionCostingPage() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const canSave = hasRole("super_admin") || hasRole("accounting_manager");
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [hideZero, setHideZero] = useState(true);

  const { data: r, isLoading } = useQuery({
    queryKey: ["production-costing", month, year],
    queryFn: () => loadCosting(month, year),
  });
  const { data: saved } = useQuery({ queryKey: ["production-costing-map"], queryFn: loadSavedMap });
  const { data: savedSources = DEFAULT_SOURCES } = useQuery({ queryKey: ["production-costing-sources"], queryFn: loadSources });
  const [srcDraft, setSrcDraft] = useState<Partial<SalarySources>>({});
  const sources: SalarySources = { ...savedSources, ...srcDraft };
  const srcDirty = sources.labour !== savedSources.labour || sources.staff !== savedSources.staff;

  // What-if overlay on the saved map. "" = remove the mapping.
  const [draft, setDraft] = useState<Record<string, MapValue | "">>({});
  const savedMap = useMemo(() => saved?.map ?? {}, [saved]);
  const map = useMemo(() => {
    const m: Record<string, MapValue> = { ...savedMap };
    for (const [id, v] of Object.entries(draft)) { if (v === "") delete m[id]; else m[id] = v; }
    return m;
  }, [savedMap, draft]);
  const changes = useMemo(() => {
    const out: Record<string, MapValue | ""> = {};
    for (const [id, v] of Object.entries(draft)) if ((savedMap[id] ?? "") !== v) out[id] = v;
    return out;
  }, [draft, savedMap]);
  const dirty = Object.keys(changes).length > 0 || srcDirty;

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (Object.keys(changes).length) await saveMap(changes);
      if (srcDirty) await saveSources(sources);
    },
    onSuccess: () => {
      toast.success("Account mapping saved");
      setDraft({});
      setSrcDraft({});
      qc.invalidateQueries({ queryKey: ["production-costing-map"] });
      qc.invalidateQueries({ queryKey: ["production-costing-sources"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const s = r ? summarize(r, map, sources) : null;
  const savedS = r && dirty ? summarize(r, savedMap, savedSources) : null;
  const years = [year - 2, year - 1, year, year + 1].filter((y) => y <= now.getFullYear() + 1);

  const applySuggestions = () => {
    if (!r) return;
    const next = { ...draft };
    for (const a of r.accounts) {
      if (map[a.accountId] || isLockedOutAccount(a.name)) continue;
      const g = suggestHead(a.name);
      if (g) next[a.accountId] = g;
    }
    setDraft(next);
  };
  const toggleOpen = (code: string) => {
    const n = new Set(open);
    if (n.has(code)) n.delete(code); else n.add(code);
    setOpen(n);
  };

  const renderHead = (h: HeadRow, total: number) => (
    <Fragment key={h.code}>
      <TableRow className={h.accounts.length ? "cursor-pointer" : ""} onClick={() => h.accounts.length && toggleOpen(h.code)}>
        <TableCell className="pl-4">
          <span className="inline-flex items-center gap-1">
            {h.accounts.length ? (open.has(h.code) ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />) : <span className="w-3.5" />}
            {h.name}
          </span>
        </TableCell>
        <TableCell className="text-xs text-muted-foreground" onClick={(e) => e.stopPropagation()}>
          {h.code === "labour" || h.code === "staff" ? (
            <div className="space-y-1">
              <Select value={sources[h.code]} onValueChange={(v) => setSrcDraft({ ...srcDraft, [h.code]: v as "module" | "ledger" })}>
                <SelectTrigger className="h-7 w-[190px] text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="module">{h.code === "labour" ? "Labour salary module" : "HR salary module"} (salary month)</SelectItem>
                  <SelectItem value="ledger">Ledger accounts (posting date)</SelectItem>
                </SelectContent>
              </Select>
              {h.compare && (
                <div>{h.compare.label}: {h.compare.amount === null ? (h.basis === "module" ? "no accounts mapped" : "month not locked") : fmtRs(h.compare.amount)}</div>
              )}
              {h.basis === "module" && h.netOnly && <div className="text-amber-700">HR lock has net payable only (understated)</div>}
            </div>
          ) : (
            h.accounts.length === 0 ? "no accounts mapped" : `${h.accounts.length} account${h.accounts.length > 1 ? "s" : ""}`
          )}
        </TableCell>
        <TableCell className="text-right">{fmtRs(h.amount)}</TableCell>
        <TableCell className="text-right">{fmt2(h.perDozen)}</TableCell>
        <TableCell className="text-right">{fmt2(h.perBall)}</TableCell>
        <TableCell className="text-right">{total > 0 ? `${((h.amount / total) * 100).toFixed(1)}%` : "—"}</TableCell>
      </TableRow>
      {open.has(h.code) && h.accounts.map((a) => (
        <TableRow key={a.accountId} className="bg-muted/30 text-xs">
          <TableCell className="pl-10" colSpan={2}>{a.code} {a.name}</TableCell>
          <TableCell className="text-right">{fmtRs(a.amount)}</TableCell>
          <TableCell colSpan={3} />
        </TableRow>
      ))}
    </Fragment>
  );

  return (
    <ERPLayout>
      <PageHeader title="Production Costing" description="Actual cost per ball under ten heads, all from mapped ledger accounts. Factory cost per ball produced, commercial cost per ball dispatched. Material excluded. Report only, nothing is posted.">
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
            {sources.labour === "module" && !r.labourLocked && (
              <Warn>Labour salary for {MONTHS[month]} {year} is not locked in Labour → Salary, so Labour cost shows 0. Lock it, or switch Labour to ledger accounts.</Warn>
            )}
            {sources.staff === "module" && !r.staffLocked && (
              <Warn>HR salary for {MONTHS[month]} {year} is not locked in HR → Salary Report, so Staff cost shows 0. Lock it, or switch Staff to ledger accounts.</Warn>
            )}
            {r.bags === 0 && <Warn>No posted Local Final / Fancy Final production found for this month.</Warn>}
            {s.recon.unmapped.length > 0 && (
              <Warn>{s.recon.unmapped.length} expense accounts with postings ({fmtRs(s.recon.unmappedTotal)}) are not mapped to any head, so they are not in the cost. Map them at the bottom of this page.</Warn>
            )}
            {saved && !saved.available && <Warn>The account mapping table is not in the database yet, so mappings cannot be saved. The report still works with on-screen selections.</Warn>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <MetricCard title="Factory Cost per Ball" value={`Rs. ${fmt2(s.factoryPerBall)}`} icon={Coins} description={`Rs. ${fmt2(s.factoryPerDozen)} per dozen · excl. material`} />
            <MetricCard title="Full Cost per Ball" value={`Rs. ${fmt2(s.fullPerBall)}`} icon={Factory} description={`incl. marketing, selling, office · Rs. ${fmt2(s.fullPerDozen)} per dozen`} />
            <MetricCard title="Balls Produced" value={fmt0(r.balls)} icon={Package} description={`${fmt0(r.bags)} bags · ${fmt0(r.dozens)} dozen`} />
            <MetricCard title="Dispatched to Customers" value={`${fmt0(r.dispatchedDozens)} dz`} icon={Truck} description={`${r.dozens > 0 ? Math.round((Math.min(r.dispatchedDozens, r.dozens) / r.dozens) * 100) : 0}% of month's production`} />
          </div>

          <Card className="mb-4">
            <CardHeader><CardTitle className="text-base">Cost Breakdown by Head</CardTitle></CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Head</TableHead><TableHead>Source / check</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Rs / dozen</TableHead>
                  <TableHead className="text-right">Rs / ball</TableHead>
                  <TableHead className="text-right">% of layer</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  <LayerHeader>A. Factory cost — ÷ {fmt0(r.dozens)} dozen produced</LayerHeader>
                  {s.rows.filter((x) => x.layer === "factory").map((h) => renderHead(h, s.factoryTotal))}
                  <Subtotal label="Factory cost" amt={s.factoryTotal} dz={s.factoryPerDozen} ball={s.factoryPerBall} />
                  <LayerHeader>B. Commercial cost — ÷ {fmt0(r.dispatchedDozens)} dozen dispatched</LayerHeader>
                  {s.rows.filter((x) => x.layer === "commercial").map((h) => renderHead(h, s.commercialTotal))}
                  <Subtotal label="Commercial cost" amt={s.commercialTotal} dz={s.commercialPerDozen} ball={s.commercialPerBall} />
                </TableBody>
                <TableFooter><TableRow>
                  <TableCell className="font-semibold" colSpan={2}>Full cost (A + B), per ball excluding material</TableCell>
                  <TableCell className="text-right font-semibold">{fmtRs(s.factoryTotal + s.commercialTotal)}</TableCell>
                  <TableCell className="text-right font-semibold">{fmt2(s.fullPerDozen)}</TableCell>
                  <TableCell className="text-right font-semibold">{fmt2(s.fullPerBall)}</TableCell>
                  <TableCell />
                </TableRow></TableFooter>
              </Table>
              <div className="p-3 text-xs text-muted-foreground">
                Labour and Staff come from the locked salary modules by salary month (so October salary paid in November still counts in October) or from mapped ledger accounts by posting date; change the source in each row. All other heads come from mapped ledger accounts dated in the month. The other source is shown under each row as a check.
              </div>
              <div className="px-3 pb-3 text-xs text-muted-foreground">
                Ledger check: expense postings {fmtRs(s.recon.ledgerTotal)} = in heads {fmtRs(s.recon.mapped)} + excluded {fmtRs(s.recon.excluded)} + labour/staff accounts counted from the salary modules {fmtRs(s.recon.moduleSourced)} + advance / COGS accounts (not cost) {fmtRs(s.recon.lockedOut)} + not mapped {fmtRs(s.recon.unmappedTotal)}.
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Sent to Customers vs Kept at Factory</CardTitle></CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader><TableRow><TableHead /><TableHead className="text-right">Dozen</TableHead><TableHead className="text-right">Factory cost</TableHead></TableRow></TableHeader>
                  <TableBody>
                    <TableRow><TableCell>Produced</TableCell><TableCell className="text-right">{fmt0(r.dozens)}</TableCell><TableCell className="text-right">{fmtRs(s.factoryTotal)}</TableCell></TableRow>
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
                <p className="p-3 text-xs text-muted-foreground">Posted OK quantity from Production Entry; 1 bag = {DOZENS_PER_BAG} dozen = {DOZENS_PER_BAG * 12} balls.</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">Map Expense Accounts to Heads</CardTitle>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-1.5"><Checkbox checked={hideZero} onCheckedChange={(v) => setHideZero(v === true)} />Hide accounts with no postings this month</label>
                  {dirty && <Badge variant="outline" className="border-amber-400 text-amber-700">Unsaved changes</Badge>}
                  <Button size="sm" variant="outline" onClick={applySuggestions}>Suggest for unmapped</Button>
                  {(Object.keys(draft).length > 0 || srcDirty) && <Button size="sm" variant="outline" onClick={() => { setDraft({}); setSrcDraft({}); }}>Reset to saved</Button>}
                  <Button size="sm" disabled={!dirty || !canSave || !saved?.available || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                    {saveMutation.isPending ? "Saving…" : "Save changes"}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <p className="px-4 pb-2 text-xs text-muted-foreground">
                Choose a head for each expense account. The figures above update straight away; nothing is saved until you press Save changes. Advance and COGS accounts are locked. If one account (for example "Salary Expense") holds both labour and staff salary, it can only go to one head until percentage splits are added. "Suggest" fills only unmapped accounts it recognises by name.
                {saved?.available && !canSave && " Only super admin / accounting manager can save."}
              </p>
              {savedS && s && (
                <p className="px-4 pb-2 text-xs">
                  Full cost per ball with saved mapping: Rs. {fmt2(savedS.fullPerBall)} · with these changes: Rs. {fmt2(s.fullPerBall)}
                  {" "}({s.fullPerBall - savedS.fullPerBall >= 0 ? "+" : "−"}Rs. {fmt2(Math.abs(s.fullPerBall - savedS.fullPerBall))})
                </p>
              )}
              <Table>
                <TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">This month</TableHead><TableHead className="w-[260px]">Head</TableHead></TableRow></TableHeader>
                <TableBody>
                  {r.accounts.filter((a) => !hideZero || a.amount !== 0 || map[a.accountId]).map((a) => {
                    const locked = isLockedOutAccount(a.name);
                    const cur = map[a.accountId];
                    return (
                      <TableRow key={a.accountId} className={locked ? "opacity-50" : !cur && a.amount !== 0 ? "bg-amber-50/50 dark:bg-amber-950/10" : ""}>
                        <TableCell>{a.code} {a.name}{locked && <Badge variant="outline" className="ml-2">advance / COGS: not cost</Badge>}</TableCell>
                        <TableCell className="text-right">{fmtRs(a.amount)}</TableCell>
                        <TableCell>
                          <Select disabled={locked} value={locked ? NONE : cur ?? NONE}
                            onValueChange={(v) => setDraft({ ...draft, [a.accountId]: v === NONE ? "" : (v as MapValue) })}>
                            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>{locked ? "—" : "Not mapped"}</SelectItem>
                              {HEADS.map((h) => <SelectItem key={h.code} value={h.code}>{h.name}</SelectItem>)}
                              <SelectItem value="exclude">Exclude (not production/commercial cost)</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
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

function LayerHeader({ children }: { children: React.ReactNode }) {
  return <TableRow className="bg-muted/50"><TableCell colSpan={6} className="text-xs font-semibold uppercase tracking-wide">{children}</TableCell></TableRow>;
}

function Subtotal({ label, amt, dz, ball }: { label: string; amt: number; dz: number; ball: number }) {
  return (
    <TableRow className="font-semibold border-t">
      <TableCell colSpan={2}>{label}</TableCell>
      <TableCell className="text-right">{fmtRs(amt)}</TableCell>
      <TableCell className="text-right">{fmt2(dz)}</TableCell>
      <TableCell className="text-right">{fmt2(ball)}</TableCell>
      <TableCell />
    </TableRow>
  );
}
