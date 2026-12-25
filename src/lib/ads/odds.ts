/**
 * What an order is worth before it ends: the chance it is delivered or comes
 * back, from where it is now and how many days it has been there.
 *
 * 1. The life table. Over the last 21 days, how often an order in each stage
 *    (waiting, confirmed, with the courier) and on each day of that stage
 *    moved on, and to where; recent days weigh more. A day with few orders
 *    borrows from the days next to it, never from the stage as a whole: a
 *    parcel that has been out for 12 days behaves nothing like a new one.
 * 2. Its product, and whether a deposit was paid: how much more or less often
 *    their finished orders were delivered than the store's. (Governorate and
 *    channel were tried on Nov–Dec 2026 and did not help.)
 * 3. Its own record: what it said 5 to 9 days ago against what happened since,
 *    by stage, corrects what it says now.
 *
 * One flat confirmation and delivery rate for every open order, which the
 * page used before 25 Dec 2026, said 23% too much about a week's orders.
 */

export const DAY = 86_400_000;

/** Waiting, confirmed (not shipped), with the courier; then delivered, returned or returning, cancelled. */
export type Stage = "W" | "P" | "S" | "D" | "R" | "X";
type Open = "W" | "P" | "S";

export interface AdOrder {
    id: string;
    /** Milliseconds; null when it never got there. */
    created: number; confirmed: number | null; shipped: number | null; ended: number | null;
    /** Where it is now. */
    stage: Stage;
    /** Its Cairo day (yyyy-MM-dd). */
    day: string;
    amount: number; cost: number; ship: number;
    deposit: boolean;
    /** Taken from a chat (Facebook, WhatsApp, Instagram); else the store's website. */
    chat: boolean;
    courier: string | null;
    /** The campaign its link named (utm), when it named one we know. */
    campaign: string | null;
    /** Its products and their share of its value; the shares add up to 1. */
    items: [productId: string, share: number][];
}

export interface Costs {
    vat: number;
    /** Packing and printing per shipped order. */
    packing: number;
    /** A returned parcel's cost when the order has no shipping cost on it. */
    returnFee: number;
    /** Share of a courier's shipments it takes back for free, by courier id. */
    freeReturns: Record<string, number>;
}

/** Chance an order is delivered (d) or comes back (r) in the end; the rest is cancelled. */
export interface Chance { stage: Stage; d: number; r: number }
export interface Worth extends Chance { value: number }

const SPAN = 21, HALF = 7, MAX_AGE = 24, ENOUGH = 25;
/** Doubt, in finished orders, about a product (or deposit orders) being different from the store. */
const TRAIT_DOUBT = 30, TRAIT_DAYS = 45;
const RECORD_BACK = [5, 7, 9], RECORD_DOUBT = 60, RECORD_DAYS = 25;
/** A courier sends no news when hardly any of its parcels sent 3 to 21 days ago have ended (95% have, with one that does). */
const NEWS_FROM = 3, NEWS_PARCELS = 10, NEWS_SHARE = 0.15;
/** Days of orders needed before the day asked about (one in 300 open orders is over 30 days old). */
export const HISTORY_DAYS = SPAN + 25;

/** Where the order was at time t; null: not placed yet. */
export function stageAt(o: AdOrder, t: number): Stage | null {
    if (o.created > t) return null;
    if (o.ended !== null && o.ended <= t) return o.stage;
    if (o.shipped !== null && o.shipped <= t) return "S";
    if (o.confirmed !== null && o.confirmed <= t) return "P";
    return "W";
}
const isOpen = (s: Stage | null): s is Open => s === "W" || s === "P" || s === "S";
/** Ended with no confirmation or shipping time on record: it can't be placed on the way. */
const pathKnown = (o: AdOrder) => !((o.stage === "D" || o.stage === "R") && o.confirmed === null && o.shipped === null);
const enteredAt = (o: AdOrder, s: Open) => (s === "W" ? o.created : s === "P" ? Math.min(o.confirmed ?? Infinity, o.shipped ?? Infinity) : o.shipped ?? o.created);
export const mainProduct = (o: AdOrder) => { let best = "", share = -1; for (const [p, w] of o.items) if (w > share) { best = p; share = w; } return best; };

type Ends = { d: number; r: number };
type Table = Record<Open, Ends[]>;

/** Couriers whose statuses do not reach us at time t: their parcels say nothing about how parcels end. */
function silentAt(orders: AdOrder[], t: number): Set<string> {
    const seen = new Map<string, [sent: number, ended: number]>();
    for (const o of orders) {
        if (!o.courier || o.shipped === null || o.shipped > t - NEWS_FROM * DAY || o.shipped < t - SPAN * DAY) continue;
        const x = seen.get(o.courier) || [0, 0], s = stageAt(o, t);
        x[0]++; if (s === "D" || s === "R") x[1]++;
        seen.set(o.courier, x);
    }
    return new Set([...seen].filter(([, [n, ended]]) => n >= NEWS_PARCELS && ended < NEWS_SHARE * n).map(([id]) => id));
}

function lifeTable(orders: AdOrder[], t: number, silent: Set<string>): Table {
    const cells: Record<Open, { n: number; to: Record<Stage, number> }[]> = { W: [], P: [], S: [] };
    for (const s of ["W", "P", "S"] as Open[]) cells[s] = Array.from({ length: MAX_AGE + 1 }, () => ({ n: 0, to: { W: 0, P: 0, S: 0, D: 0, R: 0, X: 0 } }));
    for (const o of orders) {
        if (o.created > t || o.created < t - HISTORY_DAYS * DAY || !pathKnown(o)) continue;
        for (let k = 1; k <= SPAN; k++) {
            const a = t - k * DAY, b = a + DAY;
            if (b <= o.created) break;
            const s0 = a < o.created ? "W" : stageAt(o, a);
            if (!isOpen(s0) || (s0 === "S" && o.courier && silent.has(o.courier))) continue;
            const s1 = stageAt(o, b)!;
            const w = Math.pow(0.5, (k - 1) / HALF);
            const age = a < o.created ? 0 : Math.min(MAX_AGE, Math.floor((a - enteredAt(o, s0)) / DAY) + 1);
            const c = cells[s0][age];
            c.n += w;
            if (s1 !== s0) c.to[s1] += w;
        }
    }
    const daily = (s: Open, age: number, to: Stage) => {
        let n = cells[s][age].n, x = cells[s][age].to[to];
        for (let j = 1; j <= MAX_AGE && n < ENOUGH; j++) {
            for (const i of [age - j, age + j]) {
                const c = cells[s][i];
                if (!c || (n >= ENOUGH && i < age)) continue;
                n += c.n; x += c.to[to];
            }
        }
        return n ? x / n : 0;
    };
    const T: Table = { S: [], P: [], W: [] };
    for (const s of ["S", "P", "W"] as Open[]) {
        T[s] = Array.from({ length: MAX_AGE + 1 }, () => ({ d: 0, r: 0 }));
        for (let age = MAX_AGE; age >= 0; age--) {
            const q = { P: s === "W" ? daily(s, age, "P") : 0, S: s !== "S" ? daily(s, age, "S") : 0, D: daily(s, age, "D"), R: daily(s, age, "R"), X: daily(s, age, "X") };
            const out = q.P + q.S + q.D + q.R + q.X;
            const next = age === MAX_AGE ? null : T[s][age + 1];
            // Past the last day counted, it ends the way the ones that left did.
            const m = next ? 1 : 1 / Math.max(1e-6, out), stay = next ? Math.max(0, 1 - out) : 0;
            const reach = (k: "d" | "r") => (k === "d" ? q.D : q.R) + q.S * (T.S[0]?.[k] || 0) + (s === "W" ? q.P * T.P[0][k] : 0);
            T[s][age] = { d: reach("d") * m + stay * (next?.d || 0), r: reach("r") * m + stay * (next?.r || 0) };
        }
    }
    return T;
}
/** A parcel with a courier that sends no news is taken as just sent: its days on the way mean nothing. */
const lookUp = (T: Table, o: AdOrder, s: Open, t: number, silent: Set<string>): Ends =>
    T[s][s === "S" && o.courier && silent.has(o.courier) ? 0 : Math.min(MAX_AGE, Math.max(0, Math.floor((t - enteredAt(o, s)) / DAY)))];

/** Chances and worth of the orders as they stood at any time (kept, so asking about many past days stays cheap). */
export function makeOdds(orders: AdOrder[], costs: Costs) {
    const keep = <T>(f: (t: number) => T) => { const m = new Map<number, T>(); return (t: number) => { let v = m.get(t); if (v === undefined) { v = f(t); m.set(t, v); } return v; }; };
    const silent = keep(t => silentAt(orders, t));
    const table = keep(t => lifeTable(orders, t, silent(t)));

    /** By stage: what was delivered or returned since, against what was said then. */
    const record = keep(t => {
        const now = table(t), sums: Record<Open, number[]> = { W: [0, 0, 0, 0], P: [0, 0, 0, 0], S: [0, 0, 0, 0] };
        for (const back of RECORD_BACK) {
            const t0 = t - back * DAY, then = table(t0);
            for (const o of orders) {
                if (o.created > t0 || o.created < t0 - RECORD_DAYS * DAY || !pathKnown(o)) continue;
                const s0 = stageAt(o, t0);
                if (!isOpen(s0)) continue;
                const said = lookUp(then, o, s0, t0, silent(t0)), s1 = stageAt(o, t)!;
                const is = isOpen(s1) ? lookUp(now, o, s1, t, silent(t)) : { d: s1 === "D" ? 1 : 0, r: s1 === "R" ? 1 : 0 };
                const a = sums[s0];
                a[0] += said.d; a[1] += is.d; a[2] += said.r; a[3] += is.r;
            }
        }
        const fix = (s: Open) => ({ d: (sums[s][1] + RECORD_DOUBT) / (sums[s][0] + RECORD_DOUBT), r: (sums[s][3] + RECORD_DOUBT) / (sums[s][2] + RECORD_DOUBT) });
        return { W: fix("W"), P: fix("P"), S: fix("S") };
    });

    /** How much more often than the store's a product's (and deposit) orders were delivered, of those that ended. */
    const traits = keep(t => {
        const product = new Map<string, [number, number]>(), deposit = [0, 0], all = [0, 0];
        const add = (x: [number, number] | number[], d: number) => { x[0] += d; x[1]++; };
        for (const o of orders) {
            if (o.created > t || o.created < t - TRAIT_DAYS * DAY) continue;
            const s = stageAt(o, t);
            if (s !== "D" && s !== "R") continue;
            const d = s === "D" ? 1 : 0, p = mainProduct(o);
            let x = product.get(p);
            if (!x) { x = [0, 0]; product.set(p, x); }
            add(x, d); add(all, d);
            if (o.deposit) add(deposit, d);
        }
        const base = all[1] ? all[0] / all[1] : 0.75;
        const factor = (x: number[] | undefined) => (x && base > 0 ? (x[0] + TRAIT_DOUBT * base) / (x[1] + TRAIT_DOUBT) / base : 1);
        const dep = factor(deposit), noDep = factor([all[0] - deposit[0], all[1] - deposit[1]]);
        return (o: AdOrder) => factor(product.get(mainProduct(o))) * (o.deposit ? dep : noDep);
    });

    /** Each courier's returned share of what ended, and the mix parcels go out with lately (for orders not sent yet). */
    const couriers = keep(t => {
        const ended = new Map<string, [number, number]>(), sent = new Map<string, number>();
        let out = 0;
        for (const o of orders) {
            if (!o.courier || o.created > t || o.created < t - TRAIT_DAYS * DAY) continue;
            const s = stageAt(o, t);
            if (s === "D" || s === "R") { const x = ended.get(o.courier) || [0, 0]; x[0] += s === "R" ? 1 : 0; x[1]++; ended.set(o.courier, x); }
            if (o.shipped !== null && o.shipped <= t && o.shipped > t - 10 * DAY) { sent.set(o.courier, (sent.get(o.courier) || 0) + 1); out++; }
        }
        // Under its free share a courier's returns cost nothing; over it, the excess is paid.
        const terms = (id: string) => { const free = costs.freeReturns[id] || 0, x = ended.get(id); const share = x && x[1] >= 20 ? x[0] / x[1] : 1; return share > free ? { paid: 1, free } : { paid: 0, free: 0 }; };
        const mix = { paid: out ? 0 : 1, free: 0 };
        for (const [id, n] of sent) { const k = terms(id); mix.paid += (k.paid * n) / out; mix.free += (k.free * n) / out; }
        return { of: (id: string | null) => (id ? terms(id) : mix), mix };
    });

    const averageShip = (() => { const xs = orders.filter(o => o.ship > 0); return xs.length ? xs.reduce((a, o) => a + o.ship, 0) / xs.length : costs.returnFee; })();

    /** What each order was worth at time t, before ads: its margin if delivered, less what a return costs. */
    const at = keep(t => {
        const T = table(t), fix = record(t), trait = traits(t), courier = couriers(t), quiet = silent(t);
        const memo = new Map<AdOrder, Worth | null>();
        const chance = (o: AdOrder): Chance | null => {
            const s = stageAt(o, t);
            if (s === null) return null;
            if (!isOpen(s)) return { stage: s, d: s === "D" ? 1 : 0, r: s === "R" ? 1 : 0 };
            const p = lookUp(T, o, s, t, quiet);
            let d = p.d * fix[s].d, r = p.r * fix[s].r;
            const live = Math.min(1, d + r);
            if (d + r > 0) { const k = live / (d + r); d *= k; r *= k; }
            // The product's record moves orders between delivered and returned, not out of cancelled.
            d = Math.min(live * 0.98, d * trait(o)); r = live - d;
            return { stage: s, d, r };
        };
        return (o: AdOrder): Worth | null => {
            const seen = memo.get(o);
            if (seen !== undefined) return seen;
            const c = chance(o);
            let w: Worth | null = null;
            if (c) {
                const ship = o.ship || averageShip, k = c.stage === "W" || c.stage === "P" ? courier.mix : courier.of(o.courier);
                const returned = ship * (k.paid * c.r - k.free * (c.d + c.r));
                w = { ...c, value: c.d * (o.amount - o.cost - ship) - returned - costs.packing * (c.d + c.r) };
            }
            memo.set(o, w);
            return w;
        };
    });
    return { at, silent };
}
export type OddsMaker = ReturnType<typeof makeOdds>;
