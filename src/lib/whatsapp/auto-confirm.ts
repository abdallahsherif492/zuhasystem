import { callsTapped } from "@/lib/shipping/loss-alerts";
import { admin, businessOf } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { orderExcepted, runReplyFlows } from "@/lib/whatsapp/flows";
import { offerUpsell, upsellAnswer } from "@/lib/whatsapp/upsell";
import { tappedButtonId } from "@/lib/whatsapp/chats";
import { notifyTeamOfShippingReply, teamReady } from "@/lib/whatsapp/team-alerts";
import { supplierFeedReply } from "@/lib/whatsapp/supplier-feed";
import { prepayProof, startDeposit, startPrepay } from "@/lib/whatsapp/prepay";
import { CANCEL_CHOICES, whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { askCancelReason, askedToConfirm, cancelOrder, confirmedText, depositNeed, moveToPending, needWhy, norm, note, orderAskedAbout, plain, type Incoming } from "@/lib/whatsapp/confirm-core";
import { stepsOn, stepsOpen } from "@/lib/whatsapp/confirm-flow";
import { flowReply } from "@/lib/whatsapp/confirm-reply";
import { undoCancel, wantsCancel, warehouseTap } from "@/lib/whatsapp/cancel-flow";
import { understand } from "@/lib/whatsapp/confirm-words";
import { UNDO } from "@/lib/whatsapp/confirm-texts";
import { load, open as openRow } from "@/lib/whatsapp/confirm-row";

/**
 * What a customer's answer to the confirmation message does.
 *
 * With «التأكيد على 3 مراحل» on, the steps read the message first
 * (confirm-reply.ts, by the map in confirm-map.ts) and what follows about
 * confirming and cancelling does not happen. Off, one tap confirms:
 *
 * «تأكيد» (the button or the word) confirms the order on its own when nothing
 * about it needs a person. When something does, the order stays Waiting with
 * a note for the moderator, and the customer is asked for what is missing:
 *  - a product that is not linked: its name as the store sent it, to check;
 *  - a customer who needs to pay the shipping ahead (depositNeed): how much, and where to send it;
 *  - an address of a few words: the full address;
 *  - totals that do not match, or another open order: told it will be reviewed.
 * «إلغاء الطلب» asks why, as a list; the reason picked cancels the order.
 * «تأكيد (كاش عند الاستلام)» is «تأكيد»; «تأكيد (انستا/محفظة -5%)» confirms
 * the same way and offers paying ahead for 5% off (lib/whatsapp/prepay.ts),
 * and a picture sent after it is taken as the transfer's screenshot.
 * Every answer goes inside the 24-hour window, so it costs nothing.
 *
 * Settings → WhatsApp (businesses.theme_config.whatsapp).
 */

const YES = /^(تأكيد|تاكيد|تأكيد الطلب|أكد|اكد|أأكد|موافق|تمام|اوكي|اوك|ok|okay|yes|confirm)$/i;
const EDIT = /^(تعديل الطلب|تعديل|عايز اعدل|عايزه اعدل|عاوز اعدل|اعدل)$/i;
const CANCEL = /^(إلغاء الطلب|الغاء الطلب|إلغاء|الغاء|الغي|ألغي|cancel)$/i;

async function waitingOrder(businessId: string, orderId: string) {
    const { data } = await admin.from("orders")
        .select("id, status, tags, order_type, shipping_cost, paid_amount, customer_info, order_items(variant_id, quantity, unmapped_name)")
        .eq("business_id", businessId).eq("id", orderId).maybeSingle();
    return data && String(data.status).toLowerCase() === "waiting" ? data : null;
}

/** A customer's message: the built-in answers first, then the rules of «الأتمتة». */
export async function handleReply(businessId: string, m: Incoming) {
    // A moderator's «جاهز» to the day's opening message: nothing else to do with it.
    try { if (await teamReady(businessId, m)) return; } catch (e) { console.error("whatsapp team ready", e); }
    // …or «تمام هكلمهم» to the parcels that were not delivered: the whole list follows (lib/shipping/loss-alerts.ts).
    try { if (await callsTapped(businessId, m)) return; } catch (e) { console.error("whatsapp calls", e); }
    // An owner's «ابعتهم» to the new supplier products' message: the products follow.
    try { if (await supplierFeedReply(businessId, m)) return; } catch (e) { console.error("whatsapp supplier feed reply", e); }
    // The warehouse's «طلعته من الورق» to an order its customer cancelled (lib/whatsapp/cancel-flow.ts).
    try { if (await warehouseTap(businessId, m)) return; } catch (e) { console.error("whatsapp warehouse", e); }
    const inSteps = await builtIn(businessId, m) === "steps";
    // An answer to a shipping message: to a moderator on shift, for the courier (Settings → «فريق الشحن»).
    try { await notifyTeamOfShippingReply(businessId, m); } catch (e) { console.error("whatsapp team alert", e); }
    // What the steps dealt with is not for the rules: the steps ask them themselves about what they do not know (confirm-reply.ts).
    if (inSteps) return;
    try {
        const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
        const open = stepsOn(whatsappSettingsOf((await businessOf(businessId))?.theme_config)) && !!orderId && await stepsOpen(orderId);
        await runReplyFlows(businessId, orderId, m.customer_phone, m.body || "", m.wa_message_id || `${m.customer_phone}:${Date.now()}`, open);
    } catch (e) { console.error("whatsapp rules", e); }
}

async function builtIn(businessId: string, m: Incoming): Promise<"steps" | void> {
    // The offer's buttons (lib/whatsapp/upsell.ts).
    const buttonId = tappedButtonId(m.payload);
    if (buttonId.startsWith("upsell:")) {
        const tap = () => upsellAnswer(businessId, m.customer_phone, buttonId, m.sent_at ? Date.parse(m.sent_at) : Date.now());
        // Something did not answer in time: once more, and what is still left the hourly run finds (answerMissedTaps).
        const done = await tap().catch(async e => { console.error("whatsapp offer tap", e); await new Promise(r => setTimeout(r, 1500)); return tap().catch(() => true); });
        if (done) return;
    }
    // A picture or a file after «انستا/محفظة»: the transfer's screenshot.
    try { if (await prepayProof(businessId, m)) return; } catch (e) { console.error("whatsapp prepay proof", e); }

    const biz = await businessOf(businessId);
    const settings = whatsappSettingsOf(biz?.theme_config);
    const listId = (m.payload as { interactive?: { list_reply?: { id?: string } } })?.interactive?.list_reply?.id || "";
    const text = norm(m.body);

    // A cancel reason picked from the list: the order was cancelled when the
    // customer pressed «إلغاء الطلب»; the reason is filled in now.
    if (listId === UNDO.id) {
        try { if (await undoCancel(businessId, m, settings)) return "steps"; } catch (e) { console.error("whatsapp undo", e); }
        return;
    }
    if (listId.startsWith("cancel:")) {
        const choice = CANCEL_CHOICES.find(c => c.id === listId);
        const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
        if (!choice || !orderId) return;
        const c = await theirCancel(businessId, orderId), st = c.status;
        if (c.theirs) {
            await admin.from("orders").update({ cancel_reason: choice.reason, cancel_note: `العميل لغى من الواتساب: ${choice.title}` })
                .eq("business_id", businessId).in("id", c.ids).ilike("status", "cancelled");
        } else if (st !== "waiting" || !(await cancelOrder(businessId, orderId, m.customer_phone, choice.reason, `العميل لغى من الواتساب: ${choice.title}`))) return;
        await say(businessId, m.customer_phone, choice.reason === "other"
            ? "شكراً 🌸 لو حابب تقولنا السبب اكتبهولنا هنا، يهمنا نعرف."
            : "شكراً إنك قولتلنا 🌸 لو غيرت رأيك في أي وقت ابعتلنا هنا.", orderId);
        return;
    }

    // «التأكيد على 3 مراحل»: every message about the order goes by its map (lib/whatsapp/confirm-map.ts).
    if (stepsOn(settings)) {
        // Why they cancelled, in their own words: before «مش محتاجه» is read as cancelling again.
        if (!listId && (!m.type || m.type === "text") && !["yes", "thanks", "keep", "auto"].includes(understand(m.body).kind)) {
            const orderId = await reasonWords(businessId, m, text);
            if (orderId) { await say(businessId, m.customer_phone, "شكراً إنك قولتلنا 🌸 لو غيرت رأيك في أي وقت ابعتلنا هنا.", orderId); return "steps"; }
        }
        try { if (await flowReply(businessId, m, settings)) return "steps"; } catch (e) { console.error("whatsapp confirm steps", e); }
    }

    // «إلغاء الطلب»: cancelled at once (a customer who never picks a reason
    // must not leave the order waiting), then the reason is asked.
    if (CANCEL.test(text)) {
        const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
        if (!orderId || !(await waitingOrder(businessId, orderId))) return;
        // Settings → «إلغاء الطلب» يلغي الأوردر لوحده, except the orders its conditions describe: a moderator calls those.
        if (!settings.auto_cancel || (await orderExcepted(businessId, orderId, settings.auto_cancel_rule))) {
            await note(orderId, "العميل داس «إلغاء الطلب» على الواتساب: كلّمه قبل ما تلغي (من الاستثناءات اللي مابتتلغيش لوحدها).");
            await say(businessId, m.customer_phone, "تمام، وصلنا طلبك 🌸 هنكلمك حالاً بخصوص الإلغاء.", orderId);
            return;
        }
        if (!(await cancelOrder(businessId, orderId, m.customer_phone, "other", "العميل لغى من الواتساب (ضغط «إلغاء الطلب»)"))) return;
        await askCancelReason(businessId, m.customer_phone, orderId, "تم إلغاء طلبك. ممكن تقولنا السبب؟ يهمنا نعرف 🌸\nولو ضغطت بالغلط ابعتلنا هنا ونرجّعه.");
        return;
    }

    // «تعديل الطلب» (the confirmation's middle button): asked what to change;
    // the order waits for a moderator, who sees the answer in the chat.
    if (EDIT.test(text)) {
        const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
        if (!orderId || !(await waitingOrder(businessId, orderId))) return;
        await note(orderId, "العميل داس «تعديل الطلب» على الواتساب: شوف الشات وعدّل الأوردر قبل التأكيد.");
        await say(businessId, m.customer_phone, "أكيد 👌 اكتبلنا هنا تحب تغيّر إيه (المنتج، العدد، العنوان أو رقم التليفون)، وهنعدّله ونأكدلك على طول.", orderId);
        return;
    }

    // Words after «سبب تاني»: the reason, kept on the order.
    if (text && !listId && !stepsOn(settings) && !YES.test(text) && await reasonWords(businessId, m, text)) return;

    if (await shippingAnswer(businessId, m, text)) return;

    // The confirmation's two «تأكيد» buttons (order_confirm_v3).
    const said = plain(text);
    if (said.startsWith("تاكيد") && /انستا|محفظ/.test(said)) {
        const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
        const result = settings.auto_confirm ? await confirm(businessId, m, settings, true) : "none";
        if (orderId) await startPrepay(businessId, orderId, m.customer_phone, result);
        return;
    }
    const cod = said.startsWith("تاكيد") && said.includes("كاش");
    if ((YES.test(text) || cod) && settings.auto_confirm && !stepsOn(settings)) await confirm(businessId, m, settings);
}

/** An order the customer cancelled themselves on WhatsApp; also when a moderator who followed it up is credited with it. `ids`: both, when they cancelled their two orders at once. */
async function theirCancel(businessId: string, orderId: string): Promise<{ status: string; theirs: boolean; ids: string[]; note: string | null }> {
    const [{ data: o }, { data: row }] = await Promise.all([
        admin.from("orders").select("status, cancelled_by, cancel_note").eq("business_id", businessId).eq("id", orderId).maybeSingle(),
        admin.from("whatsapp_confirm_flow").select("twin_of, twin_answer, result").eq("order_id", orderId).maybeSingle(),
    ]);
    const status = String(o?.status || "").toLowerCase(), theirs = status === "cancelled" && (o?.cancelled_by === "whatsapp-auto" || row?.result === "cancelled");
    return { status, theirs, note: o?.cancel_note ?? null, ids: [orderId, ...(row?.twin_answer === "cancel_both" && row.twin_of ? [row.twin_of as string] : [])] };
}

/** The reason in their own words, within 2 hours of being asked for it. The order it is kept on; null: that is not what this message is. */
async function reasonWords(businessId: string, m: Incoming, text: string): Promise<string | null> {
    if (!text) return null;
    const { data: lastOut } = await admin.from("whatsapp_messages").select("order_id, body, sent_at")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "out")
        .order("sent_at", { ascending: false }).limit(1).maybeSingle();
    if (!lastOut?.order_id || !/اكتبهولنا هنا|ممكن تقولنا السبب/.test(lastOut.body || "") || Date.now() - Date.parse(lastOut.sent_at) >= 2 * 3_600_000) return null;
    const c = await theirCancel(businessId, lastOut.order_id);
    if (!c.theirs) return null;
    await admin.from("orders").update({ cancel_note: `${c.note || "العميل لغى من الواتساب"} — قال: «${(m.body || "").slice(0, 300)}»` }).eq("id", lastOut.order_id);
    return lastOut.order_id;
}

/**
 * The answer to a shipping message's button, recorded as a follow-up on the
 * shipping problems page (shipping_followups, by "whatsapp-auto") so the team
 * sees it and acts on it there, and acknowledged to the customer:
 *  - «المندوب ماقدرش يوصله»: بكرة / بعد بكرة → a delivery day; كلّموني → call today.
 *  - «الشحنة راجعة»: ابعتوه تاني → still wants it; مش عايزه → refused.
 *  - «اتسلم»: فيه مشكلة → asked what is wrong (the chat then waits for a reply).
 */
const SHIPPING_ANSWERS: Record<string, Record<string, { outcome?: string; days?: number; reply: (day: string) => string }>> = {
    delivery_failed: {
        "بكرة": { outcome: "reached_rescheduled", days: 1, reply: d => `تمام 🌸 هنبلّغ شركة الشحن يبعتوه ${d}، والمندوب هيكلمك قبل ما يوصل.` },
        "بعد بكرة": { outcome: "reached_rescheduled", days: 2, reply: d => `تمام 🌸 هنبلّغ شركة الشحن يبعتوه ${d}، والمندوب هيكلمك قبل ما يوصل.` },
        "كلموني": { outcome: "call_later", days: 0, reply: () => "تمام، هنكلمك النهارده 🌸" },
    },
    order_returning: {
        "ابعتوه تاني": { outcome: "reached_confirmed", reply: () => "تمام 🌸 هنرتب ميعاد جديد ونكلمك نأكد معاك." },
        // The reply here is the fallback; shippingAnswer asks for the shipping fee instead (refusalFee).
        "مش عايزه": { outcome: "customer_refused", reply: () => "تمام، شكراً لوقتك 🌸 لو غيرت رأيك في أي وقت ابعتلنا هنا." },
    },
    order_delivered: {
        "فيه مشكلة": { reply: () => "آسفين جداً 🙏 احكيلنا إيه المشكلة، ولو تقدر ابعت صورة، وهنحلها على طول." },
    },
};
// The photo versions take the same answers.
SHIPPING_ANSWERS.delivery_failed_photo = SHIPPING_ANSWERS.delivery_failed;
SHIPPING_ANSWERS.order_returning_photo = SHIPPING_ANSWERS.order_returning;
SHIPPING_ANSWERS.order_delivered_photo = SHIPPING_ANSWERS.order_delivered;

async function shippingAnswer(businessId: string, m: Incoming, text: string): Promise<boolean> {
    const said = plain(text);
    const answers = Object.values(SHIPPING_ANSWERS).flatMap(a => Object.keys(a));
    if (!answers.some(k => plain(k) === said)) return false;

    // The message answered: the one replied to, else our latest template in 3 days.
    let asked: { order_id: string | null; template_name: string | null; payload?: unknown } | null = null;
    if (m.context_id) {
        const { data } = await admin.from("whatsapp_messages").select("order_id, template_name, payload").eq("wa_message_id", m.context_id).maybeSingle();
        asked = data;
    }
    if (!asked?.template_name) {
        const { data } = await admin.from("whatsapp_messages").select("order_id, template_name, payload")
            .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "out").not("template_name", "is", null)
            .gte("sent_at", new Date(Date.now() - 3 * 86_400_000).toISOString()).order("sent_at", { ascending: false }).limit(1);
        asked = data?.[0] ?? null;
    }
    // A template picked in the settings for the case answers like the system's own.
    const byCase: Record<string, string> = { hold: "delivery_failed", returning: "order_returning", delivered: "order_delivered" };
    const event = (asked?.payload as { event?: string } | null)?.event || "";
    const table = asked?.template_name ? SHIPPING_ANSWERS[asked.template_name] || SHIPPING_ANSWERS[byCase[event]] || null : null;
    const key = table && Object.keys(table).find(k => plain(k) === said);
    if (!table || !key || !asked?.order_id) return false;
    const a = table[key];

    // The day as people say it, in Cairo.
    const at = new Date(Date.now() + (a.days ?? 0) * 86_400_000);
    const ymd = at.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    const dayName = a.days === 1 ? "بكرة" : at.toLocaleDateString("ar-EG", { weekday: "long", timeZone: "Africa/Cairo" }).replace(/^/, "يوم ");

    // «مش عايزه» on a parcel already out: the map's own way for it (who pays the shipping), when the steps are on.
    if (a.outcome === "customer_refused") {
        const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = stepsOn(s) ? await load(businessId, asked.order_id) : null;
        const x = at && (at.row ? { businessId, s, phone: m.customer_phone, row: at.row, o: at.o } : await openRow(businessId, s, m.customer_phone, at.o, { step: "done", result: "confirmed" }));
        if (x && await wantsCancel(x, { sure: true, settled: true })) return true;
    }
    // …else what the courier charges us for it, and where to send it.
    const fee = a.outcome === "customer_refused" ? await refusalFee(businessId, asked.order_id) : null;

    if (a.outcome) {
        const { error } = await admin.from("shipping_followups").insert({
            business_id: businessId, order_id: asked.order_id, outcome: a.outcome,
            note: `العميل ردّ على الواتساب: «${key}»${fee ? ` — اتطلب منه تحويل ${fee.amount} جنيه مصاريف الشحن وصورة التحويل` : ""}`, next_action_at: a.days !== undefined ? ymd : null, created_by: "whatsapp-auto",
        });
        if (error) console.error("whatsapp shipping answer", error.message);
    }
    await say(businessId, m.customer_phone, fee ? fee.text : a.reply(dayName), asked.order_id);
    return true;
}

/**
 * The customer refused a parcel already on its way: the shipping it cost, to
 * transfer (InstaPay or wallet, Settings → WhatsApp), with the screenshot sent
 * here. The order is tagged so the team can follow who paid. Null, and the
 * plain thanks instead, when there is no amount or nowhere to send it.
 */
async function refusalFee(businessId: string, orderId: string): Promise<{ amount: number; text: string } | null> {
    const [{ data: o }, biz] = await Promise.all([
        admin.from("orders").select("shipping_cost, actual_shipping_cost, tags, customer_info").eq("business_id", businessId).eq("id", orderId).maybeSingle(),
        businessOf(businessId),
    ]);
    if (!o) return null;
    const s = whatsappSettingsOf(biz?.theme_config);
    const amount = Math.round(Number(o.shipping_cost) || Number(o.actual_shipping_cost) || 0);
    const where = [
        s.deposit_instapay ? `💳 انستا باي: ${s.deposit_instapay}` : "",
        s.deposit_wallet ? `📱 محفظة (فودافون كاش أو أي محفظة): ${s.deposit_wallet}` : "",
    ].filter(Boolean).join("\n");
    if (amount <= 0 || !where) return null;
    const tags = Array.isArray(o.tags) ? (o.tags as string[]) : [];
    if (!tags.includes("refusal-fee-requested")) {
        await admin.from("orders").update({ tags: [...tags, "refusal-fee-requested"] }).eq("business_id", businessId).eq("id", orderId);
    }
    const name = String((o.customer_info as { name?: string } | null)?.name || "").trim().split(/\s+/)[0];
    return {
        amount,
        text: `تمام${name ? ` يا ${name}` : ""}، احنا آسفين إن الطلب مابقاش مناسب 🌸\n`
            + `الشحنة خرجت لحضرتك فعلاً، وشركة الشحن بتحاسبنا على مصاريف الشحن حتى لو الطلب رجع.\n\n`
            + `برجاء تحويل مصاريف الشحن ${amount} جنيه على:\n${where}\n\n`
            + `وابعتلنا صورة التحويل هنا. شكراً لتفهّمك 🙏`,
    };
}

/**
 * One tap on «تأكيد» (the steps off): confirmed now, or kept for a moderator
 * (review), or nothing to confirm. `prepay`: the customer pays ahead, so no
 * deposit is asked and the payment message (prepay.ts) takes the place of
 * «تم تأكيد طلبك» and the offer.
 */
async function confirm(businessId: string, m: Incoming, s: WhatsAppSettings, prepay = false): Promise<"confirmed" | "review" | "none"> {
    const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id);
    if (!orderId || !(await askedToConfirm(orderId))) return "none";
    const order = await waitingOrder(businessId, orderId);
    if (!order) return "none";
    const phone = m.customer_phone;
    const info = (order.customer_info || {}) as { phone?: string; address?: string };

    const items = (order.order_items || []) as { variant_id: string | null; quantity: number; unmapped_name: string | null }[];
    const unmapped = items.filter(i => !i.variant_id);
    const need = prepay ? null : await depositNeed(businessId, order, s);
    const words = String(info.address || "").split(/\s+/).filter(w => /[\p{L}]{2,}/u.test(w)).length;
    const shortAddress = words < s.min_address_words;
    const mismatch = JSON.stringify(order.tags || "").includes("total-mismatch");
    const digits = String(info.phone || phone).replace(/\D/g, "").slice(-10);
    const { count: otherOpen } = await admin.from("orders").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).neq("id", orderId).ilike("customer_info->>phone", `%${digits}%`)
        .in("status", ["Waiting", "waiting", "Pending", "pending", "Processing", "processing", "Prepared", "prepared"]);

    const reasons: string[] = [];
    if (unmapped.length) {
        reasons.push("منتج مش متربط");
        const list = unmapped.map(i => `• ${i.unmapped_name || "منتج"} (عدد ${i.quantity || 1})`).join("\n");
        await say(businessId, phone, `شكراً لتأكيدك 🌸 بس عشان نتأكد إن كل حاجة مظبوطة، طلبك فيه:\n${list}\nصح كده؟`, orderId);
    }
    if (need) {
        reasons.push(`محتاج ديبوزت ${need.amount} جنيه (${needWhy(need)})`);
        if (s.deposit_rule.enabled) await startDeposit(businessId, orderId, phone, need);
        else await say(businessId, phone, `بستأذنك بس نبعت ديبوزت بسيط لتأكيد الأوردر ${need.amount} جنيه ❤️\n\nعلى رقم انستا باي\n${s.deposit_instapay}\n\nأو محفظة كاش\n${s.deposit_wallet}\n\nوابعتلنا صورة التحويل هنا.`, orderId);
    }
    if (shortAddress) {
        reasons.push("العنوان ناقص");
        await say(businessId, phone, "ممكن تبعتلنا العنوان بالتفصيل؟ (المنطقة، الشارع، رقم العمارة، الدور، وعلامة مميزة) عشان المندوب يوصلك بسهولة 🌸", orderId);
    }
    if (mismatch) reasons.push("الإجمالي مش مظبوط");
    if ((otherOpen || 0) > 0) reasons.push("عنده أوردر تاني مفتوح");

    if (reasons.length) {
        await note(orderId, `رد «تأكيد» على الواتساب، محتاج مراجعة: ${reasons.join("، ")}`);
        if (!unmapped.length && !need && !shortAddress && !prepay) {
            await say(businessId, phone, "شكراً! استلمنا تأكيدك ✅ وهنراجع طلبك ونكلمك لو محتاجين أي تفاصيل.", orderId);
        }
        return "review";
    }

    // Settings → «تأكيد» يأكد الأوردر لوحده — except the orders its conditions describe.
    if (await orderExcepted(businessId, orderId, s.auto_confirm_rule)) {
        await note(orderId, "رد «تأكيد» على الواتساب، بس الأوردر من الاستثناءات اللي مابتتأكدش لوحدها: محتاج مودريتور يأكده.");
        if (!prepay) await say(businessId, phone, "شكراً! استلمنا تأكيدك ✅ وهنراجع طلبك ونكلمك لو محتاجين أي تفاصيل.", orderId);
        return "review";
    }
    const moved = await moveToPending(businessId, orderId, phone, prepay ? "العميل أكد على الواتساب: دفع مسبق انستا/محفظة" : "العميل أكد على الواتساب");
    if (moved === "gone") return "none";
    if (moved !== "confirmed") { await note(orderId, moved.refused); return "review"; }
    if (prepay) return "confirmed"; // the payment message says it (prepay.ts), and no offer changes the amount meanwhile
    // «تم تأكيد طلبك» at the top of the offer (Settings → WhatsApp → «عرض بعد التأكيد»): one message, not two.
    // No offer (off, nothing to offer, refused): the confirmation alone.
    const done = await confirmedText(businessId);
    let offered = "";
    try { offered = await offerUpsell(businessId, orderId, phone, done); } catch (e) { console.error("whatsapp upsell", e); }
    if (!/^(carousel|offered [1-9])/.test(offered)) await say(businessId, phone, done, orderId);
    return "confirmed";
}
