import { NICHES, type Niche, type Seen } from "./niches";

/**
 * The rating of a new product, out of 100, worked out (no model gives it):
 *  - «شبه اللي بيكسب عندك» (32): its visible traits and price against how the shop's own products with the same traits
 *    really sold. Tried on 155 of Zuha's products (Dec 2026), each left out of what it was judged by: of the third rated
 *    highest 41% had sold well, of the lowest third 4%.
 *  - «بيسيب كام» (25): what an incoming order leaves after the shop's own confirmation, delivery, shipping and ad cost.
 *  - «الطلب عليه» (18): who else offers it, how often it comes back, a price cut, the season, what is like it here.
 *  - «شكله» (15): how it looks, how new it is and what a video of it shows, as seen in its pictures. On 176 of our own (Jan
 *    2027) this did not tell winners from the rest: it is small, and it is here because the owners choose by it.
 *  - «ذوقك» (10): what the owners took and turned down before.
 * Pure: run.ts reads and saves, the page only shows.
 */

export interface Sold { best: number; net: number | null; done: number; last30: number }
export interface Own { ref: string; productId: string | null; name: string; skus: string[]; image: string | null; price: number | null; cost: number | null; seen: Seen | null; print: string | null; sold: Sold | null; active: boolean }
export interface Band { band: number; n: number; confirm: number | null; deliver: number | null; ship_out: number | null; ship_back: number | null }
export interface Facts { bands: Band[]; /** What an incoming order costs in ads, VAT in. */ ad: number }
export interface Offer { vendor: string; url: string; cost: number | null; was: number | null; pack: string; at: string }
export interface Money {
    price: number; cost: number; margin: number;
    /** An incoming order, before ads: the most an order may cost in ads. */ incoming: number; /** What an order at this price usually costs in ads. */ ad: number; /** After it. */ left: number;
    /** The same on an order that was delivered, where the parts add up to its price: shipping, what came back and packing; its ads; what stays. */
    ship: number; adEach: number; keep: number;
}
export interface Parts { fit: number; money: number; demand: number; /** How it looks: not in what was rated before Jan 2027. */ look?: number; taste: number }
export type Section = "win" | "think" | "extra" | "rest";
export interface Like { ref: string; name: string; sku: string | null; image: string | null; price: number | null; best: number; net: number | null }
export interface Decided { niche: Niche; vendor: string; price: number | null; yes: boolean }

const EDGES = [0, 250, 400, 600, 800, 1000], PACKING = 6.6, STEP = 25;
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const line = (x: number, points: [number, number][]) => {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) if (x <= points[i][0]) { const [x0, y0] = points[i - 1], [x1, y1] = points[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
    return points.at(-1)![1];
};
/** An order's ad cost grows with its price: over 30 days of Zuha's ads, 62 EGP under 250, 71 at 250–600, 82 at 600–800, 139 above 1,000. */
export const adAt = (price: number, facts: Facts) => facts.ad * line(price, [[200, 0.9], [400, 1], [600, 1.05], [800, 1.15], [1000, 1.35], [1500, 2], [2500, 3]]);
export const egp = (x: number) => Math.round(x).toLocaleString("en-US");

// ---------------------------------------------------------------------------
// Money

/** What an order of this price leaves, by how orders of that size really end here. A size with few orders leans on the whole. */
export function moneyOf(price: number, cost: number, facts: Facts): Money {
    const all = facts.bands.filter(b => b.confirm != null && b.deliver != null), n = all.reduce((s, b) => s + b.n, 0) || 1;
    const mean = (k: "confirm" | "deliver" | "ship_out" | "ship_back", fallback: number) => all.length ? all.reduce((s, b) => s + (b[k] ?? fallback) * b.n, 0) / n : fallback;
    const b = all.find(x => x.band === EDGES.filter(e => price >= e).length), w = b ? b.n / (b.n + 150) : 0;
    const of = (k: "confirm" | "deliver" | "ship_out" | "ship_back", fallback: number) => w * (b?.[k] ?? fallback) + (1 - w) * mean(k, fallback);
    const confirm = of("confirm", 0.66), deliver = of("deliver", 0.77), out = of("ship_out", 8), back = of("ship_back", 75);
    const incoming = confirm * (deliver * (price - cost - out) - (1 - deliver) * back - PACKING), ad = adAt(price, facts);
    const ship = Math.round(out + ((1 - deliver) * back + PACKING) / deliver), adEach = Math.round(ad / (confirm * deliver));
    return { price, cost, margin: price - cost, incoming: Math.round(incoming), ad: Math.round(ad), left: Math.round(incoming - ad), ship, adEach, keep: price - cost - ship - adEach };
}

const round = (x: number) => Math.round(x / STEP) * STEP;
/** How the shop prices what it buys at about this cost (the middle of its nearest products), as a multiple. */
export function markupOf(cost: number, own: Own[]): number {
    const priced = own.filter(o => o.price && o.cost && o.price > o.cost && (o.sold?.best || 0) >= 5).map(o => ({ d: Math.abs(Math.log(o.cost! / cost)), m: o.price! / o.cost! })).sort((a, b) => a.d - b.d).slice(0, 15).map(x => x.m).sort((a, b) => a - b);
    const usual = cost < 100 ? 2.1 : cost < 200 ? 1.75 : cost < 400 ? 1.5 : 1.4;
    return priced.length >= 8 ? clamp(priced[priced.length >> 1], 1.25, 3) : usual;
}
/** The price to sell at: the shop's own markup, raised a little when that is what lets it carry an ad. */
export function priceOf(cost: number, own: Own[], facts: Facts): Money {
    const usual = Math.max(round(cost * markupOf(cost, own)), round(cost + 50));
    for (let p = usual; p <= usual * 1.2; p += STEP) { const m = moneyOf(p, cost, facts); if (m.left >= 15) return m; }
    return moneyOf(usual, cost, facts);
}

// ---------------------------------------------------------------------------
// Like what sells here

export const WON = (s: Sold | null) => !!s && s.best >= 20 && (s.net ?? -1) >= 50;
type Traits = { seen: Seen; price: number; cost: number };
const over = (x: number, cuts: number[]) => cuts.filter(c => x >= c).length;
const TRAITS: Record<string, (t: Traits) => string> = {
    margin: t => String(over(t.price - t.cost, [100, 200])), price: t => String(over(t.price, [150, 250, 600, 1000])), problem: t => String(Math.min(2, t.seen.problem)),
    electric: t => String(t.seen.electric), breaks: t => String(t.seen.breaks > 0), choice: t => String(t.seen.choice),
};
export interface Fit { base: number; odds: Record<string, number>; seen: number; niches: Partial<Record<Niche, { n: number; won: number }>> }
const logit = (p: number) => Math.log(p / (1 - p));

/** How much more (or less) often each trait is found among the shop's winners; pulled towards «no difference» when few products have it. */
export function learnFit(own: Own[]): Fit {
    const list = own.filter(o => o.seen?.product !== false && o.seen && o.price && o.cost && o.price > o.cost && o.sold && o.sold.best > 0).map(o => ({ t: { seen: o.seen!, price: o.price!, cost: o.cost! }, won: WON(o.sold) }));
    const winners = list.filter(x => x.won).length, base = list.length >= 40 ? clamp(winners / list.length, 0.08, 0.5) : 0.2, odds: Record<string, number> = {}, niches: Fit["niches"] = {};
    for (const o of own) if (o.seen && o.sold && o.sold.best > 0) { const x = niches[o.seen.niche] ??= { n: 0, won: 0 }; x.n++; if (WON(o.sold)) x.won++; }
    if (list.length >= 40) for (const [name, of] of Object.entries(TRAITS)) for (const v of new Set(list.map(x => of(x.t)))) {
        const same = list.filter(x => of(x.t) === v), p = (same.filter(x => x.won).length + 6 * base) / (same.length + 6);
        odds[`${name}:${v}`] = logit(p) - logit(base);
    }
    return { base, odds, seen: list.length, niches };
}
/** Of ten such products, how many would sell well here (0–1). An add-on is not judged by its price: the order is there already. */
export function chance(t: Traits, fit: Fit, addon = false): number {
    const l = logit(fit.base) + 0.7 * Object.entries(TRAITS).filter(([name]) => !addon || (name !== "margin" && name !== "price")).reduce((s, [name, of]) => s + (fit.odds[`${name}:${of(t)}`] || 0), 0);
    return 1 / (1 + Math.exp(-l));
}

// ---------------------------------------------------------------------------
// Demand and season

/** Days to the first of the next Ramadan (0 inside it). */
export function daysToRamadan(now: number): number {
    const f = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { month: "numeric", timeZone: "Africa/Cairo" });
    for (let d = 0; d < 360; d++) if (/^9\b/.test(f.format(now + d * 86_400_000))) return d;
    return 360;
}
function season(seen: Seen, now: number): { points: number; text: string } | null {
    const m = Number(new Intl.DateTimeFormat("en", { month: "numeric", timeZone: "Africa/Cairo" }).format(now));
    if (seen.season === "ramadan" || seen.niche === "ramadan") { const d = daysToRamadan(now); return d <= 75 && d > 3 ? { points: 6, text: `موسمه رمضان، وفاضل ${d} يوم` } : { points: -8, text: d <= 3 ? "رمضان بدأ خلاص" : "موسمه رمضان، ولسه بدري" }; }
    if (seen.season === "summer") return m >= 4 && m <= 7 ? { points: 5, text: "موسمه دلوقتي (الصيف)" } : m >= 10 || m <= 1 ? { points: -4, text: "موسمه الصيف" } : null;
    if (seen.season === "winter") return m >= 10 || m === 12 || m === 1 ? { points: 4, text: "موسمه دلوقتي (الشتا)" } : m >= 3 && m <= 8 ? { points: -4, text: "موسمه الشتا" } : null;
    if (seen.season === "school") return m === 8 || m === 9 ? { points: 5, text: "موسم المدارس" } : null;
    return null;
}

/** What the owners took and turned down, by kind, supplier and price: −5 to +5. Says nothing before eight decisions. */
export function tasteOf(x: { niche: Niche; vendor: string; price: number | null }, past: Decided[]): number {
    if (past.length < 8) return 0;
    const lean = (same: Decided[]) => { const yes = same.filter(d => d.yes).length; return (2 * yes - same.length) / (same.length + 4); };
    const all = lean(past), size = (p: number | null) => over(p || 0, [250, 500, 800]);
    const score = 6 * (lean(past.filter(d => d.niche === x.niche)) - all) + 3 * (lean(past.filter(d => size(d.price) === size(x.price))) - all) + 2 * (lean(past.filter(d => d.vendor === x.vendor)) - all);
    return clamp(Math.round(score), -5, 5);
}

// ---------------------------------------------------------------------------
// How it looks

/** Out of 15. What was only read, or read before looks were asked for, counts as ordinary. */
export const looksOf = (s: Seen) => clamp([0, 3, 7, 10][s.look ?? 1] + [0, 1, 3, 4][s.wow] + [0, 0, 1, 3][s.demo], 0, 15);
/** Worth the owners' eyes whatever the numbers say: striking, or pretty and not seen everywhere. */
export const striking = (s: Seen) => !s.blind && ((s.look ?? 0) >= 3 || (s.look === 2 && s.wow >= 2));

// ---------------------------------------------------------------------------
// All of it

export interface Rated { rating: number; section: Section; parts: Parts; money: Money | null; /** What it adds to an order that carries it anyway. */ adds: number | null; chance: number; /** The same for any product of the shop. */ base: number; reasons: string[]; doubts: string[] }

export function rate(x: { seen: Seen; offers: Offer[]; times: number; coverOnly: boolean; like: Like | null; /** What one look could not settle (work.ts, outBy). */ doubt?: string | null }, k: { own: Own[]; fit: Fit; facts: Facts; past: Decided[]; now: number }): Rated {
    const { seen, offers } = x, costs = offers.filter(o => o.cost).map(o => o.cost!), cost = costs.length ? Math.min(...costs) : null;
    const money = cost ? priceOf(cost, k.own, k.facts) : null, best: [number, string][] = [], doubts: string[] = x.doubt ? [x.doubt] : [];
    // Too cheap to pay for its own ad, but the order it joins is paid for: an add-on, judged as one.
    const addon = !!money && money.left < -5 && money.margin >= 35 && money.price <= 350 && seen.size <= 2 && !seen.choice;
    const adds = money ? Math.round(moneyOf(450, 450 - money.margin, k.facts).incoming - moneyOf(450, 450, k.facts).incoming) : null;

    // Like what sells here.
    const p = chance({ seen, price: money?.price ?? 400, cost: money?.cost ?? 250 }, k.fit, addon), fit = 32 * clamp(p / 0.45, 0, 1);
    const niche = k.fit.niches[seen.niche];
    if (niche && niche.n >= 6 && niche.won / niche.n >= 0.25) best.push([18, `${niche.won} من ${niche.n} منتجات عندك في «${NICHES[seen.niche]}» كسبوا`]);
    if (seen.problem >= 2) best.push([12 + 6 * (seen.problem - 2) + 3 * seen.demo, seen.demo >= 3 ? "بيحل مشكلة يومية، وبيبان في فيديو قبل وبعد" : "بيحل مشكلة يومية"]);
    else if (seen.demo >= 3) best.push([12, "شكله وهو بيشتغل يوقّف في الإعلان"]);
    if (seen.wow >= 3) best.push([14, "معظم الناس ماشافتوش قبل كده"]);
    if (striking(seen)) best.push([(seen.look ?? 0) >= 3 ? 20 : 13, (seen.look ?? 0) >= 3 ? "شكله ملفت جداً" : "شكله حلو ومش منتشر"]);

    // What it leaves.
    const earns = 25 / 30 * (addon ? line(adds!, [[10, 4], [40, 16], [90, 30]]) : money ? line(money.left, [[-40, 0], [0, 12], [30, 21], [80, 30]]) : 12);
    if (money && !addon && money.left >= 25) best.push([10, "مكسبه يستحمل الإعلان براحة"]);
    if (!money) doubts.push("السعر مش مكتوب في البوست: اسأل المورد الأول");
    else if (addon) doubts.push(`لوحده مايشيلش إعلان: الأوردر المتسلّم بيفضل منه ${egp(money.margin - money.ship)} ج، وإعلانه بـ ${egp(money.adEach)}`);
    else if (money.left < 0) doubts.push(`المكسب على القد: الأوردر المتسلّم بيفضل منه ${egp(money.margin - money.ship)} ج، وإعلانه بـ ${egp(money.adEach)}`);

    // Demand.
    let demand = 4;
    const vendors = new Set(offers.map(o => o.vendor)), cut = offers.filter(o => o.was && o.cost && o.was > o.cost * 1.12).sort((a, b) => a.cost! - b.cost!)[0], top = costs.length > 1 ? Math.max(...costs) : 0;
    if (vendors.size > 1) { demand += vendors.size > 2 ? 7 : 5; best.push([15, `${vendors.size === 2 ? "موردين" : `${vendors.size} موردين`} بيبيعوه${top > cost! * 1.03 ? `، والفرق بينهم ${egp(top - cost!)} ج` : " بنفس السعر"}`]); }
    if (x.times >= 2) { demand += Math.min(5, 2 + x.times); best.push([11, `المورد رجّعه ${x.times} مرات في كام يوم: بيخلص`]); }
    if (cut) { demand += 4; best.push([13, `عليه عرض: كان ${egp(cut.was!)} وبقى ${egp(cut.cost!)}`]); }
    const s = season(seen, k.now);
    if (s) { demand += s.points; if (s.points > 0) best.push([16, s.text]); else doubts.push(s.text); }
    if (x.like) {
        const tag = x.like.sku || x.like.name.slice(0, 40), won = x.like.best >= 20 && (x.like.net ?? -1) >= 50;
        if (won) { demand += 6; best.push([17, `من نوع ${tag} اللي باع ${x.like.best} أوردر في أحسن شهر`]); }
        else if (x.like.best >= 3) demand -= 3;
        // The same customer sees both prices.
        if (money && !addon && x.like.price && x.like.price < money.price * 0.8) { demand -= 5; doubts.push(`عندك من نوعه (${tag}) بـ ${egp(x.like.price)} ج بس`); }
        else doubts.push(won ? `ممكن ياخد من مبيعات ${tag} عندك` : x.like.best >= 3 ? `عندك من نوعه (${tag}) وأحسن شهر ليه كان ${x.like.best} أوردر` : `عندك من نوعه بشكل تاني (${tag})`);
    }
    demand = clamp(demand, 0, 20) * 0.9;

    // Doubts that are seen in the product itself.
    if (seen.breaks === 1) doubts.push("فيه جزء بيتكسر");
    if (seen.electric) doubts.push("كهربا: اختبر عينة قبل ما تشتري كمية");
    if (seen.choice) doubts.push("محتاج العميل يختار مقاس أو لون");
    if (seen.size === 3) doubts.push("حجمه كبير شوية في الشحن");
    if (seen.ban === "brand" || seen.ban === "character") doubts.unshift(seen.ban === "brand" ? "عليه اسم ماركة: لو مش أصلي، فيسبوك ممكن يقفل إعلانه" : "عليه شخصية معروفة: فيسبوك ممكن يقفل إعلانه");
    if (seen.blind) doubts.unshift("لسه ماتشافتش صورته: تقييمه من الكلام بس، وهيتراجع في البحث الجاي");
    if (x.coverOnly) doubts.push("صورته من فيديو المورد: محتاج تصوير");

    const taste = 5 + tasteOf({ niche: seen.niche, vendor: offers[0]?.vendor || "", price: money?.price ?? null }, k.past);
    if (taste >= 8) best.push([14, "من النوع اللي بتوافق عليه"]);
    const parts: Parts = { fit: Math.round(fit), money: Math.round(earns), demand: Math.round(demand), look: looksOf(seen), taste };
    const rating = clamp(parts.fit + parts.money + parts.demand + parts.look! + parts.taste - (seen.breaks === 1 ? 4 : 0) - (seen.size === 3 ? 3 : 0) - (x.coverOnly ? 1 : 0) - (seen.ban === "brand" || seen.ban === "character" ? 3 : 0), 0, 99);
    // What looks good is shown a little sooner: a few words in a post say less than its picture.
    const nice = (seen.look ?? 0) >= 2 && !seen.blind ? NICE : 0, section: Section = addon ? rating >= EXTRA - nice ? "extra" : "rest" : rating >= WIN && !!money && money.left >= 5 ? "win" : rating >= THINK - nice || (striking(seen) && rating >= THINK - 2 * NICE) ? "think" : "rest";
    return { rating, section, parts, money, adds: addon ? adds : null, chance: p, base: k.fit.base, reasons: best.sort((a, b) => b[0] - a[0]).map(b => b[1]).slice(0, 4), doubts: doubts.slice(0, 4) };
}
/** The marks of the page's sections, set on 156 products of three days whose pictures were looked at (1 January 2027). */
export const WIN = 60, THINK = 50, EXTRA = 46, NICE = 6;
