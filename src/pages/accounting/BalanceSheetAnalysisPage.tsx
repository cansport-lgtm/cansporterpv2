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
import { Download, ChevronRight, ChevronDown, ArrowUp, ArrowDown } from "lucide-react";
import { format, endOfMonth, endOfYear, subMonths, subYears } from "date-fns";
import * as XLSX from "xlsx";
import {
  HEADS, fmt, computeStandardSheet,
  type Section, type TotalsById, type StandardSheet,
} from "@/lib/accounting/standardHeads";

const sb = supabase as any;

/**
 * Balance Sheet Analysis: compares the standard-head balance sheet at two
 * dates (Previous vs Current) and shows what changed, key ratios and the
 * biggest movements. Uses the same heads and maths as the Standard Balance
 * Sheet, so the figures always agree with it.
 */

type Preset = "month" | "year" | "custom";
type Kind = "asset" | "liability" | "equity";

const SECTION_META: { section: Section; label: string; group: string; kind: Kind }[] = [
  { section: "nca", label: "Non-Current Assets", group: "ASSETS", kind: "asset" },
  { section: "ca", label: "Current Assets", group: "ASSETS", kind: "asset" },
  { section: "eq", label: "Equity", group: "EQUITY AND LIABILITIES", kind: "equity" },
  { section: "ncl", label: "Non-Current Liabilities", group: "EQUITY AND LIABILITIES", kind: "liability" },
  { section: "cl", label: "Current Liabilities", group: "EQUITY AND LIABILITIES", kind: "liability" },
];

const ymd = (d: Date) => format(d, "yyyy-MM-dd");
const pretty = (s: string) => format(new Date(s + "T00:00:00"), "dd MMM yyyy");
const pctOf = (change: number, prev: number) => (prev !== 0 ? (change / Math.abs(prev)) * 100 : null);
const fmtPct = (p: number | null) => (p === null ? "–" : p < 0 ? `(${Math.abs(p).toFixed(1)}%)` : `${p.toFixed(1)}%`);
const ratio = (a: number, b: number) => (b !== 0 ? a / b : null);

// Favourable change: assets / equity going up is good, liabilities going up is not.
const tone = (kind: Kind, change: number) => {
  if (Math.abs(change) < 0.005) return "text-muted-foreground";
  const good = kind === "liability" ? change < 0 : change > 0;
  return good ? "text-green-600" : "text-red-600";
};

type Line = { id: string; code: string; name: string; prev: number; cur: number };
type HeadLineRow = { key: string; head: string; prev: number; cur: number; kind: Kind; lines: Line[] };

export default function BalanceSheetAnalysisPage() {
  const today = new Date();
  const [preset, setPreset] = useState<Preset>("month");
  const [curDate, setCurDate] = useState(ymd(endOfMonth(today)));
  const [prevDate, setPrevDate] = useState(ymd(endOfMonth(subMonths(today, 1))));
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p === "month") {
      setCurDate(ymd(endOfMonth(today)));
      setPrevDate(ymd(endOfMonth(subMonths(today, 1))));
    } else if (p === "year") {
      setCurDate(ymd(endOfYear(today)));
      setPrevDate(ymd(endOfYear(subYears(today, 1))));
    }
  };

  const maxDate = curDate > prevDate ? curDate : prevDate;

  const { data: accounts } = useQuery({
    queryKey: ["acc-bsan-accounts"],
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

  // One fetch up to the later date; both dates are computed from it.
  const { data: lines } = useQuery({
    queryKey: ["acc-bsan-lines", maxDate],
    queryFn: async () =>
      fetchAllRows((from, to) =>
        sb
          .from("accounting_voucher_lines")
          .select("account_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date)")
          .lte("voucher.voucher_date", maxDate)
          .order("id", { ascending: true })
          .range(from, to)),
  });

  const result = useMemo(() => {
    const totalsAt = (date: string): TotalsById => {
      const t: TotalsById = {};
      (lines || []).forEach((l: any) => {
        const vd = l.voucher?.voucher_date;
        if (!vd || vd > date) return;
        if (!t[l.account_id]) t[l.account_id] = { dr: 0, cr: 0 };
        t[l.account_id].dr += Number(l.debit_amount || 0);
        t[l.account_id].cr += Number(l.credit_amount || 0);
      });
      return t;
    };
    const accs = accounts || [];
    const prev: StandardSheet = computeStandardSheet(accs, totalsAt(prevDate));
    const cur: StandardSheet = computeStandardSheet(accs, totalsAt(curDate));

    const sections = SECTION_META.map((m) => {
      const rows: HeadLineRow[] = [];
      HEADS[m.section].forEach((head) => {
        const key = `${m.section}|${head}`;
        const p = prev.heads.get(key);
        const c = cur.heads.get(key);
        if (!p && !c) return;
        const map = new Map<string, Line>();
        (p?.accounts || []).forEach((a) => map.set(a.id, { id: a.id, code: a.code, name: a.name, prev: a.net, cur: 0 }));
        (c?.accounts || []).forEach((a) => {
          const e = map.get(a.id);
          if (e) e.cur = a.net;
          else map.set(a.id, { id: a.id, code: a.code, name: a.name, prev: 0, cur: a.net });
        });
        rows.push({ key, head, prev: p?.total || 0, cur: c?.total || 0, kind: m.kind, lines: Array.from(map.values()) });
      });
      return { ...m, rows, prev: rows.reduce((x, r) => x + r.prev, 0), cur: rows.reduce((x, r) => x + r.cur, 0) };
    });

    const wc = (s: StandardSheet) => s.currentAssets - s.currentLiabilities;
    const ratios = [
      { label: "Current ratio", p: ratio(prev.currentAssets, prev.currentLiabilities), c: ratio(cur.currentAssets, cur.currentLiabilities), pct: false },
      { label: "Quick ratio (excl. inventory)", p: ratio(prev.currentAssets - prev.inventories, prev.currentLiabilities), c: ratio(cur.currentAssets - cur.inventories, cur.currentLiabilities), pct: false },
      { label: "Liabilities ÷ Equity", p: ratio(prev.totalLiabilities, prev.totalEquity), c: ratio(cur.totalLiabilities, cur.totalEquity), pct: false },
      { label: "Receivables share of assets", p: ratio(prev.receivables, prev.totalAssets), c: ratio(cur.receivables, cur.totalAssets), pct: true },
    ];

    const movements = sections
      .flatMap((s) => s.rows.map((r) => ({ head: r.head, kind: r.kind, change: r.cur - r.prev })))
      .filter((m) => Math.abs(m.change) >= 0.005)
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
      .slice(0, 5);

    return { prev, cur, sections, ratios, movements, wcPrev: wc(prev), wcCur: wc(cur) };
  }, [accounts, lines, prevDate, curDate]);

  const { prev, cur, sections } = result;
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const maxMove = Math.max(...result.movements.map((m) => Math.abs(m.change)), 1);
  const profitChange = cur.profitForYear - prev.profitForYear;

  const handleExport = () => {
    const rows: any[] = [];
    const push = (Particulars: string, Code: string, Account: string, p: number | string, c: number | string, ch: number | string, pc: string) =>
      rows.push({ Particulars, Code, Account, [pretty(prevDate)]: p, [pretty(curDate)]: c, Change: ch, "Change %": pc });
    let lastGroup = "";
    sections.forEach((s) => {
      if (s.group !== lastGroup) { push(s.group, "", "", "", "", "", ""); lastGroup = s.group; }
      push(s.label, "", "", "", "", "", "");
      s.rows.forEach((r) => {
        push(r.head, "", "", r.prev, r.cur, r.cur - r.prev, fmtPct(pctOf(r.cur - r.prev, r.prev)));
        r.lines.forEach((l) => push("", l.code, l.name, l.prev, l.cur, l.cur - l.prev, ""));
      });
      if (s.section === "eq") push("Profit for the Period (P&L)", "", "", prev.profitForYear, cur.profitForYear, profitChange, fmtPct(pctOf(profitChange, prev.profitForYear)));
      const sp = s.section === "eq" ? s.prev + prev.profitForYear : s.prev;
      const sc = s.section === "eq" ? s.cur + cur.profitForYear : s.cur;
      push(`Total ${s.label}`, "", "", sp, sc, sc - sp, fmtPct(pctOf(sc - sp, sp)));
    });
    push("TOTAL ASSETS", "", "", prev.totalAssets, cur.totalAssets, cur.totalAssets - prev.totalAssets, fmtPct(pctOf(cur.totalAssets - prev.totalAssets, prev.totalAssets)));
    const lePrev = prev.totalEquity + prev.totalLiabilities;
    const leCur = cur.totalEquity + cur.totalLiabilities;
    push("TOTAL EQUITY AND LIABILITIES", "", "", lePrev, leCur, leCur - lePrev, fmtPct(pctOf(leCur - lePrev, lePrev)));
    rows.push({});
    result.ratios.forEach((r) =>
      push(r.label, "", "", r.p === null ? "–" : r.pct ? `${(r.p * 100).toFixed(1)}%` : r.p.toFixed(2), r.c === null ? "–" : r.pct ? `${(r.c * 100).toFixed(1)}%` : r.c.toFixed(2), "", ""));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "BS Analysis");
    XLSX.writeFile(wb, `Balance_Sheet_Analysis_${prevDate}_vs_${curDate}.xlsx`);
  };

  const GRID = "grid grid-cols-[minmax(180px,1fr)_repeat(3,minmax(110px,150px))_70px] gap-x-3";

  const Change = ({ p, c, kind, bold }: { p: number; c: number; kind: Kind; bold?: boolean }) => {
    const ch = c - p;
    const cls = tone(kind, ch);
    return (
      <>
        <span className={`text-right tabular-nums whitespace-nowrap ${bold ? "font-semibold" : ""} ${cls}`}>{Math.abs(ch) < 0.005 ? "–" : fmt(ch)}</span>
        <span className={`text-right tabular-nums whitespace-nowrap ${cls}`}>{Math.abs(ch) < 0.005 ? "–" : fmtPct(pctOf(ch, p))}</span>
      </>
    );
  };

  const Kpi = ({ label, p, c, kind }: { label: string; p: number; c: number; kind: Kind }) => {
    const ch = c - p;
    const pc = pctOf(ch, p);
    return (
      <Card><CardContent className="p-3 sm:p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-base sm:text-xl font-semibold">Rs. {fmt(c)}</div>
        <div className={`mt-1 flex items-center gap-1 text-xs ${tone(kind, ch)}`}>
          {ch >= 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
          {fmt(Math.abs(ch))}{pc !== null ? ` (${Math.abs(pc).toFixed(1)}%)` : ""}
        </div>
      </CardContent></Card>
    );
  };

  const ratioText = (v: number | null, pct: boolean) => (v === null ? "–" : pct ? `${(v * 100).toFixed(1)}%` : v.toFixed(2));

  return (
    <ERPLayout>
      <PageHeader title="Balance Sheet Analysis" description="Compare financial position between two dates and see what changed">
        <Button size="sm" variant="outline" onClick={handleExport} className="w-full sm:w-auto"><Download className="h-4 w-4 mr-1" />Export</Button>
      </PageHeader>

      <div className="mb-4 flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex gap-1">
          {([["month", "Month vs previous month"], ["year", "Year-end vs previous year-end"], ["custom", "Custom"]] as [Preset, string][]).map(([k, label]) => (
            <Button key={k} size="sm" variant={preset === k ? "default" : "outline"} onClick={() => applyPreset(k)}>{label}</Button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="text-xs text-muted-foreground">Previous (as at)
            <Input type="date" value={prevDate} onChange={(e) => { setPrevDate(e.target.value); setPreset("custom"); }} className="mt-1 w-full sm:w-[170px]" />
          </label>
          <label className="text-xs text-muted-foreground">Current (as at)
            <Input type="date" value={curDate} onChange={(e) => { setCurDate(e.target.value); setPreset("custom"); }} className="mt-1 w-full sm:w-[170px]" />
          </label>
        </div>
      </div>

      <HiddenFigures>
        <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4 mb-4">
          <Kpi label="Total Assets" p={prev.totalAssets} c={cur.totalAssets} kind="asset" />
          <Kpi label="Total Liabilities" p={prev.totalLiabilities} c={cur.totalLiabilities} kind="liability" />
          <Kpi label="Total Equity" p={prev.totalEquity} c={cur.totalEquity} kind="equity" />
          <Kpi label="Working Capital" p={result.wcPrev} c={result.wcCur} kind="asset" />
        </div>

        <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border p-3 sm:p-4">
            <div className="mb-2 text-sm font-semibold">Key ratios</div>
            <div className="grid grid-cols-[1fr_80px_80px_80px] gap-x-3 text-sm">
              <span className="text-xs text-muted-foreground" />
              <span className="text-right text-xs text-muted-foreground">Previous</span>
              <span className="text-right text-xs text-muted-foreground">Current</span>
              <span className="text-right text-xs text-muted-foreground">Change</span>
              {result.ratios.map((r) => {
                const d = r.p !== null && r.c !== null ? r.c - r.p : null;
                return (
                  <div key={r.label} className="contents">
                    <span className="py-1">{r.label}</span>
                    <span className="py-1 text-right tabular-nums">{ratioText(r.p, r.pct)}</span>
                    <span className="py-1 text-right tabular-nums">{ratioText(r.c, r.pct)}</span>
                    <span className="py-1 text-right tabular-nums">
                      {d === null ? "–" : `${d >= 0 ? "▲" : "▼"} ${r.pct ? `${Math.abs(d * 100).toFixed(1)} pts` : Math.abs(d).toFixed(2)}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border p-3 sm:p-4">
            <div className="mb-2 text-sm font-semibold">Biggest movements</div>
            {!result.movements.length && <div className="text-sm text-muted-foreground">No change between the two dates.</div>}
            {result.movements.map((m) => (
              <div key={m.head} className="grid grid-cols-[1fr_120px] items-center gap-3 py-1 text-sm">
                <div>
                  <div className="flex justify-between gap-2">
                    <span>{m.head}</span>
                    <span className={`tabular-nums ${tone(m.kind, m.change)}`}>{m.change >= 0 ? "▲ " : "▼ "}{fmt(Math.abs(m.change))}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 rounded bg-muted">
                    <div className={`h-1.5 rounded ${m.change >= 0 ? "bg-blue-500" : "bg-orange-500"}`} style={{ width: `${(Math.abs(m.change) / maxMove) * 100}%` }} />
                  </div>
                </div>
                <span className="text-right text-xs text-muted-foreground">{m.change >= 0 ? "increase" : "decrease"}</span>
              </div>
            ))}
            <p className="mt-2 text-xs text-muted-foreground">Green = favourable change, red = unfavourable (a rise in liabilities counts as unfavourable).</p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <div className="min-w-[640px] p-3 sm:p-5">
            <div className={`${GRID} mb-2 text-xs font-semibold text-muted-foreground`}>
              <span />
              <span className="text-right">{pretty(prevDate)}</span>
              <span className="text-right">{pretty(curDate)}</span>
              <span className="text-right">Change</span>
              <span className="text-right">%</span>
            </div>

            {(() => {
              let lastGroup = "";
              const out: JSX.Element[] = [];
              sections.forEach((s) => {
                if (s.group !== lastGroup) {
                  out.push(
                    <div key={`g-${s.group}`} className="mb-1 mt-4 rounded bg-muted/50 px-1 py-1.5 text-sm font-bold">{s.group}</div>
                  );
                  lastGroup = s.group;
                }
                const isEq = s.section === "eq";
                const sp = isEq ? s.prev + prev.profitForYear : s.prev;
                const sc = isEq ? s.cur + cur.profitForYear : s.cur;
                out.push(
                  <div key={s.section} className="mb-2">
                    <div className="px-1 py-1 text-sm font-semibold">{s.label}</div>
                    {!s.rows.length && !isEq && <div className="py-1 pl-6 text-sm text-muted-foreground">–</div>}
                    {s.rows.map((r) => {
                      const isOpen = !!open[r.key];
                      return (
                        <div key={r.key}>
                          <button type="button" onClick={() => toggle(r.key)} className={`${GRID} w-full rounded py-1.5 pl-6 pr-1 text-left text-sm hover:bg-muted/40`}>
                            <span className="flex items-center gap-1">
                              {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                              {r.head}
                            </span>
                            <span className="text-right tabular-nums whitespace-nowrap">{fmt(r.prev)}</span>
                            <span className="text-right tabular-nums whitespace-nowrap">{fmt(r.cur)}</span>
                            <Change p={r.prev} c={r.cur} kind={r.kind} />
                          </button>
                          {isOpen && r.lines.map((l) => (
                            <div key={l.id} className={`${GRID} py-1 pl-14 pr-1 text-xs text-muted-foreground`}>
                              <span className="flex items-center gap-2">
                                <span className="font-mono">{l.code}</span>
                                <Link to={`/accounting/general-ledger?account=${l.id}`} className="text-primary hover:underline" title="Open ledger">{l.name}</Link>
                              </span>
                              <span className="text-right tabular-nums whitespace-nowrap">{fmt(l.prev)}</span>
                              <span className="text-right tabular-nums whitespace-nowrap">{fmt(l.cur)}</span>
                              <Change p={l.prev} c={l.cur} kind={r.kind} />
                            </div>
                          ))}
                        </div>
                      );
                    })}
                    {isEq && (
                      <div className={`${GRID} py-1.5 pl-6 pr-1 text-sm`}>
                        <span>Profit for the Period (P&amp;L)</span>
                        <span className="text-right tabular-nums whitespace-nowrap">{fmt(prev.profitForYear)}</span>
                        <span className="text-right tabular-nums whitespace-nowrap">{fmt(cur.profitForYear)}</span>
                        <Change p={prev.profitForYear} c={cur.profitForYear} kind="equity" />
                      </div>
                    )}
                    <div className={`${GRID} border-t px-1 py-1.5 text-sm font-semibold`}>
                      <span>Total {s.label}</span>
                      <span className="text-right tabular-nums whitespace-nowrap">{fmt(sp)}</span>
                      <span className="text-right tabular-nums whitespace-nowrap">{fmt(sc)}</span>
                      <Change p={sp} c={sc} kind={s.kind} bold />
                    </div>
                  </div>
                );
                const next = sections[sections.indexOf(s) + 1];
                if (!next || next.group !== s.group) {
                  const isAssets = s.group === "ASSETS";
                  const gp = isAssets ? prev.totalAssets : prev.totalEquity + prev.totalLiabilities;
                  const gc = isAssets ? cur.totalAssets : cur.totalEquity + cur.totalLiabilities;
                  out.push(
                    <div key={`t-${s.group}`} className={`${GRID} border-y-2 border-double bg-muted/40 px-1 py-2 text-sm font-bold`}>
                      <span>{isAssets ? "TOTAL ASSETS" : "TOTAL EQUITY AND LIABILITIES"}</span>
                      <span className="text-right tabular-nums whitespace-nowrap">{fmt(gp)}</span>
                      <span className="text-right tabular-nums whitespace-nowrap">{fmt(gc)}</span>
                      <Change p={gp} c={gc} kind={isAssets ? "asset" : "equity"} bold />
                    </div>
                  );
                }
              });
              return out;
            })()}
          </div>
        </div>
      </HiddenFigures>
    </ERPLayout>
  );
}
