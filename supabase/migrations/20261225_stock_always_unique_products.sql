-- Two rules of the owner (22 Dec 2026). Safe to run more than once.
--
-- 1) variants.track_inventory only stops a manual order (not the store's) for a
--    piece that is out. Stock itself is counted and can be edited whatever the
--    switch says: a new product keeps its opening stock, and the reconciliation
--    covers every variant. (Order triggers and adjust_stock never looked at it.)
--
-- 2) One active product per name and per SKU in a store, wherever the write
--    comes from. Archived products do not count, so a duplicate can be
--    archived, and bringing it back is refused while the other one is active.
--    Rows that were already duplicated can still be edited; only a new or
--    changed name/SKU is checked.

COMMENT ON COLUMN public.variants.track_inventory IS
    'Only refuses a manual order (not the store''s) when stock_qty is short. Stock is counted and editable either way.';

CREATE OR REPLACE FUNCTION public.get_inventory_reconciliation(p_business_id uuid)
RETURNS TABLE(variant_id uuid, product_name text, variant_title text, stock_qty integer, ledger_qty bigint, difference bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
    SELECT v.id, p.name, v.title, v.stock_qty,
           COALESCE(SUM(t.quantity_change), 0) AS ledger_qty,
           v.stock_qty - COALESCE(SUM(t.quantity_change), 0) AS difference
    FROM public.variants v
    JOIN public.products p ON p.id = v.product_id
    LEFT JOIN public.inventory_transactions t ON t.variant_id = v.id
    WHERE p.business_id = p_business_id
    GROUP BY v.id, p.name, v.title, v.stock_qty
    HAVING v.stock_qty <> COALESCE(SUM(t.quantity_change), 0)
    ORDER BY abs(v.stock_qty - COALESCE(SUM(t.quantity_change), 0)) DESC;
$function$;

-- How a name and a SKU are compared: case and spacing do not make a new one.
CREATE OR REPLACE FUNCTION public.product_name_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $function$ SELECT lower(btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'))) $function$;

CREATE OR REPLACE FUNCTION public.variant_sku_key(p_sku text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public'
AS $function$ SELECT COALESCE(NULLIF(public.sku_key(p_sku), ''), lower(btrim(COALESCE(p_sku, '')))) $function$;

CREATE OR REPLACE FUNCTION public.products_unique_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_key   TEXT := public.product_name_key(NEW.name);
    v_back  BOOLEAN := TG_OP = 'UPDATE' AND OLD.archived IS TRUE;
    r       RECORD;
BEGIN
    IF NEW.archived IS TRUE THEN RETURN NEW; END IF;

    IF v_key <> '' AND (TG_OP = 'INSERT' OR v_back OR v_key <> public.product_name_key(OLD.name))
       -- An upsert of a row that is already there (the standby copy) is not a new name.
       AND NOT (TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.products x WHERE x.id = NEW.id AND public.product_name_key(x.name) = v_key)) THEN
        -- Two saves at the same moment: the second waits, then sees the first.
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.business_id::text || ':name:' || v_key, 0));
        SELECT x.name INTO r FROM public.products x
         WHERE x.business_id = NEW.business_id AND x.id <> NEW.id AND x.archived IS NOT TRUE
           AND public.product_name_key(x.name) = v_key LIMIT 1;
        IF FOUND THEN
            RAISE EXCEPTION 'فيه منتج تاني بنفس الاسم «%». عدّل الموجود بدل ما تضيفه تاني.', r.name
                USING ERRCODE = '23505', HINT = 'name_taken';
        END IF;
    END IF;

    IF v_back THEN
        SELECT v.sku, p.name INTO r
          FROM public.variants mine
          JOIN public.variants v ON v.business_id = NEW.business_id AND v.product_id <> NEW.id AND v.archived IS NOT TRUE
                                AND public.variant_sku_key(v.sku) = public.variant_sku_key(mine.sku)
          JOIN public.products p ON p.id = v.product_id AND p.archived IS NOT TRUE
         WHERE mine.product_id = NEW.id AND mine.archived IS NOT TRUE AND public.variant_sku_key(mine.sku) <> ''
         LIMIT 1;
        IF FOUND THEN
            RAISE EXCEPTION 'مينفعش يرجع: الكود % مستخدم للمنتج «%».', r.sku, r.name
                USING ERRCODE = '23505', HINT = 'sku_taken';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_products_unique_name ON public.products;
CREATE TRIGGER trg_products_unique_name
    BEFORE INSERT OR UPDATE OF name, archived ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.products_unique_name();

-- Options of the same product are left to save_product, which sees them all at
-- once (swapping two codes passes through a moment where both are the same).
CREATE OR REPLACE FUNCTION public.variants_unique_sku()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_key  TEXT := public.variant_sku_key(NEW.sku);
    v_name TEXT;
BEGIN
    IF NEW.archived IS TRUE OR v_key = '' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.archived IS NOT TRUE AND v_key = public.variant_sku_key(OLD.sku) THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.variants x WHERE x.id = NEW.id AND public.variant_sku_key(x.sku) = v_key) THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.products p WHERE p.id = NEW.product_id AND p.archived IS TRUE) THEN RETURN NEW; END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.business_id::text || ':sku:' || v_key, 0));
    SELECT p.name INTO v_name
      FROM public.variants v JOIN public.products p ON p.id = v.product_id
     WHERE v.business_id = NEW.business_id AND v.product_id <> NEW.product_id
       AND v.archived IS NOT TRUE AND p.archived IS NOT TRUE
       AND public.variant_sku_key(v.sku) = v_key
     LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'الكود % مستخدم للمنتج «%».', NEW.sku, v_name
            USING ERRCODE = '23505', HINT = 'sku_taken';
    END IF;
    RETURN NEW;
END;
$function$;

-- After trg_variants_inherit_business (names run in order), so business_id is set.
DROP TRIGGER IF EXISTS trg_variants_unique_sku ON public.variants;
CREATE TRIGGER trg_variants_unique_sku
    BEFORE INSERT OR UPDATE OF sku, archived ON public.variants
    FOR EACH ROW EXECUTE FUNCTION public.variants_unique_sku();

-- save_product: opening stock whatever the switch says; the name and the SKU
-- against other products are checked by the triggers above.
CREATE OR REPLACE FUNCTION public.save_product(p_business_id uuid, p_product jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_id    UUID := NULLIF(p_product ->> 'id', '')::UUID;
    v_name  TEXT := NULLIF(trim(COALESCE(p_product ->> 'name', '')), '');
    x       JSONB;
    v_vid   UUID;
    v_keep  UUID[] := '{}';
    v_stock INTEGER;
    r       RECORD;
BEGIN
    IF NOT public.is_member_of(p_business_id) THEN
        RAISE EXCEPTION 'not a member of this business' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'اكتب اسم المنتج.' USING HINT = 'no_name'; END IF;
    IF jsonb_array_length(COALESCE(p_product -> 'variants', '[]')) = 0 THEN
        RAISE EXCEPTION 'المنتج محتاج اختيار واحد على الأقل.' USING HINT = 'no_variant';
    END IF;
    IF (SELECT count(*) <> count(DISTINCT public.variant_sku_key(e ->> 'sku'))
          FROM jsonb_array_elements(p_product -> 'variants') e
         WHERE public.variant_sku_key(e ->> 'sku') <> '') THEN
        RAISE EXCEPTION 'فيه كود (SKU) متكرر بين اختيارات المنتج.' USING HINT = 'sku_taken';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.products (business_id, name, description, archived)
        VALUES (p_business_id, v_name, NULLIF(trim(COALESCE(p_product ->> 'description', '')), ''),
                COALESCE((p_product ->> 'archived')::BOOLEAN, false))
        RETURNING id INTO v_id;
    ELSE
        UPDATE public.products
           SET name = v_name,
               description = NULLIF(trim(COALESCE(p_product ->> 'description', '')), ''),
               archived = COALESCE((p_product ->> 'archived')::BOOLEAN, archived)
         WHERE id = v_id AND business_id = p_business_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'المنتج ده مش موجود.' USING HINT = 'not_found'; END IF;
    END IF;

    FOR x IN SELECT * FROM jsonb_array_elements(p_product -> 'variants') LOOP
        v_vid := NULLIF(x ->> 'id', '')::UUID;
        IF v_vid IS NOT NULL THEN
            -- Never the stock: that moves with orders and the stock page.
            UPDATE public.variants
               SET title = COALESCE(NULLIF(trim(x ->> 'title'), ''), 'Default'),
                   sku = NULLIF(trim(COALESCE(x ->> 'sku', '')), ''),
                   sale_price = GREATEST(0, COALESCE((x ->> 'sale_price')::NUMERIC, 0)),
                   cost_price = GREATEST(0, COALESCE((x ->> 'cost_price')::NUMERIC, 0)),
                   track_inventory = COALESCE((x ->> 'track_inventory')::BOOLEAN, false),
                   archived = false
             WHERE id = v_vid AND product_id = v_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'اختيار مش موجود في المنتج ده.' USING HINT = 'not_found'; END IF;
        ELSE
            v_stock := GREATEST(0, COALESCE((x ->> 'stock_qty')::INTEGER, 0));
            INSERT INTO public.variants (business_id, product_id, title, sku, sale_price, cost_price, track_inventory, stock_qty)
            VALUES (p_business_id, v_id, COALESCE(NULLIF(trim(x ->> 'title'), ''), 'Default'),
                    NULLIF(trim(COALESCE(x ->> 'sku', '')), ''),
                    GREATEST(0, COALESCE((x ->> 'sale_price')::NUMERIC, 0)),
                    GREATEST(0, COALESCE((x ->> 'cost_price')::NUMERIC, 0)),
                    COALESCE((x ->> 'track_inventory')::BOOLEAN, false), v_stock)
            RETURNING id INTO v_vid;
            IF v_stock > 0 THEN
                INSERT INTO public.inventory_transactions (business_id, variant_id, quantity_change, transaction_type, note)
                VALUES (p_business_id, v_vid, v_stock, 'restock', 'رصيد أول المدة — by ' || COALESCE(auth.jwt() ->> 'email', 'system'));
            END IF;
        END IF;
        v_keep := v_keep || v_vid;
    END LOOP;

    -- Variants taken out: deleted, or archived when orders or bundles use them.
    FOR r IN SELECT vv.id FROM public.variants vv WHERE vv.product_id = v_id AND NOT (vv.id = ANY (v_keep)) LOOP
        IF EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.variant_id = r.id)
           OR EXISTS (SELECT 1 FROM public.bundle_variant_items bi WHERE bi.variant_id = r.id) THEN
            UPDATE public.variants SET archived = true WHERE id = r.id;
        ELSE
            DELETE FROM public.variants WHERE id = r.id;
        END IF;
    END LOOP;

    RETURN v_id;
END $function$;

NOTIFY pgrst, 'reload schema';
