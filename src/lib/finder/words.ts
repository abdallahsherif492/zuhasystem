/**
 * Names compared by their words: a supplier's «مطبقية دورين» is our «Dish rack 2 tiers». Words only bring the closest few
 * forward; whether it is the same product is settled by the pictures (look.ts, COMPARE).
 */

const DIGITS = "٠١٢٣٤٥٦٧٨٩";
/** One form for the same words. (The vowel marks go; the digits ٠-٩, right after them in Unicode, stay.) */
export const plain = (s: unknown) => String(s || "").toLowerCase().replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/[٠-٩]/g, d => String(DIGITS.indexOf(d)))
    .replace(/([ء-ي])(\d)/g, "$1 $2").replace(/(\d)([ء-ي])/g, "$1 $2").replace(/[^a-z0-9ء-ي]+/g, " ").trim();

function stem(t: string): string {
    if (/^[a-z0-9]+$/.test(t)) return t.length > 4 && /(?:sh|ch|x|ss)es$/.test(t) ? t.slice(0, -2) : t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t;
    for (const p of ["وال", "بال", "فال", "كال", "لل", "ال"]) if (t.startsWith(p) && t.length - p.length >= 3) { t = t.slice(p.length); break; }
    if (t.length >= 5 && t.endsWith("ات")) t = t.slice(0, -2);
    if (t.length >= 4 && t.endsWith("ه")) t = t.slice(0, -1);
    return t;
}

// The same thing in the suppliers' words, ours, and English.
const SAME: string[] = [
    "مطبقيه مطبقيات dish rack drainer", "جزامه جزامات احذيه حذاء شوز كوتشي shoe sneaker", "اكسسوار اكسسوارات مجوهرات حلي jewelry jewellery accessory accessories", "درج ادراج drawer",
    "معالق معلقه شوك cutlery spoon utensil flatware", "تلاجه ثلاجه fridge refrigerator", "سله سلات سبت باسكت basket", "زباله قمامه trash garbage bin", "رتان راتان خوص rattan wicker",
    "سلطه salad", "مجفف spinner dryer", "اكريليك اكريلك acrylic", "بامبو bamboo", "خشب خشبي wooden wood", "توابل بهارات spice", "مياه مايه ميه water", "موزع ديسبنسر مضخه dispenser pump",
    "قاروره زجاجه تيرمو ترمس bottle thermos tumbler", "ميكب ميكاب مكياج makeup cosmetic", "ساعه ساعات watch clock", "نظاره نظارات نضاره glasses sunglasses", "شماعه شماعات hanger", "دواسه سجاده mat rug", "مج مجات كوب اكواب كوبايه mug cup",
    "فوطه فوط منشفه towel cloth", "مكواه iron steamer", "ترابيزه طاوله table", "مروحه fan", "اباجوره لمبه اضاءه لمبات lamp light", "صينيه صواني tray", "كاتيل غلايه براد kettle teapot", "مكنسه vacuum", "شنطه شنط حقيبه bag",
    "حامل استاند ستاند stand holder rack", "حوض sink", "عيش خبز bread", "زيت oil", "تلج ثلج ice", "قهوه coffee espresso", "هدوم ملابس clothes laundry garment", "حمام bathroom shower", "مطبخ kitchen",
    "بوكس صندوق علبه box case container", "دولاب خزانه wardrobe closet cabinet", "رف ارفف shelf shelves", "حله حلل pot", "طاسه طاسات مقلاه pan frypan skillet", "سكينه سكين سكاكين knife knives", "سلك كابل cable wire", "فشار popcorn",
    "قطاعه تقطيع cutter chopper slicer", "مفرمه كبه فرم grinder mincer", "خلاط blender mixer", "بيض egg", "فاكهه فواكه fruit", "خضار خضروات vegetable", "طبقات ادوار دور layer tier", "منظم منظمات اورجانيزر organizer organiser", "تخزين حفظ storage",
    "غطا غطاء lid cover", "عربيه سياره car", "ترولي تروللي trolley cart", "اطفال طفل بيبي baby kids child", "غسيل غساله washing washer", "تنضيف تنظيف cleaning cleaner", "فرشه فرشاه brush", "مدفاه دفايه heater", "مساج تدليك massage massager",
    "فانوس فوانيس lantern", "هلال crescent", "برطمان برطمانات jar canister", "ملاءه ملايه مفرش sheet cover", "مخده مخدات pillow cushion", "ميزان scale", "شاحن charger", "سماعه سماعات speaker headphone earbuds", "راديو radio",
];
const GROUP = new Map<string, string>();
SAME.forEach((line, i) => { for (const w of line.split(" ")) GROUP.set(stem(plain(w)), `#${i}`); });
const STOP = new Set(("من في على علي مع و او ل عن ده دي اللي الي كل جدا شيك جديد جديده تريند مستورد خامه لون الوان مقاس مقاسات حجم قطعه قطع طقم عرض عروض يا لو بس كمان هو هي عشان لكل متعدد متعدده استخدام استخدامات للبيت بشكل كبير صغير وسط " +
    "the with for set pcs pc pack and of in by to a an zuha store متجر زهي piece multi purpose use new large small portable").split(" ").map(w => stem(plain(w))));

/** A name's words, each in one form, with the words that mean the same thing joined. */
export function wordsOf(...names: (string | null | undefined)[]): Set<string> {
    const out = new Set<string>();
    for (const raw of plain(names.join(" ")).split(" ")) {
        if (raw.length < 2 || /^\d+$/.test(raw) || (/[a-z]/.test(raw) && /\d/.test(raw))) continue; // sizes and codes are not words
        const t = stem(raw);
        if (t && !STOP.has(t)) out.add(GROUP.get(t) || t);
    }
    return out;
}

/** How rare each word is among these names: a shared rare word says more. */
export function rarity(all: Set<string>[]): (w: string) => number {
    const df = new Map<string, number>();
    for (const s of all) for (const w of s) df.set(w, (df.get(w) || 0) + 1);
    return w => Math.log((all.length + 1) / ((df.get(w) || 0) + 1)) + 1;
}

/** 0 to 1: how much of the two names' weight they share. */
export function alike(a: Set<string>, b: Set<string>, rare: (w: string) => number): number {
    let shared = 0, total = 0;
    for (const w of new Set([...a, ...b])) { const r = rare(w); total += r; if (a.has(w) && b.has(w)) shared += r; }
    return total ? shared / total : 0;
}

/**
 * A thing's name as suppliers may have written it, for Telegram's own search: that one takes «الكنبه» and «كنبه» for two different
 * words, «درج» and «ادراج» too, and wants every word of three. At most `most` in all, a turn for each name.
 */
export function namesOf(names: string[], most = 9): string[] {
    const per = names.map(q => {
        if (!/[ء-ي]/.test(q)) return [q.trim()];
        const two = q.trim().split(/\s+/).map(t => t.replace(/^ال(?=.{3})/, "")).slice(0, 2), end = two.length - 1, the = (w: string[]) => [...w.slice(0, -1), `ال${w[w.length - 1]}`].join(" ");
        const kin = (t: string) => { const g = GROUP.get(stem(plain(t))), i = g ? Number(g.slice(1)) : -1; return i < 0 ? [] : SAME[i].split(" ").filter(k => /[ء-ي]/.test(k) && k !== plain(t)).slice(0, 2); };
        const last = kin(two[end]).map(k => [...two.slice(0, -1), k]);
        return [two.join(" "), the(two), ...last.flatMap(k => [k.join(" "), the(k)]), ...(end ? kin(two[0]).map(k => [k, ...two.slice(1)].join(" ")) : [])];
    }), out = new Set<string>();
    for (let i = 0; out.size < most && per.some(l => l[i]); i++) for (const l of per) if (l[i] && out.size < most) out.add(l[i]);
    return [...out];
}
