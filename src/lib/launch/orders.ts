import { factsOf } from "@/lib/finder/page-data";
import { moneyOf } from "@/lib/finder/rate";
import { begin, halt, launchIn, numbers, patch, power, startLaunch, type Do, type Patch } from "./run";
import { aimIn, aimSay } from "./aim-words";
import { flat } from "./rules";
import { before, LOOKS, picked, STAGES, stageOf, THEMES, type Launch, type LaunchView, type Look, type Theme } from "./types";

/**
 * What the owner says of the product being launched, in the chat: «السعر 450», «اكتب الصفحة», «اعمل كامبين بـ 150». What is plain is
 * read by rules and done at once, with no model and no waiting; the rest goes to the model, which has the same orders as tools.
 * Money begins to go out by one thing only: the owner's press on «شغّل», never by words.
 */

export interface Order { patch?: Patch; what?: Do; wish?: string; /** «لو السعر 450»: only told. */ suppose?: number; stop?: boolean; on?: boolean; ask?: boolean; quit?: boolean; /** «المكسب كام؟» */ gain?: boolean; /** The page it has in the store is to be changed, and they have not said what. */ page?: boolean }
const NUM = "(\\d+(?:\\.\\d+)?)", at = (t: string, re: string) => { const m = t.match(new RegExp(re)); return m ? Number(m.slice(1).find(x => x && /^\d/.test(x))) : null; };
const DO = "(?:اعمل|اعملي|اعمللي|جهز|حضر|ابدا|يلا|نعمل|عايزك تعمل|عايز)";
const COLOURS: [RegExp, Look][] = [[/ملكي/, "forest"], [/كحلي/, "royal"], [/نبيتي|عنابي/, "wine"], [/كريمي|بيج/, "cream"], [/طوبي/, "brick"], [/مرجاني|كورال|خوخي/, "coral"], [/اصفر|ليموني/, "lemon"], [/زيتوني/, "olive"], [/نعناعي|منت/, "mint"], [/بحري|تركواز|بترولي/, "sea"], [/سماوي|ازرق|لبني/, "sky"], [/لافندر|موف|بنفسجي/, "lilac"], [/توتي|فوشيا|فوشي/, "berry"], [/ابيض واسود|ابيض في اسود/, "mono"], [/اخضر/, "sage"], [/وردي|بينك|بمبي|روز/, "blush"], [/غامق|اسود|دارك/, "night"], [/بني/, "cream"]];
const SHAPES: [RegExp, Theme][] = [[/عريض/, "bold"], [/افيش|سينما/, "afish"], [/ستوري|استوري|story/, "story"], [/مربعات/, "tiles"], [/كتالوج|كاتالوج/, "catalog"], [/ناعم/, "soft"], [/فخم|لاكشري/, "luxe"], [/فاترينه|فترينه/, "window"], [/هادي|بسيط/, "calm"]];

/** What the message plainly orders, or null: then the model reads it. */
export function orderIn(said: string, l: Launch): Order | null {
    const raw = said.trim(), t = flat(raw).replace(/[«»"“”]/g, " ").replace(/\s+/g, " ").trim(), o: Order = {}, p: Patch = {};
    const facts = raw.match(/^(?:ضيف |زوّ?د |اكتب )?(?:ال)?مواصفات(?:ه|ها| المنتج)?\s*[:：]\s*([\s\S]+)/);
    if (facts) return { patch: { facts: [l.facts, facts[1].trim()].filter(Boolean).join("\n") } };
    if (t.length > 180) return null;
    const question = /[؟?]/.test(raw) || /(?:^|\s)(?:ايه|ليه|ازاي|كام|هل|تفتكر|رايك|ينفع|منين|فين|مين)(?:\s|$)/.test(t);
    if (/^(?:طب |طيب |و)?لو\s/.test(t)) { const n = at(t, `(?:سعر\\S*|بعته|بيعته|نبيعه|بيه|ب)\\s*(?:ب|يبقي|بقي|خليته|علي)?\\s*${NUM}`); return n ? { suppose: n } : null; }
    if (/(?:وصلنا|احنا) (?:لفين|فين)|الخطوه (?:الجايه|التاليه|اللي بعد)|(?:فاضل|ناقص|باقي|بعد كده|المطلوب|مطلوب مني) ايه|ايه (?:الخطوه|الجاي|اللي (?:فاضل|ناقص|باقي)|بعد كده|المطلوب)|(?:اعمل|نعمل) ايه (?:دلوقتي|بعد كده|بعدها|تاني)|(?:الكامبين|الاعلان|الحمله)\S* (?:عامل|عامله|جاب|صرف|وصل)|(?:نتيجه|نتايج|ارقام) (?:الكامبين|الاعلان|التيست)/.test(t)) return { ask: true };
    if (/(?:مكسب|ربح|هامش|كسبان|خسران|بيكسب|هيكسب|بكسب|هكسب|بنكسب|هنكسب|هيفضلي|بيفضلي|هيتبقي)/.test(t) && (question || t.length < 30) && !/(?:منتج|منتجات|حاجه تانيه|منافس|مورد|ازود|اعلي|شهر|امبارح|الاسبوع)/.test(t)) { const n = at(t, `(?:سعر\\S*|بيه|ب|بـ|علي)\\s*${NUM}`); return n ? { suppose: n } : { gain: true }; }
    if (question) return null;

    if (/(?:وقف|اوقف|اقفل|بطل).{0,12}(?:الكامبين|الاعلان|الحمله)/.test(t)) return { stop: true };
    if (/^(?:وقف|كفايه|استني|بس كده وقف)$/.test(t)) return { quit: true };
    // The money: each number is taken once, by the word before it.
    let rest = t;
    const take = (re: string) => { const m = rest.match(new RegExp(re)); if (!m) return null; rest = rest.replace(m[0], " "); return Number(m.slice(1).find(x => x && /^\d/.test(x))); };
    const daily = take(`(?:ميزانيه\\S*|بميزانيه|الصرف)\\s*(?:اليوميه|يوميه|بتاعته|بتاعه الكامبين)?\\s*(?:خليها|تبقي|يبقي|ل|لـ|ب|بـ|:)?\\s*${NUM}`) ?? take(`(?:ب|بـ)\\s*${NUM}\\s*(?:ج|جنيه)?\\s*(?:في اليوم|يوميا|اليوم)`) ?? (/كامبين|كمبين|حمله|اعلان|تيست/.test(rest) ? take(`(?:ب|بـ)\\s*${NUM}`) : null);
    const cost = take(`(?:تكلفت?\\S*|سعر المورد|سعر الجمله|الجمله|بشتريه|بنشتريه|واقف عليا|جايبه)\\s*(?:بقت|بقي|خليها|هي|هو|عليا|:|=)?\\s*(?:ب|بـ|ل|لـ)?\\s*${NUM}`), price = take(`(?:سعر\\S*(?: البيع)?|بيعه|نبيعه|هنبيعه|يتباع)\\s*(?:بقي|يبقي|خليه|تبقي|ده|هيبقي|:|=)?\\s*(?:ب|بـ|ل|لـ|علي)?\\s*${NUM}`) ?? take(`(?:^|\\s)(?:خليه|خليها|نزله|زوده|ارفعه|غيره)\\s*(?:ب|بـ|ل|لـ|علي)?\\s*${NUM}\\s*(?:ج|جنيه)?(?:\\s|$)`);
    const code = raw.match(/(?:الكود|كوده|كودها)\s+(?:خلي[هة]\s+|يبق[يى]\s+)?([A-Za-z]{1,4}\d{1,4})\b/)?.[1];
    // Who sees it; a wish for the page's or the ad's own words is not about that.
    const aim = /(?:الصفحه|صفحه البيع|اللاندينج|لاندينج|الكوبي|النص|النصوص|البوست|الهوك)/.test(t) ? null : aimIn(raw, l.ad || {});
    if (cost) p.cost = cost; if (price) p.price = price; if (code) p.code = code; if (daily || aim) p.plan = { ...(aim as Patch["plan"]), ...(daily ? { daily } : {}) };
    const colour = /(?:لون|الوان|خلفيه|بالوان)/.test(t) ? COLOURS.find(([re]) => re.test(t))?.[1] : undefined;
    if (colour) p.look = colour;
    const shape = /(?:تصميم|التصميم|ثيم|الثيم|theme|شكل الصفحه|قالب|ستايل)/.test(t) || /^(?:خلي|غير|اعمل|عايز)(?:ه|ها) (?:ال)?(?:عريض|افيش|ستوري|مربعات|كتالوج|ناعم|فخم|فاترينه|هادي)$/.test(t) ? SHAPES.find(([re]) => re.test(t))?.[1] : undefined;
    if (shape) p.theme = shape;
    if (Object.keys(p).length) o.patch = p;

    const page = /(?:الصفحه|صفحه|اللاندينج|لاندينج|لاندنج|landing|الهوك|الاسئله|عنوان الصفحه)/.test(t), ad = /(?:الاعلان|اعلان|الاعلانات|اعلانات|البوست|البوستات|الكوبي|نص|النص|النصوص)/.test(t), camp = /(?:كامبين|كمبين|campaign|حمله|الحمله|تيست)/.test(t), edit = /(?:^|\s)(?:غير|عدل|خلي|خليها|خليه|قصر|طول|شيل|زود|بدل|حسن|صلح|ماتقولش|متقولش|بلاش|من غير)/.test(t);
    if (new RegExp(`(?:ضيف|ضيفه|ضيفها|تضيف|تضيفه|تضيفها|نزل|نزله|تنزله|حطه|حطها|ارفعه|سجله|اضافه|يضيفها|يضيفه).{0,40}(?:سيستم|ستور|ايزي|المتجر|الموقع|easy)`).test(t)) o.what = "store";
    else if (camp && /(?:شغل|شغله|نشغل|دور)/.test(t) && l.camp && !l.camp.on) o.on = true;
    else if (camp && new RegExp(`${DO}|شغل`).test(t)) o.what = "camp";
    else if (/(?:دور|دورلي|تدور|هات|هاتلي|جيب|جيبلي|شوف|شوفلي|زودلي|عايز).{0,25}(?:فيديو|فيديوهات|صور|صوره)/.test(t) && !page && !ad) o.what = "look";
    else if (page && (colour || shape ? /(?:^|\s)(?:اكتب|اكتبي|اكتبلي)/.test(t) || !l.page && /(?:^|\s)(?:اعمل|اعملي|اعمللي|جهز)/.test(t) : edit || new RegExp(`${DO}|اكتب|اكتبي|اكتبلي`).test(t))) {
        // The page a product already has: written anew only when that is what they say.
        const anew = /(?:جديد|من الاول|من اول|بدال|بدل)/.test(t) || /(?:^|\s)(?:اكتب|اكتبي|اكتبلي)(?:\s|$)/.test(t);
        if (l.redo && !l.page && !anew) { if (edit && says(t)) { o.what = "page"; o.wish = raw; } else o.page = true; }
        else { o.what = "page"; if (edit && l.page) o.wish = raw; }
    }
    else if (ad && !aim && (edit || new RegExp(`${DO}|اكتب|اكتبي|اكتبلي`).test(t))) { o.what = "ads"; if (edit && l.ad?.texts.length) o.wish = raw; }
    return Object.keys(o).length ? o : null;
}

/** «عايز أعدل اللاندينج» says nothing to do; «شيل المعاينة من الصفحة» does. */
const says = (t: string) => t.split(" ").filter(w => !/^(?:و|عايز|عايزه|عاوز|محتاج|ممكن|يلا|طيب|طب|انا|اقدر|تعرف|بتاعت?ه?|بتاعتي?|اللي|عندي|عندنا|دي|ده|دلوقتي|في|من|علي|بس|تاني|مثلا|يعني|كده|شويه|حاجه|حاجات|\S*(?:عدل|غير|ظبط|حسن|افتح|تعديل)\S*|(?:ال|لل|بال)?(?:لاندينج|لاندنج|بيدج|صفحه|صفحت\S*|البيع|بيع|landing|page|المنتج)|[a-z]{1,4}\d{1,4})$/.test(w)).length > 1;
/** The page as it stands, told once it is opened. */
export function pageNow(l: Launch): string {
    const s = l.made?.store, name = `**${[l.name, l.code].filter(Boolean).join(" ")}**`;
    if (!l.redo) return `صفحة ${name} معمولة من هنا، وفتحتهالك في اللوحة. قول عايز تغيّر إيه أو عدّل الكلام بنفسك، وبعدها دوس «حدّث الستور».`;
    return [`فتحتلك صفحة ${name} في اللوحة. دلوقتي هي ${l.redo.up ? "صفحة معمولة من هنا" : l.redo.kind}${s?.hidden ? "، والمنتج مخفي في الستور" : ""}.${l.redo.bad.length ? ` خد بالك: الصفحة ${l.redo.bad.join("، و")}.` : ""}`,
        `- تعديل في كلامها: قول هنا عايز تغيّر إيه، أو عدّل السطر بنفسك في اللوحة.\n- صفحة جديدة بدالها: قول «اكتب صفحة جديدة»، وبتشوفها قبل ما تتركّب.`,
        "السعر والاسم والعروض مابيتلمسوش، ومفيش حاجة بتوصل للستور غير لما تدوس «احفظ» في اللوحة. والصفحة القديمة بترجع بدوسة."].join("\n\n");
}

const n = (x: number) => Math.round(x).toLocaleString("en-US");
/** What stays of an order at this price, in one line; and when nothing stays, from what price on it would. */
export async function sumsOf(b: string, price: number | null, cost: number | null): Promise<string> {
    if (!price || !cost) return "";
    const facts = await factsOf(b), m = moneyOf(price, cost, facts);
    if (m.keep >= 0) return `الأوردر المتسلّم يفضل منه حوالي **${n(m.keep)} ج** بعد الشحن والمرتجع والإعلان.`;
    let least = Math.ceil(price / 5) * 5;
    while (least < price * 4 && moneyOf(least, cost, facts).keep < 0) least += 5;
    return `بالسعر ده كل أوردر متسلّم بيخسّر حوالي **${n(-m.keep)} ج** بعد الشحن والمرتجع والإعلان. أقل سعر مايخسّرش: حوالي **${n(least)} ج**.`;
}
async function gainOf(b: string, price: number | null, cost: number | null): Promise<string> {
    if (!cost) return "اكتب التكلفة الأول عشان أحسبها.";
    if (!price) return "حدد سعر البيع الأول عشان أحسبها.";
    const m = moneyOf(price, cost, await factsOf(b));
    return `${await sumsOf(b, price, cost)}\n\n- سعر البيع: ${n(price)} ج\n- التكلفة: ${n(cost)} ج\n- الشحن والمرتجع والتغليف: ${n(m.ship)} ج\n- الإعلان: ${n(m.adEach)} ج\n\nمحسوبة على متوسط أوردراتك ونسب التسليم عندك، والإعلان الحقيقي هيبان بعد التيست.`;
}
const NEXT: Record<Do, string> = {
    look: "بدوّر على فيديوهات وصور. هيظهروا في لوحة الإطلاق، اختار منهم اللي يعجبك.", page: "بكتب الصفحة. هتشوفها في لوحة الإطلاق أول ما تخلص، قبل ما تنزل الستور.", ads: "بكتب نصوص الإعلان، نص لكل فيديو.",
    store: "بضيف المنتج للسيستم والستور. بينزل مخفي الأول، وبيظهر للعملاء لما كل حاجة تتراجع.", camp: "بجهّز الكامبين على ميتا وهو واقف. مفيش جنيه هيتصرف غير لما تراجعه وتدوس «شغّل».",
};
/** Where it stands, and what is next. */
export function standing(l: Launch): string {
    if (l.redo && !l.job && !l.camp) return l.redo.draft?.length ? "فيه سطور متعدلة مستنية تدوس «احفظ في الستور» في اللوحة." : l.page && !l.redo.up ? "الصفحة الجديدة جاهزة. راجعها ودوس «ركّبها مكان القديمة» في اللوحة." : pageNow(l);
    const s = stageOf(l), i = STAGES.findIndex(x => x.key === s);
    if (l.camp?.on) return `الكامبين شغال من ${new Date(l.camp.onAt || l.camp.startAt || Date.now()).toLocaleDateString("ar-EG", { day: "numeric", month: "long", timeZone: "Africa/Cairo" })}.`;
    if (l.job) return `دلوقتي: ${l.job.say}.`;
    if (l.camp?.ready) return "الكامبين جاهز وواقف، مستني تدوس «شغّل».";
    const lack = s === "page" ? before(l, "page") : s === "store" ? before(l, "store") : s === "ads" ? [] : s === "media" ? ["اختار الصور والفيديوهات"] : before(l, "page").slice(0, 2);
    const say = lack.length ? "" : s === "page" ? "قول «اكتب الصفحة»." : s === "store" ? (l.page ? "راجع الصفحة، وقول «ضيفه للسيستم والستور»." : "") : s === "ads" ? `قول «اعمل كامبين تيست بـ ${l.ad?.daily || 150}».` : "";
    return `إحنا في خطوة ${i + 1} من ${STAGES.length}: **${STAGES[i]?.name || ""}**.${say ? ` ${say}` : ""}${lack.length ? `\n${lack.map(x => `- ${x}`).join("\n")}` : ""}`;
}

/** Does it, and says what was done. */
export async function obey(b: string, id: string, o: Order): Promise<string> {
    const bad = (r: LaunchView | { error: string }): r is { error: string } => "error" in r, out: string[] = [];
    const now = async () => { const l = await patch(b, id, {}); return bad(l) ? null : l; };
    if (o.suppose) { const l = await now(); return l?.cost ? `لو بعته بـ ${n(o.suppose)} ج: ${await sumsOf(b, o.suppose, l.cost)}\nالسعر الحالي ${l.price ? `${n(l.price)} ج` : "لسه مااتحددش"}، وماغيّرتوش.` : "اكتب التكلفة الأول عشان أحسبها."; }
    if (o.gain) { const l = await now(); return l ? gainOf(b, l.price, l.cost) : "مش لاقي الإطلاق ده."; }
    if (o.page) { const l = await now(); return l ? pageNow(l) : "مش لاقي الصفحة دي."; }
    if (o.quit) { const r = await halt(b, id); return bad(r) ? r.error : "وقفت. اللي اتعمل محفوظ."; }
    if (o.stop) { const r = await power(b, id, false); return bad(r) ? r.error : "وقّفت الكامبين. الصرف وقف."; }
    if (o.on) return "الكامبين جاهز في لوحة الإطلاق. راجع الفيديوهات والكلام والميزانية ودوس «شغّل» هناك: الصرف مابيبدأش غير بدوستك.";
    if (o.ask) { const l = await now(); if (l?.camp?.onAt) { const r = await numbers(b, id); if (!bad(r) && r.camp?.now) { const c = r.camp.now; return `الكامبين صرف **${n(c.spend)} ج** وجاب **${n(c.buys)} أوردر**${c.buys ? `، يعني ${n(c.spend / c.buys)} ج للأوردر` : ""}. ${n(c.clicks)} ضغطة، والـ CTR ${c.ctr.toFixed(1)}%.`; } } return l ? standing(l) : "مش لاقي الإطلاق ده."; }
    if (o.patch) {
        const r = await patch(b, id, o.patch), p = o.patch;
        if (bad(r)) return r.error;
        if (p.price || p.cost) out.push(`${[p.price && `السعر بقى **${n(r.price!)} ج**`, p.cost && `التكلفة بقت **${n(r.cost!)} ج**`].filter(Boolean).join("، و")}. ${await sumsOf(b, r.price, r.cost)}`);
        if (p.code) out.push(`الكود بقى **${r.code}**.`);
        if (p.theme) out.push(`التصميم بقى **${THEMES[p.theme].name}**. شوفه في لوحة الإطلاق.`);
        if (p.look) out.push(`ألوان الصفحة بقت ${LOOKS[r.look]}.`);
        if (p.facts) out.push("ضفت المواصفات. الصفحة والإعلان هيتكتبوا منها.");
        if (p.plan?.daily) out.push(`الميزانية بقت **${n(r.ad!.daily)} ج في اليوم**.`);
        if (p.plan && r.ad) { const said = aimSay(p.plan, r.ad); if (said.length) out.push(`${said.join("، ")}.`); }
        if (r.stale.store && !o.what) out.push("المنتج نازل الستور بالقديم: دوس «حدّث الستور» عشان التعديل يوصل للعملاء.");
        if (r.stale.camp && !o.what) out.push("والكامبين المتجهّز لسه بالقديم: جهّزه تاني قبل ما تشغّله.");
    }
    if (o.what) {
        // What customers see now changes by the owner's press only.
        const at = o.what === "store" || o.what === "page" ? await now() : null;
        if (o.what === "store" && at?.redo) { out.push(at.page ? "الصفحة الجديدة جاهزة. بص عليها في اللوحة ودوس «ركّبها مكان القديمة»: اللي العملاء شايفينه مابيتغيرش غير بدوستك." : "مفيش صفحة جديدة تتركّب لسه. قول «اكتب صفحة جديدة»، أو احفظ تعديلاتك من اللوحة."); return out.join("\n\n"); }
        if (o.what === "page" && o.wish && at?.redo && !at.page) { const r = await begin(b, id, "page", o.wish); out.push(bad(r) ? r.error : "بعدّلها. هتلاقي السطور الجديدة في اللوحة جنب القديمة: راجعها ودوس «احفظ في الستور»."); return out.join("\n\n"); }
        // Without a page there is nothing to put in the store: it is written first, to be looked at.
        const l = await now(), first = o.what === "store" && l && !l.page && !before(l, "page").length, r = await begin(b, id, first ? "page" : o.what, o.wish);
        out.push(bad(r) ? r.error.includes("\n") || !/^(?:استنى|الكامبين اشتغل)/.test(r.error) ? `قبلها محتاج:\n${r.error.split("\n").map(x => `- ${x}`).join("\n")}` : r.error : first ? "الصفحة لسه مااتكتبتش، فبكتبها الأول. راجعها ودوس «ضيفه للسيستم والستور»." : o.wish ? "بعدّلها زي ما قلت، والباقي هيفضل زي ما هو." : NEXT[o.what]);
    }
    return out.join("\n\n") || "تمام.";
}

/** The model may start, change or run a step only when the owner's own message says so. */
const DECIDED = /(?:نشتغل|هشتغل|اشتغل|نبدا|ابدا|نطلق|اطلق|اطلاق|ضيف|تضيف|نزل|اعمل|جهز|اكتب|غير|خلي|السعر|سعر|نجرب|هاخد|ناخد|اختر|يلا|عدل|زود|شيل|كامبين|تيست|مواصف|تكلف|الكود)/;
export const decided = (said: string) => DECIDED.test(flat(said));
/** For the model: what is being launched in this chat, if anything. */
export async function launchLine(b: string, chat: string): Promise<string> {
    const r = await launchIn(b, chat), l = r?.data, keep = l?.price && l.cost ? moneyOf(l.price, l.cost, await factsOf(b)).keep : null;
    return l ? `«${l.name}» (${l.code || "no code yet"}): supplier price ${l.cost ?? "not set"}, selling price ${l.price ?? "not set"}${keep === null ? "" : `, what stays of a delivered order after shipping, returns and ads: about ${keep} EGP`}, page ${l.page ? "written" : "not written"}, in the store: ${l.made?.store && !l.made.store.hidden ? "yes" : "no"}, campaign ${l.camp ? l.camp.on ? "running" : l.camp.ready ? "made and checked, waiting for the owner to press «شغّل»" : "being made" : "none"}, ${picked(l, "video").length} videos and ${picked(l, "photo").length} pictures chosen.` : "";
}
export { launchIn, startLaunch };
