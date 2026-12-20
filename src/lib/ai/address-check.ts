import { admin, businessOf } from "@/lib/whatsapp/server";
import { reply } from "@/lib/whatsapp/system-text";
import { GOVERNORATES, normalizeGovernorate } from "@/lib/governorates";
import { customerShippingFee } from "@/lib/orders/customer-shipping";
import { aiConfigured, chatWithFallback, logRun, parseJson } from "@/lib/ai/openrouter";
import { aiSettingsOf, isFreeModel } from "@/lib/ai/settings";

/**
 * The address, read by the AI when a customer confirms on WhatsApp
 * (lib/whatsapp/auto-confirm.ts):
 *  - complete enough for a courier: the area, and the building number with
 *    the floor, or a landmark next to it when there is no number;
 *  - in the governorate the order says. When it is not, the governorate is
 *    corrected (the courier's zone and fee follow it). What the customer pays
 *    is left as it is; a different price is a note for the moderator.
 * When something is missing the customer is asked for exactly that, and the
 * answer (one message or several) is merged into the order's address.
 *
 * Any failure (no key, the model down, an unreadable answer) returns null and
 * the order goes on the old way: the word count, then the moderator.
 */

export const ASKED_TAG = "ai-address-asked";
const MAX_ASKS = 3;

export interface AddressVerdict {
    complete: boolean;
    missing: string[];
    /** The message to the customer asking for what is missing (Egyptian Arabic). */
    question: string;
    /** The governorate the address is in, one of GOVERNORATES; null when it cannot tell. */
    governorate: string | null;
    /** The address written out cleanly, as the courier should read it. */
    address: string;
}

export const ADDRESS_SYSTEM = `You check Egyptian delivery addresses for an online store's courier.
A courier must be able to reach the door without calling. An address is COMPLETE when it has:
1. the area / district / village name (المنطقة / الحي / القرية / الكمبوند), and
2. EITHER a building or house number together with the floor (رقم العمارة/البيت + الدور),
   OR, when there is no number, a clear landmark right next to it (علامة مميزة: جامع، مدرسة، صيدلية، محل معروف...).
A street name helps but is not required. Apartment number is not required.
No floor is needed for a villa or a stand-alone house (فيلا، بيت مستقل), nor when an apartment number (شقة) is given.
Judge generously for villages and new cities, where landmarks are normal.

Also decide which governorate the address is in. Use exactly one of:
${GOVERNORATES.join(", ")}
("New Cairo" covers التجمع, الرحاب, مدينتي, الشروق, بدر, القاهرة الجديدة. 6 أكتوبر and الشيخ زايد are "Giza". العبور is "Qaliubiya".)
Return null when the address does not say enough to tell.

Answer with JSON only:
{"complete": true|false,
 "missing": ["area"|"building_number"|"floor"|"landmark"|...],
 "governorate": "<one of the list>" | null,
 "address": "<the full address as one clean line in Arabic, keeping every detail the customer gave, nothing invented>",
 "question": "<if incomplete: one short (under 35 words), warm WhatsApp message in Egyptian Arabic asking ONLY for what is missing, using the customer's first name if given, ending with 🌸. Empty string if complete.>"}`;

interface OrderForCheck { id: string; shipping_cost?: number | null; customer_info: Record<string, unknown> | null }

async function ask(businessId: string, orderId: string, phone: string | null, kind: "address_check" | "address_fill", user: string, force = false): Promise<AddressVerdict | null> {
    const biz = await businessOf(businessId);
    const ai = aiSettingsOf(biz?.theme_config);
    if ((!ai.address_check && !force) || !aiConfigured()) return null;
    // The customer is waiting on the confirmation: a free model gets 15 seconds, then the fallback.
    const call = (model: string, fallback: string) => chatWithFallback({
        model, json: true, maxTokens: 2500, temperature: 0, timeoutMs: isFreeModel(model) ? 15_000 : 20_000,
        messages: [{ role: "system", content: ADDRESS_SYSTEM }, { role: "user", content: user }],
    }, fallback);
    let r = await call(ai.check_model, ai.fallback_model);
    if ("error" in r) {
        await logRun({ businessId, kind, orderId, phone, model: ai.check_model, ok: false, error: r.error });
        return null;
    }
    const valid = (x: Partial<AddressVerdict> | null) => !!x && typeof x.complete === "boolean";
    let v = parseJson<Partial<AddressVerdict>>(r.message.content);
    // An answer that is not the JSON asked for: the fallback, once.
    if (!valid(v) && ai.fallback_model && r.model !== ai.fallback_model) {
        const again = await call(ai.fallback_model, "");
        if (!("error" in again)) { r = { ...again, cost: again.cost + r.cost }; v = parseJson<Partial<AddressVerdict>>(again.message.content); }
    }
    const ok = valid(v);
    const gov = v?.governorate ? normalizeGovernorate(String(v.governorate)) : null;
    const verdict: AddressVerdict | null = ok ? {
        complete: !!v!.complete,
        missing: Array.isArray(v!.missing) ? v!.missing.map(String) : [],
        question: String(v!.question || "").trim(),
        governorate: gov && GOVERNORATES.includes(gov) ? gov : null,
        address: String(v!.address || "").trim(),
    } : null;
    await logRun({
        businessId, kind, orderId, phone, model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, cost: r.cost,
        ok, error: ok ? null : "رد مش مفهوم من الموديل",
        summary: verdict ? `${verdict.complete ? "العنوان كامل" : `ناقص: ${verdict.missing.join("، ")}`}${verdict.governorate ? ` · ${verdict.governorate}` : ""}` : null,
    });
    return verdict;
}

/** The address as the order has it, read by the AI. Null: no verdict (do it the old way). */
/** `force`: even with the check switched off (the settings' test). */
export async function checkOrderAddress(businessId: string, order: OrderForCheck, phone: string | null, force = false): Promise<AddressVerdict | null> {
    const info = order.customer_info || {};
    const user = `Customer first name: ${String(info.name || "").trim().split(/\s+/)[0] || "-"}
Governorate recorded on the order: ${String(info.governorate || "-")}
Address as the customer typed it: ${String(info.address || "").trim() || "(empty)"}`;
    return ask(businessId, order.id, phone, "address_check", user, force);
}

/**
 * The governorate the AI read, put on the order when it differs from the one
 * recorded: the courier's fee follows it. What the customer pays does not
 * change; when the new governorate's price differs, that is returned as a
 * note for the moderator.
 */
export async function applyGovernorate(businessId: string, order: OrderForCheck, governorate: string | null): Promise<{ moved: boolean; note: string | null }> {
    const info = (order.customer_info || {}) as Record<string, unknown>;
    const recorded = String(info.governorate || "");
    if (!governorate || governorate === recorded) return { moved: false, note: null };
    // New Cairo and Cairo are one city to the courier's price list on most cards: not worth moving.
    if ([recorded, governorate].every(g => g === "Cairo" || g === "New Cairo")) return { moved: false, note: null };
    const biz = await businessOf(businessId);
    const { data: courier } = await admin.from("shipping_companies").select("rates").eq("business_id", businessId).eq("is_default", true).maybeSingle();
    const rate = (courier?.rates as Record<string, unknown> | null)?.[governorate];
    const newInfo = { ...info, governorate, gov_chosen: info.gov_chosen || recorded || null, gov_fixed_by: "ai" };
    const update: Record<string, unknown> = { customer_info: newInfo };
    if (rate !== undefined && rate !== null && rate !== "") update.actual_shipping_cost = Number(rate) || 0;
    await admin.from("orders").update(update).eq("business_id", businessId).eq("id", order.id);
    order.customer_info = newInfo;

    const shouldPay = customerShippingFee(biz?.theme_config, governorate);
    const paid = Number(order.shipping_cost) || 0;
    const note = shouldPay !== null && paid > 0 && Math.round(shouldPay) !== Math.round(paid)
        ? `الـ AI غيّر المحافظة من ${recorded || "—"} لـ ${governorate} حسب العنوان. الشحن على العميل ${paid} وسعر ${governorate} ${shouldPay}: قرر تعدّله ولا لأ.`
        : null;
    return { moved: true, note };
}

/** How many times this order's customer was asked for the address by the AI. */
export const timesAsked = (tags: unknown) => (Array.isArray(tags) ? (tags as string[]) : []).filter(t => t === ASKED_TAG || t.startsWith(`${ASKED_TAG}:`)).length;

export async function markAsked(businessId: string, orderId: string, tags: unknown) {
    const list = Array.isArray(tags) ? (tags as string[]) : [];
    const n = timesAsked(list);
    await admin.from("orders").update({ tags: [...list, n ? `${ASKED_TAG}:${n + 1}` : ASKED_TAG] }).eq("business_id", businessId).eq("id", orderId);
}

const clearAsked = (tags: unknown) => (Array.isArray(tags) ? (tags as string[]) : []).filter(t => t !== ASKED_TAG && !t.startsWith(`${ASKED_TAG}:`));

/**
 * The customer's answer to the AI's question about the address: every text
 * they sent since it was asked, merged with what the order had.
 * "filled": the address is complete and saved (the caller confirms the order);
 * "asked": still missing something, asked again; "moderator": asked enough
 * times or no verdict, left with a note; "none": not an answer to the AI.
 */
export async function addressReply(businessId: string, phone: string, orderId: string): Promise<"filled" | "asked" | "moderator" | "none"> {
    const { data: order } = await admin.from("orders").select("id, status, tags, shipping_cost, customer_info")
        .eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!order || String(order.status).toLowerCase() !== "waiting" || !timesAsked(order.tags)) return "none";

    // Since the AI's last question: what the customer wrote.
    const { data: asked } = await admin.from("whatsapp_messages").select("sent_at")
        .eq("business_id", businessId).eq("customer_phone", phone).eq("order_id", orderId).eq("direction", "out")
        .contains("payload", { kind: "ai_address" }).order("sent_at", { ascending: false }).limit(1).maybeSingle();
    if (!asked) return "none";
    const { data: answers } = await admin.from("whatsapp_messages").select("body, type")
        .eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "in").gt("sent_at", asked.sent_at)
        .order("sent_at", { ascending: true }).limit(10);
    const said = (answers || []).map(a => (a.body || "").trim()).filter(Boolean);
    if (!said.length) return "none";

    const info = (order.customer_info || {}) as Record<string, unknown>;
    const v = await ask(businessId, orderId, phone, "address_fill", `Customer first name: ${String(info.name || "").trim().split(/\s+/)[0] || "-"}
Governorate recorded on the order: ${String(info.governorate || "-")}
Address on the order: ${String(info.address || "").trim() || "(empty)"}
We asked the customer for the missing details. They replied:
${said.map(s => `- ${s}`).join("\n")}
Merge the reply into the address (the reply wins where they differ) and judge the merged address.`);

    if (!v) {
        await admin.from("orders").update({ last_attempt_note: "العميل بعت تفاصيل العنوان على الواتساب بس الـ AI ماقدرش يقراها: راجع الشات وكمّل العنوان." }).eq("id", orderId);
        return "moderator";
    }
    if (v.address) {
        const newInfo = { ...info, address: v.address, address_original: info.address_original || info.address || null, address_filled_by: "ai" };
        await admin.from("orders").update({ customer_info: newInfo }).eq("business_id", businessId).eq("id", orderId);
        order.customer_info = newInfo;
    }
    const gov = await applyGovernorate(businessId, order, v.governorate);
    if (gov.note) await admin.from("orders").update({ last_attempt_note: gov.note }).eq("id", orderId);

    if (v.complete) {
        await admin.from("orders").update({ tags: clearAsked(order.tags) }).eq("business_id", businessId).eq("id", orderId);
        return "filled";
    }
    if (timesAsked(order.tags) >= MAX_ASKS || !v.question) {
        await admin.from("orders").update({ last_attempt_note: `الـ AI سأل العميل عن العنوان ${timesAsked(order.tags)} مرات ولسه ناقص (${v.missing.join("، ")}): كلّمه.` }).eq("id", orderId);
        return "moderator";
    }
    await reply(businessId, phone, { type: "text", text: { body: v.question } }, v.question, orderId, { kind: "ai_address" });
    await markAsked(businessId, orderId, order.tags);
    return "asked";
}
