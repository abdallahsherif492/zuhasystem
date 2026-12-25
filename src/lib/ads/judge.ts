/**
 * Whether a campaign will earn or lose money in the coming week, and what to
 * do with its budget.
 *
 * The estimate leans on more than the campaign's own days while they are few:
 * its cost per order on what a new campaign usually ends up costing here, and
 * what its orders are worth on its product's other orders and the store's.
 * Recent days weigh more (half every 5 days). From that and its doubt come two
 * chances: that it loses money next week, and that money added to it comes
 * back with a profit (an extra order costs more than the average one).
 *
 * The numbers in K were chosen on 739 campaign-days of 14 Nov – 16 Dec 2026 by
 * how well the chances matched what the next 7 days brought. The page keeps
 * testing itself the same way on the latest weeks (brain.ts, `selfTest`).
 */

export const K = {
    /** Days after which a day counts half. */
    half: 5,
    /** Orders' worth of doubt about its cost per order, and what a campaign with no record costs, times the store's average. */
    costDoubt: 8, newCost: 2.4,
    /** Orders' worth of doubt about what its orders are worth (against its product's, then the store's). */
    worthDoubt: 40, productDoubt: 30,
    /** How far one order's worth strays from the average (EGP), and how far a week strays from the one before. */
    orderSpread: 200, weekDrift: 0.4,
    /**
     * Orders grow with spend to this power: 0.74–0.88 on this account's
     * campaigns, so the next order costs about a quarter more than the average.
     */
    response: 0.8,
};

export interface DayLine { spend: number; orders: number; value: number; /** Sum of the orders' worth squared. */ square: number }

/** What a campaign is measured against while it has few orders of its own. */
export interface Around { costPerOrder: number; worth: number; product: { orders: number; value: number } | null }

export interface Estimate {
    /** What an order costs in ads and what it brings, as expected in the coming days. */
    cost: number; worth: number;
    /** What each pound brings back, less the pound. */
    back: number;
    /** Chance (0–1) it loses money in the next 7 days. */
    lose: number;
    /** Chance (0–1) that money added to its budget comes back with a profit. */
    grow: number;
}

function normal(z: number) {
    const x = z / Math.SQRT2, t = 1 / (1 + 0.3275911 * Math.abs(x));
    const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return 0.5 * (1 + (x >= 0 ? e : -e));
}

/** `days[0]` is the last full day, `days[1]` the one before. */
export function estimate(days: DayLine[], around: Around): Estimate {
    let spend = 0, orders = 0, value = 0, square = 0;
    days.forEach((d, ago) => { const w = Math.pow(0.5, ago / K.half); spend += w * d.spend; orders += w * d.orders; value += w * d.value; square += w * w * d.square; });
    const usual = around.product ? (around.product.value + K.productDoubt * around.worth) / (around.product.orders + K.productDoubt) : around.worth;
    const worth = (value + K.worthDoubt * usual) / (orders + K.worthDoubt);
    const paid = Math.max(1, spend + K.costDoubt * around.costPerOrder * K.newCost);
    const back = ((orders + K.costDoubt) / paid) * worth - 1;
    const spread = Math.sqrt(Math.max(1, square + K.costDoubt * K.orderSpread ** 2) / paid ** 2 + K.weekDrift ** 2);
    return {
        cost: paid / (orders + K.costDoubt), worth, back,
        lose: normal(-back / spread),
        grow: 1 - normal(-((1 + back) * K.response - 1) / (spread * K.response)),
    };
}

export type StyleKey = "careful" | "balanced" | "bold";
export interface Style {
    /** Chance of losing from which it is paused, or its budget cut. */
    pause: number; cut: number;
    /** Chance that more money pays from which its budget grows, and by how much. */
    grow: number; step: number;
}
export const STYLES: Record<StyleKey, Style> = {
    careful: { pause: 0.85, cut: 0.7, grow: 0.8, step: 0.15 },
    balanced: { pause: 0.75, cut: 0.6, grow: 0.7, step: 0.2 },
    bold: { pause: 0.7, cut: 0.55, grow: 0.6, step: 0.3 },
};
export const CUT_STEP = 0.25;

/** new: too early to say; winner: more money pays; fine: earns, leave it; edge: likely to lose; losing. */
export type Verdict = "new" | "winner" | "fine" | "edge" | "losing";

/** Full days it must run, and orders' worth it must spend, before it is judged. */
export const TRIAL_DAYS = 3, TRIAL_ORDERS = 2.5;
/** Paused even while new: this many orders' worth spent, and nothing sold. */
export const DEAD_ORDERS = 4;

export interface Record7 {
    age: number; spent: number; orders: number;
    /** Profit over its last 7 days, as known. */
    week: number;
}
/**
 * A campaign whose last week earned is never paused, only cut: few orders make
 * its next week doubtful, and of the 6 such cases in the tests 4 went on
 * earning, while the ones worth a cut lost money 8 times in 10. In the same
 * way money is only added to one whose last week earned.
 */
export function verdictOf(e: Estimate, r: Record7, style: Style): Verdict {
    if (r.spent >= DEAD_ORDERS * e.worth && r.orders < 0.5) return "losing";
    if (r.age < TRIAL_DAYS || r.spent < TRIAL_ORDERS * e.worth) return "new";
    if (e.lose >= style.pause) return r.week > 0 ? "edge" : "losing";
    if (e.lose >= style.cut) return "edge";
    return e.grow >= style.grow && r.week > 0 ? "winner" : "fine";
}

/** Profit a day gained by moving its spend from `spend` a day to `factor` times that. */
export const gainOf = (spend: number, back: number, factor: number) =>
    factor <= 0 ? -spend * back : spend * ((1 + back) * (Math.pow(factor, K.response) - 1) - (factor - 1));
