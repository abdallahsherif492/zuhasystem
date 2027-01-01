import type { Own } from "./rate";
import { shortName, tagOf } from "./own";
import { plain, wordsOf } from "./words";

/**
 * What a message to the assistant plainly says, read by rules before any model sees it: which of our own products it speaks of,
 * what it asks to be kept for good, and whether it only wants videos or pictures. A free model may miss any of these; these do
 * not. Everything else is left to the model. Pure: the tests read it as it is.
 */

// --------------------------------------------------------------------------- our own products

/** A product's code as people say it: «PW2» of «PW2-blue». */
const codeOf = (sku: string) => sku.split("-")[0].toUpperCase();
/** «dgsdfhen» and «ZUHA-X9A58U» are numbers of the system, nobody says them. */
const SAID = /^[A-Z]{1,4}\d{1,4}[A-Z]?$/;
/** Where a thing goes is not what it is. */
const ROOM = wordsOf("مطبخ حمام اطفال عربيه");
const headOf = (o: Own) => [...wordsOf(plain(o.seen?.ar || o.name).split(" ")[0])][0];
/**
 * The products of ours a message names: by their codes, else by the word that says what they are («الغسالة» is the washer, not
 * the powder for it). The ones that sell most first.
 */
export function mentioned(own: Own[], said: string, most = 3): Own[] {
    const codes = new Set([...said.matchAll(/(?<![A-Za-z0-9])([A-Za-z]{1,4})[ -]?(\d{1,4})(?![A-Za-z0-9%])/g)].map(m => (m[1] + m[2]).toUpperCase()));
    const live = own.filter(o => o.active && o.seen?.product !== false), by = live.filter(o => o.skus.some(s => codes.has(codeOf(s))) || [...`${o.name}`.matchAll(/\b([A-Z]{1,4}\d{1,4})\b/g)].some(m => codes.has(m[1])));
    if (by.length) return best(by).slice(0, most + 1);
    const bag = wordsOf(said);
    if (!bag.size || plain(said).length > 220) return [];
    // «مصفاة زبادي» is not our strainer for fruit: the word after what it is has to be of it too, when it is a word products are named with.
    const all = live.map(o => ({ o, head: headOf(o), words: wordsOf(o.seen?.ar, o.seen?.en, o.name) })), known = new Set(all.flatMap(x => [...x.words])), line = plain(said).split(" ").map(w => [...wordsOf(w)][0]);
    const follows = (head: string, words: Set<string>) => { const next = line[line.indexOf(head) + 1]; return !next || !known.has(next) || words.has(next); };
    const hits = all.map(({ o, head, words }) => ({ o, n: head && bag.has(head) && !ROOM.has(head) && follows(head, words) ? [...bag].filter(w => words.has(w)).length : 0 })).filter(h => h.n), top = Math.max(0, ...hits.map(h => h.n));
    // «منظم» alone names thirty of them: that is no name.
    const l = hits.filter(h => h.n === top).map(h => h.o);
    return l.length > 12 && top < 2 ? [] : best(l).slice(0, most);
}
const best = (l: Own[]) => {
    const once = new Set<string>();
    return [...l].sort((a, b) => Number(!!b.productId) - Number(!!a.productId) || (b.sold?.last30 || 0) - (a.sold?.last30 || 0) || (b.sold?.best || 0) - (a.sold?.best || 0)).filter(o => { const k = sayCode(o) || shortName(o); return !once.has(k) && !!once.add(k); });
};
/** The code people know it by, when it has one. */
export const sayCode = (o: Own): string | null => o.skus.map(codeOf).find(c => SAID.test(c)) || o.name.match(/\b([A-Z]{1,4}\d{1,4})\b/)?.[1] || null;
export const calledOurs = (o: Own) => `${sayCode(o) || tagOf(o)} «${o.seen?.ar || shortName(o)}»${o.seen?.en ? ` (${o.seen.en})` : ""}`;

// --------------------------------------------------------------------------- what is meant for good

const NEVER = "(?:ما ?تجيب(?:ش|ليش|لناش|هوليش|هاليش)|متجيب(?:ش|ليش|لناش)|متوريني(?:ش)|ما ?توريني(?:ش)|متعرض(?:ش|ليش)|ما ?تعرض(?:ش|ليش)|بلاش تجيب(?:لي)?|اوعي تجيب(?:لي)?|مش عايزك تجيب(?:لي)?|مش عايز اشوف)";
const FROM_NOW = /^(?:و)?(?:من (?:هنا|دلوقتي|النهارده) و ?رايح|دايما|علي طول|افتكر|خليك فاكر|خليك حافظ|احفظ|خلي بالك دايما|في كل مره)(?: ان| انك| اني)?\s+(.{4,160})$/;
/** «متجيبش قابل للكسر», «من هنا ورايح …»: said once, meant for every chat. In the owner's own words; null when nothing is. */
export function lasting(said: string): string | null {
    const lines = said.split(/[\n.،,؛]|\s+و(?=مت|مات)/).map(l => l.trim()).filter(Boolean);
    for (const l of lines) {
        const p = plain(l);
        if (/[؟?]/.test(l) || p.length > 180) continue;
        const never = p.match(new RegExp(`(?:^|\\s)و?(${NEVER}\\s+.{3,100})$`));
        // «ماتجيبش ده تاني», «متجيبليش نفس المنتجات»: about what was just shown, not a rule.
        if (never && !/(?:^|\s)(?:ده|دي|دول|نفس|اللي فات|اللي فاتوا|تاني|غيره|غيرها)(?:\s|$)/.test(never[1].replace(/\s+تاني$/, ""))) return tail(l, never[1].split(" ")[0]).replace(/\s+تاني$/, "");
        if (FROM_NOW.test(p)) return l.slice(0, 180);
    }
    return null;
}
/** The line from the word that begins it, as it was written. */
function tail(line: string, first: string): string { const w = line.split(/\s+/), i = w.findIndex(x => plain(x).replace(/^و(?=مت|مات)/, "") === first); return w.slice(Math.max(0, i)).join(" ").replace(/^و(?=مت|مات)/, "").slice(0, 180); }
/** «متجيبش زجاج»: the plain noun of it, for the rule that leaves such names out; null when it is more than a noun. */
export function neverWord(note: string): string | null {
    const m = plain(note).match(new RegExp(`^${NEVER}\\s+(?:لي\\s+)?(?:اي\\s+)?(?:منتجات\\s+|منتج\\s+|حاجات\\s+|حاجه\\s+)?(?:ال)?([ء-ي]{3,14})$`));
    return m && !/^(?:حاجه|حاجات|منتج|منتجات|غالي|رخيص|كبير|صغير|قديم|كده|مكرر|وحش|ضعيف)$/.test(m[1]) ? m[1] : null;
}

// --------------------------------------------------------------------------- videos and pictures

const FILM = "(?:ال)?(?:فيديو|فيديوهات|فديو|فديوهات|ريل|ريلز|ريلات|كليبات|videos?|reels?)", SHOT = "(?:ال)?(?:صور|صوره|صورة|photos?|pictures?)", GIVE = "(?:هات|هاتلي|هاتلنا|هاتي|جيب|جيبلي|جيبلنا|عايز|عايزه|عاوز|محتاج|محتاجه|شوف|شوفلي|دور|دورلي|ابعت|ابعتلي|وريني|طلع|طلعلي|لاقي|لاقيلي|ممكن|نزل|نزلي)";
const NOT = /(?:^|\s)(?:اكتب\S*|سكريبت\S*|سكربت\S*|فكره|افكار|اعمل\S*|صمم\S*|مونتاج|قص|وقف\S*|اقفل\S*|زود\S*|منافس\S*|بيبيع\S*|حلل\S*|احسن|ترند\S*|تريند\S*|رايج\S*|مشاهده|مورد\S*|عندهم)(?=\s|$)/;
const FILLER = new RegExp(`^(?:${GIVE}|${FILM}|${SHOT}|لينك|لينكات|من|علي|عن|في|ل|لي|لنا|و|او|ده|دي|منتج|المنتج|للمنتج|بتاع|بتاعه|بتاعت|بتوع|تيك|توك|التيك|تيكتوك|التيكتوك|التوك|tiktok|انستا|انستجرام|الانستا|الانستجرام|instagram|النت|اونلاين|online|كويسه|حلوه|حلوين|قويه|جديده|جداد|تانيه|تاني|كتير|كمان|اكتر|شويه|كده|بس|عشان|علشان|كوده|الكود|كود|اللي|لو|سمحت|دلوقتي|بسرعه|ليه|ليها|له|لها|عليه|عليها|بيه|بيها|كل|كام|تجيب|تجيبلي|اجيب|انا|ال)$`);
/** «هاتلي فيديوهات للغسالة»: what is wanted, and of what; null when it asks for something else, or names nothing. */
export function wantsMedia(said: string): { want: "videos" | "pictures" | "both"; thing: string } | null {
    const t = plain(said).replace(/\s+/g, " ").trim(), film = new RegExp(`(?:^|\\s)(?:و|ل|لل|ب)?${FILM}(?=\\s|$)`).test(t), shot = new RegExp(`(?:^|\\s)(?:و|ل|لل|ب)?${SHOT}(?=\\s|$)`).test(t);
    if (!film && !shot || t.length > 110 || NOT.test(t) || !new RegExp(`(?:^|\\s)${GIVE}(?=\\s|$)|^(?:و)?(?:${FILM}|${SHOT})`).test(t)) return null;
    // What they are for is not what they are of: «… نغير بيها الكرييتف», «… عشان الإعلان».
    const raw = said.replace(/[؟?!.،,«»"“”:]/g, " ").replace(/\s(?:(?:عشان|علشان|لأجل|بحيث|اللي)\s+)?(?:و)?[ناتي]{0,2}(?:غي[ّ]?ر|بد[ّ]?ل|حط|عمل|شغ[ّ]?ل|جد[ّ]?د|عد[ّ]?ل|ركب|جرب)\S{0,3}(?:\s+(?:بيه|بيها|بيهم|منه|منها|منهم|عليه|عليها|عليهم|مكان|في|على))?\s+(?:ال)?(?:كر\S{0,3}تف\S*|إعلان\S*|اعلان\S*|كامبين\S*|حمل[ةه]).*$/, " ").replace(/\s(?:عشان|علشان|ل|لـ)?\s?(?:لل|ال|لإ|لا)?(?:كر\S{0,3}تف|إعلان|اعلان|علان|كامبين)(?:ات)?(?=\s|$)/g, " ").split(/\s+/).filter(Boolean), left = raw.filter(w => { const p = plain(w); return p && !FILLER.test(p) && !FILLER.test(p.replace(/^(?:و|لل|ل|ب)/, "")); });
    // «لمصفاة الزبادي» is of a strainer; «لمبة» is a lamp.
    const bare = (w: string) => /^(?:لمب|لعب|لانش|لحاف|لوح|لبس|لاصق|ليف|لاب)/.test(plain(w)) ? w : w.replace(/^لل(?=[ء-ي]{3})/, "").replace(/^لـ?(?=[A-Za-z])/, "").replace(/^ل(?=[ء-ي]{4})/, ""), thing = left.map((w, i) => i ? w : bare(w)).join(" ").trim();
    return thing.length > 1 && thing.length <= 60 ? { want: film && shot ? "both" : film ? "videos" : "pictures", thing } : null;
}

// --------------------------------------------------------------------------- suppliers

/** Not a supplier: «عند الحوض», «عند المنافسين», «عند حد تاني». */
const PLACE = /^(?:حد|مين|من|اي|اني|انهي|كل|كام|اللي|الي|ناس|الناس|غيره|غيرهم|غيرنا|غيري|غير|منافسينا|منافسيني|باقي|تاني|التاني|واحد|المورد|موردين|الموردين|مورد|المنافس|المنافسين|منافس|منافسين|الاستلام|استلام|الحوض|الباب|الشباك|السرير|الحمام|المطبخ|البيت|العميل|العملا|العملاء|الشركه|التجار|تجار|جوميا|امازون|نون|شي|شين|علي|هوماز|راز|الشحن|المخزن|اللزوم|النوم|الاكل|بعض|نفس|نفسه|حضرتك|حضراتكم|ربنا|الجيران|سعر|السعر|رقم)$/;
/** The supplier a message names whose channel is not read: «دي عند ارزاق». Null when all it names are read. */
export function stranger(said: string, vendors: string[]): string | null {
    const bag = new Set(vendors.flatMap(v => plain(v).split(" ")).map(v => v.replace(/^ال/, ""))), t = plain(said);
    for (const m of t.matchAll(/(?:^| )(?:و)?(?:عند|عندهم في|من عند|قناه|المورد|مورد اسمه)(?: (?:المورد|محل|قناه|سنتر|شركه))? ([ء-ي]{3,14}|[a-z]{4,20})(?= |$)/g)) if (!PLACE.test(m[1]) && !bag.has(m[1].replace(/^ال/, "")) && !/^(?:نا|ك|كم|ي|هم|ه|ها)$/.test(m[1])) return m[1];
    return null;
}
/** «ضيف قناة أرزاق t.me/…», or the link alone. */
export function channelIn(said: string): { link: string; name: string } | null {
    const m = said.match(/(?:https?:\/\/)?(?:t|telegram)\.me\/[^\s،,]+|(?<![\w.])@[A-Za-z]\w{3,40}/i), rest = m ? said.replace(m[0], " ").trim() : "";
    if (!m || /\/\d+$/.test(m[0]) || rest && !/(?:ضيف|زود|تابع|اضف|أضف|قنا[ةه]|لينك|مورد|add)/.test(rest)) return null;
    const name = rest.replace(/[:.،,«»"()-]/g, " ").split(/\s+/).filter(w => w && !/^(?:و)?(?:ضيف\S*|زود\S*|تابع\S*|اضف|أضف|قنا[ةه]|القنا[ةه]|قناته|قناتهم|لينك|اللينك|لينكه|مورد|المورد|ده|دي|دا|بتاع|بتاعة|بتاعت|بتاعه|علي|على|تليجرام|التليجرام|تلجرام|التلجرام|اهو|أهو|اهي|هو|هي|لـ|من|الموردين|add)$/.test(w)).join(" ").trim();
    return { link: m[0], name: name.slice(0, 60) };
}

// --------------------------------------------------------------------------- the page of a product

const CHANGE = "(?:عدل|اعدل|نعدل|تعدل|تعديل|غير|اغير|نغير|تغير|تغيير|ظبط|اظبط|نظبط|تظبط|جدد|اجدد|نجدد|تجدد|حدث|احدث|حسن|احسن|نحسن|تحسن|افتح|افتحلي|تفتح|تفتحلي|اعمل|اعملي|نعمل|تعمل|اعيد|عيد|نعيد|اكتب|اكتبلي)\\S{0,3}", LAND = "(?:ال|لل|بال|وال)?(?:لاندينج|لاندنج|لانديج|لاند|landing)|صفحه (?:ال)?(?:بيع|منتج|هبوط)|(?:ال)?صفحه (?:بتاعه|بتاعت|بتاع|بتوع)|صفحه|الصفحه";
/** «عايز اعدل اللاندينج بيدج بتاعة الترابيزة MA12»: the sales page of something we sell is meant to change. */
export function wantsPage(said: string): boolean {
    const t = plain(said);
    return t.length < 260 && new RegExp(`(?:^| )(?:و)?${CHANGE}(?= |$)`).test(t) && new RegExp(`(?:^| )(?:${LAND})(?= |$)`).test(t) && !/(?:^| )(?:فيسبوك|الفيسبوك|انستا|انستجرام|منافس\S*|الرييسيه|الشحن|السيستم|المنتجات الجديده|منتجات جديده)(?= |$)/.test(t);
}

/** «عندنا ايه منتجات جديدة نشغل عليها اعلان»: what is new with us and has no ad, or what is new at the suppliers? Both are meant, so both are brought. */
export function freshAds(said: string): boolean {
    const t = plain(said);
    return t.length < 160 && /(?:^| )(?:و)?(?:عندنا|عندي|لدينا|نزلنا|نزلناها)(?= |$)/.test(t) && /(?:^| )(?:ال)?(?:جديد|جديده|جداد|جدد)(?= |$)/.test(t) && /(?:^| )(?:نشغل\S*|نعلن|نعمل|نجرب\S*|شغال\S*|اعلان\S*|الاعلان\S*|كامبين\S*|حمله)(?= |$)/.test(t);
}
