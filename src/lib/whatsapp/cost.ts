/**
 * What the WhatsApp number costs (Settings → WhatsApp → «التكلفة»).
 *
 * Meta charges per message sent, by category. From Zuha's November 2026 bill
 * ($22.96, about 1,216 EGP with tax):
 *   service (a reply in a chat the customer opened)  $0.0036, the first ~1,016 a month free
 *   utility (an order template)                       $0.0036
 *   marketing (an offer template)                     about $0.0645
 * The count comes from the messages the system sent (whatsapp_messages), the
 * price from those rates; when Meta's own figures can be read
 * (pricing_analytics), the page shows them beside it.
 */

export type Category = "service" | "utility" | "marketing";
export const CATEGORIES: Category[] = ["service", "utility", "marketing"];
export const CATEGORY_AR: Record<Category, string> = { service: "رسايل الشات", utility: "قوالب الأوردرات", marketing: "قوالب العروض" };

/** USD a message, from the November 2026 bill. */
export const PRICE_USD: Record<Category, number> = { service: 0.0036, utility: 0.0036, marketing: 0.0645 };
/** Service messages free each calendar month before they are charged (November 2026 bill). */
export const FREE_SERVICE_A_MONTH = 1016;
/** EGP per USD on the bill, tax included ($22.96 → 1,216 EGP). */
export const EGP_PER_USD = 53;

export type Counts = Record<Category, number>;
export const zero = (): Counts => ({ service: 0, utility: 0, marketing: 0 });

export interface CostDay {
    date: string;
    sent: Counts;
    /** Of the service messages, the ones past the month's free ones. */
    paidService: number;
    /** Service messages written by a moderator (the rest are the system's). */
    byHand: number;
    projected: boolean;
}

export interface CostReport {
    from: string; to: string; today: string;
    days: CostDay[];
    /** Up to today. */
    sent: Counts; paid: Counts; usd: number; egp: number;
    /** Up to `to`, with the days left at the last 7 days' rate. */
    forecast: { sent: Counts; paid: Counts; usd: number; egp: number } | null;
    byHand: number; bySystem: number;
    templates: { name: string; category: Category; count: number; egp: number }[];
    meta: { ok: true; usd: number; byCategory: Record<string, { volume: number; usd: number }> } | { ok: false; error: string };
}

const addDays = (ymd: string, n: number) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const daysBetween = (from: string, to: string) => {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
};
const usdOf = (paid: Counts) => CATEGORIES.reduce((a, c) => a + paid[c] * PRICE_USD[c], 0);

/**
 * Days → the report. `days` holds every day from the first of `from`'s month
 * to today (so the month's free service messages are counted from its start);
 * the days after today, up to `to`, get the last 7 days' average.
 */
export function costReport(input: {
    from: string; to: string; today: string;
    days: Map<string, { sent: Counts; byHand: number }>;
    templates: Map<string, { category: Category; count: number }>;
    meta: CostReport["meta"];
}): CostReport {
    const { from, to, today } = input;
    const start = `${from.slice(0, 7)}-01`;
    const last = to < today ? to : today;
    const week = daysBetween(addDays(today, -7), addDays(today, -1));
    const rate = zero();
    for (const d of week) { const x = input.days.get(d); if (x) for (const c of CATEGORIES) rate[c] += x.sent[c] / week.length; }

    const all: CostDay[] = [];
    const usedFree = new Map<string, number>();
    for (const date of daysBetween(start, to)) {
        const projected = date > today;
        const x = projected ? { sent: { ...rate }, byHand: 0 } : input.days.get(date) || { sent: zero(), byHand: 0 };
        const month = date.slice(0, 7);
        const used = usedFree.get(month) || 0;
        const free = Math.min(x.sent.service, Math.max(0, FREE_SERVICE_A_MONTH - used));
        usedFree.set(month, used + free);
        all.push({ date, sent: x.sent, paidService: x.sent.service - free, byHand: x.byHand, projected });
    }
    const days = all.filter(d => d.date >= from);
    const sum = (list: CostDay[]) => {
        const sent = zero(), paid = zero();
        for (const d of list) for (const c of CATEGORIES) { sent[c] += d.sent[c]; paid[c] += c === "service" ? d.paidService : d.sent[c]; }
        const usd = usdOf(paid);
        return { sent, paid, usd, egp: usd * EGP_PER_USD };
    };
    const sofar = sum(days.filter(d => d.date <= last));
    const forecast = to > today ? sum(days) : null;
    const byHand = days.filter(d => !d.projected).reduce((a, d) => a + d.byHand, 0);
    const templates = [...input.templates].map(([name, t]) => ({ name, category: t.category, count: t.count, egp: t.count * PRICE_USD[t.category] * EGP_PER_USD }))
        .sort((a, b) => b.egp - a.egp);
    return { from, to, today, days, ...sofar, forecast, byHand, bySystem: sofar.sent.service - byHand, templates, meta: input.meta };
}
