import { readAddress, foldAddress, type AddressPart, type AddressReading, type AddressRule } from "@/lib/orders/address";

/**
 * Addresses inside WhatsApp messages: is this message an address (or a piece of
 * one, when we asked for it), how it joins the address the order already has,
 * and how to ask for what is missing. Rules only, no AI (lib/orders/address.ts
 * does the reading).
 */

export interface AddressContext { rule?: AddressRule; governorate?: string | null }

/** Egyptian mobile numbers, written any way, as 01xxxxxxxxx. */
export function phonesIn(text: string): string[] {
    const digits = foldAddress(text).replace(/(\d)[\s\-.]+(?=\d)/g, "$1");
    return [...new Set([...digits.matchAll(/(?:\+?20|0020)?0?(1[0125]\d{8})(?!\d)/g)].map(m => `0${m[1]}`))];
}

/** Talk that is not an address, however it is written. */
const TALK = /(^| )(سعر|السعر|بكام|كام|سعره|خصم|الخصم|لون|اللون|الوان|الالوان|مقاس|مقاسات|متوفر|متاح|صور|صوره|لينك|اللينك|الغاء|الغي|هلغي|الغيه|كنسل|مش عايز|مش عاوز|مش عايزه|مش عاوزه|انستا|انستاباي|محفظه|كاش|تحويل|احول|هحول|معاينه|المعاينه|اعاين|افتح|هيوصل|هتوصل|يوصل امتي|امتي|امته|امتا|ضيفه|ضيفوه|عرض|العرض|ضمان|استبدال|استرجاع|ارجعه|جوده|خامه|خامات|قطعتين|الكميه|كميه|رف|الرف|رفوف|الرفوف|الارفف|ازاي|ليه|ايه|عايز اعرف|عاوز اعرف|ممكن اعرف|فين الاوردر|الاوردر فين)(?= |$)/;
/** Words of a conversation about the order: with one of them, only a very clear address is taken unasked. */
const CHAT = /(^| )(انا|انت|انتم|انتو|هو|هي|هما|احنا|قالي|قالو|قولت|قلت|كنت|كان|الاوردر|اوردر|الطلب|الطلبات|طلبات|طالبه|المندوب|مندوب|الشحن|الشحنه|التوصيل|شركه الشحن|عايز|عايزه|عاوز|عاوزه|محتاج|محتاجه|ممكن|عشان|علشان|لما|بس|ولا|خلاص|السلام عليكم|عليكم|جنيه|الساعه|ساعه|بكره|النهارده|انهارده|الخميس|الجمعه|السبت|الاحد|الاتنين|الثلاثا|الاربع|اللون|اللونين|عدد|كود|الراسل)(?= |$)/;
/** Answers that are only manners. */
const MANNERS = /^(تمام|تمم|طيب|طب|ماشي|حاضر|اوك|اوكي|ok|okay|okey|شكرا|شكر|متشكر|متشكره|تسلم|تسلمي|ايوه|ايوا|ايوة|اه|اها|نعم|لا|لاء|لأ|yes|no|تاكيد|تاكيد الطلب|اكد|اكيد|موافق|موافقه|السلام عليكم|سلام عليكم|وعليكم السلام|صباح الخير|مسا الخير|مرحبا|اهلا|هاي|hi|hello|الو|يا فندم|حضرتك|ان شا الله|انشالله|بس كده|خلاص|شكرا جدا|شكرا لحضرتك|ربنا يخليك|image|audio|video|sticker|document)$/;
const SAME = /(زي ما|زى ما|زي ماهو|زي ما هو|نفس العنوان|نفسه|مكتوب|موجود عندك|عندكم العنوان|العنوان عندك|العنوان موجود|العنوان صح|صح كده|العنوان مظبوط|مظبوط كده|كاتب العنوان|كتبت العنوان|كتبته|باعته|بعته|بعت العنوان|هو ده العنوان|ده العنوان|كده العنوان)/;

/**
 * Words of somebody talking: about themselves, the parcel, or when. «ممكن الأسبوع القادم على يوم ٥/١» has a number and
 * a name in it, and «بعد يومين فقط» starts like a landmark; neither is where they live.
 */
const SPEECH = new Set(foldAddress(`انا انت انتي انتم انتو هو هي هما احنا نحن حضرتك حضرتكم حضراتكم ممكن ينفع ياريت يريت ارجو برجاء رجاء محتاج محتاجه محتاجين عايز عايزه وعايز عايزين عاوز عاوزه وعاوز
    اطلب طلبت طلبته طلبتها طلبتو المطلوب مطلوب استلم هستلم هستلمه هيستلمه يستلم الاستلام استلام استلمت استلمته اوصل يوصل يوصلني يوصلي يوصله توصل توصلني يوصلو توصلوه وصلني وصلت وصل بيوصل بيوصلي تبعتوه تبعتوها
    ابعت ابعتوه هبعت هبعته بعت بعتت بعتلي تبعتلي تبعتولي ابعتلي هصورك ارجع هرجع رجعت رجعته مرجعتوش يتصل يتصلو تتصلو اتصل اتصلو اتصلت الاتصال يرن رن يرنلي يكلمني يكلمنى كلمني كلموني كلمونى يبلغني قال قالت قالي
    قالو وقالت بيقولو قولت قلت اقول اشوف اشوفها شوفت فاكرين لقيته لقيتها اشتريته اتحرك اجي نتقابل جايه جاي جالي خليه يخليه خليني خلي اصحح اعدل اغير اجهز اكون بكون هكون ببقى ببقي هبقي هبقا موجود موجوده متواجد متواجده
    بكره بكرا امبارح النهارده انهارده اليوم غدا يوم بيوم يومين بيومين ايام اسبوع الاسبوع اسبوعين الشهر شهر الساعه ساعه ساعتها وقتها وقت الوقت اوقات دلوقتي دلوقت حاليا الجاي القادم تاخير تاخرت تاخيركم تاجيل اجازه الاجازه مده شغلي
    الاوردر اوردر الاوردرا الطلب طلبي منتج المنتج منظم قطعه قطع عدد كرتونه الرساله الحساب الحسابات خصم خصمهم مصاريف جنيه فيزا الاعلان الاهتمام الرد ترد ردت هيرد الشحن شحن المندوب مندوب محترمه حراميه ونصابه نصابه سييه
    عشان علشان لان لاني لكن بس لو مش مفيش ليه يعني كمان عندك عندكم انو انه انها زي اي كده وكده شكرا اسف اسفه معلش طبعا خلاص للاسف باذن شاء شا شاالله انشاالله انشالله فضلك سمحت لوسمحت اذن اذنك بينا ولا`).split(/\s+/).filter(Boolean));
/** «بعد يومين»، «قبل الأحد»، «قبل الحضور»: a time that starts like a landmark. */
const WHEN = /^(بعد|قبل|عند|من) (ال)?(\d|يوم|بيوم|ايام|اسبوع|شهر|ساع|بكر|غد|اليوم|النهارده|سبت|احد|اثنين|اتنين|ثلاثا|تلات|اربعا?|خميس|جمعه|عصر|مغرب|ضهر|ظهر|عشا|فجر|صبح|قدوم|حضور|مجي|وصول|استلام|توصيل|تسليم|اذن|كده|كدا)|^(بقاله|بقالو) (مده|كتير|اسبوع|شهر|يوم)/;
/** What in the message is surely a place: a street, a numbered building, a floor, an apartment, an area we know, a landmark that is not a time. */
function solid(r: AddressReading): number {
    const time = !!r.landmark && WHEN.test(clean(r.landmark));
    return [r.street && !r.implicit && r.street !== r.area, r.building && !r.loose && /\d/.test(r.building), r.floor, r.apartment, r.known, r.landmark && !time].filter(Boolean).length;
}
/** More talk than place. */
function speaks(c: string, r: AddressReading): boolean {
    const said = new Set(c.split(" ").filter(w => SPEECH.has(w) || (w.startsWith("و") && SPEECH.has(w.slice(1))))).size, sure = solid(r);
    return said >= 1 && (sure === 0 ? r.marks > 0 || said >= 2 : said >= (sure === 1 ? 2 : 2 * sure + 1));
}

const PIN = /(?<![\d.])(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/;
const MAP = /(https?:\/\/)?\S*(maps\.google|google\.\S+\/maps|goo\.gl)\S*/i;

const clean = (s: string) => foldAddress(s).replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
/** «العماره2» is two words, «F25» one. */
const wordsOf = (s: string) => clean(s).replace(/([\u0600-\u06ff])(?=\d)|(\d)(?=[\u0600-\u06ff])/g, "$1$2 ").split(" ").filter(w => w.length > 1 || /\d/.test(w));

/** The order's address without the labels and phone numbers people paste with it. */
export function tidyAddress(text: string): string {
    return String(text || "")
        .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
        // «العنوان / …»، «رقم الموبايل: …»، «الاسم: …» when the line is only the label.
        .split(/\n+/)
        .map(l => l.replace(/^\s*(العنوان|عنواني|عنوانى|عنوان)\s*(بالتفصيل|كامل|هو)?\s*[:：\/\-،.]*\s*/u, "").trim())
        .filter(l => l && !/^(الاسم|الإسم|اسم|رقم (ال)?(موبايل|تليفون|تلفون|هاتف)|(ال)?(موبايل|تليفون|تلفون|هاتف|محافظة|المحافظة|المنطقة|المدينة))\s*[:：]?\s*$/u.test(l))
        .map(l => l.replace(/(?:(?:\+|00)?2[\s-]?)?[0٠]?[1١][0125٠١٢٥](?:[\s-]?[0-9٠-٩]){8}(?![0-9٠-٩])/g, " ").replace(/\s{2,}/g, " ").trim())
        .filter(l => /[\p{L}\p{N}]/u.test(l))
        .join("، ")
        .replace(/،\s*،/g, "،")
        .slice(0, 500);
}

export type AddressAnswer =
    /** An address, or a piece of one: `text` is what to keep of the message. */
    | { kind: "address"; text: string; reading: AddressReading }
    /** «زي ما هو مكتوب عندك»: the customer stands by what they wrote. */
    | { kind: "same" }
    | { kind: "none" };

/**
 * Reads one message as an answer about the address.
 *  - `asked`: we asked for the address, so a piece is enough («الدور التالت»، «صيدلية الأمير»، «٣»);
 *  - not asked: only what is clearly an address, with several parts of its own.
 */
export function readAddressMessage(body: string | null | undefined, opts: AddressContext & { asked: boolean; missing?: AddressPart[]; base?: string }): AddressAnswer {
    const raw = String(body || "").trim();
    if (!raw || raw.length > 700) return { kind: "none" };
    const lines = raw.split(/\n+/).map(l => l.trim()).filter(Boolean);
    // A pin (its message ends with the coordinates) is kept as a link the courier can open.
    const place = raw.replace(PIN, (_, lat, lng) => ` https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`).trim();
    if (MAP.test(place)) return { kind: "address", text: place.slice(0, 300), reading: { ...readAddress(place, opts), link: true } };

    // Each line on its own: what is talk is left out («عمارة ١٠ شقة ١٣ ⏎ هيوصل امتى؟»).
    const kept = lines.filter(l => {
        const c = clean(l);
        if (!c || MANNERS.test(c)) return false;
        const r = readAddress(l, opts);
        if (TALK.test(c) || /[?؟]/.test(l)) return r.marks >= 3;
        return !opts.asked || SAME.test(c) || !speaks(c, r);
    });
    const text = tidyAddress(kept.join("\n"));
    if (!text) return { kind: "none" };
    const c = clean(text), count = wordsOf(text).length;
    const reading = readAddress(text, opts);

    if (!opts.asked) {
        // Nobody asked: it has to look like an address and nothing else.
        const labelled = /^\s*(ال)?عنوان/u.test(foldAddress(raw)) || /(^|\n)\s*(ال)?عنوان/u.test(foldAddress(raw));
        const marks = reading.marks - (reading.implicit ? 1 : 0);
        const chatty = CHAT.test(c) || TALK.test(c);
        const street = !!reading.street && !reading.implicit;
        if (!reading.known && !street) return { kind: "none" };
        if (marks >= (chatty && !labelled ? 4 : 3) && reading.other <= Math.max(3, count * 0.45)) return { kind: "address", text, reading };
        if (!chatty && marks === 2 && count >= 4 && reading.other <= 2 && !reading.implicit
            && ((street && (reading.known || reading.landmark || reading.building)) || (reading.known && (reading.landmark || reading.house)))) return { kind: "address", text, reading };
        return { kind: "none" };
    }
    if (reading.marks >= 2 && reading.other <= Math.max(4, count * 0.6)) return { kind: "address", text, reading };
    if (SAME.test(c)) return { kind: "same" };
    if (reading.marks >= 1 && reading.other <= Math.max(3, count * 0.5)) return { kind: "address", text, reading };
    // «٣»، «التالت»، «يمين»: the answer to «الدور كام؟».
    if (/^\d+$/.test(c) && opts.base && wordsOf(opts.base).includes(c)) return { kind: "none" }; // a number the address already has
    if (count <= 3 && opts.missing?.length && /^(ال)?(\d{1,4}|[\p{L}]{3,8})( |$)/u.test(c) && bareValue(c)) return { kind: "address", text: named(text, c, opts.missing), reading };
    // «توريل القديمة»: a name, when we asked for the area.
    if (count >= 1 && count <= 4 && opts.missing?.includes("area") && !reading.floor && !TALK.test(c) && !/\d/.test(c)) return { kind: "address", text, reading };
    return { kind: "none" };
}

const ORDINAL = /^(ال)?(ارضي|اول|تاني|ثاني|تالت|ثالث|رابع|خامس|سادس|سابع|تامن|ثامن|تاسع|عاشر|اخير|واحد|اتنين|تلاته|ثلاثه|اربعه|خمسه|سته|سبعه|تمانيه|تسعه|عشره)$/;
const bareValue = (c: string) => /^\d{1,4}$/.test(c) || ORDINAL.test(c) || /^(يمين|شمال|يسار)( |$)/.test(c);
/** A bare number under the name of what we asked for: «٣» → «الدور 3». */
function named(text: string, c: string, missing: AddressPart[]): string {
    if (ORDINAL.test(c) && missing.includes("floor")) return `الدور ${text}`;
    if (/^(يمين|شمال|يسار)/.test(c)) return `شقة ${text}`;
    // Nobody lives on the 835th floor.
    const only = (["floor", "apartment", "building"] as AddressPart[]).filter(p => missing.includes(p) && !(p === "floor" && Number(c) > 40));
    if (only.length !== 1) return only.includes("floor") ? `الدور ${text}` : text;
    return only[0] ? `${only[0] === "floor" ? "الدور" : only[0] === "apartment" ? "شقة" : "عمارة"} ${text}` : text;
}

/** The words of `text` that read as `folded` («مدينة العبور» for «مدينه العبور»), and where they are. */
function rawRun(text: string, folded: string | null): { from: number; to: number } | null {
    if (!folded) return null;
    const want = clean(folded).split(" ").filter(Boolean);
    const words = [...text.matchAll(/[\p{L}\p{M}\p{N}\u0640]+/gu)].map(m => ({ w: clean(m[0]), from: m.index, to: m.index + m[0].length }));
    for (let i = 0; i + want.length <= words.length; i++) if (want.every((w, j) => words[i + j].w === w)) return { from: words[i].from, to: words[i + want.length - 1].to };
    return null;
}
const raw = (text: string, folded: string | null) => { const r = rawRun(text, folded); return r ? text.slice(r.from, r.to) : folded || ""; };

/** What a part says once its marker is gone: «الدور التالت» and «الدور 3» are the same floor. */
const FLOORS: Record<string, string> = { ارضي: "0", اول: "1", واحد: "1", تاني: "2", ثاني: "2", اتنين: "2", تالت: "3", ثالث: "3", تلاته: "3", رابع: "4", اربعه: "4", خامس: "5", خمسه: "5", سادس: "6", سته: "6", سابع: "7", سبعه: "7", تامن: "8", ثامن: "8", تمانيه: "8", تاسع: "9", تسعه: "9", عاشر: "10", عشره: "10" };
const valueOf = (part: string | null): string => {
    const digits = clean(part || "").match(/\d+/)?.[0];
    if (digits) return String(Number(digits));
    const w = clean(part || "").split(" ").map(x => FLOORS[x.replace(/^ال/, "")]).find(Boolean);
    return w || "";
};

/** Words that name nothing by themselves: «شارع»، «رقم»، «بجوار». */
const PLAIN = new Set(foldAddress(`شارع الشارع ش street st طريق حاره عماره العماره عمارت برج البرج مبني عقار بيت البيت منزل المنزل فيلا رقم الرقم نمره الدور دور الطابق طابق شقه الشقه شقت عند جنب جمب بجنب بجوار جوار بجانب جانب امام قدام قصاد مقابل
    خلف ورا بعد قبل من في ف فى علي على ع الي الى ناحيه قريب قريبه بالقرب قرب متفرع تقاطع مدينه مدينة قريه القريه مركز محافظه المحافظه منطقه المنطقه العنوان عنوان هو هي و او يا نفسها نفسه اول اخر ال`).split(/\s+/).filter(Boolean));

/**
 * The order's address after a message about it. What they wrote first is what the parcel goes to, so a message is
 * added to it («بالقرب من مرور فيصل»), and a number they correct takes the old one's place. Only two kinds of message
 * stand in its stead: one that says all of it again, and more; and one about another place.
 */
export function mergeAddress(base: string, answer: string, ctx: AddressContext = {}): { address: string; changed: boolean; reading: AddressReading } {
    const old = String(base || "").trim(), add = String(answer || "").trim();
    const before = readAddress(old, ctx);
    const same = { address: old, changed: false, reading: before };
    if (!add) return same;
    // Another place on the map: in the old one's stead.
    if (MAP.test(add) && MAP.test(old)) {
        const rest = old.replace(MAP, "").replace(/[\s،,\-]+$/g, "").trim();
        const next = mergeAddress(rest, add, ctx);
        return { ...next, changed: next.address !== old };
    }
    const o = wordsOf(old), a = wordsOf(add);
    const has = (list: string[], w: string) => list.includes(w) || list.some(x => x.length > 4 && w.length > 4 && (x.includes(w) || w.includes(x)));
    const names = (list: string[]) => list.filter(w => !PLAIN.has(w));
    const now = readAddress(add, ctx);
    const done = (address: string) => ({ address, changed: address !== old, reading: readAddress(address, ctx) });
    const PARTS = ["area", "street", "block", "building", "floor", "apartment", "landmark"] as const;
    /** A main road that is also its area («فيصل»، «الهرم») says where, not which street. */
    const part = (r: AddressReading, p: typeof PARTS[number]) => p === "street" && (r.block || (r.street && r.area && clean(r.area).includes(clean(r.street)))) ? null : r[p];
    /** «العمارة 2» is in «… الدور الأرضي العمارة2». */
    const tight = (t: string) => clean(t).replace(/ /g, ""), written = (t: string, p: string | null) => !!p && new RegExp(`${tight(p)}(?!\\d)`).test(tight(t));
    /** The old area comes along when the message names none we know. */
    const withArea = (s: string) => before.area && (before.known ? !now.known : !now.area) && !names(wordsOf(before.area)).every(w => has(a, w)) ? `${s}، ${raw(old, before.area)}` : s;
    const DOOR = ["building", "floor", "apartment"] as const;
    /** A number of theirs that is not the one we have. */
    const corrects = (p: typeof DOOR[number]) => !!valueOf(now[p]) && !!valueOf(before[p]) && valueOf(now[p]) !== valueOf(before[p]) && !(p === "building" && (now.loose || before.loose)) && !written(old, now[p]);

    // Nothing in it that is not there already.
    if (old && !DOOR.some(corrects) && !(before.loose && now.building && !now.loose) && !names(a).some(w => !has(o, w)) && !PARTS.some(p => part(now, p) && !part(before, p) && !written(old, now[p]))) return same;
    // There was nothing to build on.
    if (!old || !PARTS.some(p => before[p])) return done(add);
    // Everything that was there, and more.
    const left = names(o).filter(w => !has(a, w) && !(/\d/.test(w) && (now.building || now.floor || now.apartment)));
    if (left.length <= Math.max(names(o).length >= 3 ? 1 : 0, names(o).length * 0.2) && !PARTS.some(p => p !== "area" && part(before, p) && !part(now, p))) return done(withArea(add));

    // «متفرع من شارع كذا»، «امام شارع كذا»: a street named to say where theirs is.
    const at = now.street ? rawRun(add, now.street) : null;
    const aside = !!at && /^(متفرع|تقاطع|من) /.test(clean(now.street!)) || !!at && /(متفرع|تقاطع|ناصيه|امام|قدام|قصاد|خلف|ورا|بعد|قبل|من|عند|جنب|جمب|بجوار|مقابل|بين)( من)?$/.test(clean(add.slice(0, at.from)));
    const streetOf = (r: AddressReading) => names(wordsOf(r.street || ""));
    const newStreet = !!part(now, "street") && !aside && streetOf(now).length > 0 && !streetOf(now).every(w => has(o, w));
    // «قدام مترو فيصل»: the name of the landmark, not where they moved to.
    const where = rawRun(add, now.area), by = rawRun(add, now.landmark), attached = !!where && !!by && where.from >= by.from && where.from - by.to <= 1;
    const elsewhere = now.known && before.known && !attached && !has(names(o), clean(now.area!)) && !has(names(a), clean(before.area!)) && !names(wordsOf(now.area!)).some(w => has(o, w)) && !names(wordsOf(before.area!)).some(w => has(a, w));
    // Another street, or another town: another place. The message is the address now.
    if (newStreet && part(before, "street") && (elsewhere || now.building || now.landmark || now.floor)) return done(withArea(add));
    if (elsewhere && now.complete && (newStreet || now.village || now.building || now.floor || now.apartment)) return done(add);

    let next = old, rest = add;
    for (const p of DOOR) {
        if (!corrects(p)) continue;
        const from = rawRun(next, before[p]), take = rawRun(rest, now[p]);
        if (!from || !take) continue;
        next = next.slice(0, from.from) + rest.slice(take.from, take.to) + next.slice(from.to);
        rest = `${rest.slice(0, take.from)} ${rest.slice(take.to)}`;
    }
    // «عمارة 14 مش 12»
    rest = rest.replace(/(^|\s)(مش|وليس|ليس|بدل)\s+[0-9٠-٩]+(?=\s|$)/g, " ").replace(/\s{2,}/g, " ").replace(/(^[\s،,.\-/]+)|([\s،,.\-/]+$)/g, "");
    const more = wordsOf(rest), nowParts = readAddress(rest, ctx);
    const adds = names(more).some(w => !has(o, w)) || PARTS.some(p => part(nowParts, p) && !part(before, p) && !written(old, nowParts[p]));
    return done(adds ? `${next}، ${rest}` : next);
}

/** Is a good part of the address the store sent no longer in the one the order has now? Then the team should see both. */
export function addressReplaced(original: string | null | undefined, now: string | null | undefined): boolean {
    const names = (t: string | null | undefined) => wordsOf(String(t || "")).filter(w => !PLAIN.has(w)), had = names(original), has = new Set(names(now));
    return had.length > 0 && had.filter(w => !has.has(w)).length >= Math.max(1, had.length * 0.4);
}

/** «الدور ورقم الشقة (أو علامة مميزة جنبك)»: what to ask the customer for. */
export function missingText(r: AddressReading): string {
    const has = (p: AddressPart) => r.missing.includes(p);
    const list: string[] = [];
    if (has("area")) list.push("اسم المنطقة");
    if (has("street")) list.push("اسم الشارع");
    const door = [has("building") ? "رقم العمارة" : "", has("floor") ? "الدور" : "", has("apartment") ? "رقم الشقة" : ""].filter(Boolean);
    if (r.village && door.length) list.push("علامة مميزة جنب البيت أو اسم صاحب البيت");
    else if (door.length) list.push(...door);
    const text = list.length > 1 ? `${list.slice(0, -1).join("، ")} و${list[list.length - 1]}` : list[0] || "";
    return door.length && !r.village ? `${text} (أو علامة مميزة جنبك)` : text;
}
