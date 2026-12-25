import { arabicProductLabel } from "@/lib/orders/product-label";
import { plainEnglish } from "@/lib/orders/arabic-names";
import { translateToArabic } from "@/lib/translate-ar";
import { accountOf, admin, graph, sendError, storePhone, uploadImage, waNumber, businessOf } from "@/lib/whatsapp/server";
import { cachedCollageId } from "@/lib/whatsapp/media-cache";
import { brandOf, imageLink, renderTemplate, templateDef, templateFor } from "@/lib/whatsapp/templates";
import { PREPAY_PERCENT, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, whatsappSettingsOf, type OrderEvent } from "@/lib/whatsapp/settings";
import { BUILTIN_PARAMS, type FieldKey, type MessageCase } from "@/lib/whatsapp/template-fields";
import { readAddress, type AddressRule } from "@/lib/orders/address";
import { missingText } from "@/lib/orders/address-message";

/**
 * The template message for an order, built and sent on the server: the
 * confirmation (with the product's photo when there is one), and the message
 * for each shipping event. Kept in whatsapp_messages exactly as the customer
 * reads it (the template's text with the values in, its buttons, the photo).
 */

const ARABIC = /[؀-ۿ]/;

export interface OrderRow {
    id: string; status: string; total_amount: number; paid_amount: number | null; courier_code: string | null;
    customer_info: { name?: string; phone?: string } | null;
    shipping_companies: { name: string | null } | null;
    order_items: { quantity: number; unmapped_name: string | null; variants: { title: string | null; products: { name: string | null; description: string | null; image_url: string | null } | null } | null }[];
}

/** A product's short Arabic name: from its description, else translated. */
export async function arabicProductName(name: string | null | undefined, description: string | null | undefined, option?: string | null): Promise<string> {
    const fromDesc = arabicProductLabel(description);
    const base = fromDesc ? fromDesc.split(/\s[—–-]\s/)[0].replace(/…$/, "").trim() : await translateToArabic(plainEnglish(name || "منتج"));
    const opt = option && !/^default/i.test(option.trim()) ? option.trim() : null;
    if (!opt) return base;
    return `${base} - ${ARABIC.test(opt) ? opt : await translateToArabic(opt)}`;
}

async function arabicName(it: OrderRow["order_items"][number]): Promise<string> {
    const p = it.variants?.products;
    const fromDesc = arabicProductLabel(p?.description);
    const base = fromDesc ? fromDesc.split(/\s[—–-]\s/)[0].replace(/…$/, "").trim() : await translateToArabic(plainEnglish(p?.name || it.unmapped_name || "منتج"));
    const opt = it.variants?.title && !/^default/i.test(it.variants.title.trim()) ? it.variants.title.trim() : null;
    if (!opt) return base;
    return `${base} - ${ARABIC.test(opt) ? opt : await translateToArabic(opt)}`;
}

/** «مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)». */
export async function itemsLine(o: Pick<OrderRow, "order_items">, max = 400): Promise<string> {
    const names = await Promise.all((o.order_items || []).map(arabicName));
    return cut((o.order_items || []).map((it, i) => `${names[i]} (عدد ${it.quantity || 1})`).join("، ") || "طلبك", max);
}

export const firstName = (o: Pick<OrderRow, "customer_info">) => String(o.customer_info?.name || "").trim().split(/\s+/)[0] || "عميلنا";
const due = (o: OrderRow) => String(Math.round(Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0))));
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trim()}…` : s);
const ref = (o: OrderRow) => o.id.slice(0, 8).toUpperCase();

export type OrderMessageKind = OrderEvent | "confirm" | "reminder";

export const ORDER_SELECT = "id, status, total_amount, paid_amount, courier_code, customer_info, shipping_companies(name), order_items(quantity, unmapped_name, variants(title, products(name, description, image_url)))";

/** Every detail a template can carry (lib/whatsapp/template-fields.ts) for one order; products' Arabic names only when asked (they may need translating). */
export async function orderValues(o: OrderRow, store: string, withItems: boolean, storePhone: string | null, rule?: AddressRule): Promise<Record<FieldKey, string>> {
    const info = (o.customer_info || {}) as { governorate?: string; address?: string };
    return {
        first_name: firstName(o),
        items: withItems ? await itemsLine(o) : "طلبك",
        due: due(o),
        // Paying ahead: 5% off the whole order (lib/whatsapp/prepay.ts works it out the same way).
        due_prepaid: String(Math.max(0, Number(due(o)) - Math.round((Number(o.total_amount) || 0) * PREPAY_PERCENT / 100))),
        total: String(Math.round(Number(o.total_amount) || 0)),
        ref: ref(o),
        courier: o.shipping_companies?.name || "شركة الشحن",
        tracking: o.courier_code || ref(o),
        store,
        governorate: info.governorate || "-",
        // Kept short enough for the message (WhatsApp caps a template's text at 1024).
        address: cut(info.address || "-", 160),
        missing: missingText(readAddress(info.address, { rule, governorate: info.governorate })) || "العنوان بالتفصيل",
        store_phone: storePhone || "-",
        // Only for the message about two orders (lib/whatsapp/twins.ts fills them).
        twin1: "-", twin1_due: "-", twin1_state: "-", twin2: "-", twin2_due: "-", twin2_state: "-", twins_merged: "-", twins_apart: "-",
    };
}

/** Every product's picture in the order, each product once. */
export const orderImages = (o: OrderRow) => [...new Set((o.order_items || []).map(i => i.variants?.products?.image_url).filter((u): u is string => !!u))];

/** `first`: templates to try before the case's own (a reminder of the question that is open: confirm-timers.ts). */
export async function sendOrderMessage(businessId: string, orderId: string, kind: OrderMessageKind, sentBy: string, storeName?: string, first: string[] = [])
    : Promise<{ ok: true; message: unknown } | { ok: false; error: string; /** Nothing went wrong: it was not needed. */ skipped?: true }> {
    const account = await accountOf(businessId);
    if (!account) return { ok: false, error: "مفيش رقم واتساب متربط بالبيزنس ده." };
    const { data } = await admin.from("orders")
        .select(ORDER_SELECT).eq("business_id", businessId).eq("id", orderId).maybeSingle();
    const o = data as unknown as OrderRow | null;
    if (!o) return { ok: false, error: "الأوردر مش موجود." };
    const biz = await businessOf(businessId);
    const settings = whatsappSettingsOf(biz?.theme_config);
    const brand = brandOf(storeName || biz?.name, biz?.theme_config);
    if (!o.customer_info?.phone) return { ok: false, error: "مفيش رقم للعميل." };

    // Every detail a template can carry (lib/whatsapp/template-fields.ts).
    const theCase: MessageCase = kind === "new_order" ? "confirm" : kind;
    const builtins: Record<MessageCase, string[]> = {
        confirm: ["order_confirm_v4", "order_confirm_v3", "order_confirm_v2", "order_confirm_photo", "order_confirm", "order_confirmation"],
        reminder: ["confirmation_reminder_v2", "confirmation_reminder"],
        confirmed: ["order_confirmed_v2", "order_confirmed"],
        shipped: ["order_shipped"],
        hold: ["delivery_failed_photo", "delivery_failed"],
        returning: ["order_returning_photo", "order_returning"],
        delivered: ["order_delivered_photo", "order_delivered"],
    };
    const chosen = settings.case_templates[theCase];
    // «التأكيد على 3 مراحل»: the first message depends on the order (two orders, a missing address); the one chosen stands in until Meta approves it.
    const starts = theCase === "confirm", aboutTwo = first.some(t => t === TWIN_TEMPLATE || t === TWIN_OUT_TEMPLATE);
    const plan = starts || aboutTwo ? await import("@/lib/whatsapp/confirm-flow").then(f => f.planFirst(businessId, o, settings)) : null;
    if (aboutTwo && !plan?.twin) return { ok: false, error: "الأوردر التاني مابقاش مفتوح.", skipped: true };
    const names2 = [...new Set([...first, ...(starts ? plan?.templates || [] : []), ...(chosen ? [chosen] : []), ...builtins[theCase]])];
    // The products' Arabic names only when a template carries them (they may need translating).
    const needsItems = names2.some(n => (settings.templates[n]?.params || BUILTIN_PARAMS[n] || []).includes("items"));
    const values = { ...await orderValues(o, storeName || biz?.name || "Zuha Store", needsItems, await storePhone(businessId), settings.address_check), ...plan?.twin?.values };
    // Every product's picture (each product once): one alone, or side by side in one picture.
    const images = orderImages(o);
    const collages = new Map<string, string | null>(); // made once, only when a template with the products' picture is sent

    // Which templates to try, in order: the one chosen in the settings for
    // this case, then the system's own (with the photo first when there is one).
    const tries: { name: string; params: string[]; image?: string | null; images: string[]; body: string | null; buttons: string[] }[] = [];
    for (const name of names2) {
        const saved = settings.templates[name];
        const raw = templateDef(name);
        const def = raw ? templateFor(raw, brand) : undefined;
        const params = saved?.params || BUILTIN_PARAMS[name];
        if (!params) continue; // a template whose details the system does not know
        const wantsImage = saved ? saved.image : !!def?.imageHeader;
        // A template with its own picture (fixedImage) does not need the product's; the one about two orders shows both.
        const pictures = def?.fixedImage ? [imageLink(def.fixedImage)] : plan?.twin && plan.templates[0] === name ? plan.twin.images : images;
        const picture = pictures[0] || null;
        if (wantsImage && !picture) continue;
        const body = saved?.body ?? def?.body ?? null;
        tries.push({
            name, params: params.map(k => values[k] ?? "-"), image: wantsImage ? picture : null, images: pictures,
            body: body ? body.replace(/\{\{(\d+)\}\}/g, (_, n) => values[params[Number(n) - 1]] ?? "") : null,
            buttons: saved?.buttons || [...(def?.buttons || []), ...(def?.urlButtons || []).map(b => b.text)],
        });
    }

    const to = waNumber(o.customer_info.phone);
    const local = /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : to;
    if (starts && plan?.twinOf && !(await import("@/lib/whatsapp/confirm-flow").then(f => f.claimTwin(businessId, o.id, local, plan.twinOf!)))) {
        return { ok: false, error: "العميل ليه أوردرين، واتبعتله سؤال واحد عن الاتنين على الأوردر التاني.", skipped: true };
    }
    let lastError = "الرسالة ما اتبعتتش.";
    for (const t of tries) {
        const components: Record<string, unknown>[] = [];
        const all = !!t.image && t.images.length > 1, key = t.images.join("|");
        if (all && !collages.has(key)) collages.set(key, await cachedCollageId(account, t.images));
        const collageId = all ? collages.get(key) : null;
        if (t.image) {
            // Uploaded with its real type (the store's links say "image/jpg", which Meta refuses).
            const mediaId = (all && collageId) || await uploadImage(account, t.image);
            if (!mediaId) continue; // no usable photo: the confirmation without it
            components.push({ type: "header", parameters: [{ type: "image", image: { id: mediaId } }] });
        }
        components.push({ type: "body", parameters: t.params.map(p => ({ type: "text", text: p.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "-" })) });
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST",
            body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template", template: { name: t.name, language: { code: "ar" }, components } }),
        });
        if (!res.ok) {
            lastError = sendError(res.body);
            // A template not approved (or not there) yet: the next one.
            if ([132001, 132000, 132012].includes(res.body?.error?.code)) continue;
            return { ok: false, error: lastError };
        }
        if (starts && plan) await import("@/lib/whatsapp/confirm-flow").then(f => f.recordFirst(businessId, o.id, local, t.name, plan));
        const row = {
            business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.body?.messages?.[0]?.id || null,
            direction: "out", customer_phone: local, customer_wa_id: res.body?.contacts?.[0]?.wa_id || to,
            type: "template", template_name: t.name, body: t.body ?? renderTemplate(t.name, t.params, brand), status: "pending",
            payload: { params: t.params, buttons: t.buttons, header_image: t.image || null, header_images: all && collageId ? t.images.slice(0, 4) : undefined, event: theCase },
            sent_by: sentBy, order_id: o.id, sent_at: new Date().toISOString(),
        };
        const { data: saved } = await admin.from("whatsapp_messages").insert(row).select("*").single();
        return { ok: true, message: saved || row };
    }
    return { ok: false, error: lastError };
}
