-- Migration: Disk IO (Supabase warned the project is using up its Disk IO budget)
-- Created At: 2026-12-01
--
-- pg_stat_statements showed where the disk goes: queries that sort or hash
-- more than work_mem (2 MB on this instance) and spill to temporary files.
--   * whatsapp_chat_list (20261129/20261130): about 40 MB of temp files per
--     call, ~71 GB in its first two days. Its working set carried every column
--     of every message, the webhook's raw payload included.
--   * get_orders_paginated: the whole orders row (customer_info, notes ...) and
--     its items were built for every matching order, then sorted, to return a
--     page of 50. order_items had no index on order_id, so each order's items
--     were a scan of the whole table (162 million scans so far).
-- Same results and signatures as before. Safe to run again.

-- Indexes the joins and the orders list were missing.
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_variants_product_id ON public.variants (product_id);
CREATE INDEX IF NOT EXISTS idx_orders_business_created ON public.orders (business_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Orders list: regenerated from 20260828_orders_payment_filter.sql (the version
-- in production, checked by its body's hash). Filters unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_orders_paginated(
    p_business_id UUID,
    p_page_number INT DEFAULT 1,
    p_page_size INT DEFAULT 50,
    p_search TEXT DEFAULT NULL,
    p_status TEXT[] DEFAULT NULL,
    p_channel TEXT[] DEFAULT NULL,
    p_gov TEXT[] DEFAULT NULL,
    p_products UUID[] DEFAULT NULL,
    p_from_date TIMESTAMPTZ DEFAULT NULL,
    p_to_date TIMESTAMPTZ DEFAULT NULL,
    p_export_all BOOLEAN DEFAULT FALSE, -- If TRUE, ignores pagination and returns all matches
    p_payment_status TEXT[] DEFAULT NULL
)
RETURNS TABLE (
    total_count BIGINT,
    id UUID,
    created_at TIMESTAMPTZ,
    status TEXT,
    total_amount NUMERIC,
    total_cost NUMERIC,
    profit NUMERIC,
    actual_shipping_cost NUMERIC,
    shipping_cost_estimated BOOLEAN,
    customer_info JSONB,
    channel TEXT,
    shipping_cost NUMERIC,
    tags TEXT[],
    notes TEXT,
    payment_status TEXT,
    paid_amount NUMERIC,
    items JSONB
) 
LANGUAGE plpgsql
SECURITY DEFINER
SET work_mem = '16MB'
AS $$
DECLARE
    v_sql TEXT;
BEGIN
    v_sql := '
        WITH filtered_orders AS (
            SELECT o.id, o.created_at
            FROM orders o
            WHERE o.business_id = $1
    ';

    -- From Date
    IF p_from_date IS NOT NULL THEN
        v_sql := v_sql || ' AND o.created_at >= $9 ';
    END IF;

    -- To Date
    IF p_to_date IS NOT NULL THEN
        v_sql := v_sql || ' AND o.created_at <= $10 ';
    END IF;

    -- Status
    IF array_length(p_status, 1) > 0 THEN
        v_sql := v_sql || ' AND o.status = ANY($4) ';
    END IF;

    -- Channel
    IF array_length(p_channel, 1) > 0 THEN
        v_sql := v_sql || ' AND o.channel = ANY($5) ';
    END IF;

    -- Payment status
    -- Normalised on both sides: the column holds 'Paid', 'Partially Paid' and
    -- 'Not Paid', but older rows have null or an empty string, and those mean
    -- unpaid rather than "no answer". Filtering on the raw column would leave
    -- them out of every bucket and unreachable from this screen.
    IF array_length(p_payment_status, 1) > 0 THEN
        v_sql := v_sql || ' AND (
            CASE lower(btrim(coalesce(o.payment_status, '''')))
                WHEN ''paid''           THEN ''Paid''
                WHEN ''partially paid'' THEN ''Partially Paid''
                WHEN ''partial''        THEN ''Partially Paid''
                ELSE ''Not Paid''
            END = ANY($11)
        ) ';
    END IF;

    -- Search
    IF p_search IS NOT NULL AND p_search <> '' THEN
        -- Safely cast id to text for partial match, and search JSON fields
        v_sql := v_sql || ' AND (
            o.id::TEXT ILIKE ''%'' || $3 || ''%'' OR
            (o.customer_info->>''name'') ILIKE ''%'' || $3 || ''%'' OR
            (o.customer_info->>''phone'') ILIKE ''%'' || $3 || ''%'' OR
            o.channel ILIKE ''%'' || $3 || ''%''
        ) ';
    END IF;

    -- Governorate
    IF array_length(p_gov, 1) > 0 THEN
        IF 'ALL_EXCEPT_CAIRO_GIZA' = ANY(p_gov) THEN
            v_sql := v_sql || ' AND (
                (o.customer_info->>''governorate'' NOT IN (''Cairo'', ''Giza'')) 
                OR 
                (o.customer_info->>''governorate'' = ANY($6))
            ) ';
        ELSE
            v_sql := v_sql || ' AND (o.customer_info->>''governorate'' = ANY($6)) ';
        END IF;
    END IF;

    -- Products
    IF array_length(p_products, 1) > 0 THEN
        v_sql := v_sql || ' AND EXISTS (
            SELECT 1 FROM order_items oi 
            JOIN variants v ON oi.variant_id = v.id 
            WHERE oi.order_id = o.id AND v.product_id = ANY($7)
        ) ';
    END IF;

    -- The page is picked from ids and dates only; whole rows and their items
    -- are read for the page's orders alone, not for every order matched.
    v_sql := v_sql || '
        ),
        page AS (
            SELECT fo.id, fo.created_at, count(*) OVER() AS total_count
            FROM filtered_orders fo
            ORDER BY fo.created_at DESC
    ';

    IF NOT p_export_all THEN
        v_sql := v_sql || ' LIMIT $2 OFFSET (($8 - 1) * $2) ';
    END IF;

    v_sql := v_sql || '
        )
        SELECT 
            pg.total_count,
            fo.id,
            fo.created_at,
            fo.status,
            fo.total_amount,
            fo.total_cost,
            fo.profit,
            fo.actual_shipping_cost,
            COALESCE(fo.shipping_cost_estimated, false),
            fo.customer_info,
            fo.channel,
            fo.shipping_cost,
            fo.tags,
            fo.notes,
            fo.payment_status,
            fo.paid_amount,
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        ''quantity'', oi.quantity,
                        ''variant'', jsonb_build_object(
                            ''title'', v.title,
                            ''product'', jsonb_build_object(
                                ''id'', p.id,
                                ''name'', p.name
                            )
                        )
                    )
                )
                FROM order_items oi
                JOIN variants v ON v.id = oi.variant_id
                JOIN products p ON p.id = v.product_id
                WHERE oi.order_id = fo.id
            ) AS items
        FROM page pg
        JOIN orders fo ON fo.id = pg.id
        ORDER BY pg.created_at DESC
    ';

    RETURN QUERY EXECUTE v_sql USING 
        p_business_id,        -- $1
        p_page_size,          -- $2
        p_search,             -- $3
        p_status,             -- $4
        p_channel,            -- $5
        p_gov,                -- $6
        p_products,           -- $7
        p_page_number,        -- $8
        p_from_date,          -- $9
        p_to_date,            -- $10
        p_payment_status;     -- $11

END;
$$;

-- ---------------------------------------------------------------------------
-- WhatsApp chats list: regenerated from 20261130_whatsapp_chat_list_slim.sql
-- (identical to production). The messages it works on carry only the columns
-- it uses, the text already cut to the 140 characters the list shows.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_chat_list(p_business UUID, p_days INT DEFAULT 60)
RETURNS TABLE (
    customer_phone TEXT, contact_name TEXT, last JSONB,
    waiting INT, unread INT, mine BOOLEAN, last_in_at TIMESTAMPTZ, topic TEXT
)
LANGUAGE sql STABLE SET search_path = public SET work_mem = '8MB' AS $$
    WITH m AS (
        SELECT id, customer_phone, direction, type, left(body, 140) AS body, status, sent_at, sent_by,
               template_name, wa_message_id, contact_name, payload ->> 'event' AS ev
          FROM public.whatsapp_messages
         WHERE business_id = p_business AND type <> 'reaction'
           AND sent_at >= now() - make_interval(days => p_days)
    ),
    last_msg AS (SELECT DISTINCT ON (customer_phone) * FROM m ORDER BY customer_phone, sent_at DESC),
    last_out AS (SELECT customer_phone, max(sent_at) AS at FROM m WHERE direction = 'out' GROUP BY 1),
    last_in  AS (SELECT customer_phone, max(sent_at) AS at FROM m WHERE direction = 'in' GROUP BY 1),
    waiting  AS (
        SELECT m.customer_phone, count(*)::int AS n FROM m LEFT JOIN last_out o USING (customer_phone)
         WHERE m.direction = 'in' AND (o.at IS NULL OR m.sent_at > o.at) GROUP BY 1
    ),
    unread AS (SELECT customer_phone, count(*)::int AS n FROM m WHERE direction = 'in' AND status = 'received' GROUP BY 1),
    mine   AS (SELECT DISTINCT customer_phone FROM m WHERE direction = 'out' AND lower(sent_by) = lower(auth.jwt() ->> 'email')),
    names  AS (SELECT DISTINCT ON (customer_phone) customer_phone, contact_name FROM m WHERE contact_name IS NOT NULL ORDER BY customer_phone, sent_at DESC),
    tpl    AS (
        SELECT DISTINCT ON (customer_phone) customer_phone, template_name, ev
          FROM m WHERE direction = 'out' AND template_name IS NOT NULL ORDER BY customer_phone, sent_at DESC
    )
    SELECT l.customer_phone, n.contact_name,
           jsonb_build_object('id', l.id, 'direction', l.direction, 'type', l.type, 'body', l.body, 'status', l.status,
                              'sent_at', l.sent_at, 'sent_by', l.sent_by, 'customer_phone', l.customer_phone, 'template_name', l.template_name,
                              'wa_message_id', l.wa_message_id),
           COALESCE(w.n, 0), COALESCE(u.n, 0), (mi.customer_phone IS NOT NULL), li.at,
           CASE WHEN t.template_name IN ('order_confirm', 'order_confirm_photo', 'order_confirmation', 'confirmation_reminder') OR t.ev IN ('confirm', 'reminder') THEN 'confirm'
                WHEN t.template_name IN ('delivery_failed', 'delivery_failed_photo', 'order_returning', 'order_returning_photo') OR t.ev IN ('hold', 'returning') THEN 'shipping'
           END
      FROM last_msg l
      LEFT JOIN names n USING (customer_phone)
      LEFT JOIN waiting w USING (customer_phone)
      LEFT JOIN unread u USING (customer_phone)
      LEFT JOIN mine mi USING (customer_phone)
      LEFT JOIN last_in li USING (customer_phone)
      LEFT JOIN tpl t USING (customer_phone)
     ORDER BY l.sent_at DESC
$$;
GRANT EXECUTE ON FUNCTION public.whatsapp_chat_list(UUID, INT) TO authenticated;
