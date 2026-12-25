import { admin, businessOf } from "@/lib/whatsapp/server";
import { ORDER_SELECT, itemsLine, orderImages, type OrderRow } from "@/lib/whatsapp/order-messages";
import { BUILTIN_PARAMS, type FieldKey } from "@/lib/whatsapp/template-fields";
import { brandOf, renderTemplate } from "@/lib/whatsapp/templates";
import { TWIN_OUT_TEMPLATE, TWIN_TEMPLATE } from "@/lib/whatsapp/settings";

/**
 * A customer with two orders. One who hears nothing orders again; a form sent twice arrives twice; a parcel still on
 * the road is ordered a second time. In 75 days there were 438 such pairs: 44% ended with one cancelled, 32% with
 * both, and only 4% had both delivered. So before confirming, the customer is shown the two side by side and says what
 * to do (lib/whatsapp/confirm-flow.ts asks and acts).
 *
 *  - "open": the other one is still with us (waiting or confirmed, no waybill): merge, cancel one, cancel both;
 *  - "out": it is being packed or is on the road: the new one is wanted as well, or was sent by mistake.
 */

export type TwinKind = "open" | "out";
export interface CustomerOrder {
    id: string; ref: string; status: string; created_at: string; confirmed_at: string | null; status_changed_at: string | null;
    total_amount: number; paid_amount: number; shipping_cost: number; courier_code: string | null; store: boolean; phone: string;
}

const DAY = 86_400_000;
/** As phone_key() in the database keeps it: the last 10 digits, Arabic ones read. */
const phoneKey = (p: string) => p.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/\D/g, "").slice(-10);
/** An order this old that is still open is a duplicate no more: something else is going on. */
const OPEN_DAYS = 30, OUT_DAYS = 14;
const OUT = new Set(["processing", "prepared", "shipped", "hold to redeliver"]);
const isOpen = (o: Pick<CustomerOrder, "status" | "courier_code">) => (o.status === "waiting" || o.status === "pending") && !o.courier_code;

/** Every order to sell something on these numbers, newest first (customer_orders, 20261229). */
export async function customerOrders(businessId: string, phones: (string | null | undefined)[], except?: string): Promise<CustomerOrder[]> {
    const { data, error } = await admin.rpc("customer_orders", { p_business: businessId, p_phones: phones.filter(Boolean), p_except: except ?? null });
    if (error) { console.error("customer_orders", error.message); return []; }
    return (data || []) as CustomerOrder[];
}

/** The other order this one must be asked about, among the customer's; the customer's earlier answers settle a pair for good. */
export function pickTwin(others: CustomerOrder[], settled: Set<string>, now = Date.now()): { order: CustomerOrder; kind: TwinKind } | null {
    const age = (iso: string) => (now - Date.parse(iso)) / DAY;
    const left = others.filter(o => !settled.has(o.id));
    const open = left.filter(o => isOpen(o) && age(o.created_at) <= OPEN_DAYS);
    // The confirmed one first: it is the one a new order would be merged into.
    const best = open.find(o => o.status === "pending") || open[0];
    if (best) return { order: best, kind: "open" };
    const out = left.find(o => (OUT.has(o.status) || (o.courier_code && (o.status === "waiting" || o.status === "pending"))) && age(o.created_at) <= OUT_DAYS);
    return out ? { order: out, kind: "out" } : null;
}

/**
 * Only orders made with the number they write from: they are shown what is in it, and a second number («كلموني على…»)
 * may be anyone's.
 */
export async function findTwin(businessId: string, order: { id: string; customer_info: unknown }): Promise<{ id: string; kind: TwinKind } | null> {
    const phone = String((order.customer_info as { phone?: string } | null)?.phone || "");
    const others = (await customerOrders(businessId, [phone], order.id)).filter(o => phoneKey(o.phone) === phoneKey(phone));
    if (!others.length) return null;
    const { data } = await admin.from("whatsapp_confirm_flow").select("order_id, twin_of").not("twin_answer", "is", null)
        .or(`order_id.eq.${order.id},twin_of.eq.${order.id}`);
    const settled = new Set((data || []).map(r => (r.order_id === order.id ? r.twin_of : r.order_id) as string));
    const t = pickTwin(others, settled);
    return t && { id: t.order.id, kind: t.kind };
}

type Row = Omit<OrderRow, "order_items"> & { created_at: string; confirmed_at: string | null; status_changed_at: string | null; shipping_cost: number | null; ref_code: string | null; order_items: (OrderRow["order_items"][number] & { variant_id: string | null })[] };
export interface TwinFacts {
    kind: TwinKind;
    /** The older one first; "out": the one on its way first, and the one that can still change second. */
    first: Row; second: Row;
    /** The same products in the same numbers: one of them is a repeat, whichever goes. */
    same: boolean;
    values: Partial<Record<FieldKey, string>>;
    images: string[];
}

const STATE: Record<string, string> = {
    waiting: "لسه ما اتأكدش", pending: "متأكد ولسه ما اتشحنش", processing: "بيتجهز دلوقتي", prepared: "اتجهز وهيتسلم لشركة الشحن",
    shipped: "مع شركة الشحن في الطريق", "hold to redeliver": "المندوب حاول يوصله وهيحاول تاني",
};
const lower = (s: unknown) => String(s ?? "").toLowerCase().trim();

/** «النهارده 10:05 ص»، «امبارح 9:20 م»، «يوم الأربعاء 23 ديسمبر». */
export function cairoWhen(iso: string, now = Date.now()): string {
    const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    const at = Date.parse(iso), time = new Date(at).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
    if (day(at) === day(now)) return `النهارده ${time}`;
    if (day(at) === day(now - DAY)) return `امبارح ${time}`;
    return `يوم ${new Date(at).toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" }).replace("،", "")}`;
}

const itemsKey = (o: Row) => (o.order_items || []).map(i => `${i.variant_id || lower(i.unmapped_name)}x${i.quantity || 1}`).sort().join("|");
const due = (o: Row) => Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0));

/** What one shipment of both would cost (the same sum merge_orders does): one fee, the dearer; none when one had free shipping. */
export function mergedDue(a: Pick<Row, "total_amount" | "paid_amount" | "shipping_cost">, b: Pick<Row, "total_amount" | "paid_amount" | "shipping_cost">): number {
    const sa = Number(a.shipping_cost) || 0, sb = Number(b.shipping_cost) || 0;
    const ship = Math.min(sa, sb) <= 0 ? 0 : Math.max(sa, sb);
    const paid = (Number(a.paid_amount) || 0) + (Number(b.paid_amount) || 0);
    return Math.max(0, (Number(a.total_amount) || 0) + (Number(b.total_amount) || 0) - sa - sb + ship - paid);
}

/** Both orders as the customer should see them. Null when they are not two any more (one cancelled, delivered or returned). */
export async function twinFacts(businessId: string, aId: string, bId: string): Promise<TwinFacts | null> {
    const { data } = await admin.from("orders").select(`${ORDER_SELECT.replace("order_items(", "order_items(variant_id, ")}, created_at, confirmed_at, status_changed_at, shipping_cost, ref_code`)
        .eq("business_id", businessId).in("id", [aId, bId]);
    const rows = ((data || []) as unknown as Row[]).sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));
    const can = rows.map(r => isOpen({ status: lower(r.status), courier_code: r.courier_code }));
    if (rows.length !== 2 || !can.some(Boolean)) return null;
    const kind: TwinKind = can.every(Boolean) ? "open" : "out";
    const [first, second] = kind === "out" && can[0] ? [rows[1], rows[0]] : rows;
    if (kind === "out" && !OUT.has(lower(first.status)) && !["waiting", "pending"].includes(lower(first.status))) return null;
    // Two orders in one message: each list short enough for both (1,024 characters in all).
    const [i1, i2] = await Promise.all([itemsLine(first, 170), itemsLine(second, 170)]);
    const state = (o: Row) => `${STATE[lower(o.status)] || lower(o.status)} (اتطلب ${cairoWhen(o.created_at)})`;
    const money = (n: number) => String(Math.round(n));
    return {
        kind, first, second, same: itemsKey(first) === itemsKey(second),
        values: {
            twin1: i1, twin1_due: money(due(first)), twin1_state: state(first),
            twin2: i2, twin2_due: money(due(second)), twin2_state: state(second),
            twins_merged: money(mergedDue(first, second)), twins_apart: money(due(first) + due(second)),
        },
        images: [...new Set([...orderImages(first), ...orderImages(second)])],
    };
}

/** The question in words, for a message inside the 24 hours (the template's own text). */
export async function twinText(businessId: string, f: TwinFacts, name: string): Promise<string> {
    const biz = await businessOf(businessId);
    const template = f.kind === "open" ? TWIN_TEMPLATE : TWIN_OUT_TEMPLATE;
    const params = BUILTIN_PARAMS[template].map(k => (k === "first_name" ? name : f.values[k] ?? "-"));
    return renderTemplate(template, params, brandOf(biz?.name, biz?.theme_config)) || "";
}
