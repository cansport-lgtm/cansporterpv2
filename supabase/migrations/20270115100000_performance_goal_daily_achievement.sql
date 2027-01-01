-- Month score = average of the daily scores. Post Averages stores that average
-- here; it is blank when the month's actual was typed in by hand.
-- Rollback: supabase/rollbacks/20270115100000_performance_goal_daily_achievement_down.sql
ALTER TABLE public.performance_monthly_goals
  ADD COLUMN IF NOT EXISTS daily_achievement numeric CHECK (daily_achievement BETWEEN 0 AND 100);
