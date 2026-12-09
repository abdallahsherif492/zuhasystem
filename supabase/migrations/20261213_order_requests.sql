-- Migration: return / exchange requests («طلبات الاسترجاع»)
-- Created At: 2026-12-09
--
-- A moderator asks, from a delivered order (the orders page or the customer's
-- WhatsApp chat), for one of:
--   return          the customer sends pieces back and gets her money back
--   exchange        pieces go back and others come instead
--   complete        a piece missing from the parcel is sent now
--   refund_missing  the money for a missing piece is sent to her now
-- The owner (or super admin) accepts or rejects it, and both sides talk about
-- it on the request like a ticket. Accepting makes a new order whose ref is the
-- original's with «re-» (re-6d8ba1b2, re-6d8ba1b2-2 for a second one): a return
-- goes straight to the courier (Telegraph's API), an exchange or a completion is
-- printed for the warehouse, a missing piece's refund is closed at once with the
-- transfer booked in a treasury. The app does the work (api/order-requests);
-- this file holds the data.
--
-- Also:
--   * orders.ref_code / request_id / parent_order_id / incoming_by_hand.
--     A request's order holds the pieces coming back as negative lines. Before
--     this, the stock triggers put those back on the shelf the moment the order
--     was Shipped (with the customer still holding them). With incoming_by_hand
--     the triggers leave negative lines alone and the app adds them when the
--     parcel is received and checked («وصلنا المرتجع»).
--   * order_type gains 'completion' and 'refund' (if a check constrains it).
--   * commission_board: a return received takes the pieces' value off the sales
--     the moderator who confirmed the original order is paid on.
--   * a private storage bucket for the pictures and videos (25 MB a file);
--     the app deletes them 60 days after the request is closed.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Orders
-- ---------------------------------------------------------------------------
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS ref_code TEXT,
    ADD COLUMN IF NOT EXISTS request_id UUID,
    ADD COLUMN IF NOT EXISTS parent_order_id UUID,
    ADD COLUMN IF NOT EXISTS incoming_by_hand BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS orders_ref_code_key ON public.orders (business_id, lower(ref_code)) WHERE ref_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_parent_order_idx ON public.orders (parent_order_id) WHERE parent_order_id IS NOT NULL;

COMMENT ON COLUMN public.orders.ref_code IS 'The order''s number when it is not id[0:8]: re-<original> for an order made from a return/exchange request. Printed on the waybill and sent to the courier.';
COMMENT ON COLUMN public.orders.incoming_by_hand IS 'Negative lines (pieces coming back) are not moved by the stock triggers; the app restocks them when the parcel is received.';

-- order_type: whatever it allows, plus 'completion' and 'refund'.
DO $$
DECLARE r RECORD; v_expr TEXT;
BEGIN
    FOR r IN SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
              WHERE conrelid = 'public.orders'::regclass AND contype = 'c'
                AND pg_get_constraintdef(oid) ILIKE '%order_type%'
                AND pg_get_constraintdef(oid) NOT ILIKE '%completion%'
    LOOP
        v_expr := regexp_replace(r.def, '^CHECK \((.*)\)( NOT VALID)?$', '\1');
        EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT %I', r.conname);
        EXECUTE format('ALTER TABLE public.orders ADD CONSTRAINT %I CHECK ((%s) OR order_type IN (%L, %L)) NOT VALID',
                       r.conname, v_expr, 'completion', 'refund');
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. The stock triggers leave a request's incoming lines alone
-- ---------------------------------------------------------------------------
-- As 20260730_optional_restock_on_return.sql, with «AND (quantity > 0 OR NOT
-- incoming_by_hand)» on both loops.
CREATE OR REPLACE FUNCTION public.sync_order_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_target_out BOOLEAN;
    v_was_out    BOOLEAN;
    v_by_hand    BOOLEAN := COALESCE(NEW.incoming_by_hand, false);
    rec          RECORD;
BEGIN
    v_target_out := public.is_stock_out(NEW.status);
    v_was_out    := CASE WHEN TG_OP = 'INSERT' THEN false
                         ELSE COALESCE(OLD.stock_deducted, false) END;

    IF v_target_out = v_was_out THEN
        NEW.stock_deducted := v_was_out;
        RETURN NEW;
    END IF;

    IF v_target_out THEN
        FOR rec IN
            SELECT variant_id, quantity FROM public.order_items
            WHERE order_id = NEW.id AND variant_id IS NOT NULL
              AND (quantity > 0 OR NOT v_by_hand)
        LOOP
            UPDATE public.variants SET stock_qty = stock_qty - rec.quantity
            WHERE id = rec.variant_id;
            INSERT INTO public.inventory_transactions
                (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
            VALUES (NEW.business_id, rec.variant_id, -rec.quantity, 'sale', NEW.id,
                    'Auto: status → ' || NEW.status);
        END LOOP;
        NEW.stock_deducted := true;
        RETURN NEW;
    END IF;

    IF NOT COALESCE(NEW.restock_on_return, true) THEN
        NEW.stock_deducted := true;
        RETURN NEW;
    END IF;

    FOR rec IN
        SELECT variant_id, quantity FROM public.order_items
        WHERE order_id = NEW.id AND variant_id IS NOT NULL
          AND (quantity > 0 OR NOT v_by_hand)
    LOOP
        UPDATE public.variants SET stock_qty = stock_qty + rec.quantity
        WHERE id = rec.variant_id;
        INSERT INTO public.inventory_transactions
            (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
        VALUES (NEW.business_id, rec.variant_id, rec.quantity, 'return', NEW.id,
                'Auto: status → ' || NEW.status);
    END LOOP;
    NEW.stock_deducted := false;

    RETURN NEW;
END;
$$;

-- As 20260730_inventory_ledger.sql, skipping a negative line of such an order.
CREATE OR REPLACE FUNCTION public.sync_order_item_stock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deducted BOOLEAN;
    v_biz      UUID;
    v_by_hand  BOOLEAN;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT stock_deducted, business_id, incoming_by_hand INTO v_deducted, v_biz, v_by_hand
        FROM public.orders WHERE id = NEW.order_id;
        IF COALESCE(v_deducted, false) AND NEW.variant_id IS NOT NULL
           AND (NEW.quantity > 0 OR NOT COALESCE(v_by_hand, false)) THEN
            UPDATE public.variants SET stock_qty = stock_qty - NEW.quantity WHERE id = NEW.variant_id;
            INSERT INTO public.inventory_transactions
                (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
            VALUES (v_biz, NEW.variant_id, -NEW.quantity, 'sale', NEW.order_id,
                    'Auto: line added to shipped order');
        END IF;
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        SELECT stock_deducted, business_id, incoming_by_hand INTO v_deducted, v_biz, v_by_hand
        FROM public.orders WHERE id = OLD.order_id;
        IF COALESCE(v_deducted, false) AND OLD.variant_id IS NOT NULL
           AND (OLD.quantity > 0 OR NOT COALESCE(v_by_hand, false)) THEN
            UPDATE public.variants SET stock_qty = stock_qty + OLD.quantity WHERE id = OLD.variant_id;
            INSERT INTO public.inventory_transactions
                (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
            VALUES (v_biz, OLD.variant_id, OLD.quantity, 'return', OLD.order_id,
                    'Auto: line removed from shipped order');
        END IF;
        RETURN OLD;

    ELSE  -- UPDATE
        SELECT stock_deducted, business_id, incoming_by_hand INTO v_deducted, v_biz, v_by_hand
        FROM public.orders WHERE id = NEW.order_id;
        IF NOT COALESCE(v_deducted, false) THEN
            RETURN NEW;
        END IF;
        IF COALESCE(v_by_hand, false) AND (OLD.quantity < 0 OR NEW.quantity < 0) THEN
            RETURN NEW; -- an incoming line: restocked by hand on arrival
        END IF;

        IF OLD.variant_id IS DISTINCT FROM NEW.variant_id THEN
            IF OLD.variant_id IS NOT NULL THEN
                UPDATE public.variants SET stock_qty = stock_qty + OLD.quantity WHERE id = OLD.variant_id;
                INSERT INTO public.inventory_transactions
                    (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
                VALUES (v_biz, OLD.variant_id, OLD.quantity, 'return', NEW.order_id, 'Auto: line variant changed');
            END IF;
            IF NEW.variant_id IS NOT NULL THEN
                UPDATE public.variants SET stock_qty = stock_qty - NEW.quantity WHERE id = NEW.variant_id;
                INSERT INTO public.inventory_transactions
                    (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
                VALUES (v_biz, NEW.variant_id, -NEW.quantity, 'sale', NEW.order_id, 'Auto: line variant changed');
            END IF;
        ELSIF OLD.quantity IS DISTINCT FROM NEW.quantity AND NEW.variant_id IS NOT NULL THEN
            UPDATE public.variants SET stock_qty = stock_qty - (NEW.quantity - OLD.quantity) WHERE id = NEW.variant_id;
            INSERT INTO public.inventory_transactions
                (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
            VALUES (v_biz, NEW.variant_id, -(NEW.quantity - OLD.quantity), 'adjust', NEW.order_id,
                    'Auto: line quantity changed on shipped order');
        END IF;
        RETURN NEW;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Requests, their conversation, and who read what
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_requests (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id     UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_id        UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('return', 'exchange', 'complete', 'refund_missing')),
    status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected', 'done')),
    -- The original order's pieces this is about: [{order_item_id, variant_id, name, qty, price, cost}]
    items           JSONB NOT NULL DEFAULT '[]'::jsonb,
    -- For an exchange, what she gets instead: [{variant_id, name, qty, price, cost}]
    replacement     JSONB NOT NULL DEFAULT '[]'::jsonb,
    -- Σ qty × price of `items` at what she paid for them (the order's discount shared out)
    items_value     NUMERIC NOT NULL DEFAULT 0,
    details         TEXT,
    -- [{type: 'image'|'video', path?: storage path, wa_media_id?: from her chat, mime?, size?}]
    media           JSONB NOT NULL DEFAULT '[]'::jsonb,
    wallet          TEXT,
    customer_name   TEXT,
    customer_phone  TEXT,
    delivered_at    TIMESTAMPTZ,
    created_by      TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by      TEXT,
    decided_at      TIMESTAMPTZ,
    -- {shipping_payer, shipping_fee, refund_method, refund_amount, collect, still_have, note, message, sent_via}
    decision        JSONB,
    new_order_id    UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    courier_code    TEXT,
    courier_error   TEXT,
    -- Still to transfer to her (refund by transfer, after the parcel is back)
    refund_due      NUMERIC,
    refunded_at     TIMESTAMPTZ,
    refund_treasury TEXT,
    received_at     TIMESTAMPTZ,
    received_by     TEXT,
    received_intact BOOLEAN,
    closed_at       TIMESTAMPTZ,
    media_purged_at TIMESTAMPTZ,
    -- Whoever wrote in it (the creator first), for the unread counts
    participants    TEXT[] NOT NULL DEFAULT '{}',
    last_message_at TIMESTAMPTZ,
    last_message_by TEXT
);

-- One open request per order at a time.
CREATE UNIQUE INDEX IF NOT EXISTS order_requests_one_open ON public.order_requests (order_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS order_requests_business_idx ON public.order_requests (business_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS order_requests_order_idx ON public.order_requests (order_id);

CREATE TABLE IF NOT EXISTS public.order_request_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    request_id  UUID NOT NULL REFERENCES public.order_requests(id) ON DELETE CASCADE,
    author      TEXT NOT NULL,
    -- 'message': a person wrote it; 'event': what happened (accepted, received, refunded)
    kind        TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'event')),
    body        TEXT,
    media       JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_request_messages_request_idx ON public.order_request_messages (request_id, created_at);

CREATE TABLE IF NOT EXISTS public.order_request_reads (
    request_id  UUID NOT NULL REFERENCES public.order_requests(id) ON DELETE CASCADE,
    user_email  TEXT NOT NULL,
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    read_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, user_email)
);

-- A new request is news for the owners; a message is news for everyone else in it.
CREATE OR REPLACE FUNCTION public.order_request_touch()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_TABLE_NAME = 'order_requests' THEN
        NEW.created_by := lower(NEW.created_by);
        NEW.participants := ARRAY[NEW.created_by];
        NEW.last_message_at := COALESCE(NEW.last_message_at, NEW.created_at, now());
        NEW.last_message_by := COALESCE(NEW.last_message_by, NEW.created_by);
        RETURN NEW;
    END IF;
    UPDATE public.order_requests
       SET last_message_at = NEW.created_at,
           last_message_by = lower(NEW.author),
           updated_at = now(),
           participants = CASE WHEN NEW.kind = 'message' AND NOT (lower(NEW.author) = ANY (participants))
                               THEN participants || lower(NEW.author) ELSE participants END
     WHERE id = NEW.request_id;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_order_requests_touch ON public.order_requests;
CREATE TRIGGER trg_order_requests_touch BEFORE INSERT ON public.order_requests
    FOR EACH ROW EXECUTE FUNCTION public.order_request_touch();
DROP TRIGGER IF EXISTS trg_order_request_messages_touch ON public.order_request_messages;
CREATE TRIGGER trg_order_request_messages_touch AFTER INSERT ON public.order_request_messages
    FOR EACH ROW EXECUTE FUNCTION public.order_request_touch();

-- The whole team sees every request and can write in it and mark it read; only
-- the app's server (service role) decides, changes or deletes one.
ALTER TABLE public.order_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_request_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_request_reads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_requests_members_read ON public.order_requests;
CREATE POLICY order_requests_members_read ON public.order_requests FOR SELECT TO authenticated
    USING (public.is_member_of(business_id));
DROP POLICY IF EXISTS order_requests_members_create ON public.order_requests;
CREATE POLICY order_requests_members_create ON public.order_requests FOR INSERT TO authenticated
    WITH CHECK (public.is_member_of(business_id) AND status = 'open'
                AND lower(created_by) = lower(auth.jwt() ->> 'email')
                AND decided_by IS NULL AND new_order_id IS NULL AND decision IS NULL);

DROP POLICY IF EXISTS order_request_messages_members_read ON public.order_request_messages;
CREATE POLICY order_request_messages_members_read ON public.order_request_messages FOR SELECT TO authenticated
    USING (public.is_member_of(business_id));
DROP POLICY IF EXISTS order_request_messages_members_write ON public.order_request_messages;
CREATE POLICY order_request_messages_members_write ON public.order_request_messages FOR INSERT TO authenticated
    WITH CHECK (public.is_member_of(business_id) AND kind = 'message'
                AND lower(author) = lower(auth.jwt() ->> 'email')
                AND EXISTS (SELECT 1 FROM public.order_requests r WHERE r.id = request_id AND r.business_id = order_request_messages.business_id));

DROP POLICY IF EXISTS order_request_reads_own ON public.order_request_reads;
CREATE POLICY order_request_reads_own ON public.order_request_reads FOR ALL TO authenticated
    USING (lower(user_email) = lower(auth.jwt() ->> 'email'))
    WITH CHECK (lower(user_email) = lower(auth.jwt() ->> 'email') AND public.is_member_of(business_id));

GRANT SELECT, INSERT ON public.order_requests TO authenticated;
GRANT SELECT, INSERT ON public.order_request_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.order_request_reads TO authenticated;
REVOKE ALL ON public.order_requests, public.order_request_messages, public.order_request_reads FROM anon;

-- Pieces back on the shelf, by the app's server only: a parcel received intact
-- (type 'return'), a missing piece that never left (type 'adjust').
-- p_lines: [{variant_id, qty}] with qty > 0.
CREATE OR REPLACE FUNCTION public.order_request_stock_in(p_order_id UUID, p_lines JSONB, p_type TEXT, p_note TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_biz UUID;
    l     JSONB;
BEGIN
    SELECT business_id INTO v_biz FROM public.orders WHERE id = p_order_id;
    IF v_biz IS NULL THEN RAISE EXCEPTION 'order not found'; END IF;
    FOR l IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) LOOP
        CONTINUE WHEN COALESCE((l ->> 'qty')::int, 0) <= 0;
        UPDATE public.variants SET stock_qty = COALESCE(stock_qty, 0) + (l ->> 'qty')::int
         WHERE id = (l ->> 'variant_id')::uuid AND business_id = v_biz;
        IF FOUND THEN
            INSERT INTO public.inventory_transactions (business_id, variant_id, quantity_change, transaction_type, reference_id, note)
            VALUES (v_biz, (l ->> 'variant_id')::uuid, (l ->> 'qty')::int, p_type, p_order_id, p_note);
        END IF;
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.order_request_stock_in(UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_request_stock_in(UUID, JSONB, TEXT, TEXT) TO service_role;

-- How many requests have something I have not read: for the owners every
-- request, for the rest of the team the ones they opened or wrote in.
CREATE OR REPLACE FUNCTION public.order_requests_unread(p_business_id UUID)
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH me AS (
        SELECT lower(auth.jwt() ->> 'email') AS email,
               EXISTS (SELECT 1 FROM public.business_users bu
                        WHERE bu.business_id = p_business_id
                          AND lower(bu.user_email) = lower(auth.jwt() ->> 'email')
                          AND lower(replace(bu.role, '_', ' ')) IN ('owner', 'super admin')) AS owner
    )
    SELECT count(*)::int
      FROM public.order_requests r CROSS JOIN me
      LEFT JOIN public.order_request_reads rd ON rd.request_id = r.id AND rd.user_email = me.email
     WHERE r.business_id = p_business_id
       AND public.is_member_of(p_business_id)
       AND r.last_message_at IS NOT NULL
       AND COALESCE(r.last_message_by, '') <> me.email
       AND (rd.read_at IS NULL OR rd.read_at < r.last_message_at)
       AND (me.owner OR me.email = ANY (r.participants));
$$;
REVOKE ALL ON FUNCTION public.order_requests_unread(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_requests_unread(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Pictures and videos
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('order-requests', 'order-requests', false, 26214400, ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Files live under <business_id>/…; the team of that business uploads and views
-- them. Compared as text: a cast to uuid could fail on another bucket's paths,
-- since nothing makes Postgres check bucket_id first.
CREATE OR REPLACE FUNCTION public.order_request_file_ok(p_name TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.business_users bu
                    WHERE bu.business_id::text = (storage.foldername(p_name))[1]
                      AND lower(bu.user_email) = lower(auth.jwt() ->> 'email'));
$$;
GRANT EXECUTE ON FUNCTION public.order_request_file_ok(TEXT) TO authenticated;

DROP POLICY IF EXISTS order_requests_files_read ON storage.objects;
CREATE POLICY order_requests_files_read ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'order-requests' AND public.order_request_file_ok(name));
DROP POLICY IF EXISTS order_requests_files_upload ON storage.objects;
CREATE POLICY order_requests_files_upload ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'order-requests' AND public.order_request_file_ok(name));

-- ---------------------------------------------------------------------------
-- 5. Commission: a received return comes off the original order's sales
-- ---------------------------------------------------------------------------
-- As 20261010_dashboard_owner.sql, with `back` (the value of the pieces that
-- came back) taken off the order's total and net.
CREATE OR REPLACE FUNCTION public.commission_board(p_business_id UUID, p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me      TEXT := lower(auth.jwt() ->> 'email');
    v_manager BOOLEAN;
    v_rows    JSONB;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.business_users bu
                    WHERE bu.business_id = p_business_id AND lower(bu.user_email) = v_me) THEN
        RAISE EXCEPTION 'not a member of this business' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_manager := public.is_business_manager(p_business_id);

    WITH mods AS (
        SELECT lower(user_email) AS email, rate, min_total
          FROM public.commission_settings
         WHERE business_id = p_business_id AND user_email <> '*' AND enabled
    ),
    back AS (
        SELECT r.order_id, sum(r.items_value) AS value
          FROM public.order_requests r
         WHERE r.business_id = p_business_id AND r.kind = 'return' AND r.received_at IS NOT NULL
         GROUP BY r.order_id
    ),
    o AS (
        SELECT o.id, lower(trim(o.closed_by)) AS email,
               GREATEST(COALESCE(o.total_amount, 0) - COALESCE(b.value, 0), 0) AS total,
               GREATEST(COALESCE(o.total_amount, 0) - COALESCE(o.shipping_cost, 0) - COALESCE(b.value, 0), 0) AS net,
               CASE
                   WHEN o.status IN ('Delivered', 'Collected')   THEN 'delivered'
                   WHEN o.status IN ('Returned', 'Returning')    THEN 'returned'
                   WHEN o.status IN ('Cancelled', 'Unavailable') THEN 'cancelled'
                   WHEN lower(trim(o.status)) = 'waiting'        THEN 'waiting'
                   ELSE 'open'
               END AS bucket
          FROM public.orders o
          LEFT JOIN back b ON b.order_id = o.id
         WHERE o.business_id = p_business_id
           AND o.created_at >= (p_from::timestamp AT TIME ZONE 'Africa/Cairo')
           AND o.created_at <  ((p_to + 1)::timestamp AT TIME ZONE 'Africa/Cairo')
           AND COALESCE(o.order_type, 'new') = 'new'
           AND lower(trim(o.closed_by)) IN (SELECT email FROM mods)
    ),
    scored AS (
        SELECT o.*, m.rate, m.min_total, (o.total >= m.min_total) AS big_enough
          FROM o JOIN mods m ON m.email = o.email
    ),
    per AS (
        SELECT m.email, m.rate, m.min_total,
               count(s.id) FILTER (WHERE s.bucket IN ('open', 'delivered', 'returned'))           AS confirmed_orders,
               COALESCE(sum(s.net) FILTER (WHERE s.bucket IN ('open', 'delivered', 'returned')), 0) AS confirmed_sales,
               count(s.id) FILTER (WHERE s.bucket = 'delivered' AND s.big_enough)              AS eligible_orders,
               COALESCE(sum(s.net)   FILTER (WHERE s.bucket = 'delivered' AND s.big_enough), 0) AS eligible_sales,
               COALESCE(sum(s.total) FILTER (WHERE s.bucket = 'delivered' AND s.big_enough), 0) AS eligible_total,
               count(s.id) FILTER (WHERE s.bucket = 'delivered' AND NOT s.big_enough)          AS below_min,
               count(s.id) FILTER (WHERE s.bucket = 'open' AND s.big_enough)                   AS awaiting_orders,
               COALESCE(sum(s.net)   FILTER (WHERE s.bucket = 'open' AND s.big_enough), 0)     AS awaiting_sales,
               COALESCE(sum(s.total) FILTER (WHERE s.bucket = 'open' AND s.big_enough), 0)     AS awaiting_total,
               count(s.id) FILTER (WHERE s.bucket = 'returned')                                AS returned,
               count(s.id) FILTER (WHERE s.bucket = 'cancelled')                               AS cancelled
          FROM mods m LEFT JOIN scored s ON s.email = m.email
         GROUP BY m.email, m.rate, m.min_total
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'email', p.email,
               'is_me', p.email = v_me,
               'confirmed_orders', p.confirmed_orders,
               'confirmed_sales', p.confirmed_sales,
               'awaiting_sales', p.awaiting_sales,
               'awaiting_total', p.awaiting_total,
               'eligible_orders', p.eligible_orders,
               'eligible_sales', p.eligible_sales,
               'eligible_total', p.eligible_total,
               'aov', CASE WHEN p.eligible_orders > 0 THEN round(p.eligible_sales / p.eligible_orders, 2) END,
               'below_min', p.below_min,
               'awaiting_orders', p.awaiting_orders,
               'returned', p.returned,
               'cancelled', p.cancelled,
               'min_total', p.min_total,
               'rate', p.rate,
               'commission', round(p.eligible_sales * p.rate / 100, 2),
               'awaiting_commission', round(p.awaiting_sales * p.rate / 100, 2)
           ) ORDER BY p.eligible_orders DESC, p.eligible_sales DESC), '[]'::jsonb)
      INTO v_rows
      FROM per p;

    RETURN jsonb_build_object(
        'configured', jsonb_array_length(v_rows) > 0,
        'is_manager', v_manager,
        'rows', v_rows);
END $$;

REVOKE ALL ON FUNCTION public.commission_board(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.commission_board(UUID, DATE, DATE) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Verify
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'orders' AND column_name IN ('ref_code', 'request_id', 'parent_order_id', 'incoming_by_hand');
--   SELECT id, public, file_size_limit FROM storage.buckets WHERE id = 'order-requests';
--   SELECT public.order_requests_unread('96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363');  -- as a signed-in member
--
-- Rollback (loses every request):
--   DROP TABLE IF EXISTS public.order_request_reads, public.order_request_messages, public.order_requests;
--   DROP FUNCTION IF EXISTS public.order_requests_unread(UUID), public.order_request_touch();
--   then run the functions in 20260730_optional_restock_on_return.sql, 20260730_inventory_ledger.sql (sync_order_item_stock)
--   and 20261010_dashboard_owner.sql (commission_board) again.
