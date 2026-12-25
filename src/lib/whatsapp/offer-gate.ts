import { admin, businessOf } from "@/lib/whatsapp/server";
import { findTwin } from "@/lib/whatsapp/twins";
import { ASKING, offerReady } from "@/lib/whatsapp/confirm-map";
import { DAY, load, lower, reading, timeSaid, TABLE, type X } from "@/lib/whatsapp/confirm-row";
import { stepsOn, whatsappSettingsOf } from "@/lib/whatsapp/settings";

/**
 * May the offer go out for this order? Null: yes. Else why not, in words.
 *
 * The owner's rule: only when the confirmation ended well: confirmed, a whole address, a time chosen, and nothing open
 * with the customer, about this order or another one. Read from the database each time, so whoever asks (the engine, a
 * moderator's confirmation, the hourly run), the answer is the same. With the steps off: no gate, as before.
 */
export async function mayOffer(businessId: string, orderId: string): Promise<string | null> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config);
    if (!stepsOn(s)) return null;
    const at = await load(businessId, orderId);
    if (!at) return "الأوردر مش موجود";
    const { o, row } = at, phone = row?.customer_phone || "";
    const [money, twin, others] = await Promise.all([
        admin.from("whatsapp_prepay").select("id").eq("order_id", orderId).in("status", ["awaiting", "proof"]).neq("kind", "prepay").limit(1),
        s.duplicates.enabled && !row?.twin_answer ? findTwin(businessId, o) : null,
        phone ? admin.from(TABLE).select("order_id").eq("business_id", businessId).eq("customer_phone", phone).neq("order_id", orderId)
            .in("step", ASKING.filter(k => k !== "later")).gte("asked_at", new Date(Date.now() - 2 * DAY).toISOString()).limit(1) : null,
    ]);
    if (others?.data?.length) return "لسه فيه سؤال مفتوح عن أوردر تاني ليه";
    return offerReady({
        status: lower(o.status), step: row?.step, twin: !!twin, orderOk: true, deposit: money.data?.length ? "due" : "none",
        addressFull: reading({ businessId, s, phone, o, row: row! } as X).complete, contactOk: true, time: !!(row?.delivery_time || timeSaid(o)),
    });
}
