-- The Ads page's daily report and its autopilot (src/lib/ads/brain.ts, moves.ts).
--
-- Every morning the app pulls Meta's numbers, judges each campaign and product,
-- and saves one report a day. When the owner has switched the autopilot on, it
-- then changes budgets on Meta within the limits set on the page. Everything
-- it (or anyone) changes is kept in ads_actions, with an undo.
--
-- Written by the server only: a report says which budgets to change, so no
-- signed-in browser may write one. Members read.

-- ===========================================================================
-- 1. Settings, reports, changes
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.ads_autopilot (
    business_id UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
    settings    JSONB NOT NULL DEFAULT '{}'::jsonb,   -- moves.ts: Autopilot; off until switched on
    -- The last Cairo day each step of the daily run was done.
    pulled_on   DATE,
    judged_on   DATE,
    acted_on    DATE,
    held        TEXT,          -- why it changed nothing on its last run, when something stopped it
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ads_reports (
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    day         DATE NOT NULL,                        -- made on; its numbers end the day before
    made_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    made_by     TEXT,                                 -- null: the daily run
    report      JSONB NOT NULL,                       -- brain.ts: Brain
    PRIMARY KEY (business_id, day)
);

CREATE TABLE IF NOT EXISTS public.ads_actions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id   UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    campaign_id   TEXT NOT NULL,
    campaign_name TEXT,
    kind          TEXT NOT NULL CHECK (kind IN ('grow', 'cut', 'pause', 'undo', 'outside')),
    mode          TEXT NOT NULL CHECK (mode IN ('auto', 'approved', 'outside')),
    by_email      TEXT,                               -- who approved or undid it
    from_budget   NUMERIC,                            -- running daily budget before and after (0: paused)
    to_budget     NUMERIC,
    holders       JSONB NOT NULL DEFAULT '[]'::jsonb, -- what was changed on Meta: [{id, level, from, to}]
    why           JSONB,                              -- the numbers it went by
    undone_at     TIMESTAMPTZ,
    undone_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_ads_actions_recent ON public.ads_actions (business_id, at DESC);

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['ads_autopilot', 'ads_reports', 'ads_actions'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_members_read', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_member_of(business_id))', t || '_members_read', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
        EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
        EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    END LOOP;
END $$;

-- The changes approved on the page before this one (ads_todos), so the log and
-- each campaign's past start with them.
INSERT INTO public.ads_actions (business_id, at, campaign_id, campaign_name, kind, mode, by_email, from_budget, to_budget, holders)
SELECT t.business_id, t.at, t.campaign_id, COALESCE(c.name, t.target_name), t.kind, 'approved', t.applied ->> 'by', t.was, t.now,
       jsonb_build_array(jsonb_build_object('id', t.target_id, 'level', t.level, 'from', COALESCE(t.was, 0), 'to', COALESCE(t.now, 0)))
FROM (
    SELECT d.*, (d.applied ->> 'at')::timestamptz AS at, (d.applied ->> 'from')::numeric AS was, (d.applied ->> 'to')::numeric AS now,
           CASE d.action WHEN 'scale' THEN 'grow' WHEN 'reduce' THEN 'cut' WHEN 'pause' THEN 'pause' WHEN 'revert' THEN 'undo' END AS kind,
           CASE d.level WHEN 'campaign' THEN d.target_id ELSE (SELECT o.parent_id FROM public.meta_ad_objects o WHERE o.business_id = d.business_id AND o.id = d.target_id AND o.level = 'adset') END AS campaign_id
    FROM public.ads_todos d WHERE d.applied ->> 'on_meta' = 'true'
) t
LEFT JOIN public.meta_ad_objects c ON c.business_id = t.business_id AND c.id = t.campaign_id
WHERE t.kind IS NOT NULL AND t.campaign_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.ads_actions a WHERE a.business_id = t.business_id AND a.campaign_id = t.campaign_id AND a.at = t.at);

-- ===========================================================================
-- 2. Saving what Meta says: only rows that really changed are written
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.ads_save_insights(p_business UUID, p_rows JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n INT;
BEGIN
    INSERT INTO meta_ad_insights AS t (business_id, date, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name, objective,
        spend, impressions, reach, frequency, clicks, link_clicks, landing_views, add_to_cart, checkouts, purchases, purchase_value, messages, video_3s, thruplays, synced_at)
    SELECT p_business, r.date, r.ad_id, r.ad_name, r.adset_id, r.adset_name, r.campaign_id, r.campaign_name, r.objective,
        r.spend, r.impressions, r.reach, r.frequency, r.clicks, r.link_clicks, r.landing_views, r.add_to_cart, r.checkouts, r.purchases, r.purchase_value, r.messages, r.video_3s, r.thruplays, now()
    FROM jsonb_to_recordset(p_rows) AS r(date DATE, ad_id TEXT, ad_name TEXT, adset_id TEXT, adset_name TEXT, campaign_id TEXT, campaign_name TEXT, objective TEXT,
        spend NUMERIC, impressions BIGINT, reach BIGINT, frequency NUMERIC, clicks BIGINT, link_clicks BIGINT, landing_views BIGINT, add_to_cart BIGINT, checkouts BIGINT,
        purchases NUMERIC, purchase_value NUMERIC, messages BIGINT, video_3s BIGINT, thruplays BIGINT)
    ON CONFLICT (business_id, ad_id, date) DO UPDATE SET
        ad_name = EXCLUDED.ad_name, adset_id = EXCLUDED.adset_id, adset_name = EXCLUDED.adset_name, campaign_id = EXCLUDED.campaign_id, campaign_name = EXCLUDED.campaign_name, objective = EXCLUDED.objective,
        spend = EXCLUDED.spend, impressions = EXCLUDED.impressions, reach = EXCLUDED.reach, frequency = EXCLUDED.frequency, clicks = EXCLUDED.clicks, link_clicks = EXCLUDED.link_clicks,
        landing_views = EXCLUDED.landing_views, add_to_cart = EXCLUDED.add_to_cart, checkouts = EXCLUDED.checkouts, purchases = EXCLUDED.purchases, purchase_value = EXCLUDED.purchase_value,
        messages = EXCLUDED.messages, video_3s = EXCLUDED.video_3s, thruplays = EXCLUDED.thruplays, synced_at = EXCLUDED.synced_at
    WHERE (t.ad_name, t.adset_name, t.campaign_name, t.spend, t.impressions, t.reach, t.clicks, t.link_clicks, t.landing_views, t.add_to_cart, t.checkouts, t.purchases, t.purchase_value, t.messages)
        IS DISTINCT FROM (EXCLUDED.ad_name, EXCLUDED.adset_name, EXCLUDED.campaign_name, EXCLUDED.spend, EXCLUDED.impressions, EXCLUDED.reach, EXCLUDED.clicks, EXCLUDED.link_clicks, EXCLUDED.landing_views, EXCLUDED.add_to_cart, EXCLUDED.checkouts, EXCLUDED.purchases, EXCLUDED.purchase_value, EXCLUDED.messages);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- Campaigns, ad sets and ads. A campaign whose running budget is not what was
-- last seen was changed on Meta itself: that goes in the log too, so the
-- autopilot leaves it alone for its days of rest.
CREATE OR REPLACE FUNCTION public.ads_save_objects(p_business UUID, p_rows JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n INT;
BEGIN
    WITH seen AS (
        SELECT false AS fresh, id, level, name, parent_id, effective_status, daily_budget FROM meta_ad_objects WHERE business_id = p_business AND level <> 'ad'
        UNION ALL
        SELECT true, r.id, r.level, r.name, r.parent_id, r.effective_status, r.daily_budget
        FROM jsonb_to_recordset(p_rows) AS r(id TEXT, level TEXT, name TEXT, parent_id TEXT, effective_status TEXT, daily_budget NUMERIC) WHERE r.level <> 'ad'
    ), running AS (
        SELECT c.fresh, c.id, c.name,
               CASE WHEN c.effective_status <> 'ACTIVE' THEN 0
                    ELSE COALESCE(c.daily_budget, (SELECT sum(s.daily_budget) FROM seen s WHERE s.fresh = c.fresh AND s.level = 'adset' AND s.parent_id = c.id AND s.effective_status = 'ACTIVE'), 0) END AS budget
        FROM seen c WHERE c.level = 'campaign'
    )
    INSERT INTO ads_actions (business_id, campaign_id, campaign_name, kind, mode, from_budget, to_budget)
    SELECT p_business, a.id, a.name, 'outside', 'outside', b.budget, a.budget
    FROM running a JOIN running b ON b.id = a.id AND a.fresh AND NOT b.fresh
    WHERE a.budget <> b.budget;

    INSERT INTO meta_ad_objects AS t (business_id, id, level, name, parent_id, status, effective_status, objective, daily_budget, lifetime_budget, created_time, synced_at)
    SELECT p_business, r.id, r.level, r.name, r.parent_id, r.status, r.effective_status, r.objective, r.daily_budget, r.lifetime_budget, r.created_time, now()
    FROM jsonb_to_recordset(p_rows) AS r(id TEXT, level TEXT, name TEXT, parent_id TEXT, status TEXT, effective_status TEXT, objective TEXT, daily_budget NUMERIC, lifetime_budget NUMERIC, created_time TIMESTAMPTZ)
    ON CONFLICT (business_id, id) DO UPDATE SET
        level = EXCLUDED.level, name = EXCLUDED.name, parent_id = EXCLUDED.parent_id, status = EXCLUDED.status, effective_status = EXCLUDED.effective_status,
        objective = EXCLUDED.objective, daily_budget = EXCLUDED.daily_budget, lifetime_budget = EXCLUDED.lifetime_budget, created_time = EXCLUDED.created_time, synced_at = EXCLUDED.synced_at
    WHERE (t.name, t.parent_id, t.status, t.effective_status, t.daily_budget, t.lifetime_budget)
        IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.parent_id, EXCLUDED.status, EXCLUDED.effective_status, EXCLUDED.daily_budget, EXCLUDED.lifetime_budget);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- ===========================================================================
-- 3. Reading what the report is made from, in short rows
-- ===========================================================================
-- Each order: minutes it was placed, confirmed, sent and ended; where it is now
-- (W waiting, P confirmed, S with the courier, D delivered, R returned,
-- X cancelled); its amount, cost and shipping; whether a deposit was paid;
-- whether it came from a chat; its courier; the campaign its link named; and
-- its products with what each is worth.
CREATE OR REPLACE FUNCTION public.ads_brain_orders(p_business UUID, p_since DATE)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH o AS (
        SELECT o.* FROM orders o
        WHERE o.business_id = p_business AND o.created_at >= (p_since::timestamp AT TIME ZONE 'Africa/Cairo')
          AND COALESCE(o.order_type, 'new') IN ('new', 'missed')
    ), ev AS (
        SELECT w.order_id,
               min(w.created_at) FILTER (WHERE w.event = 'confirmed') AS confirmed,
               min(w.created_at) FILTER (WHERE w.event = 'shipped')   AS shipped,
               min(w.created_at) FILTER (WHERE w.event = 'delivered') AS delivered,
               min(w.created_at) FILTER (WHERE w.event = 'returning') AS returning_at
        FROM whatsapp_outbox w JOIN o ON o.id = w.order_id
        GROUP BY w.order_id
    ), it AS (
        SELECT i.order_id, jsonb_agg(jsonb_build_array(i.product_id, i.worth) ORDER BY i.worth DESC, i.product_id) AS items
        FROM (
            SELECT i.order_id, v.product_id, round(sum(COALESCE(i.price_at_sale, 0) * COALESCE(i.quantity, 1)), 1) AS worth
            FROM order_items i JOIN o ON o.id = i.order_id JOIN variants v ON v.id = i.variant_id
            GROUP BY 1, 2
        ) i
        GROUP BY i.order_id
    ), known AS (
        SELECT id, CASE level WHEN 'campaign' THEN id ELSE parent_id END AS campaign FROM meta_ad_objects WHERE business_id = p_business AND level <> 'ad'
        UNION ALL
        SELECT a.id, s.parent_id FROM meta_ad_objects a JOIN meta_ad_objects s ON s.business_id = a.business_id AND s.id = a.parent_id
        WHERE a.business_id = p_business AND a.level = 'ad'
    ), named AS (
        SELECT DISTINCT ON (o.id) o.id, k.campaign
        FROM o CROSS JOIN LATERAL (VALUES (1, o.attribution ->> 'utm_content'), (2, o.attribution ->> 'utm_campaign'), (3, o.attribution ->> 'utm_term'), (4, o.attribution ->> 'utm_id')) u(n, ad)
        JOIN known k ON k.id = u.ad
        WHERE o.attribution IS NOT NULL
        ORDER BY o.id, u.n
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_array(
        (EXTRACT(EPOCH FROM o.created_at) / 60)::BIGINT,
        (EXTRACT(EPOCH FROM LEAST(o.confirmed_at, ev.confirmed)) / 60)::BIGINT,
        (EXTRACT(EPOCH FROM LEAST(ev.shipped, o.courier_sent_at)) / 60)::BIGINT,
        (EXTRACT(EPOCH FROM CASE s.stage
            WHEN 'D' THEN LEAST(ev.delivered, o.status_changed_at)
            WHEN 'R' THEN LEAST(ev.returning_at, o.status_changed_at)
            WHEN 'X' THEN LEAST(o.cancelled_at, o.status_changed_at)
            ELSE o.status_changed_at END) / 60)::BIGINT,
        s.stage,
        round(COALESCE(o.total_amount, 0), 1), round(COALESCE(o.total_cost, 0), 1), round(COALESCE(o.actual_shipping_cost, 0), 1),
        CASE WHEN COALESCE(o.paid_amount, 0) > 0 THEN 1 ELSE 0 END,
        CASE WHEN o.channel ~* 'facebook|whats|insta|messenger' THEN 1 ELSE 0 END,
        o.shipping_company_id, k.campaign, it.items
    ) ORDER BY o.created_at, o.id), '[]'::jsonb)
    FROM o
    CROSS JOIN LATERAL (SELECT CASE
        WHEN o.status IN ('Collected', 'Delivered') THEN 'D'
        WHEN o.status IN ('Returned', 'Returning') THEN 'R'
        WHEN o.status IN ('Cancelled', 'Unavailable') THEN 'X'
        WHEN o.status LIKE 'Shipped%' OR o.status LIKE 'Hold%' THEN 'S'
        WHEN o.status = 'Waiting' THEN 'W'
        ELSE 'P' END AS stage) s
    LEFT JOIN ev ON ev.order_id = o.id
    LEFT JOIN it ON it.order_id = o.id
    LEFT JOIN named k ON k.id = o.id;
$$;

-- Meta's numbers by campaign and day, the ads behind them, the budgets, the
-- products with their names and codes, the links set by hand, when each
-- campaign was last changed, and packing per shipped order from the books.
CREATE OR REPLACE FUNCTION public.ads_brain_rest(p_business UUID, p_since DATE)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH ins AS (
        SELECT * FROM meta_ad_insights WHERE business_id = p_business AND date >= p_since AND campaign_id IS NOT NULL
    ), used AS (
        SELECT DISTINCT campaign_id AS id FROM ins
        UNION SELECT id FROM meta_ad_objects WHERE business_id = p_business AND level = 'campaign' AND effective_status = 'ACTIVE'
    )
    SELECT jsonb_build_object(
        'days', (SELECT COALESCE(jsonb_agg(jsonb_build_array(campaign_id, date, spend, impressions, reach, clicks, landing, carts, checkouts, purchases, messages)), '[]'::jsonb) FROM (
            SELECT campaign_id, date, round(sum(spend), 2) spend, sum(impressions) impressions, sum(reach) reach, sum(link_clicks) clicks, sum(landing_views) landing,
                   sum(add_to_cart) carts, sum(checkouts) checkouts, sum(purchases) purchases, sum(messages) messages
            FROM ins GROUP BY 1, 2) d),
        'ads', (SELECT COALESCE(jsonb_agg(jsonb_build_array(a.ad_id, a.ad_name, a.adset_name, a.campaign_id, a.spend, a.s14, a.i14, a.c14, a.p14, a.m14, o.effective_status)), '[]'::jsonb) FROM (
            SELECT ad_id, max(campaign_id) campaign_id, (array_agg(ad_name ORDER BY date DESC))[1] ad_name, (array_agg(adset_name ORDER BY date DESC))[1] adset_name, round(sum(spend)) spend,
                   round(sum(spend) FILTER (WHERE recent), 2) s14, sum(impressions) FILTER (WHERE recent) i14, sum(link_clicks) FILTER (WHERE recent) c14,
                   sum(purchases) FILTER (WHERE recent) p14, sum(messages) FILTER (WHERE recent) m14
            FROM (SELECT *, date >= (now() AT TIME ZONE 'Africa/Cairo')::date - 14 AND date < (now() AT TIME ZONE 'Africa/Cairo')::date AS recent FROM ins) x GROUP BY 1) a
            LEFT JOIN meta_ad_objects o ON o.business_id = p_business AND o.id = a.ad_id),
        'campaigns', (SELECT COALESCE(jsonb_agg(jsonb_build_array(u.id, COALESCE(o.name, n.name), COALESCE(o.objective, n.objective), o.effective_status, o.daily_budget, (o.created_time AT TIME ZONE 'Africa/Cairo')::date)), '[]'::jsonb)
            FROM used u LEFT JOIN meta_ad_objects o ON o.business_id = p_business AND o.id = u.id
            LEFT JOIN LATERAL (SELECT campaign_name AS name, objective FROM ins WHERE ins.campaign_id = u.id ORDER BY date DESC LIMIT 1) n ON true),
        'adsets', (SELECT COALESCE(jsonb_agg(jsonb_build_array(s.id, s.parent_id, s.daily_budget)), '[]'::jsonb)
            FROM meta_ad_objects s JOIN used u ON u.id = s.parent_id WHERE s.business_id = p_business AND s.level = 'adset' AND s.effective_status = 'ACTIVE' AND s.daily_budget > 0),
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_array(p.id, p.name, v.skus, v.price, v.cost, v.prices)), '[]'::jsonb)
            FROM products p LEFT JOIN LATERAL (
                SELECT jsonb_agg(v.sku ORDER BY v.sku) FILTER (WHERE COALESCE(v.sku, '') <> '') AS skus,
                       round(avg(v.sale_price) FILTER (WHERE v.sale_price > 0), 1) AS price, round(avg(v.cost_price) FILTER (WHERE v.cost_price > 0), 1) AS cost,
                       jsonb_agg(DISTINCT jsonb_build_array(v.sale_price, v.cost_price)) FILTER (WHERE NOT COALESCE(v.archived, false) AND NOT COALESCE(p.archived, false) AND v.cost_price > 0 AND v.sale_price > 0 AND v.cost_price >= v.sale_price) AS prices
                FROM variants v WHERE v.product_id = p.id) v ON true
            WHERE p.business_id = p_business),
        'links', (SELECT COALESCE(jsonb_agg(jsonb_build_array(ad_key, product_id)), '[]'::jsonb) FROM ad_product_links WHERE business_id = p_business),
        'changed', (SELECT COALESCE(jsonb_object_agg(campaign_id, at), '{}'::jsonb) FROM (SELECT campaign_id, max(at) AS at FROM ads_actions WHERE business_id = p_business AND at > now() - interval '30 days' GROUP BY 1) c),
        'packing', (SELECT round(COALESCE(-sum(t.amount), 0) / GREATEST(1, (
                SELECT count(*) FROM orders o WHERE o.business_id = p_business AND o.created_at >= now() - interval '90 days'
                    AND (o.status IN ('Collected', 'Delivered', 'Returned', 'Returning') OR o.status LIKE 'Shipped%' OR o.status LIKE 'Hold%'))), 2)
            FROM transactions t WHERE t.business_id = p_business AND t.transaction_date >= (now() - interval '90 days')::date
                AND lower(trim(t.category)) IN ('wrapping', 'packing', 'packaging', 'printing', 'fulfilment', 'fulfillment', 'returns') AND t.amount < 0)
    );
$$;

DO $$
DECLARE f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['ads_save_insights(UUID, JSONB)', 'ads_save_objects(UUID, JSONB)', 'ads_brain_orders(UUID, DATE)', 'ads_brain_rest(UUID, DATE)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
END $$;

-- ===========================================================================
-- 4. The daily run: 06:00 Cairo, tried again every 10 minutes until it is done
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.ads_autopilot_tick()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h RECORD;
BEGIN
    -- 06:00 in Cairo is 04:00 UTC in winter and 03:00 in summer.
    IF (now() AT TIME ZONE 'Africa/Cairo')::time < '06:00' THEN RETURN; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM meta_ad_accounts a LEFT JOIN ads_autopilot p ON p.business_id = a.business_id
        WHERE p.acted_on IS DISTINCT FROM (now() AT TIME ZONE 'Africa/Cairo')::date
    ) THEN RETURN; END IF;
    SELECT url, secret INTO h FROM app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{"ads_daily": true}'::jsonb,
        timeout_milliseconds := 60000
    );
END $$;
REVOKE ALL ON FUNCTION public.ads_autopilot_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    PERFORM cron.unschedule('ads-autopilot') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ads-autopilot');
    -- UTC: until 09:50 in Cairo's winter, 10:50 in its summer.
    PERFORM cron.schedule('ads-autopilot', '*/10 3-7 * * *', 'SELECT public.ads_autopilot_tick()');
END $$;
