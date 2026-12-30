-- «قيد التوصيل ومتأخر» and the owners' board on /logistics/issues.
--  1. orders.courier_moved_at: when the courier itself last moved the parcel (its own date, not when we read it), so a
--     parcel that says «قيد التوصيل» for days can be told from one that is really going round.
--  2. courier_events: each time a courier says a parcel was not delivered, or is going back. The order keeps only the
--     last word, and a parcel delivered in the end lost its story. (courier_alerts is for messages: it stops with them.)
--  3. get_shipping_issues: the waybill and the last movement, and a parcel the courier says it gave back to us
--     (Telegraf's RTRN) is no longer «قيد التوصيل».
--  4. get_courier_board: what the owners' board is made of. Owner and super admin only.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS courier_moved_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.courier_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_id    UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    company_id  UUID,
    state       TEXT NOT NULL,          -- DEX, HTR, RTS, RTRN
    state_name  TEXT,
    reason      TEXT,
    attempts    INT,
    agent       TEXT,
    at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courier_events_recent ON public.courier_events (business_id, at DESC);
CREATE INDEX IF NOT EXISTS courier_events_order ON public.courier_events (order_id, at);
ALTER TABLE public.courier_events ENABLE ROW LEVEL SECURITY;
-- Read through get_courier_board only.
REVOKE ALL ON public.courier_events FROM anon, authenticated;
GRANT ALL ON public.courier_events TO service_role;

CREATE OR REPLACE FUNCTION public.note_courier_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
    INSERT INTO public.courier_events (business_id, order_id, company_id, state, state_name, reason, attempts, agent)
    VALUES (NEW.business_id, NEW.id, NEW.shipping_company_id, NEW.courier_state, NEW.courier_state_name, NEW.courier_reason, NEW.courier_attempts, NEW.courier_agent);
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    -- The story of a parcel is never worth its status.
    RAISE WARNING 'courier event %: %', NEW.id, SQLERRM;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.note_courier_event() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_note_courier_event ON public.orders;
CREATE TRIGGER trg_note_courier_event AFTER UPDATE OF courier_state, courier_state_name, courier_reason, courier_attempts ON public.orders
    FOR EACH ROW WHEN (NEW.courier_state IN ('DEX', 'HTR', 'RTS', 'RTRN')
        AND (OLD.courier_state, OLD.courier_reason, OLD.courier_attempts) IS DISTINCT FROM (NEW.courier_state, NEW.courier_reason, NEW.courier_attempts))
    EXECUTE FUNCTION public.note_courier_event();

-- What is known of the past: the alerts' own rows, then the last word on each order. Once only.
INSERT INTO public.courier_events (business_id, order_id, company_id, state, reason, attempts, agent, at)
SELECT a.business_id, a.order_id, o.shipping_company_id, CASE WHEN a.stage = 'back' OR a.try = -1 THEN 'RTS' ELSE 'DEX' END, a.reason, a.attempts, a.agent, a.happened_at
FROM public.courier_alerts a JOIN public.orders o ON o.id = a.order_id
WHERE NOT EXISTS (SELECT 1 FROM public.courier_events);
INSERT INTO public.courier_events (business_id, order_id, company_id, state, state_name, reason, attempts, agent, at)
SELECT o.business_id, o.id, o.shipping_company_id,
       -- Out again, or delivered, with the reason of the try before it still on the order.
       CASE WHEN o.courier_state IN ('DEX', 'HTR', 'RTS', 'RTRN') THEN o.courier_state ELSE 'DEX' END,
       o.courier_state_name, o.courier_reason, o.courier_attempts, o.courier_agent, o.courier_state_at
FROM public.orders o
WHERE o.courier_state_at IS NOT NULL
  AND (o.courier_state IN ('DEX', 'HTR', 'RTS', 'RTRN') OR o.courier_reason IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM public.courier_events e WHERE e.order_id = o.id AND e.at > o.courier_state_at - interval '10 minutes');

-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_shipping_issues(UUID, INTEGER);
CREATE FUNCTION public.get_shipping_issues(p_business_id UUID, p_stale_days INTEGER DEFAULT 3)
RETURNS TABLE(
    order_id UUID, reference TEXT, status TEXT, bucket TEXT,
    customer_name TEXT, customer_phone TEXT, governorate TEXT, total_amount NUMERIC,
    courier TEXT, closed_by TEXT, days_stuck INTEGER,
    followup_count BIGINT, last_followup TIMESTAMPTZ, last_outcome TEXT, next_action_at DATE,
    courier_state TEXT, courier_state_name TEXT, courier_reason TEXT, courier_attempts INT,
    courier_redeliver_on DATE, courier_agent TEXT, courier_state_at TIMESTAMPTZ,
    courier_code TEXT, courier_moved_at TIMESTAMPTZ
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
            -- The courier says it is back with us already.
            WHEN s.courier_state = 'RTRN'   THEN 'returning'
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
        s.courier_state_at,
        s.courier_code,
        s.courier_moved_at
    FROM stuck s
    LEFT JOIN public.shipping_companies sc ON sc.id = s.shipping_company_id
    LEFT JOIN latest l ON l.order_id = s.id
    LEFT JOIN counts c ON c.order_id = s.id
    -- A shipped parcel is only work once it has gone quiet.
    WHERE s.st <> 'shipped' OR s.age >= p_stale_days OR s.courier_state = 'RTRN'
    ORDER BY s.age DESC;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_shipping_issues(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shipping_issues(UUID, INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- The period's shipments by courier and governorate, and one row for each parcel with a problem: in the period, or still
-- open now. The page sorts the reasons (lib/shipping/board.ts), with the same words the couriers' alerts use.
CREATE OR REPLACE FUNCTION public.get_courier_board(p_business_id UUID, p_days INTEGER DEFAULT 14, p_late INTEGER DEFAULT 3)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_from TIMESTAMPTZ; v_out JSONB;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' AND NOT EXISTS (
        SELECT 1 FROM public.business_users bu
        WHERE bu.business_id = p_business_id AND lower(bu.user_email) = lower(auth.jwt() ->> 'email')
          AND lower(replace(btrim(bu.role), '_', ' ')) IN ('owner', 'super admin')
    ) THEN RAISE EXCEPTION 'owners only' USING ERRCODE = 'insufficient_privilege'; END IF;

    -- Not before the first word any courier gave us: earlier parcels have no reasons, and would make every share look small.
    SELECT GREATEST(now() - make_interval(days => LEAST(GREATEST(p_days, 1), 90)), COALESCE(min(e.at), now())) INTO v_from
    FROM public.courier_events e WHERE e.business_id = p_business_id;

    WITH base AS (
        SELECT o.id, o.shipping_company_id AS cid, lower(btrim(o.status)) AS st, o.order_type, o.customer_info ->> 'governorate' AS gov, o.customer_info ->> 'name' AS name,
               GREATEST(COALESCE(o.total_amount, 0) - COALESCE(o.paid_amount, 0), 0) AS due,
               o.courier_state, o.courier_state_name, o.courier_reason, o.courier_attempts, o.courier_agent, o.courier_moved_at, o.courier_state_at,
               COALESCE(o.status_changed_at, o.created_at) AS since, COALESCE(o.courier_sent_at, o.confirmed_at, o.created_at) AS sent
        FROM public.orders o
        WHERE o.business_id = p_business_id AND o.shipping_company_id IS NOT NULL
          AND (o.status IN ('Shipped', 'Hold To redeliver', 'Returning')
               OR (o.created_at > v_from - interval '45 days' AND o.status IN ('Delivered', 'Collected', 'Returned')))
    ),
    ev AS (
        SELECT e.order_id, jsonb_agg(jsonb_build_array(e.at, e.state, COALESCE(e.reason, e.state_name), e.agent) ORDER BY e.at) AS list
        FROM public.courier_events e
        WHERE e.business_id = p_business_id AND e.at > v_from - interval '30 days' GROUP BY 1
    ),
    f AS (
        SELECT DISTINCT ON (x.order_id) x.order_id, x.outcome, x.created_at, count(*) OVER (PARTITION BY x.order_id) AS n
        FROM public.shipping_followups x WHERE x.business_id = p_business_id AND x.created_at > v_from - interval '30 days'
        ORDER BY x.order_id, x.created_at DESC
    ),
    bad AS (
        SELECT b.*, ev.list, f.n, f.outcome, f.created_at AS called
        FROM base b LEFT JOIN ev ON ev.order_id = b.id LEFT JOIN f ON f.order_id = b.id
        WHERE b.st IN ('hold to redeliver', 'returning')
           OR (b.st = 'shipped' AND (b.courier_state = 'RTRN' OR b.since < now() - make_interval(days => p_late)))
           OR (b.sent >= v_from AND (b.st = 'returned' OR ev.list IS NOT NULL))
    )
    SELECT jsonb_build_object(
        'from', v_from, 'late', p_late,
        'couriers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', sc.id, 'name', sc.name)), '[]') FROM public.shipping_companies sc WHERE sc.id IN (SELECT cid FROM base)),
        'places', (SELECT COALESCE(jsonb_agg(jsonb_build_array(p.cid, p.gov, p.n, p.ok, p.back, p.moving)), '[]') FROM (
            SELECT cid, gov, count(*) n, count(*) FILTER (WHERE st IN ('delivered', 'collected')) ok, count(*) FILTER (WHERE st IN ('returned', 'returning')) back, count(*) FILTER (WHERE st = 'shipped') moving
            FROM base WHERE sent >= v_from GROUP BY 1, 2) p),
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', left(id::text, 8), 'c', cid, 'st', st, 'g', gov, 'name', name, 'due', round(due), 'in', sent >= v_from, 'sent', sent, 'since', since, 'moved', courier_moved_at,
            's', courier_state, 'sn', courier_state_name, 'r', courier_reason, 'n', courier_attempts, 'agent', courier_agent, 'calls', COALESCE(n, 0), 'last', outcome, 'called', called, 'ev', COALESCE(list, '[]'))), '[]') FROM bad)
    ) INTO v_out;
    RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION public.get_courier_board(UUID, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_courier_board(UUID, INTEGER, INTEGER) TO authenticated, service_role;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
