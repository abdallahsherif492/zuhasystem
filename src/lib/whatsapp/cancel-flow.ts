import { admin, businessOf } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { orderExcepted } from "@/lib/whatsapp/flows";
import { tappedButtonId } from "@/lib/whatsapp/chats";
import { brandOf, renderTemplate } from "@/lib/whatsapp/templates";
import { tellMember } from "@/lib/whatsapp/team-alerts";
import { askTeam, localPhone, tellTeam } from "@/lib/whatsapp/tell-team";
import { askCancelReason, cancelOrder, log, note, orderAskedAbout, type Incoming } from "@/lib/whatsapp/confirm-core";
import { cancelWay, type Step } from "@/lib/whatsapp/confirm-map";
import { BUTTONS, egp, payTo, SAY, WAREHOUSE } from "@/lib/whatsapp/confirm-texts";
import { closeTransfers, startShippingFee } from "@/lib/whatsapp/prepay";
import { PULL_TEMPLATE, whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { customerShippingFee } from "@/lib/orders/customer-shipping";
import { customerOrders } from "@/lib/whatsapp/twins";
import { governorateArabic } from "@/lib/governorates";
import {
    addressLine, alive, cancelled, cut, DAY, due, itemsOf, load, lower, move, now, phonesOf, ref, reload, send, since, tell, timeSaid, toPerson, type StepRow, type X,
} from "@/lib/whatsapp/confirm-row";

/**
 * «العميل عايز يلغي», by where the parcel is (cancelWay, confirm-map.ts):
 *  - with us: cancelled at once and told so, with the reasons to pick from and «رجّعوا الطلب»;
 *  - in the warehouse: whoever takes the papers out gets a message with a button; their tap cancels it, and the customer
 *    is told then;
 *  - packed, or with the courier: the shipping has to be paid. They transfer it, pay the courier, or take the parcel;
 *  - on its way back: the same, once.
 * The team hears of what a person has to do (tellMember); the customer always gets an answer.
 */

export interface Want {
    /** Said plainly, or a button of ours. Not sure: «تحب نلغي الطلب؟» first. */
    sure: boolean;
    /** They are away for a while: putting it off may do. */
    away?: boolean;
    /** Their words, when typed. */
    said?: string | null;
    /** They have just answered our own question: not asked again. */
    settled?: boolean;
    /** A key of CANCEL_CHOICES, when what they pressed says it. */
    reason?: string;
}

/** On an order whose paper has to be taken out: the logistics page lists them (components/logistics/pull-requests.tsx). */
export const PULL_TAG = "cancel-requested";
const FEE_TAG = "refusal-fee-requested";
const tagged = (x: X, tag: string) => (x.o.tags || []).includes(tag);
async function retag(x: X, tag: string, on: boolean) {
    const tags = (x.o.tags || []).filter(t => t !== tag);
    if (on) tags.push(tag);
    if (tags.length === (x.o.tags || []).length && on === tagged(x, tag)) return;
    x.o.tags = tags;
    await admin.from("orders").update({ tags }).eq("id", x.o.id);
}
const wayOf = (x: X) => cancelWay({ status: lower(x.o.status), waybill: !!x.o.courier_code, paid: Number(x.o.paid_amount) || 0 });
/** The step to go back to when they change their mind. */
const backOf = (x: X): Step => ((x.row.step === "cancel" ? x.row.back_to : x.row.step) || "order") as Step;

export async function wantsCancel(x: X, w: Want): Promise<boolean> {
    const way = wayOf(x), how = w.said ? `كتب «${cut(w.said, 150)}»` : "داس زرار الإلغاء";
    if (way === "person") return false; // delivered: a return is the team's
    if (way === "gone") { await tell(x, SAY.cancelledBefore(), 10); return true; }
    if (x.row.step === "pull") { await tell(x, SAY.pullWait(), 10); return true; }
    if (way === "back") return askBack(x);
    if (way !== "fee" && (!x.s.auto_cancel || await orderExcepted(x.businessId, x.o.id, x.s.auto_cancel_rule))) {
        await toPerson(x, `العميل عايز يلغي (${how}) على الواتساب: كلّمه قبل ما تلغي (من الاستثناءات اللي مابتتلغيش لوحدها).`, SAY.cancelPerson(), { back_to: null });
        return true;
    }
    if (!w.settled && (!w.sure || (x.s.cancel_flow.ask_first && way !== "fee"))) return askFirst(x, !!w.away && way === "now");
    if (way === "refund") {
        const paid = egp(Number(x.o.paid_amount) || 0);
        if (await toPerson(x, `العميل عايز يلغي (${how}) وعلى الأوردر ${paid} مدفوعة: رجّعوا المبلغ والغوه.`, SAY.cancelPaid(), { back_to: null })) {
            await closeTransfers(x.o.id);
            await tellMember(x.businessId, x.o.id, `⛔ العميل لغى وعلى الأوردر ${paid} مدفوعة: رجّعوا المبلغ والغوه على السيستم.`, w.said);
        }
        return true;
    }
    if (way === "warehouse") return startPull(x, how, w.said);
    if (way === "fee") return askFee(x);
    return cancelNow(x, w.reason || "other", `العميل لغى من الواتساب: ${how}`);
}

/** «تحب نلغي الطلب؟»: their words were not plain, or the owner wants it asked every time (`cancel_flow.ask_first`). */
async function askFirst(x: X, away: boolean): Promise<boolean> {
    if (!(await move(x, { step: "cancel", back_to: backOf(x), asked_at: now(), nudged_at: null }))) return true;
    const items = await itemsOf(x, 200);
    await send(x, "cancel", away ? SAY.cancelAskAway({ items }) : SAY.cancelAsk({ items }), away ? BUTTONS.cancelAway : BUTTONS.cancel);
    return true;
}

async function cancelNow(x: X, reason: string, why: string): Promise<boolean> {
    if (!(await move(x, { step: "done", result: "cancelled", done_at: now(), back_to: backOf(x) }))) return true;
    if (!(await cancelOrder(x.businessId, x.o.id, x.phone, reason, why, ["waiting", "pending", "unavailable"]))) {
        // It has just moved on, by a moderator or the warehouse: again, by where it is now.
        if (!(await reload(x))) return true;
        if (wayOf(x) !== "now") return wantsCancel(x, { sure: true, settled: true });
        await toPerson(x, `${why}، وماتلغاش لوحده: الغيه.`, SAY.cancelPerson());
        return true;
    }
    await closeTransfers(x.o.id);
    await askCancelReason(x.businessId, x.phone, x.o.id, SAY.cancelled({ items: await itemsOf(x, 200) }), true);
    return true;
}

// ---------------------------------------------------------------------------
// In the warehouse
// ---------------------------------------------------------------------------

async function startPull(x: X, how: string, said?: string | null): Promise<boolean> {
    if (!(await move(x, { step: "pull", back_to: backOf(x), asked_at: now(), nudged_at: null, reminders: 0 }))) return true;
    await retag(x, PULL_TAG, true);
    await note(x.o.id, `⛔ العميل لغى من الواتساب (${how}) والأوردر في المخزن: يطلع من الورق الأول، وبعدها يتلغي.`);
    await tell(x, SAY.pull());
    if (!(await tellWarehouse(x))) await tellMember(x.businessId, x.o.id, "⛔ العميل لغى الأوردر وهو في المخزن: بلّغ المخزن يطلّعه من الورق، وبعدها الغيه على السيستم.", said);
    return true;
}

/** «طلّعه من الورق», with its two buttons. False: no number in the settings, or it did not go. `again`: a reminder (confirm-timers.ts). */
export async function tellWarehouse(x: X, again = false): Promise<boolean> {
    const to = x.s.cancel_flow.warehouse;
    if (!to.phone) return false;
    const biz = await businessOf(x.businessId), info = x.o.customer_info || {};
    const params = [`${to.name || "المخزن"}${again ? WAREHOUSE.again : ""}`, ref(x.o), [info.name?.trim(), governorateArabic(info.governorate) || info.governorate].filter(Boolean).join("، ") || "-", await itemsOf(x, 300)];
    return askTeam(x.businessId, to, {
        text: renderTemplate(PULL_TEMPLATE, params, brandOf(biz?.name, biz?.theme_config)) || "", template: PULL_TEMPLATE, params,
        buttons: BUTTONS.pull.map(b => ({ id: `wh:${b.id}:${x.o.id}`, title: b.title })), kind: "pull", orderId: x.o.id,
    });
}

/** The warehouse's tap: from its own number, or one of the team's. */
export async function warehouseTap(businessId: string, m: Pick<Incoming, "customer_phone" | "payload">): Promise<boolean> {
    const tap = /^wh:(done|left):([0-9a-f-]{36})$/.exec(tappedButtonId(m.payload));
    if (!tap) return false;
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config);
    const who = [s.cancel_flow.warehouse, ...s.team_alerts.members.map(t => ({ name: t.email, phone: t.phone }))].find(p => p.phone && localPhone(p.phone) === m.customer_phone);
    if (!who) return true;
    await say(businessId, m.customer_phone, (await pulled(businessId, tap[2], tap[1] as "done" | "left", who.name || "المخزن")).text, null);
    return true;
}

/**
 * The paper is out (`done`): the order is cancelled and the customer told. Or the parcel had already gone (`left`): the
 * shipping is asked for. By the warehouse's tap, or the button on the logistics page (api/whatsapp/pull).
 */
export async function pulled(businessId: string, orderId: string, what: "done" | "left", by: string): Promise<{ ok: boolean; text: string }> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = await load(businessId, orderId);
    if (!at?.row) return { ok: false, text: "الأوردر ده مش موجود على السيستم." };
    const x: X = { businessId, s, phone: at.row.customer_phone, row: at.row, o: at.o }, code = ref(x.o), st = lower(x.o.status);
    if (cancelled(x.o)) return { ok: true, text: WAREHOUSE.already(code) };
    if (x.row.step !== "pull") return { ok: false, text: WAREHOUSE.kept(code) };
    const here = ["waiting", "pending", "unavailable", "processing", "prepared"];
    if (what === "left" || !here.includes(st)) {
        await retag(x, PULL_TAG, false);
        await askFee(x);
        return { ok: true, text: what === "left" ? WAREHOUSE.left(code) : WAREHOUSE.shipped(code) };
    }
    const waybill = x.o.courier_code, paid = Number(x.o.paid_amount) || 0, items = await itemsOf(x, 200);
    if (!(await move(x, { step: "done", result: "cancelled", done_at: now() }))) return { ok: false, text: "فيه حاجة اتغيرت على الأوردر دلوقتي، جرّب تاني." };
    if (!(await cancelOrder(businessId, orderId, x.phone, "other", `العميل لغى من الواتساب، و${by} طلّعه من الورق`, here, true))) {
        await reload(x);
        if (cancelled(x.o)) return { ok: true, text: WAREHOUSE.already(code) };
        await move(x, { step: "pull", result: null, done_at: null });
        return { ok: false, text: `الأوردر #${code} ماتلغاش: جرّب تاني، ولو اتكررت بلّغ المودريتور.` };
    }
    await retag(x, PULL_TAG, false);
    await closeTransfers(orderId);
    await askCancelReason(businessId, x.phone, orderId, SAY.cancelledPulled({ items }), true);
    if (waybill) await tellMember(businessId, orderId, `⛔ الأوردر اتلغى بطلب العميل واتطلّع من الورق: الغوا البوليصة ${waybill} عند شركة الشحن.`);
    if (paid > 0) await tellMember(businessId, orderId, `💸 الأوردر اتلغى بطلب العميل وعليه ${egp(paid)} مدفوعة: رجّعوها له.`);
    return { ok: true, text: WAREHOUSE.done(code) };
}

/** They want it after all, and its paper may still be in: the warehouse is told to leave it. */
export async function keepPulled(x: X): Promise<boolean> {
    if (!(await move(x, { step: "done", result: "confirmed", done_at: now(), back_to: null }))) return true;
    await retag(x, PULL_TAG, false);
    await note(x.o.id, "العميل رجع في الإلغاء: كمّلوا تجهيز الأوردر عادي.");
    const code = ref(x.o), to = x.s.cancel_flow.warehouse;
    const told = to.phone ? await tellTeam(x.businessId, [{ name: to.name || "المخزن", phone: to.phone }], { text: WAREHOUSE.kept(code), templates: ["team_workload_alert"], params: r => [r.name, WAREHOUSE.kept(code)], kind: "pull", payload: { about: x.o.id } }) : [];
    if (!told.length) await tellMember(x.businessId, x.o.id, "✅ العميل رجع في الإلغاء وعايز الأوردر: بلّغ المخزن يسيبه في الورق ويكمّل تجهيزه.");
    await tell(x, SAY.kept());
    return true;
}

// ---------------------------------------------------------------------------
// On its way: who pays the shipping
// ---------------------------------------------------------------------------

/** What the trip costs them: the shipping on the order, less what they have paid ahead. */
async function feeOf(x: X): Promise<number> {
    const theme = (await businessOf(x.businessId))?.theme_config;
    const ship = Number(x.o.shipping_cost) || Number(x.o.actual_shipping_cost) || customerShippingFee(theme, x.o.customer_info?.governorate || "") || x.s.deposit_amount;
    return Math.max(0, Math.round(ship - (Number(x.o.paid_amount) || 0)));
}

export async function askFee(x: X, nudge = false): Promise<boolean> {
    const amount = x.row.step === "fee" && x.row.fee_amount ? Number(x.row.fee_amount) : await feeOf(x);
    if (amount <= 0) return refused(x, "covered", 0);
    if (!(await move(x, { step: "fee", asked_at: now(), nudged_at: nudge ? now() : null, fee_amount: amount, fee_way: null, back_to: null }))) return true;
    await send(x, "fee", nudge ? SAY.feeRemind({ amount }) : SAY.fee({ amount }), BUTTONS.fee);
    return true;
}

export async function feeAnswer(x: X, way: "transfer" | "courier" | "take"): Promise<boolean> {
    const amount = Number(x.row.fee_amount) || await feeOf(x);
    if (way === "courier") return refused(x, "courier", amount);
    if (way === "take") {
        if (!(await move(x, { step: "done", result: "confirmed", done_at: now(), fee_way: "takes" }))) return true;
        await closeTransfers(x.o.id);
        await followUp(x, "reached_confirmed", "العميل كان عايز يلغي والشحنة في الطريق، وبعدها قال على الواتساب إنه هيستلمها.");
        await tell(x, SAY.feeTake({ due: due(x.o) }));
        return true;
    }
    if (!(await move(x, { step: "fee", asked_at: now(), nudged_at: null, fee_amount: amount, fee_way: "transfer" }))) return true;
    if (await startShippingFee(x.businessId, x.o.id, x.phone, amount)) await tell(x, SAY.feeTransfer({ amount, payTo: payTo(x.s) }));
    else await tell(x, SAY.feeProof());
    await note(x.o.id, `العميل مش عايز الطلب، واتطلب منه يحوّل مصاريف الشحن ${egp(amount)}: مستنيين صورة التحويل.`);
    return true;
}

/** They do not want it, and the shipping is settled one way or another: the parcel is stopped. */
async function refused(x: X, way: NonNullable<StepRow["fee_way"]>, amount: number): Promise<boolean> {
    if (!(await move(x, { step: "done", result: "refused", done_at: now(), fee_way: way, fee_amount: amount }))) return true;
    const money = way === "courier" ? `، وهيدفع مصاريف الشحن ${egp(amount)} للمندوب` : way === "transfer" ? `، ومصاريف الشحن ${egp(amount)} اتحوّلت` : "، ومصاريف الشحن مدفوعة من الديبوزت";
    await followUp(x, "customer_refused", `العميل مش عايز الشحنة (من الواتساب)${money}.`);
    await note(x.o.id, `⛔ العميل مش عايز الشحنة${money}: وقّفوها ورجّعوها.`);
    await tellMember(x.businessId, x.o.id, lower(x.o.status) === "prepared"
        ? `⛔ العميل مش عايز الطلب وهو متحضر${money}: وقّفوه لو لسه عندكم، ولو خرج بلّغوا الشركة ترجّعه.`
        : `⛔ العميل مش عايز الشحنة${money}: برجاء إيقاف أي محاولات عليها ورجوعها مرتجع بسرعة.`);
    if (way === "courier") await tell(x, SAY.feeCourier({ amount }));
    if (way === "covered") await tell(x, SAY.feeCovered());
    return true;
}

/** The transfer of the shipping moved (lib/whatsapp/prepay.ts, which tells the customer): a picture came, a moderator saw the money, or it never came. */
export async function feeMoved(businessId: string, orderId: string, what: "proof" | "paid" | "asked"): Promise<void> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = await load(businessId, orderId);
    if (!at?.row) return;
    const x: X = { businessId, s, phone: at.row.customer_phone, row: at.row, o: at.o }, amount = Number(x.row.fee_amount) || 0;
    if (what === "paid") { await refused(x, "transfer", amount || await feeOf(x)); return; }
    await move(x, { step: "fee", fee_way: "transfer", asked_at: now(), nudged_at: what === "proof" ? now() : null });
    if (what === "proof") await tellMember(businessId, orderId, `💸 العميل مش عايز الشحنة وبعت صورة تحويل مصاريف الشحن${amount ? ` ${egp(amount)}` : ""}: راجعها من «تحويلات للمراجعة»، ولو وصلت الشحنة هتترجع.`);
}

/**
 * On its way back already («مش عايزه» on that message, or a cancellation): the shipping is asked for, once. False: the
 * team answers.
 */
export async function askBack(x: X): Promise<boolean> {
    if (lower(x.o.status) !== "returning" || tagged(x, FEE_TAG)) return false;
    const amount = await feeOf(x);
    await retag(x, FEE_TAG, true);
    if (amount <= 0) return refused(x, "covered", 0);
    if (!(await move(x, { step: "fee", asked_at: now(), nudged_at: null, fee_amount: amount, fee_way: "transfer", back_to: null }))) return true;
    await followUp(x, "customer_refused", `العميل قال على الواتساب إنه مش عايزه — اتطلب منه تحويل ${egp(amount)} مصاريف الشحن وصورة التحويل`);
    if (await startShippingFee(x.businessId, x.o.id, x.phone, amount)) await tell(x, SAY.feeBack({ amount, payTo: payTo(x.s) }));
    else await tell(x, SAY.feeProof());
    return true;
}

/** On the shipping problems page, as if one of us had called (logistics/issues). */
async function followUp(x: X, outcome: "customer_refused" | "reached_confirmed", words: string) {
    if (!["shipped", "hold to redeliver", "hold_to_redeliver", "returning"].includes(lower(x.o.status))) return;
    const { error } = await admin.from("shipping_followups").insert({ business_id: x.businessId, order_id: x.o.id, outcome, note: words, created_by: "whatsapp-auto" });
    if (error) console.error("cancel flow follow-up", error.message);
}

// ---------------------------------------------------------------------------
// Back again
// ---------------------------------------------------------------------------

/** «رجّعوا الطلب», on the list under «تم إلغاء طلبك». */
export async function undoCancel(businessId: string, m: Incoming, s: WhatsAppSettings): Promise<boolean> {
    const orderId = await orderAskedAbout(businessId, m.customer_phone, m.context_id), at = orderId ? await load(businessId, orderId) : null;
    if (!at?.row) return false;
    return reopen({ businessId, s, phone: m.customer_phone, row: at.row, o: at.o }, "undo");
}

/**
 * A cancelled order the customer wants after all: `undo`, they had just cancelled it; `late`, they answered «تأكيد» to an
 * old message after it was cancelled for no answer. Back where it was, and on with the steps. A cancellation of ours for
 * another reason, an old one, or a customer who has ordered again since: a person.
 */
export async function reopen(x: X, how: "undo" | "late"): Promise<boolean> {
    if (!cancelled(x.o)) { if (alive(x.o)) await tell(x, SAY.kept(), 10); return true; }
    const theirs = x.row.result === "cancelled", silent = x.o.cancel_reason === "no_answer";
    const age = since(x.o.cancelled_at), twin = x.o.cancel_reason === "duplicate" || x.row.twin_answer === "merge" || x.row.twin_answer === "cancel_both";
    const again = (await customerOrders(x.businessId, phonesOf(x.o), x.o.id).catch(() => [])).some(o => ["waiting", "pending", "processing", "prepared"].includes(lower(o.status)) && Date.parse(o.created_at) > Date.parse(x.o.created_at));
    if (twin || again || !(theirs || silent) || age > (how === "undo" ? 3 : 10) * DAY) {
        const words = how === "undo" ? "داس «رجّعوا الطلب»" : "رد «تأكيد»";
        await tell(x, SAY.undonePerson(), 12 * 60);
        await tellMember(x.businessId, x.o.id, `↩️ العميل ${words} والأوردر ملغي${again ? " وعنده أوردر أحدث" : ""}: كلّمه، ولو عايزه رجّعه Waiting.`);
        return true;
    }
    // Confirmed before they cancelled it: confirmed again. Else on from where they were.
    const was = lower(x.o.cancelled_from) || "waiting", confirmed = was !== "waiting";
    if (!(await move(x, confirmed
        ? { step: "done", result: "confirmed", done_at: now(), back_to: null, said: null, said_at: null }
        : { step: "order", result: null, done_at: null, back_to: null, said: null, said_at: null, nudged_at: null, asked_at: now(), ...(how === "late" ? { order_ok_at: now() } : {}) }))) return true;
    const { data, error } = await admin.from("orders").update({ status: confirmed ? "Pending" : "Waiting", last_attempt_note: how === "undo" ? "العميل لغى بالغلط ورجّع الطلب من الواتساب." : "كان ملغي عشان مردش، والعميل رد «تأكيد» على الواتساب فرجع." })
        .eq("business_id", x.businessId).eq("id", x.o.id).in("status", ["Cancelled", "cancelled", "Canceled", "canceled"]).select("id");
    if (error || !data?.length) {
        await move(x, { step: "done", result: x.row.result === "confirmed" ? "cancelled" : "cancelled_by_hand", done_at: now() });
        await tell(x, SAY.undonePerson());
        await tellMember(x.businessId, x.o.id, "↩️ العميل عايز أوردره الملغي يرجع، وماقدرتش أرجّعه لوحدي: رجّعه من صفحته.");
        return true;
    }
    await log(x.businessId, x.o.id, `${confirmed ? "Pending" : "Waiting"} (العميل رجّعه من الواتساب)`, "Cancelled");
    if (!(await reload(x))) return true;
    if (confirmed) { await tell(x, `${SAY.undone()}\n\n${SAY.standing({ address: addressLine(x.o), time: x.row.delivery_time || timeSaid(x.o) })}`); return true; }
    const { advance } = await import("@/lib/whatsapp/confirm-flow");
    await advance(x, { lead: SAY.undone() });
    return true;
}
