-- ===========================================================================
-- «منتجات الموردين»: new products from the suppliers' Telegram channels
-- ===========================================================================
-- Twice a day a task on the owner's computer (scripts/supplier-feed/TASK.md)
-- reads the suppliers' channels, judges each new product by Zuha's rules and
-- writes it here: the ones worth a look as "ready", the rest as "skipped"
-- with the reason. One insert per run; the database then calls the site once
-- (the same signed call as the WhatsApp outbox, 20261126), which sends each
-- ready product's pictures and messages to the numbers in Settings → WhatsApp.
--
-- Server only (RLS on, no policies): the task writes with the service key,
-- the site reads with it. Safe to run again.

CREATE TABLE IF NOT EXISTS public.supplier_feed (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    key         TEXT NOT NULL,              -- "<channel>/<post>": a product is judged once
    channel     TEXT NOT NULL,
    vendor      TEXT,
    text_post   BIGINT,
    source_url  TEXT,
    posted_at   TIMESTAMPTZ,
    raw_text    TEXT,
    photos      TEXT[] NOT NULL DEFAULT '{}',
    verdict     TEXT NOT NULL CHECK (verdict IN ('winner', 'maybe', 'addon', 'reject')),
    score       INTEGER,
    name        TEXT,
    sku         TEXT,
    price       NUMERIC,
    cost        NUMERIC,
    message     TEXT,                       -- the product, in Zuha's format
    evaluation  TEXT,                       -- why it was picked
    decision    JSONB,                      -- reasons, scores, market price, the numbers
    status      TEXT NOT NULL DEFAULT 'skipped' CHECK (status IN ('ready', 'sending', 'sent', 'skipped', 'failed')),
    sent_to     JSONB NOT NULL DEFAULT '{}'::jsonb,  -- number → when its pictures and messages went
    detail      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (business_id, key)
);
CREATE INDEX IF NOT EXISTS idx_supplier_feed_ready ON public.supplier_feed (business_id, created_at) WHERE status IN ('ready', 'sending');
ALTER TABLE public.supplier_feed ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_feed FROM anon, authenticated;

-- One call per insert (the whole run), not one per product.
CREATE OR REPLACE FUNCTION public.supplier_feed_kick()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE h RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM new_rows WHERE status = 'ready') THEN RETURN NULL; END IF;
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN NULL; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{"supplier_feed": true}'::jsonb,
        timeout_milliseconds := 30000
    );
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL; -- never fail the insert; the hourly run sends what is left
END $$;

DROP TRIGGER IF EXISTS trg_supplier_feed_kick ON public.supplier_feed;
CREATE TRIGGER trg_supplier_feed_kick
    AFTER INSERT ON public.supplier_feed
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION public.supplier_feed_kick();
