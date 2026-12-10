-- ===========================================================================
-- WhatsApp chats list: only what changed (Supabase egress, December 2026)
-- ===========================================================================
-- The conversations page read the whole list (whatsapp_chat_list, 1,000
-- chats, ~610 KB) when it opened and again every 3 minutes for everyone with
-- it open: ~670 reads a day, most of the project's egress (the Free plan
-- includes 5 GB a month; 4.57 GB were used by 10 December).
--
-- whatsapp_chat_sync returns the same rows, lighter, with the time it read
-- them: { "at": now(), "rows": [...] }. Given p_since, only the chats with a
-- message added or changed since then (created_at, status_at), worked out in
-- full; the page keeps the rest. A chat marked unread sets status_at too
-- (api/whatsapp/read), so it is seen as changed.
--
-- Each row as whatsapp_chat_list's, with the last message cut to what the
-- list shows: id, direction, type, the first 80 characters, status, sent_at.
-- Safe to run more than once; whatsapp_chat_list stays for older pages.
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.whatsapp_chat_sync(p_business UUID, p_since TIMESTAMPTZ DEFAULT NULL, p_days INT DEFAULT 60)
RETURNS JSON
LANGUAGE sql STABLE SET search_path = public SET work_mem = '8MB' AS $$
    WITH changed AS (
        SELECT DISTINCT customer_phone FROM public.whatsapp_messages
         WHERE p_since IS NOT NULL AND business_id = p_business
           AND greatest(created_at, status_at) >= p_since
    ),
    m AS (
        SELECT id, customer_phone, direction, type, left(body, 80) AS body, status, sent_at, sent_by,
               template_name, contact_name, payload ->> 'event' AS ev
          FROM public.whatsapp_messages
         WHERE business_id = p_business AND type <> 'reaction'
           AND sent_at >= now() - make_interval(days => p_days)
           AND (p_since IS NULL OR customer_phone IN (SELECT customer_phone FROM changed))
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
    ),
    chat AS (
        SELECT l.customer_phone, n.contact_name,
               (SELECT row_to_json(x) FROM (SELECT l.id, l.direction, l.type, l.body, l.status, l.sent_at) x) AS last,
               COALESCE(w.n, 0) AS waiting, COALESCE(u.n, 0) AS unread, (mi.customer_phone IS NOT NULL) AS mine, li.at AS last_in_at,
               CASE WHEN t.template_name IN ('order_confirm_v3', 'order_confirm_v2', 'order_confirm', 'order_confirm_photo', 'order_confirmation', 'confirmation_reminder', 'confirmation_reminder_v2') OR t.ev IN ('confirm', 'reminder') THEN 'confirm'
                    WHEN t.template_name IN ('delivery_failed', 'delivery_failed_photo', 'order_returning', 'order_returning_photo') OR t.ev IN ('hold', 'returning') THEN 'shipping'
               END AS topic
          FROM last_msg l
          LEFT JOIN names n USING (customer_phone)
          LEFT JOIN waiting w USING (customer_phone)
          LEFT JOIN unread u USING (customer_phone)
          LEFT JOIN mine mi USING (customer_phone)
          LEFT JOIN last_in li USING (customer_phone)
          LEFT JOIN tpl t USING (customer_phone)
         ORDER BY l.sent_at DESC
         LIMIT 1000
    )
    SELECT json_build_object('at', now(), 'rows', COALESCE((SELECT json_agg(c) FROM chat c), '[]'::json));
$$;
GRANT EXECUTE ON FUNCTION public.whatsapp_chat_sync(UUID, TIMESTAMPTZ, INT) TO authenticated;
