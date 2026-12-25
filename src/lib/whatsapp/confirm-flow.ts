import { admin, businessOf, noInspectionLine } from "@/lib/whatsapp/server";
import { exceptionsHit, orderExcepted } from "@/lib/whatsapp/flows";
import { offerUpsell } from "@/lib/whatsapp/upsell";
import { closeTransfers, startDeposit, takeSentDeposit } from "@/lib/whatsapp/prepay";
import { firstName, type OrderRow } from "@/lib/whatsapp/order-messages";
import { TWIN_DROP_NEW_BUTTON, TWIN_KEEP_BUTTON, TWIN_MERGE_BUTTON, TWIN_NONE_BUTTON, TWIN_ONE_BUTTON } from "@/lib/whatsapp/templates";
import { ADDRESS_TEMPLATE, STEPS_TEMPLATE, stepsOn, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, whatsappSettingsOf, type DepositNeed, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { askCancelReason, cancelOrder, depositNeed, moveToPending, needWhy, note, plain } from "@/lib/whatsapp/confirm-core";
import { ending, isOpen, nextStep, type Facts, type Step } from "@/lib/whatsapp/confirm-map";
import { BUTTONS, egp, lead, SAY } from "@/lib/whatsapp/confirm-texts";
import { timeInside } from "@/lib/whatsapp/confirm-words";
import type { TwinSay } from "@/lib/whatsapp/twin-say";
import { customerOrders, findTwin, twinFacts, twinText, type TwinFacts } from "@/lib/whatsapp/twins";
import { readAddress } from "@/lib/orders/address";
import { missingText, phonesIn } from "@/lib/orders/address-message";
import { fixGovernorate, shippingNote } from "@/lib/orders/governorate-fix";
import {
    addressLine, alive, cancelled, cut, DAY, daysOf, due, editable, FRESH, hasMoney, HOUR, itemsOf, load, lower, MIN, move, now, open, phonesOf, reading, ref, reload, send, since, TABLE, tell,
    TIME_LINE, timeSaid, toPerson, waiting, windowOpen, withLine, type Info, type StepOrder, type X,
} from "@/lib/whatsapp/confirm-row";

/**
 * The way of the confirmation: what a customer is asked next, and what happens at the end. The map is confirm-map.ts
 * (nextStep, ending, offerReady); the words are confirm-texts.ts; what a message does is confirm-reply.ts; cancelling
 * is cancel-flow.ts; the reminders are confirm-timers.ts.
 *
 *   two orders? → the order → the deposit, when one is due → the address → the address and number → the time → confirmed
 *
 * An address the customer sends in full confirms the order at once (the owner's rule: they took the trouble), and only
 * the time is asked after it. At the end the order is confirmed on its own unless something needs a person (gateOf):
 * then it stays Waiting, with the reason and what was answered on its card. The offer comes last, once, and only when
 * nothing is open (offer-gate.ts). Nothing else in the system asks a customer anything about confirming.
 */

export { stepsOn };

/** The order is in the middle of the steps. */
export async function stepsOpen(orderId: string): Promise<boolean> {
    const { data } = await admin.from(TABLE).select("step").eq("order_id", orderId).maybeSingle();
    return isOpen(data?.step as Step | undefined);
}

// ---------------------------------------------------------------------------
// The way
// ---------------------------------------------------------------------------

/** `lead`: what to say first, in the same message. `direct`: they have just sent the address in full. `nudge`: this is the reminder, sent once. */
export interface Go { lead?: string; direct?: boolean; nudge?: boolean }

async function factsOf(x: X, direct = false): Promise<{ f: Facts; twin: TwinFacts | null; need: DepositNeed | null }> {
    const twin = await openTwin(x), ok = !!x.row.order_ok_at, state = x.row.deposit_state;
    const settled = hasMoney(x.o) ? "paid" : state === "proof" || state === "paid" || state === "waived" ? state : null;
    // Looked up only when it decides something.
    const need = twin || !ok || settled ? null : await depositNeed(x.businessId, x.o, x.s);
    return {
        twin, need, f: {
            status: lower(x.o.status), twin: !!twin, orderOk: ok, deposit: settled ?? (need ? "due" : "none"), addressFull: reading(x).complete,
            contactOk: !!x.row.contact_ok_at, time: !!x.row.delivery_time, direct,
        },
    };
}

/** What the customer is asked next, from what is already answered. */
export async function advance(x: X, go: Go = {}): Promise<void> {
    const { f, twin, need } = await factsOf(x, go.direct), first = go.lead;
    const at = { asked_at: now(), ...(go.nudge ? { nudged_at: now() } : {}) };
    switch (nextStep(f)) {
        case "twin": return askTwin(x, twin!, first, go.nudge);
        case "order":
            if (await move(x, { step: "order", ...at })) await send(x, "order", lead(first, SAY.order({ items: await itemsOf(x), due: due(x.o) })), BUTTONS.order);
            return;
        case "deposit": return askForDeposit(x, need!, first, go.nudge);
        case "address": return askAddress(x, first, go.nudge);
        case "contact":
            await fixGovernorate(x.businessId, x.o);
            if (await move(x, { step: "contact", ...at })) await send(x, "contact", lead(first, SAY.contact({ address: addressLine(x.o), phones: phonesOf(x.o).join(" / ") || x.phone })), BUTTONS.contact);
            return;
        case "time":
            if (await move(x, { step: "time", ...at })) await askTime(x, "time", lead(first, SAY.time()));
            return;
        case "finish": return finish(x, f, first);
    }
}

export const askTime = (x: X, step: "time" | "after", text: string) => send(x, step, text, x.s.confirm_steps.times.map((t, i) => ({ id: String(i), title: t })));

/** What is missing in the address. Asked three times: a call settles it. */
export async function askAddress(x: X, first?: string, nudge = false): Promise<void> {
    const missing = missingText(reading(x)), again = x.row.asks > 0;
    if (x.row.asks >= 3 && !nudge) { await toPerson(x, `اتسأل عن العنوان 3 مرات ولسه ناقص: ${missing}. كلّمه وكمّل العنوان.`, lead(first, SAY.addressPerson())); return; }
    if (!(await move(x, { step: "address", asked_at: now(), ...(nudge ? { nudged_at: now() } : { asks: x.row.asks + 1 }) }))) return;
    await tell(x, lead(first, (again ? SAY.addressAgain : SAY.address)({ address: addressLine(x.o), missing })));
    await note(x.o.id, `العنوان ناقص (${missing}): اتطلب من العميل على الواتساب.`);
}

/** The deposit, once: while its transfer is still awaited, only a word that we are waiting for the picture. */
async function askForDeposit(x: X, need: DepositNeed, first?: string, nudge = false): Promise<void> {
    if (x.row.deposit_state === "asked") {
        const { count } = await admin.from("whatsapp_prepay").select("id", { count: "exact", head: true }).eq("order_id", x.o.id).in("status", ["awaiting", "proof"]);
        if (count) {
            if (x.row.step === "deposit" || await move(x, { step: "deposit", asked_at: now(), ...(nudge ? { nudged_at: now() } : {}) })) await tell(x, lead(first, SAY.depositWait()), 10);
            return;
        }
    }
    // They have sent it already: a moderator had asked for it by hand, or the system had before the steps began.
    const sent = await takeSentDeposit(x.businessId, x.o, x.phone, need.amount);
    if (sent) {
        if (await move(x, { deposit_state: "proof", deposit_reason: need.reason, deposit_amount: sent })) await advance(x, { lead: lead(first, SAY.depositSeen()) });
        return;
    }
    if (!(await move(x, { step: "deposit", asked_at: now(), deposit_state: "asked", deposit_reason: need.reason, deposit_amount: need.amount, explained_at: null }))) return;
    await startDeposit(x.businessId, x.o.id, x.phone, need, first);
    await note(x.o.id, `محتاج ديبوزت ${need.amount} جنيه قبل ما يتأكد: ${needWhy(need)}. اتطلب من العميل على الواتساب.`);
}

// ---------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------

/** What only a person can settle before this order is confirmed, in the words the moderator reads. */
async function gateOf(x: X): Promise<string[]> {
    const out: string[] = [], loose = (x.o.order_items || []).filter(i => !i.variant_id);
    if (loose.length) out.push(`منتج مش متربط بالمخزن${loose.some(i => i.unmapped_name) ? ` (${cut(loose.map(i => i.unmapped_name).filter(Boolean).join("، "), 90)})` : ""}`);
    if ((x.o.tags || []).includes("total-mismatch")) out.push("إجمالي الأوردر مش مظبوط مع المنتجات والشحن");
    const others = (await customerOrders(x.businessId, [x.o.customer_info?.phone, x.o.customer_info?.phone2], x.o.id))
        .filter(o => ["waiting", "pending", "processing", "prepared"].includes(o.status) && !(x.row.twin_answer === "keep" && o.id === x.row.twin_of));
    if (others.length) {
        const { data: kept } = await admin.from(TABLE).select("order_id").eq("twin_of", x.o.id).eq("twin_answer", "keep");
        const left = others.filter(o => !(kept || []).some(k => k.order_id === o.id));
        if (left.length) out.push(`عنده أوردر تاني مفتوح (#${left[0].ref})`);
    }
    const shipping = await shippingNote(x.businessId, x.o);
    if (shipping) out.push(shipping);
    // Money paid ahead answers for how they take their parcels, and for a dear order.
    const hit = await exceptionsHit(x.businessId, x.o.id, x.s.auto_confirm_rule, x.row.deposit_state === "paid" || hasMoney(x.o) ? ["delivery_rate", "total"] : []);
    if (hit.length) out.push(`من الاستثناءات بتاعتكم: ${hit.join("، ")}`);
    // Written on the order by hand and in no treasury yet: whoever confirms it is asked where the money went.
    if (hasMoney(x.o)) {
        const { data } = await admin.from("transactions").select("amount").eq("business_id", x.businessId).eq("order_id", x.o.id).eq("type", "revenue");
        const left = Number(x.o.paid_amount) - (data || []).reduce((s, t) => s + (Number(t.amount) || 0), 0);
        if (data && left > 1) out.push(`${egp(left)} متسجلة على الأوردر ولسه مادخلتش خزنة: أكّده من هنا واختار الخزنة`);
    }
    return out;
}

/** All answered: confirmed, or left to a moderator with the reason. */
async function finish(x: X, f: Facts, first?: string): Promise<void> {
    const time = x.row.delivery_time, late = !!f.direct && !time;
    const how = `${late ? "بعت العنوان الكامل" : "كمّل خطوات التأكيد"}${time ? ` (الميعاد: ${time})` : ""}`;
    const review = async (why: string) => {
        if (!(await move(x, { step: "review", result: "review", asked_at: now() }))) return;
        await note(x.o.id, `العميل ${how} على الواتساب، ومحتاج مودريتور: ${why}`);
        await tell(x, lead(first, SAY.review()));
        await other(x);
    };
    const gate = await gateOf(x);
    switch (ending({ ...f, gate })) {
        case "review": return review(`${gate.join("، ")}${f.deposit === "proof" ? "، وصورة الديبوزت مستنية المراجعة" : ""}`);
        case "money":
            if (!(await move(x, { step: "review", result: "deposit", asked_at: now() }))) return;
            await note(x.o.id, `العميل ${how} وبعت صورة الديبوزت: راجعها من «تحويلات للمراجعة»، وأول ما تأكدها الأوردر هيتأكد لوحده.`);
            await tell(x, lead(first, SAY.money()));
            return;
    }
    // The row before the order: once the order leaves Waiting, the database closes a row that is still open.
    if (!(await move(x, { step: late ? "after" : "done", result: "confirmed", done_at: now(), asked_at: now(), nudged_at: null }))) return;
    const r = await moveToPending(x.businessId, x.o.id, x.phone, `العميل ${how} على الواتساب`);
    if (r !== "confirmed" && r !== "gone") return review(r.refused);
    x.o.status = "Pending";
    if (r === "gone") { // somebody was faster: confirmed all the same, or not ours to answer any more
        await reload(x);
        if (waiting(x.o) || !editable(x.o)) return;
    }
    // The address they have just sent is in it: «ضفنا العنوان» would say it twice.
    const text = lead(f.direct ? undefined : first, SAY.confirmed({ address: addressLine(x.o), time, days: daysOf(x), noOpening: await noInspectionLine(x.businessId) }));
    if (late) await askTime(x, "after", lead(text, SAY.askTimeAfter()));
    else await done(x, text);
}

const OFFERED = /^(carousel|offered [1-9])/;
/** A good end. The other order they want as well goes on from here; else the offer, with what there is to say at its top (one message). */
export async function done(x: X, text: string): Promise<void> {
    const y = await theOther(x);
    if (y) {
        if (text) await tell(x, text);
        await advance(y, { lead: SAY.other({ items: await itemsOf(y, 200) }) });
        return;
    }
    let offered = "";
    try { offered = await offerUpsell(x.businessId, x.o.id, x.phone, text || undefined); } catch (e) { console.error("whatsapp upsell", e); }
    if (text && !OFFERED.test(offered)) await tell(x, text);
}
async function other(x: X): Promise<void> {
    const y = await theOther(x);
    if (y) await advance(y, { lead: SAY.other({ items: await itemsOf(y, 200) }) });
}

/** The second of two orders they want, when its own steps are still ahead. The same place and number are not asked twice. */
async function theOther(x: X): Promise<X | null> {
    if (x.row.twin_answer !== "keep" || !x.row.twin_of) return null;
    const at = await load(x.businessId, x.row.twin_of);
    if (!at?.row || !waiting(at.o) || !["order", "twin", "address", "contact", "time"].includes(at.row.step)) return null;
    const y: X = { ...x, row: at.row, o: at.o }, place = (o: StepOrder) => plain(`${o.customer_info?.address} ${o.customer_info?.governorate}`);
    if (x.row.contact_ok_at && place(x.o) === place(y.o)) {
        if (!(await move(y, { contact_ok_at: now(), delivery_time: x.row.delivery_time }))) return null;
        if (y.row.delivery_time) await saveTime(y, y.row.delivery_time);
    }
    return y;
}

/** The time that suits them, in the order's notes (the courier's label and sheet print them). */
export async function saveTime(x: X, time: string): Promise<void> {
    x.o.notes = withLine(x.o.notes, TIME_LINE, time);
    if (editable(x.o)) await admin.from("orders").update({ notes: x.o.notes }).eq("id", x.o.id);
}

/** Where a confirmed order stands; the time is asked for when it was never given. */
export async function standing(x: X, first?: string): Promise<void> {
    const time = x.row.delivery_time || timeSaid(x.o), text = lead(first, SAY.standing({ address: addressLine(x.o), time }));
    if (time || !editable(x.o)) { await tell(x, text, first ? 0 : 5); return; }
    if (x.row.step === "after" && since(x.row.asked_at) < MIN) return;
    if (await move(x, { step: "after", asked_at: now(), result: x.row.result || "confirmed" })) await askTime(x, "after", lead(text, SAY.askTimeAfter()));
}

/**
 * A moderator confirmed it by hand (the queue's event «confirmed»), and the customer wrote today: what is left of the
 * steps is the time; once it is known, the offer. `told`: a message about it went out already.
 */
export async function onConfirmed(businessId: string, orderId: string, told: boolean): Promise<string> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = await load(businessId, orderId);
    if (!at || lower(at.o.status) !== "pending") return "not pending";
    if (at.row && isOpen(at.row.step) && at.row.step !== "after") return `open: ${at.row.step}`;
    const phone = at.row?.customer_phone || phonesIn(String(at.o.customer_info?.phone || ""))[0];
    if (!phone || !(await windowOpen(businessId, phone))) return "window closed";
    const x = at.row ? { businessId, s, phone, row: at.row, o: at.o } : await open(businessId, s, phone, at.o, { step: "done", result: "confirmed", done_at: now() });
    if (!x) return "no row";
    const text = told ? undefined : SAY.confirmedByUs(), time = x.row.delivery_time || timeSaid(x.o) || timeInside(x.o.notes);
    if (time) {
        if (!x.row.delivery_time && await move(x, { delivery_time: time })) await saveTime(x, time);
        await done(x, text || "");
        return "done";
    }
    if (x.row.step !== "after" && await move(x, { step: "after", result: "confirmed", asked_at: now(), nudged_at: null })) await askTime(x, "after", lead(text, SAY.askTimeAfter()));
    return "time";
}

/** They have seen the order as it stands now: the same products and the same money as in one of our messages about it. */
async function seenAsIs(x: X): Promise<boolean> {
    const { data } = await admin.from("whatsapp_messages").select("body").eq("business_id", x.businessId).eq("order_id", x.o.id).eq("direction", "out").not("type", "in", "(note,ack)")
        .order("sent_at", { ascending: false }).limit(40);
    const items = await itemsOf(x), money = [egp(due(x.o)), `${due(x.o)} جنيه`];
    return (data || []).some(m => m.body?.includes(items) && money.some(t => m.body.includes(t)));
}

/**
 * «كمّل التأكيد من هنا»: a moderator settled what had stopped the steps (what the customer wanted changed is changed, or
 * their question is answered) and gives the order back: they are asked whatever is still open, and first about the order
 * itself when it is not the one they said yes to. The words say why not.
 */
export async function goOn(businessId: string, orderId: string): Promise<string | null> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = await load(businessId, orderId);
    if (!stepsOn(s)) return "خطوات التأكيد مقفولة من خريطة التأكيد.";
    if (!at || !waiting(at.o)) return "الأوردر ده مابقاش في الانتظار. حدّث الصفحة.";
    const phone = at.row?.customer_phone || phonesIn(String(at.o.customer_info?.phone || ""))[0];
    if (!phone) return "الأوردر ده من غير رقم موبايل صح.";
    if (!(await windowOpen(businessId, phone))) return "العميل ماكتبلناش في آخر 24 ساعة، فواتساب مش هيوصّله السؤال. كلّمه تليفون.";
    const x = at.row ? { businessId, s, phone, row: at.row, o: at.o } : await open(businessId, s, phone, at.o, { step: "person" });
    if (!x) return "حصل خطأ، جرّب تاني.";
    const agreed = !!x.row.order_ok_at && await seenAsIs(x);
    // Back to the way with nothing left of what had stopped it; what they had already agreed to stays.
    if (!(await move(x, { step: "person", ...(agreed ? {} : { order_ok_at: null }), said: null, said_at: null, asks: 0, nudged_at: null, back_to: null, resume_at: null, result: null, done_at: null }))) return "العميل بيكتب دلوقتي: حدّث الصفحة وشوف كلامه.";
    await note(orderId, "رجع لخطوات التأكيد على الواتساب: السيستم بيكمّل معاه.");
    await advance(x, { lead: SAY.goOn() });
    return null;
}

// ---------------------------------------------------------------------------
// Two orders
// ---------------------------------------------------------------------------

async function openTwin(x: X): Promise<TwinFacts | null> {
    if (!x.s.duplicates.enabled || x.row.twin_answer) return null;
    const known = x.row.twin_of ? await twinFacts(x.businessId, x.o.id, x.row.twin_of) : null;
    if (known) return known;
    const t = await findTwin(x.businessId, x.o);
    if (!t) return null;
    const facts = await twinFacts(x.businessId, x.o.id, t.id);
    if (!facts || !(await move(x, { twin_of: t.id }))) return null;
    return facts;
}

async function askTwin(x: X, f: TwinFacts, first?: string, nudge = false): Promise<void> {
    // Two answers in a week and yet another order: a person sorts them out.
    const { count } = await admin.from(TABLE).select("order_id", { count: "exact", head: true }).eq("business_id", x.businessId).eq("customer_phone", x.phone)
        .in("twin_answer", ["merge", "cancel_one", "keep"]).gte("updated_at", new Date(Date.now() - 7 * DAY).toISOString());
    if ((count || 0) >= 2) { await toPerson(x, "العميل عنده أكتر من أوردرين مفتوحين: كلّمه ورتّبهم معاه.", lead(first, SAY.twinMany()), { twin_answer: "person" }); return; }
    if (!(await move(x, { step: "twin", asked_at: now(), ...(nudge ? { nudged_at: now() } : {}) }))) return;
    await send(x, "twin", lead(first, await twinText(x.businessId, f, firstName(x.o as unknown as OrderRow))), f.kind === "open"
        ? [{ id: "merge", title: TWIN_MERGE_BUTTON }, { id: "one", title: TWIN_ONE_BUTTON }, { id: "none", title: TWIN_NONE_BUTTON }]
        : [{ id: "keep", title: TWIN_KEEP_BUTTON }, { id: "second", title: TWIN_DROP_NEW_BUTTON }]);
}

/** The buttons of the template, which come back as their own words. */
export const TWIN_TAPPED: Record<string, TwinSay> = Object.fromEntries(([[TWIN_MERGE_BUTTON, "merge"], [TWIN_ONE_BUTTON, "one"], [TWIN_NONE_BUTTON, "none"], [TWIN_KEEP_BUTTON, "keep"], [TWIN_DROP_NEW_BUTTON, "second"]] as const).map(([t, a]) => [plain(t), a]));
export const TWIN_DONE: Record<string, string> = { merge: "دمجناهم", cancel_one: "لغينا واحد منهم", keep: "قلناله هنبعت الاتنين" };
const MERGE_WHY: Record<string, string> = { status: "حالة واحد منهم اتغيرت", money: "فيه فلوس مدفوعة على واحد منهم", unmapped: "فيه منتج مش متربط", mismatch: "إجمالي واحد منهم مش مظبوط" };

/** What they want done with their two orders. */
export async function answerTwin(x: X, wants: TwinSay): Promise<void> {
    const f = x.row.twin_of ? await twinFacts(x.businessId, x.o.id, x.row.twin_of) : null;
    if (!f) { // the other one was cancelled or delivered meanwhile
        if (await move(x, { twin_of: null })) await advance(x);
        return;
    }
    const mate = f.first.id === x.o.id ? f.second : f.first, name = (o: { id: string }) => (o.id === f.first.id ? "الأول" : "التاني");
    const person = { twin_answer: "person" as const };

    if (wants === "merge" && f.kind === "open") {
        const keep = lower(f.first.status) !== "pending" && lower(f.second.status) === "pending" ? f.second : f.first;
        const drop = keep.id === f.first.id ? f.second : f.first;
        if (!(await move(x, { twin_answer: "merge" }))) return;
        await betterAddress(x.businessId, keep, drop, x.s);
        const { data, error } = await admin.rpc("merge_orders", { p_keep: keep.id, p_drop: drop.id, p_by: "whatsapp-auto" });
        const r = data as { ok: boolean; error?: string } | null;
        if (error || !r?.ok) {
            await note(mate.id, `العميل عايز يدمجه مع الأوردر #${ref(x.o)}: ادمجهم وأكّد معاه.`);
            await toPerson(x, `العميل عايز يدمج الأوردر ده مع #${ref(mate)} في شحنة واحدة، والسيستم ماقدرش (${MERGE_WHY[r?.error || ""] || "خطأ"}): ادمجهم وأكّد معاه.`, SAY.twinMergeLate(), person);
            return;
        }
        return survive(x, keep.id, SAY.twinMerged(), "merged");
    }
    if (wants === "merge") { // one of them is packed or out: too late to put them together
        if (since(x.row.asked_at) >= MIN) await askTwin(x, f, SAY.twinTooLate());
        return;
    }
    if (wants === "keep") {
        if (!(await move(x, { twin_answer: "keep", order_ok_at: x.row.order_ok_at || now() }))) return;
        // They want both: the other is not asked «كده تمام؟» again.
        if (f.kind === "open" && lower(mate.status) === "waiting") await open(x.businessId, x.s, x.phone, mate as unknown as StepOrder, { order_ok_at: now(), twin_of: null });
        return advance(x, { lead: SAY.twinBoth() });
    }
    if (wants === "one") {
        const both = lower(f.first.status) === lower(f.second.status);
        // The same products twice: whichever goes, it is the same to them. The confirmed one stays.
        if (f.same || f.kind === "out") return drop(both || lower(f.first.status) === "pending" || f.kind === "out" ? "second" : "first");
        if (!(await move(x, { step: "twin_pick", asked_at: now() }))) return;
        await send(x, "twin_pick", SAY.twinPick({ first: f.values.twin1!, firstDue: f.values.twin1_due!, second: f.values.twin2!, secondDue: f.values.twin2_due! }),
            [{ id: "first", title: "الغي الأول" }, { id: "second", title: "الغي التاني" }, { id: "none", title: TWIN_NONE_BUTTON }]);
        return;
    }
    if (wants === "none") {
        const targets = f.kind === "out" ? [f.second] : [f.first, f.second];
        if (!(await mayCancel(x, targets))) return;
        if (!(await move(x, { twin_answer: "cancel_both", step: "done", result: "cancelled", done_at: now() }))) return;
        const gone: boolean[] = [];
        for (const t of targets) { gone.push(await cancelOrder(x.businessId, t.id, x.phone, "other", "العميل لغى الطلبين من الواتساب", ["waiting", "pending"])); await closeTransfers(t.id); }
        if (gone.some(g => !g)) await note(mate.id, "العميل عايز يلغي الطلبين: السيستم ماقدرش يلغي ده لوحده، كلّمه.");
        await askCancelReason(x.businessId, x.phone, x.o.id, SAY.twinNone(), true);
        return;
    }
    return drop(wants);

    async function drop(which: "first" | "second"): Promise<void> {
        const gone = f![which], stays = which === "first" ? f!.second : f!.first;
        // Only the new one is wanted, and the other is with the courier: nobody but a person can stop it.
        if (f!.kind === "out" && which === "first") {
            await toPerson(x, `العميل عايز الطلب الجديد بس، ومش عايز القديم #${ref(gone)} اللي اتشحن: كلّمه، ولو مصمم وقّف القديم مع شركة الشحن.`, SAY.twinOldOut(), person);
            return;
        }
        if (!(await mayCancel(x, [gone]))) return;
        if (!(await move(x, { twin_answer: "cancel_one" }))) return;
        await betterAddress(x.businessId, stays, gone, x.s);
        if (!(await cancelOrder(x.businessId, gone.id, x.phone, "duplicate", `العميل عنده أوردر تاني #${ref(stays)} ولغى ده من الواتساب`, ["waiting", "pending"]))) {
            await toPerson(x, `العميل عايز يلغي الطلب ${name(gone)} (#${ref(gone)}) ويسيب #${ref(stays)}: السيستم ماقدرش يلغيه لوحده.`, SAY.twinDropLate(), person);
            return;
        }
        await closeTransfers(gone.id);
        return survive(x, stays.id, f!.kind === "out" ? SAY.twinDroppedNew() : SAY.twinDropped({ which: name(gone) }), "cancelled_twin");
    }
}

/** Settings → «إلغاء الطلب» may leave cancelling to a person, always or for some orders; and money that was paid is theirs to give back. */
async function mayCancel(x: X, targets: { id: string; paid_amount?: number | null }[]): Promise<boolean> {
    for (const t of targets) {
        const paid = Number(t.paid_amount) > 0;
        if (!paid && x.s.auto_cancel && !(await orderExcepted(x.businessId, t.id, x.s.auto_cancel_rule))) continue;
        await toPerson(x, `العميل عايز يلغي من طلبيه الاتنين على الواتساب: كلّمه قبل ما تلغي (${paid ? `فيه مبلغ مدفوع على #${ref(t)}` : "من الاستثناءات اللي مابتتلغيش لوحدها"}).`, SAY.cancelPerson(), { twin_answer: "person" });
        return false;
    }
    return true;
}

/** The order that stays takes the other's address when that is the one good enough to deliver to (the same governorate only: its shipping is the same). */
async function betterAddress(businessId: string, keep: { id: string; customer_info: unknown }, gone: { customer_info: unknown }, s: WhatsAppSettings): Promise<void> {
    const a = (keep.customer_info || {}) as Info, b = (gone.customer_info || {}) as Info;
    if (!b.address || a.governorate !== b.governorate) return;
    const full = (i: Info) => readAddress(i.address, { rule: s.address_check, governorate: i.governorate }).complete;
    if (!full(a) && full(b)) await admin.rpc("order_info_patch", { p_order: keep.id, p_patch: { address: b.address, address_original: a.address_original ?? a.address ?? null }, p_old_address: a.address ?? null });
}

/** After merging or cancelling one: on with the order that stays. */
async function survive(x: X, id: string, text: string, result: string): Promise<void> {
    let y = x;
    if (id !== x.o.id) {
        await move(x, { step: "done", result, done_at: now() });
        const at = await load(x.businessId, id);
        if (!at) return;
        const kept = waiting(at.o) ? await open(x.businessId, x.s, x.phone, at.o, { order_ok_at: now() })
            : at.row ? { ...x, o: at.o, row: at.row } : await open(x.businessId, x.s, x.phone, at.o, { step: "done", result: "confirmed", done_at: now() });
        if (!kept) return;
        y = kept;
    } else {
        const at = await load(x.businessId, id);
        if (!at || !(await move(x, { order_ok_at: x.row.order_ok_at || now() }))) return;
        y.o = at.o;
    }
    const first = result === "merged" ? SAY.twinSum({ text, items: await itemsOf(y), due: due(y.o) }) : text;
    if (waiting(y.o)) return advance(y, { lead: first });
    // Confirmed before: only the time may be left. On its way: nothing.
    if (alive(y.o) && editable(y.o)) return standing(y, first);
    await tell(y, first);
}

// ---------------------------------------------------------------------------
// The first message (order-messages.ts sends it)
// ---------------------------------------------------------------------------

export interface FirstPlan { templates: string[]; twin: TwinFacts | null; twinOf: string | null }

/** Which message a new order starts with: the two orders, the address, or the order itself. Null: the steps are off. */
export async function planFirst(businessId: string, o: Pick<OrderRow, "id" | "customer_info">, s: WhatsAppSettings): Promise<FirstPlan | null> {
    if (!stepsOn(s)) return null;
    const info = (o.customer_info || {}) as Info;
    const t = s.duplicates.enabled ? await findTwin(businessId, o) : null;
    const twin = t && await twinFacts(businessId, o.id, t.id);
    const incomplete = s.address_check.enabled && !readAddress(info.address, { rule: s.address_check, governorate: info.governorate }).complete;
    return { twin, twinOf: twin ? t!.id : null, templates: [...(twin ? [twin.kind === "open" ? TWIN_TEMPLATE : TWIN_OUT_TEMPLATE] : []), incomplete ? ADDRESS_TEMPLATE : STEPS_TEMPLATE] };
}

/**
 * Before a message about two orders goes out: false when the other order's message asked about them today (a form sent
 * twice queues both at the same second), or will after its first answer (its template not approved yet).
 */
export async function claimTwin(businessId: string, orderId: string, phone: string, twinOf: string): Promise<boolean> {
    const { data: mine, error } = await admin.from(TABLE).upsert({ order_id: orderId, business_id: businessId, customer_phone: phone, step: "twin", twin_of: twinOf, twin_answer: null, asked_at: now(), updated_at: now() }, { onConflict: "order_id" }).select("created_at").single();
    if (error || !mine) return true;
    const { data: mate } = await admin.from(TABLE).select("step, twin_of, twin_answer, asked_at, created_at").eq("order_id", twinOf).maybeSingle();
    if (!mate || mate.twin_of !== orderId || mate.twin_answer || !isOpen(mate.step as Step) || since(mate.asked_at) > 12 * HOUR) return true;
    const later = Date.parse(mine.created_at) - Date.parse(mate.created_at) || (orderId > twinOf ? 1 : -1);
    if (later < 0) return true;
    await admin.from(TABLE).delete().eq("order_id", orderId);
    await note(orderId, `العميل ليه أوردر تاني #${twinOf.slice(0, 8).toUpperCase()}: اتبعتله سؤال واحد عن الاتنين على الواتساب.`);
    return false;
}

/** The first message is out (`template`): the steps start from it, whatever was answered before. */
export async function recordFirst(businessId: string, orderId: string, phone: string, template: string, plan: FirstPlan): Promise<void> {
    const asksTwin = template === TWIN_TEMPLATE || template === TWIN_OUT_TEMPLATE;
    const step: Step = asksTwin ? "twin" : template === ADDRESS_TEMPLATE ? "address" : "order";
    const { error } = await admin.from(TABLE).upsert({
        order_id: orderId, business_id: businessId, customer_phone: phone, ...FRESH, step, first_message: template, asked_at: now(), asks: step === "address" ? 1 : 0,
        ...(plan.twinOf ? { twin_of: plan.twinOf, twin_answer: null } : {}), updated_at: now(),
    }, { onConflict: "order_id" });
    if (error) console.error("confirm flow", error.message);
}

// ---------------------------------------------------------------------------
// The deposit's own ways in (prepay.ts, the order's card, the AI salesperson)
// ---------------------------------------------------------------------------

const settingsOf = async (businessId: string) => whatsappSettingsOf((await businessOf(businessId))?.theme_config);
const askedNow = (need: DepositNeed) => ({ step: "deposit" as const, asked_at: now(), deposit_state: "asked" as const, deposit_reason: need.reason, deposit_amount: need.amount, explained_at: null });

/** An order agreed on in the chat (the AI salesperson) that waits only for its deposit: once paid, the time is asked and it is confirmed. */
export async function onlyDeposit(businessId: string, orderId: string, phone: string, need: DepositNeed): Promise<void> {
    const s = await settingsOf(businessId), at = stepsOn(s) ? await load(businessId, orderId) : null;
    if (at) await open(businessId, s, phone, at.o, { ...askedNow(need), order_ok_at: now(), contact_ok_at: now() });
    await startDeposit(businessId, orderId, phone, need);
}

/** A moderator asks for the deposit from the order's card, while it is Waiting; the steps go on from it. False: the message did not go out. */
export async function askDeposit(businessId: string, orderId: string, need: DepositNeed): Promise<boolean> {
    const s = await settingsOf(businessId), at = await load(businessId, orderId);
    const phone = at?.row?.customer_phone || phonesIn(String(at?.o.customer_info?.phone || ""))[0];
    if (!at || !waiting(at.o) || !phone || !(await startDeposit(businessId, orderId, phone, need))) return false;
    if (stepsOn(s)) await open(businessId, s, phone, at.o, askedNow(need));
    return true;
}

/**
 * The screenshot of the deposit arrived (it waits for a moderator), or a moderator saw the money, or did not find it.
 * «recorded»: written down by a moderator who confirms the order now; «seen»: it arrived while one of us is talking to
 * them. Nothing is said or asked after those two. False: the order is not in the steps.
 */
export async function depositMoved(businessId: string, orderId: string, state: "proof" | "seen" | "paid" | "asked" | "recorded", text = ""): Promise<boolean> {
    const at = await load(businessId, orderId);
    if (!at?.row || cancelled(at.o) || !waiting(at.o)) return false;
    const x: X = { businessId, s: await settingsOf(businessId), phone: at.row.customer_phone, row: at.row, o: at.o };
    if (state === "recorded" || state === "seen") return move(x, { deposit_state: state === "seen" ? "proof" : "paid" });
    if (!stepsOn(x.s)) return false;
    if (!(await move(x, { deposit_state: state === "asked" ? null : state }))) return false;
    // A person is on it for something else they asked for, or it is put off: the money alone does not confirm it.
    if (state !== "asked" && (x.row.step === "later" || (x.row.step === "person" && (x.row.said || x.row.twin_answer === "person")))) { await tell(x, text); return true; }
    // The deposit read again, the question that was open asked again, or confirmed when all was answered before the money was seen.
    await advance(x, { lead: text });
    return true;
}
