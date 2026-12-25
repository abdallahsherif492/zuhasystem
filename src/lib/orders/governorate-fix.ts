import { admin, businessOf } from "@/lib/whatsapp/server";
import { governorateFromAddress } from "@/lib/egypt-places";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";
import { customerShippingFee } from "@/lib/orders/customer-shipping";

const label = (g: string | null | undefined) => governorateArabic(g) || (g === "New Cairo" ? "القاهرة الجديدة" : g || "—");

/** What marks an order whose governorate was changed here, after it arrived. */
const FIXED_HERE = "customer-message";

/**
 * The governorate an address names, put on the order when it is certainly another one than the order says (the store's
 * webhook does the same when the order arrives): the courier's zone and fee follow it. What the customer pays does not
 * change here (shippingNote). Returns where it moved, or null.
 */
export async function fixGovernorate(businessId: string, order: { id: string; customer_info: unknown }): Promise<string | null> {
    const info = (order.customer_info || {}) as Record<string, unknown>;
    const recorded = normalizeGovernorate(String(info.governorate || "")) || String(info.governorate || "");
    const where = governorateFromAddress(String(info.address || ""));
    const to = where.governorate;
    // Cairo and New Cairo are one city on most couriers' price lists: not worth moving.
    if (!to || to === recorded || where.governorates.includes(recorded) || [recorded, to].every(g => g === "Cairo" || g === "New Cairo")) return null;

    const { data: courier } = await admin.from("shipping_companies").select("rates").eq("business_id", businessId).eq("is_default", true).maybeSingle();
    const rate = (courier?.rates as Record<string, unknown> | null)?.[to];
    const newInfo = { ...info, governorate: to, gov_chosen: info.gov_chosen || recorded || null, gov_fixed_from_address: where.places, gov_fixed_by: FIXED_HERE };
    const { error } = await admin.from("orders").update({ customer_info: newInfo, ...(rate !== undefined && rate !== null && rate !== "" ? { actual_shipping_cost: Number(rate) || 0 } : {}) })
        .eq("business_id", businessId).eq("id", order.id);
    if (error) return null;
    order.customer_info = newInfo;
    return to;
}

/** For the moderator: the order's governorate was changed here, and its shipping is not that governorate's price. */
export async function shippingNote(businessId: string, order: { shipping_cost?: number | null; customer_info: unknown }): Promise<string | null> {
    const info = (order.customer_info || {}) as { governorate?: string; gov_chosen?: string; gov_fixed_by?: string };
    if (info.gov_fixed_by !== FIXED_HERE || !info.governorate) return null;
    const should = customerShippingFee((await businessOf(businessId))?.theme_config, info.governorate);
    const pays = Number(order.shipping_cost) || 0;
    if (should === null || pays <= 0 || Math.round(should) === Math.round(pays)) return null;
    return `المحافظة اتغيرت من ${label(info.gov_chosen)} لـ ${label(info.governorate)} حسب العنوان. الشحن على العميل ${pays} وسعر ${label(info.governorate)} ${should}: قرر تعدّله ولا لأ.`;
}
