import { supabase } from "@/lib/supabase";
import { logBusinessAction } from "@/lib/logs/actions-logger";

/** «رجّعهم ويتينج» (20270115_back_to_waiting.sql). An order with this mark shows on the confirmations page wherever it came from, and is not cancelled by itself for not answering. */
export const BACK_TAG = "back-to-waiting";
const FROM = new Set(["pending", "processing", "prepared", "unavailable", "cancelled", "canceled"]);
export interface Backable { id: string; status?: string | null; courier_code?: string | null }
/** Why it cannot go back; null when it can. The database decides again: what the page knows may be old. */
export function whyNotBack(o: Backable): string | null {
    const s = String(o.status || "").trim().toLowerCase();
    return s === "waiting" ? "Waiting بالفعل" : !FROM.has(s) ? "خرجت من المخزن" : o.courier_code ? "ليها بوليصة عند شركة الشحن" : null;
}
/** Moves them and logs it as one move, which «تراجع عن النقل ده» in the log can take back. Returns the ones that moved. */
export async function backToWaiting(businessId: string, ids: string[], note: string, by: string | null): Promise<string[]> {
    const moved: { id: string; was: string; customer: string | null }[] = [];
    for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabase.rpc("orders_back_to_waiting", { p_business_id: businessId, p_ids: ids.slice(i, i + 100), p_note: note || null });
        if (error) { if (moved.length) break; throw error; }
        moved.push(...((data || []) as typeof moved));
    }
    if (!moved.length) return [];
    const from = [...new Set(moved.map(m => m.was))], one = moved.length === 1 ? moved[0] : null;
    logBusinessAction({
        businessId, userEmail: by || "Staff", actionType: "update_status", entityType: "order", entityId: moved[0].id,
        entityName: one ? `Order #${one.id.slice(0, 8)} (${one.customer || "Customer"})` : `${moved.length} orders → Waiting`,
        changes: [{ field: "Status", old_value: from.length === 1 ? from[0] : `${from.length} different statuses`, new_value: "Waiting" }],
        metadata: { ...(one ? {} : { bulk: true, count: moved.length, new_status: "Waiting", from_statuses: from, orders: moved.map(m => ({ id: m.id, reference: m.id.slice(0, 8), customer: m.customer || "Customer", from: m.was })) }), ...(note ? { note } : {}) },
    });
    return moved.map(m => m.id);
}
