-- Rollback for 20261218100000_labour_company_absent.sql
-- Approved CA days go back to plain absences; locked salary snapshots are unaffected.

DROP TRIGGER IF EXISTS labour_company_absent_block_entry ON public.labour_productivity_targets;
DROP FUNCTION IF EXISTS public.labour_company_absent_block_entry();

DROP FUNCTION IF EXISTS public.labour_company_absent_revoke(uuid, text);
DROP FUNCTION IF EXISTS public.labour_company_absent_cancel(uuid, text);
DROP FUNCTION IF EXISTS public.labour_company_absent_review(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.labour_company_absent_request(uuid[], date, text);
DROP FUNCTION IF EXISTS public.labour_company_absent_candidates(date, uuid);
DROP FUNCTION IF EXISTS public.labour_company_absent_blocker(uuid, date);
DROP FUNCTION IF EXISTS public.labour_company_absent_log_event(public.labour_company_absent_requests, text, text);
DROP FUNCTION IF EXISTS public.labour_company_absent_month_locked(date);
DROP FUNCTION IF EXISTS public.labour_company_absent_user_name(uuid);
DROP FUNCTION IF EXISTS public.labour_company_absent_can(text);

DROP TABLE IF EXISTS public.labour_company_absent_log;
DROP TABLE IF EXISTS public.labour_company_absent_requests;
DROP SEQUENCE IF EXISTS public.labour_company_absent_seq;

DELETE FROM public.notifications WHERE reference_type = 'labour_company_absent';
