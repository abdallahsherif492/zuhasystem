-- ===========================================================================
-- Ads: Meta Marketing API, the decision engine's runs, and its to-do list
-- ===========================================================================
-- Ads page → «مركز القرارات» (src/lib/ads/engine.ts):
--   1. meta_ad_accounts: the ad account and its access token (ads_read).
--      Only the server reads it (RLS on, no policies): the token never
--      reaches a browser.
--   2. meta_ad_insights: each ad's numbers per day, pulled from Meta when
--      someone presses «اسحب من ميتا» (never on a schedule).
--   3. meta_ad_objects: campaigns, ad sets and ads with their status and
--      budgets, for budget recommendations.
--   4. ads_engine_runs: every time someone ran the analysis, its summary.
--   5. ads_todos: the actions it recommended, kept until someone marks them
--      done or dismissed; a later run updates an open one instead of adding
--      it again.
-- Safe to run again.

CREATE TABLE IF NOT EXISTS public.meta_ad_accounts (
    business_id    UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
    ad_account_id  TEXT NOT NULL,          -- digits only, without act_
    account_name   TEXT,
    currency       TEXT,
    token          TEXT NOT NULL,
    connected_by   TEXT,
    connected_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_synced_at TIMESTAMPTZ
);
ALTER TABLE public.meta_ad_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meta_ad_accounts FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.meta_ad_insights (
    business_id    UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    date           DATE NOT NULL,
    ad_id          TEXT NOT NULL,
    ad_name        TEXT,
    adset_id       TEXT,
    adset_name     TEXT,
    campaign_id    TEXT,
    campaign_name  TEXT,
    objective      TEXT,
    spend          NUMERIC NOT NULL DEFAULT 0,   -- as Meta reports it, before VAT
    impressions    BIGINT  NOT NULL DEFAULT 0,
    reach          BIGINT  NOT NULL DEFAULT 0,
    frequency      NUMERIC NOT NULL DEFAULT 0,
    clicks         BIGINT  NOT NULL DEFAULT 0,   -- all clicks
    link_clicks    BIGINT  NOT NULL DEFAULT 0,
    landing_views  BIGINT  NOT NULL DEFAULT 0,
    add_to_cart    BIGINT  NOT NULL DEFAULT 0,
    checkouts      BIGINT  NOT NULL DEFAULT 0,
    purchases      NUMERIC NOT NULL DEFAULT 0,
    purchase_value NUMERIC NOT NULL DEFAULT 0,
    messages       BIGINT  NOT NULL DEFAULT 0,   -- messaging conversations started
    video_3s       BIGINT  NOT NULL DEFAULT 0,
    thruplays      BIGINT  NOT NULL DEFAULT 0,
    synced_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, ad_id, date)
);
CREATE INDEX IF NOT EXISTS idx_meta_ad_insights_day ON public.meta_ad_insights (business_id, date);

CREATE TABLE IF NOT EXISTS public.meta_ad_objects (
    business_id      UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    id               TEXT NOT NULL,
    level            TEXT NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
    name             TEXT,
    parent_id        TEXT,                -- an ad set's campaign, an ad's ad set
    status           TEXT,
    effective_status TEXT,
    objective        TEXT,
    daily_budget     NUMERIC,             -- in the account's currency (Meta sends cents)
    lifetime_budget  NUMERIC,
    created_time     TIMESTAMPTZ,
    synced_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS public.ads_engine_runs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    ran_by      TEXT,
    ran_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    period_from DATE NOT NULL,
    period_to   DATE NOT NULL,
    settings    JSONB,
    summary     JSONB
);
CREATE INDEX IF NOT EXISTS idx_ads_engine_runs_recent ON public.ads_engine_runs (business_id, ran_at DESC);

CREATE TABLE IF NOT EXISTS public.ads_todos (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    -- What it is about and what to do, e.g. "scale:adset:1234": one open item per key.
    key         TEXT NOT NULL,
    run_id      UUID REFERENCES public.ads_engine_runs(id) ON DELETE SET NULL,
    product_id  UUID REFERENCES public.products(id) ON DELETE SET NULL,
    level       TEXT,                  -- product | campaign | adset | ad
    target_id   TEXT,
    target_name TEXT,
    action      TEXT NOT NULL,         -- scale, reduce, pause, new_creative, new_angle, fix_landing, broaden, refresh, wait, stock, kill_product, price, quality...
    title       TEXT NOT NULL,
    detail      TEXT,
    value       NUMERIC,               -- e.g. the new daily budget
    priority    INTEGER NOT NULL DEFAULT 2,   -- 1 urgent, 2 important, 3 when possible
    confidence  NUMERIC,               -- 0–1
    impact      NUMERIC,               -- expected profit per day in the currency, when known
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
    still_recommended BOOLEAN NOT NULL DEFAULT true,  -- false once a later run no longer asks for it
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_by     TEXT,
    done_at     TIMESTAMPTZ,
    note        TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ads_todos_open ON public.ads_todos (business_id, key) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_ads_todos_business ON public.ads_todos (business_id, status, priority);

-- Members read and work the list; the server writes Meta's data.
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['meta_ad_insights', 'meta_ad_objects', 'ads_engine_runs', 'ads_todos'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_members_read', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_member_of(business_id))', t || '_members_read', t);
    END LOOP;
END $$;

DROP POLICY IF EXISTS ads_engine_runs_members_write ON public.ads_engine_runs;
CREATE POLICY ads_engine_runs_members_write ON public.ads_engine_runs FOR INSERT TO authenticated
    WITH CHECK (public.is_member_of(business_id));
DROP POLICY IF EXISTS ads_todos_members_write ON public.ads_todos;
CREATE POLICY ads_todos_members_write ON public.ads_todos FOR ALL TO authenticated
    USING (public.is_member_of(business_id)) WITH CHECK (public.is_member_of(business_id));

GRANT SELECT ON public.meta_ad_insights, public.meta_ad_objects TO authenticated;
GRANT SELECT, INSERT ON public.ads_engine_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ads_todos TO authenticated;

-- 6. Where each store order came from (utm tags and the visit), saved by the
--    EasyOrders webhook (src/lib/ads/attribution.ts): ties orders to the exact ad.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS attribution JSONB;
CREATE INDEX IF NOT EXISTS idx_orders_attribution_campaign ON public.orders ((attribution->>'utm_campaign')) WHERE attribution IS NOT NULL;
