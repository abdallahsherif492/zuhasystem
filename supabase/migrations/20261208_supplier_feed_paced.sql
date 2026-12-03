-- ===========================================================================
-- «منتجات الموردين»: sent a few at a time, and the tasks run on the cloud
-- ===========================================================================
-- 1. Meta refuses a number that gets many messages in a short time, so the
--    site now sends a few products to each number per call and holds the rest
--    for a few minutes (retry_at). Every 5 minutes the database calls the site
--    again, only when a held product's time has come: no call at all otherwise.
-- 2. Where each Telegram channel was read up to, kept here instead of on the
--    owner's laptop, so the twice-a-day task can run on the cloud.
-- 3. The competitors' ads go through the same table (key "ads/<ad id>",
--    channel "ads:<competitor>"), so they reach WhatsApp the same way.
--
-- Safe to run again.

ALTER TABLE public.supplier_feed ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_supplier_feed_retry ON public.supplier_feed (retry_at) WHERE status = 'ready' AND retry_at IS NOT NULL;
-- The ones stuck since Meta refused them (3 Dec 2026): sent by the next 5-minute call.
UPDATE public.supplier_feed SET retry_at = now() WHERE status = 'ready' AND retry_at IS NULL;

CREATE OR REPLACE FUNCTION public.supplier_feed_retry()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE h RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.supplier_feed WHERE status = 'ready' AND retry_at IS NOT NULL AND retry_at <= now()) THEN RETURN; END IF;
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{"supplier_feed": true}'::jsonb,
        timeout_milliseconds := 30000
    );
END $$;

DO $$
BEGIN
    PERFORM cron.unschedule('supplier-feed-retry') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'supplier-feed-retry');
    PERFORM cron.schedule('supplier-feed-retry', '*/5 * * * *', 'SELECT public.supplier_feed_retry();');
END $$;

-- Where each channel was read up to (scripts/supplier-feed/publish.mjs).
CREATE TABLE IF NOT EXISTS public.supplier_feed_cursors (
    business_id    UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    channel        TEXT NOT NULL,
    last_text_post BIGINT NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, channel)
);
ALTER TABLE public.supplier_feed_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_feed_cursors FROM anon, authenticated;

-- Where the laptop's runs left off (~/.zuha-supplier-feed/state.json on 3 Dec 2026), so the first cloud run does not read them again.
INSERT INTO public.supplier_feed_cursors (business_id, channel, last_text_post)
SELECT '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363', channel, max(text_post)
FROM public.supplier_feed
WHERE business_id = '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363' AND channel NOT LIKE 'ads:%' AND text_post IS NOT NULL
GROUP BY channel
ON CONFLICT (business_id, channel) DO UPDATE SET last_text_post = GREATEST(public.supplier_feed_cursors.last_text_post, EXCLUDED.last_text_post);

NOTIFY pgrst, 'reload schema';
