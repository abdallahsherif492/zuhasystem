import { supabase } from "@/lib/supabase";
import { piecesByVariant } from "@/lib/purchases/pieces";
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
    const [recent, waiting] = await Promise.all([
        piecesByVariant(businessId, { since, exclude: ["Cancelled", "Unavailable", "cancelled", "unavailable"] }),
        // Pieces in orders still to be filled (Pending, Processing), whenever placed.
        piecesByVariant(businessId, { statuses: OPEN_STATUSES }),
    ]);
    return { variants, sold: recent.pieces, open: waiting.pieces, orders: recent.orders };
}
