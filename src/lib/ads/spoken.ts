import { flat } from "@/lib/launch/rules";

/**
 * What the owner says of the ads in the assistant's chat, read by rules: «وقف PW2», «زود CC5 20%», «حلل الإعلانات», «غير الكرييتف
 * بتاع R41». What is plain is done at once (chat.ts); what may mean two things is asked. Pure: the page shows its cards too.
 */

export interface Camp { id: string; name: string; code: string | null; /** Its product's name, flat. */ words: string; chat: boolean; active: boolean; budget: number | null; created: string | null }
export type OpKind = "off" | "on" | "daily" | "ad_off" | "ad_on" | "new";
/** One thing that can be done to the ads, with one press. */
export interface Op { key: string; what: OpKind; campaign: string; /** «PW2 موقع». */ of: string; ad?: string; adName?: string; from?: number | null; to?: number; code?: string; goal?: "site" | "chat"; /** The button. */ say: string; why?: string }
export interface Did { ok: boolean; say: string; /** The change in the log. */ id: string | null; undone?: boolean }
export type Tone = "good" | "warn" | "bad" | "quiet";
export interface AdLine { id: string; name: string; picture: string | null; tone: Tone; word: string; say: string; spend: number; got: number; ops: string[] }
export interface CampLine { id: string; of: string; name: string; chat: boolean; active: boolean; budget: number | null; tone: Tone; word: string; say: string; /** What it left in seven days, its orders, and what one costs against what it brings. */ week: { profit: number; orders: number; cost: number | null; worth: number | null } | null; /** Profit a day, the last 14 days. */ days: number[]; /** Where it loses against the rest of the shop. */ weak: string | null; ads: AdLine[]; ops: string[] }
export interface AdsCard {
    /** The day its numbers were read, and whether that was before today. */ day: string | null; old: boolean;
    week?: { spend: number; profit: number; before: number; orders: number; low: number; high: number };
    ops: Op[]; did: Record<string, Did>;
    /** Shown first, as a list to choose from. */ todo?: { title: string; keys: string[]; /** One press for all of these. */ all?: string[] };
    camps?: CampLine[]; /** Ads of all the campaigns, by how they do. */ groups?: { title: string; ads: AdLine[] }[]; table?: { title: string; head: string[]; rows: (string | number)[][] };
}

/** What a card proposes is worth pressing for a day and a half: after that the campaigns have moved on. */
export const fresh = (at: string, now = Date.now()) => now - Date.parse(at) < 36 * 3_600_000;

export interface Amount { pct?: number; times?: number; by?: number; to?: number }
export interface Target { codes: string[]; ids: string[]; /** «ده», «وقفه»: the one just spoken of. */ it: boolean; chat?: boolean; /** «الضعيف», «رقم 2». */ ad?: { weak?: boolean; n?: number } }
export type ActKind = "off" | "on" | "grow" | "cut" | "set" | "new" | "fresh" | "aside" | "back";
export interface Act extends Target { what: ActKind; amount?: Amount }
export type Ask = { do: "day" | "ads" | "log" | "who" | "where" | "undo" | "rule" } | { do: "one"; at: Target } | { do: "all"; kinds: ("grow" | "cut" | "pause")[] | null } | { do: "yes" } | { do: "act"; acts: Act[] };

const S = "(?:^|\\s)", E = "(?=\\s|$)", TAIL = "(?:ي|يلي|لي|لنا)?(?:ه|ها|هم|هوم)?";
const VERBS: [ActKind, RegExp][] = [
    ["aside", new RegExp(`${S}(?:و|ف)?(?:سيب${TAIL}(?: في حاله)?|ماتلمس\\S*|متلمس\\S*|محدش يلمس\\S*|ماتقرب\\S*|متقرب\\S*)${E}`, "g")],
    ["off", new RegExp(`${S}(?:و|ف)?(?:وقف|اوقف|اوقفي|توقف|يوقف|نوقف|اقفل|تقفل|يقفل|نقفل|قفل|اطفي|تطفي|pause|stop)${TAIL}${E}`, "g")],
    ["on", new RegExp(`${S}(?:و|ف)?(?:شغل|تشغل|يشغل|نشغل|افتح|تفتح|يفتح|نفتح|فتح)${TAIL}${E}`, "g")],
    ["grow", new RegExp(`${S}(?:و|ف)?(?:زود|تزود|يزود|نزود|زيد|تزيد|علي|ارفع|ترفع|يرفع|نرفع|كبر|تكبر|سكيل|scale)${TAIL}${E}`, "g")],
    ["cut", new RegExp(`${S}(?:و|ف)?(?:قلل|تقلل|يقلل|نقلل|نزل|تنزل|ينزل|ننزل|خفض|تخفض|وطي|صغر|نقص|تنقص)${TAIL}${E}`, "g")],
    ["set", new RegExp(`${S}(?:و|ف)?(?:خلي|تخلي|يخلي|نخلي|حط|حول)${TAIL}${E}`, "g")],
];
const ADS = /(?:كامبين|كمبين|campaign|حمله|حملات|الحملات|اعلان|ميزاني|كرييتف|كريتف|كرياتيف|creative|الصرف علي ميتا|ادز|(?:^|\s)ads?(?:\s|$))/, ELSE = /(?:منافس|مكتبه الاعلانات|ad library|بيعلن|بيعلنوا|بيعلنو|عند غيرنا|homaz|raazz|تيليجرام|تلجرام|مورد)/;
const NUM = "(\\d+(?:\\.\\d+)?)";
/** Worth looking at the campaigns for: most of what is asked in the chat is not. */
export const maybeAds = (said: string, had: boolean) => { const t = flat(said); return t.length <= 220 && (ADS.test(t) || had || VERBS.some(([, re]) => { re.lastIndex = 0; return re.test(t); }) && /[a-z]{1,4}-?\d/i.test(t)); };

function amountIn(t: string): Amount | undefined {
    const pct = t.match(new RegExp(`${NUM}\\s*(?:%|٪|(?:في|ف|ب)? ?(?:ال)?(?:ميه|مئه|مايه))`));
    if (pct) return { pct: Number(pct[1]) };
    if (/(?:^|\s)(?:لل|ل|الي |ب)?(?:ال)?نص(?:\s|$)/.test(t)) return { times: 0.5 };
    if (/(?:^|\s)(?:لل|ل)?(?:ال)?(?:ضعف|دبل|double)(?:\s|$)|(?:^|\s)دوبل/.test(t)) return { times: 2 };
    const to = t.match(new RegExp(`(?:^|\\s)(?:ل|لـ|الي|لحد|تبقي|يبقي|بقت|خليها|خليه|علي)\\s*${NUM}`)); if (to) return { to: Number(to[1]) };
    const by = t.match(new RegExp(`(?:^|\\s)(ب|بـ)?\\s?${NUM}\\s*(?:ج|جنيه|جم|egp)?(?=\\s|$)`));
    return by ? { by: Number(by[2]) } : undefined;
}
/** Which of the campaigns a piece of text names. */
function targetIn(raw: string, list: Camp[], codes: Set<string>): Target {
    const t = flat(raw), named = [...new Set([...t.matchAll(/(?<![a-z0-9])([a-z]{1,4})\s?-?(\d{1,4})(?![a-z0-9%])/g)].map(m => (m[1] + m[2]).toUpperCase()).filter(c => codes.has(c)))], ids: string[] = [];
    if (/كتالوج|catalog/.test(t)) ids.push(...list.filter(c => /catalog|كتالوج/i.test(c.name)).map(c => c.id));
    // By the product's name, when no code was said: every campaign whose name holds the most of its words.
    if (!named.length && !ids.length) {
        const words = t.split(/[^ء-يa-z0-9]+/).map(w => w.replace(/^(?:وال|بال|لل|ال|بتاع|بتاعه)/, "")).filter(w => w.length >= 3 && !STOP.has(w));
        const score = list.map(c => ({ c, n: words.filter(w => (` ${c.words} ${flat(c.name)} `).includes(w)).length })), top = Math.max(0, ...score.map(s => s.n));
        const best = top ? score.filter(s => s.n === top).map(s => s.c) : [];
        // A word that half the shop's products share names none of them.
        if (best.length && new Set(best.map(c => c.code || c.id)).size <= 2) ids.push(...best.map(c => c.id));
    }
    const chat = /(?:رسايل|رسائل|مسدج|ماسنجر|واتس|messages|msg)/.test(t) ? true : /(?:ويب|موقع|website|web|مبيعات|sales)/.test(t) ? false : undefined;
    const n = t.match(/(?:اعلان|الاعلان|فيديو|الفيديو|رقم)\s*(?:رقم\s*)?(\d{1,2})(?!\d|\s*%)/)?.[1], nth = /(?:الاعلان|الفيديو|الكرييتف) (?:الاول|الاولاني)/.test(t) ? 1 : /(?:الاعلان|الفيديو|الكرييتف) (?:التاني|الثاني)/.test(t) ? 2 : /(?:الاعلان|الفيديو|الكرييتف) (?:التالت|الثالث)/.test(t) ? 3 : n ? Number(n) : undefined;
    const weak = /(?:الاعلان|الفيديو|الكرييتف|اعلان|فيديو|كرييتف|الاعلانات|الفيديوهات)\S* (?:ال)?(?:ضعيف|وحش|خسران|اضعف|اسوا|تعبان)/.test(t);
    return { codes: named, ids, it: !named.length && !ids.length, ...(chat === undefined ? {} : { chat }), ...(nth || weak ? { ad: { ...(nth ? { n: nth } : {}), ...(weak ? { weak } : {}) } } : {}) };
}
const STOP = new Set(["كامبين", "كمبين", "الكامبين", "اعلان", "اعلانات", "حمله", "ميزانيه", "ميزانيته", "كرييتف", "فيديو", "الفيديو", "جديد", "جديده", "رسايل", "موقع", "ويب", "web", "website", "sales", "messages", "video", "new", "test", "zuha", "عايز", "عايزك", "ممكن", "اعمل", "اعملي", "نفس", "بتاع", "بتاعت", "بتاعه", "منتج", "تاني", "تانيه", "كمان", "دلوقتي", "النهارده", "امبارح", "علي", "عامل", "عامله", "ايه", "ليه", "ضعيف", "وحش", "شوف", "حلل", "حللي", "تحليل", "زود", "قلل", "وقف", "شغل", "خلي", "غير", "سيب", "جنيه", "اليوم", "يوم", "بيخسر", "خسران", "بيكسب", "كسبان", "مصر", "كله", "كلها", "عشان", "لحد", "بكره", "اسبوع", "الاسبوع", "شهر"]);

/** «رشحلي منتج أشغله إعلان», «عندنا إيه منتجات جديدة نشغل عليها إعلان»: products to choose, not ads to read. */
const PICKS = /(?:^|\s)(?:ال)?(?:منتج|منتجات|حاجه|حاجات)(?:\s|$)(?:.*\s)?(?:جديد|جديده|جداد|اشغل|نشغل|يشتغل|تشتغل|اشتغل|نشتغل|اعمل|نعمل|نجرب|اجرب|ترشح|قوي|قويه|ينفع|يستاهل)\S*(?:\s|$)|(?:^|\s)(?:رشح|ترشح|ترشيح)\S*(?:\s|$)|(?:^|\s)(?:اشغل|نشغل|اعمل|نعمل)\S* (?:اعلان\S* )?(?:علي|لـ?) ?(?:ايه|انهي منتج|اي منتج|منتج ايه)|(?:الموردين|المورد|التليجرام|المنافسين)/;
/** What a message asks of the ads, or null when it is about something else. `had`: the turn before was about them; `offered`: it left something to be confirmed. */
export function spokenOf(said: string, list: Camp[], more: { codes?: string[]; had?: boolean; offered?: boolean } = {}): Ask | null {
    const t = flat(said).replace(/[«»"“”()،,]/g, " ").replace(/\s+/g, " ").trim(), codes = new Set([...list.flatMap(c => c.code ? [c.code.toUpperCase()] : []), ...(more.codes || []).map(c => c.toUpperCase())]);
    if (!t || t.length > 220 || ELSE.test(t)) return null;
    const bare = t.replace(/[؟?!.]/g, " ").replace(/\s+/g, " ").trim(), about = ADS.test(t), whole = targetIn(bare, list, codes), named = !!(whole.codes.length || whole.ids.length && (about || /كتالوج|catalog/.test(bare)));
    if (more.offered && /^(?:ايوه|ايوا|اه|تمام|ماشي|موافق|اوك|ok|yes|يلا|نفذ|نفذه|نفذها|نفذهم|اعملها|اعملهم|اعمله|كمل|اكد|تمام نفذ|ايوه نفذ|يلا نفذ|نفذ الكل|ايوه الكل|الكل)$/.test(bare)) return { do: "yes" };
    if ((about || more.had) && /(?:^|\s)(?:رجع|رجعه|رجعها|رجعهم|ارجع|تراجع|الغي) ?(?:\S+ )?(?:اللي عملته|اللي اتعمل|التعديل|التعديلات|زي ما كان|زي ما كانت|في كلامك|عن ده|اخر تعديل|الميزانيه زي)|^(?:رجعه|رجعها|رجعهم|تراجع|undo)$/.test(bare)) return { do: "undo" };
    // Which product to advertise is a question about products, and an idea for an ad or its videos is work for whoever writes and searches: neither is about how our ads do.
    if (!named && PICKS.test(bare) && (!more.had || /منتج|رشح/.test(bare))) return null;
    if (/(?:^|\s)(?:اقترح|اكتب|اكتبلي|فكره|افكار|سكريبت|هوك|كابشن)\S*(?:\s|$)/.test(bare) && /(?:كرييتف|كريتف|كرياتيف|creative|فيديو|اعلان|بوست|سكريبت|هوك|كابشن|فكره|افكار)/.test(bare) && !/(?:ميزاني|كامبين|حمله|حملات|الاعلانات)/.test(bare)) return null;
    // «عايز فيديوهات للغسالة نغير بيها الكرييتف» asks for videos first; «عايز نغير فيديوهات الإعلان» is about the ad.
    const brought = bare.match(/(?:^|\s)(?:هات|هاتلي|عايز|محتاج|دور|دورلي|شوف|شوفلي)\S*\s(?:\S+\s){0,2}?(?:لينكات\s)?(?:فيديوهات|فيديو|صور)(?=\s|$)/);
    if (brought && !/(?:غير|بدل|جدد|عدل)/.test(brought[0])) return null;
    const polite = /(?:ممكن|عايزك|عايز|محتاجك|ياريت|يا ريت) (?:ت|ا|ن)/.test(t), asks = /(?:^|\s)(?:ايه|ليه|ازاي|كام|هل|تفتكر|رايك|انهي|مين|فين|امتي|ينفع|ولا لا|ولا لأ)(?:\s|$)/.test(bare) || /[؟?]/.test(said) && !polite;
    // «لو خسر وقفه»: a rule for later is the autopilot's, not something to do now.
    if ((about || named || more.had) && /(?:^|\s)(?:لو|اول ما|كل ما|لما)\s/.test(bare) && VERBS.some(([, re]) => { re.lastIndex = 0; return re.test(bare); })) return { do: "rule" };
    if (!asks) {
        if ((about || more.had) && /(?:^|\s)(?:نفذ|طبق|اعمل|نفذلي)\S*(?:\s|$)/.test(bare) && /(?:الكل|كله|كلها|كلهم|الاقتراحات|اقتراحاتك|التعديلات|اللي قلت|اللي قولت|المقترح|التوصيات|نصيحتك|كلامك)/.test(bare)) return { do: "all", kinds: null };
        // «وقف اللي بيخسر», «زود الكسبان».
        const losing = /(?:اللي|الي|كل|الكامبينات|الكامبين|الحملات|الاعلانات) ?(?:اللي|الي)? ?(?:ال)?(?:بيخسر|بتخسر|بيخسروا|خسران|خسرانه|خسرانين|الخسران\S*)/.test(bare), winning = /(?:اللي|الي|كل|الكامبينات|الكامبين|الحملات|الاعلانات) ?(?:اللي|الي)? ?(?:ال)?(?:بيكسب|بتكسب|بيكسبوا|كسبان|كسبانه|كسبانين|الكسبان\S*|شغال كويس|ناجح\S*)/.test(bare);
        const found = VERBS.flatMap(([what, re]) => [...bare.matchAll(re)].map(m => ({ what, at: m.index, end: m.index + m[0].length, word: m[0].trim() }))).sort((a, b) => a.at - b.at).filter((v, i, all) => !i || v.at >= all[i - 1].end);
        // «ماتوقفش»: said not to; and a verb of these is often said of other things («نزل المنتج», «افتح اللينك»).
        const verbs = found.filter(v => !/(?:^|\s)(?:مش عايز(?:ك)?|بلاش|متخليش|ماتخليش)\s*$/.test(bare.slice(0, v.at)));
        if (!named && verbs.some(v => v.what === "off" || v.what === "cut") && losing) return { do: "all", kinds: verbs.some(v => v.what === "off") ? ["pause"] : ["cut", "pause"] };
        if (!named && verbs.some(v => v.what === "grow") && winning) return { do: "all", kinds: ["grow"] };
        const fresh = (/^(?:ال)?(?:كرييتف|كريتف|كرياتيف|creative|فيديو|اعلان) جديد/.test(bare) || /(?:غير|بدل|جدد|عدل|ظبط|نغير|نبدل|نعدل|نظبط|نجدد|ابدل|اعدل|تغير|تبدل|تعدل)\S* ?(?:لي |لنا )?(?:ال)?(?:كرييتف|كريتف|كرياتيف|creative|فيديو|اعلان|صوره)\S*/.test(bare) || /(?:اعمل|جهز|هات|عايز|محتاج)\S* ?(?:لي |لنا )?(?:ال)?(?:كرييتف|كريتف|كرياتيف|creative|اعلان)\S*/.test(bare)) && (about || named || more.had), make = /(?:اعمل|اعملي|اعمللي|جهز|جهزلي|عايز|ابدا|نعمل|تعمل|ضيف|شغل|شغلي)\S* (?:\S+ )?(?:كامبين|كمبين|حمله|تيست|test)(?: (?:رسايل|رسائل|موقع|تيست|test|جديد|جديده|تاني|تانيه|مبيعات|ويب ?سايت))*(?: ل| علي| ب| من|$)/.test(bare) && /(?:جديد|تاني|تيست|test|رسايل|رسائل|اعمل|جهز|نعمل|تعمل|ابدا)/.test(bare);
        if (named && make) return { do: "act", acts: [{ ...whole, what: "new" }] };
        if (fresh && (named || more.had && whole.it) && !verbs.some(v => v.what === "off" || v.what === "on")) return { do: "act", acts: [{ ...whole, what: /(?:غير|بدل|جدد|عدل|ظبط|تغير|تبدل|نغير|نبدل)/.test(bare) || /كر[يا]+تي?ف|creative/.test(bare) ? "fresh" : "new" }] };
        if (verbs.length && (about || named || more.had)) {
            const acts: Act[] = [];
            verbs.forEach((v, i) => {
                const own = bare.slice(v.end, verbs[i + 1]?.at ?? bare.length), first = i ? "" : bare.slice(0, v.at), at = targetIn(`${first} ${own}`, list, codes), clean = own.replace(/(?<![a-z0-9])[a-z]{1,4}\s?-?\d{1,4}(?![a-z0-9%])/g, " ").replace(/(?:اعلان|الاعلان|فيديو|الفيديو|رقم)\s*(?:رقم\s*)?\d{1,2}(?!\d|\s*%)/g, " "), amount = amountIn(clean), money = /ميزاني|في اليوم|يوميا/.test(own) || /ميزاني/.test(first);
                const pronoun = /(?:ه|ها|هم)$/.test(v.word), suits = at.codes.length || at.ids.length || about || more.had && (pronoun || !!amount || own.trim().length < 12);
                if (!suits) return;
                // «خليها 300» sets; «حط» and «خلي» without a sum of money are not about the budget.
                if (v.what === "set") { if (amount && (money || at.codes.length || at.ids.length || more.had)) acts.push({ ...at, what: "set", amount: amount.by !== undefined ? { to: amount.by } : amount }); return; }
                acts.push({ ...at, what: v.what, ...(amount ? { amount } : {}) });
            });
            // «وقف PW2 وCC5»; «شغل PW2 بـ 200» is one order with its budget.
            const real = acts.filter((a, i) => !(a.it && i && !a.amount && acts[i - 1]));
            if (real.length) return { do: "act", acts: real };
        }
        // «ميزانية PW2 300».
        if (/ميزاني/.test(bare) && !verbs.length && (named || more.had)) { const amount = amountIn(bare.replace(/(?<![a-z0-9])[a-z]{1,4}\s?-?\d{1,4}(?![a-z0-9%])/g, " ")); if (amount) return { do: "act", acts: [{ ...whole, what: "set", amount: amount.by !== undefined ? { to: amount.by } : amount }] }; }
    }
    if (/^(?:هو |هم )?مين (?:اللي )?بيشتر\S*(?: (?:مننا|مني|من عندنا|منتجاتنا|المنتجات))?$/.test(bare)) return { do: "who" };
    if (about || more.had) {
        if (/(?:مين|انهي (?:سن|فئه)|(?:ستات|رجاله|سن|اعمار)).{0,30}(?:بيشتر|بيطلب|اشتر|طلب)|(?:مين) (?:جمهور|عميل)/.test(bare)) return { do: "who" };
        if (/(?:انهي|اي|ايه|مين) (?:ال)?محافظ|المحافظات (?:اللي|الضعيفه|بتخسر)|(?:احسن|اسوا|اضعف) (?:ال)?محافظ/.test(bare)) return { do: "where" };
        if (/(?:اخر|ايه) (?:ال)?(?:تعديل|تغيير)|(?:اتغير|اتعدل|اتعمل|عملت|حصل) (?:ايه|في الاعلانات|في الكامبين)|ايه (?:اللي )?(?:اتغير|اتعدل|اتعمل)/.test(bare)) return { do: "log" };
        if (!named && /(?:كرييتف|كريتف|كرياتيف|creative|فيديوهات|انهي (?:اعلان|فيديو)|(?:الاعلانات|الفيديوهات|الكرييتف\S*) (?:ال)?(?:ضعيف|وحش|تعبان|قوي|احسن|اضعف))/.test(bare)) return { do: "ads" };
    }
    // Named, and something of ads is said or asked: what of it.
    if (named && (about || more.had || /(?:حلل|تحليل|عامل|عامله|اخبار|وضع|بيخسر|بيكسب|خسران|كسبان|ارقام|نتيجه|نتايج|ازود|اوقف|اقفل)/.test(bare))) return { do: "one", at: whole };
    if (more.had && whole.it && asks && bare.length < 60 && /(?:ليه|ازاي|السبب|تفاصيل|اعمل ايه|رايك|تفتكر)/.test(bare)) return { do: "one", at: whole };
    // The whole account: ours, not someone else's, and not a wish for a new ad.
    if (about && (asks || !/(?:اكتب|اكتبلي|اعمل|اعملي|جهز|صمم|هات|هاتلي|فكره|افكار|ابدا)/.test(bare)) || /(?:حلل|تحليل|راجع|شوف|اخبار|وضع|تقرير|ريبورت|اقتراح|انصحني|نصايح)\S* (?:\S+ )?(?:ال)?(?:اعلان|كامبين|كمبين|حمل|ادز|ads)/.test(bare)) return about || /ads|ادز/.test(bare) ? { do: "day" } : null;
    return null;
}
