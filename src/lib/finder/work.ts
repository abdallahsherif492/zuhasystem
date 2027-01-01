import { admin } from "@/lib/whatsapp/server";
import type { Spend } from "./ask";
import type { Niche, Seen } from "./niches";
import { ownList } from "./own";
import { apart } from "./photos";
import { learnFit, type Decided, type Facts, type Fit, type Offer, type Own, type Rated } from "./rate";

/** What the steps of a run share (run.ts, rival-steps.ts). */

export const HOUR = 3_600_000, DAY = 24 * HOUR;
export type Step = "read" | "own" | "look" | "sort" | "judge" | "cheap" | "shops" | "ads" | "size" | "tell" | "done";
/** A reading of a competitor's ads that this run started: whose, or for which words. */
export interface AdsRun { id: string; rival: string | null; words: string | null; most: number; /** Collected, or given up. */ done?: boolean; /** The page gave nothing, so the ads that say its name are read instead. */ named?: boolean }
export interface Run { id: string; business_id: string; slot: string; step: Step; hops: number; counts: Record<string, number>; errors: string[]; cost: number; started_at: string; ads: AdsRun | null }
export interface Work { run: Run; biz: unknown; spend: Spend; until: number; counts: Record<string, number>; add: (k: string, n?: number) => void; errors: string[] }

export const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };
/** Several at once, until the time is up: what is left waits for the next call. */
export async function each<T>(list: T[], many: number, until: number, work: (x: T) => Promise<void>): Promise<number> {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(many, list.length) }, async () => { while (next < list.length && Date.now() < until) await work(list[next++]); }));
    return Math.max(0, list.length - next);
}
/** A table read whole, a thousand rows at a time. */
export async function pages<T>(ask: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, most = 5000): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; from < most; from += 1000) { const rows = (must(await ask(from, from + 999)) || []) as T[]; out.push(...rows); if (rows.length < 1000) break; }
    return out;
}
export const samePicture = (a: string[], b: string[]) => a.some(x => b.some(y => apart(x, y) <= 5));

export interface Know { own: Own[]; fit: Fit; facts: Facts; past: Decided[]; now: number }
/** What the shop's own numbers say: its products and how they sold, what an order leaves, what the owners took and turned down. */
export async function knowledge(b: string): Promise<Know> {
    const [own, facts, past] = await Promise.all([
        ownList(b),
        admin.rpc("finder_facts", { p_business: b }),
        admin.from("finder_products").select("niche, offers, price, status").eq("business_id", b).in("status", ["try", "made", "no"]).order("status_at", { ascending: false }).limit(300),
    ]);
    const f = (must(facts) || { bands: [] }) as { bands: Facts["bands"]; spend: number | null; incoming: number | null };
    return {
        own, fit: learnFit(own), now: Date.now(),
        // Meta charges 14% VAT on top of what it reports. A shop with no ads yet: the usual 65.
        facts: { bands: f.bands, ad: f.spend && f.incoming && f.incoming >= 100 ? Math.round(f.spend * 1.14 / f.incoming) : 65 },
        past: (past.data || []).map(p => ({ niche: p.niche as Niche, vendor: (p.offers as Offer[])?.[0]?.vendor || "", price: Number(p.price) || null, yes: p.status !== "no" })),
    };
}
export const detailOf = (r: Rated) => ({ parts: r.parts, money: r.money, adds: r.adds, chance: Math.round(r.chance * 100) / 100, base: Math.round(r.base * 100) / 100, reasons: r.reasons, doubts: r.doubts });

// ---------------------------------------------------------------------------
// The owner's rules

export interface Out { why: string; /** The supplier's own words say it too: one look is enough. */ sure: boolean; /** What to check when only one of two looks saw it. */ doubt: string | null }
const GLASS = /زجاج|[اأإق]زاز|بورسل|بورسيل|سيراميك|كريستال|خزف|بايركس|[اأ]وبال|فخار|رخام|glass|porcelain|ceramic|crystal|pyrex/i, BRAND = /ستاربكس|starbucks|\bstanley\b|ستانلي(?!س)|اوالا|أوالا|\bowala\b/i;
const BAN: Record<Exclude<Seen["ban"], "none">, [string, string | null]> = {
    food: ["أكل ومشروبات", null], cosmetics: ["مستحضرات تجميل", null], medical: ["صحي أو طبي", "اتأكد إنه مش جهاز طبي"], liquid: ["سايل ممكن يسرّب", "اتأكد إن مفيهوش سايل يسرّب"],
    weapon: ["سلاح أبيض", null], brand: ["ماركة مقلّدة", "اتأكد إن مفيش عليه ماركة مشهورة"], character: ["شخصيات عليها حقوق", "اتأكد إن مفيش عليه شخصية كرتون مشهورة"],
};
export const NOT_ONE = "مش منتج واحد واضح";
/** A name the supplier's words say and a look at the picture missed. */
export const named = (s: Seen, words: string): Seen => s.ban === "none" && BRAND.test(words.normalize("NFKC")) ? { ...s, ban: "brand" } : s;
/** What the owner never sells, whoever offers it. Null: it goes on. */
export function outBy(s: Seen, words: string): Out | null {
    const said = words.normalize("NFKC"); // «𝐒𝐭𝐚𝐫𝐛𝐮𝐜𝐤𝐬» is Starbucks
    if (!s.product || !s.ar.trim()) return { why: NOT_ONE, /* its words alone may only be too few */ sure: !s.blind, doubt: "البوست فيه أكتر من حاجة: اسأل السعر ده بتاع أنهي فيهم" };
    // «بخاخ زيت زجاج»: what its very name says it is made of is the whole of it, whatever was seen; «حلة بغطاء زجاج» is not.
    const glass = GLASS.test(s.ar) && !/غطا|باب|رف/.test(s.ar);
    if (s.breaks === 2 || (s.breaks === 1 && glass)) return { why: "بيتكسر", sure: glass || GLASS.test(said), doubt: "ممكن يكون فيه إزاز: اسأل المورد" };
    if (s.size === 4) return { why: "كبير على الشحن", sure: false, doubt: "ممكن يطلع كبير على الشحن: اسأل على مقاسه" };
    // A known name on it is not a reason to hide it (the owner sells SMEG's knives): the card says what to mind (rate.ts).
    if (s.ban !== "none" && s.ban !== "brand" && s.ban !== "character") return { why: BAN[s.ban][0], sure: false, doubt: BAN[s.ban][1] };
    return null;
}
