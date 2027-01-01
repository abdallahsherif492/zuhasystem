import type { Facts, Money } from "@/lib/finder/rate";

/**
 * «إطلاق منتج»: one product, from the moment the owner takes it until its test campaign runs. What is here is what the page
 * shows (lib/launch/run.ts moves it on); nothing in it is secret. The order is the owner's own: the price, the pictures
 * and videos they choose, the store's page, our system and the store, then the campaign.
 */

/** A picture, a video that can be used, or a video on TikTok or Instagram: once chosen its file is brought by itself (films.ts), and it becomes a video like the others. */
export interface Shot {
    id: string; kind: "photo" | "video" | "link";
    /** Where it is shown from. */ src: string; thumb: string | null; /** Whose it is: the supplier, a factory, «مرفوع». */ from: string; /** The page it was found on. */ page?: string; title?: string; secs?: number | null;
    /** The owner chose it; the first picture chosen is the main one. */ on: boolean;
    /** Our copy, until it has a lasting home and Meta has its own. */ path?: string; /** Its lasting link, that the store's page shows (home.ts), and the video as it was sent. */ hosted?: string; full?: string; /** Meta's id of the video, and the picture it chose for it. */ meta?: string; cover?: string;
    /** What a model that sees said is in it, and what is written on it that is not ours: another shop's name or number, or another language. */ says?: string; mark?: "brand" | "tongue"; /** Its middle and end were looked at too, not only its first frame. */ whole?: boolean; /** A thing on white, that can stand on a ground of ours. */ plain?: boolean;
    /** Its file is being brought from TikTok or Instagram since then, or could not be: why. */ pull?: { at: string; no?: string };
}
export type Look = "cream" | "sage" | "blush" | "night" | "brick" | "coral" | "lemon" | "olive" | "mint" | "sea" | "sky" | "lilac" | "berry" | "mono" | "royal" | "wine" | "forest";
/** The page's design (designs.ts). «calm» is the first one, and what a launch made before there were others wears. */
export type Theme = "calm" | "bold" | "afish" | "story" | "tiles" | "catalog" | "soft" | "luxe" | "window";
export type Voice = "she" | "he";
export interface PageText {
    /** The name in the store, without the code. */ title: string; label: string; hook: string; lead: string; cta: string; facts: string[];
    scene: { title: string; text: string }; demo: { title: string; text: string }; steps: { b: string; text: string }[]; captions: string[];
    faq: { q: string; a: string }[]; order: { title: string; text: string }; meta: string; about: string;
}
export interface AdText { angle: string; text: string; title: string }
export type Audience = "class" | "broad" | "auto" | "shoppers" | "home" | "brides" | "mothers" | "alike" | "again" | "own";
/** Where the ad sends people: the product's page, or a chat with the shop. */
export type Goal = "site" | "chat";
/** Which chats: all three, Meta's own two (Messenger and Instagram), or WhatsApp alone. */
export type Via = "all" | "meta" | "whatsapp";
export type Spots = "auto" | "reels" | "facebook" | "instagram";
export interface Like { id: string; name: string }
/** Who sees it, beyond the kind of audience and the ages. What is left out is as it always was: a campaign made before these is not made again. */
export interface Aim {
    gender?: "all" | "she" | "he"; /** Governorates it is not shown in (governs.ts, Meta's own keys). */ no?: string[]; /** Villages too, not only the cities. */ land?: boolean; /** Interests the owner looked up; for «own» they are the audience, for the rest they narrow it. */ likes?: Like[];
    /** Whoever bought in the last six months is left out. */ fresh?: boolean; spots?: Spots; /** iPhones only. */ ios?: boolean;
}
export interface AdPlan extends Aim { daily: number; /** «morning»: the next 6:00, so that the first day is a whole one. */ start: "now" | "morning"; audience: Audience; ages: [number, number]; texts: AdText[]; goal?: Goal; /** What its texts were written for: a page is not a chat. */ wrote?: Goal; via?: Via; /** The WhatsApp number the chats come to, with its country code. */ number?: string }
export interface Check { say: string; ok: boolean; note?: string }
export interface Camp { id: string; set?: string; ads: string[]; /** What it was made of: another text or budget makes another campaign. */ of: string; startAt?: string | null; checks: Check[]; ready: boolean; on: boolean; onAt?: string; /** The campaign was there before: only these ads are ours, put beside the ones in it; `old`: the ad they replace, stopped when they are turned on. */ into?: { name: string; old?: string }; /** Read from Meta when asked. */ now?: { spend: number; buys: number; chats?: number; clicks: number; ctr: number; status: string; at: string } | null }
/** What is being done now, one step a call. */
export interface Job { kind: "look" | "page" | "ads" | "store" | "camp"; step: number; say: string; at: string; tries: number; /** The owner's own words for it. */ wish?: string; /** What was wrong with the last try. */ wrong?: { at: string; say: string }[]; draft?: unknown;
    /** Times the free models were busy. */ waits?: number; /** How many times what the second reader doubted was written again. */ again?: number; /** What comes after it by itself. */ then?: "camp" }

export interface Launch {
    /** From «منتجات جديدة». */ productId: string | null; /** We sell it already: its page and its store stay as they are, and only its ads are made here. */ ours?: boolean; /** Its new ads go into this campaign of ours instead of a new one. */ into?: { campaign: string; set: string; name: string; chat: boolean; old?: string; oldName?: string }; /** The supplier's post. */ link: string | null; vendor: string; picture: string | null;
    /** One of ours whose own page in the store is changed (redo.ts): how it was made, what is wrong on it, and the page as it was before the first change, packed. `up`: ours is there now. */ redo?: { kind: string; bad: string[]; kept?: string; up?: boolean; /** Its own lines were changed. */ said?: boolean; /** Lines written again on the owner's word, that wait for their press to go to the store. */ draft?: { at: string; was: string; text: string }[] };
    name: string; en: string; code: string; cost: number | null; price: number | null; niche: string;
    /** All that is known of it: the supplier's text and what the owner added. No page or ad says more than this. */ facts: string;
    look: Look; voice: Voice; theme?: Theme;
    shots: Shot[]; looked: boolean;
    page: PageText | null; ad: AdPlan | null;
    made: { system?: string; /** The draft on Shopify that holds its pictures. */ home?: string; store?: { id: string; slug: string; url: string; shelf?: string | null; hidden: boolean; /** What its page was made of. */ of: string; checks?: Check[] } } | null; camp: Camp | null;
    job: Job | null; fault: string | null;
}
export interface LaunchView extends Launch { id: string; rev: number; chatId: string | null; at: string; closed: boolean; /** To work the profit out as the price is typed. */ sums: Facts | null; working: boolean; /** Words neither the shop nor the product ever used: worth a look. */ odd: string[]; /** Something changed after it went up. */ stale: { store: boolean; camp: boolean } }
export interface LaunchLine { id: string; name: string; code: string; stage: Stage; at: string; picture: string | null }

export type Stage = "product" | "media" | "page" | "store" | "ads" | "live";
export const STAGES: { key: Stage; name: string }[] = [
    { key: "product", name: "المنتج والسعر" }, { key: "media", name: "الصور والفيديوهات" }, { key: "page", name: "صفحة البيع" }, { key: "store", name: "السيستم والستور" }, { key: "ads", name: "كامبين الاختبار" },
];
export const picked = (l: Pick<Launch, "shots">, kind?: Shot["kind"]) => l.shots.filter(s => s.on && (!kind || s.kind === kind));
/** The videos chosen, those whose file is still on its way included. */
export const filmsOf = (l: Pick<Launch, "shots">) => l.shots.filter(s => s.on && (s.kind === "video" || s.kind === "link" && !s.pull?.no));
export const isChat = (l: Pick<Launch, "ad" | "into">) => l.into ? l.into.chat : l.ad?.goal === "chat";
/** The first thing that is not done yet. */
export function stageOf(l: Launch): Stage {
    if (l.camp?.on) return "live";
    if (l.redo) return l.redo.up ? "ads" : l.page ? "store" : "product";
    if (l.ours) return !l.price || !l.cost ? "product" : filmsOf(l).length || picked(l, "photo").length ? "ads" : "media";
    if (l.made?.store && !l.made.store.hidden && l.made.system) return "ads";
    if (l.page) return "store";
    if (!l.price || !l.cost || !l.code) return "product";
    return picked(l, "photo").length ? "page" : "media";
}
/** What still stands before each step, in words; none: it can be done. */
export function before(l: Launch, step: "page" | "store" | "camp" | "on"): string[] {
    const out: string[] = [], photos = picked(l, "photo");
    if (step === "page" || step === "store") {
        // Its price is the store's own, and is not touched.
        if (!l.redo) { if (!l.cost) out.push("اكتب تكلفة المنتج"); if (!l.price) out.push("حط سعر البيع"); else if (l.cost && l.price <= l.cost) out.push("سعر البيع أقل من التكلفة أو قدها"); }
        if (!photos.length) out.push("اختار صورة واحدة على الأقل");
        if (l.facts.trim().length < 25) out.push("اكتب مواصفات المنتج: الصفحة مابتقولش حاجة مش مكتوبة هنا");
    }
    if (step === "store" && l.redo) { if (!l.page) out.push("اكتب صفحة البيع الأول"); }
    else if (step === "store") { if (!/^[A-Z]{1,4}\d{1,4}$/.test(l.code)) out.push("اكتب كود المنتج، زي CS37"); if (!l.en.trim()) out.push("اكتب اسم المنتج بالإنجليزي"); if (!l.page) out.push("اكتب صفحة البيع الأول"); }
    if (step === "camp") {
        // A chat needs no page: the price is told in it.
        if (isChat(l)) { if (!l.price) out.push("حط سعر البيع: هو الرد على «بكام؟»"); if (!l.code) out.push("اكتب كود المنتج"); if (!l.into && l.ad?.via !== "meta" && !l.ad?.number) out.push("اختار رقم الواتساب اللي الرسايل هتيجي عليه، أو خليها ميتا بس"); }
        else if (!l.made?.store || l.made.store.hidden) out.push(l.ours ? "المنتج مالوش صفحة ظاهرة في الستور بالكود ده. اختار إعلان رسايل" : "ضيف المنتج للستور الأول");
        if (!l.ad?.texts.length) out.push("اكتب نصوص الإعلان الأول");
        if (!filmsOf(l).length && !photos.length) out.push("اختار فيديو أو صورة للإعلان");
        if (picked(l, "link").some(s => s.pull?.no)) out.push("فيه فيديو اخترته ماتسحبش من مكانه. ارفعه ملف، أو شيل اختياره");
        if (l.ad?.audience === "own" && !l.ad.likes?.length && !l.into) out.push("اختار اهتمام واحد على الأقل للجمهور");
    }
    if (step === "on" && !l.camp?.ready) out.push("جهّز الكامبين الأول");
    return out;
}
/** What the ads are made of: the videos chosen, or the main picture when there are none. Three at most: 150 a day is not enough for more. */
export const adShots = (l: Pick<Launch, "shots">): Shot[] => { const v = filmsOf(l).slice(0, 3); return v.length ? v : picked(l, "photo").slice(0, 1); };
export const LOOKS: Record<Look, string> = {
    cream: "كريمي وبني", sage: "أخضر هادي", blush: "وردي فاتح", lemon: "أصفر ليموني", coral: "مرجاني", brick: "طوبي", olive: "زيتوني", mint: "نعناعي", sea: "بحري", sky: "سماوي", lilac: "لافندر", berry: "توتي", mono: "أبيض وأسود",
    night: "بني غامق ودهبي", royal: "كحلي ودهبي", wine: "نبيتي ودهبي", forest: "أخضر ملكي ودهبي",
};
export const THEMES: Record<Theme, { name: string; note: string }> = {
    bold: { name: "عريض", note: "كلام كبير أوي وقصّات مايلة، زي ملصق الشارع" }, story: { name: "ستوري", note: "بيبدأ بالفيديو بطول الشاشة. لأي منتج ليه فيديو حلو" }, tiles: { name: "مربعات", note: "كل معلومة في مربع لوحدها. للمنتج اللي له صور كتير" },
    catalog: { name: "كتالوج", note: "صورة كبيرة عليها تيكت، زي كتالوجات البيت" }, window: { name: "فاترينة", note: "واجهة محل بمظلة ورف. الصورة اللي خلفيتها بيضا بتطلع فيه أحلى" }, soft: { name: "ناعم", note: "أقواس ودواير. للبنات والأطفال والهدايا" },
    luxe: { name: "فخم", note: "غامق وخطوط رفيعة. للتقديمات والديكور" }, afish: { name: "أفيش", note: "أفيش سينما مصري قديم. لمنتج خفيف الدم" }, calm: { name: "هادي", note: "التصميم الأول، بسيط ومن غير زخرفة" },
};
export const AUDIENCES: Record<Audience, { name: string; note: string }> = {
    class: { name: "متوسط وعالي", note: "بيشتروا أونلاين، وعندهم علامة قدرة شرائية: كمباوند، مدارس خاصة أو دولية، ايكيا وزارا هوم، أو آيفون. حوالي 8 مليون" },
    broad: { name: "الكل", note: "من غير فلتر. ميتا بتختار من كل المدن" },
    auto: { name: "ميتا الذكي", note: "السن والنوع بيبقوا اقتراح، وميتا بتطلع برّه لو لقت ناس بتشتري. أحسن كامبيناتك القديمة شغالة كده" },
    shoppers: { name: "بيشتروا أونلاين", note: "ضغطوا «تسوق الآن» في آخر أسبوع. حوالي 13 مليون" },
    home: { name: "محبين البيت", note: "بيشتروا أونلاين، ومهتمين بأدوات المطبخ والأثاث المودرن. حوالي 8 مليون" },
    brides: { name: "عرايس وجواز جديد", note: "بيشتروا أونلاين، ومخطوبين أو متجوزين جديد أو مهتمين بحاجات العروسة. حوالي 6 مليون" },
    mothers: { name: "أمهات", note: "ستات بيشتروا أونلاين، وعندهم أولاد أو مهتمين بالأمومة. حوالي 4 مليون" },
    alike: { name: "شبه اللي اشتروا", note: "أقرب 1% في مصر للناس اللي اشترت منك. جمهور صغير: حوالي نص مليون" },
    again: { name: "دخلوا ومشتروش", note: "فتحوا منتج عندك آخر 30 يوم ومطلبوش. جمهور صغير، ميزانيته تبقى قليلة" },
    own: { name: "اختياري", note: "بيشتروا أونلاين، ومهتمين باللي تختاره انت" },
};
export const SPOTS: Record<Spots, string> = { auto: "كل الأماكن", reels: "ريلز وستوري بس", facebook: "فيسبوك بس", instagram: "إنستجرام بس" };
export const VIAS: Record<Via, { name: string; note: string }> = { all: { name: "الاتنين", note: "العميل يختار: ماسنجر أو إنستجرام أو واتساب" }, meta: { name: "ميتا", note: "ماسنجر ورسايل إنستجرام" }, whatsapp: { name: "واتساب", note: "بيفتح شات واتساب على الرقم اللي تختاره" } };
/** Whatever was set beyond the first four things: empty when nothing was, so that an older campaign still reads as made of the same. */
export function aimSign(p: AdPlan | null | undefined): unknown[] {
    if (!p) return [];
    const chat = p.goal === "chat", o = { g: p.gender && p.gender !== "all" ? p.gender : 0, n: p.no?.length ? [...p.no].sort() : 0, l: p.land ? 1 : 0, k: p.likes?.length ? p.likes.map(x => x.id).sort() : 0, f: p.fresh ? 1 : 0, s: p.spots && p.spots !== "auto" ? p.spots : 0, i: p.ios ? 1 : 0, c: chat ? [p.via || "all", p.via === "meta" ? "" : p.number || ""] : 0 };
    return Object.values(o).some(Boolean) ? [o] : [];
}
export type { Facts, Money };
