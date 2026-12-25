/**
 * Where in Egypt an address is, from the places written in it.
 *
 * Customers outside Cairo and Giza often leave the store's governorate on its
 * default (Cairo), or pick a cheaper one, and it was only found out once the
 * parcel was on its way. The address they type almost always names their city,
 * markaz or district, so the EasyOrders webhook reads it here, puts the order
 * in the governorate the address is in, and charges that governorate's
 * shipping before the confirmation goes out.
 *
 * Names shared by two governorates (المطرية، السلام، دار السلام، بدر…) and
 * common words (الحمام، الفتح، الشهداء…) are left out on purpose: a wrong
 * correction is worse than none. A place written after «شارع» is a street
 * name, not where the customer lives, and is ignored.
 */

const PLACES: Record<string, string> = {
    Cairo: "القاهرة|مدينة نصر|مصر الجديدة|المعادي|زهراء المعادي|حدائق المعادي|حلوان|حدائق حلوان|المقطم|شبرا|شبرا مصر|عين شمس|المرج|الزيتون|حدائق القبة|الوايلي|العباسية|السيدة زينب|مصر القديمة|الدرب الأحمر|الخليفة|البساتين|طرة|المعصرة|15 مايو|التبين|الأميرية|الزاوية الحمراء|الشرابية|روض الفرج|بولاق أبو العلا|الزمالك|جاردن سيتي|وسط البلد|عابدين|الأزبكية|الموسكي|باب الشعرية|منشية ناصر|مدينة السلام|عزبة النخل|جسر السويس|الألف مسكن|ألماظة|الظاهر|غمرة|المنيل|القطامية|مدينة بدر|مدينة الشروق|الحلمية الجديدة|عرب المعادي|حدائق الزيتون|كوتسيكا|المطرية القاهرة",
    "New Cairo": "القاهرة الجديدة|التجمع|التجمع الخامس|التجمع الأول|التجمع الثالث|الرحاب|مدينتي|بيت الوطن|اللوتس|النرجس|الياسمين|جنوب الأكاديمية",
    Giza: "الجيزة|الهرم|فيصل|الدقي|المهندسين|العجوزة|إمبابة|بولاق الدكرور|الوراق|أوسيم|كرداسة|أبو النمرس|الحوامدية|البدرشين|العياط|الصف|أطفيح|الواحات البحرية|منشأة القناطر|6 أكتوبر|السادس من أكتوبر|اكتوبر|حدائق أكتوبر|الشيخ زايد|حدائق الأهرام|العمرانية|الطالبية|المنيب|الكيت كات|أرض اللواء|ساقية مكي|المريوطية|ناهيا|صفط اللبن|ترسا|كفر طهرمس|المنيرة الغربية",
    Alexandria: "الإسكندرية|اسكندرية|سيدي بشر|سموحة|العصافرة|المندرة|ميامي|المنتزه|العجمي|البيطاش|الهانوفيل|برج العرب|العامرية|محرم بك|كرموز|سيدي جابر|كليوباترا|ستانلي|رشدي|لوران|جليم|سان ستيفانو|المعمورة|أبو قير|العطارين|باكوس|الحضرة|الدخيلة|الورديان|القباري|اللبان|كفر عبده|فيكتوريا|خورشيد|الأنفوشي|محطة الرمل|السيوف|المكس|كينج مريوط|أبو تلات|العوايد|الظاهرية",
    Qaliubiya: "القليوبية|بنها|شبرا الخيمة|قليوب|القناطر الخيرية|الخانكة|كفر شكر|طوخ|شبين القناطر|الخصوص|العبور|مدينة العبور|قها|بهتيم|مسطرد|أبو زعبل|القلج|سرياقوس",
    Dakahlia: "الدقهلية|المنصورة|طلخا|ميت غمر|أجا|السنبلاوين|دكرنس|بلقاس|شربين|المنزلة|منية النصر|بني عبيد|تمي الأمديد|نبروه|ميت سلسيل|الكردي|جمصة|محلة دمنة|الستاموني|المنصورة الجديدة",
    Sharkia: "الشرقية|الزقازيق|العاشر من رمضان|بلبيس|منيا القمح|أبو حماد|أبو كبير|فاقوس|ههيا|كفر صقر|أولاد صقر|ديرب نجم|مشتول السوق|الحسينية|القرين|القنايات|الصالحية الجديدة|صان الحجر|منشأة أبو عمر|الإبراهيمية الشرقية",
    Gharbiya: "الغربية|طنطا|المحلة الكبرى|المحلة|كفر الزيات|زفتى|السنطة|سمنود|بسيون|قطور",
    Monufia: "المنوفية|شبين الكوم|منوف|سرس الليان|أشمون|الباجور|قويسنا|بركة السبع|تلا|مدينة السادات",
    Beheira: "البحيرة|دمنهور|كفر الدوار|رشيد|إدكو|أبو المطامير|أبو حمص|الدلنجات|المحمودية|الرحمانية|إيتاي البارود|حوش عيسى|شبراخيت|كوم حمادة|وادي النطرون|النوبارية",
    "Kafr Al Sheikh": "كفر الشيخ|دسوق|فوه|مطوبس|بلطيم|البرلس|الحامول|بيلا|قلين|سيدي سالم",
    Damietta: "دمياط|دمياط الجديدة|رأس البر|فارسكور|الزرقا|كفر سعد|كفر البطيخ|عزبة البرج|السرو",
    "Port Said": "بورسعيد|بور سعيد|بورفؤاد|بور فؤاد",
    Ismailia: "الإسماعيلية|الاسمعيلية|فايد|القنطرة|القنطرة شرق|القنطرة غرب|التل الكبير|أبو صوير|القصاصين",
    Suez: "السويس|الأربعين|عتاقة|الجناين",
    Fayoum: "الفيوم|سنورس|إطسا|طامية|يوسف الصديق|إبشواي",
    "Beni Suef": "بني سويف|بنى سويف|الواسطى|إهناسيا|ببا|الفشن|سمسطا",
    Minya: "المنيا|ملوي|سمالوط|مطاي|بني مزار|مغاغة|العدوة|أبو قرقاص|دير مواس",
    Assiut: "أسيوط|ديروط|القوصية|منفلوط|أبنوب|ساحل سليم|البداري|صدفا|الغنايم|أبو تيج",
    Sohag: "سوهاج|أخميم|طهطا|طما|جرجا|البلينا|المراغة|ساقلته|جهينة",
    Qena: "قنا|نجع حمادي|قوص|دشنا|أبو تشت|فرشوط|قفط|نقادة",
    Luxor: "الأقصر|إسنا|أرمنت|الطود|البياضية|القرنة",
    Aswan: "أسوان|كوم أمبو|إدفو|دراو|نصر النوبة|أبو سمبل|كلابشة",
    "Red Sea": "البحر الأحمر|الغردقة|سفاجا|القصير|مرسى علم|رأس غارب|الجونة|الشلاتين",
    Matrouh: "مطروح|مرسى مطروح|العلمين|العلمين الجديدة|الضبعة|سيوة|السلوم|النجيلة|سيدي عبد الرحمن",
    "North Sinai": "شمال سيناء|العريش|الشيخ زويد|رفح|بئر العبد",
    "South Sinai": "جنوب سيناء|شرم الشيخ|نويبع|طابا|الطور|سانت كاترين|رأس سدر|أبو رديس",
    "New Valley": "الوادي الجديد|الخارجة|الداخلة|الفرافرة",
};

/** What the store charges the customer for shipping, from its EasyOrders price list (Dec 2026). */
export const CUSTOMER_SHIPPING: Record<string, number> = {
    Cairo: 65, Giza: 65, "New Cairo": 65,
    Alexandria: 75, Qaliubiya: 75, Dakahlia: 75, Sharkia: 75, Gharbiya: 75, Monufia: 75, Beheira: 75,
    "Kafr Al Sheikh": 75, Damietta: 75, "Port Said": 75, Ismailia: 75, Suez: 75,
    Fayoum: 90, "Beni Suef": 90, Minya: 90, Assiut: 90, Sohag: 90, Qena: 90, Luxor: 90,
    Aswan: 140, "Red Sea": 140, Matrouh: 140, "North Sinai": 140, "South Sinai": 140, "New Valley": 140,
};

/** Greater Cairo: a move inside it changes the courier's zone, never the price. */
export const GREATER_CAIRO = new Set(["Cairo", "Giza", "New Cairo"]);

/** One spelling for the letters people mix up (no diacritics, one alef, one ya, no ta marbuta), and Latin digits. */
export const foldPlace = (s: string) => String(s || "")
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));

/** Every name above with its governorate, as written there (for lib/orders/address.ts). */
export const PLACE_NAMES: { name: string; gov: string }[] = Object.entries(PLACES).flatMap(([gov, list]) => list.split("|").map(name => ({ name, gov })));

const norm = (s: string) => ` ${foldPlace(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `;

type Entry = { words: string; gov: string };
// Longest first, so «شبرا الخيمة» is read before «شبرا» and «المحلة الكبرى» before «المحلة».
const ENTRIES: Entry[] = Object.entries(PLACES)
    .flatMap(([gov, list]) => list.split("|").flatMap(name => {
        const n = norm(name).trim();
        const out = [{ words: n, gov }];
        // «المنصورة» is also written «منصوره»; only for long names, where dropping «ال» stays unique.
        if (n.startsWith("ال") && n.length >= 7) out.push({ words: n.slice(2), gov });
        return out;
    }))
    .sort((a, b) => b.words.length - a.words.length);

/**
 * - governorate: where the address certainly is (one governorate, from a name
 *   long enough not to be a typo of something else); the order is moved there.
 * - suggest: where it probably is (a short name, or one a letter off a real
 *   name, «المنصوة»); the order stays put and is flagged for the moderator.
 */
export type PlaceMatch = { governorate: string | null; suggest: string | null; places: string[]; governorates: string[] };

/** Three-letter names (قنا، تلا، ببا…) are too easily a typo to move an order on their own; طنطا or بنها is not. */
const SURE_LENGTH = 4;

function within1(a: string, b: string): boolean {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++edits > 1) return false;
        if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * The governorate an address names, when it names only one. `places` are the
 * names found (for the log); `governorates` all the governorates they belong to.
 */
export function governorateFromAddress(address: string | null | undefined): PlaceMatch {
    // Roads named after the two cities they join («طريق مصر اسكندرية») say nothing about where she lives.
    let text = norm(address || "").replace(/ (مصر|القاهره) (ال)?(اسكندريه|اسماعيليه|اسمعيليه|سويس|فيوم|اسيوط|واحات|بلبيس|اسماعيليه الصحراوي) /g, " ");
    const found = new Map<string, string[]>();
    for (const e of ENTRIES) {
        // A place may carry «ب» or «و» in front of it (بالمنصوره، وطنطا).
        for (const lead of ["", "ب", "و"]) {
            const needle = ` ${lead}${e.words} `;
            let at = text.indexOf(needle);
            while (at !== -1) {
                const before = text.slice(Math.max(0, at - 6), at + 1);
                // «شارع فيصل» in Mansoura is a street, not Giza.
                const street = /(^| )(شارع|ش|طريق|ميدان|كوبري|كوبرى|محور)\s$/.test(before);
                if (!street) found.set(e.gov, [...(found.get(e.gov) || []), e.words]);
                text = text.slice(0, at) + " ".repeat(needle.length - 1) + text.slice(at + needle.length - 1);
                at = text.indexOf(needle);
            }
        }
    }
    const governorates = [...found.keys()];
    const places = [...found.values()].flat();
    const sure = new Set([...found].filter(([, names]) => names.some(n => n.replace(/ /g, "").length >= SURE_LENGTH)).map(([g]) => g));
    // Greater Cairo names next to a governorate further out ("from Tanta, works in Nasr City") lose to it.
    const outside = governorates.filter(g => !GREATER_CAIRO.has(g));
    const pick = governorates.length === 1 ? governorates[0] : outside.length === 1 ? outside[0] : null;
    if (pick && sure.has(pick)) return { governorate: pick, suggest: null, places, governorates };
    if (pick) return { governorate: null, suggest: pick, places, governorates };
    if (governorates.length) return { governorate: null, suggest: null, places, governorates };

    // Nothing written right: a name one letter off (long names only, where that is still unmistakable).
    const words = text.trim().split(" ").filter(Boolean);
    const near = new Set<string>();
    for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= words.length; i++) {
        const chunk = words.slice(i, i + n).join(" ");
        if (chunk.length < 6) continue;
        for (const e of ENTRIES) if (e.words.length >= 6 && within1(chunk, e.words)) near.add(e.gov);
    }
    return { governorate: null, suggest: near.size === 1 ? [...near][0] : null, places, governorates: [...near] };
}
