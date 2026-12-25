import { supabase } from "@/lib/supabase";
import { addressByHand } from "@/lib/orders/order-notes";

const LOST = "لم يتم حفظ التعديل على الأوردر. حدّث الصفحة وجرّب تاني.";

/** What one edited field puts on the order: an address carries who wrote it. */
export const infoPatch = (field: string, value: string, by: string | null | undefined): Record<string, unknown> =>
    (field === "address" ? addressByHand(value, by) : { [field]: value });

/**
 * One of the customer's details on an order, with the rest left as they are now. They are one JSON column: written
 * whole from a page opened an hour ago, a note typed on the card would bring back the address the customer has
 * completed on WhatsApp since. order_info_set (20270102) changes only what is given; before it, they are read again first.
 */
export async function saveCustomerInfo(businessId: string, orderId: string, patch: Record<string, unknown>): Promise<void> {
    const set = await supabase.rpc("order_info_set", { p_order: orderId, p_patch: patch });
    if (!set.error) { if (!set.data) throw new Error(LOST); return; }
    if (set.error.code !== "PGRST202") throw set.error;
    const now = await supabase.from("orders").select("customer_info").eq("business_id", businessId).eq("id", orderId).single();
    if (now.error) throw now.error;
    const { data, error } = await supabase.from("orders").update({ customer_info: { ...(now.data.customer_info || {}), ...patch } }).eq("business_id", businessId).eq("id", orderId).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error(LOST);
}
