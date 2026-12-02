import { deliveryRateOf, type DeliveryRate } from "@/lib/easyorders-delivery-rate";

/**
 * «محتاج الاتصال»: who to call first. The order most likely to end collected:
 *
 *   P(confirmed, at its age) × P(collected, for its EasyOrders rating)
 *
 * The newer the order, the likelier the customer answers and confirms; the
 * better their delivery rating, the likelier the parcel is accepted. Measured
 * on Zuha's orders, September – November 2026:
 *
 *   age:     an order still waiting at 0h is confirmed 58% of the time, at 4h 44%,
 *            a day 21%, 3 days 8% (orders.confirmed_at / cancelled_at)
 *   rating:  confirmed × delivered of the shipped, relative to the average order
 *            high 69.9% × 81.7%   none 67.6% × 80.9%   unknown 52.0% × 76.2%
 *            moderate 58.3% × 73.1%   low 49.6% × 67.2%   (1,007 / 5,077 / 398 / 151 / 127 orders)
 *
 * So a new order of a well-rated customer comes first, and a low-rated one
 * waits behind an older order of a customer who receives their parcels.
 */

const AGES = [0, 1, 2, 4, 8, 12, 16, 24, 36, 48, 72, 96];
const CONFIRM_AT = [0.581, 0.508, 0.488, 0.438, 0.38, 0.33, 0.278, 0.213, 0.161, 0.135, 0.084, 0.074];
const AVERAGE_CONFIRM = 0.665;
const RATING: Record<DeliveryRate | "none", { confirm: number; deliver: number }> = {
    high: { confirm: 0.699, deliver: 0.817 },
    none: { confirm: 0.676, deliver: 0.809 },
    unknown: { confirm: 0.52, deliver: 0.762 },
    moderate: { confirm: 0.583, deliver: 0.731 },
    low: { confirm: 0.496, deliver: 0.672 },
};

function confirmAt(ageHours: number): number {
    if (ageHours <= 0) return CONFIRM_AT[0];
    for (let i = 1; i < AGES.length; i++) {
        if (ageHours <= AGES[i]) {
            const t = (ageHours - AGES[i - 1]) / (AGES[i] - AGES[i - 1]);
            return CONFIRM_AT[i - 1] + t * (CONFIRM_AT[i] - CONFIRM_AT[i - 1]);
        }
    }
    return CONFIRM_AT[CONFIRM_AT.length - 1] * Math.max(0.2, 1 - (ageHours - 96) / 240);
}

/** The order's chance of ending collected if called now. */
export function callPriority(o: { created_at: string; customer_info?: unknown }, now: number): number {
    const r = RATING[deliveryRateOf(o.customer_info) || "none"];
    return confirmAt((now - Date.parse(o.created_at)) / 3_600_000) * (r.confirm / AVERAGE_CONFIRM) * r.deliver;
}

/** Highest chance first; the newer one on a tie. */
export const byCallPriority = (now: number) => (a: { created_at: string; customer_info?: unknown }, b: { created_at: string; customer_info?: unknown }) =>
    callPriority(b, now) - callPriority(a, now) || Date.parse(b.created_at) - Date.parse(a.created_at);
