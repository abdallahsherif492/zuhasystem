-- Migration: confirming in 3 steps, double orders, and the deposit that must be paid (lib/whatsapp/confirm-flow.ts)
-- Created At: 2026-12-25
--
-- One tap on «تأكيد» was too easy: customers confirmed orders they never took.
-- A new order now goes through steps on WhatsApp: the order, then the address
-- and the number, then the time that suits them. Beside it:
--  - a customer with two orders is asked what to do with them (merge, cancel
--    one, cancel both) before anything else;
--  - a customer who rarely takes their parcels, or has one that came back, is
--    coming back, or has been on the road for days, pays the shipping ahead.
--    That holds for the team too: the database refuses the confirmation until
--    the deposit is recorded, or an owner lets it through.
--
-- Everything here is off until it is switched on in Settings → WhatsApp
-- (theme_config.whatsapp: confirm_steps, duplicates, deposit_rule).

-- ---------------------------------------------------------------------------
-- A customer's orders, by phone
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_orders_phone_key
    ON public.orders (business_id, public.phone_key(customer_info ->> 'phone'));
CREATE INDEX IF NOT EXISTS idx_orders_phone2_key
    ON public.orders (business_id, public.phone_key(customer_info ->> 'phone2'))
    WHERE COALESCE(customer_info ->> 'phone2', '') <> '';

-- Newest first. Only orders to sell something: an exchange or a return shares
-- its number with the order it follows. A copy of the same store order (p_except's)
-- is not another order. `phone`: the number the order was made with (10 digits).
DROP FUNCTION IF EXISTS public.customer_orders(UUID, TEXT[], UUID);
CREATE FUNCTION public.customer_orders(p_business UUID, p_phones TEXT[], p_except UUID DEFAULT NULL)
RETURNS TABLE (
    id UUID, ref TEXT, status TEXT, created_at TIMESTAMPTZ, confirmed_at TIMESTAMPTZ, status_changed_at TIMESTAMPTZ,
    total_amount NUMERIC, paid_amount NUMERIC, shipping_cost NUMERIC, courier_code TEXT, store BOOLEAN, phone TEXT
)
LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
    WITH k AS (SELECT DISTINCT phone_key(x) AS key FROM unnest(p_phones) x WHERE length(phone_key(x)) = 10),
    hit AS (
        SELECT o.id FROM k JOIN orders o ON o.business_id = p_business AND phone_key(o.customer_info ->> 'phone') = k.key
        UNION
        SELECT o.id FROM k JOIN orders o ON o.business_id = p_business AND phone_key(o.customer_info ->> 'phone2') = k.key
                                        AND COALESCE(o.customer_info ->> 'phone2', '') <> ''
    )
    SELECT o.id, upper(COALESCE(o.ref_code, left(o.id::text, 8))), lower(btrim(COALESCE(o.status, ''))),
           o.created_at, o.confirmed_at, o.status_changed_at,
           COALESCE(o.total_amount, 0), COALESCE(o.paid_amount, 0), COALESCE(o.shipping_cost, 0), o.courier_code,
           (o.easyorders_id IS NOT NULL OR o.shopify_id IS NOT NULL), phone_key(o.customer_info ->> 'phone')
    FROM hit JOIN orders o ON o.id = hit.id
    WHERE o.id IS DISTINCT FROM p_except
      AND NOT EXISTS (SELECT 1 FROM orders me WHERE me.id = p_except AND (me.easyorders_id = o.easyorders_id OR me.shopify_id = o.shopify_id))
      AND COALESCE(o.order_type, 'new') IN ('new', 'missed')
    ORDER BY o.created_at DESC
    LIMIT 80
$$;

-- ---------------------------------------------------------------------------
-- Where each order stands in the steps
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.whatsapp_confirm_flow (
    order_id        UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
    business_id     UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    customer_phone  TEXT NOT NULL,
    -- What the customer was asked last:
    --   twin / twin_pick  what to do with their two orders / which one to cancel
    --   order             «الأوردر كده تمام؟» (the first message)
    --   deposit           the shipping ahead, and its screenshot
    --   address           the full address, because the one we have is not enough
    --   contact           «العنوان والموبايل كده تمام؟»
    --   edit              the right address or number
    --   time              when it suits them
    --   after             the same, for an order already confirmed by its address
    --   review            all answered; the system leaves it for a moderator
    --   person            they want something only a moderator can do
    --   done              confirmed
    step            TEXT NOT NULL DEFAULT 'order'
                    CHECK (step IN ('twin', 'twin_pick', 'order', 'deposit', 'address', 'contact', 'edit', 'time', 'after', 'review', 'person', 'done')),
    -- The first message they got (its template).
    first_message   TEXT,
    asked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- How many times the address was asked for.
    asks            INTEGER NOT NULL DEFAULT 0,
    nudged_at       TIMESTAMPTZ,
    order_ok_at     TIMESTAMPTZ,
    contact_ok_at   TIMESTAMPTZ,
    -- The customer sent the address (or a piece of it) here.
    address_at      TIMESTAMPTZ,
    delivery_time   TEXT,
    twin_of         UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    twin_answer     TEXT CHECK (twin_answer IN ('merge', 'cancel_one', 'cancel_both', 'keep', 'person')),
    deposit_reason  TEXT,
    deposit_amount  NUMERIC,
    -- asked → proof (screenshot sent) → paid (a moderator saw the money); waived: an owner let it through.
    deposit_state   TEXT CHECK (deposit_state IN ('asked', 'proof', 'paid', 'waived')),
    waived_by       TEXT,
    done_at         TIMESTAMPTZ,
    result          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The customer's open question; the hourly reminder; the week's numbers in the settings.
CREATE INDEX IF NOT EXISTS idx_whatsapp_confirm_flow_phone ON public.whatsapp_confirm_flow (business_id, customer_phone, asked_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_confirm_flow_open ON public.whatsapp_confirm_flow (asked_at)
    WHERE nudged_at IS NULL AND step NOT IN ('order', 'review', 'person', 'done');
CREATE INDEX IF NOT EXISTS idx_whatsapp_confirm_flow_recent ON public.whatsapp_confirm_flow (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_confirm_flow_twin ON public.whatsapp_confirm_flow (twin_of) WHERE twin_of IS NOT NULL;

ALTER TABLE public.whatsapp_confirm_flow ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_confirm_flow FROM anon, authenticated;
GRANT SELECT ON public.whatsapp_confirm_flow TO authenticated;
DROP POLICY IF EXISTS "members read" ON public.whatsapp_confirm_flow;
CREATE POLICY "members read" ON public.whatsapp_confirm_flow FOR SELECT TO authenticated USING (public.is_member_of(business_id));

-- The deposit uses the same screenshot, review and booking as paying ahead (20261212).
-- No kind (rows from before) is paying ahead.
ALTER TABLE public.whatsapp_prepay ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'prepay';
DO $$ BEGIN
    ALTER TABLE public.whatsapp_prepay ADD CONSTRAINT whatsapp_prepay_kind_check CHECK (kind IN ('prepay', 'deposit'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Does this order need the shipping paid ahead?
-- ---------------------------------------------------------------------------

-- NULL when it does not. Else {reason, amount, ref, days}: the reason is
-- low_rate (EasyOrders' rating), returned, returning or on_road, and the
-- amount is the order's own shipping (the governorate's price when the order
-- has none, else the fixed deposit). The one answer for the WhatsApp steps,
-- the pages and the trigger below.
CREATE OR REPLACE FUNCTION public.deposit_need(p_business UUID, p_order UUID, p_info JSONB, p_type TEXT DEFAULT 'new', p_shipping NUMERIC DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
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

-- For the pages: every order asked about, at once. {order_id: need}, only those that need one.
CREATE OR REPLACE FUNCTION public.deposit_needs(p_business UUID, p_orders UUID[])
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
    SELECT COALESCE(jsonb_object_agg(x.id, x.need || jsonb_build_object('waived_by', x.waived_by, 'paid', x.paid)), '{}'::jsonb)
    FROM (
        SELECT o.id, deposit_need(o.business_id, o.id, o.customer_info, o.order_type, o.shipping_cost) AS need,
               CASE WHEN f.deposit_state = 'waived' THEN f.waived_by END AS waived_by, COALESCE(o.paid_amount, 0) AS paid
        FROM orders o LEFT JOIN whatsapp_confirm_flow f ON f.order_id = o.id
        WHERE is_member_of(p_business) AND o.business_id = p_business AND o.id = ANY (p_orders[1:300])
    ) x WHERE x.need IS NOT NULL
$$;

-- An owner or admin confirms without the deposit, on their own responsibility: kept with their name.
CREATE OR REPLACE FUNCTION public.waive_deposit(p_order UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE o RECORD; v_who TEXT := lower(auth.jwt() ->> 'email');
BEGIN
    SELECT id, business_id, customer_info ->> 'phone' AS phone INTO o FROM orders WHERE id = p_order;
    IF o.id IS NULL OR NOT am_i_admin_of_business(o.business_id) THEN
        RAISE EXCEPTION 'التأكيد من غير ديبوزت لصاحب المتجر أو الأدمن بس.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO whatsapp_confirm_flow (order_id, business_id, customer_phone, step, deposit_state, waived_by)
    VALUES (o.id, o.business_id, COALESCE('0' || NULLIF(phone_key(o.phone), ''), '-'), 'person', 'waived', v_who)
    ON CONFLICT (order_id) DO UPDATE SET deposit_state = 'waived', waived_by = v_who, updated_at = now();
    INSERT INTO actions_log (business_id, user_email, action_type, entity_type, entity_id, entity_name, changes, metadata)
    VALUES (o.business_id, v_who, 'edit', 'order', o.id, 'Order #' || left(o.id::text, 8),
            jsonb_build_array(jsonb_build_object('field', 'Deposit', 'old_value', 'مطلوب', 'new_value', 'يتأكد من غير ديبوزت')),
            '{"source": "deposit-rule"}'::jsonb);
    RETURN true;
END $$;

-- No page and no automation confirms an order that needs a deposit before it is recorded on it.
CREATE OR REPLACE FUNCTION public.block_unpaid_deposit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_need JSONB; v_why TEXT;
BEGIN
    IF lower(btrim(COALESCE(OLD.status, ''))) <> 'waiting'
       OR lower(btrim(COALESCE(NEW.status, ''))) IN ('waiting', 'cancelled', 'canceled') THEN
        RETURN NEW;
    END IF;
    BEGIN
        v_need := deposit_need(NEW.business_id, NEW.id, NEW.customer_info, NEW.order_type, NEW.shipping_cost);
    EXCEPTION WHEN others THEN
        -- A setting that cannot be read must not stop the store.
        RAISE WARNING 'deposit_need %: %', NEW.id, SQLERRM;
        RETURN NEW;
    END;
    -- A pound of rounding is not a missing deposit.
    IF v_need IS NULL OR COALESCE(NEW.paid_amount, 0) + 1 >= (v_need ->> 'amount')::numeric THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM whatsapp_confirm_flow f WHERE f.order_id = NEW.id AND f.deposit_state = 'waived') THEN RETURN NEW; END IF;
    v_why := CASE v_need ->> 'reason'
        WHEN 'low_rate' THEN 'استلام العميل ضعيف على ايزي أوردر'
        WHEN 'returned' THEN 'العميل رجّع أوردر قبل كده (#' || (v_need ->> 'ref') || ')'
        WHEN 'returning' THEN 'عنده أوردر راجع دلوقتي (#' || (v_need ->> 'ref') || ')'
        ELSE 'عنده أوردر في الشحن بقاله كام يوم ولسه ما اتسلمش (#' || (v_need ->> 'ref') || ')' END;
    RAISE EXCEPTION 'الأوردر % محتاج ديبوزت % جنيه (قيمة الشحن) قبل ما يتأكد: %. سجّل الديبوزت الأول، أو صاحب المتجر يأكده من غيره.',
        upper(left(NEW.id::text, 8)), v_need ->> 'amount', v_why
        USING ERRCODE = 'P0001', HINT = 'deposit_needed', DETAIL = v_need::text;
END $$;

DROP TRIGGER IF EXISTS trg_block_unpaid_deposit ON public.orders;
CREATE TRIGGER trg_block_unpaid_deposit BEFORE UPDATE OF status ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.block_unpaid_deposit();

-- ---------------------------------------------------------------------------
-- Two orders into one
-- ---------------------------------------------------------------------------

-- The second order's products and money onto the first, with one shipping fee,
-- and the second cancelled as a duplicate (its own lines stay on it, as the
-- record of what it was). All or nothing. {ok, total, saved} or {ok: false, error}:
--   status    one of them left our hands, or changed meanwhile
--   money     something was paid on the second, or a transfer is open on either
--   unmapped  a product not linked would land on a confirmed order
--   mismatch  a total the store sent wrong
CREATE OR REPLACE FUNCTION public.merge_orders(p_keep UUID, p_drop UUID, p_by TEXT DEFAULT 'whatsapp-auto')
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
    k orders%ROWTYPE;
    d orders%ROWTYPE;
    l RECORD;
    v_line UUID;
    v_ship NUMERIC;
    v_saved NUMERIC;
    v_ref_k TEXT;
    v_ref_d TEXT;
BEGIN
    -- Locked in one order whichever way round they come, so two merges never wait on each other.
    PERFORM 1 FROM orders WHERE id IN (p_keep, p_drop) ORDER BY id FOR UPDATE;
    SELECT * INTO k FROM orders WHERE id = p_keep;
    SELECT * INTO d FROM orders WHERE id = p_drop;
    IF k.id IS NULL OR d.id IS NULL OR k.id = d.id OR k.business_id IS DISTINCT FROM d.business_id THEN
        RETURN '{"ok": false, "error": "status"}'::jsonb;
    END IF;
    IF NOT is_member_of(k.business_id) THEN RAISE EXCEPTION 'not a member'; END IF;
    IF lower(btrim(k.status)) NOT IN ('waiting', 'pending') OR lower(btrim(d.status)) NOT IN ('waiting', 'pending')
       OR k.courier_code IS NOT NULL OR d.courier_code IS NOT NULL
       OR COALESCE(k.order_type, 'new') NOT IN ('new', 'missed') OR COALESCE(d.order_type, 'new') NOT IN ('new', 'missed') THEN
        RETURN '{"ok": false, "error": "status"}'::jsonb;
    END IF;
    IF COALESCE(d.paid_amount, 0) > 0
       OR EXISTS (SELECT 1 FROM whatsapp_prepay p WHERE p.order_id IN (k.id, d.id) AND p.status IN ('awaiting', 'proof')) THEN
        RETURN '{"ok": false, "error": "money"}'::jsonb;
    END IF;
    IF COALESCE(k.tags::text, '') || COALESCE(d.tags::text, '') LIKE '%total-mismatch%' THEN
        RETURN '{"ok": false, "error": "mismatch"}'::jsonb;
    END IF;
    IF lower(btrim(k.status)) <> 'waiting' AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = d.id AND i.variant_id IS NULL) THEN
        RETURN '{"ok": false, "error": "unmapped"}'::jsonb;
    END IF;

    FOR l IN SELECT * FROM order_items WHERE order_id = d.id ORDER BY id LOOP
        v_line := NULL;
        IF l.variant_id IS NOT NULL THEN
            SELECT i.id INTO v_line FROM order_items i
             WHERE i.order_id = k.id AND i.variant_id = l.variant_id AND i.price_at_sale = l.price_at_sale
               AND i.bundle_variant_id IS NOT DISTINCT FROM l.bundle_variant_id
             ORDER BY i.id LIMIT 1;
        END IF;
        IF v_line IS NOT NULL THEN
            UPDATE order_items SET quantity = quantity + l.quantity WHERE id = v_line;
        ELSE
            INSERT INTO order_items (order_id, variant_id, quantity, price_at_sale, cost_at_sale, business_id, unmapped_name, unmapped_sku, bundle_variant_id)
            VALUES (k.id, l.variant_id, l.quantity, l.price_at_sale, l.cost_at_sale, k.business_id, l.unmapped_name, l.unmapped_sku, l.bundle_variant_id);
        END IF;
    END LOOP;

    -- One parcel, one fee: the dearer of the two; none when one of them had earned free shipping.
    v_ship := CASE WHEN LEAST(COALESCE(k.shipping_cost, 0), COALESCE(d.shipping_cost, 0)) <= 0 THEN 0
                   ELSE GREATEST(k.shipping_cost, d.shipping_cost) END;
    v_saved := COALESCE(k.shipping_cost, 0) + COALESCE(d.shipping_cost, 0) - v_ship;
    v_ref_k := upper(COALESCE(k.ref_code, left(k.id::text, 8)));
    v_ref_d := upper(COALESCE(d.ref_code, left(d.id::text, 8)));
    UPDATE orders SET
        subtotal = COALESCE(k.subtotal, 0) + COALESCE(d.subtotal, 0),
        discount = COALESCE(k.discount, 0) + COALESCE(d.discount, 0),
        shipping_cost = v_ship,
        total_amount = COALESCE(k.total_amount, 0) + COALESCE(d.total_amount, 0) - v_saved,
        total_cost = COALESCE(k.total_cost, 0) + COALESCE(d.total_cost, 0),
        notes = CASE WHEN COALESCE(btrim(d.notes), '') = '' OR btrim(d.notes) = btrim(COALESCE(k.notes, '')) THEN k.notes
                     ELSE concat_ws(E'\n', NULLIF(btrim(k.notes), ''), btrim(d.notes)) END,
        tags = array_append(COALESCE(k.tags, '{}'), 'merged:' || v_ref_d)
    WHERE id = k.id;
    UPDATE orders SET
        status = 'Cancelled', cancel_reason = 'duplicate', cancelled_by = p_by,
        cancel_note = 'اتدمج مع الأوردر #' || v_ref_k || ' في شحنة واحدة',
        tags = array_append(COALESCE(d.tags, '{}'), 'merged-into:' || v_ref_k)
    WHERE id = d.id;
    RETURN jsonb_build_object('ok', true, 'total', COALESCE(k.total_amount, 0) + COALESCE(d.total_amount, 0) - v_saved, 'saved', v_saved);
END $$;

-- ---------------------------------------------------------------------------
-- Small things the steps write
-- ---------------------------------------------------------------------------

-- Changes some of customer_info only while the address is still the one that was read, so two
-- messages of the customer handled at once never lose one another's words.
CREATE OR REPLACE FUNCTION public.order_info_patch(p_order UUID, p_patch JSONB, p_old_address TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
    UPDATE orders SET customer_info = COALESCE(customer_info, '{}'::jsonb) || p_patch
     WHERE id = p_order AND COALESCE(customer_info ->> 'address', '') = COALESCE(p_old_address, '');
    RETURN FOUND;
END $$;

-- The steps' numbers for the settings: how many started, and how far they got.
CREATE OR REPLACE FUNCTION public.whatsapp_confirm_funnel(p_business UUID, p_since TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
    SELECT CASE WHEN NOT is_member_of(p_business) THEN NULL ELSE (
        SELECT jsonb_build_object(
            'sent', count(*),
            'order_ok', count(*) FILTER (WHERE f.order_ok_at IS NOT NULL),
            'contact_ok', count(*) FILTER (WHERE f.contact_ok_at IS NOT NULL),
            'timed', count(*) FILTER (WHERE f.delivery_time IS NOT NULL),
            'confirmed', count(*) FILTER (WHERE f.result = 'confirmed'),
            'review', count(*) FILTER (WHERE f.step = 'review'),
            'address_asked', count(*) FILTER (WHERE f.asks > 0),
            'address_given', count(*) FILTER (WHERE f.address_at IS NOT NULL),
            'twins', count(*) FILTER (WHERE f.twin_of IS NOT NULL),
            'merged', count(*) FILTER (WHERE f.twin_answer = 'merge'),
            'twin_cancelled', count(*) FILTER (WHERE f.twin_answer IN ('cancel_one', 'cancel_both')),
            'deposit_asked', count(*) FILTER (WHERE f.deposit_reason IS NOT NULL),
            'deposit_paid', count(*) FILTER (WHERE f.deposit_state IN ('proof', 'paid')))
        FROM whatsapp_confirm_flow f WHERE f.business_id = p_business AND f.created_at >= p_since
    ) END
$$;

-- ---------------------------------------------------------------------------
-- Who may call them
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.customer_orders(UUID, TEXT[], UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.deposit_need(UUID, UUID, JSONB, TEXT, NUMERIC) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.deposit_needs(UUID, UUID[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.waive_deposit(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.merge_orders(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_info_patch(UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_confirm_funnel(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_orders(UUID, TEXT[], UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.deposit_need(UUID, UUID, JSONB, TEXT, NUMERIC) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.deposit_needs(UUID, UUID[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.waive_deposit(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_orders(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.order_info_patch(UUID, JSONB, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_confirm_funnel(UUID, TIMESTAMPTZ) TO authenticated, service_role;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';

-- Verify
--   SELECT step, count(*) FROM public.whatsapp_confirm_flow GROUP BY 1;
