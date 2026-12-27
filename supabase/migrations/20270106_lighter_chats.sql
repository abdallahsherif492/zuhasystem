-- ===========================================================================
-- The chats list no longer reads every message (the stop of 26 December 2026)
-- ===========================================================================
-- On 26 December the live database ran out of memory at 16:31 and answered
-- nobody for a quarter of an hour. Its server is small (half a gigabyte), and
-- since the morning the reads that ran past their eight seconds were mostly
-- one: the WhatsApp page's list of chats. For the few chats that changed it
-- read all the 42,000 messages, and asked «is this person in the business?»
-- once for every one of them.
--
-- 1. The question is asked once for each read (my_businesses), not per row.
-- 2. The chats that changed are found by an index of when a message was
--    added or changed.
-- 3. whatsapp_chat_sync reads the messages of the chats it returns, no others.
--
-- What each function returns, and who may see what, stays the same.
-- Safe to run more than once.
-- ===========================================================================

SET lock_timeout = '5s';

-- First, while people still read: building it holds back only what is being saved, for a second or two.
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_changed ON public.whatsapp_messages (business_id, (greatest(created_at, status_at)) DESC);

-- The businesses the person asking belongs to: is_member_of for all of them at once.
CREATE OR REPLACE FUNCTION public.my_businesses()
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT DISTINCT bu.business_id FROM business_users bu
     WHERE bu.business_id IS NOT NULL AND lower(bu.user_email) = lower(auth.jwt() ->> 'email');
$$;
REVOKE ALL ON FUNCTION public.my_businesses() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_businesses() TO authenticated, service_role;

-- p_since: only the chats with a message added or changed since then; without it, the thousand that spoke last.
CREATE OR REPLACE FUNCTION public.whatsapp_chat_sync(p_business UUID, p_since TIMESTAMPTZ DEFAULT NULL, p_days INT DEFAULT 60)
RETURNS JSON LANGUAGE plpgsql STABLE SET search_path TO 'public' SET work_mem TO '8MB' AS $$
DECLARE
    v_from   TIMESTAMPTZ := now() - make_interval(days => p_days);
    v_me     TEXT := lower(auth.jwt() ->> 'email');
    v_phones TEXT[];
    v_days   INT;
    v_rows   JSON;
BEGIN
    IF p_since IS NOT NULL THEN
        SELECT array_agg(DISTINCT customer_phone) INTO v_phones FROM whatsapp_messages
         WHERE business_id = p_business AND greatest(created_at, status_at) >= p_since;
    ELSE
        -- A thousand chats spoke in the last week or two: the older messages are read only when there are fewer.
        FOREACH v_days IN ARRAY ARRAY[7, 21, p_days] LOOP
            CONTINUE WHEN v_days > p_days;
            SELECT array_agg(x.customer_phone) INTO v_phones FROM (
                SELECT customer_phone FROM whatsapp_messages
                 WHERE business_id = p_business AND type <> 'reaction' AND sent_at >= now() - make_interval(days => v_days)
                 GROUP BY customer_phone ORDER BY max(sent_at) DESC LIMIT 1000) x;
            EXIT WHEN cardinality(v_phones) >= 1000;
        END LOOP;
    END IF;

    SELECT json_agg(c) INTO v_rows FROM (
        SELECT p.phone AS customer_phone, n.contact_name,
               (SELECT row_to_json(x) FROM (SELECT l.id, l.direction, l.type, left(l.body, 80) AS body, l.status, l.sent_at) x) AS last,
               w.n AS waiting, a.unread, a.mine, a.last_in_at,
               CASE WHEN t.template_name IN ('order_confirm_v3', 'order_confirm_v2', 'order_confirm', 'order_confirm_photo', 'order_confirmation', 'confirmation_reminder', 'confirmation_reminder_v2') OR t.ev IN ('confirm', 'reminder') THEN 'confirm'
                    WHEN t.template_name IN ('delivery_failed', 'delivery_failed_photo', 'order_returning', 'order_returning_photo') OR t.ev IN ('hold', 'returning') THEN 'shipping'
               END AS topic
          FROM unnest(v_phones) AS p(phone)
          -- The last message.
          CROSS JOIN LATERAL (
              SELECT m.id, m.direction, m.type, m.body, m.status, m.sent_at FROM whatsapp_messages m
               WHERE m.business_id = p_business AND m.customer_phone = p.phone AND m.type <> 'reaction' AND m.sent_at >= v_from
               ORDER BY m.sent_at DESC LIMIT 1) l
          -- When each side last wrote, what nobody opened, and whether I wrote here.
          CROSS JOIN LATERAL (
              SELECT max(m.sent_at) FILTER (WHERE m.direction = 'out' AND m.type <> 'ack') AS last_out_at,
                     max(m.sent_at) FILTER (WHERE m.direction = 'in') AS last_in_at,
                     (count(*) FILTER (WHERE m.direction = 'in' AND m.status = 'received'))::int AS unread,
                     COALESCE(bool_or(m.direction = 'out' AND lower(m.sent_by) = v_me), false) AS mine
                FROM whatsapp_messages m
               WHERE m.business_id = p_business AND m.customer_phone = p.phone AND m.type <> 'reaction' AND m.sent_at >= v_from) a
          -- What the customer wrote since our last message.
          CROSS JOIN LATERAL (
              SELECT count(*)::int AS n FROM whatsapp_messages m
               WHERE m.business_id = p_business AND m.customer_phone = p.phone AND m.type <> 'reaction' AND m.direction = 'in'
                 AND m.sent_at >= v_from AND (a.last_out_at IS NULL OR m.sent_at > a.last_out_at)) w
          LEFT JOIN LATERAL (
              SELECT m.contact_name FROM whatsapp_messages m
               WHERE m.business_id = p_business AND m.customer_phone = p.phone AND m.type <> 'reaction' AND m.sent_at >= v_from AND m.contact_name IS NOT NULL
               ORDER BY m.sent_at DESC LIMIT 1) n ON true
          -- What it is about: our last template.
          LEFT JOIN LATERAL (
              SELECT m.template_name, m.payload ->> 'event' AS ev FROM whatsapp_messages m
               WHERE m.business_id = p_business AND m.customer_phone = p.phone AND m.type <> 'reaction' AND m.sent_at >= v_from
                 AND m.direction = 'out' AND m.template_name IS NOT NULL
               ORDER BY m.sent_at DESC LIMIT 1) t ON true
         ORDER BY l.sent_at DESC
         LIMIT 1000
    ) c;
    RETURN json_build_object('at', now(), 'rows', COALESCE(v_rows, '[]'::json));
END $$;
REVOKE ALL ON FUNCTION public.whatsapp_chat_sync(UUID, TIMESTAMPTZ, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_chat_sync(UUID, TIMESTAMPTZ, INT) TO authenticated, service_role;

-- Same rule on the tables with many rows, worked out once for each read. Only a rule that is exactly the old one is changed.
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT tablename, policyname FROM pg_policies
              WHERE schemaname = 'public' AND cmd = 'SELECT' AND roles = '{authenticated}' AND qual = 'is_member_of(business_id)'
                AND tablename IN ('whatsapp_messages', 'whatsapp_outbox', 'whatsapp_flow_runs', 'whatsapp_team_alerts', 'meta_ad_insights', 'meta_ad_objects')
    LOOP
        EXECUTE format('ALTER POLICY %I ON public.%I USING (business_id = ANY (ARRAY(SELECT my_businesses())))', r.policyname, r.tablename);
    END LOOP;
END $$;

RESET lock_timeout;
NOTIFY pgrst, 'reload schema';
