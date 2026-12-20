-- Migration: the AI (OpenRouter) — address check and the WhatsApp salesperson
-- Created At: 2026-12-20
--
-- Settings live in businesses.theme_config.ai (Settings → «الذكاء الاصطناعي»).
-- The app does the work (lib/ai); this file holds:
--   * ai_runs:  every call to the model — what for, which order or chat, the
--               tokens and the dollars it cost, and whether it worked. The
--               settings page shows the spend and the latest runs from it.
--   * ai_chats: per chat, the last customer message the salesperson dealt with
--               (answered or let go), and a pause (a moderator took over, the
--               AI handed the chat to a person, or someone paused it by hand).
--   * ai_sales_due_chats(): chats whose customer wrote last, nobody answered
--               for the business's «delay_minutes», and the AI has not dealt
--               with that message yet.
--   * ai_sales_tick(): every minute; calls the app only when such a chat exists.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.ai_runs (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id    UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL,            -- address_check | address_fill | sales
    order_id       UUID,
    customer_phone TEXT,
    model          TEXT,
    input_tokens   INT NOT NULL DEFAULT 0,
    output_tokens  INT NOT NULL DEFAULT 0,
    cost           NUMERIC NOT NULL DEFAULT 0,   -- US dollars, as OpenRouter bills
    ok             BOOLEAN NOT NULL DEFAULT true,
    error          TEXT,
    summary        TEXT,                      -- what it did, in a line
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_runs_business_idx ON public.ai_runs (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_chats (
    business_id        UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    customer_phone     TEXT NOT NULL,
    handled_message_id TEXT,
    paused_until       TIMESTAMPTZ,
    pause_reason       TEXT,
    replies_day        DATE,
    replies_count      INT NOT NULL DEFAULT 0,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, customer_phone)
);

ALTER TABLE public.ai_runs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_chats ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_runs_members_read ON public.ai_runs;
CREATE POLICY ai_runs_members_read ON public.ai_runs FOR SELECT TO authenticated
    USING (public.is_member_of(business_id));
DROP POLICY IF EXISTS ai_chats_members_read ON public.ai_chats;
CREATE POLICY ai_chats_members_read ON public.ai_chats FOR SELECT TO authenticated
    USING (public.is_member_of(business_id));
-- Writes: the server only (service role).

-- Kept 90 days.
CREATE OR REPLACE FUNCTION public.ai_runs_purge() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    DELETE FROM public.ai_runs WHERE created_at < now() - interval '90 days';
$$;

CREATE OR REPLACE FUNCTION public.ai_sales_due_chats(p_limit INT DEFAULT 10)
RETURNS TABLE (business_id UUID, customer_phone TEXT, wa_message_id TEXT, sent_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH on_biz AS (
        SELECT b.id, GREATEST(1, COALESCE((b.theme_config->'ai'->'sales'->>'delay_minutes')::int, 10)) AS delay
        FROM public.businesses b
        WHERE COALESCE((b.theme_config->'ai'->'sales'->>'enabled')::boolean, false)
    ), last_in AS (
        SELECT DISTINCT ON (m.business_id, m.customer_phone)
               m.business_id, m.customer_phone, m.wa_message_id, m.sent_at, o.delay
        FROM public.whatsapp_messages m JOIN on_biz o ON o.id = m.business_id
        WHERE m.direction = 'in' AND m.sent_at > now() - interval '23 hours'
        ORDER BY m.business_id, m.customer_phone, m.sent_at DESC
    )
    SELECT l.business_id, l.customer_phone, l.wa_message_id, l.sent_at
    FROM last_in l
    WHERE l.sent_at < now() - make_interval(mins => l.delay)
      AND NOT EXISTS (SELECT 1 FROM public.whatsapp_messages x
                      WHERE x.business_id = l.business_id AND x.customer_phone = l.customer_phone
                        AND x.direction = 'out' AND x.sent_at >= l.sent_at)
      AND NOT EXISTS (SELECT 1 FROM public.ai_chats c
                      WHERE c.business_id = l.business_id AND c.customer_phone = l.customer_phone
                        AND (c.handled_message_id = l.wa_message_id OR c.paused_until > now()))
    ORDER BY l.sent_at
    LIMIT p_limit;
$$;
REVOKE ALL ON FUNCTION public.ai_sales_due_chats(INT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ai_sales_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE h RECORD;
BEGIN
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
REVOKE ALL ON FUNCTION public.ai_sales_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    PERFORM cron.unschedule('ai-sales-replies') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ai-sales-replies');
    PERFORM cron.schedule('ai-sales-replies', '* * * * *', 'SELECT public.ai_sales_tick();');
    PERFORM cron.unschedule('ai-runs-purge') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ai-runs-purge');
    PERFORM cron.schedule('ai-runs-purge', '41 3 * * *', 'SELECT public.ai_runs_purge();');
END $$;
