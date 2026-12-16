import { supabase } from "@/lib/supabase";
import { OPEN_STATUSES, isReturnProduct } from "@/lib/purchases/purchase-list";
import type { PrepItem, PrepOrder } from "@/lib/purchases/prep-priority";
import { arabicProductLabel } from "@/lib/orders/product-label";

/** The confirmed orders waiting at the shelf (Pending, Processing), for the purchases and logistics pages. */
type Row = {
    id: string; created_at: string; confirmed_at: string | null; status: string; paid_amount: number | null; total_amount: number | null; notes: string | null;
    customer_info: { name?: string; phone?: string; governorate?: string; address?: string } | null;
    order_items: {
        quantity: number | null; variant_id: string | null; unmapped_name: string | null;
        variants: { id: string; title: string | null; sku: string | null; stock_qty: number | null; cost_price: number | null;
            products: { id: string; name: string | null; description: string | null; image_url: string | null; vendor?: string | null } | null } | null;
    }[];
};

export async function loadPrepOrders(businessId: string): Promise<PrepOrder[]> {
    const rows: Row[] = [];
    for (let from = 0; ; from += 500) {
        const { data, error } = await supabase.from("orders")
            .select("id, created_at, confirmed_at, status, paid_amount, total_amount, notes, customer_info, order_items(quantity, variant_id, unmapped_name, variants(id, title, sku, stock_qty, cost_price, products(id, name, description, image_url, vendor)))")
            .eq("business_id", businessId).in("status", OPEN_STATUSES).order("created_at", { ascending: true }).range(from, from + 499);
        if (error) throw error;
        rows.push(...((data || []) as unknown as Row[]));
        if (!data || data.length < 500) break;
    }
    return rows.map(r => ({
        id: r.id, created_at: r.created_at, confirmed_at: r.confirmed_at, status: r.status, paid: Number(r.paid_amount) || 0, total: Number(r.total_amount) || 0, notes: r.notes,
        customer: {
            name: r.customer_info?.name?.trim() || "عميل", phone: r.customer_info?.phone || "",
            governorate: r.customer_info?.governorate || null, address: r.customer_info?.address || "",
        },
        items: (r.order_items || []).filter(i => !isReturnProduct(i.variants?.products?.name || i.unmapped_name)).map((i): PrepItem => {
            const v = i.variants, p = v?.products;
            return {
                variantId: v?.id || i.variant_id || null, quantity: Number(i.quantity) || 1, productId: p?.id || null,
                name: p?.name || i.unmapped_name || "منتج مش مربوط", arabic: arabicProductLabel(p?.description),
                variantTitle: v?.title && v.title !== "Default" ? v.title : null, sku: String(v?.sku || "").trim(),
                image: p?.image_url || null, cost: Number(v?.cost_price) || 0, stock: Number(v?.stock_qty) || 0, vendor: p?.vendor?.trim() || null,
            };
        }),
    }));
}

