-- «رجّعهم ويتينج»: orders that were confirmed go back to the confirmations page, from Logistics, the orders page or the
-- order itself (the item ran out, the customer asked to wait).
--
-- Only an order still with us: one that has a waybill, or that left, stays where it is and the page says so. Everything the
-- status moves follows by the triggers there already (stock comes back when it had been taken, the confirmation is taken
-- off, a cancellation is cleared). The mark `back-to-waiting` keeps an order that did not come from a store on the
-- confirmations page, and keeps it from being cancelled for not answering: it had been confirmed once.
-- SECURITY INVOKER: whoever may not change the order does not change it here either. Safe to run twice.

CREATE OR REPLACE FUNCTION public.orders_back_to_waiting(p_business_id UUID, p_ids UUID[], p_note TEXT DEFAULT NULL)
RETURNS TABLE (id UUID, was TEXT, customer TEXT)
LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
    WITH there AS (
        SELECT o.id, o.status, o.customer_info ->> 'name' AS customer FROM orders o
         WHERE o.business_id = p_business_id AND o.id = ANY (p_ids)
           AND lower(btrim(COALESCE(o.status, ''))) IN ('pending', 'processing', 'prepared', 'unavailable', 'cancelled', 'canceled')
           AND COALESCE(o.courier_code, '') = '' AND o.settlement_id IS NULL
           FOR UPDATE
    )
    UPDATE orders o
       SET status = 'Waiting', next_attempt_at = NULL,
           last_attempt_note = COALESCE(NULLIF(left(btrim(p_note), 200), ''), o.last_attempt_note),
           tags = CASE WHEN 'back-to-waiting' = ANY (COALESCE(o.tags, '{}')) THEN o.tags ELSE array_append(COALESCE(o.tags, '{}'), 'back-to-waiting') END
      FROM there t WHERE o.id = t.id
    RETURNING o.id, t.status, t.customer;
$$;
REVOKE ALL ON FUNCTION public.orders_back_to_waiting(UUID, UUID[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_back_to_waiting(UUID, UUID[], TEXT) TO authenticated, service_role;
