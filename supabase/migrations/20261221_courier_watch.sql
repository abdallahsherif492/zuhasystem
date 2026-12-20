-- Migration: the courier's own word on each stuck shipment, every few minutes
-- Created At: 2026-12-21
--
-- «لم يتم التسليم» (Telegraf's DEX) is the moment a parcel can still be saved:
-- the courier tried today and failed, and nothing has gone back yet. The full
-- sync ran every 30 minutes at best, only while someone had the dashboard
-- open, kept no reason, and filed DEX under Returning — so the customer was
-- told «طلبك راجع» while the parcel was still out.
--
-- A light watcher (src/lib/shipping/courier-watch.ts) now asks Telegraf only
-- for its DEX, HTR and RTS lists every 3 minutes in working hours and keeps,
-- on each order, the courier's status, reason, attempts and redelivery date.

-- ===========================================================================
-- 1. What the courier says, on the order
-- ===========================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS courier_state        TEXT,         -- DEX, HTR, RTS, OTD …
    ADD COLUMN IF NOT EXISTS courier_state_name   TEXT,         -- «لم يتم التسليم»
    ADD COLUMN IF NOT EXISTS courier_reason       TEXT,         -- «العميل لا يرد علي الهاتف»
    ADD COLUMN IF NOT EXISTS courier_attempts     INT,
    ADD COLUMN IF NOT EXISTS courier_redeliver_on DATE,         -- the courier's next delivery day
    ADD COLUMN IF NOT EXISTS courier_agent        TEXT,         -- the last delivery agent's name
    ADD COLUMN IF NOT EXISTS courier_state_at     TIMESTAMPTZ;  -- when we first saw this state/reason

-- DEX now counts as Hold To redeliver, not Returning. Orders that were filed
-- as Returning and already got «طلبك راجع» move to Hold on the next sync; they
-- are not sent «المندوب ماقدرش يوصلك» on top of it. (A skipped row is not sent
-- and does not wake the outbox.)
INSERT INTO public.whatsapp_outbox (business_id, order_id, event, status, detail, processed_at)
SELECT o.business_id, o.id, 'hold', 'skipped', 'told «راجع» already; DEX now counts as Hold (20261221)', now()
FROM public.orders o
JOIN public.whatsapp_outbox w ON w.order_id = o.id AND w.event = 'returning' AND w.status = 'sent'
WHERE lower(btrim(coalesce(o.status, ''))) = 'returning'
ON CONFLICT (order_id, event) DO NOTHING;

-- ===========================================================================
-- 2. When the watcher last ran, per business (the page shows it)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.courier_watch (
    business_id UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
    checked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    ok          BOOLEAN NOT NULL DEFAULT true,
    error       TEXT,
    counts      JSONB
);
ALTER TABLE public.courier_watch ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS courier_watch_read ON public.courier_watch;
CREATE POLICY courier_watch_read ON public.courier_watch FOR SELECT
    USING (public.is_member_of(business_id));

-- ===========================================================================
-- 3. The worklist, with the courier's word and a «لم يتم التسليم» bucket
-- ===========================================================================
DROP FUNCTION IF EXISTS public.get_shipping_issues(UUID, INTEGER);
CREATE FUNCTION public.get_shipping_issues(p_business_id UUID, p_stale_days INTEGER DEFAULT 5)
RETURNS TABLE(
    order_id UUID, reference TEXT, status TEXT, bucket TEXT,
    customer_name TEXT, customer_phone TEXT, governorate TEXT, total_amount NUMERIC,
    courier TEXT, closed_by TEXT, days_stuck INTEGER,
    followup_count BIGINT, last_followup TIMESTAMPTZ, last_outcome TEXT, next_action_at DATE,
    courier_state TEXT, courier_state_name TEXT, courier_reason TEXT, courier_attempts INT,
    courier_redeliver_on DATE, courier_agent TEXT, courier_state_at TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.business_users bu
        WHERE bu.business_id = p_business_id
          AND bu.user_email = auth.jwt() ->> 'email'
    ) THEN
        RAISE EXCEPTION 'not a member of this business';
    END IF;

    RETURN QUERY
    WITH stuck AS (
        SELECT o.*,
               lower(btrim(coalesce(o.status, ''))) AS st,
               GREATEST(0, EXTRACT(DAY FROM now() - COALESCE(o.status_changed_at, o.created_at)))::INT AS age
        FROM public.orders o
        WHERE o.business_id = p_business_id
          AND lower(btrim(coalesce(o.status, ''))) IN ('returning', 'hold to redeliver', 'shipped')
    ),
    latest AS (
        SELECT DISTINCT ON (f.order_id)
               f.order_id, f.created_at, f.outcome, f.next_action_at
        FROM public.shipping_followups f
        WHERE f.business_id = p_business_id
        ORDER BY f.order_id, f.created_at DESC
    ),
    counts AS (
        SELECT f.order_id, COUNT(*) AS c
        FROM public.shipping_followups f
        WHERE f.business_id = p_business_id
        GROUP BY f.order_id
    )
    SELECT
        s.id,
        COALESCE(NULLIF(s.easyorders_id, ''), left(s.id::TEXT, 8)),
        s.status,
        CASE
            -- The courier tried and failed, and nothing has gone back yet.
            WHEN s.courier_state = 'DEX' AND s.st <> 'shipped' THEN 'not_delivered'
            WHEN s.st = 'returning'         THEN 'returning'
            WHEN s.st = 'hold to redeliver' THEN 'hold'
            ELSE 'stale'
        END,
        s.customer_info ->> 'name',
        s.customer_info ->> 'phone',
        s.customer_info ->> 'governorate',
        s.total_amount,
        sc.name,
        s.closed_by,
        s.age,
        COALESCE(c.c, 0),
        l.created_at,
        l.outcome,
        l.next_action_at,
        s.courier_state,
        s.courier_state_name,
        s.courier_reason,
        s.courier_attempts,
        s.courier_redeliver_on,
        s.courier_agent,
        s.courier_state_at
    FROM stuck s
    LEFT JOIN public.shipping_companies sc ON sc.id = s.shipping_company_id
    LEFT JOIN latest l ON l.order_id = s.id
    LEFT JOIN counts c ON c.order_id = s.id
    -- A shipped parcel is only work once it has gone quiet.
    WHERE s.st <> 'shipped' OR s.age >= p_stale_days
    ORDER BY s.age DESC;
END;
$function$;
GRANT EXECUTE ON FUNCTION public.get_shipping_issues(UUID, INTEGER) TO authenticated;

-- ===========================================================================
-- 4. Every 3 minutes, 08:00–23:59 Cairo: ask the app to look
-- ===========================================================================
-- Only when a business has Telegraf switched on; the app does the asking
-- (it holds the courier client) through the same hook as the WhatsApp outbox.
CREATE OR REPLACE FUNCTION public.courier_watch_tick()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE h RECORD;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.businesses b
        WHERE (b.theme_config -> 'integrations' -> 'shipping' -> 'telegraph' ->> 'enabled')::boolean IS TRUE
    ) THEN RETURN; END IF;
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{"courier_watch": true}'::jsonb,
        timeout_milliseconds := 60000
    );
END $$;
REVOKE ALL ON FUNCTION public.courier_watch_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    PERFORM cron.unschedule('courier-watch') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'courier-watch');
    -- UTC: 06–21 is 08:00–23:59 in Cairo.
    PERFORM cron.schedule('courier-watch', '*/3 6-21 * * *', 'SELECT public.courier_watch_tick()');
END $$;
