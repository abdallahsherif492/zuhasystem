-- «أكّد بدون ديبوزت» for everyone who works on the store's orders.
--
-- It was for owners and admins only, so a moderator who had good reason to
-- confirm without the deposit was stuck (owner's decision, 27 December 2026).
-- Any member of the store may now; who did it stays on the order (waived_by)
-- and in its history, as before.
CREATE OR REPLACE FUNCTION public.waive_deposit(p_order uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE o RECORD; v_who TEXT := lower(auth.jwt() ->> 'email');
BEGIN
    SELECT id, business_id, customer_info ->> 'phone' AS phone INTO o FROM orders WHERE id = p_order;
    IF o.id IS NULL OR v_who IS NULL OR NOT is_member_of(o.business_id) THEN
        RAISE EXCEPTION 'التأكيد من غير ديبوزت لفريق المتجر بس.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO whatsapp_confirm_flow (order_id, business_id, customer_phone, step, deposit_state, waived_by)
    VALUES (o.id, o.business_id, COALESCE('0' || NULLIF(phone_key(o.phone), ''), '-'), 'person', 'waived', v_who)
    ON CONFLICT (order_id) DO UPDATE SET deposit_state = 'waived', waived_by = v_who, updated_at = now();
    INSERT INTO actions_log (business_id, user_email, action_type, entity_type, entity_id, entity_name, changes, metadata)
    VALUES (o.business_id, v_who, 'edit', 'order', o.id, 'Order #' || left(o.id::text, 8),
            jsonb_build_array(jsonb_build_object('field', 'Deposit', 'old_value', 'مطلوب', 'new_value', 'يتأكد من غير ديبوزت')),
            '{"source": "deposit-rule"}'::jsonb);
    RETURN true;
END $function$
;
CREATE OR REPLACE FUNCTION public.block_unpaid_deposit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    RAISE EXCEPTION 'الأوردر % محتاج ديبوزت % جنيه قبل ما يتأكد: %. سجّل اللي وصل مهما كان المبلغ، أو أكّده بدون ديبوزت.',
        upper(left(NEW.id::text, 8)), v_need ->> 'amount', v_why
        USING ERRCODE = 'P0001', HINT = 'deposit_needed', DETAIL = v_need::text;
END $function$
;
