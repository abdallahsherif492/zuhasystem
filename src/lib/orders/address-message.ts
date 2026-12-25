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

const PIN = /(?<![\d.])(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/;
const MAP = /(https?:\/\/)?\S*(maps\.google|google\.\S+\/maps|goo\.gl)\S*/i;

const clean = (s: string) => foldAddress(s).replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
const wordsOf = (s: string) => clean(s).split(" ").filter(w => w.length > 1 || /\d/.test(w));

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
        return true;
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

/**
 * The order's address after a message about it. Whole and better: the message
 * replaces it. A piece: it is added. When the two disagree about a number, the
 * new one takes the old one's place, so the courier never reads both.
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
    const repeated = a.filter(w => has(o, w)).length / (a.length || 1);
    const covered = o.filter(w => has(a, w)).length / (o.length || 1);
    const now = readAddress(add, ctx);
    const done = (address: string) => ({ address, changed: address !== old, reading: readAddress(address, ctx) });
    const PARTS = ["area", "street", "block", "building", "floor", "apartment", "landmark"] as const;
    const real = (r: AddressReading, p: typeof PARTS[number]) => p === "street" && r.block ? null : r[p];
    /** The old area comes along when the message has none. */
    const withArea = (s: string) => !now.area && before.area ? `${s}، ${raw(old, before.area)}` : s;

    // The same words again: nothing new.
    if (repeated >= 0.95 || (repeated >= 0.85 && a.length <= o.length && now.missing.length >= before.missing.length)) return same;
    // There was nothing to build on.
    if (!old || !PARTS.some(p => before[p])) return done(add);
    // Everything that was there, and more.
    if (covered >= 0.8) return done(withArea(add));
    const lost = PARTS.filter(p => real(before, p) && !real(now, p));
    if (now.complete && now.area && lost.every(p => p === "landmark" || p === "block" || p === "area")) return done(add);

    const newStreet = !!real(now, "street") && !!real(before, "street") && !clean(now.street!).includes(clean(before.street!)) && !clean(before.street!).includes(clean(now.street!));
    // Another street: another place. The message is the address now.
    if (newStreet && (now.building || now.landmark || now.floor)) return done(withArea(add));
    let next = old, rest = add;
    for (const p of ["building", "floor", "apartment"] as const) {
        const was = valueOf(before[p]), is = valueOf(now[p]);
        if (!was || !is || was === is || (p === "building" && (now.loose || before.loose))) continue;
        const from = rawRun(next, before[p]), take = rawRun(rest, now[p]);
        if (!from || !take) continue;
        next = next.slice(0, from.from) + rest.slice(take.from, take.to) + next.slice(from.to);
        rest = `${rest.slice(0, take.from)} ${rest.slice(take.to)}`;
    }
    rest = rest.replace(/\s{2,}/g, " ").replace(/(^[\s،,.\-/]+)|([\s،,.\-/]+$)/g, "");
    const adds = wordsOf(rest).some(w => !has(o, w));
    return done(adds ? `${next}، ${rest}` : next);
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
