# Daily Closing Report (plan)

A daily report where the user confirms closing stock for four stages, submitted
every morning and approved by a super admin. Same pattern as the R&W daily
report (`docs/RW_DAILY_REPORT_PLAN.md`).

Mockup: `docs/mockups/daily-closing-report-mockup.html`

## Stages

| Stage | Items |
|---|---|
| Coly | item codes starting with `P` |
| Jorr | item codes starting with `J` |
| Final Ball | item codes starting with `F`, or stock category Final Ball |
| Packed Balls | Standard category items not matched above |

Prefixes are settings (`stock_closing_report_settings`), editable by a super
admin. A prefix matches `P-01` and `P01`, not words such as `PRO`.

## Figures

Opening and closing come from `daily_stock_closing` (the same figures as Daily
Stock View). The user can enter a **physical count** per item and a remark. The
variance is shown live. A remark is required where physical differs from
system closing. Physical defaults to the system closing.

## Workflow

```
draft -> submitted -> approved
            \-> rejected -> (edit) -> submitted ...
approved -> (reopen, super admin) -> draft
```

| Step | Who | Deadline (Pakistan time) |
|---|---|---|
| Confirm all 4 stages, submit | `closing_data_poster`, `operational_manager`, `super_admin` | Next morning 10:00, reminder 08:00 |
| Approve or reject with reason | `super_admin` | 48 h after submission |
| Re-submit after reject / reopen | writers | 48 h after |
| Reopen approved report | `super_admin` | any time, logged |

Overdue days alert at once, then daily at 09:00 until submitted / approved.
Days with no stock closing are skipped. Submit freezes a snapshot and locks
`daily_stock_closing` for that date until a super admin reopens it.

## Screens

1. Report page `/planning/closing-report?date=`: stage cards, item table per
   stage, overall remark, approve / reject panel, history, 30-day list,
   settings tab, A4 print.
2. Dashboard block on the CEO dashboard: latest closing per stage with the last
   three days beside it and a status badge. Shown as soon as a report is
   submitted, marked "Awaiting approval" until approved.
3. Last 30 days list inside the report page.

## Built

- `supabase/migrations/20261210100000_stock_closing_report.sql` (+ rollback in `supabase/rollbacks/`)
- `src/hooks/useStockClosingReport.ts`, `src/pages/planning/DailyClosingReportPage.tsx`
- `src/components/planning/ClosingReportCard.tsx` on the dashboard, sidebar entry
  "Daily Closing Report" under Production Planning
