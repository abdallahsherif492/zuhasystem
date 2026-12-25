import { isSameOrder, storeOrderId } from '@/lib/store-order-id';
import { activeLast } from "@/lib/products";
import { firstWorkingImage, productPhotoCandidates } from "@/lib/product-photos";
import { processOutbox } from "@/lib/whatsapp/outbox";
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { logIntegrationActivity } from '@/lib/logs/integration-logger';
import { readDeliveryRate } from '@/lib/easyorders-delivery-rate';
import { attributionOf } from '@/lib/ads/attribution';
import { CUSTOMER_SHIPPING, governorateFromAddress } from '@/lib/egypt-places';
import { normalizeGovernorate } from '@/lib/governorates';
import { bundleSkuIndex, expandBundle, loadBundles, type Bundle } from '@/lib/bundles';

// Dictionary for Governorate mapping (Arabic to English)
// Values here MUST match the courier rate card keys and the governorate
// dropdown in platform-orders. They did not: this table produced 'Al Sharqia',
// 'Gharbia', 'Qalyubia', 'Kafr El Sheikh', 'Asyut' and 'Faiyum' while the rest
// of the app uses 'Sharkia', 'Gharbiya', 'Qaliubiya', 'Kafr Al Sheikh',
// 'Assiut' and 'Fayoum'. Those orders matched no shipping rate and could not be
// filtered by governorate either.
/**
 * A price a pound short of a round one (99, 149, 299, 389…) goes up by that
 * pound when the order comes in, before the confirmation is sent: the owner's
 * rule, so the customer is told, and the courier collects, the round figure.
 */
const roundUpOne = (price: number) => (Number.isInteger(price) && price > 0 && price % 10 === 9 ? price + 1 : price);

const GOVERNORATE_MAPPING: Record<string, string> = {
    'القاهرة': 'Cairo',
    'الاسكندرية': 'Alexandria',
    'الإسكندرية': 'Alexandria',
    'الجيزة': 'Giza',
    'القليوبية': 'Qaliubiya',
    'الدقهلية': 'Dakahlia',
    'الشرقية': 'Sharkia',
    'المنوفية': 'Monufia',
    'الغربية': 'Gharbiya',
    'البحيرة': 'Beheira',
    'كفر الشيخ': 'Kafr Al Sheikh',
    'دمياط': 'Damietta',
    'بورسعيد': 'Port Said',
    'الإسماعيلية': 'Ismailia',
    'الاسماعيلية': 'Ismailia',
    'السويس': 'Suez',
    'مطروح': 'Matrouh',
    'البحر الأحمر': 'Red Sea',
    'البحر الاحمر': 'Red Sea',
    'شمال سيناء': 'North Sinai',
    'جنوب سيناء': 'South Sinai',
    'بني سويف': 'Beni Suef',
    'المنيا': 'Minya',
    'الفيوم': 'Fayoum',
    'أسيوط': 'Assiut',
    'اسيوط': 'Assiut',
    'سوهاج': 'Sohag',
    'قنا': 'Qena',
    'الأقصر': 'Luxor',
    'الاقصر': 'Luxor',
    'أسوان': 'Aswan',
    'اسوان': 'Aswan',
    'الوادي الجديد': 'New Valley'
};

export async function POST(request: Request) {
    let rawBody = "";
    let requestHeaders: Record<string, string> = {};
    let businessIdForCatch: string | null = null;
    const startedAt = Date.now();
    let businessFound = false;
    
    try {
        const { searchParams } = new URL(request.url);
        const businessId = searchParams.get('business');
        const token = searchParams.get('token');

        // Extract headers for debugging
        request.headers.forEach((value, key) => {
            requestHeaders[key] = value;
        });

        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
        const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlbGtra251eWdqZWptcWN2eWV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY1MTU5NDAsImV4cCI6MjA4MjA5MTk0MH0.7q4Vyfz0CxAHCy49bKU6iy9xay0IxsqtMe4UATcg_cU";
        
        const supabase = createClient(supabaseUrl, supabaseKey, {
            auth: { persistSession: false }
        });

        // Try reading body early
        rawBody = await request.text();

        // 1. Every request that reaches us is written to the integration log
        // (Settings → Integrations), with what came of it. This used to go to
        // a `webhook_logs` table that was never created, so nothing was kept:
        // when EasyOrders stopped sending — its store was suspended for an
        // unpaid subscription — there was no way to tell "nothing arrived"
        // from "something arrived and we refused it".
        let parsedForLog: Record<string, unknown> | null = null;
        try { parsedForLog = rawBody ? JSON.parse(rawBody) : null; } catch { parsedForLog = null; }
        const lines = parsedForLog?.cart_items ?? parsedForLog?.items;
        const received = {
            event_type: parsedForLog?.event_type ?? null,
            easyorders_id: parsedForLog?.id ?? parsedForLog?.order_id ?? null,
            status: parsedForLog?.status ?? null,
            total: parsedForLog?.total_cost ?? parsedForLog?.total ?? null,
            items: Array.isArray(lines) ? lines.length : null,
            body_bytes: rawBody.length,
            user_agent: requestHeaders['user-agent'] ?? null,
            from_ip: requestHeaders['x-forwarded-for']?.split(',')[0]?.trim() ?? null,
        };
        // Only a business that exists can own a log line; a request naming
        // any other is logged with no business, and the id it gave.
        const log = async (status: "success" | "error" | "info", message: string, extra?: Record<string, unknown>) => {
            const owner = businessId && businessFound ? businessId : null;
            await logIntegrationActivity(owner, "EasyOrders", status, `Webhook: ${message}`,
                { ...received, ...(owner ? {} : { business_in_url: businessId ?? null }), ...extra });
        };
        businessIdForCatch = businessId;

        if (!businessId || !token) {
            await log("error", "rejected, the URL has no business or token");
            return NextResponse.json({ success: false, error: 'Missing business or token query parameters in the URL' }, { status: 200 });
        }

        // Written the moment a request arrives, before anything that could
        // fail or run out of time: if a request reaches us and then dies, this
        // line is the proof it arrived. (If the business id is wrong the
        // insert is refused, and the rejection below says so in the logs.)
        await logIntegrationActivity(businessId, "EasyOrders", "info",
            `Webhook: request arrived${received.easyorders_id ? ` for order ${received.easyorders_id}` : ""}${received.event_type ? ` (${received.event_type})` : ""}`,
            { ...received, host: requestHeaders['host'] ?? null });

        // 2. Verify token
        const { data: business, error: businessError } = await supabase
            .from('businesses')
            .select('theme_config')
            .eq('id', businessId)
            .single();

        if (businessError || !business) {
            await log("error", "rejected, no business with the id in the URL");
            return NextResponse.json({ success: false, error: 'Business not found. Check if the business ID in URL is correct.' }, { status: 200 });
        }

        businessFound = true;

        if (business.theme_config?.easyorders_token !== token) {
            await log("error", "rejected, wrong token. Copy the webhook URL from Settings into EasyOrders again.");
            return NextResponse.json({ success: false, error: 'Invalid token. Please regenerate your Webhook URL in settings and update EasyOrders.' }, { status: 200 });
        }

        // 3. Parse Payload
        let payload;
        try {
            payload = JSON.parse(rawBody);
        } catch (e) {
            await log("error", "rejected, the body is not JSON", { body_preview: rawBody.slice(0, 300) });
            return NextResponse.json({ success: false, error: 'Invalid JSON payload structure received' }, { status: 200 });
        }
        
        // Ignore status update events for now
        if (payload.event_type === 'order-status-update') {
            await log("info", `status update received${received.status ? ` (${received.status})` : ""}, not applied`);
            return NextResponse.json({ success: true, message: 'Status update ignored' }, { status: 200 });
        }
        
        // Basic check to prevent duplicate webhooks if easyorders provides an ID
        const easyOrderId = payload.id?.toString() || payload.order_id?.toString() || null;
        if (!easyOrderId) {
            await log("error", "rejected, the order has no id", { payload_keys: Object.keys(payload || {}).slice(0, 40) });
            return NextResponse.json({ error: 'Missing order ID' }, { status: 400 });
        }

        // limit(1): with two copies saved, maybeSingle finds "nothing" and a third is added.
        const { data: existingOrders } = await supabase
            .from('orders')
            .select('id, customer_info')
            .eq('easyorders_id', easyOrderId)
            .eq('business_id', businessId)
            .order('created_at')
            .limit(1);
        const existingOrder = existingOrders?.[0];

        // EasyOrders' rating of how likely this customer is to take the
        // parcel (lib/easyorders-delivery-rate.ts). Shown to whoever calls to
        // confirm; still null if EasyOrders had not finished rating them.
        const deliveryRate = readDeliveryRate(payload.metadata);

        if (existingOrder) {
            if (deliveryRate && !existingOrder.customer_info?.delivery_rate) {
                await supabase.from('orders')
                    .update({ customer_info: { ...(existingOrder.customer_info || {}), delivery_rate: deliveryRate } })
                    .eq('id', existingOrder.id).eq('business_id', businessId);
            }
            await log("info", `order ${easyOrderId} received again, already in the system as #${String(existingOrder.id).slice(0, 8)}`);
            return NextResponse.json({ message: 'Order already processed' }, { status: 200 });
        }

        // 3. Customer Info Mapping
        const customerName = payload.full_name || payload.customer_name || payload.customer?.name || "Unknown Customer";
        const phone1 = payload.phone || payload.customer?.phone || "";
        const phone2 = payload.phone2 || payload.customer?.phone2 || "";
        const address = payload.address || payload.shipping?.address || "";
        const rawGov = payload.government || payload.governorate || payload.shipping?.city || payload.city || "";
        const chosenGov = GOVERNORATE_MAPPING[rawGov.trim()] || normalizeGovernorate(rawGov) || rawGov;
        // The governorate the address is in, when the customer left it on the
        // default or picked another (lib/egypt-places.ts). Moved only when the
        // address is certain and does not also name the one picked; a likely
        // one (a short name, a typo) only flags the order for the moderator.
        const where = governorateFromAddress(address);
        const govFixed = !!where.governorate && where.governorate !== chosenGov && !where.governorates.includes(chosenGov);
        const govCheck = !govFixed && !!where.suggest && where.suggest !== chosenGov && !where.governorates.includes(chosenGov);
        const mappedGov = govFixed ? where.governorate! : chosenGov;

        const customerInfo = {
            name: customerName,
            phone: phone1,
            phone2: phone2,
            address: address,
            governorate: mappedGov,
            raw_easyorders_gov: rawGov,
            ...(govFixed ? { gov_chosen: chosenGov, gov_fixed_from_address: where.places } : {}),
            ...(govCheck ? { gov_suggest: where.suggest, gov_places: where.places } : {}),
            ...(deliveryRate ? { delivery_rate: deliveryRate } : {}),
        };

        // Let's create or find the customer based on phone number and business ID
        let customerId = null;
        if (phone1) {
            const { data: existingCustomers } = await supabase
                .from('customers')
                .select('id')
                .eq('phone', phone1)
                .eq('business_id', businessId)
                .limit(1);

            if (existingCustomers && existingCustomers.length > 0) {
                customerId = existingCustomers[0].id;
            } else {
                // Create customer
                const { data: newCustomer } = await supabase
                    .from('customers')
                    .insert({
                        business_id: businessId,
                        name: customerName,
                        phone: phone1,
                        phone2: phone2,
                        address: address,
                        governorate: mappedGov
                    })
                    .select('id')
                    .single();
                
                if (newCustomer) {
                    customerId = newCustomer.id;
                }
            }
        }

        // 4. Calculate Shipping and Total
        // The coupon: EasyOrders sends its name (a code like «zuha10», or an
        // automatic offer's title), the money it took off, and what shipping is
        // left after it (a free-shipping coupon makes it 0).
        const coupon = (payload.coupon_result || {}) as { total_discount?: number; order_discount?: number; final_shipping?: number };
        const couponDiscount = Math.round((Number(coupon.total_discount ?? payload.coupon_discount ?? 0) || 0) * 100) / 100;
        const couponCode = String(payload.coupon_code || "").trim();
        let shippingCost = coupon.final_shipping !== undefined && coupon.final_shipping !== null
            ? Number(coupon.final_shipping) || 0
            : parseFloat(payload.shipping_cost || payload.shipping || 0);

        // What the courier charges us, as opposed to shippingCost which is what
        // the customer was charged. Nothing set this for platform orders, so the
        // courier's fee was missing from the books on every order that came in
        // this way — 4,388 collected orders and roughly 336,100 EGP of real cost
        // that never appeared, which flatters profit on every report that uses it.
        let actualShippingCost = 0;
        try {
            const { data: defaultCourier } = await supabase
                .from('shipping_companies')
                .select('rates')
                .eq('business_id', businessId)
                .eq('is_default', true)
                .maybeSingle();

            const rate = defaultCourier?.rates?.[mappedGov];
            if (rate !== undefined && rate !== null && rate !== '') {
                actualShippingCost = Number(rate) || 0;
            }
        } catch (e) {
            // A missing rate must not cost us the order. It stays 0 and the
            // backfill migration can pick it up later.
            console.error('[EasyOrders] Could not resolve courier rate:', e);
        }
        // A moved order pays its own governorate's shipping (free shipping stays free).
        let shipDelta = 0;
        if (govFixed && shippingCost > 0 && CUSTOMER_SHIPPING[mappedGov] !== undefined && CUSTOMER_SHIPPING[chosenGov] !== undefined) {
            shipDelta = CUSTOMER_SHIPPING[mappedGov] - CUSTOMER_SHIPPING[chosenGov];
            shippingCost = Math.max(0, shippingCost + shipDelta);
        }
        if (govFixed) await log("info", `order ${easyOrderId}: governorate ${chosenGov} → ${mappedGov} from the address (${where.places.join("، ")})${shipDelta ? `, shipping ${shipDelta > 0 ? "+" : ""}${shipDelta}` : ""}`);

        let calculatedSubtotal = 0;
        /** The pounds roundUpOne added, so EasyOrders' own total still checks out. */
        let roundedBy = 0;
        let calculatedTotalCost = 0;

        // Extract items
        const rawItems = payload.cart_items || payload.items || payload.line_items || [];
        
        // We need to fetch all variants to match SKUs
        const { data: allVariants } = await supabase
            .from('variants')
            .select('id, sku, sale_price, cost_price, title, product_id, archived, products(archived)')
            .eq('business_id', businessId);

        // Helper to normalize strings for better matching
        const normalizeStr = (str: any) => (str || "").toString().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

        // EasyOrders nests per-item data under `product` and `variant` (the SKU
        // lookup below already has to search all three levels), and quantity is
        // not always at the top. `parseInt(item.quantity || ... || 1)` silently
        // fell back to 1 whenever it sat somewhere unexpected, which records a
        // three-piece order as one piece — the line, the subtotal and the total
        // all agree with each other and all understate the order, so nothing
        // looks wrong until the courier hands over a different amount.
        const readQty = (item: any): number => {
            const candidates = [
                item?.quantity, item?.qty, item?.count, item?.amount,
                item?.variant?.quantity, item?.product?.quantity,
            ];
            for (const c of candidates) {
                if (c === null || c === undefined || c === "") continue;
                const n = Math.floor(Number(c));
                if (Number.isFinite(n) && n > 0) return n;
            }
            return 1;
        };

        const variantsMap = new Map();
        if (allVariants) {
            activeLast(allVariants).forEach(v => {
                if (v.sku) variantsMap.set(normalizeStr(v.sku), v);
            });
        }

        // EasyOrders has no bundles: a bundle there is one product with one
        // SKU. That SKU is looked up among our bundles and the line is written
        // as the bundle's products, each at its share of what EasyOrders
        // charged (lib/bundles.ts). Before 20261108_bundles.sql is run the
        // lookup fails and there are simply no bundles.
        const { bundles } = await loadBundles(supabase, businessId).catch(() => ({ bundles: [] as Bundle[] }));
        const bundlesBySku = bundleSkuIndex(bundles);

        const processedItems: Record<string, unknown>[] = [];

        for (const item of rawItems) {
            // EasyOrders puts sku in product.sku or variant.taager_code
            let itemSku = normalizeStr(item.variant?.taager_code || item.product?.sku || item.sku || "");
            const itemQty = readQty(item);
            let itemPrice = parseFloat(item.price || 0);
            const paidPrice = itemPrice;
            const itemName = item.product?.name || item.name || item.title || "Unknown Item";

            const matchedVariant = itemSku ? variantsMap.get(itemSku) : null;
            const matchedBundle = !matchedVariant && itemSku ? bundlesBySku.get(itemSku) : null;

            if (matchedBundle && matchedBundle.variant.items.length) {
                // EasyOrders' price is for one bundle; 0 means it sent none.
                if (itemPrice > 0) { itemPrice = roundUpOne(itemPrice); roundedBy += (itemPrice - paidPrice) * itemQty; }
                const lines = expandBundle(matchedBundle.variant, itemQty, itemPrice > 0 ? itemPrice : null);
                for (const line of lines) {
                    calculatedSubtotal += line.price_at_sale * line.quantity;
                    calculatedTotalCost += line.cost_at_sale * line.quantity;
                    processedItems.push({
                        variant_id: line.variant_id,
                        quantity: line.quantity,
                        price_at_sale: line.price_at_sale,
                        cost_at_sale: line.cost_at_sale,
                        bundle_variant_id: line.bundle_variant_id,
                        unmapped_name: null,
                        unmapped_sku: null,
                    });
                }
                continue;
            }

            let variantId = null;
            let costAtSale = 0;

            if (matchedVariant) {
                variantId = matchedVariant.id;
                costAtSale = matchedVariant.cost_price || 0;
                // We use the price from the payload, but if it's 0 or missing we could fallback to matchedVariant.sale_price
                if (!itemPrice && matchedVariant.sale_price) {
                    itemPrice = matchedVariant.sale_price;
                }
            }

            const before = itemPrice;
            itemPrice = roundUpOne(itemPrice);
            roundedBy += (itemPrice - before) * itemQty;
            calculatedSubtotal += (itemPrice * itemQty);
            calculatedTotalCost += (costAtSale * itemQty);

            processedItems.push({
                variant_id: variantId,
                quantity: itemQty,
                price_at_sale: itemPrice,
                cost_at_sale: costAtSale,
                unmapped_name: !variantId ? itemName : null,
                unmapped_sku: !variantId ? item.sku : null
            });
        }

        // What the customer pays: the lines and shipping, less the coupon (the
        // discount column; orders/[id] and the waybill read it the same way).
        const discountOnLines = Math.max(0, couponDiscount - (Number((payload.coupon_result || {}).shipping_discount) || 0));
        const totalAmount = Math.max(0, Math.round((calculatedSubtotal + shippingCost - discountOnLines) * 100) / 100);

        // EasyOrders states its own total. Ours is derived from the lines we
        // managed to parse, so a disagreement means we misread the payload —
        // a quantity in an unexpected field, a missing line, a price nested
        // somewhere new. There is no safe way to guess which side is right, so
        // the order keeps our figure but is tagged and logged with the payload
        // that produced it, and the reviewer is told before it moves on.
        // Without this the two totals never meet and the mistake only surfaces
        // when the courier hands over a different amount weeks later.
        const payloadTotal = [
            payload.total_cost, payload.total, payload.total_price,
            payload.grand_total, payload.order_total,
        ].map(Number).find(n => Number.isFinite(n) && n > 0);

        const totalMismatch = payloadTotal !== undefined
            && Math.abs(payloadTotal + roundedBy + shipDelta - totalAmount) > 1;

        if (totalMismatch) {
            await logIntegrationActivity(
                businessId, "EasyOrders", "error",
                `Order ${easyOrderId}: EasyOrders says ${payloadTotal} EGP, we calculated ${totalAmount} EGP from its items. Held for review.`,
                {
                    easyorders_id: easyOrderId,
                    their_total: payloadTotal,
                    our_total: totalAmount,
                    our_subtotal: calculatedSubtotal,
                    shipping_cost: shippingCost,
                    parsed_items: processedItems.map(i => ({ quantity: i.quantity, price_at_sale: i.price_at_sale })),
                    raw_items: rawItems,
                }
            );
        }

        // 5. Create Order
        const orderRow = {
                id: storeOrderId('easyorders', businessId, easyOrderId),
                business_id: businessId,
                customer_id: customerId,
                customer_info: customerInfo,
                created_at: payload.created_at || payload.date || payload.order_date || new Date().toISOString(),
                status: 'Waiting',
                channel: 'Website',
                tags: [
                    'easyorders',
                    ...(totalMismatch ? ['total-mismatch'] : []),
                    ...(roundedBy > 0 ? [`rounded+${roundedBy}`] : []),
                    ...(govFixed ? ['gov-fixed'] : []),
                    ...(govCheck ? ['gov-check'] : []),
                    // The coupon, so offers can be followed (whatsapp delivered-offer stats).
                    ...(couponCode ? [`coupon:${couponCode.toLowerCase()}`] : []),
                ],
                discount: discountOnLines,
                subtotal: calculatedSubtotal,
                shipping_cost: shippingCost,
                actual_shipping_cost: actualShippingCost,
                total_amount: totalAmount,
                total_cost: calculatedTotalCost,
                easyorders_id: easyOrderId,
                payment_status: 'Not Paid',
                paid_amount: 0,
                // Which ad brought it (utm tags and the visit), for the ads engine (20261204).
                attribution: attributionOf(payload),
        };
        let { data: newOrder, error: orderError } = await supabase.from('orders').insert(orderRow).select('id').single();
        if (orderError && /attribution/.test(orderError.message)) {
            // 20261204 not run yet: the order without where it came from, never lost.
            const { attribution: _skip, ...withoutAttribution } = orderRow;
            void _skip;
            ({ data: newOrder, error: orderError } = await supabase.from('orders').insert(withoutAttribution).select('id').single());
        }

        if (isSameOrder(orderError)) {
            await log("info", `order ${easyOrderId} received twice at once, saved once`);
            return NextResponse.json({ message: 'Order already processed' }, { status: 200 });
        }
        if (orderError || !newOrder) {
            console.error("Order Insert Error:", orderError);
            await log("error", `order ${easyOrderId} could not be saved: ${orderError?.message}`);
            return NextResponse.json({ success: false, error: 'Failed to create order in database', details: orderError?.message }, { status: 200 });
        }

        // 6. Create Order Items
        //
        // business_id is required here. It was missing, so every EasyOrders
        // line item was written with a NULL tenant — 942 of them — and any
        // later update scoped by business_id matched zero rows and silently
        // did nothing. The Shopify webhook already sets it.
        const itemsToInsert = processedItems.map(item => ({
            ...item,
            business_id: businessId,
            order_id: newOrder.id
        }));

        if (itemsToInsert.length > 0) {
            const { error: itemsError } = await supabase
                .from('order_items')
                .insert(itemsToInsert);

            if (itemsError) {
                console.error("Order Items Insert Error:", itemsError);
                await logIntegrationActivity(businessId, "EasyOrders", "error",
                    `Order ${newOrder.id} saved but its items failed to insert: ${itemsError.message}`);
            }
        }

        // The product's photo, from the store, for the WhatsApp confirmation
        // and the chats (products.image_url, 20261125). Only where none is set.
        // The product's main picture (thumb) first, then its others; the first
        // that opens is kept. Products that have one are skipped.
        try {
            const wanted = new Map<string, unknown[]>();
            for (const item of rawItems) {
                const sku = normalizeStr(item.variant?.taager_code || item.product?.sku || item.sku || "");
                const v = sku ? variantsMap.get(sku) : null;
                if (v?.product_id && !wanted.has(v.product_id)) wanted.set(v.product_id, [item.thumb, ...productPhotoCandidates(item.product)]);
            }
            if (wanted.size) {
                const { data: bare } = await supabase.from("products").select("id").in("id", [...wanted.keys()]).is("image_url", null);
                for (const { id } of bare || []) {
                    const url = await firstWorkingImage(wanted.get(id) as string[]);
                    if (url) await supabase.from("products").update({ image_url: url }).eq("id", id).eq("business_id", businessId).is("image_url", null);
                }
            }
        } catch { /* before 20261125: no column yet */ }

        // The WhatsApp confirmation, now that the items are in (20261125).
        try { await processOutbox({ orderId: newOrder.id }); } catch (e) { console.error("WhatsApp confirmation:", e); }

        // Whoever was a "missed order" with this phone has now ordered
        // (20261025_missed_leads.sql; harmless before it is run).
        if (phone1) {
            const { error: leadErr } = await supabase.rpc("missed_leads_mark_converted", { p_business_id: businessId, p_phone: phone1, p_order_id: newOrder.id });
            if (leadErr && !/missed_leads_mark_converted|schema cache/i.test(leadErr.message)) console.error("[EasyOrders] missed lead link failed:", leadErr.message);
        }

        await log("success", `new order #${String(newOrder.id).slice(0, 8)} from EasyOrders (${totalAmount} EGP, ${processedItems.length} item${processedItems.length === 1 ? "" : "s"})`,
            { order_id: newOrder.id, took_ms: Date.now() - startedAt });
        return NextResponse.json({ success: true, order_id: newOrder.id }, { status: 200 });

    } catch (error: any) {
        console.error("Webhook Error:", error);
        if (businessFound && businessIdForCatch) {
            await logIntegrationActivity(businessIdForCatch, "EasyOrders", "error",
                `Webhook: failed with an exception: ${error?.message || String(error)}`);
        }
        return NextResponse.json({ success: false, error: 'Internal Server Error', details: error?.message || String(error) }, { status: 200 });
    }
}
