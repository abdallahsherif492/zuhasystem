-- Migration: the actions log keeps what people do, not what the system does
-- Created At: 2026-12-04
--
-- The owner's call while cutting Supabase usage. 72% of the log was written by
-- the system itself: «System» (the settings edit every courier sync makes, and
-- every customer a store order creates), «System / Shipping Sync» (statuses
-- from the couriers) and «whatsapp-auto» (the WhatsApp automations).
--
-- Nothing reads those entries: who cancelled or confirmed an order is kept on
-- the order (cancelled_by, confirmed_by), the WhatsApp automations keep their
-- own trail (whatsapp_flow_runs, whatsapp_messages), and the courier syncs log
-- to integration_logs. A trigger drops them at the door, so every path is
-- covered without changing the app: the inserts never read the row back.
-- «Staff» stays: it is a person whose email had not loaded yet.
--
-- Also: live_sessions leaves the Realtime publication (the Live Analytics page
-- and its reporting were removed in 9962a01); nothing listens to it.
--
-- ⚠ Permanently deletes the system's entries already in the log.
-- Afterwards, on its own (it cannot run inside a transaction):
--   VACUUM FULL public.actions_log;   -- gives the deleted space back

CREATE OR REPLACE FUNCTION public.actions_log_people_only()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.user_email IS NULL
       OR NEW.user_email IN ('auto', 'whatsapp-auto', 'Shopify Webhook')
       OR NEW.user_email ILIKE 'System%' THEN
        RETURN NULL; -- not kept
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_actions_log_people_only ON public.actions_log;
CREATE TRIGGER trg_actions_log_people_only
    BEFORE INSERT ON public.actions_log
    FOR EACH ROW EXECUTE FUNCTION public.actions_log_people_only();

DELETE FROM public.actions_log
 WHERE user_email IS NULL
    OR user_email IN ('auto', 'whatsapp-auto', 'Shopify Webhook')
    OR user_email ILIKE 'System%';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'live_sessions') THEN
        ALTER PUBLICATION supabase_realtime DROP TABLE public.live_sessions;
    END IF;
END $$;

-- Verify
--   SELECT user_email, count(*) FROM public.actions_log GROUP BY 1 ORDER BY 2 DESC;
--   SELECT string_agg(tablename, ', ') FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
