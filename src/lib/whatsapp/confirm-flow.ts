import { admin, businessOf } from "@/lib/whatsapp/server";
import { reply, say } from "@/lib/whatsapp/system-text";
import { orderExcepted, runReplyFlows } from "@/lib/whatsapp/flows";
import { offerUpsell } from "@/lib/whatsapp/upsell";
import { startDeposit } from "@/lib/whatsapp/prepay";
import { tappedButtonId } from "@/lib/whatsapp/chats";
import { firstName, itemsLine, type OrderRow } from "@/lib/whatsapp/order-messages";
import { STEP_EDIT_BUTTON, STEP_YES_BUTTON, TWIN_DROP_NEW_BUTTON, TWIN_KEEP_BUTTON, TWIN_MERGE_BUTTON, TWIN_NONE_BUTTON, TWIN_ONE_BUTTON } from "@/lib/whatsapp/templates";
import { ADDRESS_TEMPLATE, STEPS_TEMPLATE, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, whatsappSettingsOf, type DepositNeed, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { askCancelReason, askedToConfirm, cancelOrder, confirmedText, depositNeed, moveToPending, needWhy, note, orderAskedAbout, plain, type Incoming } from "@/lib/whatsapp/confirm-core";
import { twinSay, type TwinSay } from "@/lib/whatsapp/twin-say";
import { customerOrders, findTwin, twinFacts, twinText, type TwinFacts } from "@/lib/whatsapp/twins";
import { readAddress, type AddressReading } from "@/lib/orders/address";
import { mergeAddress, missingText, phonesIn, readAddressMessage } from "@/lib/orders/address-message";
import { fixGovernorate, shippingNote } from "@/lib/orders/governorate-fix";
import { governorateArabic } from "@/lib/governorates";

/**
 * Confirming on WhatsApp in 3 steps (Settings → WhatsApp → «التأكيد على 3 مراحل»), so an order is confirmed by a
 * customer who took the trouble, not by one tap:
 *
 *   1. «الأوردر كده تمام؟» (order_confirm_v5, with the products' pictures)
 *   2. «العنوان والموبايل كده تمام؟»
 *   3. «إيه موعد التوصيل المناسب؟»: the answer goes into the order's notes, for the courier.
 *
 * What changes the way:
 *  - a customer with two orders is first asked what to do with them (twins.ts);
 *  - an address that is not good enough to deliver to (lib/orders/address.ts, rules and no AI) is asked for in the
 *    first message, instead of step 1. The address they send is put on the order, which is confirmed at once, and only
 *    the time is asked after it. An address sent at any other moment does the same;
 *  - a customer who must pay the shipping ahead (deposit_need, 20261229) is asked for it after step 1, and nothing is
 *    confirmed until a moderator has seen the money (prepay.ts).
 * At the end the order is confirmed on its own, unless something needs a person: a product not linked, a total that
 * does not add up, or one of the owner's exceptions. Then it stays Waiting, with what was answered in its note.
 *
 * Where each order stands is one row of whatsapp_confirm_flow. Two messages of a customer are handled side by side, so
 * a row is only ever changed from the state it was read in (move): the second to come finds it changed and stops.
 */

export type Step = "twin" | "twin_pick" | "order" | "deposit" | "address" | "contact" | "edit" | "time" | "after" | "review" | "person" | "done";
export interface StepRow {
    order_id: string; business_id: string; customer_phone: string; step: Step; first_message: string | null; asked_at: string; asks: number; nudged_at: string | null;
    order_ok_at: string | null; contact_ok_at: string | null; address_at: string | null; delivery_time: string | null;
    twin_of: string | null; twin_answer: "merge" | "cancel_one" | "cancel_both" | "keep" | "person" | null;
    deposit_reason: string | null; deposit_amount: number | null; deposit_state: "asked" | "proof" | "paid" | "waived" | null; waived_by: string | null;
    done_at: string | null; result: string | null; created_at: string; updated_at: string;
}
interface StepOrder {
    id: string; status: string; tags: string[] | null; notes: string | null; order_type: string | null; courier_code: string | null; created_at: string;
    shipping_cost: number | null; paid_amount: number | null; total_amount: number; customer_info: Info | null;
    order_items: { variant_id: string | null; quantity: number; unmapped_name: string | null }[];
}
type Info = { name?: string; phone?: string; phone2?: string; address?: string; governorate?: string; address_original?: string } & Record<string, unknown>;
/** One order in the steps: what a message is handled with. */
interface X { businessId: string; s: WhatsAppSettings; phone: string; row: StepRow; o: StepOrder }

const TABLE = "whatsapp_confirm_flow";
const ORDER = "id, status, tags, notes, order_type, courier_code, created_at, shipping_cost, paid_amount, total_amount, customer_info, order_items(variant_id, quantity, unmapped_name)";
const MIN = 60_000, HOUR = 60 * MIN;
const now = () => new Date().toISOString();
const lower = (s: unknown) => String(s ?? "").toLowerCase().trim();
const since = (iso: string | null | undefined) => (iso ? Date.now() - Date.parse(iso) : Infinity);
const waiting = (o: Pick<StepOrder, "status">) => lower(o.status) === "waiting";
/** Still in our hands: what it says can still reach the courier. */
const editable = (o: StepOrder) => ["waiting", "pending", "processing", "prepared"].includes(lower(o.status)) && !o.courier_code;

export const stepsOn = (s: WhatsAppSettings) => s.auto_confirm && s.confirm_steps.enabled;
/** The order is in the middle of the steps. */
export async function stepsOpen(orderId: string): Promise<boolean> {
    const { data } = await admin.from(TABLE).select("step").eq("order_id", orderId).maybeSingle();
    return !!data && !["review", "person", "done"].includes(data.step);
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

/** Manners and fillers around an answer («تمام يا فندم شكراً»، «العنوان مظبوط»). Folded, as `plain` leaves the text. */
const FILLERS = /(^| )(شكرا|متشكر|متشكره|تسلم|تسلمي|تسلمو|لو سمحت|لو سمحتي|من فضلك|يا فندم|فندم|حضرتك|ان شاء الله|انشاء الله|باذن الله|الحمد لله|يا ريت|ياريت|يا باشا|جدا|خلاص|كده|كدا|كدة|كله|كلو|الاوردر|الطلب|طلبي|العنوان|عنواني|الرقم|الموبايل|التليفون|والرقم|ورقم الموبايل|والموبايل|والعنوان|جزاك الله خيرا|الف|و|يا|هو|هما|الاتنين)(?= |$)/g;
const YES = new Set("تمام تمم ايوه ايوا اه اها نعم صح مظبوط مضبوط مظبوطه مظبوطين اوك اوكي اوكيه اوكى ok okay yes ماشي موافق موافقه تاكيد اكد اكدو اكيد ااكد حاضر سليم صحيح confirm".split(" "));
export function isYes(raw: string | null | undefined): boolean {
    const text = plain(raw);
    if (!text) return /^[\s\u{1F3FB}-\u{1F3FF}\u{FE0F}]*(👍|👌|✅|✔)[\s\u{1F3FB}-\u{1F3FF}\u{FE0F}👍👌✅✔❤🌹🌸🙏]*$/u.test(String(raw || ""));
    let rest = ` ${text} `;
    for (let i = 0; i < 2; i++) rest = rest.replace(FILLERS, " ").replace(/\s+/g, " ");
    const words = rest.trim().split(" ").filter(Boolean);
    return words.length > 0 && words.length <= 4 && words.every(w => YES.has(w));
}
const EDIT = /^(لا|لاء|لا شكرا|غلط|تعديل|تعديل الطلب|محتاج تعديل|محتاجه تعديل|اعدل|عدل|في غلط|فيه غلط|(عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|ممكن) (اعدل|اغير|تعديل|تغيير)( .*)?|مش (تمام|مظبوط|مضبوط|صح|ده|كده)( .*)?)$/;
const CANCEL = /^(الغاء|الغي|الغاء الطلب|الغي الطلب|الغاء الاوردر|الغي الاوردر|كنسل|cancel)$/;
/** An address that came with a wish to change or cancel something else: a person reads it before the order is confirmed. */
const WANTS_MORE = /(^| )(الغي|الغاء|الغيه|كنسل|مش عايز|مش عايزه|مش عاوز|مش عاوزه|بدل|غير|غيرو|اغير|تغيير|لون|اللون|مقاس|المقاس|زودو|زودلي|ضيفو|ضيفلي|شيلو|شيلي|قطعتين)(?= |$)/;
const wantsMore = (raw: string | null | undefined) => WANTS_MORE.test(plain(raw).replace(/(غير|غيرو|اغير|تغيير|بدل|اعدل|تعديل)( لي| لو سمحت)? (ال)?(عنوان|رقم)/g, " "));

const ANY_TIME = "أي وقت مناسب";
const TIME_WORDS = /(^| )(ال)?(صبح|صباحا|ضهر|ظهر|عصر|مغرب|عشا|عشاء|ليل|ليلا|مساء|بليل|بالليل|ساعه|بكره|بكرا|النهارده|انهارده|سبت|حد|احد|اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه|بدري|متاخر|اجازه|(بعد|قبل|من|لحد|علي) \d{1,2})(?= |$)/;
const NOT_A_TIME = /(استرجاع|ارجاع|مرتجع|استبدال|تبديل|return|exchange|سعر|بكام|الغي|الغاء|مش عايز|مش عاوز|امتي|امته|امتا|كام يوم|قد ايه|ليه|ازاي|فين|هيوصل|هتوصل|وصل|اتاخر|اغير|تعديل)/;
/** «بعد الساعة 5»، «أي وقت»، «بكرة العصر»: a time typed instead of tapped. Null when it is something else. */
export function typedTime(raw: string | null | undefined): string | null {
    const body = String(raw || "").replace(/\s+/g, " ").trim();
    const t = plain(body).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
    if (!t || body.length > 80 || /[?؟]/.test(body)) return null;
    if (NOT_A_TIME.test(t)) return null;
    if (isYes(body) || /(اي وقت|اي يوم|كل الاوقات|طول اليوم|براحتك|مش فارق|في اي)/.test(t)) return ANY_TIME;
    if (!TIME_WORDS.test(t) && !/^\d{1,2}( (ل|الي|لحد|و) ?\d{1,2})?( ?(ص|م|am|pm))?$/.test(t)) return null;
    // The courier's sheet reads «يسلم 50» in the notes as money to hand over: the verb goes, the time stays.
    return body.replace(/(^|\s)(?:هي|ي|ه|ت)?(?:سلم|دي|دفع|رجع|رد)[\p{L}]*/gu, " ").replace(/\s+/g, " ").trim() || null;
}

const TIME_LINE = "موعد التوصيل المناسب للعميل:", PHONE_LINE = "الرقم المناسب لمكالمة المندوب:";
/** One line of its own at the top of the order's notes, written again when they change their mind. */
const withLine = (notes: string | null, line: string, value: string) =>
    [`${line} ${value}`, ...String(notes || "").split("\n").filter(l => !l.startsWith(line))].join("\n").trim();

const lead = (first: string, rest: string) => (first ? `${first}\n\n${rest}` : rest);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trim()}…` : s);
function addressLine(o: StepOrder): string {
    const info = o.customer_info || {}, gov = governorateArabic(info.governorate) || (info.governorate === "New Cairo" ? "القاهرة الجديدة" : "");
    const address = cut(String(info.address || "").replace(/\s+/g, " ").trim() || "-", 320);
    return gov && !plain(address).includes(plain(gov)) ? `${address}، ${gov}` : address;
}
const phonesOf = (o: StepOrder) => [...new Set([o.customer_info?.phone, o.customer_info?.phone2].flatMap(p => phonesIn(String(p || ""))))];

// ---------------------------------------------------------------------------
// The row, and asking
// ---------------------------------------------------------------------------

async function load(businessId: string, orderId: string): Promise<{ row: StepRow | null; o: StepOrder } | null> {
    const [row, o] = await Promise.all([
        admin.from(TABLE).select("*").eq("order_id", orderId).maybeSingle(),
        admin.from("orders").select(ORDER).eq("business_id", businessId).eq("id", orderId).maybeSingle(),
    ]);
    if (row.error || !o.data) return null;
    return { row: row.data as StepRow | null, o: o.data as unknown as StepOrder };
}

/** Changes the row only if nobody changed it since it was read; false: another message of theirs is being handled. */
async function move(x: X, patch: Partial<StepRow>): Promise<boolean> {
    const { data, error } = await admin.from(TABLE).update({ ...patch, updated_at: now() }).eq("order_id", x.o.id).eq("updated_at", x.row.updated_at).select("*");
    if (error) console.error("confirm flow", error.message);
    if (!data?.length) return false;
    x.row = data[0] as StepRow;
    return true;
}

async function open(businessId: string, s: WhatsAppSettings, phone: string, o: StepOrder, patch: Partial<StepRow> = {}): Promise<X | null> {
    const { data, error } = await admin.from(TABLE).upsert({ order_id: o.id, business_id: businessId, customer_phone: phone, ...patch, updated_at: now() }, { onConflict: "order_id" }).select("*").single();
    if (error || !data) { console.error("confirm flow", error?.message); return null; }
    return { businessId, s, phone, o, row: data as StepRow };
}

type Option = { id: string; title: string };
/** A question with its answers as buttons (up to 3), or as a list. */
async function send(x: X, step: Step, body: string, options: Option[]): Promise<boolean> {
    const text = cut(body, 1020), id = (o: Option) => `cf:${step}:${o.id}:${x.o.id}`;
    const interactive = options.length <= 3
        ? { type: "button", body: { text }, action: { buttons: options.map(o => ({ type: "reply", reply: { id: id(o), title: o.title } })) } }
        : { type: "list", body: { text }, action: { button: "اختار الميعاد", sections: [{ title: "المواعيد", rows: options.map(o => ({ id: id(o), title: o.title })) }] } };
    return await reply(x.businessId, x.phone, { type: "interactive", interactive }, text, x.o.id, { buttons: options.map(o => o.title), confirm_step: step })
        || await say(x.businessId, x.phone, `${text}\n\n${options.map(o => `• ${o.title}`).join("\n")}`, x.o.id);
}

const rule = (x: X) => ({ rule: x.s.address_check, governorate: x.o.customer_info?.governorate });
/** The address as it stands; good enough whatever it says when the check is off. */
const reading = (x: X): AddressReading => {
    const r = readAddress(x.o.customer_info?.address, rule(x));
    return x.s.address_check.enabled ? r : { ...r, complete: true, missing: [] };
};

/** What the customer is asked next, from what is already answered. `lead`: what to say first, in the same message. */
async function advance(x: X, opts: { lead?: string; direct?: boolean } = {}): Promise<void> {
    const first = opts.lead || "";
    const twin = await openTwin(x);
    if (twin) return askTwin(x, twin, first);
    if (!x.row.order_ok_at) {
        if (!(await move(x, { step: "order", asked_at: now() }))) return;
        const items = await itemsOf(x);
        await send(x, "order", lead(first, `*الخطوة 1 من 3*\n🛍️ طلبك: ${items}\n💵 هتدفع عند الاستلام: ${due(x.o)} جنيه\n\nالأوردر كده تمام؟`), [{ id: "yes", title: STEP_YES_BUTTON }, { id: "edit", title: STEP_EDIT_BUTTON }]);
        return;
    }
    const need = await unpaidDeposit(x);
    if (need) {
        if (!(await move(x, { step: "deposit", asked_at: now(), deposit_state: "asked", deposit_reason: need.reason, deposit_amount: need.amount }))) return;
        await startDeposit(x.businessId, x.o.id, x.phone, need, first);
        await note(x.o.id, `محتاج ديبوزت ${need.amount} جنيه قبل ما يتأكد: ${needWhy(need)}. اتطلب من العميل على الواتساب.`);
        return;
    }
    const r = reading(x);
    if (!r.complete) return askAddress(x, r, first);
    if (opts.direct && x.row.deposit_state !== "proof") return finish(x, { lead: first, direct: true });
    if (!x.row.contact_ok_at) {
        await fixGovernorate(x.businessId, x.o);
        if (!(await move(x, { step: "contact", asked_at: now() }))) return;
        await send(x, "contact", lead(first, `*الخطوة 2 من 3*\n📍 عنوان حضرتك:\n"${addressLine(x.o)}"\n\n📞 ورقم الموبايل للاتصال:\n"${phonesOf(x.o).join(" / ") || x.phone}"\n\nالعنوان والموبايل كده تمام؟`),
            [{ id: "yes", title: "العنوان والرقم مظبوط" }, { id: "edit", title: STEP_EDIT_BUTTON }]);
        return;
    }
    if (!x.row.delivery_time) {
        if (!(await move(x, { step: "time", asked_at: now() }))) return;
        await askTime(x, "time", lead(first, "*الخطوة 3 من 3 والأخيرة*\n🕒 إيه موعد التوصيل المناسب مع حضرتك؟"));
        return;
    }
    return finish(x, { lead: first });
}

const askTime = (x: X, step: "time" | "after", text: string) => send(x, step, text, x.s.confirm_steps.times.map((t, i) => ({ id: String(i), title: t })));
const due = (o: StepOrder) => Math.round(Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0)));
/** The products' Arabic names (they need a read of their own). */
async function itemsOf(x: X): Promise<string> {
    const { data } = await admin.from("orders").select("order_items(quantity, unmapped_name, variants(title, products(name, description, image_url)))").eq("id", x.o.id).maybeSingle();
    return itemsLine({ order_items: (data?.order_items || []) as unknown as OrderRow["order_items"] }, 300);
}

async function askAddress(x: X, r: AddressReading, first: string) {
    // Asked three times: a call settles it.
    if (x.row.asks >= 3) return toPerson(x, `اتسأل عن العنوان 3 مرات ولسه ناقص: ${missingText(r)}. كلّمه وكمّل العنوان.`, "تمام 🌸 هنكلمك نكمل العنوان مع حضرتك ونأكد الطلب.");
    const again = x.row.asks > 0;
    if (!(await move(x, { step: "address", asked_at: now(), asks: x.row.asks + 1 }))) return;
    await say(x.businessId, x.phone, lead(first, again
        ? `📍 العنوان دلوقتي:\n"${addressLine(x.o)}"\n\n⚠️ لسه ناقص: *${missingText(r)}*\nابعتهولنا هنا وهنأكد الطلب على طول.`
        : `فاضل حاجة واحدة عشان نأكد طلبك: *عنوانك الكامل*\n\n📍 العنوان اللي وصلنا:\n"${addressLine(x.o)}"\n⚠️ الناقص فيه: *${missingText(r)}*\n\n✍️ ابعتلنا العنوان بالتفصيل في رسالة هنا: المنطقة، الشارع، رقم العمارة، الدور ورقم الشقة، أو علامة مميزة جنبك. وأول ما يوصلنا هنأكد طلبك على طول ✅`), x.o.id);
    await note(x.o.id, `العنوان ناقص (${missingText(r)}): اتطلب من العميل على الواتساب.`);
}

/** Only a moderator can do what they want: the order waits for one, who reads why on the card. */
async function toPerson(x: X, why: string, text: string | null, patch: Partial<StepRow> = {}) {
    if (!(await move(x, { ...patch, step: "person" }))) return;
    await note(x.o.id, why);
    if (text) await say(x.businessId, x.phone, text, x.o.id);
}

async function unpaidDeposit(x: X): Promise<DepositNeed | null> {
    if (x.row.deposit_state === "proof" || x.row.deposit_state === "paid" || x.row.deposit_state === "waived") return null;
    return depositNeed(x.businessId, x.o, x.s);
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

async function askTwin(x: X, f: TwinFacts, first: string) {
    // Two answers in a week and yet another order: a person sorts them out.
    const { count } = await admin.from(TABLE).select("order_id", { count: "exact", head: true }).eq("business_id", x.businessId).eq("customer_phone", x.phone)
        .in("twin_answer", ["merge", "cancel_one", "keep"]).gte("updated_at", new Date(Date.now() - 7 * 24 * HOUR).toISOString());
    if ((count || 0) >= 2) return toPerson(x, "العميل عنده أكتر من أوردرين مفتوحين: كلّمه ورتّبهم معاه.", lead(first, "عندك أكتر من طلب معانا، فهنكلمك نرتّبهم مع حضرتك 🌸"), { twin_answer: "person" });
    if (!(await move(x, { step: "twin", asked_at: now() }))) return;
    const text = lead(first, await twinText(x.businessId, f, firstName(x.o as unknown as OrderRow)));
    await send(x, "twin", text, f.kind === "open"
        ? [{ id: "merge", title: TWIN_MERGE_BUTTON }, { id: "one", title: TWIN_ONE_BUTTON }, { id: "none", title: TWIN_NONE_BUTTON }]
        : [{ id: "keep", title: TWIN_KEEP_BUTTON }, { id: "second", title: TWIN_DROP_NEW_BUTTON }]);
}

const TAPPED: Record<string, TwinSay> = Object.fromEntries(([[TWIN_MERGE_BUTTON, "merge"], [TWIN_ONE_BUTTON, "one"], [TWIN_NONE_BUTTON, "none"], [TWIN_KEEP_BUTTON, "keep"], [TWIN_DROP_NEW_BUTTON, "second"]] as const).map(([t, a]) => [plain(t), a]));

/** What they want done with their two orders. */
async function answerTwin(x: X, wants: TwinSay): Promise<void> {
    const f = x.row.twin_of ? await twinFacts(x.businessId, x.o.id, x.row.twin_of) : null;
    if (!f) { // the other one was cancelled or delivered meanwhile
        if (await move(x, { twin_of: null })) await advance(x);
        return;
    }
    const other = f.first.id === x.o.id ? f.second : f.first;
    const name = (o: { id: string }) => (o.id === f.first.id ? "الأول" : "التاني");

    if (wants === "merge" && f.kind === "open") {
        const keep = lower(f.first.status) !== "pending" && lower(f.second.status) === "pending" ? f.second : f.first;
        const drop = keep.id === f.first.id ? f.second : f.first;
        if (!(await move(x, { twin_answer: "merge" }))) return;
        await betterAddress(x.businessId, keep, drop, x.s);
        const { data, error } = await admin.rpc("merge_orders", { p_keep: keep.id, p_drop: drop.id, p_by: "whatsapp-auto" });
        const r = data as { ok: boolean; error?: string } | null;
        if (error || !r?.ok) {
            await note(other.id, `العميل عايز يدمجه مع الأوردر #${ref(x.o)}: ادمجهم وأكّد معاه.`);
            return toPerson(x, `العميل عايز يدمج الأوردر ده مع #${ref(other)} في شحنة واحدة، والسيستم ماقدرش (${MERGE_WHY[r?.error || ""] || "خطأ"}): ادمجهم وأكّد معاه.`,
                "تمام 🌸 هنجمع الطلبين في شحنة واحدة، وهنكلمك نأكد مع حضرتك.", { twin_answer: "person" });
        }
        return survive(x, keep.id, `تمام ✅ جمعنا الطلبين في شحنة واحدة.`, "merged");
    }
    if (wants === "merge") { // one of them is packed or out: too late to put them together
        if (since(x.row.asked_at) < MIN) return;
        return askTwin(x, f, "الطلب الأول اتجهز وطالع مع شركة الشحن، فمش هينفع نجمعهم في شحنة واحدة 🙏");
    }
    if (wants === "keep") {
        if (!(await move(x, { twin_answer: "keep", order_ok_at: x.row.order_ok_at || now() }))) return;
        // They want both: the other is not asked «كده تمام؟» again.
        if (f.kind === "open" && lower(other.status) === "waiting") await open(x.businessId, x.s, x.phone, other as unknown as StepOrder, { order_ok_at: now(), twin_of: null });
        return advance(x, { lead: "تمام 👌 هنبعتلك الطلبين." });
    }
    if (wants === "one") {
        const both = lower(f.first.status) === lower(f.second.status);
        // The same products twice: whichever goes, it is the same to them. The confirmed one stays.
        if (f.same || f.kind === "out") return drop(both || lower(f.first.status) === "pending" || f.kind === "out" ? "second" : "first");
        if (!(await move(x, { step: "twin_pick", asked_at: now() }))) return;
        await send(x, "twin_pick", `تحب نلغي أنهي طلب فيهم؟\n\n1️⃣ *الأول:* ${f.values.twin1}\n💵 ${f.values.twin1_due} جنيه\n\n2️⃣ *التاني:* ${f.values.twin2}\n💵 ${f.values.twin2_due} جنيه`,
            [{ id: "first", title: "الغي الأول" }, { id: "second", title: "الغي التاني" }, { id: "none", title: TWIN_NONE_BUTTON }]);
        return;
    }
    if (wants === "none") {
        const targets = f.kind === "out" ? [f.second] : [f.first, f.second];
        if (!(await mayCancel(x, targets.map(t => t.id)))) return;
        if (!(await move(x, { twin_answer: "cancel_both", step: "done", result: "cancelled", done_at: now() }))) return;
        const gone: boolean[] = [];
        for (const t of targets) gone.push(await cancelOrder(x.businessId, t.id, x.phone, "other", "العميل لغى الطلبين من الواتساب", ["waiting", "pending"]));
        if (gone.some(g => !g)) { await note(other.id, "العميل عايز يلغي الطلبين: السيستم ماقدرش يلغي ده لوحده، كلّمه."); }
        await askCancelReason(x.businessId, x.phone, x.o.id, "تم إلغاء الطلبين. ممكن تقولنا السبب؟ يهمنا نعرف 🌸\nولو ضغطت بالغلط ابعتلنا هنا ونرجّعهم.");
        return;
    }
    return drop(wants);

    async function drop(which: "first" | "second") {
        const gone = f![which], stays = which === "first" ? f!.second : f!.first;
        // Only the new one is wanted, and the other is with the courier: nobody but a person can stop it.
        if (f!.kind === "out" && which === "first") {
            return toPerson(x, `العميل عايز الطلب الجديد بس، ومش عايز القديم #${ref(gone)} اللي اتشحن: كلّمه، ولو مصمم وقّف القديم مع شركة الشحن.`,
                "تمام 👌 وصلنا إن حضرتك عايز الطلب الجديد بس. هنكلمك بخصوص الطلب اللي في الطريق ونأكد معاك.", { twin_answer: "person" });
        }
        if (!(await mayCancel(x, [gone.id]))) return;
        if (!(await move(x, { twin_answer: "cancel_one" }))) return;
        await betterAddress(x.businessId, stays, gone, x.s);
        if (!(await cancelOrder(x.businessId, gone.id, x.phone, "duplicate", `العميل عنده أوردر تاني #${ref(stays)} ولغى ده من الواتساب`, ["waiting", "pending"]))) {
            return toPerson(x, `العميل عايز يلغي الطلب ${name(gone)} (#${ref(gone)}) ويسيب #${ref(stays)}: السيستم ماقدرش يلغيه لوحده.`, "تمام 🌸 هنلغي الطلب ده ونكلمك نأكد التاني.", { twin_answer: "person" });
        }
        const text = f!.kind === "out" ? `تمام ✅ لغينا الطلب الجديد، والطلب الأول هيوصلك زي ما هو 🌸` : `تمام ✅ لغينا الطلب ${name(gone)}.`;
        return survive(x, stays.id, text, "cancelled");
    }
}

const ref = (o: { id: string; ref_code?: string | null }) => String(o.ref_code || o.id.slice(0, 8)).toUpperCase();
const TWIN_DONE: Record<string, string> = { merge: "دمجناهم", cancel_one: "لغينا واحد منهم", keep: "قلناله هنبعت الاتنين" };
const MERGE_WHY: Record<string, string> = { status: "حالة واحد منهم اتغيرت", money: "فيه فلوس مدفوعة على واحد منهم", unmapped: "فيه منتج مش متربط", mismatch: "إجمالي واحد منهم مش مظبوط" };

/** Settings → «إلغاء الطلب» may leave cancelling to a person, always or for some orders. */
async function mayCancel(x: X, ids: string[]): Promise<boolean> {
    for (const id of ids) {
        if (x.s.auto_cancel && !(await orderExcepted(x.businessId, id, x.s.auto_cancel_rule))) continue;
        await toPerson(x, "العميل عايز يلغي من طلبيه الاتنين على الواتساب: كلّمه قبل ما تلغي (من الاستثناءات اللي مابتتلغيش لوحدها).", "تمام، وصلنا طلبك 🌸 هنكلمك حالاً بخصوص الإلغاء.", { twin_answer: "person" });
        return false;
    }
    return true;
}

/** The order that stays takes the other's address when that is the one good enough to deliver to (the same governorate only: its shipping is the same). */
async function betterAddress(businessId: string, keep: { id: string; customer_info: unknown }, gone: { customer_info: unknown }, s: WhatsAppSettings) {
    const a = (keep.customer_info || {}) as Info, b = (gone.customer_info || {}) as Info;
    if (!b.address || a.governorate !== b.governorate) return;
    const full = (i: Info) => readAddress(i.address, { rule: s.address_check, governorate: i.governorate }).complete;
    if (!full(a) && full(b)) await admin.rpc("order_info_patch", { p_order: keep.id, p_patch: { address: b.address, address_original: a.address_original ?? a.address ?? null }, p_old_address: a.address ?? null });
}

/** After merging or cancelling one: on with the order that stays. */
async function survive(x: X, id: string, text: string, result: string) {
    let y = x;
    if (id !== x.o.id) {
        await move(x, { step: "done", result, done_at: now() });
        const at = await load(x.businessId, id);
        if (!at) return;
        if (waiting(at.o)) {
            const opened = await open(x.businessId, x.s, x.phone, at.o, { order_ok_at: now() });
            if (!opened) return;
            y = opened;
        } else y = { ...x, o: at.o, row: at.row ?? x.row };
    } else {
        const at = await load(x.businessId, id);
        if (!at || !(await move(x, { order_ok_at: x.row.order_ok_at || now() }))) return;
        y.o = at.o;
    }
    if (waiting(y.o)) return advance(y, { lead: result === "merged" ? `${text}\n🛍️ ${await itemsOf(y)}\n💵 المطلوب عند الاستلام: ${due(y.o)} جنيه` : text });
    // Confirmed before (or on its way): nothing left to ask.
    const done = ["shipped", "hold to redeliver"].includes(lower(y.o.status)) ? "" : `\n\n${await confirmedText(x.businessId)}`;
    await say(x.businessId, x.phone, `${text}${result === "merged" ? `\n🛍️ ${await itemsOf(y)}\n💵 المطلوب عند الاستلام: ${due(y.o)} جنيه` : ""}${done}`, y.o.id);
}

// ---------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------

/** What keeps an order whose steps are done for a moderator. */
async function blockers(x: X): Promise<string[]> {
    const out: string[] = [];
    if ((x.o.order_items || []).some(i => !i.variant_id)) out.push("منتج مش متربط");
    if (JSON.stringify(x.o.tags || "").includes("total-mismatch")) out.push("الإجمالي مش مظبوط");
    const others = (await customerOrders(x.businessId, [x.o.customer_info?.phone, x.o.customer_info?.phone2], x.o.id))
        .filter(o => ["waiting", "pending", "processing", "prepared"].includes(o.status) && !(x.row.twin_answer === "keep" && o.id === x.row.twin_of));
    if (others.length) {
        const { data: kept } = await admin.from(TABLE).select("order_id").eq("twin_of", x.o.id).eq("twin_answer", "keep");
        const left = others.filter(o => !(kept || []).some(k => k.order_id === o.id));
        if (left.length) out.push(`عنده أوردر تاني مفتوح (#${left[0].ref})`);
    }
    const shipping = await shippingNote(x.businessId, x.o);
    if (shipping) out.push(shipping);
    // The deposit answers for how they take their parcels.
    const paid = x.row.deposit_state === "paid";
    if (await orderExcepted(x.businessId, x.o.id, x.s.auto_confirm_rule, undefined, paid ? ["delivery_rate"] : [])) out.push("من الاستثناءات اللي مابتتأكدش لوحدها");
    return out;
}

/** All answered: confirmed, or left to a moderator. `direct`: confirmed by the address they sent, the time asked after. */
async function finish(x: X, opts: { lead?: string; direct?: boolean } = {}): Promise<void> {
    const first = opts.lead || "", time = x.row.delivery_time;
    const how = `${opts.direct && !time ? "بعت العنوان الكامل" : "كمّل خطوات التأكيد"}${time ? ` (الميعاد: ${time})` : ""}`;
    const review = async (why: string, text: string) => {
        if (!(await move(x, { step: "review", result: "review" }))) return;
        await note(x.o.id, `العميل ${how} على الواتساب، ومحتاج مودريتور: ${why}`);
        await say(x.businessId, x.phone, lead(first, text), x.o.id);
        await after(x);
    };
    const why = await blockers(x);
    if (!why.length && x.row.deposit_state === "proof") {
        if (!(await move(x, { step: "review", result: "deposit" }))) return;
        await note(x.o.id, `العميل ${how} وبعت صورة الديبوزت: راجعها من «تحويلات للمراجعة»، وأول ما تأكدها الأوردر هيتأكد لوحده.`);
        await say(x.businessId, x.phone, lead(first, "وصلنا كل حاجة ✅ بنراجع التحويل دلوقتي، وأول ما يتأكد هنأكدلك الطلب على طول 🌸"), x.o.id);
        return;
    }
    if (why.length) return review(why.join("، "), "شكراً ليك 🌸 وصلنا كل التفاصيل، وهنراجع الطلب ونأكده مع حضرتك في أقرب وقت.");

    const late = !!opts.direct && !time;
    if (!(await move(x, { step: late ? "after" : "done", result: "confirmed", done_at: now(), asked_at: now(), nudged_at: null }))) return;
    const r = await moveToPending(x.businessId, x.o.id, x.phone, `العميل ${how} على الواتساب`);
    if (r === "gone") return; // a moderator was faster
    if (r !== "confirmed") return review(r.refused, "شكراً ليك 🌸 وصلنا كل التفاصيل، وهنراجع الطلب ونأكده مع حضرتك في أقرب وقت.");
    if (late) {
        await askTime(x, "after", lead(first, `${await confirmedText(x.businessId)}\n\n🕒 فاضل سؤال أخير: إيه موعد التوصيل المناسب مع حضرتك؟`));
        await rules(x);
        return;
    }
    await sayDone(x, lead(first, await confirmedText(x.businessId, time)));
    await after(x);
}

/** «تم التأكيد» at the top of the offer (upsell.ts) in one message; no offer: on its own. */
async function sayDone(x: X, text: string) {
    let offered = "";
    try { offered = await offerUpsell(x.businessId, x.o.id, x.phone, text); } catch (e) { console.error("whatsapp upsell", e); }
    if (!/^(carousel|offered [1-9])/.test(offered)) await say(x.businessId, x.phone, text, x.o.id);
}

/** The owner's rules about «تأكيد» («الأتمتة») see it once, when the steps are done; not when the steps asked for the deposit themselves. */
async function rules(x: X) {
    if (x.row.deposit_state) return;
    try { await runReplyFlows(x.businessId, x.o.id, x.phone, "تأكيد الطلب", `confirm:${x.o.id}`); } catch (e) { console.error("whatsapp rules", e); }
}

/** After an order is done: the owner's rules, and the other order they said they want as well. */
async function after(x: X) {
    await rules(x);
    if (x.row.twin_answer !== "keep" || !x.row.twin_of) return;
    const at = await load(x.businessId, x.row.twin_of);
    if (!at?.row || !waiting(at.o) || !["order", "twin", "address", "contact", "time"].includes(at.row.step)) return;
    const y: X = { ...x, row: at.row, o: at.o };
    // The same place and number: nothing to ask twice.
    const place = (o: StepOrder) => plain(`${o.customer_info?.address} ${o.customer_info?.governorate}`);
    if (x.row.contact_ok_at && (place(x.o) === place(y.o)) && !(await move(y, { contact_ok_at: now(), delivery_time: x.row.delivery_time }))) return;
    if (y.row.delivery_time) await admin.from("orders").update({ notes: withLine(y.o.notes, TIME_LINE, y.row.delivery_time) }).eq("id", y.o.id);
    await advance(y, { lead: `وبالنسبة لطلبك التاني: ${await itemsOf(y)}` });
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

const TAP = /^cf:(\w+):(\w+):([0-9a-f-]{36})$/;
const tapOf = (payload: unknown) => {
    const list = (payload as { interactive?: { list_reply?: { id?: string } } } | null)?.interactive?.list_reply?.id;
    const m = TAP.exec(list || tappedButtonId(payload));
    return m && { step: m[1] as Step, answer: m[2], orderId: m[3] };
};

/** The order a message is about, with its row; one whose confirmation went out before the steps were on starts them here. */
async function find(businessId: string, m: Incoming, s: WhatsAppSettings, tapped?: string): Promise<X | null> {
    let id: string | null = tapped || null;
    if (!id && m.context_id) {
        const { data } = await admin.from("whatsapp_messages").select("order_id").eq("wa_message_id", m.context_id).eq("business_id", businessId).limit(1).maybeSingle();
        id = data?.order_id ?? null;
    }
    if (!id) {
        const { data } = await admin.from(TABLE).select("order_id").eq("business_id", businessId).eq("customer_phone", m.customer_phone)
            .not("step", "in", "(review,person,done)").gte("asked_at", new Date(Date.now() - 7 * 24 * HOUR).toISOString()).order("asked_at", { ascending: false }).limit(5);
        // The newest question about an order that is still open.
        for (const r of data || []) {
            const { data: o } = await admin.from("orders").select("status").eq("id", r.order_id).maybeSingle();
            if (["waiting", "pending", "processing", "prepared"].includes(lower(o?.status))) { id = r.order_id; break; }
        }
    }
    id ??= await orderAskedAbout(businessId, m.customer_phone, null);
    const at = id ? await load(businessId, id) : null;
    if (!at) return null;
    if (at.row) {
        const x: X = { businessId, s, phone: m.customer_phone, row: at.row, o: at.o };
        // Put back to Waiting by the team after it was confirmed: from the start.
        if (at.row.step === "done" && waiting(at.o) && !(await move(x, { ...FRESH, step: "order" }))) return null;
        return x;
    }
    if (!waiting(at.o) || !(await askedToConfirm(at.o.id))) return null;
    return open(businessId, s, m.customer_phone, at.o, { step: "order" });
}
const FRESH = { order_ok_at: null, contact_ok_at: null, address_at: null, delivery_time: null, asks: 0, nudged_at: null, done_at: null, result: null } satisfies Partial<StepRow>;

/** The last thing we wrote to them came from one of the team, by hand. */
async function talkingToTeam(x: X): Promise<boolean> {
    const { data } = await admin.from("whatsapp_messages").select("sent_by, template_name").eq("business_id", x.businessId).eq("customer_phone", x.phone).eq("direction", "out").neq("type", "note")
        .order("sent_at", { ascending: false }).limit(1);
    return !!data?.[0]?.sent_by?.includes("@") && !data[0].template_name;
}

/**
 * A customer's message, as an answer to the steps. True: handled (the rules about replies do not see it). False: not
 * one; the rest of auto-confirm.ts, the rules and the team take it.
 */
export async function flowReply(businessId: string, m: Incoming, s: WhatsAppSettings): Promise<boolean> {
    const tap = tapOf(m.payload);
    const x = await find(businessId, m, s, tap?.orderId);
    if (!x) return false;
    const text = plain(m.body);
    if (!waiting(x.o)) return lateAnswer(x, m, tap);

    const yes = tap ? tap.answer === "yes" : isYes(m.body) || /^تاكيد كاش/.test(text), edit = tap ? tap.answer === "edit" : EDIT.test(text);

    // «تمام ماشي» to a moderator's «ألغيهولك وتطلبه لما تجهز؟» is theirs to read, not an answer to the step. Only an
    // address or a number, when that is what we wait for, is still taken; and the buttons are always ours.
    if (m.type === "text" && !CANCEL.test(text) && await talkingToTeam(x)) {
        const asked = ["address", "contact", "edit"].includes(x.row.step);
        if (asked && await takePhone(x, m) || await takeAddress(x, m, asked)) return true;
        return yes || edit;
    }

    // An answer about the older order while they are being asked about the two: kept, and the question comes back.
    if (!x.row.twin_answer && x.row.step !== "twin" && x.row.step !== "twin_pick") {
        const { data: q } = await admin.from(TABLE).select("order_id").eq("twin_of", x.o.id).in("step", ["twin", "twin_pick"]).is("twin_answer", null).limit(1);
        const at = q?.length ? await load(businessId, q[0].order_id) : null;
        if (at?.row && waiting(at.o)) {
            const y: X = { ...x, row: at.row, o: at.o };
            if (yes && !x.row.order_ok_at) await move(x, { order_ok_at: now() });
            const wants = TAPPED[text] || twinSay(m.body, y.row.step === "twin_pick");
            if (wants && !yes) { await answerTwin(y, wants); return true; }
            if (yes) { if (since(y.row.asked_at) > MIN) await advance(y); return true; }
        }
    }

    // They answered about the two orders, and now say something else («وليس القديم»): a person puts the two right.
    if (m.type === "text" && ["merge", "cancel_one", "keep"].includes(x.row.twin_answer || "") && !["review", "person", "done"].includes(x.row.step) && since(x.row.asked_at) < 30 * MIN) {
        const says = twinSay(m.body);
        if (says && says !== "keep" && says !== "merge") {
            await toPerson(x, `العميل غيّر كلامه عن طلبيه الاتنين: كتب «${cut(String(m.body), 120)}» بعد ما ${TWIN_DONE[x.row.twin_answer!]}. كلّمه وظبّط الاتنين قبل التأكيد.`,
                "تمام 👌 وصلنا كلامك، وهنكلمك نظبط الطلبين مع حضرتك.");
            return true;
        }
    }

    // A button of an earlier question: the one that is open is asked again, if that was a while ago. «محتاج تعديل» always counts.
    const about: Step | null = tap?.step ?? (m.type === "button" && (yes || edit) ? "order" : null);
    if (about && yes && about !== x.row.step && !["review", "person", "twin", "twin_pick"].includes(x.row.step) && !(about === "order" && !x.row.order_ok_at)) {
        if (since(x.row.asked_at) > 2 * MIN) await advance(x);
        return true;
    }
    if (tap?.step === "contact" && edit && x.row.step !== "contact") { await askEdit(x); return true; }
    if (about === "order" && edit) { await wantsEdit(x, m); return true; }

    switch (x.row.step) {
        case "twin": case "twin_pick": {
            const wants = tap ? (tap.step === "twin" || tap.step === "twin_pick" ? tap.answer as TwinSay : null) : TAPPED[text] || twinSay(m.body, x.row.step === "twin_pick");
            if (wants) { await answerTwin(x, wants); return true; }
            if (CANCEL.test(text)) { await answerTwin(x, "one"); return true; }
            if (yes) { if (since(x.row.asked_at) > MIN) await advance(x); return true; }
            return takeAddress(x, m, false);
        }
        case "order":
            if (yes) { if (await move(x, { order_ok_at: now() })) await advance(x); return true; }
            if (edit) { await wantsEdit(x, m); return true; }
            return takeAddress(x, m, false);
        case "deposit":
            if (yes) return true; // «تمام هحوّل»: the screenshot is what counts
            return takeAddress(x, m, false);
        case "address": {
            if (await takeAddress(x, m, true)) return true;
            if (yes) { if (since(x.row.asked_at) > MIN / 2) await askAddress(x, reading(x), "تمام 🌸 بس محتاجين العنوان كامل عشان المندوب يوصلك."); return true; }
            if (edit) { await wantsEdit(x, m); return true; }
            return notWritten(x, m);
        }
        case "contact":
            if (yes) { if (await move(x, { contact_ok_at: now() })) await advance(x); return true; }
            if (await takePhone(x, m) || await takeAddress(x, m, true)) return true;
            if (edit) { await askEdit(x); return true; }
            // The number we have, typed again: that is a yes.
            if (phonesIn(String(m.body || "")).length && text.split(" ").length <= 5) { if (await move(x, { contact_ok_at: now() })) await advance(x); return true; }
            return false;
        case "edit":
            if (await takePhone(x, m) || await takeAddress(x, m, true)) return true;
            if (yes) { if (await move(x, { contact_ok_at: now() })) await advance(x); return true; }
            if (edit) return true;
            if (await notWritten(x, m)) return true;
            if (!text) return false;
            await toPerson(x, `العميل عايز يعدّل في الطلب: «${cut(String(m.body), 200)}». شوف الشات وعدّل الأوردر قبل التأكيد.`, "تمام 👌 وصلنا كلامك، وهنعدّله ونأكد مع حضرتك.");
            return true;
        case "time": case "after": {
            const time = tap && (tap.step === "time" || tap.step === "after") ? m.body : typedTime(m.body);
            if (time) { await takeTime(x, time); return true; }
            if (edit) { await askEdit(x); return true; }
            return takeAddress(x, m, false);
        }
        case "review": case "person":
            // Fine after all, and nothing written since for a person to read: on with the steps.
            if (yes && x.row.step === "person") {
                const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("customer_phone", x.phone)
                    .eq("direction", "in").neq("type", "button").neq("wa_message_id", m.wa_message_id || "").gt("created_at", x.row.updated_at);
                if (count) await say(businessId, x.phone, "تمام 🌸 وصلنا كلامك، وهنراجع الطلب ونكلمك نأكده.", x.o.id);
                else if (await move(x, { order_ok_at: x.row.order_ok_at || now(), asks: 0 })) await advance(x);
                return true;
            }
            return takeAddress(x, m, false);
        default:
            return false;
    }
}

/** «محتاج تعديل» to the order: a moderator reads what they want in the chat. */
const wantsEdit = (x: X, m: Incoming) => toPerson(x, `العميل ${m.type === "text" ? `كتب «${cut(String(m.body), 150)}»` : "داس «محتاج تعديل»"} على الواتساب: شوف الشات وعدّل الأوردر قبل التأكيد.`,
    "أكيد 👌 اكتبلنا هنا تحب تغيّر إيه (المنتج، العدد، العنوان أو رقم التليفون)، وهنعدّله ونأكدلك على طول.");

/** «محتاج تعديل» to the address and number. */
async function askEdit(x: X) {
    if (!(await move(x, { step: "edit", asked_at: now(), contact_ok_at: null }))) return;
    await say(x.businessId, x.phone, "أكيد 👌 ابعتلنا هنا العنوان الصح بالتفصيل، أو رقم الموبايل الصح، وهنعدّله ونكمل على طول.", x.o.id);
}

/** A voice note or a picture where words are needed. */
async function notWritten(x: X, m: Incoming): Promise<boolean> {
    if (!["audio", "image", "video", "sticker", "document"].includes(String(m.type))) return false;
    await note(x.o.id, `العميل بعت ${m.type === "audio" ? "فويس" : "صورة أو ملف"} بدل العنوان: ${m.type === "audio" ? "اسمعه" : "شوفها"} من الشات وكمّل العنوان.`);
    if (m.type === "sticker" || since(x.row.nudged_at) < 10 * MIN) return true;
    await move(x, { nudged_at: now() });
    await say(x.businessId, x.phone, "معلش 🙏 محتاجين العنوان مكتوب في رسالة عشان يتسجل على الشحنة: المنطقة، الشارع، رقم العمارة، الدور ورقم الشقة، أو علامة مميزة جنبك.", x.o.id);
    return true;
}

/** Another number to call: beside theirs on the parcel (their chat is found by the first), and in the notes. */
async function takePhone(x: X, m: Incoming): Promise<boolean> {
    const known = phonesOf(x.o), fresh = phonesIn(String(m.body || "")).filter(p => !known.includes(p));
    if (m.type !== "text" || !fresh.length) return false;
    const info = x.o.customer_info || {};
    const { data: ok } = await admin.rpc("order_info_patch", { p_order: x.o.id, p_patch: { phone2: fresh[0] }, p_old_address: info.address ?? null });
    if (!ok) return false;
    x.o.customer_info = { ...info, phone2: fresh[0] };
    x.o.notes = withLine(x.o.notes, PHONE_LINE, fresh[0]);
    await admin.from("orders").update({ notes: x.o.notes }).eq("id", x.o.id);
    // An address in the same message is taken with it.
    if (readAddressMessage(m.body, { ...rule(x), asked: true, base: info.address }).kind === "address") return false;
    if (await move(x, { contact_ok_at: now() })) await advance(x, { lead: `تمام ✅ المندوب هيكلمك على ${fresh[0]}.` });
    return true;
}

/** The time that suits them, in the order's notes (the courier's label and sheet print them). */
async function saveTime(x: X, time: string) {
    x.o.notes = withLine(x.o.notes, TIME_LINE, time);
    if (editable(x.o)) await admin.from("orders").update({ notes: x.o.notes }).eq("id", x.o.id);
}

async function takeTime(x: X, time: string) {
    const late = x.row.step === "after" || !waiting(x.o);
    if (!(await move(x, { delivery_time: time, ...(late ? { step: "done" as const } : {}) }))) return;
    await saveTime(x, time);
    if (!late) return advance(x);
    await sayDone(x, `تمام ✅ سجلنا الميعاد المناسب ليك: *${time}*، والمندوب هيكلمك قبل ما يوصل.\nهنبعتلك رقم البوليصة أول ما يتشحن 🌸`);
    await after(x);
}

/**
 * An address in the message, put on the order: whole, a missing piece, or a correction. One good enough to deliver to
 * confirms the order at once (the owner's rule: they took the trouble); else what is still missing is asked for.
 * `asked`: we asked for it, so a piece is enough; not asked, only what is clearly an address.
 */
async function takeAddress(x: X, m: Incoming, asked: boolean): Promise<boolean> {
    if (m.type && !["text", "location"].includes(m.type)) return false;
    const missing = x.row.step === "address" ? reading(x).missing : undefined;
    const got = readAddressMessage(m.body, { ...rule(x), asked, missing, base: x.o.customer_info?.address });
    if (got.kind === "none") return false;
    if (got.kind === "same") {
        if (x.row.step === "contact" || x.row.step === "edit") { if (await move(x, { contact_ok_at: now() })) await advance(x); return true; }
        if (x.row.step !== "address") return false;
        await toPerson(x, `العميل بيقول العنوان زي ما هو مكتوب، وهو ناقص: ${missingText(reading(x))}. كلّمه وكمّله.`, "تمام 🌸 هنراجع العنوان ونكلمك نأكد الطلب.");
        return true;
    }
    if (!(await putAddress(x, got.text))) return false;
    const r = reading(x);

    if (wantsMore(m.body) || x.row.step === "review" || x.row.step === "person") {
        await toPerson(x, `العميل بعت عنوانه على الواتساب واتضاف للأوردر، ومحتاج مودريتور${x.row.step === "review" || x.row.step === "person" ? " يكمّل" : ": الرسالة فيها طلب تاني، شوف الشات"}.`, "تمام ✅ ضفنا العنوان لطلبك، وهنراجع باقي كلامك ونأكد مع حضرتك.", { address_at: now() });
        return true;
    }
    if (r.complete) {
        await fixGovernorate(x.businessId, x.o);
        const at = now();
        if (!(await move(x, { address_at: at, order_ok_at: x.row.order_ok_at || at, contact_ok_at: at }))) return true;
        await advance(x, { direct: true, lead: `ضفنا العنوان لطلبك ✅\n📍 "${addressLine(x.o)}"` });
        return true;
    }
    // People write an address in pieces: a few seconds for the rest, and the last piece asks for what is missing.
    await new Promise(done => setTimeout(done, PIECES));
    const { data: newer } = await admin.from("whatsapp_messages").select("wa_message_id").eq("business_id", x.businessId).eq("customer_phone", x.phone).eq("direction", "in")
        .order("sent_at", { ascending: false }).order("created_at", { ascending: false }).limit(1);
    if (newer?.[0] && m.wa_message_id && newer[0].wa_message_id !== m.wa_message_id) return true;
    const at = await load(x.businessId, x.o.id);
    if (!at?.row || !waiting(at.o)) return true;
    const y: X = { ...x, row: at.row, o: at.o };
    if (!reading(y).complete && await move(y, { address_at: now(), order_ok_at: y.row.order_ok_at || now() })) await askAddress(y, reading(y), "تمام ✅ وصلنا.");
    return true;
}
const PIECES = Number(process.env.CONFIRM_PIECES_MS || 6000);

/** Onto the order as it is now, even when another message changes it at the same moment. False: it says nothing new. */
async function putAddress(x: X, text: string): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
        const info = x.o.customer_info || {}, base = String(info.address || "");
        const merged = mergeAddress(base, text, rule(x));
        // The address we have, written again: as good as a new one, unless a person is on it.
        if (!merged.changed) return i > 0 || (x.row.step !== "review" && x.row.step !== "person");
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

/** Answers that still count once the order is confirmed and not yet with the courier. */
async function lateAnswer(x: X, m: Incoming, tap: ReturnType<typeof tapOf>): Promise<boolean> {
    if (!editable(x.o)) return false;
    const mine = x.row.result === "confirmed" || x.row.step === "time" || x.row.step === "after";
    const time = tap && (tap.step === "time" || tap.step === "after") ? m.body : x.row.step === "time" || x.row.step === "after" ? typedTime(m.body) : null;
    if (time) {
        if (x.row.delivery_time && x.row.step === "done") {
            if (x.row.delivery_time !== time && await move(x, { delivery_time: time })) {
                await saveTime(x, time);
                await say(x.businessId, x.phone, `تمام ✅ غيّرنا الميعاد لـ *${time}*.`, x.o.id);
            }
        } else await takeTime(x, time);
        return true;
    }
    const text = plain(m.body), edit = tap ? tap.answer === "edit" : EDIT.test(text);
    if (edit && (tap || m.type === "button" || mine)) {
        await note(x.o.id, "العميل عايز يعدّل بعد التأكيد: شوف الشات قبل ما يتشحن.");
        await say(x.businessId, x.phone, "أكيد 👌 اكتبلنا هنا تحب تغيّر إيه، وهنشوفه قبل ما الطلب يتشحن.", x.o.id);
        return true;
    }
    // The rest of the address, sent just after it confirmed the order.
    if (mine && since(x.row.address_at) < 30 * MIN && m.type === "text") {
        const got = readAddressMessage(m.body, { ...rule(x), asked: true, base: x.o.customer_info?.address });
        if (got.kind === "address" && got.reading.marks >= 1 && !wantsMore(m.body) && await putAddress(x, got.text)) {
            await say(x.businessId, x.phone, `تمام ✅ ضفناه على العنوان:\n📍 "${addressLine(x.o)}"`, x.o.id);
            return true;
        }
    }
    // Tapped after a moderator confirmed it: only the time is left to ask.
    const yes = tap ? tap.answer === "yes" : m.type === "button" && isYes(m.body);
    if (yes && x.row.result !== "confirmed" && !x.row.delivery_time && x.row.step !== "after" && await move(x, { step: "after", asked_at: now() })) {
        await askTime(x, "after", "طلبك متأكد ✅ وهيتشحن قريب.\n\n🕒 إيه موعد التوصيل المناسب مع حضرتك؟");
    }
    return !!tap || yes;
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
    const { data: other } = await admin.from(TABLE).select("step, twin_of, twin_answer, asked_at, created_at").eq("order_id", twinOf).maybeSingle();
    if (!other || other.twin_of !== orderId || other.twin_answer || ["review", "person", "done"].includes(other.step) || since(other.asked_at) > 12 * HOUR) return true;
    const later = Date.parse(mine.created_at) - Date.parse(other.created_at) || (orderId > twinOf ? 1 : -1);
    if (later < 0) return true;
    await admin.from(TABLE).delete().eq("order_id", orderId);
    await note(orderId, `العميل ليه أوردر تاني #${twinOf.slice(0, 8).toUpperCase()}: اتبعتله سؤال واحد عن الاتنين على الواتساب.`);
    return false;
}

/** The first message is out (`template`): the steps start from it, whatever was answered before. */
export async function recordFirst(businessId: string, orderId: string, phone: string, template: string, plan: FirstPlan) {
    const asksTwin = template === TWIN_TEMPLATE || template === TWIN_OUT_TEMPLATE;
    const step: Step = asksTwin ? "twin" : template === ADDRESS_TEMPLATE ? "address" : "order";
    const { error } = await admin.from(TABLE).upsert({
        order_id: orderId, business_id: businessId, customer_phone: phone, ...FRESH, step, first_message: template, asked_at: now(), asks: step === "address" ? 1 : 0,
        ...(plan.twinOf ? { twin_of: plan.twinOf, twin_answer: null } : {}), updated_at: now(),
    }, { onConflict: "order_id" });
    if (error) console.error("confirm flow", error.message);
}

// ---------------------------------------------------------------------------
// The deposit (prepay.ts), and the hourly run
// ---------------------------------------------------------------------------

/** An order agreed on in the chat (the AI salesperson) that waits only for its deposit: once paid, the time is asked and it is confirmed. */
export async function onlyDeposit(businessId: string, orderId: string, phone: string, need: DepositNeed) {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = stepsOn(s) ? await load(businessId, orderId) : null;
    if (at) await open(businessId, s, phone, at.o, { step: "deposit", asked_at: now(), order_ok_at: now(), contact_ok_at: now(), deposit_state: "asked", deposit_reason: need.reason, deposit_amount: need.amount });
    await startDeposit(businessId, orderId, phone, need);
}

/** A moderator asks for the deposit from the order's card; the steps go on from it. False: the message did not go out. */
export async function askDeposit(businessId: string, orderId: string, need: DepositNeed): Promise<boolean> {
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config), at = await load(businessId, orderId);
    const phone = at?.row?.customer_phone || phonesIn(String(at?.o.customer_info?.phone || ""))[0];
    if (!at || !waiting(at.o) || !phone || !(await startDeposit(businessId, orderId, phone, need))) return false;
    if (stepsOn(s)) await open(businessId, s, phone, at.o, { step: "deposit", asked_at: now(), deposit_state: "asked", deposit_reason: need.reason, deposit_amount: need.amount });
    return true;
}

/**
 * The screenshot of the deposit arrived (it waits for a moderator), or a moderator saw the money, or did not find it.
 * «recorded»: written down by a moderator who confirms the order now; nothing is asked. False: the order is not in the steps.
 */
export async function depositMoved(businessId: string, orderId: string, state: "proof" | "paid" | "asked" | "recorded", text: string): Promise<boolean> {
    const at = await load(businessId, orderId);
    if (!at?.row || !waiting(at.o)) return false;
    const x: X = { businessId, s: whatsappSettingsOf((await businessOf(businessId))?.theme_config), phone: at.row.customer_phone, row: at.row, o: at.o };
    if (state === "recorded") return move(x, { deposit_state: "paid" });
    if (!stepsOn(x.s)) return false;
    if (state === "asked") {
        if (await move(x, { deposit_state: null })) await advance(x, { lead: text });
        return true;
    }
    if (!(await move(x, { deposit_state: state }))) return false;
    // All answered before the money was seen: confirmed now.
    await advance(x, { lead: text });
    return true;
}

/**
 * Hourly, 10:00 to 21:00 in Cairo (cron/whatsapp-outbox): one reminder to whoever stopped in the middle, while a
 * message is still free of a template (24 hours from their last one); and the offer of an order confirmed by its address, when the
 * time was never answered.
 */
export async function runConfirmTimers(): Promise<number> {
    const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Africa/Cairo" }));
    if (hour < 10 || hour >= 21) return 0;
    const { data, error } = await admin.from(TABLE).select("*").is("nudged_at", null).in("step", ["twin", "twin_pick", "address", "contact", "edit", "time", "after"])
        .gte("asked_at", new Date(Date.now() - 23 * HOUR).toISOString()).lte("asked_at", new Date(Date.now() - HOUR).toISOString()).order("asked_at").limit(500);
    if (error || !data?.length) return 0;
    // Who said what since yesterday, for all of them in a few reads. Those who never answered stay in this list all day,
    // so it is long after a busy one: cut short, the ones who stopped half way would wait behind them.
    const talks = new Map<string, { direction: string; sent_at: string; sent_by: string | null; template_name: string | null }[]>(), phones = [...new Set((data as StepRow[]).map(r => r.customer_phone))];
    for (let i = 0; i < phones.length; i += 40) {
        const { data: ms } = await admin.from("whatsapp_messages").select("business_id, customer_phone, direction, sent_at, sent_by, template_name").in("customer_phone", phones.slice(i, i + 40))
            .gte("sent_at", new Date(Date.now() - 23 * HOUR).toISOString()).order("sent_at", { ascending: false }).limit(1000);
        for (const m of ms || []) { const k = `${m.business_id} ${m.customer_phone}`; if (!talks.has(k)) talks.set(k, []); talks.get(k)!.push(m); }
    }
    let sent = 0;
    for (const row of data as StepRow[]) {
        const s = whatsappSettingsOf((await businessOf(row.business_id))?.theme_config);
        if (!stepsOn(s) || since(row.asked_at) < (row.step === "after" ? HOUR : Math.max(1, s.confirm_steps.nudge_hours) * HOUR)) continue;
        const last = talks.get(`${row.business_id} ${row.customer_phone}`) || [], lastIn = last.find(m => m.direction === "in");
        // Never answered: the reminder of «الأتمتة» goes to them. Wrote last, or one of the team did: the team is on it.
        if (!lastIn || Date.parse(lastIn.sent_at) < Date.parse(row.created_at) || last[0].direction === "in" || (last[0].sent_by?.includes("@") && !last[0].template_name)) continue;
        const at = await load(row.business_id, row.order_id);
        if (!at?.row) continue;
        const x: X = { businessId: row.business_id, s, phone: row.customer_phone, row: at.row, o: at.o };
        if (row.step === "after") {
            if (editable(x.o) && await move(x, { nudged_at: now() })) { try { await offerUpsell(x.businessId, x.o.id, x.phone); } catch (e) { console.error("whatsapp upsell", e); } }
            continue;
        }
        if (!waiting(x.o) || !(await move(x, { nudged_at: now(), ...(row.step === "address" ? { asks: Math.min(row.asks, 2) } : {}) }))) continue;
        await advance(x, { lead: "فاكرينك 🌸 طلبك لسه محجوز، وفاضل خطوة بسيطة عشان نأكده." });
        sent++;
    }
    return sent;
}
