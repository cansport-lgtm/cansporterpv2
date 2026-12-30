import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChevronLeft, ChevronRight, Loader2, Printer, Share2 } from "lucide-react";
import { addDays, format, parseISO } from "date-fns";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { esc, printDocument } from "@/lib/printDocument";
import { shareElementAsImage } from "@/lib/shareElementImage";
import { buildOrders, customerOrders, daysBetween, PadelLine, PadelOrder, summarise, totals } from "@/lib/padelReport";
import { isFrozen, PadelApprovalPanel, statusText, usePadelReportRecord } from "@/components/crm/PadelApprovalPanel";
import { PIPELINE_STAGES, STAGE_LABEL, PadelCourt, PadelInteraction, fmtPKR } from "./aero/types";

const TITLE = "Daily Padel Club Sales & Marketing Report";

// Follow-up priority: the closer a court is to a sale, the higher it is listed.
const PRIORITY = ["house_ball", "trial_supply", "demo_completed", "demo_scheduled", "contacted", "identified"];

interface Section {
  title: string;
  note?: string;
  head: string[];
  rows: string[][];
  right?: number[];
  empty: string;
}

interface ReportData {
  orders: PadelOrder[];
  courts: PadelCourt[];
  interactions: PadelInteraction[];
  sampleRequestDates: string[];
}

const localDay = (ts: string) => format(new Date(ts), "yyyy-MM-dd");
const shortDay = (d: string) => format(parseISO(d), "d MMM");
const dz = (n: number) => (Math.round(n * 100) / 100).toLocaleString();
const label = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Supabase returns at most 1000 rows a request, so read in pages. */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
}

interface ItemRow {
  order_id: string;
  product_id: string;
  quantity_dozens: number | null;
  quantity_dispatched: number | null;
  amount: number | null;
  order: { order_number: string; order_date: string; status: string; customer: { name: string } | null };
}

async function loadReportData(): Promise<ReportData> {
  const products = await fetchAll<{ id: string; name: string }>((a, b) =>
    supabase.from("products").select("id, name").ilike("name", "%padel%").order("id").range(a, b));
  const names = new Map(products.map((p) => [p.id, p.name]));

  const [items, courts, interactions, samples] = await Promise.all([
    names.size
      ? fetchAll<ItemRow>((a, b) =>
          supabase
            .from("sales_order_items")
            .select("id, order_id, product_id, quantity_dozens, quantity_dispatched, amount, order:sales_orders!inner(order_number, order_date, status, customer:customers(name))")
            .in("product_id", [...names.keys()])
            .order("id")
            .range(a, b))
      : Promise.resolve<ItemRow[]>([]),
    fetchAll<PadelCourt>((a, b) => supabase.from("padel_courts").select("*").order("id").range(a, b)),
    fetchAll<PadelInteraction>((a, b) => supabase.from("padel_court_interactions").select("*").order("id").range(a, b)),
    fetchAll<{ created_at: string }>((a, b) =>
      supabase.from("crm_sample_requests").select("id, created_at").order("id").range(a, b)),
  ]);

  const lines: PadelLine[] = items.map((i) => ({
    order_id: i.order_id,
    product: names.get(i.product_id) ?? "",
    quantity_dozens: Number(i.quantity_dozens ?? 0),
    quantity_dispatched: Number(i.quantity_dispatched ?? 0),
    amount: Number(i.amount ?? 0),
    order_number: i.order.order_number,
    order_date: i.order.order_date,
    status: i.order.status,
    customer: i.order.customer?.name ?? "—",
  }));

  return {
    orders: buildOrders(lines),
    courts,
    interactions,
    sampleRequestDates: samples.map((s) => localDay(s.created_at)),
  };
}

function buildReport(data: ReportData, date: string, prices: boolean) {
  const s = summarise(data.orders, date);
  const money = (n: number) => fmtPKR(n);
  // Drops the amount column for roles that must not see prices.
  const priced = (section: Section, col: number): Section => {
    if (prices) return section;
    const drop = <T,>(r: T[]) => r.filter((_, i) => i !== col);
    return {
      ...section,
      head: drop(section.head),
      rows: section.rows.map(drop),
      right: section.right?.filter((i) => i !== col).map((i) => (i > col ? i - 1 : i)),
    };
  };
  const withAmount = (text: string, n: number) => (prices ? `${text} · ${money(n)}` : text);

  const courts = data.courts.filter((c) => localDay(c.created_at) <= date);
  const lastContact = new Map<string, string>();
  for (const i of data.interactions) {
    const d = localDay(i.performed_at);
    if (d <= date && d > (lastContact.get(i.court_id) ?? "")) lastContact.set(i.court_id, d);
  }
  const open = courts.filter((c) => c.pipeline_stage !== "lost");
  const stale = open
    .map((c) => {
      const last = lastContact.get(c.id);
      return { court: c, last, age: last ? daysBetween(last, date) : null };
    })
    .filter((x) => x.age === null || x.age > 30)
    .sort((a, b) =>
      PRIORITY.indexOf(a.court.pipeline_stage) - PRIORITY.indexOf(b.court.pipeline_stage) ||
      (b.age ?? Infinity) - (a.age ?? Infinity));

  const today = data.interactions.filter((i) => localDay(i.performed_at) === date);
  const courtName = new Map(data.courts.map((c) => [c.id, c.venue_name]));
  const lastLogged = [...lastContact.values()].sort().pop();
  const count = (...types: string[]) => today.filter((i) => types.includes(i.type)).length;

  const dayTotal = s.day.reduce((t, o) => ({ dozens: t.dozens + o.dozens, amount: t.amount + o.amount }), { dozens: 0, amount: 0 });
  const pending = s.current.reduce((t, o) => ({ dozens: t.dozens + o.pending, amount: t.amount + o.pendingAmount }), { dozens: 0, amount: 0 });
  const draft = s.drafts.reduce((t, o) => ({ dozens: t.dozens + o.dozens, amount: t.amount + o.amount }), { dozens: 0, amount: 0 });
  const change = s.previous.dozens ? Math.round(((s.mtd.dozens - s.previous.dozens) / s.previous.dozens) * 100) : null;

  const kpis = [
    { label: "Orders on report date", value: String(s.day.length), sub: withAmount(`${dz(dayTotal.dozens)} dz`, dayTotal.amount), tone: "" },
    { label: "Month to date", value: `${dz(s.mtd.dozens)} dz`, sub: withAmount(`${s.mtd.orders} orders`, s.mtd.amount) + ` · ${s.mtdCustomers.length} buyers`, tone: "" },
    {
      label: "vs same days last month",
      value: change === null ? "—" : `${change > 0 ? "+" : ""}${change}%`,
      sub: `dozens ${dz(s.previous.dozens)} → ${dz(s.mtd.dozens)}; orders ${s.previous.orders} → ${s.mtd.orders}`,
      tone: change !== null && change < 0 ? "text-destructive" : "",
    },
    { label: "Pending dispatch", value: `${dz(pending.dozens)} dz`, sub: withAmount(`${s.current.length} orders`, pending.amount), tone: "" },
    { label: "Drafts not confirmed", value: String(s.drafts.length), sub: withAmount(`${dz(draft.dozens)} dz`, draft.amount), tone: s.drafts.length ? "text-amber-600" : "" },
  ];

  const orders: Section = priced({
    title: "Orders on report date",
    note: `dated ${shortDay(date)}`,
    head: ["Order", "Club / customer", "Product", "Dozens", "Amount", "Status"],
    rows: s.day.map((o) => [o.number, o.customer, o.products, dz(o.dozens), money(o.amount), label(o.status)]),
    right: [3, 4],
    empty: "No padel orders on this date.",
  }, 4);

  const current: Section = {
    title: "Current orders (pending dispatch)",
    note: "status as of now",
    head: ["Order", "Date", "Customer", "Product", "Ordered", "Sent", "Pending", "Status"],
    rows: s.current.map((o) => [o.number, shortDay(o.date), o.customer, o.products, dz(o.dozens), dz(o.sent), dz(o.pending), label(o.status)]),
    right: [4, 5, 6],
    empty: "Nothing pending.",
  };

  const drafts: Section = priced({
    title: "Drafts waiting for confirmation",
    note: "not counted in sales",
    head: ["Order", "Date", "Customer", "Dozens", "Amount", "Age"],
    rows: s.drafts.map((o) => [o.number, shortDay(o.date), o.customer, dz(o.dozens), money(o.amount), `${daysBetween(o.date, date)} d`]),
    right: [3, 4, 5],
    empty: "No drafts.",
  }, 4);

  const followUps: Section = {
    title: "Courts needing follow-up",
    note: "no contact for 30+ days, closest to sale first",
    head: ["Court", "Area", "Stage", "Last contact", "Days ago"],
    rows: stale.map((x) => [
      x.court.venue_name, x.court.area?.trim() || "—", STAGE_LABEL[x.court.pipeline_stage],
      x.last ? shortDay(x.last) : "Never", x.age === null ? "—" : String(x.age),
    ]),
    right: [4],
    empty: "Every open court was contacted in the last 30 days.",
  };

  const activity: Section = {
    title: "Court activity on report date",
    head: ["Court", "Type", "Outcome", "Notes"],
    rows: today.map((i) => [courtName.get(i.court_id) ?? "—", label(i.type), i.outcome ?? "—", i.notes ?? "—"]),
    empty: `No court activity was logged on this date.${lastLogged ? ` Latest entry: ${shortDay(lastLogged)}.` : ""}`,
  };

  const customers: Section = priced({
    title: "Month to date by customer",
    note: `1–${shortDay(date)}`,
    head: ["Customer", "Orders", "Dozens", "Amount", "Last order"],
    rows: s.mtdCustomers.map((c) => [c.customer, String(c.orders), dz(c.dozens), money(c.amount), shortDay(c.last)]),
    right: [1, 2, 3],
    empty: "No sales this month.",
  }, 3);

  const quiet: Section = {
    title: "Buyers gone quiet (30+ days)",
    note: "call list",
    head: ["Customer", "Last order", "Days quiet", "Total dz"],
    rows: s.quiet.map((c) => [c.customer, shortDay(c.last), String(daysBetween(c.last, date)), dz(c.dozens)]),
    right: [2, 3],
    empty: "No buyer has been quiet for more than 30 days.",
  };

  return {
    kpis,
    orders, current, drafts, followUps, activity, customers, quiet,
    stages: PIPELINE_STAGES.map((st) => ({ label: STAGE_LABEL[st], value: courts.filter((c) => c.pipeline_stage === st).length })),
    courtNote: `${courts.length} courts · ${open.filter((c) => !lastContact.has(c.id)).length} never contacted · ${stale.length} with no contact for 30+ days · stages as of now`,
    tiles: [
      { label: "Calls / WhatsApp", value: count("call", "whatsapp") },
      { label: "Visits", value: count("visit") },
      { label: "Demos", value: count("demo") },
      { label: "Tournaments", value: count("tournament") },
      { label: "Stage moves", value: today.filter((i) => i.stage_after && i.stage_before !== i.stage_after).length },
      { label: "Sample requests (all products)", value: data.sampleRequestDates.filter((d) => d === date).length },
      { label: "New courts added", value: data.courts.filter((c) => localDay(c.created_at) === date).length },
    ],
  };
}

/** What is frozen on submit: the report with and without the amounts. */
function buildSnapshot(data: ReportData, date: string) {
  return { full: buildReport(data, date, true), noPrices: buildReport(data, date, false) };
}
type Snapshot = ReturnType<typeof buildSnapshot>;

function printReport(report: ReturnType<typeof buildReport>, date: string, remarks: string, status: string) {
  const table = (s: Section) => {
    const cls = (i: number) => (s.right?.includes(i) ? ' class="num"' : "");
    const body = s.rows.length
      ? s.rows.map((r) => `<tr>${r.map((c, i) => `<td${cls(i)}>${esc(c)}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${s.head.length}" class="muted">${esc(s.empty)}</td></tr>`;
    return `<div class="section-title">${esc(s.title)}</div>
      <table><thead><tr>${s.head.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
  };
  const summary = (items: { label: string; value: string | number; sub?: string }[]) =>
    `<table><tbody>${items.map((k) => `<tr><td>${esc(k.label)}</td><td class="num bold">${esc(k.value)}</td><td class="muted">${esc(k.sub ?? "")}</td></tr>`).join("")}</tbody></table>`;

  printDocument(
    `${TITLE} ${date}`,
    `<div class="wrap">
      <div class="head"><h1>${esc(TITLE)}</h1><div class="right">${esc(format(parseISO(date), "EEEE, d MMMM yyyy"))}</div></div>
      <div class="muted xs">${esc(status)}</div>
      ${summary(report.kpis)}
      ${table(report.orders)}${table(report.current)}${table(report.drafts)}
      <div class="section-title">Padel court tracker</div>
      ${summary(report.stages)}<div class="muted xs">${esc(report.courtNote)}</div>
      ${table(report.followUps)}
      <div class="section-title">Marketing activity</div>
      ${summary(report.tiles)}
      ${table(report.activity)}
      <div class="section-title">Marketing remarks</div>
      <div style="white-space:pre-wrap">${esc(remarks || "—")}</div>
      ${table(report.customers)}${table(report.quiet)}
    </div>`,
  );
}

/** The orders behind one customer row, with their padel lines. */
function CustomerOrdersDialog({ customer, period, orders, prices, onClose }: {
  customer: string;
  period: string;
  orders: PadelOrder[];
  prices: boolean;
  onClose: () => void;
}) {
  const total = totals(orders);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{customer}</DialogTitle>
          <DialogDescription>
            {period} · {total.orders} {total.orders === 1 ? "order" : "orders"} · {dz(total.dozens)} dz{prices && ` · ${fmtPKR(total.amount)}`} · padel products only
          </DialogDescription>
        </DialogHeader>
        {orders.map((o) => (
          <div key={o.id} className="border rounded-md p-3 min-w-0">
            <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
              <span>{o.number} · {format(parseISO(o.date), "d MMM yyyy")}</span>
              <span className="text-muted-foreground font-normal">{label(o.status)}</span>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Ordered dz</TableHead>
                    <TableHead className="text-right">Sent dz</TableHead>
                    {prices && <TableHead className="text-right">Rate / dz</TableHead>}
                    {prices && <TableHead className="text-right">Amount</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {o.lines.map((l, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-xs">{l.product}</TableCell>
                      <TableCell className="text-xs text-right">{dz(l.dozens)}</TableCell>
                      <TableCell className="text-xs text-right">{dz(l.sent)}</TableCell>
                      {prices && <TableCell className="text-xs text-right">{l.dozens ? fmtPKR(l.amount / l.dozens) : "—"}</TableCell>}
                      {prices && <TableCell className="text-xs text-right">{fmtPKR(l.amount)}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

function ReportTable({ section, limit, onRowClick }: {
  section: Section;
  limit?: number;
  /** Makes rows clickable; receives the first cell of the row. */
  onRowClick?: (first: string) => void;
}) {
  const [all, setAll] = useState(false);
  const rows = limit && !all ? section.rows.slice(0, limit) : section.rows;
  const align = (i: number) => (section.right?.includes(i) ? "text-right" : "");
  if (!section.rows.length) return <p className="text-sm text-muted-foreground py-2">{section.empty}</p>;
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>{section.head.map((h, i) => <TableHead key={h} className={`whitespace-nowrap ${align(i)}`}>{h}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, n) => (
              <TableRow key={n} className={onRowClick ? "cursor-pointer" : ""} onClick={onRowClick && (() => onRowClick(r[0]))}>
                {r.map((c, i) => (
                  <TableCell key={i} className={`text-xs ${align(i)}`}>
                    {onRowClick && i === 0 ? <button type="button" className="text-left text-primary hover:underline">{c}</button> : c}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {limit && section.rows.length > limit && (
        <Button variant="link" size="sm" className="px-0" data-no-share onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all ${section.rows.length}`}
        </Button>
      )}
    </>
  );
}

function SectionCard({ section, limit, onRowClick }: { section: Section; limit?: number; onRowClick?: (first: string) => void }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{section.title}</CardTitle>
        {section.note && <p className="text-xs text-muted-foreground">{section.note}</p>}
      </CardHeader>
      <CardContent><ReportTable section={section} limit={limit} onRowClick={onRowClick} /></CardContent>
    </Card>
  );
}

function Tiles({ items }: { items: { label: string; value: number }[] }) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
      {items.map((t) => (
        <div key={t.label} className="border rounded-md p-2 text-center">
          <div className="text-xl font-bold">{t.value}</div>
          <div className="text-[11px] text-muted-foreground">{t.label}</div>
        </div>
      ))}
    </div>
  );
}

export default function PadelDailyReportPage() {
  const { user, canViewPrices, hasModulePermission } = useAuth();
  // ?date= comes from notifications and the submission status card.
  const [params, setParams] = useSearchParams();
  const asked = params.get("date");
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : format(new Date(), "yyyy-MM-dd");
  const setDate = (d: string) => setParams({ date: d }, { replace: true });
  const { record, history, failed: recordFailed, reload } = usePadelReportRecord<Snapshot>(date);
  const frozen = isFrozen(record?.status);
  const [data, setData] = useState<ReportData | null>(null);
  const [failed, setFailed] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [savedRemarks, setSavedRemarks] = useState("");
  const [remarksReady, setRemarksReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<{ customer: string; allTime: boolean } | null>(null);
  const canEdit = (hasModulePermission("crm", "create") || hasModulePermission("crm", "edit")) && record !== undefined && !frozen;

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setData(await loadReportData());
    } catch (e) {
      console.error(e);
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let stale = false;
    setRemarksReady(false);
    setRemarks("");
    setSavedRemarks("");
    supabase.from("crm_padel_daily_remarks").select("remarks").eq("report_date", date).maybeSingle()
      .then(({ data: row, error }) => {
        if (stale) return;
        if (error) { toast.error("Could not load the remarks"); return; }
        setRemarks(row?.remarks ?? "");
        setSavedRemarks(row?.remarks ?? "");
        setRemarksReady(true);
      });
    return () => { stale = true; };
  }, [date, record?.status]);

  const prices = canViewPrices();
  const live = useMemo(() => (data ? buildReport(data, date, prices) : null), [data, date, prices]);
  // A submitted or approved report shows the figures as they were submitted.
  const stored = frozen ? record?.snapshot?.[prices ? "full" : "noPrices"] : undefined;
  const report = record === undefined ? null : stored ?? live;

  const saveRemarks = async () => {
    setSaving(true);
    const { error } = await supabase.from("crm_padel_daily_remarks").upsert({
      report_date: date,
      remarks,
      updated_by: user?.email ?? null,
      updated_at: new Date().toISOString(),
    });
    setSaving(false);
    if (error) { toast.error("Could not save the remarks"); return; }
    setSavedRemarks(remarks);
    toast.success("Remarks saved");
  };

  const share = async () => {
    if (!reportRef.current) return;
    try {
      const result = await shareElementAsImage(reportRef.current, `padel-report-${date}`, `${TITLE} – ${date}`);
      if (result === "downloaded") toast.success("Image downloaded - attach it in WhatsApp");
    } catch {
      toast.error("Could not create the image");
    }
  };

  const freshSnapshot = async () => {
    const fresh = await loadReportData();
    setData(fresh);
    return buildSnapshot(fresh, date);
  };

  const step = (n: number) => setDate(format(addDays(parseISO(date), n), "yyyy-MM-dd"));

  return (
    <ERPLayout>
      <PageHeader title={TITLE} description={`Padel products · ${format(parseISO(date), "EEEE, d MMMM yyyy")}`}>
        <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></Button>
        <Input type="date" className="w-40" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Button variant="outline" size="icon" aria-label="Next day" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></Button>
        <Button variant="outline" disabled={!report} onClick={() => report && printReport(report, date, remarks, statusText(record ?? null))}>
          <Printer className="h-4 w-4 mr-1" />Print / PDF
        </Button>
        <Button variant="outline" disabled={!report} onClick={share}><Share2 className="h-4 w-4 mr-1" />Share</Button>
      </PageHeader>

      {failed || recordFailed ? (
        <Card><CardContent className="p-6 text-center space-y-3">
          <p className="text-sm">The report could not be loaded.</p>
          <Button onClick={() => { load(); reload(); }}>Try again</Button>
        </CardContent></Card>
      ) : !report ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div ref={reportRef} key={date} className="space-y-3">
          <PadelApprovalPanel
            date={date}
            record={record ?? null}
            history={history}
            remarks={remarks}
            buildSnapshot={freshSnapshot}
            onChanged={reload}
          />
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {report.kpis.map((k) => (
              <Card key={k.label}><CardContent className="p-3">
                <div className="text-xs text-muted-foreground">{k.label}</div>
                <div className="text-2xl font-bold mt-1">{k.value}</div>
                <div className={`text-xs mt-1 ${k.tone || "text-muted-foreground"}`}>{k.sub}</div>
              </CardContent></Card>
            ))}
          </div>

          <SectionCard section={report.orders} />
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3">
            <SectionCard section={report.current} limit={10} />
            <SectionCard section={report.drafts} limit={5} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Card className="min-w-0">
              <CardHeader className="pb-2"><CardTitle className="text-base">Padel court tracker</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Tiles items={report.stages} />
                <p className="text-xs text-muted-foreground">{report.courtNote}</p>
                <h3 className="text-sm font-semibold">{report.followUps.title}</h3>
                <ReportTable section={report.followUps} limit={6} />
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader className="pb-2"><CardTitle className="text-base">Marketing activity of the day</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Tiles items={report.tiles} />
                <ReportTable section={report.activity} limit={8} />
                <h3 className="text-sm font-semibold">Marketing remarks</h3>
                <Textarea
                  rows={4}
                  value={remarks}
                  disabled={!remarksReady || !canEdit}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Tournaments, competitor news, plan for tomorrow"
                />
                {canEdit && (
                  <Button size="sm" data-no-share disabled={!remarksReady || saving || remarks === savedRemarks} onClick={saveRemarks}>
                    Save remarks
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <SectionCard section={report.customers} limit={8} onRowClick={(customer) => setOpened({ customer, allTime: false })} />
            <SectionCard section={report.quiet} limit={8} onRowClick={(customer) => setOpened({ customer, allTime: true })} />
          </div>
        </div>
      )}

      {opened && data && (
        <CustomerOrdersDialog
          customer={opened.customer}
          period={(opened.allTime ? `All orders to ${shortDay(date)}` : `1–${shortDay(date)}`) + (frozen ? " (current figures, not as submitted)" : "")}
          orders={customerOrders(data.orders, opened.customer, date, opened.allTime ? "" : `${date.slice(0, 7)}-01`)}
          prices={prices}
          onClose={() => setOpened(null)}
        />
      )}
    </ERPLayout>
  );
}
