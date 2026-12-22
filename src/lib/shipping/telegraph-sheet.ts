import JSZip from "jszip";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";
import { governorateFromAddress } from "@/lib/egypt-places";

/**
 * Telegraph's shipments sheet («سحب شيت تليغراف» on the logistics page).
 *
 * Telegraph takes its own .xlsx template: dropdowns, an areas sheet and a
 * helper sheet that its upload checks against. The template is kept as is in
 * public/templates/telegraph-shipments.xlsx (no orders in it); only the cells
 * of the orders are written, straight into the sheet's XML, so nothing else in
 * the file changes. Every governorate and area written is one of the template's
 * own (sheet «الأقاليم»), spelled exactly as there, dots and typos included.
 *
 * The rules are the ones the hand-made sheets were uploaded with:
 *  - order number in «رقم المرجع» and «رقم البوليصة»; pieces and weight 1;
 *    price type INCLD, collection COLC; no opening before receipt (N), the
 *    owner's rule for every courier since 22 Dec 2026;
 *  - the price is what the courier collects: the total less what was paid;
 *  - an exchange is «طرد مقابل طرد» / PTP; a return is «استرجاع» / RTS, with
 *    what the courier hands the customer as a negative price.
 */

export const TELEGRAPH_TEMPLATE_URL = "/templates/telegraph-shipments.xlsx";
/** Orders per file. Files of 65 were accepted; a little under, to be safe. */
export const TELEGRAPH_MAX_PER_FILE = 60;

export type ShipmentKind = "normal" | "exchange" | "return";
export const KIND_LABEL: Record<ShipmentKind, string> = { normal: "عادي", exchange: "استبدال", return: "استرجاع" };
const SERVICE: Record<ShipmentKind, string> = { normal: "تسليم كامل للطرد", exchange: "طرد مقابل طرد", return: "استرجاع" };
const ORDER_TYPE: Record<ShipmentKind, string> = { normal: "FDP", exchange: "PTP", return: "RTS" };

/** Governorate → its areas, as in the template's «الأقاليم» sheet. */
export type AreaBook = Record<string, string[]>;

/** The areas sheet: governorates across the first row (from column H), areas under each. */
export function readAreaBook(rows: unknown[][]): AreaBook {
    const book: AreaBook = {};
    const head = rows[0] || [];
    for (let c = 7; c < head.length; c++) {
        const gov = String(head[c] ?? "").trim();
        if (!gov || gov === "المكتب") continue;
        const list: string[] = [];
        for (let r = 1; r < rows.length; r++) {
            const a = String(rows[r]?.[c] ?? "").trim();
            if (a && !list.includes(a)) list.push(a);
        }
        if (list.length) book[gov] = list;
    }
    return book;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** For matching only: no diacritics, one alef / ya / ta marbuta, Latin digits, no punctuation. */
export function norm(s: unknown): string {
    return String(s ?? "")
        .replace(/[ً-ْـٰ]/g, "")
        .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ھہ]/g, "ه").replace(/ڤ/g, "ف").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/** A cell's text: one line, no direction marks. */
export function cellText(s: unknown): string {
    return String(s ?? "")
        .replace(/[‎‏‪-‮]/g, "")
        .replace(/\s*[\r\n]+\s*/g, " - ")
        .replace(/[ \t]+/g, " ")
        .trim()
        .replace(/^[\s-]+|[\s-]+$/g, "");
}

// ---------------------------------------------------------------------------
// Governorate and area
// ---------------------------------------------------------------------------

const TELEGRAPH_GOV: Record<string, string | null> = {
    "Cairo": "القاهرة", "New Cairo": "القاهرة", "Giza": "الجيزة", "Alexandria": "الاسكندرية", "Dakahlia": "الدقهلية",
    "Red Sea": "الغردقة", "Beheira": "البحيرة", "Fayoum": "الفيوم", "Gharbiya": "الغربية", "Ismailia": "الاسماعيلية",
    "Monufia": "المنوفية", "Minya": "المنيا", "Qaliubiya": "القليوبية", "New Valley": "الوادى الجديد", "Suez": "السويس",
    "Aswan": "اسوان", "Assiut": "اسيوط", "Beni Suef": "بني سويف", "Port Said": "بورسعيد", "Damietta": "دمياط",
    "Sharkia": "الشرقية", "South Sinai": "شرم الشيخ", "Kafr Al Sheikh": "كفر الشيخ", "Matrouh": "مطروح",
    "Luxor": "الاقصر", "Qena": "قنا", "North Sinai": null, "Sohag": "سوهاج",
};

/** Names other couriers' lists use for a governorate (Engez: «مرسي مطروح», «سيناء»). */
const OTHER_GOV: Record<string, string[]> = {
    "Matrouh": ["مرسي مطروح"], "North Sinai": ["سيناء"], "South Sinai": ["سيناء"], "Red Sea": ["البحر الاحمر"], "New Cairo": ["القاهرة"],
};

/** The customer's governorate as the courier's list names it (key of `book`, spelled exactly), or null. */
export function telegraphGovernorate(raw: unknown, book: AreaBook): string | null {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    if (book[s]) return s;
    const find = (name: string | null | undefined) => (name ? Object.keys(book).find(g => g === name || norm(g) === norm(name)) ?? null : null);
    const byNorm = find(s);
    if (byNorm) return byNorm;
    const en = normalizeGovernorate(s);
    if (!en) return null;
    for (const name of [TELEGRAPH_GOV[en], governorateArabic(en), ...(OTHER_GOV[en] || [])]) {
        const g = find(name);
        if (g) return g;
    }
    return null;
}

/**
 * Names people write that Telegraph's list spells otherwise, or places it files
 * under another name. A match through one of these is always shown for review.
 */
const ALIASES: { says: string; gov: string; area: string; /** Where a list without `area` files it. */ or?: string; /** Also a street name: only inside its own governorate. */ local?: true }[] = [
    { says: "التجمع", gov: "القاهرة", area: "التجمع الخامس", or: "القاهرة الجديدة" },
    { says: "هليوبوليس", gov: "القاهرة", area: "هليوبليس" },
    { says: "تريومف", gov: "القاهرة", area: "هليوبليس" },
    { says: "الف مسكن", gov: "القاهرة", area: "عين شمس" },
    { says: "اب تاون", gov: "القاهرة", area: "اب تاون كايرو" },
    { says: "uptown", gov: "القاهرة", area: "اب تاون كايرو" },
    { says: "شيراتون", gov: "القاهرة", area: "الشيراتون" },
    { says: "مصر والسودان", gov: "القاهرة", area: "حدائق القبة" },
    { says: "عزبه النخل", gov: "القاهرة", area: "المرج" },
    { says: "شبرا", gov: "القاهرة", area: "شبرا مصر" },
    { says: "اكتوبر", gov: "الجيزة", area: "6 اكتوبر", or: "السادس من اكتوبر" },
    { says: "بالم هيلز", gov: "الجيزة", area: "6 اكتوبر" },
    { says: "زايد", gov: "الجيزة", area: "الشيخ زايد" },
    { says: "الخمايل", gov: "الجيزة", area: "الشيخ زايد" },
    { says: "حدايق الاهرام", gov: "الجيزة", area: "حدائق الاهرام" },
    { says: "حدائق اكتوبر", gov: "الجيزة", area: "حدائق أكتوبر." },
    { says: "نيو جيزه", gov: "الجيزة", area: "الجيزة الجديدة" },
    { says: "بين السرايات", gov: "الجيزة", area: "الدقي" },
    { says: "العجمي", gov: "الاسكندرية", area: "البيطاش" },
    { says: "كفر الزيات", gov: "الغربية", area: "كقر الزيات" },
    { says: "زفتي", gov: "الغربية", area: "زفتا" },
    { says: "جمصه", gov: "دمياط", area: "جمصة ." },
    { says: "توريل", gov: "الدقهلية", area: "المنصورة" },
    { says: "العاشر", gov: "الشرقية", area: "العاشر من رمضان" },
    { says: "العشر من رمضان", gov: "الشرقية", area: "العاشر من رمضان" },
    { says: "جرين بلازا", gov: "الاسكندرية", area: "سموحه" },
    { says: "جرين بلازه", gov: "الاسكندرية", area: "سموحه" },
    { says: "ابوتيج", gov: "اسيوط", area: "أبو تيج" },
    { says: "هرم", gov: "الجيزة", area: "الهرم" },
    { says: "دهشور", gov: "الجيزة", area: "6 اكتوبر" },
    { says: "بالم باركس", gov: "الجيزة", area: "6 اكتوبر" },
    { says: "روكسي", gov: "القاهرة", area: "مصر الجديدة" },
    { says: "مصر الجديد", gov: "القاهرة", area: "مصر الجديدة" },
    { says: "ارض الجولف", gov: "القاهرة", area: "مصر الجديدة" },
    { says: "منشيه البكري", gov: "القاهرة", area: "مصر الجديدة", local: true },
    { says: "منشيه البكاري", gov: "القاهرة", area: "مصر الجديدة", local: true },
    { says: "سراي القبه", gov: "القاهرة", area: "حدائق القبة" },
    { says: "عباس العقاد", gov: "القاهرة", area: "مدينة نصر", local: true },
    { says: "حي السفارات", gov: "القاهرة", area: "مدينة نصر", local: true },
    { says: "مدينه النصر", gov: "القاهرة", area: "مدينة نصر", local: true },
    { says: "روض الفرج", gov: "القاهرة", area: "روض الفرج", or: "شبرا مصر" },
    { says: "منشاه ناصر", gov: "القاهرة", area: "منشية ناصر" },
    { says: "الزوايه الحمراء", gov: "القاهرة", area: "الزاوية الحمراء" },
    { says: "ابمعادي", gov: "القاهرة", area: "المعادي" },
    { says: "القاهره الحديده", gov: "القاهرة", area: "القاهرة الجديدة" },
    { says: "البنفسج", gov: "القاهرة", area: "البنفسيج", or: "القاهرة الجديدة", local: true },
    { says: "النرجس", gov: "القاهرة", area: "النرجس", or: "القاهرة الجديدة", local: true },
    { says: "مدينه المستقبل", gov: "القاهرة", area: "مدينة المستقبل", or: "المستقبل - الشروق" },
    { says: "امتداد مايو", gov: "القاهرة", area: "15 مايو" },
    { says: "مايو الاسكان", gov: "القاهرة", area: "15 مايو" },
    { says: "عمرانيه", gov: "الجيزة", area: "العمرانية" },
    { says: "فكتوريا", gov: "الاسكندرية", area: "فيكتوريا" },
    { says: "الازريطه", gov: "الاسكندرية", area: "الازاريطة" },
    { says: "جناكليس", gov: "الاسكندرية", area: "جناكليس", or: "جاناكليس" },
    { says: "شيرا الخميه", gov: "القليوبية", area: "شبرا الخيمة" },
    { says: "ترعه الشابوري", gov: "القليوبية", area: "شبرا الخيمة" },
    // Addresses typed in English
    { says: "new cairo", gov: "القاهرة", area: "القاهرة الجديدة" },
    { says: "festival city", gov: "القاهرة", area: "القاهرة الجديدة" },
    { says: "fifth settlement", gov: "القاهرة", area: "التجمع الخامس", or: "القاهرة الجديدة" },
    { says: "5th settlement", gov: "القاهرة", area: "التجمع الخامس", or: "القاهرة الجديدة" },
    { says: "tagamoa", gov: "القاهرة", area: "التجمع الخامس", or: "القاهرة الجديدة" },
    { says: "nasr city", gov: "القاهرة", area: "مدينة نصر" },
    { says: "maadi", gov: "القاهرة", area: "المعادي" },
    { says: "heliopolis", gov: "القاهرة", area: "هليوبليس" },
    { says: "mokattam", gov: "القاهرة", area: "المقطم" },
    { says: "rehab", gov: "القاهرة", area: "الرحاب" },
    { says: "madinaty", gov: "القاهرة", area: "مدينتي" },
    { says: "shorouk", gov: "القاهرة", area: "الشروق" },
    { says: "zamalek", gov: "الجيزة", area: "الزمالك" },
    { says: "dokki", gov: "الجيزة", area: "الدقي" },
    { says: "mohandessin", gov: "الجيزة", area: "المهندسين" },
    { says: "mohandeseen", gov: "الجيزة", area: "المهندسين" },
    { says: "sheikh zayed", gov: "الجيزة", area: "الشيخ زايد" },
    { says: "zayed", gov: "الجيزة", area: "الشيخ زايد" },
    { says: "october", gov: "الجيزة", area: "6 اكتوبر", or: "السادس من اكتوبر" },
    { says: "haram", gov: "الجيزة", area: "الهرم" },
    { says: "faisal", gov: "الجيزة", area: "فيصل" },
    { says: "smouha", gov: "الاسكندرية", area: "سموحه" },
    { says: "san stefano", gov: "الاسكندرية", area: "سان ستيفانو" },
    { says: "sanstefano", gov: "الاسكندرية", area: "سان ستيفانو" },
    { says: "sidi gaber", gov: "الاسكندرية", area: "سيدي جابر" },
    { says: "sidi bishr", gov: "الاسكندرية", area: "سيدي بشر" },
    { says: "miami", gov: "الاسكندرية", area: "ميامي" },
];

/**
 * Area names that are also street names all over Egypt («شارع التحرير» in
 * Qena, «شارع ناصر» in Suez): never a reason to move a parcel to another
 * governorate.
 */
const STREET_NAMES = new Set(["التحرير", "ناصر", "السلام", "النصر", "الجمهوريه", "الجيش", "بحري", "الساعه", "الحريه",
    "الزهور", "الشهداء", "المحطه", "الفتح", "الوقف", "الروضه", "السرايا", "البدري", "الرياض", "الجماليه", "المطريه",
    "الزيتون", "النزهه", "ميامي", "الازهر", "المنشيه", "العوايد", "الظاهر", "بدر", "الاسماعيليه", "دار السلام",
    // Districts found in many cities, that Kangaroo lists under one.
    "حي الزهور", "حي العرب", "حي الجامعة", "حي فيصل", "حي جنوب", "حي المناخ", "حي الاربعين", "مدينة الفردوس", "السيدة عائشة"].map(norm));

export type Certainty = "sure" | "check" | "missing";
export interface Place { gov: string | null; area: string | null; certainty: Certainty; why?: string }

/**
 * Whether an area is only the governorate's own name («القاهرة» under القاهرة,
 * «البحيره - 1»). It says nothing about where the parcel goes, so it is never
 * filled in by the system (owner, 22 Dec 2026): the area is left empty for a person.
 * «الغردقة» under Telegraph's «الغردقة» is a real city, not the governorate's name.
 */
export function isGovName(gov: string, area: string): boolean {
    const plain = (s: string) => bare(norm(s).replace(/ \d+$/, ""));
    const en = normalizeGovernorate(gov);
    const own = [en && en !== "Red Sea" && en !== "South Sinai" ? gov : null, governorateArabic(en)].filter((x): x is string => !!x).map(plain);
    return own.includes(plain(area));
}

/** Governorates named after their main city: «مدينة سوهاج», «مركز قنا» in an address is that city. */
const CITY_GOVS = new Set(["Kafr Al Sheikh", "Damietta", "Port Said", "Ismailia", "Suez", "Matrouh", "Beni Suef", "Minya", "Fayoum", "Assiut", "Sohag", "Qena", "Luxor", "Aswan"]);

/** The letters of a word that spelling mistakes leave alone («الاسماعليه» = «الاسماعيلية»). */
const bones = (s: string) => bare(norm(s)).replace(/[اويه ]/g, "");

const has = (hay: string, needle: string) => !!needle && ` ${hay} `.includes(` ${needle} `);
const bare = (s: string) => s.replace(/^ال/, "");

/**
 * Where the parcel goes, from the governorate the customer chose and the address.
 * When the address is certainly in another governorate (lib/egypt-places.ts,
 * the same reading the EasyOrders webhook does), that one is used, for review.
 */
export function placeOf(rawGov: unknown, address: unknown, book: AreaBook): Place {
    const chosen = telegraphGovernorate(rawGov, book);
    const where = governorateFromAddress(String(address ?? ""));
    const chosenEn = normalizeGovernorate(String(rawGov ?? ""));
    const fromAddress = where.governorate ? telegraphGovernorate(where.governorate, book) : null;
    // «الاسماعليه حي العبور»: the chosen governorate is written there, misspelled.
    const own = bones(governorateArabic(chosenEn));
    const saysOwn = own.length >= 4 && norm(address).split(" ").some(w => bones(w) === own);
    if (fromAddress && fromAddress !== chosen && !saysOwn && !(chosenEn && where.governorates.includes(chosenEn))) {
        const p = placeIn(fromAddress, address, book);
        return { ...p, certainty: p.certainty === "missing" ? "missing" : "check", why: `العميل اختار ${chosen || "محافظة تانية"}، والعنوان في ${fromAddress} («${where.places.join("، ")}»)` };
    }
    return placeIn(chosen, address, book, saysOwn);
}

const isOutskirts = (listed: string, gov: string) => /^اطراف /.test(norm(listed)) && (norm(listed).includes(bare(norm(gov))) || norm(gov) === "القليوبيه");

function placeIn(gov: string | null, address: unknown, book: AreaBook, stay = false): Place {
    const addr = norm(address);
    // The same words without a joined «ب/و/ل» («بطنطا», «بالمعادي»), and
    // multi-word names written as one («كفرالدوار»).
    const alt = addr.split(" ").map(w =>
        /^(بال|وال)/.test(w) ? `ال${w.slice(3)}` : /^لل/.test(w) && w.length > 4 ? `ال${w.slice(2)}` : w.length > 4 && /^[بو]/.test(w) ? w.slice(1) : w).join(" ");
    const compact = addr.replace(/ /g, "");
    const says = (k: string) => has(addr, k) || has(alt, k) || (k.includes(" ") && k.length >= 7 && compact.includes(k.replace(/ /g, "")));
    // Only as a street («شارع أبو قير» in Sporting). شارع الهرم and شارع فيصل are the areas themselves.
    const onlyStreet = (k: string) => {
        const text = k.length >= 6 ? addr.split(k.replace(/ /g, "")).join(k) : addr;
        return !/^(الهرم|فيصل)$/.test(k) && has(text, k) && !has(` ${text} `.replace(new RegExp(` (شارع|ش|طريق) ${k}(?= )`, "g"), " "), k);
    };
    // The address names a governorate («... الجيزة», «اسكندرية ...»).
    const names = (g: string | null) => !!g && (says(norm(g)) || says(bare(norm(g))));

    const found: { gov: string; area: string; len: number; alias: boolean; street: boolean; local?: boolean }[] = [];
    for (const [g, areas] of Object.entries(book)) {
        for (const a of areas) {
            if (isGovName(g, a)) continue;
            const k = norm(a);
            if (k.length >= 3 && says(k)) found.push({ gov: g, area: a, len: k.length, alias: false, street: STREET_NAMES.has(k) || onlyStreet(k) });
        }
    }
    for (const x of ALIASES) {
        const k = norm(x.says);
        if (!says(k)) continue;
        // Spelled as this list spells it, in the governorate or its outskirts (Engez files أكتوبر there).
        const at = Object.keys(book).filter(g => norm(g) === norm(x.gov) || isOutskirts(g, x.gov));
        for (const want of [x.area, x.or]) {
            const hit = want && at.map(g => ({ g, area: book[g].find(a => norm(a) === norm(want)) })).find(h => h.area);
            if (hit) { found.push({ gov: hit.g, area: hit.area!, len: k.length, alias: true, street: false, local: x.local }); break; }
        }
    }
    const best = (all: typeof found) => {
        if (!all.length) return null;
        // A place before a street's name.
        const list = all.some(f => !f.street) ? all.filter(f => !f.street) : all;
        // The longest name wins: «شبرا الخيمة» over «شبرا», «دمياط الجديدة» over «دمياط».
        const top = Math.max(...list.map(f => f.len));
        const tops = list.filter(f => f.len === top);
        return { pick: tops[0], ambiguous: new Set(tops.map(f => `${f.gov}|${f.area}`)).size > 1 };
    };

    // A list that files the outskirts apart (Engez: «أطراف القاهرة والجيزة» for
    // التجمع, أكتوبر, زايد, العبور…) counts them as the customer's own governorate.
    const near = (g: string) => g === gov || (!!gov && isOutskirts(g, gov));
    const same = best(found.filter(f => near(f.gov)));

    // Another governorate, only on strong evidence: the address names it, or a
    // place that cannot be a street name («الشيخ زايد», «6 أكتوبر»); never a
    // bare street name («شارع التحرير» in Qena), and never when the address
    // names the customer's own governorate and not that one.
    const strong = (f: typeof found[number]) => !f.street && (names(f.gov) || f.alias || (f.area.includes(" ") && f.len >= 7));
    const elsewhere = stay ? null : best(found.filter(f => !near(f.gov) && !f.local && strong(f) && !(names(gov) && !names(f.gov))));
    const moved = (f: typeof found[number]) => ({ gov: f.gov, area: f.area, certainty: "check" as const,
        why: gov ? `العميل اختار ${gov}، والعنوان فيه «${f.area}»` : "المحافظة اتحددت من العنوان" });

    if (same) {
        if (elsewhere && !elsewhere.ambiguous && elsewhere.pick.len > same.pick.len && !same.pick.alias) return moved(elsewhere.pick);
        const at = same.pick.gov;
        if (same.ambiguous) return { gov: at, area: same.pick.area, certainty: "check", why: "العنوان فيه أكتر من منطقة" };
        if (same.pick.alias) return { gov: at, area: same.pick.area, certainty: "check", why: "اسم المنطقة في العنوان مكتوب بشكل تاني" };
        if (same.pick.street) return { gov: at, area: same.pick.area, certainty: "check", why: `«${same.pick.area}» ممكن تكون اسم شارع` };
        return { gov: at, area: same.pick.area, certainty: "sure" };
    }
    if (elsewhere && !elsewhere.ambiguous) return moved(elsewhere.pick);
    if (gov) {
        // The city a governorate is named after, only when the address says it is the city («مدينة سوهاج», «مركز قنا»).
        const en = normalizeGovernorate(gov);
        const city = en && CITY_GOVS.has(en) ? book[gov].find(a => isGovName(gov, a)) : undefined;
        if (city) {
            const name = bare(norm(governorateArabic(en)));
            if (new RegExp(`(^| )(مدينه|مركز|بندر|مرسي) (ال)?${name}( |$)`).test(addr)) return { gov, area: city, certainty: "check", why: `العنوان مكتوب فيه مدينة أو مركز ${city.trim()}` };
        }
        return { gov, area: null, certainty: "missing", why: "المنطقة مش واضحة في العنوان، اختارها" };
    }
    return { gov: null, area: null, certainty: "missing", why: "اختار المحافظة والمنطقة" };
}

// ---------------------------------------------------------------------------
// Phone, kind, amount
// ---------------------------------------------------------------------------

/** 01xxxxxxxxx from what was typed (+20, 0020, 020 and a missing 0 fixed), or null. */
export function egyptMobile(raw: unknown): string | null {
    let d = String(raw ?? "").replace(/[٠-٩]/g, x => String(x.charCodeAt(0) - 0x0660)).replace(/\D/g, "");
    if (d.startsWith("0020")) d = d.slice(4);
    else if (d.startsWith("020") && d.length === 13) d = d.slice(3);
    else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
    if (d.length === 10 && d.startsWith("1")) d = `0${d}`;
    return /^01[0125]\d{8}$/.test(d) ? d : null;
}

/**
 * The parcel's two numbers: the first valid one in the phone field (two are
 * sometimes typed there, «010…/011…»), the other as the second phone.
 */
export function phonesOf(phone: unknown, phone2: unknown): { phone: string | null; phone2: string | null; typed: string } {
    const typed = String(phone ?? "").trim();
    const parts = (s: unknown) => String(s ?? "").split(/[\/,،|;]|\s-\s|\s{2,}|\s+و\s+/).map(egyptMobile).filter((x): x is string => !!x);
    const all = [...new Set([...parts(phone), ...parts(phone2)])];
    const first = parts(phone)[0] ?? null;
    return { phone: first, phone2: all.find(x => x !== first) ?? null, typed };
}

export const isReturnItem = (name: unknown) => /\breturn\s*order\b/i.test(String(name ?? ""));

/** Return, exchange or an ordinary parcel, and whether that came from the order's own type or was read from its text. */
export function kindOf(orderType: unknown, notes: unknown, itemNames: string[]): { kind: ShipmentKind; fromText: boolean } {
    const t = String(orderType ?? "").toLowerCase();
    if (t === "return") return { kind: "return", fromText: false };
    if (t === "replacement") return { kind: "exchange", fromText: false };
    const n = norm(notes);
    if (itemNames.some(isReturnItem) || /(^| )(استرجاع|ارجاع|مرتجع|return)( |$)/.test(n)) return { kind: "return", fromText: true };
    if (/(^| )(استبدال|تبديل|exchange)( |$)/.test(n)) return { kind: "exchange", fromText: true };
    return { kind: "normal", fromText: false };
}

const snap = (n: number) => {
    const r = Math.round(n * 100) / 100;
    return Math.abs(r - Math.round(r)) < 0.011 ? Math.round(r) : r;
};

/** What the courier collects: the total, less what was already paid. */
export function collectAmount(total: unknown, paid: unknown, paymentStatus: unknown): number {
    if (String(paymentStatus ?? "") === "Paid") return 0;
    return snap(Math.max(0, (Number(total) || 0) - (Number(paid) || 0)));
}

/**
 * For a return: what the note says the courier hands the customer
 * («المندوب هيسلم العميلة 1475»), as a negative price; null when it does not say.
 */
export function returnAmountFromNotes(notes: unknown): number | null {
    const n = norm(notes);
    const m = n.match(/(?:^| )(?:هي|ي|ه)?(?:سلم|دي|دفع|رجع|رد)(?:ه|ها|لها|له|لك)?(?: [^\d ]+){0,3} (\d+)(?: |$)/);
    if (m) return -snap(Number(m[1]));
    const minus = String(notes ?? "").replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).match(/(?:^|\s)-\s?(\d+(?:\.\d+)?)/);
    return minus ? -snap(Number(minus[1])) : null;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export interface SheetRow {
    ref: string;          // order number (8 characters)
    kind: ShipmentKind;
    name: string;
    gov: string;
    area: string;
    phone: string;
    phone2: string | null;
    address: string;
    contents: string;
    amount: number;
    notes: string;
    sender: string;
    /** Engez only: the products line and the number of pieces. */
    items?: string;
    pieces?: number;
}

const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s: string) => s.replace(XML_BAD, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const COLS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "AA", "AB", "AC"];

/** Splits n orders into files of at most `max`, as even as they can be. */
export function chunkSizes(n: number, max = TELEGRAPH_MAX_PER_FILE): number[] {
    if (n <= 0) return [];
    const files = Math.ceil(n / max);
    const base = Math.floor(n / files), extra = n % files;
    return Array.from({ length: files }, (_, i) => base + (i < extra ? 1 : 0));
}

function rowValues(r: SheetRow, serial: number): Record<string, string | number> {
    const v: Record<string, string | number> = {
        A: serial, B: SERVICE[r.kind], C: ORDER_TYPE[r.kind], D: cellText(r.name), E: r.gov, F: r.area,
        G: r.phone, J: cellText(r.address), M: cellText(r.contents), N: 1, O: 1, P: r.amount,
        Q: "INCLD", R: "COLC", S: r.ref, T: cellText(r.notes), U: r.ref, V: cellText(r.sender), AC: "N",
    };
    if (r.phone2) v.H = r.phone2;
    return v;
}

/** One file per chunk, each the template with these orders in it. */
export async function buildTelegraphFiles(template: ArrayBuffer | Uint8Array, rows: SheetRow[], max = TELEGRAPH_MAX_PER_FILE): Promise<Uint8Array[]> {
    return buildSheetFiles(template, rows, rowValues, max);
}

/**
 * The orders written into a courier's template, chunk by chunk: row 2 is the
 * pattern (its cell styles), every other empty row the template carries is
 * dropped, and the dropdowns are cut to the rows written.
 */
export async function buildSheetFiles(template: ArrayBuffer | Uint8Array, rows: SheetRow[], valuesOf: (r: SheetRow, serial: number) => Record<string, string | number>, max: number): Promise<Uint8Array[]> {
    const out: Uint8Array[] = [];
    let at = 0;
    for (const size of chunkSizes(rows.length, max)) {
        const chunk = rows.slice(at, at + size);
        at += size;
        // No folder entries of its own: the file holds exactly the template's parts.
        const zip = await JSZip.loadAsync(template, { createFolders: false });
        const path = "xl/worksheets/sheet1.xml";
        let x = await zip.file(path)!.async("string");
        const row2 = x.match(/<row r="2"[^>]*>[\s\S]*?<\/row>/);
        if (!row2) throw new Error("قالب الشحن مش سليم (مفيش صف 2).");
        const rowAttrs = row2[0].match(/^<row r="2"([^>]*)>/)![1];
        const styleOf: Record<string, string> = {};
        for (const m of row2[0].matchAll(/<c r="([A-Z]+)2"( s="\d+")?/g)) styleOf[m[1]] = m[2] || "";
        const cols = COLS.filter(c => c in styleOf);
        const lastCol = cols[cols.length - 1] || "A";
        const last = chunk.length + 1;
        const rowsXml = chunk.map((r, i) => {
            const n = i + 2;
            const vals = valuesOf(r, i + 1);
            const cells = cols.map(c => {
                const s = styleOf[c] ?? "";
                const val = vals[c];
                if (val === undefined || val === "") return `<c r="${c}${n}"${s}/>`;
                if (typeof val === "number") return `<c r="${c}${n}"${s}><v>${val}</v></c>`;
                return `<c r="${c}${n}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(val)}</t></is></c>`;
            }).join("");
            return `<row r="${n}"${rowAttrs}>${cells}</row>`;
        }).join("");
        // The template's own empty rows below (styles only) would clash with the ones written.
        x = x.replace(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (m, n) => (Number(n) > 2 ? "" : m));
        x = x.replace(row2[0], () => rowsXml);
        x = x.replace(/<dimension ref="[^"]+"/, `<dimension ref="A1:${lastCol}${last}"`);
        x = x.replace(/sqref="([A-Z]+)2:\1\d+"/g, (_m, c) => `sqref="${c}2:${c}${last}"`);
        x = x.replace(/<xm:sqref>([^<]+)<\/xm:sqref>/g, (_m, refs: string) =>
            `<xm:sqref>${refs.replace(/([A-Z]+)2:\1\d+/g, (_r, c) => `${c}2:${c}${last}`)}</xm:sqref>`);
        // The selection pointed far below (A100 in Engez's): back to the first order.
        x = x.replace(/activeCell="[A-Z]+\d+" sqref="[A-Z]+\d+(?::[A-Z]+\d+)?"/, 'activeCell="A2" sqref="A2"');
        zip.file(path, x, { createFolders: false });
        out.push(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
    }
    return out;
}

// ---------------------------------------------------------------------------
// Engez («انجز»): its own upload template (public/templates/engez-shipments.xlsx)
// ---------------------------------------------------------------------------

export const ENGEZ_TEMPLATE_URL = "/templates/engez-shipments.xlsx";
/** Orders per file: the template has 499 rows; well under, to be safe. */
export const ENGEZ_MAX_PER_FILE = 100;
const ENGEZ_SERVICE: Record<ShipmentKind, string> = { normal: "تسليم و تحصيل", exchange: "استبدال", return: "جلب مرتجع" };

/** The hidden «Lists» sheet: city in column B, its area in column C, one pair a row. */
export function readEngezBook(rows: unknown[][]): AreaBook {
    const book: AreaBook = {};
    for (const row of rows) {
        const city = String(row?.[1] ?? ""), area = String(row?.[2] ?? "");
        if (!city.trim() || !area.trim()) continue;
        const list = (book[city] ||= []);
        if (!list.includes(area)) list.push(area);
    }
    return book;
}

/** One order in Engez's columns (A name … R sub-sender), as the first sheet was filled by hand. */
export function engezValues(r: SheetRow): Record<string, string | number> {
    const v: Record<string, string | number> = {
        A: cellText(r.name), B: r.gov, C: r.area, D: cellText(r.address), E: r.phone, H: r.ref,
        J: cellText(r.items || r.contents), K: r.pieces || 1, L: cellText(r.contents), M: r.amount,
        P: ENGEZ_SERVICE[r.kind], Q: cellText(r.notes), R: cellText(r.sender),
    };
    if (r.phone2) v.F = r.phone2;
    return v;
}
