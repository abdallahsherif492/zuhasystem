import { GOVERNS, PARTS, type Part } from "./governs";
import { phoneOf, phoneSay } from "./plan";
import { flat } from "./rules";
import { AUDIENCES, SPOTS, VIAS, type AdPlan, type Audience } from "./types";

/** «من غير الصعيد»، «ستات بس من 25 لـ 45»، «إعلان رسايل على واتساب 01…»: who an ad is for, read from the owner's own words by rules. Pure. */

const W = (s: string) => `(?:^|\\s)(?:و|ف)?(?:${s})(?=\\s|$|،|,|\\.)`;
const KIND: [RegExp, Audience][] = [
    [/شبه (?:اللي|الناس اللي|العملا\S*) ?(?:اشتر|بيشتر|عندي)|لوك ?(?:الايك|اليك|ا لايك)|lookalike/, "alike"], [/(?:دخلوا|فتحوا|زاروا|شافوا).{0,20}(?:ما ?اشتروش|ومشتروش|ومطلبوش|ماطلبوش)|ريتارجت|retarget/, "again"], [/عرايس|العرايس|عروسه|مخطوب|متجوزين جديد|جواز جديد/, "brides"], [/امهات|الامهات|(?:^|\s)مامات/, "mothers"],
    [/(?:محبين|بيحبوا|مهتمين ب)\s*(?:البيت|المطبخ|الديكور|ادوات)/, "home"], [/ميتا الذكي|ادفانتج|advantage|(?:سيب|خلي) ميتا (?:ي|ت)ختار/, "auto"], [/متوسط(?:ه)? و ?(?:ال)?(?:عالي|فوق)|طبقه (?:متوسطه|عاليه|راقيه)|قدره شرائيه|(?:ناس|جمهور) (?:معاها فلوس|راقي)/, "class"], [/(?:بيشتروا|بتشتري) (?:اونلاين|من النت)/, "shoppers"], [/(?:من غير|بدون|بلاش) (?:فلتر|استهداف|اهتمامات)|برود|broad|(?:لكل|كل) الناس/, "broad"],
];
const NAMES: [string, string[]][] = [
    ...GOVERNS.map((g): [string, string[]] => [flat(g.name), [g.key]]), ["اسكندريه", [GOVERNS.find(g => g.ours === "Alexandria")!.key]], ["بورسعيد", [GOVERNS.find(g => g.ours === "Port Said")!.key]], ["الغردقه", [GOVERNS.find(g => g.ours === "Red Sea")!.key]], ["شرم", [GOVERNS.find(g => g.ours === "South Sinai")!.key]], ["الساحل", [GOVERNS.find(g => g.ours === "Matrouh")!.key]],
    ["الصعيد", GOVERNS.filter(g => g.part === "upper").map(g => g.key)], ["الوجه القبلي", GOVERNS.filter(g => g.part === "upper").map(g => g.key)], ["الدلتا", GOVERNS.filter(g => g.part === "delta").map(g => g.key)], ["الوجه البحري", GOVERNS.filter(g => g.part === "delta").map(g => g.key)], ["القنال", GOVERNS.filter(g => g.part === "canal").map(g => g.key)], ["مدن القناه", GOVERNS.filter(g => g.part === "canal").map(g => g.key)],
    ["المحافظات الحدوديه", GOVERNS.filter(g => g.part === "edge").map(g => g.key)], ["الحدوديه", GOVERNS.filter(g => g.part === "edge").map(g => g.key)],
];
/** The governorates a piece of text names. «سينا» alone is the south: the north is never shown to. */
export function placesIn(t: string): string[] {
    const out: string[] = [];
    let rest = ` ${t} `;
    for (const [name, keys] of [...NAMES].sort((a, b) => b[0].length - a[0].length)) { const bare = name.replace(/^ال/, ""), re = new RegExp(`(?<![ء-ي])(?:و|ف|ب|ل)?(?:ال|ل)?${bare.replace(/\s+/g, "\\s+")}(?![ء-ي])`, "g"); if (re.test(rest)) { out.push(...keys); rest = rest.replace(re, " "); } }
    return [...new Set(out)];
}
const OUT = "(?:من غير|بدون|ماعدا|ما عدا|عدا|استبعد|تستبعد|استبعاد|شيل|شيلي|بلاش|الا|متظهرش|ماتظهرش|ميظهرش|مايظهرش|ميوصلش|مش عايز|وقف|exclude)", BACK = "(?:رجع|ترجع|ضيف|زود|دخل)";
/** What was said of who sees it, or null. */
export function aimIn(said: string, now: Partial<AdPlan>): Partial<Record<keyof AdPlan, unknown>> | null {
    const t = flat(said).replace(/[«»"“”:،,.]/g, " ").replace(/\s+/g, " ").trim(), p: Partial<Record<keyof AdPlan, unknown>> = {}, no = new Set(now.no || []), named = placesIn(t);
    if (named.length) {
        const cut = t.match(new RegExp(`(?:^|\\s)و?${OUT}(?:\\s+(?:محافظات?|المحافظات|مدن|اهل|ناس|في|فيها|من))*\\s+(.+)$`)), gone = cut ? placesIn(cut[1]) : [], back = t.match(new RegExp(`(?:^|\\s)و?${BACK}\\s+(.+)$`));
        if (gone.length) gone.forEach(k => no.add(k));
        else if (new RegExp(W("بس|فقط")).test(t) || /(?:^|\s)(?:استهدف|استهداف|خليه في|خليها في|يظهر في|توصل ل)/.test(t)) { no.clear(); GOVERNS.forEach(g => { if (!named.includes(g.key)) no.add(g.key); }); }
        else if (back) named.forEach(k => no.delete(k));
        else return null;
        if ([...no].sort().join() !== [...(now.no || [])].sort().join()) p.no = [...no];
    } else if (/(?:كل|جميع) (?:المحافظات|محافظات|مصر)/.test(t) && no.size) p.no = [];
    if (/(?:الستات|ستات|للستات|سيدات|بنات|حريمي) ?(?:بس|فقط)|(?:^|\s)للستات|استهدف (?:ال)?ستات/.test(t)) p.gender = "she"; else if (/(?:الرجاله|رجاله|للرجاله|رجال|شباب) ?(?:بس|فقط)|(?:^|\s)للرجاله/.test(t)) p.gender = "he"; else if (/(?:ستات ورجاله|رجاله وستات|الاتنين ستات)/.test(t)) p.gender = "all";
    const ages = t.match(/(?:سن|السن|اعمار|الاعمار|عمر|من)\s*(?:من\s*)?(\d{2})\s*(?:سنه\s*)?(?:ل|لـ|الي|لحد|حتي|-|–)\s*(\d{2})(?!\d)/);
    if (ages && Number(ages[1]) >= 18 && Number(ages[2]) <= 65 && Number(ages[2]) - Number(ages[1]) >= 2) p.ages = [Number(ages[1]), Number(ages[2])];
    const kind = KIND.find(([re]) => re.test(t))?.[1];
    if (kind) p.audience = kind;
    if (/(?:اللي|الناس اللي) (?:اشتروا|اشترت|اشترو|طلبوا).{0,20}(?:ميشوف|مايشوف|متظهر|ماتظهر|شيل|استبعد|بلاش)|(?:من غير|استبعد|شيل|بلاش) (?:العملاء |الناس )?(?:اللي|الي) (?:اشتر|طلب)/.test(t)) p.fresh = true;
    if (/ريلز (?:و ?(?:ال)?ستوري )?(?:بس|فقط)/.test(t)) p.spots = "reels"; else if (/(?:فيسبوك|فيس بوك|فيس) (?:بس|فقط)/.test(t)) p.spots = "facebook"; else if (/(?:انستا\S*) (?:بس|فقط)/.test(t)) p.spots = "instagram"; else if (/كل الاماكن/.test(t)) p.spots = "auto";
    if (/(?:ايفون|iphone|ios) ?(?:بس|فقط)/.test(t)) p.ios = true;
    if (/(?:القري|قري|القرايا) ?(?:كمان|بردو|برضو)|مصر كلها/.test(t)) p.land = true;
    // Where it sends them.
    const chat = /(?:اعلان|اعلانات|كامبين|كمبين|حمله|تيست)?\s*(?:رسايل|رسائل|مسدجات|مسجات|messages)/.test(t) && !/(?:رد|يرد|ردي|رسايل السيستم)/.test(t), number = said.match(/(?:\+?20|0)?\s?1[0125][\d\s-]{8,11}/)?.[0];
    if (chat || /(?:يبعت|تبعت|يكلم|تكلم)\S* (?:علي|على) (?:ال)?(?:واتس|ماسنجر|انستا)/.test(t)) { p.goal = "chat"; const wa = /واتس|whats/.test(t), meta = /ماسنجر|messenger|انستا|ميتا/.test(t); if (wa !== meta) p.via = wa ? "whatsapp" : "meta"; else if (wa && meta || /الاتنين|كلهم/.test(t)) p.via = "all"; }
    else if (/(?:اعلان|كامبين|كمبين|حمله) (?:ال)?(?:ويب ?سايت|موقع|مبيعات|website)|يفتح (?:ال)?(?:صفحه|موقع)/.test(t) && now.goal === "chat") p.goal = "site";
    if (number && phoneOf(number) && (p.goal === "chat" || now.goal === "chat" || /واتس/.test(t))) { p.number = phoneOf(number); if (!p.goal && now.goal !== "chat") p.goal = "chat"; if (!p.via && now.via === "meta") p.via = "all"; }
    return Object.keys(p).length ? p : null;
}
/** What was changed, said back. */
export function aimSay(p: Partial<Record<keyof AdPlan, unknown>>, a: AdPlan): string[] {
    const out: string[] = [], names = (k: string[]) => { const parts = (Object.keys(PARTS) as Part[]).filter(x => GOVERNS.filter(g => g.part === x).every(g => k.includes(g.key))), rest = k.flatMap(x => GOVERNS.filter(g => g.key === x && !parts.includes(g.part)).map(g => g.name)); return [...parts.map(x => PARTS[x]), ...rest]; };
    if (p.audience) out.push(`الجمهور بقى **${AUDIENCES[a.audience].name}**`);
    if (p.no) { const l = names(a.no || []); out.push(l.length ? `الإعلان مش هيظهر في: **${l.slice(0, 8).join("، ")}${l.length > 8 ? ` و${l.length - 8} كمان` : ""}**` : "الإعلان هيظهر في كل المحافظات"); }
    if (p.gender) out.push(a.gender === "she" ? "لـ **الستات بس**" : a.gender === "he" ? "لـ **الرجالة بس**" : "للستات والرجالة");
    if (p.ages) out.push(`السن من **${a.ages[0]}** لـ **${a.ages[1]}**`);
    if (p.fresh) out.push("اللي اشتروا منك قبل كده مش هيشوفوه"); if (p.spots) out.push(SPOTS[a.spots || "auto"]); if (p.ios) out.push("آيفون بس"); if (p.land) out.push("القرى داخلة كمان");
    if (p.goal) out.push(a.goal === "chat" ? `الإعلان بقى **إعلان رسايل**: ${VIAS[a.via || "all"].note}` : "الإعلان بيفتح **صفحة المنتج**"); else if (p.via) out.push(VIAS[a.via || "all"].note);
    if (p.number && a.number) out.push(`رقم الواتساب **${phoneSay(a.number)}**`);
    return out;
}
