-- Migration: the actions log keeps 14 days (was 30)
-- Created At: 2026-12-04
--
-- The owner's call while cutting Supabase usage: the log is a third of the
-- database (62 MB for one month). Every reader still works with two weeks:
--   * who cancelled an order: orders.cancelled_by first (20261107), the log
--     only as a fallback;
--   * confirmations: orders.confirmed_by / confirmed_at (20261113);
--   * the month forecast's collection rates are constants measured once.
-- The Actions Log page shows the last 14 days.
--
-- ⚠ Permanently deletes action log entries older than 14 days. Nothing else.

CREATE OR REPLACE FUNCTION public.purge_old_logs()
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    DELETE FROM public.integration_logs WHERE created_at < now() - interval '24 hours';
    DELETE FROM public.actions_log      WHERE created_at < now() - interval '14 days';
    DELETE FROM public.live_sessions    WHERE last_seen_at < now() - interval '7 days';
$$;

REVOKE ALL ON FUNCTION public.purge_old_logs() FROM PUBLIC, anon, authenticated;

-- Now, not at the next hourly run.
SELECT public.purge_old_logs();

-- Verify
--   SELECT min(created_at), count(*) FROM public.actions_log;
