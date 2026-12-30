import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format, getDay, parseISO } from "date-fns";
import { ArrowRight, CalendarCheck, ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PCR_START_DATE, inr, type PcrDay } from "@/lib/pettyCashReport";
import { supabase } from "@/integrations/supabase/client";
import {
  karachiDate,
  recentDates,
  summariseMonth,
  type DayRecord,
  type DayState,
  type MonthDay,
  type MonthSummary,
  type SubmissionHealth,
} from "@/lib/submissionStatus";

// These tables and functions are not in the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type ReportKey = "loss" | "rw" | "key" | "closing" | "projects" | "petty" | "padel";

// Submissions are tracked from this day (the closing report uses its own start date setting).
const TRACKING_START = "2026-11-27";

const REPORTS: { key: ReportKey; title: string; link: string }[] = [
  { key: "loss", title: "Loss reason report", link: "/labour/mph-loss-reasons" },
  { key: "rw", title: "Rejection and wastage daily report", link: "/rejections/daily-report" },
  { key: "key", title: "Key material usage submission", link: "/consumption/key-raw-materials" },
  { key: "closing", title: "Daily closing report", link: "/planning/closing-report" },
  { key: "projects", title: "Projects daily work report", link: "/projects/daily-report" },
  { key: "petty", title: "Petty cash daily report", link: "/expenses/petty-cash" },
  { key: "padel", title: "Padel daily report", link: "/crm/padel-daily-report" },
];

const HEALTH: Record<SubmissionHealth, { label: string; cls: string }> = {
  on_track: { label: "On track", cls: "border-emerald-300 bg-emerald-50 text-emerald-700" },
  watch: { label: "Watch", cls: "border-amber-300 bg-amber-50 text-amber-700" },
  behind: { label: "Behind", cls: "border-red-600 bg-red-600 text-white" },
  new: { label: "New", cls: "border-border bg-muted text-muted-foreground" },
};

const DAY_CLS: Record<DayState, string> = {
  submitted: "bg-emerald-100 text-emerald-900",
  late: "bg-amber-200 text-amber-900",
  missing: "bg-red-600 text-white",
  draft: "border-2 border-red-500 bg-red-50 text-red-800",
  pending: "border-2 border-dashed border-foreground/60",
  upcoming: "font-normal text-muted-foreground/40",
  not_required: "font-normal text-muted-foreground/60",
};

/** Short word printed under the date so colour is never the only signal. */
const DAY_TAG: Record<DayState, string> = {
  submitted: "✓",
  late: "late",
  missing: "missing",
  draft: "draft",
  pending: "due",
  upcoming: "",
  not_required: "",
};

const DAY_TEXT: Record<DayState, string> = {
  submitted: "submitted",
  late: "submitted late",
  missing: "missing",
  draft: "draft, not submitted",
  pending: "due today",
  upcoming: "not yet due",
  not_required: "not required",
};

type Source = { startDate: string; records: Map<string, DayRecord> };

type DayRow = { report_date: string; is_active: boolean; status: string; submitted_at: string | null };

function fromDayRows(rows: DayRow[]): Map<string, DayRecord> {
  const m = new Map<string, DayRecord>();
  rows.forEach((r) =>
    m.set(r.report_date, {
      done: r.status === "submitted" || r.status === "approved",
      submittedAt: r.submitted_at,
      started: r.status === "draft" || r.status === "rejected",
      active: r.is_active,
    }),
  );
  return m;
}

/** Everything the card needs, fetched once for the month. */
function useSubmissionSources(today: string) {
  const dates = recentDates(today);
  const from = dates[0];
  const to = dates[dates.length - 1];

  return useQuery({
    queryKey: ["ceo-submission-status", from],
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const [holidayRes, lossRes, rwSetRes, keySetRes, rwDays, keyDays, scrSetRes, scrDays, pdrDays, pdrFirst, pcrDays, padelSetRes, padelDays] = await Promise.all([
        db.from("public_holidays").select("holiday_date").eq("is_active", true).gte("holiday_date", from).lte("holiday_date", to),
        db.from("mph_loss_reports").select("report_date, status, submitted_at").gte("report_date", from).lte("report_date", to),
        db.from("rw_daily_report_settings").select("enabled").maybeSingle(),
        db.from("consumption_key_rm_remark_settings").select("enabled").maybeSingle(),
        db.rpc("rw_daily_report_days", { p_from: from, p_to: today }),
        db.rpc("key_rm_remark_days", { p_from: from, p_to: today }),
        db.from("stock_closing_report_settings").select("enabled, start_date").maybeSingle(),
        db.rpc("scr_days", { p_from: from, p_to: today }),
        db.rpc("pdr_days", { p_from: from, p_to: today }),
        db.from("project_daily_reports").select("report_date").order("report_date").limit(1),
        db.rpc("pcr_days", { p_from: from, p_to: today }),
        db.from("crm_padel_report_settings").select("enabled, start_date").maybeSingle(),
        db.rpc("padel_report_days", { p_from: from, p_to: today }),
      ]);
      for (const r of [holidayRes, lossRes, rwDays, keyDays, scrDays]) if (r.error) throw r.error;
      // The projects report is optional: if it is not set up yet, it simply shows as not started.

      // The petty cash report is optional too: until the migration is applied it simply shows as not started.
      const pettyDays: PcrDay[] = pcrDays.error ? [] : (pcrDays.data ?? []);
      const petty = new Map<string, DayRecord>();
      pettyDays.forEach((r) =>
        petty.set(r.report_date, {
          // Submitted counts as done for the day grid; where it is stuck is shown in the pipeline below.
          done: ["submitted", "verified", "approved", "legacy"].includes(r.report_status),
          submittedAt: r.submitted_at,
          started: r.report_status === "draft" || r.report_status === "returned",
          active: r.is_active,
        }),
      );

      const holidays = new Set<string>((holidayRes.data ?? []).map((h: { holiday_date: string }) => h.holiday_date));

      const loss = new Map<string, DayRecord>();
      (lossRes.data ?? []).forEach((r: { report_date: string; status: string; submitted_at: string | null }) =>
        loss.set(r.report_date, {
          done: r.status === "submitted" && !!r.submitted_at,
          submittedAt: r.submitted_at,
          started: r.status === "draft",
        }),
      );

      // A report that is switched off has no due days.
      const NEVER = "9999-12-31";
      const sources: Record<ReportKey, Source> = {
        loss: { startDate: TRACKING_START, records: loss },
        rw: { startDate: rwSetRes.data?.enabled ? TRACKING_START : NEVER, records: fromDayRows(rwDays.data ?? []) },
        key: { startDate: keySetRes.data?.enabled ? TRACKING_START : NEVER, records: fromDayRows(keyDays.data ?? []) },
        closing: { startDate: scrSetRes.data?.enabled ? scrSetRes.data.start_date : NEVER, records: fromDayRows(scrDays.data ?? []) },
        // Tracked from the day the first report was started, so nothing is "missing" before the role is in use.
        projects: { startDate: pdrFirst.data?.[0]?.report_date ?? NEVER, records: fromDayRows(pdrDays.data ?? []) },
        petty: { startDate: pcrDays.error ? NEVER : PCR_START_DATE, records: petty },
        // Optional until its migration is applied.
        padel: {
          startDate: !padelDays.error && padelSetRes.data?.enabled ? padelSetRes.data.start_date : NEVER,
          records: fromDayRows(padelDays.data ?? []),
        },
      };
      return { holidays, sources, pettyDays };
    },
  });
}

function fmtDay(d: string) {
  return format(parseISO(d), "d MMM");
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayIndex = (d: string) => (getDay(parseISO(d)) + 6) % 7;

/** One date box: the day number, a short status word, and a link to that day's report. */
function DayBox({ day, link, isToday }: { day: MonthDay; link: string; isToday: boolean }) {
  return (
    <Link
      to={`${link}?date=${day.date}`}
      title={`${fmtDay(day.date)}: ${DAY_TEXT[day.state]}. Click to open`}
      aria-label={`Open report for ${fmtDay(day.date)}, ${DAY_TEXT[day.state]}`}
      className={cn(
        "relative flex aspect-square min-w-0 flex-col items-center justify-center rounded-lg text-sm font-semibold leading-none hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-foreground",
        DAY_CLS[day.state],
      )}
    >
      {isToday && (
        <span className="absolute -top-1.5 rounded bg-foreground px-1 text-[8px] font-medium leading-3 tracking-wide text-background">TODAY</span>
      )}
      <span>{format(parseISO(day.date), "d")}</span>
      <span className="mt-0.5 text-[10px] font-semibold">{DAY_TAG[day.state]}</span>
    </Link>
  );
}

function WeekdayHeader({ labels }: { labels: string[] }) {
  return labels.map((l, i) => (
    <div key={`${l}${i}`} className="text-center text-[11px] text-muted-foreground">{l}</div>
  ));
}

/** The last 7 days, each labelled with its weekday. */
function WeekView({ summary, link, today }: { summary: MonthSummary; link: string; today: string }) {
  const days = summary.days.slice(-7);
  return (
    <div>
      <p className="mb-1.5 text-xs uppercase tracking-wide text-muted-foreground">Last 7 days</p>
      <div className="grid grid-cols-7 gap-1.5">
        <WeekdayHeader labels={days.map((d) => WEEKDAYS[weekdayIndex(d.date)])} />
        {days.map((d) => <DayBox key={d.date} day={d} link={link} isToday={d.date === today} />)}
      </div>
    </div>
  );
}

/** All 30 days laid out as a Monday to Sunday calendar. */
function MonthView({ summary, link, today }: { summary: MonthSummary; link: string; today: string }) {
  const first = summary.days[0];
  const last = summary.days[summary.days.length - 1];
  const lead = weekdayIndex(first.date);
  const trail = 6 - weekdayIndex(last.date);
  return (
    <div>
      <p className="mb-1.5 text-xs uppercase tracking-wide text-muted-foreground">{fmtDay(first.date)} – {fmtDay(last.date)}</p>
      <div className="grid grid-cols-7 gap-1.5">
        <WeekdayHeader labels={WEEKDAYS} />
        {Array.from({ length: lead }, (_, i) => <div key={`l${i}`} />)}
        {summary.days.map((d) => <DayBox key={d.date} day={d} link={link} isToday={d.date === today} />)}
        {Array.from({ length: trail }, (_, i) => <div key={`t${i}`} />)}
      </div>
    </div>
  );
}

function ReportCard({ title, link, summary, startDate, today }: {
  title: string; link: string; summary: MonthSummary; startDate: string; today: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const h = HEALTH[summary.health];
  const open = (d: string) => `${link}?date=${d}`;
  const latestDue = [...summary.days].reverse().find((d) => d.state !== "upcoming" && d.state !== "not_required")?.date;
  const gaps = summary.days.filter((d) => d.state === "missing" || d.state === "draft");
  return (
    <Card className={cn("min-w-0", summary.health === "behind" && "border-red-500")}>
      <CardContent className="space-y-3 p-3">
        <div className="flex items-start justify-between gap-2">
          <Link to={latestDue ? open(latestDue) : link} className="text-sm font-medium leading-snug hover:underline">{title}</Link>
          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium", h.cls)}>{h.label}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums leading-none">{summary.pct === null ? "—" : `${summary.pct}%`}</span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {summary.due ? `${summary.done} of ${summary.due} days` : "Not started"}
          </span>
        </div>

        {summary.due === 0 ? (
          <p className="text-sm text-muted-foreground">
            No days due yet. Tracking starts {startDate >= "9999" ? "when the report is switched on" : fmtDay(startDate)}.
          </p>
        ) : gaps.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800">
            <TriangleAlert className="h-3.5 w-3.5" />
            <span>Not submitted:</span>
            {gaps.map((g) => (
              <Link key={g.date} to={open(g.date)} className="rounded-md bg-red-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-red-700">
                {fmtDay(g.date)}
              </Link>
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs text-emerald-800">
            ✓ Every due day submitted{summary.late > 0 ? ` · ${summary.late} late` : ""}
          </p>
        )}

        {expanded ? <MonthView summary={summary} link={link} today={today} /> : <WeekView summary={summary} link={link} today={today} />}

        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="flex w-full items-center justify-between border-t pt-2 text-sm font-medium text-blue-700 hover:underline"
        >
          {expanded ? "Hide 30-day calendar" : "Show 30-day calendar"}
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </CardContent>
    </Card>
  );
}

const hoursSince = (t: string | null) => (t ? (Date.now() - new Date(t).getTime()) / 3_600_000 : 0);
const fmtAge = (h: number) => (h < 1 ? "under 1 h" : h < 48 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} days`);

/** Where the petty cash reports are stuck: submitted, verified, approved. Waiting over a day is flagged. */
function PettyCashPipeline({ days, today }: { days: PcrDay[]; today: string }) {
  const tracked = days.filter((d) => d.report_date >= PCR_START_DATE && d.report_date <= today);
  if (tracked.length === 0) return null;
  const by = (st: string) => tracked.filter((d) => d.report_status === st);
  const submitted = by("submitted");
  const verified = by("verified");
  const returned = by("returned");
  const approved = by("approved");
  const waitSince = (rows: PcrDay[], key: "submitted_at" | "verified_at") =>
    rows.length ? Math.max(...rows.map((r) => hoursSince(r[key]))) : 0;
  const sum = (rows: PcrDay[]) => rows.reduce((t, r) => t + Number(r.total_expenses), 0);

  const stages = [
    { label: "Awaiting verification", rows: submitted, wait: waitSince(submitted, "submitted_at"), tone: "amber" },
    { label: "Awaiting your approval", rows: verified, wait: waitSince(verified, "verified_at"), tone: "blue" },
    { label: "Returned to handler", rows: returned, wait: 0, tone: "red" },
    { label: "Approved", rows: approved, wait: 0, tone: "green" },
  ] as const;
  const TONE = {
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    blue: "border-blue-200 bg-blue-50 text-blue-800",
    red: "border-red-200 bg-red-50 text-red-800",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
  };

  return (
    <Card>
      <CardContent className="space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Petty cash approval pipeline</p>
          <Link to="/expenses/petty-cash-review" className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline">
            Open review <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {stages.map((st) => (
            <Link
              key={st.label}
              to="/expenses/petty-cash-review"
              className={cn("rounded-lg border px-3 py-2 hover:brightness-95", TONE[st.tone], st.wait > 24 && "ring-2 ring-red-500")}
            >
              <p className="text-xs">{st.label}</p>
              <p className="text-xl font-semibold tabular-nums leading-tight">{st.rows.length}</p>
              <p className="text-xs">
                {st.rows.length === 0
                  ? "—"
                  : `${inr(sum(st.rows))} spent${st.wait > 0 ? ` · oldest waiting ${fmtAge(st.wait)}` : ""}`}
              </p>
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

const LEGEND: [DayState, string][] = [
  ["submitted", "Submitted on time"], ["late", "Submitted late"], ["missing", "Missing"],
  ["draft", "Draft, not submitted"], ["pending", "Due today"], ["not_required", "Not required"],
];

/** CEO dashboard: are the daily reports being submitted over the last 30 days? */
export function SubmissionStatusCard() {
  const today = karachiDate(new Date());
  const { data, isLoading, error } = useSubmissionSources(today);

  const summaries = data
    ? REPORTS.map((r) => ({
        ...r,
        startDate: data.sources[r.key].startDate,
        summary: summariseMonth({ today, startDate: data.sources[r.key].startDate, holidays: data.holidays, records: data.sources[r.key].records }),
      }))
    : [];

  const onTrack = summaries.filter((s) => s.summary.health === "on_track").length;
  const started = summaries.filter((s) => s.summary.health !== "new");
  const worst = started.slice().sort((a, b) => (a.summary.pct ?? 0) - (b.summary.pct ?? 0))[0];
  const newCount = summaries.length - started.length;

  return (
    <section className="space-y-3" aria-label="Report submissions, last 30 days">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <CalendarCheck className="h-4 w-4" /> Daily report submissions · last 30 days
        </h2>
        {data && (
          <p className="text-sm text-muted-foreground">
            <b className="font-medium text-foreground">{onTrack}</b> of {summaries.length} submissions are on track over the last 30 days.
            {worst && worst.summary.health !== "on_track" && (
              <> <b className="font-medium text-foreground">{worst.title}</b> is furthest behind, at <b className="font-medium text-foreground">{worst.summary.pct}</b>% of due days submitted.</>
            )}
            {newCount > 0 && <> <b className="font-medium text-foreground">{newCount}</b> {newCount === 1 ? "report has" : "reports have"} no due days yet.</>}
          </p>
        )}
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading submission status…</p>}
      {error && <p className="text-sm text-red-600">Could not load submission status.</p>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {summaries.map((s) => (
              <ReportCard key={s.key} title={s.title} link={s.link} summary={s.summary} startDate={s.startDate} today={today} />
            ))}
          </div>
          <PettyCashPipeline days={data.pettyDays} today={today} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {LEGEND.map(([state, label]) => (
              <span key={state} className="inline-flex items-center gap-1.5">
                <i className={cn("inline-block h-3.5 w-3.5 rounded", DAY_CLS[state], state === "not_required" && "bg-muted")} /> {label}
              </span>
            ))}
          </div>
          <details className="max-w-3xl text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">How this is worked out</summary>
            <p className="mt-1">
              Percent is submitted days (on time or late) out of days due before today. A draft counts as not submitted. A report is late when it
              is submitted after the end of the next day. Sundays, public holidays, days before a report started being tracked and days with
              nothing to report are not required. On track: 95% or more and no gap in the last days. Watch: 80% to 95%, or a recent gap.
              Behind: under 80%, or 3 or more days missing in a row.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
