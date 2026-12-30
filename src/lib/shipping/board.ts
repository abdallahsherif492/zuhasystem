/**
 * The owners' board on the shipping problems page: how many problems each courier has, and of what kind. Made from
 * get_courier_board (20270114); sorted here, by the same words the couriers' alerts use (losses.ts), so that one
 * reason is called the same everywhere. No network, no AI.
 */
import { lossKind } from "./losses";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";

export type Kind = "no_answer" | "postponed" | "refused" | "mismatch" | "cancelled" | "evaded" | "address" | "runner" | "open" | "sender" | "part" | "other" | "silent" | "late";
export const KIND: Record<Kind, string> = {
    no_answer: "مابيردش أو مقفول", postponed: "طلب ميعاد تاني", refused: "رفض يستلم", mismatch: "المنتج مش مطابق", cancelled: "لغى وهي في الطريق", evaded: "تهرّب من المندوب",
    address: "العنوان أو المنطقة", runner: "تأخير من المندوب", open: "عايز يفتح الشحنة", sender: "رجوع بطلب مننا", part: "تسليم جزئي", other: "أسباب تانية", silent: "الشركة ماقالتش السبب", late: "متأخرة من غير سبب",
};
/** Whose it is, mostly: what the courier can be asked about, against what a call to the customer settles. */
export const THEIRS: Kind[] = ["silent", "late", "runner"];

export type Stage = "not_delivered" | "hold" | "late" | "returning" | "unlisted";
export const STAGE: { key: Stage; name: string }[] = [
    { key: "not_delivered", name: "لم يتم التسليم" }, { key: "hold", name: "مؤجل للتسليم" }, { key: "late", name: "قيد التوصيل ومتأخر" },
    { key: "returning", name: "في طريق الرجوع" }, { key: "unlisted", name: "بيقولوا رجّعوها ومش متسجلة" },
];

export interface BoardRow {
    id: string; /** The courier's id. */ c: string; /** The order's status, small letters. */ st: string; g: string | null; name: string | null;
    /** Still to be collected. */ due: number; /** Sent in the period. */ in: boolean; sent: string; since: string; /** When the courier last moved it. */ moved: string | null;
    s: string | null; sn: string | null; r: string | null; n: number | null; agent: string | null;
    calls: number; last: string | null; called: string | null; /** [when, state, reason or the state's name, who had it] */ ev: [string, string, string | null, string | null][];
}
export interface BoardData { from: string; late: number; couriers: { id: string; name: string }[]; /** courier, governorate, sent, delivered, back, on the road */ places: [string, string | null, number, number, number, number][]; rows: BoardRow[] }

const fold = (s: unknown) => String(s ?? "").toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
/** Names of a state, not reasons: they say it failed, and not why. */
const BARE = /^(لم يتم التسليم|فشل التسليم|تم الارتجاع|تم الارجاع|ارتجاع للراسل|مرتجعات|في الطريق للتاجر|مناوله بين|قيد التوصيل|تم التسليم|تسليم ناجح|to be returned|returned to|under process|out for delivery|null$)/;
export function kindOf(text: string | null | undefined, state?: string | null): Kind | null {
    const t = fold(text);
    if (!t || BARE.test(t)) return state === "HTR" ? "postponed" : null;
    if (/^(موجل للتسليم|شحنه موجله|انتظار لاعاده التوصيل|postponed)/.test(t)) return "postponed";
    const k = lossKind(text);
    if (k === "evaded") return k;
    if (/جزئي|اتسلم بمبلغ/.test(t)) return "part";
    if (/فتح الشحنه|معاينه/.test(t)) return "open";
    if (/غير مطابق/.test(t)) return "mismatch";
    if (/سير المندوب|المندوب بعد مغادره/.test(t)) return "runner";
    if (/not available|لا يجمع|مبيجمعش/.test(t)) return "no_answer";
    if (/مسافر|اكثر من اسبوع/.test(t)) return "postponed";
    return k;
}

export interface Problem extends BoardRow { kind: Kind; /** Its words, as the courier wrote them. */ said: string | null; stage: Stage | null; end: "ok" | "back" | "open"; /** Days since it became what it is. */ days: number; /** Days since the courier moved it; null: not known. */ still: number | null; /** Days the tries failed on, in Cairo. */ fails: string[]; /** Who failed to deliver it. Not «agent», the last to hold it: that is often the one who brings the returns back to us. */ failedBy: string[] }
const DAY = 86_400_000, dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
export const cairoDay = (t: string | number) => dayOf.format(new Date(t));

export function problemOf(r: BoardRow, late: number, now = Date.now()): Problem {
    const days = Math.max(0, Math.floor((now - Date.parse(r.since)) / DAY));
    const stage: Stage | null = ["delivered", "collected", "returned"].includes(r.st) ? null
        : r.s === "RTRN" ? "unlisted" : r.st === "returning" ? "returning" : r.st === "shipped" ? days >= late ? "late" : null
        : r.s === "DEX" ? "not_delivered" : "hold";
    const tries = r.ev.filter(e => e[1] === "DEX" || e[1] === "HTR");
    // The newest word that says why; a parcel sent back often says it only on the try before.
    const words: [string | null, string | null][] = [[r.r, r.s], ...[...r.ev].reverse().map(e => [e[2], e[1]] as [string | null, string | null]), [r.sn, r.s]];
    let kind: Kind | null = null, said: string | null = null;
    for (const [text, state] of words) { kind = kindOf(text, null) ?? (state === "HTR" ? "postponed" : null); if (kind) { said = text; break; } }
    kind ??= !r.ev.length && stage === "late" ? "late" : "silent";
    return {
        ...r, kind, said, stage, days, end: r.st === "delivered" || r.st === "collected" ? "ok" : r.st === "returned" || r.st === "returning" || r.s === "RTRN" ? "back" : "open",
        still: r.moved ? Math.max(0, Math.floor((now - Date.parse(r.moved)) / DAY)) : null, fails: [...new Set(tries.map(e => cairoDay(e[0])))], failedBy: [...new Set(tries.flatMap(e => e[3] || []))],
    };
}

export interface Courier { id: string; name: string; sent: number; ok: number; back: number; /** Sent in the period and had a problem. */ bad: number; open: number; stuck: number; uncalled: number; /** It tells us what happens to its parcels. Without that, «0% problems» would only mean that nobody said. */ told: boolean }
export interface Board { from: string; late: number; couriers: Courier[]; problems: Problem[]; places: BoardData["places"]; days: string[] }

/** Couriers by what they carried in the period; those with nothing sent and nothing open are left out. */
export function boardOf(d: BoardData, now = Date.now()): Board {
    const problems = d.rows.map(r => problemOf(r, d.late, now)), sum = (c: string, i: 2 | 3 | 4) => d.places.reduce((n, p) => n + (p[0] === c ? p[i] : 0), 0);
    const couriers = d.couriers.map(c => {
        const mine = problems.filter(p => p.c === c.id), open = mine.filter(p => p.stage);
        return { id: c.id, name: c.name, sent: sum(c.id, 2), ok: sum(c.id, 3), back: sum(c.id, 4), bad: mine.filter(p => p.in).length, open: open.length, stuck: open.reduce((n, p) => n + p.due, 0), uncalled: open.filter(p => p.stage !== "unlisted" && !p.calls).length, told: mine.some(p => p.s || p.ev.length) };
    }).filter(c => c.sent || c.open).sort((a, b) => b.sent - a.sent || b.open - a.open);
    const days: string[] = [];
    for (let t = Date.parse(d.from); cairoDay(t) < cairoDay(now); t += DAY) days.push(cairoDay(t));
    days.push(cairoDay(now));
    return { from: d.from, late: d.late, couriers, problems, places: d.places, days };
}
/** «القاهرة الجديدة» is an area to us and a governorate to nobody else, so the list of governorates has no name for it. */
export const placeName = (g: string | null) => governorateArabic(normalizeGovernorate(g)) || (normalizeGovernorate(g) === "New Cairo" ? "القاهرة الجديدة" : g?.trim()) || "مش مكتوبة";
export const share = (a: number, b: number) => b > 0 ? a / b : null;
