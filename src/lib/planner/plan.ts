/**
 * «خطة الشهر» (insights/planner): the month's targets turned back down the
 * funnel into what it takes, the same way the forecast goes forward
 * (lib/insights/month-forecast.ts):
 *
 *   ads a day → orders a day → confirmed (× confirmation) → collected (× delivery)
 *   → revenue (× the average collected order) → profit
 *
 * Ads buy orders at a falling rate: orders = p0 × (ads ÷ a0)^β, β about 0.7
 * (+26% ads gave +17% orders from October to November 2026), so the next
 * order costs the average ÷ β. Each target asks for a spend; the largest is
 * the one that rules. A profit target has a ceiling: past the spend where one
 * more pound of ads brings back less than a pound, more ads lower the profit.
 *
 * For today's month the orders already in count as they will end (the
 * forecast), and only the days left are planned. The levers price each
 * improvement in pounds a month at the planned spend (a shadow price, by
 * finite difference), and the range is 2,000 runs with β, the rates, the
 * orders a day and the order's value drawn.
 */

export interface Baseline {
    /** Days to plan: the days left of today's month, or a whole month. */
    days: number;
    /** The last 14 days, a day: orders in, ads with VAT. */
    ordersPerDay: number; adsPerDay: number;
    /** Of the orders in, the share confirmed (as the dashboard counts them); of the confirmed, the share collected. */
    confirm: number; deliver: number;
    /** A collected order: its revenue, and what it leaves after goods and courier. */
    aov: number; gain: number;
    /** Packaging and the like, per confirmed order. */
    varPerConfirmed: number;
    /** The month's fixed costs. */
    fixed: number;
    /** What the orders already in will end at (today's month; zero for a month to come), and the ads spent. */
    existing: { confirmed: number; collected: number; revenue: number; gross: number; ads: number };
}

export interface Targets { collected?: number | null; sales?: number | null; profit?: number | null; maxAdsPerDay?: number | null }

export interface Outcome { adsPerDay: number; ads: number; orders: number; confirmed: number; collected: number; revenue: number; net: number }

export type Lever = { key: string; label: string; value: number };

export interface Need { target: "collected" | "sales" | "profit"; wanted: number; adsPerDay: number | null; reason?: "done" | "ceiling" }

export interface Plan {
    beta: number;
    current: Outcome;
    best: Outcome;
    needs: Need[];
    ruling: Need | null;
    plan: Outcome;
    capped: boolean;
    met: Record<"collected" | "sales" | "profit", boolean | null>;
    levers: Lever[];
    /** The plan asks for more than 1.5 × today's ads: past anything tried, so the curve is a guess there. */
    stretch: boolean;
    /** A profit target out of reach (or a stretch) at up to 1.5 × today's ads: what else would close the gap, each alone. */
    alternative: { adsPerDay: number; gap: number; deliverPts: number | null; confirmPts: number | null; gainEgp: number | null } | null;
    range: Record<"collected" | "sales" | "profit", { p10: number; p50: number; p90: number; hit: number | null }>;
}

type Params = Baseline & { beta: number };

export function outcome(b: Params, adsPerDay: number): Outcome {
    const a = Math.max(0, adsPerDay);
    const ordersPerDay = b.adsPerDay > 0 ? b.ordersPerDay * Math.pow(a / b.adsPerDay, b.beta) : b.ordersPerDay;
    const orders = ordersPerDay * b.days;
    const confirmedNew = orders * b.confirm;
    const collectedNew = confirmedNew * b.deliver;
    const confirmed = b.existing.confirmed + confirmedNew;
    const collected = b.existing.collected + collectedNew;
    const revenue = b.existing.revenue + collectedNew * b.aov;
    const ads = b.existing.ads + a * b.days;
    const net = b.existing.gross + collectedNew * b.gain - confirmed * b.varPerConfirmed - ads - b.fixed;
    return { adsPerDay: a, ads, orders, confirmed, collected, revenue, net };
}

/** The spend a day where one more pound of ads brings back one pound: the most profit ads alone can make. */
export function bestSpend(b: Params): number {
    const m = b.confirm * (b.deliver * b.gain - b.varPerConfirmed); // what one more order in leaves, before ads
    if (m <= 0 || b.adsPerDay <= 0 || b.beta >= 1) return 0;
    return Math.pow((b.beta * b.ordersPerDay * m) / Math.pow(b.adsPerDay, b.beta), 1 / (1 - b.beta));
}

/** The smallest spend a day that reaches `wanted` of a measure that grows with spend (collected, revenue). */
function spendFor(b: Params, measure: (o: Outcome) => number, wanted: number): number | null {
    if (measure(outcome(b, 0)) >= wanted) return 0;
    let lo = 0, hi = Math.max(1, b.adsPerDay);
    for (let i = 0; i < 40 && measure(outcome(b, hi)) < wanted; i++) hi *= 2;
    if (measure(outcome(b, hi)) < wanted) return null;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (measure(outcome(b, mid)) >= wanted) hi = mid; else lo = mid; }
    return hi;
}

/** Profit rises with spend up to bestSpend, then falls: the smallest spend up to there that makes `wanted`. */
function spendForProfit(b: Params, wanted: number): { adsPerDay: number | null; reason?: "done" | "ceiling" } {
    const top = bestSpend(b);
    if (outcome(b, top).net < wanted) return { adsPerDay: null, reason: "ceiling" };
    if (outcome(b, 0).net >= wanted) return { adsPerDay: 0, reason: "done" };
    let lo = 0, hi = top;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (outcome(b, mid).net >= wanted) hi = mid; else lo = mid; }
    return { adsPerDay: hi };
}

const gauss = (rnd: () => number) => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
function mulberry(seed: number) {
    return () => {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function makePlan(base: Baseline, targets: Targets, beta = 0.7): Plan {
    const b: Params = { ...base, beta };
    const current = outcome(b, b.adsPerDay);
    const best = outcome(b, bestSpend(b));
    const needs: Need[] = [];
    if (targets.collected) {
        const a = spendFor(b, o => o.collected, targets.collected);
        needs.push({ target: "collected", wanted: targets.collected, adsPerDay: a, reason: a === 0 ? "done" : undefined });
    }
    if (targets.sales) {
        const a = spendFor(b, o => o.revenue, targets.sales);
        needs.push({ target: "sales", wanted: targets.sales, adsPerDay: a, reason: a === 0 ? "done" : undefined });
    }
    if (targets.profit !== null && targets.profit !== undefined && Number.isFinite(targets.profit)) {
        const r = spendForProfit(b, targets.profit);
        needs.push({ target: "profit", wanted: targets.profit, ...r });
    }
    // The ruling target: the one that asks for the most spend (one out of reach rules over all).
    const reachable = needs.filter(n => n.adsPerDay !== null);
    const ruling = needs.find(n => n.adsPerDay === null) || reachable.sort((x, y) => (y.adsPerDay || 0) - (x.adsPerDay || 0))[0] || null;
    let spend = reachable.length ? Math.max(...reachable.map(n => n.adsPerDay || 0)) : b.adsPerDay;
    // Out of reach: the nearest plan is the most profit ads alone can make (a profit target), or the
    // most the cap allows; never less than today's spend for a volume target.
    if (ruling && ruling.adsPerDay === null) spend = ruling.target === "profit" ? bestSpend(b) : Math.max(spend, b.adsPerDay * 2);
    const capped = !!targets.maxAdsPerDay && spend > targets.maxAdsPerDay;
    if (capped) spend = targets.maxAdsPerDay!;
    const plan = outcome(b, spend);
    const met = {
        collected: targets.collected ? plan.collected >= targets.collected - 0.5 : null,
        sales: targets.sales ? plan.revenue >= targets.sales - 1 : null,
        profit: targets.profit !== null && targets.profit !== undefined && Number.isFinite(targets.profit) ? plan.net >= targets.profit - 1 : null,
    };

    // What each improvement is worth a month, at the planned spend.
    const at = (p: Partial<Params>) => outcome({ ...b, ...p }, spend).net - plan.net;
    const levers: Lever[] = [
        { key: "deliver", label: "نقطة تسليم زيادة (من المتأكد)", value: at({ deliver: Math.min(1, b.deliver + 0.01) }) },
        { key: "confirm", label: "نقطة تأكيد زيادة (من الأوردرات الداخلة)", value: at({ confirm: Math.min(1, b.confirm + 0.01) }) },
        { key: "gain", label: "10 جنيه ربح زيادة في الأوردر المتسلّم (سعر أو باندل)", value: at({ gain: b.gain + 10, aov: b.aov + 10 }) },
        { key: "ads", label: "1,000 جنيه إعلان زيادة في الشهر", value: outcome(b, spend + 1000 / Math.max(1, b.days)).net - plan.net },
    ].sort((x, y) => y.value - x.value);

    // Past 1.5 × today's spend nothing has been tried: the other ways to the profit target.
    const SAFE = 1.5;
    const stretch = b.adsPerDay > 0 && spend > b.adsPerDay * SAFE + 1;
    let alternative: Plan["alternative"] = null;
    if (targets.profit !== null && targets.profit !== undefined && Number.isFinite(targets.profit) && (met.profit === false || stretch)) {
        const safe = Math.min(spend, b.adsPerDay * SAFE);
        const o = outcome(b, safe);
        const gap = targets.profit - o.net;
        if (gap > 0) {
            const per = (q: Partial<Params>) => outcome({ ...b, ...q }, safe).net - o.net;
            const d1 = per({ deliver: b.deliver + 0.01 }), c1 = per({ confirm: b.confirm + 0.01 }), g1 = per({ gain: b.gain + 1, aov: b.aov + 1 });
            alternative = { adsPerDay: safe, gap, deliverPts: d1 > 0 ? gap / d1 : null, confirmPts: c1 > 0 ? gap / c1 : null, gainEgp: g1 > 0 ? gap / g1 : null };
        }
    }

    // The range: β, the rates, the orders a day and the order's value drawn; the orders already in as they are.
    const rnd = mulberry(Math.round(spend * 7 + b.days * 131 + (targets.collected || 0) + (targets.sales || 0) % 9973));
    const runs = { collected: [] as number[], sales: [] as number[], profit: [] as number[] };
    const drift = 0.15 * Math.sqrt(Math.min(1, b.days / 30));
    for (let r = 0; r < 2000; r++) {
        const v = 1 + 0.04 * gauss(rnd);
        const p: Params = {
            ...b,
            beta: clamp(beta + 0.15 * (rnd() * 2 - 1), 0.3, 0.95),
            ordersPerDay: b.ordersPerDay * Math.max(0.3, 1 + drift * gauss(rnd)),
            confirm: clamp(b.confirm + 0.025 * gauss(rnd), 0.05, 1),
            deliver: clamp(b.deliver + 0.02 * gauss(rnd), 0.05, 1),
            aov: b.aov * v, gain: b.gain + b.aov * (v - 1),
        };
        const o = outcome(p, spend);
        runs.collected.push(o.collected); runs.sales.push(o.revenue); runs.profit.push(o.net);
    }
    const summary = (xs: number[], wanted: number | null | undefined) => {
        const a = xs.slice().sort((x, y) => x - y);
        const q = (f: number) => a[Math.min(a.length - 1, Math.floor(f * a.length))];
        return { p10: q(0.1), p50: q(0.5), p90: q(0.9), hit: wanted === null || wanted === undefined || !Number.isFinite(wanted) ? null : a.filter(x => x >= wanted).length / a.length };
    };
    return {
        beta, current, best, needs, ruling, plan, capped, met, levers, stretch, alternative,
        range: { collected: summary(runs.collected, targets.collected), sales: summary(runs.sales, targets.sales), profit: summary(runs.profit, targets.profit) },
    };
}
