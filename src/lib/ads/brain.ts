import { DAY, HISTORY_DAYS, makeOdds, type AdOrder, type Costs, type Worth } from "@/lib/ads/odds";
import { addDays, creditOrders, daysBetween, type CampaignDays, type Credit } from "@/lib/ads/credit";
import { CUT_STEP, STYLES, estimate, gainOf, verdictOf, type Around, type DayLine, type Estimate, type StyleKey, type Verdict } from "@/lib/ads/judge";
import { holdOf, planMoves, type Autopilot, type Hold, type Holder, type Move, type Stay } from "@/lib/ads/moves";

/**
 * The Ads page's brain. From the store's orders and Meta's numbers it works
 * out what each campaign and product earns, what will happen to it next week,
 * and what to change; and tests itself on the weeks just gone. Pure: the
 * server runs it (brain-server.ts) and saves the answer, the page reads it.
 *
 * - An order is worth its margin × its chance of being delivered, less what a
 *   return costs (odds.ts). Profit here is that, less the ads with VAT: before
 *   salaries, rent and the other running costs.
 * - Every order is counted once, for one campaign or for none (credit.ts), so
 *   the campaigns, plus the orders of no ad, add up to the store.
 * - A verdict always looks at the same stretch of full days, today left out,
 *   recent ones weighing more (judge.ts). Choosing 7 or 30 days on the page
 *   changes the sums shown, never the verdict.
 */

export const BRAIN_VERSION = 2;

// ------------------------------------------------------------------ what it takes

export interface MetaDay {
    /** As Meta reports it, before VAT. */
    spend: number; impressions: number; reach: number; clicks: number; landing: number; carts: number; checkouts: number; purchases: number; conversations: number;
}
export interface AdInput { id: string; name: string; active: boolean; spend: number; impressions: number; clicks: number; purchases: number; conversations: number }
export interface CampaignInput {
    id: string; name: string;
    /** The one product it sells; null for a catalog, or ads of several products. */
    product: string | null;
    /** Asks for messages, not purchases. */
    chat: boolean;
    active: boolean; created: string | null;
    holders: Holder[];
    days: Map<string, MetaDay>;
    /** Its ads over the last 14 days. */
    ads: AdInput[];
    changedAt: number | null;
}
export interface ProductInput { id: string; name: string; sku: string | null; price: number | null; cost: number | null; /** A variant in use whose cost is not under its price. */ wrong: { price: number; cost: number } | null }
export interface BrainInput {
    now: number;
    /** New orders of the last ORDER_DAYS. */
    orders: AdOrder[];
    campaigns: CampaignInput[];
    products: ProductInput[];
    costs: Costs;
    autopilot: Autopilot;
}

// ------------------------------------------------------------------ what it says

/** Orders, what they are worth and the ads that brought them (with VAT). */
export interface Sums { spend: number; orders: number; value: number }
export interface Rates { /** Not cancelled, of all. */ confirm: number; /** Delivered, of the ones sent. */ deliver: number; /** What a delivered order leaves after its goods and shipping. */ margin: number }

/** One step between an ad seen and money kept, against the store's average campaign. */
export interface Step { key: "cpm" | "ctr" | "buy" | "confirm" | "deliver" | "margin"; own: number; store: number; /** What it adds to (or takes from) each order's profit, in EGP. */ effect: number }

export interface CampaignRow {
    id: string; name: string; product: string | null; chat: boolean; active: boolean;
    /** Full days since it first spent. */
    age: number;
    budget: number | null;
    verdict: Verdict;
    /** Chances out of 100. */
    lose: number; grow: number;
    /** What the verdict goes by: the ad cost of an order and what an order brings. */
    cost: number; worth: number;
    d7: Sums; d30: Sums;
    /** Profit a day over the days it ran in the last seven. */
    perDay: number;
    /** Running on Meta, and spent nothing since three full days ago. */
    idle: boolean;
    /** Share of its Meta purchases seen as orders tied to it by their link. */
    tagged: number | null;
    steps: Step[];
    /** Last 30 full days, oldest first: [spend, value, orders]. */
    series: [number, number, number][];
    ads: (AdInput & { orders?: number })[];
    stay: Stay | null;
}

export interface ProductRow {
    id: string; name: string; sku: string | null; price: number | null; cost: number | null; wrong: ProductInput["wrong"];
    d7: Sums; d30: Sums;
    /** Of `d30.spend`, its part of the catalogs. */
    catalog: number;
    rates: Rates;
    /** Delivered and returned orders the delivery rate rests on. */
    ended: number;
    /** Chance out of 100 that it lost money over the 30 days, luck set aside. */
    lose: number;
    /** Six weeks, oldest first: [orders, spend, value, delivered share]; none for a product hardly sold. */
    weeks: [number, number, number, number][];
    campaigns: string[];
}

export type Task =
    | { kind: "cost"; product: string; price: number; cost: number }
    | { kind: "tags"; campaigns: { id: string; name: string; purchases: number; tagged: number }[]; purchases: number }
    | { kind: "price"; product: string; perDay: number; cost: number; worth: number; raise: number }
    | { kind: "delivery"; product: string; perDay: number; deliver: number; store: number; ended: number }
    | { kind: "fresh"; campaign: string; frequency: number; before: number; now: number };

interface Tried { asked: number; right: number; perDay: number }
/** What it said on past days against what happened after. */
export interface SelfTest {
    /** A week's profit before ads, as said when the week ended against as known now. */
    forecast: { days: number; error: number; bias: number };
    /** By verdict: how many were given, and how many of those campaigns lost money in the 7 days after. */
    verdicts: Partial<Record<Verdict, [given: number, lost: number]>>;
    /** Changes it would have asked for, how many turned out right, and what they would have added a day. */
    moves: Tried;
    /** The same for each style, to choose one by. */
    styles: Record<StyleKey, Tried>;
    /** The coming week's profit a day as said beforehand (for what was then spent) against what came: how far off, and which way. */
    next: { error: number; bias: number };
    from: string; to: string;
}

/** Why the profit moved from the week before: more or fewer orders, their ad cost, how many were delivered, and what each leaves. */
export interface Why { volume: number; cost: number; delivery: number; margin: number }

export interface Brain {
    v: number;
    at: string;
    /** The last full day it counts. */
    to: string;
    style: StyleKey;
    /** What it counted besides goods and shipping. */
    costs: Costs;
    /** 30 full days, oldest first; `open`: orders whose end is still a forecast. */
    days: { d: string; spend: number; orders: number; value: number; open: number }[];
    week: Sums & { low: number; high: number };
    before: Sums;
    month: Sums & { low: number; high: number };
    why: Why;
    rates: Rates; ratesBefore: Rates;
    /** Orders of the last 30 days no ad we know of brought. */
    loose: { d7: Sums; d30: Sums };
    campaigns: CampaignRow[];
    products: ProductRow[];
    moves: Move[];
    running: number; limit: number;
    /** Profit a day expected over the coming week: left as it is, with the changes asked for, and how far off that may be. */
    next: { stay: number; moved: number; spread: number };
    /** Why the autopilot should change nothing by itself today. */
    hold: Hold | null;
    /** Couriers whose statuses do not reach us, and how many of their parcels are therefore only guessed. */
    silent: { courier: string; parcels: number }[];
    tasks: Task[];
    test: SelfTest;
    /** Orders seen against the purchases Meta reports, and yesterday's against the week's average. */
    arrivals: { ofPurchases: number | null; ofUsual: number | null };
}

// ------------------------------------------------------------------ helpers

const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
export const cairoDayOf = (t: number) => cairo.format(t);
const r0 = (v: number) => Math.round(v) || 0;
const r1 = (v: number) => Math.round(v * 10) / 10 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const pct = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100);
const zero = (): Sums => ({ spend: 0, orders: 0, value: 0 });
const tidy = (s: Sums): Sums => ({ spend: r0(s.spend), orders: r1(s.orders), value: r0(s.value) });
const per = (a: number, b: number) => (b > 0 ? a / b : 0);

/** Orders' worth of doubt about how many of a campaign's clicks buy. */
const BUY_DOUBT = 3;
/** The days before today it tests itself on: verdicts given 7 to 20 days ago. */
const TEST_FROM = 20, TEST_TO = 7;
const WINDOW = 30;
/** Days of Meta's numbers, and of orders, it needs before today: the furthest look back, with what that look itself needs. */
export const META_DAYS = WINDOW + TEST_FROM + 4;
export const ORDER_DAYS = TEST_FROM + 9 + HISTORY_DAYS + 2;
/** Days over which the orders of no ad are averaged. */
const LOOSE_DAYS = 14;
/** A product's own part of its campaigns' orders is trusted once there are more than a few. */
const OWN_ORDERS = 5;
/** Orders a catalog needs before its spend is put on products. */
const CATALOG_ORDERS = 5;
/** Orders' worth of doubt about a campaign's or product's own confirmation, delivery and margin. */
const RATE_DOUBT = 15;

/** Adds up delivered, returned and margin for a set of orders. */
class Tally {
    n = 0; d = 0; r = 0; m = 0; ended = 0;
    add(o: AdOrder, w: Worth, share: number, ship: number) {
        this.n += share; this.d += share * w.d; this.r += share * w.r; this.m += share * w.d * (o.amount - o.cost - (o.ship || ship));
        if (w.stage === "D" || w.stage === "R") this.ended += share;
    }
    rates(around?: Rates, doubt = 0): Rates {
        const b = around || { confirm: 0, deliver: 0, margin: 0 }, sent = this.d + this.r;
        return { confirm: per(sent + doubt * b.confirm, this.n + doubt), deliver: per(this.d + doubt * b.deliver, sent + doubt), margin: per(this.m + doubt * b.margin, this.d + doubt) };
    }
}
const tidyRates = (r: Rates): Rates => ({ confirm: r3(r.confirm), deliver: r3(r.deliver), margin: r0(r.margin) });

// ------------------------------------------------------------------

export function think(input: BrainInput): Brain {
    const { now, orders, campaigns, products, costs, autopilot } = input;
    const style = STYLES[autopilot.style];
    const to = addDays(cairoDayOf(now), -1);
    const vat = 1 + costs.vat;
    const odds = makeOdds(orders, costs);
    const worthNow = odds.at(now);
    const shipping = (() => { const xs = orders.filter(o => o.ship > 0); return per(xs.reduce((a, o) => a + o.ship, 0), xs.length) || costs.returnFee; })();
    const dayAgo = (day: string) => daysBetween(day, to);

    const meta: CampaignDays[] = campaigns.map(c => {
        const pick = (f: (d: MetaDay) => number) => { const m = new Map<string, number>(); for (const [d, x] of c.days) { const v = f(x); if (v > 0) m.set(d, v); } return m; };
        return { id: c.id, product: c.product, spend: pick(d => d.spend * vat), purchases: pick(d => d.purchases), conversations: pick(d => d.conversations) };
    });
    const metaOf = new Map(meta.map(c => [c.id, c]));
    const credits = creditOrders(orders, meta, addDays(to, -(WINDOW + TEST_FROM - 1)), to);
    const creditsOf = new Map<string, Credit[]>();
    for (const c of credits) { if (!c.campaign) continue; const l = creditsOf.get(c.campaign); if (l) l.push(c); else creditsOf.set(c.campaign, [c]); }
    const firstSpend = new Map(meta.map(c => [c.id, [...c.spend.keys()].sort()[0] as string | undefined]));
    const bornOf = (c: CampaignInput) => { const f = firstSpend.get(c.id), b = c.created; return f && b ? (b < f ? (daysBetween(b, f) > 3 && dayAgo(f) < META_DAYS - 2 ? f : b) : f) : f || b; };

    /** Each running campaign as judged at the end of `last`, knowing what was known at time t. */
    const judgeAt = (last: string, t: number) => {
        const worth = odds.at(t), from = addDays(last, -(WINDOW - 1));
        let n = 0, v = 0, spend = 0;
        const byProduct = new Map<string, { orders: number; value: number }>();
        for (const { order: o, share } of credits) {
            if (o.day < from || o.day > last) continue;
            const w = worth(o); if (!w) continue;
            n += share; v += share * w.value;
            for (const [p, x] of o.items) { const q = byProduct.get(p) || { orders: 0, value: 0 }; q.orders += share * x; q.value += share * x * w.value; byProduct.set(p, q); }
        }
        for (const c of meta) for (const [d, s] of c.spend) if (d >= from && d <= last) spend += s;
        const around = { costPerOrder: per(spend, n) || 60, worth: per(v, n) || 60 };
        return (c: CampaignInput) => {
            const m = metaOf.get(c.id)!, lines: DayLine[] = Array.from({ length: WINDOW }, () => ({ spend: 0, orders: 0, value: 0, square: 0 }));
            let spent = 0, got = 0;
            for (const [d, s] of m.spend) if (d >= from && d <= last) { lines[daysBetween(d, last)].spend += s; spent += s; }
            for (const { order: o, share } of creditsOf.get(c.id) || []) {
                if (o.day < from || o.day > last) continue;
                const w = worth(o); if (!w) continue;
                const l = lines[daysBetween(o.day, last)];
                l.orders += share; l.value += share * w.value; l.square += share * w.value * w.value; got += share;
            }
            const a: Around = { ...around, product: c.product ? byProduct.get(c.product) || { orders: 0, value: 0 } : null };
            const e = estimate(lines, a), born = bornOf(c);
            const recent = lines.slice(0, 3).reduce((x, l) => x + l.spend, 0), week = lines.slice(0, 7).reduce((x, l) => x + l.value - l.spend, 0);
            return { e, lines, recent, record: { age: born ? daysBetween(born, last) + 1 : 0, spent, orders: got, week } };
        };
    };

    // ---------------------------------------------------------------- the store, day by day
    const from30 = addDays(to, -(WINDOW - 1));
    const days = Array.from({ length: WINDOW }, (_, i) => ({ d: addDays(from30, i), spend: 0, orders: 0, value: 0, open: 0 }));
    const dayOf = new Map(days.map(d => [d.d, d]));
    for (const c of meta) for (const [d, s] of c.spend) { const x = dayOf.get(d); if (x) x.spend += s; }
    const week = zero(), before = zero(), month = zero();
    const tallies = { week: new Tally(), before: new Tally(), month: new Tally() };
    for (const o of orders) {
        const x = dayOf.get(o.day), w = x ? worthNow(o) : null;
        if (!x || !w) continue;
        x.orders++; x.value += w.value; if (w.stage === "W" || w.stage === "P" || w.stage === "S") x.open++;
        const ago = dayAgo(o.day);
        tallies.month.add(o, w, 1, shipping);
        if (ago < 7) tallies.week.add(o, w, 1, shipping); else if (ago < 14) tallies.before.add(o, w, 1, shipping);
    }
    for (const x of days) {
        const ago = dayAgo(x.d);
        for (const s of [month, ...(ago < 7 ? [week] : ago < 14 ? [before] : [])]) { s.spend += x.spend; s.orders += x.orders; s.value += x.value; }
    }
    const store = tallies.month.rates();
    const weekRates = tallies.week.rates(), beforeRates = tallies.before.rates();

    // Why the week differs from the one before: each part changed in turn, so they add up to the whole.
    const why = (() => {
        const a = before, b = week, wa = per(a.value, a.orders), wb = per(b.value, b.orders), ca = per(a.spend, a.orders), cb = per(b.spend, b.orders);
        const margin = b.orders * weekRates.confirm * weekRates.deliver * (weekRates.margin - beforeRates.margin);
        return { volume: r0((b.orders - a.orders) * (wa - ca) / 7), cost: r0(-b.orders * (cb - ca) / 7), margin: r0(margin / 7), delivery: r0((b.orders * (wb - wa) - margin) / 7) };
    })();

    // ---------------------------------------------------------------- how right it has been
    const test = selfTest();
    /** The range a forecast is given with: about 8 weeks in 10 fall inside 1.6 times its usual error. */
    const spreadOf = (s: Sums, share: number) => Math.abs(s.value) * Math.max(0.04, 1.6 * test.forecast.error) * share;
    const ranged = (s: Sums, share: number) => { const x = spreadOf(s, share), p = s.value - s.spend; return { ...tidy(s), low: r0(p - x), high: r0(p + x) }; };

    function selfTest(): SelfTest {
        let said = 0, off = 0, abs = 0, nextOff = 0, nextAbs = 0;
        const verdicts: SelfTest["verdicts"] = {}, none = () => ({ asked: 0, right: 0, perDay: 0 });
        const styles: Record<StyleKey, Tried> = { careful: none(), balanced: none(), bold: none() };
        const first = addDays(to, -TEST_FROM), last = addDays(to, -TEST_TO);
        for (let d = first; d <= last; d = addDays(d, 1)) {
            const t = now - (dayAgo(d)) * DAY, worth = odds.at(t);
            let then = 0, since = 0;
            for (const o of orders) {
                if (o.day > d || daysBetween(o.day, d) >= 7) continue;
                const a = worth(o), b = worthNow(o);
                if (a && b) { then += a.value; since += b.value; }
            }
            if (since > 0) { said++; off += (then - since) / since; abs += Math.abs(then - since) / since; }
            const judge = judgeAt(d, t);
            // The week after, as it would have been said: each campaign's return on what it then spent, and the orders of no ad.
            let ahead = 0, came = 0;
            for (const { order: o, share, campaign } of credits) {
                if (campaign) continue;
                if (o.day <= d && daysBetween(o.day, d) < LOOSE_DAYS) ahead += (share * (worth(o)?.value || 0) * 7) / LOOSE_DAYS;
                else if (o.day > d && daysBetween(d, o.day) <= 7) came += share * (worthNow(o)?.value || 0);
            }
            for (const c of campaigns) {
                const m = metaOf.get(c.id)!;
                let next = 0;
                for (const [x, s] of m.spend) if (x > d && daysBetween(d, x) <= 7) next += s;
                if (next <= 0) continue;
                const j = judge(c);
                let value = 0;
                for (const { order: o, share } of creditsOf.get(c.id) || []) if (o.day > d && daysBetween(d, o.day) <= 7) value += share * (worthNow(o)?.value || 0);
                ahead += next * j.e.back; came += value - next;
                if (j.recent < 60) continue;
                for (const key of Object.keys(styles) as StyleKey[]) {
                    const v = verdictOf(j.e, j.record, STYLES[key]), by = styles[key];
                    if (key === autopilot.style) { const q = verdicts[v] || [0, 0]; q[0]++; if (value < next) q[1]++; verdicts[v] = q; }
                    const factor = v === "winner" ? 1 + STYLES[key].step : v === "edge" ? 1 - CUT_STEP : v === "losing" ? 0 : null;
                    if (factor === null) continue;
                    // A week's result had the change been made that day (a pause, or the budget times the factor).
                    const add = gainOf(next / 7, value / next - 1, factor);
                    by.asked++; by.perDay += add; if (add > 0) by.right++;
                }
            }
            nextOff += (ahead - came) / 7; nextAbs += Math.abs(ahead - came) / 7;
        }
        // Each day's advice is tested on its own; followed for good, it is worth what one day's advice adds.
        const tested = daysBetween(first, last) + 1;
        for (const by of Object.values(styles)) by.perDay = r0(by.perDay / tested);
        return { forecast: { days: said, error: r3(per(abs, said)), bias: r3(said ? off / said : 0) }, verdicts, moves: styles[autopilot.style], styles, next: { error: r0(nextAbs / tested), bias: r0(nextOff / tested) }, from: first, to: last };
    }

    // ---------------------------------------------------------------- campaigns
    const judgeNow = judgeAt(to, now);
    const productOf = new Map(products.map(p => [p.id, p]));
    type Judged = { c: CampaignInput; e: Estimate; verdict: Verdict; row: CampaignRow };
    const judged: Judged[] = [];
    const spendPerDay = new Map<string, number>();
    const base = { web: stepSums(campaigns.filter(c => !c.chat)), chat: stepSums(campaigns.filter(c => c.chat)) };

    function stepSums(list: CampaignInput[]) {
        const s = { spend: 0, impressions: 0, clicks: 0, orders: 0 };
        for (const c of list) {
            for (const [d, x] of c.days) if (d <= to && dayAgo(d) < 14) { s.spend += x.spend * vat; s.impressions += x.impressions; s.clicks += x.clicks; }
            for (const { order: o, share } of creditsOf.get(c.id) || []) if (o.day <= to && dayAgo(o.day) < 14) s.orders += share;
        }
        return s;
    }

    for (const c of campaigns) {
        const j = judgeNow(c), m = metaOf.get(c.id)!;
        const spent30 = [...m.spend].some(([d]) => d >= from30 && d <= to);
        if (!spent30 && !c.active) continue;
        const d7 = zero(), d30 = zero(), series: [number, number, number][] = [];
        let ran = 0;
        for (let i = WINDOW - 1; i >= 0; i--) {
            const l = j.lines[i];
            series.push([r0(l.spend), r0(l.value), r1(l.orders)]);
            for (const s of i < 7 ? [d7, d30] : [d30]) { s.spend += l.spend; s.orders += l.orders; s.value += l.value; }
            if (i < 7 && l.spend > 0) ran++;
        }
        const verdict = verdictOf(j.e, j.record, style);
        const tally = new Tally(), productTally = new Tally();
        let exact = 0;
        for (const { order: o, share } of creditsOf.get(c.id) || []) {
            if (o.day < from30 || o.day > to) continue;
            const w = worthNow(o); if (w) tally.add(o, w, share, shipping);
            if (o.campaign === c.id) exact++;
        }
        if (c.product) for (const o of orders) { if (o.day < from30 || o.day > to) continue; const x = o.items.find(i => i[0] === c.product); const w = x ? worthNow(o) : null; if (x && w) productTally.add(o, w, x[1], shipping); }
        const usual = c.product ? productTally.rates(store, RATE_DOUBT) : store;
        const purchases = [...m.purchases].reduce((a, [d, v]) => a + (d >= from30 && d <= to ? v : 0), 0);
        const age = Math.max(0, j.record.age);
        const active3 = j.lines.slice(0, 3).filter(l => l.spend > 0);
        const row: CampaignRow = {
            id: c.id, name: c.name, product: c.product, chat: c.chat, active: c.active, age,
            budget: c.holders.length ? c.holders.reduce((a, h) => a + h.budget, 0) : null,
            verdict, lose: pct(j.e.lose), grow: pct(j.e.grow), cost: r0(j.e.cost), worth: r0(j.e.worth),
            d7: tidy(d7), d30: tidy(d30), perDay: r0(per(d7.value - d7.spend, ran)),
            idle: c.active && j.recent < 1 && !((c.days.get(addDays(to, 1))?.spend || 0) > 0), tagged: purchases >= 5 ? r3(Math.min(1, exact / purchases)) : null,
            steps: stepsOf(c, j.e, tally.rates(usual, RATE_DOUBT)),
            series, ads: !c.active ? [] : c.ads.filter(a => a.spend > 0).sort((a, b) => b.spend - a.spend).slice(0, 8).map(a => ({ ...a, spend: r0(a.spend * vat) })),
            stay: null,
        };
        judged.push({ c, e: j.e, verdict, row });
        spendPerDay.set(c.id, per(active3.reduce((a, l) => a + l.spend, 0), active3.length));
    }

    /** Where a campaign gains or loses against the store's average one of its kind. */
    function stepsOf(c: CampaignInput, e: Estimate, own: Rates): Step[] {
        const s = stepSums([c]), b = c.chat ? base.chat : base.web, out: Step[] = [];
        if (s.impressions > 1000 && s.clicks > 20 && b.clicks > 0 && b.orders > 0 && b.impressions > 0) {
            const all = { cpm: (b.spend * 1000) / b.impressions, ctr: b.clicks / b.impressions, buy: b.orders / b.clicks };
            // A few orders more or less say little about how many of its clicks buy.
            const cpm = (s.spend * 1000) / s.impressions, ctr = s.clicks / s.impressions, buy = (s.orders + BUY_DOUBT) / (s.clicks + BUY_DOUBT / all.buy), cost = s.spend / s.clicks / buy;
            out.push({ key: "cpm", own: r0(cpm), store: r0(all.cpm), effect: r0(cost * (all.cpm / cpm - 1)) });
            out.push({ key: "ctr", own: r3(ctr * 100), store: r3(all.ctr * 100), effect: r0(cost * (ctr / all.ctr - 1)) });
            out.push({ key: "buy", own: r3(buy * 100), store: r3(all.buy * 100), effect: r0(cost * (buy / all.buy - 1)) });
        }
        const lost = costs.returnFee + costs.packing;
        out.push({ key: "confirm", own: r3(own.confirm), store: r3(store.confirm), effect: r0(own.confirm > 0 ? e.worth * (1 - store.confirm / own.confirm) : 0) });
        out.push({ key: "deliver", own: r3(own.deliver), store: r3(store.deliver), effect: r0((own.deliver - store.deliver) * (own.margin + lost) * own.confirm) });
        out.push({ key: "margin", own: r0(own.margin), store: r0(store.margin), effect: r0((own.margin - store.margin) * own.deliver * own.confirm) });
        return out;
    }

    const plan = planMoves(judged.map(({ c, e, verdict }) => ({
        id: c.id, active: c.active, verdict, back: e.back, spendPerDay: spendPerDay.get(c.id) || 0,
        holders: c.holders, changedAt: c.changedAt, wrongCost: !!(c.product && productOf.get(c.product)?.wrong),
    })), autopilot, now);
    for (const { row } of judged) row.stay = plan.stays[row.id] || null;

    const next = (() => {
        let stay = 0;
        for (const { order: o, share, campaign } of credits) if (!campaign && dayAgo(o.day) < LOOSE_DAYS) stay += (share * (worthNow(o)?.value || 0)) / LOOSE_DAYS;
        for (const { c, e } of judged) if (c.active) stay += (spendPerDay.get(c.id) || 0) * e.back;
        return { stay: r0(stay), moved: r0(stay + plan.moves.reduce((a, m) => a + m.gain, 0)), spread: r0(1.6 * test.next.error) };
    })();
    const silent = [...odds.silent(now)].map(courier => ({ courier, parcels: orders.filter(o => o.courier === courier && o.stage === "S").length })).filter(x => x.parcels);

    // ---------------------------------------------------------------- products
    const loose = { d7: zero(), d30: zero() };
    type P = { d7: Sums; d30: Sums; catalog: number; square: number; tally: Tally; weeks: { n: number; s: number; v: number; d: number; t: number }[]; campaigns: Set<string> };
    const byProduct = new Map<string, P>();
    const prod = (id: string) => { let p = byProduct.get(id); if (!p) { p = { d7: zero(), d30: zero(), catalog: 0, square: 0, tally: new Tally(), weeks: Array.from({ length: 6 }, () => ({ n: 0, s: 0, v: 0, d: 0, t: 0 })), campaigns: new Set() }; byProduct.set(id, p); } return p; };
    for (const { order: o, share, campaign } of credits) {
        const ago = dayAgo(o.day), w = worthNow(o);
        if (ago < 0 || ago >= 42 || !w) continue;
        if (!campaign) for (const s of [...(ago < 30 ? [loose.d30] : []), ...(ago < 7 ? [loose.d7] : [])]) { s.orders += share; s.value += share * w.value; }
        for (const [id, x] of o.items) {
            const p = prod(id), k = share * x, wk = p.weeks[5 - Math.floor(ago / 7)];
            wk.n += k; wk.v += k * w.value; wk.d += k * w.d; wk.t += k * (w.d + w.r);
            if (ago < 30) { p.d30.orders += k; p.d30.value += k * w.value; p.square += k * k * w.value ** 2; p.tally.add(o, w, k, shipping); }
            if (ago < 7) { p.d7.orders += k; p.d7.value += k * w.value; }
        }
    }
    // A campaign's spend goes to the products its orders bought (its own product first, while they are few).
    for (const c of campaigns) {
        const parts = new Map<string, number>();
        let all = 0;
        for (const { order: o, share } of creditsOf.get(c.id) || []) { if (dayAgo(o.day) >= 42 || o.day > to) continue; for (const [id, x] of o.items) { parts.set(id, (parts.get(id) || 0) + share * x); all += share * x; } }
        if (c.product) { parts.set(c.product, (parts.get(c.product) || 0) + OWN_ORDERS); all += OWN_ORDERS; }
        const m = metaOf.get(c.id)!;
        const put = !!c.product || all >= CATALOG_ORDERS;
        for (const [d, s] of m.spend) {
            const ago = dayAgo(d);
            if (ago < 0 || ago >= 42) continue;
            if (!put) { if (ago < 30) loose.d30.spend += s; if (ago < 7) loose.d7.spend += s; continue; }
            for (const [id, x] of parts) {
                const p = prod(id), v = (s * x) / all;
                p.weeks[5 - Math.floor(ago / 7)].s += v;
                if (ago < 30) { p.d30.spend += v; if (!c.product) p.catalog += v; if (c.product === id || !c.product) p.campaigns.add(c.id); }
                if (ago < 7) p.d7.spend += v;
            }
        }
    }
    const productRows: ProductRow[] = [];
    for (const [id, p] of byProduct) {
        const info = productOf.get(id);
        if (!info || (p.d30.orders < 0.5 && p.d30.spend < 1)) continue;
        const small = p.d30.orders < 3 && p.d30.spend < 100;
        const doubt = Math.sqrt(Math.max(1, p.square + 40000 * Math.max(0, 1 - p.d30.orders)) + (0.1 * p.d30.spend) ** 2);
        productRows.push({
            id, name: info.name, sku: info.sku, price: info.price, cost: info.cost, wrong: info.wrong,
            d7: tidy(p.d7), d30: tidy(p.d30), catalog: r0(p.catalog), rates: tidyRates(p.tally.rates(store, 5)), ended: r0(p.tally.ended),
            lose: p.d30.spend > 0 ? pct(chanceBelow(p.d30.value - p.d30.spend, doubt)) : p.d30.value < 0 ? 100 : 0,
            weeks: small ? [] : p.weeks.map(w => [r1(w.n), r0(w.s), r0(w.v), r3(per(w.d, w.t))]),
            campaigns: judged.filter(j => j.c.active && p.campaigns.has(j.c.id) && j.c.product === id).map(j => j.c.id),
        });
    }
    productRows.sort((a, b) => b.d30.spend - a.d30.spend || b.d30.orders - a.d30.orders);

    // ---------------------------------------------------------------- what only a person can do
    const tasks = tasksOf();
    function tasksOf(): Task[] {
        const list: { t: Task; money: number }[] = [];
        for (const p of productRows) if (p.wrong && (p.d7.orders > 0 || p.d7.spend > 0)) list.push({ t: { kind: "cost", product: p.id, price: p.wrong.price, cost: p.wrong.cost }, money: 1e9 });
        const untagged = judged.filter(j => j.c.active && !j.c.chat && j.row.tagged !== null && j.row.tagged < 0.35).map(j => ({
            id: j.c.id, name: j.c.name, tagged: j.row.tagged!, purchases: r0([...metaOf.get(j.c.id)!.purchases].reduce((a, [d, v]) => a + (d >= from30 && d <= to ? v : 0), 0)),
        })).sort((a, b) => b.purchases - a.purchases);
        if (untagged.length) list.push({ t: { kind: "tags", campaigns: untagged, purchases: untagged.reduce((a, c) => a + c.purchases, 0) }, money: 1e8 });
        for (const p of productRows) {
            if (p.wrong || !p.campaigns.length || p.d30.orders < 20) continue;
            const worth = per(p.d30.value, p.d30.orders), cost = per(p.d30.spend, p.d30.orders), perDay = (p.d30.value - p.d30.spend) / WINDOW;
            const sent = p.rates.confirm, delivered = sent * p.rates.deliver;
            const gap = store.deliver - p.rates.deliver;
            if (p.ended >= 20 && gap >= 0.1 && gap > 1.3 * Math.sqrt((store.deliver * (1 - store.deliver)) / p.ended)) {
                const lost = (gap * sent * p.d30.orders * (p.rates.margin + costs.returnFee)) / WINDOW;
                if (lost >= 15) { list.push({ t: { kind: "delivery", product: p.id, perDay: r0(-lost), deliver: p.rates.deliver, store: r3(store.deliver), ended: p.ended }, money: lost }); continue; }
            }
            if (p.lose >= 85 && perDay <= -20) list.push({ t: { kind: "price", product: p.id, perDay: r0(perDay), cost: r0(cost), worth: r0(worth), raise: Math.max(5, Math.ceil((cost * 1.1 - worth) / Math.max(0.2, delivered) / 5) * 5) }, money: -perDay });
        }
        // A campaign that earns, shown again and again to the same people while fewer click.
        for (const j of judged) {
            if (!j.c.active || (j.verdict !== "winner" && j.verdict !== "fine") || j.row.d7.value - j.row.d7.spend < 100) continue;
            const add = (f: number, l: number) => { const s = { i: 0, r: 0, c: 0 }; for (const [d, x] of j.c.days) { const a = dayAgo(d); if (a >= f && a <= l) { s.i += x.impressions; s.r += x.reach; s.c += x.clicks; } } return s; };
            const late = add(0, 3), early = add(7, 20);
            const frequency = per(late.i, late.r), ctrNow = per(late.c, late.i), ctrBefore = per(early.c, early.i);
            if (late.i < 3000 || early.i < 10000 || frequency < 1.6 || ctrNow > 0.8 * ctrBefore) continue;
            list.push({ t: { kind: "fresh", campaign: j.c.id, frequency: r1(frequency), before: r3(ctrBefore * 100), now: r3(ctrNow * 100) }, money: j.row.perDay * (1 - ctrNow / ctrBefore) });
        }
        return list.sort((a, b) => b.money - a.money).slice(0, 6).map(x => x.t);
    }

    // ---------------------------------------------------------------- do orders still arrive as they should
    const arrivals = (() => {
        let bought = 0, seen = 0;
        for (const c of meta) for (const [d, v] of c.purchases) if (dayAgo(d) >= 0 && dayAgo(d) < 2) bought += v;
        for (const o of orders) if (!o.chat && dayAgo(o.day) >= 0 && dayAgo(o.day) < 2) seen++;
        const last = days[WINDOW - 1].orders, usual = days.slice(WINDOW - 8, WINDOW - 1).reduce((a, x) => a + x.orders, 0) / 7;
        return { ofPurchases: bought >= 20 ? r3(seen / bought) : null, ofUsual: usual >= 10 ? r3(last / usual) : null };
    })();

    return {
        v: BRAIN_VERSION, at: new Date(now).toISOString(), to, style: autopilot.style, costs,
        days: days.map(d => ({ d: d.d, spend: r0(d.spend), orders: d.orders, value: r0(d.value), open: d.open })),
        week: ranged(week, 1), before: tidy(before), month: ranged(month, 0.35), why,
        rates: tidyRates(weekRates), ratesBefore: tidyRates(beforeRates),
        loose: { d7: tidy(loose.d7), d30: tidy(loose.d30) },
        campaigns: judged.map(j => j.row).sort((a, b) => Number(b.active) - Number(a.active) || b.d7.spend - a.d7.spend || b.d30.spend - a.d30.spend),
        products: productRows, moves: plan.moves.map(m => ({ ...m, gain: r0(m.gain) })), running: plan.running, limit: plan.limit, next, silent, tasks, test, arrivals,
        hold: holdOf({ spentYesterday: days[WINDOW - 1].spend, usualSpend: days.slice(WINDOW - 8, WINDOW - 1).reduce((a, x) => a + x.spend, 0) / 7, arrivals, test }),
    };
}

function chanceBelow(mean: number, sd: number) {
    const z = -mean / Math.max(1, sd), t = 1 / (1 + 0.2316419 * Math.abs(z));
    const tail = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - tail : tail;
}
