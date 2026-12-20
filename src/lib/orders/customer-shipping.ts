/**
 * What the CUSTOMER pays for shipping to each governorate (not what the
 * courier charges the store: that is shipping_companies.rates). Kept in
 * businesses.theme_config.customer_shipping as { governorate: price }, the
 * stored English names of lib/governorates.ts, and set to match the prices
 * the store shows on EasyOrders (Settings → Shipping → أسعار الشحن على العميل).
 */
export type CustomerShipping = Record<string, number>;

/** The old fixed prices, for a business that has not set its own yet. */
const FALLBACK = { capital: 45, other: 80 };

export function customerShippingOf(themeConfig: unknown): CustomerShipping {
    const raw = (themeConfig as { customer_shipping?: unknown } | null | undefined)?.customer_shipping;
    if (!raw || typeof raw !== "object") return {};
    const out: CustomerShipping = {};
    for (const [gov, v] of Object.entries(raw as Record<string, unknown>)) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) out[gov] = n;
    }
    return out;
}

/**
 * The customer's shipping to a governorate. New Cairo has no price of its own
 * on EasyOrders, so it takes Cairo's. Nothing set for the business: the old
 * 45 for Cairo/Giza and 80 elsewhere. A governorate left without a price
 * (the store does not ship there): null, the moderator types it.
 */
export function customerShippingFee(themeConfig: unknown, governorate: string): number | null {
    if (!governorate) return 0;
    const rates = customerShippingOf(themeConfig);
    if (!Object.keys(rates).length) {
        return ["Cairo", "Giza", "New Cairo"].includes(governorate) ? FALLBACK.capital : FALLBACK.other;
    }
    if (rates[governorate] !== undefined) return rates[governorate];
    if (governorate === "New Cairo" && rates.Cairo !== undefined) return rates.Cairo;
    return null;
}
