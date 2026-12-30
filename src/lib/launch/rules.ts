import type { AdText, PageText } from "./types";

/**
 * What a page or an ad of ours may say. A model writes; this reads every line before anyone sees it, and says in words what is
 * wrong so that it is written again. Nothing passes on trust: a number, a material or a promise that is not in what is known of
 * the product is a mistake, whatever else is right. Pure: the page uses it too, on what the owner types.
 */

const EASTERN = "٠١٢٣٤٥٦٧٨٩";
/** One form for comparing: no vowel marks, one alef, western digits. */
export const flat = (s: unknown) => String(s ?? "").toLowerCase().replace(/[\u0640\u064B-\u065F\u0670]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[٠-٩]/g, d => String(EASTERN.indexOf(d))).replace(/٫/g, ".").replace(/٬/g, "");
const W = (words: string) => new RegExp(`(?<![ء-يa-z])(?:و|ب|ف|ل|ال|وال|بال|لل)?(?:${words})(?![ء-يa-z])`, "i");

/** Never, whatever the product: [what it looks like, what to say about it]. */
const NEVER: [RegExp, string][] = [
    [/(?:\d+(?:\.\d+)?\s*(?:ج\.?م?|جنيه|جم|le|l\.e|egp)(?![ء-يa-z]))|(?:جنيه|egp)/i, "فيه سعر: السعر بيظهر في فورم الطلب بس"],
    [/معاين|(?:افحص|تفحص|فحص)(?:ي|يه|ه)?\s|قبل الدفع|افتحي? (?:الشحنه|الطرد|البوكس قبل)|تفتحي? (?:الشحنه|الطرد)/, "بيوعد بمعاينة قبل الاستلام، ودي مش متاحة"],
    [/(?:شحن|توصيل)\s*(?:مجان|ببلاش|بلاش|علينا)|مجان[ياً]/, "بيقول حاجة مجانية، ومفيش شحن مجاني"],
    [/\*\*|__|^#{1,4}\s|`|\[[^\]]*\]\(|<\/?[a-z]/im, "فيه رموز تنسيق بتظهر للعميل زي ما هي"],
    [/كميه محدود|الكميات محدود|اخر (?:قطع|كميه|فرص)|قبل (?:نفاد|نفاذ|ما (?:يخلص|تخلص|الكميه))|لفتره محدود|سارع|الحقي? (?:العرض|نفسك|بسرعه)|(?:عرض|خصم) (?:النهارده|اليوم|حصري|لمده)|اسرع قبل/, "استعجال مش حقيقي"],
    [/الاكثر (?:مبيع|طلب)|الاعلي مبيع|تريند|ترند|مكسر الدنيا|مالي التيك|رقم (?:1|واحد)\b|(?:الاف|مئات) (?:العمل|الست|الزباي)|عميلاتنا|كل الستات|الجميع|بيحبوه? كل/, "ادعاء انتشار مانقدرش نثبته"],
    [/(?<![ء-ي])(?:و|ب|ال|بال)?(?:خصم|تخفيض|تخفيضات|اوفر|عرض خاص)(?![ء-ي])|\d+\s*%/, "بيتكلم عن خصم أو نسبة"],
    [W("ضمان|مضمون|مضمونه|استرجاع|استبدال|مرتجع"), "بيوعد بضمان أو استرجاع مش مكتوب"],
    [/بيعالج|يعالج|علاج|بيشفي|يشفي|طبي معتمد|معتمد طبي|(?:يخفف|بيخفف|يشيل|بيشيل) (?:الالم|الوجع)|وجع (?:الضهر|الظهر)|بيخسس|تخسيس|يقضي علي (?:البكتيريا|الجراثيم)/, "ادعاء صحي"],
    [/(?:افضل|احسن|اقوي|ارقي|اجود) (?:منتج|خامه|جوده|حاجه في|في مصر|نوع)|جوده (?:عاليه|ممتازه|فائقه|لا)|خامه? (?:ممتاز|عاليه|فاخر)|لا مثيل|لا يقاوم|خرافي|رهيب|اسطوري|مذهل|سحري|للعمر|طول العمر|مدي الحياه/, "كلام مبالغة مابيقولش حاجة"],
    [/(?<![a-z])(?:shein|ikea|amazon|temu|aliexpress|zara)(?![a-z])|(?<![ء-ي])[وبل]?(?:ايكيا|امازون|تيمو|زارا|كوبي|هاي كوبي|تقليد)(?![ء-ي])/i, "فيه اسم محل تاني، أو بيقول إنه تقليد"],
    [/https?:|www\.|\.com|@[a-z]|واتساب|01[0125]\d{8}/, "فيه لينك أو رقم جوه الكلام"],
];
/** Book Arabic, which nobody says to a friend. */
const FUSHA = W("هل|الذي|التي|اللذان|اللذين|سوف|لديك|لديكي|يمكنك|يمكنكي|احصل|احصلي|استمتع|استمتعي|تمتع|تمتعي|هذا|هذه|ذلك|تلك|لقد|حيث|كما ان|بالاضافه|دعي|تتميز|يتميز|يعتبر|تعتبر|ليس|ليست|لن|لم|انه|انها|بسهوله تامه|قومي|حافظي علي|وداعا|اضافه رائعه|مثالي|مثاليه|لمساتك|ضعي|ضع|تضعي|وضعي|تضعيه|ضعيه|ضعيها|يترك|منضده|احذيه|حذاء|الاحذيه|حذاءك|سوي|كذلك|ايضا|نحو|يمتلي|يمتلئ|تمتلي|تمتلئ|بتجي|مكدس|مكدسه|كيف|وكيف|دلو|صنبور|صنابير|اذا|عندما|بينما|لكي|اواني الطبخ|لاواني|اغراض|اواني جميله|رائع|رائعه|انيق جدا");
/** A male and a female customer in one text. */
const SHE = /(?<![ء-ي])(?:اطلبي|شوفي|اختاري|رتبي|حطي|خدي|اقلبي|كملي|جربي|جهزي|خلي بالك|استغلي|قيسي|املي|افتحي|اقفلي|سيبي|رجعي|قدمي|بتدوري|عايزه)(?![ء-ي])/, HE = /(?<![ء-ي])(?:اطلب|شوف|اختار|اختر|رتب|حط|خد|اقلب|كمل|جرب|جهز|استغل|قيس|املا|افتح|اقفل|سيب|رجع|قدم|بتدور|عايز)(?![ء-ي])/;

/** What is claimed of a thing: said only when it is known of it. Each line is one claim in its different words. */
const CLAIMS: string[] = [
    "ستانلس استانلس ستيل stainless steel 304 201", "سيليكون silicone", "بامبو bamboo", "خشب خشبي خشبيه wood wooden mdf", "زجاج ازاز بيركس borosilicate glass", "اكريليك اكريلك acrylic", "سيراميك ceramic بورسلين porcelain", "رخام marble", "نحاس copper brass", "الومنيوم الومنيم aluminum aluminium", "حديد iron", "معدن معدني معدنيه metal ستانلس حديد الومنيوم steel iron",
    "بلاستيك plastic pp pvc abs", "جلد leather", "قطن قطني cotton", "قماش fabric كتان linen oxford اكسفورد", "ميلامين melamine", "جرانيت granite", "تيفال تيفلون teflon nonstick non-stick", "ضد الصدا مابيصديش مبيصديش rust",
    "ضد الميه ضد المايه ضد المياه مقاوم للماء مقاوم للميه waterproof water-resistant", "ضد الكسر مابيتكسرش غير قابل للكسر unbreakable shatterproof", "bpa خالي من", "غساله الاطباق غساله اطباق dishwasher", "الميكروويف ميكروويف microwave", "الفرن oven",
    "usb بيتشحن بتتشحن rechargeable قابل للشحن بطاريه battery", "بلوتوث bluetooth", "ريموت remote", "لاسلكي wireless", "سيراميك ceramic", "مستورد imported", "اصلي اورجينال original", "محكم airtight مانع للتسريب مابيسربش leakproof", "حراري حراريه thermal insulated بيحافظ علي الحراره", "ستيكر لاصق لزق adhesive sticker", "دوار بيلف rotating 360", "قابل للطي بيتطوي بتتطوي بتتطبق بيتطبق اطويها اطويه foldable folding بينطوي",
    "تجميع تركيب بيتركب بتتركب متركب ركبي تثبيت مسامير assemble assembly install", "خدوش خدش بيخدش scratch", "كرتونه كرتونته علبه علبته box", "مغناطيس مغناطيسي magnetic magnet", "تايمر timer مؤقت", "وزنه كيلو كجم kg",
].map(flat);
const claimIn = (text: string, line: string) => { const f = ` ${flat(text)} `; return claimWords(line).filter(w => f.includes(w)); };
const cache = new Map<string, string[]>();
/** A line's names for its claim: phrases stay whole. */
function claimWords(line: string): string[] {
    const hit = cache.get(line);
    if (hit) return hit;
    const phrases = ["ضد الصدا", "ضد الميه", "ضد المايه", "ضد المياه", "مقاوم للماء", "مقاوم للميه", "ضد الكسر", "غير قابل للكسر", "خالي من", "غساله الاطباق", "غساله اطباق", "قابل للشحن", "مانع للتسريب", "بيحافظ علي الحراره", "قابل للطي"], own = phrases.filter(p => line.includes(p));
    let rest = line;
    for (const p of own) rest = rest.replace(p, " ");
    // «فرن» is not «فرنسا», «حديد» is not «حديده»: words end where they end, except for the article before them.
    const out = [...own, ...rest.split(/\s+/).filter(w => w.length > 1)];
    cache.set(line, out);
    return out;
}
const said = (text: string, w: string) => new RegExp(`(?<![ء-يa-z0-9])(?:و|ب|ف|ل|ال|وال|بال|لل|م)?${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![ء-يa-z0-9])`, "i").test(flat(text));

const COUNT: Record<string, number> = { "دور واحد": 1, "دورين": 2, "قطعتين": 2, "حجمين": 2, "لونين": 2, "سرعتين": 2, "جزءين": 2, "درجين": 2, "رفين": 2, "تلات": 3, "تلت": 3, "ثلاث": 3, "ثلاثه": 3, "تلاته": 3, "اربع": 4, "اربعه": 4, "خمس": 5, "خمسه": 5, "ست قطع": 6, "ست ادوار": 6, "سبع": 7, "سبعه": 7, "تمن": 8, "تمنيه": 8, "ثمان": 8, "تسع": 9, "تسعه": 9, "عشر": 10, "عشره": 10 };
/** Every number said, in digits or in words. */
export function numbersOf(text: string): number[] {
    const f = flat(text), out = [...f.matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
    for (const [w, n] of Object.entries(COUNT)) if (new RegExp(`(?<![ء-ي])(?:ال|و|ب|بال)?${w}(?![ء-ي])`).test(f)) out.push(n);
    return [...new Set(out)];
}

/** What is in the parcel: said only when the supplier says it. A cup in the picture is not a cup in the box, and who does not find it sends the whole thing back. */
const COMES = /(?<![ء-ي])[وف]?(?:(?:ب[يت]?ي?|هي|هت|ت|ي)?(?:يجي|جي|جيلك|وصلك|وصل)|جاي|جايه|جايين)(?:\s+(?:ليكي|لك|ليك|لحد عندك))?\s+(?:مع|معاه|معاها|ومعاه|ومعاها|في|بـ?)\s*([^.،؟!\n]*)|(?<![ء-ي])[وف]?(?:معاه|معاها|مرفق معاه|شامل|شامله|يشمل|بيشمل|تشمل|بتشمل|هديه|مزود|مزوده)\s+([^.،؟!\n]*)/g;
const PLAIN = /^(?:من|في|علي|مع|او|و|كل|كده|كمان|بس|غير|واحد|واحده|كامل|كامله|جاهز|جاهزه|مره|نفس|اللي|تحت|فوق|جنب|عشان|حاجه|مكانه|مكانها|البيت|بيتك|عندك|المنتج|ليه|ليها|بتاع|بتاعه|بتاعته|بتاعها|بتاعتها|الخاص|الخاصه)$/;
export const root = (w: string) => w.replace(/^[وفبل]?(?:ال|لل)?/, "").replace(/(?:اتها|اته|هم|ها|ات|ين|ه|ي)$/, "").slice(0, 4);
/** Whether what is said there is, nearly word for word, what the supplier says. */
export function saidThere(claim: string, known: string): boolean {
    const own = new Set((flat(known).match(/[ء-ي]{3,}|\d+/g) || []).map(root)), w = (flat(claim).match(/[ء-ي]{3,}|\d+/g) || []).map(root);
    return w.length > 1 && w.filter(x => own.has(x)).length / w.length >= 0.75;
}
function boxIn(text: string, known: string): string | null {
    const f = flat(text).replace(/\s+/g, " "), own = new Set((flat(known).match(/[ء-ي]{3,}/g) || []).map(root));
    for (const m of f.matchAll(COMES)) {
        const things = ((m[1] ?? m[2] ?? "").match(/[ء-ي]{3,}/g) || []).filter(w => !PLAIN.test(w)).slice(0, 5), odd = things.filter(w => !own.has(root(w)) && ![...own].some(o => o.length > 2 && root(w).length > 2 && (root(w).startsWith(o) || o.startsWith(root(w)))));
        if (odd.length && odd.length * 2 >= things.length) return m[0].trim().slice(0, 60);
    }
    return null;
}

/** The store's form of a launched product has nothing to choose: one colour, one size. Said of the supplier's own words, for the owner. */
export function manyIn(facts: string): boolean {
    const f = flat(facts);
    return /(?<![ء-ي])و?(?:ال)?(?:الوان|اشكال|مقاسات|احجام)(?![ء-ي])(?! (?:الرش|مع بعض))/.test(f) || f.split("\n").some(x => /(?<![ء-ي])(?:حجمين|مقاسين|لونين)(?![ء-ي])/.test(x) && !/مع بعض|قطعتين|طقم/.test(x) || /(?:متاح|متوفر)[^\n]{0,12}(?:لون|مقاس)[^\n]* و ?[ء-ي]{3,}/.test(x) || /(?:مقاس|حجم)[^\n]{0,6}\d+[^\n\d]{0,6} (?:و|او) ?\d+/.test(x));
}
const CHOOSE = /(?<![ء-ي])[وف]?(?:اختار|اختاري|تختار|تختاري|نقي|تنقي|هتختاري|هتختار)(?:ي?ه|ي?ها)?\s+(?:ال)?(?:لون|مقاس|شكل|حجم|رسمه|موديل|تصميم|منها|منه|من بين|اللي (?:علي ذوق|يناسب|يعجب|عايز|بتحب))/;

export interface Known { /** The supplier's text and the owner's own. */ facts: string; code: string; name: string; en: string; voice: "she" | "he" }
/** What is wrong with a line, or nothing. */
export function wrongIn(text: string, k: Known): string[] {
    const f = flat(text), known = `${k.facts} ${k.name} ${k.en}`, out = NEVER.flatMap(([re, say]) => {
        // The word itself is told: who writes again must know which. «الخرطوم السحري» is the thing's name, not praise.
        const hit = (f.match(re) || text.match(re))?.[0].trim();
        return !hit || hit === "سحري" && /سحري/.test(flat(known)) ? [] : [`${say}: «${hit.slice(0, 40)}»`];
    });
    if (!text.trim()) return ["فاضي"];
    const book = f.match(FUSHA);
    if (book) out.push(`فصحى مش كلام عادي: «${book[0].trim()}»`);
    // Latin letters: only the code, and names that are in what is known (SEMO, USB, LED).
    const latin = (text.match(/[A-Za-z][A-Za-z0-9-]*/g) || []).filter(w => w.toLowerCase() !== k.code.toLowerCase() && !new RegExp(`(?<![a-z])${w.replace(/[-]/g, "\\-")}(?![a-z])`, "i").test(k.facts) && !/^(?:LED|RGB|USB)$/.test(w));
    if (latin.length) out.push(`كلام إنجليزي: «${latin.slice(0, 3).join(" ")}»`);
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0900-\u097f\u0400-\u04ff]/.test(text)) out.push("حروف لغة تانية");
    const numbers = numbersOf(known), odd = numbersOf(text).filter(n => !numbers.includes(n) && !(k.code && k.code.includes(String(n))));
    if (odd.length) out.push(`رقم مش في المواصفات: ${odd.join("، ")}`);
    for (const line of CLAIMS) {
        const hit = claimIn(text, line).filter(w => said(text, w));
        if (hit.length && !claimWords(line).some(w => said(known, w))) out.push(`مش مكتوب في المواصفات: «${hit[0]}»`);
    }
    if (CHOOSE.test(f)) out.push("بيقول «اختاري» لون أو مقاس، والفورم مفيهاش اختيار");
    // «وله غطا»: «وليه غطا». («بولة» is a bowl.)
    if (/(?<![ء-ي])وله[اه]? (?!بنت|ابن|ولد)/.test(f)) out.push("فصحى: «وله/ولها». قولها: «وليه/وليها»");
    // «لا تتأثر», «لا يحتاج»: how a leaflet says no.
    const no = f.match(/(?<![ء-ي])لا [تين][ء-ي]{3,}/)?.[0];
    if (no && !/لا (?:يهمك|تقلقي|تقلق)/.test(no)) out.push(`فصحى: «${no}». قولها بالمصري: مابـ…ش`);
    const box = boxIn(text, known);
    if (box) out.push(`بيقول إن فيه حاجة بتيجي مع المنتج، ومش مكتوبة في المواصفات: «${box}»`);
    if (k.voice === "she" && /(?<![ء-ي])لو (?:حبيت|عايز|احتجت|كنت)(?![ء-ي])/.test(f)) out.push("بيكلّم راجل، والكلام لستات");
    // «تقدر تشيله» to a woman: wrong even when the rest speaks to her.
    if (k.voice === "she" && /(?<![ء-ي])[وفه]?(?:تقدر|تحب|تحتاج) ت[ء-ي]{2,}[^يء-ي]/.test(`${f} `) && !/(?<![ء-ي])[وفه]?(?:تقدر|تحب|تحتاج) ت[ء-ي]{2,}ي(?![ء-ي])/.test(f)) out.push("بيكلّم راجل، والكلام لستات");
    if (k.voice === "she" ? !SHE.test(f) && HE.test(f) : SHE.test(f)) out.push(k.voice === "she" ? "بيكلّم راجل، والكلام لستات" : "بيكلّم ست، والكلام لرجالة");
    if ((text.match(/\p{Extended_Pictographic}/gu) || []).length > 2) out.push("إيموجي كتير");
    if (/(.)\1{4,}/.test(text) || /[!؟?]{2,}/.test(text)) out.push("علامات أو حروف متكررة");
    return [...new Set(out)];
}
/** What is written over a picture or a video, judged by its letters: another shop's or person's name on it, or a language our customers do not read. */
export function markOf(words: string): "brand" | "tongue" | undefined {
    const w = words.trim(), low = w.toLowerCase();
    if (!w || /^(?:none|no (?:text|words|writing)|n\/a|-)\.?$/i.test(w)) return undefined;
    if (/@\s?[a-z0-9_.]{2,}|www\.|\.(?:com|net|shop|store|ir|cn|ru)\b|(?:\+|00)?\d[\d\s-]{8,}\d|(?:amazon|temu|shein|aliexpress|alibaba|1688|taobao|jumia|noon|ikea|walmart|daraz|shopee|lazada|trendyol|etsy|ebay|tik\s?tok|instagram|youtube|capcut|kwai|douyin|whats\s?app|telegram)|link in (?:my )?bio|comment\s.{0,30}link|follow (?:me|us|for)|واتس|تليجرام|امازون|أمازون|شي ان|شي إن|تيمو|جوميا/.test(low)) return "brand";
    // Persian and Urdu letters, Chinese, Japanese, Korean, Thai, Hindi, Russian, Hebrew, Greek, Turkish; and whole sentences in English.
    if (/[پچژگکیےٹڈھہں]|[\u0370-\u04ff\u0590-\u05ff\u0900-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]|[ğışİŞĞ]/.test(w)) return "tongue";
    return (w.match(/[A-Za-z]{2,}/g) || []).length >= 5 ? "tongue" : undefined;
}
export type Fault = { at: string; say: string };
/** A few letters over in a paragraph spoil nothing, and are not worth another writing; a headline or a button is held to its limit. */
const long = (at: string, s: string, most: number, least = 2): Fault[] => s.trim().length > (most >= 80 ? Math.round(most * 1.08) : most) ? [{ at, say: `طويل: ${s.trim().length} حرف، والحد ${most}` }] : s.trim().length < least ? [{ at, say: "ناقص" }] : [];
/** The longest each piece may be; the page is short on purpose. */
export const LIMITS = { title: 48, label: 38, hook: 52, lead: 165, cta: 30, fact: 24, sceneTitle: 60, sceneText: 230, demoTitle: 52, demoText: 170, stepB: 16, stepText: 80, caption: 52, q: 55, a: 190, orderTitle: 48, orderText: 100, meta: 118, about: 280, adText: 420, adTitle: 40, adHook: 95 } as const;

/** Every piece of the page with its name, as the model and the owner know it. */
export const piecesOf = (p: PageText): [at: string, text: string, most: number, may?: boolean][] => [
    ["title", p.title, LIMITS.title], ["label", p.label, LIMITS.label], ["hook", p.hook, LIMITS.hook], ["lead", p.lead, LIMITS.lead], ["cta", p.cta, LIMITS.cta], ...p.facts.map((x, i): [string, string, number] => [`facts.${i}`, x, LIMITS.fact]),
    ["scene.title", p.scene.title, LIMITS.sceneTitle], ["scene.text", p.scene.text, LIMITS.sceneText], ["demo.title", p.demo.title, LIMITS.demoTitle], ["demo.text", p.demo.text, LIMITS.demoText],
    ...p.steps.flatMap((s, i): [string, string, number][] => [[`steps.${i}.b`, s.b, LIMITS.stepB], [`steps.${i}.text`, s.text, LIMITS.stepText]]), ...p.captions.map((c, i): [string, string, number, boolean] => [`captions.${i}`, c, LIMITS.caption, true]),
    ...p.faq.flatMap((x, i): [string, string, number][] => [[`faq.${i}.q`, x.q, LIMITS.q], [`faq.${i}.a`, x.a, LIMITS.a]]), ["order.title", p.order.title, LIMITS.orderTitle], ["order.text", p.order.text, LIMITS.orderText], ["meta", p.meta, LIMITS.meta], ["about", p.about, LIMITS.about],
];
/** A name is a name: «هل» or a male verb do not come into it, a claim that is not known does. */
const NAMES = /^(?:title|label|facts|captions|steps\.\d\.b)/;
export function pageFaults(p: PageText, k: Known): Fault[] {
    const out: Fault[] = [];
    for (const [at, text, most, may] of piecesOf(p)) { if (may && !text.trim()) continue; out.push(...long(at, text, most), ...wrongIn(text, k).filter(w => !(NAMES.test(at) && /^بيكلّم/.test(w))).map(say => ({ at, say }))); }
    if (p.facts.length !== 3) out.push({ at: "facts", say: "لازم 3 بالظبط" });
    if (p.faq.length < 1 || p.faq.length > 4) out.push({ at: "faq", say: "من سؤال لـ 4 أسئلة" });
    if (p.steps.length && p.steps.length !== 3) out.push({ at: "steps", say: "3 خطوات أو ولا خطوة" });
    const f = flat(p.hook), name = flat(p.title).split(/\s+/).filter(w => w.length > 3);
    if (name.length > 1 && name.filter(w => f.includes(w.replace(/^ال/, ""))).length >= Math.min(3, name.length)) out.push({ at: "hook", say: "بيكرر اسم المنتج بدل ما يقول ليه يهمها" });
    if (/^(?:اطلب|اشتر)/.test(f)) out.push({ at: "hook", say: "أمر شراء مش سبب" });
    if (new Set(p.facts.map(flat)).size < p.facts.length) out.push({ at: "facts", say: "حقيقة متكررة" });
    return out;
}
/** An ad that opens a chat: a page or a button to order from is not there. */
const ELSEWHERE = /(?<![ء-ي])[وفب]?(?:ال)?(?:موقع|موقعنا|لينك|الينك|رابط|صفحه المنتج|فورم)(?![ء-ي])/, CHAT = /(?<![ء-ي])(?:ابعت|ابعتي|ابعتلنا|ابعتيلنا|كلمنا|كلمينا|راسلنا|راسلينا|اسالنا|اسالينا)(?![ء-ي])/;
export function adFaults(l: AdText[], k: Known, count: number, /** The ad opens a chat, not the page. */ chat = false): Fault[] {
    const out: Fault[] = [];
    if (l.length !== count) out.push({ at: "ads", say: `لازم ${count === 1 ? "نص واحد" : `${count} نصوص`}` });
    l.forEach((a, i) => {
        const hook = a.text.trim().split("\n")[0], first = hook.split(/(?<=[؟?!.…])\s/)[0];
        out.push(...long(`${i}.text`, a.text, LIMITS.adText, 90), ...long(`${i}.title`, a.title, LIMITS.adTitle, 6), ...wrongIn(a.text, k).map(say => ({ at: `${i}.text`, say })), ...wrongIn(a.title, k).filter(w => !/^بيكلّم/.test(w)).map(say => ({ at: `${i}.title`, say })));
        if (first.length > LIMITS.adHook) out.push({ at: `${i}.text`, say: `أول جملة طويلة: ${first.length} حرف، والحد ${LIMITS.adHook}` });
        if (/^(?:اطلب|جديد|عرض|وصل|متوفر)/.test(flat(first))) out.push({ at: `${i}.text`, say: "أول جملة إعلان مش موقف العميل بيعيشه" });
        if (!/الدفع عند الاستلام/.test(a.text)) out.push({ at: `${i}.text`, say: "ناقص «الدفع عند الاستلام»" });
        if (chat) {
            const away = flat(`${a.text} ${a.title}`).match(ELSEWHERE);
            if (away) out.push({ at: `${i}.text`, say: `الإعلان بيفتح شات، مش صفحة: شيل «${away[0].trim()}»` });
            if (!CHAT.test(flat(a.text))) out.push({ at: `${i}.text`, say: k.voice === "she" ? "ناقص «ابعتيلنا رسالة» في آخر سطر" : "ناقص «ابعتلنا رسالة» في آخر سطر" });
        } else if (!/(?:اطلب|شوف|اختار)/.test(flat(a.text))) out.push({ at: `${i}.text`, say: "مفيش دعوة للطلب في الآخر" });
    });
    if (l.length > 1 && new Set(l.map(a => flat(a.text).slice(0, 30))).size < l.length) out.push({ at: "ads", say: "نصين بيبدأوا بنفس الكلام" });
    return out;
}

/** The supplier's own text, without his prices, phones, hashtags, other shops' names and shouting: what is left is what the product is. */
const NOT_OURS = /(?:#\S+)|(?<![A-Za-z])(?:shein|ikea|amazon|temu|aliexpress|tik ?tok|zara(?: home)?)(?![A-Za-z])|(?<![ء-ي])(?:[وب]?(?:ال)?(?:شي ?[إا]ن|[إاأ]يكيا|[أا]مازون|تيمو|زارا(?: هوم)?|هاي كوبي|كوبي|تقليد)|ترند|تريند|الترند|التريند)(?![ء-ي])/giu;
export const factsFrom = (text: string) => text.split(/\n+/).map(s => s.replace(NOT_OURS, " ").replace(/\u0640+/g, "").replace(/([^\d\s.])\1{2,}/g, "$1").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200d]/gu, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim())
    .filter(s => s.length > 2 && !/^(?:ال)?(?:جديد|مميزات|وصف|مواصفات|تفاصيل|عباره عن)\s*:?$/.test(s) && !/سعر|جنيه|جني[هة]|(?:^|\s)ج(?:\s|$|\.)|جمل[ةه]|قطاعي|للتواصل|واتس|للطلب|للحجز|\d{8,}|https?:|@\w|خصم|عرض خا|متاح (?:الان|الآن)|الكمي[ةه]/.test(s)).join("\n").slice(0, 2500);
