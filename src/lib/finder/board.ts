import type { Kit } from "./look";
import type { Niche, Seen } from "./niches";
import type { Facts, Like, Money, Offer, Parts, Section } from "./rate";
import type { FinderSettings } from "./settings";

/** What «منتجات جديدة» shows (api/new-products): the types, and what the page works out by itself. */

export type Status = "new" | "try" | "later" | "no" | "made";
/** What became of a tried product once it is one of ours: its orders since, and 30 days of its ads. */
export interface Trial { incoming: number; waiting: number; confirmed: number; delivered: number; returned: number; cancelled: number; spend: number | null; ad_orders: number | null }
export interface BoardProduct {
    id: string; name: string; en: string; niche: Niche; seen: Seen; photos: string[]; offers: Offer[]; cost: number | null; price: number | null; rating: number; section: Section;
    parts: Parts; adds: number | null; /** Of products like it, the share that sold well here, and the same for all (0–1). */ chance: number; base: number; reasons: string[]; doubts: string[]; like: Like | null; text: string;
    times: number; firstAt: string; lastAt: string;
    status: Status; statusAt: string | null; note: string | null; laterUntil: string | null; steps: string[]; kit: Kit | null; madeProductId: string | null; trial: Trial | null;
}
/** Something we already buy, offered by someone else for less. */
export interface Cheaper { ref: string; name: string; sku: string | null; image: string | null; cost: number; offer: number; vendor: string; url: string; pack: string; at: string; last30: number; also: number }
export interface RunNote { id: string; step: string; counts: Record<string, number>; errors: string[]; startedAt: string; doneAt: string | null }
export interface Channel { username: string; vendor: string; enabled: boolean; readAt: string | null; posts: number; kept: number; taken: number }
export interface Board {
    run: RunNote | null; products: BoardProduct[]; trying: BoardProduct[]; cheaper: Cheaper[]; counts: { later: number; no: number; rest: number };
    /** What was decided today, so a day's decisions come to an end. */ today: { id: string; status: Status }[];
    facts: Facts; settings: FinderSettings; channels: Channel[];
}
/** A post that went no further, and why. */
export interface OutPost { key: string; vendor: string; url: string; name: string; why: string; at: string }

/** Decisions a day: the best few, not a wall of products. */
export const DAILY = 5;
export const SECTIONS: { key: Exclude<Section, "rest">; title: string; hint: string }[] = [
    { key: "win", title: "وينر محتمل", hint: "بيشيل إعلانه، وشبه اللي بيكسب عندك" },
    { key: "think", title: "يستاهل تفكير", hint: "فيه حاجة قوية وحاجة ناقصة" },
    { key: "extra", title: "إضافة للأوردر", hint: "مايشيلش إعلان لوحده، بس بيزوّد مكسب الأوردر اللي هو فيه" },
];
/** The way from «نجرّبه» to an answer, in order. */
export const STEPS: { key: string; title: string; hint: string }[] = [
    { key: "supplier", title: "كلّم المورد", hint: "السعر، والكمية المتاحة، وأقل كمية" },
    { key: "sample", title: "شوف عينة", hint: "الخامة والحجم والتغليف" },
    { key: "photos", title: "صوّره", hint: "فيديو وهو بيشتغل، مش صور بس" },
    { key: "store", title: "ضيفه للمنتجات", hint: "على السيستم والستور" },
    { key: "ad", title: "شغّل إعلان الاختبار", hint: "بالميزانية وقاعدة الوقف اللي هنا" },
];
export const NO_REASONS = ["سعره عالي", "عندنا زيه", "مش من نوعنا", "هيتعبنا في الشحن", "السوق مليان منه"];

export interface Slice { key: "cost" | "ship" | "ad" | "keep"; name: string; v: number }
/** Where the price of a delivered order goes. An add-on rides on an order already paid for: only its own cost comes out of it. */
export const splitOf = (m: Money, addon: boolean): Slice[] => addon
    ? [{ key: "cost", name: "المورد", v: m.cost }, { key: "keep", name: "يفضلك", v: m.margin }]
    : [{ key: "cost", name: "المورد", v: m.cost }, { key: "ship", name: "الشحن والمرتجع", v: m.ship }, { key: "ad", name: "الإعلان", v: m.adEach }, { key: "keep", name: "يفضلك", v: m.keep }];

/** What saving on something we buy is worth a month: what was ordered in 30 days, less what never leaves (about four in ten). */
export const savingOf = (c: Pick<Cheaper, "cost" | "offer" | "last30">) => Math.round((c.cost - c.offer) * c.last30 * 0.6);

/** A test that settles it: four days at about four orders' worth a day; stop at three orders' worth without an order. */
export function testPlan(m: Money): { daily: number; days: number; stopAt: number; keepUnder: number } {
    const worth = Math.max(20, m.incoming);
    return { daily: Math.max(150, Math.round(m.ad * 4 / 50) * 50), days: 4, stopAt: Math.round(worth * 3 / 10) * 10, keepUnder: Math.round(worth * 0.9) };
}
export type Verdict = { word: string; tone: "good" | "warn" | "bad" | "quiet"; line: string };
/** What the test says so far, by the ad cost of an order against what an order of it brings. */
export function verdictOf(t: Trial, m: Money): Verdict {
    const plan = testPlan(m), spend = t.spend || 0, orders = t.ad_orders || 0, cost = orders ? Math.round(spend / orders) : null;
    if (spend < 30) return t.incoming ? { word: "بيبيع من غير إعلان", tone: "good", line: `${t.incoming} أوردر من غير ما تصرف عليه` } : { word: "لسه ماشتغلش", tone: "quiet", line: "مستنيين إعلان الاختبار" };
    if (orders < 1) return spend >= plan.stopAt ? { word: "وقّفه", tone: "bad", line: `صرف ${Math.round(spend)} ج ومجابش ولا أوردر` } : { word: "لسه بدري", tone: "quiet", line: `صرف ${Math.round(spend)} ج، استنى لحد ${plan.stopAt}` };
    if (orders < 6 && spend < plan.daily * plan.days) return { word: "لسه بدري", tone: "quiet", line: `الأوردر بـ ${cost} ج من ${Math.round(orders)} أوردر بس` };
    if (cost! <= plan.keepUnder) return { word: "كمّل", tone: "good", line: `الأوردر بـ ${cost} ج، والمسموح ${plan.keepUnder}` };
    return cost! <= m.incoming * 1.15 ? { word: "على الحد", tone: "warn", line: `الأوردر بـ ${cost} ج، والمسموح ${plan.keepUnder}` } : { word: "وقّفه", tone: "bad", line: `الأوردر بـ ${cost} ج، والمسموح ${plan.keepUnder}` };
}

/** The words for the store's page. */
export const aboutText = (k: Kit) => [k.line, `${k.about} ✨`, k.points.map(p => `🔸 ${p}`).join("\n"), k.uses].filter(Boolean).join("\n\n");
/** The product form, filled: the first Arabic line is what the waybill shows beside the name. */
export const formOf = (p: BoardProduct) => ({
    name: p.kit ? `${p.kit.en} ${p.kit.code}` : p.name, description: [p.name, p.kit ? aboutText(p.kit) : ""].filter(Boolean).join("\n\n"),
    vendor: p.offers[0]?.vendor || "", sku: p.kit?.code || "", price: p.price ? String(p.price) : "", cost: p.cost ? String(p.cost) : "",
});
/** The whole of it as the team writes a new product: name and code, price, cost, supplier, then the words. */
export const sheetText = (p: BoardProduct, k: Kit) => [[`${k.en} ${k.code}`, p.price ? `Price -> ${p.price} EGP` : "", p.cost ? `Cost -> ${p.cost}` : "", `Vendor -> ${p.offers[0]?.vendor || ""}`, k.line].filter(Boolean).join("\n"), `${k.about} ✨`, k.points.map(x => `🔸 ${x}`).join("\n"), k.uses].filter(Boolean).join("\n\n");
