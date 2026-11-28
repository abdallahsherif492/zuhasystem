/**
 * The ads decision engine (Ads → «مركز القرارات»). Pure: it runs in the
 * browser of whoever presses «شغّل التحليل», on data already read, so it
 * costs no server time.
 *
 * Two layers, because Meta's numbers say what happened on Meta and only the
 * system knows what happened to the orders:
 *
 * 1. The product's economics, from the system's own orders:
 *    - confirmation rate and delivery rate (Bayesian-smoothed toward the
 *      store's rates so a product with few orders is not judged on noise);
 *    - what a delivered order earns (amount − product cost − courier) and
 *      what a returned one loses (the courier);
 *    - so the most one order can cost in ads before it loses money:
 *      BREAK-EVEN CPO = confirm × (deliver × gain − (1 − deliver) × loss),
 *      and the TARGET CPO, which keeps a share of that as profit.
 *
 * 2. Each campaign / ad set / ad, from Meta's numbers:
 *    - CPM, CTR (link), CPC, frequency, hook rate (3-second views ÷
 *      impressions), hold rate (ThruPlays ÷ 3-second views), landing views,
 *      add to cart, checkout, purchases or conversations, cost per result;
 *    - its real orders: the product's real orders shared among its ads in
 *      proportion to the results Meta credits each (Meta over- or under-counts;
 *      the system's orders are the truth, Meta's split is the best guide);
 *    - so CPO, cost per confirmed and per delivered order, and the profit;
 *    - and how sure that is: with orders ~ Poisson(spend × r), a Gamma prior
 *      on r centred on the product's CPO gives P(true CPO < break-even) and
 *      P(true CPO < target). Decisions wait until those are clear.
 *
 * Decisions (each a to-do with a key, a number when there is one, a reason,
 * a confidence and the expected effect on profit per day): scale the budget
 * (+25%, +50% when very strong), hold, reduce (−30%), pause, refresh a
 * fatigued creative, change the hook, try a new angle, fix the landing page
 * or the offer, broaden the audience, move budget between ad sets, restock,
 * raise the price or bundle, fix confirmation or delivery, stop selling the
 * product. Thresholds are settings (EngineSettings), defaults from common
 * practice for COD e-commerce in Egypt.
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface InsightRow {
    date: string;
    ad_id: string; ad_name: string | null;
    adset_id: string | null; adset_name: string | null;
    campaign_id: string | null; campaign_name: string | null;
    objective: string | null;
    spend: number; impressions: number; reach: number; frequency: number;
    clicks: number; link_clicks: number; landing_views: number; add_to_cart: number; checkouts: number;
    purchases: number; purchase_value: number; messages: number; video_3s: number; thruplays: number;
    /** Spend that already includes VAT (an uploaded report that added it). */
    vat_included?: boolean;
}

export interface AdObject {
    id: string; level: "campaign" | "adset" | "ad"; name: string | null; parent_id: string | null;
    status: string | null; effective_status: string | null; objective: string | null;
    daily_budget: number | null; lifetime_budget: number | null; created_time: string | null;
}

export interface EngineOrder {
    id: string; created_at: string; status: string; channel: string | null;
    total_amount: number; total_cost: number; actual_shipping_cost: number;
    items: { product_id: string | null; quantity: number; price_at_sale: number }[];
    /** Where it came from (orders.attribution): utm_campaign holds the Meta ad's id when the ad's link carries it. */
    attribution?: { utm_source?: string | null; utm_campaign?: string | null; utm_content?: string | null; utm_term?: string | null; utm_id?: string | null } | null;
}

export interface EngineProduct { id: string; name: string; skus: string[]; stock: number | null; price: number | null; cost: number | null }

export interface EngineSettings {
    vat: number;
    /** Share of the break-even kept as profit: target CPO = break-even × (1 − this). */
    safety: number;
    /** Spend before judging, in multiples of the target CPO. */
    judgeAfter: number;
    scaleStep: number; bigScaleStep: number; cutStep: number;
    /** Don't touch a budget again within this many hours of changing it (Meta's learning). */
    budgetCooldownHours: number;
    fatigueFrequency: number;
    ctrFloor: number; ctrGood: number; hookFloor: number; holdFloor: number; cvrFloor: number;
    recentDays: number; learningDays: number;
    /** Pseudo-orders behind the store's rates when smoothing a product's. */
    priorStrength: number;
    returnLossFallback: number;
    stockDaysAlert: number;
    minConfirm: number; minDeliver: number;
    /** Costs the orders don't carry: packing per shipped order, and the courier's cut of what it collects (%). */
    packagingPerOrder: number; collectionFeePct: number;
    /** Recent days weigh more in a verdict: a day this old counts half. */
    halfLifeDays: number;
    /** Pseudo-orders behind the product's rates when smoothing one ad's. */
    entityPriorStrength: number;
    /** Days with spend needed to fit a budget's response curve. */
    curveMinDays: number;
    /** An ad whose delivery rate is this many points under its product's brings poor orders. */
    qualityGapPts: number;
}

export const DEFAULT_SETTINGS: EngineSettings = {
    vat: 0.14, safety: 0.35, judgeAfter: 2,
    scaleStep: 0.25, bigScaleStep: 0.5, cutStep: 0.3, budgetCooldownHours: 48,
    fatigueFrequency: 3, ctrFloor: 0.8, ctrGood: 1.5, hookFloor: 25, holdFloor: 20, cvrFloor: 1.5,
    recentDays: 3, learningDays: 4, priorStrength: 20, returnLossFallback: 70, stockDaysAlert: 7,
    minConfirm: 65, minDeliver: 70,
    packagingPerOrder: 0, collectionFeePct: 0, halfLifeDays: 7, entityPriorStrength: 10, curveMinDays: 5, qualityGapPts: 10,
};

export const settingsOf = (saved: Partial<EngineSettings> | null | undefined): EngineSettings => ({ ...DEFAULT_SETTINGS, ...(saved || {}) });

// ---------------------------------------------------------------------------
// Small maths
// ---------------------------------------------------------------------------

function gammln(x: number) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x; const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
    let ser = 1.000000000190015;
    for (const v of c) ser += v / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
}
/** Regularised lower incomplete gamma P(a, x). */
export function gammp(a: number, x: number): number {
    if (x <= 0) return 0;
    if (x < a + 1) {
        let ap = a, sum = 1 / a, del = sum;
        for (let n = 0; n < 300; n++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; }
        return Math.min(1, sum * Math.exp(-x + a * Math.log(x) - gammln(a)));
    }
    let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
    for (let i = 1; i < 300; i++) {
        const an = -i * (i - a); b += 2;
        d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
        c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
        d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break;
    }
    return Math.max(0, 1 - Math.exp(-x + a * Math.log(x) - gammln(a)) * h);
}
/**
 * P(true CPO < limit) for `orders` orders on `spend`, with a weak prior
 * (`priorOrders` orders' worth) centred on `priorCpo`.
 */
export function probCpoBelow(orders: number, spend: number, limit: number, priorCpo: number, priorOrders = 2): number {
    if (!(limit > 0)) return 0;
    const shape = Math.max(0.01, priorOrders + orders);
    const rate = Math.max(1e-9, priorOrders * Math.max(1, priorCpo) + spend);
    return 1 - gammp(shape, rate / limit);
}

const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + (f(x) || 0), 0);
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const median = (xs: number[]) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const round = (v: number, step = 5) => Math.max(step, Math.round(v / step) * step);
const cairoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
export const dayOf = (iso: string) => cairoDay.format(new Date(iso));
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Orders → outcomes
// ---------------------------------------------------------------------------

export type Outcome = "delivered" | "returned" | "transit" | "cancelled" | "waiting";
export function outcomeOf(status: string): Outcome {
    const s = String(status || "").toLowerCase().trim();
    if (s === "delivered" || s === "collected") return "delivered";
    if (s === "returned" || s === "returning") return "returned";
    if (s === "cancelled" || s === "canceled" || s === "unavailable") return "cancelled";
    if (s === "waiting") return "waiting";
    return "transit";
}
/** Website (store) or messages (an order entered by hand from a chat). */
export const orderSource = (channel: string | null) => (/facebook|whats|insta|messenger|message|tiktok/i.test(channel || "") ? "messages" : "website");

/** The product's share of the order's value (an order with other products counts in part). */
function shareOf(o: EngineOrder, productId: string) {
    const total = sum(o.items, i => (Number(i.price_at_sale) || 0) * (Number(i.quantity) || 1));
    const mine = sum(o.items.filter(i => i.product_id === productId), i => (Number(i.price_at_sale) || 0) * (Number(i.quantity) || 1));
    if (!mine && !o.items.some(i => i.product_id === productId)) return 0;
    return total > 0 ? mine / total : 1 / Math.max(1, o.items.length);
}

export interface Rates { confirm: number; deliver: number }

/** What a delivered order leaves: its amount less the products, the courier, the packing and the courier's collection cut. */
export const orderGain = (o: EngineOrder, s: EngineSettings) =>
    (Number(o.total_amount) || 0) * (1 - (s.collectionFeePct || 0) / 100) - (Number(o.total_cost) || 0) - (Number(o.actual_shipping_cost) || 0) - (s.packagingPerOrder || 0);
/** What a returned order costs: the courier both ways as recorded, and the packing. */
export const orderLoss = (o: EngineOrder, s: EngineSettings) => (Number(o.actual_shipping_cost) || s.returnLossFallback) + (s.packagingPerOrder || 0);

/** The store's confirmation and delivery rates (the prior every product is smoothed toward). */
export function storeRates(orders: EngineOrder[]): Rates {
    const c = { conf: 0, decided: 0, del: 0, fin: 0 };
    for (const o of orders) {
        const k = outcomeOf(o.status);
        if (k !== "waiting") c.decided++;
        if (k !== "waiting" && k !== "cancelled") c.conf++;
        if (k === "delivered") { c.del++; c.fin++; }
        if (k === "returned") c.fin++;
    }
    return { confirm: div(c.conf, c.decided) ?? 0.7, deliver: div(c.del, c.fin) ?? 0.75 };
}

export interface ProductEconomics {
    productId: string; name: string;
    orders: number; cancelled: number; waiting: number; confirmed: number; delivered: number; returned: number; transit: number;
    bySource: Record<"website" | "messages", number>;
    confirmRate: number | null; deliverRate: number | null;
    /** Smoothed, used for decisions and forecasts. */
    confirm: number; deliver: number;
    revenueDelivered: number; gainPerDelivered: number; lossPerReturn: number; avgOrder: number;
    gainDelivered: number; lossReturned: number;
    forecastGain: number; forecastLoss: number;
    expectedDelivered: number; expectedReturned: number;
    /** Expected profit of one new order, before ads: the break-even CPO. */
    breakEvenCpo: number; targetCpo: number;
    stock: number | null; unitsPerDay: number; stockDays: number | null;
}

export function productEconomics(p: EngineProduct, orders: EngineOrder[], prior: Rates, s: EngineSettings, periodDays: number): ProductEconomics {
    const e = { orders: 0, cancelled: 0, waiting: 0, confirmed: 0, delivered: 0, returned: 0, transit: 0, website: 0, messages: 0,
        revenueDel: 0, gainDel: 0, lossRet: 0, wGainTransit: 0, wLossTransit: 0, wGainWaiting: 0, wLossWaiting: 0, units: 0, wTransit: 0, wWaiting: 0, totalAmt: 0 };
    for (const o of orders) {
        const w = shareOf(o, p.id);
        if (!w) continue;
        const k = outcomeOf(o.status);
        e.orders += w; e[orderSource(o.channel)] += w; e.totalAmt += w * (Number(o.total_amount) || 0);
        e.units += sum(o.items.filter(i => i.product_id === p.id), i => Number(i.quantity) || 1);
        const gain = orderGain(o, s);
        const loss = orderLoss(o, s);
        if (k === "cancelled") e.cancelled += w;
        else if (k === "waiting") { e.waiting += w; e.wWaiting += w; e.wGainWaiting += w * gain; e.wLossWaiting += w * loss; }
        else {
            e.confirmed += w;
            if (k === "delivered") { e.delivered += w; e.revenueDel += w * (Number(o.total_amount) || 0); e.gainDel += w * gain; }
            else if (k === "returned") { e.returned += w; e.lossRet += w * loss; }
            else { e.transit += w; e.wTransit += w; e.wGainTransit += w * gain; e.wLossTransit += w * loss; }
        }
    }
    const decided = e.orders - e.waiting;
    const finished = e.delivered + e.returned;
    const k = s.priorStrength;
    const confirm = (e.confirmed + k * prior.confirm) / (decided + k);
    const deliver = (e.delivered + k * prior.deliver) / (finished + k);
    const gainPerDelivered = e.delivered > 0 ? e.gainDel / e.delivered
        : e.wTransit > 0 ? e.wGainTransit / e.wTransit : e.wWaiting > 0 ? e.wGainWaiting / e.wWaiting : (p.price || 0) - (p.cost || 0);
    const lossPerReturn = e.returned > 0 ? e.lossRet / e.returned : s.returnLossFallback;
    const forecastGain = e.wGainTransit * deliver + e.wGainWaiting * confirm * deliver;
    const forecastLoss = e.wLossTransit * (1 - deliver) + e.wLossWaiting * confirm * (1 - deliver);
    const breakEvenCpo = confirm * (deliver * gainPerDelivered - (1 - deliver) * lossPerReturn);
    const unitsPerDay = periodDays > 0 ? e.units / periodDays : 0;
    return {
        productId: p.id, name: p.name,
        orders: e.orders, cancelled: e.cancelled, waiting: e.waiting, confirmed: e.confirmed, delivered: e.delivered, returned: e.returned, transit: e.transit,
        bySource: { website: e.website, messages: e.messages },
        confirmRate: div(e.confirmed, decided), deliverRate: div(e.delivered, finished),
        confirm, deliver,
        revenueDelivered: e.revenueDel, gainPerDelivered, lossPerReturn, avgOrder: div(e.totalAmt, e.orders) ?? 0,
        gainDelivered: e.gainDel, lossReturned: e.lossRet, forecastGain, forecastLoss,
        expectedDelivered: e.delivered + e.transit * deliver + e.waiting * confirm * deliver,
        expectedReturned: e.returned + e.transit * (1 - deliver) + e.waiting * confirm * (1 - deliver),
        breakEvenCpo, targetCpo: breakEvenCpo * (1 - s.safety),
        stock: p.stock, unitsPerDay, stockDays: p.stock !== null && unitsPerDay > 0 ? p.stock / unitsPerDay : null,
    };
}

// ---------------------------------------------------------------------------
// Meta's numbers → entities
// ---------------------------------------------------------------------------

export type Level = "campaign" | "adset" | "ad";
export type Source = "website" | "messages";

export interface Funnel {
    spend: number; impressions: number; reach: number; clicks: number; linkClicks: number; landing: number; atc: number; checkouts: number;
    results: number; purchaseValue: number; video3s: number; thruplays: number; days: number; firstDay: string | null; lastDay: string | null;
}
const emptyFunnel = (): Funnel => ({ spend: 0, impressions: 0, reach: 0, clicks: 0, linkClicks: 0, landing: 0, atc: 0, checkouts: 0, results: 0, purchaseValue: 0, video3s: 0, thruplays: 0, days: 0, firstDay: null, lastDay: null });

/** Messages campaigns are judged on conversations, sales campaigns on purchases. */
export function sourceOfAd(r: Pick<InsightRow, "objective" | "campaign_name" | "messages" | "purchases">): Source {
    const o = String(r.objective || "").toUpperCase();
    if (o.includes("MESSAGES") || /message|messag|\bmsg\b|رسايل|رسائل|واتس|whats/i.test(r.campaign_name || "")) return "messages";
    return "website";
}

export interface EntityStats {
    level: Level; id: string; name: string; campaignId: string | null; adsetId: string | null;
    productId: string | null; source: Source;
    total: Funnel; recent: Funnel; early: Funnel;
    frequency: number | null; cpm: number | null; ctr: number | null; cpc: number | null; cpr: number | null;
    hookRate: number | null; holdRate: number | null; landingRate: number | null; atcRate: number | null; cvr: number | null;
    recentCtr: number | null; earlyCtr: number | null; recentCpm: number | null; earlyCpm: number | null; recentFrequency: number | null;
    orders: number; recentOrders: number; cpo: number | null; recentCpo: number | null; earlyCpo: number | null;
    cpco: number | null; cpdo: number | null; profit: number | null; profitPerDay: number | null; roas: number | null;
    pBelowBreakEven: number | null; pBelowTarget: number | null;
    /** Orders tied to this exact ad / ad set / campaign by the order's utm tag. */
    exactOrders: number; exactFinished: number;
    /** This entity's own rates and break-even, from its exact orders smoothed toward the product's. */
    confirm: number | null; deliver: number | null; breakEvenCpo: number | null; targetCpo: number | null;
    /** Recent days weighted more (half-life): what the verdict is judged on. */
    weighted: { spend: number; orders: number };
    /** Daily orders ≈ a × spend^b, from its days; the daily budget where one more order costs the break-even. */
    curve: { a: number; b: number; days: number; optimalBudget: number | null; capped: boolean; r2: number } | null;
    /** Link CTR change per day, as a share of its average (−0.05 = −5% a day). */
    ctrTrend: number | null;
    daily: Map<string, { spend: number; results: number; impressions: number; linkClicks: number; exact: number }>;
    status: string | null; dailyBudget: number | null; budgetOwner: { level: Level; id: string; name: string } | null;
    ageDays: number | null;
    verdict: "winner" | "good" | "thin" | "losing" | "learning" | "no-data" | "paused";
}

function addInto(f: Funnel, r: InsightRow, vat: number) {
    const m = r.vat_included ? 1 : 1 + vat;
    f.spend += (Number(r.spend) || 0) * m;
    f.impressions += Number(r.impressions) || 0; f.reach += Number(r.reach) || 0;
    f.clicks += Number(r.clicks) || 0; f.linkClicks += Number(r.link_clicks) || 0; f.landing += Number(r.landing_views) || 0;
    f.atc += Number(r.add_to_cart) || 0; f.checkouts += Number(r.checkouts) || 0;
    f.results += sourceOfAd(r) === "messages" ? Number(r.messages) || 0 : Number(r.purchases) || 0;
    f.purchaseValue += Number(r.purchase_value) || 0; f.video3s += Number(r.video_3s) || 0; f.thruplays += Number(r.thruplays) || 0;
    if (!f.firstDay || r.date < f.firstDay) f.firstDay = r.date;
    if (!f.lastDay || r.date > f.lastDay) f.lastDay = r.date;
}

export interface EngineInput {
    from: string; to: string;
    insights: InsightRow[];
    objects: AdObject[];
    orders: EngineOrder[];
    products: EngineProduct[];
    /** The product of an ad, from its names (ad_product_links, then the SKU in the name). */
    productOfAd: (r: InsightRow) => string | null;
    settings: EngineSettings;
    /** When each target's budget was last changed by a done to-do (key → ISO time). */
    lastBudgetChange?: Map<string, string>;
    /** Budget changes made from to-dos (done by hand or applied on Meta), for following them up. */
    changes?: BudgetChange[];
}

export interface BudgetChange { targetId: string; action: string; at: string; from: number | null; to: number | null }

/** How a budget change has gone since: orders and their cost the days before it and the days after. */
export interface FollowUp {
    targetId: string; level: Level; name: string; productId: string | null; action: string; at: string; from: number | null; to: number | null;
    daysBefore: number; daysAfter: number;
    spendPerDayBefore: number | null; spendPerDayAfter: number | null;
    ordersPerDayBefore: number | null; ordersPerDayAfter: number | null;
    cpoBefore: number | null; cpoAfter: number | null; breakEvenCpo: number | null;
    status: "early" | "good" | "worse" | "losing";
}

export interface Todo {
    key: string; level: "product" | Level; targetId: string; targetName: string; productId: string | null;
    action: string; title: string; detail: string; value: number | null; priority: 1 | 2 | 3; confidence: number; impact: number | null;
}

export interface EngineResult {
    from: string; to: string; ranAt: string;
    prior: Rates;
    products: (ProductEconomics & { spend: number; adOrders: number; cpo: number | null; cpco: number | null; cpdo: number | null;
        profitNow: number; profitForecast: number; roas: number | null; pProfitable: number | null; calibration: Record<Source, number | null>;
        /** Share of its store orders tied to an exact campaign by the utm tag. */
        tiedShare: number | null })[];
    entities: EntityStats[];
    todos: Todo[];
    totals: { spend: number; orders: number; profitNow: number; profitForecast: number; cpo: number | null; cpdo: number | null };
    accountCpm: number | null;
    unlinkedSpend: number;
    /** Share of store orders in the period tied to an exact ad by their utm tag. */
    tiedShare: number | null;
    followUps: FollowUp[];
}

const ACTIVE = (s: string | null | undefined) => !s || /ACTIVE|IN_PROCESS|WITH_ISSUES/i.test(s);
const money = (v: number) => `${Math.round(v).toLocaleString("en")} ج`;
const pctTxt = (v: number | null, d = 1) => (v === null ? "—" : `${v.toFixed(d)}%`);

export function runEngine(input: EngineInput): EngineResult {
    const s = input.settings;
    const periodDays = Math.max(1, Math.round((Date.parse(input.to) - Date.parse(input.from)) / 86_400_000) + 1);
    const recentFrom = addDays(input.to, -(s.recentDays - 1));
    const weightOf = (day: string) => Math.pow(0.5, Math.max(0, (Date.parse(input.to) - Date.parse(day)) / 86_400_000) / Math.max(1, s.halfLifeDays));
    const inPeriod = input.orders.filter(o => { const d = dayOf(o.created_at); return d >= input.from && d <= input.to; });
    const prior = storeRates(inPeriod);
    const productIds = new Set(input.products.map(p => p.id));
    const objById = new Map(input.objects.map(o => [o.id, o]));

    // ------------------------------------------------------------------ entities from Meta's rows
    const ent = new Map<string, EntityStats>();
    const productOf = new Map<string, string | null>();
    const parents = new Map<string, { adset: string | null; campaign: string | null }>();
    let unlinkedSpend = 0;
    const unlinkedBy = new Map<string, number>();
    const rows = input.insights.filter(r => r.date >= input.from && r.date <= input.to);
    const mixed = new Set<string>();
    const firstDayOf = new Map<string, string>();
    for (const r of input.insights) {
        for (const id of [r.ad_id, r.adset_id, r.campaign_id]) if (id && (!firstDayOf.has(id) || r.date < firstDayOf.get(id)!)) firstDayOf.set(id, r.date);
    }
    const blank = (level: Level, id: string, name: string, r: InsightRow, pid: string | null): EntityStats => ({
        level, id, name, campaignId: r.campaign_id, adsetId: level === "campaign" ? null : r.adset_id,
        productId: pid, source: sourceOfAd(r), total: emptyFunnel(), recent: emptyFunnel(), early: emptyFunnel(),
        frequency: null, cpm: null, ctr: null, cpc: null, cpr: null, hookRate: null, holdRate: null, landingRate: null, atcRate: null, cvr: null,
        recentCtr: null, earlyCtr: null, recentCpm: null, earlyCpm: null, recentFrequency: null,
        orders: 0, recentOrders: 0, cpo: null, recentCpo: null, earlyCpo: null, cpco: null, cpdo: null, profit: null, profitPerDay: null, roas: null,
        pBelowBreakEven: null, pBelowTarget: null, exactOrders: 0, exactFinished: 0, confirm: null, deliver: null, breakEvenCpo: null, targetCpo: null,
        weighted: { spend: 0, orders: 0 }, curve: null, ctrTrend: null, daily: new Map(),
        status: null, dailyBudget: null, budgetOwner: null, ageDays: null, verdict: "no-data",
    });
    for (const r of rows) {
        let pid = productOf.get(r.ad_id);
        if (pid === undefined) { pid = input.productOfAd(r); if (pid && !productIds.has(pid)) pid = null; productOf.set(r.ad_id, pid); }
        if (!pid) {
            const v = (Number(r.spend) || 0) * (r.vat_included ? 1 : 1 + s.vat);
            unlinkedSpend += v;
            const k = r.campaign_name || r.ad_name || r.ad_id;
            unlinkedBy.set(k, (unlinkedBy.get(k) || 0) + v);
        }
        parents.set(r.ad_id, { adset: r.adset_id, campaign: r.campaign_id });
        if (r.adset_id) parents.set(r.adset_id, { adset: r.adset_id, campaign: r.campaign_id });
        const m = r.vat_included ? 1 : 1 + s.vat;
        const results = sourceOfAd(r) === "messages" ? Number(r.messages) || 0 : Number(r.purchases) || 0;
        for (const [level, id, name] of [["ad", r.ad_id, r.ad_name], ["adset", r.adset_id, r.adset_name], ["campaign", r.campaign_id, r.campaign_name]] as [Level, string | null, string | null][]) {
            if (!id) continue;
            const key = `${level}:${id}`;
            let e = ent.get(key);
            if (!e) { e = blank(level, id, name || id, r, pid); ent.set(key, e); }
            // An ad set or campaign selling several products belongs to none of them.
            if (!mixed.has(key) && e.productId !== pid) {
                if (e.productId && pid) { mixed.add(key); e.productId = null; } else e.productId = e.productId || pid;
            }
            addInto(e.total, r, s.vat);
            if (r.date >= recentFrom) addInto(e.recent, r, s.vat);
            const d = e.daily.get(r.date) || { spend: 0, results: 0, impressions: 0, linkClicks: 0, exact: 0 };
            d.spend += (Number(r.spend) || 0) * m; d.results += results; d.impressions += Number(r.impressions) || 0; d.linkClicks += Number(r.link_clicks) || 0;
            e.daily.set(r.date, d);
        }
    }
    for (const r of rows) {
        for (const [level, id] of [["ad", r.ad_id], ["adset", r.adset_id], ["campaign", r.campaign_id]] as [Level, string | null][]) {
            if (!id) continue;
            const e = ent.get(`${level}:${id}`);
            if (e?.total.firstDay && r.date <= addDays(e.total.firstDay, s.recentDays - 1)) addInto(e.early, r, s.vat);
        }
    }
    for (const e of ent.values()) {
        e.total.days = e.total.firstDay && e.total.lastDay ? Math.round((Date.parse(e.total.lastDay) - Date.parse(e.total.firstDay)) / 86_400_000) + 1 : 0;
    }

    // ------------------------------------------------------------------ exact orders: the order's utm tag names the ad
    type Exact = { orders: number; confirmed: number; decided: number; delivered: number; returned: number; gainDel: number };
    const exact = new Map<string, Exact>();
    const exactAdd = (key: string, o: EngineOrder) => {
        const x = exact.get(key) || { orders: 0, confirmed: 0, decided: 0, delivered: 0, returned: 0, gainDel: 0 };
        const k = outcomeOf(o.status);
        x.orders++;
        if (k !== "waiting") x.decided++;
        if (k !== "waiting" && k !== "cancelled") x.confirmed++;
        if (k === "delivered") { x.delivered++; x.gainDel += orderGain(o, s); }
        if (k === "returned") x.returned++;
        exact.set(key, x);
        const e = ent.get(key);
        if (e) { const day = e.daily.get(dayOf(o.created_at)); if (day) day.exact++; }
    };
    const tiedOrders = new Set<string>();
    for (const o of inPeriod) {
        const a = o.attribution;
        const ids = [a?.utm_content, a?.utm_campaign, a?.utm_term, a?.utm_id].map(v => String(v || "").trim()).filter(v => /^\d{10,}$/.test(v));
        for (const id of ids) {
            if (ent.has(`ad:${id}`)) {
                const p = parents.get(id);
                exactAdd(`ad:${id}`, o); if (p?.adset) exactAdd(`adset:${p.adset}`, o); if (p?.campaign) exactAdd(`campaign:${p.campaign}`, o);
            } else if (ent.has(`adset:${id}`)) {
                const p = parents.get(id);
                exactAdd(`adset:${id}`, o); if (p?.campaign) exactAdd(`campaign:${p.campaign}`, o);
            } else if (ent.has(`campaign:${id}`)) exactAdd(`campaign:${id}`, o);
            else continue;
            tiedOrders.add(o.id);
            break;
        }
    }

    // ------------------------------------------------------------------ products
    const econ = new Map(input.products.map(p => [p.id, productEconomics(p, inPeriod, prior, s, periodDays)]));
    const accountCpm = median([...ent.values()].filter(e => e.level === "adset" && e.total.impressions > 1000).map(e => (e.total.spend / e.total.impressions) * 1000));

    // Each product's real orders, shared among its ads at each level: the exactly tied
    // ones where they are, the rest in proportion to the results Meta credits.
    const calibration = new Map<string, Record<Source, number | null>>();
    for (const [pid, ec] of econ) {
        const cal: Record<Source, number | null> = { website: null, messages: null };
        for (const src of ["website", "messages"] as Source[]) {
            for (const level of ["ad", "adset", "campaign"] as Level[]) {
                const list = [...ent.values()].filter(e => e.level === level && e.productId === pid && e.source === src);
                if (!list.length) continue;
                const tied = sum(list, e => exact.get(`${level}:${e.id}`)?.orders || 0);
                const residual = Math.max(0, ec.bySource[src] - tied);
                // While only some orders carry their ad's id, the untagged rest is shared among all
                // the product's ads by Meta's results (tagged ones too: they bring untagged orders as well).
                const pool = list;
                const poolResults = sum(pool, e => e.total.results);
                const factor = poolResults > 0 ? residual / poolResults : null;
                if (level === "ad") cal[src] = poolResults > 0 ? ec.bySource[src] / Math.max(1e-9, sum(list, e => e.total.results)) : null;
                for (const e of list) {
                    const x = exact.get(`${level}:${e.id}`);
                    e.exactOrders = x?.orders || 0;
                    e.exactFinished = (x?.delivered || 0) + (x?.returned || 0);
                    const share = factor !== null && pool.includes(e) ? e.total.results * factor : 0;
                    e.orders = e.exactOrders + share;
                    const perResult = e.total.results > 0 ? share / e.total.results : 0;
                    e.recentOrders = e.recent.results * perResult + sum([...e.daily.entries()].filter(([d]) => d >= recentFrom), ([, d]) => d.exact);
                    let wS = 0, wO = 0;
                    for (const [d, v] of e.daily) { const w = weightOf(d); wS += v.spend * w; wO += (v.exact + v.results * perResult) * w; }
                    e.weighted = { spend: wS, orders: wO };
                    // Its own rates: its exact orders, smoothed toward the product's.
                    const k = s.entityPriorStrength;
                    e.confirm = ((x?.confirmed || 0) + k * ec.confirm) / ((x?.decided || 0) + k);
                    e.deliver = ((x?.delivered || 0) + k * ec.deliver) / ((x?.delivered || 0) + (x?.returned || 0) + k);
                    const gain = x && x.delivered >= 3 ? x.gainDel / x.delivered : ec.gainPerDelivered;
                    e.breakEvenCpo = e.confirm * (e.deliver * gain - (1 - e.deliver) * ec.lossPerReturn);
                    e.targetCpo = e.breakEvenCpo * (1 - s.safety);
                }
            }
        }
        calibration.set(pid, cal);
    }

    // ------------------------------------------------------------------ each entity's numbers and verdict
    // An uploaded report may have no clicks column: then CTR and CPC are unknown, not zero.
    const hasClicks = rows.some(r => (Number(r.link_clicks) || 0) > 0);
    for (const e of ent.values()) {
        const f = e.total, rcnt = e.recent, er = e.early;
        e.cpm = div(f.spend * 1000, f.impressions); e.ctr = hasClicks ? div(f.linkClicks * 100, f.impressions) : null; e.cpc = hasClicks ? div(f.spend, f.linkClicks) : null;
        e.cpr = div(f.spend, f.results); e.frequency = div(f.impressions, f.reach);
        e.hookRate = f.video3s > 0 ? div(f.video3s * 100, f.impressions) : null; e.holdRate = f.video3s > 0 ? div(f.thruplays * 100, f.video3s) : null;
        e.landingRate = f.landing > 0 ? div(f.landing * 100, f.linkClicks) : null; e.atcRate = f.atc > 0 ? div(f.atc * 100, f.landing || f.linkClicks) : null;
        e.cvr = e.source === "website" && hasClicks ? div(f.results * 100, f.linkClicks) : null;
        e.recentCtr = !hasClicks ? null : div(rcnt.linkClicks * 100, rcnt.impressions); e.earlyCtr = !hasClicks ? null : div(er.linkClicks * 100, er.impressions);
        e.recentCpm = div(rcnt.spend * 1000, rcnt.impressions); e.earlyCpm = div(er.spend * 1000, er.impressions);
        e.recentFrequency = div(rcnt.impressions, rcnt.reach);
        // CTR trend: a line through its days (weighted by impressions), as a share of its average per day.
        const pts = [...e.daily.entries()].filter(([, d]) => d.impressions >= 300).sort(([a], [b]) => a.localeCompare(b));
        if (pts.length >= 5) {
            const xs = pts.map((_, i) => i), ys = pts.map(([, d]) => (d.linkClicks * 100) / d.impressions), ws = pts.map(([, d]) => d.impressions);
            const W = sum(ws, w => w), mx = sum(xs.map((x, i) => x * ws[i]), v => v) / W, my = sum(ys.map((y, i) => y * ws[i]), v => v) / W;
            const cov = sum(xs.map((x, i) => ws[i] * (x - mx) * (ys[i] - my)), v => v), vx = sum(xs.map((x, i) => ws[i] * (x - mx) ** 2), v => v);
            e.ctrTrend = vx > 0 && my > 0 ? cov / vx / my : null;
        }
        const ec = e.productId ? econ.get(e.productId) : undefined;
        if (ec && e.breakEvenCpo !== null) {
            e.cpo = div(f.spend, e.orders); e.recentCpo = div(rcnt.spend, e.recentOrders);
            const perResult = e.total.results > 0 ? (e.orders - e.exactOrders) / e.total.results : 0;
            e.earlyCpo = div(er.spend, er.results * perResult + 0);
            e.cpco = e.cpo !== null ? e.cpo / Math.max(0.05, e.confirm ?? ec.confirm) : null;
            e.cpdo = e.cpo !== null ? e.cpo / Math.max(0.05, (e.confirm ?? ec.confirm) * (e.deliver ?? ec.deliver)) : null;
            e.profit = e.orders * e.breakEvenCpo - f.spend;
            e.profitPerDay = f.days > 0 ? e.profit / f.days : null;
            e.roas = div(e.orders * (e.confirm ?? ec.confirm) * (e.deliver ?? ec.deliver) * ec.avgOrder, f.spend);
            const productSpend = sum([...ent.values()].filter(x => x.level === e.level && x.productId === e.productId && x.source === e.source), x => x.total.spend);
            const productCpo = div(productSpend, ec.bySource[e.source]) ?? ec.breakEvenCpo;
            // Judged on the recent-weighted numbers: what it does now matters more than what it did.
            e.pBelowBreakEven = probCpoBelow(e.weighted.orders, e.weighted.spend, e.breakEvenCpo, productCpo);
            e.pBelowTarget = probCpoBelow(e.weighted.orders, e.weighted.spend, e.targetCpo ?? ec.targetCpo, productCpo);
        }
        const obj = objById.get(e.id);
        e.status = obj?.effective_status || obj?.status || null;
        const born = obj?.created_time ? dayOf(obj.created_time) : firstDayOf.get(e.id) || null;
        e.ageDays = born ? Math.round((Date.parse(input.to) - Date.parse(born)) / 86_400_000) + 1 : null;
        const adset = e.adsetId ? objById.get(e.adsetId) : undefined;
        const camp = e.campaignId ? objById.get(e.campaignId) : undefined;
        const owner = e.level === "campaign" ? camp : adset?.daily_budget ? adset : camp?.daily_budget ? camp : adset || camp;
        if (owner) { e.budgetOwner = { level: owner.level as Level, id: owner.id, name: owner.name || owner.id }; e.dailyBudget = owner.daily_budget; }
        // The budget's response curve: daily orders ≈ a × spend^b (log-log least squares over its days).
        if (ec && e.breakEvenCpo && e.breakEvenCpo > 0 && (e.level === "adset" || e.level === "campaign")) {
            const perResult = e.total.results > 0 ? (e.orders - e.exactOrders) / e.total.results : 0;
            const days = [...e.daily.values()].filter(d => d.spend > 0).map(d => ({ x: d.spend, y: d.exact + d.results * perResult }));
            if (days.length >= s.curveMinDays) {
                const meanX = sum(days, d => d.x) / days.length;
                const cv = Math.sqrt(sum(days, d => (d.x - meanX) ** 2) / days.length) / meanX;
                if (cv >= 0.15) {
                    const lx = days.map(d => Math.log(d.x)), ly = days.map(d => Math.log(d.y + 0.5));
                    const mx = sum(lx, v => v) / lx.length, my = sum(ly, v => v) / ly.length;
                    const vx = sum(lx, v => (v - mx) ** 2);
                    const cov = sum(lx.map((v, i) => (v - mx) * (ly[i] - my)), v => v), vy = sum(ly, v => (v - my) ** 2);
                    // How much of the day-to-day change in orders the spend explains.
                    const r2 = vx > 0 && vy > 0 ? (cov * cov) / (vx * vy) : 0;
                    let b = vx > 0 ? cov / vx : 1;
                    b = Math.min(1, Math.max(0.25, b));
                    const a = Math.exp(my - b * mx);
                    // Trusted only up to twice its biggest day: past what it has spent, the curve is a guess.
                    // Spend here carries VAT; Meta's budget doesn't.
                    const ceiling = 2 * Math.max(...days.map(d => d.x));
                    const raw = b < 0.97 ? Math.pow(a * b * e.breakEvenCpo, 1 / (1 - b)) : Infinity;
                    const capped = !(raw <= ceiling);
                    e.curve = { a, b, days: days.length, optimalBudget: r2 >= 0.15 ? Math.min(Number.isFinite(raw) ? raw : ceiling, ceiling) / (1 + s.vat) : null, capped, r2 };
                }
            }
        }
        const judge = ec ? f.spend >= s.judgeAfter * Math.max(1, e.targetCpo ?? ec.targetCpo) : false;
        if (!ACTIVE(e.status)) e.verdict = "paused";
        else if (!ec || e.pBelowBreakEven === null) e.verdict = "no-data";
        else if ((e.ageDays !== null && e.ageDays < s.learningDays) || !judge) e.verdict = "learning";
        else if ((e.pBelowTarget ?? 0) >= 0.8) e.verdict = "winner";
        else if ((e.pBelowBreakEven ?? 0) >= 0.8 || (e.pBelowTarget ?? 0) >= 0.5) e.verdict = "good";
        // Between: could go either way, so less money rather than none.
        else if ((e.pBelowBreakEven ?? 0) >= 0.35) e.verdict = "thin";
        else e.verdict = "losing";
    }

    // ------------------------------------------------------------------ decisions
    const todos: Todo[] = [];
    const add = (t: Todo) => { if (!todos.some(x => x.key === t.key)) todos.push(t); };
    /** Changed in the last two days per the follow-ups: judged there, not here. */
    const justChanged = (id: string) => (input.changes || []).some(c => c.targetId === id && Date.now() - Date.parse(c.at) < 2 * 86_400_000);
    const cooled = (id: string) => {
        const at = input.lastBudgetChange?.get(id);
        return !at || Date.now() - Date.parse(at) > s.budgetCooldownHours * 3_600_000;
    };

    const nameOf = (level: Level, id: string | null) => (id ? ent.get(`${level}:${id}`)?.name || null : null);
    /** «name» with where it sits, since ad set and ad names repeat across campaigns. */
    const placeOf = (e: EntityStats) => {
        const camp = e.level !== "campaign" ? nameOf("campaign", e.campaignId) : null;
        const set = e.level === "ad" ? nameOf("adset", e.adsetId) : null;
        const within = set ? ` في «${set}»` : camp ? ` في كامبين «${camp}»` : "";
        return `«${e.name}»${within}`;
    };
    const productRows: EngineResult["products"] = [];
    for (const p of input.products) {
        const ec = econ.get(p.id)!;
        const ads = [...ent.values()].filter(e => e.level === "ad" && e.productId === p.id);
        const spend = sum(ads, a => a.total.spend);
        if (!spend && ec.orders < 1) continue;
        const profitNow = ec.gainDelivered - ec.lossReturned - spend;
        const profitForecast = profitNow + ec.forecastGain - ec.forecastLoss;
        const cpo = spend > 0 ? div(spend, ec.orders) : null;
        const pProfitable = spend > 0 ? probCpoBelow(ec.orders, spend, ec.breakEvenCpo, cpo ?? ec.breakEvenCpo, 1) : null;
        productRows.push({
            ...ec, spend, adOrders: sum(ads, a => a.orders), cpo,
            cpco: spend > 0 ? div(spend, ec.confirmed + ec.waiting * ec.confirm) : null, cpdo: spend > 0 ? div(spend, ec.expectedDelivered) : null,
            profitNow, profitForecast, roas: spend <= 0 ? null : div(ec.revenueDelivered + (ec.transit * ec.deliver + ec.waiting * ec.confirm * ec.deliver) * ec.avgOrder, spend),
            pProfitable, calibration: calibration.get(p.id)!,
            tiedShare: ec.bySource.website > 0 ? sum([...ent.values()].filter(e => e.level === "campaign" && e.productId === p.id && e.source === "website"), e => e.exactOrders) / ec.bySource.website : null,
        });
        // To-dos only for products whose ads are running now (spent in the last days).
        const live = sum(ads, a => a.recent.spend) > 0;
        if (!spend || !live) continue;
        const name = p.name;
        const gainKnown = ec.delivered + ec.transit + ec.waiting >= 3;
        if (ec.gainPerDelivered <= 0 || ec.breakEvenCpo <= 0) {
            add({ key: `kill_product:product:${p.id}`, level: "product", targetId: p.id, targetName: name, productId: p.id, action: "kill_product", priority: 1, confidence: 0.95,
                title: `${name}: بيخسر حتى من غير إعلانات`,
                detail: `الأوردر المتسلم بيكسب ${money(ec.gainPerDelivered)} بس، ومع المرتجع ${pctTxt((1 - ec.deliver) * 100, 0)} كل أوردر بيخسر قبل ما تصرف على الإعلان. ارفع السعر، أو قلّل التكلفة، أو وقّف إعلانات المنتج.${gainKnown ? "" : " (ده من السعر والتكلفة المتسجلين على المنتج لأن أوردراته قليلة: اتأكد إنهم صح.)"}`,
                value: null, impact: -profitForecast / periodDays });
        } else if (pProfitable !== null && pProfitable < 0.1 && spend >= 3 * ec.breakEvenCpo && cpo !== null) {
            const needed = cpo / (1 - s.safety);
            const priceUp = Math.max(0, (needed - ec.breakEvenCpo) / Math.max(0.05, ec.confirm * ec.deliver));
            add({ key: `kill_product:product:${p.id}`, level: "product", targetId: p.id, targetName: name, productId: p.id, action: "kill_product", priority: 1, confidence: 1 - pProfitable,
                title: `${name}: الإعلانات مش بتجيب ربح، ابطل تبيعه بالشكل ده`,
                detail: `الأوردر بيكلّف ${money(cpo)} والمنتج يستحمل ${money(ec.breakEvenCpo)} بالكتير (احتمال الربح ${pctTxt(pProfitable * 100, 0)}). عشان يوصل للهدف بهامش ${Math.round(s.safety * 100)}% لازم السعر يزيد حوالي ${money(priceUp)}، أو تبيعه في باندل يرفع متوسط الأوردر، أو تجرّب أنجل يجيب الأوردر أرخص؛ غير كده وقّف إعلاناته.`,
                value: Math.round(priceUp), impact: -profitForecast / periodDays });
        } else if (cpo !== null && cpo > ec.targetCpo && cpo < ec.breakEvenCpo * 1.2 && ec.orders >= 10) {
            const needed = cpo / (1 - s.safety);
            const priceUp = Math.max(0, (needed - ec.breakEvenCpo) / Math.max(0.05, ec.confirm * ec.deliver));
            if (priceUp >= 10) add({ key: `price:product:${p.id}`, level: "product", targetId: p.id, targetName: name, productId: p.id, action: "price", priority: 2, confidence: 0.7,
                title: `${name}: الهامش رفيع، ارفع السعر ${money(priceUp)} أو اعمل باندل`,
                detail: `تكلفة الأوردر ${money(cpo)} قريبة من أقصى ما يستحمله (${money(ec.breakEvenCpo)}). زيادة ${money(priceUp)} في السعر، أو باندل يرفع متوسط الأوردر، بترجّع هامش أمان ${Math.round(s.safety * 100)}%.`,
                value: Math.round(priceUp), impact: null });
        }
        if (ec.confirmRate !== null && ec.orders >= 15 && ec.confirmRate * 100 < s.minConfirm) {
            add({ key: `confirm_flow:product:${p.id}`, level: "product", targetId: p.id, targetName: name, productId: p.id, action: "confirm_flow", priority: 2, confidence: 0.75,
                title: `${name}: نسبة التأكيد ${pctTxt(ec.confirmRate * 100, 0)} بس`,
                detail: `أقل من ${s.minConfirm}%: يا الإعلان بيجيب ناس مش جادة (راجع الجمهور والكرييتف وإن السعر واضح في الإعلان)، يا المتابعة بطيئة. كل نقطة تأكيد بتنزّل تكلفة الأوردر المتأكد.`,
                value: null, impact: null });
        }
        if (ec.deliverRate !== null && ec.delivered + ec.returned >= 15 && ec.deliverRate * 100 < s.minDeliver) {
            add({ key: `quality:product:${p.id}`, level: "product", targetId: p.id, targetName: name, productId: p.id, action: "quality", priority: 1, confidence: 0.8,
                title: `${name}: المرتجع عالي (التسليم ${pctTxt(ec.deliverRate * 100, 0)})`,
                detail: `كل مرتجع بيخسّر ${money(ec.lossPerReturn)}. اطلب ديبوزت من العملاء اللي استلامهم ضعيف، اتأكد من العنوان والمقاس قبل الشحن، وشوف لو الصور بتوعد بحاجة مختلفة عن المنتج.`,
                value: null, impact: (ec.returned / Math.max(1, ec.delivered + ec.returned)) * ec.lossPerReturn * ec.orders / periodDays });
        }
    }

    // Budget holders (ad sets with their own budget, or CBO campaigns).
    const holders = [...ent.values()].filter(e => (e.level === "adset" || e.level === "campaign") && e.budgetOwner?.id === e.id && e.productId && ACTIVE(e.status));
    for (const e of holders) {
        const ec = econ.get(e.productId!)!;
        if (e.verdict === "learning" || e.verdict === "no-data" || e.cpo === null || e.breakEvenCpo === null) continue;
        const budget = e.dailyBudget;
        const be = e.breakEvenCpo, target = e.targetCpo ?? ec.targetCpo;
        const label = `${e.level === "campaign" ? "الكامبين" : "الـ Ad set"} ${placeOf(e)}`;
        const perEgp = e.cpo > 0 ? be / e.cpo - 1 : 0;
        // The best budget, when the curve found one inside what it has tried.
        const opt = e.curve && !e.curve.capped ? e.curve.optimalBudget : null;
        const curveNote = !e.curve || e.curve.optimalBudget === null ? "" : e.curve.capped
            ? ` من ${e.curve.days} يوم من أيامه: لسه مفيش علامة إن الأوردر بيغلى مع الزيادة لحد ضعف أعلى يوم صرف (حوالي ${money(e.curve.optimalBudget ?? 0)} في اليوم).`
            : ` من ${e.curve.days} يوم من أيامه، كل ما الميزانية تزيد الأوردر بيغلى (معامل ${e.curve.b.toFixed(2)})، والميزانية اللي بتطلّع أعلى ربح حوالي ${money(e.curve.optimalBudget ?? 0)} في اليوم.`;
        const exactNote = e.exactOrders ? ` (${Math.round(e.exactOrders)} أوردر متربطين بيه بالظبط، تأكيدهم ${pctTxt((e.confirm ?? 0) * 100, 0)} وتسليمهم ${pctTxt((e.deliver ?? 0) * 100, 0)})` : "";
        const overOpt = opt !== null && budget !== null && budget > opt * 1.3;
        if (e.verdict === "winner" && !overOpt) {
            if (!cooled(e.id) || justChanged(e.id) || (e.recentFrequency ?? 0) >= s.fatigueFrequency) continue;
            const strong = (e.pBelowTarget ?? 0) >= 0.95 && e.cpo < 0.6 * target;
            const step = strong ? s.bigScaleStep : s.scaleStep;
            let next = budget ? round(budget * (1 + step)) : null;
            if (budget && opt !== null) {
                if (opt < budget * 1.1) continue; // already near its best budget: leave it
                next = round(Math.min(budget * (1 + s.bigScaleStep), opt));
            }
            add({ key: `scale:${e.level}:${e.id}`, level: e.level, targetId: e.id, targetName: e.name, productId: e.productId, action: "scale", priority: strong ? 1 : 2, confidence: e.pBelowTarget ?? 0.8,
                title: `زوّد ميزانية ${label}${next ? ` لـ ${next} ج في اليوم` : ` ${Math.round(step * 100)}%`}`,
                detail: `تكلفة الأوردر ${money(e.cpo)} (المتأكد ${money(e.cpco ?? 0)}، المتسلم ${money(e.cpdo ?? 0)})${exactNote}، والهدف ${money(target)}؛ احتمال إنه تحت الهدف ${pctTxt((e.pBelowTarget ?? 0) * 100, 0)}.${curveNote} ماتلمسش الميزانية تاني ${s.budgetCooldownHours} ساعة عشان ميتا تتعلم.`,
                value: next, impact: budget && next ? (next - budget) * (1 + s.vat) * perEgp * 0.7 : null });
        } else if (e.verdict === "thin" || (overOpt && e.verdict !== "losing")) {
            if (!cooled(e.id)) continue;
            const next = budget ? round(opt !== null ? Math.max(budget * (1 - s.cutStep), opt) : budget * (1 - s.cutStep)) : null;
            if (budget && next !== null && next >= budget) continue;
            add({ key: `reduce:${e.level}:${e.id}`, level: e.level, targetId: e.id, targetName: e.name, productId: e.productId, action: "reduce", priority: 2, confidence: 1 - (e.pBelowTarget ?? 0.5),
                title: `نزّل ميزانية ${label}${next ? ` لـ ${next} ج` : ` ${Math.round(s.cutStep * 100)}%`}`,
                detail: `تكلفة الأوردر ${money(e.cpo)}${exactNote}: أقصى حد ${money(be)} والهدف ${money(target)}.${curveNote} الفلوس الزيادة هنا بتجيب أوردرات أغلى من اللي تستاهله.`,
                value: next, impact: budget && next ? (budget - next) * (1 + s.vat) * Math.max(0, -perEgp) : null });
        } else if (e.verdict === "losing") {
            add({ key: `pause:${e.level}:${e.id}`, level: e.level, targetId: e.id, targetName: e.name, productId: e.productId, action: "pause", priority: 1, confidence: 1 - (e.pBelowBreakEven ?? 0),
                title: `وقّف ${label}`,
                detail: `صرف ${money(e.total.spend)} وجاب حوالي ${e.orders.toFixed(1)} أوردر = ${money(e.cpo)} للأوردر${exactNote}، والأوردر منه يستحمل ${money(be)} بالكتير (احتمال الربح ${pctTxt((e.pBelowBreakEven ?? 0) * 100, 0)}، والأيام الأخيرة واخدة وزن أكبر).${(e.profitPerDay ?? 0) < 0 ? ` بيخسّر حوالي ${money(-(e.profitPerDay ?? 0))} في اليوم.` : ""}`,
                value: 0, impact: Math.max(0, -(e.profitPerDay ?? 0)) });
        }
    }
    // Budget from losers to winners within a product.
    const byProduct = new Map<string, EntityStats[]>();
    for (const e of holders) if (e.productId) byProduct.set(e.productId, [...(byProduct.get(e.productId) || []), e]);
    for (const [pid, list] of byProduct) {
        const win = list.filter(e => e.verdict === "winner").sort((a, b) => (a.cpo ?? 1e9) - (b.cpo ?? 1e9))[0];
        const lose = list.filter(e => e.verdict === "losing" || e.verdict === "thin").sort((a, b) => (b.cpo ?? 0) - (a.cpo ?? 0))[0];
        if (win && lose && lose.dailyBudget) {
            add({ key: `shift:${lose.level}:${lose.id}:${win.id}`, level: lose.level, targetId: lose.id, targetName: lose.name, productId: pid, action: "shift", priority: 2, confidence: 0.75,
                title: `انقل ميزانية ${placeOf(lose)} لـ ${placeOf(win)}`,
                detail: `نفس المنتج: «${win.name}» بيجيب الأوردر بـ ${money(win.cpo ?? 0)} و«${lose.name}» بـ ${money(lose.cpo ?? 0)}. الفلوس اللي بتخسر هنا تكسب هناك.`,
                value: lose.dailyBudget, impact: null });
        }
    }

    // Ads and ad sets that bring poor orders (their own delivery far under the product's).
    for (const e of [...ent.values()].filter(x => (x.level === "ad" || x.level === "adset") && x.productId && ACTIVE(x.status) && x.exactFinished >= 8)) {
        const ec = econ.get(e.productId!)!;
        const gap = (ec.deliver - (e.deliver ?? ec.deliver)) * 100;
        if (gap >= s.qualityGapPts) {
            add({ key: `quality_ad:${e.level}:${e.id}`, level: e.level, targetId: e.id, targetName: e.name, productId: e.productId, action: "quality_ad", priority: 2, confidence: Math.min(0.9, 0.5 + e.exactFinished / 40),
                title: `${e.level === "ad" ? "الإعلان" : "الـ Ad set"} ${placeOf(e)} بيجيب أوردرات بترجع`,
                detail: `تسليم أوردراته ${pctTxt((e.deliver ?? 0) * 100, 0)} قصاد ${pctTxt(ec.deliver * 100, 0)} للمنتج كله (${e.exactFinished} أوردر خلصوا). الجمهور أو الوعد في الكرييتف مش مظبوط: راجع الاستهداف، ووضّح السعر والمقاس، أو اطلب ديبوزت لأوردراته.`,
                value: null, impact: null });
        }
    }

    // Ads: the creative.
    for (const e of [...ent.values()].filter(x => x.level === "ad" && x.productId && ACTIVE(x.status) && x.total.impressions >= 3000)) {
        const ec = econ.get(e.productId!)!;
        const where = `الإعلان ${placeOf(e)}`;
        const dropping = e.ctrTrend !== null && e.ctrTrend <= -0.04;
        const fatigued = (e.recentFrequency ?? 0) >= s.fatigueFrequency && ((e.recentCtr !== null && e.earlyCtr !== null && e.recentCtr < 0.7 * e.earlyCtr) || dropping);
        const cpoRising = e.recentCpo !== null && e.earlyCpo !== null && e.recentCpo > 1.3 * e.earlyCpo && e.recentOrders >= 2;
        if (fatigued || ((e.recentFrequency ?? 0) >= s.fatigueFrequency && cpoRising) || (dropping && (e.recentFrequency ?? 0) >= 2.5)) {
            add({ key: `refresh:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "refresh", priority: 2, confidence: 0.75,
                title: `${where} اتحرق: نزّل نسخة جديدة`,
                detail: `الفريكونسي آخر ${s.recentDays} أيام ${(e.recentFrequency ?? 0).toFixed(1)}، والـ CTR من ${pctTxt(e.earlyCtr, 2)} لـ ${pctTxt(e.recentCtr, 2)}${e.ctrTrend !== null ? ` (بينزل ${pctTxt(-e.ctrTrend * 100, 1)} في اليوم)` : ""}${cpoRising ? `، وتكلفة الأوردر من ${money(e.earlyCpo ?? 0)} لـ ${money(e.recentCpo ?? 0)}` : ""}. نفس الأنجل بفيديو أو هوك تاني، أو جمهور أوسع.`,
                value: null, impact: null });
        }
        if (e.hookRate !== null && e.total.impressions >= 5000 && e.hookRate < s.hookFloor) {
            add({ key: `new_hook:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "new_hook", priority: 3, confidence: 0.7,
                title: `${where}: غيّر أول 3 ثواني`,
                detail: `${pctTxt(e.hookRate)} بس بيكمّلوا 3 ثواني (المفروض ${s.hookFloor}%+). ابدأ بالمشكلة أو النتيجة أو المنتج شغال، مش لوجو أو مقدمة.`,
                value: null, impact: null });
        } else if (e.holdRate !== null && e.total.video3s >= 2000 && e.holdRate < s.holdFloor) {
            add({ key: `hold:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "hold", priority: 3, confidence: 0.6,
                title: `${where}: الناس بتقفل الفيديو بدري`,
                detail: `${pctTxt(e.holdRate)} بس من اللي شافوا 3 ثواني كمّلوا (المفروض ${s.holdFloor}%+). قصّر الفيديو وحط الفايدة والسعر بدري.`,
                value: null, impact: null });
        }
        const cheapReach = accountCpm === null || (e.cpm ?? 0) <= 1.3 * accountCpm;
        if (e.ctr !== null && e.total.impressions >= 5000 && e.ctr < s.ctrFloor && cheapReach) {
            add({ key: `new_angle:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "new_angle", priority: 2, confidence: 0.7,
                title: `${where}: الكرييتف مش شادّ، جرّب أنجل مختلف`,
                detail: `الـ CTR ${pctTxt(e.ctr, 2)} (أقل من ${s.ctrFloor}%) مع إن الوصول مش غالي (CPM ${money(e.cpm ?? 0)}). المشكلة في الرسالة مش الجمهور: جرّب أنجل تاني (مشكلة/حل، قبل وبعد، عرض سعر، تجربة عميل).`,
                value: null, impact: null });
        }
        if (accountCpm !== null && e.cpm !== null && e.cpm > 1.5 * accountCpm && e.total.impressions >= 5000) {
            add({ key: `broaden:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "broaden", priority: 3, confidence: 0.6,
                title: `${where}: الوصول غالي (CPM ${money(e.cpm)})`,
                detail: `أغلى ${((e.cpm / accountCpm - 1) * 100).toFixed(0)}% من المتوسط عندك (${money(accountCpm)}). وسّع الجمهور (Broad/Advantage+)، شيل الاهتمامات الضيقة، وفعّل كل الـ placements.`,
                value: null, impact: null });
        }
        if (e.source === "website" && e.ctr !== null && e.ctr >= s.ctrGood && e.cvr !== null && e.total.linkClicks >= 150 && e.cvr < s.cvrFloor) {
            const why = e.landingRate !== null && e.landingRate < 60 ? "الصفحة بطيئة (كتير بيدوس ومايفتحش الصفحة)" : e.atcRate !== null && e.atcRate < 8 ? "الناس بتفتح الصفحة ومبتضيفش للسلة: السعر أو الصور أو الوصف" : "الناس بتضيف وماتكمّلش: خطوات الطلب أو الشحن أو الثقة";
            add({ key: `fix_landing:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "fix_landing", priority: 2, confidence: 0.65,
                title: `${where}: الإعلان شغال، الصفحة مش بتبيع`,
                detail: `CTR ${pctTxt(e.ctr, 2)} كويس، بس ${pctTxt(e.cvr, 2)} بس من الضغطات بتشتري (المفروض ${s.cvrFloor}%+). ${why}.`,
                value: null, impact: null });
        }
        if (e.source === "messages" && e.cpo !== null && e.breakEvenCpo !== null && e.cpo > e.breakEvenCpo && e.cpr !== null && e.cpr < (e.targetCpo ?? ec.targetCpo) * 0.5) {
            add({ key: `reply:ad:${e.id}`, level: "ad", targetId: e.id, targetName: e.name, productId: e.productId, action: "reply", priority: 2, confidence: 0.6,
                title: `${where}: المحادثات رخيصة بس مش بتتحول أوردرات`,
                detail: `المحادثة بـ ${money(e.cpr)} بس الأوردر بـ ${money(e.cpo)}: المشكلة في الرد. ردّ أسرع، واستخدم رد جاهز فيه السعر والصورة وزرار تأكيد.`,
                value: null, impact: null });
        }
    }

    // Tracking: ads whose orders can't be tied to them.
    const websiteOrders = inPeriod.filter(o => orderSource(o.channel) === "website").length;
    const tiedShare = websiteOrders ? inPeriod.filter(o => orderSource(o.channel) === "website" && tiedOrders.has(o.id)).length / websiteOrders : null;
    if (tiedShare !== null && tiedShare < 0.6 && rows.some(r => sourceOfAd(r) === "website")) {
        add({ key: "tracking:account", level: "product", targetId: "account", targetName: "كل الإعلانات", productId: null, action: "tracking", priority: 1, confidence: 1,
            title: `اربط الأوردرات بالإعلانات: ${pctTxt(tiedShare * 100, 0)} بس من أوردرات الموقع معروف جت من أنهي إعلان`,
            detail: "في كل إعلان (أو بالجملة من Ads Manager)، في URL parameters حط: utm_source={{site_source_name}}&utm_campaign={{ad.id}}. كده كل أوردر هيتربط بإعلانه بالظبط، وهتشوف تأكيد وتسليم وربح كل إعلان لوحده بدل التقدير.",
            value: null, impact: null });
    }

    // Following up budget changes: the days before against the days since, on the same entity.
    const followUps: FollowUp[] = [];
    for (const c of (input.changes || []).filter(c => Date.now() - Date.parse(c.at) < 21 * 86_400_000)) {
        const e = ent.get(`adset:${c.targetId}`) || ent.get(`campaign:${c.targetId}`);
        if (!e) continue;
        const day = dayOf(c.at);
        const perResult = e.total.results > 0 ? (e.orders - e.exactOrders) / e.total.results : 0;
        const before = [...e.daily.entries()].filter(([d]) => d < day && d >= addDays(day, -7));
        const after = [...e.daily.entries()].filter(([d]) => d > day);
        const agg = (xs: typeof before) => ({ spend: sum(xs, ([, d]) => d.spend), orders: sum(xs, ([, d]) => d.exact + d.results * perResult), days: xs.length });
        const b = agg(before), a = agg(after);
        const cpoAfter = div(a.spend, a.orders), cpoBefore = div(b.spend, b.orders);
        const be = e.breakEvenCpo;
        let status: FollowUp["status"] = "early";
        if (a.days >= 2 && be) status = (cpoAfter === null && a.spend > be) || (cpoAfter !== null && cpoAfter > be) ? "losing" : cpoBefore !== null && cpoAfter !== null && cpoAfter > cpoBefore * 1.3 ? "worse" : "good";
        const f: FollowUp = {
            targetId: c.targetId, level: e.level, name: e.name, productId: e.productId, action: c.action, at: c.at, from: c.from, to: c.to,
            daysBefore: b.days, daysAfter: a.days,
            spendPerDayBefore: b.days ? b.spend / b.days : null, spendPerDayAfter: a.days ? a.spend / a.days : null,
            ordersPerDayBefore: b.days ? b.orders / b.days : null, ordersPerDayAfter: a.days ? a.orders / a.days : null,
            cpoBefore, cpoAfter, breakEvenCpo: be, status,
        };
        followUps.push(f);
        // A raise that made orders cost more than they earn: back to where it was.
        if ((c.action === "scale" || c.action === "shift") && status === "losing" && ACTIVE(e.status)) {
            const back = c.from ?? (e.dailyBudget ? round(e.dailyBudget / (1 + s.scaleStep)) : null);
            add({ key: `revert:${e.level}:${e.id}`, level: e.level, targetId: e.id, targetName: e.name, productId: e.productId, action: "revert", priority: 1, confidence: Math.min(0.9, 0.5 + a.days / 10),
                title: `رجّع ميزانية ${e.level === "campaign" ? "الكامبين" : "الـ Ad set"} ${placeOf(e)}${back ? ` لـ ${back} ج` : ""}`,
                detail: `بعد الزيادة يوم ${day}: الأوردر بقى بـ ${cpoAfter === null ? "—" : money(cpoAfter)} (قبلها ${cpoBefore === null ? "—" : money(cpoBefore)}) وأقصى حد ${money(be ?? 0)}، على ${a.days} يوم. الزيادة جابت أوردرات أغلى من اللي تستاهله.`,
                value: back, impact: null });
        }
    }

    // Spend the engine can't put on a product is judged on nothing.
    const allSpend = sum(rows, r => (Number(r.spend) || 0) * (r.vat_included ? 1 : 1 + s.vat));
    if (allSpend > 0 && unlinkedSpend / allSpend >= 0.05) {
        const top = [...unlinkedBy.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5);
        add({ key: "link_ads:account", level: "product", targetId: "account", targetName: "إعلانات مش مربوطة", productId: null, action: "tracking", priority: 1, confidence: 1,
            title: `${money(unlinkedSpend)} (${pctTxt((unlinkedSpend / allSpend) * 100, 0)} من الصرف) على إعلانات مش معروف بتبيع أنهي منتج`,
            detail: `التحليل مش بيحكم عليها. اربطها بمنتجاتها من تاب «أداء الإعلانات» (أو حط كود المنتج في اسم الكامبين): ${top.map(([n, v]) => `«${n}» ${money(v)}`).join("، ")}.`,
            value: null, impact: null });
    }

    todos.sort((a, b) => a.priority - b.priority || (b.impact ?? 0) - (a.impact ?? 0));
    const active = productRows.filter(p => p.spend > 0);
    const totSpend = sum(active, p => p.spend);
    const totOrders = sum(active, p => p.orders);
    return {
        from: input.from, to: input.to, ranAt: new Date().toISOString(), prior,
        products: productRows.sort((a, b) => b.spend - a.spend || b.orders - a.orders),
        entities: [...ent.values()].sort((a, b) => b.total.spend - a.total.spend),
        todos,
        totals: {
            spend: totSpend, orders: totOrders,
            profitNow: sum(active, p => p.profitNow), profitForecast: sum(active, p => p.profitForecast),
            cpo: div(totSpend, totOrders), cpdo: div(totSpend, sum(active, p => p.expectedDelivered)),
        },
        accountCpm, unlinkedSpend, tiedShare, followUps,
    };
}

/** Weeks (Saturday to Friday) of one product: orders, spend, CPO, confirmation and delivery. */
export function weeklyTrend(productId: string, orders: EngineOrder[], insights: InsightRow[], productOfAd: (r: InsightRow) => string | null, vat: number) {
    const weekOf = (d: string) => { const t = new Date(`${d}T12:00:00Z`); const back = (t.getUTCDay() + 1) % 7; return addDays(d, -back); };
    const W = new Map<string, { orders: number; confirmed: number; cancelled: number; delivered: number; returned: number; spend: number }>();
    const get = (k: string) => { let w = W.get(k); if (!w) { w = { orders: 0, confirmed: 0, cancelled: 0, delivered: 0, returned: 0, spend: 0 }; W.set(k, w); } return w; };
    for (const o of orders) {
        const w = shareOf(o, productId); if (!w) continue;
        const b = get(weekOf(dayOf(o.created_at))); const k = outcomeOf(o.status);
        b.orders += w; if (k === "cancelled") b.cancelled += w; else if (k !== "waiting") b.confirmed += w;
        if (k === "delivered") b.delivered += w; if (k === "returned") b.returned += w;
    }
    for (const r of insights) if (productOfAd(r) === productId) get(weekOf(r.date)).spend += (Number(r.spend) || 0) * (r.vat_included ? 1 : 1 + vat);
    return [...W.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, w]) => ({
        week, ...w, cpo: w.spend > 0 ? div(w.spend, w.orders) : null, confirmRate: div(w.confirmed, w.confirmed + w.cancelled), deliverRate: div(w.delivered, w.delivered + w.returned),
    }));
}
