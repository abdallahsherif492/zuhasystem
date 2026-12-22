"use server";

import { admin, memberOf } from "@/lib/whatsapp/server";
import { COURIER_AR, courierSender, type CourierSender, type CourierShipment, type SendCourier } from "@/lib/shipping/courier-senders";
import { engezPlaces } from "@/lib/shipping/engez";
import { kangarooTest } from "@/lib/shipping/kangaroo";
import { cellText, egyptMobile, type AreaBook, type ShipmentKind } from "@/lib/shipping/telegraph-sheet";
import { logIntegrationActivity } from "@/lib/logs/integration-logger";
import { logBusinessAction } from "@/lib/logs/actions-logger";

/** Orders sent to a courier by API (Telegraph, Engez, Kangaroo) from the logistics page, and taken back. Every action checks the caller is a member of the business. */

async function ready(businessId: string, courier: SendCourier): Promise<{ email: string; api: CourierSender }> {
    const who = await memberOf(businessId);
    if ("error" in who) throw new Error(who.error);
    const { data, error } = await admin.from("businesses").select("theme_config").eq("id", businessId).maybeSingle();
    if (error) throw new Error("السيستم مش قادر يوصل للداتابيز دلوقتي. جرّب تاني بعد ثواني.");
    const api = courierSender(courier, data?.theme_config);
    if (!api) throw new Error(`${COURIER_AR[courier] ?? "شركة الشحن"} مش متوصلة. فعّلها من الإعدادات، تبويب الربط.`);
    return { email: who.email, api };
}
const why = (e: unknown) => (e instanceof Error ? e.message : "حصلت مشكلة، جرّب تاني.");

/** The courier's governorates and areas. */
export async function courierBookAction(businessId: string, courier: SendCourier): Promise<{ book: AreaBook; error?: string }> {
    try {
        const { api } = await ready(businessId, courier);
        return { book: (await api.places()).book };
    } catch (e) { return { book: {}, error: why(e) }; }
}

/** «جرّب الاتصال» in Settings, with what is typed there, saved or not. */
export async function engezTestAction(businessId: string, username: string, password: string): Promise<{ ok: boolean; areas?: number; error?: string }> {
    try {
        const who = await memberOf(businessId);
        if ("error" in who) return { ok: false, error: who.error };
        const { book } = await engezPlaces({ username, password });
        return { ok: true, areas: Object.values(book).reduce((n, a) => n + a.length, 0) };
    } catch (e) { return { ok: false, error: why(e) }; }
}

/** The same for Kangaroo. */
export async function kangarooTestAction(businessId: string, companyId: string, accessToken: string): Promise<{ ok: boolean; areas?: number; error?: string }> {
    try {
        const who = await memberOf(businessId);
        if ("error" in who) return { ok: false, error: who.error };
        return { ok: true, areas: await kangarooTest({ companyId, accessToken }) };
    } catch (e) { return { ok: false, error: why(e) }; }
}

export interface CourierSendItem {
    orderId: string; kind: ShipmentKind; gov: string; area: string; name: string; phone: string; phone2: string | null;
    address: string; items: string; contents: string; pieces: number; amount: number; notes: string; sender: string;
}
export interface CourierSendResult { orderId: string; ref: string; ok: boolean; waybill?: string; message?: string }

interface Order {
    id: string; ref_code: string | null; status: string | null; courier_code: string | null; courier_cancelled: string[] | null;
    customer_info: { name?: string } | null;
}

/** One request to the courier for all of them (the page sends 25 at a time). */
export async function courierSendAction(businessId: string, courier: SendCourier, items: CourierSendItem[]): Promise<{ results: CourierSendResult[]; error?: string }> {
    try {
        if (!items.length || items.length > 50) throw new Error("ابعت من أوردر لـ 50 في المرة.");
        const { email, api } = await ready(businessId, courier);
        const places = await api.places();
        const { data, error } = await admin.from("orders").select("id, ref_code, status, courier_code, courier_cancelled, customer_info")
            .eq("business_id", businessId).in("id", items.map(i => i.orderId));
        if (error) throw new Error("السيستم مش قادر يقرا الأوردرات دلوقتي. جرّب تاني بعد ثواني.");
        const orders = new Map(((data || []) as Order[]).map(o => [o.id, o]));

        const results: CourierSendResult[] = [];
        const going: { item: CourierSendItem; order: Order; ref: string; cost: number | null; shipment: CourierShipment }[] = [];
        for (const item of items) {
            const o = orders.get(item.orderId);
            const ref = o ? o.ref_code || o.id.slice(0, 8) : item.orderId.slice(0, 8);
            const no = (message: string) => { results.push({ orderId: item.orderId, ref, ok: false, message }); };
            if (!o) { no("الأوردر مش موجود"); continue; }
            // Never twice: a second send would be a second parcel.
            if (o.courier_code) { no(`متبعت قبل كده برقم ${o.courier_code}`); continue; }
            const refused = api.refuses?.[item.kind];
            if (refused) { no(refused); continue; }
            const area = places.areaOf(item.gov, item.area, item.kind);
            const phone = egyptMobile(item.phone);
            if (!area) { no(`المنطقة مش في قايمة ${api.ar}`); continue; }
            if (!phone) { no("رقم الموبايل غلط"); continue; }
            if (!cellText(item.name) || !cellText(item.address)) { no("الاسم أو العنوان ناقص"); continue; }
            if (!Number.isFinite(item.amount)) { no("اكتب مبلغ التحصيل"); continue; }
            going.push({
                item, order: o, ref, cost: area.cost,
                shipment: {
                    ref: api.orderId(ref, (o.courier_cancelled || []).length), kind: item.kind, areaId: area.id, name: cellText(item.name), phone, phone2: egyptMobile(item.phone2),
                    address: cellText(item.address), items: cellText(item.items), contents: cellText(item.contents), pieces: item.pieces,
                    amount: item.amount, notes: cellText(item.notes), sender: cellText(item.sender),
                },
            });
        }

        const sent = going.length ? await api.send(going.map(g => g.shipment)) : [];
        await Promise.all(sent.map(async (s, i) => {
            const { order, item, ref, cost } = going[i];
            if (!s.ok) { results.push({ orderId: order.id, ref, ok: false, message: s.message }); return; }
            if (api.burnsNumbers && (order.courier_cancelled || []).includes(s.waybill)) {
                results.push({ orderId: order.id, ref, ok: false, message: `${api.ar} رجّعت البوليصة الملغية ${s.waybill}. كلّمهم يعملوا بوليصة جديدة.` });
                return;
            }
            const { error: upErr } = await admin.from("orders").update({
                courier_code: s.waybill, courier_sent_at: new Date().toISOString(),
                // Whatever an earlier courier said is not about this shipment.
                courier_state: null, courier_state_name: null, courier_reason: null, courier_attempts: null, courier_redeliver_on: null, courier_agent: null, courier_state_at: null,
                ...(api.shippingCompanyId ? { shipping_company_id: api.shippingCompanyId } : {}),
            }).eq("business_id", businessId).eq("id", order.id);
            // The price the courier has for this very area. On its own: giving the order
            // its courier sets the governorate's rate (trg_orders_courier_cost).
            if (!upErr && cost !== null) await admin.from("orders").update({ actual_shipping_cost: cost }).eq("business_id", businessId).eq("id", order.id);
            results.push({ orderId: order.id, ref, ok: true, waybill: s.waybill, message: upErr ? "اتبعت، بس رقم البوليصة ماتحفظش على الأوردر. ابعته تاني، مش هيتكرر."
                : s.existed ? `كان متسجل عند ${api.ar} قبل كده برقم ${s.waybill}. راجع مبلغه عندهم، ولو ملغي الغي البوليصة من هنا وابعته تاني.` : undefined });
            await logBusinessAction({
                businessId, userEmail: email, actionType: "edit", entityType: "order", entityId: order.id,
                entityName: `Order #${ref} (${order.customer_info?.name || "Customer"})`,
                changes: [{ field: `${api.log} shipment`, old_value: null, new_value: s.waybill }],
                metadata: { source: `${courier}_send`, amount_to_collect: Math.round(item.amount), area: `${item.gov.trim()} / ${item.area.trim()}`, kind: item.kind },
            });
        }));
        const ok = results.filter(r => r.ok).length, bad = results.filter(r => !r.ok);
        await logIntegrationActivity(businessId, api.log, bad.length ? "error" : "success", `Sent ${ok} of ${items.length} orders to ${api.log}.`,
            { sent: results.filter(r => r.ok).map(r => `${r.ref}=${r.waybill}`), failed: bad.map(r => `${r.ref}: ${r.message}`) });
        return { results };
    } catch (e) {
        return { results: [], error: why(e) };
    }
}

/** Cancels the shipment at the courier and frees the order to be sent again. Its status is left as it is. */
export async function courierCancelAction(businessId: string, courier: SendCourier, orderId: string): Promise<{ ok: boolean; error?: string }> {
    try {
        const { email, api } = await ready(businessId, courier);
        const { data: o, error } = await admin.from("orders").select("id, ref_code, status, courier_code, courier_cancelled, shipping_company_id, customer_info")
            .eq("business_id", businessId).eq("id", orderId).maybeSingle();
        if (error || !o) throw new Error("الأوردر مش موجود.");
        if (!o.courier_code || (api.shippingCompanyId && o.shipping_company_id !== api.shippingCompanyId)) throw new Error(`الأوردر ده مش متبعت ل${api.ar}.`);
        if (["delivered", "collected"].includes(String(o.status || "").toLowerCase())) throw new Error("الأوردر اتسلم، مش هينفع نلغي بوليصته.");
        const r = await api.cancel(o.courier_code);
        if (!r.ok) throw new Error(`${api.ar} مالغتش البوليصة: ${r.message}`);
        const { error: upErr } = await admin.from("orders").update({
            courier_code: null, courier_sent_at: null,
            ...(api.burnsNumbers ? { courier_cancelled: [...((o.courier_cancelled as string[] | null) || []), o.courier_code] } : {}),
        }).eq("business_id", businessId).eq("id", o.id);
        if (upErr) throw new Error(`البوليصة اتلغت عند ${api.ar}، بس السيستم ماحفظش ده. جرّب تاني.`);
        await logBusinessAction({
            businessId, userEmail: email, actionType: "edit", entityType: "order", entityId: o.id,
            entityName: `Order #${o.ref_code || o.id.slice(0, 8)} (${(o.customer_info as { name?: string } | null)?.name || "Customer"})`,
            changes: [{ field: `${api.log} shipment`, old_value: o.courier_code, new_value: null }],
            metadata: { source: `${courier}_cancel` },
        });
        return { ok: true };
    } catch (e) { return { ok: false, error: why(e) }; }
}
