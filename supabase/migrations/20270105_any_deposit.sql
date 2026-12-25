-- «طالما العميل حوّل خلاص منوقفش الأوردر» (25 Dec 2026)
--
-- A customer was asked for 50 EGP, sent it with its picture, and was asked for 90 half a minute later by the
-- confirmation steps; then the moderator could not confirm the order, because 50 is less than 90. From here on:
--
--   1. Money on the order, whatever it is, is the deposit: nothing stops the order any more.
--   2. One order, one number: what the customer was told to send, by the system or by hand, is what is asked for.
--   3. A picture they sent after we asked is their transfer, also when it was asked for by hand (deposit_chat, read
--      by lib/whatsapp/prepay.ts).
--   4. Money written on the order from any page closes the request that was open for it.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- What the chat says about this order's deposit
-- ---------------------------------------------------------------------------

-- {amount: what they were told last, asked_at: since when, picture: {wa_id, media_id, at}}. Null: never asked.
-- The picture is the first one after we asked that no transfer has taken; none while a transfer is open, or once money
-- is on the order.
CREATE OR REPLACE FUNCTION public.deposit_chat(p_business UUID, p_order UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
    o       RECORD;
    t       RECORD;
    v_from  TIMESTAMPTZ;
    v_wa    TEXT;
    v_media TEXT;
    v_at    TIMESTAMPTZ;
    c_word  CONSTANT TEXT := '(دي?بو[زس]ي?ت|عربون)';
    -- The number after the word; «الديبوزت وصل، فاضل 440» is not one.
    c_sum   CONSTANT TEXT := '(?:دي?بو[زس]ي?ت|عربون)(?:(?!فاضل|باق|جمال|متبق)[^0-9]){0,60}([0-9]{2,4})(?![0-9])';
BEGIN
    SELECT r.id, r.created_at, COALESCE(r.paid_amount, 0) AS paid,
           ARRAY(SELECT '0' || phone_key(x) FROM unnest(ARRAY[r.customer_info ->> 'phone', r.customer_info ->> 'phone2']) x
                  WHERE length(phone_key(x)) = 10) AS phones
      INTO o FROM orders r WHERE r.id = p_order AND r.business_id = p_business;
    IF o.id IS NULL OR cardinality(o.phones) = 0 THEN RETURN NULL; END IF;

    SELECT min(m.sent_at) AS first_at, (array_agg(m.amount ORDER BY m.sent_at DESC) FILTER (WHERE m.amount IS NOT NULL))[1] AS amount
      INTO t
      FROM (SELECT w.sent_at, w.body, (regexp_match(translate(w.body, '٠١٢٣٤٥٦٧٨٩', '0123456789'), c_sum))[1]::numeric AS amount
              FROM whatsapp_messages w
             WHERE w.business_id = p_business AND w.customer_phone = ANY (o.phones) AND w.sent_at >= o.created_at
               AND w.direction = 'out' AND w.type NOT IN ('note', 'ack') AND w.body ~ c_word) m
     WHERE m.amount IS NOT NULL OR m.body !~ '(من غير|بدون|مفيش|مش محتاج)';
    IF t.first_at IS NULL THEN RETURN NULL; END IF;

    IF o.paid = 0 AND NOT EXISTS (SELECT 1 FROM whatsapp_prepay q WHERE q.order_id = p_order AND q.status IN ('awaiting', 'proof')) THEN
        -- A picture older than the last transfer that was asked for or looked at belongs to that one.
        SELECT max(GREATEST(q.requested_at, COALESCE(q.proof_at, q.requested_at), COALESCE(q.reviewed_at, q.requested_at)))
          INTO v_from FROM whatsapp_prepay q WHERE q.order_id = p_order;
        SELECT w.wa_message_id, COALESCE(w.payload #>> '{image,id}', w.payload #>> '{document,id}'), w.sent_at
          INTO v_wa, v_media, v_at
          FROM whatsapp_messages w
         WHERE w.business_id = p_business AND w.customer_phone = ANY (o.phones) AND w.direction = 'in' AND w.type IN ('image', 'document')
           AND w.sent_at > GREATEST(t.first_at, COALESCE(v_from, t.first_at))
         ORDER BY w.sent_at LIMIT 1;
    END IF;
    RETURN jsonb_build_object('amount', t.amount, 'asked_at', t.first_at,
        'picture', CASE WHEN v_at IS NOT NULL THEN jsonb_build_object('wa_id', v_wa, 'media_id', v_media, 'at', v_at) END);
END $$;

REVOKE ALL ON FUNCTION public.deposit_chat(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deposit_chat(UUID, UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- How much, and why (as in 20270102_confirm_engine.sql; new: the number they were told)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deposit_need(p_business uuid, p_order uuid, p_info jsonb, p_type text DEFAULT 'new'::text, p_shipping numeric DEFAULT NULL::numeric)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
    v_theme  JSONB;
    v_rule   JSONB;
    v_days   NUMERIC;
    v_reason TEXT;
    v_amount NUMERIC;
    v_told   NUMERIC;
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
    -- One order, one number: what they were already told to send. «told»: it is not the price of the shipping.
    IF p_order IS NOT NULL THEN v_told := NULLIF(deposit_chat(p_business, p_order) ->> 'amount', '')::numeric; END IF;
    RETURN jsonb_build_object('reason', v_reason, 'amount', round(COALESCE(v_told, v_amount)), 'ref', h.ref, 'days', h.days)
        || CASE WHEN round(v_told) <> round(v_amount) THEN '{"told": true}'::jsonb ELSE '{}'::jsonb END;
END $$;

-- ---------------------------------------------------------------------------
-- Only an order with no money on it at all is stopped
-- ---------------------------------------------------------------------------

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
    -- They have sent something: that is the deposit, whatever was asked for.
    IF COALESCE(NEW.paid_amount, 0) > 0 THEN RETURN NEW; END IF;
    BEGIN
        v_need := deposit_need(NEW.business_id, NEW.id, NEW.customer_info, NEW.order_type, NEW.shipping_cost);
    EXCEPTION WHEN others THEN
        -- A setting that cannot be read must not stop the store.
        RAISE WARNING 'deposit_need %: %', NEW.id, SQLERRM;
        RETURN NEW;
    END;
    IF v_need IS NULL THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM whatsapp_confirm_flow f WHERE f.order_id = NEW.id AND f.deposit_state = 'waived') THEN RETURN NEW; END IF;
    v_why := CASE v_need ->> 'reason'
        WHEN 'low_rate' THEN 'استلام العميل ضعيف على ايزي أوردر'
        WHEN 'moderate_rate' THEN 'استلام العميل متوسط على ايزي أوردر'
        WHEN 'returned' THEN 'العميل رجّع أوردر قبل كده (#' || (v_need ->> 'ref') || ')'
        WHEN 'returning' THEN 'عنده أوردر راجع دلوقتي (#' || (v_need ->> 'ref') || ')'
        ELSE 'عنده أوردر في الشحن بقاله كام يوم ولسه ما اتسلمش (#' || (v_need ->> 'ref') || ')' END;
    RAISE EXCEPTION 'الأوردر % محتاج ديبوزت % جنيه قبل ما يتأكد: %. سجّل اللي وصل مهما كان المبلغ، أو صاحب المتجر يأكده من غيره.',
        upper(left(NEW.id::text, 8)), v_need ->> 'amount', v_why
        USING ERRCODE = 'P0001', HINT = 'deposit_needed', DETAIL = v_need::text;
END $$;

-- ---------------------------------------------------------------------------
-- Money written on the order by hand, from any page
-- ---------------------------------------------------------------------------

-- The request that was open for it is over: its picture leaves «تحويلات للمراجعة» (it could be booked twice from
-- there), and the steps do not ask for it again. The review itself closes its row first, so it finds nothing here.
CREATE OR REPLACE FUNCTION public.deposit_recorded()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
    UPDATE whatsapp_prepay
       SET status = 'verified', amount = NEW.paid_amount - COALESCE(OLD.paid_amount, 0),
           reviewed_by = COALESCE(NULLIF(lower(auth.jwt() ->> 'email'), ''), 'system'), reviewed_at = now(), updated_at = now()
     WHERE order_id = NEW.id AND kind = 'deposit' AND status IN ('awaiting', 'proof');
    UPDATE whatsapp_confirm_flow SET deposit_state = 'paid', updated_at = clock_timestamp()
     WHERE order_id = NEW.id AND deposit_state IN ('asked', 'proof');
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.deposit_recorded() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_deposit_recorded ON public.orders;
CREATE TRIGGER trg_deposit_recorded AFTER UPDATE OF paid_amount ON public.orders
    FOR EACH ROW WHEN (COALESCE(NEW.paid_amount, 0) > COALESCE(OLD.paid_amount, 0))
    EXECUTE FUNCTION public.deposit_recorded();

-- The ones that were left open like that until today.
UPDATE whatsapp_prepay q SET status = 'verified', amount = o.paid_amount, reviewed_by = 'system', reviewed_at = now(), updated_at = now()
  FROM orders o WHERE o.id = q.order_id AND q.kind = 'deposit' AND q.status IN ('awaiting', 'proof') AND COALESCE(o.paid_amount, 0) > 0;
UPDATE whatsapp_confirm_flow f SET deposit_state = 'paid', updated_at = clock_timestamp()
  FROM orders o WHERE o.id = f.order_id AND f.deposit_state IN ('asked', 'proof') AND COALESCE(o.paid_amount, 0) > 0;

NOTIFY pgrst, 'reload schema';

-- Verify
--   SELECT public.deposit_chat('<business>', '<order>');
