-- The orders page's «All Except Cairo & Giza» counted New Cairo as another
-- governorate: its orders came up among the rest. New Cairo is Cairo here, as
-- in lib/egypt-places.ts GREATER_CAIRO. The rest of the function is as it was
-- (20261201_disk_io.sql). Safe to run again.
CREATE OR REPLACE FUNCTION public.get_orders_paginated(p_business_id uuid, p_page_number integer DEFAULT 1, p_page_size integer DEFAULT 50, p_search text DEFAULT NULL::text, p_status text[] DEFAULT NULL::text[], p_channel text[] DEFAULT NULL::text[], p_gov text[] DEFAULT NULL::text[], p_products uuid[] DEFAULT NULL::uuid[], p_from_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_export_all boolean DEFAULT false, p_payment_status text[] DEFAULT NULL::text[])
 RETURNS TABLE(total_count bigint, id uuid, created_at timestamp with time zone, status text, total_amount numeric, total_cost numeric, profit numeric, actual_shipping_cost numeric, shipping_cost_estimated boolean, customer_info jsonb, channel text, shipping_cost numeric, tags text[], notes text, payment_status text, paid_amount numeric, items jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET work_mem TO '16MB'
AS $function$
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
                (o.customer_info->>''governorate'' NOT IN (''Cairo'', ''Giza'', ''New Cairo'')) 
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
$function$;
