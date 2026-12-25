-- Migration: one engine for everything that is said about confirming (lib/whatsapp/confirm-map.ts, confirm-flow.ts, cancel-flow.ts)
-- Created At: 2026-12-25
--
-- Four things talked to a customer about the same order, each on its own: the steps, the rules of «الأتمتة», the
-- deposit, and the offers. So a deposit was asked for after the order was confirmed, an offer went out while the
-- address was still missing, and a cancellation written in words was never read. Now one row an order says where it
-- stands, whoever moved it, and nothing goes out that the row does not allow.
--
-- New places an order can stand in:
--   later    put off: we write again on `resume_at`
--   cancel   «تحب نلغي الطلب؟»; `back_to` is the step it was asked at
--   pull     cancelled by the customer while in the warehouse: waits for its paper to be taken out
--   fee      cancelled by the customer when it was already on its way: who pays the shipping, and how
--
-- Run before the code that uses it is deployed. The code running now is not touched by it.

SET lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The row
-- ---------------------------------------------------------------------------

ALTER TABLE public.whatsapp_confirm_flow
    -- What they wrote last that only a person can answer, as written; shown on the order's card.
    ADD COLUMN IF NOT EXISTS said         TEXT,
    ADD COLUMN IF NOT EXISTS said_at      TIMESTAMPTZ,
    -- «وصلنا كلامك» was sent: not again for a few hours.
    ADD COLUMN IF NOT EXISTS acked_at     TIMESTAMPTZ,
    -- Why the deposit was explained: the second refusal goes to a person.
    ADD COLUMN IF NOT EXISTS explained_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resume_at    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS back_to      TEXT,
    ADD COLUMN IF NOT EXISTS fee_amount   NUMERIC,
    ADD COLUMN IF NOT EXISTS fee_way      TEXT,
    -- How many times the warehouse was reminded.
    ADD COLUMN IF NOT EXISTS reminders    INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.whatsapp_confirm_flow DROP CONSTRAINT IF EXISTS whatsapp_confirm_flow_step_check;
ALTER TABLE public.whatsapp_confirm_flow ADD CONSTRAINT whatsapp_confirm_flow_step_check CHECK (step IN
    ('twin', 'twin_pick', 'order', 'deposit', 'address', 'contact', 'edit', 'time', 'after', 'later', 'cancel', 'pull', 'fee', 'review', 'person', 'done'));
ALTER TABLE public.whatsapp_confirm_flow DROP CONSTRAINT IF EXISTS whatsapp_confirm_flow_fee_way_check;
ALTER TABLE public.whatsapp_confirm_flow ADD CONSTRAINT whatsapp_confirm_flow_fee_way_check CHECK (fee_way IS NULL OR fee_way IN ('transfer', 'courier', 'takes', 'covered'));

-- The hourly run reads the rows that are still open, by step.
CREATE INDEX IF NOT EXISTS idx_whatsapp_confirm_flow_steps
    ON public.whatsapp_confirm_flow (step, asked_at) WHERE step <> 'done';

-- The shipping of a parcel they refused, transferred by the customer: reviewed like a deposit.
ALTER TABLE public.whatsapp_prepay DROP CONSTRAINT IF EXISTS whatsapp_prepay_kind_check;
ALTER TABLE public.whatsapp_prepay ADD CONSTRAINT whatsapp_prepay_kind_check CHECK (kind IN ('prepay', 'deposit', 'shipping'));

-- ---------------------------------------------------------------------------
-- Whoever moves the order, its row follows
-- ---------------------------------------------------------------------------

-- A moderator who confirmed or cancelled an order left its row where it was: the customer's next «تمام» was taken as
-- an answer to a question nobody was asking any more, and an offer followed. The engine moves its own row before it
-- moves the order, so what it did is never undone here.
CREATE OR REPLACE FUNCTION public.whatsapp_flow_follows_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_new TEXT := lower(btrim(COALESCE(NEW.status, '')));
    v_old TEXT := lower(btrim(COALESCE(OLD.status, '')));
BEGIN
    IF v_new = v_old THEN RETURN NEW; END IF;
    IF v_new IN ('cancelled', 'canceled') THEN
        -- «cancelled» alone is the engine's own word for one the customer cancelled: only those can be brought back by them.
        UPDATE whatsapp_confirm_flow SET step = 'done', result = 'cancelled_by_hand', done_at = now(), updated_at = clock_timestamp()
         WHERE order_id = NEW.id AND step <> 'done';
    ELSIF v_old = 'waiting' THEN
        -- Confirmed by hand. «after» (only the time is missing), and what is being cancelled, stay open.
        UPDATE whatsapp_confirm_flow SET step = 'done', result = 'confirmed', done_at = now(), updated_at = clock_timestamp()
         WHERE order_id = NEW.id AND step IN ('twin', 'twin_pick', 'order', 'deposit', 'address', 'contact', 'edit', 'time', 'later', 'review', 'person');
    ELSIF v_new IN ('delivered', 'collected', 'returned') THEN
        UPDATE whatsapp_confirm_flow SET step = 'done', done_at = COALESCE(done_at, now()), updated_at = clock_timestamp()
         WHERE order_id = NEW.id AND step <> 'done';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_whatsapp_flow_follows_order ON public.orders;
CREATE TRIGGER trg_whatsapp_flow_follows_order AFTER UPDATE OF status ON public.orders
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.whatsapp_flow_follows_order();

-- The rows left behind until today: closed the same way.
UPDATE public.whatsapp_confirm_flow f SET step = 'done', result = 'cancelled_by_hand', done_at = COALESCE(f.done_at, now()), updated_at = now()
  FROM public.orders o WHERE o.id = f.order_id AND f.step <> 'done' AND lower(btrim(o.status)) IN ('cancelled', 'canceled');
UPDATE public.whatsapp_confirm_flow f SET step = 'done', result = COALESCE(f.result, 'confirmed'), done_at = COALESCE(f.done_at, now()), updated_at = now()
  FROM public.orders o WHERE o.id = f.order_id AND f.step NOT IN ('done', 'after') AND lower(btrim(o.status)) NOT IN ('waiting', 'cancelled', 'canceled');

-- ---------------------------------------------------------------------------
-- The deposit: a customer who takes only half of their parcels
-- ---------------------------------------------------------------------------

-- As 20261229, and one more reason, off unless switched on (deposit_rule.moderate_rate): EasyOrders rates them
-- «moderate». 40% of those orders came back (20 Oct to 12 Dec 2026), more than the «low» ones.
CREATE OR REPLACE FUNCTION public.deposit_need(p_business UUID, p_order UUID, p_info JSONB, p_type TEXT DEFAULT 'new', p_shipping NUMERIC DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
    v_theme  JSONB;
    v_rule   JSONB;
    v_days   NUMERIC;
    v_reason TEXT;
    v_amount NUMERIC;
    v_gov    TEXT := p_info ->> 'governorate';
    h        RECORD;
BEGIN
    IF NOT is_member_of(p_business) OR COALESCE(p_type, 'new') NOT IN ('new', 'missed') THEN RETURN NULL; END IF;
    SELECT theme_config INTO v_theme FROM businesses WHERE id = p_business;
    v_rule := v_theme -> 'whatsapp' -> 'deposit_rule';
    IF COALESCE(v_rule ->> 'enabled', 'false') <> 'true' THEN RETURN NULL; END IF;

    IF COALESCE(v_rule ->> 'low_rate', 'true') = 'true' AND p_info ->> 'delivery_rate' = 'low' THEN
        v_reason := 'low_rate';
    ELSIF COALESCE(v_rule ->> 'moderate_rate', 'false') = 'true' AND p_info ->> 'delivery_rate' = 'moderate' THEN
        v_reason := 'moderate_rate';
    END IF;
    v_days := COALESCE(NULLIF(v_rule ->> 'road_days', '')::numeric, 5);
    SELECT * INTO h FROM (
        SELECT o.ref,
               CASE WHEN o.status = 'returned' AND COALESCE(v_rule ->> 'returned', 'true') = 'true' THEN 'returned'
                    WHEN o.status = 'returning' AND COALESCE(v_rule ->> 'returning', 'true') = 'true' THEN 'returning'
                    WHEN o.status IN ('shipped', 'hold to redeliver') AND v_days > 0
                         AND now() - CASE WHEN o.status = 'shipped' THEN COALESCE(o.status_changed_at, o.confirmed_at, o.created_at)
                                          ELSE COALESCE(o.confirmed_at, o.created_at) END >= v_days * interval '1 day' THEN 'on_road'
               END AS reason,
               floor(extract(epoch FROM now() - COALESCE(o.status_changed_at, o.created_at)) / 86400)::int AS days,
               o.created_at
        FROM customer_orders(p_business, ARRAY[p_info ->> 'phone', p_info ->> 'phone2'], p_order) o
    ) x WHERE x.reason IS NOT NULL
    ORDER BY (x.reason = 'returned') DESC, (x.reason = 'returning') DESC, x.created_at DESC LIMIT 1;
    IF FOUND THEN v_reason := COALESCE(v_reason, h.reason); END IF;
    IF v_reason IS NULL THEN RETURN NULL; END IF;

    v_amount := NULLIF(GREATEST(COALESCE(p_shipping, 0), 0), 0);
    IF v_amount IS NULL THEN
        v_amount := COALESCE(NULLIF(v_theme -> 'customer_shipping' ->> v_gov, '')::numeric,
                             CASE WHEN v_gov = 'New Cairo' THEN NULLIF(v_theme -> 'customer_shipping' ->> 'Cairo', '')::numeric END);
    END IF;
    IF COALESCE(v_amount, 0) <= 0 THEN v_amount := COALESCE(NULLIF(v_theme -> 'whatsapp' ->> 'deposit_amount', '')::numeric, 50); END IF;
    RETURN jsonb_build_object('reason', v_reason, 'amount', round(v_amount), 'ref', h.ref, 'days', h.days);
END $$;

-- ---------------------------------------------------------------------------
-- «وصلنا كلامك» is not a reply: the chat still waits for one
-- ---------------------------------------------------------------------------

-- Those messages are kept with the type «ack». The three functions that say who waits for a reply step over them.
DO $$
DECLARE
    f RECORD; v_src TEXT; v_new TEXT;
BEGIN
    FOR f IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname IN ('whatsapp_chat_list', 'whatsapp_chat_sync', 'whatsapp_waiting_count')
    LOOP
        v_src := pg_get_functiondef(f.oid);
        IF v_src LIKE '%''ack''%' THEN CONTINUE; END IF;
        v_new := CASE WHEN f.proname = 'whatsapp_waiting_count'
            THEN replace(v_src, 'type <> ''reaction''', 'type NOT IN (''reaction'', ''ack'')')
            ELSE replace(v_src, 'FROM m WHERE direction = ''out'' GROUP BY 1', 'FROM m WHERE direction = ''out'' AND type <> ''ack'' GROUP BY 1') END;
        IF v_new = v_src THEN RAISE EXCEPTION '% is not as expected: the ack line was not added', f.proname; END IF;
        EXECUTE v_new;
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- The numbers on the map (the page «خريطة التأكيد»)
-- ---------------------------------------------------------------------------

-- `now`: how many orders stand at each step, since when the oldest, and the six that have waited longest. `days`: what
-- became of the orders whose confirmation started since p_since. `offers`: how many of them got the offer. `phone`: the
-- store's own number, as written in the messages.
CREATE OR REPLACE FUNCTION public.whatsapp_confirm_map(p_business UUID, p_since TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT CASE WHEN NOT is_member_of(p_business) THEN NULL ELSE jsonb_build_object(
        'phone', (SELECT display_phone FROM whatsapp_accounts WHERE business_id = p_business ORDER BY connected_at DESC LIMIT 1),
        'now', (SELECT COALESCE(jsonb_object_agg(y.step, jsonb_build_object('n', y.n, 'oldest', y.oldest, 'orders', y.orders)), '{}'::jsonb) FROM (
            SELECT x.step, count(*) AS n, min(x.since) AS oldest,
                   jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'name', x.name, 'phone', x.phone, 'waiting', x.waiting, 'since', x.since) ORDER BY x.since) FILTER (WHERE x.nth <= 6) AS orders
              FROM (SELECT s.*, row_number() OVER (PARTITION BY s.step ORDER BY s.since) AS nth FROM (
                    SELECT f.step, o.id, COALESCE(o.ref_code, left(o.id::text, 8)) AS ref, o.customer_info ->> 'name' AS name, f.customer_phone AS phone, lower(o.status) = 'waiting' AS waiting,
                           CASE WHEN f.step = 'person' THEN COALESCE(f.said_at, f.updated_at) ELSE COALESCE(f.asked_at, f.updated_at) END AS since
                      FROM whatsapp_confirm_flow f JOIN orders o ON o.id = f.order_id
                     WHERE f.business_id = p_business AND f.step <> 'done'
                       AND (lower(o.status) = 'waiting' OR f.step IN ('after', 'cancel', 'pull', 'fee', 'later', 'person'))) s) x
             GROUP BY x.step) y),
        'days', (SELECT jsonb_build_object(
            'sent', count(*),
            'answered', count(*) FILTER (WHERE f.order_ok_at IS NOT NULL OR f.address_at IS NOT NULL OR f.twin_answer IS NOT NULL OR f.said_at IS NOT NULL OR f.step NOT IN ('order', 'address', 'twin') ),
            'order_ok', count(*) FILTER (WHERE f.order_ok_at IS NOT NULL),
            'contact_ok', count(*) FILTER (WHERE f.contact_ok_at IS NOT NULL),
            'timed', count(*) FILTER (WHERE f.delivery_time IS NOT NULL),
            'confirmed', count(*) FILTER (WHERE f.result = 'confirmed'),
            'confirmed_alone', count(*) FILTER (WHERE f.result = 'confirmed' AND o.confirmed_by = 'whatsapp-auto'),
            'cancelled', count(*) FILTER (WHERE lower(o.status) = 'cancelled'),
            'cancelled_by_them', count(*) FILTER (WHERE lower(o.status) = 'cancelled' AND o.cancelled_by = 'whatsapp-auto' AND o.cancel_reason IS DISTINCT FROM 'no_answer'),
            'cancelled_silent', count(*) FILTER (WHERE lower(o.status) = 'cancelled' AND o.cancelled_by = 'whatsapp-auto' AND o.cancel_reason = 'no_answer'),
            'review', count(*) FILTER (WHERE f.step IN ('review', 'person')),
            'address_asked', count(*) FILTER (WHERE f.asks > 0),
            'address_given', count(*) FILTER (WHERE f.address_at IS NOT NULL),
            'twins', count(*) FILTER (WHERE f.twin_of IS NOT NULL),
            'merged', count(*) FILTER (WHERE f.twin_answer = 'merge'),
            'twin_cancelled', count(*) FILTER (WHERE f.twin_answer IN ('cancel_one', 'cancel_both')),
            'deposit_asked', count(*) FILTER (WHERE f.deposit_reason IS NOT NULL),
            'deposit_paid', count(*) FILTER (WHERE f.deposit_state IN ('proof', 'paid')))
            FROM whatsapp_confirm_flow f JOIN orders o ON o.id = f.order_id WHERE f.business_id = p_business AND f.created_at >= p_since),
        'offers', (SELECT count(DISTINCT m.order_id) FROM whatsapp_messages m
             WHERE m.business_id = p_business AND m.direction = 'out' AND m.sent_at >= p_since AND m.type = 'interactive' AND m.payload ->> 'kind' = 'upsell')
    ) END
$$;

-- ---------------------------------------------------------------------------
-- One of the customer's details, changed by the team (lib/orders/customer-info.ts)
-- ---------------------------------------------------------------------------
-- Only what is given: the rest stays as it is now, with what the customer has sent since the page was opened. As the
-- person who calls it: the policies on orders decide.
CREATE OR REPLACE FUNCTION public.order_info_set(p_order UUID, p_patch JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $$
BEGIN
    UPDATE orders SET customer_info = COALESCE(customer_info, '{}'::jsonb) || p_patch WHERE id = p_order;
    RETURN FOUND;
END $$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.whatsapp_flow_follows_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deposit_need(UUID, UUID, JSONB, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deposit_need(UUID, UUID, JSONB, TEXT, NUMERIC) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.order_info_set(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_info_set(UUID, JSONB) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.whatsapp_confirm_map(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_confirm_map(UUID, TIMESTAMPTZ) TO authenticated, service_role;

-- The laptop's copy follows new tables and triggers.
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
