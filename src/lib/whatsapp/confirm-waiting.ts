import { accountOf, admin, businessOf, graph, isOutage } from "@/lib/whatsapp/server";
import { planFirst, stepsOn } from "@/lib/whatsapp/confirm-flow";
import { cancelSaid, isYes } from "@/lib/whatsapp/confirm-words";
import { ORDER_SELECT, sendOrderMessage, type OrderRow } from "@/lib/whatsapp/order-messages";
import { reachOf, type Reach } from "@/lib/whatsapp/reach";
import { whatsappSettingsOf } from "@/lib/whatsapp/settings";

/**
 * «ابعت خطوات التأكيد للأوردرات الويتينج»: the orders that were Waiting before «التأكيد على 3 مراحل» was turned on,
 * a few per call, spread over the day (called by the database, api/cron/whatsapp-outbox).
 *
 * Each is asked once, with the message made for it (two orders, a missing address, or the order itself), and only once
 * Meta has approved that message: the old one, which they already have, is never sent again. Nobody is asked:
 *  - twice: one message a number, and one for the copies of the same store order;
 *  - whose number has no WhatsApp, or who has an appointment for a call;
 *  - in the middle of a talk (a message in the last hour), or with a moderator who wrote in the last 3: tried again by
 *    the next call;
 *  - who wrote something nobody has answered: a person's to answer first.
 *
 * And no more than Meta lets the number write to in a day, less a share for the day's new orders (reach.ts).
 */
const KEPT = 50;
const HOUR = 3_600_000;
const last10 = (p: unknown) => String(p ?? "").replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/\D/g, "").slice(-10);
/** Cairo's hour now: nobody is written to at night. */
export const cairoHour = (at = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(at));

type Why = "no_phone" | "no_whatsapp" | "copy" | "same_number" | "appointment" | "talking" | "template" | "asked" | "said_cancel" | "unanswered";
export interface WaitingRun { ok: boolean; error?: string; sent: { id: string; template: string }[]; failed: { id: string; error: string }[]; skipped: Partial<Record<Why, string[]>>; left: number; reach?: Reach }

type Row = OrderRow & { created_at: string; last_attempt_note: string | null; next_attempt_at: string | null; easyorders_id: string | null; shopify_id: string | null };
interface Msg { customer_phone: string; direction: string; type: string; template_name: string | null; status: string | null; error: unknown; body: string | null; sent_by: string | null; sent_at: string }

export async function startWaiting(businessId: string, opts: { max?: number; dry?: boolean; anyHour?: boolean } = {}): Promise<WaitingRun> {
    const out: WaitingRun = { ok: true, sent: [], failed: [], skipped: {}, left: 0 };
    const skip = (why: Why, id: string) => { (out.skipped[why] ||= []).push(id); };
    const stop = (error: string) => ({ ...out, ok: false, error });
    if (!opts.anyHour && !opts.dry) { const h = cairoHour(); if (h < 10 || h >= 21) return stop("outside 10:00-21:00"); }
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config);
    if (!stepsOn(s)) return stop("the steps are off");
    const account = await accountOf(businessId);
    if (!account) return stop("no WhatsApp number");

    const list = await graph(`${account.waba_id}/message_templates?fields=name,status&limit=200`, account.token);
    if (!list.ok) return stop("Meta did not list the templates");
    const approved = new Set(((list.body?.data || []) as { name: string; status: string }[]).filter(t => t.status === "APPROVED").map(t => t.name));

    const { data: rows, error } = await admin.from("orders").select(`${ORDER_SELECT}, created_at, next_attempt_at, last_attempt_note, easyorders_id, shopify_id`)
        .eq("business_id", businessId).eq("status", "Waiting").order("created_at", { ascending: true }).limit(400);
    if (error) return stop(error.message);
    const orders = (rows || []) as unknown as Row[];
    const phones = [...new Set(orders.map(o => last10(o.customer_info?.phone)).filter(p => p.length === 10).map(p => `0${p}`))];
    const chunks = Array.from({ length: Math.ceil(phones.length / 40) }, (_, i) => phones.slice(i * 40, i * 40 + 40));
    const [{ data: flow }, ...talks] = await Promise.all([
        admin.from("whatsapp_confirm_flow").select("order_id, customer_phone, step, first_message, order_ok_at").eq("business_id", businessId).in("order_id", orders.map(o => o.id)),
        ...chunks.map(c => admin.from("whatsapp_messages").select("customer_phone, direction, type, template_name, status, error, body, sent_by, sent_at").eq("business_id", businessId).in("customer_phone", c)
            .gte("sent_at", new Date(Date.now() - 21 * 24 * HOUR).toISOString()).order("sent_at", { ascending: false }).limit(1000)),
    ]);
    if (talks.some(t => t.error)) return stop("could not read the chats");
    // A row with no first message and nothing answered was only opened by something they wrote: they were never asked.
    const asked = (flow || []).filter(f => f.step !== "order" || f.first_message || f.order_ok_at);
    const started = new Set(asked.map(f => f.order_id as string)), numbers = new Set(asked.map(f => last10(f.customer_phone)));
    const talk = new Map<string, Msg[]>();
    for (const m of talks.flatMap(t => (t.data || []) as Msg[])) { const k = last10(m.customer_phone); if (!talk.has(k)) talk.set(k, []); talk.get(k)!.push(m); }

    // Of the copies of one store order, the one worked on is the one asked about (else the first that came).
    const keep = new Map<string, Row>();
    for (const o of orders) { const store = o.shopify_id || o.easyorders_id; if (store && (!keep.has(store) || (o.last_attempt_note && !keep.get(store)!.last_attempt_note))) keep.set(store, o); }
    out.reach = await reachOf(account);
    const max = Math.max(0, Math.min(40, opts.max ?? 20, out.reach.limit - out.reach.used - KEPT)), end = Date.now() + 45_000;
    // Newest first: a customer's second order asks about the first, as it does when it arrives.
    for (const o of [...orders].reverse()) {
        const k = last10(o.customer_info?.phone), store = o.shopify_id || o.easyorders_id;
        if (started.has(o.id)) { skip("asked", o.id); continue; }
        if (store && keep.get(store)!.id !== o.id) { skip("copy", o.id); continue; }
        // A digit missing, or one too many: Meta refuses it, now and every time.
        if (!/^1[0125]\d{8}$/.test(k)) { skip("no_phone", o.id); continue; }
        if (numbers.has(k)) { skip("same_number", o.id); continue; }
        const said = talk.get(k) || [], since = said.filter(m => Date.parse(m.sent_at) >= Date.parse(o.created_at) - 5 * 60_000);
        if (JSON.stringify(said.filter(m => m.direction === "out" && m.status === "failed").map(m => m.error)).includes("131026")) { skip("no_whatsapp", o.id); continue; }
        if (o.next_attempt_at && Date.parse(o.next_attempt_at) > Date.now()) { skip("appointment", o.id); continue; }
        // The last thing they told us was to cancel: a person's to answer.
        if (["cancel", "drop"].includes(cancelSaid(since.find(m => m.direction === "in")?.body)?.kind || "")) { skip("said_cancel", o.id); continue; }
        // «وصلنا كلامك» is not an answer (type ack), and the team's own notes are not messages.
        const last = said.find(m => (m.direction === "out" || m.direction === "in") && m.type !== "ack" && m.type !== "note");
        if (last?.direction === "in" && !isYes(last.body || "")) { skip("unanswered", o.id); continue; }
        const person = (m: Msg) => m.direction === "out" && !m.template_name && !!m.sent_by?.includes("@");
        if (said.some(m => Date.now() - Date.parse(m.sent_at) < (person(m) ? 3 : 1) * HOUR)) { skip("talking", o.id); continue; }
        const plan = await planFirst(businessId, o, s), first = plan?.templates.find(t => approved.has(t));
        if (!plan || first !== plan.templates[0]) { skip("template", o.id); continue; }
        numbers.add(k);
        if (out.sent.length >= max || Date.now() > end) { out.left++; continue; }
        if (opts.dry) { out.sent.push({ id: o.id, template: first }); continue; }
        const r = await sendOrderMessage(businessId, o.id, "confirm", "system");
        if (r.ok) out.sent.push({ id: o.id, template: String((r.message as { template_name?: string }).template_name || first) });
        else {
            out.failed.push({ id: o.id, error: r.error });
            if (isOutage(r.error)) return stop(r.error); // Meta is refusing everything: the next call tries again
        }
    }
    return out;
}
