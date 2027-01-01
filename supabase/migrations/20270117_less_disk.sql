-- ===========================================================================
-- Less read from the disk (the stops of 29 and 31 December 2026)
-- ===========================================================================
-- The live server has 0.4 GB of memory. What does not fit is written to the
-- disk and read back, and the disk has an allowance: when a day's reading
-- uses it up, every answer waits, and the system stops for everybody. Four
-- reads used most of it, each going through tens of megabytes for a few rows:
--
-- 1. Every minute, day and night: is a chat waiting for the sales assistant?
--    It read the last day's messages before noticing that no business has the
--    assistant on. Now it asks that first, and every three minutes.
-- 2. The menu's count of chats waiting read a week of whole messages. An
--    index now holds the four things it looks at.
-- 3. How each offer did: read from every message's full content (136 MB a
--    time). Two small indexes hold only the offers and the taps on them.
-- 4. An order's messages, and a customer by phone: no index, so the whole
--    table was read for one row.
--
-- What each function returns, and who may see what, stays the same.
-- Safe to run more than once.
-- ===========================================================================

SET lock_timeout = '5s';

-- 4. One order's messages, one customer.
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_order ON public.whatsapp_messages (order_id, sent_at DESC) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (business_id, phone);

-- 2. Takes the place of idx_whatsapp_messages_recent (business_id, sent_at), and answers the count by itself.
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_latest ON public.whatsapp_messages (business_id, sent_at DESC) INCLUDE (customer_phone, direction, type);
DROP INDEX IF EXISTS public.idx_whatsapp_messages_recent;
-- An index answers by itself only for pages tidied since they last changed: tidied about daily now, not monthly.
ALTER TABLE public.whatsapp_messages SET (autovacuum_vacuum_scale_factor = 0.04, autovacuum_vacuum_insert_scale_factor = 0.02);

-- 3. The offers sent, and the taps on their buttons.
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_offers ON public.whatsapp_messages (business_id, sent_at)
    WHERE direction = 'out' AND payload ->> 'kind' = 'upsell';
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_offer_taps ON public.whatsapp_messages (business_id, sent_at)
    WHERE direction = 'in' AND (payload #>> '{interactive,button_reply,id}' LIKE 'upsell:%' OR payload #>> '{button,payload}' LIKE 'upsell:%');

-- 1. The sales assistant's clock.
CREATE OR REPLACE FUNCTION public.ai_sales_tick()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $$
DECLARE h RECORD;
BEGIN
    -- Nobody has it on: nothing else is read.
    IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE COALESCE((b.theme_config->'ai'->'sales'->>'enabled')::boolean, false)) THEN RETURN; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ai_sales_due_chats(1)) THEN RETURN; END IF;
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{"ai_sales": true}'::jsonb,
        timeout_milliseconds := 60000
    );
END $$;

DO $$
DECLARE j BIGINT;
BEGIN
    SELECT jobid INTO j FROM cron.job WHERE jobname = 'ai-sales-replies';
    IF j IS NOT NULL THEN PERFORM cron.alter_job(j, schedule := '*/3 * * * *'); END IF;
END $$;
