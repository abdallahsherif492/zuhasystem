/**
 * Which confirmed orders to prepare first, and which of them the shelf can fill.
 *
 * The order, as the owner set it:
 *   1. a deposit paid: the customer has money in it and is the least likely to refuse
 *   2. the oldest: by the day it came in, so nobody waits a day longer than they must
 *   3. the nearest to the warehouse (Cairo), within the same day: it arrives
 *      sooner and is delivered more often
 * and, last, the earlier hour.
 *
 * Then the shelf is shared out in that order. An order whose pieces are all
 * on the shelf is "ready"; one missing any piece waits for goods, and holds
 * none, so the orders after it that can be filled still get theirs. Stock
 * leaves the shelf only from Prepared, so stock_qty still holds every piece
 * of these orders. Every product's recorded stock counts, «track inventory»
 * ticked or not. Only an item with no product behind it (an unmapped store
 * line) cannot be checked, and is taken as there.
 */

import { cairoDate } from "@/lib/cairo-day";
import { normalizeGovernorate } from "@/lib/governorates";

/** Distance from the warehouse in Cairo, by courier zone: 1 nearest. */
const ZONE: Record<string, number> = {
    Cairo: 1, "New Cairo": 1, Giza: 1, Qaliubiya: 1,
    Alexandria: 2, Dakahlia: 2, Sharkia: 2, Monufia: 2, Gharbiya: 2, Beheira: 2, "Kafr Al Sheikh": 2, Damietta: 2, "Port Said": 2, Ismailia: 2, Suez: 2,
    Fayoum: 3, "Beni Suef": 3, Minya: 3,
    Assiut: 4, Sohag: 4, Qena: 4, Luxor: 4, Aswan: 4,
    "Red Sea": 5, Matrouh: 5, "New Valley": 5, "North Sinai": 5, "South Sinai": 5,
};
export const ZONE_LABEL: Record<number, string> = {
    1: "القاهرة الكبرى", 2: "الدلتا والقناة", 3: "شمال الصعيد", 4: "جنوب الصعيد", 5: "محافظة بعيدة",
};
/** An unknown governorate sits in the middle: neither pushed ahead nor left behind. */
export const zoneOf = (governorate: string | null | undefined) => ZONE[normalizeGovernorate(governorate) || ""] ?? 3;

export interface PrepItem {
    variantId: string | null;
    quantity: number;
    productId: string | null;
    name: string;
    arabic: string | null;
    variantTitle: string | null;
    sku: string;
    image: string | null;
    cost: number;
    /** On the shelf now (stock_qty). */
    stock: number;
    /** Who we buy it from (products.vendor). */
    vendor?: string | null;
}

export interface PrepOrder {
    id: string;
    created_at: string;
    /** When it was confirmed; how long it has waited at the shelf. */
    confirmed_at?: string | null;
    status: string;
    paid: number;
    total: number;
    customer: { name: string; phone: string; governorate: string | null; address: string };
    notes: string | null;
    items: PrepItem[];
}

export interface Missing { variantId: string; name: string; sku: string; need: number; have: number }

export interface Ranked extends PrepOrder {
    rank: number;
    zone: number;
    /** Whole Cairo days since it came in (0 today). */
    days: number;
    ready: boolean;
    missing: Missing[];
    /** An item with no product behind it: check the shelf. */
    unchecked: boolean;
}

const dayNumber = (ymd: string) => Math.round(Date.parse(`${ymd}T12:00:00Z`) / 86_400_000);

export function compareForPrep(a: PrepOrder, b: PrepOrder): number {
    const dep = Number(b.paid > 0) - Number(a.paid > 0);
    if (dep) return dep;
    const day = cairoDate(a.created_at).localeCompare(cairoDate(b.created_at));
    if (day) return day;
    const zone = zoneOf(a.customer.governorate) - zoneOf(b.customer.governorate);
    if (zone) return zone;
    return Date.parse(a.created_at) - Date.parse(b.created_at);
}

export function rankForPrep(orders: PrepOrder[], now = new Date()): Ranked[] {
    const today = dayNumber(cairoDate(now));
    const shelf = new Map<string, number>();
    for (const o of orders) for (const it of o.items) if (it.variantId) shelf.set(it.variantId, Math.max(0, it.stock));

    return orders.slice().sort(compareForPrep).map((o, i) => {
        // What this order asks of each variant (the same one may be on two lines).
        const asks = new Map<string, { need: number; item: PrepItem }>();
        let unchecked = false;
        for (const it of o.items) {
            if (!it.variantId) { unchecked = true; continue; }
            const a = asks.get(it.variantId);
            if (a) a.need += it.quantity; else asks.set(it.variantId, { need: it.quantity, item: it });
        }
        const missing: Missing[] = [];
        for (const [vid, { need, item }] of asks) {
            const have = shelf.get(vid) ?? 0;
            if (have < need) missing.push({ variantId: vid, name: item.arabic || item.name, sku: item.sku, need, have });
        }
        const ready = missing.length === 0;
        if (ready) for (const [vid, { need }] of asks) shelf.set(vid, (shelf.get(vid) ?? 0) - need);
        return {
            ...o, rank: i + 1, zone: zoneOf(o.customer.governorate),
            days: Math.max(0, today - dayNumber(cairoDate(o.created_at))),
            ready, missing, unchecked,
        };
    });
}

/** «النهارده» / «امبارح» / «من 3 أيام». */
export const waitedLabel = (days: number) => (days <= 0 ? "النهارده" : days === 1 ? "امبارح" : days === 2 ? "من يومين" : days <= 10 ? `من ${days} أيام` : `من ${days} يوم`);
