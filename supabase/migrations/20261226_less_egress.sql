-- Less data out of Supabase (its Free plan allows 5 GB a month).
--
-- Every function here is new and only reads, claims or stamps what the app
-- already read, claimed or stamped row by row: the work moves next to the
-- data and only the answer travels. The app falls back to its old reads when
-- a function is missing, so this file can run before or after the deploy.
-- Safe to run again.

-- 1. The shipping page: the orders of a period, or only those that changed
--    since the caller's last read. "Changed" comes from each row's own
--    transaction number (xmin), so nothing is added to the orders table.
--    p_have_from / p_have_to: the period the caller already holds; orders
--    outside it are sent whether they changed or not. `n` and `items` count
--    the whole period: when the caller's own count differs (an order or a
--    line was deleted) it reads everything again.
CREATE OR REPLACE FUNCTION public.logistics_orders(
    p_business UUID, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ,
    p_since BIGINT DEFAULT NULL, p_have_from TIMESTAMPTZ DEFAULT NULL, p_have_to TIMESTAMPTZ DEFAULT NULL)
RETURNS JSON LANGUAGE sql STABLE SET search_path = public AS $$
    WITH snap AS (
        SELECT pg_snapshot_xmin(pg_current_snapshot())::text::bigint AS mark,
               -- How many transactions back "since" is; a little more, never less.
               least(pg_snapshot_xmax(pg_current_snapshot())::text::bigint - p_since + 100, 2147483000) AS back
    ),
    o AS (
        SELECT o.*, age(o.xmin) AS age FROM public.orders o
         WHERE o.business_id = p_business AND o.created_at >= p_from AND o.created_at <= p_to
    ),
    i AS (
        SELECT i.order_id, count(*) AS n, min(age(i.xmin)) AS age, json_agg(v.product_id) AS products
          FROM o JOIN public.order_items i ON i.order_id = o.id
          LEFT JOIN public.variants v ON v.id = i.variant_id
         GROUP BY i.order_id
    ),
    picked AS (
        SELECT o.id, o.created_at, o.status, o.status_changed_at, o.easyorders_id, o.shipping_company_id, o.courier_code,
               o.shipping_cost, o.total_amount, o.customer_info ->> 'name' AS name, o.customer_info ->> 'phone' AS phone,
               o.customer_info ->> 'governorate' AS gov, i.products AS p
          FROM o LEFT JOIN i ON i.order_id = o.id CROSS JOIN snap
         WHERE p_since IS NULL OR snap.back < 0
            OR p_have_from IS NULL OR p_have_to IS NULL OR o.created_at < p_have_from OR o.created_at > p_have_to
            OR o.age <= snap.back OR i.age <= snap.back
    )
    SELECT json_build_object(
        'mark', (SELECT mark FROM snap),
        'n', (SELECT count(*) FROM o),
        'items', (SELECT COALESCE(sum(n), 0) FROM i),
        'rows', COALESCE((SELECT json_agg(json_strip_nulls(row_to_json(picked))) FROM picked), '[]'::json));
$$;
REVOKE ALL ON FUNCTION public.logistics_orders(UUID, TIMESTAMPTZ, TIMESTAMPTZ, BIGINT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.logistics_orders(UUID, TIMESTAMPTZ, TIMESTAMPTZ, BIGINT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;

-- 2. The courier watch: Telegraf's lists come in, and only the orders whose
--    row must change, or that left the lists, go out (every active order did,
--    every 3 minutes).
CREATE OR REPLACE FUNCTION public.courier_watch_diff(p_business UUID, p_shipments JSONB, p_not_ours UUID[] DEFAULT '{}')
RETURNS JSON LANGUAGE sql STABLE SET search_path = public AS $$
    WITH s AS (
        SELECT DISTINCT ON (ref) * FROM jsonb_to_recordset(p_shipments)
            AS x(ref TEXT, state TEXT, reason TEXT, attempts INT, redeliver TEXT, agent TEXT, status TEXT)
    ),
    o AS (
        SELECT o.id, o.ref_code, o.status, o.customer_info ->> 'name' AS name, o.courier_state, o.courier_reason, o.courier_attempts,
               o.courier_redeliver_on, o.courier_agent, o.shipping_company_id,
               lower(COALESCE(NULLIF(o.ref_code, ''), left(o.id::text, 8))) AS ref
          FROM public.orders o
         WHERE o.business_id = p_business AND o.status IN ('Prepared', 'Shipped', 'Hold To redeliver', 'Returning')
    ),
    j AS (
        SELECT o.*, s.ref IS NOT NULL AS found,
               (s.state IS DISTINCT FROM o.courier_state OR s.reason IS DISTINCT FROM o.courier_reason
                OR s.attempts IS DISTINCT FROM o.courier_attempts OR s.redeliver IS DISTINCT FROM o.courier_redeliver_on::text
                OR s.agent IS DISTINCT FROM o.courier_agent OR (s.status IS NOT NULL AND s.status IS DISTINCT FROM o.status)) AS differs
          FROM o LEFT JOIN s ON s.ref = o.ref
    )
    SELECT json_build_object(
        'seen', (SELECT count(*) FROM j WHERE found),
        'rows', COALESCE((SELECT json_agg(json_build_object(
            'id', id, 'ref_code', ref_code, 'status', status, 'customer_info', json_build_object('name', name),
            'courier_state', courier_state, 'courier_reason', courier_reason, 'courier_attempts', courier_attempts,
            'courier_redeliver_on', courier_redeliver_on, 'courier_agent', courier_agent, 'shipping_company_id', shipping_company_id))
          FROM j WHERE (found AND differs)
             OR (NOT found AND courier_state IN ('DEX', 'HTR', 'RTS')
                 AND (shipping_company_id IS NULL OR NOT shipping_company_id = ANY (p_not_ours)))), '[]'::json));
$$;
REVOKE ALL ON FUNCTION public.courier_watch_diff(UUID, JSONB, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.courier_watch_diff(UUID, JSONB, UUID[]) TO service_role;

-- 3. The offer after a confirmation: how often each product was shown and
--    added in the last 90 days (lib/whatsapp/upsell.ts offerStats, which read
--    every offer's whole payload for each new offer).
CREATE OR REPLACE FUNCTION public.whatsapp_offer_stats(p_business UUID, p_ask_since TIMESTAMPTZ)
RETURNS TABLE (variant_id TEXT, shown INT, added INT) LANGUAGE sql STABLE SET search_path = public AS $$
    WITH sent AS (
        SELECT payload FROM public.whatsapp_messages
         WHERE business_id = p_business AND direction = 'out' AND sent_at >= now() - interval '90 days'
           AND payload ->> 'kind' = 'upsell' AND status IS DISTINCT FROM 'failed'
    ),
    shown AS (
        SELECT v, count(*)::int AS n FROM (
            SELECT c ->> 'variant_id' AS v FROM sent, jsonb_array_elements(payload -> 'cards') c WHERE jsonb_typeof(payload -> 'cards') = 'array'
            UNION ALL
            SELECT payload ->> 'variant_id' FROM sent WHERE COALESCE(jsonb_typeof(payload -> 'cards'), '') <> 'array'
        ) x WHERE v IS NOT NULL GROUP BY v
    ),
    taps AS (
        SELECT string_to_array(COALESCE(NULLIF(payload #>> '{interactive,button_reply,id}', ''), payload #>> '{button,payload}', ''), ':') AS p, sent_at
          FROM public.whatsapp_messages
         WHERE business_id = p_business AND direction = 'in' AND sent_at >= now() - interval '90 days'
           AND (payload #>> '{interactive,button_reply,id}' LIKE 'upsell:%' OR payload #>> '{button,payload}' LIKE 'upsell:%')
    ),
    yes AS (SELECT DISTINCT p[3] AS o, p[4] AS v FROM taps WHERE p[2] = 'yes'),
    added AS (
        SELECT v, count(*)::int AS n FROM (
            SELECT o, v FROM yes WHERE v <> ''
            UNION
            -- «ضيفه لطلبي» added at once before p_ask_since.
            SELECT p[3], p[4] FROM taps WHERE p[2] = 'add' AND p[4] <> '' AND sent_at <= p_ask_since
        ) x GROUP BY v
    )
    SELECT COALESCE(s.v, a.v), COALESCE(s.n, 0), COALESCE(a.n, 0) FROM shown s FULL JOIN added a ON a.v = s.v;
$$;
REVOKE ALL ON FUNCTION public.whatsapp_offer_stats(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_offer_stats(UUID, TIMESTAMPTZ) TO service_role;

-- 4. The WhatsApp queue: the next message, taken by one run only (it was
--    "read 40, then try to take each", so runs side by side made ten times
--    more requests than messages), with its order's status.
CREATE OR REPLACE FUNCTION public.whatsapp_outbox_claim(p_order UUID DEFAULT NULL, p_skip UUID[] DEFAULT '{}', p_release BOOLEAN DEFAULT false)
RETURNS TABLE (id UUID, business_id UUID, order_id UUID, event TEXT, order_status TEXT)
LANGUAGE plpgsql SET search_path = public AS $$
#variable_conflict use_column
BEGIN
    -- A run that died mid-way left its rows "sending": back after 10 minutes.
    IF p_release THEN
        UPDATE public.whatsapp_outbox SET status = 'queued' WHERE status = 'sending' AND send_after < now() - interval '10 minutes';
    END IF;
    RETURN QUERY
    WITH next AS (
        SELECT q.id FROM public.whatsapp_outbox q
         WHERE q.status = 'queued' AND NOT q.id = ANY (p_skip)
           AND CASE WHEN p_order IS NULL THEN q.send_after <= now() ELSE q.order_id = p_order END
         ORDER BY q.created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ), taken AS (
        UPDATE public.whatsapp_outbox q SET status = 'sending' FROM next WHERE q.id = next.id
        RETURNING q.id, q.business_id, q.order_id, q.event
    )
    SELECT t.id, t.business_id, t.order_id, t.event, o.status FROM taken t LEFT JOIN public.orders o ON o.id = t.order_id;
END $$;
REVOKE ALL ON FUNCTION public.whatsapp_outbox_claim(UUID, UUID[], BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_outbox_claim(UUID, UUID[], BOOLEAN) TO service_role;

-- 5. The menu's three counters in one request.
CREATE OR REPLACE FUNCTION public.nav_counts(p_business UUID)
RETURNS JSON LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT json_build_object(
        'orders', (SELECT count(*) FROM public.orders WHERE business_id = p_business AND status IN ('Waiting', 'waiting')
                      AND (order_type IS NULL OR order_type <> 'missed')),
        'requests', public.order_requests_unread(p_business),
        'chats', public.whatsapp_waiting_count(p_business));
$$;
REVOKE ALL ON FUNCTION public.nav_counts(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nav_counts(UUID) TO authenticated, service_role;

-- 6. Offers a customer can still add from: the orders, without the messages.
CREATE OR REPLACE FUNCTION public.whatsapp_open_offers(p_business UUID)
RETURNS JSON LANGUAGE sql STABLE SET search_path = public AS $$
    WITH m AS (
        SELECT direction, order_id, sent_at, payload FROM public.whatsapp_messages
         WHERE business_id = p_business AND sent_at >= now() - interval '1 day'
    ),
    no AS (
        SELECT split_part(COALESCE(NULLIF(payload #>> '{interactive,button_reply,id}', ''), payload #>> '{button,payload}'), ':', 3) AS o
          FROM m WHERE direction = 'in'
           AND (payload #>> '{interactive,button_reply,id}' LIKE 'upsell:no:%' OR payload #>> '{button,payload}' LIKE 'upsell:no:%')
    )
    SELECT json_build_object(
        'upsell', (SELECT theme_config #> '{whatsapp,upsell}' FROM public.businesses WHERE id = p_business),
        'sent', COALESCE((SELECT json_object_agg(order_id, at) FROM (
            SELECT order_id, max(sent_at) AS at FROM m
             WHERE direction = 'out' AND payload ->> 'kind' = 'upsell' AND order_id IS NOT NULL
               AND order_id::text NOT IN (SELECT o FROM no WHERE o IS NOT NULL) GROUP BY order_id) x), '{}'::json));
$$;
REVOKE ALL ON FUNCTION public.whatsapp_open_offers(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_open_offers(UUID) TO authenticated, service_role;

-- 7. Pieces per product option in a set of orders (restock on the dashboard,
--    the purchase list): the sums, not every order's id and lines.
CREATE OR REPLACE FUNCTION public.pieces_by_variant(p_business UUID, p_since TIMESTAMPTZ DEFAULT NULL, p_statuses TEXT[] DEFAULT NULL, p_exclude TEXT[] DEFAULT NULL)
RETURNS JSON LANGUAGE sql STABLE SET search_path = public AS $$
    WITH o AS (
        SELECT id FROM public.orders
         WHERE business_id = p_business AND (p_since IS NULL OR created_at >= p_since)
           AND (p_statuses IS NULL OR status = ANY (p_statuses)) AND (p_exclude IS NULL OR status <> ALL (p_exclude))
    )
    SELECT json_build_object('orders', (SELECT count(*) FROM o),
        'pieces', COALESCE((SELECT json_object_agg(variant_id, n) FROM (
            SELECT i.variant_id, sum(COALESCE(NULLIF(i.quantity, 0), 1)) AS n
              FROM o JOIN public.order_items i ON i.order_id = o.id WHERE i.variant_id IS NOT NULL GROUP BY 1) x), '{}'::json));
$$;
REVOKE ALL ON FUNCTION public.pieces_by_variant(UUID, TIMESTAMPTZ, TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pieces_by_variant(UUID, TIMESTAMPTZ, TEXT[], TEXT[]) TO authenticated, service_role;

-- 8. When an integration last synced, written alone: the sync wrote the whole
--    settings back, as they were when it began, over anything saved meanwhile.
CREATE OR REPLACE FUNCTION public.integration_synced(p_business UUID, p_group TEXT, p_key TEXT, p_at TIMESTAMPTZ DEFAULT now())
RETURNS VOID LANGUAGE sql SET search_path = public AS $$
    UPDATE public.businesses
       SET theme_config = jsonb_set(theme_config, ARRAY['integrations', p_group, p_key, 'lastSyncAt'],
                                    to_jsonb(to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
     WHERE id = p_business AND theme_config #> ARRAY['integrations', p_group, p_key] IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.integration_synced(UUID, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_synced(UUID, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

NOTIFY pgrst, 'reload schema';
