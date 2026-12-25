import { CUT_STEP, STYLES, gainOf, type StyleKey, type Verdict } from "@/lib/ads/judge";
import type { Costs } from "@/lib/ads/odds";

/**
 * The autopilot's settings (ads_autopilot, 20261228) and the budget changes
 * the campaigns' verdicts ask for, within its limits. The page and the server
 * share this, so what the page shows is what would be done.
 */

export type Mode = "auto" | "ask" | "off";
export type MoveKind = "grow" | "cut" | "pause";

export interface Autopilot {
    /** Off: every change waits for a person, whatever `modes` says. */
    on: boolean;
    style: StyleKey;
    modes: Record<MoveKind, Mode>;
    /** The most the running daily budgets may add up to, as set on Meta (before VAT). Null: not set, and then it raises nothing by itself. */
    maxDaily: number | null;
    /** The most changes it makes by itself in a day. */
    maxChanges: number;
    /** Days between two changes to the same campaign: Meta learns again after each. */
    restDays: number;
    /** Campaigns it never touches (null), or not before a time. */
    keep: Record<string, string | null>;
    costs: {
        vat: number;
        /** Packing and printing per shipped order; null: from the books (last three months). */
        packing: number | null;
        /** Share of a courier's shipments it returns for free, by courier id. */
        freeReturns: Record<string, number>;
    };
}

export const AUTOPILOT: Autopilot = {
    on: false, style: "balanced", modes: { grow: "auto", cut: "auto", pause: "auto" },
    maxDaily: null, maxChanges: 5, restDays: 2, keep: {},
    costs: { vat: 0.14, packing: null, freeReturns: {} },
};

export function autopilotOf(saved: Partial<Autopilot> | null | undefined): Autopilot {
    const s = saved || {};
    return { ...AUTOPILOT, ...s, modes: { ...AUTOPILOT.modes, ...(s.modes || {}) }, keep: s.keep || {}, costs: { ...AUTOPILOT.costs, ...(s.costs || {}) } };
}
export const costsOf = (a: Autopilot, booksPacking: number): Costs =>
    ({ vat: a.costs.vat, packing: a.costs.packing ?? booksPacking, returnFee: 75, freeReturns: a.costs.freeReturns });

/** Kept out of its hands now: for good (null), or until a time still to come. */
export const isKept = (a: Autopilot, campaign: string, now: number) => campaign in a.keep && (a.keep[campaign] === null || Date.parse(a.keep[campaign]!) > now);

// ---------------------------------------------------------------------------

/** What holds the money on Meta: the campaign, or its ad sets when the budgets are theirs. */
export interface Holder { id: string; level: "campaign" | "adset"; budget: number }

export interface Move {
    campaign: string; kind: MoveKind;
    /** Daily budget on Meta before and after (0: paused). */
    from: number; to: number;
    holders: { id: string; level: "campaign" | "adset"; from: number; to: number }[];
    /** Profit a day it should add. */
    gain: number;
}
/**
 * Why a campaign is left as it is: too new; fine; changed lately; kept out of
 * its hands; that kind of change switched off; does not spend the budget it has
 * (or spends nothing at all); the daily limit is reached; no daily budget to
 * change; its product's cost is wrong; a change would hardly matter.
 */
export type Stay = "new" | "fine" | "rest" | "kept" | "off" | "idle" | "unspent" | "limit" | "budget" | "cost" | "small";

export interface Movable {
    id: string; active: boolean; verdict: Verdict; back: number;
    /** Spend a day over the last three full days, with VAT. */
    spendPerDay: number;
    holders: Holder[];
    /** When its budget last changed, by anyone. */
    changedAt: number | null;
    wrongCost: boolean;
}

/** A change worth less than this a day (EGP) is not worth unsettling a campaign for. */
export const MIN_GAIN = 10;
/** Under this a budget is not cut: Meta needs about this much a day to work with. */
export const MIN_BUDGET = 70;
/** A campaign that spends less of its budget than this is held back by something else (a bid, an audience). */
const SPENDS = 0.8;
const tidy = (v: number) => { const step = v >= 1000 ? 25 : v >= 300 ? 10 : 5; return Math.round(v / step) * step; };

export const budgetOf = (holders: Holder[]) => holders.reduce((a, h) => a + h.budget, 0);
/** A daily limit to start from: a quarter over what runs now. */
export const suggestedLimit = (running: number) => Math.max(500, Math.round((running * 1.25) / 50) * 50);

export function planMoves(list: Movable[], a: Autopilot, now: number): { moves: Move[]; stays: Record<string, Stay>; limit: number; running: number } {
    const style = STYLES[a.style], moves: Move[] = [], stays: Record<string, Stay> = {};
    const running = list.filter(c => c.active).reduce((s, c) => s + budgetOf(c.holders), 0);
    const limit = a.maxDaily ?? suggestedLimit(running);
    const grow: { c: Movable; m: Move }[] = [];
    for (const c of list) {
        if (!c.active) continue;
        const from = budgetOf(c.holders);
        const stay = (s: Stay) => { stays[c.id] = s; };
        if (c.spendPerDay < 1) { stay("idle"); continue; }
        if (c.verdict === "new") { stay("new"); continue; }
        if (c.verdict === "fine") { stay("fine"); continue; }
        if (isKept(a, c.id, now)) { stay("kept"); continue; }
        if (a.modes[c.verdict === "winner" ? "grow" : c.verdict === "edge" ? "cut" : "pause"] === "off") { stay("off"); continue; }
        if (c.wrongCost) { stay("cost"); continue; }
        if (!(from > 0)) { stay("budget"); continue; }
        const rested = c.changedAt === null || now - c.changedAt >= a.restDays * 86_400_000 - 6 * 3_600_000;
        const spends = c.spendPerDay / (1 + a.costs.vat);
        const scaled = (to: number): Move["holders"] => {
            let left = to;
            return c.holders.map((h, i) => { const v = i === c.holders.length - 1 ? left : tidy((h.budget * to) / from); left -= v; return { id: h.id, level: h.level, from: h.budget, to: Math.max(0, v) }; });
        };
        if (c.verdict === "losing") {
            // A budget changed yesterday says little; the pause waits a day, not the full rest.
            if (c.changedAt !== null && now - c.changedAt < 18 * 3_600_000) { stay("rest"); continue; }
            moves.push({ campaign: c.id, kind: "pause", from, to: 0, holders: c.holders.map(h => ({ id: h.id, level: h.level, from: h.budget, to: 0 })), gain: Math.max(0, gainOf(c.spendPerDay, c.back, 0)) });
            continue;
        }
        if (!rested) { stay("rest"); continue; }
        if (c.verdict === "edge") {
            const to = tidy(Math.max(MIN_BUDGET, Math.min(from, spends * 1.05) * (1 - CUT_STEP)));
            if (to > from - 10) { stay("small"); continue; }
            const gain = gainOf(c.spendPerDay, c.back, Math.min(1, to / Math.max(1, spends)));
            if (gain < MIN_GAIN) { stay("small"); continue; }
            moves.push({ campaign: c.id, kind: "cut", from, to, holders: scaled(to), gain });
            continue;
        }
        if (spends < SPENDS * from) { stay("unspent"); continue; }
        const to = tidy(from * (1 + style.step)), gain = gainOf(c.spendPerDay, c.back, to / from);
        if (gain < MIN_GAIN) { stay("fine"); continue; }
        grow.push({ c, m: { campaign: c.id, kind: "grow", from, to, holders: scaled(to), gain } });
    }
    // Raises share what the limit leaves, the best paid first.
    let total = running + moves.reduce((s, m) => s + m.to - m.from, 0);
    for (const { c, m } of grow.sort((x, y) => y.m.gain / (y.m.to - y.m.from) - x.m.gain / (x.m.to - x.m.from))) {
        if (total + m.to - m.from > limit) { stays[c.id] = "limit"; continue; }
        total += m.to - m.from; moves.push(m);
    }
    return { moves: moves.sort((x, y) => y.gain - x.gain), stays, limit, running };
}

/**
 * Why it changes nothing by itself today: Meta's numbers for yesterday are
 * missing; the store's orders are not arriving as they should; or its own
 * record on the last weeks is not good enough to act on.
 */
export type Hold = "meta" | "orders" | "record";
/** Orders seen of the purchases Meta reports, and yesterday's of a usual day's, under which orders are taken to be missing. */
const FEW_OF_PURCHASES = 0.5, FEW_OF_USUAL = 0.35;
/** How far off its forecasts may be, and the least share of its past advice that must have been right. */
const MOST_ERROR = 0.2, LEAST_RIGHT = 0.6;
export function holdOf(b: { spentYesterday: number; usualSpend: number; arrivals: { ofPurchases: number | null; ofUsual: number | null }; test: { forecast: { error: number }; moves: { asked: number; right: number } } }): Hold | null {
    if (b.usualSpend > 0 && b.spentYesterday < 0.1 * b.usualSpend) return "meta";
    if ((b.arrivals.ofPurchases ?? 1) < FEW_OF_PURCHASES || (b.arrivals.ofUsual ?? 1) < FEW_OF_USUAL) return "orders";
    if (b.test.forecast.error > MOST_ERROR || (b.test.moves.asked >= 20 && b.test.moves.right < LEAST_RIGHT * b.test.moves.asked)) return "record";
    return null;
}

/** The most of the running budgets it may pause by itself in one day; a campaign bigger than this waits for a person. */
export const PAUSE_SHARE = 0.25;
/** A change it never makes by itself under these settings. */
export const waitsForYou = (m: Move, a: Autopilot, running: number) =>
    !a.on || a.modes[m.kind] !== "auto" || (m.kind === "grow" && a.maxDaily === null) || (m.kind === "pause" && m.from > PAUSE_SHARE * running);

/** What it does by itself today: pauses first, then cuts, then raises; the rest waits for a person or for tomorrow. */
export function pickAutomatic(moves: Move[], a: Autopilot, running: number): Move[] {
    if (!a.on) return [];
    const order: MoveKind[] = ["pause", "cut", "grow"];
    const out: Move[] = [];
    let paused = 0;
    for (const kind of order) for (const m of moves.filter(x => x.kind === kind && !waitsForYou(x, a, running)).sort((x, y) => y.gain - x.gain)) {
        if (out.length >= a.maxChanges) return out;
        if (kind === "pause") {
            if (paused + m.from > PAUSE_SHARE * running) continue;
            paused += m.from;
        }
        out.push(m);
    }
    return out;
}
