import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { format, subDays } from "date-fns";
import { toast } from "sonner";
import { Link2, Undo2, Wallet } from "lucide-react";

import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { errorMessage, gpDb, todayPk } from "@/lib/gatePass";
import {
  VOUCHER_SELECT, fmtRs, modeLabel, voucherGoods, voucherParty, voucherSource, type FreightVoucher,
} from "@/lib/gatePassFreight";
import { suggestMatches } from "@/lib/freightMatching";
import { FREIGHT_MATCH_ROLES } from "@/lib/freightGaps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type EntryRow = {
  id: string;
  entry_number: string;
  entry_date: string;
  description: string;
  paid_to: string | null;
  amount: number;
  approval_status: string;
  expense_categories: { name: string } | null;
  gate_pass_freight_vouchers: { id: string; amount: number }[] | null;
  gate_pass_freight_voucher_splits: { voucher_id: string; amount: number }[] | null;
};
type Entry = EntryRow & { remaining: number };
type MatchedVoucher = FreightVoucher & {
  petty_cash_matched_at: string;
  gate_pass_freight_voucher_splits: { amount: number; petty_cash_entries: { entry_number: string } | null }[] | null;
};

/** Entry amount less its vouchers. A voucher paid in parts counts only its part on each entry. */
function entryRemaining(e: EntryRow): number {
  const parts = e.gate_pass_freight_voucher_splits ?? [];
  const inParts = new Set(parts.map((p) => p.voucher_id));
  const used = parts.reduce((s, p) => s + Number(p.amount), 0)
    + (e.gate_pass_freight_vouchers ?? []).filter((v) => !inParts.has(v.id)).reduce((s, v) => s + Number(v.amount), 0);
  return Number(e.amount) - used;
}

const FREIGHT_CATEGORIES = ["gate out expenses", "bykea"];
const fmtDate = (s: string | null | undefined) => (s ? format(new Date(s), "dd MMM yyyy") : "—");

export default function FreightMatchingPage() {
  const queryClient = useQueryClient();
  const { roles } = useAuth();
  const canMatch = roles.some((r) => FREIGHT_MATCH_ROLES.includes(r.role as string));
  const today = todayPk();
  // A "Link voucher" link from Petty Cash names the entry and its day.
  const [params] = useSearchParams();

  const [tab, setTab] = useState<"match" | "matched">("match");
  const [from, setFrom] = useState(() => {
    const recent = format(subDays(new Date(), 60), "yyyy-MM-dd");
    const day = params.get("day");
    return day && day < recent ? day : recent;
  });
  const [to, setTo] = useState(today);
  const [allCategories, setAllCategories] = useState(false);
  const [entrySearch, setEntrySearch] = useState("");
  const [voucherSearch, setVoucherSearch] = useState("");
  const [entryIds, setEntryIds] = useState<string[]>(() => {
    const id = params.get("entry");
    return id ? [id] : [];
  });
  const [ticked, setTicked] = useState<string[]>([]);

  const { data: entries = [], isLoading: entriesLoading } = useQuery<Entry[]>({
    queryKey: ["freight-match-entries", from, to],
    queryFn: async () => {
      const { data, error } = await db
        .from("petty_cash_entries")
        .select("id, entry_number, entry_date, description, paid_to, amount, approval_status, expense_categories(name), gate_pass_freight_vouchers!petty_cash_entry_id(id, amount), gate_pass_freight_voucher_splits(voucher_id, amount)")
        .eq("entry_type", "expense").neq("approval_status", "rejected")
        .gte("entry_date", from).lte("entry_date", to)
        .order("entry_date", { ascending: false }).order("entry_number", { ascending: false });
      if (error) throw error;
      return ((data ?? []) as EntryRow[]).map((e) => ({ ...e, remaining: entryRemaining(e) }));
    },
  });

  const { data: unpaid = [] } = useQuery<FreightVoucher[]>({
    queryKey: ["gate-pass-freight-vouchers", "unpaid"],
    queryFn: async () => {
      const { data, error } = await gpDb.from("gate_pass_freight_vouchers").select(VOUCHER_SELECT)
        .eq("status", "unpaid").order("voucher_date").order("voucher_number");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: matched = [] } = useQuery<MatchedVoucher[]>({
    queryKey: ["gate-pass-freight-vouchers", "matched"],
    enabled: tab === "matched",
    queryFn: async () => {
      const { data, error } = await gpDb.from("gate_pass_freight_vouchers")
        .select(`${VOUCHER_SELECT}, gate_pass_freight_voucher_splits(amount, petty_cash_entries(entry_number))`)
        .not("petty_cash_matched_at", "is", null).order("petty_cash_matched_at", { ascending: false }).limit(300);
      if (error) throw error;
      return data ?? [];
    },
  });

  const unpaidAmounts = useMemo(() => {
    const m = new Map<number, number>();
    unpaid.forEach((v) => m.set(Number(v.amount), (m.get(Number(v.amount)) ?? 0) + 1));
    return m;
  }, [unpaid]);

  const openEntries = useMemo(() => {
    const q = entrySearch.trim().toLowerCase();
    return entries.filter((e) =>
      e.remaining > 0.009 &&
      (allCategories || FREIGHT_CATEGORIES.includes((e.expense_categories?.name ?? "").trim().toLowerCase())) &&
      (!q || [e.entry_number, e.description, e.paid_to, e.expense_categories?.name].some((x) => (x ?? "").toLowerCase().includes(q))));
  }, [entries, allCategories, entrySearch]);

  const picked = useMemo(
    () => entryIds.map((id) => entries.find((e) => e.id === id)).filter((e): e is Entry => !!e && e.remaining > 0.009),
    [entryIds, entries],
  );
  /** Two or more entries ticked: one voucher that was paid in parts. */
  const split = picked.length > 1;
  // What is being matched: the one entry, or the ticked entries taken together (dated on the latest).
  const entry = useMemo(() => {
    if (picked.length === 0) return null;
    return {
      entry_number: picked.map((e) => e.entry_number).join(" + "),
      entry_date: picked.map((e) => e.entry_date).sort()[picked.length - 1],
      description: picked.map((e) => e.description).join(" + "),
      paid_to: picked.map((e) => e.paid_to).filter(Boolean).join(", ") || null,
      remaining: picked.reduce((s, e) => s + Math.round(e.remaining * 100), 0) / 100,
    };
  }, [picked]);

  const suggestions = useMemo(() => {
    if (!entry) return [];
    const all = suggestMatches(entry, unpaid, split ? 20 : 3);
    return split ? all.filter((s) => s.ids.length === 1).slice(0, 3) : all;
  }, [entry, split, unpaid]);

  // Vouchers shown for the selected entry: ones whose transporter is named on the entry first, then by closeness in date.
  const voucherRows = useMemo(() => {
    if (!entry) return [];
    const text = `${entry.description} ${entry.paid_to ?? ""}`.toLowerCase();
    const q = voucherSearch.trim().toLowerCase();
    const day = (s: string) => new Date(s).getTime();
    return unpaid
      .filter((v) => !q || [v.voucher_number, v.transporter_name, v.grn_number, v.sample_receipt_number, v.gate_passes?.pass_number, v.dispatch_numbers, v.supplier_name, v.customer_names]
        .some((x) => (x ?? "").toLowerCase().includes(q)))
      .map((v) => ({
        v,
        named: v.transporter_name.trim().length > 2 && text.includes(v.transporter_name.trim().toLowerCase()),
        gap: Math.abs(day(entry.entry_date) - day(v.voucher_date)),
      }))
      .sort((a, b) => Number(b.named) - Number(a.named) || a.gap - b.gap);
  }, [entry, unpaid, voucherSearch]);

  const chosen = unpaid.filter((v) => ticked.includes(v.id));
  const total = chosen.reduce((s, v) => s + Number(v.amount), 0);
  const over = entry ? total > entry.remaining + 0.009 : false;
  // A voucher paid in parts must equal the entries exactly.
  const ready = ticked.length > 0 && !!entry && (split
    ? chosen.length === 1 && Math.abs(total - entry.remaining) < 0.009
    : !over);

  const select = (e: Entry) => { setEntryIds([e.id]); setTicked([]); setVoucherSearch(""); };
  const toggleEntry = (e: Entry) => {
    setEntryIds((cur) => (cur.includes(e.id) ? cur.filter((x) => x !== e.id) : [...cur, e.id]));
    setTicked([]);
  };
  const toggleVoucher = (id: string) =>
    setTicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : split ? [id] : [...cur, id]));
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["freight-match-entries"] });
    queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-vouchers"] });
    queryClient.invalidateQueries({ queryKey: ["gate-pass-freight-log"] });
    queryClient.invalidateQueries({ queryKey: ["petty-cash-entries"] });
  };

  const match = useMutation({
    mutationFn: async () => {
      if (split) {
        const { data, error } = await db.rpc("petty_cash_match_freight_split", { p_voucher_id: ticked[0], p_entry_ids: picked.map((e) => e.id) });
        if (error) throw error;
        const r = data as { entry_numbers: string; total_amount: number };
        return { entry_number: r.entry_numbers, voucher_count: 1, total_amount: r.total_amount, remaining: 0 };
      }
      const { data, error } = await db.rpc("petty_cash_match_freight", { p_entry_id: picked[0].id, p_voucher_ids: ticked });
      if (error) throw error;
      return data as { entry_number: string; voucher_count: number; total_amount: number; remaining: number };
    },
    onSuccess: (r) => {
      toast.success(`${r.voucher_count} voucher${r.voucher_count === 1 ? "" : "s"} (${fmtRs(r.total_amount)}) matched to ${r.entry_number}`
        + (r.remaining > 0 ? `. ${fmtRs(r.remaining)} of the entry is left.` : "."));
      setTicked([]);
      if (split) setEntryIds([]);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const unmatch = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.rpc("petty_cash_unmatch_freight", { p_voucher_id: id });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Match undone: the voucher is unpaid again"); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <ERPLayout>
      <div className="space-y-4">
        <PageHeader
          title="Match old petty cash entries"
          description="Freight paid in cash and typed into petty cash before vouchers were linked. Pair each entry with the vouchers it paid so they stop showing as unpaid. No new entry is made and the entry is not changed."
          icon={Wallet}
        >
          <Button variant="outline" asChild><Link to="/expenses/freight-vouchers">Freight Vouchers</Link></Button>
        </PageHeader>

        {!canMatch && (
          <p className="rounded-lg border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">You can look at this page, but only the petty cash handler can match.</p>
        )}

        <Tabs value={tab} onValueChange={(v) => setTab(v as "match" | "matched")}>
          <TabsList>
            <TabsTrigger value="match">To match</TabsTrigger>
            <TabsTrigger value="matched">Already matched</TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === "match" && (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Left: petty cash entries */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">1. Pick a petty cash entry ({openEntries.length})</CardTitle>
                <p className="text-xs text-muted-foreground">Voucher paid in parts (e.g. 2,580 + 320)? Tick the box on each of those entries.</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div><Label htmlFor="fm-from" className="text-xs">From</Label><Input id="fm-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
                  <div><Label htmlFor="fm-to" className="text-xs">To</Label><Input id="fm-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
                  <div className="min-w-[160px] flex-1"><Label htmlFor="fm-es" className="text-xs">Search</Label><Input id="fm-es" placeholder="Entry, description, paid to…" value={entrySearch} onChange={(e) => setEntrySearch(e.target.value)} /></div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={allCategories} onCheckedChange={(c) => setAllCategories(c === true)} />
                  Show every category (default: Gate out expenses and Bykea)
                </label>
                <div className="max-h-[60vh] overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8"><span className="sr-only">Tick</span></TableHead>
                        <TableHead>Date / Entry</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="text-right">Left to match</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entriesLoading && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Loading…</TableCell></TableRow>}
                      {!entriesLoading && openEntries.length === 0 && (
                        <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No entries left to match in this range.</TableCell></TableRow>
                      )}
                      {openEntries.map((e) => (
                        <TableRow key={e.id} onClick={() => select(e)}
                          className={cn("cursor-pointer", entryIds.includes(e.id) && "bg-primary/10")}>
                          <TableCell className="pr-0" onClick={(ev) => ev.stopPropagation()}>
                            <Checkbox checked={entryIds.includes(e.id)} onCheckedChange={() => toggleEntry(e)}
                              aria-label={`Tick ${e.entry_number}`} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            <div>{fmtDate(e.entry_date)}</div>
                            <div className="font-mono text-muted-foreground">{e.entry_number}</div>
                          </TableCell>
                          <TableCell className="max-w-[240px]">
                            <div className="truncate text-sm">{e.description}</div>
                            <div className="truncate text-xs text-muted-foreground">
                              {[e.expense_categories?.name, e.paid_to && `Paid to ${e.paid_to}`].filter(Boolean).join(" · ")}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            <div className="font-semibold">{fmtRs(e.remaining)}</div>
                            {e.remaining < Number(e.amount) - 0.009 && <div className="text-xs text-muted-foreground">of {fmtRs(e.amount)}</div>}
                            {unpaidAmounts.has(Number(e.remaining)) && <Badge variant="secondary" className="mt-0.5 text-[10px]">possible match</Badge>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Right: unpaid vouchers */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{split ? "2. Tick the voucher they paid" : "2. Tick the vouchers it paid"}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {!entry && <p className="py-10 text-center text-sm text-muted-foreground">Pick an entry on the left.</p>}
                {entry && (
                  <>
                    <div className="rounded-md border bg-muted/30 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span><span className="font-mono">{entry.entry_number}</span> · {fmtDate(entry.entry_date)}</span>
                        <span className="font-semibold">{fmtRs(entry.remaining)} left to match</span>
                      </div>
                      <p className="mt-1 break-words text-muted-foreground">
                        {entry.description}{entry.paid_to ? ` · Paid to ${entry.paid_to}` : ""}
                      </p>
                    </div>

                    {suggestions.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-muted-foreground">Suggested (adds up to exactly {fmtRs(entry.remaining)})</p>
                        {suggestions.map((s, i) => (
                          <Button key={i} size="sm" variant="outline" className="h-auto w-full justify-start whitespace-normal py-1.5 text-left"
                            onClick={() => setTicked(s.ids)}>
                            {s.labels.join(" + ")}
                          </Button>
                        ))}
                      </div>
                    )}

                    <Input placeholder="Find voucher: FV, transporter, GP, GRN, party…" value={voucherSearch} onChange={(e) => setVoucherSearch(e.target.value)} />
                    <div className="max-h-[42vh] divide-y overflow-y-auto rounded-md border">
                      {voucherRows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No unpaid voucher matches.</p>}
                      {voucherRows.map(({ v, named }) => {
                        const after = v.voucher_date > entry.entry_date;
                        return (
                          <label key={v.id} className="flex cursor-pointer items-start gap-3 p-3 text-sm hover:bg-muted/40">
                            <Checkbox checked={ticked.includes(v.id)} disabled={!canMatch}
                              onCheckedChange={() => toggleVoucher(v.id)}
                              className="mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs">{v.voucher_number}</span>
                                <span className="text-xs text-muted-foreground">{fmtDate(v.voucher_date)}</span>
                                <Badge variant="secondary">{v.direction === "inward" ? "Inward" : "Outward"}</Badge>
                                <span className="font-medium">{v.transporter_name}</span>
                                {named && <Badge className="text-[10px]">named on entry</Badge>}
                                {after && <Badge variant="outline" className="text-[10px] text-amber-700">after entry date</Badge>}
                              </div>
                              <p className="truncate text-xs text-muted-foreground">
                                {[modeLabel(v.mode), voucherSource(v), voucherGoods(v), voucherParty(v)].filter(Boolean).join(" · ")}
                              </p>
                            </div>
                            <span className="whitespace-nowrap font-semibold">{fmtRs(v.amount)}</span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className={cn("text-sm", over ? "font-medium text-destructive" : "text-muted-foreground")}>
                        Ticked {ticked.length} · {fmtRs(total)}
                        {split
                          ? ticked.length > 0 && !ready && ` — must equal the ${fmtRs(entry.remaining)} of the ${picked.length} entries`
                          : over ? ` — more than the ${fmtRs(entry.remaining)} left` : ` — ${fmtRs(entry.remaining - total)} would be left`}
                      </p>
                      <Button className="h-auto whitespace-normal" disabled={!canMatch || !ready || match.isPending} onClick={() => match.mutate()}>
                        <Link2 className="mr-1 h-4 w-4" /> Match {ticked.length || ""} voucher{ticked.length === 1 ? "" : "s"} to {entry.entry_number}
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {tab === "matched" && (
          <Card>
            <CardContent className="p-4">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Voucher</TableHead><TableHead>Transporter</TableHead><TableHead>For</TableHead>
                      <TableHead>Petty cash entry</TableHead><TableHead>Matched</TableHead>
                      <TableHead className="text-right">Amount</TableHead><TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {matched.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Nothing matched yet.</TableCell></TableRow>}
                    {matched.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="font-mono text-xs">{v.voucher_number}</TableCell>
                        <TableCell>{v.transporter_name}</TableCell>
                        <TableCell className="text-xs">{[voucherSource(v), voucherParty(v)].filter(Boolean).join(" · ")}</TableCell>
                        <TableCell className="font-mono text-xs">{v.gate_pass_freight_voucher_splits?.length
                          ? v.gate_pass_freight_voucher_splits.map((p) => `${p.petty_cash_entries?.entry_number ?? "—"} (${fmtRs(p.amount)})`).join(" + ")
                          : v.petty_cash_entries?.entry_number ?? "—"} <span className="text-muted-foreground">{fmtDate(v.paid_date)}</span></TableCell>
                        <TableCell className="text-xs">{fmtDate(v.petty_cash_matched_at)}</TableCell>
                        <TableCell className="text-right">{fmtRs(v.amount)}</TableCell>
                        <TableCell className="text-right">
                          {canMatch && (
                            <Button size="sm" variant="ghost" disabled={unmatch.isPending}
                              onClick={() => { if (window.confirm(`Undo the match of ${v.voucher_number}? It becomes unpaid again.`)) unmatch.mutate(v.id); }}>
                              <Undo2 className="mr-1 h-4 w-4" /> Undo
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </ERPLayout>
  );
}
