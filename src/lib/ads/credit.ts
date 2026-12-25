import type { AdOrder } from "@/lib/ads/odds";

/**
 * Which campaign brought each order. Every order is counted once, in this order:
 *
 * 1. Its link names the campaign (utm): that campaign's, whatever it bought.
 * 2. Another website order of a product: the product's campaigns, in
 *    proportion to the purchases Meta reports for them that no order with a
 *    link explains, and never more than those.
 * 3. An order from a chat: the product's campaigns, by the conversations Meta
 *    reports for them.
 * 4. What is left of the website orders: the campaigns of no single product
 *    (catalogs), up to the purchases they still have unexplained.
 * 5. The rest came from no ad we can name, and is credited to none.
 */

export interface CampaignDays {
    id: string;
    /** The one product it sells; null for a catalog, or ads of several products. */
    product: string | null;
    /** By day (yyyy-MM-dd). Spend with VAT. */
    spend: Map<string, number>;
    purchases: Map<string, number>;
    conversations: Map<string, number>;
}

export interface Credit { order: AdOrder; campaign: string | null; share: number }

/**
 * Orders for every purchase Meta reports: 2,608 website orders against 2,763
 * purchases on 1–23 Dec 2026, and 0.93 on campaigns whose every ad is tagged.
 */
const ORDERS_PER_PURCHASE = 0.93;

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** Credits the orders placed from `from` to `to`; `campaigns` hold Meta's numbers for those days (and three more each side when known). */
export function creditOrders(orders: AdOrder[], campaigns: CampaignDays[], from: string, to: string): Credit[] {
    const out: Credit[] = [];
    const byDay = new Map<string, AdOrder[]>();
    const tagged = new Map<string, Map<string, number>>();
    for (const o of orders) {
        if (o.campaign) { const m = tagged.get(o.campaign) || new Map<string, number>(); m.set(o.day, (m.get(o.day) || 0) + 1); tagged.set(o.campaign, m); }
        if (o.day < from || o.day > to) continue;
        const l = byDay.get(o.day);
        if (l) l.push(o); else byDay.set(o.day, [o]);
    }
    const ofProduct = new Map<string, CampaignDays[]>(), shared: CampaignDays[] = [];
    for (const c of campaigns) {
        if (!c.product) { shared.push(c); continue; }
        const l = ofProduct.get(c.product);
        if (l) l.push(c); else ofProduct.set(c.product, [c]);
    }
    for (let day = from; day <= to; day = addDays(day, 1)) {
        const today = byDay.get(day) || [];
        // Meta dates a purchase by the click, days before the order: a week around the day, not the day alone.
        const week = Array.from({ length: 7 }, (_, i) => addDays(day, i - 3));
        const near = (m: Map<string, number> | undefined) => (m ? week.reduce((a, d) => a + (m.get(d) || 0), 0) / 7 : 0);
        const unexplained = new Map<string, number>(), chats = new Map<string, number>();
        for (const c of campaigns) {
            const u = Math.max(0, ORDERS_PER_PURCHASE * near(c.purchases) - near(tagged.get(c.id)));
            if (u > 0) unexplained.set(c.id, u);
            const m = near(c.conversations);
            if (m > 0) chats.set(c.id, m);
        }
        const pools = new Map<string, { product: string; chat: boolean; list: { o: AdOrder; w: number }[] }>();
        const left: { o: AdOrder; w: number }[] = [];
        for (const o of today) {
            if (o.campaign) { out.push({ order: o, campaign: o.campaign, share: 1 }); continue; }
            if (!o.items.length) { left.push({ o, w: 1 }); continue; }
            for (const [product, w] of o.items) {
                const k = `${o.chat ? "c" : "w"}${product}`;
                const p = pools.get(k);
                if (p) p.list.push({ o, w }); else pools.set(k, { product, chat: o.chat, list: [{ o, w }] });
            }
        }
        for (const { product, chat, list } of pools.values()) {
            const by = chat ? chats : unexplained;
            const mine = (ofProduct.get(product) || []).map(c => ({ id: c.id, u: by.get(c.id) || 0 })).filter(x => x.u > 0);
            const have = mine.reduce((a, x) => a + x.u, 0), need = list.reduce((a, x) => a + x.w, 0);
            const take = have <= 0 ? 0 : chat ? 1 : Math.min(1, have / need);
            for (const { o, w } of list) {
                for (const { id, u } of mine) { const s = (w * take * u) / have; if (s > 0) out.push({ order: o, campaign: id, share: s }); }
                if (take < 1) { if (chat) out.push({ order: o, campaign: null, share: w }); else left.push({ o, w: w * (1 - take) }); }
            }
        }
        const cat = shared.map(c => ({ id: c.id, u: unexplained.get(c.id) || 0 })).filter(x => x.u > 0);
        const have = cat.reduce((a, x) => a + x.u, 0), need = left.reduce((a, x) => a + x.w, 0);
        const take = need > 0 ? Math.min(1, have / need) : 0;
        for (const { o, w } of left) {
            for (const { id, u } of cat) out.push({ order: o, campaign: id, share: (w * take * u) / have });
            if (take < 1) out.push({ order: o, campaign: null, share: w * (1 - take) });
        }
    }
    return out;
}
