import { admin, businessOf, noInspectionLine } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { depositChat, depositNeed, orderAskedAbout } from "@/lib/whatsapp/confirm-core";
import { teamTalking } from "@/lib/whatsapp/confirm-row";
import { egp, payTo, SAY } from "@/lib/whatsapp/confirm-texts";
import { customerOrders } from "@/lib/whatsapp/twins";
import { PREPAY_PERCENT, whatsappSettingsOf, type DepositNeed, type WhatsAppSettings } from "@/lib/whatsapp/settings";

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
 *
 * «الديبوزت» (kind «deposit», 20261229) goes the same way: the shipping paid ahead by a customer who needs to
 * (deposit_need) before the order is confirmed. No discount; the money comes off what the courier collects; and until
 * a moderator has seen it, the order stays Waiting (lib/whatsapp/confirm-flow.ts goes on with the other steps). Asked
 * for by hand, or by the system before the steps began, it is the same: the picture that follows is taken here
 * (takeSentDeposit). And whatever arrived is enough: less than what was asked for never stops the order.
 *
 * «مصاريف الشحن» (kind «shipping», 20270102): what the courier's trip cost, from a customer who does not want a parcel
 * that has already left (lib/whatsapp/cancel-flow.ts). The same picture, the same review; nothing changes in the order
 * but what was paid on it.
 */

const HOUR = 3_600_000;
const lower = (s: unknown) => String(s ?? "").toLowerCase().trim();
/** Before shipping: the discount and the payment can still change what the courier collects. */
const OPEN = new Set(["waiting", "pending", "processing", "prepared"]);
/** The shipping of a refused parcel can be paid until the parcel is back. */
const ON_ITS_WAY = new Set(["prepared", "shipped", "hold to redeliver", "hold_to_redeliver", "returning"]);

export interface Prepay {
    id: string; business_id: string; order_id: string; customer_phone: string;
    due_before: number; discount: number; amount: number; status: string;
    requested_at: string; expires_at: string; reminded_at: string | null;
    proof_wa_id: string | null; proof_media_id: string | null; proof_at: string | null; late: boolean;
    kind?: "prepay" | "deposit" | "shipping" | null;
}

const firstName = (info: unknown) => String((info as { name?: string } | null)?.name || "").trim().split(/\s+/)[0] || "";
const cairoTime = (iso: string) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });

/** Where the money goes, one line each. */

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

const depositText = (s: WhatsAppSettings, need: DepositNeed, amount: number, dueBefore: number) => SAY.deposit({ need, amount, before: dueBefore, payTo: payTo(s) });
/** What is left to pay on the order, and how much of it the deposit still asks for. */
function depositSums(o: { total_amount: unknown; paid_amount: unknown }, need: DepositNeed) {
    const paid = Number(o.paid_amount) || 0, dueBefore = Math.max(0, (Number(o.total_amount) || 0) - paid);
    return { paid, dueBefore, amount: Math.min(Math.max(0, need.amount - paid), dueBefore || need.amount) };
}

/** The shipping, to pay before the order is confirmed: how much, where, and the screenshot. `first`: said before it, in the same message. */
export async function startDeposit(businessId: string, orderId: string, phone: string, need: DepositNeed, first = ""): Promise<boolean> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config);
    const { data: o } = await admin.from("orders").select("total_amount, paid_amount").eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!o) return false;
    const { dueBefore, amount } = depositSums(o, need);
    const { data: open } = await admin.from("whatsapp_prepay").select("*").eq("order_id", orderId).in("status", ["awaiting", "proof"]).maybeSingle();
    if (open?.status === "proof") return true;
    if (open && (open as Prepay).kind !== "deposit") await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: new Date().toISOString() }).eq("id", open.id);
    if (!open || (open as Prepay).kind !== "deposit") {
        const { error } = await admin.from("whatsapp_prepay").insert({
            business_id: businessId, order_id: orderId, customer_phone: phone, kind: "deposit", due_before: dueBefore, discount: 0, amount,
            expires_at: new Date(Date.now() + s.deposit_rule.window_hours * HOUR).toISOString(),
        });
        if (error) { console.error("whatsapp deposit", error.message); return false; }
    }
    return say(businessId, phone, `${first ? `${first}\n\n` : ""}${depositText(s, need, amount, dueBefore)}`, orderId);
}

/**
 * The shipping of a parcel they do not want any more: from here on, their picture is the transfer's. Says nothing (the
 * caller has said how much and where). False: a picture of theirs is being reviewed already.
 */
export async function startShippingFee(businessId: string, orderId: string, phone: string, amount: number): Promise<boolean> {
    const at = new Date().toISOString();
    const { data } = await admin.from("whatsapp_prepay").select("id, status, kind").eq("order_id", orderId).in("status", ["awaiting", "proof"]).maybeSingle();
    if (data?.status === "proof") return false;
    if (data?.kind === "shipping") return true;
    if (data) await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: at }).eq("id", data.id).eq("status", "awaiting");
    const { error } = await admin.from("whatsapp_prepay").insert({
        business_id: businessId, order_id: orderId, customer_phone: phone, kind: "shipping", due_before: amount, discount: 0, amount,
        expires_at: new Date(Date.now() + 72 * HOUR).toISOString(),
    });
    if (error) console.error("whatsapp shipping fee", error.message);
    return !error;
}

/** Nothing is awaited on this order any more (cancelled, put off): a picture they send later is only a picture. */
export async function closeTransfers(orderId: string) {
    await admin.from("whatsapp_prepay").update({ status: "expired", expires_at: new Date().toISOString(), requested_at: new Date(Date.now() - 4 * 24 * HOUR).toISOString(), updated_at: new Date().toISOString() })
        .eq("order_id", orderId).eq("status", "awaiting");
}

// ---------------------------------------------------------------------------
// The deposit from the order's card (api/whatsapp/deposit, components/orders/deposit-gate.tsx)
// ---------------------------------------------------------------------------

export interface DepositDesk {
    /** Null: nothing to ask for, or it is already on the order. */
    need: DepositNeed | null;
    /** Still to pay, and what the order already has. */
    amount: number; paid: number;
    state: "none" | "asked" | "proof";
    asked_at: string | null; proof_media_id: string | null;
    /** The customer wrote in the last 24 hours: a message from the company number reaches them. */
    can_write: boolean;
    /** The message, to send from another phone when it does not. */
    text: string;
}
const localPhone = (p: unknown) => { const d = String(p || "").replace(/\D/g, "").slice(-10); return d.length === 10 ? `0${d}` : ""; };

export async function depositDesk(businessId: string, orderId: string): Promise<DepositDesk | null> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config);
    const { data: o } = await admin.from("orders").select("id, order_type, shipping_cost, total_amount, paid_amount, customer_info").eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!o) return null;
    const phone = localPhone((o.customer_info as { phone?: string } | null)?.phone);
    const [need, { data: open }, { count: wrote }] = await Promise.all([
        depositNeed(businessId, o, s),
        admin.from("whatsapp_prepay").select("*").eq("order_id", orderId).in("status", ["awaiting", "proof"]).maybeSingle(),
        admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "in")
            .gte("sent_at", new Date(Date.now() - 23.5 * HOUR).toISOString()),
    ]);
    const row = open as Prepay | null, sums = need ? depositSums(o, need) : { paid: Number(o.paid_amount) || 0, dueBefore: 0, amount: 0 };
    // No transfer is open: what the chat says. A picture sent after a moderator asked by hand is a transfer's picture too.
    const mine = row?.kind === "deposit" ? row : null, chat = need && !row ? await depositChat(businessId, orderId) : null;
    return {
        need, amount: sums.amount, paid: sums.paid, state: mine?.status === "proof" || chat?.picture ? "proof" : mine || chat ? "asked" : "none",
        asked_at: mine?.requested_at ?? chat?.asked_at ?? null, proof_media_id: mine ? mine.proof_media_id : chat?.picture?.media_id ?? null,
        can_write: !!wrote, text: need ? depositText(s, need, sums.amount, sums.dueBefore) : "",
    };
}

/**
 * A moderator saw the deposit arrive (told on the call, or sent to another phone): the same booking as «الفلوس وصلت»,
 * without a message to the customer; the moderator goes on to confirm. `seen`: what the order had when the page was
 * opened, so a colleague's booking is not repeated.
 */
export async function recordDeposit(businessId: string, orderId: string, email: string, treasury: string, amount: number, seen: number): Promise<{ ok: true } | { ok: false; error: string }> {
    const { data: o } = await admin.from("orders").select("id, status, total_amount, paid_amount, customer_info").eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!o || !OPEN.has(lower(o.status))) return { ok: false, error: "الأوردر ده اتشحن أو اتلغى." };
    const paid = Number(o.paid_amount) || 0;
    if (Math.abs(paid - seen) > 0.5) return { ok: false, error: `فيه ${egp(paid)} متسجلة على الأوردر ده خلاص. حدّث الصفحة قبل ما تسجّل تاني.` };
    const { data: found } = await admin.from("whatsapp_prepay").select("*").eq("order_id", orderId).in("status", ["awaiting", "proof"]).maybeSingle();
    const open = found as Prepay | null;
    if (open && open.kind !== "deposit") {
        if (open.status === "proof") return { ok: false, error: "على الأوردر ده صورة دفع مسبق بخصم مستنية مراجعة: راجعها من «تحويلات للمراجعة» في المحادثات." };
        await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: new Date().toISOString() }).eq("id", open.id).eq("status", "awaiting");
    }
    const at = new Date().toISOString(), mine = open?.kind === "deposit" ? open : null;
    let id = mine?.id ?? null;
    if (mine?.status === "awaiting") await admin.from("whatsapp_prepay").update({ status: "proof", proof_at: at, updated_at: at }).eq("id", mine.id).eq("status", "awaiting");
    if (!id) {
        const sent = (await depositChat(businessId, orderId))?.picture;
        const { data, error } = await admin.from("whatsapp_prepay").insert({
            business_id: businessId, order_id: orderId, customer_phone: localPhone((o.customer_info as { phone?: string } | null)?.phone) || "-", kind: "deposit",
            due_before: Math.max(0, (Number(o.total_amount) || 0) - paid), discount: 0, amount, status: "proof", proof_at: at, expires_at: at,
            proof_wa_id: sent?.wa_id ?? null, proof_media_id: sent?.media_id ?? null,
        }).select("id").single();
        if (error || !data) return { ok: false, error: "ماتسجلش، جرّب تاني." };
        id = data.id as string;
    }
    const r = await reviewPrepay(businessId, id, "verify", email, treasury, amount, true);
    if (r.ok) return r;
    // Not booked: as it was before.
    if (mine?.status === "awaiting") await admin.from("whatsapp_prepay").update({ status: "awaiting", proof_at: null }).eq("id", id).eq("status", "proof");
    if (!mine) await admin.from("whatsapp_prepay").delete().eq("id", id).eq("status", "proof");
    return r;
}

/**
 * The deposit's picture came when nothing here was waiting for it: one of us had asked for it by hand, or the system had
 * before the steps began. Into the review like any other, with the number they were told (else `asked`, what the rule
 * asks for). Returns that number; 0: there is no such picture.
 */
export async function takeSentDeposit(businessId: string, o: { id: string; total_amount: unknown; paid_amount: unknown }, phone: string, asked = 0): Promise<number> {
    const chat = await depositChat(businessId, o.id);
    if (!chat?.picture) return 0;
    const amount = Number(chat.amount) || asked || whatsappSettingsOf((await businessOf(businessId))?.theme_config).deposit_amount;
    const { error } = await admin.from("whatsapp_prepay").insert({
        business_id: businessId, order_id: o.id, customer_phone: phone, kind: "deposit", discount: 0, amount,
        due_before: Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0)), expires_at: new Date().toISOString(),
        status: "proof", proof_wa_id: chat.picture.wa_id, proof_media_id: chat.picture.media_id, proof_at: chat.picture.at,
    });
    // 23505: another picture of the same album was a moment faster, and it is in the review.
    if (error) { if (error.code !== "23505") { console.error("whatsapp sent deposit", error.message); return 0; } }
    else await admin.from("orders").update({ last_attempt_note: `العميل بعت صورة ديبوزت ${egp(amount)}: راجعها من «تحويلات للمراجعة» في المحادثات.` }).eq("id", o.id);
    return amount;
}

/** A picture with no transfer open: the deposit's, when it was asked for in the chat. While one of us is talking to them nothing is said: the chat is theirs, and the picture waits in the review. */
async function sentAfterAsking(businessId: string, m: { customer_phone: string; context_id?: string | null }): Promise<boolean> {
    const phone = m.customer_phone, open = (await customerOrders(businessId, [phone])).filter(c => c.status === "waiting");
    if (!open.length) return false;
    // Two orders waiting: the one we wrote to them about last comes first.
    const about = open.length > 1 ? await orderAskedAbout(businessId, phone, m.context_id ?? null) : null;
    for (const w of open.sort((a, b) => Number(b.id === about) - Number(a.id === about)).slice(0, 3)) {
        const { data: o } = await admin.from("orders").select("id, total_amount, paid_amount").eq("business_id", businessId).eq("id", w.id).maybeSingle();
        if (!o || !(await takeSentDeposit(businessId, o, phone))) continue;
        const talking = (await teamTalking(businessId, phone) ?? Infinity) < 3 * HOUR;
        const { depositMoved } = await import("@/lib/whatsapp/confirm-flow");
        if (!(await depositMoved(businessId, o.id, talking ? "seen" : "proof", SAY.depositSeen())) && !talking) await say(businessId, phone, SAY.depositSeenAlone(), o.id);
        return true;
    }
    return false;
}

/**
 * A picture or a file from a customer with an offer open: the transfer's
 * screenshot. The discount comes off the order now; the money waits for a
 * moderator. Late (after the window) still counts while the order is not shipped.
 */
export async function prepayProof(businessId: string, m: { customer_phone: string; type?: string; wa_message_id?: string | null; context_id?: string | null; payload?: unknown }): Promise<boolean> {
    if (!["image", "document"].includes(String(m.type))) return false;
    const { data: offers, error } = await admin.from("whatsapp_prepay").select("*")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).in("status", ["awaiting", "expired"])
        .gte("requested_at", new Date(Date.now() - 3 * 24 * HOUR).toISOString())
        .order("requested_at", { ascending: false }).limit(1);
    if (error) return false;
    if (!offers?.length) return sentAfterAsking(businessId, m);
    const offer = offers[0] as Prepay;
    const late = offer.status === "expired" || Date.parse(offer.expires_at) < Date.now();

    const { data: o } = await admin.from("orders").select("id, status, discount, total_amount, paid_amount")
        .eq("business_id", businessId).eq("id", offer.order_id).maybeSingle();
    if (!o || !(offer.kind === "shipping" ? ON_ITS_WAY : OPEN).has(lower(o.status))) return sentAfterAsking(businessId, m); // shipped already: a person handles it from the chat, unless it is for another order
    // Its money is on the order already (written there by hand): this picture is no second transfer.
    if (offer.kind === "deposit" && (Number(o.paid_amount) || 0) > 0) return false;

    const media = (m.payload as { image?: { id?: string }; document?: { id?: string } } | null);
    // Taken by this message only: an album's other pictures find it taken.
    const { data: taken } = await admin.from("whatsapp_prepay").update({
        status: "proof", proof_wa_id: m.wa_message_id || null, proof_media_id: media?.image?.id || media?.document?.id || null,
        proof_at: new Date().toISOString(), late, updated_at: new Date().toISOString(),
    }).eq("id", offer.id).eq("status", offer.status).select("id");
    if (!taken?.length) return true;

    if (offer.kind === "shipping") {
        await admin.from("orders").update({ last_attempt_note: `العميل بعت صورة مصاريف الشحن ${egp(offer.amount)} (مش عايز الطلب): راجعها من «تحويلات للمراجعة» في المحادثات.` }).eq("id", o.id);
        const { feeMoved } = await import("@/lib/whatsapp/cancel-flow");
        await feeMoved(businessId, o.id, "proof");
        await say(businessId, m.customer_phone, SAY.feeProof(), o.id);
        return true;
    }
    if (offer.kind === "deposit") {
        await admin.from("orders").update({ last_attempt_note: `العميل بعت صورة ديبوزت ${egp(offer.amount)}: راجعها من «تحويلات للمراجعة» في المحادثات.` }).eq("id", o.id);
        // On with the steps while the money is checked; not in the steps: a moderator does the rest.
        const { depositMoved } = await import("@/lib/whatsapp/confirm-flow");
        if (!(await depositMoved(businessId, o.id, "proof", SAY.depositSeen()))) await say(businessId, m.customer_phone, SAY.depositSeenAlone(), o.id);
        return true;
    }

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
    const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Africa/Cairo" }));
    for (const offer of (open || []) as Prepay[]) {
        const start = Date.parse(offer.requested_at), end = Date.parse(offer.expires_at);
        if (offer.kind === "deposit") { await depositTimer(offer, start, end, hour); continue; }
        if (offer.kind === "shipping") { // its reminder is the open question's (confirm-timers.ts)
            if (now >= end) await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: new Date().toISOString() }).eq("id", offer.id).eq("status", "awaiting");
            continue;
        }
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

/** One reminder of the deposit, in the day; then a moderator's turn (no message: the 24 hours are over). */
async function depositTimer(offer: Prepay, start: number, end: number, hour: number) {
    if (Date.now() >= end) {
        const { data: moved } = await admin.from("whatsapp_prepay").update({ status: "expired", updated_at: new Date().toISOString() })
            .eq("id", offer.id).eq("status", "awaiting").select("id");
        if (moved?.length) await admin.from("orders").update({ last_attempt_note: `العميل ما بعتش الديبوزت (${egp(offer.amount)}): كلّمه، ومن غيره الأوردر ما يتأكدش.` }).eq("id", offer.order_id).ilike("status", "waiting");
        return;
    }
    const s = whatsappSettingsOf((await businessOf(offer.business_id))?.theme_config);
    if (offer.reminded_at || hour < 10 || hour >= 21 || Date.now() < start + s.confirm_steps.nudge_hours * HOUR) return;
    if ((await teamTalking(offer.business_id, offer.customer_phone) ?? Infinity) < 3 * HOUR) return; // one of us is on it with them now
    const { data: marked } = await admin.from("whatsapp_prepay").update({ reminded_at: new Date().toISOString() }).eq("id", offer.id).is("reminded_at", null).select("id");
    const { data: o } = marked?.length ? await admin.from("orders").select("status").eq("id", offer.order_id).maybeSingle() : { data: null };
    if (lower(o?.status) !== "waiting") return;
    await say(offer.business_id, offer.customer_phone, SAY.depositRemind({ amount: Number(offer.amount), payTo: payTo(s) }), offer.order_id);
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
 * `amount`: what really arrived, for a deposit: some send the whole price, some less than what was asked for, and once
 * they have paid nothing stops the order.
 * `quiet`: written down by a moderator who is confirming the order now: nothing goes to the customer.
 */
export async function reviewPrepay(businessId: string, id: string, action: "verify" | "reject", email: string, treasury?: string, amount?: number, quiet = false)
    : Promise<{ ok: true } | { ok: false; error: string }> {
    const { data } = await admin.from("whatsapp_prepay").select("*").eq("business_id", businessId).eq("id", id).maybeSingle();
    const offer = data as Prepay | null;
    if (!offer || offer.status !== "proof") return { ok: false, error: "التحويل ده اتراجع قبل كده." };
    if (action === "verify" && !treasury) return { ok: false, error: "اختار الخزنة." };
    const { data: o } = await admin.from("orders").select("id, status, total_amount, paid_amount, discount, customer_info")
        .eq("business_id", businessId).eq("id", offer.order_id).maybeSingle();
    if (!o) return { ok: false, error: "الأوردر مش موجود." };
    const deposit = offer.kind === "deposit", shipping = offer.kind === "shipping";
    const arrived = (deposit || shipping) && amount ? Math.round(amount) : Number(offer.amount);
    if (deposit && action === "verify") {
        const left = Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0));
        if (arrived > left + 1) return { ok: false, error: `المبلغ أكبر من اللي على الأوردر (${egp(left)}).` };
    }

    // Taken by this answer only (two moderators at once: the second is told).
    const { data: taken } = await admin.from("whatsapp_prepay").update({
        status: action === "verify" ? "verified" : "rejected", reviewed_by: email, reviewed_at: new Date().toISOString(),
        treasury: action === "verify" ? treasury : null, updated_at: new Date().toISOString(), ...(deposit || shipping ? { amount: arrived } : {}),
    }).eq("id", offer.id).eq("status", "proof").select("id");
    if (!taken?.length) return { ok: false, error: "زميلك راجعه قبلك." };

    const total = Number(o.total_amount) || 0;
    const paid = Number(o.paid_amount) || 0;
    if (action === "verify") {
        const nowPaid = Math.min(total, paid + arrived);
        const { error: txError } = await admin.from("transactions").insert({
            business_id: businessId, transaction_date: new Date().toISOString().split("T")[0], type: "revenue",
            category: "orders_collection", order_id: o.id, amount: arrived, account_name: treasury,
            description: `${shipping ? "مصاريف شحن أوردر رفضه العميل" : deposit ? "ديبوزت الشحن" : `دفع مسبق انستا/محفظة (خصم ${PREPAY_PERCENT}٪)`} للأوردر #${o.id.slice(0, 8)}${firstName(o.customer_info) ? ` (${(o.customer_info as { name?: string }).name})` : ""}`,
        });
        if (txError) {
            await admin.from("whatsapp_prepay").update({ status: "proof", reviewed_by: null, reviewed_at: null, treasury: null }).eq("id", offer.id);
            return { ok: false, error: "الفلوس ماتسجلتش في الخزنة، جرّب تاني." };
        }
        await admin.from("orders").update({
            paid_amount: nowPaid, payment_status: nowPaid >= total ? "Paid" : "Partially Paid",
            last_attempt_note: shipping ? `مصاريف الشحن ${egp(arrived)} اتأكدت ودخلت ${treasury}: رجّعوا الشحنة، المندوب مش هيحصّل حاجة.` : deposit ? `الديبوزت ${egp(arrived)} اتأكد ودخل ${treasury}: المندوب هيحصّل ${egp(total - nowPaid)}.`
                : `التحويل المسبق ${egp(offer.amount)} اتأكد ودخل ${treasury}: المندوب مش هيحصّل ${nowPaid >= total ? "حاجة" : egp(total - nowPaid)}.`,
        }).eq("id", o.id);
        await logChange(businessId, o.id, "Deposit Payment", null, `${arrived} EGP (${treasury}) — ${shipping ? "مصاريف شحن أوردر رفضه العميل" : deposit ? "ديبوزت الشحن" : `دفع مسبق بخصم ${PREPAY_PERCENT}٪`}`, email);
        if (deposit) {
            const { depositMoved } = await import("@/lib/whatsapp/confirm-flow");
            if (await depositMoved(businessId, o.id, quiet ? "recorded" : "paid", SAY.depositIn({ left: total - nowPaid }))) return { ok: true };
        }
        if (shipping) {
            const { feeMoved } = await import("@/lib/whatsapp/cancel-flow");
            await feeMoved(businessId, o.id, "paid");
            await say(businessId, offer.customer_phone, SAY.feePaid(), o.id);
            return { ok: true };
        }
        if (quiet) return { ok: true };
        await say(businessId, offer.customer_phone, nowPaid >= total
            ? "تم تأكيد التحويل ✅ طلبك مدفوع بالكامل، ومش هتدفع حاجة للمندوب. شكراً لثقتك 🌸"
            : `تم تأكيد التحويل ✅ والباقي عند الاستلام ${egp(total - nowPaid)} بس 🌸`, o.id);
        return { ok: true };
    }

    if (shipping) {
        await admin.from("orders").update({ last_attempt_note: `صورة مصاريف الشحن (${egp(offer.amount)}) اتراجعت والفلوس ما وصلتش.` }).eq("id", o.id);
        await logChange(businessId, o.id, "Deposit Payment", "صورة تحويل", "الفلوس ما وصلتش", email);
        const { feeMoved } = await import("@/lib/whatsapp/cancel-flow");
        await feeMoved(businessId, o.id, "asked");
        await say(businessId, offer.customer_phone, "راجعنا الحساب وما وصلناش تحويل بالمبلغ ده 🙏 لو حوّلت فعلاً ابعتلنا صورة أوضح فيها رقم العملية.", o.id);
        return { ok: true };
    }
    if (deposit) {
        await admin.from("orders").update({ last_attempt_note: `صورة الديبوزت (${egp(offer.amount)}) اتراجعت والفلوس ما وصلتش: ما يتأكدش من غيرها.` }).eq("id", o.id);
        await logChange(businessId, o.id, "Deposit Payment", "صورة تحويل", "الفلوس ما وصلتش", email);
        const text = "راجعنا الحساب وما وصلناش تحويل بالمبلغ ده 🙏 لو حوّلت فعلاً ابعتلنا صورة أوضح فيها رقم العملية.";
        const { depositMoved } = await import("@/lib/whatsapp/confirm-flow");
        if (!(await depositMoved(businessId, o.id, "asked", text))) await say(businessId, offer.customer_phone, text, o.id);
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
