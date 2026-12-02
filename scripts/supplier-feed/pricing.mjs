#!/usr/bin/env node
/**
 * Zuha's numbers for a supplier product's price (rules.md, stage 2).
 *
 *   node scripts/supplier-feed/pricing.mjs <cost>          the suggested price and what it leaves
 *   node scripts/supplier-feed/pricing.mjs <cost> <price>  what a chosen price leaves
 *
 * Sep–Nov 2026, by order value: the share confirmed and the share of the
 * shipped delivered. The customer pays shipping (63–93 EGP), so a delivered
 * parcel costs about 8 more; a returned one costs the courier's 75 (returns
 * above the free 15% are paid, and Zuha is above it). Packing 6.6 a confirmed order.
 */

import path from "path";
import { fileURLToPath } from "url";

const BANDS = [[0, 250, 0.56, 0.81], [250, 400, 0.715, 0.788], [400, 600, 0.658, 0.793], [600, 800, 0.703, 0.795], [800, 1000, 0.551, 0.867], [1000, 1500, 0.663, 0.914], [1500, 1e9, 0.676, 0.935]];
const NET_SHIPPING = 8, RETURN_COST = 75, PACKING = 6.6;
const tier = cost => (cost < 100 ? 2.1 : cost < 200 ? 1.75 : cost < 400 ? 1.5 : 1.4);
const round25 = x => Math.round(x / 25) * 25;

/** What an incoming order at this price leaves before ads. */
export function perIncoming(price, cost) {
    const [, , conf, del] = BANDS.find(([lo, hi]) => price >= lo && price < hi);
    return conf * (del * (price - cost - NET_SHIPPING) - (1 - del) * RETURN_COST) - PACKING;
}

/** The suggested price (the higher of Zuha's markup and cost + 200, to the nearest 25) and what it leaves; or a chosen price's. */
export function pricing(cost, price) {
    if (!cost) return null;
    const byTier = round25(cost * tier(cost));
    const suggested = price || Math.max(byTier, round25(cost + 200));
    const per = perIncoming(suggested, cost);
    return { by_tier: byTier, suggested, margin: suggested - cost, per_incoming: Math.round(per), max_cpa: Math.round(per / 1.3) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const [cost, price] = process.argv.slice(2).map(Number);
    if (!cost) { console.error("usage: pricing.mjs <cost> [price]"); process.exit(1); }
    console.log(JSON.stringify(pricing(cost, price || undefined)));
}
