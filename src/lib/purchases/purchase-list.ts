/**
 * The purchase list, per variant:
 *
 *   required    pieces in orders waiting to be filled now (Pending, Processing;
 *               stock leaves the shelf only from Prepared, so these are still on it)
 *   per day     pieces ordered in the last 7 days (not cancelled) / 7
 *   suggested   required + per day × N days − stock on hand, rounded up; nothing
 *               when the shelf already covers it
 *
 * A variant whose stock is not tracked has no stock to subtract: it is listed
 * apart, so the buyer checks the shelf.
 */

import { arabicProductLabel } from "@/lib/orders/product-label";

export const HISTORY_DAYS = 7;
export const COVER_OPTIONS = [3, 5, 7] as const;

export interface CatalogVariant {
    id: string; sku: string | null; title: string | null; cost_price: number | null; stock_qty: number | null;
    track_inventory: boolean | null; archived: boolean | null;
    product: { id: string; name: string | null; description: string | null; image_url: string | null; archived: boolean | null } | null;
}

export interface PurchaseLine {
    variantId: string; productId: string; productName: string; arabic: string | null; variantTitle: string | null; sku: string;
    imageUrl: string | null; cost: number; stock: number; tracked: boolean;
    sold: number; perDay: number; needed: number; required: number; buy: number; lineCost: number;
}

/** Order statuses whose pieces are still to be filled. */
export const OPEN_STATUSES = ["Pending", "Processing", "pending", "processing"];

export const isReturnProduct = (name: unknown) => /\breturn\s*order\b/i.test(String(name ?? ""));

export function purchaseLines(variants: CatalogVariant[], sold: Map<string, number>, open: Map<string, number>, coverDays: number): { toBuy: PurchaseLine[]; untracked: PurchaseLine[] } {
    const toBuy: PurchaseLine[] = [], untracked: PurchaseLine[] = [];
    for (const v of variants) {
        const p = v.product;
        if (!p || v.archived || p.archived || isReturnProduct(p.name)) continue;
        const qty = sold.get(v.id) || 0;
        const required = open.get(v.id) || 0;
        if (qty <= 0 && required <= 0) continue;
        const perDay = qty / HISTORY_DAYS;
        const needed = perDay * coverDays;
        const tracked = !!v.track_inventory;
        const stock = tracked ? Math.max(0, Number(v.stock_qty) || 0) : 0;
        const buy = Math.max(0, Math.ceil(required + needed - stock - 1e-9));
        const cost = Number(v.cost_price) || 0;
        const title = v.title && v.title !== "Default" ? v.title : null;
        const line: PurchaseLine = {
            variantId: v.id, productId: p.id, productName: String(p.name || "منتج"), arabic: arabicProductLabel(p.description), variantTitle: title, sku: String(v.sku || "").trim(),
            imageUrl: p.image_url, cost, stock, tracked, sold: qty, perDay, needed, required, buy, lineCost: buy * cost,
        };
        if (!tracked) untracked.push(line);
        else if (buy > 0) toBuy.push(line);
    }
    const order = (a: PurchaseLine, b: PurchaseLine) => b.required - a.required || b.buy - a.buy || b.lineCost - a.lineCost || a.productName.localeCompare(b.productName);
    return { toBuy: toBuy.sort(order), untracked: untracked.sort(order) };
}
