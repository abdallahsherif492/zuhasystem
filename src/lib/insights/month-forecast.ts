/**
 * What a month's «Actual Returns» will say once all its orders have settled.
 *
 * The page counts, for the orders placed in the month, what was collected
 * (revenue − goods − courier), less the month's expenses (all but purchases).
 * The forecast follows the orders down the funnel:
 *
 * 1. The month's confirmed orders, as the dashboard counts them (new orders
 *    past Waiting and not cancelled):
 *      confirmed so far
 *    − the ones not shipped yet × the share cancelled after confirming
 *    + the ones still waiting × their chance of being confirmed at their age
 *    + the days left × orders confirmed a day in the last 14 days
 * 2. How many end collected, from the 3 full months before this one: of the
 *    confirmed, delivered ÷ (delivered + returned). A delivered order is
 *    collected. An order already on its way counts with the chance of its
 *    status (on hold, returning: from the status history).
 * 3. Variable costs: goods and courier of each collected order (the average
 *    of the 3 months for the ones to come); ads: Meta's spend so far and its
 *    last 14 days' rate for the days left, with VAT; packaging and the like:
 *    what they came to per confirmed order in the 3 months before.
 * 4. Fixed costs: what is booked, or what the category usually comes to
 *    (the median of the 3 months before) while it is not booked yet.
 * 5. Profit = collected revenue − goods − courier − variable − fixed.
 *
 * A month that is over gets no new orders and no new costs: only its orders
 * still on their way are forecast, and the expenses are what is booked, but
 * the salaries, which are what they usually are (they are booked late).
 *
 * The range is 2,000 runs of the month: the orders a day, each waiting
 * order's confirmation, each order's outcome, and the rates themselves drawn
 * from what they were measured on.
 */

import { cairoDate, cairoDayStart } from "@/lib/cairo-day";

export interface FOrder {
    status: string | null;
    created_at: string;
    confirmed_at?: string | null;
    cancelled_at?: string | null;
    total_amount: number | null;
    total_cost: number | null;
    actual_shipping_cost: number | null;
    shipping_cost: number | null;
    /** new, or missed (a recovered cart), return, replacement: the dashboard counts new orders only. */
    order_type?: string | null;
}
export interface FExpense { transaction_date: string; amount: number | null; category: string | null }

/**
 * From the status history (actions_log, 2 Nov – 2 Dec 2026, orders whose
 * status was set at least 12 days before): of the orders that went to each
 * status, the share collected in the end. 205 on hold, 323 returning.
 * Delivered: always collected.
 */
export const MEASURED = { hold: 0.54, returning: 0.36, delivered: 1 };

const HOUR = 3_600_000, DAY = 24 * HOUR;
const AGES = [0, 1, 2, 4, 8, 12, 16, 24, 36, 48, 72, 96];
export const RECENT_DAYS = 14;
const num = (v: unknown) => Number(v) || 0;
const st = (s: string | null) => String(s || "").trim().toLowerCase();

const CONFIRMED = new Set(["pending", "processing", "prepared"]);
/** Got to the courier: shipped, and everything after it. */
const SHIPPED = (s: string) => s === "shipped" || s.startsWith("hold") || s === "returning" || s === "delivered" || s === "collected" || s === "returned";
const DROPPED = (s: string) => /cancel|unavailable/.test(s);
/** A new order: not an exchange, a return or a recovered cart (the dashboard counts these only). */
export const isNew = (o: FOrder) => (o.order_type || "new") === "new";
/** Confirmed, as the dashboard counts it: a new order past Waiting and not cancelled. */
export const isConfirmed = (o: FOrder) => {
    const s = st(o.status);
    return isNew(o) && !!s && s !== "waiting" && s !== "return order" && !DROPPED(s);
};

/** Packaging and the like grow with the orders, so they go by confirmed order. Ads go by Meta's spend. */
export const VARIABLE = new Set(["ads", "wrapping", "printing", "fulfilment", "returns"]);

export const CATEGORY_LABEL: Record<string, string> = {
    ads: "الإعلانات", salaries: "المرتبات", rent: "الإيجار", website: "الموقع", transportation: "المواصلات",
    wrapping: "التغليف", other: "مصاريف تانية", "software/tools": "برامج وأدوات", printing: "طباعة", fulfilment: "التجهيز", returns: "المرتجعات",
};

export const STATUS_LABEL: Record<string, string> = {
    waiting: "مستني تأكيد", pending: "متأكد", processing: "بيتجهّز", prepared: "اتجهّز", shipped: "اتشحن",
    "hold to redeliver": "المندوب ماقدرش يوصله", returning: "راجع", delivered: "اتسلّم ولسه ماتحصّلش",
};

/**
 * One month: its confirmed orders (as the dashboard counts them); the ones
 * cancelled after confirming (null before confirmation times were recorded,
 * October 2026); of the confirmed that ended, the share delivered and
 * collected; `open`: confirmed, not ended yet.
 */
export interface MonthRate { month: string; orders: number; confirmed: number; cancelledAfter: number | null; deliver: number; open: number }

export interface Rates {
    /** P(confirmed eventually | still Waiting at AGES[i] hours). */
    confirmAt: number[];
    confirmN: number;
    /** Of the confirmed orders (with a recorded confirmation) that moved on, the share shipped, not cancelled. */
    shipAfterConfirm: number; shipN: number;
    /** Of the confirmed orders that ended, the share delivered (and so collected). */
    deliver: number; deliverN: number;
    /** A confirmed order not shipped yet: its chance of being collected, shipAfterConfirm × deliver. */
    fromConfirmed: number;
    byMonth: MonthRate[];
    /** What a collected order brings in and costs, on average. */
    avg: { revenue: number; cogs: number; courier: number };
    /** The last 14 whole days: confirmed orders a day (by the day they were placed) and all orders a day. */
    confirmedPerDay: number; confirmedPerDaySd: number; ordersPerDay: number;
}

export interface ExpenseLine {
    category: string; label: string; kind: "variable" | "fixed"; booked: number; projected: number;
    basis: "booked" | "usual" | "rate" | "per-order";
    /** basis "per-order": what it came to per confirmed order. */
    perOrder?: number;
}

export interface StatusLine { status: string; label: string; count: number; p: number; expCollected: number; expNet: number }

export type Range = { p10: number; p50: number; p90: number };

export interface Forecast {
    month: string;
    /** Today's month: new orders and costs still to come. */
    current: boolean;
    settled: boolean;
    daysLeft: number;
    /** Step 1: the month's confirmed orders. notShipped: confirmed, not shipped yet; cancelLater: of them, the ones expected to be cancelled. */
    confirmed: { sofar: number; notShipped: number; cancelLater: number; waiting: number; fromWaiting: number; future: number; total: number; range: Range };
    /** Ads with VAT: spent in the month so far, and a day at the last 14 days' rate (today's month only). */
    ads: { sofar: number; daily: number } | null;
    /** Step 2: the ones collected. */
    collected: { sofar: number; onTheWay: number; future: number; total: number; range: Range };
    actual: { revenue: number; cogs: number; courier: number; collected: number };
    pipeline: StatusLine[];
    expected: { revenue: number; cogs: number; courier: number; collected: number };
    revenueRange: Range;
    expenses: ExpenseLine[];
    variableProjected: number; fixedProjected: number;
    expensesBooked: number; expensesProjected: number;
    /** The page's figure today. */
    netNow: number;
    net: number;
    range: Range;
    rates: Rates;
    notes: string[];
}

/** Interpolated on the age grid; past the last age it keeps falling toward 0 over 4 more days. */
export function confirmChance(rates: Pick<Rates, "confirmAt">, ageHours: number): number {
    const c = rates.confirmAt;
    if (ageHours <= 0) return c[0];
    for (let i = 1; i < AGES.length; i++) {
        if (ageHours <= AGES[i]) {
            const t = (ageHours - AGES[i - 1]) / (AGES[i] - AGES[i - 1]);
            return c[i - 1] + t * (c[i] - c[i - 1]);
        }
    }
    const last = c[c.length - 1];
    return Math.max(0, last * (1 - (ageHours - AGES[AGES.length - 1]) / 96));
}

export const monthOf = (ymd: string) => ymd.slice(0, 7);
export const addMonths = (ym: string, n: number) => {
    const [y, m] = ym.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const monthBounds = (ym: string) => ({ first: `${ym}-01`, nextFirst: `${addMonths(ym, 1)}-01` });

/** The months the rates come from: the 3 full months before today's. */
export const rateMonths = (today: string) => [-3, -2, -1].map(n => addMonths(monthOf(today), n));
/** The orders to load for a forecast of `month`: from here to now (the rates, and the per-order expenses of the 3 months before it). */
export const historyFrom = (month: string, today: string) => `${addMonths([month, monthOf(today)].sort()[0], -3)}-01`;

/**
 * The rates. Shipping and delivery from the orders placed in the 3 full
 * months before today's, confirmation by age from those with a recorded
 * confirmation or cancellation time; the orders a day from the last 14 days.
 */
export function measureRates(orders: FOrder[], today: string): Rates {
    const end = Date.parse(cairoDayStart(today));
    const per = new Map(rateMonths(today).map(m => [m, { month: m, orders: 0, confirmed: 0, cancelledAfter: 0, withTs: 0, delivered: 0, returned: 0 }]));
    const monthKey = (o: FOrder) => cairoDate(o.created_at).slice(0, 7);

    // Confirmation by age, and cancelled after confirming, from the new orders with recorded times.
    const confAges: number[] = [], cancAges: number[] = [];
    let shipped = 0, dropped = 0;
    for (const o of orders) {
        if (!isNew(o) || !per.has(monthKey(o))) continue;
        const s = st(o.status), created = Date.parse(o.created_at);
        if (o.confirmed_at) {
            confAges.push((Date.parse(o.confirmed_at) - created) / HOUR);
            if (!CONFIRMED.has(s) && s !== "waiting") { if (DROPPED(s)) dropped++; else shipped++; }
        } else if (DROPPED(s) && o.cancelled_at) cancAges.push((Date.parse(o.cancelled_at) - created) / HOUR);
    }
    const confirmAt = AGES.map(h => {
        const a = confAges.filter(x => x >= h).length, b = cancAges.filter(x => x >= h).length;
        return a + b >= 10 ? a / (a + b) : NaN;
    });
    // A late age without enough orders behind it: the last measured value, falling.
    for (let i = 0; i < confirmAt.length; i++) if (!Number.isFinite(confirmAt[i])) confirmAt[i] = i ? confirmAt[i - 1] * 0.7 : 0.6;
    const shipAfterConfirm = shipped + dropped >= 30 ? shipped / (shipped + dropped) : 0.97;

    const sum = { revenue: 0, cogs: 0, courier: 0, n: 0 };
    const days = Array.from({ length: RECENT_DAYS }, () => ({ orders: 0, confirmed: 0 }));
    for (const o of orders) {
        const s = st(o.status);
        if (s === "collected") {
            const m = per.get(monthKey(o));
            if (m) { sum.revenue += num(o.total_amount); sum.cogs += num(o.total_cost); sum.courier += num(o.actual_shipping_cost); sum.n++; }
        }
        if (!isNew(o) || s === "return order") continue;
        const created = Date.parse(o.created_at);
        // The last 14 whole days: the orders that will stay confirmed, by where each is now.
        const d = Math.floor((end - created) / DAY);
        if (created < end && d >= 0 && d < RECENT_DAYS) {
            days[d].orders++;
            days[d].confirmed += SHIPPED(s) ? 1 : CONFIRMED.has(s) ? shipAfterConfirm
                : s === "waiting" ? confirmChance({ confirmAt }, (end - created) / HOUR) * shipAfterConfirm : 0;
        }
        const m = per.get(monthKey(o));
        if (!m) continue;
        m.orders++;
        if (isConfirmed(o)) m.confirmed++;
        if (o.confirmed_at) { m.withTs++; if (DROPPED(s)) m.cancelledAfter++; }
        if (s === "collected" || s === "delivered") m.delivered++; else if (s === "returned") m.returned++;
    }
    const tot = [...per.values()].reduce((a, m) => ({ delivered: a.delivered + m.delivered, returned: a.returned + m.returned }), { delivered: 0, returned: 0 });
    const deliver = tot.delivered + tot.returned ? tot.delivered / (tot.delivered + tot.returned) : 0.8;
    const byMonth: MonthRate[] = [...per.values()].filter(m => m.orders).map(m => ({
        month: m.month, orders: m.orders, confirmed: m.confirmed,
        // Cancelled after confirming is known only where the confirmation time was recorded (from October 2026).
        cancelledAfter: m.withTs >= 100 ? m.cancelledAfter : null,
        deliver: m.delivered + m.returned ? m.delivered / (m.delivered + m.returned) : 0,
        open: Math.max(0, m.confirmed - m.delivered - m.returned),
    }));
    const confirmedPerDay = days.reduce((a, x) => a + x.confirmed, 0) / RECENT_DAYS;
    return {
        confirmAt, confirmN: confAges.length + cancAges.length,
        shipAfterConfirm, shipN: shipped + dropped,
        deliver, deliverN: tot.delivered + tot.returned,
        fromConfirmed: shipAfterConfirm * deliver,
        byMonth,
        avg: sum.n ? { revenue: sum.revenue / sum.n, cogs: sum.cogs / sum.n, courier: sum.courier / sum.n } : { revenue: 0, cogs: 0, courier: 0 },
        confirmedPerDay,
        confirmedPerDaySd: Math.sqrt(days.reduce((a, x) => a + (x.confirmed - confirmedPerDay) ** 2, 0) / (RECENT_DAYS - 1)),
        ordersPerDay: days.reduce((a, x) => a + x.orders, 0) / RECENT_DAYS,
    };
}

/** The chance an open order ends collected, given its status and age. */
export function collectChance(o: FOrder, rates: Rates, now: number): number {
    const s = st(o.status);
    if (s === "waiting") return confirmChance(rates, (now - Date.parse(o.created_at)) / HOUR) * rates.fromConfirmed;
    if (CONFIRMED.has(s)) return rates.fromConfirmed;
    if (s === "shipped") return rates.deliver;
    if (s.startsWith("hold")) return MEASURED.hold;
    if (s === "returning") return MEASURED.returning;
    if (s === "delivered") return MEASURED.delivered;
    return rates.deliver;
}

const median = (xs: number[]) => {
    const a = xs.slice().sort((x, y) => x - y);
    if (!a.length) return 0;
    return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};

/** A random draw from Beta(a, b), for the rates' uncertainty (Marsaglia–Tsang gamma). */
function gamma(k: number, rnd: () => number): number {
    if (k < 1) return gamma(k + 1, rnd) * Math.pow(rnd(), 1 / k);
    const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
        let x: number, v: number;
        do {
            x = gauss(rnd);
            v = 1 + c * x;
        } while (v <= 0);
        v = v * v * v;
        const u = rnd();
        if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
}
const beta = (p: number, n: number, rnd: () => number) => {
    const a = Math.max(0.5, p * n), b = Math.max(0.5, (1 - p) * n);
    const x = gamma(a, rnd), y = gamma(b, rnd);
    return x / (x + y);
};
function gauss(rnd: () => number) { return Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd()); }
function poisson(lambda: number, rnd: () => number): number {
    if (lambda <= 0) return 0;
    if (lambda > 50) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gauss(rnd)));
    const L = Math.exp(-lambda);
    let k = 0, p = 1;
    do { k++; p *= rnd(); } while (p > L);
    return k - 1;
}
/** Seeded, so the same numbers give the same range on every load. */
function mulberry(seed: number) {
    return () => {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const rangeOf = (xs: number[]): Range => {
    const a = xs.slice().sort((x, y) => x - y);
    const q = (f: number) => a[Math.min(a.length - 1, Math.floor(f * a.length))] ?? 0;
    return { p10: q(0.1), p50: q(0.5), p90: q(0.9) };
};

export function forecastMonth(input: {
    month: string;
    now: number;
    /** Orders placed from historyFrom(month, today) to now: the month's own, and the rates'. */
    orders: FOrder[];
    /** Expenses from 3 months before the month to its end. */
    expenses: FExpense[];
    /** Meta's daily spend (before VAT), the month and the 14 days before today. */
    adSpend?: { date: string; spend: number }[];
    vat?: number;
}): Forecast {
    const { month, now } = input;
    const today = cairoDate(new Date(now));
    const current = month === monthOf(today);
    const { first, nextFirst } = monthBounds(month);
    const monthStart = Date.parse(cairoDayStart(first)), monthEnd = Date.parse(cairoDayStart(nextFirst));
    const daysLeft = current ? Math.max(0, (monthEnd - now) / DAY) : 0;
    const rates = measureRates(input.orders, today);
    const monthOrders = input.orders.filter(o => { const t = Date.parse(o.created_at); return t >= monthStart && t < monthEnd; });
    const notes: string[] = [];

    // 1–2. What is in, and what is still on its way.
    const actual = { revenue: 0, cogs: 0, courier: 0, collected: 0 };
    // kind: how its chance moves with the drawn rates; conf: a Waiting order's chance of being confirmed.
    const open: { p: number; rev: number; cogs: number; courier: number; kind: "w" | "c" | "s" | "h" | "r" | "d"; conf: number; isNew: boolean }[] = [];
    const byStatus = new Map<string, StatusLine>();
    let confirmedSofar = 0, notShipped = 0, waiting = 0, fromWaiting = 0;
    for (const o of monthOrders) {
        const s = st(o.status);
        if (isConfirmed(o)) confirmedSofar++;
        // A recovered cart still waiting is not counted (the dashboard leaves them out, and they end cancelled).
        if (s === "waiting" && !isNew(o)) continue;
        const rev = num(o.total_amount), cogs = num(o.total_cost);
        if (s === "collected") {
            actual.revenue += rev; actual.cogs += cogs; actual.courier += num(o.actual_shipping_cost); actual.collected++;
            continue;
        }
        if (!s || s === "returned" || s === "return order" || DROPPED(s)) continue;
        const courier = num(o.actual_shipping_cost) || rates.avg.courier;
        const p = collectChance(o, rates, now);
        const kind = s === "waiting" ? "w" : CONFIRMED.has(s) ? "c" : s.startsWith("hold") ? "h" : s === "returning" ? "r" : s === "delivered" ? "d" : "s";
        const conf = kind === "w" ? confirmChance(rates, (now - Date.parse(o.created_at)) / HOUR) : 1;
        if (kind === "w") { waiting++; fromWaiting += conf * rates.shipAfterConfirm; }
        if (kind === "c" && isNew(o)) notShipped++;
        open.push({ p, rev, cogs, courier, kind, conf, isNew: isNew(o) });
        const line = byStatus.get(s) || { status: s, label: STATUS_LABEL[s] || o.status || s, count: 0, p: 0, expCollected: 0, expNet: 0 };
        line.count++; line.expCollected += p; line.expNet += p * (rev - cogs - courier);
        byStatus.set(s, line);
    }
    const pipeline = [...byStatus.values()].map(l => ({ ...l, p: l.count ? l.expCollected / l.count : 0 }))
        .sort((a, b) => Object.keys(STATUS_LABEL).indexOf(a.status) - Object.keys(STATUS_LABEL).indexOf(b.status));

    // The days left: confirmed a day × the days, each collected at the 3 months' rate.
    const futureConfirmed = rates.confirmedPerDay * daysLeft;
    const futureCollected = futureConfirmed * rates.deliver;
    const onTheWay = open.reduce((a, x) => a + x.p, 0);
    const cancelLater = notShipped * (1 - rates.shipAfterConfirm);
    const confirmedTotal = confirmedSofar - cancelLater + fromWaiting + futureConfirmed;
    const avgNet = rates.avg.revenue - rates.avg.cogs - rates.avg.courier;

    const expected = {
        revenue: actual.revenue + open.reduce((a, x) => a + x.p * x.rev, 0) + futureCollected * rates.avg.revenue,
        cogs: actual.cogs + open.reduce((a, x) => a + x.p * x.cogs, 0) + futureCollected * rates.avg.cogs,
        courier: actual.courier + open.reduce((a, x) => a + x.p * x.courier, 0) + futureCollected * rates.avg.courier,
        collected: actual.collected + onTheWay + futureCollected,
    };

    // 3–4. Expenses: booked; for today's month, also what is still to come.
    const booked = new Map<string, number>();
    const before = new Map<string, Map<string, number>>();
    const prior = [addMonths(month, -3), addMonths(month, -2), addMonths(month, -1)];
    const todayStart = Date.parse(cairoDayStart(today));
    let adsLast28 = 0;
    for (const e of input.expenses) {
        const cat = st(e.category);
        if (!cat || cat === "purchases") continue;
        const amt = Math.abs(num(e.amount));
        const ym = String(e.transaction_date).slice(0, 7);
        if (ym === month) booked.set(cat, (booked.get(cat) || 0) + amt);
        else if (prior.includes(ym)) {
            const m = before.get(cat) || new Map<string, number>();
            m.set(ym, (m.get(ym) || 0) + amt);
            before.set(cat, m);
        }
        if (cat === "ads") {
            const t = Date.parse(cairoDayStart(String(e.transaction_date).slice(0, 10)));
            if (t >= todayStart - 28 * DAY && t < todayStart) adsLast28 += amt;
        }
    }
    // Confirmed orders in the 3 months before, for the costs that go by order.
    const priorConfirmed = new Map(prior.map(m => [m, 0]));
    for (const o of input.orders) {
        const ym = cairoDate(o.created_at).slice(0, 7);
        if (priorConfirmed.has(ym) && isConfirmed(o)) priorConfirmed.set(ym, (priorConfirmed.get(ym) || 0) + 1);
    }
    const priorWithOrders = prior.filter(m => (priorConfirmed.get(m) || 0) > 0);
    const priorConfirmedSum = priorWithOrders.reduce((a, m) => a + (priorConfirmed.get(m) || 0), 0);

    /** The month's ads: Meta's spend so far and its last 14 days' rate for the rest; else the bookings of the last 28 days. `future`: the days left's part. */
    const adsProjection = () => {
        const vat = 1 + (input.vat ?? 0.14);
        const spend = input.adSpend || [];
        const since = cairoDate(new Date(todayStart - RECENT_DAYS * DAY));
        const recent = spend.filter(d => d.date < today && d.date >= since);
        if (recent.length >= 7) {
            const sofar = spend.filter(d => d.date.slice(0, 7) === month).reduce((a, d) => a + num(d.spend), 0);
            const rate = recent.reduce((a, d) => a + num(d.spend), 0) / recent.length;
            return { total: (sofar + rate * daysLeft) * vat, future: rate * daysLeft * vat, daily: rate * vat, sofar: sofar * vat };
        }
        const daily = adsLast28 / 28;
        return { total: daily * Math.round((monthEnd - monthStart) / DAY), future: daily * daysLeft, daily, sofar: booked.get("ads") || 0 };
    };
    let adsFuture = 0;
    const adsNow = current ? adsProjection() : null;
    const expenses: ExpenseLine[] = [];
    for (const cat of new Set([...booked.keys(), ...(current ? before.keys() : before.has("salaries") ? ["salaries"] : [])])) {
        const b = booked.get(cat) || 0;
        const kind: ExpenseLine["kind"] = VARIABLE.has(cat) ? "variable" : "fixed";
        let projected = b, basis: ExpenseLine["basis"] = "booked", perOrder: number | undefined;
        if (current) {
            if (cat === "ads") {
                const byRate = adsProjection();
                if (byRate.total > b) { projected = byRate.total; basis = "rate"; adsFuture = Math.min(byRate.future, byRate.total - b); }
            } else if (kind === "variable") {
                if (priorConfirmedSum > 0) {
                    perOrder = priorWithOrders.reduce((a, m) => a + (before.get(cat)?.get(m) || 0), 0) / priorConfirmedSum;
                    const byOrders = perOrder * confirmedTotal;
                    if (byOrders > b) { projected = byOrders; basis = "per-order"; }
                }
            } else {
                const usual = median(prior.map(ym => before.get(cat)?.get(ym) || 0));
                if (usual > b) { projected = usual; basis = "usual"; }
            }
        }
        else if (cat === "salaries") {
            // A month that is over: its costs are what is booked, but the salaries are what they
            // always are (they are booked late, or in the month after).
            const usual = median(prior.map(ym => before.get(cat)?.get(ym) || 0));
            if (usual > b) { projected = usual; basis = "usual"; }
        }
        if (projected > 0 || b > 0) expenses.push({ category: cat, label: CATEGORY_LABEL[cat] || cat, kind, booked: b, projected, basis, perOrder });
    }
    expenses.sort((a, b) => (a.kind === b.kind ? b.projected - a.projected : a.kind === "variable" ? -1 : 1));
    const expensesBooked = expenses.reduce((a, e) => a + e.booked, 0);
    const expensesProjected = expenses.reduce((a, e) => a + e.projected, 0);
    const variableProjected = expenses.filter(e => e.kind === "variable").reduce((a, e) => a + e.projected, 0);
    const fixedProjected = expensesProjected - variableProjected;
    // The per-order costs move with the confirmed orders in each run; the rest stays.
    const perOrderLines = expenses.filter(e => e.basis === "per-order");
    const perOrderCost = perOrderLines.reduce((a, e) => a + (e.perOrder || 0), 0);
    const steadyExpenses = expensesProjected - perOrderLines.reduce((a, e) => a + e.projected, 0);

    const netNow = actual.revenue - actual.cogs - actual.courier - expensesBooked;
    const net = expected.revenue - expected.cogs - expected.courier - expensesProjected;

    // The range. Beyond the sampling error, the rates move from month to month (a shipment's
    // delivery by ±2 points, an order's value by ±4%), and the orders a day by ±15% over a
    // month (as they did from August to November), with the ads that bring them.
    const DRIFT = 0.15, VALUE = 0.04, RATE_N = 400;
    const perDayErr = rates.confirmedPerDay ? rates.confirmedPerDaySd / Math.sqrt(RECENT_DAYS) / rates.confirmedPerDay : 0;
    const driftSd = Math.sqrt(DRIFT ** 2 * Math.min(1, daysLeft / 30) + perDayErr ** 2);
    const rnd = mulberry(open.length * 7919 + Math.round(expected.revenue) % 100000 + month.length);
    const runs: number[] = [], confRuns: number[] = [], collRuns: number[] = [], revRuns: number[] = [];
    for (let r = 0; r < 2000; r++) {
        const deliver = beta(rates.deliver, Math.min(RATE_N, Math.max(20, rates.deliverN)), rnd);
        const ship = beta(rates.shipAfterConfirm, Math.min(RATE_N, Math.max(20, rates.shipN)), rnd);
        const confirmScale = beta(rates.confirmAt[0], Math.max(20, rates.confirmN), rnd) / Math.max(0.01, rates.confirmAt[0]);
        const k = deliver / rates.deliver;
        let gross = actual.revenue - actual.cogs - actual.courier, revenue = actual.revenue, confirmed = confirmedSofar, collected = actual.collected;
        for (const x of open) {
            let p: number;
            if (x.kind === "w") {
                // Confirmed, and not cancelled after: it counts, and is delivered or not.
                if (rnd() >= Math.min(1, x.conf * confirmScale) || rnd() >= ship) continue;
                confirmed++;
                p = deliver;
            } else if (x.kind === "c") {
                if (rnd() >= ship) { if (x.isNew) confirmed--; continue; }
                p = deliver;
            } else p = x.kind === "h" ? MEASURED.hold * k : x.kind === "r" ? MEASURED.returning * k : x.kind === "d" ? MEASURED.delivered : deliver;
            if (rnd() < p) { gross += x.rev - x.cogs - x.courier; revenue += x.rev; collected++; }
        }
        let adsMore = 0;
        if (daysLeft > 0) {
            const g = Math.max(0.2, 1 + driftSd * gauss(rnd)), v = 1 + VALUE * gauss(rnd);
            const n = poisson(rates.confirmedPerDay * g * daysLeft, rnd);
            let c = 0;
            for (let i = 0; i < n; i++) if (rnd() < deliver) c++;
            confirmed += n; collected += c;
            gross += c * (rates.avg.revenue * v - rates.avg.cogs * v - rates.avg.courier); revenue += c * rates.avg.revenue * v;
            adsMore = adsFuture * (g - 1);
        }
        runs.push(gross - steadyExpenses - adsMore - perOrderCost * confirmed);
        confRuns.push(confirmed); collRuns.push(collected); revRuns.push(revenue);
    }

    if (current && rates.confirmN < 200) notes.push("التوقّع مبني على عدد قليل من الأوردرات اللي ليها وقت تأكيد متسجّل، فالرينج أوسع.");
    const settled = open.length === 0 && daysLeft === 0;
    return {
        month, current, settled, daysLeft,
        confirmed: { sofar: confirmedSofar, notShipped, cancelLater, waiting, fromWaiting, future: futureConfirmed, total: confirmedTotal, range: rangeOf(confRuns) },
        collected: { sofar: actual.collected, onTheWay, future: futureCollected, total: expected.collected, range: rangeOf(collRuns) },
        ads: adsNow ? { sofar: Math.max(adsNow.sofar, booked.get("ads") || 0), daily: adsNow.daily } : null,
        actual, pipeline, expected, revenueRange: rangeOf(revRuns),
        expenses, variableProjected, fixedProjected, expensesBooked, expensesProjected, netNow, net,
        range: rangeOf(runs), rates, notes,
    };
}

export { AGES as CONFIRM_AGES };
