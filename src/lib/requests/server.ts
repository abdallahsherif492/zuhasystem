import { accountOf, admin, businessOf, graph, sendError, waNumber } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { renderTemplate } from "@/lib/whatsapp/templates";
import { normalizeGovernorate } from "@/lib/governorates";
import { sendReturnShipment, type TelegraphConfig } from "@/lib/shipping/telegraph-api";
import {
    KIND_AR, MEDIA_KEEP_DAYS, WAREHOUSE_SHARE, egp, eligibility, firstName, moneyOf, oneLine, piecesText, requestRef,
    type Decision, type OrderRequest, type ReplacementItem, type RequestKind,
} from "@/lib/requests/shared";

/**
 * What the owner's answer to a return/exchange request does (api/order-requests),
 * with the service role: the request is taken first (two owners at once: the
 * second is told), then the new order, the money and the messages.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const HOUR = 3_600_000;
const ORDER_TYPE: Record<Exclude<RequestKind, "compensation">, string> = { return: "return", exchange: "replacement", complete: "completion", refund_missing: "refund" };
const today = () => new Date(Date.now() + 2 * HOUR).toISOString().slice(0, 10);
const localOf = (phone: string) => { const to = waNumber(phone); return /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : phone; };

interface OriginalOrder {
    id: string; customer_id: string | null; channel: string | null;
    customer_info: { name?: string; phone?: string; phone2?: string; address?: string; governorate?: string } | null;
}

async function loadRequest(businessId: string, id: string): Promise<OrderRequest | null> {
    const { data } = await admin.from("order_requests").select("*").eq("business_id", businessId).eq("id", id).maybeSingle();
    return (data as OrderRequest) || null;
}

async function event(r: Pick<OrderRequest, "id" | "business_id">, author: string, body: string) {
    await admin.from("order_request_messages").insert({ business_id: r.business_id, request_id: r.id, author, kind: "event", body });
}

async function logAction(businessId: string, email: string, orderId: string, ref: string, changes: { field: string; old_value: string | null; new_value: string }[], requestId: string) {
    await admin.from("actions_log").insert({
        business_id: businessId, user_email: email, action_type: "create", entity_type: "order", entity_id: orderId,
        entity_name: `Order #${ref}`, changes, metadata: { source: "order-request", request_id: requestId },
    });
}

/**
 * Tells the customer: free text inside the 24-hour window she opened, else the
 * «order_request_update» template with the same words on one line.
 */
export async function tellCustomer(businessId: string, phone: string | null, text: string, kind: RequestKind, ref: string, name: string | null, orderId: string | null): Promise<"text" | "template" | null> {
    if (!phone || !text.trim()) return null;
    const local = localOf(phone);
    const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("customer_phone", local).eq("direction", "in")
        .gte("sent_at", new Date(Date.now() - 23.5 * HOUR).toISOString());
    if (count) return (await say(businessId, local, text.trim(), orderId)) ? "text" : null;

    const account = await accountOf(businessId);
    if (!account) return null;
    const TEMPLATE = "order_request_update";
    const params = [firstName(name) || "عميلنا", KIND_AR[kind], ref.toUpperCase(), oneLine(text)];
    const res = await graph(`${account.phone_number_id}/messages`, account.token, {
        method: "POST",
        body: JSON.stringify({ messaging_product: "whatsapp", to: waNumber(local), type: "template",
            template: { name: TEMPLATE, language: { code: "ar" }, components: [{ type: "body", parameters: params.map(p => ({ type: "text", text: p })) }] } }),
    });
    await admin.from("whatsapp_messages").insert({
        business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
        direction: "out", customer_phone: local, customer_wa_id: res.body?.contacts?.[0]?.wa_id || waNumber(local),
        type: "template", template_name: TEMPLATE, body: renderTemplate(TEMPLATE, params) || text,
        status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) },
        sent_by: "system", order_id: orderId, payload: { params, kind: "order_request" }, sent_at: new Date().toISOString(),
    });
    return res.ok ? "template" : null;
}

/** What the default courier charges for this governorate (its rate card), else a usual figure. */
async function courierRate(businessId: string, governorate: string | undefined, companyId?: string | null): Promise<number> {
    let q = admin.from("shipping_companies").select("id, rates, is_default").eq("business_id", businessId);
    q = companyId ? q.eq("id", companyId) : q.eq("is_default", true);
    const { data } = await q.limit(1).maybeSingle();
    const key = normalizeGovernorate(governorate || "") || governorate || "";
    const rate = Number((data?.rates as Record<string, number> | null)?.[key]);
    if (Number.isFinite(rate) && rate > 0) return rate;
    return ["Cairo", "Giza"].includes(key) ? 70 : 80;
}

function telegraphOf(themeConfig: unknown): (TelegraphConfig & { shippingCompanyId?: string }) | null {
    const c = (themeConfig as { integrations?: { shipping?: { telegraph?: TelegraphConfig & { shippingCompanyId?: string } } } } | null)?.integrations?.shipping?.telegraph;
    return c?.enabled && c.username && c.password ? c : null;
}

/** The kind changed (changeKind) after this answer's form was opened: its amounts are for the old one. */
const staleKind = (r: OrderRequest, kind: unknown) => !!kind && kind !== r.kind;
const STALE_KIND = "نوع الطلب اتغيّر وانت فاتح الشاشة. اقفلها وافتحها تاني.";

/**
 * «غيّر نوع الطلب»: the owner turns an open request into another kind (an
 * exchange into a return, …). The pieces, the details and the pictures stay;
 * an exchange needs what she gets instead. Nothing is sent to the customer.
 */
export async function changeKind(businessId: string, id: string, email: string, input: { kind?: string; replacement?: { variant_id?: string; qty?: number; name?: string }[] }): Promise<Result<{ kind: RequestKind }>> {
    const kind = input.kind as RequestKind;
    if (!KIND_AR[kind]) return { ok: false, error: "اختار النوع الجديد." };
    const r = await loadRequest(businessId, id);
    if (!r) return { ok: false, error: "الطلب مش موجود." };
    if (r.status !== "open") return { ok: false, error: "الطلب ده اتقرر قبل كده، نوعه مابيتغيرش." };
    if (r.kind === kind) return { ok: false, error: `الطلب ${KIND_AR[kind]} أصلًا.` };
    const { data: o } = await admin.from("orders").select("status, status_changed_at, created_at").eq("business_id", businessId).eq("id", r.order_id).maybeSingle();
    if (!o) return { ok: false, error: "الأوردر الأصلي مش موجود." };
    if (!eligibility(o).kinds.includes(kind)) return { ok: false, error: `الأوردر حالته ${o.status}، فمينفعش يبقى ${KIND_AR[kind]}.` };

    // Prices and costs from the catalogue; the same piece again at what she paid for it.
    const replacement: ReplacementItem[] = [];
    if (kind === "exchange") {
        const want = new Map<string, { qty: number; name: string }>();
        for (const x of Array.isArray(input.replacement) ? input.replacement : []) {
            const qty = Math.floor(Number(x?.qty) || 0);
            if (x?.variant_id && qty > 0) want.set(String(x.variant_id), { qty: (want.get(String(x.variant_id))?.qty || 0) + qty, name: String(x.name || "").trim().slice(0, 200) });
        }
        if (!want.size) return { ok: false, error: "اختار هتاخد إيه بدالها." };
        const { data: vs } = await admin.from("variants").select("id, sale_price, cost_price, stock_qty, track_inventory, products!inner(name, business_id)")
            .eq("products.business_id", businessId).in("id", [...want.keys()]);
        if ((vs || []).length !== want.size) return { ok: false, error: "فيه منتج من البدايل مش موجود، اختاره تاني." };
        for (const v of vs || []) {
            const { qty, name } = want.get(v.id)!;
            const shown = name || (v.products as unknown as { name: string }).name;
            if (v.track_inventory !== false && (Number(v.stock_qty) || 0) < qty) return { ok: false, error: `مفيش مخزون كفاية من ${shown}.` };
            replacement.push({ variant_id: v.id, name: shown, qty, price: r.items.find(i => i.variant_id === v.id)?.price ?? (Number(v.sale_price) || 0), cost: Number(v.cost_price) || 0 });
        }
    }

    const { data: taken } = await admin.from("order_requests").update({ kind, replacement, updated_at: new Date().toISOString() })
        .eq("id", r.id).eq("status", "open").eq("kind", r.kind).select("id");
    if (!taken?.length) return { ok: false, error: "الطلب اتغيّر من حد تاني. حدّث الصفحة." };
    await event(r, email, [
        `🔁 نوع الطلب اتغيّر من ${KIND_AR[r.kind]} لـ ${KIND_AR[kind]}.`,
        r.kind === "exchange" && r.replacement?.length ? `كانت هتاخد: ${piecesText(r.replacement)}.` : "",
        replacement.length ? `هتاخد بدالها: ${piecesText(replacement)}.` : "",
    ].filter(Boolean).join("\n"));
    return { ok: true, kind };
}

export type AcceptInput = { kind?: RequestKind } & Pick<Decision, "shipping_payer" | "shipping_fee" | "refund_method" | "refund_amount" | "collect" | "still_have" | "note" | "message" | "send_message" | "treasury">;

/** «اقبل»: the new order, the money, the courier (a return), the message. */
export async function acceptRequest(businessId: string, id: string, email: string, input: AcceptInput)
    : Promise<Result<{ orderId: string; ref: string; courier: { ok: boolean; error?: string } | null; sent: "text" | "template" | null }>> {
    const r = await loadRequest(businessId, id);
    if (!r) return { ok: false, error: "الطلب مش موجود." };
    if (r.status !== "open") return { ok: false, error: "الطلب ده اتقرر قبل كده." };
    if (staleKind(r, input.kind)) return { ok: false, error: STALE_KIND };
    if (r.kind === "compensation") return acceptCompensation(r, email, input);
    const needsPayer = r.kind === "return" || r.kind === "exchange" || r.kind === "complete";
    if (needsPayer && !input.shipping_payer) return { ok: false, error: "اختار الشحن على مين." };
    const d: Decision = {
        shipping_payer: needsPayer ? input.shipping_payer : null,
        shipping_fee: Math.max(0, Math.round(Number(input.shipping_fee) || 0)),
        refund_method: input.refund_method || null,
        refund_amount: Math.max(0, Math.round(Number(input.refund_amount) || 0)),
        collect: Math.max(0, Math.round(Number(input.collect) || 0)),
        still_have: input.still_have !== false,
        note: String(input.note || "").trim(),
        message: String(input.message || "").trim(),
        send_message: input.send_message !== false,
        treasury: input.treasury || undefined,
    };
    const money = moneyOf(r.kind, r, d);
    if ((r.kind === "return" || r.kind === "exchange") && (money.total < 0 || money.refund_due > 0 || d.refund_amount > 0) && !d.refund_method) {
        return { ok: false, error: "اختار طريقة رجوع الفلوس." };
    }
    if (r.kind === "refund_missing") {
        if (money.refund_now <= 0) return { ok: false, error: "اكتب المبلغ اللي هيتحوّل." };
        if (!d.treasury) return { ok: false, error: "اختار الخزنة اللي الفلوس طلعت منها." };
    }
    if (!r.items.length) return { ok: false, error: "الطلب مافيهوش قطع." };

    const { data: o } = await admin.from("orders").select("id, customer_id, channel, customer_info").eq("business_id", businessId).eq("id", r.order_id).maybeSingle();
    const original = o as OriginalOrder | null;
    if (!original) return { ok: false, error: "الأوردر الأصلي مش موجود." };

    // Taken: a second owner answering at the same time is told.
    const now = new Date().toISOString();
    const { data: taken } = await admin.from("order_requests").update({ status: "accepted", decided_by: email, decided_at: now, decision: d, updated_at: now })
        .eq("id", r.id).eq("status", "open").eq("kind", r.kind).select("id");
    if (!taken?.length) return { ok: false, error: "زميلك رد على الطلب قبلك." };
    const release = () => admin.from("order_requests").update({ status: "open", decided_by: null, decided_at: null, decision: null }).eq("id", r.id);

    const biz = await businessOf(businessId);
    const telegraph = r.kind === "return" ? telegraphOf(biz?.theme_config) : null;
    const ci = original.customer_info || {};
    const { count: earlier } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("parent_order_id", original.id);
    const ref = requestRef(original.id, earlier || 0);
    const shipCost = r.kind === "refund_missing" ? 0 : await courierRate(businessId, ci.governorate, telegraph?.shippingCompanyId);

    // The lines: what comes back is negative (restocked by hand when it arrives).
    const lines: { variant_id: string | null; unmapped_name: string | null; quantity: number; price_at_sale: number; cost_at_sale: number }[] = [];
    const piece = (x: { variant_id: string | null; name: string }) => ({ variant_id: x.variant_id, unmapped_name: x.variant_id ? null : x.name });
    for (const it of r.items) {
        if (r.kind === "return" || r.kind === "exchange") lines.push({ ...piece(it), quantity: -it.qty, price_at_sale: it.price, cost_at_sale: Number(it.cost) || 0 });
        else if (r.kind === "complete") lines.push({ ...piece(it), quantity: it.qty, price_at_sale: 0, cost_at_sale: d.still_have ? 0 : Number(it.cost) || 0 });
        else lines.push({ ...piece(it), quantity: -it.qty, price_at_sale: it.price, cost_at_sale: d.still_have ? Number(it.cost) || 0 : 0 });
    }
    if (r.kind === "exchange") for (const it of r.replacement) lines.push({ variant_id: it.variant_id, unmapped_name: null, quantity: it.qty, price_at_sale: it.price, cost_at_sale: Number(it.cost) || 0 });

    const subtotal = lines.reduce((s, l) => s + l.quantity * l.price_at_sale, 0);
    const companyShips = d.shipping_payer === "company";
    const totalCost = lines.reduce((s, l) => s + l.quantity * l.cost_at_sale, 0) + (companyShips ? shipCost : 0);
    const total = money.total;
    const shippingCharged = money.fee;
    const refundNow = r.kind === "refund_missing";
    const note = d.note || `${KIND_AR[r.kind]} من الأوردر #${original.id.slice(0, 8)}: ${piecesText(r.items)}`;

    const { data: created, error: orderError } = await admin.from("orders").insert({
        business_id: businessId,
        customer_id: original.customer_id,
        customer_info: original.customer_info,
        order_type: ORDER_TYPE[r.kind as Exclude<RequestKind, "compensation">],
        status: "Pending",
        channel: original.channel,
        tags: [`طلب ${KIND_AR[r.kind]}`],
        notes: note,
        subtotal,
        shipping_cost: shippingCharged,
        discount: Math.max(0, Math.round(subtotal + shippingCharged - total)),
        total_amount: total,
        total_cost: totalCost, // profit is worked out by the database (a generated column)
        actual_shipping_cost: shipCost,
        payment_status: "Not Paid",
        paid_amount: 0,
        ref_code: ref,
        request_id: r.id,
        parent_order_id: original.id,
        incoming_by_hand: true,
        ...(telegraph?.shippingCompanyId ? { shipping_company_id: telegraph.shippingCompanyId } : {}),
    }).select("id").single();
    if (orderError || !created) {
        await release();
        return { ok: false, error: `الأوردر ماتعملش: ${orderError?.message || "حاول تاني"}` };
    }
    const orderId = created.id as string;
    const { error: itemsError } = await admin.from("order_items").insert(lines.map(l => ({ ...l, business_id: businessId, order_id: orderId })));
    if (itemsError) {
        await admin.from("orders").delete().eq("id", orderId);
        await release();
        return { ok: false, error: `القطع ماتسجلتش: ${itemsError.message}` };
    }

    // A missing piece's refund: the transfer now, from the treasury chosen.
    if (refundNow) {
        const { error: txError } = await admin.from("transactions").insert({
            business_id: businessId, transaction_date: today(), type: "revenue", category: "orders_collection", order_id: orderId,
            amount: -money.refund_now, account_name: d.treasury,
            description: `استرداد ${piecesText(r.items)} للعميلة ${ci.name || ""} — الأوردر #${ref}`.trim(),
        });
        if (txError) {
            await admin.from("orders").delete().eq("id", orderId);
            await release();
            return { ok: false, error: "التحويل ماتسجلش في الخزنة، جرّب تاني." };
        }
        await admin.from("orders").update({ status: "Delivered", payment_status: "Paid", paid_amount: total }).eq("id", orderId);
    }
    // A missing piece never left the shelf: back in the count (the original order took it out).
    if ((r.kind === "complete" || r.kind === "refund_missing") && d.still_have) {
        const back = r.items.filter(i => i.variant_id).map(i => ({ variant_id: i.variant_id, qty: i.qty }));
        if (back.length) await admin.rpc("order_request_stock_in", { p_order_id: orderId, p_lines: back, p_type: "adjust", p_note: `قطعة ناقصة من الأوردر #${original.id.slice(0, 8)} كانت لسه في المخزن` });
    }

    await admin.from("order_requests").update({
        new_order_id: orderId,
        refund_due: money.refund_due > 0 ? money.refund_due : null,
        ...(refundNow ? { status: "done", refunded_at: now, refund_treasury: d.treasury, closed_at: now } : {}),
    }).eq("id", r.id);

    // A return: straight to the courier.
    let courier: { ok: boolean; error?: string } | null = null;
    if (r.kind === "return") courier = await sendToCourier(businessId, r, orderId, ref, total, d.note, telegraph);

    const summary = [
        `✅ الطلب اتقبل، واتعمل أوردر ${ref.toUpperCase()}.`,
        d.shipping_payer ? `الشحن على ${d.shipping_payer === "company" ? "الشركة" : `العميلة (${egp(money.fee)})`}.` : "",
        total < 0 ? `المندوب هيسلمها ${egp(-total)}.` : total > 0 ? `المندوب هيحصّل ${egp(total)}.` : "",
        money.refund_due > 0 ? `هيتحوّلها ${egp(money.refund_due)} بعد ما المرتجع يوصلنا.` : "",
        refundNow ? `اتحوّلها ${egp(money.refund_now)} من ${d.treasury}.` : "",
        courier ? (courier.ok ? "اتبعت لتليغراف ✅" : `⚠️ ماتبعتش لتليغراف: ${courier.error}`) : "",
    ].filter(Boolean).join("\n");
    await event(r, email, summary);

    const sent = d.send_message ? await tellCustomer(businessId, r.customer_phone || ci.phone || null, d.message, r.kind, ref, r.customer_name || ci.name || null, orderId) : null;
    if (d.send_message) await admin.from("order_requests").update({ decision: { ...d, sent_via: sent } }).eq("id", r.id);

    await logAction(businessId, email, orderId, ref, [
        { field: "Status", old_value: null, new_value: refundNow ? "Delivered" : courier?.ok ? "Shipped" : "Pending" },
        { field: "Total Amount", old_value: null, new_value: `${total} EGP` },
        { field: "Type", old_value: null, new_value: `${KIND_AR[r.kind]} من #${original.id.slice(0, 8)}` },
    ], r.id);
    return { ok: true, orderId, ref, courier, sent };
}

/** A return's pickup at Telegraph; the order becomes Shipped when it is there. */
async function sendToCourier(businessId: string, r: OrderRequest, orderId: string, ref: string, total: number, note: string, config: (TelegraphConfig & { shippingCompanyId?: string }) | null)
    : Promise<{ ok: boolean; error?: string }> {
    if (!config) {
        const error = "تليغراف مش متوصل في الإعدادات";
        await admin.from("order_requests").update({ courier_error: error }).eq("id", r.id);
        return { ok: false, error };
    }
    const { data: o } = await admin.from("orders").select("customer_info").eq("id", orderId).maybeSingle();
    const ci = (o?.customer_info || {}) as OriginalOrder["customer_info"] & object;
    try {
        const s = await sendReturnShipment(config, {
            ref, name: ci.name || r.customer_name || "عميلة", phone: ci.phone || r.customer_phone || "", phone2: ci.phone2,
            address: ci.address || "", governorate: ci.governorate || "",
            price: total, description: `استرجاع: ${piecesText(r.items)}`, notes: note || undefined,
        });
        const now = new Date().toISOString();
        await admin.from("orders").update({ status: "Shipped", courier_code: s.code, courier_sent_at: now, ...(config.shippingCompanyId ? { shipping_company_id: config.shippingCompanyId } : {}) }).eq("id", orderId);
        await admin.from("order_requests").update({ courier_code: s.code, courier_error: null }).eq("id", r.id);
        return { ok: true };
    } catch (e) {
        const error = e instanceof Error ? e.message : "تليغراف ماردش";
        await admin.from("order_requests").update({ courier_error: error }).eq("id", r.id);
        return { ok: false, error };
    }
}

/**
 * «اقبل» on a compensation: what the courier agreed to pay (no order, no
 * message to the customer). The money is recorded when it arrives («refund»).
 */
async function acceptCompensation(r: OrderRequest, email: string, input: AcceptInput)
    : Promise<Result<{ orderId: string; ref: string; courier: null; sent: null }>> {
    const amount = Math.max(0, Math.round(Number(input.refund_amount) || 0));
    if (amount <= 0) return { ok: false, error: "اكتب مبلغ التعويض اللي شركة الشحن وافقت عليه." };
    const now = new Date().toISOString();
    const d: Decision = {
        shipping_payer: null, shipping_fee: 0, refund_method: null, refund_amount: amount, collect: 0, still_have: false,
        note: String(input.note || "").trim(), message: "", send_message: false,
    };
    const { data: taken } = await admin.from("order_requests").update({ status: "accepted", decided_by: email, decided_at: now, decision: d, refund_due: amount, updated_at: now })
        .eq("id", r.id).eq("status", "open").eq("kind", r.kind).select("id");
    if (!taken?.length) return { ok: false, error: "زميلك رد على الطلب قبلك." };
    await event(r, email, [
        `✅ شركة الشحن وافقت على تعويض ${egp(amount)}.`,
        `نصيب المخزن ${Math.round(WAREHOUSE_SHARE * 100)}%: ${egp(amount * WAREHOUSE_SHARE)} لما الفلوس توصل.`,
        d.note ? `ملاحظة: ${d.note}` : "",
    ].filter(Boolean).join("\n"));
    return { ok: true, orderId: r.order_id, ref: r.order_id.slice(0, 8), courier: null, sent: null };
}

/** «التعويض وصل»: the courier's money into a treasury (a revenue), and the request is done. */
async function compensationArrived(r: OrderRequest, email: string, treasury: string, amountIn?: number): Promise<Result<{ sent: null }>> {
    if (r.status !== "accepted" || !(Number(r.refund_due) > 0)) return { ok: false, error: "مفيش تعويض مستني." };
    if (r.refunded_at) return { ok: false, error: "التعويض اتسجل قبل كده." };
    if (!treasury) return { ok: false, error: "اختار الخزنة." };
    const amount = Math.round(Number(amountIn) > 0 ? Number(amountIn) : Number(r.refund_due));
    const now = new Date().toISOString();
    const { data: taken } = await admin.from("order_requests").update({ refunded_at: now, refund_treasury: treasury, updated_at: now })
        .eq("id", r.id).is("refunded_at", null).select("id");
    if (!taken?.length) return { ok: false, error: "التعويض اتسجل قبل كده." };
    // Not tied to the order: it is not a collection from the customer.
    const { error } = await admin.from("transactions").insert({
        business_id: r.business_id, transaction_date: today(), type: "revenue", category: "Other", amount, account_name: treasury,
        description: `تعويض من شركة الشحن عن ${piecesText(r.items)} — الأوردر #${r.order_id.slice(0, 8)}`.replace(/\s+/g, " ").trim(),
    });
    if (error) {
        await admin.from("order_requests").update({ refunded_at: null, refund_treasury: null }).eq("id", r.id);
        return { ok: false, error: "التعويض ماتسجلش في الخزنة، جرّب تاني." };
    }
    await admin.from("order_requests").update({ status: "done", closed_at: now }).eq("id", r.id);
    await event(r, email, `💰 التعويض وصل: ${egp(amount)} في ${treasury}.\nنصيب المخزن ${Math.round(WAREHOUSE_SHARE * 100)}%: ${egp(amount * WAREHOUSE_SHARE)}.`);
    return { ok: true, sent: null };
}

/** «ابعت لتليغراف تاني»: after the address was fixed, or Telegraph was down. */
export async function retryCourier(businessId: string, id: string, email: string): Promise<Result> {
    const r = await loadRequest(businessId, id);
    if (!r || r.kind !== "return" || r.status !== "accepted" || !r.new_order_id) return { ok: false, error: "مفيش استرجاع مستني يتبعت." };
    if (r.courier_code) return { ok: false, error: "اتبعت لتليغراف قبل كده." };
    const { data: o } = await admin.from("orders").select("id, status, total_amount, ref_code").eq("id", r.new_order_id).maybeSingle();
    if (!o || String(o.status).toLowerCase() !== "pending") return { ok: false, error: "الأوردر اتحرك من مكانه، شوفه من صفحة الأوردرات." };
    const biz = await businessOf(businessId);
    const res = await sendToCourier(businessId, r, o.id, o.ref_code || r.new_order_id.slice(0, 8), Number(o.total_amount) || 0, r.decision?.note || "", telegraphOf(biz?.theme_config));
    await event(r, email, res.ok ? "اتبعت لتليغراف ✅" : `⚠️ ماتبعتش لتليغراف: ${res.error}`);
    return res.ok ? { ok: true } : { ok: false, error: res.error || "ماتبعتش" };
}

/** «رفض»: with the reason, told to the customer. */
export async function rejectRequest(businessId: string, id: string, email: string, input: { kind?: string; reason?: string; message?: string; send_message?: boolean })
    : Promise<Result<{ sent: "text" | "template" | null }>> {
    const r = await loadRequest(businessId, id);
    if (!r) return { ok: false, error: "الطلب مش موجود." };
    if (staleKind(r, input.kind)) return { ok: false, error: STALE_KIND };
    const now = new Date().toISOString();
    const decision = { note: String(input.reason || "").trim(), message: String(input.message || "").trim(), send_message: r.kind !== "compensation" && input.send_message !== false };
    const { data: taken } = await admin.from("order_requests").update({ status: "rejected", decided_by: email, decided_at: now, decision, closed_at: now, updated_at: now })
        .eq("id", r.id).eq("status", "open").eq("kind", r.kind).select("id");
    if (!taken?.length) return { ok: false, error: "الطلب ده اتقرر قبل كده." };
    await event(r, email, `❌ ${r.kind === "compensation" ? "شركة الشحن رفضت التعويض" : "الطلب اترفض"}.${decision.note ? `\nالسبب: ${decision.note}` : ""}`);
    const { data: o } = await admin.from("orders").select("id, customer_info").eq("id", r.order_id).maybeSingle();
    const sent = decision.send_message
        ? await tellCustomer(businessId, r.customer_phone, decision.message, r.kind, r.order_id.slice(0, 8), r.customer_name || (o?.customer_info as { name?: string } | null)?.name || null, r.order_id)
        : null;
    if (decision.send_message) await admin.from("order_requests").update({ decision: { ...decision, sent_via: sent } }).eq("id", r.id);
    return { ok: true, sent };
}

/** «وصلنا المرتجع»: intact pieces back on the shelf; damaged ones lose their cost on the order. */
export async function receiveRequest(businessId: string, id: string, email: string, intact: boolean): Promise<Result> {
    const r = await loadRequest(businessId, id);
    if (!r || r.status !== "accepted" || !r.new_order_id || !(r.kind === "return" || r.kind === "exchange")) return { ok: false, error: "مفيش مرتجع مستني يتستلم." };
    const now = new Date().toISOString();
    const { data: taken } = await admin.from("order_requests").update({ received_at: now, received_by: email, received_intact: intact, updated_at: now })
        .eq("id", r.id).is("received_at", null).select("id");
    if (!taken?.length) return { ok: false, error: "المرتجع اتستلم قبل كده." };

    const { data: lines } = await admin.from("order_items").select("id, variant_id, quantity, cost_at_sale").eq("order_id", r.new_order_id).lt("quantity", 0);
    const back = (lines || []).filter(l => l.variant_id).map(l => ({ variant_id: l.variant_id, qty: -Number(l.quantity) }));
    if (intact && back.length) {
        const { error } = await admin.rpc("order_request_stock_in", { p_order_id: r.new_order_id, p_lines: back, p_type: "return", p_note: `مرتجع طلب ${KIND_AR[r.kind]} وصل سليم` });
        if (error) {
            await admin.from("order_requests").update({ received_at: null, received_by: null, received_intact: null }).eq("id", r.id);
            return { ok: false, error: "المخزون ماتحدّثش، جرّب تاني." };
        }
    } else if (!intact && lines?.length) {
        // Gone: what they cost is not coming back.
        await admin.from("order_items").update({ cost_at_sale: 0 }).eq("order_id", r.new_order_id).lt("quantity", 0);
        const { data: o } = await admin.from("orders").select("total_cost").eq("id", r.new_order_id).maybeSingle();
        const regained = lines.reduce((s, l) => s + Number(l.quantity) * (Number(l.cost_at_sale) || 0), 0); // negative
        const cost = (Number(o?.total_cost) || 0) - regained;
        await admin.from("orders").update({ total_cost: cost }).eq("id", r.new_order_id);
    }
    const owed = Number(r.refund_due) > 0 && !r.refunded_at;
    if (!owed) await admin.from("order_requests").update({ status: "done", closed_at: now }).eq("id", r.id);
    await event(r, email, [
        intact ? "📦 المرتجع وصلنا سليم ورجع المخزن." : "📦 المرتجع وصلنا تالف أو ناقص، فمارجعش المخزن.",
        owed ? `باقي تحويل ${egp(Number(r.refund_due))} للعميلة${r.wallet ? ` على ${r.wallet}` : ""}.` : "",
    ].filter(Boolean).join("\n"));
    return { ok: true };
}

/** «سجّل التحويل»: the refund leaves a treasury; the order's total becomes what she got back. */
export async function refundRequest(businessId: string, id: string, email: string, treasury: string, amountIn?: number, send = true)
    : Promise<Result<{ sent: "text" | "template" | null }>> {
    const r = await loadRequest(businessId, id);
    if (r?.kind === "compensation") return compensationArrived(r, email, treasury, amountIn);
    if (!r || r.status !== "accepted" || !r.new_order_id || !(Number(r.refund_due) > 0)) return { ok: false, error: "مفيش تحويل مستني." };
    if (r.refunded_at) return { ok: false, error: "التحويل اتسجل قبل كده." };
    if (!r.received_at) return { ok: false, error: "التحويل بيتسجل بعد ما المرتجع يوصلنا." };
    if (!treasury) return { ok: false, error: "اختار الخزنة." };
    const amount = Math.round(Number(amountIn) > 0 ? Number(amountIn) : Number(r.refund_due));
    const now = new Date().toISOString();
    const { data: taken } = await admin.from("order_requests").update({ refunded_at: now, refund_treasury: treasury, updated_at: now })
        .eq("id", r.id).is("refunded_at", null).select("id");
    if (!taken?.length) return { ok: false, error: "التحويل اتسجل قبل كده." };

    const { data: o } = await admin.from("orders").select("id, ref_code, total_amount, total_cost, paid_amount, customer_info").eq("id", r.new_order_id).maybeSingle();
    const ref = o?.ref_code || r.new_order_id.slice(0, 8);
    const { error } = await admin.from("transactions").insert({
        business_id: businessId, transaction_date: today(), type: "revenue", category: "orders_collection", order_id: r.new_order_id,
        amount: -amount, account_name: treasury,
        description: `استرداد ${KIND_AR[r.kind]} للعميلة ${r.customer_name || ""} — الأوردر #${ref}`.replace(/\s+/g, " ").trim(),
    });
    if (error) {
        await admin.from("order_requests").update({ refunded_at: null, refund_treasury: null }).eq("id", r.id);
        return { ok: false, error: "التحويل ماتسجلش في الخزنة، جرّب تاني." };
    }
    const total = (Number(o?.total_amount) || 0) - amount;
    await admin.from("orders").update({
        total_amount: total, paid_amount: (Number(o?.paid_amount) || 0) - amount, payment_status: "Paid",
    }).eq("id", r.new_order_id);
    await admin.from("order_requests").update({ status: "done", closed_at: now }).eq("id", r.id);
    await event(r, email, `💸 اتحوّل للعميلة ${egp(amount)} من ${treasury}.`);
    const sent = send
        ? await tellCustomer(businessId, r.customer_phone, `تم تحويل ${egp(amount)}${r.wallet ? ` على ${r.wallet}` : ""} ✅\nشكراً لصبرك 🌸`, r.kind, ref, r.customer_name, r.new_order_id)
        : null;
    return { ok: true, sent };
}

/** Pictures and videos of requests closed more than MEDIA_KEEP_DAYS ago (the daily job). */
export async function purgeOldRequestMedia(): Promise<number> {
    const before = new Date(Date.now() - MEDIA_KEEP_DAYS * 86_400_000).toISOString();
    const { data, error } = await admin.from("order_requests").select("id, media").lt("closed_at", before).is("media_purged_at", null).limit(50);
    if (error || !data?.length) return 0;
    let removed = 0;
    for (const r of data) {
        const { data: msgs } = await admin.from("order_request_messages").select("id, media").eq("request_id", r.id);
        const paths = [...(r.media || []), ...(msgs || []).flatMap(m => m.media || [])]
            .map((m: { path?: string }) => m.path).filter((p): p is string => !!p);
        if (paths.length) {
            const { error: rmError } = await admin.storage.from("order-requests").remove(paths);
            if (rmError) continue;
            removed += paths.length;
        }
        await admin.from("order_request_messages").update({ media: [] }).eq("request_id", r.id);
        await admin.from("order_requests").update({ media: [], media_purged_at: new Date().toISOString() }).eq("id", r.id);
    }
    return removed;
}
