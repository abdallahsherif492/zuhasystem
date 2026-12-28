import type { Facts, Money } from "@/lib/finder/rate";

/**
 * «إطلاق منتج»: one product, from the moment the owner takes it until its test campaign runs. What is here is what the page
 * shows (lib/launch/run.ts moves it on); nothing in it is secret. The order is the owner's own: the price, the pictures
 * and videos they choose, the store's page, our system and the store, then the campaign.
 */

/** A picture, a video that can be used, or a video on TikTok or Instagram: seen there, and used once its owner's file is put in. */
export interface Shot {
    id: string; kind: "photo" | "video" | "link";
    /** Where it is shown from. */ src: string; thumb: string | null; /** Whose it is: the supplier, a factory, «مرفوع». */ from: string; /** The page it was found on. */ page?: string; title?: string; secs?: number | null;
    /** The owner chose it; the first picture chosen is the main one. */ on: boolean;
    /** Our copy, until it has a lasting home and Meta has its own. */ path?: string; /** Its lasting link, that the store's page shows (home.ts), and the video as it was sent. */ hosted?: string; full?: string; /** Meta's id of the video, and the picture it chose for it. */ meta?: string; cover?: string;
    /** What a model that sees said is in it, and what is written on it that is not ours: another shop's name or number, or another language. */ says?: string; mark?: "brand" | "tongue";
}
export type Look = "cream" | "sage" | "blush" | "night";
export type Voice = "she" | "he";
export interface PageText {
    /** The name in the store, without the code. */ title: string; label: string; hook: string; lead: string; cta: string; facts: string[];
    scene: { title: string; text: string }; demo: { title: string; text: string }; steps: { b: string; text: string }[]; captions: string[];
    faq: { q: string; a: string }[]; order: { title: string; text: string }; meta: string; about: string;
}
export interface AdText { angle: string; text: string; title: string }
export type Audience = "class" | "broad";
export interface AdPlan { daily: number; /** «morning»: the next 6:00, so that the first day is a whole one. */ start: "now" | "morning"; audience: Audience; ages: [number, number]; texts: AdText[] }
export interface Check { say: string; ok: boolean; note?: string }
export interface Camp { id: string; set?: string; ads: string[]; /** What it was made of: another text or budget makes another campaign. */ of: string; startAt?: string | null; checks: Check[]; ready: boolean; on: boolean; onAt?: string; /** Read from Meta when asked. */ now?: { spend: number; buys: number; clicks: number; ctr: number; status: string; at: string } | null }
/** What is being done now, one step a call. */
export interface Job { kind: "look" | "page" | "ads" | "store" | "camp"; step: number; say: string; at: string; tries: number; /** The owner's own words for it. */ wish?: string; /** What was wrong with the last try. */ wrong?: { at: string; say: string }[]; draft?: unknown;
    /** Times the free models were busy. */ waits?: number; /** How many times what the second reader doubted was written again. */ again?: number; /** What comes after it by itself. */ then?: "camp" }

export interface Launch {
    /** From «منتجات جديدة». */ productId: string | null; /** The supplier's post. */ link: string | null; vendor: string; picture: string | null;
    name: string; en: string; code: string; cost: number | null; price: number | null; niche: string;
    /** All that is known of it: the supplier's text and what the owner added. No page or ad says more than this. */ facts: string;
    look: Look; voice: Voice;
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
/** The first thing that is not done yet. */
export function stageOf(l: Launch): Stage {
    if (l.camp?.on) return "live";
    if (l.made?.store && !l.made.store.hidden && l.made.system) return "ads";
    if (l.page) return "store";
    if (!l.price || !l.cost || !l.code) return "product";
    return picked(l, "photo").length ? "page" : "media";
}
/** What still stands before each step, in words; none: it can be done. */
export function before(l: Launch, step: "page" | "store" | "camp" | "on"): string[] {
    const out: string[] = [], photos = picked(l, "photo");
    if (step === "page" || step === "store") {
        if (!l.cost) out.push("اكتب تكلفة المنتج");
        if (!l.price) out.push("حط سعر البيع"); else if (l.cost && l.price <= l.cost) out.push("سعر البيع أقل من التكلفة أو قدها");
        if (!photos.length) out.push("اختار صورة واحدة على الأقل");
        if (l.facts.trim().length < 25) out.push("اكتب مواصفات المنتج: الصفحة مابتقولش حاجة مش مكتوبة هنا");
    }
    if (step === "store") { if (!/^[A-Z]{1,4}\d{1,4}$/.test(l.code)) out.push("اكتب كود المنتج، زي CS37"); if (!l.en.trim()) out.push("اكتب اسم المنتج بالإنجليزي"); if (!l.page) out.push("اكتب صفحة البيع الأول"); }
    if (step === "camp") {
        if (!l.made?.store || l.made.store.hidden) out.push("ضيف المنتج للستور الأول");
        if (!l.ad?.texts.length) out.push("اكتب نصوص الإعلان الأول");
        if (!picked(l, "video").length && !photos.length) out.push("اختار فيديو أو صورة للإعلان");
        if (picked(l, "link").some(s => !s.path)) out.push("فيديوهات تيك توك وإنستجرام اللي اخترتها محتاجة تترفع ملف، أو شيل اختيارها");
    }
    if (step === "on" && !l.camp?.ready) out.push("جهّز الكامبين الأول");
    return out;
}
/** What the ads are made of: the videos chosen, or the main picture when there are none. Three at most: 150 a day is not enough for more. */
export const adShots = (l: Pick<Launch, "shots">): Shot[] => { const v = picked(l, "video").slice(0, 3); return v.length ? v : picked(l, "photo").slice(0, 1); };
export const LOOKS: Record<Look, string> = { cream: "كريمي وبني", sage: "أخضر هادي", blush: "وردي فاتح", night: "غامق" };
export const AUDIENCES: Record<Audience, { name: string; note: string }> = {
    class: { name: "متوسط وعالي", note: "بيشتروا أونلاين، وعندهم علامة قدرة شرائية: كمباوند، مدارس خاصة أو دولية، ايكيا وزارا هوم، أو آيفون. حوالي 8 مليون" },
    broad: { name: "كل المدن", note: "ميتا تختار لوحدها من غير فلتر" },
};
export type { Facts, Money };
