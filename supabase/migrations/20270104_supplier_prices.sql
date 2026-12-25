-- «التحضير والمشتريات»: beside every product to buy, the suppliers who posted the same thing on Telegram and for how
-- much (lib/purchases/supplier-prices.ts).
--
-- Both sources are already tied to our products, nothing is guessed here:
--  - the finder's posts (finder_posts.own_ref: the same picture, checked by the model), as they come, three times a day;
--  - what the task on the laptop wrote down before it, until 10 December («عندنا: K72» in supplier_feed). Only what it
--    called the same thing: «شبهه» is another product. It ages out by itself.
-- The newest price of each supplier in 45 days. Far under or over what we pay is another size or pack: left out.
--
-- For whoever may open the page: they already see our own cost there, and the prices are the suppliers' public posts.
CREATE OR REPLACE FUNCTION public.supplier_prices(p_business UUID)
RETURNS TABLE (product_id UUID, offers JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    WITH costs AS (
        -- One cost for all of its colours, or several sizes with a cost each.
        SELECT v.product_id AS pid, count(DISTINCT v.cost_price) > 1 AS several, max(v.cost_price) AS cost
        FROM variants v WHERE v.business_id = p_business AND NOT COALESCE(v.archived, false) AND v.cost_price > 0 GROUP BY 1
    ), codes AS (
        -- What a code stands for: a variant's own, or a word of the product's name («Retro Radio RR3») when all of it costs the same.
        SELECT DISTINCT ON (x.code) x.code, x.pid, x.base
        FROM (
            SELECT lower(btrim(v.sku)) AS code, v.product_id AS pid, v.cost_price AS base, 0 AS place
            FROM variants v JOIN products p ON p.id = v.product_id WHERE v.business_id = p_business AND NOT COALESCE(v.archived, false) AND NOT COALESCE(p.archived, false)
            UNION ALL
            SELECT t.code, p.id, c.cost, 1
            FROM products p JOIN costs c ON c.pid = p.id AND NOT c.several CROSS JOIN LATERAL regexp_split_to_table(lower(p.name), '[^a-z0-9]+') AS t(code)
            WHERE p.business_id = p_business AND NOT COALESCE(p.archived, false) AND t.code ~ '^[a-z]+[0-9]+$'
        ) x WHERE x.code <> '' ORDER BY x.code, x.place, x.base DESC NULLS LAST
    ), said AS (
        -- now_cost: a price posted on its own right after the product (20270101); read this way until that column is there.
        SELECT w.product_id AS pid, p.vendor, p.key, COALESCE((to_jsonb(p) ->> 'now_cost')::NUMERIC, (p.seen ->> 'cost')::NUMERIC) AS cost,
               NULLIF(btrim(p.seen ->> 'pack'), '') AS pack, p.posted_at, w.cost AS base, w.ignored
        FROM finder_posts p JOIN finder_own w ON w.business_id = p.business_id AND w.ref = p.own_ref
        WHERE p.business_id = p_business AND p.own_ref IS NOT NULL AND w.product_id IS NOT NULL
        UNION ALL
        SELECT m.pid, f.vendor, f.key, f.cost, NULL, f.posted_at, m.base, NULL
        FROM supplier_feed f JOIN codes m ON m.code = lower(btrim(f.decision ->> 'duplicate_of'))
        WHERE f.business_id = p_business AND f.decision -> 'reasons' ->> 0 LIKE 'عندنا: %' AND f.decision -> 'reasons' ->> 0 NOT LIKE '%شبه%' AND f.decision -> 'reasons' ->> 0 NOT LIKE '%الصورة%'
    ), newest AS (
        SELECT DISTINCT ON (s.pid, s.vendor) s.*
        FROM said s
        WHERE s.cost > 0 AND s.posted_at > now() - INTERVAL '45 days'
          AND (COALESCE(s.base, 0) = 0 OR s.cost BETWEEN s.base * 0.4 AND s.base * 1.8)
          -- «مش نفس الحاجة» on the cheaper offer (finder_cheaper): not shown here either.
          AND (s.ignored IS NULL OR s.cost >= s.base * 0.95 OR s.cost < s.ignored * 0.97)
        ORDER BY s.pid, s.vendor, s.posted_at DESC
    )
    SELECT n.pid, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('v', n.vendor, 'c', n.cost, 'k', n.key, 'at', (n.posted_at AT TIME ZONE 'Africa/Cairo')::DATE, 'p', n.pack,
                                                                 -- Sizes with a cost each: whose price it is.
                                                                 'b', CASE WHEN c.several THEN n.base END)) ORDER BY n.cost, n.posted_at DESC)
    FROM newest n LEFT JOIN costs c ON c.pid = n.pid
    WHERE (SELECT is_member_of(p_business))
    GROUP BY n.pid;
$$;
REVOKE ALL ON FUNCTION public.supplier_prices(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_prices(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- Verify (as the service role)
--   SELECT count(*), sum(jsonb_array_length(offers)) FROM public.supplier_prices('96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363');
