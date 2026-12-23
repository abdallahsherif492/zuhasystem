import { supabase } from "@/lib/supabase";

/**
 * Pieces per product option in a set of orders, summed in the database
 * (pieces_by_variant, 20261226). Before it, every order's id was read and
 * then every line of those orders, 200 at a time.
 */
export async function piecesByVariant(businessId: string, of: { since?: string; statuses?: string[]; exclude?: string[] }): Promise<{ orders: number; pieces: Map<string, number> }> {
    const { data, error } = await supabase.rpc("pieces_by_variant", {
        p_business: businessId, p_since: of.since ?? null, p_statuses: of.statuses ?? null, p_exclude: of.exclude ?? null,
    });
    if (!error && data) {
        const d = data as { orders: number; pieces: Record<string, number> };
        return { orders: d.orders, pieces: new Map(Object.entries(d.pieces)) };
    }
    if (error && error.code !== "PGRST202") throw error;
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
        let q = supabase.from("orders").select("id").eq("business_id", businessId);
        if (of.since) q = q.gte("created_at", of.since);
        if (of.statuses) q = q.in("status", of.statuses);
        if (of.exclude) q = q.not("status", "in", `(${of.exclude.join(",")})`);
        const { data: rows, error: failed } = await q.order("id").range(from, from + 999);
        if (failed) throw failed;
        ids.push(...(rows || []).map(o => o.id));
        if (!rows || rows.length < 1000) break;
    }
    const pieces = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data: lines, error: failed } = await supabase.from("order_items").select("variant_id, quantity").in("order_id", ids.slice(i, i + 200));
        if (failed) throw failed;
        for (const it of lines || []) if (it.variant_id) pieces.set(it.variant_id, (pieces.get(it.variant_id) || 0) + (Number(it.quantity) || 1));
    }
    return { orders: ids.length, pieces };
}
