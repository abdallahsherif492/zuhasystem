import { admin, noInspectionLine } from "@/lib/whatsapp/server";
import { reply } from "@/lib/whatsapp/system-text";
import { creditFollowUp } from "@/lib/whatsapp/credit";
import { deliveryRateOf } from "@/lib/easyorders-delivery-rate";
import { UNDO } from "@/lib/whatsapp/confirm-texts";
import { CANCEL_CHOICES, CONFIRM_TEMPLATES, type DepositNeed, type WhatsAppSettings } from "@/lib/whatsapp/settings";

export { norm, plain } from "@/lib/whatsapp/confirm-words";

/**
 * What the two ways of confirming on WhatsApp share: one tap (auto-confirm.ts)
 * and the steps (confirm-flow.ts).
 */

export interface Incoming { customer_phone: string; body: string | null; context_id: string | null; payload: unknown; wa_message_id?: string | null; sent_at?: string; type?: string }

/** The order the customer is answering about: the message replied to, else our latest message about one in 3 days. */
export async function orderAskedAbout(businessId: string, phone: string, contextId: string | null): Promise<string | null> {
    if (contextId) {
        const { data } = await admin.from("whatsapp_messages").select("order_id").eq("wa_message_id", contextId).maybeSingle();
        if (data?.order_id) return data.order_id;
    }
    const { data } = await admin.from("whatsapp_messages").select("order_id")
        .eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "out").not("order_id", "is", null)
        .gte("sent_at", new Date(Date.now() - 3 * 86_400_000).toISOString())
        .order("sent_at", { ascending: false }).limit(1);
    return data?.[0]?.order_id ?? null;
}

/** Was this order's confirmation (or its reminder) sent? Only an answer to one counts as confirming. */
export async function askedToConfirm(orderId: string): Promise<boolean> {
    const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
        .eq("order_id", orderId).eq("direction", "out")
        .or(`template_name.in.(${[...CONFIRM_TEMPLATES, "confirmation_reminder", "confirmation_reminder_v2"].join(",")}),payload->>event.in.(confirm,reminder)`);
    return !!count;
}

/** What the moderator reads on the order's card. */
export async function note(orderId: string, text: string) {
    await admin.from("orders").update({ last_attempt_note: text }).eq("id", orderId);
}

export async function log(businessId: string, orderId: string, change: string, from = "Waiting") {
    await admin.from("actions_log").insert({
        business_id: businessId, user_email: "whatsapp-auto", action_type: "update_status", entity_type: "order", entity_id: orderId,
        entity_name: `Order #${orderId.slice(0, 8)}`, changes: [{ field: "Status", old_value: from, new_value: change }],
        metadata: { source: "whatsapp", auto: true },
    });
}

/**
 * The deposit this order needs before it is confirmed; null when none, or when there is money on it: what they sent is
 * the deposit, whatever it is (the owner's rule: once they have paid, nothing stops the order). The database answers
 * (deposit_need, 20270105): the same answer stops a moderator's confirmation, and it is the number they were already
 * told when there is one. A dear order (`total_over`) is asked here only: a moderator may confirm it without. With the
 * rule off, a customer EasyOrders rates low is still asked for the fixed deposit, as before.
 */
export async function depositNeed(businessId: string, o: { id: string; order_type?: string | null; shipping_cost?: number | null; paid_amount?: number | null; total_amount?: number | null; customer_info: unknown }, s: WhatsAppSettings): Promise<DepositNeed | null> {
    if ((Number(o.paid_amount) || 0) > 0) return null;
    let need: DepositNeed | null = null;
    if (s.deposit_rule.enabled) {
        const { data, error } = await admin.rpc("deposit_need", { p_business: businessId, p_order: o.id, p_info: o.customer_info ?? {}, p_type: o.order_type ?? "new", p_shipping: o.shipping_cost ?? null });
        if (error) console.error("deposit_need", error.message);
        else need = data as DepositNeed | null;
        const { total_over: over, total_amount: amount } = s.deposit_rule;
        if (!need && over > 0 && amount > 0 && Number(o.total_amount) > over && ["new", "missed"].includes(o.order_type ?? "new")) need = { reason: "total", amount: (await depositChat(businessId, o.id))?.amount || amount, ref: null, days: null, over };
    } else if (deliveryRateOf(o.customer_info) === "low") need = { reason: "low_rate", amount: s.deposit_amount, ref: null, days: null };
    return need;
}

/**
 * What the chat says about this order's deposit (deposit_chat, 20270105): the number they were told last, by the system
 * or by hand, and the first picture they sent since that no transfer has taken. Null: they were never asked.
 */
export interface DepositChat { amount: number | null; asked_at: string; picture: { wa_id: string | null; media_id: string | null; at: string } | null }
export async function depositChat(businessId: string, orderId: string): Promise<DepositChat | null> {
    const { data, error } = await admin.rpc("deposit_chat", { p_business: businessId, p_order: orderId });
    if (error) console.error("deposit_chat", error.message);
    return (data as DepositChat | null) ?? null;
}

export const NEED_WHY: Record<DepositNeed["reason"], string> = {
    low_rate: "استلامه ضعيف على ايزي أوردر", moderate_rate: "استلامه متوسط على ايزي أوردر", total: "قيمة الأوردر كبيرة", returned: "رجّع أوردر قبل كده", returning: "عنده أوردر راجع دلوقتي", on_road: "عنده أوردر في الشحن بقاله كام يوم",
};
export const needWhy = (n: DepositNeed) => `${NEED_WHY[n.reason]}${n.ref ? ` (#${n.ref})` : ""}`;

/**
 * Waiting → Pending by the system. "gone": it was not Waiting any more. A refusal from the database (a product not
 * linked, a deposit not paid) comes back as its own words, for the moderator.
 */
export async function moveToPending(businessId: string, orderId: string, phone: string, how: string, also: Record<string, unknown> = {}): Promise<"confirmed" | "gone" | { refused: string }> {
    const { data, error } = await admin.from("orders").update({ ...also, status: "Pending", confirmed_by: "whatsapp-auto" })
        .eq("business_id", businessId).eq("id", orderId).ilike("status", "waiting").select("id");
    if (error) return { refused: error.message };
    if (!data?.length) return "gone";
    await log(businessId, orderId, `Pending (${how})`);
    await creditFollowUp(businessId, orderId, phone, "confirmed");
    return "confirmed";
}

/** Cancelled by the system, only from one of `from` (lower case); false when it is not there any more. `waybill`: also with one (the warehouse has just taken it out). */
export async function cancelOrder(businessId: string, orderId: string, phone: string, reason: string, why: string, from: string[] = ["waiting"], waybill = false): Promise<boolean> {
    let q = admin.from("orders").update({ status: "Cancelled", cancel_reason: reason, cancel_note: why, cancelled_by: "whatsapp-auto" })
        .eq("business_id", businessId).eq("id", orderId).in("status", from.flatMap(s => [s, s[0].toUpperCase() + s.slice(1)]));
    if (!waybill) q = q.is("courier_code", null);
    const { data } = await q.select("id, cancelled_from");
    if (!data?.length) return false;
    await log(businessId, orderId, `Cancelled (${why})`, data[0].cancelled_from || "Waiting");
    await creditFollowUp(businessId, orderId, phone, "cancelled");
    return true;
}

/** Why they cancelled, as a list to pick from (auto-confirm.ts writes the answer on the order). `undo`: with «رجّعوا الطلب» first (cancel-flow.ts). */
export async function askCancelReason(businessId: string, phone: string, orderId: string, body: string, undo = false) {
    const rows = CANCEL_CHOICES.map(c => ({ id: c.id, title: c.title }));
    await reply(businessId, phone, {
        type: "interactive",
        interactive: {
            type: "list", body: { text: body },
            action: undo
                ? { button: "اختار من هنا", sections: [{ title: "سبب الإلغاء", rows }, { title: "لو كان بالغلط", rows: [{ id: UNDO.id, title: UNDO.title }] }] }
                : { button: "اختار السبب", sections: [{ title: "سبب الإلغاء", rows }] },
        },
    }, body, orderId);
}

/** «تم تأكيد طلبك», with the owner's rule about opening the parcel. `time`: when they asked to have it. */
export const confirmedText = async (businessId: string, time?: string | null) =>
    `تم تأكيد طلبك ✅ هيتجهز ويتشحن خلال يومين عمل، وهنبعتلك رقم البوليصة أول ما يتشحن.\n`
    + (time ? `🕒 وسجلنا الميعاد المناسب ليك: *${time}*، والمندوب هيكلمك قبل ما يوصل.\n` : "")
    + await noInspectionLine(businessId);
