/**
 * What a customer means by what they typed, by rules and no AI (lib/whatsapp/confirm-map.ts says what is done about it).
 *
 * Every message gets one meaning, never none: a text nobody understood is «other», which goes to a person and is
 * answered, so no customer is left without a word. The dangerous one is cancelling, so it is read word by word: only a
 * text whose every word is known («معلش عايزه الغي الاوردر لو سمحت») cancels on its own («sure»); anything around it that
 * is not understood is asked about first, or is about one product («الغي شماعة الملابس»).
 *
 * Pure: the settings' try-box runs it in the browser.
 */

/** Marks (the shadda in «أكّد») dropped, punctuation to spaces: a button's words match however they are written. */
export const norm = (s: string | null | undefined) => (s || "").replace(/[\p{M}\p{Cf}]+/gu, "").replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
/** …and one spelling of alef, ya and ta marbuta, and no letter stretched («تماااام»). */
export const plain = (s: string | null | undefined) => norm(s).toLowerCase().replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ـ/g, "").replace(/(.)\1{2,}/g, "$1").trim();
const digits = (s: string) => s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

export type Meaning =
    | "yes"         // تمام، أيوه، أكّد
    | "edit"        // محتاج تعديل, or a change they name (a colour, a size, a piece more)
    | "drop"        // one product out of the order
    | "cancel"      // the whole order; `sure` when every word says so
    | "keep"        // «متلغيش», «خليه»
    | "later"       // «أجّلوه», «أول الشهر»
    | "time"        // when it suits them
    | "when"        // «هيوصل إمتى؟»
    | "inspect"     // «ينفع أعاينه؟»
    | "cod"         // «الدفع عند الاستلام»
    | "no_deposit"  // «ليه ديبوزت؟», «مش هحوّل»
    | "pay_how"     // «أحوّل على رقم إيه؟»
    | "paid"        // «حوّلت», without the picture
    | "thanks"      // nothing to answer
    | "media"       // a voice note, a picture, a sticker
    | "auto"        // their own shop's automatic reply: never answered, or two machines would talk for ever
    | "other";      // for a person
export interface Said { kind: Meaning; /** cancel: nothing in the text is left to doubt. */ sure?: boolean; /** cancel: because they are away; putting it off may do. */ away?: boolean; /** time, later: as written. */ time?: string; /** The day it names, as a date in Cairo (YYYY-MM-DD). */ day?: string | null }

export const MEANING_LABEL: Record<Meaning, string> = {
    yes: "موافق", edit: "عايز تعديل", drop: "عايز يشيل منتج", cancel: "عايز يلغي", keep: "مش عايز يلغي", later: "عايز يأجّل", time: "بيقول الميعاد",
    when: "بيسأل هيوصل إمتى", inspect: "بيسأل عن المعاينة", cod: "عايز يدفع عند الاستلام", no_deposit: "معترض على الديبوزت", pay_how: "بيسأل يحوّل إزاي", paid: "بيقول إنه حوّل", thanks: "شكر أو سلام",
    media: "فويس أو صورة", auto: "رد آلي من واتساب بزنس", other: "كلام محتاج مودريتور",
};

// ---------------------------------------------------------------------------
// Yes
// ---------------------------------------------------------------------------

/** Manners and fillers around an answer («تمام يا فندم شكراً»، «العنوان مظبوط»). Folded, as `plain` leaves the text. */
const FILLERS = /(^| )(شكرا|متشكر|متشكره|تسلم|تسلمي|تسلمو|لو سمحت|لو سمحتي|من فضلك|يا فندم|فندم|حضرتك|ان شاء الله|انشاء الله|باذن الله|الحمد لله|يا ريت|ياريت|يا باشا|جدا|خلاص|كده|كدا|كدة|كله|كلو|الاوردر|الطلب|طلبي|العنوان|عنواني|الرقم|الموبايل|التليفون|والرقم|ورقم الموبايل|والموبايل|والعنوان|جزاك الله خيرا|والله|ان شاءالله|انشاءالله|طبعا|الف|و|يا|هو|هما|الاتنين)(?= |$)/g;
const YES = set("تم تمام تمم ايوه ايوا اه اها نعم صح مظبوط مضبوط مظبوطه مظبوطين اوك اوكي اوكيه اوكى ok okay yes ماشي موافق موافقه تاكيد اكد اكدو اكدلي اكدولي اكدي اكيد ااكد حاضر حاضو سليم صحيح حلو كويس اكدوا اكده اكدها اكدوه اكدوها confirm ابعته ابعتوه ابعتها ابعتوها ابعتهولي");
/** «عايزه أكد الأوردر», «خلاص أكدي الطلب لو سمحتي»: longer, and nothing in it but the wish to confirm. */
const CONFIRMS = /^(?:و|ه|ح)?ا{1,2}كد(?:و|وا|ه|ها|ي|يه|يها|وه|وها|لي|يلي|ولي|هولي|وهولي)?$|^تاكيد$|^[تن]اكد(?:و|وا|ي|ه|ها|وه|وها|لي|يلي|ولي)?$/;
const AROUND = set("انا وانا احنا عايز عايزه عاوز عاوزه حابب حابه ممكن ياريت ارجو ارجوكم الرجاء برجاء طب طيب بس فقط ده دي مفيش مافيش مشكله");
export function isYes(raw: string | null | undefined): boolean {
    // «لا تمام كده»: nothing to change.
    const text = plain(raw).replace(/^(لا|لاء) (?=(خلاص |هو |هي )?(كده|كدا|تمام|مظبوط|مضبوط|صح|سليم|حلو)( |$))/, "");
    if (!text) return /^[\s\u{1F3FB}-\u{1F3FF}\u{FE0F}]*(👍|👌|✅|✔)[\s\u{1F3FB}-\u{1F3FF}\u{FE0F}👍👌✅✔❤🌹🌸🙏]*$/u.test(String(raw || ""));
    let rest = ` ${text} `;
    for (let i = 0; i < 2; i++) rest = rest.replace(FILLERS, " ").replace(/\s+/g, " ");
    const words = rest.trim().split(" ").filter(Boolean);
    if (words.length > 0 && words.length <= 4 && words.every(w => YES.has(w))) return true;
    return !/[?؟]/.test(String(raw)) && words.length <= 7 && words.some(w => CONFIRMS.test(w)) && words.every(w => YES.has(w) || CONFIRMS.test(w) || AROUND.has(w) || isOrder(w));
}

// ---------------------------------------------------------------------------
// When it suits them
// ---------------------------------------------------------------------------

export const ANY_TIME = "أي وقت مناسب";
const TIME_WORDS = /(^| )(ال)?(صبح|صباحا|ضهر|ظهر|عصر|مغرب|عشا|عشاء|ليل|ليلا|مساء|بليل|بالليل|ساعه|بكره|بكرا|النهارده|انهارده|سبت|حد|احد|اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه|بدري|متاخر|اجازه|(بعد|قبل|من|لحد|علي) \d{1,2})(?= |$)/;
const NOT_A_TIME = /(استرجاع|ارجاع|مرتجع|استبدال|تبديل|return|exchange|سعر|بكام|الغي|الغاء|مش عايز|مش عاوز|امتي|امته|امتا|كام يوم|قد ايه|(^| )(ليه|ازاي|فين)(?= |$)|هيوصل|هتوصل|وصل|اتاخر|اغير|تعديل)/;
/** Told about something that happened («محدش كلمني لحد النهارده»), or about someone («مفيش حد يستلم»): not when it suits them. */
const TOLD = /(^| )(و|ف)?(استلمت(ه|ها)?|كلمني|كلمتني|كلموني|كلمنا|قالي|قالتلي|قالولي|قولتله|قلتله|قلتلها|بلغته|اتصل|اتصلت|اتصلوا|تواصل|تواصلت|اتواصل|اتواصلت|جالي|جالنا|جه|جاش|مجاش|محدش|ماحدش|حدش|امبارح|اتفقنا|كنت|كان|عامله|بقالي|بقاله)(?= |$)|(مفيش|مافيش|ما فيش|ولا|لا يوجد|حد|كل) حد|(^| )حد (ي|ت|ه|ب|تاني|كلم|بديل|ب?كلام)/;
/** «بعد الساعة 5»، «أي وقت»، «بكرة العصر»: a time typed instead of tapped. Null when it is something else. */
export function typedTime(raw: string | null | undefined): string | null {
    const body = String(raw || "").replace(/\s+/g, " ").trim();
    const t = digits(plain(body));
    if (!t || body.length > 80 || /[?؟]/.test(body)) return null;
    if (NOT_A_TIME.test(t) || TOLD.test(t) || /^(مساء|صباح) (الخير|النور)/.test(t)) return null;
    if (isYes(body) || /(اي وقت|اي يوم|كل الاوقات|طول اليوم|براحتك|مش فارق|في اي)/.test(t)) return ANY_TIME;
    if (!TIME_WORDS.test(t) && !/^\d{1,2}( (ل|الي|لحد|و) ?\d{1,2})?( ?(ص|م|am|pm))?$/.test(t)) return null;
    // The courier's sheet reads «يسلم 50» in the notes as money to hand over: the verb goes, the time stays. So does «خليه» before it.
    return body.replace(/^(?:(?:لو سمحت[يو]?|ممكن|يا ?ريت|خلي(?:ه|ها|هم|هولي|هالي)?|خلوه|خلوها|خلوهم|يبق[ىي]|يكون|تكون|طيب|طب|تمام|عايز(?:ه|ة|اه|اها)?|عاوز(?:ه|ة|اه|اها)?)\s+)+/u, "").replace(/(^|\s)(?:هي|ي|ه|ت)?(?:سلم|دي|دفع|رجع|رد)[\p{L}]*/gu, " ").replace(/\s+/g, " ").trim() || null;
}

/** Words of a place: a line with one is the address, whatever hour it mentions. */
const PLACE = /(^| )(شارع|ش|عماره|عماره|شقه|دور|الدور|بجوار|جنب|امام|قدام|خلف|ورا|متفرع|مدينه|مركز|قريه|حي|ميدان|كوبري|محطه|برج|فيلا|بيت|منزل|مسجد|جامع|صيدليه|سوبر|ماركت|مدرسه|مستشفي)(?= |$)/;
const CLOCK = /(^| )(ال)?ساعه \d{1,2}|(^| )(يوم|ايام) (ال)?(سبت|حد|احد|اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه)|(^| )(بعد|قبل) (ال)?(ضهر|ظهر|عصر|مغرب|عشا|عشاء)|(^| )(اي وقت|بكره|الصبح|بالليل|بليل)(?= |$)/;
/** Plainly about the day or the hour, also when it was not asked for: «يوم الحد», «الخميس الصبح», «بعد الساعة 4». */
const DAY_SAID = /(^| )(يوم|ايام) (ال)?(سبت|حد|احد|اتنين|اثنين|تلات|تلاتاء|ثلاثاء|اربع|اربعاء|خميس|جمعه|\d{1,2})(?= |$)|(^| )(و|ب|لل?)?ال(سبت|احد|تلات|تلاتاء|ثلاثاء|اربع|اربعاء|خميس|جمعه)(?= |$)|(^| )(ال)?ساعه \S|(^| )(الصبح|الظهر|الضهر|العصر|المغرب|العشا|العشاء|بالليل|بليل|بكره|بكرا|بعد بكره|النهارده|انهارده|انهاره|صباحا|مساء|اي وقت|اي يوم)(?= |$)|(^| )بعد (\S+ )?(يومين|ايام|اسبوع|اسبوعين|شهر)|(اول|اخر|نص) (ال)?(شهر|اسبوع)|(الشهر|الاسبوع) (الجاي|القادم|اللي جاي)/;
/** The time inside a longer message, most often the address («…الدور 3. يوم السبت من الساعة 11»). Only what is plainly about the clock. */
export function timeInside(raw: string | null | undefined): string | null {
    const parts = String(raw || "").split(/[\n،,.]+/).map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (parts.length < 2) return null;
    for (const p of parts) {
        const t = digits(plain(p));
        if (t && CLOCK.test(t) && !PLACE.test(t)) { const time = typedTime(p); if (time) return time; }
    }
    return null;
}

const DAYS: [RegExp, number][] = [[/^(ال)?(حد|احد)$/, 0], [/^(ال)?(اتنين|اثنين)$/, 1], [/^(ال)?(تلات|تلاتاء|ثلاثاء)$/, 2], [/^(ال)?(اربع|اربعاء)$/, 3], [/^(ال)?خميس$/, 4], [/^(ال)?جمعه$/, 5], [/^(ال)?سبت$/, 6]];
const COUNT: Record<string, number> = { يومين: 2, اسبوع: 7, اسبوعين: 14, شهر: 30, شهرين: 60 };
const NUM: Record<string, number> = { تلات: 3, تلت: 3, ثلاث: 3, اربع: 4, خمس: 5, ست: 6, سبع: 7, تمن: 8, عشر: 10, كام: 3 };
/**
 * The day a text names, counted from `today` (YYYY-MM-DD in Cairo): «بعد أسبوع», «يوم 5 في الشهر», «أول الشهر»,
 * «الخميس». Null when it names none.
 */
export function dayIn(raw: string | null | undefined, today: string): string | null {
    const t = digits(plain(raw)), w = t.split(" ");
    const base = new Date(`${today}T12:00:00Z`), plus = (n: number) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const next = /(الجاي|القادم|اللي جاي|الجايه|المقبل|بعد الجاي)/.test(t);
    const monthDay = (day: number, month?: number) => {
        const d = new Date(base); d.setUTCDate(1);
        if (month) { d.setUTCMonth(month - 1); if (month - 1 < base.getUTCMonth() - 1) d.setUTCFullYear(d.getUTCFullYear() + 1); }
        const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        d.setUTCDate(Math.min(day, last));
        if (!month && d < base) { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(day); }
        return d.toISOString().slice(0, 10);
    };
    const full = /(?:^| )(\d{1,2}) (?:شهر )?(\d{1,2})(?: 20\d\d)?(?= |$)/.exec(digits(String(raw || "")).replace(/[/\\.-]/g, " ").replace(/\s+/g, " "));
    if (full && /\d[/\\-]\d|شهر \d/.test(digits(String(raw || ""))) && +full[1] <= 31 && +full[2] <= 12 && +full[2] > 0) return monthDay(+full[1], +full[2]);
    if (/بعد بكر[ها]/.test(t)) return plus(2);
    if (/(^| )(بكره|بكرا)( |$)/.test(t)) return plus(1);
    const after = /بعد (?:(\d{1,2}|[^\s]+) )?(يوم|يومين|ايام|تيام|اسبوع|اسبوعين|اسابيع|شهر|شهرين)(?= |$)/.exec(t);
    if (after) {
        const n = after[1] ? Number(after[1]) || NUM[after[1]] || 0 : 0;
        if (COUNT[after[2]] && !n) return plus(COUNT[after[2]]);
        if (n) return plus(n * (after[2].startsWith("اسب") ? 7 : after[2].startsWith("شهر") ? 30 : 1));
        if (after[2] === "يوم") return plus(1);
    }
    if (/(اول|بدايه|راس) (ال)?شهر/.test(t)) return monthDay(1);
    if (/(اخر|نهايه) (ال)?شهر/.test(t)) { const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0, 12)); return (d <= base ? base : d).toISOString().slice(0, 10); }
    if (/(نص) (ال)?شهر/.test(t)) return monthDay(15);
    if (/(الشهر|شهر) (الجاي|القادم|اللي جاي|المقبل)/.test(t)) { const n = /يوم (\d{1,2})/.exec(t); const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, n ? +n[1] : 1, 12)); return d.toISOString().slice(0, 10); }
    const inMonth = /(?:^| )يوم (\d{1,2})(?= |$)/.exec(t);
    if (inMonth && +inMonth[1] >= 1 && +inMonth[1] <= 31) return monthDay(+inMonth[1]);
    for (const [re, day] of DAYS) if (w.some((x, i) => re.test(x) && (/^(يوم|ايام)$/.test(w[i - 1] || "") || w.length <= 3))) { const n = (day - base.getUTCDay() + 7) % 7 || 7; return plus(next && n < 7 ? n : n); }
    if (/(الاسبوع|اسبوع) (الجاي|القادم|اللي جاي|المقبل)/.test(t)) return plus(7);
    return null;
}

// ---------------------------------------------------------------------------
// Cancelling, word by word
// ---------------------------------------------------------------------------

/** «الغي», «هلغيه», «ح الغي», «تلغوها», «الالغاء», «كنسل». Not «الغسالة», «الغطا», «اللغة», «بلغوني» (tell me), «لغاه» (he did). */
const DROPS = /^(?:ه|ح|ب|ها|حا|ال)?(?:ا|ن|ت|ال)?لغ(?:ي|يه|يها|يهم|و|وا|وه|وها|وهم|يلي|ولي|يهولي|وهولي|يهالي|وهالي|اء|ا|اءه|اءها|ائه)$|^(?:ه|ح|ب|ها|حا)?(?:ا|ن|ت)?كا?نس(?:ل|يل)(?:ي|و|وا|ه|ها|هم|يه|يها|وه|وها|هولي|وهولي)?$|^cancel(?:led|ed|lation)?$/;
/** Someone else does it («حد يلغي الأوردر»), or it is done to it («هيتلغي»): only with the order right after, and always asked. «يكنسل عليا» is hanging up. */
const DROPS_THEY = /^(?:ه|ب)?ي(?:ت)?لغ(?:ي|و|يه|وه|وها|يها)$/;
/** «بلّغي المندوب» is «tell», not «cancel». */
const TELLS = /^(?:ت|ن|ي|ا)?بلغ/;
/** They say it is done already: «أنا لغيته من امبارح», «الأوردر اتلغى». */
const DROPPED = /^لغي(?:ت|ته|تها|تو|توه|ناه)$|^اتلغ(?:ي|ا|ت)$|^ملغي(?:ه)?$|^كنسلت(?:ه|ها)?$/;
/** «متلغيش», «ماتلغوهوش»; and «ما لغيتش», which is the same wish. */
const DONT = /^(?:ما|م)ت?ا?لغ(?:ي|و|يه|وه|يها|وها|يهو|وهو)?ش$|^(?:ما|م)?لغي(?:ت|ته|تها|تهو)ش$|^(?:ما|م)ت?كنسل(?:ي|و|يه|وه|ت|ته)?ش$/;
const NOT = set("مش مو موش ليس مبقتش مابقتش مبقاش مابقاش مبقيتش معدتش ماعدتش ما لا");
const WANT = /^(?:عا?[يو]ز|عوز|عيز)(?:ه|ا|اه|اها|ها|اهم|هم|ين|ينه|ينها|ينو)?$|^محتاج(?:ه|و|اه|اها|ها|اهم|هم|ين|ينه)?$|^(?:اريد|ابغي|حابب|حابه|حبه|عوزه)$/;
const TAKE = /^(?:ه|ح|ها|حا)?(?:استلم|ستلم|اخد|خد|اخذ)(?:ه|ها|هم|و|هو)?$/;
const ORDER_WORDS = /^(?:ا?وردر|طلب|طلبيه|طلبيات|شحنه|حجز|order)(?:ي|ده|دي|ات|كم|نا|ا)?$/;
/** Letters to change to make one word the other. */
function apart(a: string, b: string): number {
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
    return row[b.length];
}
/** «الأوردر» however it is spelled: الاودر، الارودر، الاةردر، الاوردار. */
const isOrder = (x: string) => {
    const w = x.replace(/^(?:و|ب|ل|ف)?(?:ال|لل)/, "");
    return ORDER_WORDS.test(w) || ORDER_WORDS.test(x) || (/^(?:و|ب|ل|ف)?(?:ال|لل)/.test(x) && w.length >= 4 && w.length <= 7 && /ر/.test(w) && /د/.test(w) && apart(w, "اوردر") <= 2);
};
const CANCEL_FILL = set(`انا احنا اني ده دي دا دى هذا هذه هو هي هما هل لو سمحت سمحتي سمحتو سمحتم سمحتوا تكرمت تكرمتي من فضلك فضلكم فضلكو معلش معلشي معليش معلشى اسف اسفه اسفين بعتذر بعتزر اعتذر اعتزر سوري sorry شكرا شكراا متشكر متشكره
    يا فندم يافندم يفندم فندم حضرتك حضرتكم حضراتكم خلاص خالص بس فقط كده كدا ممكن ينفع اقدر عايز عايزه عاوز عاوزه عوز عوزه محتاج محتاجه حابب حابه ارجو ارجوك ارجوكم ياريت ريت برجاء يرجاء رجاء لي ليا بتاعي بتاعتي بتاعنا اللي الي طلبته طلبتها طلبتو عملته عملتها
    كله كلها كلو كامل نهائي نهائيا دلوقتي حاليا بعد اذنك ازنك اذنكم اذنكو للاسف السلام عليكم سلام ورحمه وبركاته الله مساء صباح الخير النور يخليك يكرمك ربنا الحمد اه ايوه ايوا نعم تمام ماشي طب طيب اوك اوكي ok please pls لا لاء جدا عادي مضطر مضطره
    حبيبتي حبيبي باشا استاذ استاذه مدام بقا بقي و ف في ع علي اكد اعمل نعمل يتم تم هتم اني ان حد قبل شحن الشحن الان حالا فورا انتهينا قلتلك قلت قولت قولتلك قولتلكم قولتلكو طلبت منه مره اخري الف`);
/** What follows is why: «الغي الأوردر عشان لقيته أرخص». */
const CAUSE = set("عشان علشان لان لاني لانه لانها بسبب اصل اصلي اصله السبب لظروف ظروف لظرف ظرف للظروف حيث لتاخر لتاخير");
/** Not only a cancel: they want something in its place, or it is about another order. */
/** «متأكدش الطلب ده», «بلاها الأوردر»: no order either, but asked. */
const UNDO = /(^| )(متاكدش|ماتاكدش|متاكدوش|ماتاكدوش|متبعتش|ماتبعتش|متبعتوش|ماتبعتوش|متبعتهوش|بلاها|بلاش منه|بلاش منها)(?= |$)/;
const INSTEAD = /(^| )و?(بدل|بداله|بدالها|ابعت|ابعتلي|ابعتولي|ابعتيلي|ضيف|ضيفلي|ضيفو|زود|زودلي|غير|غيرو|خلي|خليه|خليها|خلوه|نخليه|هاخد|اخد|استبدال|تبديل|بلون|لون|مقاس|باسم)(?= |$)/;
const SOFT = /(^| )(غيرت راي(ي|ى)?|صرفت نظر|رجعت في كلامي|مش لازم|مبقاش لازم|مبقتش محتاج(ه)?)(?= |$)/;
const KEEP = /^((لا|لاء|خلاص|طيب|طب|تمام|ماشي|اه|ايوه|معلش|معلشي) )*(خليه|خليها|سيبه|سيبها|سيبوه|خلوه|كمل|كملو|كملوا|هستلمه|هستلمها|هستلم|عايزه|عايزاه|عايزاها|عاوزاه|عاوزه|ابعته|ابعتوه|ابعتها|ابعتوها)( زي ما هو| زي ماهو| خلاص| بس| شكرا| ان شاء الله| عادي| دلوقتي)*$/;
/** «لو سمحت» is manners; any other «لو» is a condition: «لو اتأخر الغيه». */
const IF = /(^| )و?(لو(?! (سمحت|سمحتي|سمحتو|سمحتم|سمحتوا|تكرمت|تكرمتي|ينفع|ممكن))|اذا(?! (سمحت|سمحتي|امكن))|ان مكنش|لو مكنش|والا|يا اما|ياما|او (ال|ن|ه|ا)*لغ[^\s]+|غير كده|في حاله|هيتاخر|هتتاخر)(?= |$)/;
/** Away for a while: worth offering to put it off instead («مسافرة أسبوع، الغي الأوردر»). */
const AWAY = /(^| )(مسافر|مسافره|مسافرين|سافرت|اسافر|هسافر|السفر|مؤقتا|لما ارجع|ماارجع|ما ارجع|الاسبوع المقبل|الاسبوع الجاي|الشهر الجاي|لحد ما|اول الشهر|القبض|اقبض|مش موجود|مش موجوده|مش هكون موجود|مش هكون موجوده)(?= |$)/;

type Cancel = { kind: "cancel"; sure: boolean; away?: boolean } | { kind: "drop" } | { kind: "keep" } | null;
export function cancelSaid(raw: string | null | undefined, names: string[] = []): Cancel {
    const t = digits(plain(raw)), asks = /[?؟]/.test(String(raw || "")) || /(^| )(ولا ايه|ليه|ازاي|كام)( |$)/.test(t), away = AWAY.test(t);
    if (!t) return null;
    const long = t.split(" ").length > 14;
    const cancel = (sure: boolean): Cancel => (long && (!sure || away) ? null : { kind: "cancel", sure: sure && !away, ...(away ? { away } : {}) });
    // «والغي», «فالغيه», «ح الغي»: the letter before a word we know goes.
    const w = t.split(" ").map(x => (/^[وف]/.test(x) && (DROPS.test(x.slice(1)) || NOT.has(x.slice(1)) || CANCEL_FILL.has(x.slice(1))) && !CANCEL_FILL.has(x) ? x.slice(1) : x)).filter(x => x !== "ح" && x !== "ه");
    if (w.some(x => DONT.test(x))) return { kind: "keep" };
    // «لغيت بالغلط»; not «لغيت عشان دوست تأكيد بالغلط».
    if (w.some(x => DROPPED.test(x)) && /(^| )(بال)?غلط(ه)?( |$)/.test(t) && !/تاكيد بالغلط/.test(t)) return { kind: "keep" };
    const cond = IF.test(t);
    const isDrop = (x: string, i: number) => (DROPS.test(x) || (DROPS_THEY.test(x) && isOrder(w[i + 1] || ""))) && !(TELLS.test(x) && !isOrder(w[i + 1] || "") && w.length > 2);
    /** A «no» just before the word, past «عايز» and manners. */
    const denied = (i: number) => { for (let j = i - 1; j >= 0 && j >= i - 3; j--) { if (NOT.has(w[j]) && (w[j] !== "لا" || (j === i - 1 && /^ت/.test(w[i])))) return j; if (!WANT.test(w[j]) && !CANCEL_FILL.has(w[j])) break; } return -1; };
    const at = w.findIndex(isDrop);
    const known = (x: string) => CANCEL_FILL.has(x) || isOrder(x) || WANT.test(x) || DROPS.test(x) || DROPS_THEY.test(x) || DROPPED.test(x) || NOT.has(x) || /^\d+$/.test(x) || /^[0-9a-f]{6,8}$/.test(x);
    if (at >= 0) {
        if (cond) return asks && !DROPS.test(w[at]) ? null : cancel(false);
        const no = denied(at);
        // «لا مش هلغي» keeps it. «مش عايزه الغي» is «I do not want it, cancel» as much as «I do not want to»: asked.
        if (no >= 0) return w.slice(no, at).some(x => WANT.test(x)) ? cancel(false) : { kind: "keep" };
        const why = w.findIndex((x, i) => i > at && CAUSE.has(x)), upto = why > 0 ? w.slice(0, why) : w;
        const strange = upto.map((x, i) => ({ x, i })).filter(({ x }) => !known(x) && !CAUSE.has(x));
        const sure = !INSTEAD.test(t) && !DROPS_THEY.test(w[at]);
        if (!strange.length) return cancel(sure);
        // «الغي الأوردر»: the verb and what it is about, side by side. «الغي من الأوردر الشماعة» is about a piece of it.
        const next = w.findIndex((x, i) => i > at && (!CANCEL_FILL.has(x) || isOrder(x)));
        if (next > 0 && isOrder(w[next]) && w[next - 1] !== "من") return cancel(sure && strange.length <= 6);
        return isMine(w.slice(at + 1), names) || (!names.length && strange.length <= 5 && strange.every(s => s.i > at)) ? { kind: "drop" } : cancel(false);
    }
    if (w.some((x, i) => DROPPED.test(x) && (NOT.has(w[i - 1] || "") || /(^| )مش انا الي/.test(t)))) return { kind: "keep" };
    if (w.some(x => DROPPED.test(x))) return asks || w.length > 12 ? null : cancel(false);
    if (cond && !/بلاها/.test(t)) return null;
    if (SOFT.test(t) || UNDO.test(t)) return cancel(false);
    const no = w.findIndex((x, i) => NOT.has(x) && x !== "لا" && (WANT.test(w[i + 1] || "") || TAKE.test(w[i + 1] || "")));
    if (no >= 0) {
        const wants = WANT.test(w[no + 1]), rest = [...w.slice(0, no), ...w.slice(no + 2)];
        const strange = rest.filter(x => !known(x) && !CAUSE.has(x));
        if (!strange.length) return cancel(wants && rest.some(isOrder) && !INSTEAD.test(t));
        const cause = rest.findIndex(x => CAUSE.has(x));
        if (cause >= 0 && rest.slice(0, cause).every(known)) return cancel(false);
        return isMine(w.slice(no + 2), names) ? { kind: "drop" } : null;
    }
    return null;
}

/** One of the words is in the names of what they ordered. */
const bare = (x: string) => x.replace(/^(و|ب|ل)?ال/, "").replace(/(ات|ه|ين)$/, "");
function isMine(words: string[], names: string[]): boolean {
    const mine = new Set(names.flatMap(n => plain(n).split(" ")).map(bare).filter(x => x.length > 2));
    return words.some(x => bare(x).length > 2 && mine.has(bare(x)));
}

/** «شيل الكبسولة», «احذف الجوانتي»: a piece of the order to take out. */
const REMOVES = /^(?:و|ف)?(?:شيل|احذف|امسح)(?:ي|و|وا|ه|ها|لي|يلي|ولي|وه|وها)?$/;
function removes(t: string): boolean {
    const w = t.split(" "), i = w.findIndex(x => REMOVES.test(x));
    return i >= 0 && w.length > 1 && w.length <= 9 && !isOrder(w[i + 1] || "");
}

// ---------------------------------------------------------------------------
// The rest
// ---------------------------------------------------------------------------

const EDIT = /^(لا|لاء|لا شكرا|غلط|تعديل|تعديل الطلب|تعديل الاوردر|محتاج تعديل|محتاجه تعديل|اعدل|عدل|في غلط|فيه غلط|(عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|ممكن) (اعدل|اغير|تعديل|تغيير)( .*)?|مش (تمام|مظبوط|مضبوط|صح|ده|كده)( .*)?)$/;
export const isEdit = (raw: string | null | undefined) => EDIT.test(plain(raw));
/** What they would have instead, or as well: a colour, a size, a number of pieces, another product. */
const CHANGE = /(^| )(بدل|اغير|تغيير|غيرو|غيرلي|غيريلي|اللون|لون|لونها|لونه|بلون|الوان|المقاس|مقاس|زود|زودلي|زودو|زودولي|ازود|ضيف|ضيفلي|ضيفو|ضيفولي|اضيف|اضافه|قطعتين|طقمين|(خليهم|خليها|خليه|عايز|عايزه|عاوز|عاوزه|عوزه|عوزا) (\d{1,2}|اتنين|تلاته|واحده|واحد|طقم|قطعه|كمان|ازود|اضيف|اللون|لون)|ازودها|ازوده|نزود|نزودها|اضيفه|اضيفها|نضيف|طلب تاني معاه|حاجه تاني معاه|كمان واحد|كمان واحده|واحد بس|واحده بس|(اسود|ابيض|بيج|رمادي|جراي|موف|بينك|بمبي|ازرق|اخضر|احمر|بني|اصفر|لافندر|بنفسجي) بس)(?= |$)/;
const COLOUR = /^(انا )?(عايز |عايزه |عايزاه |عايزاها |عايزها |عايزهم |عاوز |عاوزه |عاوزاه |عاوزاها |عوزه |لون |اللون |ياريت |ياريت لون |ممكن |ممكن لون |ممكن اللون )*(ال)?(اسود|ابيض|بيج|رمادي|جراي|موف|بينك|بمبي|ازرق|اخضر|احمر|بني|اصفر|لافندر|بنفسجي|كحلي|ذهبي|فضي|شفاف)( (ال)?(اسود|ابيض|بيج|رمادي|جراي|بني|او|و|لو سمحت|لو سمحتي|من فضلك|بعد اذنك|بعد اذن حضرتك|حضرتك|بس|شكرا))*$/;
const ASKS = /[?؟]|(^| )(كام|بكام|ايه|اي|ليه|فين|ازاي|هل|متاح|متاحه|موجود|موجوده|فيه|في الوان|ممكن اعرف|ينفع اعرف|عامل|عامله|مقاسها|مقاسه|مقاساته|الخامه|خامته|ضمان|صور|فيديو|سؤال|استفسار)(?= |$)/;
const WHEN = /((ه|هي|هت|ب|بي|بت)?(ي|ت)?(وصل|جي|يجي|ييجي|تيجي|توصل|يوصل|تسلم|ستلم|يستلم|تستلم|هستلم|بستلم|استلم)[^\s]*|التوصيل|الاستلام|والاستلام|الشحن|الاوردر|الطلب)( [^\s]+){0,4} (امتي|امته|امتا|متي|كام يوم|قد ايه|قد اي|قد تي|اد ايه|اد اي|خلال كام|وقت قد)|(^| )(امتي|امته|امتا) ((ه|هي|هت|ب)?(ي|ت)?(وصل|جي|يجي|ييجي|تيجي)|الاوردر|الطلب|التوصيل|الاستلام)|(هيوصل|يوصل|بيوصل|هتوصل|توصل|التوصيل|الاستلام|استلم|بستلم) (بعد|خلال|في) (كام|كم|قد|اد)|(كام|كم) يوم (ل)?(حد|حين)?/;
const INSPECT = /(معاين|اعاين|عاينه|عاينها|افتح(ه|ها|و)? (قبل|و)|اشوف(ه|ها|و)? قبل|اجرب(ه|ها|و)? قبل|فتح الشحنه|افتح الشحنه)/;
const DEPOSIT = /(ديبوزت|ديبوزيت|دبوزت|ديبوذت|عربون|مقدم|احول|هحول|تحويل|احولكم|محفظه|انستا)/;
const REFUSES = /(ماعنديش|معيش|معييش|عطل|من غير|بدون|بلاش|(^| )ليه(?= |$)|لازمته|ضروري|مفيش|مافيش|معنديش|معندناش|مش (ه|ح|ها)?(ادفع|دفع|حول|احول|ابعت|بعت|هبعت|عايز|عاوز|متاح|هينفع|موجود)|مش (هدفع|هادفع|هحول)|لا )/;
const PAY_HOW = /((ب)?اسم مين|رقم|الرقم|رقمك|رقمكم|كام|علي ايه|ع ايه|علي اي|ع اي|ازاي|فين)/;
const PAID = /(^| )(حولت(ه|ها|هم|لك|لكم|لحضرتك)?|تم التحويل|تم الدفع|تم الارسال|بعت (الفلوس|المبلغ|الديبوزت|ال \d+|\d+ ?(جنيه|ج)?)|دفعت( الديبوزت| ال ?\d+| \d+)?|بعتت|صوره التحويل( اهي)?|التحويل (اهو|وصل|وصلك|وصلكم))(?= |$)/;
const COD = /(^| )(لما|وقت ما|وقت|اول ما|ساعه ما|عند|اما) ([^\s]+ ){1,3}(هدفع|ادفع|هديله|هديك|كاش|احاسب|هحاسب)|(الدفع|هدفع|ادفع|بدفع|دفع|هيدفع|كاش)( [^\s]+){0,3} (الاستلام|للمندوب|المندوب|لما|وقت|وقتها|عند|وقت ما)|(عند|وقت) الاستلام( فقط| بس)?$/;
const LATER = /(^| )(اجل|اجلو|اجلوا|اجله|اجلها|اجلي|اجليه|اجليها|اجلوه|اجلوها|ااجل|ااجله|ااجلها|اءجل|تاجيل|التاجيل|ناجل|ناجله|ناجلها|ياجل|تاجل|تاجله|تاجلها|تاجلو|تاجلوه|اتاجل|يتاجل|ماجل|مسافر|مسافره|بعدين|مش دلوقتي|مش الوقتي|مش حاليا|لما اقبض|القبض|لما المرتب|لما ارجع|استنو|استنوا|استنوني|(لما|اول ما|وقت ما|لحد ما) (اجهز|ابقي جاهز|ابقي جاهزه|اكون جاهز|اكون جاهزه|ابقي موجود|ابقي موجوده|اكون موجود|اكون موجوده)|مش( [^\s]+){1,4} (دلوقتي|الوقتي|حاليا))(?= |$)/;
const THANKS = set("شكرا متشكر متشكره شكرا جزيلا الف شكر تسلم تسلمي تسلمو تسلموا ميرسي مرسي thanks thank you ربنا يخليك يخليكي يخليكم يكرمك يكرمكم يبارك فيك فيكي جزاكم جزاك الله خيرا خير حبيبي حبيبتي يا فندم حضرتك ان شاء باذن الحمد لله ليك ليكي ليكم لحضرتك كل سنه وانت وانتي وانتم وانتو طيب طيبه طيبين و جدا اهلا وسهلا بيك بيكي بيكم العفو عفوا علي اهتمامك اهتمامكم ذوقك ذوقكم");

/** The greeting WhatsApp Business sends on its own. */
const ROBOT = /thank(s| you) for (contacting|your message|reaching)|شكر[اً]* (لك|لكم) على تواصل|نشكر(كم| لكم|ك)? .{0,12}تواصل|(كيف|how) (يمكننا|can we) .{0,12}(خدم|مساعد|help)|let us know how we can help|سنقوم بالرد|سيتم الرد عليك|خارج (أوقات|ساعات|مواعيد) العمل/i;

/** «حضرتك» or «يا فندم» on its own calls for an answer. */
const THANKED = /شكر|تسلم|مرسي|ميرسي|thank|ربنا|يخلي|يكرم|يبارك|جزا|الحمد|شاء|باذن|العفو|عفوا|اهلا|طيب|خير|حبيب/;

/**
 * One message, one meaning. `names`: the order's products, so «مش عايزه الفوط» is read as one of them. `step`: some
 * answers depend on the question («لا» to «تحب نلغي؟» keeps the order).
 */
export function understand(raw: string | null | undefined, ctx: { step?: string; names?: string[]; type?: string; today?: string } = {}): Said {
    const body = String(raw || "").trim();
    if (ROBOT.test(body)) return { kind: "auto" };
    const t = digits(plain(body)), today = ctx.today || new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    if (ctx.type && !["text", "button", "interactive", "location"].includes(ctx.type)) return { kind: "media" };
    // «؟؟» is someone waiting for an answer.
    if (!t) return isYes(body) ? { kind: "yes" } : { kind: /[؟?]/.test(body) ? "other" : "thanks" };
    if (ctx.step === "cancel") {
        const no = /^(لا|لاء)(?= |$)/.test(t);
        if (KEEP.test(t) || (no && (!cancelSaid(body, ctx.names) || /^(لا|لاء) (انا )?مش (عايز|عايزه|عاوز|عاوزه) (ا|ن)?لغي\S*$/.test(t)))) return { kind: "keep" };
        if (isYes(body)) return { kind: "cancel", sure: true };
    }
    if (KEEP.test(t) && !/^(عايزه|عاوزه)/.test(t)) return { kind: "keep" };
    const asks = ASKS.test(t) || /[?؟]/.test(body);
    if (removes(t)) return { kind: "drop" };
    const c = cancelSaid(body, ctx.names);
    if (c) return c;
    if (isYes(body)) return { kind: "yes" };
    if (INSPECT.test(t) && t.split(" ").length <= 12) return { kind: "inspect" };
    const n = t.split(" ").length;
    if (PAID.test(t) && n <= 10 && !/(لو|ليه|مش) /.test(t)) return { kind: "paid" };
    if (DEPOSIT.test(t) && REFUSES.test(t)) return { kind: "no_deposit" };
    if ((DEPOSIT.test(t) || ctx.step === "deposit") && PAY_HOW.test(t)) return { kind: "pay_how" };
    if (DEPOSIT.test(t) && asks) return { kind: "no_deposit" };
    if (COD.test(t) && !DEPOSIT.test(t)) return { kind: ctx.step === "deposit" ? "no_deposit" : "cod" };
    if (ctx.step === "deposit" && /(ضروري|(^| )ليه(?= |$)|لازم|مش هدفع|مش هادفع|رافض|مش عايز ادفع|مش عايزه ادفع|مش معايا|معيش|معييش|مش هينفع|نصب|نصاب|ثقه|يضمن|ضمان|ضمني|اضمن|يتخصم|بتتخصم|هتتخصم|بيتخصم|لما استلم|لما نستلم|لما يوصل|لما يجي|اول مره|قبل الشحن|قبل ما (استلم|يوصل|تيجي))/.test(t)) return { kind: "no_deposit" };
    if (WHEN.test(t)) return { kind: "when" };
    if (LATER.test(t) && t.split(" ").length <= 16 && !(/(^| )بعدين( |$)/.test(t) && t.split(" ").length > 4)) return { kind: "later", time: body, day: dayIn(body, today) };
    if (EDIT.test(t)) return { kind: "edit" };
    if (COLOUR.test(t) || (CHANGE.test(t) && !asks)) return { kind: "edit" };
    if (!/[?؟]|(^| )(كام|بكام|ايه|ليه|فين|ازاي|هل|متاح)(?= |$)/.test(body) && !PLACE.test(t) && !TOLD.test(t) && !NOT_A_TIME.test(t)) {
        const open = ctx.step === "time" || ctx.step === "after", time = typedTime(body), day = dayIn(body, today);
        if ((time || (day && n <= 12)) && (open || DAY_SAID.test(t))) return { kind: "time", time: time || body, day };
    }
    if (!asks && t.split(" ").every(x => THANKS.has(x)) && THANKED.test(t)) return { kind: "thanks" };
    return { kind: "other" };
}

/** An address that came with a wish to change or cancel something else: a person reads it before the order is confirmed. */
const WANTS_MORE = /(^| )(الغي|الغاء|الغيه|كنسل|مش عايز|مش عايزه|مش عاوز|مش عاوزه|بدل|غير|غيرو|اغير|تغيير|لون|اللون|مقاس|المقاس|زودو|زودلي|ضيفو|ضيفلي|شيلو|شيلي|قطعتين)(?= |$)/;
export const wantsMore = (raw: string | null | undefined) => WANTS_MORE.test(plain(raw).replace(/(غير|غيرو|اغير|تغيير|بدل|اعدل|تعديل)( لي| لو سمحت)? (ال)?(عنوان|رقم)/g, " "));
