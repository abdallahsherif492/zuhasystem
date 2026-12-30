-- The assistant works on the ads (lib/ads/hands.ts, lib/ads/chat.ts, lib/launch/aim.ts):
-- 1. more kinds of change in the log: a campaign turned on, one ad stopped or turned on;
-- 2. each ad's own numbers over some days, to say what is wrong with it;
-- 3. our orders by governorate, to choose where an ad is not shown.
-- Run twice: the same. Nothing that is there is changed.

DO $$
DECLARE c TEXT;
BEGIN
    SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'public.ads_actions'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%';
    IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.ads_actions DROP CONSTRAINT %I', c); END IF;
    ALTER TABLE public.ads_actions ADD CONSTRAINT ads_actions_kind_check CHECK (kind IN ('grow', 'cut', 'pause', 'start', 'ad_off', 'ad_on', 'undo', 'outside'));
END $$;

-- One line an ad: what it is, whether it runs, and its sums from a day on (the store's own days, today left out by the caller).
CREATE OR REPLACE FUNCTION public.ads_by_ad(p_business UUID, p_since DATE, p_until DATE)
RETURNS TABLE (id TEXT, name TEXT, campaign TEXT, status TEXT, created TIMESTAMPTZ, spend NUMERIC, impressions BIGINT, reach BIGINT, clicks BIGINT, landing BIGINT, carts BIGINT, checkouts BIGINT, purchases NUMERIC, messages BIGINT, film3 BIGINT, thru BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT i.ad_id, COALESCE(max(o.name), max(i.ad_name)), COALESCE(max(s.parent_id), max(i.campaign_id)), max(o.effective_status), max(o.created_time),
           sum(i.spend), sum(i.impressions)::bigint, sum(i.reach)::bigint, sum(i.link_clicks)::bigint, sum(i.landing_views)::bigint, sum(i.add_to_cart)::bigint, sum(i.checkouts)::bigint, sum(i.purchases), sum(i.messages)::bigint, sum(i.video_3s)::bigint, sum(i.thruplays)::bigint
    FROM meta_ad_insights i
    LEFT JOIN meta_ad_objects o ON o.business_id = i.business_id AND o.id = i.ad_id AND o.level = 'ad'
    LEFT JOIN meta_ad_objects s ON s.business_id = i.business_id AND s.id = o.parent_id AND s.level = 'adset'
    WHERE i.business_id = p_business AND i.date BETWEEN p_since AND p_until
    GROUP BY i.ad_id
    HAVING sum(i.spend) > 0
$$;

-- As the governorate is written on the order; the app joins its spellings. Four months back, exchanges and compensations left out.
CREATE OR REPLACE FUNCTION public.launch_places(p_business_id UUID)
RETURNS TABLE (governorate TEXT, orders INT, delivered INT, returned INT, ship NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT o.customer_info ->> 'governorate', count(*)::int,
           count(*) FILTER (WHERE lower(o.status) IN ('delivered', 'collected'))::int, count(*) FILTER (WHERE lower(o.status) IN ('returned', 'returning', 'rts'))::int,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY o.shipping_cost)::numeric
    FROM orders o
    WHERE o.business_id = p_business_id AND o.created_at >= now() - interval '120 days' AND o.created_at < now() - interval '8 days'
      AND COALESCE(o.order_type, 'new') IN ('new', 'missed')
    GROUP BY 1
$$;

REVOKE ALL ON FUNCTION public.ads_by_ad(UUID, DATE, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_places(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ads_by_ad(UUID, DATE, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_places(UUID) TO service_role;
