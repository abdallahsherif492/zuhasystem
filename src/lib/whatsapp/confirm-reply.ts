import { admin, noInspectionLine } from "@/lib/whatsapp/server";
import { runReplyFlows } from "@/lib/whatsapp/flows";
import { closeTransfers } from "@/lib/whatsapp/prepay";
import { tappedButtonId } from "@/lib/whatsapp/chats";
import { tellMember } from "@/lib/whatsapp/team-alerts";
import { askedToConfirm, depositNeed, note, orderAskedAbout, plain, type Incoming } from "@/lib/whatsapp/confirm-core";
import { actOn, EARLIER, isOpen, NEAR_DAYS, type Step } from "@/lib/whatsapp/confirm-map";
import { BUTTONS, egp, lead, LISTS, payTo, SAY } from "@/lib/whatsapp/confirm-texts";
import { ANY_TIME, isEdit, timeInside, understand, wantsMore, type Said } from "@/lib/whatsapp/confirm-words";
import { twinSay, type TwinSay } from "@/lib/whatsapp/twin-say";
import { cairoWhen, customerOrders } from "@/lib/whatsapp/twins";
import { mergeAddress, missingText, phonesIn, readAddressMessage } from "@/lib/orders/address-message";
import { fixGovernorate } from "@/lib/orders/governorate-fix";
import { askFee, feeAnswer, keepPulled, reopen, wantsCancel } from "@/lib/whatsapp/cancel-flow";
import { advance, answerTwin, askAddress, askTime, done, saveTime, standing, TWIN_DONE, TWIN_TAPPED } from "@/lib/whatsapp/confirm-flow";
import type { WhatsAppSettings } from "@/lib/whatsapp/settings";
import {
    ack, addressLine, alive, cairoAt, cairoToday, cancelled, cut, DAY, dayName, daysFrom, daysOf, due, editable, flag, FRESH, hasMoney, HOUR, itemsOf, load, lower, MIN, move, namesOf, now, open,
    PHONE_LINE, phonesOf, plusDays, reading, rule, send, since, TABLE, teamWrote, tell, timeSaid, toPerson, waiting, withLine, type X,
} from "@/lib/whatsapp/confirm-row";

/**
 * What a customer's message does to their order's confirmation. Their words get one meaning (confirm-words.ts, rules and
 * no AI), the map says what that does at the step they stand at (actOn, confirm-map.ts), and this file does it. Nothing
 * they write is met with silence by accident: what only a person can answer is kept on the order's card, and they are
 * told that it arrived.
 */

const TAP = /^cf:(\w+):(\w+):([0-9a-f-]{36})$/;
interface Tap { step: Step; answer: string; orderId: string }
const idOf = (payload: unknown) => (payload as { interactive?: { list_reply?: { id?: string } } } | null)?.interactive?.list_reply?.id || tappedButtonId(payload);
/** A button or a row of ours, which names its question and its order. */
function tapOf(payload: unknown): Tap | null {
    const m = TAP.exec(idOf(payload));
    return m && { step: m[1] as Step, answer: m[2], orderId: m[3] };
}

/** What a button says, as if they had written it. */
function saidBy(tap: Tap, title: string): Said {
    const today = cairoToday();
    switch (tap.step) {
        case "time": case "after": return { kind: "time", time: title || ANY_TIME };
        case "later": return { kind: "later", day: tap.answer === "m1" ? monthStart(today) : plusDays(today, Number(tap.answer.slice(1)) || 1) };
        case "cancel": return tap.answer === "no" ? { kind: "keep" } : tap.answer === "later" ? { kind: "later" } : { kind: "cancel", sure: true };
        case "deposit": return tap.answer === "no" ? { kind: "cancel", sure: true } : { kind: "yes" };
        default: return { kind: tap.answer === "yes" ? "yes" : tap.answer === "edit" ? "edit" : "other" };
    }
}
const monthStart = (today: string) => { const [y, m] = today.split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };

/**
 * The order a message is about: the button's, the message they replied to, the newest question of ours that is open,
 * else the last order we wrote to them about. One whose confirmation went out before the steps were on starts them here.
 */
async function find(businessId: string, m: Incoming, s: WhatsAppSettings, said: Said, tapped?: string): Promise<X | null> {
    let id: string | null = tapped || null;
    if (!id && m.context_id) {
        const { data } = await admin.from("whatsapp_messages").select("order_id").eq("wa_message_id", m.context_id).eq("business_id", businessId).limit(1).maybeSingle();
        id = data?.order_id ?? null;
    }
    if (!id) {
        const { data } = await admin.from(TABLE).select("order_id").eq("business_id", businessId).eq("customer_phone", m.customer_phone).not("step", "in", "(review,person,done)")
            .or(`asked_at.gte.${new Date(Date.now() - 7 * DAY).toISOString()},step.eq.later`).order("asked_at", { ascending: false }).limit(5);
        for (const r of data || []) {
            const { data: o } = await admin.from("orders").select("status").eq("id", r.order_id).maybeSingle();
            if (o && alive(o)) { id = r.order_id; break; }
        }
    }
    id ??= await orderAskedAbout(businessId, m.customer_phone, null);
    const at = id ? await load(businessId, id) : null;
    if (!at) return null;
    const { o, row } = at;
    if (row) {
        const x: X = { businessId, s, phone: m.customer_phone, row, o };
        // Put back to Waiting by the team after it was over: from the start. (Not in the moment between the row's end and the order's.)
        if (row.step === "done" && waiting(o) && since(row.updated_at) > MIN && !(await move(x, { ...FRESH, step: "order" }))) return null;
        return x;
    }
    if (waiting(o) && (said.kind === "cancel" || await askedToConfirm(o.id))) return open(businessId, s, m.customer_phone, o, { step: "order" });
    // Never in the steps: only what still means something there.
    const late = cancelled(o) ? ["yes", "keep", "cancel"] : alive(o) ? ["cancel"] : [];
    return late.includes(said.kind) ? open(businessId, s, m.customer_phone, o, { step: "done" }) : null;
}

/**
 * A customer's message, as part of the confirmation. True: dealt with. False: it is not about it; the rest of
 * auto-confirm.ts, the rules and the team take it.
 */
export async function flowReply(businessId: string, m: Incoming, s: WhatsAppSettings): Promise<boolean> {
    const tap = tapOf(m.payload), typed = !tap && (!m.type || m.type === "text"), button = !!tap || m.type === "button", title = String(m.body || "").trim();
    // A button of the offer, or of paying ahead with a discount: not a question of the confirmation.
    if (!tap && (/^(upsell|prepay|cancel|wh):/.test(idOf(m.payload)) || (m.type === "button" && /انستا|محفظ/.test(title)))) return false;
    let said = tap ? saidBy(tap, title) : understand(m.body, { type: m.type });
    if (said.kind === "auto") return true; // their own shop's greeting: two machines would talk for ever
    const x = await find(businessId, m, s, said, tap?.orderId);
    if (!x) return false;
    // Read again, now that the question they were asked and their products are known.
    if (!tap) said = /^تاكيد كاش/.test(plain(m.body)) ? { kind: "yes" } : understand(m.body, { step: x.row.step, names: namesOf(x.o), type: m.type });
    const step = x.row.step, yes = said.kind === "yes";

    // -- Where the parcel is comes first ------------------------------------

    if (cancelled(x.o)) {
        // «تمام» under «تم إلغاء طلبك» is only manners. «تأكيد», «خليه», or a button of an older question wants it back.
        if (said.kind === "keep" || (button && (yes || said.kind === "time")) || (yes && /(^| )ا?اكد|تاكيد/.test(plain(m.body)))) return reopen(x, "late");
        if (said.kind !== "cancel") return false;
        // Merged, or one of two: the order that is left is the one they mean. Asked about, never cancelled at once.
        const left = (await customerOrders(businessId, [x.phone])).find(o => STOPPABLE.includes(o.status)), at = left && await load(businessId, left.id);
        const y = at && (at.row ? { ...x, row: at.row, o: at.o } : await open(businessId, s, x.phone, at.o, { step: waiting(at.o) ? "order" : "done" }));
        if (y) return cancelling(y, m, { ...said, sure: false }, null);
        await tell(x, SAY.cancelledBefore(), 60);
        return true;
    }
    if (step === "fee") return feeStep(x, m, said, tap);
    if (step === "pull") {
        if (said.kind === "keep" || (button && yes)) return keepPulled(x);
        if (said.kind === "thanks") return true;
        if (actOn(step, said.kind) === "team") { await flag(x, m); await ack(x); return true; }
        await tell(x, SAY.pullWait(), 10);
        return true;
    }
    if (step === "cancel" && (said.kind === "keep" || (button && yes))) { await kept(x); return true; }
    if (!editable(x.o)) {
        // With the courier: the buttons of the shipping messages, and what is said about the delivery, are the shipping team's.
        if (said.kind !== "cancel" || (!tap && m.type === "button")) return false;
        return cancelling(x, m, said, tap);
    }

    // -- One of the team is talking to them ----------------------------------

    // «تمام ماشي» to a moderator's «ألغيهولك وتطلبه لما تجهز؟» is theirs to read, not an answer to our question. What we
    // had asked for in so many words is still taken; and the buttons are always ours.
    const talking = typed ? await teamWrote(businessId, x.phone) : null;
    if (talking) {
        if (said.kind === "cancel" && said.sure && talking.ago > 2 * HOUR) return cancelling(x, m, said, tap);
        const theirs = /عنوان/.test(plain(talking.body)), asked = theirs || ["address", "contact", "edit"].includes(step);
        // «زي ما هو» is the address only when the moderator was asking about it.
        if (asked && await takePhone(x, m) || await takeAddress(x, m, asked, theirs)) return true;
        if ((step === "time" || step === "after") && said.kind === "time") { await takeTime(x, timeText(said)); return true; }
        if (waiting(x.o)) await flag(x, m);
        return ["yes", "keep", "edit", "cancel", "thanks"].includes(said.kind);
    }

    // -- Two orders ----------------------------------------------------------

    if (await aboutTwins(x, m, said, tap)) return true;

    // -- A button of an earlier question -------------------------------------

    const about: Step | null = tap?.step ?? (m.type === "button" && (yes || said.kind === "edit") ? "order" : null);
    if (about && yes && about !== step && waiting(x.o)) {
        if (about === "order" && !x.row.order_ok_at && !(await move(x, { order_ok_at: now() }))) return true;
        // The question that is open now is asked again, if that was a while ago.
        if (["contact", "time", "address", "edit", "deposit"].includes(step)) { if (since(x.row.asked_at) > 2 * MIN) await again(x); return true; }
        // They had put it off, and want it now.
        if (step === "later") { if (await move(x, { step: "order", resume_at: null })) await advance(x); return true; }
    }
    // Confirmed, and only the time is missing: «أيوه تمام» of an older message is no time.
    if (about && yes && step === "after" && about !== "time") { await standing(x); return true; }
    if (tap?.step === "deposit" && tap.answer === "person") { await toPerson(x, "العميل عايز يكلّم حد بخصوص الديبوزت: كلّمه.", SAY.depositPerson()); return true; }

    // -- A number or an address, before the words around it ------------------

    if (typed || m.type === "location") {
        const asked = ["address", "contact", "edit"].includes(step), takes = ["other", "edit", "time", "drop", "later"].includes(said.kind);
        if (asked && takes && await takePhone(x, m)) return true;
        if (said.kind !== "cancel" && await takeAddress(x, m, asked && takes)) return true;
        // The number we have, typed again: that is a yes.
        if ((step === "contact" || step === "edit") && said.kind === "other" && phonesIn(title).length && plain(title).split(" ").length <= 5) said = { kind: "yes" };
    }

    // -- What it says --------------------------------------------------------

    const act = actOn(step, said.kind);
    // Their deposit was written on the order by hand meanwhile: nothing about it is asked or explained any more.
    if (step === "deposit" && depositIn(x) && (act === "wait" || act === "explain" || said.kind === "pay_how")) { await advance(x); return true; }
    switch (act) {
        case "quiet": return true;
        case "next": await onward(x, said); return true;
        case "save": {
            // «يوم الجمعة», said on a Friday, is a delivery time; «يوم 10 الشهر الجاي» is more than that.
            if (said.day && daysFrom(cairoToday(), said.day) > NEAR_DAYS + 1) await putOff(x, m, said);
            else await takeTime(x, yes ? ANY_TIME : timeText(said));
            return true;
        }
        case "repeat": await again(x); return true;
        case "wait": await tell(x, SAY.depositWait(), 10); return true;
        case "fix": case "person": await wantsChange(x, m, said, button ? about ?? step : null); return true;
        case "write":
            if (m.type === "sticker") return true;
            await note(x.o.id, `العميل بعت ${m.type === "audio" ? "فويس" : "صورة أو ملف"} بدل العنوان: ${m.type === "audio" ? "اسمعه" : "شوفها"} من الشات وكمّل العنوان.`);
            await tell(x, SAY.addressWritten(), 10);
            return true;
        case "pick": await answerTwin(x, "one"); return true;
        case "cancel": return cancelling(x, m, said, tap);
        case "later": await putOff(x, m, said); return true;
        case "answer": await answer(x, said); return true;
        case "explain": await explain(x, m); return true;
        case "status": await status(x, m, button); return true;
        case "team": return forTeam(x, m, businessId);
    }
}

// ---------------------------------------------------------------------------
// Going on
// ---------------------------------------------------------------------------

/** The answer we wanted. */
async function onward(x: X, said: Said): Promise<void> {
    const step = x.row.step;
    // On a person's desk, with something they wrote and nobody has read yet: the yes is for that person.
    if ((step === "person" || step === "review") && (x.row.said || x.row.twin_answer === "person")) { await tell(x, SAY.standingReview(), 60); return; }
    if (step === "later") { await tell(x, SAY.kept(), 60); return; }
    const at = now();
    if (await move(x, step === "contact" || step === "edit" ? { contact_ok_at: at, order_ok_at: x.row.order_ok_at || at } : { order_ok_at: x.row.order_ok_at || at, ...(step === "person" ? { asks: 0 } : {}) }))
        await advance(x, { lead: said.kind === "keep" ? SAY.kept() : undefined });
}

/** The deposit is in, or on its way: seen by a moderator, written on the order, let off, or its picture is being checked. */
const depositIn = (x: X) => hasMoney(x.o) || ["proof", "paid", "waived"].includes(String(x.row.deposit_state));

/** The open question once more, in short, after `first`. Asked less than a minute ago: its buttons are still in front of them, and they are pointed at. */
export async function again(x: X, first?: string): Promise<void> {
    switch (x.row.step) {
        case "address": await tell(x, lead(first, SAY.addressWait({ missing: missingText(reading(x)) })), 10); return;
        case "edit": await tell(x, lead(first, SAY.fix()), 10); return;
        case "deposit": if (depositIn(x)) await advance(x, { lead: first }); else await tell(x, lead(first, SAY.depositWait()), 10); return;
    }
    if (since(x.row.asked_at) < MIN) { await tell(x, first || SAY.pick(), 10); return; }
    switch (x.row.step) {
        case "after": if (await move(x, { asked_at: now() })) await askTime(x, "after", lead(first, SAY.askTimeAfter())); return;
        case "cancel": if (await move(x, { asked_at: now() })) await send(x, "cancel", lead(first, SAY.cancelAsk({ items: await itemsOf(x, 200) })), BUTTONS.cancel); return;
        case "later":
            if (!x.row.resume_at) { if (await move(x, { asked_at: now() })) await send(x, "later", lead(first, SAY.laterAsk()), BUTTONS.later, LISTS.later); }
            else if (first) await tell(x, first);
            // «تمام» right after «هنستنى معاك» is only manners; half a day later it is about the order.
            else if (since(x.row.asked_at) > 12 * HOUR && await move(x, { step: "order", resume_at: null })) await advance(x);
            return;
        case "twin": case "twin_pick": case "order": case "contact": case "time": if (waiting(x.o)) await advance(x, { lead: first }); return;
        default: if (first) await tell(x, first, 10);
    }
}

/** «لأ خليه»: back to the question they were at. */
async function kept(x: X): Promise<void> {
    const back = (x.row.back_to || "order") as Step, clear = { back_to: null, said: null, said_at: null };
    if (!waiting(x.o)) {
        const late = back === "after" && editable(x.o);
        if (!(await move(x, late ? { ...clear, step: "after", asked_at: now() } : { ...clear, step: "done", result: x.row.result || "confirmed" }))) return;
        if (late) await askTime(x, "after", lead(SAY.kept(), SAY.askTimeAfter()));
        else await tell(x, SAY.kept());
        return;
    }
    if (!(await move(x, { ...clear, step: back }))) return;
    if (isOpen(back) && back !== "later") await advance(x, { lead: SAY.kept() });
    else await tell(x, SAY.kept());
}

// ---------------------------------------------------------------------------
// The time
// ---------------------------------------------------------------------------

/** What goes on the parcel: their words, and the date when they say it by a day («بكرة العصر»: tomorrow of which day?). */
function timeText(said: Said): string {
    const words = (said.time || "").replace(/\s+/g, " ").trim();
    if (!said.day) return words || ANY_TIME;
    if (!words) return dayName(said.day);
    const date = new Date(`${said.day}T12:00:00Z`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" });
    return words.includes(date) ? words : `${words} (${date})`;
}

export async function takeTime(x: X, time: string, twice = false): Promise<void> {
    const { step, delivery_time: before } = x.row;
    /** A moderator confirmed the order at this very moment: the time still counts. Not when it is the same tap, twice. */
    const missed = async () => {
        const at = twice ? null : await load(x.businessId, x.o.id);
        if (at?.row && !at.row.delivery_time && editable(at.o)) await takeTime({ ...x, row: at.row, o: at.o }, time, true);
    };
    if (!waiting(x.o)) { // confirmed already
        const asked = isOpen(step);
        if (before === time && !asked) return;
        if (!(await move(x, { delivery_time: time, ...(asked ? { step: "done" as const, done_at: now(), back_to: null } : {}) }))) return missed();
        await saveTime(x, time);
        if (step === "after" || !before) await done(x, SAY.timeSaved({ time }));
        else await tell(x, SAY.timeChanged({ time }));
        return;
    }
    if (!(await move(x, { delivery_time: time, ...(step === "later" ? { resume_at: null } : {}) }))) return missed();
    await saveTime(x, time);
    if (step === "time") return advance(x);
    // Said before it was asked for: kept, and on with the question that is open.
    if (step === "later") return advance(x, { lead: SAY.timeNoted({ time }) });
    if (step === "cancel") return kept(x);
    await again(x, SAY.timeNoted({ time }));
}

/** «أجّلوه شوية»: until when? A near day is a delivery time; a far one, the order waits and we come back to it before. */
async function putOff(x: X, m: Incoming, said: Said): Promise<void> {
    const today = cairoToday(), day = said.day && said.day > today ? said.day : null;
    if (!day) {
        const was = x.row.step === "cancel" ? x.row.back_to : x.row.step;
        if (await move(x, { step: "later", resume_at: null, asked_at: now(), back_to: was })) await send(x, "later", SAY.laterAsk(), BUTTONS.later, LISTS.later);
        return;
    }
    const name = dayName(day);
    if (daysFrom(today, day) <= NEAR_DAYS) return takeTime(x, said.time ? timeText(said) : name);
    if (!waiting(x.o)) { // confirmed, and maybe packed: the team arranges it
        await note(x.o.id, `العميل عايز الأوردر ${name}: ظبطوا الميعاد قبل ما يتشحن.`);
        await move(x, { step: "done", result: x.row.result || "confirmed", back_to: null });
        await tell(x, SAY.laterTeam({ day: name }));
        await tellMember(x.businessId, x.o.id, `📅 العميل عايز الأوردر يتأجل لـ ${name}: ظبطوا الميعاد قبل ما يتشحن وردّوا عليه.`, m.type === "text" ? m.body : null);
        return;
    }
    const early = plusDays(day, -EARLIER), tomorrow = plusDays(today, 1), resume = cairoAt(early > tomorrow ? early : tomorrow, 11);
    if (!(await move(x, { step: "later", resume_at: resume, asked_at: now(), delivery_time: name, back_to: null, order_ok_at: x.row.order_ok_at || now(), ...(x.row.deposit_state === "asked" ? { deposit_state: null } : {}) }))) return;
    await closeTransfers(x.o.id);
    await saveTime(x, name);
    await admin.from("orders").update({ next_attempt_at: resume, last_attempt_note: `العميل أجّل الطلب لـ ${name}: السيستم هيرجعله لوحده يوم ${dayName(resume.slice(0, 10))} ويكمّل التأكيد.` }).eq("id", x.o.id);
    await tell(x, SAY.later({ day: name }));
}

// ---------------------------------------------------------------------------
// The address and the number
// ---------------------------------------------------------------------------

/** Another number to call: beside theirs on the parcel (their chat is found by the first), and in the notes. */
async function takePhone(x: X, m: Incoming): Promise<boolean> {
    const known = phonesOf(x.o), fresh = phonesIn(String(m.body || "")).filter(p => !known.includes(p));
    if ((m.type && m.type !== "text") || !fresh.length) return false;
    const info = x.o.customer_info || {};
    const { data: ok } = await admin.rpc("order_info_patch", { p_order: x.o.id, p_patch: { phone2: fresh[0] }, p_old_address: info.address ?? null });
    if (!ok) return false;
    x.o.customer_info = { ...info, phone2: fresh[0] };
    x.o.notes = withLine(x.o.notes, PHONE_LINE, fresh[0]);
    await admin.from("orders").update({ notes: x.o.notes }).eq("id", x.o.id);
    // An address in the same message is taken with it.
    if (readAddressMessage(m.body, { ...rule(x), asked: true, base: info.address }).kind === "address") return false;
    const text = SAY.phoneSaved({ phone: fresh[0] });
    // At the address step the number is not what is missing.
    if (x.row.step === "address") await tell(x, lead(text, SAY.addressWait({ missing: missingText(reading(x)) })));
    else if (waiting(x.o)) { if (await move(x, { contact_ok_at: now() })) await advance(x, { lead: text }); }
    else if (await move(x, { step: "done", contact_ok_at: now() })) await tell(x, text);
    return true;
}

const PIECES = Number(process.env.CONFIRM_PIECES_MS || 6000);
/**
 * An address in the message, put on the order: whole, a missing piece, or a correction. One good enough to deliver to
 * confirms the order at once; else what is still missing is asked for. A time written with it is kept too.
 * `asked`: we asked for it, so a piece is enough; not asked, only what is clearly an address. `same`: «زي ما هو» is an
 * answer about it.
 */
async function takeAddress(x: X, m: Incoming, asked: boolean, same = true): Promise<boolean> {
    if (m.type && !["text", "location"].includes(m.type)) return false;
    const step = x.row.step, ctx = { ...rule(x), base: x.o.customer_info?.address };
    // The rest of the address, sent just after the first part confirmed the order.
    const rest = !waiting(x.o) && since(x.row.address_at) < 30 * MIN;
    const got = readAddressMessage(m.body, { ...ctx, asked: asked || rest, missing: step === "address" ? reading(x).missing : undefined });
    if (got.kind === "none" || (rest && !asked && got.kind === "address" && (got.reading.marks < 1 || wantsMore(m.body)))) return false;
    if (got.kind === "same") {
        if (!same) return false;
        if (step === "contact" || step === "edit") { await onward(x, { kind: "yes" }); return true; }
        if (step !== "address") return false;
        await toPerson(x, `العميل بيقول العنوان زي ما هو مكتوب، وهو ناقص: ${missingText(reading(x))}. كلّمه وكمّله.`, SAY.addressOdd());
        return true;
    }
    if (!(await putAddress(x, got.text))) return false;
    const time = x.row.delivery_time ? null : timeInside(m.body);
    if (time) { await move(x, { delivery_time: time }); await saveTime(x, time); }

    if (!waiting(x.o)) { // confirmed, and still with us
        await fixGovernorate(x.businessId, x.o);
        if (step === "edit") await move(x, { step: "done", address_at: now(), back_to: null });
        await tell(x, SAY.addressAdded({ address: addressLine(x.o) }));
        if (wantsMore(m.body)) { await wantsChange(x, m, { kind: "edit" }, null, true); return true; }
        if (["processing", "prepared"].includes(lower(x.o.status))) await tellMember(x.businessId, x.o.id, `📍 العميل عدّل العنوان والأوردر بيتجهز: غيّروا البوليصة. العنوان الجديد: ${addressLine(x.o)}`);
        return true;
    }
    // A person is on it for something else, or the message asks for more than the address.
    const desk = (step === "person" && x.row.back_to !== "edit") || step === "review";
    if (wantsMore(m.body) || desk) {
        if (wantsMore(m.body)) await flag(x, m);
        await toPerson(x, `العميل بعت عنوانه على الواتساب واتضاف للأوردر، ومحتاج مودريتور${desk ? " يكمّل" : ": الرسالة فيها طلب تاني، شوف الشات"}.`, SAY.addressPlus(), { address_at: now() });
        return true;
    }
    if (reading(x).complete) {
        await fixGovernorate(x.businessId, x.o);
        const at = now();
        if (await move(x, { address_at: at, order_ok_at: x.row.order_ok_at || at, contact_ok_at: at, back_to: null })) await advance(x, { direct: true, lead: SAY.addressSaved({ address: addressLine(x.o) }) });
        return true;
    }
    // People write an address in pieces: a few seconds for the rest, and the last piece asks for what is missing.
    await new Promise(r => setTimeout(r, PIECES));
    const { data: newer } = await admin.from("whatsapp_messages").select("wa_message_id").eq("business_id", x.businessId).eq("customer_phone", x.phone).eq("direction", "in")
        .order("sent_at", { ascending: false }).order("created_at", { ascending: false }).limit(1);
    if (newer?.[0] && m.wa_message_id && newer[0].wa_message_id !== m.wa_message_id) return true;
    const at = await load(x.businessId, x.o.id);
    if (!at?.row || !waiting(at.o)) return true;
    const y: X = { ...x, row: at.row, o: at.o };
    if (!reading(y).complete && await move(y, { address_at: now(), order_ok_at: y.row.order_ok_at || now(), back_to: null })) await askAddress(y, SAY.addressPiece());
    return true;
}

/** Onto the order as it is now, even when another message changes it at the same moment. False: it says nothing new. */
async function putAddress(x: X, text: string): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
        const info = x.o.customer_info || {}, base = String(info.address || "");
        const merged = mergeAddress(base, text, rule(x));
        // The address we have, written again: as good as a new one while it is what we ask about.
        if (!merged.changed) return i > 0 || (waiting(x.o) && x.row.step !== "review" && x.row.step !== "person");
        const patch = { address: merged.address, address_original: info.address_original ?? base };
        const { data: ok, error } = await admin.rpc("order_info_patch", { p_order: x.o.id, p_patch: patch, p_old_address: info.address ?? null });
        if (error) { console.error("order_info_patch", error.message); return false; }
        if (ok) {
            x.o.customer_info = { ...info, ...patch };
            await admin.from("actions_log").insert({
                business_id: x.businessId, user_email: "whatsapp-auto", action_type: "edit", entity_type: "order", entity_id: x.o.id, entity_name: `Order #${x.o.id.slice(0, 8)}`,
                changes: [{ field: "Address", old_value: base || null, new_value: merged.address }], metadata: { source: "whatsapp", auto: true },
            });
            return true;
        }
        const at = await load(x.businessId, x.o.id);
        if (!at) return false;
        x.o = at.o;
        if (at.row) x.row = at.row;
    }
    return false;
}

/** «محتاج تعديل»: the address or the number is put right here; anything else in the order is a moderator's. `button`: the question whose button it is. `placed`: the address in it is on the order already. */
async function wantsChange(x: X, m: Incoming, said: Said, button: Step | null, placed = false): Promise<void> {
    const text = plain(m.body), step = x.row.step, words = text.split(" ").length;
    const bare = !!button || (isEdit(m.body) && words <= 2), place = !button && !placed && said.kind === "edit" && /(عنوان|رقم|موبايل|تليفون|تلفون)/.test(text) && words <= 8;
    if (place || (bare && ["contact", "time", "after", "address", "edit"].includes(button ?? step))) {
        if (await move(x, { step: "edit", asked_at: now(), contact_ok_at: null, back_to: null })) await tell(x, SAY.fix());
        return;
    }
    if (!waiting(x.o)) { // confirmed: maybe there is still time
        await note(x.o.id, bare ? "العميل عايز يعدّل بعد التأكيد: شوف الشات قبل ما يتشحن." : `العميل عايز يعدّل بعد التأكيد: «${cut(String(m.body), 200)}». شوفوه قبل ما يتشحن.`);
        if (bare) { await move(x, { back_to: "edit" }); await tell(x, SAY.askChangeLate(), 10); return; }
        await flag(x, m);
        await tell(x, SAY.changeLate(), 30);
        await tellMember(x.businessId, x.o.id, "✏️ العميل عايز يعدّل في أوردر متأكد: الحقوه قبل ما يتشحن.", m.body);
        return;
    }
    if (bare) { await toPerson(x, "العميل داس «محتاج تعديل» على الواتساب: شوف الشات وعدّل الأوردر قبل التأكيد.", SAY.askChange(), { back_to: "edit" }); return; }
    await flag(x, m);
    if (step === "person") { await note(x.o.id, `العميل عايز يعدّل في الطلب: «${cut(x.row.said || "", 250)}». عدّل الأوردر قبل التأكيد.`); await tell(x, SAY.changeTaken(), 60); return; }
    await toPerson(x, `العميل عايز يعدّل في الطلب: «${cut(String(m.body), 250)}». شوف الشات وعدّل الأوردر قبل التأكيد.`, SAY.changeTaken(), { back_to: null });
}

// ---------------------------------------------------------------------------
// Two orders, and cancelling
// ---------------------------------------------------------------------------

async function aboutTwins(x: X, m: Incoming, said: Said, tap: Tap | null): Promise<boolean> {
    const step = x.row.step, text = plain(m.body), yes = said.kind === "yes", asks = step === "twin" || step === "twin_pick";
    if (asks && waiting(x.o)) {
        const wants = tap ? (tap.step === "twin" || tap.step === "twin_pick" ? tap.answer as TwinSay : null) : TWIN_TAPPED[text] || twinSay(m.body, step === "twin_pick");
        if (wants) await answerTwin(x, wants);
        return !!wants;
    }
    // A button of that question after it was answered: twice in a row is one answer; later, they changed their mind.
    const late = tap ? tap.step === "twin" || tap.step === "twin_pick" : m.type === "button" && !!TWIN_TAPPED[text];
    if (late) {
        if (since(x.row.updated_at) < 2 * MIN) return true;
        const why = `العميل داس «${cut(String(m.body || ""), 40)}» على سؤال الأوردرين${x.row.twin_answer && TWIN_DONE[x.row.twin_answer] ? ` بعد ما ${TWIN_DONE[x.row.twin_answer]}` : ""}: كلّمه وظبّط الاتنين.`;
        await flag(x, m);
        if (waiting(x.o)) { await toPerson(x, why, SAY.twinChanged()); return true; }
        await note(x.o.id, why);
        await tell(x, SAY.twinChanged(), 60);
        await tellMember(x.businessId, x.o.id, `🔁 ${why}`);
        return true;
    }
    if (!x.s.duplicates.enabled || !waiting(x.o)) return false;
    // An answer about the older order while they are being asked about the two: kept, and the question comes back.
    if (!x.row.twin_answer) {
        const { data: q } = await admin.from(TABLE).select("order_id").eq("twin_of", x.o.id).in("step", ["twin", "twin_pick"]).is("twin_answer", null).limit(1);
        const at = q?.length ? await load(x.businessId, q[0].order_id) : null;
        if (at?.row && waiting(at.o)) {
            const y: X = { ...x, row: at.row, o: at.o }, wants = TWIN_TAPPED[text] || twinSay(m.body, y.row.step === "twin_pick");
            if (yes && !x.row.order_ok_at) await move(x, { order_ok_at: now() });
            if (wants && !yes) { await answerTwin(y, wants); return true; }
            if (yes) { if (since(y.row.asked_at) > MIN) await advance(y); return true; }
        }
    }
    // They answered about the two, and now say something else («وليس القديم»): a person puts the two right.
    if (!tap && m.type === "text" && ["merge", "cancel_one", "keep"].includes(x.row.twin_answer || "") && isOpen(step) && since(x.row.asked_at) < 30 * MIN) {
        const says = twinSay(m.body);
        if (says && says !== "keep" && says !== "merge") {
            await flag(x, m);
            await toPerson(x, `العميل غيّر كلامه عن طلبيه الاتنين: كتب «${cut(String(m.body), 120)}» بعد ما ${TWIN_DONE[x.row.twin_answer!]}. كلّمه وظبّط الاتنين قبل التأكيد.`, SAY.twinChanged());
            return true;
        }
    }
    return false;
}

const STOPPABLE = ["waiting", "pending", "unavailable", "processing", "prepared", "shipped", "hold to redeliver"];
const NTH = ["الأول", "التاني", "التالت"];
/** A cancellation: which of their orders, when several are alive and nothing says which; then by where it is (cancel-flow.ts). */
async function cancelling(x: X, m: Incoming, said: Said, tap: Tap | null): Promise<boolean> {
    const typed = !tap && (!m.type || m.type === "text"), named = !!tap || (!!m.context_id && said.sure);
    if (!named && x.row.step !== "cancel") {
        const live = (await customerOrders(x.businessId, [x.phone])).filter(o => STOPPABLE.includes(o.status));
        if (live.length > 1) {
            const all = (await Promise.all(live.slice(0, 9).map(o => load(x.businessId, o.id)))).filter((a): a is NonNullable<typeof a> => !!a);
            const lines = await Promise.all(all.map(async a => ({ id: a.o.id, items: await itemsOf({ o: a.o }, all.length > 3 ? 60 : 160), due: due(a.o) })));
            const few = lines.length <= 3, body = few ? `${SAY.whichCancel()}\n\n${lines.map((l, i) => `*${NTH[i]}:* ${l.items}\n💵 ${egp(l.due)}`).join("\n\n")}` : SAY.whichCancel();
            await send(x, "cancel", body, lines.map((l, i) => ({ id: `cf:cancel:pick:${l.id}`, title: few ? NTH[i] : cut(l.items, 24), description: few ? undefined : `${l.items} (${egp(l.due)})` })), LISTS.which);
            return true;
        }
    }
    await flag(x, typed ? m : { ...m, body: "طلب إلغاء" });
    return wantsCancel(x, { sure: !!said.sure, away: said.away, said: typed ? m.body : null, settled: x.row.step === "cancel" || tap?.answer === "pick" });
}

/** The parcel is on its way and they do not want it: who pays the shipping. */
async function feeStep(x: X, m: Incoming, said: Said, tap: Tap | null): Promise<boolean> {
    if (tap?.step === "fee") return feeAnswer(x, tap.answer as "transfer" | "courier" | "take");
    const ours = x.row.fee_way === "transfer";
    switch (said.kind) {
        case "keep": return feeAnswer(x, "take");
        case "cod": return feeAnswer(x, "courier");
        case "pay_how": return feeAnswer(x, "transfer");
        case "thanks": return true;
        case "paid": await tell(x, SAY.feeWait(), 10); return true;
        case "yes": case "cancel":
            if (ours) await tell(x, SAY.feeWait(), 10);
            else if (since(x.row.asked_at) > 2 * MIN) await askFee(x);
            else await tell(x, SAY.pick(), 10);
            return true;
        case "media": if (m.type === "sticker") return true;
    }
    await flag(x, m);
    if (actOn("fee", said.kind) === "person") {
        await note(x.o.id, `العميل مش عايز الشحنة، وكتب عن مصاريف الشحن «${cut(String(m.body || ""), 200)}»: كلّمه.`);
        await tellMember(x.businessId, x.o.id, "💬 العميل مش عايز الشحنة ومعترض على مصاريف الشحن: كلّموه.", m.body);
    }
    await ack(x);
    return true;
}

// ---------------------------------------------------------------------------
// Questions, and what is a person's
// ---------------------------------------------------------------------------

async function answer(x: X, said: Said): Promise<void> {
    const days = daysOf(x), settled = !waiting(x.o);
    const text = said.kind === "inspect" ? await noInspectionLine(x.businessId)
        : said.kind === "cod" ? await payWords(x)
        : said.kind === "pay_how" ? SAY.depositHow({ amount: Number(x.row.deposit_amount) || x.s.deposit_amount, payTo: payTo(x.s) })
        : settled ? SAY.whenConfirmed({ days, on: cairoWhen(x.o.confirmed_at || x.o.created_at) }) : SAY.when({ days });
    if (!text) { await again(x); return; }
    if (isOpen(x.row.step) && x.row.step !== "deposit") await again(x, text);
    else await tell(x, text, 5);
}
/** «الدفع عند الاستلام؟»: yes, and what is asked ahead when something is. */
async function payWords(x: X): Promise<string> {
    const state = x.row.deposit_state, open = waiting(x.o) && state !== "paid" && state !== "proof" && state !== "waived";
    const need = open ? await depositNeed(x.businessId, x.o, x.s) : null;
    return need ? SAY.codDeposit({ due: due(x.o), amount: need.amount }) : SAY.cod({ due: due(x.o) });
}

/** Why the deposit: told once, with three ways on. The second time they say no, a person calls. */
async function explain(x: X, m: Incoming): Promise<void> {
    if (x.row.explained_at) {
        await flag(x, m);
        await toPerson(x, `العميل معترض على الديبوزت بعد ما شرحناله: «${cut(String(m.body || ""), 200)}». كلّمه وشوف الأنسب.`, SAY.depositPerson());
        return;
    }
    const amount = Number(x.row.deposit_amount) || x.s.deposit_amount;
    if (await move(x, { explained_at: now() })) await send(x, "deposit", SAY.depositWhy({ amount, before: due(x.o) }), BUTTONS.deposit);
}

/** Where their order stands. «تمام» right after the end is only manners. */
async function status(x: X, m: Incoming, button: boolean): Promise<void> {
    if (waiting(x.o)) { await tell(x, SAY.standingReview(), 60); return; }
    if (button || /(^| )ا?اكد|تاكيد/.test(plain(m.body))) { if (since(x.row.done_at) > MIN || !(x.row.delivery_time || timeSaid(x.o))) await standing(x); }
}

/** For the team: kept on the card, the rules that wait for certain words speak first, and the customer is told it arrived. */
async function forTeam(x: X, m: Incoming, businessId: string): Promise<boolean> {
    if (m.type === "sticker") return true;
    // What they want changed, after «اكتبلنا تحب تغيّر إيه».
    if (x.row.back_to === "edit" && (!m.type || m.type === "text")) {
        await flag(x, m);
        if (!waiting(x.o)) {
            await move(x, { back_to: null });
            await note(x.o.id, `العميل عايز يعدّل بعد التأكيد: «${cut(String(m.body), 200)}». شوفوه قبل ما يتشحن.`);
            await tellMember(x.businessId, x.o.id, "✏️ العميل عايز يعدّل في أوردر متأكد: الحقوه قبل ما يتشحن.", m.body);
            await tell(x, SAY.changeLate(), 30);
        } else {
            await note(x.o.id, `العميل عايز يعدّل في الطلب: «${cut(x.row.said || "", 250)}». عدّل الأوردر قبل التأكيد.`);
            await tell(x, SAY.changeTaken(), 60);
        }
        return true;
    }
    // Asked for the right address or number, and wrote something this file does not read as one.
    if (x.row.step === "edit" && waiting(x.o) && (!m.type || m.type === "text")) {
        await flag(x, m);
        await toPerson(x, `العميل عايز يعدّل في الطلب: «${cut(String(m.body), 250)}». شوف الشات وعدّل الأوردر قبل التأكيد.`, SAY.changeTaken());
        return true;
    }
    // Long over: the chat is no longer about the confirmation, and the team's screen shows it as before.
    if (x.row.step === "done" && since(x.row.done_at) > DAY) return false;
    await flag(x, m);
    try { if (await runReplyFlows(businessId, x.o.id, x.phone, m.body || "", m.wa_message_id || `${x.phone}:${Date.now()}`, true)) return true; } catch (e) { console.error("whatsapp rules", e); }
    await ack(x);
    return true;
}
