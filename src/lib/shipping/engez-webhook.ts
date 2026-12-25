/**
 * A status from Engez, put on its order (api/webhooks/engez). Found by the
 * waybill number, or by our order number for a shipment uploaded by sheet or
 * entered at Engez by hand, which then keeps its waybill number.
 */
import { admin } from "@/lib/whatsapp/server";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { logIntegrationActivity } from "@/lib/logs/integration-logger";
import { syncStatusToEasyOrders } from "@/lib/easyorders";
import { noteLoss, sendLossAlerts } from "./loss-alerts";
import { ENGEZ_CANCELLED, engezMeaning, engezOrderRef, nextStatus, type EngezConfig } from "./engez";

export interface EngezEvent {
    waybill?: string; order_id?: string; status_id?: string | number; status_ar?: string;
    reason_id?: string | number; reason?: string; scheduled?: string; notes?: string; actual_cod?: string | number; updated_cod?: string | number;
}

const COLS = "id, ref_code, status, order_type, customer_info, shipping_company_id, courier_code, courier_state, courier_reason, courier_attempts, courier_redeliver_on, courier_cancelled";
interface Order {
    id: string; ref_code: string | null; status: string | null; order_type: string | null; customer_info: { name?: string } | null;
    shipping_company_id: string | null; courier_code: string | null; courier_state: string | null; courier_reason: string | null;
    courier_attempts: number | null; courier_redeliver_on: string | null; courier_cancelled: string[] | null;
}

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim() || null;

async function findOrder(businessId: string, e: EngezEvent): Promise<Order | null> {
    const read = () => admin.from("orders").select(COLS).eq("business_id", businessId);
    const waybill = clean(e.waybill), typed = clean(e.order_id), ref = typed ? engezOrderRef(typed) : null;
    if (waybill) {
        const { data, error } = await read().eq("courier_code", waybill).limit(1);
        if (error) throw new Error(error.message);
        if (data?.[0]) return data[0] as Order;
    }
    if (!ref) return null;
    const q = /^[0-9a-f]{8}$/.test(ref)
        ? read().gte("id", `${ref}-0000-0000-0000-000000000000`).lte("id", `${ref}-ffff-ffff-ffff-ffffffffffff`)
        : read().eq("ref_code", ref);
    const { data, error } = await q.limit(2);
    if (error) throw new Error(error.message);
    // Two orders with one short number: guessing would move the wrong one.
    return data?.length === 1 ? data[0] as Order : null;
}

/** Throws when the database does not answer, so the caller asks Engez to send it again. */
export async function applyEngezEvent(businessId: string, config: EngezConfig, e: EngezEvent): Promise<{ matched: boolean; status?: string | null; note?: string }> {
    const order = await findOrder(businessId, e);
    const label = `${clean(e.status_ar) || "?"} (${e.status_id ?? "?"})`;
    if (!order) {
        await logIntegrationActivity(businessId, "Engez", "info", `Engez sent ${label} for ${e.waybill || "?"} / ${e.order_id || "?"}: no such order.`, { waybill: e.waybill, order_id: e.order_id, status_id: e.status_id });
        return { matched: false };
    }
    // Another waybill than the order's: an older, cancelled shipment of it.
    const waybill = clean(e.waybill);
    if (order.courier_code && waybill && order.courier_code !== waybill) {
        await logIntegrationActivity(businessId, "Engez", "info", `Engez sent ${label} for ${waybill}, but order #${order.ref_code || order.id.slice(0, 8)} is on ${order.courier_code}: ignored.`);
        return { matched: true, note: "other waybill" };
    }

    // Late news of a shipment already cancelled here.
    if (waybill && (order.courier_cancelled || []).includes(waybill)) return { matched: true, note: "cancelled waybill" };
    if (Number(e.status_id) === ENGEZ_CANCELLED) {
        if (!waybill) return { matched: true };
        // Cancelled on Engez's side: the order can be sent again.
        const { error } = await admin.from("orders").update({
            courier_code: null, courier_sent_at: null, courier_cancelled: [...(order.courier_cancelled || []), waybill],
        }).eq("business_id", businessId).eq("id", order.id);
        if (error) throw new Error(error.message);
        await logIntegrationActivity(businessId, "Engez", "info", `Engez cancelled ${waybill} (order #${order.ref_code || order.id.slice(0, 8)}, ${order.status}).`, { orderId: order.id });
        return { matched: true, note: "cancelled" };
    }

    const m = engezMeaning(e.status_id);
    const ref = order.ref_code || order.id.slice(0, 8);
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {};
    if (!order.courier_code && waybill) {
        patch.courier_code = waybill;
        patch.courier_sent_at = now;
        if (config.shippingCompanyId && order.shipping_company_id !== config.shippingCompanyId) patch.shipping_company_id = config.shippingCompanyId;
    }

    // A stop on the way says nothing new about a parcel that failed or is going back.
    const stuck = ["DEX", "HTR", "RTS"].includes(order.courier_state || "") && ["hold to redeliver", "returning"].includes(String(order.status || "").toLowerCase());
    if (m && !(m.moving && stuck)) {
        const reason = clean(e.reason) || clean(e.notes);
        const day = String(e.scheduled || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
        const failed = m.state === "DEX" || m.state === "HTR";
        const state = m.state ?? null;
        if (state !== order.courier_state || (failed && (reason !== order.courier_reason || day !== order.courier_redeliver_on))) patch.courier_state_at = now;
        // One more try for each failure told; the same news twice is one.
        if (failed && patch.courier_state_at) patch.courier_attempts = (order.courier_attempts || 0) + (m.state === "DEX" ? 1 : 0);
        patch.courier_state = state;
        patch.courier_state_name = clean(e.status_ar);
        patch.courier_reason = reason;
        patch.courier_redeliver_on = failed ? day : null;
    }
    const status = m ? nextStatus(order.status, order.order_type, m) : null;
    if (status) patch.status = status;

    if (Object.keys(patch).length) {
        const { error } = await admin.from("orders").update(patch).eq("business_id", businessId).eq("id", order.id);
        if (error) throw new Error(error.message);
    }
    // «رفض الاستلام و رفض والدفع» (25), «رفض قبل الوصول» (19), or a customer who dodged the courier: told to the team at once.
    if (patch.courier_state_at) {
        const id = Number(e.status_id), fee = id === 20 || Number(e.actual_cod) > 0 ? "paid" as const : id === 25 || id === 19 ? "unpaid" as const : null;
        await noteLoss(businessId, "Engez", order.id, { state: (patch.courier_state as string | null) ?? null, reason: [clean(e.status_ar), patch.courier_reason].filter(Boolean).join(": ") || null, fee, attempts: (patch.courier_attempts as number | undefined) ?? order.courier_attempts });
        await sendLossAlerts(businessId).catch(err => console.error("courier alerts", err));
    }
    if (status) {
        await logBusinessAction({
            businessId, userEmail: "System / Engez", actionType: "update_status", entityType: "order", entityId: order.id,
            entityName: `Order #${ref} (${order.customer_info?.name || "Customer"})`,
            changes: [{ field: "Status", old_value: order.status, new_value: status }],
            metadata: { engez_status: label, reason: clean(e.reason), waybill },
        });
        await syncStatusToEasyOrders(order.id, status, businessId).catch(err => console.error("engez EasyOrders", err));
    }
    if (!m || m.needsPerson) {
        await logIntegrationActivity(businessId, "Engez", m ? "error" : "info",
            m ? `Order #${ref} (${waybill}): ${label}. Collected ${e.actual_cod ?? "?"}: check the money and the pieces, the order was left as it is.`
              : `Order #${ref} (${waybill}): status ${label} is not known yet, the order was left as it is.`,
            { orderId: order.id, status_id: e.status_id, reason: clean(e.reason), actual_cod: e.actual_cod, updated_cod: e.updated_cod });
    }
    return { matched: true, status };
}
