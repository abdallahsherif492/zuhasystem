-- «منتجات جديدة»: twice a day the system itself reads the suppliers' Telegram channels, throws out what does not fit,
-- and keeps the few worth a decision, rated from how Zuha's own products really sold (lib/finder/*).
-- Costs and margins are in here: owners and admins only, through /api/new-products (nothing is readable with the
-- browser's key).

-- The suppliers' channels, how far each was read, and what came of it.
CREATE TABLE IF NOT EXISTS public.finder_channels (
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    username    TEXT NOT NULL,
    vendor      TEXT NOT NULL,
    enabled     BOOLEAN NOT NULL DEFAULT true,
    last_post   BIGINT,
    read_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, username)
);

-- One run: read → own → look → sort → judge → cheap → tell → done, a step a call (lib/finder/run.ts).
CREATE TABLE IF NOT EXISTS public.finder_runs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    slot        TEXT NOT NULL,                       -- '2026-12-25 am', '2026-12-25 pm', or 'hand …'
    step        TEXT NOT NULL DEFAULT 'read',
    hops        INT NOT NULL DEFAULT 0,
    counts      JSONB NOT NULL DEFAULT '{}'::jsonb,
    errors      TEXT[] NOT NULL DEFAULT '{}',
    cost        NUMERIC NOT NULL DEFAULT 0,          -- what the models charged, in dollars
    started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    touched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_at     TIMESTAMPTZ,
    UNIQUE (business_id, slot)
);
CREATE INDEX IF NOT EXISTS finder_runs_open ON public.finder_runs (business_id, touched_at) WHERE done_at IS NULL;

-- A supplier's post, once. Kept three weeks: to know what was looked at, and who else offers the same thing.
CREATE TABLE IF NOT EXISTS public.finder_posts (
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    key         TEXT NOT NULL,                       -- '<channel>/<post>'
    run_id      UUID REFERENCES public.finder_runs(id) ON DELETE SET NULL,
    vendor      TEXT NOT NULL,
    url         TEXT NOT NULL,
    posted_at   TIMESTAMPTZ NOT NULL,
    text        TEXT NOT NULL DEFAULT '',
    photos      TEXT[] NOT NULL DEFAULT '{}',        -- Telegram's links: they die within days
    cover_only  BOOLEAN NOT NULL DEFAULT false,
    seen        JSONB,                               -- what the model saw (lib/finder/look.ts)
    prints      TEXT[] NOT NULL DEFAULT '{}',        -- the pictures' fingerprints
    product_id  UUID,                                -- the product it belongs to
    out         TEXT,                                -- or why it went no further
    mark        TEXT,                                -- the same words with the same picture: looked at once, whoever posts it again
    own_ref     TEXT,                                -- the product of ours it is (finder_own.ref)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, key)
);
ALTER TABLE public.finder_posts ADD COLUMN IF NOT EXISTS mark TEXT, ADD COLUMN IF NOT EXISTS own_ref TEXT;
CREATE INDEX IF NOT EXISTS finder_posts_mark ON public.finder_posts (business_id, mark) WHERE seen IS NOT NULL;
CREATE INDEX IF NOT EXISTS finder_posts_own ON public.finder_posts (business_id, own_ref) WHERE own_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS finder_posts_run ON public.finder_posts (run_id);
CREATE INDEX IF NOT EXISTS finder_posts_old ON public.finder_posts (created_at);

-- What the shop already sells (ours, and the store's page), as the same model sees it, with how it sold: what a new
-- product is compared with, and what the rating learns from.
CREATE TABLE IF NOT EXISTS public.finder_own (
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    ref         TEXT NOT NULL,                       -- 'p:<product id>' or 'eo:<store product id>'
    product_id  UUID,
    name        TEXT NOT NULL,
    skus        TEXT[] NOT NULL DEFAULT '{}',
    image       TEXT,
    price       NUMERIC,
    cost        NUMERIC,
    seen        JSONB,
    print       TEXT,
    thumb       TEXT,                                -- a small copy to compare with (a data URL): the store's own pictures are heavy and slow
    sold        JSONB,                               -- {best, net, done, last30}: finder_own_results
    active      BOOLEAN NOT NULL DEFAULT true,
    ignored     NUMERIC,                             -- a cheaper offer the owner put aside: only one below it is shown again
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, ref)
);
ALTER TABLE public.finder_own ADD COLUMN IF NOT EXISTS ignored NUMERIC, ADD COLUMN IF NOT EXISTS thumb TEXT;

-- A product worth keeping, whoever offers it.
CREATE TABLE IF NOT EXISTS public.finder_products (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    run_id      UUID REFERENCES public.finder_runs(id) ON DELETE SET NULL,
    name        TEXT NOT NULL,
    name_en     TEXT,
    niche       TEXT NOT NULL DEFAULT 'other',
    seen        JSONB NOT NULL,
    prints      TEXT[] NOT NULL DEFAULT '{}',
    photos      TEXT[] NOT NULL DEFAULT '{}',        -- our own small copies
    offers      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{vendor, url, cost, was, pack, at}], the newest of each supplier
    cost        NUMERIC,
    price       NUMERIC,
    rating      INT NOT NULL DEFAULT 0,
    section     TEXT NOT NULL DEFAULT 'rest' CHECK (section IN ('win', 'think', 'extra', 'rest')),
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb,  -- parts of the rating, the numbers, reasons, doubts, what is like it here
    kit         JSONB,                               -- ready words once it is tried: English name, code, description, ad openings, what to sell it with
    steps       TEXT[] NOT NULL DEFAULT '{}',        -- what was done of a trial: supplier, sample, photos, store, ad
    status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'try', 'later', 'no', 'made')),
    status_by   TEXT,
    status_at   TIMESTAMPTZ,
    status_note TEXT,
    later_until TIMESTAMPTZ,
    made_product_id UUID,
    times       INT NOT NULL DEFAULT 1,              -- on how many days it was offered
    first_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    told_at     TIMESTAMPTZ,                         -- when the owners were told of it on WhatsApp
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.finder_products ADD COLUMN IF NOT EXISTS steps TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS finder_products_list ON public.finder_products (business_id, status, rating DESC);
CREATE INDEX IF NOT EXISTS finder_products_recent ON public.finder_products (business_id, last_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['finder_channels', 'finder_runs', 'finder_posts', 'finder_own', 'finder_products'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
        EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    END LOOP;
END $$;

-- The small copies of the pictures. Public: they are the suppliers' own public pictures, under names nobody can guess.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('new-products', 'new-products', true, 400000, ARRAY['image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- What the store's own numbers say. By the order's goods: the share confirmed, the share of the sent delivered, and what
-- shipping costs us both ways; and what an incoming order costs in ads.
CREATE OR REPLACE FUNCTION public.finder_facts(p_business UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH o AS (
        SELECT status, shipping_cost, actual_shipping_cost,
               width_bucket(COALESCE(total_amount, 0) - COALESCE(shipping_cost, 0), ARRAY[0, 250, 400, 600, 800, 1000]::NUMERIC[]) AS band
        FROM orders
        WHERE business_id = p_business AND total_amount > 0 AND COALESCE(order_type, '') NOT IN ('replacement', 'exchange')
          AND created_at > now() - INTERVAL '120 days' AND created_at < now() - INTERVAL '10 days'
    ), b AS (
        SELECT band, count(*) AS n,
               count(*) FILTER (WHERE status NOT IN ('Cancelled', 'Waiting', 'Unavailable')) AS confirmed,
               count(*) FILTER (WHERE status IN ('Delivered', 'Collected')) AS delivered,
               count(*) FILTER (WHERE status IN ('Returned', 'Returning')) AS returned,
               avg(actual_shipping_cost - shipping_cost) FILTER (WHERE status IN ('Delivered', 'Collected') AND actual_shipping_cost > 0) AS ship_out,
               avg(actual_shipping_cost) FILTER (WHERE status IN ('Returned', 'Returning') AND actual_shipping_cost > 0) AS ship_back
        FROM o GROUP BY band
    ), ads AS (
        SELECT sum(spend) AS spend FROM meta_ad_insights WHERE business_id = p_business AND date >= current_date - 30 AND date < current_date
    ), incoming AS (
        SELECT count(*) AS n FROM orders WHERE business_id = p_business AND created_at >= current_date - 30 AND created_at < current_date
           AND (easyorders_id IS NOT NULL OR shopify_id IS NOT NULL) AND COALESCE(order_type, '') NOT IN ('replacement', 'exchange')
    )
    SELECT jsonb_build_object(
        'bands', COALESCE((SELECT jsonb_agg(jsonb_build_object('band', band, 'n', n, 'confirm', round(confirmed::NUMERIC / n, 3),
            'deliver', round(delivered::NUMERIC / NULLIF(delivered + returned, 0), 3), 'ship_out', round(ship_out, 1), 'ship_back', round(ship_back, 1)) ORDER BY band) FROM b), '[]'::jsonb),
        'spend', (SELECT round(spend) FROM ads), 'incoming', (SELECT n FROM incoming)
    );
$$;

-- How each product of the shop sold in the last eight months: its best month, what an incoming order of it left before ads
-- (known results only), and the last 30 days.
CREATE OR REPLACE FUNCTION public.finder_own_results(p_business UUID)
RETURNS TABLE (product_id UUID, name TEXT, description TEXT, image_url TEXT, archived BOOLEAN, skus TEXT[], price NUMERIC, cost NUMERIC, best INT, last30 INT, done INT, net NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH li AS (
        SELECT v.product_id AS pid, o.id AS oid, o.created_at, o.status
        FROM orders o JOIN order_items i ON i.order_id = o.id JOIN variants v ON v.id = i.variant_id
        WHERE o.business_id = p_business AND o.created_at > now() - INTERVAL '240 days' AND COALESCE(o.order_type, '') NOT IN ('replacement', 'exchange')
        GROUP BY 1, 2, 3, 4
    ), m AS (
        SELECT pid, max(c) AS best FROM (SELECT pid, date_trunc('month', created_at) AS mon, count(*) AS c FROM li GROUP BY 1, 2) x GROUP BY pid
    ), s AS (
        SELECT pid, count(*) FILTER (WHERE created_at > now() - INTERVAL '30 days') AS last30,
               count(*) FILTER (WHERE status IN ('Delivered', 'Collected')) AS delivered, count(*) FILTER (WHERE status IN ('Returned', 'Returning')) AS returned,
               count(*) FILTER (WHERE status = 'Cancelled') AS cancelled
        FROM li GROUP BY pid
    ), v AS (
        SELECT vv.product_id AS pid, array_agg(DISTINCT btrim(vv.sku)) FILTER (WHERE btrim(COALESCE(vv.sku, '')) <> '') AS skus,
               percentile_disc(0.5) WITHIN GROUP (ORDER BY NULLIF(vv.sale_price, 0)) AS price, percentile_disc(0.5) WITHIN GROUP (ORDER BY NULLIF(vv.cost_price, 0)) AS cost
        FROM variants vv WHERE vv.business_id = p_business GROUP BY 1
    )
    SELECT p.id, p.name, left(COALESCE(p.description, ''), 160), p.image_url, p.archived, COALESCE(v.skus, '{}'), v.price, v.cost,
           COALESCE(m.best, 0)::INT, COALESCE(s.last30, 0)::INT, COALESCE(s.delivered + s.returned + s.cancelled, 0)::INT,
           CASE WHEN s.delivered + s.returned + s.cancelled >= 5 AND v.price > 0 AND v.cost > 0 THEN
               round((s.delivered * (v.price - v.cost - 8) - s.returned * 75)::NUMERIC / (s.delivered + s.returned + s.cancelled) - 6.6, 1) END
    FROM products p LEFT JOIN v ON v.pid = p.id LEFT JOIN m ON m.pid = p.id LEFT JOIN s ON s.pid = p.id
    WHERE p.business_id = p_business AND (NOT p.archived OR m.best > 0);
$$;

-- What came of the tried ones, once they are products of ours: their orders since, and what their ads took in 30 days.
CREATE OR REPLACE FUNCTION public.finder_trials(p_business UUID)
RETURNS TABLE (id UUID, incoming INT, waiting INT, confirmed INT, delivered INT, returned INT, cancelled INT, spend NUMERIC, ad_orders NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH f AS (SELECT fp.id, fp.made_product_id AS pid, fp.status_at FROM finder_products fp WHERE fp.business_id = p_business AND fp.made_product_id IS NOT NULL),
    o AS (
        SELECT f.id, x.status FROM f JOIN LATERAL (
            SELECT DISTINCT oo.id, oo.status FROM variants v JOIN order_items i ON i.variant_id = v.id JOIN orders oo ON oo.id = i.order_id
            WHERE v.product_id = f.pid AND oo.business_id = p_business AND COALESCE(oo.order_type, '') NOT IN ('replacement', 'exchange')
        ) x ON true
    ), r AS (
        SELECT x ->> 'id' AS pid, (x -> 'd30' ->> 'spend')::NUMERIC AS spend, (x -> 'd30' ->> 'orders')::NUMERIC AS orders
        FROM (SELECT report FROM ads_reports WHERE business_id = p_business ORDER BY day DESC LIMIT 1) a, jsonb_array_elements(a.report -> 'products') x
    )
    SELECT f.id, count(o.id)::INT, count(o.id) FILTER (WHERE lower(o.status) = 'waiting')::INT, count(o.id) FILTER (WHERE o.status NOT IN ('Cancelled', 'Waiting', 'waiting', 'Unavailable'))::INT,
           count(o.id) FILTER (WHERE o.status IN ('Delivered', 'Collected'))::INT, count(o.id) FILTER (WHERE o.status IN ('Returned', 'Returning'))::INT, count(o.id) FILTER (WHERE o.status = 'Cancelled')::INT,
           max(r.spend), max(r.orders)
    FROM f LEFT JOIN o ON o.id = f.id LEFT JOIN r ON r.pid = f.pid::TEXT GROUP BY f.id;
$$;

-- What we sell and buy, offered in the last three weeks for less than we pay (far less is another size or pack).
CREATE OR REPLACE FUNCTION public.finder_cheaper(p_business UUID)
RETURNS TABLE (ref TEXT, product_id UUID, name TEXT, skus TEXT[], image TEXT, price NUMERIC, cost NUMERIC, last30 INT, vendor TEXT, url TEXT, offer NUMERIC, pack TEXT, at TIMESTAMPTZ, also INT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH o AS (
        SELECT DISTINCT ON (p.own_ref, p.vendor) p.own_ref, p.vendor, p.url, (p.seen ->> 'cost')::NUMERIC AS offer, p.seen ->> 'pack' AS pack, p.posted_at
        FROM finder_posts p WHERE p.business_id = p_business AND p.own_ref IS NOT NULL AND p.seen ->> 'cost' IS NOT NULL AND p.posted_at > now() - INTERVAL '21 days'
        ORDER BY p.own_ref, p.vendor, p.posted_at DESC
    ), g AS (
        SELECT o.*, count(*) OVER (PARTITION BY o.own_ref) - 1 AS also, row_number() OVER (PARTITION BY o.own_ref ORDER BY o.offer) AS place
        FROM o JOIN finder_own w ON w.business_id = p_business AND w.ref = o.own_ref
        WHERE w.active AND w.cost > 0 AND o.offer < w.cost * 0.95 AND o.offer > w.cost * 0.4 AND (w.ignored IS NULL OR o.offer < w.ignored * 0.97)
    )
    SELECT w.ref, w.product_id, w.name, w.skus, w.image, w.price, w.cost, COALESCE((w.sold ->> 'last30')::INT, 0), g.vendor, g.url, g.offer, g.pack, g.posted_at, g.also::INT
    FROM g JOIN finder_own w ON w.business_id = p_business AND w.ref = g.own_ref WHERE g.place = 1
    ORDER BY (w.cost - g.offer) * COALESCE((w.sold ->> 'last30')::INT, 0) DESC;
$$;

-- What each channel brought in three weeks: its posts, what of it was worth a look, and what the owner took.
CREATE OR REPLACE FUNCTION public.finder_channel_use(p_business UUID)
RETURNS TABLE (username TEXT, vendor TEXT, enabled BOOLEAN, read_at TIMESTAMPTZ, posts INT, kept INT, taken INT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT c.username, c.vendor, c.enabled, c.read_at, count(p.key)::INT, count(DISTINCT f.id) FILTER (WHERE f.section <> 'rest')::INT, count(DISTINCT f.id) FILTER (WHERE f.status IN ('try', 'made'))::INT
    FROM finder_channels c
    LEFT JOIN finder_posts p ON p.business_id = c.business_id AND lower(split_part(p.key, '/', 1)) = lower(c.username)
    LEFT JOIN finder_products f ON f.id = p.product_id
    WHERE c.business_id = p_business GROUP BY 1, 2, 3, 4 ORDER BY 3 DESC, 6 DESC, 5 DESC;
$$;

-- The finder's own settings, without touching the rest of theme_config.
CREATE OR REPLACE FUNCTION public.finder_save_settings(p_business UUID, p_settings JSONB)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
    -- The owners' numbers stay in one place, the list the couriers' alerts read too.
    UPDATE businesses SET theme_config = COALESCE(theme_config, '{}'::jsonb) || jsonb_build_object(
        'finder', p_settings - 'members',
        'whatsapp', COALESCE(theme_config->'whatsapp', '{}'::jsonb) || CASE WHEN p_settings ? 'members' THEN jsonb_build_object('supplier_feed',
            COALESCE(theme_config->'whatsapp'->'supplier_feed', '{}'::jsonb) || jsonb_build_object('members', p_settings->'members')) ELSE '{}'::jsonb END)
    WHERE id = p_business;
$$;

-- How many of the day's five decisions are left: the number beside «منتجات جديدة» in the menu. Nobody else sees one.
CREATE OR REPLACE FUNCTION public.finder_waiting(p_business UUID)
RETURNS INT LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT CASE WHEN EXISTS (SELECT 1 FROM business_users bu WHERE bu.business_id = p_business AND lower(bu.user_email) = lower(auth.jwt() ->> 'email')
                               AND lower(replace(bu.role, '_', ' ')) IN ('owner', 'admin', 'super admin'))
        THEN LEAST((SELECT count(*) FROM finder_products WHERE business_id = p_business AND section IN ('win', 'think') AND last_at > now() - INTERVAL '10 days'
                      AND (status = 'new' OR (status = 'later' AND later_until < now()))),
                   GREATEST(0, 5 - (SELECT count(*) FROM finder_products WHERE business_id = p_business AND status IN ('try', 'later', 'no')
                      AND (status_at AT TIME ZONE 'Africa/Cairo')::DATE = (now() AT TIME ZONE 'Africa/Cairo')::DATE)))::INT ELSE 0 END;
$$;
CREATE OR REPLACE FUNCTION public.nav_counts(p_business UUID)
RETURNS JSON LANGUAGE sql STABLE SET search_path TO 'public' AS $$
    SELECT json_build_object(
        'orders', (SELECT count(*) FROM public.orders WHERE business_id = p_business AND status IN ('Waiting', 'waiting')
                      AND (order_type IS NULL OR order_type <> 'missed')),
        'requests', public.order_requests_unread(p_business),
        'chats', public.whatsapp_waiting_count(p_business),
        'products', public.finder_waiting(p_business));
$$;

-- The next step of a run, as a call of its own.
CREATE OR REPLACE FUNCTION public.finder_next(p_run UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h RECORD;
BEGIN
    SELECT url, secret INTO h FROM app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(url := h.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := jsonb_build_object('product_finder', p_run), timeout_milliseconds := 60000);
END $$;

-- Every five minutes from 10 to 11 in the morning and from 6 to 7 in the evening, in Cairo: starts the run of that time
-- once, and wakes one that stopped half way. No call goes out when there is nothing to do.
CREATE OR REPLACE FUNCTION public.finder_tick()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE b RECORD; r RECORD; cairo TIMESTAMP := now() AT TIME ZONE 'Africa/Cairo'; v_id UUID;
BEGIN
    FOR r IN SELECT id FROM finder_runs WHERE done_at IS NULL AND touched_at < now() - INTERVAL '3 minutes' AND started_at > now() - INTERVAL '3 hours' AND hops < 40 LOOP
        PERFORM finder_next(r.id);
    END LOOP;
    IF extract(hour FROM cairo) NOT IN (10, 18) THEN RETURN; END IF;
    FOR b IN SELECT id FROM businesses WHERE theme_config -> 'finder' ->> 'enabled' = 'true' LOOP
        INSERT INTO finder_runs (business_id, slot) VALUES (b.id, to_char(cairo, 'YYYY-MM-DD') || CASE WHEN extract(hour FROM cairo) < 15 THEN ' am' ELSE ' pm' END)
        ON CONFLICT (business_id, slot) DO NOTHING RETURNING id INTO v_id;
        IF v_id IS NOT NULL THEN PERFORM finder_next(v_id); END IF;
    END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.finder_facts(UUID), public.finder_own_results(UUID), public.finder_trials(UUID), public.finder_cheaper(UUID), public.finder_channel_use(UUID), public.finder_save_settings(UUID, JSONB), public.finder_next(UUID), public.finder_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finder_facts(UUID), public.finder_own_results(UUID), public.finder_trials(UUID), public.finder_cheaper(UUID), public.finder_channel_use(UUID), public.finder_save_settings(UUID, JSONB), public.finder_next(UUID) TO service_role;
REVOKE ALL ON FUNCTION public.finder_waiting(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finder_waiting(UUID) TO authenticated, service_role;

DO $$
BEGIN
    PERFORM cron.unschedule('new-products') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'new-products');
    -- UTC. 10–11 and 18–19 in Cairo are 8 and 16 in winter, 7 and 15 in summer; the hour after each wakes a late run.
    PERFORM cron.schedule('new-products', '*/5 7-9,15-17 * * *', 'SELECT public.finder_tick()');
END $$;

-- Zuha's ten channels, as the task on the laptop had them.
INSERT INTO public.finder_channels (business_id, username, vendor)
SELECT '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363', c.u, c.v
FROM (VALUES ('httpsmazayacenter', 'مزايا سنتر'), ('i44knn', 'IRAK للاستيراد'), ('sbortms', 'هومك النزهة'), ('ElBasha2024', 'الباشا'), ('Tigar55766', 'الجوهرة'),
             ('Surpr12iseHome', 'خالد التهامي'), ('dala3elbeiit', 'دلع البيت'), ('Elkhedewy22', 'الخديوي'), ('sdwno', 'الفهد للاستيراد'), ('Elmaxicicanter', 'المكسيكي سنتر')) AS c(u, v)
WHERE EXISTS (SELECT 1 FROM public.businesses WHERE id = '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363')
ON CONFLICT DO NOTHING;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';

-- Verify
--   SELECT public.finder_facts('96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363');
--   SELECT count(*), count(*) FILTER (WHERE best >= 20 AND net >= 50) FROM public.finder_own_results('96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363');
