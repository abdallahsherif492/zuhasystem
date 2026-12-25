import { admin, isOutage, businessOf } from "@/lib/whatsapp/server";
import { sendOrderMessage } from "@/lib/whatsapp/order-messages";
import { runEventFlows } from "@/lib/whatsapp/flows";
import { offerUpsell } from "@/lib/whatsapp/upsell";
import { onConfirmed } from "@/lib/whatsapp/confirm-flow";
import { stepsOn, whatsappSettingsOf, type OrderEvent } from "@/lib/whatsapp/settings";

/**
 * Sends what whatsapp_outbox holds (20261125). Each queued event is sent if
 * the business has it on in Settings → WhatsApp and the order is still in the
 * state it was queued for; otherwise it is marked skipped.
 *
 * Nothing polls for it: the database calls /api/cron/whatsapp-outbox the
 * moment a status message is queued (20261126, pg_net), the EasyOrders
 * webhook sends a new order's confirmation once its items are saved, and an
 * hourly run picks up anything left.
 */

const STILL: Record<OrderEvent, (status: string) => boolean> = {
    new_order: s => s === "waiting",
    confirmed: s => s !== "waiting" && s !== "cancelled",
    shipped: s => s === "shipped",
    hold: s => s.includes("hold"),
    returning: s => s === "returning",
    delivered: s => s === "delivered" || s === "collected",
};

interface Queued { id: string; business_id: string; order_id: string; event: string; /** Known already when the database hands the row over. */ order_status?: string | null }
/** Rows one run sends at most. */
const MAX_PER_RUN = 40;

/**
 * The queued rows, each taken by this run only just before it is sent, so
 * runs side by side share the queue. One request a row
 * (whatsapp_outbox_claim, 20261226); before it, 40 were read and each run
 * tried to take every one of them.
 */
async function* takeQueued(orderId?: string): AsyncGenerator<Queued | { error: string }> {
    const taken: string[] = [];
    while (taken.length < MAX_PER_RUN) {
        const { data, error } = await admin.rpc("whatsapp_outbox_claim", { p_order: orderId ?? null, p_skip: taken, p_release: !orderId && !taken.length });
        if (error) {
            if (error.code === "PGRST202") break;
            if (!taken.length) yield { error: error.message };
            return;
        }
        const row = (data as Queued[] | null)?.[0];
        if (!row) return;
        taken.push(row.id);
        yield row;
    }
    if (taken.length) return;
    // A run that died mid-way leaves its rows "sending": back in the queue after 10 minutes.
    if (!orderId) {
        await admin.from("whatsapp_outbox").update({ status: "queued" }).eq("status", "sending")
            .lt("send_after", new Date(Date.now() - 10 * 60_000).toISOString());
    }
    let q = admin.from("whatsapp_outbox").select("id, business_id, order_id, event").eq("status", "queued");
    q = orderId ? q.eq("order_id", orderId) : q.lte("send_after", new Date().toISOString());
    const { data: queue, error } = await q.order("created_at").limit(MAX_PER_RUN);
    if (error) { yield { error: error.message }; return; }
    for (const item of queue || []) {
        const { data: claimed, error: claimError } = await admin.from("whatsapp_outbox").update({ status: "sending" })
            .eq("id", item.id).eq("status", "queued").select("id");
        if (!claimError && !claimed?.length) continue;
        yield item;
    }
}

export async function processOutbox(opts: { orderId?: string } = {}) {
    const settingsOf = new Map<string, ReturnType<typeof whatsappSettingsOf>>();
    const names = new Map<string, string>();
    const done: { id: string; status: string; detail?: string }[] = [];
    for await (const item of takeQueued(opts.orderId)) {
        if ("error" in item) return { ok: false as const, error: item.error };
        if (!settingsOf.has(item.business_id)) {
            const b = await businessOf(item.business_id);
            settingsOf.set(item.business_id, whatsappSettingsOf(b?.theme_config));
            names.set(item.business_id, b?.name || "");
        }
        const event = item.event as OrderEvent;
        const finish = async (status: string, detail?: string) => {
            await admin.from("whatsapp_outbox").update({ status, detail: detail || null, processed_at: new Date().toISOString() }).eq("id", item.id);
            done.push({ id: item.id, status, detail });
        };
        const order = item.order_status !== undefined ? { status: item.order_status }
            : (await admin.from("orders").select("status").eq("id", item.order_id).maybeSingle()).data;
        if (!order || !STILL[event]?.(String(order.status).toLowerCase())) { await finish("skipped", `order is ${order?.status || "gone"}`); continue; }
        let told = false;
        if (!settingsOf.get(item.business_id)!.events[event]) await finish("skipped", "off in settings");
        else {
            const r = await sendOrderMessage(item.business_id, item.order_id, event, "system", names.get(item.business_id));
            if (!r.ok && isOutage(r.error)) {
                // Meta is refusing everything (blocked access, token, limit): back in the queue,
                // tried again in 15 minutes and by every run after, until it goes.
                await admin.from("whatsapp_outbox").update({ status: "queued", detail: r.error, send_after: new Date(Date.now() + 15 * 60_000).toISOString() }).eq("id", item.id);
                done.push({ id: item.id, status: "retry", detail: r.error });
                continue;
            }
            told = r.ok;
            await finish(r.ok ? "sent" : r.skipped ? "skipped" : "failed", r.ok ? undefined : r.error);
        }
        // A moderator confirmed someone who wrote today: what is left of the steps, and the offer at their end (free
        // inside the window). The steps off: the offer.
        if (event === "confirmed") {
            try {
                if (stepsOn(settingsOf.get(item.business_id)!)) await onConfirmed(item.business_id, item.order_id, told);
                else await offerUpsell(item.business_id, item.order_id, null);
            } catch (e) { console.error("whatsapp after a confirmation", e); }
        }
        // The rules for this event (Settings → WhatsApp → الأتمتة), even when its built-in message is off.
        try { await runEventFlows(item.business_id, item.order_id, event); } catch (e) { console.error("whatsapp rules", e); }
    }
    return { ok: true as const, processed: done.length, done };
}
