import { activeLast } from "@/lib/products";
import { isSameOrder, storeOrderId } from '@/lib/store-order-id';
import { processOutbox } from '@/lib/whatsapp/outbox';
import { normalizeEgyptianPhone } from '@/lib/leads/bot-score';
import { CUSTOMER_SHIPPING, governorateFromAddress } from '@/lib/egypt-places';
import { normalizeGovernorate } from '@/lib/governorates';
import { bundleSkuIndex, expandBundle, loadBundles, skuKey, type Bundle } from '@/lib/bundles';
import type { Attribution } from '@/lib/ads/attribution';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { dbFetch } from '@/lib/db-fetch';
import crypto from 'crypto';
import { logBusinessAction } from '@/lib/logs/actions-logger';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlbGtra251eWdqZWptcWN2eWV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY1MTU5NDAsImV4cCI6MjA4MjA5MTk0MH0.7q4Vyfz0CxAHCy49bKU6iy9xay0IxsqtMe4UATcg_cU";
const supabase = createClient(supabaseUrl, supabaseKey, { global: { fetch: dbFetch() } });

// GET handler for health checks and verification
export async function GET() {
    return NextResponse.json({ message: 'Shopify Webhook Endpoint Active' }, { status: 200 });
}

export async function POST(req: Request) {
    let requestHeaders: Record<string, string> = {};
    
    try {
        const topic = req.headers.get('x-shopify-topic') || '';
        const shopHeader = req.headers.get('x-shopify-shop-domain') || '';
        const hmacHeader = req.headers.get('x-shopify-hmac-sha256') || '';

        req.headers.forEach((value, key) => {
            requestHeaders[key] = value;
        });

        // Read raw body text for HMAC validation and parsing
        const rawBody = await req.text();

        // (Every request used to be written to webhook_logs, a table that was
        // never created: ~4,000 refused writes a day. Nothing reads it.)

        console.log(`[Shopify Webhook Debug] Received request. Topic: ${topic}, Shop: ${shopHeader}`);

        // HMAC Signature Verification if webhook secret is configured
        const webhookSecret = process.env.SHOPIFY_WEBHOOK_SECRET || process.env.SHOPIFY_API_SECRET;
        if (webhookSecret && hmacHeader) {
            const calculatedHmac = crypto
                .createHmac('sha256', webhookSecret)
                .update(rawBody, 'utf8')
                .digest('base64');

            if (calculatedHmac !== hmacHeader) {
                console.warn('[Shopify Webhook Debug] Invalid HMAC signature for shop:', shopHeader);
                return NextResponse.json({ error: 'Invalid HMAC signature' }, { status: 401 });
            }
            console.log(`[Shopify Webhook Debug] HMAC signature verified.`);
        } else {
             console.log(`[Shopify Webhook Debug] No HMAC secret configured, skipping signature validation.`);
        }

        // Acknowledge non-order topics or pings with 200 OK so Shopify does not disable webhook
        if (topic && !topic.startsWith('orders/') && !topic.startsWith('checkouts/')) {
            console.log(`[Shopify Webhook Debug] Acknowledged ignored topic: ${topic}`);
            return NextResponse.json({ message: `Topic '${topic}' acknowledged` }, { status: 200 });
        }

        let body: any = {};
        try {
            body = JSON.parse(rawBody);
            console.log(`[Shopify Webhook Debug] Successfully parsed JSON payload. Order ID: ${body.id}`);
        } catch (e) {
            console.error('[Shopify Webhook Debug] Failed to parse JSON body');
            return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
        }

        if (!body || !body.id) {
            console.log('[Shopify Webhook Debug] Empty payload or test ping received');
            return NextResponse.json({ message: 'Payload received successfully' }, { status: 200 });
        }

        // Parse businessId from URL query parameter
        const { searchParams } = new URL(req.url);
        const queryBusinessId = searchParams.get('businessId') || searchParams.get('business');
        console.log(`[Shopify Webhook Debug] queryBusinessId from URL: ${queryBusinessId}`);

        let businessId = '';
        if (queryBusinessId) {
            const { data: b, error: bError } = await supabase
                .from('businesses')
                .select('id')
                .eq('id', queryBusinessId)
                .maybeSingle();
            if (bError) throw new Error(`business lookup: ${bError.message}`);
            if (b) {
                businessId = b.id;
                console.log(`[Shopify Webhook Debug] Business found by query ID: ${businessId}`);
            } else {
                 console.log(`[Shopify Webhook Debug] Business NOT found by query ID: ${queryBusinessId}`);
            }
        }

        if (!businessId) {
            console.log(`[Shopify Webhook Debug] Falling back to domain matching...`);
            // Fallback: Find business by shopify_store_domain in theme_config
            const { data: businesses, error: bizError } = await supabase
                .from('businesses')
                .select('id, theme_config');

            if (bizError) {
                console.error('[Shopify Webhook Debug] Error fetching businesses:', bizError.message);
            }

            const matchedBiz = (businesses || []).find(b => {
                const domain = b.theme_config?.integrations?.platforms?.shopify?.storeDomain || b.theme_config?.shopify_store_domain || '';
                const normalizedDomain = domain.replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
                const normalizedShop = shopHeader.replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
                return normalizedDomain && (normalizedDomain.includes(normalizedShop) || normalizedShop.includes(normalizedDomain));
            });

            businessId = matchedBiz ? matchedBiz.id : '';
            if (businessId) {
                console.log(`[Shopify Webhook Debug] Business found by domain match: ${businessId}`);
            }
        }

        if (!businessId) {
            console.error('[Shopify Webhook Debug] No business found for query ID:', queryBusinessId, 'or shop domain:', shopHeader);
            return NextResponse.json({ error: 'Business not found for Shopify store' }, { status: 404 });
        }


        // An abandoned checkout (checkouts/create, checkouts/update): kept as a
        // missed order. After 15 minutes without an order from that phone,
        // promoteCheckouts makes it a Waiting order with the whole cart, and the
        // WhatsApp confirmation goes to the customer like any new order.
        if (topic.startsWith('checkouts/')) {
            const result = await captureCheckout(businessId, body);
            await promoteCheckouts(businessId);
            return NextResponse.json({ message: 'Checkout received', ...result }, { status: 200 });
        }

        const shopifyOrderId = String(body.id || '');
        const orderName = body.name || `#${body.order_number || body.id}`;
        console.log(`[Shopify Webhook Debug] Processing Order: ${orderName}`);

        // Customer Info parsing across available address and customer objects
        const customerObj = body.customer || {};
        const shippingObj = body.shipping_address || body.billing_address || customerObj.default_address || {};
        const billingObj = body.billing_address || {};

        const firstName = shippingObj.first_name || customerObj.first_name || '';
        const lastName = shippingObj.last_name || customerObj.last_name || '';
        const customerName = `${firstName} ${lastName}`.trim() || customerObj.email || 'Shopify Customer';

        const phone = shippingObj.phone || billingObj.phone || customerObj.phone || customerObj.default_address?.phone || '';
        const addressLine1 = shippingObj.address1 || '';
        const addressLine2 = shippingObj.address2 || '';
        const fullAddress = `${addressLine1} ${addressLine2}`.trim();
        const city = shippingObj.city || billingObj.city || '';
        // Shopify's province names («Kafr el-Sheikh», «Sharqia») onto the
        // system's, which the courier rates and the filters use; then the
        // governorate the address is certainly in, as for EasyOrders
        // (lib/egypt-places.ts): moved when certain, flagged when likely.
        const rawGov = shippingObj.province || shippingObj.city || billingObj.province || '';
        const chosenGov = normalizeGovernorate(rawGov) || rawGov;
        const where = governorateFromAddress(`${shippingObj.address1 || ''} ${shippingObj.address2 || ''} ${shippingObj.city || ''}`);
        const govFixed = !!where.governorate && where.governorate !== chosenGov && !where.governorates.includes(chosenGov);
        const govCheck = !govFixed && !!where.suggest && where.suggest !== chosenGov && !where.governorates.includes(chosenGov);
        const governorate = govFixed ? where.governorate! : chosenGov;

        const customerInfo = {
            name: customerName,
            phone: phone,
            phone2: '',
            address: fullAddress,
            city: city,
            governorate: governorate,
            raw_shopify_gov: rawGov,
            ...(govFixed ? { gov_chosen: chosenGov, gov_fixed_from_address: where.places } : {}),
            ...(govCheck ? { gov_suggest: where.suggest, gov_places: where.places } : {}),
        };
        console.log(`[Shopify Webhook Debug] Customer Info parsed: ${JSON.stringify(customerInfo)}`);

        // Create or find customer based on phone number and business ID (matching easyorders logic)
        let customerId = null;
        if (phone) {
            console.log(`[Shopify Webhook Debug] Searching for existing customer with phone: ${phone}`);
            const { data: existingCustomers, error: searchError } = await supabase
                .from('customers')
                .select('id')
                .eq('phone', phone)
                .eq('business_id', businessId)
                .limit(1);

            if (searchError) console.error(`[Shopify Webhook Debug] Error searching customers: ${searchError.message}`);

            if (existingCustomers && existingCustomers.length > 0) {
                customerId = existingCustomers[0].id;
                console.log(`[Shopify Webhook Debug] Existing customer found: ${customerId}`);
            } else {
                console.log(`[Shopify Webhook Debug] Creating new customer...`);
                // Create customer
                const { data: newCustomer, error: createError } = await supabase
                    .from('customers')
                    .insert({
                        business_id: businessId,
                        name: customerName,
                        phone: phone,
                        phone2: '',
                        address: fullAddress,
                        governorate: governorate
                    })
                    .select('id')
                    .single();
                
                if (createError) console.error(`[Shopify Webhook Debug] Error creating customer: ${createError.message}`);
                
                if (newCustomer) {
                    customerId = newCustomer.id;
                    console.log(`[Shopify Webhook Debug] New customer created: ${customerId}`);
                }
            }
        } else {
            console.log(`[Shopify Webhook Debug] No phone number provided, skipping customer creation.`);
        }

        const lineItems = body.line_items || [];

        // Shipping charged to the customer (total_shipping_price_set, else the shipping lines).
        let shippingCost = Number(body.total_shipping_price_set?.shop_money?.amount || 0);
        if (shippingCost === 0 && Array.isArray(body.shipping_lines)) {
            shippingCost = body.shipping_lines.reduce((sum: number, line: any) => sum + Number(line.price || 0), 0);
        }
        // A moved order pays its own governorate's shipping: the difference between
        // the two on the price list (free shipping stays free).
        let shipDelta = 0;
        if (govFixed && shippingCost > 0 && CUSTOMER_SHIPPING[governorate] !== undefined && CUSTOMER_SHIPPING[chosenGov] !== undefined) {
            shipDelta = CUSTOMER_SHIPPING[governorate] - CUSTOMER_SHIPPING[chosenGov];
            shippingCost = Math.max(0, shippingCost + shipDelta);
        }

        // The lines, priced and costed from the catalogue. cost_at_sale was
        // always 0 here, so every Shopify order showed its whole price as profit.
        const { data: catalogue } = await supabase.from('variants').select('id, sku, cost_price, archived, products(archived)').eq('business_id', businessId);
        const bySku = new Map(activeLast(catalogue || []).filter(v => v.sku).map(v => [String(v.sku).trim().toLowerCase(), v]));
        const { bundles } = await loadBundles(supabase, businessId).catch(() => ({ bundles: [] as Bundle[] }));
        const bundlesBySku = bundleSkuIndex(bundles);
        // A price a pound short of a round one goes up by that pound (the owner's rule, as for EasyOrders).
        const roundUpOne = (price: number) => (Number.isInteger(price) && price > 0 && price % 10 === 9 ? price + 1 : price);
        let roundedBy = 0;
        const lines: { variant_id: string | null; quantity: number; price_at_sale: number; cost_at_sale: number; bundle_variant_id?: string | null; unmapped_name: string | null; unmapped_sku: string | null }[] = [];
        for (const item of lineItems) {
            const sku = String(item.sku || '').trim();
            const quantity = Number(item.quantity || 1);
            const paid = Number(item.price || 0);
            const price = roundUpOne(paid);
            roundedBy += (price - paid) * quantity;
            const variant = sku ? bySku.get(sku.toLowerCase()) : undefined;
            const bundle = !variant && sku ? bundlesBySku.get(skuKey(sku)) : undefined;
            if (bundle && bundle.variant.items.length) {
                for (const l of expandBundle(bundle.variant, quantity, price > 0 ? price : null)) {
                    lines.push({ variant_id: l.variant_id, quantity: l.quantity, price_at_sale: l.price_at_sale, cost_at_sale: l.cost_at_sale, bundle_variant_id: l.bundle_variant_id, unmapped_name: null, unmapped_sku: null });
                }
                continue;
            }
            lines.push({
                variant_id: variant?.id || null, quantity, price_at_sale: price, cost_at_sale: Number(variant?.cost_price) || 0,
                unmapped_name: !variant ? (item.name || item.title || 'Shopify Product') : null, unmapped_sku: !variant ? sku : null,
            });
        }
        const linesTotal = lines.reduce((a, l) => a + l.price_at_sale * l.quantity, 0);
        const totalCost = lines.reduce((a, l) => a + l.cost_at_sale * l.quantity, 0);
        const discount = Math.max(0, Number(body.total_discounts || 0));
        const subtotal = linesTotal;
        const totalAmount = Math.max(0, Math.round((linesTotal + shippingCost - discount) * 100) / 100);
        // Shopify's own total, for the same check EasyOrders gets: a disagreement means a misread payload.
        const theirTotal = Number(body.total_price || 0);
        const totalMismatch = theirTotal > 0 && Math.abs(theirTotal + roundedBy + shipDelta - totalAmount) > 1;

        // What the courier charges us (the default courier's rate card): it was never set, so the books lacked it.
        let actualShippingCost = 0;
        const { data: courier } = await supabase.from('shipping_companies').select('rates').eq('business_id', businessId).eq('is_default', true).maybeSingle();
        const rate = courier?.rates?.[governorate];
        if (rate !== undefined && rate !== null && rate !== '') actualShippingCost = Number(rate) || 0;

        // Which ad brought it: the utm tags on the page it landed on, for the ads engine.
        const attribution = shopifyAttribution(body);

        console.log(`[Shopify Webhook Debug] Financials: Total: ${totalAmount} (Shopify ${theirTotal}), Subtotal: ${subtotal}, Shipping: ${shippingCost}, Cost: ${totalCost}`);

        // Hardcode payment status to Not Paid (ignoring Shopify financial_status as requested)
        const paymentStatus = 'Not Paid';
        const paidAmount = 0;

        // Check if order already exists
        console.log(`[Shopify Webhook Debug] Checking if order ${shopifyOrderId} already exists...`);
        // limit(1), not maybeSingle: with two copies saved, maybeSingle is an
        // error, which read as "not found", so each of Shopify's retries added
        // another copy (order #1175 was saved 9 times on 24 Dec 2026).
        const { data: existingOrders, error: existingError } = await supabase
            .from('orders')
            .select('id')
            .eq('business_id', businessId)
            .eq('shopify_id', shopifyOrderId)
            .order('created_at')
            .limit(1);
        // No answer is not "no order": a 500, and Shopify sends it again.
        if (existingError) throw new Error(`existing order check: ${existingError.message}`);

        let orderId = existingOrders?.[0]?.id;
        let isNewOrder = false;

        if (!orderId) {
            isNewOrder = true;
            console.log(`[Shopify Webhook Debug] Inserting new order into database...`);
            const { data: newOrder, error: insertError } = await supabase
                .from('orders')
                .insert({
                    id: storeOrderId('shopify', businessId, shopifyOrderId),
                    business_id: businessId,
                    customer_id: customerId,
                    shopify_id: shopifyOrderId,
                    customer_info: customerInfo,
                    status: 'Waiting',
                    subtotal: subtotal,
                    discount: discount,
                    total_amount: totalAmount,
                    total_cost: totalCost,
                    shipping_cost: shippingCost,
                    actual_shipping_cost: actualShippingCost,
                    attribution: attribution,
                    channel: 'Website',
                    tags: [
                        'shopify', orderName,
                        ...(totalMismatch ? ['total-mismatch'] : []),
                        ...(roundedBy > 0 ? [`rounded+${roundedBy}`] : []),
                        ...(govFixed ? ['gov-fixed'] : []),
                        ...(govCheck ? ['gov-check'] : []),
                    ],
                    notes: body.note || '',
                    payment_status: paymentStatus,
                    paid_amount: paidAmount,
                    created_at: body.created_at ? new Date(body.created_at).toISOString() : new Date().toISOString()
                })
                .select('id')
                .single();

            if (isSameOrder(insertError)) {
                // The same order from another webhook, saved a moment ago: that one adds its items and message.
                return NextResponse.json({ success: true, message: 'Order already processed' }, { status: 200 });
            }
            if (insertError) {
                console.error('[Shopify Webhook Debug] Order Insert Error:', insertError);
                throw insertError;
            }
            orderId = newOrder.id;
            console.log(`[Shopify Webhook Debug] Order successfully inserted with ID: ${orderId}`);
        } else {
             console.log(`[Shopify Webhook Debug] Order already exists with ID: ${orderId}, skipping insert.`);
        }

        // Process line items
        if (isNewOrder) {
            console.log(`[Shopify Webhook Debug] Processing ${lineItems.length} line items...`);
            if (lines.length) {
                const { error: itemError } = await supabase.from('order_items')
                    .insert(lines.map(l => ({ ...l, business_id: businessId, order_id: orderId })));
                if (itemError) console.error('[Shopify Webhook Debug] Order Item Insert Error:', itemError);
            }
            // The WhatsApp confirmation, now that the items are in (as for EasyOrders).
            try { await processOutbox({ orderId }); } catch (e) { console.error('[Shopify Webhook] WhatsApp confirmation:', e); }

            // Record in Actions Log Audit Trail
            console.log(`[Shopify Webhook Debug] Logging action to Actions Log...`);
            logBusinessAction({
                businessId: businessId,
                userEmail: 'Shopify Webhook',
                actionType: 'create',
                entityType: 'order',
                entityId: orderId,
                entityName: `Shopify Order ${orderName} (${customerName})`,
                changes: [
                    { field: 'Channel', old_value: null, new_value: 'Website' },
                    { field: 'Total Amount', old_value: null, new_value: `${totalAmount} EGP` },
                    { field: 'Customer', old_value: null, new_value: `${customerName} (${phone})` },
                    { field: 'Status', old_value: null, new_value: 'Waiting' }
                ]
            });
        }

        // Abandoned checkouts waiting 15 minutes or more become orders now.
        await promoteCheckouts(businessId);

        console.log(`[Shopify Webhook Debug] Successfully processed order ${orderName} (ID: ${orderId})`);
        return NextResponse.json({ success: true, order_id: orderId }, { status: 200 });

    } catch (error: any) {
        console.error('[Shopify Webhook Debug] Exception caught in POST handler:', error);
        return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
    }

}

/** The utm tags of the page the order started on (landing_site), and any the theme passed as note attributes. */
function shopifyAttribution(body: any): Attribution | null {
    const str = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, 200));
    let params = new URLSearchParams();
    try { params = new URL(String(body.landing_site || ''), 'https://shop.local').searchParams; } catch { /* no landing page */ }
    const notes = new Map<string, string>((Array.isArray(body.note_attributes) ? body.note_attributes : []).map((n: any) => [String(n?.name || '').toLowerCase(), String(n?.value ?? '')]));
    const pick = (k: string) => str(params.get(k) ?? notes.get(k));
    const a: Attribution = {
        utm_source: pick('utm_source'), utm_medium: pick('utm_medium'), utm_campaign: pick('utm_campaign'),
        utm_content: pick('utm_content'), utm_term: pick('utm_term'), utm_id: pick('utm_id'),
        referrer: str(body.referring_site), pages: body.landing_site ? [String(body.landing_site).slice(0, 300)] : null,
        sessions: null, visit_seconds: null, previous_orders: null,
    };
    return Object.values(a).some(v => v !== null) ? a : null;
}

/**
 * A checkout someone left (name, phone, address and cart, but no order) as a
 * missed order, through the same capture as the store's form (capture_missed_lead).
 * The cart's first product is the order's product (the promotion makes one-product orders).
 */
async function captureCheckout(businessId: string, body: any): Promise<{ captured: boolean; reason?: string }> {
    if (body.completed_at || body.order_id) return { captured: false, reason: 'completed' };
    const ship = body.shipping_address || body.billing_address || {};
    const phone = normalizeEgyptianPhone(String(ship.phone || body.phone || body.customer?.phone || ''));
    if (phone.length < 8) return { captured: false, reason: 'no phone' };
    const { data: biz, error: bizError } = await supabase.from('businesses').select('theme_config').eq('id', businessId).maybeSingle();
    // The database did not answer: a 500 makes Shopify send the checkout again (for 4 hours).
    if (bizError) throw new Error(`checkout capture: ${bizError.message}`);
    const key = biz?.theme_config?.integrations?.platforms?.easyorders?.leadKey;
    if (!key) return { captured: false, reason: 'no lead key' };
    const items = (Array.isArray(body.line_items) ? body.line_items : []) as any[];
    const first = items.find(i => i?.sku) || items[0];
    if (!first) return { captured: false, reason: 'empty cart' };
    let utm: Record<string, string> | null = null;
    try {
        const params = new URL(String(body.landing_site || ''), 'https://shop.local').searchParams;
        const u = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id'].flatMap(k => (params.get(k) ? [[k, params.get(k)!]] : [])));
        utm = Object.keys(u).length ? u : null;
    } catch { /* no landing page */ }
    const rawGov = ship.province || ship.city || '';
    const where = governorateFromAddress(`${ship.address1 || ''} ${ship.address2 || ''} ${ship.city || ''}`);
    const chosen = normalizeGovernorate(rawGov) || rawGov || null;
    const governorate = where.governorate && !(chosen && where.governorates.includes(chosen)) ? where.governorate : chosen;
    const name = [ship.first_name, ship.last_name].filter(Boolean).join(' ').trim() || [body.customer?.first_name, body.customer?.last_name].filter(Boolean).join(' ').trim() || null;
    const { data, error } = await supabase.rpc('capture_missed_lead', {
        p_business_id: businessId, p_key: key, p_phone: phone, p_name: name, p_phone2: null,
        p_address: [ship.address1, ship.address2, ship.city].filter(Boolean).join('، ') || null,
        p_governorate: governorate,
        p_product: items.map(i => `${i.title || i.name || 'منتج'}${Number(i.quantity) > 1 ? ` ×${i.quantity}` : ''}`).join('، ').slice(0, 200),
        p_page_url: String(body.abandoned_checkout_url || '').slice(0, 500) || null,
        p_referrer: body.referring_site ? String(body.referring_site).slice(0, 500) : null,
        p_utm: utm, p_session: String(body.token || body.id || '').slice(0, 64) || null,
        p_ip: null, p_user_agent: 'shopify-checkout', p_score: 0, p_reasons: ['shopify abandoned checkout'],
        // The whole cart and the shipping shown, for the order it may become (promoteCheckouts).
        p_signals: {
            source: 'shopify-checkout',
            cart: items.map(i => ({ sku: String(i.sku || ''), quantity: Number(i.quantity || 1), price: Number(i.price || 0), title: String(i.title || i.name || '') })),
            shipping: Array.isArray(body.shipping_lines) ? body.shipping_lines.reduce((a: number, l: any) => a + Number(l.price || 0), 0) : null,
            discount: Number(body.total_discounts || 0) || 0,
        },
        p_submitted: true, p_sku: String(first.sku || '').slice(0, 60) || null,
    });
    if (error) throw new Error(`checkout capture: ${error.message}`);
    return { captured: !!(data as { ok?: boolean } | null)?.ok };
}

const CHECKOUT_WAIT_MS = 15 * 60_000;
const CHECKOUT_MAX_MS = 2 * 86_400_000;

/**
 * Abandoned Shopify checkouts that have waited 15 minutes (up to two days)
 * with no order from that phone: each becomes a Waiting order with its whole
 * cart, priced and costed like a Shopify order, and the confirmation goes out
 * (its shopify_id «checkout:…» is what queues it). Only Shopify's checkouts:
 * the store form's missed orders keep their own queue (missed_leads_promote).
 */
async function promoteCheckouts(businessId: string): Promise<void> {
    try {
        const now = Date.now();
        const { data: leads } = await supabase.from('missed_leads')
            .select('id, phone, name, address, governorate, session_id, signals, utm, first_seen_at, last_seen_at')
            .eq('business_id', businessId).eq('status', 'open').eq('user_agent', 'shopify-checkout').lt('bot_score', 50)
            .lte('last_seen_at', new Date(now - CHECKOUT_WAIT_MS).toISOString()).gte('last_seen_at', new Date(now - CHECKOUT_MAX_MS).toISOString())
            .order('last_seen_at').limit(20);
        for (const l of leads || []) {
            // Ordered since (on the store, by phone, or by hand): nothing to ask.
            const { data: since } = await supabase.rpc('missed_lead_order', { p_business_id: businessId, p_phone: l.phone, p_since: l.first_seen_at });
            if (since) { await supabase.from('missed_leads').update({ status: 'converted', order_id: since }).eq('id', l.id).eq('status', 'open'); continue; }
            // Claimed first, so two webhooks at once make one order.
            const { data: claimed } = await supabase.from('missed_leads').update({ status: 'promoted' }).eq('id', l.id).eq('status', 'open').select('id');
            if (!claimed?.length) continue;
            try {
                const orderId = await checkoutOrder(businessId, l);
                if (orderId) await supabase.from('missed_leads').update({ order_id: orderId, handled_at: new Date().toISOString() }).eq('id', l.id);
                else await supabase.from('missed_leads').update({ status: 'open' }).eq('id', l.id);
            } catch (e) {
                console.error('[Shopify] checkout → order:', e);
                await supabase.from('missed_leads').update({ status: 'open' }).eq('id', l.id);
            }
        }
    } catch (e) { console.error('[Shopify] promote checkouts:', e); }
}

async function checkoutOrder(businessId: string, l: any): Promise<string | null> {
    const sig = (l.signals || {}) as { cart?: { sku: string; quantity: number; price: number; title: string }[]; shipping?: number | null; discount?: number };
    const cart = (sig.cart || []).filter(i => i.quantity > 0);
    if (!cart.length) return null;
    const { data: catalogue } = await supabase.from('variants').select('id, sku, cost_price, sale_price, archived, products(archived)').eq('business_id', businessId);
    const bySku = new Map(activeLast(catalogue || []).filter(v => v.sku).map(v => [String(v.sku).trim().toLowerCase(), v]));
    const { bundles } = await loadBundles(supabase, businessId).catch(() => ({ bundles: [] as Bundle[] }));
    const bundlesBySku = bundleSkuIndex(bundles);
    const roundUpOne = (price: number) => (Number.isInteger(price) && price > 0 && price % 10 === 9 ? price + 1 : price);
    const lines: any[] = [];
    for (const i of cart) {
        const v = i.sku ? bySku.get(i.sku.trim().toLowerCase()) : undefined;
        const price = roundUpOne(i.price > 0 ? i.price : Number(v?.sale_price) || 0);
        const bundle = !v && i.sku ? bundlesBySku.get(skuKey(i.sku)) : undefined;
        if (bundle && bundle.variant.items.length) {
            for (const x of expandBundle(bundle.variant, i.quantity, price > 0 ? price : null)) lines.push({ variant_id: x.variant_id, quantity: x.quantity, price_at_sale: x.price_at_sale, cost_at_sale: x.cost_at_sale, bundle_variant_id: x.bundle_variant_id, unmapped_name: null, unmapped_sku: null });
            continue;
        }
        lines.push({ variant_id: v?.id || null, quantity: i.quantity, price_at_sale: price, cost_at_sale: Number(v?.cost_price) || 0, unmapped_name: v ? null : (i.title || 'Shopify Product'), unmapped_sku: v ? null : i.sku || null });
    }
    const gov = String(l.governorate || '');
    // The shipping the checkout showed, else what Shopify orders to that governorate paid lately.
    let shipping = Number(sig.shipping) || 0;
    if (!shipping) {
        const { data: recent } = await supabase.from('orders').select('shipping_cost').eq('business_id', businessId).not('shopify_id', 'is', null)
            .eq('customer_info->>governorate', gov).gt('shipping_cost', 0).order('created_at', { ascending: false }).limit(20);
        const counts = new Map<number, number>();
        for (const r of recent || []) counts.set(Number(r.shipping_cost), (counts.get(Number(r.shipping_cost)) || 0) + 1);
        shipping = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (CUSTOMER_SHIPPING[gov] || 0);
    }
    const { data: courier } = await supabase.from('shipping_companies').select('rates').eq('business_id', businessId).eq('is_default', true).maybeSingle();
    const actual = Number(courier?.rates?.[gov]) || 0;
    const subtotal = lines.reduce((a, x) => a + x.price_at_sale * x.quantity, 0);
    const discount = Math.max(0, Number(sig.discount) || 0);
    let customerId: string | null = null;
    const { data: cust } = await supabase.from('customers').select('id').eq('business_id', businessId).eq('phone', l.phone).limit(1);
    if (cust?.length) customerId = cust[0].id;
    else {
        const { data: nc } = await supabase.from('customers').insert({ business_id: businessId, name: l.name || 'من غير اسم', phone: l.phone, address: l.address, governorate: gov }).select('id').single();
        customerId = nc?.id || null;
    }
    const utm = (l.utm || null) as Record<string, string> | null;
    const { data: order, error } = await supabase.from('orders').insert({
        business_id: businessId, customer_id: customerId, shopify_id: `checkout:${l.session_id || l.id}`,
        customer_info: { name: l.name || 'من غير اسم', phone: l.phone, phone2: '', address: l.address || '', governorate: gov, missed_lead_id: l.id, abandoned_checkout: true },
        created_at: l.last_seen_at, status: 'Waiting', channel: 'Website', order_type: 'missed',
        tags: ['shopify', 'abandoned-checkout', 'missed-order'],
        subtotal, discount, shipping_cost: shipping, actual_shipping_cost: actual,
        total_amount: Math.max(0, subtotal + shipping - discount), total_cost: lines.reduce((a, x) => a + x.cost_at_sale * x.quantity, 0),
        payment_status: 'Not Paid', paid_amount: 0,
        attribution: utm ? { ...utm, referrer: null, pages: null, sessions: null, visit_seconds: null, previous_orders: null } : null,
    }).select('id').single();
    if (error || !order) throw error || new Error('no order');
    const { error: itemsError } = await supabase.from('order_items').insert(lines.map(x => ({ ...x, business_id: businessId, order_id: order.id })));
    if (itemsError) console.error('[Shopify] checkout order items:', itemsError.message);
    try { await processOutbox({ orderId: order.id }); } catch (e) { console.error('[Shopify] checkout confirmation:', e); }
    return order.id;
}
