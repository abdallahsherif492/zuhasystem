import type { Meaning } from "@/lib/whatsapp/confirm-words";

/**
 * The map of the confirmation, in one place:
 *   nextStep    what the customer is asked next, from what is already settled;
 *   actOn       what each thing they can say does at each step;
 *   cancelWay   what cancelling means, by where the parcel is;
 *   offerReady  whether the offer may go out: only at a good end, with nothing open.
 * The engine (confirm-flow.ts) walks it, the page «خريطة التأكيد» draws it, and the tests try every pair of step and
 * meaning: a change here changes all three. Nothing else decides what a customer is told about confirming. Pure, no AI.
 */

export type Step =
    | "twin" | "twin_pick"                                  // two open orders of one customer
    | "order" | "deposit" | "address" | "contact" | "time"  // the way
    | "edit"                                                // «ابعت العنوان أو الرقم الصح»
    | "after"                                               // confirmed, only the time is missing
    | "later"                                               // put off to a day they named
    | "cancel"                                              // «تحب نلغي الطلب؟»
    | "pull"                                                // being taken out in the warehouse
    | "fee"                                                 // on its way: who pays the shipping
    | "review" | "person" | "done";

export const STEP_LABEL: Record<Step, string> = {
    twin: "عنده أوردرين", twin_pick: "بيختار أنهي أوردر", order: "الأوردر كده تمام؟", deposit: "مستنيين الديبوزت", address: "مستنيين العنوان الكامل",
    contact: "العنوان والموبايل كده تمام؟", time: "ميعاد التوصيل", edit: "بيصحّح العنوان أو الرقم", after: "متأكد، وناقص الميعاد", later: "مأجّل ليوم",
    cancel: "بنسأله يلغي ولا لأ", pull: "بيطلع من المخزن", fee: "مصاريف شحن المرفوض", review: "مراجعة مودريتور", person: "محتاج مودريتور", done: "خلص",
};

/** The steps where a question of ours is open and the answer is the customer's. */
export const ASKING: Step[] = ["twin", "twin_pick", "order", "deposit", "address", "contact", "edit", "time", "after", "later", "cancel", "fee"];
/** Nothing more is asked here: the team has it, or it is over. */
export const CLOSED: Step[] = ["review", "person", "done"];
export const isOpen = (step: Step | null | undefined) => !!step && !CLOSED.includes(step);

// ---------------------------------------------------------------------------
// The way
// ---------------------------------------------------------------------------

/** All that decides what happens next. */
export interface Facts {
    /** The order's status, in small letters. */
    status: string;
    /** Another open order of theirs, and nobody has said yet what to do with the two. */
    twin: boolean;
    /** «الأوردر كده تمام»; an address they send says it too. */
    orderOk: boolean;
    /** `due`: must pay ahead and has not. `proof`: the picture waits for a moderator. */
    deposit: "none" | "due" | "proof" | "paid" | "waived";
    /** Good enough to deliver to (lib/orders/address.ts). */
    addressFull: boolean;
    contactOk: boolean;
    time: boolean;
    /** They have just sent the address in full: that confirms the order (the owner's rule), and the time is asked after. */
    direct?: boolean;
    /** What only a person can settle, in words: a product not linked, one of the owner's exceptions. Looked up at the end only. */
    gate?: string[];
}
export type Next = "twin" | "order" | "deposit" | "address" | "contact" | "time" | "finish";

/** The one place that says what comes next. Two orders, the order, the deposit, the address and number, the time, and the end. */
export function nextStep(f: Facts): Next {
    if (f.twin) return "twin";
    if (!f.orderOk) return "order";
    if (f.deposit === "due") return "deposit";
    if (!f.addressFull) return "address";
    if (f.direct && f.deposit !== "proof") return "finish";
    if (!f.contactOk) return "contact";
    if (!f.time) return "time";
    return "finish";
}

/** At the end of the way: confirmed, or whose hands it is in. */
export function ending(f: Facts): "confirm" | "money" | "review" {
    if (f.gate?.length) return "review";
    return f.deposit === "proof" ? "money" : "confirm";
}

/** Null: the offer may go out. Else why not, in words. The offer comes once, after a good end: confirmed, a whole address, a time chosen, and nothing open. */
export function offerReady(f: Facts & { step?: Step | null }): string | null {
    if (f.status !== "pending") return f.status === "waiting" ? "الأوردر لسه ماتأكدش" : "الأوردر خرج من إيدينا";
    if (f.step && f.step !== "done" && f.step !== "after") return `لسه فيه حاجة مفتوحة مع العميل: ${STEP_LABEL[f.step]}`;
    if (f.twin) return "عنده أوردر تاني ولسه ماقالش نعمل فيهم إيه";
    if (f.deposit === "due" || f.deposit === "proof") return "الديبوزت لسه ماتأكدش";
    if (!f.addressFull) return "العنوان ناقص";
    if (!f.time) return "ميعاد التوصيل لسه ماتختارش";
    return null;
}

// ---------------------------------------------------------------------------
// Cancelling, by where the parcel is
// ---------------------------------------------------------------------------

/**
 * `now`: cancelled on its own, and the customer is told. `refund`: the same, but money was paid: a person. `warehouse`:
 * the paper is taken out first. `fee`: with the courier, the shipping has to be paid. `back`: on its way back already.
 */
export type CancelWay = "now" | "refund" | "warehouse" | "fee" | "back" | "gone" | "person";
export function cancelWay(o: { status: string; waybill: boolean; paid: number }): CancelWay {
    switch (o.status) {
        case "waiting": case "pending": case "unavailable": return o.waybill ? "warehouse" : o.paid > 0 ? "refund" : "now";
        case "processing": return "warehouse";
        case "prepared": case "shipped": case "hold to redeliver": case "hold_to_redeliver": return "fee";
        case "returning": case "returned": return "back";
        case "cancelled": case "canceled": return "gone";
        default: return "person";
    }
}

/** Put off by no more than this is only a delivery time; further than that the order waits, and we come back `EARLIER` days before. */
export const NEAR_DAYS = 6, EARLIER = 4;

// ---------------------------------------------------------------------------
// What each thing they say does
// ---------------------------------------------------------------------------

export type Act =
    | "next"     // the answer we wanted
    | "save"     // written on the order, and on to what is left
    | "repeat"   // the open question again, in short
    | "wait"     // the picture of the transfer is what counts
    | "fix"      // «ابعت العنوان أو الرقم الصح»
    | "write"    // a voice note cannot be printed on the parcel
    | "pick"     // which of the two
    | "cancel"   // cancelWay
    | "later"
    | "answer"   // their question, then ours again
    | "explain"  // why the deposit, once; the second time a person
    | "person"   // a moderator reads their words on the order's card
    | "team"     // left for the team in the chat, with one «وصلنا كلامك»
    | "status"   // where their order stands
    | "quiet";   // thanks, or their shop's automatic reply

export const ACT_LABEL: Record<Act, string> = {
    next: "يكمّل للخطوة اللي بعدها", save: "يتسجّل على الأوردر ونكمّل", repeat: "نعيد عليه السؤال المفتوح", wait: "نفكّره بصورة التحويل", fix: "نطلب منه العنوان أو الرقم الصح",
    write: "نطلبه مكتوب", pick: "نسأله أنهي أوردر فيهم", cancel: "مسار الإلغاء حسب مكان الشحنة", later: "نأجّله لليوم اللي قاله", answer: "نجاوبه ونعيد سؤالنا",
    explain: "نشرحله مرة، والتانية لمودريتور", person: "مودريتور، وكلامه مكتوب على الكارت", team: "نقوله وصلنا كلامك، ويظهر للفريق", status: "نقوله طلبه واقف فين", quiet: "مفيش حاجة تتقال",
};

type Row = { any: Act } & Partial<Record<Step, Act>>;
const twins = (a: Act) => ({ twin: a, twin_pick: a });
const ON: Record<Meaning, Row> = {
    yes: { any: "next", ...twins("repeat"), deposit: "wait", address: "repeat", time: "save", after: "save", later: "repeat", pull: "status", fee: "repeat", review: "status", done: "status" },
    keep: { any: "next", ...twins("repeat"), deposit: "wait", address: "repeat", time: "repeat", after: "repeat", pull: "person", review: "status", done: "status" },
    edit: { any: "person", contact: "fix", time: "fix", after: "fix" },
    drop: { any: "person" },
    cancel: { any: "cancel", ...twins("pick") },
    later: { any: "later", pull: "status", fee: "person" },
    time: { any: "save", pull: "status", fee: "person" },
    when: { any: "answer" },
    inspect: { any: "answer" },
    cod: { any: "answer", deposit: "explain" },
    no_deposit: { any: "team", deposit: "explain", fee: "person" },
    pay_how: { any: "team", deposit: "answer", fee: "answer" },
    paid: { any: "team", deposit: "wait", fee: "wait" },
    thanks: { any: "quiet" },
    media: { any: "team", address: "write", contact: "write", edit: "write" },
    auto: { any: "quiet" },
    other: { any: "team" },
};
/** What one message does at one step. Every pair has an answer: nothing a customer writes is met with silence by accident. */
export const actOn = (step: Step, said: Meaning): Act => ON[said][step] ?? ON[said].any;

// ---------------------------------------------------------------------------
// The drawing: what the page and the poster show
// ---------------------------------------------------------------------------

export type Tone = "good" | "stop" | "wait" | "person";
export type Lane = "start" | "way" | "end" | "cancel" | "side";
/** The switches and numbers a node is run by (Settings → WhatsApp); the page edits them in place. */
export type Control = "confirm" | "first" | "twins" | "address" | "deposit" | "times" | "gate" | "offer" | "cancel" | "warehouse" | "reminders" | "days" | "silent";
export interface MapNode {
    id: string; lane: Lane; title: string;
    /** What happens here, in one or two lines. */
    about: string;
    /** The rows of whatsapp_confirm_flow counted on it. */
    steps?: Step[];
    controls?: Control[];
    goes: { to: string; when: string; tone?: Tone }[];
}

export const MAP: MapNode[] = [
    {
        id: "new", lane: "start", title: "أوردر جديد نزل", about: "رسالة واحدة بس بتتبعت، حسب الأوردر نفسه.", controls: ["confirm", "first", "reminders"],
        goes: [{ to: "twin", when: "عنده أوردر تاني مفتوح", tone: "wait" }, { to: "address", when: "العنوان ناقص", tone: "wait" }, { to: "order", when: "كله تمام", tone: "good" }, { to: "silent", when: "ماردش خالص", tone: "stop" }],
    },
    {
        id: "twin", lane: "start", title: "عنده أوردرين", about: "بنوريه الاتنين وحالتهم، وهو يختار: ندمجهم، نلغي واحد، نلغي الاتنين، أو نبعتهم الاتنين.", steps: ["twin", "twin_pick"], controls: ["twins"],
        goes: [{ to: "order", when: "اختار", tone: "good" }, { to: "cancel_now", when: "لغى الاتنين", tone: "stop" }],
    },
    {
        id: "order", lane: "way", title: "الأوردر كده تمام؟", about: "صورة المنتجات، والسعر، والمطلوب عند الاستلام.", steps: ["order"], controls: ["first"],
        goes: [{ to: "deposit", when: "أيوه تمام", tone: "good" }, { to: "edit", when: "محتاج تعديل", tone: "person" }],
    },
    {
        id: "deposit", lane: "way", title: "ديبوزت؟", about: "بيتطلب هنا وبس، ومرة واحدة، قبل أي تأكيد. لو المودريتور طلبه بإيده، نفس المبلغ والصورة اللي بعده هي التحويل. وأي مبلغ وصل كفاية: طالما العميل حوّل الأوردر ما بيقفش.", steps: ["deposit"], controls: ["deposit"],
        goes: [{ to: "address", when: "مش مطلوب، أو اتدفع", tone: "good" }, { to: "person", when: "رفض بعد ما شرحناله", tone: "person" }],
    },
    {
        id: "address", lane: "way", title: "العنوان كامل؟", about: "ناقص: بنطلب الناقص بالاسم. بعته كامل: يتحط على الأوردر ويتأكد على طول، والميعاد بيتسأل بعدها.", steps: ["address", "edit"], controls: ["address"],
        goes: [{ to: "contact", when: "كامل من الأول", tone: "good" }, { to: "gate", when: "بعته كامل", tone: "good" }, { to: "person", when: "3 مرات ولسه ناقص", tone: "person" }],
    },
    {
        id: "contact", lane: "way", title: "العنوان والموبايل كده تمام؟", about: "العنوان والرقم زي ما هيتكتبوا على البوليصة.", steps: ["contact"],
        goes: [{ to: "time", when: "مظبوط", tone: "good" }, { to: "address", when: "محتاج تعديل", tone: "wait" }],
    },
    {
        id: "time", lane: "way", title: "إيه الميعاد المناسب؟", about: "اختياره بيتكتب في ملاحظات الأوردر، والمندوب بيقراه على البوليصة.", steps: ["time", "after"], controls: ["times"],
        goes: [{ to: "gate", when: "اختار ميعاد", tone: "good" }, { to: "later", when: "عايزه بعد فترة", tone: "wait" }],
    },
    {
        id: "gate", lane: "way", title: "فحص أخير", about: "كل المنتجات متربطة، والإجمالي مظبوط، وسعر الشحن صح، ومفيش أوردر تاني مفتوح، ومش من الاستثناءات بتاعتك.", controls: ["gate"],
        goes: [{ to: "confirmed", when: "سليم", tone: "good" }, { to: "person", when: "فيه سبب، ومكتوب على الكارت", tone: "person" }],
    },
    {
        id: "confirmed", lane: "end", title: "اتأكد", about: "رسالة «طلبك اتأكد ✅» بالعنوان والميعاد. الأوردر بيبقى Pending لوحده.",
        goes: [{ to: "offer", when: "متأكد + عنوان كامل + ميعاد", tone: "good" }],
    },
    {
        id: "offer", lane: "end", title: "رسالة العروض", about: "آخر حاجة خالص، ومرة واحدة. مابتطلعش لو فيه أي حاجة لسه مفتوحة.", controls: ["offer"],
        goes: [],
    },
    {
        id: "cancel", lane: "cancel", title: "العميل عايز يلغي", about: "بالزرار أو بكلامه، في أي وقت. كلامه مش واضح: بنسأله «تحب نلغي الطلب؟» الأول.", steps: ["cancel"], controls: ["cancel"],
        goes: [{ to: "cancel_now", when: "لسه Waiting أو Pending", tone: "stop" }, { to: "cancel_pull", when: "Processing", tone: "wait" }, { to: "cancel_fee", when: "Prepared أو Shipped", tone: "wait" }],
    },
    {
        id: "cancel_now", lane: "cancel", title: "يتلغي لوحده", about: "رسالة «تم إلغاء طلبك ✅» وفيها السبب، وزرار «رجّعوا الطلب» لو كانت بالغلط.",
        goes: [{ to: "order", when: "رجّعوا الطلب", tone: "good" }],
    },
    {
        id: "cancel_pull", lane: "cancel", title: "رسالة للمخزن", about: "«العميل لغى الأوردر ده، طلّعه من الورق». أول ما المخزن يدوس «طلعته من الورق» بيتلغي ونبلّغ العميل.", steps: ["pull"], controls: ["warehouse"],
        goes: [{ to: "cancel_now", when: "طلعته من الورق", tone: "stop" }, { to: "cancel_fee", when: "خرج مع المندوب", tone: "wait" }],
    },
    {
        id: "cancel_fee", lane: "cancel", title: "المندوب في الطريق", about: "بنبلّغه إن الشحن لازم يتدفع: يحوّله دلوقتي، يدفعه للمندوب، أو يستلم الطلب.", steps: ["fee"],
        goes: [{ to: "person", when: "حوّل: الصورة بتتراجع", tone: "person" }],
    },
    {
        id: "later", lane: "side", title: "عايز يأجّل", about: "يوم قريب: بيتكتب ميعاد توصيل. يوم بعيد: الأوردر يستنى، ونرجعله قبلها بـ 4 أيام.", steps: ["later"],
        goes: [{ to: "order", when: "جه وقته", tone: "good" }],
    },
    {
        id: "asks", lane: "side", title: "بيسأل سؤال", about: "هيوصل إمتى، المعاينة، الدفع عند الاستلام، أحوّل فين: بنجاوبه ونعيد عليه السؤال المفتوح.", controls: ["days"],
        goes: [],
    },
    {
        id: "edit", lane: "side", title: "عايز يغيّر في الطلب", about: "لون، عدد، منتج يتشال أو يتزود: مودريتور، وكلامه بالنص على الكارت.",
        goes: [{ to: "person", when: "على طول", tone: "person" }],
    },
    {
        id: "silent", lane: "side", title: "ماردش", about: "تذكير واحد بالسؤال المفتوح نفسه، وبعده المودريتور يتصل، وبعد «آخر فرصة» من غير رد بيتلغي.", controls: ["reminders", "silent"],
        goes: [{ to: "cancel_now", when: "آخر فرصة وعدّت", tone: "stop" }],
    },
    {
        id: "person", lane: "side", title: "مودريتور", about: "الأوردر بيظهر في «مستنيينك» في صفحة التأكيدات، والسبب وكلام العميل مكتوبين.", steps: ["review", "person"],
        goes: [{ to: "confirmed", when: "أكّده", tone: "good" }],
    },
];
