import type { AdsCard } from "@/lib/ads/spoken";
import type { Seen } from "./niches";
import type { Like, Offer, Section } from "./rate";

/** «اسأل»: what the page shows of a chat about products and competitors (ask-run.ts answers it). */

/** `idea`: a thing named in the question, when only its videos were asked for. */
export type Kind = "rated" | "post" | "rival" | "ad" | "ours" | "idea";
export interface Video { url: string; site: "tiktok" | "instagram"; title: string; thumb?: string | null; secs?: number | null; views?: number | null }
/** A picture of a product, and the page it was found on. */
export interface Photo { url: string; page: string; site: string; title: string; /** That page has a video too. */ film?: boolean }
/** A product met while answering. Everything on its card is what was read from its source, never what the model says. */
export interface Found {
    /** The short name the model calls it by: «S12». */ id: string; kind: Kind; name: string; picture: string | null; link: string | null; /** The supplier, the store, or the page. */ from: string;
    /** What the customer pays: suggested for a supplier's product, theirs for a competitor's. */ price: number | null; was?: number | null; /** The supplier's price. */ cost?: number | null; /** What stays of a delivered order after shipping and ads. */ keep?: number | null;
    rating?: number; section?: Section; /** The product of «منتجات جديدة» it is. */ productId?: string; /** Worked out here: how long its ad has run, its place in their store, what it is like here. */ facts: string[]; /** A product of ours that is the same, or of its kind. */ ours?: string | null; /** The ad itself, in the ad library. */ ad?: string;
    /** Its English name, to search the world's videos with. */ en?: string | null; /** When the supplier posted it. */ at?: string | null; /** It is on «منتجات جديدة» already, waiting for a decision. */ known?: boolean; /** Not seen often, and it shows in a video: what stops the thumb. */ striking?: boolean; /** What else people call it, in English: asked once, for its videos. */ also?: string[]; /** What Egyptian suppliers may call it. */ names?: string[]; /** What it looks like, in a line. */ looks?: string | null;
    /** The nearest thing by name in a named competitor's store. */ rival?: { site: string; price: number | null; url: string } | null; /** Videos of it elsewhere; undefined: not looked for yet. */ videos?: Video[]; /** Pictures of it elsewhere, the same way. */ photos?: Photo[]; /** Instagram itself was asked for its videos, not only the open search. */ reels?: boolean; /** Its videos and pictures are the answer: shown open, not behind a button. */ open?: boolean;
    /** Kept on the server: what «نجرّبه» needs to save a supplier's post as a product. */ hold?: { seen: Seen; offers: Offer[]; like: Like | null; text: string; photos: string[]; prints: string[]; cover: boolean };
}
/** The order things are offered in: the rating, which is worked out from what sold here, and what it does not count enough: that a thing is new to people. */
export const pullOf = (f: Pick<Found, "rating" | "striking" | "known">) => (f.rating ?? 0) + (f.striking ? 14 : 0) + (f.known ? 0 : 2);
export interface Step { say: string; done: boolean; /** How many it brought; null when it is not a search. */ n: number | null; error?: string }
export interface Turn { ask: string; at: string; /** The picture the owner attached. */ picture?: string; /** It was looked at: the short name of the thing in it. */ saw?: string | null; /** The same, by its short name. */ sight?: string; /** Taken up again, after it was left half way. */ from?: string; /** Times all the free models were busy. */ waits?: number; /** Which model answered. */ model?: string; steps: Step[]; text: string | null; items: (Found & { why: string })[]; next: string[]; /** Kept on the server's side of the answer: see Bench.list. */ list?: string[]; met?: string[]; /** What was found and not named in the answer, the best rated first. */ more?: (Found & { why: string })[]; /** Answered; videos of these are still being looked for. */ film?: string[]; /** The ads: what they do and what can be pressed. */ ads?: AdsCard; /** The product being launched that this speaks of (api/launch). */ launch?: string; state: "working" | "done" | "stopped" | "failed" }
export interface Chat { id: string; title: string; at: string; working: boolean; turns: Turn[] }
export interface ChatLine { id: string; title: string; at: string; pinned?: boolean }

/** Where anyone can look for videos and ads of a thing with their own hands: nothing is spent. */
export function lookYourself(f: Pick<Found, "name" | "en"> & { picture?: string | null }): { say: string; url: string }[] {
    const ar = encodeURIComponent(f.name.slice(0, 60)), en = encodeURIComponent((f.en || f.name).slice(0, 60));
    return [
        ...(f.picture && /^https:/.test(f.picture) ? [{ say: "عدسة جوجل بالصورة", url: `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(f.picture)}` }] : []),
        { say: "تيك توك", url: `https://www.tiktok.com/search/video?q=${en}` },
        { say: "إنستجرام", url: `https://www.instagram.com/explore/search/keyword/?q=${en}` },
        { say: "صور جوجل", url: `https://www.google.com/search?udm=2&q=${en}` },
        { say: "بنترست", url: `https://www.pinterest.com/search/pins/?q=${en}` },
        { say: "إعلانات فيسبوك في مصر", url: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=EG&search_type=keyword_unordered&q=${ar}` },
    ];
}

/** A weak model slips into English in the middle of its Arabic: how many such words, leaving out links, codes and names. */
export const foreign = (v: unknown) => (String(v ?? "").replace(/https?:\S+|[\w-]+\.(?:com|shop|store|net|org|eg)\S*/gi, " ").match(/(?<![\p{L}\d@#/_-])[a-z]{3,}(?![\p{L}\d])/gu) || []).length;
/** Too much of it to be shown, unless English was asked for. */
export const mixed = (v: unknown, q: string) => /[A-Za-z][ء-ي]/.test(String(v ?? "")) || foreign(v) >= 4 && !/[اإ]ن[جكق]لي[زش]|english/i.test(q);

/** Titles and texts are cut to a length, and a cut can halve an emoji: the database refuses everything saved with it. */
export const sound = <T>(v: T): T => JSON.parse(JSON.stringify(v), (_, s) => typeof s === "string" ? s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|\u0000/g, "") : s);
/** Book Arabic, which nobody here speaks: «وجدت», «لا تكفي», «هذا»… */
/** Offers the shop never makes, put in an ad's or an idea's mouth: free shipping, money back, opening the parcel, a discount code. Not when they are told to leave it out. */
const VOW = /(?:(?:شحن|توصيل|الشحن|التوصيل) (?:ال)?مجان|مجان\S* (?:ال)?(?:شحن|توصيل)|كود (?:ال)?خصم|(?:رجع|ترجع|هترجع|استرجع)\S{0,4} (?:ال)?فلوس|فلوسك (?:ترجع|هترجع|راجع)|لو (?:مش|ما|معجب|ماعجب)\S* ?\S* ?(?:رجع|ترجع|هترجع)\S*|ضمان (?:سن|شهر|سنه|\d)|معاين\S* قبل|(?:افتح|تفتح|عاين|تعاين)\S* .{0,16}قبل (?:ما )?(?:تدفع|الدفع|الاستلام|تستلم))/;
const flatly = (s: string) => s.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\u064B-\u0652\u0640]/g, "");
export const vows = (v: unknown, asked = "") => VOW.test(flatly(asked)) ? [] : String(v ?? "").split("\n").filter(l => VOW.test(flatly(l)) && !/(?:مفيش|من غير|بلاش|متقول|ماتقول|متكتب|ماتكتب|متوعد|ماتوعد|مش بن|مابن|ممنوع)/.test(flatly(l)));
export const bookish = (v: unknown) => (String(v ?? "").match(/(?<![ء-ي])و?(?:وجدت|وجدنا|لقيتك|يوجد|توجد|لدي|لديك|لدينا|سوف|الذي|التي|الذين|هذا|هذه|ليس|ليست|يمكنك|يمكن|لكنه|لكنها|حيث|بينما|أمامك|لذلك|بالتالي|قد [يت][ء-ي]{2,}|لا [تي][ء-ي]{2,})(?![ء-ي])/g) || []).length;
/** What was found, in words nobody has to check: for when no model wrote it properly. */
export function plainly(items: Pick<Found, "kind" | "name" | "from" | "cost" | "rating">[]): string {
    const of = items.filter(i => i.kind === "post" || i.kind === "rated"), best = of.filter(i => i.rating != null).sort((a, b) => b.rating! - a.rating!)[0], cheap = of.filter(i => i.cost).sort((a, b) => a.cost! - b.cost!)[0];
    if (!best) return "ده اللي لقيته:";
    const say = (i: typeof best) => `**${i.name}**${i.from ? ` من ${i.from}` : ""}${i.cost ? ` بـ ${i.cost} ج` : ""}`;
    return `${of.length === 1 ? "لقيت منتج واحد" : of.length === 2 ? "لقيت منتجين" : `لقيت ${of.length} ${of.length <= 10 ? "منتجات" : "منتج"}`}. ${of.length === 1 ? `${say(best)}، تقييمه ${best.rating}.` : `أعلى تقييم ${say(best)}، ${best.rating} من 100.${cheap && cheap !== best ? ` والأرخص ${say(cheap)}.` : ""}`}`;
}
