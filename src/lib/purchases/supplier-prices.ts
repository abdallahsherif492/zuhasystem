import { supabase } from "@/lib/supabase";

/**
 * What the suppliers ask on Telegram for the products we sell: the newest price of each, the lowest first
 * (supplier_prices, 20270104). The finder ties their posts to our products as it reads them (lib/finder).
 */

export interface SupplierOffer { vendor: string; cost: number; /** Their post. */ url: string; /** The day it was posted, YYYY-MM-DD. */ at: string; pack: string | null; /** Of a product whose sizes cost differently: what we pay for the size it is of. */ base: number | null }
/** By product id. */
export type SupplierPrices = Map<string, SupplierOffer[]>;

const KEEP = 5 * 60_000;
const held = new Map<string, { at: number; prices: Promise<SupplierPrices> }>();

/** Once for the whole page, for five minutes. Nothing to show is not an error: the list is as good without it. */
export function loadSupplierPrices(businessId: string): Promise<SupplierPrices> {
    const was = held.get(businessId);
    if (was && Date.now() - was.at < KEEP) return was.prices;
    const prices = (async (): Promise<SupplierPrices> => {
        const { data, error } = await supabase.rpc("supplier_prices", { p_business: businessId });
        if (error) { console.error("supplier prices", error.message); held.delete(businessId); return new Map(); }
        return new Map(((data || []) as { product_id: string; offers: { v: string; c: number; k: string; at: string; p?: string; b?: number }[] }[]).map(r => [r.product_id,
            r.offers.map(o => ({ vendor: o.v, cost: Number(o.c), url: `https://t.me/${o.k}`, at: o.at, pack: o.p || null, base: o.b ? Number(o.b) : null }))]));
    })();
    held.set(businessId, { at: Date.now(), prices });
    return prices;
}

/** The offers of one line of the list: where sizes cost differently, only those of its own size. */
export const offersFor = (prices: SupplierPrices, productId: string | null, cost: number): SupplierOffer[] =>
    (productId ? prices.get(productId) || [] : []).filter(o => !o.base || !cost || Math.abs(cost - o.base) <= o.base * 0.1);

/** What the lowest of them saves on a piece; nothing under one in twenty. */
export const savingOn = (offers: SupplierOffer[], cost: number): number => {
    const each = offers.length && cost ? cost - offers[0].cost : 0;
    return each >= cost * 0.05 && each >= 1 ? Math.round(each) : 0;
};

const day = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
/** «النهارده», «امبارح», «من 4 أيام», «9 ديسمبر» */
export function postedWord(ymd: string): string {
    const at = Date.parse(`${ymd}T12:00:00Z`), days = Math.round((Date.parse(`${today.format(Date.now())}T12:00:00Z`) - at) / 86_400_000);
    return days <= 0 ? "النهارده" : days === 1 ? "امبارح" : days === 2 ? "من يومين" : days <= 7 ? `من ${days} أيام` : day.format(at);
}
