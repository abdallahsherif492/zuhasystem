-- The offer after a confirmation asks which products are bought together with
-- the order's. The server read up to 800 order lines, then every line of
-- those orders (about 55 KB each time, some 55 times a day), to count a
-- handful of products. Now the database counts them and sends the counts.
--
-- The same orders (since p_since, not cancelled) counted the same way: each
-- line of another product in an order that has one of p_products.
--
-- Safe to run again. The server reads as before until this is run.
-- Undo: DROP FUNCTION public.products_bought_with(uuid, uuid[], timestamptz);

CREATE OR REPLACE FUNCTION public.products_bought_with(p_business uuid, p_products uuid[], p_since timestamptz)
RETURNS TABLE (product_id uuid, n bigint)
LANGUAGE sql STABLE
SET search_path = public
AS $$
    WITH theirs AS (
        SELECT DISTINCT i.order_id
        FROM order_items i
        JOIN variants v ON v.id = i.variant_id
        JOIN orders o ON o.id = i.order_id
        WHERE v.product_id = ANY (p_products)
          AND i.business_id = p_business
          AND o.created_at >= p_since
          AND coalesce(o.status, '') !~* 'cancel'
    )
    SELECT v.product_id, count(*)
    FROM theirs t
    JOIN order_items i ON i.order_id = t.order_id
    JOIN variants v ON v.id = i.variant_id
    WHERE v.product_id IS NOT NULL
      AND v.product_id <> ALL (p_products)
    GROUP BY v.product_id;
$$;

REVOKE ALL ON FUNCTION public.products_bought_with(uuid, uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.products_bought_with(uuid, uuid[], timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
