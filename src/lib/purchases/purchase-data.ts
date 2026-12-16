import { supabase } from "@/lib/supabase";
import { HISTORY_DAYS, OPEN_STATUSES, type CatalogVariant } from "@/lib/purchases/purchase-list";

/**
 * What the purchase list is worked out from: the catalogue, the pieces
 * ordered in the last week (not cancelled), and the pieces in orders still to
 * be filled. Read by the PDF and by the Purchases page.
 */

export type PurchaseData = { variants: CatalogVariant[]; sold: Map<string, number>; open: Map<string, number>; orders: number };

export async function loadPurchaseData(businessId: string): Promise<PurchaseData> {
    const variants: CatalogVariant[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("variants")
            .select("id, sku, title, cost_price, stock_qty, track_inventory, archived, product:products(id, name, description, image_url, archived, vendor)")
            .eq("business_id", businessId).range(from, from + 999);
        if (error) throw error;
        variants.push(...((data || []) as unknown as CatalogVariant[]));
        if (!data || data.length < 1000) break;
    }
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("orders").select("id").eq("business_id", businessId)
            .gte("created_at", since).not("status", "in", "(Cancelled,Unavailable,cancelled,unavailable)").range(from, from + 999);
        if (error) throw error;
        ids.push(...(data || []).map(o => o.id));
        if (!data || data.length < 1000) break;
    }
    const sold = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("order_items").select("variant_id, quantity").in("order_id", ids.slice(i, i + 200));
        if (error) throw error;
        for (const it of data || []) if (it.variant_id) sold.set(it.variant_id, (sold.get(it.variant_id) || 0) + (Number(it.quantity) || 1));
    }
    // Pieces in orders still to be filled (Pending, Processing), whenever placed.
    const openIds: string[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("orders").select("id").eq("business_id", businessId)
            .in("status", OPEN_STATUSES).range(from, from + 999);
        if (error) throw error;
        openIds.push(...(data || []).map(o => o.id));
        if (!data || data.length < 1000) break;
    }
    const open = new Map<string, number>();
    for (let i = 0; i < openIds.length; i += 200) {
        const { data, error } = await supabase.from("order_items").select("variant_id, quantity").in("order_id", openIds.slice(i, i + 200));
        if (error) throw error;
        for (const it of data || []) if (it.variant_id) open.set(it.variant_id, (open.get(it.variant_id) || 0) + (Number(it.quantity) || 1));
    }
    return { variants, sold, open, orders: ids.length };
}
