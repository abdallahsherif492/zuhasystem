import { supabase } from "@/lib/supabase";
import { readTab, writeTab } from "@/lib/tab-cache";

/**
 * The shipping page's orders. The page opened with every order of the last 30
 * days each time (3,500 orders, the largest single part of the data read from
 * Supabase); now the first open in a tab reads them and every open or refresh
 * after it reads only the orders that changed since (logistics_orders,
 * 20261226), put in place of the ones held. The database also says how many
 * orders and lines the period has: when what is held does not add up to that
 * (something was deleted), everything is read again.
 */

export interface LogisticsOrder {
    id: string; created_at: string; status: string; status_changed_at: string | null;
    customer_info: { name?: string; phone?: string; governorate?: string };
    easyorders_id: string | null; shipping_company_id: string | null; courier_code: string | null;
    shipping_cost: number | null; total_amount: number | null;
    items: { variant: { product: { id: string } } | null }[];
}
/** A row as it travels and as it is kept: without the empty fields. */
interface Row {
    id: string; created_at: string; status: string; status_changed_at?: string; easyorders_id?: string; shipping_company_id?: string;
    courier_code?: string; shipping_cost?: number; total_amount?: number; name?: string; phone?: string; gov?: string; p?: (string | null)[];
}
interface Held { mark: number; from: string; to: string; rows: Row[] }

const memory = new Map<string, Held>();
let keepTimer: ReturnType<typeof setTimeout> | null = null;

const toOrder = (r: Row): LogisticsOrder => ({
    id: r.id, created_at: r.created_at, status: r.status, status_changed_at: r.status_changed_at ?? null,
    customer_info: { name: r.name, phone: r.phone, governorate: r.gov },
    easyorders_id: r.easyorders_id ?? null, shipping_company_id: r.shipping_company_id ?? null, courier_code: r.courier_code ?? null,
    shipping_cost: r.shipping_cost ?? null, total_amount: r.total_amount ?? null,
    items: (r.p || []).map(id => ({ variant: id ? { product: { id } } : null })),
});

/** The orders created from `from` (yyyy-mm-dd) to the end of `to`, newest first. */
export async function loadLogisticsOrders(businessId: string, from: string, to: string): Promise<LogisticsOrder[]> {
    const start = new Date(from).toISOString();
    const endDay = new Date(to);
    endDay.setHours(23, 59, 59, 999);
    const end = endDay.toISOString();
    const lo = Date.parse(start), hi = Date.parse(end);

    const held = memory.get(businessId) ?? readTab<Held>(`logistics:${businessId}`);
    for (const base of held ? [held, null] : [null]) {
        const { data, error } = await supabase.rpc("logistics_orders", {
            p_business: businessId, p_from: start, p_to: end,
            p_since: base?.mark ?? null, p_have_from: base?.from ?? null, p_have_to: base?.to ?? null,
        });
        if (error?.code === "PGRST202") return loadAll(businessId, start, end); // before 20261226
        if (error) throw error;
        const got = data as { mark: number; n: number; items: number; rows: Row[] };
        const rows = new Map<string, Row>();
        for (const r of base?.rows || []) { const t = Date.parse(r.created_at); if (t >= lo && t <= hi) rows.set(r.id, r); }
        for (const r of got.rows) rows.set(r.id, r);
        const all = [...rows.values()];
        const adds = all.length === got.n && all.reduce((n, r) => n + (r.p?.length || 0), 0) === got.items;
        if (base && !adds) continue;
        all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        const now: Held = { mark: got.mark, from: start, to: end, rows: all };
        memory.set(businessId, now);
        // A moment later, so writing it does not hold the page up.
        if (keepTimer) clearTimeout(keepTimer);
        keepTimer = setTimeout(() => writeTab(`logistics:${businessId}`, now), 1_500);
        return all.map(toOrder);
    }
    return [];
}

/** Every order of the period, as before 20261226. */
async function loadAll(businessId: string, start: string, end: string): Promise<LogisticsOrder[]> {
    const out: LogisticsOrder[] = [];
    for (let at = 0; ; at += 1000) {
        const { data, error } = await supabase.from("orders")
            .select("id, created_at, status, status_changed_at, customer_info, easyorders_id, shipping_company_id, courier_code, shipping_cost, total_amount, items:order_items(variant:variants(product:products(id)))")
            .eq("business_id", businessId).gte("created_at", start).lte("created_at", end)
            .order("created_at", { ascending: false }).range(at, at + 999);
        if (error) throw error;
        out.push(...((data || []) as unknown as LogisticsOrder[]));
        if (!data || data.length < 1000) return out;
    }
}
