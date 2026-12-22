import { admin, businessOf, noInspectionLine } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { PREPAY_PERCENT, whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * «تأكيد (انستا/محفظة -5%)»: paying ahead for 5% off, to bring the cash in
 * before the parcel leaves (20261212_whatsapp_prepay.sql).
 *
 *  1. The button: the order is confirmed (auto-confirm.ts), and the customer
 *     is told what to transfer (the order's total less 5%) and where
 *     (Settings → WhatsApp: InstaPay and wallet numbers), and to send the
 *     screenshot here within the window (6 hours).
 *  2. A picture or a file from them within the window: the screenshot. The 5%
 *     comes off the order at once and the transfer waits for a moderator
 *     («تحويلات للمراجعة» in المحادثات). A screenshot that comes late still
 *     counts while the order has not been shipped.
 *  3. The moderator: «الفلوس وصلت» books the money in a treasury and the order
 *     is paid (nothing for the courier to collect); «ماوصلتش» takes the
 *     discount back and tells the customer it is cash on delivery.
 *  4. Halfway through the window, one reminder; at its end, the customer is
 *     told it stays cash on delivery at the full price.
 * Every message goes inside the 24-hour window the button opened (free).
 */

const HOUR = 3_600_000;
const egp = (n: number) => `${Math.round(n).toLocaleString("en-US")} جنيه`;
const lower = (s: unknown) => String(s ?? "").toLowerCase().trim();
/** Before shipping: the discount and the payment can still change what the courier collects. */
const OPEN = new Set(["waiting", "pending", "processing", "prepared"]);

export interface Prepay {
    id: string; business_id: string; order_id: string; customer_phone: string;
    due_before: number; discount: number; amount: number; status: string;
    requested_at: string; expires_at: string; reminded_at: string | null;
    proof_wa_id: string | null; proof_media_id: string | null; proof_at: string | null; late: boolean;
}

const firstName = (info: unknown) => String((info as { name?: string } | null)?.name || "").trim().split(/\s+/)[0] || "";
const cairoTime = (iso: string) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });

function payTo(s: WhatsAppSettings) {
    return [
        s.deposit_instapay ? `💳 انستا باي: ${s.deposit_instapay}` : "",
        s.deposit_wallet ? `📱 محفظة (فودافون كاش أو أي محفظة): ${s.deposit_wallet}` : "",
    ].filter(Boolean).join("\n");
}

/**
 * The second button: the offer for this order, and what to transfer. `confirmed`:
 * whether the order was confirmed just now (else it is being reviewed, or was
 * confirmed before). Nothing for an order already shipped, cancelled or paid.
 */
export async function startPrepay(businessId: string, orderId: string, phone: string, confirmed: "confirmed" | "review" | "none"): Promise<boolean> {
    const biz = await businessOf(businessId);
    const s = whatsappSettingsOf(biz?.theme_config);
    if (!s.prepay.enabled) return false;
    const { data: o } = await admin.from("orders").select("id, status, total_amount, paid_amount, customer_info")
        .eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!o || !OPEN.has(lower(o.status))) return false;
    const total = Number(o.total_amount) || 0;
    const dueBefore = Math.max(0, total - (Number(o.paid_amount) || 0));
    if (dueBefore <= 0) return false;

    // Pressed twice, or after an earlier offer: the open one stands.
    const { data: open } = await admin.from("whatsapp_prepay").select("*").eq("order_id", orderId).in("status", ["awaiting", "proof"]).maybeSingle();
    let offer = open as Prepay | null;
    if (!offer) {
        const discount = Math.round(total * PREPAY_PERCENT / 100);
        const { data, error } = await admin.from("whatsapp_prepay").insert({
            business_id: businessId, order_id: orderId, customer_phone: phone,
            due_before: dueBefore, discount, amount: Math.max(0, dueBefore - discount),
            expires_at: new Date(Date.now() + s.prepay.window_hours * HOUR).toISOString(),
        }).select("*").single();
        if (error || !data) { console.error("whatsapp prepay", error?.message); return false; }
        offer = data as Prepay;
    } else if (offer.status === "proof") {
        await say(businessId, phone, "صورة التحويل وصلتنا ✅ وبنراجعها، وهنأكدلك أول ما تتراجع 🌸", orderId);
        return true;
    }

    const name = firstName(o.customer_info);
    const head = confirmed === "confirmed" ? `تمام${name ? ` يا ${name}` : ""}، طلبك اتأكد ✅`
        : `تمام${name ? ` يا ${name}` : ""} ✅ وصلنا اختيارك للدفع المسبق.`;
    await say(businessId, phone, [
        head,
        "",
        `علشان تاخد خصم ${PREPAY_PERCENT}٪ حوّل *${egp(offer.amount)}* بدل ${egp(offer.due_before)}:`,
        payTo(s),
        "",
        `وابعت صورة التحويل (سكرين شوت) هنا قبل الساعة ${cairoTime(offer.expires_at)}، وهنطبّق الخصم على طول.`,
        `لو ماحولتش مفيش مشكلة: طلبك هيتشحن عادي والدفع عند الاستلام ${egp(offer.due_before)}.`,
        "",
        await noInspectionLine(businessId),
    ].join("\n"), orderId);
    return true;
}

/**
 * A picture or a file from a customer with an offer open: the transfer's
 * screenshot. The discount comes off the order now; the money waits for a
 * moderator. Late (after the window) still counts while the order is not shipped.
 */
export async function prepayProof(businessId: string, m: { customer_phone: string; type?: string; wa_message_id?: string | null; payload?: unknown }): Promise<boolean> {
    if (!["image", "document"].includes(String(m.type))) return false;
    const { data: offers, error } = await admin.from("whatsapp_prepay").select("*")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).in("status", ["awaiting", "expired"])
        .gte("requested_at", new Date(Date.now() - 3 * 24 * HOUR).toISOString())
        .order("requested_at", { ascending: false }).limit(1);
    if (error || !offers?.length) return false;
    const offer = offers[0] as Prepay;
    const late = offer.status === "expired" || Date.parse(offer.expires_at) < Date.now();

    const { data: o } = await admin.from("orders").select("id, status, discount, total_amount, paid_amount")
        .eq("business_id", businessId).eq("id", offer.order_id).maybeSingle();
    if (!o || !OPEN.has(lower(o.status))) return false; // shipped already: a person handles it from the chat

    const media = (m.payload as { image?: { id?: string }; document?: { id?: string } } | null);
    // Taken by this message only: an album's other pictures find it taken.
    const { data: taken } = await admin.from("whatsapp_prepay").update({
        status: "proof", proof_wa_id: m.wa_message_id || null, proof_media_id: media?.image?.id || media?.document?.id || null,
        proof_at: new Date().toISOString(), late, updated_at: new Date().toISOString(),
    }).eq("id", offer.id).eq("status", offer.status).select("id");
    if (!taken?.length) return true;

    // The 5% off the order now, so the price the customer sees is the one promised.
    const total = Number(o.total_amount) || 0;
    const { error: upd } = await admin.from("orders").update({
        discount: (Number(o.discount) || 0) + offer.discount,
        total_amount: Math.max(0, total - offer.discount),
        last_attempt_note: `العميل بعت صورة تحويل ${egp(offer.amount)} (دفع مسبق بخصم ${PREPAY_PERCENT}٪): راجعها من «تحويلات للمراجعة» في المحادثات قبل الشحن.`,
    }).eq("id", o.id).eq("total_amount", o.total_amount);
    if (upd) console.error("whatsapp prepay discount", upd.message);
    await logChange(businessId, o.id, "Discount", null, `-${offer.discount} EGP (دفع مسبق انستا/محفظة، مستني مراجعة التحويل)`);

    await say(businessId, m.customer_phone, [
        "استلمنا صورة التحويل ✅ شكراً!",
        `طلبك بعد خصم ${PREPAY_PERCENT}٪ بقى ${egp(Math.max(0, total - offer.discount))}، وهنراجع التحويل ونأكدلك في أقرب وقت 🌸`,
    ].join("\n"), o.id);
    return true;
}

/** Hourly (cron/whatsapp-outbox): one reminder halfway through the window, and the end of it. */
export async function runPrepayTimers() {
    const now = Date.now();
    const { data: open, error } = await admin.from("whatsapp_prepay").select("*").eq("status", "awaiting").limit(500);
    if (error) return; // before 20261212
    for (const offer of (open || []) as Prepay[]) {
        const start = Date.parse(offer.requested_at), end = Date.parse(offer.expires_at);
        if (now >= end) {
            const { data: moved } = await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: new Date().toISOString() })
                .eq("id", offer.id).eq("status", "awaiting").select("id");
            if (!moved?.length) continue;
            await say(offer.business_id, offer.customer_phone,
                `معاد التحويل خلص 🌸 طلبك هيتشحن عادي والدفع عند الاستلام ${egp(offer.due_before)}.\nولو كنت حوّلت خلاص، ابعت صورة التحويل هنا وهنراجعها.`, offer.order_id);
        } else if (!offer.reminded_at && now >= start + (end - start) / 2) {
            const { data: marked } = await admin.from("whatsapp_prepay").update({ reminded_at: new Date().toISOString() })
                .eq("id", offer.id).is("reminded_at", null).select("id");
            if (!marked?.length) continue;
            const s = whatsappSettingsOf((await businessOf(offer.business_id))?.theme_config);
            await say(offer.business_id, offer.customer_phone, [
                `فاكرينك 🌸 لسه تقدر تاخد خصم ${PREPAY_PERCENT}٪ على طلبك:`,
                `حوّل ${egp(offer.amount)} بدل ${egp(offer.due_before)}`,
                payTo(s),
                `وابعت صورة التحويل هنا قبل الساعة ${cairoTime(offer.expires_at)}.`,
            ].join("\n"), offer.order_id);
        }
    }
}

/** The transfers waiting for a moderator, with their order. */
export async function prepayToReview(businessId: string) {
    const { data, error } = await admin.from("whatsapp_prepay").select("*").eq("business_id", businessId).eq("status", "proof")
        .order("proof_at", { ascending: true }).limit(100);
    if (error) return [];
    const rows = (data || []) as Prepay[];
    const ids = rows.map(r => r.order_id);
    const { data: orders } = ids.length
        ? await admin.from("orders").select("id, status, total_amount, paid_amount, customer_info").in("id", ids)
        : { data: [] as { id: string; status: string; total_amount: number; paid_amount: number; customer_info: unknown }[] };
    const byId = new Map((orders || []).map(o => [o.id, o]));
    return rows.map(r => {
        const o = byId.get(r.order_id);
        return { ...r, order_status: o?.status ?? null, total_amount: o?.total_amount ?? null, customer_name: (o?.customer_info as { name?: string } | null)?.name || null };
    });
}

/**
 * The moderator's answer. «الفلوس وصلت»: the money in the treasury chosen, the
 * order paid by it. «ماوصلتش»: the discount taken back, cash on delivery.
 */
export async function reviewPrepay(businessId: string, id: string, action: "verify" | "reject", email: string, treasury?: string)
    : Promise<{ ok: true } | { ok: false; error: string }> {
    const { data } = await admin.from("whatsapp_prepay").select("*").eq("business_id", businessId).eq("id", id).maybeSingle();
    const offer = data as Prepay | null;
    if (!offer || offer.status !== "proof") return { ok: false, error: "التحويل ده اتراجع قبل كده." };
    if (action === "verify" && !treasury) return { ok: false, error: "اختار الخزنة." };
    const { data: o } = await admin.from("orders").select("id, status, total_amount, paid_amount, discount, customer_info")
        .eq("business_id", businessId).eq("id", offer.order_id).maybeSingle();
    if (!o) return { ok: false, error: "الأوردر مش موجود." };

    // Taken by this answer only (two moderators at once: the second is told).
    const { data: taken } = await admin.from("whatsapp_prepay").update({
        status: action === "verify" ? "verified" : "rejected", reviewed_by: email, reviewed_at: new Date().toISOString(),
        treasury: action === "verify" ? treasury : null, updated_at: new Date().toISOString(),
    }).eq("id", offer.id).eq("status", "proof").select("id");
    if (!taken?.length) return { ok: false, error: "زميلك راجعه قبلك." };

    const total = Number(o.total_amount) || 0;
    const paid = Number(o.paid_amount) || 0;
    if (action === "verify") {
        const nowPaid = Math.min(total, paid + Number(offer.amount));
        const { error: txError } = await admin.from("transactions").insert({
            business_id: businessId, transaction_date: new Date().toISOString().split("T")[0], type: "revenue",
            category: "orders_collection", order_id: o.id, amount: Number(offer.amount), account_name: treasury,
            description: `دفع مسبق انستا/محفظة (خصم ${PREPAY_PERCENT}٪) للأوردر #${o.id.slice(0, 8)}${firstName(o.customer_info) ? ` (${(o.customer_info as { name?: string }).name})` : ""}`,
        });
        if (txError) {
            await admin.from("whatsapp_prepay").update({ status: "proof", reviewed_by: null, reviewed_at: null, treasury: null }).eq("id", offer.id);
            return { ok: false, error: "الفلوس ماتسجلتش في الخزنة، جرّب تاني." };
        }
        await admin.from("orders").update({
            paid_amount: nowPaid, payment_status: nowPaid >= total ? "Paid" : "Partially Paid",
            last_attempt_note: `التحويل المسبق ${egp(offer.amount)} اتأكد ودخل ${treasury}: المندوب مش هيحصّل ${nowPaid >= total ? "حاجة" : egp(total - nowPaid)}.`,
        }).eq("id", o.id);
        await logChange(businessId, o.id, "Deposit Payment", null, `${offer.amount} EGP (${treasury}) — دفع مسبق بخصم ${PREPAY_PERCENT}٪`, email);
        await say(businessId, offer.customer_phone, nowPaid >= total
            ? "تم تأكيد التحويل ✅ طلبك مدفوع بالكامل، ومش هتدفع حاجة للمندوب. شكراً لثقتك 🌸"
            : `تم تأكيد التحويل ✅ والباقي عند الاستلام ${egp(total - nowPaid)} بس 🌸`, o.id);
        return { ok: true };
    }

    // «ماوصلتش»: the discount back on the order.
    await admin.from("orders").update({
        discount: Math.max(0, (Number(o.discount) || 0) - Number(offer.discount)),
        total_amount: total + Number(offer.discount),
        last_attempt_note: "التحويل المسبق ماوصلش: الخصم اتشال والأوردر كاش عند الاستلام.",
    }).eq("id", o.id);
    await logChange(businessId, o.id, "Discount", `-${offer.discount} EGP`, "0 (التحويل المسبق ماوصلش)", email);
    await say(businessId, offer.customer_phone,
        `ماوصلناش تحويل بالمبلغ ده 🙏 طلبك هيتشحن عادي والدفع عند الاستلام ${egp(total + Number(offer.discount) - paid)}.\nلو حوّلت فعلاً ابعتلنا هنا رقم العملية أو تاريخ التحويل وهنراجعه تاني.`, o.id);
    return { ok: true };
}

async function logChange(businessId: string, orderId: string, field: string, from: string | null, to: string, email = "whatsapp-auto") {
    await admin.from("actions_log").insert({
        business_id: businessId, user_email: email, action_type: "edit", entity_type: "order", entity_id: orderId,
        entity_name: `Order #${orderId.slice(0, 8)}`, changes: [{ field, old_value: from, new_value: to }],
        metadata: { source: "whatsapp-prepay" },
    });
}
